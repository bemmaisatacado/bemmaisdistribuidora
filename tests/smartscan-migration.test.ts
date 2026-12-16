import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const migration = readFileSync(
  "supabase/migrations/20261216200637_smartscan_intelligent_catalogation.sql",
  "utf8",
);

test("SmartScan migration reuses the inventory ledger and persists lots", () => {
  assert.match(migration, /ALTER TABLE public\.inventory_movements[\s\S]*inventory_lot_id/);
  assert.match(migration, /CREATE OR REPLACE VIEW public\.inventory_lot_balances/);
  assert.match(migration, /INSERT INTO public\.inventory_movements/);
  assert.doesNotMatch(migration, /CREATE TABLE public\.inventory_stock/);
});

test("SmartScan migration enforces tenant-scoped media and idempotent session commit", () => {
  assert.match(migration, /bucket_id = 'smartscan-media'/);
  assert.match(
    migration,
    /has_org_permission\(auth\.uid\(\), \(\(storage\.foldername\(name\)\)\[1\]\)::uuid, 'catalog\.manage'\)/,
  );
  assert.match(migration, /FOR UPDATE/);
  assert.match(migration, /committed_product_id IS NOT NULL/);
  assert.match(migration, /SMARTSCAN_GTIN_EXISTS/);
});

test("SmartScan never stores OpenAI secrets or declares a fake model", () => {
  assert.doesNotMatch(migration, /OPENAI_API_KEY/);
  assert.doesNotMatch(migration, /gpt-[\w.-]+/i);
  assert.match(migration, /monthly_limit_per_organization/);
});
