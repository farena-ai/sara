// D1: the whole app on a data folder made by 3.57.0 (test/fixtures/schema-357, see db-schema.test.ts).
// The first start of this version records schema versions and changes nothing else: every row of every
// table, every schema object and settings.json stay as they were. The second start runs no step.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { gunzipSync } from 'node:zlib';
import { ROOT, tempDir } from './helpers.ts';

const FIXTURE = join(ROOT, 'test', 'fixtures', 'schema-357');
// Rows a running Sara writes on her own (the health sampler); everything else must be byte-identical.
const LIVE_TABLES = new Set(['health_samples']);

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const port = (s.address() as AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

async function boot(data: string, home: string): Promise<void> {
  const env: NodeJS.ProcessEnv = {};
  for (const k of ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR', 'PATHEXT', 'LD_LIBRARY_PATH']) if (process.env[k]) env[k] = process.env[k];
  Object.assign(env, { HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, SARA_DATA: data, SARA_HOST: '127.0.0.1', SARA_PORT: String(await freePort()), SARA_PRIVATE_LOCAL: '1', SARA_TESTING: '1', SARA_SETUP: 'off', SARA_SANDBOX: 'none', SARA_STOP_ON_STDIN_END: '1' });
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'src/main.ts')], { cwd: ROOT, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const exited = once(child, 'exit');
  let logs = '';
  child.stdout.on('data', (b) => { logs = (logs + b.toString()).slice(-10000); });
  child.stderr.on('data', (b) => { logs = (logs + b.toString()).slice(-10000); });
  try {
    const until = Date.now() + 40000;
    while (!logs.includes('Sara is listening on') && child.exitCode === null && Date.now() < until) await delay(25);
    assert.ok(logs.includes('Sara is listening on'), `booted: ${logs}`);
  } finally {
    child.stdin.end();
    const graceful = await Promise.race([exited.then(() => true), delay(8000).then(() => false)]);
    if (!graceful) { child.kill('SIGKILL'); await exited; }
  }
}

type Dump = Record<string, { schema: string[]; rows: Record<string, string[]>; versions: Record<string, string> }>;
function dump(dir: string): Dump {
  const out: Dump = {};
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.db')).sort()) {
    const db = new DatabaseSync(join(dir, f), { readOnly: true });
    try {
      const objs = db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all() as { type: string; name: string; sql: string | null }[];
      const virt = objs.filter((o) => /CREATE VIRTUAL TABLE/i.test(o.sql ?? '')).map((o) => o.name);
      const rows: Record<string, string[]> = {};
      for (const o of objs) {
        if (o.type !== 'table' || o.name === 'schema_versions' || LIVE_TABLES.has(o.name) || virt.includes(o.name) || virt.some((v) => o.name.startsWith(`${v}_`))) continue;
        rows[o.name] = (db.prepare(`SELECT * FROM "${o.name}" ORDER BY rowid`).all() as Record<string, unknown>[]).map((r) => JSON.stringify(r, (_k, v) => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v)));
      }
      const versions: Record<string, string> = {};
      if (objs.some((o) => o.name === 'schema_versions')) for (const r of db.prepare('SELECT module, version, at FROM schema_versions').all() as { module: string; version: number; at: string }[]) versions[r.module] = `${r.version}@${r.at}`;
      out[f] = { schema: objs.filter((o) => o.name !== 'schema_versions').map((o) => `${o.type} ${o.name} ${o.sql}`), rows, versions };
    } finally {
      db.close();
    }
  }
  return out;
}

test('a 3.57.0 data folder: first start records versions and keeps every row, object and setting; second start runs no step', { timeout: 120000 }, async () => {
  const { dir, cleanup } = tempDir();
  let passed = false;
  try {
    const data = join(dir, 'data');
    const home = join(dir, 'home');
    mkdirSync(data);
    mkdirSync(home);
    for (const name of readdirSync(FIXTURE)) {
      const bytes = readFileSync(join(FIXTURE, name));
      writeFileSync(join(data, name.replace(/\.gz$/, '')), name.endsWith('.gz') ? gunzipSync(bytes) : bytes);
    }
    const settings = readFileSync(join(data, 'settings.json'), 'utf8');
    const before = dump(data);
    assert.ok(Object.values(before['sara.db'].rows).filter((r) => r.length > 0).length > 150, 'the fixture has rows in most tables');

    await boot(data, home);
    const first = dump(data);
    assert.equal(readFileSync(join(data, 'settings.json'), 'utf8'), settings, 'settings.json unchanged');
    for (const f of Object.keys(before)) {
      // A step may add columns at the end of a table (T144 watches, T159 planner); nothing else may change.
      const grown = (after: string[], was: string[]) =>
        after.map((a) => was.find((b) => b !== a && b.endsWith(')') && a.startsWith(b.slice(0, -1) + ', ') && a.endsWith(')')) ?? a);
      // New tables (and their indexes) a later version adds are fine (T171 tool_vectors); what was there stays.
      const nameOf = (o: string) => o.split(' ')[1];
      const had = new Set(before[f].schema.map(nameOf));
      // Triggers rewritten on purpose by a bumped step (test/db-schema.test.ts REPLACED): T180 scene_seat_scope.
      const replaced = (o: string) => f === 'sara.db' && o.startsWith('trigger scene_seat_scope ');
      const kept = first[f].schema.filter((o) => had.has(nameOf(o)) && !replaced(o));
      assert.deepEqual(grown(kept, before[f].schema.filter((o) => !replaced(o))), before[f].schema.filter((o) => !replaced(o)), `${f}: schema objects unchanged but for added columns (only schema_versions is new)`);
      // A learn topic's waiting note is delivered (and cleared) on the first tick outside quiet hours: that
      // is the app working, not a migration, so the test compares the rows without it.
      // The same for the week the planner last planned (worker_goal_kv planWeek), set on its first tick.
      const strip = (t: string, rows: unknown[] | undefined) =>
        t === 'learn_topics' ? rows?.map((r) => (typeof r === 'string' ? r.replace(/"pending_note":(null|"[^"]*")/, '"pending_note":"?"') : r))
        : t === 'worker_goal_kv' ? rows?.map((r) => (typeof r === 'string' && r.startsWith('{"key":"planWeek"') ? '{"key":"planWeek"}' : r))
        // The working-style night job's date (set by a first start after midnight).
        : t === 'working_style_meta' ? rows?.map((r) => (typeof r === 'string' && r.startsWith('{"key":"night"') ? '{"key":"night"}' : r))
        // The money trim's month (rolled by a first start in a new month).
        : t === 'money_state' ? rows?.map((r) => (typeof r === 'string' && r.startsWith('{"key":"trim_month"') ? '{"key":"trim_month"}' : r))
        : rows;
      // Added columns carry their defaults; the rows keep every value they had.
      const only = (rows: string[] | undefined, was: string[]) => {
        const keys = was[0] ? Object.keys(JSON.parse(was[0]) as object) : [];
        return rows?.map((r) => (keys.length ? JSON.stringify(Object.fromEntries(keys.map((k) => [k, (JSON.parse(r) as Record<string, unknown>)[k]]))) : r));
      };
      for (const [t, list] of Object.entries(before[f].rows)) assert.deepEqual(strip(t, only(first[f].rows[t], list)), strip(t, list), `${f}: rows of ${t} kept`);
      assert.deepEqual(before[f].versions, {}, `${f}: 3.57 had no schema versions`);
    }
    assert.ok(Object.keys(first['sara.db'].versions).length > 1, `versions recorded: ${Object.keys(first['sara.db'].versions).join(', ')}`);

    await boot(data, home);
    const second = dump(data);
    for (const f of Object.keys(first)) {
      assert.deepEqual(second[f].versions, first[f].versions, `${f}: no step ran again on the second start`);
      assert.deepEqual(second[f].schema, first[f].schema, f);
    }
    assert.equal(readFileSync(join(data, 'settings.json'), 'utf8'), settings, 'settings.json unchanged after the second start');
    passed = true;
  } finally {
    if (passed) cleanup();
    else console.error('db-schema boot test kept its folder:', dir);
  }
});
