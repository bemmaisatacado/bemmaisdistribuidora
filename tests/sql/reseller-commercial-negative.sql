-- NOT EXECUTED. Verified LOCAL bemmais-homologation ONLY.
-- Required buyer_actor organization_id store_id address_json cases_json.
-- cases_json: [{"items":[isolated fixture intentions],"expected_error":"MOQ_NOT_MET"},...]
-- Fixture settings are prepared separately under authorized local actors.
\set ON_ERROR_STOP on
\if :{?BEMMAIS_ISOLATED_TEST}
\if :BEMMAIS_ISOLATED_TEST
\else
\quit 3
\endif
\else
\quit 3
\endif
BEGIN;
SELECT set_config('request.jwt.claim.sub', :'buyer_actor', true) IS NOT NULL;
SELECT set_config('test.purchase.org', :'organization_id', true) IS NOT NULL;
SELECT set_config('test.purchase.store', :'store_id', true) IS NOT NULL;
SELECT set_config('test.purchase.address', :'address_json', true) IS NOT NULL;
SELECT set_config('test.purchase.cases', :'cases_json', true) IS NOT NULL;
SET LOCAL ROLE authenticated;
DO $$
DECLARE c jsonb; accepted boolean; attempt text;
BEGIN
 IF jsonb_typeof(current_setting('test.purchase.cases')::jsonb)<>'array'
 OR jsonb_array_length(current_setting('test.purchase.cases')::jsonb)<6 THEN RAISE EXCEPTION 'NEGATIVE_FIXTURE_COVERAGE_REQUIRED'; END IF;
 FOREACH attempt IN ARRAY ARRAY['DROP_NOT_ALLOWED','MOQ_NOT_MET','INVALID_MODALITY',
  'GRADE_COMPOSITION_INVALID','INCOMPATIBLE_COMMERCIAL_GROUP','MIN_ORDER_VALUE_NOT_MET'] LOOP
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(current_setting('test.purchase.cases')::jsonb) x
   WHERE x->>'expected_error'=attempt) THEN RAISE EXCEPTION 'NEGATIVE_FIXTURE_COVERAGE_REQUIRED'; END IF;
 END LOOP;
 FOR c IN SELECT value FROM jsonb_array_elements(current_setting('test.purchase.cases')::jsonb) LOOP
  attempt:='sql-negative-'||gen_random_uuid(); accepted:=false;
  BEGIN
   PERFORM public.create_reseller_purchase_order(current_setting('test.purchase.org')::uuid,
    current_setting('test.purchase.store')::uuid,c->'items',current_setting('test.purchase.address')::jsonb,attempt);
   accepted:=true;
  EXCEPTION WHEN raise_exception THEN IF SQLERRM IS DISTINCT FROM c->>'expected_error' THEN RAISE; END IF;
  END;
  IF accepted OR EXISTS(SELECT 1 FROM public.orders WHERE buyer_user_id=auth.uid() AND checkout_idempotency_key=attempt)
  THEN RAISE EXCEPTION 'INVALID_COMMERCIAL_PURCHASE_OR_ROLLBACK_FAILED'; END IF;
 END LOOP;
END $$;
ROLLBACK;
