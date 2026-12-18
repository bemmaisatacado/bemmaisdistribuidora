import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installHelp } from "../src/lib/catalog/install.ts";

test("iPhone recebe instruções de compartilhamento e tela inicial", () => {
  assert.match(
    installHelp("Mozilla/5.0 (iPhone; CPU iPhone OS)"),
    /Safari.*Compartilhar.*Tela de Início/,
  );
});
test("Android recebe alternativa para navegador interno do WhatsApp", () => {
  assert.match(installHelp("Mozilla/5.0 Android"), /Chrome.*Instalar aplicativo.*WhatsApp/);
});
test("navegador sem instalação programática tem instrução útil", () => {
  assert.match(installHelp("Desktop"), /menu do navegador/);
});
test("atalho abre foto sem dados pessoais e permanece no escopo autenticado", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../public/catalog.webmanifest", import.meta.url), "utf8"),
  );
  assert.equal(manifest.start_url, "/admin/produtos?capturar=true");
  assert.equal(manifest.scope, "/admin/");
  assert.equal(manifest.display, "standalone");
  assert.deepEqual(
    manifest.icons.map((icon: { sizes: string }) => icon.sizes),
    ["192x192", "512x512"],
  );
  for (const icon of manifest.icons) {
    const bytes = readFileSync(new URL("../public" + icon.src, import.meta.url));
    assert.equal(bytes.readUInt32BE(16), Number(icon.sizes.split("x")[0]));
    assert.equal(bytes.readUInt32BE(20), Number(icon.sizes.split("x")[1]));
  }
});
test("service worker não intercepta requests nem armazena páginas privadas offline", () => {
  const worker = readFileSync(new URL("../public/catalog-sw.js", import.meta.url), "utf8");
  assert.doesNotMatch(
    worker,
    /addEventListener\(["']fetch|caches\.|cache\.put|indexedDB|localStorage/,
  );
});
