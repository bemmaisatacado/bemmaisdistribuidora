-- LOCAL bemmais-homologation ONLY. Verify target before invoking psql.
-- Required: actor_id store_slug items_json address_json attempt_key hold.
-- ON_ERROR_STOP=1 is mandatory. No fixtures or production credentials here.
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
SELECT set_config('request.jwt.claim.sub', :'actor_id', true);
SELECT set_config('request.jwt.claims', jsonb_build_object('sub', :'actor_id', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT public.create_storefront_order(:'store_slug', :'items_json'::jsonb, :'address_json'::jsonb, :'attempt_key');
\if :hold
\prompt 'Start competing session NOW; press Enter only after verifying it waits: ' acknowledgement
\endif
COMMIT;
-- Observer must assert one order/reservation for distinct-key last-unit race.
-- Same-key retry must return identical order_id and no additional movements.
