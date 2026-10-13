-- NOT EXECUTED. LOCAL bemmais-homologation ONLY, through verified isolated runner.
-- Requires preconfigured isolated fixtures, never production data/credentials:
-- supplier_actor, buyer_actor, foreign_actor, supplier_id, offer_ids_json,
-- group_key, group_minimum, organization_id, store_id, items_json, address_json.
-- items_json must be a valid mixed purchase spanning the authorized offers.
-- No fixture is created by this script. All writes end in ROLLBACK.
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
SELECT set_config('test.purchase.org', :'organization_id', true) IS NOT NULL;
SELECT set_config('test.purchase.store', :'store_id', true) IS NOT NULL;
SELECT set_config('test.purchase.items', :'items_json', true) IS NOT NULL;
SELECT set_config('test.purchase.address', :'address_json', true) IS NOT NULL;
SELECT set_config('test.purchase.buyer', :'buyer_actor', true) IS NOT NULL;
SELECT set_config('test.purchase.foreign', :'foreign_actor', true) IS NOT NULL;
SELECT set_config('request.jwt.claim.sub', :'supplier_actor', true) IS NOT NULL;
SET LOCAL ROLE authenticated;
SELECT public.configure_mixed_purchase_group(:'supplier_id'::uuid, :'group_key',
 ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(:'offer_ids_json'::jsonb)), :'group_minimum'::integer)->>'key';
-- A generic update must fail even for an actor who can manage the supplier's catalog.
DO $$
DECLARE supplier uuid; changed boolean:=false;
BEGIN
 SELECT organization_id INTO supplier FROM public.supplier_offers
 WHERE mixed_config->'group'->>'authorized_by'=auth.uid()::text LIMIT 1;
 IF supplier IS NULL THEN RAISE EXCEPTION 'SUPPLIER_FIXTURE_MISSING'; END IF;
 BEGIN
  UPDATE public.supplier_offers SET mixed_config=mixed_config-'group'
   WHERE organization_id=supplier AND mixed_config ? 'group';
  changed:=true;
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM<>'COMMERCIAL_GROUP_UNAUTHORIZED' THEN RAISE; END IF;
 END;
 IF changed THEN RAISE EXCEPTION 'DIRECT_GROUP_WRITE_ACCEPTED'; END IF;
END $$;
RESET ROLE;
-- Expected prices come from backend SQL, not test request prices or storefront retail.
DO $$
DECLARE item jsonb; option jsonb; amount numeric:=0;
BEGIN
 PERFORM set_config('request.jwt.claim.sub',current_setting('test.purchase.buyer'),true);
 FOR item IN SELECT value FROM jsonb_array_elements(current_setting('test.purchase.items')::jsonb) LOOP
  option:=public.internal_purchase_option(current_setting('test.purchase.org')::uuid,
   (item->>'listingId')::uuid,(item->>'variantId')::uuid);
  amount:=amount+(option->>'purchasePrice')::numeric*(item->>'quantity')::integer;
 END LOOP;
 PERFORM set_config('test.purchase.expected_total',amount::text,true);
END $$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE org uuid:=current_setting('test.purchase.org')::uuid; store uuid:=current_setting('test.purchase.store')::uuid;
 items jsonb:=current_setting('test.purchase.items')::jsonb; address jsonb:=current_setting('test.purchase.address')::jsonb;
 first_result jsonb; second_result jsonb; catalog jsonb; key text:='sql-reseller-'||gen_random_uuid(); accepted boolean;
BEGIN
 catalog:=public.reseller_purchase_catalog(org,store,'',1,20);
 IF catalog->>'organizationId'<>org::text OR catalog->>'storeId'<>store::text
 OR catalog::text ~ '"(supply_cost|platform_amount|rule_id|authorized_by)"[[:space:]]*:'
 THEN RAISE EXCEPTION 'CATALOG_PRIVATE_DATA_OR_SCOPE_FAILURE'; END IF;
 first_result:=public.create_reseller_purchase_order(org,store,items,address,key);
 second_result:=public.create_reseller_purchase_order(org,store,items,address,key);
 IF first_result->>'order_id' IS DISTINCT FROM second_result->>'order_id'
 OR second_result->'idempotent' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'PURCHASE_IDEMPOTENCY_FAILED'; END IF;
 PERFORM set_config('test.purchase.order',first_result->>'order_id',true);
 IF NOT EXISTS(SELECT 1 FROM public.orders WHERE id=(first_result->>'order_id')::uuid
  AND buyer_user_id=auth.uid() AND buyer_organization_id=org AND status='pending_payment'
  AND total_amount=current_setting('test.purchase.expected_total')::numeric)
 THEN RAISE EXCEPTION 'AUTHORITATIVE_ORDER_PRICE_FAILED'; END IF;
 accepted:=false;
 BEGIN
  PERFORM public.create_reseller_purchase_order(org,store,jsonb_set(items,'{0,quantity}','999'::jsonb),address,key);
  accepted:=true;
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'IDEMPOTENCY_CONFLICT' THEN RAISE; END IF;
 END;
 IF accepted THEN RAISE EXCEPTION 'DIVERGENT_INTENT_ACCEPTED'; END IF;
 accepted:=false;
 BEGIN
  PERFORM public.create_reseller_purchase_order(org,store,
   jsonb_set(items,'{0,price}','"0.01"'::jsonb),address,key||'-price');
  accepted:=true;
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'INVALID_PURCHASE_INTENT' THEN RAISE; END IF;
 END;
 IF accepted THEN RAISE EXCEPTION 'CLIENT_PRICE_ACCEPTED'; END IF;
 accepted:=false;
 BEGIN
  PERFORM public.create_reseller_purchase_order(org,store,items||jsonb_build_array(jsonb_build_object(
   'listingId',gen_random_uuid(),'variantId',gen_random_uuid(),'quantity',1,'modality','drop')),address,key||'-rollback');
  accepted:=true;
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'LISTING_UNAVAILABLE' THEN RAISE; END IF;
 END;
 IF accepted OR EXISTS(SELECT 1 FROM public.orders WHERE buyer_user_id=auth.uid() AND checkout_idempotency_key=key||'-rollback')
 THEN RAISE EXCEPTION 'MULTI_ITEM_ROLLBACK_FAILED'; END IF;
 PERFORM set_config('request.jwt.claim.sub',current_setting('test.purchase.foreign'),true);
 accepted:=false;
 BEGIN
  PERFORM public.reseller_purchase_catalog(org,store);
  accepted:=true;
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'UNAUTHORIZED_PURCHASE' THEN RAISE; END IF;
 END;
 IF accepted THEN RAISE EXCEPTION 'FOREIGN_CATALOG_ACCEPTED'; END IF;
 accepted:=false;
 BEGIN
  PERFORM public.create_reseller_purchase_order(org,store,items,address,key||'-foreign');
  accepted:=true;
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'UNAUTHORIZED_PURCHASE' THEN RAISE; END IF;
 END;
 IF accepted THEN RAISE EXCEPTION 'FOREIGN_PURCHASE_ACCEPTED'; END IF;
 IF EXISTS(SELECT 1 FROM public.orders WHERE id=current_setting('test.purchase.order')::uuid)
 THEN RAISE EXCEPTION 'FOREIGN_ORDER_RLS_FAILED'; END IF;
END $$;
RESET ROLE;
DO $$
DECLARE oid uuid:=current_setting('test.purchase.order')::uuid; item record; reserved bigint;
BEGIN
 FOR item IN SELECT * FROM public.order_items WHERE order_id=oid LOOP
  SELECT sum(quantity) INTO reserved FROM public.inventory_movements WHERE movement_type='reserve'
   AND reference_type='order_item' AND reference_id=item.id::text;
  IF EXISTS(SELECT 1 FROM public.inventory_balances WHERE organization_id=item.stock_owner_organization_id AND variant_id=item.variant_id)
  AND (reserved IS DISTINCT FROM item.quantity OR
   (SELECT count(*) FROM public.inventory_movements WHERE movement_type='reserve' AND reference_type='order_item' AND reference_id=item.id::text)<>1)
  THEN RAISE EXCEPTION 'RESERVATION_QUANTITY_OR_DUPLICATION_FAILED'; END IF;
 END LOOP;
 IF has_function_privilege('authenticated','public.internal_create_commercial_order(text,jsonb,jsonb,text,uuid)','EXECUTE')
 OR has_function_privilege('authenticated','public.internal_resolve_purchase_price(uuid,public.commercial_modality,uuid)','EXECUTE')
 OR has_function_privilege('anon','public.reseller_purchase_catalog(uuid,uuid,text,integer,integer)','EXECUTE')
 THEN RAISE EXCEPTION 'PRIVATE_RPC_GRANT_FAILURE'; END IF;
END $$;
ROLLBACK;
