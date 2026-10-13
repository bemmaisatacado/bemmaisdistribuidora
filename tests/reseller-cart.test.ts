import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  previewPurchase,
  purchaseIntent,
  purchasePriceRows,
  type PurchaseProduct,
  type PurchaseSelection,
} from "../src/lib/orders/reseller-cart.ts";

// Synthetic unit-test input only. No production fixtures, catalog writes or SQL.
const product = (): PurchaseProduct => ({
  productId: "product",
  name: "Test model",
  variants: [
    { variantId: "black-38", sku: "sku-38", attributes: { color: "Preto", size: "38" } },
    { variantId: "white-40", sku: "sku-40", attributes: { color: "Branco", size: "40" } },
  ],
  options: [
    {
      listingId: "drop-listing",
      offerId: "offer",
      supplierId: "supplier",
      supplierName: "Supplier",
      storeId: "store",
      modality: "drop",
      purchasePrice: "50.10",
      minimum: 1,
      eligible: true,
      unavailableReason: null,
      grade: null,
      variants: ["black-38", "white-40"],
    },
    {
      listingId: "mixed-listing",
      offerId: "offer",
      supplierId: "supplier",
      supplierName: "Supplier",
      storeId: "store",
      modality: "mixed_wholesale",
      purchasePrice: "40.05",
      minimum: 5,
      eligible: true,
      unavailableReason: null,
      grade: null,
      variants: ["black-38", "white-40"],
    },
  ],
});
const line = (changes: Partial<PurchaseSelection> = {}): PurchaseSelection => ({
  productId: "product",
  variantId: "black-38",
  quantity: 1,
  offerId: "offer",
  supplierId: "supplier",
  storeId: "store",
  mode: "auto",
  ...changes,
});

test("one product exposes distinct modality prices without duplicating master identity", () => {
  const rows = purchasePriceRows(product());
  assert.deepEqual(
    rows.map((row) => row.price),
    ["50.10", "40.05"],
  );
  assert.deepEqual(
    rows.map((row) => row.listingId),
    ["drop-listing", "mixed-listing"],
  );
});
test("unavailable modality does not expose a usable price or become checkout intent", () => {
  const p = product();
  p.options.forEach((option) => {
    option.eligible = false;
  });
  assert.ok(purchasePriceRows(p).every((row) => row.price === null));
  assert.equal(purchaseIntent(previewPurchase([p], [line()])), null);
});
test("different colors and sizes meet the actual mixed minimum and retain identifiers", () => {
  const preview = previewPurchase(
    [product()],
    [line({ quantity: 2 }), line({ variantId: "white-40", quantity: 3 })],
  );
  assert.ok(preview.every((row) => row.modality === "mixed_wholesale" && row.remaining === 0));
  assert.equal(preview[0].subtotalCents, 8010n);
  assert.deepEqual(
    purchaseIntent(preview)?.map((item) => item.variantId),
    ["black-38", "white-40"],
  );
});
test("losing minimum automatically returns to authorized Drop without overwriting prices", () => {
  const p = product();
  const before = JSON.stringify(p);
  const preview = previewPurchase(
    [p],
    [line({ quantity: 2 }), line({ variantId: "white-40", quantity: 2 })],
  );
  assert.ok(
    preview.every(
      (row) => row.modality === "drop" && row.unitPrice === "50.10" && row.remaining === 1,
    ),
  );
  assert.equal(JSON.stringify(p), before);
});
test("supplier, offer and store cannot be consolidated to reach a minimum", () => {
  for (const change of [{ supplierId: "other" }, { offerId: "other" }, { storeId: "other" }]) {
    const preview = previewPurchase(
      [product()],
      [line({ quantity: 3 }), line({ quantity: 3, ...change })],
    );
    assert.equal(preview[0].modality, "drop");
    assert.equal(preview[0].remaining, 2);
    assert.equal(preview[1].block, "MODALITY_UNAVAILABLE");
  }
});
test("closed grade accepts only exact composition and common integer multiples", () => {
  const p = product();
  p.options = [
    {
      ...p.options[0],
      listingId: "grade-listing",
      modality: "closed_grade",
      grade: [
        { variantId: "black-38", quantity: 1 },
        { variantId: "white-40", quantity: 2 },
      ],
    },
  ];
  const selections = [
    line({ quantity: 2, mode: "closed_grade" }),
    line({ quantity: 4, variantId: "white-40", mode: "closed_grade" }),
  ];
  assert.ok(previewPurchase([p], selections).every((row) => row.block === null));
  assert.equal(purchaseIntent(previewPurchase([p], [selections[0]])), null);
  assert.equal(
    purchaseIntent(previewPurchase([p], [selections[0], { ...selections[1], quantity: 3 }])),
    null,
  );
});
test("request contains only real selected listing, variant, modality and quantity, not internal prices", () => {
  const intent = purchaseIntent(previewPurchase([product()], [line()]));
  assert.deepEqual(intent, [
    { listingId: "drop-listing", variantId: "black-38", quantity: 1, modality: "drop" },
  ]);
  assert.doesNotMatch(JSON.stringify(intent), /purchasePrice|supplierId|subtotal|unitPrice/);
});
test("ambiguous prices fail closed instead of selecting the cheapest arbitrarily", () => {
  const p = product();
  p.options.push({ ...p.options[0], listingId: "another", purchasePrice: "1.00" });
  assert.equal(previewPurchase([p], [line()])[0].block, "COMMERCIAL_OPTIONS_AMBIGUOUS");
});
test("unknown variant, negative quantity and invalid price cannot produce an intent", () => {
  assert.equal(
    purchaseIntent(previewPurchase([product()], [line({ variantId: "unknown" })])),
    null,
  );
  assert.equal(purchaseIntent(previewPurchase([product()], [line({ quantity: -1 })])), null);
  const p = product();
  p.options.forEach((option) => {
    option.purchasePrice = "NaN";
  });
  assert.equal(purchaseIntent(previewPurchase([p], [line()])), null);
});
test("public storefront routes do not import the internal pricing component or helper", () => {
  const root = new URL("../src/routes/", import.meta.url);
  for (const file of readdirSync(root).filter(
    (name) => name.startsWith("s.") && name.endsWith(".tsx"),
  )) {
    const source = readFileSync(new URL(file, root), "utf8");
    assert.doesNotMatch(source, /orders\/reseller-cart|reseller\/purchase-catalog|purchasePrice/);
  }
});
