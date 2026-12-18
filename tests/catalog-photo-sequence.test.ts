import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { zodTextFormat } from "openai/helpers/zod";
import {
  appendCatalogPhotos,
  catalogPhotoInput,
  catalogPhotoSuggestion,
  catalogPhotoWireSuggestion,
  normalizePhotoIdentifiers,
  MAX_CATALOG_PHOTO_TOTAL_BYTES,
} from "../src/lib/smartscan/catalog-photo.ts";
const read = (p: string) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const suggestion = {
  name: "Shampoo 400 ml",
  reference: null,
  brand: null,
  category: null,
  description: "Descrição revisável.",
  shortDescription: null,
  attributes: [],
  notes: [],
  barcode: null,
  lotCode: null,
  expiresAt: null,
};
test("sequential photographs append without replacing previous views", () => {
  const front = { name: "frente", size: 100 },
    back = { name: "verso", size: 200 };
  const initial = [front];
  assert.deepEqual(appendCatalogPhotos(initial, [back]), [front, back]);
  assert.deepEqual(initial, [front]);
  assert.equal(appendCatalogPhotos([front, back], [front, back]).length, 4);
  assert.throws(() => appendCatalogPhotos([front, back, front, back], [front]));
});
test("aggregate image budget keeps four-photo request bounded for Vercel", () => {
  assert.throws(() =>
    appendCatalogPhotos([{ size: MAX_CATALOG_PHOTO_TOTAL_BYTES }], [{ size: 1 }]),
  );
  assert.equal(
    catalogPhotoInput.safeParse({ images: Array(4).fill("data:image/jpeg;base64,AAAA") }).success,
    true,
  );
  assert.equal(
    catalogPhotoInput.safeParse({ images: Array(5).fill("data:image/jpeg;base64,AAAA") }).success,
    false,
  );
});
test("barcode read from photos preserves zeros and requires correct check digit", () => {
  const result = normalizePhotoIdentifiers({
    ...suggestion,
    barcode: "4006 3813 3393 1",
    lotCode: " L123 ",
    expiresAt: "2028-02-29",
  });
  assert.equal(result.barcode, "4006381333931");
  assert.equal(result.lotCode, "L123");
  assert.equal(result.expiresAt, "2028-02-29");
  const invalid = normalizePhotoIdentifiers({
    ...suggestion,
    barcode: "4006381333932",
    expiresAt: "2027-02-29",
  });
  assert.equal(invalid.barcode, null);
  assert.equal(invalid.expiresAt, null);
  assert.ok(invalid.notes.length >= 2);
});
test("missing identifiers remain unknown and legacy normalized suggestions still parse", () => {
  assert.equal(normalizePhotoIdentifiers(suggestion).barcode, null);
  const { barcode, lotCode, expiresAt, ...legacy } = suggestion;
  void barcode;
  void lotCode;
  void expiresAt;
  assert.equal(catalogPhotoSuggestion.parse(legacy).barcode, null);
});
test("actual OpenAI wire schema requires nullable identifiers and has no normalization transforms", () => {
  assert.equal(zodTextFormat(catalogPhotoWireSuggestion, "catalog_photo_suggestion").strict, true);
  assert.equal(catalogPhotoWireSuggestion.parse(suggestion).barcode, null);
});
test("robust copy stays grounded in labels and identification capture never becomes official media", () => {
  const server = read("src/lib/smartscan/catalog-photo.server.ts"),
    ui = read("src/components/admin/CatalogPhotoAssistant.tsx");
  assert.match(server, /descrição de catálogo robusta/);
  assert.match(server, /Não complete lacunas/);
  assert.match(server, /mês\/ano.*null/);
  assert.match(server, /Lote e validade nunca entram na descrição/);
  assert.match(ui, /appendCatalogPhotos\(images, selected\)/);
  assert.match(ui, /Remover foto/);
  assert.match(ui, /SKU interno é gerado automaticamente/);
  assert.doesNotMatch(ui, /product_media|storage.*upload|onApply\(suggestion, images\)/);
});
