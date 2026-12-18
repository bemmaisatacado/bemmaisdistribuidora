import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STATUS_LABEL } from "../src/lib/admin/format.ts";

const read = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("estados técnicos comuns têm apresentação em português", () => {
  assert.equal(STATUS_LABEL.warning, "Atenção");
  assert.equal(STATUS_LABEL.pending_payment, "Aguardando pagamento");
  assert.equal(STATUS_LABEL.ready_to_ship, "Pronto para expedição");
  assert.equal(STATUS_LABEL.expired, "Expirado");
});

test("selo de saúde preserva a pendência fornecida em vez do código técnico", () => {
  const badge = read("src/components/admin/ui.tsx");
  assert.match(badge, /label \?\? children \?\? STATUS_LABEL\[value\]/);
  const product = read("src/routes/_authenticated/admin/produtos.$productId.tsx");
  assert.match(product, /Editar produto do catálogo/);
  assert.doesNotMatch(product, /["'>][^\n]*(?:Editar Product Master|Novo Product Master)/);
});

test("controles compartilhados e erros principais não mostram rótulos em inglês", () => {
  for (const path of ["dialog", "sheet", "pagination", "carousel", "sidebar"]) {
    const source = read(`src/components/ui/${path}.tsx`);
    assert.doesNotMatch(
      source,
      />\s*(?:Close|Previous|Next|More pages|Previous slide|Next slide|Toggle Sidebar)\s*</,
    );
  }
  const root = read("src/routes/__root.tsx");
  assert.doesNotMatch(root, /Page not found|Go home|Try again|This page didn't load/);
  assert.match(root, /Página não encontrada/);
});
