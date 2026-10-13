import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parsePurchaseCatalog } from "../src/lib/orders/purchase-catalog-dto.ts";
import {
  previewPurchase,
  type PurchaseProduct,
  type PurchaseSelection,
} from "../src/lib/orders/reseller-cart.ts";
import type { PurchaseAccess } from "../src/lib/orders/purchase-contract.ts";

// Synthetic pure-test inputs only, never application data or production fixtures.
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const access: PurchaseAccess = {
  userId: uid(1),
  organizationId: uid(2),
  storeId: uid(3),
  activeMember: true,
  canReadSupplyPrices: true,
  allowedModalities: ["drop", "mixed_wholesale", "closed_grade"],
};
const response = () => ({
  organizationId: uid(2),
  storeId: uid(3),
  page: 1,
  pageSize: 20,
  total: 1,
  products: [
    {
      productId: uid(4),
      name: "Unit test model",
      variants: [
        { variantId: uid(5), sku: "TEST", attributes: { color: "Preto" } },
        { variantId: uid(6), sku: "TEST2", attributes: { color: "Branco" } },
      ],
      options: [5, 6].map((variant) => ({
        listingId: uid(7),
        offerId: uid(8),
        supplierId: uid(9),
        supplierName: "Unit test supplier",
        storeId: uid(3),
        modality: "mixed_wholesale",
        purchasePrice: variant === 5 ? "40.05" : "39.99",
        minimum: 5,
        eligible: true,
        supplierMinimum: 5,
        supplierMinimumValue: "0.00",
        group: { id: "group", revision: uid(10), offerIds: [uid(8)], minimum: 5 },
        grade: null,
        variantId: uid(variant),
      })),
    },
  ],
});
const selection = (quantity: number, variantId = uid(5)): PurchaseSelection => ({
  productId: uid(4),
  offerId: uid(8),
  supplierId: uid(9),
  storeId: uid(3),
  mode: "auto",
  variantId,
  quantity,
});

test("RPC DTO preserves per-variant prices and supplier-scoped group identity", () => {
  const dto = parsePurchaseCatalog(response(), access);
  assert.equal(dto.error, null);
  assert.equal(dto.scope?.groups[0].id, `${uid(9)}:group`);
  const preview = previewPurchase(
    dto.products ?? [],
    [selection(2), selection(3, uid(6))],
    dto.scope,
  );
  assert.deepEqual(
    preview.map((line) => line.subtotalCents),
    [8010n, 11997n],
  );
});
test("RPC DTO rejects extra sensitive financial fields, also nested", () => {
  const data = response();
  assert.equal(
    parsePurchaseCatalog({ ...data, supply_cost: "10" }, access).error,
    "INVALID_PURCHASE_CATALOG",
  );
  data.products[0].options[0] = { ...data.products[0].options[0], ...{ platform_amount: "10" } };
  assert.equal(parsePurchaseCatalog(data, access).error, "INVALID_PURCHASE_CATALOG");
});
test("RPC DTO cannot be reused by consumer or another organization", () => {
  assert.equal(
    parsePurchaseCatalog(response(), { ...access, canReadSupplyPrices: false }).error,
    "UNAUTHORIZED_PURCHASE",
  );
  assert.equal(
    parsePurchaseCatalog(response(), { ...access, organizationId: uid(99) }).error,
    "UNAUTHORIZED_PURCHASE",
  );
  const data = response();
  data.products[0].options[0].storeId = uid(99);
  assert.equal(parsePurchaseCatalog(data, access).error, "INVALID_PURCHASE_CATALOG");
});
test("RPC group declarations must agree and explicitly include the offer", () => {
  const data = response();
  data.products[0].options[1].group.revision = uid(99);
  assert.equal(parsePurchaseCatalog(data, access).error, "INVALID_PURCHASE_CATALOG");
  data.products[0].options[1].group.revision = uid(10);
  data.products[0].options[0].group.offerIds = [uid(99)];
  assert.equal(parsePurchaseCatalog(data, access).error, "INVALID_PURCHASE_CATALOG");
});
test("supplier monetary floor uses exact cents and cannot be compensated across suppliers", () => {
  const dto = parsePurchaseCatalog(response(), access);
  const products: PurchaseProduct[] = dto.products ?? [];
  products[0].options.forEach((option) => {
    option.supplierMinimumValue = "199.98";
  });
  const low = previewPurchase(products, [selection(5, uid(6))], dto.scope);
  assert.equal(low[0].block, "MIN_ORDER_VALUE_NOT_MET");
  products[0].options.forEach((option) => {
    option.supplierMinimumValue = "199.95";
  });
  assert.equal(previewPurchase(products, [selection(5, uid(6))], dto.scope)[0].block, null);
});
test("supplier quantity floor does not count another modality to authorize a purchase", () => {
  const dto = parsePurchaseCatalog(response(), access);
  const products = dto.products ?? [];
  products[0].options.forEach((option) => {
    option.supplierMinimum = 8;
  });
  assert.ok(
    previewPurchase(products, [selection(2), selection(3, uid(6))], dto.scope).every(
      (row) => row.block === "MOQ_NOT_MET",
    ),
  );
});
test("backend SQL protects groups from direct update, checks authorship and supplier scope", () => {
  const sql = readFileSync(
    new URL("../supabase/sql/reseller_catalog.sql", import.meta.url),
    "utf8",
  );
  assert.match(sql, /has_org_permission\(auth.uid\(\),_supplier,'catalog.manage'\)/);
  assert.match(sql, /current_user IS DISTINCT FROM pg_get_userbyid/);
  assert.match(sql, /member.mixed_config->'group' IS DISTINCT FROM g/);
  assert.match(sql, /member.organization_id<>o.organization_id/);
  assert.match(sql, /ORDER BY id FOR UPDATE NOWAIT/);
  assert.doesNotMatch(sql, /CREATE TABLE|ALTER TABLE/);
});
test("public checkout retains retail pricing and cannot switch into internal supply context", () => {
  const sql = readFileSync(
    new URL("../supabase/sql/commercial_checkout.sql", import.meta.url),
    "utf8",
  );
  assert.match(sql, /_idempotency_key,NULL::uuid/);
  assert.match(
    sql,
    /CASE WHEN _purchase_org IS NULL THEN _listing.retail_price::text ELSE _price::text END/,
  );
  assert.match(sql, /REVOKE ALL ON FUNCTION public.internal_create_commercial_order/);
  assert.match(sql, /internal_purchase_option\(_purchase_org,_listing.id,_variant.id\)/);
  assert.match(sql, /'purchase_organization',_purchase_org/);
});
test("reseller commercial validation and price locks precede inventory writes", () => {
  const sql = readFileSync(
    new URL("../supabase/sql/commercial_checkout.sql", import.meta.url),
    "utf8",
  );
  assert.ok(
    sql.indexOf("LOCK TABLE public.pricing_rules") <
      sql.indexOf("internal_purchase_option(_purchase_org"),
  );
  assert.ok(
    sql.indexOf("internal_reseller_commercial_lines(_resolved)") <
      sql.indexOf("INSERT INTO public.orders"),
  );
  assert.match(sql, /ORDER BY o.id FOR SHARE NOWAIT/);
  assert.match(sql, /buyer_organization_id/);
  assert.match(sql, /k NOT IN \('listingId','variantId','quantity','modality'\)/);
});

test("unavailable RPC option contains no usable purchase price", () => {
  const data = response();
  const dto = parsePurchaseCatalog(
    {
      ...data,
      products: [
        {
          ...data.products[0],
          options: [
            {
              listingId: uid(7),
              modality: "drop",
              variantId: uid(5),
              eligible: false,
              unavailableReason: "Modalidade indisponível",
            },
          ],
        },
      ],
    },
    access,
  );
  assert.equal(dto.error, null);
  assert.equal(dto.products?.[0].options.length, 0);
  assert.equal(dto.unavailableOptions?.length, 1);
});
test("SQL projects grade fields and preserves historical public per-line MOQ", () => {
  const catalog = readFileSync(
    new URL("../supabase/sql/reseller_catalog.sql", import.meta.url),
    "utf8",
  );
  const checkout = readFileSync(
    new URL("../supabase/sql/commercial_checkout.sql", import.meta.url),
    "utf8",
  );
  assert.match(
    catalog,
    /jsonb_build_object\('variant_id',x->>'variant_id','qty',\(x->>'qty'\)::integer\)/,
  );
  assert.match(checkout, /_purchase_org IS NULL AND _qty < _offer.moq/);
  assert.match(
    checkout,
    /IF _purchase_org IS NOT NULL THEN\s+_commercial_lines:=public.internal_reseller_commercial_lines/,
  );
});
test("SQL homologation artifacts are guarded, transactional and separate from Node assertions", () => {
  for (const name of [
    "reseller-commercial",
    "reseller-commercial-negative",
    "reseller-commercial-race",
    "reseller-commercial-observer",
  ]) {
    const sql = readFileSync(new URL(`./sql/${name}.sql`, import.meta.url), "utf8");
    assert.match(sql, /NOT EXECUTED/);
    assert.match(sql, /BEMMAIS_ISOLATED_TEST/);
    assert.match(sql, /ON_ERROR_STOP on/);
    assert.match(sql, /BEGIN/);
  }
});
