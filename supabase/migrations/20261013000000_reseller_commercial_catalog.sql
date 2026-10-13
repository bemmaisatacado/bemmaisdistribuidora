-- NOT EXECUTED. Prepared incremental SQL, not a historical migration.
-- Apply before commercial_checkout.sql only in an authorized disposable environment.
-- No tables, no public storefront projections, no pricing-rule grants.
CREATE OR REPLACE FUNCTION public.internal_resolve_purchase_price(_offer_variant_id uuid, _modality commercial_modality, _buyer_org uuid DEFAULT NULL)
RETURNS TABLE(supply_cost numeric, platform_amount numeric, reseller_cost numeric, rule_id uuid)
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE _cost numeric; _sup uuid; _prod uuid; _cat uuid; _brand uuid; _var uuid; _r pricing_rules; _amt numeric := 0; _t jsonb;
BEGIN
  SELECT sov.supply_cost, sov.organization_id, sov.variant_id, p.id, p.category_id, p.brand_id
    INTO _cost, _sup, _var, _prod, _cat, _brand
    FROM supplier_offer_variants sov JOIN product_variants v ON v.id = sov.variant_id JOIN products p ON p.id = v.product_id
    WHERE sov.id = _offer_variant_id;
  IF _cost IS NULL THEN RETURN; END IF;
  SELECT * INTO _r FROM pricing_rules r
   WHERE r.is_active AND (r.starts_at IS NULL OR r.starts_at <= now()) AND (r.ends_at IS NULL OR r.ends_at > now())
     AND (r.modality IS NULL OR r.modality = _modality)
     AND ( r.scope = 'global' OR r.scope = 'modality'
        OR (r.scope = 'promotion')
        OR (r.scope = 'variant' AND r.scope_id = _var) OR (r.scope = 'product' AND r.scope_id = _prod)
        OR (r.scope = 'brand' AND r.scope_id = _brand) OR (r.scope = 'category' AND r.scope_id = _cat)
        OR (r.scope = 'supplier' AND r.scope_id = _sup) OR (r.scope = 'organization' AND r.scope_id = _buyer_org))
   ORDER BY CASE r.scope WHEN 'promotion' THEN 0 WHEN 'variant' THEN 1 WHEN 'product' THEN 2 WHEN 'organization' THEN 3
     WHEN 'brand' THEN 4 WHEN 'category' THEN 5 WHEN 'supplier' THEN 6 WHEN 'modality' THEN 7 ELSE 8 END, r.priority DESC, r.created_at DESC
   LIMIT 1;
  IF _r.id IS NOT NULL THEN
    IF _r.rule_type = 'percent' THEN _amt := round(_cost * _r.value / 100, 2);
    ELSIF _r.rule_type = 'fixed' THEN _amt := _r.value;
    ELSE
      SELECT t INTO _t FROM jsonb_array_elements(_r.tiers) t
       WHERE _cost >= COALESCE((t->>'min')::numeric, 0) AND (t->>'max' IS NULL OR _cost < (t->>'max')::numeric) LIMIT 1;
      IF _t IS NOT NULL THEN
        _amt := CASE WHEN _t->>'type' = 'fixed' THEN (_t->>'value')::numeric ELSE round(_cost * (_t->>'value')::numeric / 100, 2) END;
      END IF;
    END IF;
  END IF;
  RETURN QUERY SELECT _cost, _amt, _cost + _amt, _r.id;
END; $$;
REVOKE ALL ON FUNCTION public.internal_resolve_purchase_price(uuid,public.commercial_modality,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the private resolver API and its platform-only authorization.
CREATE OR REPLACE FUNCTION public.resolve_platform_price(_offer_variant_id uuid,_modality public.commercial_modality,_buyer_org uuid DEFAULT NULL)
RETURNS TABLE(supply_cost numeric,platform_amount numeric,reseller_cost numeric,rule_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF auth.uid() IS NOT NULL AND NOT public.is_platform_admin(auth.uid()) THEN RAISE EXCEPTION 'forbidden'; END IF;
 RETURN QUERY SELECT * FROM public.internal_resolve_purchase_price(_offer_variant_id,_modality,_buyer_org);
END $$;

CREATE OR REPLACE FUNCTION public.internal_purchase_access(_org uuid,_store uuid,_modality public.commercial_modality DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_org_member(auth.uid(),_org)
 OR NOT public.has_org_permission(auth.uid(),_org,'stores.manage')
 OR NOT EXISTS(SELECT 1 FROM public.organizations WHERE id=_org AND status='active')
 OR NOT EXISTS(SELECT 1 FROM public.stores WHERE id=_store AND organization_id=_org AND status='published')
 THEN RAISE EXCEPTION 'UNAUTHORIZED_PURCHASE'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.organization_capabilities WHERE organization_id=_org AND enabled AND
  CASE WHEN _modality IS NULL THEN capability IN ('use_dropshipping','buy_mixed_wholesale','buy_closed_grade')
  WHEN _modality='drop' THEN capability='use_dropshipping'
  WHEN _modality='mixed_wholesale' THEN capability='buy_mixed_wholesale'
  WHEN _modality='closed_grade' THEN capability='buy_closed_grade' ELSE false END)
 THEN RAISE EXCEPTION 'INVALID_MODALITY'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.internal_purchase_access(uuid,uuid,public.commercial_modality) FROM PUBLIC,anon,authenticated,service_role;

-- Group fields cannot be authored through generic offer updates or caller flags.
CREATE OR REPLACE FUNCTION public.guard_mixed_purchase_group()
RETURNS trigger LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
 IF (TG_OP='INSERT' AND NEW.mixed_config ? 'group') OR
    (TG_OP='UPDATE' AND (NEW.mixed_config->'group' IS DISTINCT FROM OLD.mixed_config->'group'
     OR ((NEW.mixed_config ? 'group' OR OLD.mixed_config ? 'group') AND NEW.organization_id IS DISTINCT FROM OLD.organization_id))) THEN
  IF current_user IS DISTINCT FROM pg_get_userbyid((SELECT proowner FROM pg_proc
   WHERE oid='public.configure_mixed_purchase_group(uuid,text,uuid[],integer)'::regprocedure))
  THEN RAISE EXCEPTION 'COMMERCIAL_GROUP_UNAUTHORIZED'; END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.configure_mixed_purchase_group(_supplier uuid,_key text,_offers uuid[],_minimum integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE o public.supplier_offers%ROWTYPE; ids uuid[]; old_ids uuid[]; declaration jsonb; sp public.supplier_profiles%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR NOT (public.is_platform_admin(auth.uid()) OR
  (public.is_org_member(auth.uid(),_supplier) AND public.has_org_permission(auth.uid(),_supplier,'catalog.manage')))
 THEN RAISE EXCEPTION 'COMMERCIAL_GROUP_UNAUTHORIZED'; END IF;
 IF _key IS NULL OR _key !~ '^[a-z0-9][a-z0-9_-]{0,63}$' OR _minimum IS NULL OR _minimum<1 OR _minimum>999999999
 OR _offers IS NULL OR cardinality(_offers)<1 OR cardinality(_offers)>100 OR array_position(_offers,NULL) IS NOT NULL
 THEN RAISE EXCEPTION 'COMMERCIAL_GROUP_CONFIGURATION_REQUIRED'; END IF;
 SELECT array_agg(id ORDER BY id) INTO ids FROM (SELECT DISTINCT unnest(_offers) id) x;
 IF cardinality(ids)<>cardinality(_offers) THEN RAISE EXCEPTION 'COMMERCIAL_GROUP_CONFIGURATION_REQUIRED'; END IF;
 -- One supplier-scoped namespace serializes membership changes, never all platform stock.
 PERFORM pg_advisory_xact_lock(hashtextextended('mixed-group:'||_supplier::text,0));
 PERFORM id FROM public.supplier_offers WHERE organization_id=_supplier ORDER BY id FOR UPDATE NOWAIT;
 SELECT * INTO sp FROM public.supplier_profiles WHERE organization_id=_supplier FOR SHARE NOWAIT;
 IF sp.organization_id IS NULL OR NOT ('mixed_wholesale'=ANY(sp.modalities)) OR
 NOT EXISTS(SELECT 1 FROM public.organizations WHERE id=_supplier AND status='active') OR
 NOT EXISTS(SELECT 1 FROM public.organization_capabilities WHERE organization_id=_supplier AND capability='supply_products' AND enabled)
 THEN RAISE EXCEPTION 'COMMERCIAL_GROUP_CONFIGURATION_REQUIRED'; END IF;
 SELECT array_agg(id ORDER BY id) INTO old_ids FROM public.supplier_offers
 WHERE organization_id=_supplier AND mixed_config->'group'->>'key'=_key;
 FOR o IN SELECT * FROM public.supplier_offers WHERE id=ANY(ids) ORDER BY id LOOP
  IF o.organization_id<>_supplier OR NOT ('mixed_wholesale'=ANY(o.modalities))
  OR o.mixed_config->'allowed' IS DISTINCT FROM 'true'::jsonb
  OR coalesce(o.mixed_config->>'min_qty','') !~ '^[1-9][0-9]{0,8}$'
  OR nullif(btrim(o.mixed_config->>'rules'),'') IS NOT NULL
  OR (o.mixed_config ? 'group' AND o.mixed_config->'group'->>'key' IS DISTINCT FROM _key)
  THEN RAISE EXCEPTION 'INCOMPATIBLE_COMMERCIAL_GROUP'; END IF;
  IF o.moq<1 OR _minimum<greatest(o.moq,(o.mixed_config->>'min_qty')::integer,coalesce(sp.min_quantity,1))
  THEN RAISE EXCEPTION 'COMMERCIAL_GROUP_MINIMUM_INVALID'; END IF;
 END LOOP;
 IF (SELECT count(*) FROM public.supplier_offers WHERE id=ANY(ids) AND organization_id=_supplier)<>cardinality(ids)
 THEN RAISE EXCEPTION 'INCOMPATIBLE_COMMERCIAL_GROUP'; END IF;
 declaration:=jsonb_build_object('key',_key,'supplier_id',_supplier,'revision',gen_random_uuid(),
  'offer_ids',to_jsonb(ids),'min_qty',_minimum,'authorized_by',auth.uid(),'authorized_at',now());
 UPDATE public.supplier_offers SET mixed_config=mixed_config-'group'
 WHERE organization_id=_supplier AND id=ANY(coalesce(old_ids,'{}'::uuid[])) AND NOT(id=ANY(ids));
 UPDATE public.supplier_offers SET mixed_config=jsonb_set(mixed_config,'{group}',declaration,true) WHERE id=ANY(ids);
 RETURN declaration;
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN RAISE EXCEPTION 'CHECKOUT_CONCURRENT_CHANGE';
END $$;
REVOKE ALL ON FUNCTION public.configure_mixed_purchase_group(uuid,text,uuid[],integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.configure_mixed_purchase_group(uuid,text,uuid[],integer) TO authenticated;
DROP TRIGGER IF EXISTS protect_mixed_purchase_group ON public.supplier_offers;
CREATE TRIGGER protect_mixed_purchase_group BEFORE INSERT OR UPDATE ON public.supplier_offers
 FOR EACH ROW EXECUTE FUNCTION public.guard_mixed_purchase_group();
REVOKE ALL ON FUNCTION public.guard_mixed_purchase_group() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.internal_mixed_group(_offer uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE o public.supplier_offers%ROWTYPE; member public.supplier_offers%ROWTYPE; g jsonb; ids uuid[];
BEGIN
 SELECT * INTO o FROM public.supplier_offers WHERE id=_offer;
 g:=o.mixed_config->'group';
 IF g IS NULL THEN RETURN NULL; END IF;
 IF jsonb_typeof(g) IS DISTINCT FROM 'object' OR g->>'supplier_id' IS DISTINCT FROM o.organization_id::text
 OR coalesce(g->>'key','') !~ '^[a-z0-9][a-z0-9_-]{0,63}$'
 OR coalesce(g->>'revision','') !~* '^[0-9a-f-]{36}$'
 OR coalesce(g->>'authorized_by','') !~* '^[0-9a-f-]{36}$' OR nullif(g->>'authorized_at','') IS NULL
 OR coalesce(g->>'min_qty','') !~ '^[1-9][0-9]{0,8}$'
 OR jsonb_typeof(g->'offer_ids') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'COMMERCIAL_GROUP_CONFIGURATION_REQUIRED'; END IF;
 SELECT array_agg(value::uuid ORDER BY value::uuid) INTO ids FROM jsonb_array_elements_text(g->'offer_ids');
 IF cardinality(ids) IS NULL OR cardinality(ids)>100 OR NOT(o.id=ANY(ids)) OR
 (SELECT count(DISTINCT id) FROM unnest(ids) id)<>cardinality(ids)
 THEN RAISE EXCEPTION 'INCOMPATIBLE_COMMERCIAL_GROUP'; END IF;
 IF (SELECT count(*) FROM public.supplier_offers WHERE id=ANY(ids))<>cardinality(ids)
 THEN RAISE EXCEPTION 'INCOMPATIBLE_COMMERCIAL_GROUP'; END IF;
 FOR member IN SELECT * FROM public.supplier_offers WHERE id=ANY(ids) ORDER BY id LOOP
  IF member.organization_id<>o.organization_id OR member.mixed_config->'group' IS DISTINCT FROM g
  OR member.status NOT IN ('approved','active') OR NOT ('mixed_wholesale'=ANY(member.modalities))
  OR member.mixed_config->'allowed' IS DISTINCT FROM 'true'::jsonb
  OR coalesce(member.mixed_config->>'min_qty','') !~ '^[1-9][0-9]{0,8}$'
  OR nullif(btrim(member.mixed_config->>'rules'),'') IS NOT NULL
  THEN RAISE EXCEPTION 'INCOMPATIBLE_COMMERCIAL_GROUP'; END IF;
  IF member.moq<1 OR (g->>'min_qty')::integer<greatest(member.moq,(member.mixed_config->>'min_qty')::integer)
  THEN RAISE EXCEPTION 'COMMERCIAL_GROUP_MINIMUM_INVALID'; END IF;
 END LOOP;
 RETURN g;
EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'COMMERCIAL_GROUP_CONFIGURATION_REQUIRED';
END $$;
REVOKE ALL ON FUNCTION public.internal_mixed_group(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Shared price/eligibility projection for catalog and checkout. No private money in DTO.
CREATE OR REPLACE FUNCTION public.internal_purchase_option(_org uuid,_listing uuid,_variant uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE l public.store_listings%ROWTYPE; o public.supplier_offers%ROWTYPE; sp public.supplier_profiles%ROWTYPE;
 ov public.supplier_offer_variants%ROWTYPE; price numeric; g jsonb; grade jsonb; minimum integer; n integer;
 gc public.grade_compositions%ROWTYPE; package_amount numeric; units bigint;
BEGIN
 SELECT * INTO l FROM public.store_listings WHERE id=_listing;
 PERFORM public.internal_purchase_access(_org,l.store_id,l.modality);
 IF l.organization_id<>_org OR l.offer_id IS NULL OR NOT l.is_published OR l.visibility<>'visible'
 OR NOT EXISTS(SELECT 1 FROM public.products WHERE id=l.product_id AND status IN ('approved','active'))
 OR NOT EXISTS(SELECT 1 FROM public.product_variants WHERE id=_variant AND product_id=l.product_id AND is_active)
 THEN RAISE EXCEPTION 'LISTING_UNAVAILABLE'; END IF;
 SELECT * INTO o FROM public.supplier_offers WHERE id=l.offer_id AND product_id=l.product_id AND status IN ('approved','active');
 SELECT * INTO sp FROM public.supplier_profiles WHERE organization_id=o.organization_id;
 SELECT * INTO ov FROM public.supplier_offer_variants WHERE offer_id=o.id AND variant_id=_variant AND is_active;
 IF o.id IS NULL OR sp.organization_id IS NULL OR ov.id IS NULL OR ov.organization_id<>o.organization_id
 OR NOT EXISTS(SELECT 1 FROM public.organizations WHERE id=o.organization_id AND status='active')
 OR NOT EXISTS(SELECT 1 FROM public.organization_capabilities WHERE organization_id=o.organization_id AND capability='supply_products' AND enabled)
 THEN RAISE EXCEPTION 'OFFER_UNAVAILABLE'; END IF;
 IF NOT(l.modality=ANY(o.modalities)) OR NOT(l.modality=ANY(sp.modalities)) THEN RAISE EXCEPTION 'INVALID_MODALITY'; END IF;
 IF o.moq<1 OR (sp.min_quantity IS NOT NULL AND sp.min_quantity<1)
 OR (sp.min_order_value IS NOT NULL AND sp.min_order_value<0) OR l.commercial_config ? 'moq'
 THEN RAISE EXCEPTION 'COMMERCIAL_CONFIGURATION_REQUIRED'; END IF;
 minimum:=o.moq;
 IF l.modality='drop' THEN
  IF NOT sp.supports_unit_sale OR o.drop_config->'allowed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'DROP_NOT_ALLOWED'; END IF;
  IF coalesce(o.drop_config->>'markup_percent','0') !~ '^[0-9]+([.][0-9]+)?$'
  THEN RAISE EXCEPTION 'COMMERCIAL_PRICE_CONFIGURATION_REQUIRED'; END IF;
  -- Existing config markup is not a substitute for an approved pricing rule.
  IF (coalesce(o.drop_config->>'markup_percent','0'))::numeric<>0 THEN RAISE EXCEPTION 'COMMERCIAL_PRICE_CONFIGURATION_REQUIRED'; END IF;
 ELSIF l.modality='mixed_wholesale' THEN
  IF o.mixed_config->'allowed' IS DISTINCT FROM 'true'::jsonb OR coalesce(o.mixed_config->>'min_qty','') !~ '^[1-9][0-9]{0,8}$'
  THEN RAISE EXCEPTION 'COMMERCIAL_CONFIGURATION_REQUIRED'; END IF;
  IF nullif(btrim(o.mixed_config->>'rules'),'') IS NOT NULL THEN RAISE EXCEPTION 'COMMERCIAL_RULE_UNSTRUCTURED'; END IF;
  g:=public.internal_mixed_group(o.id);
  minimum:=greatest(minimum,(o.mixed_config->>'min_qty')::integer,coalesce((g->>'min_qty')::integer,1));
 ELSIF l.modality='closed_grade' THEN
  SELECT count(*) INTO n FROM public.grade_compositions WHERE offer_id=o.id AND is_active;
  IF n<>1 THEN RAISE EXCEPTION 'GRADE_CONFIGURATION_REQUIRED'; END IF;
  SELECT * INTO gc FROM public.grade_compositions WHERE offer_id=o.id AND is_active;
  grade:=gc.items;
  IF jsonb_typeof(grade) IS DISTINCT FROM 'array' OR jsonb_array_length(grade)=0 THEN RAISE EXCEPTION 'GRADE_CONFIGURATION_REQUIRED'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(grade) x WHERE
   coalesce(x->>'variant_id','') !~* '^[0-9a-f-]{36}$' OR coalesce(x->>'qty','') !~ '^[1-9][0-9]{0,8}$')
  THEN RAISE EXCEPTION 'GRADE_CONFIGURATION_REQUIRED'; END IF;
  SELECT sum((x->>'qty')::bigint),count(DISTINCT x->>'variant_id') INTO units,n FROM jsonb_array_elements(grade) x;
  IF n<>jsonb_array_length(grade) OR units<>gc.total_units OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(grade) x WHERE x->>'variant_id'=_variant::text)
  THEN RAISE EXCEPTION 'GRADE_CONFIGURATION_REQUIRED'; END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(grade) x JOIN public.supplier_offer_variants sov
    ON sov.offer_id=o.id AND sov.variant_id=(x->>'variant_id')::uuid AND sov.is_active AND sov.organization_id=o.organization_id
    JOIN public.product_variants pv ON pv.id=sov.variant_id AND pv.product_id=o.product_id AND pv.is_active)<>n
  THEN RAISE EXCEPTION 'GRADE_CONFIGURATION_REQUIRED'; END IF;
  IF gc.price IS NOT NULL THEN
   SELECT sum(r.reseller_cost*(x->>'qty')::bigint) INTO package_amount FROM jsonb_array_elements(grade) x
   JOIN public.supplier_offer_variants sov ON sov.offer_id=o.id AND sov.variant_id=(x->>'variant_id')::uuid
   CROSS JOIN LATERAL public.internal_resolve_purchase_price(sov.id,l.modality,_org) r;
   IF package_amount IS DISTINCT FROM gc.price THEN RAISE EXCEPTION 'COMMERCIAL_PRICE_CONFLICT'; END IF;
  END IF;
 ELSE RAISE EXCEPTION 'INVALID_MODALITY'; END IF;
 SELECT reseller_cost INTO price FROM public.internal_resolve_purchase_price(ov.id,l.modality,_org);
 IF price IS NULL OR price<=0 OR round(price,2)<>price THEN RAISE EXCEPTION 'PRICE_UNAVAILABLE'; END IF;
 IF grade IS NOT NULL THEN
  SELECT jsonb_agg(jsonb_build_object('variant_id',x->>'variant_id','qty',(x->>'qty')::integer)) INTO grade
  FROM jsonb_array_elements(grade) x;
 END IF;
 RETURN jsonb_build_object('listingId',l.id,'offerId',o.id,'supplierId',o.organization_id,
  'supplierName',(SELECT name FROM public.organizations WHERE id=o.organization_id),
  'storeId',l.store_id,'modality',l.modality,'purchasePrice',price::numeric(12,2)::text,'minimum',minimum,'eligible',true,
  'supplierMinimum',sp.min_quantity,'supplierMinimumValue',sp.min_order_value::text,
  'group',CASE WHEN g IS NULL THEN NULL ELSE jsonb_build_object('id',g->>'key','revision',g->>'revision',
    'offerIds',g->'offer_ids','minimum',(g->>'min_qty')::integer) END,'grade',grade);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RAISE EXCEPTION 'COMMERCIAL_CONFIGURATION_REQUIRED';
END $$;
REVOKE ALL ON FUNCTION public.internal_purchase_option(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.reseller_purchase_catalog(_organization_id uuid,_store_id uuid,_search text DEFAULT '',_page integer DEFAULT 1,_page_size integer DEFAULT 20)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE product record; variant record; listing record; products_json jsonb:='[]'; variants_json jsonb; options_json jsonb; option_json jsonb; total bigint;
BEGIN
 PERFORM public.internal_purchase_access(_organization_id,_store_id);
 IF _page IS NULL OR _page<1 OR _page>10000 OR _page_size IS NULL OR _page_size<1 OR _page_size>50
 OR _search IS NULL OR length(_search)>120 THEN RAISE EXCEPTION 'INVALID_PURCHASE_QUERY'; END IF;
 SELECT count(DISTINCT p.id) INTO total FROM public.products p JOIN public.store_listings l ON l.product_id=p.id
 WHERE l.store_id=_store_id AND l.organization_id=_organization_id AND l.offer_id IS NOT NULL AND l.is_published AND l.visibility='visible'
 AND p.status IN ('approved','active') AND position(lower(btrim(_search)) IN lower(p.name))>0;
 FOR product IN SELECT DISTINCT p.id,p.name FROM public.products p JOIN public.store_listings l ON l.product_id=p.id
 WHERE l.store_id=_store_id AND l.organization_id=_organization_id AND l.offer_id IS NOT NULL AND l.is_published AND l.visibility='visible'
 AND p.status IN ('approved','active') AND position(lower(btrim(_search)) IN lower(p.name))>0
 ORDER BY p.name,p.id LIMIT _page_size OFFSET (_page-1)*_page_size LOOP
  variants_json:='[]'; options_json:='[]';
  FOR variant IN SELECT id,sku,attributes FROM public.product_variants WHERE product_id=product.id AND is_active ORDER BY id LOOP
   variants_json:=variants_json||jsonb_build_array(jsonb_build_object('variantId',variant.id,'sku',variant.sku,'attributes',variant.attributes));
   FOR listing IN SELECT id,modality FROM public.store_listings WHERE store_id=_store_id AND organization_id=_organization_id
    AND product_id=product.id AND offer_id IS NOT NULL AND is_published AND visibility='visible'
    AND modality IN ('drop','mixed_wholesale','closed_grade') ORDER BY id LOOP
    BEGIN
     option_json:=public.internal_purchase_option(_organization_id,listing.id,variant.id);
     options_json:=options_json||jsonb_build_array(option_json||jsonb_build_object('variantId',variant.id));
    EXCEPTION WHEN raise_exception THEN
     -- Domain failures do not expose private offer data, review notes or SQL diagnostics.
     options_json:=options_json||jsonb_build_array(jsonb_build_object('listingId',listing.id,'modality',listing.modality,
       'variantId',variant.id,'eligible',false,'unavailableReason','Modalidade indisponível'));
    END;
   END LOOP;
  END LOOP;
  products_json:=products_json||jsonb_build_array(jsonb_build_object('productId',product.id,'name',product.name,
    'variants',variants_json,'options',options_json));
 END LOOP;
 RETURN jsonb_build_object('organizationId',_organization_id,'storeId',_store_id,'page',_page,'pageSize',_page_size,'total',total,'products',products_json);
END $$;
REVOKE ALL ON FUNCTION public.reseller_purchase_catalog(uuid,uuid,text,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reseller_purchase_catalog(uuid,uuid,text,integer,integer) TO authenticated;

-- Only the private checkout passes server-resolved lines here. The original
-- order item references are never rewritten; this copy is for MOQ grouping only.
CREATE OR REPLACE FUNCTION public.internal_reseller_commercial_lines(_lines jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE line jsonb; g jsonb; result jsonb:='[]'; quantity bigint; anchor text;
BEGIN
 FOR line IN SELECT value FROM jsonb_array_elements(_lines) LOOP
  IF line->>'modality'='mixed_wholesale' THEN
   g:=public.internal_mixed_group((line->>'offer_id')::uuid);
   IF g IS NOT NULL THEN
    SELECT sum((x->>'quantity')::bigint) INTO quantity FROM jsonb_array_elements(_lines) x
    WHERE x->>'modality'='mixed_wholesale' AND x->>'supplier_id'=line->>'supplier_id'
    AND x->'mixed_group'->>'id'=g->>'key' AND x->'mixed_group'->>'revision'=g->>'revision';
    IF quantity IS NULL OR quantity<(g->>'min_qty')::bigint THEN RAISE EXCEPTION 'MOQ_NOT_MET'; END IF;
    SELECT min(value) INTO anchor FROM jsonb_array_elements_text(g->'offer_ids');
    line:=jsonb_set(line,'{offer_id}',to_jsonb(anchor));
   END IF;
  END IF;
  result:=result||jsonb_build_array(line);
 END LOOP;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.internal_reseller_commercial_lines(jsonb) FROM PUBLIC,anon,authenticated,service_role;
