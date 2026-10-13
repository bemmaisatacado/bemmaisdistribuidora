import test from "node:test";
import assert from "node:assert/strict";
import {
  purchaseAccessError,
  supplyQueryContract,
  supplyCatalogContract,
  purchaseBillingContract,
  mixedGroupContractError,
  type PurchaseAccess,
  type MixedPurchaseGroup,
} from "../src/lib/orders/purchase-contract.ts";
import type { CommercialContract } from "../src/lib/orders/commercial.ts";
import {
  previewPurchase,
  type PurchaseProduct,
  type PurchaseSelection,
} from "../src/lib/orders/reseller-cart.ts";

// Synthetic inputs only in tests; no application fixtures or database operations.
const access: PurchaseAccess = {
  userId: "buyer",
  organizationId: "org",
  storeId: "store",
  activeMember: true,
  canReadSupplyPrices: true,
  allowedModalities: ["drop", "mixed_wholesale"],
};
const group: MixedPurchaseGroup = {
  id: "group",
  revision: "1",
  organizationId: "org",
  storeId: "store",
  supplierId: "supplier",
  active: true,
  supplierAuthorized: true,
  offerIds: ["a", "b"],
  minimum: 5,
};
const model = (id: string): PurchaseProduct => ({
  productId: id,
  name: id,
  variants: [{ variantId: id, sku: id, attributes: { color: "Preto" } }],
  options: ["drop", "mixed_wholesale"].map((modality) => ({
    listingId: `${id}-${modality}`,
    offerId: id,
    supplierId: "supplier",
    supplierName: "Supplier",
    storeId: "store",
    modality: modality === "drop" ? "drop" : "mixed_wholesale",
    purchasePrice: modality === "drop" ? "50.10" : "40.05",
    minimum: modality === "drop" ? 1 : 2,
    eligible: true,
    unavailableReason: null,
    grade: null,
    variants: [id],
    mixedGroupId: "group",
  })),
});
const line = (id: string, quantity: number): PurchaseSelection => ({
  productId: id,
  variantId: id,
  quantity,
  offerId: id,
  supplierId: "supplier",
  storeId: "store",
  mode: "auto",
});
const scope = (groups: MixedPurchaseGroup[] = [group]) => ({
  organizationId: "org",
  storeId: "store",
  groups,
});
const intent = () => ({
  organizationId: "org",
  storeId: "store",
  idempotencyKey: "attempt-123",
  items: [{ listingId: "a-drop", variantId: "a", quantity: 1, modality: "drop" }],
});

test("supply query validates pagination and does not authorize organization selector", () => {
  assert.equal(
    supplyQueryContract({ organizationId: "other", storeId: "store" }, access).error,
    "UNAUTHORIZED_PURCHASE",
  );
  assert.equal(
    supplyQueryContract({ organizationId: "org", storeId: "store", pageSize: 500 }, access).error,
    "INVALID_PURCHASE_QUERY",
  );
  assert.equal(
    supplyQueryContract({ organizationId: "org", storeId: "store" }, access).error,
    null,
  );
});
test("consumer, inactive member and missing supply-price permission fail closed", () => {
  for (const changes of [
    { userId: null },
    { activeMember: false },
    { canReadSupplyPrices: false },
  ]) {
    assert.equal(
      purchaseAccessError({ ...access, ...changes }, "org", "store"),
      "UNAUTHORIZED_PURCHASE",
    );
    assert.equal(supplyCatalogContract([model("a")], { ...access, ...changes }), null);
  }
});
test("catalog DTO projects only authorized prices and removes private row fields", () => {
  const product = { ...model("a"), supply_cost: "10", metadata: { secret: "hidden" } };
  product.variants[0].attributes.supplier_cost = "private";
  product.options[0] = {
    ...product.options[0],
    unavailableReason: "private supplier note",
    eligible: false,
  };
  const result = supplyCatalogContract([product], { ...access, allowedModalities: ["drop"] });
  assert.equal(result?.[0].options.length, 1);
  assert.equal(result?.[0].options[0].purchasePrice, "");
  assert.doesNotMatch(JSON.stringify(result), /supply_cost|supplier_cost|metadata|secret|private/);
});
test("explicit supplier group combines distinct models without losing listing identities", () => {
  const preview = previewPurchase([model("a"), model("b")], [line("a", 2), line("b", 3)], scope());
  assert.deepEqual(
    preview.map((item) => item.listingId),
    ["a-mixed_wholesale", "b-mixed_wholesale"],
  );
  assert.ok(preview.every((item) => item.groupQuantity === 5 && item.remaining === 0));
});
test("loss of common minimum falls back to permitted Drop", () => {
  const preview = previewPurchase([model("a"), model("b")], [line("a", 1), line("b", 1)], scope());
  assert.ok(preview.every((item) => item.modality === "drop" && item.remaining === 3));
});
test("group cannot bridge another tenant, supplier, store or unapproved offer", () => {
  for (const change of [
    { organizationId: "other" },
    { supplierId: "other" },
    { storeId: "other" },
    { supplierAuthorized: false },
    { active: false },
    { offerIds: ["a"] },
  ]) {
    const preview = previewPurchase(
      [model("a"), model("b")],
      [line("a", 1), line("b", 1)],
      scope([{ ...group, ...change }]),
    );
    assert.ok(preview.every((item) => item.modality === "drop"));
  }
});
test("missing or ambiguous group authorization never permits cross-offer aggregation", () => {
  for (const groups of [[], [group, group]]) {
    const result = previewPurchase(
      [model("a"), model("b")],
      [line("a", 1), line("b", 1)],
      scope(groups),
    );
    assert.ok(result.every((item) => item.modality === "drop"));
  }
});
test("mixed group respects strongest configured offer floor consistently", () => {
  const b = model("b");
  b.options[1].minimum = 8;
  const result = previewPurchase([model("a"), b], [line("a", 3), line("b", 3)], scope());
  assert.ok(result.every((item) => item.minimum === 8 && item.modality === "drop"));
});
test("billing rejects client price, cost, supplier, group and privileged modality fields", () => {
  for (const field of ["price", "Price", "cost", "supplierId", "stockOwner", "groupId"]) {
    const input = intent();
    assert.equal(
      purchaseBillingContract({ ...input, [field]: "1" }, access, {
        products: [model("a")],
        groups: [],
      }).error,
      "INVALID_PURCHASE_INTENT",
    );
    assert.equal(
      purchaseBillingContract({ ...input, items: [{ ...input.items[0], [field]: "1" }] }, access, {
        products: [model("a")],
        groups: [],
      }).error,
      "INVALID_PURCHASE_INTENT",
    );
  }
});
test("billing specification derives price and buyer from trusted backend facts", () => {
  const result = purchaseBillingContract(intent(), access, { products: [model("a")], groups: [] });
  assert.equal(result.error, null);
  assert.equal(result.buyerUserId, "buyer");
  assert.equal(result.lines?.[0].unitPrice, "50.10");
  assert.equal(result.lines?.[0].subtotalCents, "5010");
  assert.equal(
    purchaseBillingContract(
      intent(),
      { ...access, organizationId: "other" },
      { products: [model("a")], groups: [] },
    ).error,
    "UNAUTHORIZED_PURCHASE",
  );
});
test("listing modality tampering and below-minimum discounts are rejected", () => {
  const input = intent();
  input.items[0].modality = "mixed_wholesale";
  assert.equal(
    purchaseBillingContract(input, access, { products: [model("a")], groups: [] }).error,
    "INCOMPATIBLE_PURCHASE_ITEM",
  );
  input.items[0].listingId = "a-mixed_wholesale";
  assert.equal(
    purchaseBillingContract(input, access, { products: [model("a")], groups: [] }).error,
    "PURCHASE_REVALIDATION_REQUIRED",
  );
});
test("group billing retains exact authoritative prices per listing", () => {
  const input = {
    ...intent(),
    items: ["a", "b"].map((id) => ({
      listingId: `${id}-mixed_wholesale`,
      variantId: id,
      quantity: id === "a" ? 2 : 3,
      modality: "mixed_wholesale",
    })),
  };
  const b = model("b");
  b.options[1].purchasePrice = "39.99";
  const result = purchaseBillingContract(input, access, {
    products: [model("a"), b],
    groups: [group],
  });
  assert.equal(result.error, null);
  assert.deepEqual(
    result.lines?.map((item) => item.subtotalCents),
    ["8010", "11997"],
  );
});

test("supplier group contract reuses 15.2 floors and blocks unstructured conditions", () => {
  const contract: CommercialContract = {
    modality: "mixed_wholesale",
    supplierModalities: ["mixed_wholesale"],
    offerModalities: ["mixed_wholesale"],
    unitSale: true,
    offerMinimum: 2,
    supplierMinimum: 5,
    supplierMinimumValue: null,
    specificAllowed: true,
    mixedMinimum: 2,
    freeTextRules: "",
    grade: null,
  };
  const declarations = ["a", "b"].map((offerId) => ({ offerId, supplierId: "supplier", contract }));
  assert.equal(mixedGroupContractError(group, declarations), null);
  assert.equal(
    mixedGroupContractError({ ...group, minimum: 4 }, declarations),
    "COMMERCIAL_GROUP_MINIMUM_INVALID",
  );
  assert.equal(
    mixedGroupContractError(group, [{ ...declarations[0], supplierId: "other" }, declarations[1]]),
    "INCOMPATIBLE_COMMERCIAL_GROUP",
  );
  assert.equal(
    mixedGroupContractError(
      group,
      declarations.map((entry) => ({
        ...entry,
        contract: { ...contract, freeTextRules: "undetermined condition" },
      })),
    ),
    "COMMERCIAL_GROUP_NOT_ALLOWED",
  );
});
test("declared group without trusted authorization cannot silently use isolated offer discount", () => {
  const result = previewPurchase([model("a")], [line("a", 3)]);
  assert.equal(result[0].modality, "drop");
});
