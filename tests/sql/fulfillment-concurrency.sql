-- LOCAL bemmais-homologation ONLY. Verify identity before using this script.
-- Required actor_id fulfillment_id hold rollback; fixture must be paid/packed.
-- hold=on enables two-session overlap. rollback=on tests subtransaction abort.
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
SELECT set_config('bemmais.test_fulfillment', :'fulfillment_id', true);
SET LOCAL ROLE authenticated;
\if :rollback
DO $$
DECLARE fid uuid := current_setting('bemmais.test_fulfillment')::uuid; before_status text;
BEGIN
 SELECT status INTO STRICT before_status FROM public.order_fulfillments WHERE id=fid;
 IF before_status <> 'packed' THEN RAISE EXCEPTION 'FIXTURE_NOT_PACKED'; END IF;
 BEGIN
  PERFORM public.advance_order_fulfillment(fid,'packed','ready_to_ship');
  RAISE EXCEPTION 'ISOLATED_FORCE_ROLLBACK';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM <> 'ISOLATED_FORCE_ROLLBACK' THEN RAISE; END IF;
 END;
 IF (SELECT status FROM public.order_fulfillments WHERE id=fid) IS DISTINCT FROM before_status
 THEN RAISE EXCEPTION 'FULFILLMENT_ROLLBACK_FAILED'; END IF;
END $$;
ROLLBACK;
\else
SELECT public.advance_order_fulfillment(:'fulfillment_id'::uuid,'packed','ready_to_ship');
\if :hold
\prompt 'Start duplicate consumption / cancel session; verify blocking, then Enter: ' acknowledgement
\endif
COMMIT;
\endif
-- Observer: original reserves unchanged, exactly one consumption/release per
-- controlled item; no inventory for uncontrolled items. Snapshot/amount unchanged.
-- Cancel paid order concurrently must reject; repeat with unpaid order and
-- assert consumption rejected while cancellation releases once. See checklist.
