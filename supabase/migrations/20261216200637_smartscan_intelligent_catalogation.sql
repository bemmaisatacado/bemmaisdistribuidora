-- SmartScan: authenticated catalogation with OpenAI happens in the application
-- server. This migration stores only reviewable results and commits product plus
-- inventory ledger records atomically; it never stores an API key or raw prompt.

INSERT INTO public.ai_features(key, name, description, provider_key, enabled)
VALUES ('smartscan_catalog', 'SmartScan', 'Catalogação por fotos de embalagens', 'openai', false)
ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, provider_key = EXCLUDED.provider_key;

INSERT INTO public.platform_settings(key, value)
VALUES ('smartscan', '{"max_images":8,"rate_limit_per_minute":12,"monthly_limit_per_organization":2000,"estimated_input_cost_per_million":0,"estimated_output_cost_per_million":0}'::jsonb)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.product_variants
  ADD COLUMN IF NOT EXISTS base_unit text NOT NULL DEFAULT 'unit' CHECK (base_unit IN ('unit','box','package','bundle')),
  ADD COLUMN IF NOT EXISTS units_per_package integer NOT NULL DEFAULT 1 CHECK (units_per_package > 0),
  ADD COLUMN IF NOT EXISTS suggested_retail_price numeric(12,2) CHECK (suggested_retail_price IS NULL OR suggested_retail_price >= 0);

CREATE TABLE IF NOT EXISTS public.inventory_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, code)
);
ALTER TABLE public.inventory_locations ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.inventory_locations TO authenticated;
GRANT ALL ON public.inventory_locations TO service_role;
CREATE POLICY "inventory locations read" ON public.inventory_locations FOR SELECT TO authenticated
  USING (public.is_org_member(auth.uid(), organization_id) OR public.is_platform_admin(auth.uid()));
CREATE POLICY "inventory locations manage" ON public.inventory_locations FOR ALL TO authenticated
  USING (public.has_org_permission(auth.uid(), organization_id, 'inventory.manage') OR public.is_platform_admin(auth.uid()))
  WITH CHECK (public.has_org_permission(auth.uid(), organization_id, 'inventory.manage') OR public.is_platform_admin(auth.uid()));
CREATE TRIGGER t_inventory_locations_updated BEFORE UPDATE ON public.inventory_locations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER audit_inventory_locations AFTER INSERT OR UPDATE OR DELETE ON public.inventory_locations FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();

CREATE TABLE IF NOT EXISTS public.inventory_lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  location_id uuid REFERENCES public.inventory_locations(id) ON DELETE SET NULL,
  lot_code text NOT NULL,
  manufactured_at date,
  expires_at date,
  unit_cost numeric(12,4) CHECK (unit_cost IS NULL OR unit_cost >= 0),
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, variant_id, lot_code, location_id)
);
CREATE INDEX IF NOT EXISTS inventory_lots_expiry_idx ON public.inventory_lots(organization_id, expires_at) WHERE expires_at IS NOT NULL;
ALTER TABLE public.inventory_lots ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.inventory_lots TO authenticated;
GRANT ALL ON public.inventory_lots TO service_role;
CREATE POLICY "inventory lots read" ON public.inventory_lots FOR SELECT TO authenticated
  USING (public.is_org_member(auth.uid(), organization_id) OR public.is_platform_admin(auth.uid()));
CREATE POLICY "inventory lots manage" ON public.inventory_lots FOR ALL TO authenticated
  USING (public.has_org_permission(auth.uid(), organization_id, 'inventory.manage') OR public.is_platform_admin(auth.uid()))
  WITH CHECK (public.has_org_permission(auth.uid(), organization_id, 'inventory.manage') OR public.is_platform_admin(auth.uid()));
CREATE TRIGGER audit_inventory_lots AFTER INSERT OR UPDATE OR DELETE ON public.inventory_lots FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();

ALTER TABLE public.inventory_movements
  ADD COLUMN IF NOT EXISTS inventory_lot_id uuid REFERENCES public.inventory_lots(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS inventory_location_id uuid REFERENCES public.inventory_locations(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS inventory_movements_lot_idx ON public.inventory_movements(inventory_lot_id) WHERE inventory_lot_id IS NOT NULL;

CREATE OR REPLACE VIEW public.inventory_lot_balances WITH (security_invoker = true) AS
SELECT m.organization_id, m.inventory_lot_id, m.variant_id, m.inventory_location_id,
  sum(CASE m.movement_type WHEN 'in' THEN m.quantity WHEN 'return' THEN m.quantity WHEN 'out' THEN -m.quantity WHEN 'adjust' THEN m.quantity ELSE 0 END)::integer AS on_hand,
  sum(CASE m.movement_type WHEN 'reserve' THEN m.quantity WHEN 'release' THEN -m.quantity ELSE 0 END)::integer AS reserved
FROM public.inventory_movements m
WHERE m.inventory_lot_id IS NOT NULL
GROUP BY m.organization_id, m.inventory_lot_id, m.variant_id, m.inventory_location_id;
GRANT SELECT ON public.inventory_lot_balances TO authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.catalog_scan_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  created_by uuid NOT NULL DEFAULT auth.uid(),
  idempotency_key uuid NOT NULL DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','processing','review','committed','failed')),
  analysis jsonb,
  analysis_model text,
  analysis_error text,
  analysis_attempts integer NOT NULL DEFAULT 0 CHECK (analysis_attempts >= 0),
  committed_product_id uuid REFERENCES public.products(id) ON DELETE RESTRICT,
  committed_variant_id uuid REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  committed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS catalog_scan_sessions_org_status_idx ON public.catalog_scan_sessions(organization_id, status, created_at DESC);
ALTER TABLE public.catalog_scan_sessions ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON public.catalog_scan_sessions TO authenticated;
GRANT ALL ON public.catalog_scan_sessions TO service_role;
CREATE POLICY "scan sessions read" ON public.catalog_scan_sessions FOR SELECT TO authenticated
  USING (public.is_platform_admin(auth.uid()) OR public.has_org_permission(auth.uid(), organization_id, 'catalog.manage'));
CREATE POLICY "scan sessions write" ON public.catalog_scan_sessions FOR ALL TO authenticated
  USING (public.is_platform_admin(auth.uid()) OR public.has_org_permission(auth.uid(), organization_id, 'catalog.manage'))
  WITH CHECK (public.is_platform_admin(auth.uid()) OR public.has_org_permission(auth.uid(), organization_id, 'catalog.manage'));
CREATE TRIGGER t_catalog_scan_sessions_updated BEFORE UPDATE ON public.catalog_scan_sessions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER audit_catalog_scan_sessions AFTER INSERT OR UPDATE OR DELETE ON public.catalog_scan_sessions FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();

CREATE TABLE IF NOT EXISTS public.catalog_scan_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.catalog_scan_sessions(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  storage_path text NOT NULL,
  thumbnail_path text,
  original_filename text NOT NULL,
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
  byte_size integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 10485760),
  source text NOT NULL CHECK (source IN ('camera','gallery')),
  barcode_value text CHECK (barcode_value IS NULL OR barcode_value ~ '^[0-9]{8,14}$'),
  crop jsonb NOT NULL DEFAULT '{}'::jsonb,
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, storage_path)
);
CREATE INDEX IF NOT EXISTS catalog_scan_images_session_idx ON public.catalog_scan_images(session_id, position);
ALTER TABLE public.catalog_scan_images ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.catalog_scan_images TO authenticated;
GRANT ALL ON public.catalog_scan_images TO service_role;
CREATE POLICY "scan images manage" ON public.catalog_scan_images FOR ALL TO authenticated
  USING (public.is_platform_admin(auth.uid()) OR public.has_org_permission(auth.uid(), organization_id, 'catalog.manage'))
  WITH CHECK (public.is_platform_admin(auth.uid()) OR public.has_org_permission(auth.uid(), organization_id, 'catalog.manage'));
CREATE TRIGGER audit_catalog_scan_images AFTER INSERT OR UPDATE OR DELETE ON public.catalog_scan_images FOR EACH ROW EXECUTE FUNCTION public.audit_row_change();

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('smartscan-media', 'smartscan-media', false, 10485760, ARRAY['image/jpeg','image/png','image/webp']::text[])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;
CREATE POLICY "smartscan media select" ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'smartscan-media' AND (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$' AND
  (public.is_platform_admin(auth.uid()) OR public.has_org_permission(auth.uid(), ((storage.foldername(name))[1])::uuid, 'catalog.manage')));
CREATE POLICY "smartscan media upload" ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'smartscan-media' AND (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$' AND
  public.has_org_permission(auth.uid(), ((storage.foldername(name))[1])::uuid, 'catalog.manage'));
CREATE POLICY "smartscan media delete" ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'smartscan-media' AND (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$' AND
  (public.is_platform_admin(auth.uid()) OR public.has_org_permission(auth.uid(), ((storage.foldername(name))[1])::uuid, 'catalog.manage')));

-- Product-media had been platform-only although Product Master allows an owning
-- organization to manage catalog data. Reads/writes remain tenant-bound.
DROP POLICY IF EXISTS "product media storage select" ON storage.objects;
CREATE POLICY "product media storage select" ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'product-media' AND EXISTS (
  SELECT 1 FROM public.product_media pm JOIN public.products p ON p.id = pm.product_id
  WHERE pm.storage_path = storage.objects.name AND (public.is_platform_admin(auth.uid()) OR public.has_org_permission(auth.uid(), p.owner_organization_id, 'catalog.manage'))
));

CREATE OR REPLACE FUNCTION public.smartscan_create_session(_organization_id uuid, _idempotency_key uuid DEFAULT gen_random_uuid())
RETURNS public.catalog_scan_sessions LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s public.catalog_scan_sessions;
BEGIN
  IF auth.uid() IS NULL OR NOT (public.is_platform_admin(auth.uid()) OR public.has_org_permission(auth.uid(), _organization_id, 'catalog.manage')) THEN
    RAISE EXCEPTION 'SMARTSCAN_UNAUTHORIZED';
  END IF;
  INSERT INTO public.catalog_scan_sessions(organization_id, created_by, idempotency_key)
  VALUES (_organization_id, auth.uid(), coalesce(_idempotency_key, gen_random_uuid()))
  ON CONFLICT (organization_id, idempotency_key) DO UPDATE SET updated_at = public.catalog_scan_sessions.updated_at
  RETURNING * INTO s;
  RETURN s;
END $$;

CREATE OR REPLACE FUNCTION public.smartscan_prepare_analysis(_session_id uuid)
RETURNS TABLE(organization_id uuid, storage_path text, original_filename text, mime_type text, position integer) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s public.catalog_scan_sessions; max_per_minute integer; monthly_limit integer; current_count integer;
BEGIN
  SELECT * INTO s FROM public.catalog_scan_sessions WHERE id = _session_id FOR UPDATE;
  IF s.id IS NULL OR auth.uid() IS NULL OR NOT (public.is_platform_admin(auth.uid()) OR public.has_org_permission(auth.uid(), s.organization_id, 'catalog.manage')) THEN RAISE EXCEPTION 'SMARTSCAN_UNAUTHORIZED'; END IF;
  IF s.status = 'committed' THEN RAISE EXCEPTION 'SMARTSCAN_ALREADY_COMMITTED'; END IF;
  IF s.status = 'processing' THEN RAISE EXCEPTION 'SMARTSCAN_ANALYSIS_IN_PROGRESS'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.catalog_scan_images WHERE session_id = s.id) THEN RAISE EXCEPTION 'SMARTSCAN_NO_IMAGES'; END IF;
  max_per_minute := coalesce((SELECT (value->>'rate_limit_per_minute')::integer FROM public.platform_settings WHERE key='smartscan'), 12);
  monthly_limit := coalesce((SELECT (value->>'monthly_limit_per_organization')::integer FROM public.platform_settings WHERE key='smartscan'), 2000);
  SELECT count(*) INTO current_count FROM public.ai_usage_logs WHERE organization_id=s.organization_id AND feature_key='smartscan_catalog' AND created_at >= now() - interval '1 minute';
  IF current_count >= max_per_minute THEN RAISE EXCEPTION 'SMARTSCAN_RATE_LIMITED'; END IF;
  SELECT count(*) INTO current_count FROM public.ai_usage_logs WHERE organization_id=s.organization_id AND feature_key='smartscan_catalog' AND created_at >= date_trunc('month', now());
  IF current_count >= monthly_limit THEN RAISE EXCEPTION 'SMARTSCAN_MONTHLY_LIMIT'; END IF;
  UPDATE public.catalog_scan_sessions SET status='processing', analysis_error=NULL, analysis_attempts=analysis_attempts+1 WHERE id=s.id;
  RETURN QUERY SELECT s.organization_id,i.storage_path,i.original_filename,i.mime_type,i.position FROM public.catalog_scan_images i WHERE i.session_id=s.id ORDER BY i.position;
END $$;

CREATE OR REPLACE FUNCTION public.smartscan_store_analysis(_session_id uuid, _analysis jsonb, _model text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s public.catalog_scan_sessions;
BEGIN
  SELECT * INTO s FROM public.catalog_scan_sessions WHERE id=_session_id FOR UPDATE;
  IF s.id IS NULL OR auth.uid() IS NULL OR NOT (public.is_platform_admin(auth.uid()) OR public.has_org_permission(auth.uid(), s.organization_id, 'catalog.manage')) THEN RAISE EXCEPTION 'SMARTSCAN_UNAUTHORIZED'; END IF;
  IF s.status='committed' THEN RAISE EXCEPTION 'SMARTSCAN_ALREADY_COMMITTED'; END IF;
  IF jsonb_typeof(_analysis) <> 'object' THEN RAISE EXCEPTION 'SMARTSCAN_INVALID_ANALYSIS'; END IF;
  UPDATE public.catalog_scan_sessions SET status='review',analysis=_analysis,analysis_model=nullif(btrim(_model),'') WHERE id=s.id;
END $$;

CREATE OR REPLACE FUNCTION public.smartscan_fail_analysis(_session_id uuid, _safe_error text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE public.catalog_scan_sessions s SET status='failed',analysis_error=left(coalesce(_safe_error,'Falha na análise'),500)
  WHERE s.id=_session_id AND auth.uid() IS NOT NULL AND (public.is_platform_admin(auth.uid()) OR public.has_org_permission(auth.uid(),s.organization_id,'catalog.manage')) AND s.status <> 'committed';
END $$;

CREATE OR REPLACE FUNCTION public.smartscan_commit_catalog(_session_id uuid, _payload jsonb)
RETURNS TABLE(product_id uuid, variant_id uuid, already_committed boolean) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s public.catalog_scan_sessions; p uuid; v uuid; lot uuid; loc uuid; product_slug text; base_slug text; suffix integer:=0; gtin_value text; qty integer; unit_count integer;
BEGIN
  SELECT * INTO s FROM public.catalog_scan_sessions WHERE id=_session_id FOR UPDATE;
  IF s.id IS NULL OR auth.uid() IS NULL OR NOT (public.is_platform_admin(auth.uid()) OR public.has_org_permission(auth.uid(), s.organization_id, 'catalog.manage')) THEN RAISE EXCEPTION 'SMARTSCAN_UNAUTHORIZED'; END IF;
  IF s.committed_product_id IS NOT NULL THEN RETURN QUERY SELECT s.committed_product_id,s.committed_variant_id,true; RETURN; END IF;
  IF coalesce(btrim(_payload->>'name'),'')='' THEN RAISE EXCEPTION 'SMARTSCAN_NAME_REQUIRED'; END IF;
  gtin_value:=nullif(regexp_replace(coalesce(_payload->>'gtin',''),'[^0-9]','','g'),'');
  IF gtin_value IS NOT NULL AND gtin_value !~ '^[0-9]{8,14}$' THEN RAISE EXCEPTION 'SMARTSCAN_INVALID_GTIN'; END IF;
  IF gtin_value IS NOT NULL AND EXISTS (SELECT 1 FROM public.product_variants WHERE gtin=gtin_value) THEN RAISE EXCEPTION 'SMARTSCAN_GTIN_EXISTS'; END IF;
  base_slug:=trim(both '-' from regexp_replace(lower(_payload->>'name'),'[^a-z0-9]+','-','g'));
  IF base_slug='' THEN base_slug:='produto'; END IF;
  product_slug:=base_slug;
  WHILE EXISTS(SELECT 1 FROM public.products WHERE slug=product_slug) LOOP suffix:=suffix+1; product_slug:=base_slug||'-'||suffix; END LOOP;
  INSERT INTO public.products(owner_organization_id,name,slug,description,short_description,category_id,brand_id,tags,metadata,status)
  VALUES(s.organization_id,btrim(_payload->>'name'),product_slug,nullif(_payload->>'description',''),nullif(_payload->>'short_description',''),nullif(_payload->>'category_id','')::uuid,nullif(_payload->>'brand_id','')::uuid,coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(_payload->'keywords','[]'::jsonb))), '{}'),jsonb_build_object('smartscan_session_id',s.id,'field_sources',coalesce(s.analysis,'{}'::jsonb)), 'draft') RETURNING id INTO p;
  INSERT INTO public.product_variants(product_id,sku,internal_code,gtin,attributes,is_active,base_unit,units_per_package,suggested_retail_price)
  VALUES(p,'','',gtin_value,coalesce(_payload->'attributes','{}'::jsonb),true,coalesce(_payload->>'package_unit','unit'),greatest(coalesce((_payload->>'units_per_package')::integer,1),1),nullif(_payload->>'suggested_retail_price','')::numeric) RETURNING id INTO v;
  qty:=nullif(_payload->>'quantity','')::integer; unit_count:=greatest(coalesce((_payload->>'units_per_package')::integer,1),1);
  IF qty IS NOT NULL AND qty>0 THEN
    IF nullif(btrim(coalesce(_payload->>'location_code','')),'') IS NOT NULL THEN
      INSERT INTO public.inventory_locations(organization_id,code,name) VALUES(s.organization_id,btrim(_payload->>'location_code'),btrim(_payload->>'location_code')) ON CONFLICT(organization_id,code) DO UPDATE SET code=EXCLUDED.code RETURNING id INTO loc;
    END IF;
    IF nullif(btrim(coalesce(_payload->>'lot_code','')),'') IS NOT NULL THEN
      INSERT INTO public.inventory_lots(organization_id,variant_id,location_id,lot_code,manufactured_at,expires_at,unit_cost) VALUES(s.organization_id,v,loc,btrim(_payload->>'lot_code'),nullif(_payload->>'manufactured_at','')::date,nullif(_payload->>'expires_at','')::date,nullif(_payload->>'unit_cost','')::numeric) ON CONFLICT(organization_id,variant_id,lot_code,location_id) DO UPDATE SET lot_code=EXCLUDED.lot_code RETURNING id INTO lot;
    END IF;
    INSERT INTO public.inventory_movements(organization_id,variant_id,movement_type,quantity,reason,reference_type,reference_id,inventory_lot_id,inventory_location_id)
    VALUES(s.organization_id,v,'in',qty*unit_count,'Recebimento inicial via SmartScan','smartscan_session',s.id::text,lot,loc);
  END IF;
  UPDATE public.catalog_scan_sessions SET status='committed',committed_product_id=p,committed_variant_id=v,committed_at=now() WHERE id=s.id;
  RETURN QUERY SELECT p,v,false;
END $$;

REVOKE ALL ON FUNCTION public.smartscan_create_session(uuid,uuid), public.smartscan_prepare_analysis(uuid), public.smartscan_store_analysis(uuid,jsonb,text), public.smartscan_fail_analysis(uuid,text), public.smartscan_commit_catalog(uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smartscan_create_session(uuid,uuid), public.smartscan_prepare_analysis(uuid), public.smartscan_store_analysis(uuid,jsonb,text), public.smartscan_fail_analysis(uuid,text), public.smartscan_commit_catalog(uuid,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.smartscan_committed_images(_session_id uuid)
RETURNS TABLE(product_id uuid, image_id uuid, storage_path text, original_filename text, position integer) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.committed_product_id, i.id, i.storage_path, i.original_filename, i.position
  FROM public.catalog_scan_sessions s
  JOIN public.catalog_scan_images i ON i.session_id=s.id
  WHERE s.id=_session_id AND s.committed_product_id IS NOT NULL AND auth.uid() IS NOT NULL
    AND (public.is_platform_admin(auth.uid()) OR public.has_org_permission(auth.uid(), s.organization_id, 'catalog.manage'))
  ORDER BY i.position
$$;
REVOKE ALL ON FUNCTION public.smartscan_committed_images(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smartscan_committed_images(uuid) TO authenticated;
