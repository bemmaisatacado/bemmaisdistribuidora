import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  catalogPathAllowed,
  catalogPasswordValid,
  catalogActivationLink,
  readCatalogToken,
} from "../src/lib/admin/catalog-access.ts";

test("catalog operator cannot navigate inventory, finance, users, settings or offers", () => {
  for (const path of [
    "/admin/estoque",
    "/admin/financeiro",
    "/admin/usuarios",
    "/admin/configuracoes",
    "/admin/ofertas",
    "/admin/precos",
    "/admin/produtos/outro/estoque",
  ])
    assert.equal(catalogPathAllowed(path), false);
  for (const path of [
    "/admin/produtos",
    "/admin/produtos/id",
    "/admin/categorias",
    "/admin/marcas",
  ])
    assert.equal(catalogPathAllowed(path), true);
});
test("activation requires matching passwords of at least six characters", () => {
  assert.equal(catalogPasswordValid("12345", "12345"), false);
  assert.equal(catalogPasswordValid("abcdef", "abcdeg"), false);
  assert.equal(catalogPasswordValid("abcdef", "abcdef"), true);
});
test("activation token uses an allowlisted origin and fragment, never query string", () => {
  const token = "a".repeat(64);
  const url = new URL(catalogActivationLink(token));
  assert.equal(url.origin, "https://bemmaisdistribuidora.vercel.app");
  assert.equal(url.search, "");
  assert.equal(readCatalogToken(url.hash), token);
  assert.equal(readCatalogToken("#token_hash=bad"), null);
  assert.throws(() => catalogActivationLink("https://evil.invalid"));
});
test("manual invite never sends email and checks admin plus schema before creating Auth account", () => {
  const source = readFileSync(
    new URL("../src/lib/admin/catalog-invite.functions.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /generateLink\(/);
  assert.doesNotMatch(source, /inviteUserByEmail|resetPasswordForEmail|console\./);
  assert.ok(source.indexOf('rpc("is_platform_admin"') < source.indexOf("generateLink("));
  assert.ok(source.indexOf('from("roles")') < source.indexOf("generateLink("));
});
test("catalog SQL never changes is_platform_admin and uses an isolated permission", () => {
  const sql = readFileSync(
    new URL("../supabase/migrations/20261218140702_catalog_only_access.sql", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(
    sql,
    /CREATE OR REPLACE FUNCTION public\.is_platform_admin|VALUES \('platform_catalog_editor','catalog.manage'\)/,
  );
  assert.match(sql, /VALUES \('platform_catalog_editor','catalog.master.write'\)/);
  assert.match(sql, /AS RESTRICTIVE FOR ALL/);
  assert.match(sql, /'inventory_movements'/);
  assert.match(sql, /'payments'/);
  assert.match(sql, /email_confirmed_at IS NOT NULL AND coalesce\(encrypted_password,''\)<>''/);
  assert.match(sql, /PASSWORD_SETUP_REQUIRED/);
  assert.match(sql, /inv.status NOT IN \('sent','accepted'\)/);
  assert.match(sql, /FOR UPDATE OF i/);
});

test("catalog search permission also isolates tenant-owned product identities", () => {
  const sql = readFileSync(
    new URL("../supabase/migrations/20261218140702_catalog_only_access.sql", import.meta.url),
    "utf8",
  );
  assert.match(sql, /p\.owner_organization_id IS NULL/);
  assert.match(sql, /IF r\.proname='create_product_master' THEN/);
});

test("targeted catalog content prerequisite does not modify Store Builder", () => {
  const sql = readFileSync(
    new URL(
      "../supabase/migrations/20261218143555_catalog_content_prerequisite.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(sql, /IF to_regclass\('public\.product_content_blocks'\) IS NULL THEN/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.doesNotMatch(sql, /ALTER FUNCTION|store_draft_snapshot|inventory_movements|payments/);
});
