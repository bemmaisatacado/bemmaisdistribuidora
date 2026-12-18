-- Catalog operations: platform admin only. No financial roles or stock changes.
CREATE OR REPLACE FUNCTION public.remove_catalog_product(_product_id uuid,_reason text,_expected_updated_at timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE p public.products%ROWTYPE; busy boolean; v record;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_platform_admin(auth.uid()) THEN RAISE EXCEPTION 'CATALOG_ADMIN_REQUIRED'; END IF;
 IF length(btrim(coalesce(_reason,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'CATALOG_REASON_REQUIRED'; END IF;
 SELECT * INTO STRICT p FROM public.products WHERE id=_product_id FOR UPDATE;
 IF p.status='archived' THEN RETURN; END IF;
 IF p.updated_at IS DISTINCT FROM _expected_updated_at THEN RAISE EXCEPTION 'CATALOG_EDIT_CONFLICT'; END IF;
 IF p.status NOT IN('draft','rejected','pending_review') THEN RAISE EXCEPTION 'CATALOG_REMOVE_STATUS_BLOCKED'; END IF;
 FOR v IN SELECT id FROM public.product_variants WHERE product_id=p.id ORDER BY id FOR UPDATE LOOP NULL; END LOOP;
 IF EXISTS(SELECT 1 FROM public.inventory_movements m JOIN public.product_variants v ON v.id=m.variant_id WHERE v.product_id=p.id)
 OR EXISTS(SELECT 1 FROM public.supplier_offers WHERE product_id=p.id)
 OR EXISTS(SELECT 1 FROM public.store_listings WHERE product_id=p.id) THEN RAISE EXCEPTION 'CATALOG_REMOVE_REFERENCES'; END IF;
 IF to_regclass('public.order_items') IS NOT NULL THEN
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.order_items WHERE product_id=$1)' INTO busy USING p.id;
  IF busy THEN RAISE EXCEPTION 'CATALOG_REMOVE_REFERENCES'; END IF;
 END IF;
 PERFORM set_config('app.product_lifecycle_transition','true',true);
 UPDATE public.products SET status='archived',metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('catalog_removal',jsonb_build_object('reason',btrim(_reason),'actor',auth.uid(),'at',now())) WHERE id=p.id;
END $$;
REVOKE ALL ON FUNCTION public.remove_catalog_product(uuid,text,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.remove_catalog_product(uuid,text,timestamptz) TO authenticated;
CREATE OR REPLACE FUNCTION public.restore_catalog_product(_product_id uuid,_reason text,_expected_updated_at timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE p public.products%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_platform_admin(auth.uid()) THEN RAISE EXCEPTION 'CATALOG_ADMIN_REQUIRED'; END IF;
 IF length(btrim(coalesce(_reason,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'CATALOG_REASON_REQUIRED'; END IF;
 SELECT * INTO STRICT p FROM public.products WHERE id=_product_id FOR UPDATE;
 IF p.status<>'archived' OR p.metadata->'catalog_removal' IS NULL THEN RAISE EXCEPTION 'CATALOG_RESTORE_BLOCKED'; END IF;
 IF p.updated_at IS DISTINCT FROM _expected_updated_at THEN RAISE EXCEPTION 'CATALOG_EDIT_CONFLICT'; END IF;
 PERFORM set_config('app.product_lifecycle_transition','true',true);
 UPDATE public.products SET status='draft',metadata=jsonb_set(coalesce(metadata,'{}'::jsonb),'{catalog_restoration}',jsonb_build_object('reason',btrim(_reason),'actor',auth.uid(),'at',now())) WHERE id=p.id;
END $$;
REVOKE ALL ON FUNCTION public.restore_catalog_product(uuid,text,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.restore_catalog_product(uuid,text,timestamptz) TO authenticated;
-- Preserve the existing authorization predicates; archived records remain available through the explicit filter.
DO $$ DECLARE definition text; signature regprocedure;
BEGIN
 signature:='public.admin_catalog_search(text,public.catalog_status,uuid,uuid,text,text,text,integer,integer)'::regprocedure;
 definition:=pg_get_functiondef(signature);
 IF position('(_status IS NULL OR p.status=_status)' IN definition)=0 THEN RAISE EXCEPTION 'CATALOG_SEARCH_DEPENDENCY_MISMATCH'; END IF;
 EXECUTE replace(definition,'(_status IS NULL OR p.status=_status)','((_status IS NULL AND p.status<>''archived'') OR p.status=_status)');
 definition:=pg_get_functiondef('public.admin_catalog_metrics()'::regprocedure);
 IF position('FROM public.products p WHERE' IN definition)=0 THEN RAISE EXCEPTION 'CATALOG_METRICS_DEPENDENCY_MISMATCH'; END IF;
 EXECUTE replace(definition,'FROM public.products p WHERE','FROM public.products p WHERE p.status<>''archived'' AND');
END $$;
CREATE OR REPLACE FUNCTION public.admin_product_commercial(_product_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_platform_admin(auth.uid()) THEN RAISE EXCEPTION 'CATALOG_ADMIN_REQUIRED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.products WHERE id=_product_id) THEN RAISE EXCEPTION 'CATALOG_PRODUCT_MISSING'; END IF;
 SELECT jsonb_build_object(
 'organizations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,'platform',o.is_platform) ORDER BY o.is_platform DESC,o.name) FROM public.organizations o WHERE o.status='active' AND (o.is_platform OR EXISTS(SELECT 1 FROM public.organization_capabilities c WHERE c.organization_id=o.id AND c.capability='supply_products' AND c.enabled))),'[]'::jsonb),
 'offers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'organizationId',o.organization_id,'supplier',g.name,'status',o.status,'modalities',o.modalities,'moq',o.moq)) FROM public.supplier_offers o JOIN public.organizations g ON g.id=o.organization_id WHERE o.product_id=_product_id),'[]'::jsonb),
 'variants',coalesce((SELECT jsonb_agg(jsonb_build_object('id',v.id,'sku',v.sku,'attributes',v.attributes) ORDER BY v.sku) FROM public.product_variants v WHERE v.product_id=_product_id),'[]'::jsonb),
 'listings',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'name',s.name,'offerId',l.offer_id,'modality',l.modality,'price',l.retail_price::text)) FROM public.store_listings l JOIN public.stores s ON s.id=l.store_id WHERE l.product_id=_product_id),'[]'::jsonb),
 'prices',coalesce((SELECT jsonb_agg(jsonb_build_object('offerId',o.id,'variantId',ov.variant_id,'modality',m.modality,'cost',r.supply_cost::text,'platformAmount',r.platform_amount::text,'supplyPrice',r.reseller_cost::text,'ruleId',r.rule_id,'grossMarginPercent',CASE WHEN r.reseller_cost>0 THEN round(r.platform_amount/r.reseller_cost*100,2)::text ELSE NULL END,
 'retailMargins',coalesce((SELECT jsonb_agg(jsonb_build_object('listingId',l.id,'store',st.name,'price',l.retail_price::text,'marginPercent',CASE WHEN l.retail_price>0 THEN round((l.retail_price-r.reseller_cost)/l.retail_price*100,2)::text ELSE NULL END)) FROM public.store_listings l JOIN public.stores st ON st.id=l.store_id WHERE l.product_id=o.product_id AND (l.offer_id IS NULL OR l.offer_id=o.id) AND l.modality=m.modality),'[]'::jsonb))) FROM public.supplier_offers o JOIN public.supplier_offer_variants ov ON ov.offer_id=o.id CROSS JOIN LATERAL unnest(o.modalities) m(modality) CROSS JOIN LATERAL public.resolve_platform_price(ov.id,m.modality) r WHERE o.product_id=_product_id),'[]'::jsonb)
 ) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.admin_product_commercial(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_product_commercial(uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.save_catalog_commercial(_product_id uuid,_variant_id uuid,_offer_id uuid,_supplier_id uuid,_modality public.commercial_modality,_cost numeric,_markup numeric DEFAULT NULL,_moq integer DEFAULT 1,_listing_id uuid DEFAULT NULL,_retail numeric DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE p public.products%ROWTYPE; o public.supplier_offers%ROWTYPE; l public.store_listings%ROWTYPE; priority_value integer;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_platform_admin(auth.uid()) THEN RAISE EXCEPTION 'CATALOG_ADMIN_REQUIRED'; END IF;
 IF _cost IS NULL OR _cost<0 OR _cost>999999999.99 OR _cost<>round(_cost,2) OR _modality IS NULL OR _moq NOT BETWEEN 1 AND 1000000 OR (_markup IS NOT NULL AND (_markup<0 OR _markup>10000 OR _markup<>round(_markup,2))) THEN RAISE EXCEPTION 'CATALOG_COMMERCIAL_INVALID'; END IF;
 SELECT * INTO STRICT p FROM public.products WHERE id=_product_id FOR UPDATE;
 IF p.status='archived' THEN RAISE EXCEPTION 'CATALOG_REMOVE_STATUS_BLOCKED'; END IF;
 PERFORM 1 FROM public.product_variants WHERE id=_variant_id AND product_id=p.id AND is_active FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CATALOG_VARIANT_INVALID'; END IF;
 IF _offer_id IS NOT NULL THEN
  SELECT * INTO STRICT o FROM public.supplier_offers WHERE id=_offer_id AND product_id=p.id FOR UPDATE;
  IF o.status='archived' OR NOT(_modality=ANY(o.modalities)) THEN RAISE EXCEPTION 'CATALOG_OFFER_INVALID'; END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM public.organizations g WHERE g.id=_supplier_id AND g.status='active' AND (g.is_platform OR EXISTS(SELECT 1 FROM public.organization_capabilities c WHERE c.organization_id=g.id AND c.capability='supply_products' AND c.enabled))) THEN RAISE EXCEPTION 'CATALOG_SUPPLIER_INVALID'; END IF;
  SELECT * INTO o FROM public.supplier_offers WHERE product_id=p.id AND organization_id=_supplier_id AND status<>'archived' AND _modality=ANY(modalities) ORDER BY created_at,id LIMIT 1 FOR UPDATE;
  IF o.id IS NOT NULL AND o.moq<>_moq THEN RAISE EXCEPTION 'CATALOG_OFFER_EXISTS'; END IF;
  IF o.id IS NULL THEN
   INSERT INTO public.supplier_offers(organization_id,product_id,modalities,moq,status) VALUES(_supplier_id,p.id,ARRAY[_modality],_moq,'draft') RETURNING * INTO o;
  END IF;
 END IF;
 INSERT INTO public.supplier_offer_variants(offer_id,variant_id,organization_id,supply_cost)
 VALUES(o.id,_variant_id,o.organization_id,_cost) ON CONFLICT(offer_id,variant_id) DO UPDATE SET supply_cost=EXCLUDED.supply_cost;
 IF _markup IS NOT NULL THEN
  -- An explicit SKU/modality rule, never a fabricated offer-specific selling price.
  IF NOT EXISTS(SELECT 1 FROM public.pricing_rules WHERE scope='variant' AND scope_id=_variant_id AND modality=_modality AND is_active AND rule_type='percent' AND value=_markup AND starts_at IS NULL AND ends_at IS NULL) THEN
   SELECT coalesce(max(priority),0)+1 INTO priority_value FROM public.pricing_rules WHERE scope='variant' AND scope_id=_variant_id;
   UPDATE public.pricing_rules SET is_active=false WHERE scope='variant' AND scope_id=_variant_id AND modality=_modality AND is_active;
   INSERT INTO public.pricing_rules(name,scope,scope_id,modality,rule_type,value,priority) VALUES('SKU · '||left(p.name,80),'variant',_variant_id,_modality,'percent',_markup,priority_value);
  END IF;
 END IF;
 IF _listing_id IS NOT NULL THEN
  IF _retail IS NULL OR _retail<0 OR _retail>999999999.99 OR _retail<>round(_retail,2) THEN RAISE EXCEPTION 'CATALOG_COMMERCIAL_INVALID'; END IF;
  SELECT * INTO STRICT l FROM public.store_listings WHERE id=_listing_id AND product_id=p.id FOR UPDATE;
  IF l.offer_id IS NOT NULL AND l.offer_id<>o.id THEN RAISE EXCEPTION 'CATALOG_LISTING_INVALID'; END IF;
  UPDATE public.store_listings SET retail_price=_retail WHERE id=l.id;
 ELSIF _retail IS NOT NULL THEN RAISE EXCEPTION 'CATALOG_LISTING_INVALID'; END IF;
 RETURN o.id;
END $$;
REVOKE ALL ON FUNCTION public.save_catalog_commercial(uuid,uuid,uuid,uuid,public.commercial_modality,numeric,numeric,integer,uuid,numeric) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_catalog_commercial(uuid,uuid,uuid,uuid,public.commercial_modality,numeric,numeric,integer,uuid,numeric) TO authenticated;
