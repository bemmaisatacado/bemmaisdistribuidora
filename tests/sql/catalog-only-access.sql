-- NOT EXECUTED. Run only against confirmed disposable homologation database.
-- Requires an already activated catalog user :catalog_user and platform :catalog_org.
\set ON_ERROR_STOP on
\if :{?BEMMAIS_ISOLATED_TEST}
\else
\echo 'ISOLATED_ENVIRONMENT_REQUIRED'
\quit 1
\endif
BEGIN;
SELECT set_config('test.catalog.user', :'catalog_user', true);
SELECT set_config('test.catalog.org', :'catalog_org', true);
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',:'catalog_user','role','authenticated')::text,true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF NOT public.is_catalog_editor(auth.uid()) OR public.is_platform_admin(auth.uid()) THEN RAISE EXCEPTION 'ROLE_BOUNDARY_FAILED'; END IF;
 IF NOT public.can_manage_master_catalog(auth.uid()) THEN RAISE EXCEPTION 'CATALOG_DENIED'; END IF;
 IF public.has_org_permission(auth.uid(),current_setting('test.catalog.org')::uuid,'inventory.manage')
 OR public.has_org_permission(auth.uid(),current_setting('test.catalog.org')::uuid,'finance.read')
 OR public.has_org_permission(auth.uid(),current_setting('test.catalog.org')::uuid,'finance.manage')
 OR public.has_org_permission(auth.uid(),current_setting('test.catalog.org')::uuid,'members.manage')
 OR public.has_org_permission(auth.uid(),current_setting('test.catalog.org')::uuid,'catalog.manage')
 THEN RAISE EXCEPTION 'PRIVILEGE_ESCALATION'; END IF;
 IF EXISTS(SELECT 1 FROM public.inventory_movements) OR EXISTS(SELECT 1 FROM public.inventory_balances)
 OR EXISTS(SELECT 1 FROM public.payments) OR EXISTS(SELECT 1 FROM public.ledger_entries)
 OR EXISTS(SELECT 1 FROM public.supplier_offer_variants) THEN RAISE EXCEPTION 'SENSITIVE_DATA_VISIBLE'; END IF;
 BEGIN
  PERFORM public.prepare_catalog_invitation(auth.uid(),'forbidden@example.invalid');
  RAISE EXCEPTION 'INVITATION_PRIVILEGE_ESCALATION';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'FORBIDDEN' THEN RAISE; END IF;
 END;
END $$;
ROLLBACK;
-- Additional runtime cases required before release: admin generation without mail,
-- token expiry/replay/revocation, password <6 rejection by Auth, foreign-account
-- token, atomic membership activation, drafts CRUD/media, forbidden writes to
-- approved products and stock/finance RPCs, and safe retry after partial Auth failure.
