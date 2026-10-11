import { createHash } from "node:crypto";
import { migrationOrder } from "./homologation.mjs";

const enumFiles = new Map([
  ["20260927235907_c7f6bfaa-c8e0-4519-bc5e-c9d105379d21.sql", ["org_status", ["blocked"]]],
  [
    "20260928003657_cfee26a3-9157-42e5-8245-8ce82132ba92.sql",
    ["org_capability", ["own_inventory"]],
  ],
  ["20260928021102_store_engine_foundation.sql", ["store_status", ["ready", "published"]]],
  ["20261006163540_secure_payment_foundation.sql", ["payment_status", ["processing", "expired"]]],
]);
const hash = (value) => createHash("sha256").update(value).digest("hex");
const literal = (value) => "'" + value.replaceAll("'", "''") + "'";

export function migrationPlan(sources) {
  const names = migrationOrder(sources.map((source) => source.file));
  const phases = [];
  for (const file of names) {
    const body = sources.find((source) => source.file === file).body;
    if (/^\s*\\/m.test(body) || /^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(body))
      throw new Error("MIGRATION_TRANSACTION_BOUNDARY_REJECTED");
    const extension = enumFiles.get(file);
    let remainder = body;
    if (extension) {
      const [type, values] = extension;
      const statements = values.map(
        (value) => `ALTER TYPE public.${type} ADD VALUE IF NOT EXISTS '${value}';`,
      );
      // Only a reviewed, contiguous prefix; never split arbitrary SQL/dollar bodies.
      const prefix = /^(?:(?:--[^\n]*(?:\n|$))|\s)*/.exec(body)[0];
      const expected = statements.join("\n");
      const normalized = body.replaceAll("\r\n", "\n");
      const normalizedPrefix = prefix.replaceAll("\r\n", "\n");
      if (!normalized.slice(normalizedPrefix.length).startsWith(expected))
        throw new Error("ENUM_PREFIX_CHANGED");
      remainder = normalized.slice(normalizedPrefix.length + expected.length);
      phases.push({
        file,
        phase: "enum",
        migrationHash: hash(body),
        sql: expected,
        hash: hash(expected),
      });
    }
    if (/ALTER\s+TYPE\s+[\w.]+\s+ADD\s+VALUE/i.test(remainder))
      throw new Error("UNREVIEWED_ENUM_EXTENSION");
    phases.push({
      file,
      phase: "body",
      migrationHash: hash(body),
      sql: remainder,
      hash: hash(remainder),
    });
  }
  return phases.map((phase, index) => ({ ...phase, ordinal: index + 1 }));
}

export function pendingPhases(plan, journal) {
  if (journal.length > plan.length) throw new Error("MIGRATION_JOURNAL_DIVERGED");
  for (let index = 0; index < journal.length; index++) {
    const expected = plan[index];
    if (
      ["ordinal", "file", "phase", "hash", "migrationHash"].some(
        (key) => expected[key] !== journal[index][key],
      )
    )
      throw new Error("MIGRATION_JOURNAL_DIVERGED");
  }
  return plan.slice(journal.length);
}

export function migrationScript(plan) {
  const manifest = plan.map(({ sql: _sql, ...entry }) => entry);
  const encoded = literal(JSON.stringify(manifest));
  let script = `\\set ON_ERROR_STOP on
SELECT pg_advisory_lock(13132, 1);
BEGIN;
DO $$ BEGIN
 IF to_regclass('bemmais_homologation_runner.manifest') IS NULL AND EXISTS (
 SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind IN ('r','p')) THEN
 RAISE EXCEPTION 'MIGRATIONS_REQUIRE_FRESH_DATABASE'; END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS bemmais_homologation_runner;
REVOKE ALL ON SCHEMA bemmais_homologation_runner FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE IF NOT EXISTS bemmais_homologation_runner.manifest(singleton boolean PRIMARY KEY CHECK(singleton), plan jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS bemmais_homologation_runner.phases(ordinal integer PRIMARY KEY, entry jsonb NOT NULL, committed_at timestamptz NOT NULL DEFAULT clock_timestamp());
REVOKE ALL ON ALL TABLES IN SCHEMA bemmais_homologation_runner FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO bemmais_homologation_runner.manifest VALUES(true,${encoded}) ON CONFLICT DO NOTHING;
DO $$ DECLARE p jsonb; r record; total integer; BEGIN
 SELECT plan INTO STRICT p FROM bemmais_homologation_runner.manifest WHERE singleton;
 IF p IS DISTINCT FROM ${encoded}::jsonb THEN RAISE EXCEPTION 'MIGRATION_MANIFEST_CHANGED'; END IF;
 SELECT count(*) INTO total FROM bemmais_homologation_runner.phases;
 FOR r IN SELECT ordinal,entry FROM bemmais_homologation_runner.phases ORDER BY ordinal LOOP
 IF r.ordinal < 1 OR r.ordinal > total OR r.entry IS DISTINCT FROM p->(r.ordinal-1)
 THEN RAISE EXCEPTION 'MIGRATION_JOURNAL_DIVERGED'; END IF;
 END LOOP;
END $$;
COMMIT;
`;
  for (const phase of plan) {
    const entry = literal(JSON.stringify(manifest[phase.ordinal - 1]));
    script += `SELECT NOT EXISTS(SELECT 1 FROM bemmais_homologation_runner.phases WHERE ordinal=${phase.ordinal}) AS execute_phase \\gset
\\if :execute_phase
BEGIN;
${phase.sql}
INSERT INTO bemmais_homologation_runner.phases(ordinal,entry) VALUES(${phase.ordinal},${entry}::jsonb);
COMMIT;
\\endif
\\echo phase:${phase.ordinal}:confirmed
`;
  }
  return script + "SELECT pg_advisory_unlock(13132, 1);\n";
}
