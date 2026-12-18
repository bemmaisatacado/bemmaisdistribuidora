-- Grocery capture reuses the existing ledger and SmartScan lot/location model.
-- No finance grants, prices, costs, reservations or automatic package conversion.
CREATE TABLE IF NOT EXISTS public.inventory_locations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
 code text NOT NULL,name text NOT NULL,is_active boolean NOT NULL DEFAULT true,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),UNIQUE(organization_id,code)
);
CREATE TABLE IF NOT EXISTS public.inventory_lots (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
 variant_id uuid NOT NULL REFERENCES public.product_variants(id) ON DELETE RESTRICT,
 location_id uuid REFERENCES public.inventory_locations(id) ON DELETE SET NULL,
 lot_code text,manufactured_at date,expires_at date,unit_cost numeric(12,4) CHECK(unit_cost IS NULL OR unit_cost>=0),
 created_by uuid DEFAULT auth.uid(),created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(organization_id,variant_id,lot_code,location_id)
);
-- A real expiry may be known while the printed lot is unknown. Never invent a lot code.
ALTER TABLE public.inventory_lots ALTER COLUMN lot_code DROP NOT NULL;
ALTER TABLE public.inventory_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_lots ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.inventory_locations,public.inventory_lots TO authenticated;
CREATE POLICY "grocery locations admin" ON public.inventory_locations FOR SELECT TO authenticated USING(public.is_platform_admin(auth.uid()));
CREATE POLICY "grocery lots admin" ON public.inventory_lots FOR SELECT TO authenticated USING(public.is_platform_admin(auth.uid()));
CREATE POLICY "grocery locations editor boundary" ON public.inventory_locations AS RESTRICTIVE FOR ALL TO authenticated USING(NOT public.is_catalog_editor(auth.uid())) WITH CHECK(NOT public.is_catalog_editor(auth.uid()));
CREATE POLICY "grocery lots editor boundary" ON public.inventory_lots AS RESTRICTIVE FOR ALL TO authenticated USING(NOT public.is_catalog_editor(auth.uid())) WITH CHECK(NOT public.is_catalog_editor(auth.uid()));
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.inventory_lots'::regclass AND tgname='audit_inventory_lots') THEN
 CREATE TRIGGER audit_inventory_lots AFTER INSERT OR UPDATE OR DELETE ON public.inventory_lots FOR EACH ROW EXECUTE FUNCTION public.audit_row_change(); END IF;
END $$;
ALTER TABLE public.inventory_movements ADD COLUMN IF NOT EXISTS inventory_lot_id uuid REFERENCES public.inventory_lots(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS inventory_lots_expiry_idx ON public.inventory_lots(organization_id,expires_at) WHERE expires_at IS NOT NULL;
CREATE OR REPLACE FUNCTION public.catalog_capture_valid_gtin(value text) RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=public,pg_temp AS $$
DECLARE n integer:=length(value); i integer; checksum integer:=0;
BEGIN
 IF value!~'^[0-9]+$' OR n NOT IN(8,12,13,14) THEN RETURN false; END IF;
 FOR i IN 1..n-1 LOOP checksum:=checksum+substr(value,i,1)::integer*CASE WHEN (n-i)%2=1 THEN 3 ELSE 1 END; END LOOP;
 RETURN (10-checksum%10)%10=right(value,1)::integer;
END $$;
REVOKE ALL ON FUNCTION public.catalog_capture_valid_gtin(text) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.commit_catalog_capture(_key uuid,_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE org uuid; sess public.catalog_scan_sessions%ROWTYPE; fingerprint text; product uuid; variant uuid;
 item jsonb; attrs jsonb; qty integer; variants jsonb:='[]'; first_variant uuid; lot uuid; expiry date; barcode_value text; pack text; pack_count integer; total integer:=0; variant_count integer:=0;
BEGIN
 IF auth.uid() IS NULL OR NOT public.can_manage_master_catalog(auth.uid()) THEN RAISE EXCEPTION 'CATALOG_CAPTURE_FORBIDDEN'; END IF;
 SELECT id INTO STRICT org FROM public.organizations WHERE is_platform AND status='active';
 IF _key IS NULL OR _payload IS NULL OR jsonb_typeof(_payload)<>'object' OR
 EXISTS(SELECT 1 FROM jsonb_object_keys(_payload) k WHERE k NOT IN ('name','description','shortDescription','reference','brandId','categoryId','variants')) OR
 length(btrim(coalesce(_payload->>'name','')))<2 OR length(_payload->>'name')>180 OR
 length(coalesce(_payload->>'description',''))>8000 OR length(coalesce(_payload->>'shortDescription',''))>320 OR
 length(coalesce(_payload->>'reference',''))>180 OR jsonb_typeof(_payload->'variants') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'CATALOG_CAPTURE_INVALID'; END IF;
 IF jsonb_array_length(_payload->'variants') NOT BETWEEN 1 AND 40 THEN RAISE EXCEPTION 'CATALOG_CAPTURE_INVALID'; END IF;
 IF nullif(_payload->>'categoryId','') IS NOT NULL THEN
  IF NOT EXISTS(WITH RECURSIVE ancestors AS (SELECT id,parent_id,slug,name FROM public.categories WHERE id=(_payload->>'categoryId')::uuid UNION ALL SELECT c.id,c.parent_id,c.slug,c.name FROM public.categories c JOIN ancestors a ON a.parent_id=c.id) SELECT 1 FROM ancestors WHERE slug='supermercado') THEN RAISE EXCEPTION 'CATALOG_CAPTURE_CATEGORY_INVALID'; END IF;
  IF EXISTS(WITH RECURSIVE ancestors AS (SELECT id,parent_id,slug,name FROM public.categories WHERE id=(_payload->>'categoryId')::uuid UNION ALL SELECT c.id,c.parent_id,c.slug,c.name FROM public.categories c JOIN ancestors a ON a.parent_id=c.id) SELECT 1 FROM ancestors WHERE name ILIKE '%hortifruti%') THEN RAISE EXCEPTION 'CATALOG_CAPTURE_CATEGORY_INVALID'; END IF;
 END IF;
 fingerprint:=encode(sha256(convert_to(_payload::text,'UTF8')),'hex');
 INSERT INTO public.catalog_scan_sessions(organization_id,created_by,idempotency_key,analysis_model,analysis)
 VALUES(org,auth.uid(),_key,'catalog_capture_v1',jsonb_build_object('fingerprint',fingerprint)) ON CONFLICT(organization_id,idempotency_key) DO NOTHING;
 SELECT * INTO STRICT sess FROM public.catalog_scan_sessions WHERE organization_id=org AND idempotency_key=_key FOR UPDATE;
 IF sess.created_by<>auth.uid() OR sess.analysis_model IS DISTINCT FROM 'catalog_capture_v1' OR sess.analysis->>'fingerprint' IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'CATALOG_CAPTURE_CONFLICT'; END IF;
 IF sess.status='committed' THEN RETURN jsonb_build_object('productId',sess.committed_product_id,'stockQuantity',coalesce((sess.analysis->>'stockQuantity')::integer,0),'replayed',true); END IF;
 -- Lock identity to prevent two quick captures creating the same master simultaneously.
 PERFORM pg_advisory_xact_lock(hashtextextended('catalog-capture:'||lower(regexp_replace(btrim(_payload->>'name'),'\s+',' ','g'))||':'||coalesce(_payload->>'brandId',''),0));
 IF EXISTS(SELECT 1 FROM public.products p WHERE p.owner_organization_id IS NULL AND
 ((lower(regexp_replace(btrim(p.name),'\s+',' ','g'))=lower(regexp_replace(btrim(_payload->>'name'),'\s+',' ','g')) AND p.brand_id IS NOT DISTINCT FROM nullif(_payload->>'brandId','')::uuid)
 OR (nullif(btrim(_payload->>'reference'),'') IS NOT NULL AND p.brand_id=nullif(_payload->>'brandId','')::uuid AND lower(btrim(p.reference))=lower(btrim(_payload->>'reference')))))
 THEN RAISE EXCEPTION 'CATALOG_CAPTURE_DUPLICATE'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(_payload->'variants') LOOP
  IF jsonb_typeof(item)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(item) k WHERE k NOT IN ('attributes','quantity','unitCode','unitsPerPackage','barcode','lotCode','expiresAt')) OR jsonb_typeof(item->'attributes') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'CATALOG_CAPTURE_INVALID'; END IF;
  pack:=nullif(item->>'unitCode',''); pack_count:=nullif(item->>'unitsPerPackage','')::integer;
  barcode_value:=nullif(btrim(item->>'barcode'),'');
  IF pack IS NOT NULL AND pack NOT IN('unit','package','box','bundle') THEN RAISE EXCEPTION 'CATALOG_CAPTURE_INVALID'; END IF;
  IF pack_count IS NOT NULL AND (pack_count NOT BETWEEN 1 AND 1000000 OR pack IS NULL OR (pack='unit' AND pack_count<>1)) THEN RAISE EXCEPTION 'CATALOG_CAPTURE_INVALID'; END IF;
  IF barcode_value IS NOT NULL AND NOT public.catalog_capture_valid_gtin(barcode_value) THEN RAISE EXCEPTION 'CATALOG_BARCODE_INVALID'; END IF;
  IF length(coalesce(item->>'lotCode',''))>80 THEN RAISE EXCEPTION 'CATALOG_CAPTURE_INVALID'; END IF;
  expiry:=NULL;
  IF nullif(item->>'expiresAt','') IS NOT NULL THEN
   IF (item->>'expiresAt')!~'^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'CATALOG_CAPTURE_INVALID'; END IF;
   expiry:=(item->>'expiresAt')::date;
   IF to_char(expiry,'YYYY-MM-DD')<>item->>'expiresAt' THEN RAISE EXCEPTION 'CATALOG_CAPTURE_INVALID'; END IF;
  END IF;
  attrs:=item->'attributes';
  IF pack IS NOT NULL THEN attrs:=attrs||jsonb_build_object('embalagem',pack); END IF;
  IF pack_count IS NOT NULL THEN attrs:=attrs||jsonb_build_object('unidades_por_embalagem',pack_count::text); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(attrs))>20 OR EXISTS(SELECT 1 FROM jsonb_each(attrs) a WHERE a.key!~'^[a-z][a-z0-9_]{0,59}$' OR a.key IN ('constructor','prototype','__proto__') OR jsonb_typeof(a.value)<>'string' OR length(btrim(a.value#>>'{}')) NOT BETWEEN 1 AND 160) THEN RAISE EXCEPTION 'CATALOG_CAPTURE_INVALID'; END IF;
  qty:=NULL;
  IF item->'quantity' IS NOT NULL AND item->'quantity'<>'null'::jsonb THEN
   IF jsonb_typeof(item->'quantity')<>'number' OR (item->>'quantity')!~'^\d+$' OR (item->>'quantity')::numeric NOT BETWEEN 0 AND 1000000 THEN RAISE EXCEPTION 'CATALOG_CAPTURE_INVALID'; END IF;
   qty:=(item->>'quantity')::integer;
  END IF;
  IF qty>0 AND pack IS NULL THEN RAISE EXCEPTION 'CATALOG_PACKAGING_REQUIRED'; END IF;
  IF qty>0 AND expiry IS NOT NULL AND expiry<(now() AT TIME ZONE 'America/Sao_Paulo')::date THEN RAISE EXCEPTION 'CATALOG_EXPIRY_INVALID'; END IF;
  IF qty>0 AND NOT public.is_platform_admin(auth.uid()) AND NOT public.has_org_permission(auth.uid(),org,'inventory.intake.create') THEN RAISE EXCEPTION 'CATALOG_CAPTURE_FORBIDDEN'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(variants) v WHERE v->'attributes'=attrs) THEN RAISE EXCEPTION 'CATALOG_CAPTURE_INVALID'; END IF;
  variants:=variants||jsonb_build_array(jsonb_build_object('attributes',attrs,'gtin',barcode_value));
 END LOOP;
 product:=public.create_product_master(_name=>_payload->>'name',_slug=>'produto-'||_key::text,
 _description=>_payload->>'description',_short_description=>_payload->>'shortDescription',
 _category_id=>nullif(_payload->>'categoryId','')::uuid,_brand_id=>nullif(_payload->>'brandId','')::uuid,_reference=>_payload->>'reference',_variants=>variants);
 FOR item IN SELECT value FROM jsonb_array_elements(_payload->'variants') ORDER BY (value->'attributes')::text LOOP
  attrs:=item->'attributes'; pack:=nullif(item->>'unitCode',''); pack_count:=nullif(item->>'unitsPerPackage','')::integer;
  IF pack IS NOT NULL THEN attrs:=attrs||jsonb_build_object('embalagem',pack); END IF;
  IF pack_count IS NOT NULL THEN attrs:=attrs||jsonb_build_object('unidades_por_embalagem',pack_count::text); END IF;
  SELECT v.id INTO STRICT variant FROM public.product_variants v WHERE v.product_id=product AND v.attributes=attrs;
  UPDATE public.product_variants SET metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('catalog_capture',jsonb_build_object('inventory_unit','presentation','package_unit',pack,'units_per_package',pack_count)) WHERE id=variant;
  first_variant:=coalesce(first_variant,variant); variant_count:=variant_count+1;
  qty:=nullif(item->>'quantity','')::integer;
  IF qty>0 THEN
   lot:=NULL;
   IF nullif(btrim(item->>'lotCode'),'') IS NOT NULL OR nullif(item->>'expiresAt','') IS NOT NULL THEN
    INSERT INTO public.inventory_lots(organization_id,variant_id,lot_code,expires_at,created_by)
    VALUES(org,variant,nullif(btrim(item->>'lotCode'),''),nullif(item->>'expiresAt','')::date,auth.uid()) RETURNING id INTO lot;
   END IF;
   INSERT INTO public.inventory_movements(organization_id,variant_id,movement_type,quantity,reason,reference_type,reference_id,created_by,inventory_lot_id)
   VALUES(org,variant,'in',qty,'Contagem física inicial confirmada no cadastro rápido','catalog_capture',sess.id::text,auth.uid(),lot);
   total:=total+qty;
  END IF;
 END LOOP;
 UPDATE public.catalog_scan_sessions SET status='committed',committed_product_id=product,committed_variant_id=first_variant,
 committed_at=now(),updated_at=now(),analysis=analysis||jsonb_build_object('stockQuantity',total,'variants',_payload->'variants','variantCount',variant_count)
 WHERE id=sess.id;
 RETURN jsonb_build_object('productId',product,'stockQuantity',total,'replayed',false);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'CATALOG_BARCODE_CONFLICT';
 WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation THEN RAISE EXCEPTION 'CATALOG_CAPTURE_INVALID';
END $$;
REVOKE ALL ON FUNCTION public.commit_catalog_capture(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.commit_catalog_capture(uuid,jsonb) TO authenticated;


-- Grocery taxonomy only. Existing categories/products are preserved; no produce category is added.
DO $$ DECLARE root uuid; label text; slug_value text;
BEGIN
 SELECT id INTO root FROM public.categories WHERE slug='supermercado';
 IF root IS NULL THEN INSERT INTO public.categories(name,slug,sort_order) VALUES('Supermercado','supermercado',0) RETURNING id INTO root; END IF;
 FOREACH label IN ARRAY ARRAY['Mercearia','Bebidas','Limpeza','Higiene e beleza','Cuidados infantis','Pet','Utilidades domésticas','Refrigerados','Congelados'] LOOP
  slug_value:='supermercado-'||CASE label WHEN 'Utilidades domésticas' THEN 'utilidades-domesticas' ELSE lower(replace(label,' ','-')) END;
  IF NOT EXISTS(SELECT 1 FROM public.categories WHERE parent_id=root AND name=label) THEN
   INSERT INTO public.categories(parent_id,name,slug,sort_order) VALUES(root,label,regexp_replace(slug_value,'[^a-z0-9-]','','g'),0);
  END IF;
 END LOOP;
END $$;
