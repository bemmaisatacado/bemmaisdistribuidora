-- Reversible catalog-only archival; inventory history and commercial protections remain unchanged.
-- Deployment pending: apply only after confirming the correct BemMais project.
CREATE OR REPLACE FUNCTION public.remove_catalog_product(_product_id uuid,_reason text,_expected_updated_at timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE p public.products%ROWTYPE; busy boolean; v record;
BEGIN
 IF auth.uid() IS NULL OR NOT public.can_manage_master_catalog(auth.uid()) THEN RAISE EXCEPTION 'CATALOG_REMOVE_FORBIDDEN'; END IF;
 IF length(btrim(coalesce(_reason,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'CATALOG_REASON_REQUIRED'; END IF;
 SELECT * INTO STRICT p FROM public.products WHERE id=_product_id FOR UPDATE;
 IF p.status='archived' AND (public.is_platform_admin(auth.uid()) OR p.metadata->'catalog_removal'->>'actor'=auth.uid()::text) THEN RETURN; END IF;
 IF NOT public.is_platform_admin(auth.uid()) AND (p.status<>'draft' OR p.owner_organization_id IS NOT NULL) THEN RAISE EXCEPTION 'CATALOG_REMOVE_FORBIDDEN'; END IF;
 IF p.updated_at IS DISTINCT FROM _expected_updated_at THEN RAISE EXCEPTION 'CATALOG_EDIT_CONFLICT'; END IF;
 IF p.status NOT IN('draft','rejected','pending_review') THEN RAISE EXCEPTION 'CATALOG_REMOVE_STATUS_BLOCKED'; END IF;
 FOR v IN SELECT id FROM public.product_variants WHERE product_id=p.id ORDER BY id FOR UPDATE LOOP NULL; END LOOP;
 -- Logical archival does not delete or change the existing inventory ledger or balances.
 IF EXISTS(SELECT 1 FROM public.supplier_offers WHERE product_id=p.id)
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
 IF auth.uid() IS NULL OR NOT public.can_manage_master_catalog(auth.uid()) THEN RAISE EXCEPTION 'CATALOG_REMOVE_FORBIDDEN'; END IF;
 IF length(btrim(coalesce(_reason,''))) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'CATALOG_REASON_REQUIRED'; END IF;
 SELECT * INTO STRICT p FROM public.products WHERE id=_product_id FOR UPDATE;
 IF NOT public.is_platform_admin(auth.uid()) AND (p.owner_organization_id IS NOT NULL OR p.metadata->'catalog_removal'->>'actor' IS DISTINCT FROM auth.uid()::text) THEN RAISE EXCEPTION 'CATALOG_REMOVE_FORBIDDEN'; END IF;
 IF p.status<>'archived' OR p.metadata->'catalog_removal' IS NULL THEN RAISE EXCEPTION 'CATALOG_RESTORE_BLOCKED'; END IF;
 IF p.updated_at IS DISTINCT FROM _expected_updated_at THEN RAISE EXCEPTION 'CATALOG_EDIT_CONFLICT'; END IF;
 PERFORM set_config('app.product_lifecycle_transition','true',true);
 UPDATE public.products SET status='draft',metadata=jsonb_set(coalesce(metadata,'{}'::jsonb),'{catalog_restoration}',jsonb_build_object('reason',btrim(_reason),'actor',auth.uid(),'at',now())) WHERE id=p.id;
END $$;
REVOKE ALL ON FUNCTION public.restore_catalog_product(uuid,text,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.restore_catalog_product(uuid,text,timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.catalog_archive_ready() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT auth.uid() IS NOT NULL AND public.can_manage_master_catalog(auth.uid())
$$;
REVOKE ALL ON FUNCTION public.catalog_archive_ready() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.catalog_archive_ready() TO authenticated;
