import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { migrationPlan, pendingPhases } from "../scripts/lib/migration-plan.mjs";

const registered = [
  ["20261013000000_reseller_commercial_catalog.sql", "reseller_catalog.sql"],
  ["20261013000001_reseller_commercial_checkout.sql", "commercial_checkout.sql"],
] as const;
const directory = new URL("../supabase/migrations/", import.meta.url);
const normalize = (value: string) => value.replaceAll("\r\n", "\n").trimEnd();
const sources = async () =>
  Promise.all(
    (await readdir(directory))
      .filter((file) => file.endsWith(".sql"))
      .map(async (file) => ({ file, body: await readFile(new URL(file, directory), "utf8") })),
  );

// Offline checks only: do not compile SQL or connect to PostgreSQL.
test("registered reseller migrations exactly preserve reviewed incremental sources", async () => {
  for (const [file, source] of registered) {
    const body = await readFile(new URL(file, directory), "utf8");
    assert.equal(
      normalize(body),
      normalize(await readFile(new URL(`../supabase/sql/${source}`, import.meta.url), "utf8")),
    );
    assert.doesNotMatch(body, /CREATE\s+TABLE|ALTER\s+TYPE\s+.*ADD\s+VALUE/i);
  }
});

test("catalog dependencies precede checkout in the incremental offline plan", async () => {
  const all = await sources();
  assert.equal(all.length, 37);
  const plan = migrationPlan(all);
  assert.equal(plan.length, 41);
  assert.equal(plan.filter((entry) => entry.phase === "enum").length, 4);
  const catalogIndex = plan.findIndex((entry) => entry.file === registered[0][0]);
  const checkoutIndex = plan.findIndex((entry) => entry.file === registered[1][0]);
  const smartScanIndex = plan.findIndex(
    (entry) => entry.file === "20261216200637_smartscan_intelligent_catalogation.sql",
  );
  assert.ok(catalogIndex >= 0 && checkoutIndex > catalogIndex && smartScanIndex > checkoutIndex);
  assert.equal(plan[smartScanIndex]?.phase, "body");
});

test("catalog-confirmed checkout retry skips committed phases and rejects changed sources", async () => {
  const all = await sources();
  const plan = migrationPlan(all);
  assert.deepEqual(pendingPhases(plan, plan.slice(0, -1)), plan.slice(-1));
  assert.deepEqual(pendingPhases(plan, plan), []);
  const changed = all.map((source) =>
    source.file === registered[0][0] ? { ...source, body: source.body + "\n-- changed" } : source,
  );
  assert.throws(() => pendingPhases(migrationPlan(changed), plan), /MIGRATION_JOURNAL_DIVERGED/);
});

test("reseller catalog is authenticated and checkout stays blocked pending SQL validation", async () => {
  const contract = await readFile(
    new URL("../src/lib/orders/purchase-contract.ts", import.meta.url),
    "utf8",
  );
  const component = await readFile(
    new URL("../src/components/reseller/purchase-catalog.tsx", import.meta.url),
    "utf8",
  );
  assert.match(contract, /readyForCheckout: false/);
  assert.doesNotMatch(
    component,
    /create_reseller_purchase_order|reseller_purchase_catalog|\.rpc\(/,
  );
  const routes = new URL("../src/routes/", import.meta.url);
  const internal = await readFile(new URL("_authenticated/compras.tsx", routes), "utf8");
  assert.match(internal, /createFileRoute\("\/_authenticated\/compras"\)/);
  assert.match(internal, /reseller_purchase_catalog/);
  assert.match(internal, /gcTime: 0/);
  assert.match(internal, /Finalizar compra indisponível/);
  assert.doesNotMatch(internal, /create_reseller_purchase_order|service_role/);
  for (const entry of await readdir(routes, { recursive: true })) {
    if (!entry.endsWith(".tsx") && !entry.endsWith(".ts")) continue;
    if (entry.replaceAll("\\", "/") === "_authenticated/compras.tsx") continue;
    const body = await readFile(new URL(entry.replaceAll("\\", "/"), routes), "utf8");
    assert.doesNotMatch(
      body,
      /components\/reseller|create_reseller_purchase_order|reseller_purchase_catalog/,
    );
  }
});
