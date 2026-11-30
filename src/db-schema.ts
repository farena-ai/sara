// D1 (docs/ROADMAP_AFTER_3.42.md): schema versions. Each store's CREATE/ALTER work is one versioned
// step. A database records the version of every step it has run in `schema_versions`; at the next
// start a step whose recorded version matches is skipped, so a store whose schema is current costs one
// cached lookup instead of its CREATE IF NOT EXISTS / PRAGMA table_info / ALTER round.
//
// Rules for a step (kept by test/db-schema.test.ts):
// - The install function stays idempotent and additive (CREATE ... IF NOT EXISTS, ALTER only when the
//   column is missing). A database from before this file has no rows, so every step runs once over the
//   existing tables, records its version, and from then on is skipped. Nothing is dropped or rewritten.
//   One narrow exception: a trigger (it holds no rows) may be rewritten by a bumped step when the
//   tests list it (REPLACED in test/db-schema.test.ts; T180 store 2: scene_seat_scope).
// - Change the schema, bump the version. The test fingerprints each step (the schema it builds on an
//   empty database plus the install code itself) and fails when the fingerprint moves while the version
//   stays; test/fixtures/schema-versions.json keeps one fingerprint per version.
// - Only schema belongs in a step. Per-start work (sweeps, cleanups, backfills that must run every time)
//   and anything that depends on another store's tables existing stays outside (legal-hold triggers do).
// - Versions are compared for equality, not order: after a downgrade and upgrade the step runs again.
import type { DatabaseSync } from 'node:sqlite';

export interface SchemaStep {
  readonly name: string;
  readonly version: number;
  readonly install: (db: DatabaseSync) => void;
  /** Steps whose tables this one needs (for the fingerprint test, which installs them first). */
  readonly after: () => readonly SchemaStep[];
}

const steps = new Map<string, SchemaStep>();

/** Declares a versioned schema step. Call at module level, once per name. */
export function defineSchema(name: string, version: number, install: (db: DatabaseSync) => void, opts: { after?: () => readonly SchemaStep[] } = {}): SchemaStep {
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(name)) throw new Error(`Bad schema step name: ${name}`);
  if (!Number.isInteger(version) || version < 1) throw new Error(`Bad schema version for ${name}: ${version}`);
  // The same module loaded twice (two import URLs for one file) defines the same step again: fine.
  const had = steps.get(name);
  if (had && (had.version !== version || had.install.toString() !== install.toString())) throw new Error(`Schema step ${name} is defined twice.`);
  const step: SchemaStep = { name, version, install, after: opts.after ?? (() => []) };
  steps.set(name, step);
  return step;
}

/** Every step defined so far (the modules that define them must have been imported). */
export function schemaSteps(): SchemaStep[] {
  return [...steps.values()];
}

// The versions each open database has recorded, read once per connection.
const seen = new WeakMap<DatabaseSync, Map<string, number>>();
let installs = 0;

function recorded(db: DatabaseSync): Map<string, number> {
  let m = seen.get(db);
  if (m) return m;
  m = new Map();
  try {
    for (const r of db.prepare('SELECT module, version FROM schema_versions').all() as { module: string; version: number }[]) m.set(String(r.module), Number(r.version));
  } catch {
    // No table yet (a new database, or one from before schema versions): every step runs once.
  }
  seen.set(db, m);
  return m;
}

/** Runs the step unless this database already records its version. Returns true when it ran. */
export function ensureSchema(db: DatabaseSync, step: SchemaStep): boolean {
  const have = recorded(db);
  if (have.get(step.name) === step.version) return false;
  step.install(db);
  installs++;
  // Read-only connections and in-memory test databases still work: a failed record means the
  // step simply runs again next time, which is what happened on every start before this file.
  try {
    db.exec('CREATE TABLE IF NOT EXISTS schema_versions (module TEXT PRIMARY KEY, version INTEGER NOT NULL, at TEXT NOT NULL)');
    db.prepare('INSERT INTO schema_versions (module, version, at) VALUES (?, ?, ?) ON CONFLICT(module) DO UPDATE SET version = excluded.version, at = excluded.at').run(step.name, step.version, new Date().toISOString());
    have.set(step.name, step.version);
  } catch {
    /* not recorded: runs again next start */
  }
  return true;
}

/** How many steps ran (not skipped) in this process: for tests and the start-up measurement. */
export function schemaInstallCount(): number {
  return installs;
}
