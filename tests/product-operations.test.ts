import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  catalogDecimal,
  productOperationError,
  productCommercialData,
} from "../src/lib/catalog/product-operations.ts";
import { isCategoryChangeBlocked } from "../src/lib/catalog/product-editing.ts";
const read = (p: string) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const sql = () =>
  read("supabase/migrations/20261218190817_catalog_editor_commercial_operations.sql");
test("commercial decimal input reuses cents helpers without floating point authority", () => {
  assert.equal(catalogDecimal("399,90"), "399.90");
  assert.equal(catalogDecimal("0.10"), "0.10");
  assert.equal(catalogDecimal("00012.5"), "12.50");
  for (const value of ["", "-1", "NaN", "1e3", "1.001", "1.000,00"])
    assert.throws(() => catalogDecimal(value));
});
test("initial missing category can be completed without changing structured variants", () => {
  const variants = [{ attributes: { conteudo: "400 ml", embalagem: "unit" } }];
  assert.equal(isCategoryChangeBlocked(null, "grocery", variants), false);
  assert.equal(isCategoryChangeBlocked("old", "grocery", variants), true);
  assert.equal(isCategoryChangeBlocked("same", "same", variants), false);
});
test("parent catalog renders nested product route instead of listing", () => {
  const source = read("src/routes/_authenticated/admin/produtos.tsx");
  assert.match(source, /component: ProductRoute/);
  assert.match(source, /return child \? <Outlet/);
  assert.match(source, /Editar produto/);
  assert.match(source, /r.variant_count/);
  assert.match(source, /r.brand_name/);
  assert.match(source, /r.category_name/);
});
test("private commercial queries and operational tabs require real admin authorization", () => {
  const source = read("src/routes/_authenticated/admin/produtos.$productId.tsx");
  assert.match(source, /useCatalogAdmin\(user.id\)/);
  assert.match(source, /isAdmin\s*\? db/);
  assert.match(source, /isAdmin && tab === "Comercial"/);
  assert.match(source, /actorId=\{user.id\}/);
  assert.match(
    read("src/components/admin/ProductCommercialPanel.tsx"),
    /"product-commercial", actorId, productId/,
  );
});
test("commercial DTO handles honest empty state and strips unexpected secret fields", () => {
  const value = productCommercialData.parse({
    organizations: [],
    offers: [],
    variants: [],
    listings: [],
    prices: [],
    secret: "not-exposed",
  });
  assert.deepEqual(value, {
    organizations: [],
    offers: [],
    variants: [],
    listings: [],
    prices: [],
  });
  assert.equal("secret" in value, false);
});
test("removal is reversible logical archival and blocks historical or commercial references", () => {
  const source = sql();
  assert.match(source, /status='archived'/);
  assert.match(source, /restore_catalog_product/);
  assert.match(source, /CATALOG_REMOVE_REFERENCES/);
  assert.match(source, /public.inventory_movements/);
  assert.match(source, /public.supplier_offers/);
  assert.match(source, /public.store_listings/);
  assert.match(source, /public.order_items/);
  assert.match(source, /FOR UPDATE/);
  assert.doesNotMatch(
    source,
    /DELETE FROM|UPDATE public.inventory_movements|UPDATE public.order_items/,
  );
});
test("all new RPCs reject non-admin calls and revoke anonymous execute", () => {
  const source = sql();
  assert.equal(
    (source.match(/IF auth.uid\(\) IS NULL OR NOT public.is_platform_admin/g) ?? []).length,
    4,
  );
  for (const name of [
    "remove_catalog_product",
    "restore_catalog_product",
    "admin_product_commercial",
    "save_catalog_commercial",
  ])
    assert.match(source, new RegExp("REVOKE ALL ON FUNCTION public\\." + name));
});
test("cost and margins reuse existing offers listing and SQL pricing engine, never products", () => {
  const source = sql();
  assert.match(source, /INSERT INTO public.supplier_offer_variants/);
  assert.match(source, /UPDATE public.store_listings SET retail_price/);
  assert.match(source, /public.resolve_platform_price/);
  assert.match(source, /r.platform_amount\/r.reseller_cost\*100/);
  assert.match(source, /l.retail_price-r.reseller_cost/);
  assert.doesNotMatch(
    source,
    /CREATE TABLE|ALTER TABLE public.products|supply_cost.*UPDATE public.products/,
  );
});
test("removal requires reason and stale edit protection with explicit confirmation UI", () => {
  const source = read("src/components/admin/ProductRemovalButton.tsx");
  assert.match(source, /Motivo obrigatório/);
  assert.match(source, /Confirmar remoção/);
  assert.match(source, /_expected_updated_at/);
  assert.match(sql(), /CATALOG_EDIT_CONFLICT/);
  assert.match(sql(), /CATALOG_REASON_REQUIRED/);
});
test("safe domain errors never reveal arbitrary SQL diagnostics", () => {
  assert.match(productOperationError("CATALOG_REMOVE_REFERENCES"), /preservar/);
  assert.equal(productOperationError("secret schema details").includes("secret"), false);
});
