-- Narrow catalog capture. No prices, offers, orders, financial access or generic stock permission.
INSERT INTO public.permissions(key,description) VALUES ('inventory.intake.create','Registrar somente contagem inicial de SKU novo no cadastro rápido da plataforma') ON CONFLICT DO NOTHING;
INSERT INTO public.role_permissions(role_key,permission_key) VALUES ('platform_catalog_editor','inventory.intake.create') ON CONFLICT DO NOTHING;
-- Reuse the existing SmartScan session identity, without the legacy media/price workflow.
CREATE TABLE IF NOT EXISTS public.catalog_scan_sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
 created_by uuid NOT NULL DEFAULT auth.uid(), idempotency_key uuid NOT NULL DEFAULT gen_random_uuid(),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','processing','review','committed','failed')),
 analysis jsonb, analysis_model text, analysis_error text, analysis_attempts integer NOT NULL DEFAULT 0 CHECK(analysis_attempts>=0),
 committed_product_id uuid REFERENCES public.products(id) ON DELETE RESTRICT,
 committed_variant_id uuid REFERENCES public.product_variants(id) ON DELETE RESTRICT,
 committed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(organization_id,idempotency_key)
);
ALTER TABLE public.catalog_scan_sessions ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.catalog_scan_sessions TO authenticated;
CREATE POLICY "catalog capture own read" ON public.catalog_scan_sessions FOR SELECT TO authenticated
 USING (public.is_platform_admin(auth.uid()) OR (created_by=auth.uid() AND analysis_model='catalog_capture_v1' AND public.is_catalog_editor(auth.uid())));
CREATE POLICY "catalog capture editor insert boundary" ON public.catalog_scan_sessions AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK(NOT public.is_catalog_editor(auth.uid()));
CREATE POLICY "catalog capture editor update boundary" ON public.catalog_scan_sessions AS RESTRICTIVE FOR UPDATE TO authenticated USING(NOT public.is_catalog_editor(auth.uid())) WITH CHECK(NOT public.is_catalog_editor(auth.uid()));
CREATE POLICY "catalog capture editor delete boundary" ON public.catalog_scan_sessions AS RESTRICTIVE FOR DELETE TO authenticated USING(NOT public.is_catalog_editor(auth.uid()));
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.catalog_scan_sessions'::regclass AND tgname='audit_catalog_scan_sessions') THEN
 CREATE TRIGGER audit_catalog_scan_sessions AFTER INSERT OR UPDATE OR DELETE ON public.catalog_scan_sessions FOR EACH ROW EXECUTE FUNCTION public.audit_row_change(); END IF;
END $$;
CREATE UNIQUE INDEX inventory_catalog_capture_once_idx ON public.inventory_movements(reference_id,variant_id)
 WHERE reference_type='catalog_capture';
CREATE OR REPLACE FUNCTION public.commit_catalog_capture(_key uuid,_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE org uuid; sess public.catalog_scan_sessions%ROWTYPE; fingerprint text; product uuid; variant uuid;
 item jsonb; attrs jsonb; qty integer; variants jsonb:='[]'; first_variant uuid; total integer:=0; variant_count integer:=0;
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
  IF jsonb_typeof(item)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(item) k WHERE k NOT IN ('attributes','quantity')) OR jsonb_typeof(item->'attributes') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'CATALOG_CAPTURE_INVALID'; END IF;
  attrs:=item->'attributes';
  IF (SELECT count(*) FROM jsonb_object_keys(attrs))>20 OR EXISTS(SELECT 1 FROM jsonb_each(attrs) a WHERE a.key!~'^[a-z][a-z0-9_]{0,59}$' OR a.key IN ('constructor','prototype','__proto__') OR jsonb_typeof(a.value)<>'string' OR length(btrim(a.value#>>'{}')) NOT BETWEEN 1 AND 160) THEN RAISE EXCEPTION 'CATALOG_CAPTURE_INVALID'; END IF;
  qty:=NULL;
  IF item->'quantity' IS NOT NULL AND item->'quantity'<>'null'::jsonb THEN
   IF jsonb_typeof(item->'quantity')<>'number' OR (item->>'quantity')!~'^\d+$' OR (item->>'quantity')::numeric NOT BETWEEN 0 AND 1000000 THEN RAISE EXCEPTION 'CATALOG_CAPTURE_INVALID'; END IF;
   qty:=(item->>'quantity')::integer;
  END IF;
  IF qty>0 AND NOT public.is_platform_admin(auth.uid()) AND NOT public.has_org_permission(auth.uid(),org,'inventory.intake.create') THEN RAISE EXCEPTION 'CATALOG_CAPTURE_FORBIDDEN'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(variants) v WHERE v->'attributes'=attrs) THEN RAISE EXCEPTION 'CATALOG_CAPTURE_INVALID'; END IF;
  variants:=variants||jsonb_build_array(jsonb_build_object('attributes',attrs));
 END LOOP;
 product:=public.create_product_master(_name=>_payload->>'name',_slug=>'produto-'||_key::text,
 _description=>_payload->>'description',_short_description=>_payload->>'shortDescription',
 _category_id=>nullif(_payload->>'categoryId','')::uuid,_brand_id=>nullif(_payload->>'brandId','')::uuid,_reference=>_payload->>'reference',_variants=>variants);
 FOR item IN SELECT value FROM jsonb_array_elements(_payload->'variants') ORDER BY (value->'attributes')::text LOOP
  SELECT v.id INTO STRICT variant FROM public.product_variants v WHERE v.product_id=product AND v.attributes=item->'attributes';
  first_variant:=coalesce(first_variant,variant); variant_count:=variant_count+1;
  qty:=nullif(item->>'quantity','')::integer;
  IF qty>0 THEN
   INSERT INTO public.inventory_movements(organization_id,variant_id,movement_type,quantity,reason,reference_type,reference_id,created_by)
   VALUES(org,variant,'in',qty,'Contagem física inicial confirmada no cadastro rápido','catalog_capture',sess.id::text,auth.uid());
   total:=total+qty;
  END IF;
 END LOOP;
 UPDATE public.catalog_scan_sessions SET status='committed',committed_product_id=product,committed_variant_id=first_variant,
 committed_at=now(),updated_at=now(),analysis=analysis||jsonb_build_object('stockQuantity',total,'variants',_payload->'variants','variantCount',variant_count)
 WHERE id=sess.id;
 RETURN jsonb_build_object('productId',product,'stockQuantity',total,'replayed',false);
END $$;
REVOKE ALL ON FUNCTION public.commit_catalog_capture(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.commit_catalog_capture(uuid,jsonb) TO authenticated;

-- Real reusable reference data, with the historical PL/pgSQL ambiguity resolved locally.
-- Initial reusable catalog master data. This seed intentionally creates no products, variants or commercial relationships.
DO $$
#variable_conflict use_column
DECLARE
  root_calcados uuid; root_vestuario uuid; root_acessorios uuid; category_id uuid; seed record;
  normalized_name text;
BEGIN
  -- Brands are found by the same trimmed/case-insensitive normalization used by quick creation.
  FOREACH normalized_name IN ARRAY ARRAY['Nike','Adidas','New Balance','Asics','Vans','Puma','Fila','Mizuno','Olympikus','Reebok','Converse','Under Armour'] LOOP
    IF NOT EXISTS (SELECT 1 FROM public.brands b WHERE lower(regexp_replace(btrim(b.name), '\s+', ' ', 'g')) = lower(normalized_name)) THEN
      INSERT INTO public.brands(name, slug, is_active) VALUES (normalized_name, lower(replace(normalized_name, ' ', '-')), true);
    END IF;
  END LOOP;

  -- Root categories and children are identified by normalized name plus parent, not only by slug.
  SELECT id INTO root_calcados FROM public.categories WHERE parent_id IS NULL AND lower(regexp_replace(btrim(name), '\s+', ' ', 'g'))='calçados' LIMIT 1;
  IF root_calcados IS NULL THEN INSERT INTO public.categories(name,slug,sort_order) VALUES ('Calçados','calcados',10) RETURNING id INTO root_calcados; END IF;
  SELECT id INTO root_vestuario FROM public.categories WHERE parent_id IS NULL AND lower(regexp_replace(btrim(name), '\s+', ' ', 'g'))='vestuário' LIMIT 1;
  IF root_vestuario IS NULL THEN INSERT INTO public.categories(name,slug,sort_order) VALUES ('Vestuário','vestuario',20) RETURNING id INTO root_vestuario; END IF;
  SELECT id INTO root_acessorios FROM public.categories WHERE parent_id IS NULL AND lower(regexp_replace(btrim(name), '\s+', ' ', 'g'))='acessórios' LIMIT 1;
  IF root_acessorios IS NULL THEN INSERT INTO public.categories(name,slug,sort_order) VALUES ('Acessórios','acessorios',30) RETURNING id INTO root_acessorios; END IF;

  FOR seed IN SELECT * FROM (VALUES
    (root_calcados,'Tênis','calcados-tenis',10),(root_calcados,'Sapatos','calcados-sapatos',20),(root_calcados,'Sandálias','calcados-sandalias',30),(root_calcados,'Chinelos','calcados-chinelos',40),(root_calcados,'Botas','calcados-botas',50),(root_calcados,'Sapatilhas','calcados-sapatilhas',60),
    (root_vestuario,'Camisetas','vestuario-camisetas',10),(root_vestuario,'Camisas','vestuario-camisas',20),(root_vestuario,'Calças','vestuario-calcas',30),(root_vestuario,'Shorts','vestuario-shorts',40),(root_vestuario,'Bermudas','vestuario-bermudas',50),(root_vestuario,'Moletons','vestuario-moletons',60),(root_vestuario,'Jaquetas','vestuario-jaquetas',70),(root_vestuario,'Vestidos','vestuario-vestidos',80),(root_vestuario,'Saias','vestuario-saias',90),(root_vestuario,'Conjuntos','vestuario-conjuntos',100),
    (root_acessorios,'Bonés','acessorios-bones',10),(root_acessorios,'Bolsas','acessorios-bolsas',20),(root_acessorios,'Mochilas','acessorios-mochilas',30),(root_acessorios,'Carteiras','acessorios-carteiras',40),(root_acessorios,'Cintos','acessorios-cintos',50),(root_acessorios,'Meias','acessorios-meias',60)
  ) AS rows(parent_id,name,slug,sort_order) LOOP
    SELECT id INTO category_id FROM public.categories WHERE parent_id=seed.parent_id AND lower(regexp_replace(btrim(name), '\s+', ' ', 'g'))=lower(seed.name) LIMIT 1;
    IF category_id IS NULL THEN INSERT INTO public.categories(parent_id,name,slug,sort_order) VALUES (seed.parent_id,seed.name,seed.slug,seed.sort_order); END IF;
  END LOOP;

  -- Footwear: select only the applicable options per future product; the seed never creates combinations.
  FOR category_id IN SELECT id FROM public.categories WHERE parent_id=root_calcados LOOP
    INSERT INTO public.category_attributes(category_id,name,code,type,options,is_required,is_variant,sort_order) VALUES
      (category_id,'Tamanho','tamanho','select','["33","34","35","36","37","38","39","40","41","42","43","44","45","46"]'::jsonb,true,true,10),
      (category_id,'Cor','cor','color','["Preto","Branco","Cinza","Bege","Marrom","Azul","Azul-marinho","Verde","Vermelho","Rosa","Roxo","Amarelo","Laranja","Off-white","Caramelo"]'::jsonb,true,true,20)
    ON CONFLICT (category_id,code) DO NOTHING;
  END LOOP;
  SELECT id INTO category_id FROM public.categories WHERE parent_id=root_calcados AND lower(name)='tênis' LIMIT 1;
  INSERT INTO public.category_attributes(category_id,name,code,type,options,is_required,is_variant,sort_order) VALUES
    (category_id,'Material','material','text','[]'::jsonb,false,false,30)
  ON CONFLICT (category_id,code) DO NOTHING;

  -- Apparel uses its own alphabetic size scale and the reusable color vocabulary.
  FOR category_id IN SELECT id FROM public.categories WHERE parent_id=root_vestuario LOOP
    INSERT INTO public.category_attributes(category_id,name,code,type,options,is_required,is_variant,sort_order) VALUES
      (category_id,'Tamanho','tamanho','select','["PP","P","M","G","GG","XG","XGG"]'::jsonb,true,true,10),
      (category_id,'Cor','cor','color','["Preto","Branco","Cinza","Bege","Marrom","Azul","Azul-marinho","Verde","Vermelho","Rosa","Roxo","Amarelo","Laranja","Off-white","Caramelo"]'::jsonb,true,true,20)
    ON CONFLICT (category_id,code) DO NOTHING;
  END LOOP;

  -- Accessories remain flexible: only attributes that naturally vary are axes.
  FOR category_id IN SELECT id FROM public.categories WHERE parent_id=root_acessorios AND lower(name) IN ('bonés','bolsas','mochilas','carteiras') LOOP
    INSERT INTO public.category_attributes(category_id,name,code,type,options,is_required,is_variant,sort_order) VALUES
      (category_id,'Cor','cor','color','["Preto","Branco","Cinza","Bege","Marrom","Azul","Azul-marinho","Verde","Vermelho","Rosa","Roxo","Amarelo","Laranja","Off-white","Caramelo"]'::jsonb,true,true,10)
    ON CONFLICT (category_id,code) DO NOTHING;
  END LOOP;
  FOR category_id IN SELECT id FROM public.categories WHERE parent_id=root_acessorios AND lower(name) IN ('cintos','meias') LOOP
    INSERT INTO public.category_attributes(category_id,name,code,type,options,is_required,is_variant,sort_order) VALUES
      (category_id,'Tamanho','tamanho','select','["PP","P","M","G","GG","XG","XGG"]'::jsonb,true,true,10),
      (category_id,'Cor','cor','color','["Preto","Branco","Cinza","Bege","Marrom","Azul","Azul-marinho","Verde","Vermelho","Rosa","Roxo","Amarelo","Laranja","Off-white","Caramelo"]'::jsonb,true,true,20)
    ON CONFLICT (category_id,code) DO NOTHING;
  END LOOP;
END $$;
