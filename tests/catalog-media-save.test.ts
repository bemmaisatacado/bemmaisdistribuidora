import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  persistCatalogMedia,
  type CatalogMediaPort,
} from "../src/lib/smartscan/catalog-media-save.ts";

function storage() {
  const rows = new Map<string, { id: string }>();
  const uploaded = new Set<string>();
  const writes: boolean[] = [];
  let primary = false;
  const port: CatalogMediaPort = {
    upload: async (path) => {
      if (uploaded.has(path)) return { error: { message: "Already exists", statusCode: 409 } };
      uploaded.add(path);
      return { error: null };
    },
    find: async (path) => rows.get(path) ?? null,
    hasPrimary: async () => primary,
    insert: async (path, isPrimary) => {
      writes.push(isPrimary);
      rows.set(path, { id: path });
      primary ||= isPrimary;
      return { error: null };
    },
  };
  return { port, rows, uploaded, writes };
}

test("foto escolhida entra na mídia como principal quando é a primeira", async () => {
  const state = storage();
  assert.equal((await persistCatalogMedia("produto/foto.jpg", state.port)).saved, true);
  assert.equal(state.rows.size, 1);
  assert.deepEqual(state.writes, [true]);
});
test("retry da mesma foto não duplica arquivo nem registro de mídia", async () => {
  const state = storage();
  await persistCatalogMedia("produto/foto.jpg", state.port);
  await persistCatalogMedia("produto/foto.jpg", state.port);
  assert.equal(state.uploaded.size, 1);
  assert.equal(state.rows.size, 1);
  assert.equal(state.writes.length, 1);
});
test("foto adicional preserva a imagem principal existente", async () => {
  const state = storage();
  await persistCatalogMedia("produto/primeira.jpg", state.port);
  await persistCatalogMedia("produto/segunda.jpg", state.port);
  assert.deepEqual(state.writes, [true, false]);
});
test("falha no upload não retorna sucesso nem registra mídia inexistente", async () => {
  const state = storage();
  state.port.upload = async () => ({
    error: { message: "private provider detail", statusCode: 403 },
  });
  const result = await persistCatalogMedia("produto/foto.jpg", state.port);
  assert.equal(result.saved, false);
  assert.doesNotMatch(result.error ?? "", /private provider detail/);
  assert.equal(state.rows.size, 0);
});
test("arquivo já enviado pode recuperar registro após falha sem recriar estoque", async () => {
  const state = storage();
  const insert = state.port.insert;
  state.port.insert = async () => ({ error: "database unavailable" });
  assert.equal((await persistCatalogMedia("produto/foto.jpg", state.port)).saved, false);
  state.port.insert = insert;
  assert.equal((await persistCatalogMedia("produto/foto.jpg", state.port)).saved, true);
  assert.equal(state.uploaded.size, 1);
  assert.equal(state.rows.size, 1);
});
test("conflito de principal tenta anexar sem substituir a foto existente", async () => {
  const state = storage();
  const insert = state.port.insert;
  state.port.insert = async (path, primary) =>
    primary ? { error: "primary conflict" } : insert(path, primary);
  assert.equal((await persistCatalogMedia("produto/foto.jpg", state.port)).saved, true);
  assert.deepEqual(state.writes, [false]);
});
test("erro de rede mantém falha explícita com orientação de retry", async () => {
  const state = storage();
  state.port.find = async () => {
    throw Error("connection details");
  };
  const result = await persistCatalogMedia("produto/foto.jpg", state.port);
  assert.equal(result.saved, false);
  assert.match(result.error ?? "", /não serão duplicados/);
});
test("arquivo de identificação não entra no contrato de anexação", () => {
  const source = readFileSync(
    new URL("../src/lib/smartscan/catalog-capture.functions.ts", import.meta.url),
    "utf8",
  );
  const attach = source.slice(source.indexOf("export const attachCatalogCaptureImage"));
  assert.match(attach, /can_manage_master_catalog/);
  assert.match(attach, /verifyCatalogImage/);
  assert.match(attach, /downloaded.hash !== signed.sha256/);
  assert.doesNotMatch(attach, /commit_catalog_capture|inventory_movements|dataUrl|\.images/);
});

test("remoção preparada é reversível e não altera movimentos ou quantidades", () => {
  const sql = readFileSync(
    new URL(
      "../supabase/migrations/20261219001842_catalog_media_recovery_and_archival.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(sql, /can_manage_master_catalog\(auth.uid\(\)\)/);
  assert.match(sql, /p.status<>'draft' OR p.owner_organization_id IS NOT NULL/);
  assert.match(sql, /status='archived'/);
  assert.match(sql, /restore_catalog_product/);
  assert.match(sql, /CATALOG_REMOVE_REFERENCES/);
  assert.doesNotMatch(
    sql,
    /(?:DELETE FROM|UPDATE|INSERT INTO) public.inventory_movements|DELETE FROM public.products/,
  );
});

test("nova permissão de remoção só aparece após confirmação do backend atualizado", () => {
  const hook = readFileSync(
    new URL("../src/lib/admin/use-catalog-admin.ts", import.meta.url),
    "utf8",
  );
  assert.match(hook, /catalog_archive_ready/);
  assert.match(hook, /!result.error && result.data === true/);
});
