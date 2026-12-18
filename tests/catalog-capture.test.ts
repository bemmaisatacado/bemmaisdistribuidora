import { captureRequested } from "../src/lib/smartscan/catalog-capture.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  capturePayload,
  captureSaveInput,
  captureQuantity,
  captureIdentity,
  captureError,
} from "../src/lib/smartscan/catalog-capture.ts";
import {
  publicImageAddress,
  publicImageUrl,
  signCatalogImage,
  verifyCatalogImage,
} from "../src/lib/smartscan/catalog-image-security.server.ts";
const read = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const product = {
  name: "Tênis branco",
  description: "Descrição revisada.",
  shortDescription: "",
  reference: "",
  brandId: null,
  categoryId: null,
  variants: [
    { attributes: { cor: "Branco", tamanho: "38" }, quantity: 3, unitCode: "unit" as const },
  ],
};
const key = "22222222-2222-4222-8222-222222222222",
  user = "11111111-1111-4111-8111-111111111111";
test("capture accepts reviewed catalog identity and positive initial physical count", () => {
  assert.deepEqual(capturePayload.parse(product), product);
});
test("skipped count remains unknown, zero is explicit, negative and decimal quantities are rejected", () => {
  assert.equal(captureQuantity(" "), null);
  assert.equal(captureQuantity("0"), 0);
  assert.equal(captureQuantity("12"), 12);
  for (const value of ["-1", "1.5", "1e3", "1000001", "abc"])
    assert.throws(() => captureQuantity(value));
  assert.equal(
    capturePayload.safeParse({ ...product, variants: [{ attributes: {}, quantity: null }] })
      .success,
    true,
  );
});
test("counts belong to each real color/size combination, never a guessed grade", () => {
  const value = capturePayload.parse({
    ...product,
    variants: [
      ...product.variants,
      { attributes: { cor: "Preto", tamanho: "39" }, quantity: 2, unitCode: "unit" as const },
    ],
  });
  assert.equal(value.variants.length, 2);
  assert.equal(
    value.variants.reduce((sum, v) => sum + (v.quantity ?? 0), 0),
    5,
  );
  assert.equal(
    capturePayload.safeParse({ ...product, variants: [...product.variants, ...product.variants] })
      .success,
    false,
  );
});
test("client cannot choose organization, owner, supplier, price or a generic inventory operation", () => {
  for (const field of [
    "organizationId",
    "stockOwner",
    "supplierId",
    "price",
    "cost",
    "movementType",
  ])
    assert.equal(capturePayload.safeParse({ ...product, [field]: "injected" }).success, false);
  assert.equal(
    capturePayload.safeParse({ ...product, variants: [{ ...product.variants[0], price: 1 }] })
      .success,
    false,
  );
});
test("official image requires explicit approval, reference photos cannot enter save payload", () => {
  const value = { idempotencyKey: key, product, imageToken: null, imageApproved: false };
  assert.equal(captureSaveInput.safeParse(value).success, true);
  assert.equal(captureSaveInput.safeParse({ ...value, imageToken: "token" }).success, false);
  assert.equal(
    captureSaveInput.safeParse({ ...value, photos: ["data:image/jpeg;base64,reference"] }).success,
    false,
  );
});
test("image identity changes with model, brand or color, not count or size", () => {
  const identity = captureIdentity(product);
  assert.notEqual(identity, captureIdentity({ ...product, name: "Outro tênis" }));
  assert.notEqual(identity, captureIdentity({ ...product, brandId: key }));
  assert.notEqual(
    identity,
    captureIdentity({ ...product, variants: [{ attributes: { cor: "Azul" }, quantity: 3 }] }),
  );
  assert.equal(
    identity,
    captureIdentity({
      ...product,
      variants: [
        { attributes: { cor: "Branco", tamanho: "40" }, quantity: 10, unitCode: "unit" as const },
      ],
    }),
  );
});
test("image downloader blocks local networks, metadata endpoints, IPv6 and reserved IPv4", () => {
  for (const ip of [
    "127.0.0.1",
    "10.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "192.168.0.1",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "::ffff:127.0.0.1",
    "198.18.1.1",
    "203.0.113.1",
  ])
    assert.equal(publicImageAddress(ip), false, ip);
  assert.equal(publicImageAddress("93.184.216.34"), true);
  for (const url of [
    "http://example.com/x.jpg",
    "https://localhost/x",
    "https://127.0.0.1/x",
    "https://internal.local/x",
    "https://user:pass@example.com/x",
    "https://example.com:8443/x",
  ])
    assert.throws(() => publicImageUrl(url));
  assert.equal(publicImageUrl("https://example.com/shoe.jpg").hostname, "example.com");
});
test("signed image is bound to user, product identity, expiry and untampered actual search result", () => {
  const previous = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "unit-test-only-not-a-production-key";
  try {
    const value = {
      userId: user,
      identity: captureIdentity(product),
      expires: Date.now() + 10000,
      imageUrl: "https://example.com/shoe.jpg",
      sourceUrl: "https://example.com/product",
      caption: "Produto",
    };
    const token = signCatalogImage(value);
    assert.equal(verifyCatalogImage(token, user, value.identity).imageUrl, value.imageUrl);
    assert.throws(() => verifyCatalogImage(token, key, value.identity));
    assert.throws(() => verifyCatalogImage(token, user, "changed"));
    assert.throws(() => verifyCatalogImage(token + "tamper", user, value.identity));
    assert.throws(() =>
      verifyCatalogImage(
        signCatalogImage({ ...value, expires: Date.now() - 1 }),
        user,
        value.identity,
      ),
    );
  } finally {
    if (previous === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previous;
  }
});
test("search reads actual image tool results instead of model-generated URLs", () => {
  const source = read("src/lib/smartscan/catalog-image-search.server.ts");
  assert.match(source, /web_search_call.results/);
  assert.match(source, /result.type !== "image_result"/);
  assert.match(source, /source_website_url/);
  assert.doesNotMatch(source, /response.output_text|JSON.parse\(response/);
  assert.match(read("src/lib/ai/gateway.server.ts"), /provider.catalogImageSearch/);
});
test("save uses caller-authorized atomic RPC and only reviewed sourced bytes enter media", () => {
  const source = read("src/lib/smartscan/catalog-capture.functions.ts");
  assert.match(source, /commit_catalog_capture/);
  assert.match(source, /verifyCatalogImage/);
  assert.match(source, /official.hash !== signed.sha256/);
  assert.match(source, /upsert: false/);
  assert.doesNotMatch(
    source,
    /smartscan-media|data\.images|data\.price|data\.organization|supabaseAdmin.*inventory/,
  );
});
test("initial intake SQL is narrowly authorized, append-only and idempotent per capture/variant", () => {
  const sql = read("supabase/migrations/20261218180915_catalog_capture_intake.sql");
  assert.match(sql, /can_manage_master_catalog\(auth.uid\(\)\)/);
  assert.match(sql, /inventory.intake.create/);
  assert.match(sql, /WHERE is_platform AND status='active'/);
  assert.match(sql, /FOR UPDATE/);
  assert.match(sql, /fingerprint.*IS DISTINCT FROM fingerprint/);
  assert.match(sql, /IF sess.status='committed' THEN RETURN/);
  assert.match(sql, /CREATE UNIQUE INDEX inventory_catalog_capture_once_idx/);
  assert.match(sql, /public.create_product_master/);
  assert.match(sql, /IF qty>0 THEN/);
  assert.match(sql, /VALUES\(org,variant,'in',qty/);
  assert.doesNotMatch(
    sql,
    /GRANT.*inventory.manage|UPDATE public.inventory_movements|DELETE FROM public.inventory|public.payments|public.orders/,
  );
});
test("phone workflow uses native camera and separate gallery, optional skip and final single save", () => {
  const ui = read("src/components/admin/CatalogCaptureWizard.tsx"),
    photo = read("src/components/admin/CatalogPhotoAssistant.tsx");
  assert.match(ui, /Pular por enquanto/);
  assert.match(ui, /Salvar tudo e concluir/);
  assert.match(ui, /Estoque físico da BemMais/);
  assert.match(ui, /imageToken: selected\?\.token/);
  assert.match(ui, /Cadastrar próximo produto/);
  assert.match(ui, /100dvh/);
  assert.match(photo, /capture="environment"/);
  assert.match(photo, /Escolher da galeria/);
  assert.match(photo, /aria-label="Fotos do produto"/);
  assert.match(read("src/routes/_authenticated/admin/produtos.tsx"), /<CatalogCaptureWizard/);
});
test("capture errors do not expose SQL internals or private provider diagnostics", () => {
  assert.match(captureError("CATALOG_CAPTURE_DUPLICATE"), /Já existe/);
  assert.equal(captureError("secret internals").includes("secret"), false);
});

test("direct capture link accepts numeric router search and rejects false flags", () => {
  for (const value of [1, "1", true]) assert.equal(captureRequested(value), true);
  for (const value of [0, "0", false, "false", undefined, null, {}])
    assert.equal(captureRequested(value), false);
});
