import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { migrationPlan, migrationScript, pendingPhases } from "../scripts/lib/migration-plan.mjs";

const file = "20261006163540_secure_payment_foundation.sql";
const body =
  "-- historical header\nALTER TYPE public.payment_status ADD VALUE IF NOT EXISTS 'processing';\nALTER TYPE public.payment_status ADD VALUE IF NOT EXISTS 'expired';\nSELECT 'processing'::public.payment_status;";
const plan = () => migrationPlan([{ file, body }]);

test("enum extension commits separately without editing the historical source", () => {
  const phases = plan();
  assert.equal(phases.length, 2);
  assert.equal(phases[0].phase, "enum");
  assert.equal(phases[1].phase, "body");
  assert.equal(phases[0].migrationHash, phases[1].migrationHash);
  assert.match(phases[1].sql, /SELECT 'processing'/);
  assert.doesNotMatch(phases[1].sql, /ALTER TYPE/);
  const script = migrationScript(phases);
  assert.ok(
    script.indexOf("COMMIT;", script.indexOf(phases[0].sql)) < script.indexOf(phases[1].sql),
  );
});

test("journal entry and phase operations share one transaction", () => {
  const phases = plan();
  const script = migrationScript(phases);
  for (const phase of phases) {
    const start = script.indexOf(phase.sql);
    const insert = script.indexOf("INSERT INTO bemmais_homologation_runner.phases", start);
    const commit = script.indexOf("COMMIT;", start);
    assert.ok(start < insert && insert < commit);
  }
  assert.match(script, /pg_advisory_lock/);
  assert.match(script, /MIGRATION_MANIFEST_CHANGED/);
  assert.match(script, /MIGRATION_JOURNAL_DIVERGED/);
  assert.match(script, /MIGRATIONS_REQUIRE_FRESH_DATABASE/);
  assert.match(script, /REVOKE ALL ON ALL TABLES/);
  assert.match(script, /\\set ON_ERROR_STOP on/);
});

test("simulated pre-commit failure retries only the uncommitted phase", () => {
  const phases = plan();
  const journal = [phases[0]];
  const effects = [phases[0].hash];
  // Atomic unit simulation, not PostgreSQL: an aborted body changes neither array.
  const fail = () => {
    throw new Error("SIMULATED_BODY_FAILURE");
  };
  assert.throws(fail, /SIMULATED_BODY_FAILURE/);
  assert.deepEqual(pendingPhases(phases, journal), [phases[1]]);
  for (const phase of pendingPhases(phases, journal)) {
    effects.push(phase.hash);
    journal.push(phase);
  }
  assert.equal(effects.length, 2);
  assert.deepEqual(pendingPhases(phases, journal), []);
});

test("simulated lost acknowledgement after commit does not reapply committed work", () => {
  const phases = plan();
  const journal = [...phases];
  assert.deepEqual(pendingPhases(phases, journal), []);
  const script = migrationScript(phases);
  assert.match(script, /SELECT NOT EXISTS.*AS execute_phase \\gset/);
  assert.match(script, /\\if :execute_phase/);
});

test("changed hashes, missing phases, reordered history and extra entries fail closed", () => {
  const phases = plan();
  for (const journal of [
    [{ ...phases[0], hash: "changed" }],
    [phases[1]],
    [phases[1], phases[0]],
    [...phases, phases[1]],
    [{ ...phases[0], migrationHash: "changed" }],
  ])
    assert.throws(() => pendingPhases(phases, journal), /MIGRATION_JOURNAL_DIVERGED/);
});

test("unreviewed enum extensions, changed prefixes and transaction controls are rejected", () => {
  assert.throws(
    () => migrationPlan([{ file, body: body.replace("expired", "other") }]),
    /ENUM_PREFIX_CHANGED/,
  );
  assert.throws(
    () => migrationPlan([{ file: "20261010000000_unknown.sql", body }]),
    /UNREVIEWED_ENUM_EXTENSION/,
  );
  assert.throws(() => migrationPlan([{ file, body: "BEGIN;\n" + body }]), /TRANSACTION_BOUNDARY/);
});

test("all 34 historical migrations produce an ordered 38-phase offline plan", async () => {
  const directory = new URL("../supabase/migrations/", import.meta.url);
  const files = (await readdir(directory)).filter(
    (name) => name.endsWith(".sql") && name < "20261013000000",
  );
  const sources = await Promise.all(
    files.map(async (name) => ({
      file: name,
      body: await readFile(new URL(name, directory), "utf8"),
    })),
  );
  assert.equal(files.length, 34);
  const phases = migrationPlan(sources);
  assert.equal(phases.length, 38);
  assert.equal(phases.filter((phase) => phase.phase === "enum").length, 4);
  assert.deepEqual(
    phases.map((phase) => phase.ordinal),
    Array.from({ length: 38 }, (_, index) => index + 1),
  );
  assert.deepEqual(pendingPhases(phases, phases.slice(0, 17)), phases.slice(17));
});
