import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeGtin,
  smartScanAnalysisSchema,
  smartScanCommitSchema,
  smartScanStoragePath,
  validateSmartScanImage,
} from "../src/lib/smartscan/schema.ts";

const image = (overrides: Partial<File> = {}) =>
  ({
    name: "produto.jpg",
    type: "image/jpeg",
    size: 100,
    ...overrides,
  }) as File;

test("SmartScan accepts only safe image uploads", () => {
  assert.equal(validateSmartScanImage(image()), null);
  assert.match(validateSmartScanImage(image({ type: "application/pdf" })), /JPG/);
  assert.match(validateSmartScanImage(image({ size: 11 * 1024 * 1024 })), /10 MB/);
  assert.match(
    validateSmartScanImage(image({ name: "produto.svg", type: "image/svg+xml" })),
    /JPG/,
  );
});

test("SmartScan preserves unknown facts as null and requires a provenance", () => {
  const field = { value: null, source: "ai_suggestion" } as const;
  const parsed = smartScanAnalysisSchema.parse({
    commercial_name: field,
    brand: field,
    manufacturer: field,
    department: field,
    category: field,
    subcategory: field,
    short_description: field,
    full_description: field,
    net_weight: field,
    net_volume: field,
    measurement_unit: field,
    package_type: field,
    variant: field,
    gtin: field,
    packaging_information: field,
    keywords: { value: [], source: "image" },
    seo_title: field,
    seo_description: field,
    observed_text: [],
    confidence_notes: [],
  });
  assert.equal(parsed.gtin.value, null);
  assert.throws(() =>
    smartScanAnalysisSchema.parse({ ...parsed, brand: { value: "Marca", source: "invented" } }),
  );
});

test("SmartScan normalizes a GTIN but never turns an internal code into one", () => {
  assert.equal(normalizeGtin("789-1234 567-895"), "7891234567895");
  assert.equal(normalizeGtin("BMI-00001"), null);
  assert.equal(normalizeGtin(""), null);
});

test("SmartScan commit supports draft products with no quantity or price", () => {
  const parsed = smartScanCommitSchema.parse({
    sessionId: "11111111-1111-4111-8111-111111111111",
    name: "Sabão neutro",
    description: null,
    shortDescription: null,
    gtin: null,
    categoryId: null,
    brandId: null,
    attributes: {},
    quantity: null,
    packageUnit: "unit",
    unitsPerPackage: 1,
    lotCode: null,
    expiresAt: null,
    manufacturedAt: null,
    locationCode: null,
    unitCost: null,
    suggestedRetailPrice: null,
  });
  assert.equal(parsed.quantity, null);
  assert.equal(parsed.suggestedRetailPrice, null);
});

test("SmartScan storage paths are organization/session scoped and never preserve a filename", () => {
  const path = smartScanStoragePath(
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222",
    "Frente Produto.JPG",
  );
  assert.match(
    path,
    /^11111111-1111-4111-8111-111111111111\/22222222-2222-4222-8222-222222222222\/[0-9a-f-]+\.jpg$/,
  );
});
