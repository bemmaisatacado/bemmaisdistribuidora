-- NOT EXECUTED. Read-only observer, isolated fixtures only.
-- Required buyer_actor attempt_a attempt_b expected_orders (1 for last-unit or same-key race).
\set ON_ERROR_STOP on
\if :{?BEMMAIS_ISOLATED_TEST}
\if :BEMMAIS_ISOLATED_TEST
\else
\quit 3
\endif
\else
\quit 3
\endif
BEGIN READ ONLY;
SELECT set_config('test.purchase.buyer', :'buyer_actor', true) IS NOT NULL;
SELECT set_config('test.purchase.keys', jsonb_build_array(:'attempt_a', :'attempt_b')::text, true) IS NOT NULL;
SELECT set_config('test.purchase.expected', :'expected_orders', true) IS NOT NULL;
DO $$
DECLARE n bigint; item record;
BEGIN
 SELECT count(*) INTO n FROM public.orders WHERE buyer_user_id=current_setting('test.purchase.buyer')::uuid
 AND checkout_idempotency_key IN (SELECT jsonb_array_elements_text(current_setting('test.purchase.keys')::jsonb));
 IF n<>current_setting('test.purchase.expected')::integer THEN RAISE EXCEPTION 'RACE_ORDER_COUNT_FAILED'; END IF;
 FOR item IN SELECT oi.* FROM public.order_items oi JOIN public.orders o ON o.id=oi.order_id
 WHERE o.buyer_user_id=current_setting('test.purchase.buyer')::uuid AND o.checkout_idempotency_key IN
 (SELECT jsonb_array_elements_text(current_setting('test.purchase.keys')::jsonb)) LOOP
  IF EXISTS(SELECT 1 FROM public.inventory_balances WHERE organization_id=item.stock_owner_organization_id AND variant_id=item.variant_id) THEN
   IF (SELECT count(*) FROM public.inventory_movements WHERE movement_type='reserve' AND reference_type='order_item' AND reference_id=item.id::text)<>1
   OR (SELECT sum(quantity) FROM public.inventory_movements WHERE movement_type='reserve' AND reference_type='order_item' AND reference_id=item.id::text) IS DISTINCT FROM item.quantity
   THEN RAISE EXCEPTION 'RACE_RESERVATION_COUNT_FAILED'; END IF;
  END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.inventory_balances b JOIN public.order_items oi ON oi.variant_id=b.variant_id AND oi.stock_owner_organization_id=b.organization_id
 JOIN public.orders o ON o.id=oi.order_id WHERE o.buyer_user_id=current_setting('test.purchase.buyer')::uuid
 AND o.checkout_idempotency_key IN (SELECT jsonb_array_elements_text(current_setting('test.purchase.keys')::jsonb))
 AND (b.on_hand-b.reserved<0 OR b.reserved<0)) THEN RAISE EXCEPTION 'RACE_STOCK_NEGATIVE'; END IF;
END $$;
ROLLBACK;
