import { catalogPhotoFailure } from "../src/lib/smartscan/catalog-photo.ts";
import { zodTextFormat } from "openai/helpers/zod";
import { catalogPhotoWireSuggestion } from "../src/lib/smartscan/catalog-photo.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  catalogPhotoInput,
  catalogPhotoSuggestion,
  catalogPhotoBytesValid,
  matchingCatalogReference,
  suggestedCatalogAttributes,
  MAX_CATALOG_PHOTO_BYTES,
} from "../src/lib/smartscan/catalog-photo.ts";
const source = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const suggestion = {
  name: "Tênis",
  reference: null,
  barcode: null,
  lotCode: null,
  expiresAt: null,
  brand: null,
  category: null,
  description: "Cabedal branco visível.",
  shortDescription: null,
  attributes: [{ code: "cor", value: "Branco" }],
  notes: ["Confira a etiqueta."],
};
test("photo suggestion is strict and cannot choose cost, quantity, owner, provider or publication", () => {
  assert.ok(catalogPhotoSuggestion.safeParse(suggestion).success);
  for (const field of ["unit_cost", "quantity", "stock_owner", "status", "gtin"])
    assert.equal(
      catalogPhotoSuggestion.safeParse({ ...suggestion, [field]: "arbitrary" }).success,
      false,
    );
});
test("photos accept only bounded inline image payloads, never URLs or SVG", () => {
  for (const value of [
    "https://example.invalid/private",
    "data:image/svg+xml;base64,AAAA",
    "data:text/html;base64,AAAA",
  ])
    assert.equal(catalogPhotoInput.safeParse({ images: [value] }).success, false);
  assert.equal(catalogPhotoInput.safeParse({ images: [] }).success, false);
  assert.equal(
    catalogPhotoInput.safeParse({ images: Array(5).fill("data:image/jpeg;base64,AAAA") }).success,
    false,
  );
  assert.equal(
    catalogPhotoInput.safeParse({ images: ["data:image/jpeg;base64,AAAA"], model: "other" })
      .success,
    false,
  );
});
test("image signatures and decoded byte limits are validated server-side", () => {
  const jpeg = new Uint8Array(20);
  jpeg.set([255, 216, 255]);
  assert.equal(catalogPhotoBytesValid("image/jpeg", jpeg), true);
  assert.equal(catalogPhotoBytesValid("image/png", jpeg), false);
  assert.equal(
    catalogPhotoBytesValid("image/jpeg", new Uint8Array(MAX_CATALOG_PHOTO_BYTES + 1)),
    false,
  );
  assert.equal(catalogPhotoBytesValid("image/jpeg", new Uint8Array(3)), false);
});
test("reference suggestions use real identifiers and unique exact normalized matches", () => {
  const rows = [{ id: "real-id", name: "Tênis" }];
  assert.equal(matchingCatalogReference(" TÊNIS ", rows), "real-id");
  assert.equal(matchingCatalogReference("Botas", rows), "");
  assert.equal(matchingCatalogReference("Tênis", [...rows, ...rows]), "");
});
test("attributes preserve evidence values without creating variants or prototype keys", () => {
  const parsed = catalogPhotoSuggestion.parse({
    ...suggestion,
    attributes: [...suggestion.attributes, { code: "constructor", value: "bad" }],
  });
  assert.deepEqual(suggestedCatalogAttributes(parsed), { cor: "Branco" });
  assert.equal(Object.keys(suggestedCatalogAttributes(parsed)).length, 1);
});
test("catalog vision authenticates and reserves authorized use before calling gateway", () => {
  const text = source("src/lib/smartscan/catalog-photo.functions.ts");
  assert.match(text, /requireSupabaseAuth/);
  assert.ok(
    text.indexOf('rpc("reserve_catalog_photo_usage")') < text.indexOf("await runAiFeature("),
  );
  assert.match(text, /catalogPhotoInput.parse/);
  assert.doesNotMatch(text, /commitSmartScan|inventory|supplier|unitCost/);
});
test("catalog SQL does not touch inventory, orders, financial data or editor role grants", () => {
  const sql = source("supabase/migrations/20261218145831_catalog_photo_assistant.sql");
  assert.match(sql, /can_manage_master_catalog/);
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /FROM PUBLIC,anon/);
  assert.match(sql, /created_at>=date_trunc/);
  assert.doesNotMatch(
    sql,
    /CREATE TABLE|inventory_movements|public.payments|public.orders|role_permissions/,
  );
});
test("gateway uses existing provider abstraction and logs only usage metadata", () => {
  const sql = source("src/lib/ai/gateway.server.ts");
  assert.match(sql, /provider.catalogPhotos/);
  assert.match(sql, /OPENAI_VISION_MODEL/);
  assert.doesNotMatch(sql.slice(sql.indexOf("async function log")), /images|messages|apiKey/);
  const adapter = source("src/lib/smartscan/catalog-photo.server.ts");
  assert.match(adapter, /store: false/);
  assert.match(adapter, /maxRetries: 0/);
  assert.match(adapter, /zodTextFormat/);
  assert.doesNotMatch(adapter, /console./);
});
test("review fills existing wizard and saves draft through existing RPC without stock", () => {
  const text = source("src/routes/_authenticated/admin/produtos.tsx");
  const wizard = text.slice(text.indexOf("function ProductWizard("));
  assert.match(wizard, /<CatalogPhotoAssistant/);
  assert.match(wizard, /_description: description/);
  assert.match(wizard, /attributes:.*photoAttributes/);
  assert.match(wizard, /create_product_master/);
  assert.doesNotMatch(wizard, /smartscan_commit_catalog|inventory_movements/);
  assert.doesNotMatch(wizard, /photoFiles|product_media|storage.*upload/);
});
test("photo confirmation never submits automatically and preserves manual alternative", () => {
  const text = source("src/components/admin/CatalogPhotoAssistant.tsx");
  assert.match(text, /Usar sugestões no formulário/);
  assert.match(text, /é publicado e nenhum\s+estoque é lançado/);
  assert.match(text, /URL.revokeObjectURL/);
  assert.doesNotMatch(text, /create_product_master|unitCost|locationCode/);
  assert.equal(text.includes(".rpc("), false);
});

test("catalog-only users are redirected away from operational SmartScan", () => {
  const text = source("src/routes/_authenticated/smartscan.tsx");
  assert.match(text, /is_catalog_editor/);
  assert.match(text, /redirect/);
  assert.match(text, /admin\/produtos/);
  assert.match(source("src/routes/_authenticated/admin/produtos.tsx"), /Cadastrar por foto/);
});

test("OpenAI SDK accepts the actual wire schema and normalization runs after parsing", () => {
  const format = zodTextFormat(catalogPhotoWireSuggestion, "catalog_photo_suggestion");
  assert.equal(format.type, "json_schema");
  assert.equal(format.strict, true);
  const wire = catalogPhotoWireSuggestion.parse({ ...suggestion, name: "  Tênis  " });
  assert.equal(wire.name, "  Tênis  ");
  assert.equal(catalogPhotoSuggestion.parse(wire).name, "Tênis");
});

test("provider diagnostics distinguish credentials, model and quota without leaking keys", () => {
  assert.match(
    catalogPhotoFailure({ status: 401, message: "private-key-value" }),
    /AI_CREDENTIALS/,
  );
  assert.match(catalogPhotoFailure({ status: 404, code: "model_not_found" }), /AI_MODEL/);
  assert.match(catalogPhotoFailure({ status: 429, code: "insufficient_quota" }), /AI_QUOTA/);
  assert.equal(
    catalogPhotoFailure(new Error("private-key-value")).includes("private-key-value"),
    false,
  );
});

test("camera uses a directly tappable native file input and never saves the capture as product media", () => {
  const text = source("src/components/admin/CatalogPhotoAssistant.tsx");
  assert.match(text, /capture="environment"/);
  assert.match(text, /absolute inset-0/);
  assert.doesNotMatch(text, /camera.current|ref=\{camera\}|onApply\(suggestion, images\)/);
  assert.match(text, /nunca vira foto oficial/);
});
