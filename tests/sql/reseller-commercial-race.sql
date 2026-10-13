-- NOT EXECUTED. Two sessions, isolated local stack only, through verified target.
-- Required actor_id organization_id store_id items_json address_json attempt_key hold.
-- Each session uses distinct attempt_key for last-unit race; same key for retry race.
-- For group/price mutation race, session A holds checkout; session B edits group via
-- configure_mixed_purchase_group or pricing_rules as an authorized platform actor.
-- NOWAIT must return CHECKOUT_CONCURRENT_CHANGE, never a mixed-price/partial order.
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
SELECT set_config('request.jwt.claim.sub', :'actor_id', true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT public.create_reseller_purchase_order(:'organization_id'::uuid, :'store_id'::uuid,
 :'items_json'::jsonb, :'address_json'::jsonb, :'attempt_key');
\if :hold
\prompt 'Start competing isolated session; inspect waiting/error, then press Enter: ' acknowledgement
\endif
COMMIT;
-- Run reseller-commercial-observer.sql afterwards; this script alone proves nothing.
