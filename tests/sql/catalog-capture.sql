-- ISOLATED HOMOLOGATION ONLY. Never run against production.
-- Reuse authorized fixtures from the local homologation stack.
-- Required psql variables: catalog_user_id, other_user_id, platform_org_id.
-- A supplied test-only product name is required; do not generate application business data.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
 IF current_setting('bemmais.environment',true) IS DISTINCT FROM 'homologation' THEN
  RAISE EXCEPTION 'ISOLATED_HOMOLOGATION_REQUIRED';
 END IF;
 IF has_function_privilege('anon','public.commit_catalog_capture(uuid,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'ANON_ACCESS'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_indexes WHERE indexname='inventory_catalog_capture_once_idx') THEN RAISE EXCEPTION 'IDEMPOTENCY_INDEX_MISSING'; END IF;
END $$;
-- Execute with authenticated catalog fixture and a transaction-local JWT subject:
-- 1. Call the RPC twice with identical key/payload: same product; one in per positive SKU.
-- 2. Same key with changed quantities/name: CATALOG_CAPTURE_CONFLICT; no new movement.
-- 3. Multi-SKU payload with invalid final quantity: no product/session/movement remains.
-- 4. Qty null / zero: no ledger row; positive count: on_hand increases, reserved unchanged.
-- 5. A different organization/user cannot read session or replay its key.
-- 6. Editor direct INSERT/UPDATE inventory_movements is denied; finance SELECT remains denied.
-- 7. Two sessions concurrently call same key: same product and single movement.
-- 8. Different keys, same normalized identity: one creation and one duplicate error.
-- Use two psql sessions for 7/8; assert actual ledger totals after both finish.
-- These scenarios are pending execution; this file does not claim concurrency coverage.
ROLLBACK;
