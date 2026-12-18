-- Run only in the authorized isolated homologation stack, never production.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
 IF current_setting('bemmais.environment',true) IS DISTINCT FROM 'homologation' THEN RAISE EXCEPTION 'ISOLATED_HOMOLOGATION_REQUIRED'; END IF;
 IF has_function_privilege('anon','public.admin_product_commercial(uuid)','EXECUTE') THEN RAISE EXCEPTION 'PRIVATE_PRICE_EXPOSURE'; END IF;
 IF has_function_privilege('anon','public.remove_catalog_product(uuid,text,timestamptz)','EXECUTE') THEN RAISE EXCEPTION 'ANON_REMOVAL'; END IF;
END $$;
-- Fixture-driven operational cases to execute after isolated migrations:
-- * Authenticated catalog editor cannot read commercial DTO, save cost, remove or restore.
-- * Admin reads existing product, SKU and actual offers; missing price stays unknown.
-- * Save base cost + SKU/modality markup + existing listing retail in one transaction.
-- * Invalid listing/product/offer/SKU relation rolls back all cost/rule changes.
-- * SQL resolver wins when promotion has higher precedence; UI must show actual result.
-- * 30% markup on cost is distinct from gross margin over selling price.
-- * Two sessions saving same product serialize; retries do not duplicate offers/SKUs/rules.
-- * Removal with stock ledger, offer, listing or order is denied without changing status.
-- * Removal of an eligible draft archives and preserves all references/audit.
-- * Stale updated_at and missing reason are rejected.
-- * Restore returns only records removed by this operation to draft, without publishing.
-- These transactional cases have NOT been executed by the Node test suite.
ROLLBACK;
