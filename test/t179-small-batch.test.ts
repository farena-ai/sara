// T179: small items from the T169 survey. F6: the slow mark is a setting of the weekly check-in and
// "How I did this week" says whether an update came that week; G9: the live tool-building preview
// shows the text of a list of edits; C8: the Automatic processor switch for meaning search outlasts a
// restart (and is forgotten when the computer or the model changes, or on request); native import:
// malformed old message metadata can't make the transcript reader throw; B8: eval-real leaves no
// temp folders on Windows (stores closed before the folder is removed). C27 is in t179-preview-sse.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { importAll } from '../src/export.ts';
import { herWeekFacts, herWeekPrefs, saveHerWeekPrefs } from '../src/her-week.ts';
import { HOW_EMPTY, howSheDid, noteRunningVersion, updatesBetween } from '../src/how-she-did.ts';
import type { AddressInfo } from 'node:net';
import { OwnerAuth } from '../src/auth.ts';
import { embedOnCpuMode, embedTarget, embedTexts, type EmbedTarget } from '../src/embeddings.ts';
import { forgetCpuAuto, hardwareKey, noteGraphicsCard, rememberCpuAuto, resetGraphicsCardForTests, restoreCpuAuto } from '../src/meaning-auto.ts';
import { RunStore } from '../src/runs.ts';
import { createSaraServer } from '../src/server.ts';
import { SharedBoardStore } from '../src/shared-boards.ts';
import { ToolMeaning } from '../src/tool-meaning.ts';
import { ToolStreamTracker } from '../src/tool-stream.ts';
import { closeEvalApp, removeEvalDir } from '../scripts/eval-cleanup.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';

const NOW = '2026-11-24T15:00:00Z';
const DAY = 86_400_000;

function rig(t: TestContext) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date(NOW) };
  const app = makeApp(dir, clock);
  app.settings.update({ ownerName: 'Alex', timeZone: 'UTC' });
  new RunStore(app.store.db, () => clock.now);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app, clock, dir };
}
const week = () => ({ from: new Date(Date.parse(NOW) - 7 * DAY).toISOString(), to: new Date(Date.parse(NOW) + 1000).toISOString() });
function run(app: ReturnType<typeof makeApp>, ms: number, model: string) {
  const at = app.now().toISOString();
  const id = Number(app.store.db.prepare("INSERT INTO runs (kind, title, started_at, status, ms) VALUES ('turn', '', ?, 'ok', ?)").run(at, ms).lastInsertRowid);
  app.store.db.prepare('INSERT INTO run_steps (run_id, idx, at, model) VALUES (?, 0, ?, ?)').run(id, at, model);
}
function root(dir: string, version: string): string {
  const r = join(dir, `root-${version}`);
  mkdirSync(r, { recursive: true });
  writeFileSync(join(r, 'package.json'), JSON.stringify({ version }));
  return r;
}

// ------------------------------------------------------------------ F6

test('F6: what counts as slow is a setting of the weekly check-in (60 s until changed)', (t) => {
  const { app } = rig(t);
  run(app, 45_000, 'small-model');
  run(app, 90_000, 'small-model');
  assert.equal(herWeekPrefs(app).slowSeconds, 60, 'the default is the old fixed mark');
  assert.equal(herWeekFacts(app).how!.slow.n, 1);
  saveHerWeekPrefs(app, { slowSeconds: 30 });
  assert.equal(herWeekPrefs(app).slowSeconds, 30);
  const how = herWeekFacts(app).how!;
  assert.deepEqual(how.slow, { n: 2, seconds: 30, models: [{ name: 'small-model', n: 2 }] });
  assert.deepEqual(how.lines.find((l) => l.key.startsWith('Replies that took longer'))!.params, { n: 2, seconds: 30, list: 'small-model × 2' });
  // Out of range or not a whole number: kept as it was.
  for (const bad of [5, 601, 12.5, Number.NaN]) saveHerWeekPrefs(app, { slowSeconds: bad });
  assert.equal(herWeekPrefs(app).slowSeconds, 30);
  // Saving the other choices keeps it.
  saveHerWeekPrefs(app, { on: false });
  assert.equal(herWeekPrefs(app).slowSeconds, 30);
});

test('F6: a check-in file from before the setting reads as 60 s (an update changes nothing)', (t) => {
  const { app } = rig(t);
  writeFileSync(join(app.dataDir, 'her-week.json'), JSON.stringify({ on: false, day: 3, time: '09:30', timeSet: true, acted: {} }));
  const p = herWeekPrefs(app);
  assert.deepEqual({ on: p.on, day: p.day, time: p.time, slowSeconds: p.slowSeconds }, { on: false, day: 3, time: '09:30', slowSeconds: 60 });
});

test('F6: the eval line says whether she was updated this week', (t) => {
  const { app, dir } = rig(t);
  const { from, to } = week();
  const r = root(dir, '9.9.9');
  // No record yet: nothing is said (nobody knows).
  assert.equal(updatesBetween(app.dataDir, from, to), undefined);
  assert.deepEqual(howSheDid(app, from, to, { root: r }).lines, [{ key: HOW_EMPTY, params: {} }]);
  // The record begins three weeks ago; the same version starting again adds nothing.
  noteRunningVersion(app.dataDir, '9.9.8', new Date(Date.parse(NOW) - 21 * DAY));
  noteRunningVersion(app.dataDir, '9.9.8', new Date(Date.parse(NOW) - 2 * DAY));
  assert.deepEqual(updatesBetween(app.dataDir, from, to), []);
  let h = howSheDid(app, from, to, { root: r });
  assert.deepEqual(h.lines.at(-1), { key: 'No update this week: I ran {version} all week.', params: { version: '9.9.9' } });
  // An update two days ago, with this version's eval page: the update line comes right before it.
  noteRunningVersion(app.dataDir, '9.9.9', new Date(Date.parse(NOW) - 2 * DAY));
  mkdirSync(join(r, 'docs', 'results'), { recursive: true });
  writeFileSync(join(r, 'docs', 'results', '9.9.9-evals.md'), '# Evals that need no model\n\nSara 9.9.9 · 2026-11-23T00:00:00Z · 8 of 8 ended well\n');
  h = howSheDid(app, from, to, { root: r });
  assert.deepEqual(h.updates, ['9.9.9']);
  assert.deepEqual(h.lines.map((l) => l.key), [HOW_EMPTY, 'I was updated this week, to {list}.', 'The checks for this version ({version}) that need no model: {ok} of {all} ended well.']);
  assert.deepEqual(h.lines[1].params, { list: '9.9.9' });
  // A household member hears none of it.
  (app as unknown as { member: unknown }).member = { id: 'm1' };
  assert.deepEqual(howSheDid(app, from, to, { root: r }).lines, [{ key: HOW_EMPTY, params: {} }]);
});

test('F6: a record that began this week only knows the updates after its start', (t) => {
  const { app } = rig(t);
  const { from, to } = week();
  noteRunningVersion(app.dataDir, '1.0.0', new Date(Date.parse(NOW) - 3 * DAY));
  assert.equal(updatesBetween(app.dataDir, from, to), undefined, 'the first start is not an update');
  noteRunningVersion(app.dataDir, '1.1.0', new Date(Date.parse(NOW) - DAY));
  assert.deepEqual(updatesBetween(app.dataDir, from, to), ['1.1.0']);
  // A broken file is no record (and never throws).
  writeFileSync(join(app.dataDir, 'versions-run.json'), '{not json');
  assert.equal(updatesBetween(app.dataDir, from, to), undefined);
  noteRunningVersion(app.dataDir, '1.2.0', new Date(NOW));
  assert.equal(JSON.parse(readFileSync(join(app.dataDir, 'versions-run.json'), 'utf8')).runs.length, 1);
});

// ------------------------------------------------------------------ G9

test('G9: the live preview of edit_file with a list of edits shows the newest edit’s text and file', () => {
  const tr = new ToolStreamTracker({ minIntervalMs: 0 });
  const full = JSON.stringify({ edits: [{ path: 'src/a.ts', old_string: 'x', new_string: 'const a = 1;\nconst b = 2;' }, { path: 'src/b.ts', old_string: 'y', new_string: 'export const c = 3;' }] });
  // Halfway through the first edit's new text.
  const cut1 = full.indexOf('const b');
  const e1 = tr.add({ index: 0, name: 'edit_file', args: full.slice(0, cut1) })!;
  assert.equal(e1.kind, 'file');
  assert.equal(e1.path, 'src/a.ts');
  assert.equal(e1.preview, 'const a = 1;\n');
  assert.equal(e1.edits, 1);
  // Into the second edit, before its path is finished: the text so far, the file not yet named.
  const cut2 = full.indexOf('src/b.ts') + 5;
  const e2 = tr.add({ index: 0, args: full.slice(cut1, cut2) })!;
  assert.equal(e2.edits, 2);
  assert.equal(e2.path, undefined, 'a half-written path is never shown');
  assert.equal(e2.preview, '');
  // The whole call.
  const e3 = tr.add({ index: 0, args: full.slice(cut2) })!;
  assert.deepEqual({ path: e3.path, preview: e3.preview, edits: e3.edits, lines: e3.lines }, { path: 'src/b.ts', preview: 'export const c = 3;', edits: 2, lines: 1 });
});

test('G9: a list of edits with a top-level path, and the single-edit call unchanged', () => {
  const tr = new ToolStreamTracker({ minIntervalMs: 0 });
  const e = tr.add({ index: 0, name: 'edit_file', args: '{"path":"app.js","edits":[{"old_string":"a","new_string":"b();\\nc(' })!;
  assert.deepEqual({ path: e.path, preview: e.preview, edits: e.edits }, { path: 'app.js', preview: 'b();\nc(', edits: 1 });
  const one = new ToolStreamTracker({ minIntervalMs: 0 }).add({ index: 1, name: 'edit_file', args: '{"path":"x.ts","old_string":"a","new_string":"hello' })!;
  assert.deepEqual({ path: one.path, preview: one.preview, edits: one.edits }, { path: 'x.ts', preview: 'hello', edits: undefined });
  // The same checks as before: withheld text stays hidden in a list too.
  const w = new ToolStreamTracker({ minIntervalMs: 0, withhold: (s) => s.includes('BAD') }).add({ index: 0, name: 'edit_file', args: '{"edits":[{"path":"a","old_string":"x","new_string":"BAD' })!;
  assert.equal(w.preview, '');
});

// ------------------------------------------------------------------ C8

const OLLAMA = { id: 'ollama', label: 'Ollama', kind: 'openai-compatible' as const, baseUrl: 'http://127.0.0.1:11434/v1', local: true };
const HW = hardwareKey({ platform: 'win32', arch: 'x64', cpu: 'Test CPU', threads: 16, memGb: 32 });
function meaningRig(t: TestContext) {
  const r = rig(t);
  r.app.settings.update({ providers: [OLLAMA], defaultProviderId: 'ollama', defaultModel: 'chat:8b', routes: { embeddings: { providerId: 'ollama', model: 'nomic-embed-text' } } } as never);
  resetGraphicsCardForTests();
  t.after(() => resetGraphicsCardForTests());
  return r;
}
const late = (_t: EmbedTarget, _x: string[], signal?: AbortSignal) => new Promise<Float32Array[]>((_ok, no) => signal?.addEventListener('abort', () => no(new Error('late'))));
/** A start of the companion: a fresh ToolMeaning that remembers through settings, as src/main.ts wires it. */
function start(app: ReturnType<typeof makeApp>, hw = HW): boolean {
  app.toolMeaning = new ToolMeaning(() => embedTarget(app as never), late as typeof embedTexts, { cpuFallback: () => embedOnCpuMode(app.settings.get()) === 'auto', onCpuAuto: (x) => rememberCpuAuto(app, x.model, { hw }) });
  return restoreCpuAuto(app as never, hw);
}

test('C8: Automatic’s move to the processor is remembered across a restart (same model, same computer)', async (t) => {
  const { app } = meaningRig(t);
  assert.equal(start(app), false, 'nothing to restore on a first start');
  for (let i = 0; i < 3; i++) await app.toolMeaning!.research(`message ${i} about the garden plans`, 10);
  assert.equal(app.toolMeaning!.cpuAuto, true);
  assert.deepEqual(Object.keys(app.settings.get().meaningSlow?.cpu ?? {}).sort(), ['at', 'hw', 'model']);
  assert.equal(app.settings.get().meaningSlow!.cpu!.model, 'nomic-embed-text');
  // Restart: on the processor at once, no three late messages first.
  assert.equal(start(app), true);
  assert.equal(app.toolMeaning!.cpuAuto, true);
  assert.equal(embedTarget(app as never)!.cpu, true);
});

test('C8: forgotten when the computer, the model or the choice changes', async (t) => {
  const { app } = meaningRig(t);
  rememberCpuAuto(app, 'nomic-embed-text', { hw: HW });
  assert.equal(start(app, hardwareKey({ platform: 'win32', arch: 'x64', cpu: 'Test CPU', threads: 16, memGb: 64 })), false, 'more memory: another computer');
  assert.equal(app.settings.get().meaningSlow?.cpu, undefined, 'its note is dropped');
  rememberCpuAuto(app, 'nomic-embed-text', { hw: HW });
  app.settings.update({ routes: { embeddings: { providerId: 'ollama', model: 'bge-m3' } } } as never);
  assert.equal(start(app), false, 'another Meaning search model');
  assert.equal(app.settings.get().meaningSlow?.cpu, undefined);
  app.settings.update({ routes: { embeddings: { providerId: 'ollama', model: 'nomic-embed-text' } }, embedOnCpu: 'off' } as never);
  rememberCpuAuto(app, 'nomic-embed-text', { hw: HW });
  assert.equal(start(app), false, 'no longer Automatic');
  // Other notes in meaningSlow are kept.
  app.settings.update({ embedOnCpu: undefined, meaningSlow: { rest: { model: 'nomic-embed-text', at: 1 } } } as never);
  rememberCpuAuto(app, 'nomic-embed-text', { hw: HW });
  forgetCpuAuto(app as never);
  assert.deepEqual(app.settings.get().meaningSlow, { rest: { model: 'nomic-embed-text', at: 1 } });
});

test('C8: a different graphics card (found after start-up) ends the remembered switch', (t) => {
  const { app } = meaningRig(t);
  rememberCpuAuto(app, 'nomic-embed-text', { hw: HW });
  assert.equal(start(app), true);
  noteGraphicsCard('GPU One');
  assert.equal(app.settings.get().meaningSlow!.cpu!.gpu, 'GPU One', 'the card is written down once known');
  // Next start, the same card: kept.
  resetGraphicsCardForTests();
  assert.equal(start(app), true);
  noteGraphicsCard('GPU One');
  assert.equal(app.toolMeaning!.cpuAuto, true);
  // Next start, another card: forgotten, back to where Ollama puts it.
  resetGraphicsCardForTests();
  assert.equal(start(app), true);
  noteGraphicsCard('GPU Two');
  assert.equal(app.toolMeaning!.cpuAuto, false);
  assert.equal(app.settings.get().meaningSlow?.cpu, undefined);
  assert.equal(embedTarget(app as never)!.cpu, undefined);
});

test('C8: Settings shows the switch and "Try the graphics card again" resets it', async (t) => {
  const { app, dir } = meaningRig(t);
  const auth = new OwnerAuth(dir, () => app.now());
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: auth.newToken }) });
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  const api = async (method: string, body?: unknown) => {
    const r = await fetch(`${base}/api/settings`, { method, headers: { cookie, origin: base, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    assert.equal(r.status, 200, await r.clone().text());
    return (await r.json()) as Record<string, unknown>;
  };
  rememberCpuAuto(app, 'nomic-embed-text', { hw: HW });
  start(app);
  assert.equal((await api('GET')).embedCpuAuto, true);
  await api('PUT', { embedCpuReset: true });
  assert.equal(app.toolMeaning!.cpuAuto, false);
  assert.equal(app.settings.get().meaningSlow?.cpu, undefined);
  assert.equal((await api('GET')).embedCpuAuto, false);
  // Picking "Wherever Ollama puts it" also ends Automatic's own move.
  rememberCpuAuto(app, 'nomic-embed-text', { hw: HW });
  start(app);
  await api('PUT', { embedOnCpu: 'off' });
  assert.equal(app.settings.get().meaningSlow?.cpu, undefined);
});

// ------------------------------------------------------------------ native import metadata

test('native import: metadata that is not a JSON object never makes the transcript reader throw', (t) => {
  const { app } = rig(t);
  const warned: string[] = [];
  const warn = console.warn;
  console.warn = (...a: unknown[]) => void warned.push(a.map(String).join(' '));
  t.after(() => (console.warn = warn));
  const bad = ['{bad', '[]', 'false', 'null', '"text"', '7'];
  const result = importAll(app, {
    format: 'sara-export',
    version: 1,
    exportedAt: NOW,
    owner: {},
    conversations: [
      {
        id: 'old-native',
        title: 'Old chat',
        channel: 'web',
        private: 0,
        created_at: NOW,
        updated_at: NOW,
        messages: [...bad.map((meta, i) => ({ id: i + 1, role: i % 2 ? 'assistant' : 'user', content: `line ${i}`, created_at: NOW, meta })), { id: 99, role: 'user', content: 'fine', created_at: NOW, meta: '{"images":["p1"]}' }, { id: 100, role: 'user', content: 'plain', created_at: NOW, meta: null }],
      },
    ],
  });
  assert.equal(result.messages, 8);
  assert.equal(result.unreadableMeta, bad.length, 'the import says how many');
  // The bytes are kept as they came.
  const rows = app.store.db.prepare("SELECT meta FROM messages WHERE conversation_id = 'old-native' ORDER BY id").all() as { meta: string | null }[];
  assert.deepEqual(rows.slice(0, bad.length).map((r) => r.meta), bad);
  // Reading the chat works; each unreadable line is marked and counts as imported (never as his own words).
  const msgs = app.store.messages('old-native');
  assert.equal(msgs.length, 8);
  for (const m of msgs.slice(0, bad.length)) assert.deepEqual(m.meta, { importedFrom: 'unreadable', unreadableMeta: true });
  assert.deepEqual(msgs[bad.length].meta, { images: ['p1'], importedFrom: 'sara-export' });
  assert.equal(msgs[bad.length + 1].meta?.importedFrom, 'sara-export');
  assert.equal(warned.filter((w) => /could not be read; skipped/.test(w)).length, bad.length, 'one note per line');
  app.store.messages('old-native');
  assert.equal(warned.filter((w) => /could not be read; skipped/.test(w)).length, bad.length, 'not again on the next read');
  assert.ok(!warned.some((w) => w.includes('{bad')), 'the note never shows the stored bytes');
  // Other readers: photos in use, and adding details to such a line keeps the old bytes next to them.
  assert.deepEqual([...app.store.imagesInUse()], ['p1']);
  app.store.updateMessageMeta(msgs[0].id, { forgotten: true });
  const after = JSON.parse(String((app.store.db.prepare('SELECT meta FROM messages WHERE id = ?').get(msgs[0].id) as { meta: string }).meta));
  assert.deepEqual(after, { importedFrom: 'unreadable', unreadableMeta: true, unreadableRaw: '{bad', forgotten: true });
});

// ------------------------------------------------------------------ B8: eval-real's temp folders

test('B8: an eval world’s folder is removed once every store in it is closed (one failing close stops nothing)', () => {
  const { dir } = tempDir();
  const clock = { now: new Date(NOW) };
  const app = makeApp(dir, clock) as unknown as Record<string, unknown> & { store: { close(): void } };
  // What eval-real's worlds open next to the main store: shared boards, the messenger, a database of their own.
  app.sharedBoards = { store: new SharedBoardStore(join(dir, 'shared', 'boards.db')) };
  const msgDb = new DatabaseSync(join(dir, 'messages.db'));
  msgDb.exec('CREATE TABLE t (x)');
  app.messages = { close: () => msgDb.close() };
  const own = new DatabaseSync(join(dir, 'own.db'));
  own.exec('CREATE TABLE t (x)');
  app.ownDb = own;
  app.research = {
    close() {
      throw new Error('research would not stop');
    },
  };
  const failed = closeEvalApp(app);
  assert.deepEqual(failed, ['research: research would not stop']);
  assert.equal(msgDb.isOpen, false);
  assert.equal(own.isOpen, false);
  const logged: string[] = [];
  assert.equal(removeEvalDir(dir, (s) => logged.push(s)), true, logged.join('\n'));
  assert.equal(existsSync(dir), false, 'no folder left behind');
  // Closing again (a second cleanup) is harmless.
  assert.deepEqual(closeEvalApp(app), ['research: research would not stop']);
});
