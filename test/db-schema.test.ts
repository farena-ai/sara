// D1: schema versions. Every versioned step (src/db-schema.ts) is checked here:
// - its fingerprint (the schema it builds on an empty database, plus its install code) matches the one
//   recorded for its version in test/fixtures/schema-versions.json, so a schema change without a
//   version bump fails;
// - it is idempotent (a second run changes nothing);
// - on the databases a real 3.57.0 install made (test/fixtures/schema-357, made by booting 3.57.0
//   three times on an empty data folder and putting rows in every table), it runs once, changes no
//   schema object and no row, records its version, and is skipped on the next open.
//
// After a deliberate schema change: bump the step's version, then record the new fingerprint with
//   SCHEMA_FINGERPRINTS=add node --test --experimental-strip-types test/db-schema.test.ts
// The add mode only adds missing versions; it never overwrites a recorded one.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { ensureSchema, schemaSteps, type SchemaStep } from '../src/db-schema.ts';
import { ROOT, tempDir } from './helpers.ts';

const FINGERPRINTS = join(ROOT, 'test', 'fixtures', 'schema-versions.json');
const FIXTURE_357 = join(ROOT, 'test', 'fixtures', 'schema-357');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (name.endsWith('.ts')) out.push(p);
  }
  return out;
}

// Discovery only: import every source file that declares a step, so the registry is complete.
const declaring = sourceFiles(join(ROOT, 'src')).filter((f) => !f.endsWith('db-schema.ts') && readFileSync(f, 'utf8').includes('defineSchema('));
for (const f of declaring) await import(pathToFileURL(f).href);
const steps = schemaSteps().sort((a, b) => a.name.localeCompare(b.name));

type Obj = { type: string; name: string; sql: string | null };
const objects = (db: DatabaseSync): Obj[] => db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name <> 'schema_versions' ORDER BY type, name").all() as Obj[];
const key = (o: Obj) => `${o.type} ${o.name}`;
// Triggers a bumped step rewrites on purpose (step name and version -> object keys). A trigger holds no
// rows, so replacing its body loses nothing; every other object still must stay as it was.
// store 2 (T180): closing a session no longer erases canon picked from its lines.
const REPLACED: Record<string, Record<number, readonly string[]>> = { store: { 2: ['trigger scene_seat_scope'] } };

function installWithDeps(db: DatabaseSync, step: SchemaStep, done = new Set<string>()): void {
  for (const dep of step.after()) if (!done.has(dep.name)) installWithDeps(db, dep, done);
  done.add(step.name);
  step.install(db);
}

/** The objects one step adds on an empty database (after its dependencies). */
function built(step: SchemaStep): Obj[] {
  const db = new DatabaseSync(':memory:');
  try {
    for (const dep of step.after()) installWithDeps(db, dep);
    const before = new Set(objects(db).map(key));
    step.install(db);
    return objects(db).filter((o) => !before.has(key(o)));
  } finally {
    db.close();
  }
}

function fingerprint(step: SchemaStep): string {
  const schema = built(step).map((o) => `${key(o)}\n${(o.sql ?? '').replace(/\s+/g, ' ').trim()}`).join('\n');
  const code = step.install.toString().replace(/\s+/g, ' ').trim();
  return createHash('sha256').update(`${schema}\n--\n${code}`).digest('hex').slice(0, 16);
}

test('schema steps were found', () => {
  assert.ok(steps.length >= 1, 'no defineSchema() steps found under src/');
  assert.ok(steps.some((s) => s.name === 'store'));
});

test('every schema step has the fingerprint recorded for its version (bump the version when the schema changes)', () => {
  const recorded = JSON.parse(readFileSync(FINGERPRINTS, 'utf8')) as Record<string, Record<string, string>>;
  const adding = process.env.SCHEMA_FINGERPRINTS === 'add';
  const problems: string[] = [];
  let added = 0;
  for (const step of steps) {
    const fp = fingerprint(step);
    const have = recorded[step.name]?.[String(step.version)];
    if (have === fp) continue;
    if (have) {
      problems.push(`${step.name}: its schema or install code changed but its version is still ${step.version}. Bump it: defineSchema('${step.name}', ${step.version + 1}, ...), then record the new fingerprint (see the top of this file).`);
    } else if (adding) {
      (recorded[step.name] ??= {})[String(step.version)] = fp;
      added++;
    } else {
      problems.push(`${step.name} version ${step.version} has no recorded fingerprint (${fp}). Record it: SCHEMA_FINGERPRINTS=add node --test --experimental-strip-types test/db-schema.test.ts`);
    }
  }
  if (added) writeFileSync(FINGERPRINTS, `${JSON.stringify(Object.fromEntries(Object.entries(recorded).sort(([a], [b]) => a.localeCompare(b))), null, 2)}\n`);
  assert.deepEqual(problems, []);
});

test('every schema step is idempotent: a second run on its own schema changes nothing', () => {
  for (const step of steps) {
    const db = new DatabaseSync(':memory:');
    try {
      installWithDeps(db, step);
      const once = objects(db);
      step.install(db);
      assert.deepEqual(objects(db), once, step.name);
    } finally {
      db.close();
    }
  }
});

test('step names are unique and the registry has no step from a test file', () => {
  assert.equal(new Set(steps.map((s) => s.name)).size, steps.length);
  assert.ok(declaring.every((f) => relative(ROOT, f).startsWith('src')));
});

// ---- a database made by 3.57.0 ----

function fixtureCopies(): { dir: string; cleanup: () => void; files: string[] } {
  const { dir, cleanup } = tempDir();
  const files: string[] = [];
  for (const name of readdirSync(FIXTURE_357).filter((n) => n.endsWith('.db.gz'))) {
    const file = join(dir, name.replace(/\.gz$/, ''));
    writeFileSync(file, gunzipSync(readFileSync(join(FIXTURE_357, name))));
    files.push(file);
  }
  return { dir, cleanup, files };
}

function rows(db: DatabaseSync): Record<string, string[]> {
  const objs = objects(db);
  const virt = objs.filter((o) => /CREATE VIRTUAL TABLE/i.test(o.sql ?? '')).map((o) => o.name);
  const out: Record<string, string[]> = {};
  for (const o of objs) {
    if (o.type !== 'table' || virt.includes(o.name) || virt.some((v) => o.name.startsWith(`${v}_`))) continue;
    out[o.name] = (db.prepare(`SELECT * FROM "${o.name}" ORDER BY rowid`).all() as Record<string, unknown>[]).map((r) => JSON.stringify(r, (_k, v) => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v)));
  }
  return out;
}

test('the 3.57.0 fixture is a real one: rows in nearly every table, no schema versions yet', () => {
  const { files, cleanup } = fixtureCopies();
  try {
    const db = new DatabaseSync(files.find((f) => f.endsWith('sara.db'))!);
    const r = rows(db);
    assert.ok(Object.keys(r).length > 150, `tables: ${Object.keys(r).length}`);
    assert.ok(Object.values(r).filter((x) => x.length > 0).length > 150);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'schema_versions'").get()?.n, 0);
    db.close();
  } finally {
    cleanup();
  }
});

test('each step on a 3.57.0 database: runs once, keeps every row and schema object, then is skipped', () => {
  const pristine = new Map(readdirSync(FIXTURE_357).filter((n) => n.endsWith('.db.gz')).map((n) => [n.replace(/\.gz$/, ''), gunzipSync(readFileSync(join(FIXTURE_357, n)))]));
  const { dir, cleanup } = tempDir();
  try {
    for (const step of steps) {
      // A fresh copy of the 3.57 files for each step. Its home is the file that already holds every
      // object the step makes; a step whose tables 3.57 made only on demand (no home) is checked
      // against sara.db, where it may only add.
      const made = built(step).map(key);
      let home: string | undefined;
      const file = join(dir, `${step.name}.db`);
      for (const [name, bytes] of pristine) {
        writeFileSync(file, bytes);
        const db = new DatabaseSync(file, { readOnly: true });
        const has = new Set(objects(db).map(key));
        db.close();
        if (made.length > 0 && made.every((k) => has.has(k))) { home = name; break; }
      }
      if (!home) writeFileSync(file, pristine.get('sara.db')!);
      const db = new DatabaseSync(file);
      try {
        const schema357 = objects(db);
        for (const dep of step.after()) installWithDeps(db, dep);
        // The steps it needs first may add to a 3.57 table themselves (T159: the planner's version 2 adds
        // columns to the board's home file); "nothing changes" is what this step itself does after them.
        const afterDeps = objects(db);
        const rowsBefore = rows(db);
        assert.equal(ensureSchema(db, step), true, `${step.name} runs on a 3.57 database`);
        const schemaAfter = objects(db);
        // A step bumped after 3.57 (version 2 or more) may only add: new columns go at the end of a
        // table's CREATE text (SQLite's ALTER TABLE ADD COLUMN), every other object stays as it was.
        const kept = (o: Obj, a: Obj) => a.sql === o.sql || Boolean(REPLACED[step.name]?.[step.version]?.includes(key(o))) || (step.version > 1 && Boolean(o.sql && a.sql && /^CREATE TABLE/i.test(o.sql) && a.sql.startsWith(o.sql.replace(/\)\s*$/, ''))));
        if (home && step.version === 1) assert.deepEqual(schemaAfter, afterDeps, `${step.name}: ${home} from 3.57 already has this schema; nothing changes`);
        else for (const o of schema357) assert.ok(schemaAfter.some((a) => key(a) === key(o) && kept(o, a)), `${step.name} kept ${key(o)} as it was`);
        const rowsAfter = rows(db);
        // Every row keeps every value it had (a column added by a bumped step only adds a value).
        const was = (t: string, list: string[]) => list.map((r, i) => {
          const before = JSON.parse(list[i]) as Record<string, unknown>;
          const after = JSON.parse(rowsAfter[t]?.[i] ?? 'null') as Record<string, unknown> | null;
          return after && step.version > 1 ? JSON.stringify(Object.fromEntries(Object.keys(before).map((k) => [k, after[k]]))) : (rowsAfter[t]?.[i] ?? r);
        });
        for (const [t, list] of Object.entries(rowsBefore)) {
          assert.equal(rowsAfter[t]?.length, list.length, `${step.name}: rows of ${t} kept`);
          assert.deepEqual(was(t, list), list, `${step.name}: rows of ${t} kept`);
        }
        assert.equal(db.prepare('SELECT version FROM schema_versions WHERE module = ?').get(step.name)?.version, step.version);
      } finally {
        db.close();
      }
      const again = new DatabaseSync(file);
      try {
        assert.equal(ensureSchema(again, step), false, `${step.name} is skipped once recorded`);
      } finally {
        again.close();
      }
    }
  } finally {
    cleanup();
  }
});

test('a recorded version that differs (an upgrade, or a downgrade and back) runs the step again', () => {
  const step = steps.find((s) => s.name === 'store')!;
  const { dir, cleanup } = tempDir();
  try {
    const file = join(dir, 'x.db');
    let db1 = new DatabaseSync(file);
    assert.equal(ensureSchema(db1, step), true);
    db1.prepare('UPDATE schema_versions SET version = ? WHERE module = ?').run(step.version + 7, step.name);
    db1.close();
    db1 = new DatabaseSync(file);
    assert.equal(ensureSchema(db1, step), true, 'a different recorded version runs it again');
    assert.equal(db1.prepare('SELECT version FROM schema_versions WHERE module = ?').get(step.name)?.version, step.version);
    db1.close();
  } finally {
    cleanup();
  }
});
