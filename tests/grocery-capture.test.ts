import { contextualBrandChoices } from "../src/lib/smartscan/grocery-capture.ts";
import test from "node:test";
import { groceryBrands } from "../src/lib/smartscan/grocery-capture.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  groceryUnits,
  groceryCategories,
  validCaptureBarcode,
  validCaptureDate,
  groceryUnitSuggestion,
} from "../src/lib/smartscan/grocery-capture.ts";
import { capturePayload, captureIdentity } from "../src/lib/smartscan/catalog-capture.ts";
const product = {
  name: "Café torrado 500 g",
  description: "",
  shortDescription: "",
  reference: "",
  brandId: null,
  categoryId: null,
  variants: [
    {
      attributes: { conteudo: "500 g", embalagem: "package" },
      quantity: 3,
      unitCode: "package" as const,
      unitsPerPackage: null,
      barcode: null,
      lotCode: null,
      expiresAt: null,
    },
  ],
};
const read = (p: string) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
test("grocery capture offers only unit package box and bundle without guessing packaging", () => {
  assert.deepEqual(Object.keys(groceryUnits), ["unit", "package", "box", "bundle"]);
  assert.equal(groceryUnitSuggestion(" Caixa "), "box");
  assert.equal(groceryUnitSuggestion(undefined), "");
  assert.equal(groceryUnitSuggestion("12 unidades"), "");
});
test("three boxes stay three boxes and package contents do not multiply initial inventory", () => {
  const value = capturePayload.parse({
    ...product,
    variants: [
      {
        ...product.variants[0],
        attributes: { embalagem: "box" },
        unitCode: "box",
        unitsPerPackage: 12,
      },
    ],
  });
  assert.equal(value.variants[0].quantity, 3);
  assert.equal(value.variants[0].unitsPerPackage, 12);
});
test("barcode lot expiry and package contents are optional", () => {
  assert.equal(capturePayload.safeParse(product).success, true);
  assert.equal(
    capturePayload.safeParse({ ...product, variants: [{ attributes: {}, quantity: null }] })
      .success,
    true,
  );
  assert.equal(
    capturePayload.safeParse({
      ...product,
      variants: [{ attributes: {}, quantity: 2, unitCode: null }],
    }).success,
    false,
  );
});
test("official barcode checksum is validated and never invented", () => {
  assert.equal(validCaptureBarcode("4006381333931"), true);
  for (const code of ["4006381333932", "abc", "123", "400638133393"])
    assert.equal(validCaptureBarcode(code), false);
  assert.equal(
    capturePayload.safeParse({
      ...product,
      variants: [{ ...product.variants[0], barcode: "4006381333931" }],
    }).success,
    true,
  );
});
test("expiry requires a real calendar date and lot has bounded text", () => {
  assert.equal(validCaptureDate("2028-02-29"), true);
  for (const date of ["2027-02-29", "2026-13-01", "2026-02-30", "31/12/2027"])
    assert.equal(validCaptureDate(date), false);
  assert.equal(
    capturePayload.safeParse({
      ...product,
      variants: [{ ...product.variants[0], lotCode: "A".repeat(81) }],
    }).success,
    false,
  );
});
test("only grocery taxonomy is offered and produce descendants stay out", () => {
  const categories = [
    { id: "1", name: "Supermercado", slug: "supermercado" },
    { id: "2", parent_id: "1", name: "Mercearia" },
    { id: "3", parent_id: "1", name: "Hortifruti" },
    { id: "4", parent_id: "3", name: "Frutas" },
    { id: "5", name: "Calçados" },
  ];
  assert.deepEqual(
    groceryCategories(categories).map((c) => c.id),
    ["1", "2"],
  );
  assert.deepEqual(groceryCategories([{ id: "1", name: "Calçados" }]), []);
});
test("image identity distinguishes flavor contents package size and barcode but not lot/date/count", () => {
  const identity = captureIdentity(product);
  assert.notEqual(
    identity,
    captureIdentity({
      ...product,
      variants: [
        { ...product.variants[0], attributes: { conteudo: "1 kg", embalagem: "package" } },
      ],
    }),
  );
  assert.notEqual(
    identity,
    captureIdentity({
      ...product,
      variants: [{ ...product.variants[0], barcode: "4006381333931" }],
    }),
  );
  assert.equal(
    identity,
    captureIdentity({
      ...product,
      variants: [
        { ...product.variants[0], quantity: 1, lotCode: "OUTRO", expiresAt: "2029-01-01" },
      ],
    }),
  );
});
test("grocery SQL appends initial movement already linked to optional real lot and preserves authorizations", () => {
  const sql = read("supabase/migrations/20261218183502_grocery_catalog_capture.sql");
  assert.equal(
    (sql.match(/CREATE OR REPLACE FUNCTION public.commit_catalog_capture/g) ?? []).length,
    1,
  );
  assert.equal(
    (sql.match(/REVOKE ALL ON FUNCTION public.commit_catalog_capture/g) ?? []).length,
    1,
  );
  assert.match(sql, /created_by,inventory_lot_id/);
  assert.match(sql, /auth.uid\(\),lot\)/);
  assert.match(sql, /lot_code DROP NOT NULL/);
  assert.match(sql, /CATALOG_EXPIRY_INVALID/);
  assert.match(sql, /inventory.intake.create/);
  assert.doesNotMatch(
    sql,
    /qty\s*\*|UPDATE public.inventory_movements|DELETE FROM|INSERT INTO public.role_permissions|finance.read/,
  );
});
test("mobile grocery flow keeps camera gallery skip and final save without footwear counts", () => {
  const ui = read("src/components/admin/CatalogCaptureWizard.tsx");
  for (const phrase of [
    "Código de barras",
    "Lote e validade",
    "Como será contado?",
    "Pular por enquanto",
    "Salvar tudo e concluir",
  ])
    assert.ok(ui.includes(phrase));
  assert.doesNotMatch(ui, /uma unidade é um par|Quais cores e tamanhos|Adicionar cor/);
  assert.match(ui, /groceryCategories/);
});

test("brand picker does not advertise legacy footwear brands and keeps selected or explicitly searched brands", () => {
  const brands = [
    { id: "old", name: "Adidas" },
    { id: "grocery", name: "L Oréal Paris" },
  ];
  assert.deepEqual(contextualBrandChoices(brands, "", "grocery"), [brands[1]]);
  assert.deepEqual(contextualBrandChoices(brands, "", ""), []);
  assert.deepEqual(contextualBrandChoices([brands[1]], "L Oréal", ""), [brands[1]]);
  assert.deepEqual(contextualBrandChoices([brands[0]], "Adidas", ""), [brands[0]]);
});

test("listas atuais retiram marcas exatas da carga anterior sem apagar marcas de consumo", () => {
  const old = { id: "old", name: "Adidas", slug: "adidas" };
  const consumption = { id: "new", name: "L'Oréal Paris", slug: "l-oreal-paris" };
  assert.deepEqual(groceryBrands([old, consumption]), [consumption]);
  assert.deepEqual(groceryBrands([old, consumption], "old"), [old, consumption]);
  assert.deepEqual(
    groceryBrands([{ id: "custom", name: "Adidas", slug: "marca-revisada" }]).map(
      (item) => item.id,
    ),
    ["custom"],
  );
});

test("escopo de referência não altera os objetos e preserva a categoria histórica selecionada", () => {
  const root = { id: "root", name: "Supermercado", slug: "supermercado" };
  const historical = { id: "old", name: "Categoria anterior", slug: "anterior" };
  assert.deepEqual(groceryCategories([root, historical]), [root]);
  assert.deepEqual(groceryCategories([root, historical], "old"), [root, historical]);
  assert.equal(historical.slug, "anterior");
});
