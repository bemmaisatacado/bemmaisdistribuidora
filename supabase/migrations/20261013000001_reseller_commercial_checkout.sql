-- Incremental function changes only. NOT EXECUTED. Convert to a migration using
-- Supabase CLI when available; no tables, columns, enums or historical edits.
CREATE OR REPLACE FUNCTION public.validate_checkout_commercial(_lines jsonb)
RETURNS void LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE g record; o public.supplier_offers%ROWTYPE; sp public.supplier_profiles%ROWTYPE;
 minimum bigint; amount numeric; qty bigint; gc public.grade_compositions%ROWTYPE;
 requested jsonb; multiples bigint; grade_count integer;
BEGIN
 FOR g IN SELECT (x->>'offer_id')::uuid offer_id,x->>'modality' modality,jsonb_agg(x) lines
 FROM jsonb_array_elements(_lines) x WHERE x->>'modality' IN ('drop','wholesale','mixed_wholesale','closed_grade')
 GROUP BY 1,2 ORDER BY 1,2 LOOP
  IF g.offer_id IS NULL THEN RAISE EXCEPTION 'COMMERCIAL_CONFIGURATION_REQUIRED'; END IF;
  SELECT * INTO STRICT o FROM public.supplier_offers WHERE id=g.offer_id;
  SELECT * INTO sp FROM public.supplier_profiles WHERE organization_id=o.organization_id;
  IF sp.organization_id IS NULL THEN RAISE EXCEPTION 'COMMERCIAL_CONFIGURATION_REQUIRED'; END IF;
  IF NOT (g.modality=ANY(sp.modalities::text[])) OR NOT(g.modality=ANY(o.modalities::text[]))
  THEN RAISE EXCEPTION 'INVALID_MODALITY'; END IF;
  IF o.moq<1 OR (sp.min_quantity IS NOT NULL AND sp.min_quantity<1)
  OR (sp.min_order_value IS NOT NULL AND sp.min_order_value<0) THEN RAISE EXCEPTION 'COMMERCIAL_CONFIGURATION_REQUIRED'; END IF;
  minimum:=o.moq;
  SELECT sum((x->>'quantity')::bigint),sum((x->>'subtotal')::numeric) INTO qty,amount FROM jsonb_array_elements(g.lines) x;
  IF g.modality='drop' THEN
   IF NOT sp.supports_unit_sale OR o.drop_config->'allowed' IS DISTINCT FROM 'true'::jsonb
   THEN RAISE EXCEPTION 'DROP_NOT_ALLOWED'; END IF;
   IF o.drop_config->>'markup_percent' IS NOT NULL THEN
    IF (o.drop_config->>'markup_percent') !~ '^[0-9]+([.][0-9]+)?$' THEN RAISE EXCEPTION 'COMMERCIAL_PRICE_CONFIGURATION_REQUIRED'; END IF;
    IF (o.drop_config->>'markup_percent')::numeric<>0 THEN RAISE EXCEPTION 'COMMERCIAL_PRICE_CONFIGURATION_REQUIRED'; END IF;
   END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(g.lines) x WHERE (x->>'quantity')::bigint<minimum)
   THEN RAISE EXCEPTION 'MOQ_NOT_MET'; END IF;
  ELSIF g.modality='wholesale' THEN
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(g.lines) x WHERE (x->>'quantity')::bigint<minimum)
   THEN RAISE EXCEPTION 'MOQ_NOT_MET'; END IF;
  ELSIF g.modality='mixed_wholesale' THEN
   IF o.mixed_config->'allowed' IS DISTINCT FROM 'true'::jsonb
    OR coalesce(o.mixed_config->>'min_qty','') !~ '^[1-9][0-9]{0,8}$'
   THEN RAISE EXCEPTION 'COMMERCIAL_CONFIGURATION_REQUIRED'; END IF;
   IF nullif(btrim(o.mixed_config->>'rules'),'') IS NOT NULL THEN RAISE EXCEPTION 'COMMERCIAL_RULE_UNSTRUCTURED'; END IF;
   IF qty<greatest(minimum,(o.mixed_config->>'min_qty')::bigint) THEN RAISE EXCEPTION 'MOQ_NOT_MET'; END IF;
  ELSE
   -- No new grade selection field: accept only one unambiguous active composition.
   SELECT count(*) INTO grade_count FROM public.grade_compositions WHERE offer_id=o.id AND is_active;
   IF grade_count<>1 THEN RAISE EXCEPTION 'GRADE_CONFIGURATION_REQUIRED'; END IF;
   SELECT * INTO gc FROM public.grade_compositions WHERE offer_id=o.id AND is_active;
   IF jsonb_typeof(gc.items)<>'array' OR jsonb_array_length(gc.items)=0
   THEN RAISE EXCEPTION 'GRADE_CONFIGURATION_REQUIRED'; END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(gc.items) x WHERE coalesce(x->>'variant_id','') !~* '^[0-9a-f-]{36}$'
    OR coalesce(x->>'qty','') !~ '^[1-9][0-9]{0,8}$') THEN RAISE EXCEPTION 'GRADE_CONFIGURATION_REQUIRED'; END IF;
   IF (SELECT count(DISTINCT x->>'variant_id') FROM jsonb_array_elements(gc.items) x)<>jsonb_array_length(gc.items)
   OR (SELECT sum((x->>'qty')::bigint) FROM jsonb_array_elements(gc.items) x)<>gc.total_units
   THEN RAISE EXCEPTION 'GRADE_CONFIGURATION_REQUIRED'; END IF;
   SELECT jsonb_object_agg(v,q) INTO requested FROM (
    SELECT x->>'variant_id' v,sum((x->>'quantity')::bigint) q FROM jsonb_array_elements(g.lines) x GROUP BY 1) r;
   SELECT count(*) INTO grade_count FROM jsonb_object_keys(requested);
   IF grade_count<>jsonb_array_length(gc.items) THEN RAISE EXCEPTION 'GRADE_COMPOSITION_INVALID'; END IF;
   multiples:=NULL;
   FOR requested IN SELECT value FROM jsonb_array_elements(gc.items) LOOP
    SELECT sum((x->>'quantity')::bigint) INTO qty FROM jsonb_array_elements(g.lines) x WHERE x->>'variant_id'=requested->>'variant_id';
    IF qty IS NULL OR qty % (requested->>'qty')::bigint<>0 THEN RAISE EXCEPTION 'GRADE_COMPOSITION_INVALID'; END IF;
    IF multiples IS NULL THEN multiples:=qty/(requested->>'qty')::bigint;
    ELSIF multiples<>qty/(requested->>'qty')::bigint THEN RAISE EXCEPTION 'GRADE_COMPOSITION_INVALID'; END IF;
   END LOOP;
   SELECT sum((x->>'quantity')::bigint) INTO qty FROM jsonb_array_elements(g.lines) x;
   IF qty<minimum THEN RAISE EXCEPTION 'MOQ_NOT_MET'; END IF;
   -- A configured package price must agree with the selected listing prices.
   IF gc.price IS NOT NULL AND amount IS DISTINCT FROM gc.price*multiples THEN RAISE EXCEPTION 'COMMERCIAL_PRICE_CONFLICT'; END IF;
  END IF;
 END LOOP;
 -- Supplier monetary minimum is aggregated by supplier AND modality, not per SKU.
 FOR g IN SELECT (x->>'supplier_id')::uuid supplier_id,x->>'modality' modality,sum((x->>'subtotal')::numeric) amount,sum((x->>'quantity')::bigint) quantity
 FROM jsonb_array_elements(_lines) x WHERE x->>'modality' IN ('drop','wholesale','mixed_wholesale','closed_grade') GROUP BY 1,2 LOOP
  SELECT * INTO STRICT sp FROM public.supplier_profiles WHERE organization_id=g.supplier_id;
  IF g.quantity<coalesce(sp.min_quantity,1) THEN RAISE EXCEPTION 'MOQ_NOT_MET'; END IF;
  IF g.amount<coalesce(sp.min_order_value,0) THEN RAISE EXCEPTION 'MIN_ORDER_VALUE_NOT_MET'; END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.validate_checkout_commercial(jsonb) FROM PUBLIC,anon,authenticated,service_role;
-- Shared transaction; only explicit authorized reseller entry point can supply _purchase_org.
CREATE OR REPLACE FUNCTION public.internal_create_commercial_order(
  _store_slug text, _items jsonb, _shipping_address jsonb, _idempotency_key text, _purchase_org uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _buyer uuid := auth.uid();
  _store public.stores%ROWTYPE;
  _raw jsonb;
  _listing public.store_listings%ROWTYPE;
  _product public.products%ROWTYPE;
  _variant public.product_variants%ROWTYPE;
  _offer public.supplier_offers%ROWTYPE;
  _offer_variant public.supplier_offer_variants%ROWTYPE;
  _qty integer;
  _requested_modality public.commercial_modality;
  _subtotal numeric(12,2) := 0;
  _order_id uuid;
  _order_item_id uuid;
  _existing uuid;
  _image text;
  _buyer_name text;
  _buyer_email text;
  _available integer;
  _resolved jsonb := '[]'::jsonb;
  _line jsonb;
  _row jsonb;
  _lock record;
  _position record;
  _stock_controlled boolean;
  _fingerprint text;
  _price numeric(12,2);
  _option jsonb;
  _commercial_lines jsonb;
  _platform_seller uuid;
BEGIN
  IF _buyer IS NULL THEN RAISE EXCEPTION 'CHECKOUT_AUTH_REQUIRED'; END IF;
  IF nullif(btrim(_idempotency_key),'') IS NULL
     OR jsonb_typeof(_items) IS DISTINCT FROM 'array'
     OR jsonb_array_length(_items) = 0 THEN
    RAISE EXCEPTION 'EMPTY_CART';
  END IF;
  _shipping_address := public.normalize_delivery_address(_shipping_address);
  -- Preserve the consumer fingerprint byte-for-byte; reseller context cannot reuse it.
  _fingerprint := encode(sha256(convert_to((jsonb_build_object('store',lower(btrim(_store_slug)), 'items',_items,'address',_shipping_address) ||
   CASE WHEN _purchase_org IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('purchase_organization',_purchase_org) END)::text,'UTF8')),'hex');
  IF _purchase_org IS NOT NULL THEN
   SELECT id INTO _existing FROM public.stores WHERE slug=lower(btrim(_store_slug));
   PERFORM public.internal_purchase_access(_purchase_org,_existing);
   IF jsonb_array_length(_items)>100 OR EXISTS(SELECT 1 FROM jsonb_array_elements(_items) x WHERE
    CASE WHEN jsonb_typeof(x) IS DISTINCT FROM 'object' THEN true ELSE
     jsonb_typeof(x->'quantity') IS DISTINCT FROM 'number' OR coalesce(x->>'quantity','') !~ '^[1-9][0-9]{0,2}$' OR
     jsonb_typeof(x->'modality') IS DISTINCT FROM 'string' OR EXISTS(SELECT 1 FROM jsonb_object_keys(x) k
     WHERE k NOT IN ('listingId','variantId','quantity','modality')) END)
   THEN RAISE EXCEPTION 'INVALID_PURCHASE_INTENT'; END IF;
   _existing:=NULL;
  END IF;

  -- Serializes repeated requests from the same buyer before any commercial work.
  PERFORM pg_advisory_xact_lock(hashtextextended(_buyer::text || ':' || _idempotency_key, 0));
  SELECT id INTO _existing
  FROM public.orders
  WHERE buyer_user_id = _buyer AND checkout_idempotency_key = _idempotency_key;
  IF _existing IS NOT NULL THEN
    IF NOT EXISTS(SELECT 1 FROM public.orders WHERE id=_existing AND checkout_intent_fingerprint=_fingerprint) THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
    RETURN jsonb_build_object('order_id', _existing, 'idempotent', true);
  END IF;

  SELECT * INTO _store
  FROM public.stores
  WHERE slug = lower(btrim(_store_slug)) AND status = 'published' FOR SHARE NOWAIT;
  IF _store.id IS NULL THEN RAISE EXCEPTION 'STORE_UNAVAILABLE'; END IF;
  IF _purchase_org IS NOT NULL THEN
   PERFORM public.internal_purchase_access(_purchase_org,_store.id);
   -- Lock the authorization facts through commit; NOWAIT makes editor lock inversion retryable.
   PERFORM id FROM public.organizations WHERE id=_purchase_org FOR SHARE NOWAIT;
   PERFORM id FROM public.organization_members WHERE organization_id=_purchase_org AND user_id=_buyer FOR SHARE NOWAIT;
   PERFORM capability FROM public.organization_capabilities WHERE organization_id=_purchase_org ORDER BY capability FOR SHARE NOWAIT;
   PERFORM rp.permission_key FROM public.role_permissions rp JOIN public.organization_members m ON m.role_key=rp.role_key
    WHERE m.organization_id=_purchase_org AND m.user_id=_buyer ORDER BY rp.role_key,rp.permission_key FOR SHARE OF rp NOWAIT;
   SELECT id INTO _platform_seller FROM public.organizations WHERE is_platform AND status='active' FOR SHARE NOWAIT;
   IF _platform_seller IS NULL THEN RAISE EXCEPTION 'COMMERCIAL_CONFIGURATION_REQUIRED'; END IF;
   -- Pricing rules can be inserted/deleted as well as updated. Prevent phantoms until commit.
   LOCK TABLE public.pricing_rules IN SHARE MODE NOWAIT;
  END IF;
  IF _shipping_address->>'delivery_method'='pickup' AND NOT _store.allow_pickup THEN RAISE EXCEPTION 'PICKUP_UNAVAILABLE'; END IF;

  -- SHARE locks protect every authoritative commercial read through commit.
  -- NOWAIT avoids waiting behind editors holding child rows then parent rows.
  -- Deterministic table order, UUID order within tables; stock locks follow.
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(_items) item WHERE
   coalesce(item->>'listingId','') !~* '^[0-9a-f-]{36}$' OR
   coalesce(item->>'variantId','') !~* '^[0-9a-f-]{36}$') THEN RAISE EXCEPTION 'INVALID_ITEM'; END IF;
  PERFORM l.id FROM public.store_listings l WHERE l.id IN
   (SELECT (item->>'listingId')::uuid FROM jsonb_array_elements(_items) item) ORDER BY l.id FOR SHARE NOWAIT;
  PERFORM p.id FROM public.products p WHERE p.id IN
   (SELECT product_id FROM public.store_listings WHERE id IN
    (SELECT (item->>'listingId')::uuid FROM jsonb_array_elements(_items) item)) ORDER BY p.id FOR SHARE NOWAIT;
  PERFORM v.id FROM public.product_variants v WHERE v.id IN
   (SELECT (item->>'variantId')::uuid FROM jsonb_array_elements(_items) item) ORDER BY v.id FOR SHARE NOWAIT;
  PERFORM o.id FROM public.supplier_offers o WHERE o.id IN
   (SELECT offer_id FROM public.store_listings WHERE id IN
   (SELECT (item->>'listingId')::uuid FROM jsonb_array_elements(_items) item)) ORDER BY o.id FOR SHARE NOWAIT;
  IF _purchase_org IS NOT NULL THEN
   -- Lock related supplier groups, including members not selected in this cart.
   PERFORM o.id FROM public.supplier_offers o WHERE o.organization_id IN
    (SELECT so.organization_id FROM public.supplier_offers so JOIN public.store_listings l ON l.offer_id=so.id
     WHERE l.id IN (SELECT (x->>'listingId')::uuid FROM jsonb_array_elements(_items) x))
    ORDER BY o.id FOR SHARE NOWAIT;
   PERFORM org.id FROM public.organizations org WHERE org.id IN
    (SELECT so.organization_id FROM public.supplier_offers so JOIN public.store_listings l ON l.offer_id=so.id
     WHERE l.id IN (SELECT (x->>'listingId')::uuid FROM jsonb_array_elements(_items) x)) ORDER BY org.id FOR SHARE NOWAIT;
   PERFORM c.organization_id FROM public.organization_capabilities c WHERE c.capability='supply_products' AND c.organization_id IN
    (SELECT so.organization_id FROM public.supplier_offers so JOIN public.store_listings l ON l.offer_id=so.id
     WHERE l.id IN (SELECT (x->>'listingId')::uuid FROM jsonb_array_elements(_items) x)) ORDER BY c.organization_id FOR SHARE NOWAIT;
  END IF;
  PERFORM ov.id FROM public.supplier_offer_variants ov WHERE ov.offer_id IN
   (SELECT offer_id FROM public.store_listings WHERE id IN
    (SELECT (item->>'listingId')::uuid FROM jsonb_array_elements(_items) item))
   AND ov.variant_id IN (SELECT (item->>'variantId')::uuid FROM jsonb_array_elements(_items) item)
   ORDER BY ov.id FOR SHARE NOWAIT;

  IF _purchase_org IS NOT NULL THEN
  PERFORM sp.organization_id FROM public.supplier_profiles sp WHERE sp.organization_id IN
   (SELECT organization_id FROM public.supplier_offers WHERE id IN
    (SELECT offer_id FROM public.store_listings WHERE id IN
     (SELECT (item->>'listingId')::uuid FROM jsonb_array_elements(_items) item)))
   ORDER BY sp.organization_id FOR SHARE NOWAIT;
  PERFORM gc.id FROM public.grade_compositions gc WHERE gc.offer_id IN
   (SELECT offer_id FROM public.store_listings WHERE id IN
    (SELECT (item->>'listingId')::uuid FROM jsonb_array_elements(_items) item))
   ORDER BY gc.id FOR SHARE NOWAIT;
  -- Prevent insertion of a second active grade while evaluating uniqueness.
  IF EXISTS(SELECT 1 FROM public.store_listings WHERE id IN
   (SELECT (item->>'listingId')::uuid FROM jsonb_array_elements(_items) item) AND modality='closed_grade') THEN
   LOCK TABLE public.grade_compositions IN SHARE MODE NOWAIT;
  END IF;
  END IF;

  FOR _raw IN SELECT value FROM jsonb_array_elements(_items) LOOP
    BEGIN
      _qty := (_raw->>'quantity')::integer;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'INVALID_ITEM';
    END;
    IF _qty IS NULL OR _qty < 1 OR _qty > 999
       OR coalesce(_raw->>'listingId','') !~* '^[0-9a-f-]{36}$'
       OR coalesce(_raw->>'variantId','') !~* '^[0-9a-f-]{36}$' THEN
      RAISE EXCEPTION 'INVALID_ITEM';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(_resolved) item
      WHERE item->>'listing_id' = _raw->>'listingId'
        AND item->>'variant_id' = _raw->>'variantId'
    ) THEN
      RAISE EXCEPTION 'INCOMPATIBLE_ITEM';
    END IF;

    SELECT * INTO _listing
    FROM public.store_listings
    WHERE id = (_raw->>'listingId')::uuid
      AND store_id = _store.id
      AND is_published
      AND visibility = 'visible'
      AND (_purchase_org IS NOT NULL OR retail_price IS NOT NULL);
    IF _listing.id IS NULL THEN RAISE EXCEPTION 'LISTING_UNAVAILABLE'; END IF;
    IF _purchase_org IS NULL AND _listing.retail_price <= 0 THEN RAISE EXCEPTION 'PRICE_UNAVAILABLE'; END IF;

    SELECT * INTO _product
    FROM public.products
    WHERE id = _listing.product_id AND status IN ('approved','active');
    IF _product.id IS NULL THEN RAISE EXCEPTION 'LISTING_UNAVAILABLE'; END IF;

    SELECT * INTO _variant
    FROM public.product_variants
    WHERE id = (_raw->>'variantId')::uuid AND product_id = _product.id;
    IF _variant.id IS NULL THEN RAISE EXCEPTION 'INVALID_VARIANT'; END IF;
    IF NOT _variant.is_active THEN RAISE EXCEPTION 'VARIANT_INACTIVE'; END IF;
    IF nullif(_raw->>'modality','') IS NOT NULL
       AND _raw->>'modality' IS DISTINCT FROM _listing.modality::text THEN
      RAISE EXCEPTION 'INVALID_MODALITY';
    END IF;

    IF _purchase_org IS NULL THEN
     _price:=_listing.retail_price;
     _option:=NULL;
    ELSE
     _option:=public.internal_purchase_option(_purchase_org,_listing.id,_variant.id);
     _price:=(_option->>'purchasePrice')::numeric;
    END IF;
    _requested_modality := _listing.modality;
    -- Existing listing MOQ has no declared aggregation scope. Do not reinterpret it.
    IF _purchase_org IS NOT NULL AND _requested_modality IN ('drop','wholesale','mixed_wholesale','closed_grade')
       AND _listing.commercial_config->>'moq' IS NOT NULL THEN
      RAISE EXCEPTION 'COMMERCIAL_RULE_UNSTRUCTURED';
    END IF;
    _offer := NULL;
    _offer_variant := NULL;
    IF _listing.offer_id IS NOT NULL THEN
      SELECT * INTO _offer
      FROM public.supplier_offers
      WHERE id = _listing.offer_id
        AND product_id = _product.id
        AND status IN ('approved','active');
      IF _offer.id IS NULL THEN RAISE EXCEPTION 'OFFER_UNAVAILABLE'; END IF;
      IF NOT (_requested_modality = ANY(_offer.modalities)) THEN
        RAISE EXCEPTION 'INVALID_MODALITY';
      END IF;
      -- Consumer checkout keeps the historical per-line offer MOQ behavior.
      IF _purchase_org IS NULL AND _qty < _offer.moq THEN RAISE EXCEPTION 'MOQ_NOT_MET'; END IF;
      -- Batch commercial validation below applies modality-specific scope.
      SELECT * INTO _offer_variant
      FROM public.supplier_offer_variants
      WHERE offer_id = _offer.id AND variant_id = _variant.id AND is_active;
      IF _offer_variant.id IS NULL THEN RAISE EXCEPTION 'OFFER_UNAVAILABLE'; END IF;
    END IF;

    SELECT storage_path INTO _image
    FROM public.product_media
    WHERE product_id = _product.id
    ORDER BY is_primary DESC, sort_order
    LIMIT 1;
    _line := jsonb_build_object(
      'listing_id', _listing.id,
      'variant_id', _variant.id,
      'offer_id', _offer.id,
      'offer_variant_id', _offer_variant.id,
      'supplier_id', _offer.organization_id,
      'seller_id', CASE WHEN _purchase_org IS NULL THEN _listing.organization_id ELSE _platform_seller END,
      'stock_owner_id', coalesce(_offer.organization_id, _listing.organization_id),
      'fulfillment_owner_id', NULL,
      'product_id', _product.id,
      'name', _product.name,
      'sku', _variant.sku,
      'attributes', _variant.attributes,
      'image', _image,
      'modality', _requested_modality,
      'unit_price', CASE WHEN _purchase_org IS NULL THEN _listing.retail_price::text ELSE _price::text END,
      'quantity', _qty,
      'subtotal', round(_price * _qty, 2)::text,
      'mixed_group', _option->'group'
    );
    _resolved := _resolved || jsonb_build_array(_line);
    _subtotal := _subtotal + round(_price * _qty, 2);
  END LOOP;

  IF _purchase_org IS NOT NULL THEN
   _commercial_lines:=public.internal_reseller_commercial_lines(_resolved);
   PERFORM public.validate_checkout_commercial(_commercial_lines);
   PERFORM public.internal_purchase_access(_purchase_org,_store.id);
  END IF;

  -- Deterministic owner+variant order avoids multi-item checkout deadlocks.
  FOR _lock IN
    SELECT locked_positions.organization_id, locked_positions.variant_id
    FROM (
      SELECT (item->>'stock_owner_id')::uuid AS organization_id,
             (item->>'variant_id')::uuid AS variant_id
      FROM jsonb_array_elements(_resolved) item
      GROUP BY 1, 2
    ) locked_positions
    ORDER BY locked_positions.organization_id::text, locked_positions.variant_id::text
  LOOP
    PERFORM pg_advisory_xact_lock(
      hashtextextended(_lock.organization_id::text || ':' || _lock.variant_id::text, 0)
    );
  END LOOP;

  -- A missing ledger position means stock is not controlled by the platform.
  -- A present position must satisfy the sum of all requested lines for it.
  FOR _position IN
    SELECT requested_positions.organization_id, requested_positions.variant_id,
           requested_positions.requested_quantity
    FROM (
      SELECT (item->>'stock_owner_id')::uuid AS organization_id,
             (item->>'variant_id')::uuid AS variant_id,
             sum((item->>'quantity')::integer)::integer AS requested_quantity
      FROM jsonb_array_elements(_resolved) item
      GROUP BY 1, 2
    ) requested_positions
    ORDER BY requested_positions.organization_id::text, requested_positions.variant_id::text
  LOOP
    SELECT on_hand - reserved INTO _available
    FROM public.inventory_balances
    WHERE organization_id = _position.organization_id AND variant_id = _position.variant_id;
    IF FOUND AND (_available IS NULL OR _available < _position.requested_quantity) THEN
      RAISE EXCEPTION 'INSUFFICIENT_STOCK';
    END IF;
  END LOOP;

  SELECT p.full_name, u.email::text INTO _buyer_name, _buyer_email
  FROM auth.users u
  LEFT JOIN public.profiles p ON p.id = u.id
  WHERE u.id = _buyer;
  INSERT INTO public.orders(
    organization_id, store_id, buyer_user_id, buyer_name, buyer_email,
    shipping_address, status, payment_status, currency, subtotal_amount,
    discount_amount, shipping_amount, total_amount, checkout_idempotency_key, delivery_method, checkout_intent_fingerprint, buyer_organization_id
  ) VALUES (
    _store.organization_id, _store.id, _buyer, _buyer_name, _buyer_email,
    CASE WHEN _shipping_address->>'delivery_method'='pickup' THEN NULL ELSE _shipping_address-'delivery_method' END, 'pending_payment', 'pending', 'BRL', _subtotal,
    0, 0, _subtotal, _idempotency_key, _shipping_address->>'delivery_method', _fingerprint, _purchase_org
  ) RETURNING id INTO _order_id;

  FOR _row IN SELECT value FROM jsonb_array_elements(_resolved) LOOP
    INSERT INTO public.order_items(
      order_id, organization_id, product_id, variant_id, store_listing_id,
      supplier_offer_id, seller_organization_id, supplier_organization_id,
      stock_owner_organization_id, fulfillment_owner_organization_id,
      commercial_modality, product_name_snapshot, sku_snapshot, image_path_snapshot,
      attributes_snapshot, unit_price, quantity, subtotal_amount,
      discount_amount, shipping_amount, total_amount
    ) VALUES (
      _order_id, _store.organization_id, (_row->>'product_id')::uuid,
      (_row->>'variant_id')::uuid, (_row->>'listing_id')::uuid,
      nullif(_row->>'offer_id','')::uuid, (_row->>'seller_id')::uuid,
      nullif(_row->>'supplier_id','')::uuid, (_row->>'stock_owner_id')::uuid,
      nullif(_row->>'fulfillment_owner_id','')::uuid,
      (_row->>'modality')::public.commercial_modality, _row->>'name', _row->>'sku',
      _row->>'image', _row->'attributes', (_row->>'unit_price')::numeric,
      (_row->>'quantity')::integer, (_row->>'subtotal')::numeric, 0, 0,
      (_row->>'subtotal')::numeric
    ) RETURNING id INTO _order_item_id;

    SELECT EXISTS (
      SELECT 1
      FROM public.inventory_balances
      WHERE organization_id = (_row->>'stock_owner_id')::uuid
        AND variant_id = (_row->>'variant_id')::uuid
    ) INTO _stock_controlled;
    IF _stock_controlled THEN
      INSERT INTO public.inventory_movements(
        organization_id, variant_id, offer_variant_id, movement_type, quantity,
        reason, reference_type, reference_id, created_by
      ) VALUES (
        (_row->>'stock_owner_id')::uuid, (_row->>'variant_id')::uuid,
        nullif(_row->>'offer_variant_id','')::uuid, 'reserve',
        (_row->>'quantity')::integer, 'checkout_reservation', 'order_item',
        _order_item_id::text, _buyer
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object('order_id', _order_id, 'idempotent', false);
EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
  RAISE EXCEPTION 'CHECKOUT_CONCURRENT_CHANGE';
WHEN invalid_text_representation THEN
  RAISE EXCEPTION 'INVALID_ITEM';
WHEN numeric_value_out_of_range THEN
  RAISE EXCEPTION 'PRICE_UNAVAILABLE';
WHEN unique_violation THEN
  SELECT id INTO _existing
  FROM public.orders
  WHERE buyer_user_id = _buyer AND checkout_idempotency_key = _idempotency_key;
  IF _existing IS NOT NULL THEN
    IF NOT EXISTS(SELECT 1 FROM public.orders WHERE id=_existing AND checkout_intent_fingerprint=_fingerprint) THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
    RETURN jsonb_build_object('order_id', _existing, 'idempotent', true);
  END IF;
  RAISE;
END;
$$;

REVOKE ALL ON FUNCTION public.internal_create_commercial_order(text,jsonb,jsonb,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Existing public API: no new parameter can switch it to supply pricing.
CREATE OR REPLACE FUNCTION public.create_storefront_order(_store_slug text,_items jsonb,_shipping_address jsonb,_idempotency_key text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT public.internal_create_commercial_order(_store_slug,_items,_shipping_address,_idempotency_key,NULL::uuid);
$$;

CREATE OR REPLACE FUNCTION public.create_reseller_purchase_order(_organization_id uuid,_store_id uuid,_items jsonb,_shipping_address jsonb,_idempotency_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE slug text;
BEGIN
 PERFORM public.internal_purchase_access(_organization_id,_store_id);
 SELECT s.slug INTO slug FROM public.stores s WHERE s.id=_store_id;
 RETURN public.internal_create_commercial_order(slug,_items,_shipping_address,_idempotency_key,_organization_id);
END $$;
REVOKE ALL ON FUNCTION public.create_reseller_purchase_order(uuid,uuid,jsonb,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.create_reseller_purchase_order(uuid,uuid,jsonb,jsonb,text) TO authenticated;
