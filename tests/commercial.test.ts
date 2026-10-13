import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { commercialError, type CommercialContract } from "../src/lib/orders/commercial.ts";
const contract = (changes: Partial<CommercialContract> = {}): CommercialContract => ({
  modality: "drop",
  supplierModalities: ["drop", "wholesale", "mixed_wholesale", "closed_grade"],
  offerModalities: ["drop", "wholesale", "mixed_wholesale", "closed_grade"],
  unitSale: true,
  offerMinimum: 1,
  supplierMinimum: null,
  supplierMinimumValue: null,
  specificAllowed: true,
  mixedMinimum: 3,
  freeTextRules: "",
  grade: null,
  ...changes,
});
const lines = [{ variantId: "a", quantity: 1, price: "39.90" }];
test("Drop unitário requer autorização positiva do fornecedor e da oferta", () => {
  assert.equal(commercialError(contract(), lines), null);
  assert.equal(commercialError(contract({ unitSale: false }), lines), "DROP_NOT_ALLOWED");
  assert.equal(commercialError(contract({ specificAllowed: null }), lines), "DROP_NOT_ALLOWED");
});
test("modalidade não pode ampliar permissões do fornecedor", () => {
  assert.equal(commercialError(contract({ supplierModalities: [] }), lines), "INVALID_MODALITY");
});
test("Atacado tradicional preserva mínimo por SKU", () => {
  const c = contract({ modality: "wholesale", offerMinimum: 3 });
  assert.equal(commercialError(c, lines), "MOQ_NOT_MET");
  assert.equal(commercialError(c, [{ ...lines[0], quantity: 3 }]), null);
});
test("Variado agrega SKUs da oferta sem dispensar mínimos", () => {
  const c = contract({ modality: "mixed_wholesale" });
  assert.equal(
    commercialError(c, [...lines, { variantId: "b", quantity: 2, price: "50.00" }]),
    null,
  );
  assert.equal(commercialError(c, lines), "MOQ_NOT_MET");
  assert.equal(
    commercialError({ ...c, mixedMinimum: null }, lines),
    "COMMERCIAL_CONFIGURATION_REQUIRED",
  );
  assert.equal(
    commercialError({ ...c, freeTextRules: "3 modelos diferentes" }, lines),
    "COMMERCIAL_RULE_UNSTRUCTURED",
  );
});
test("Grade exige composição completa e múltiplos iguais", () => {
  const c = contract({
    modality: "closed_grade",
    grade: [
      { variantId: "a", quantity: 1 },
      { variantId: "b", quantity: 2 },
    ],
  });
  const valid = [lines[0], { variantId: "b", quantity: 2, price: "50.00" }];
  assert.equal(commercialError(c, valid), null);
  assert.equal(
    commercialError(
      c,
      valid.map((line) => ({ ...line, quantity: line.quantity * 2 })),
    ),
    null,
  );
  assert.equal(commercialError(c, lines), "GRADE_COMPOSITION_INVALID");
  assert.equal(
    commercialError(c, [lines[0], { ...valid[1], quantity: 3 }]),
    "GRADE_COMPOSITION_INVALID",
  );
  assert.equal(commercialError({ ...c, grade: null }, valid), "GRADE_CONFIGURATION_REQUIRED");
});
test("valores por modalidade e mínimo monetário usam centavos exatos", () => {
  assert.equal(commercialError(contract({ supplierMinimumValue: "39.90" }), lines), null);
  assert.equal(
    commercialError(contract({ supplierMinimumValue: "39.91" }), lines),
    "MIN_ORDER_VALUE_NOT_MET",
  );
  assert.equal(
    commercialError(contract({ modality: "wholesale", supplierMinimumValue: "39.91" }), [
      { ...lines[0], price: "45.00" },
    ]),
    null,
  );
});
test("SQL valida lote antes do estoque e preserva preço, auth e intenção idempotente", () => {
  const sql = readFileSync(
    new URL("../supabase/sql/commercial_checkout.sql", import.meta.url),
    "utf8",
  );
  assert.ok(
    sql.indexOf("PERFORM public.validate_checkout_commercial(_commercial_lines)") <
      sql.indexOf("-- Deterministic owner+variant"),
  );
  assert.match(sql, /_listing\.retail_price::text/);
  assert.doesNotMatch(sql, /_raw->>'(?:price|unit_price|supplier_id)'/);
  assert.match(sql, /_raw->>'modality' IS DISTINCT FROM _listing.modality::text/);
  assert.match(sql, /AND store_id = _store.id/);
  assert.match(sql, /checkout_intent_fingerprint=_fingerprint/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public.validate_checkout_commercial/);
  assert.match(sql, /FOR SHARE NOWAIT/);
});
