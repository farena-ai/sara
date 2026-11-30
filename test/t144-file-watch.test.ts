// T144 (F8, "monitoring in bounds"): the owner asks her in his own chat to watch a log or a folder.
// file_watch makes, lists, stops and removes the same watches as Planner → Routines, inside the same
// bounds; folders report new files (names only); patterns may be simple regular expressions with a
// time limit; local watches wake on file events with the regular check as the fallback; a folder on
// his computer is listed through the app there; alerts follow the 'files' feed of Where alerts go.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { feedItems, setItemDest } from '../src/destinations.ts';
import { createFileWatchTools } from '../src/tools/file-watch.ts';
import { matchLines, WATCH, Watches } from '../src/watch.ts';
import { makeApp, tempDir } from './helpers.ts';
import { watchRig } from './watch-fixture.ts';

type Rig = ReturnType<typeof watchRig>;

/** file_watch as the model calls it, from the owner's own web chat in workspace "proj". */
function tool(r: Rig) {
  const chat = r.app.store.createConversation({ title: 'Build chat' });
  const fw = createFileWatchTools(() => r.app)[0];
  const ctx = { workspaceDir: r.ws, conversationId: chat.id, signal: new AbortController().signal } as never;
  return { chat, fw, call: (a: Record<string, unknown>) => fw.run(a, ctx) as Promise<string> };
}
const notices = (r: Rig, conversationId: string) => r.app.store.messages(conversationId).filter((m) => m.role === 'notice' && m.content.startsWith('watch:'));
const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

test('t144: "tell me when the build log says ERROR" from his chat makes a watch; the card lands in that chat', async (t) => {
  const r = watchRig(t);
  r.file('build.log', 'ERROR from yesterday\n');
  const { chat, call } = tool(r);
  const out = await call({ path: 'build.log', words: ['ERROR'] });
  assert.match(out, /File watch #1 is on: new lines in proj \/ build\.log/);
  const w = r.w.list()[0];
  assert.equal(w.origin, 'chat');
  assert.equal(w.conversationId, chat.id);
  assert.equal(w.kind, 'lines');
  r.append('build.log', 'compiling\nERROR TS2345 in src/a.ts\n');
  assert.equal(r.later(15), 1, 'the regular check (no file events in this test)');
  assert.equal(r.pushes.length, 1);
  assert.equal(r.pushes[0].title, 'Watch: build.log');
  assert.match(r.pushes[0].text, /ERROR TS2345/);
  assert.equal(notices(r, chat.id).length, 1, 'the card is in the chat he asked in');
  assert.doesNotMatch(r.pushes[0].text, /yesterday/, 'only lines after it was turned on');
  // The list and the stop command.
  assert.match(await call({ action: 'list' }), /#1 on · new lines in proj \/ build\.log · words: "ERROR" .*made in a chat/);
  assert.match(await call({ action: 'stop', path: 'build' }), /Stopped file watch #1/);
  assert.equal(r.w.get(1)!.state, 'stopped');
  r.append('build.log', 'ERROR after stop\n');
  assert.equal(r.later(30), 0, 'no checks after stop');
  assert.match(await call({ action: 'remove', id: 1 }), /Removed file watch #1/);
  assert.equal(r.w.list().length, 0);
  assert.equal(r.w.alerts(1).length, 0);
});

test('t144: the bounds stay: outside the workspace, links, secrets and folders-as-files are refused', async (t) => {
  const r = watchRig(t);
  const { call } = tool(r);
  writeFileSync(join(r.dir, 'outside.log'), 'x\n');
  await assert.rejects(call({ path: '../outside.log', words: ['x1'] }), /inside one of your workspaces/);
  r.file('.env', 'KEY=1\n');
  await assert.rejects(call({ path: '.env', words: ['KEY'] }), /keys or/);
  mkdirSync(join(r.ws, 'logs'));
  await assert.rejects(call({ path: 'logs', words: ['ERROR'] }), /plain file/);
  await assert.rejects(call({ place: 'log', words: ['ERROR'] }), /inside one of your workspaces/, 'no server log set');
  await assert.rejects(call({ path: 'nope.log', words: ['ERROR'] }), /doesn’t exist/);
  await assert.rejects(call({ path: 'logs/x', what: 'new_files' }), /folder doesn’t exist/);
  await assert.rejects(call({ path: 'build.log' }), /Add 1 to 5 words/, 'a file watch needs words');
  assert.equal(r.w.list().length, 0);
});

test('t144: rotation, truncation and a big append on a watch made in a chat (bounded reads)', async (t) => {
  const r = watchRig(t);
  r.file('app.log', 'start\n');
  const { call } = tool(r);
  await call({ path: 'app.log', words: ['ERROR'] });
  // Rotation: the old file moves away, a new one starts.
  renameSync(join(r.ws, 'app.log'), join(r.ws, 'app.log.1'));
  r.file('app.log', 'ERROR in the new file\n');
  let c = r.w.check(1);
  assert.equal(c.note, 'rotated');
  assert.deepEqual(c.matched, ['ERROR in the new file']);
  // Truncation: the same file, shorter.
  writeFileSync(join(r.ws, 'app.log'), 'ERROR after truncate\n');
  c = r.w.check(1);
  assert.equal(c.note, 'rotated');
  assert.deepEqual(c.matched, ['ERROR after truncate']);
  // A big append (1 MB): only the newest 256 KB are read; the rest is skipped with a note.
  const filler = `${'x'.repeat(99)}\n`.repeat(10_000);
  appendFileSync(join(r.ws, 'app.log'), `ERROR too old to read\n${filler}ERROR newest\n`);
  c = r.w.check(1);
  assert.equal(c.note, 'skipped');
  assert.ok((c.skippedKb ?? 0) > 700, String(c.skippedKb));
  assert.deepEqual(c.matched, ['ERROR newest']);
  assert.deepEqual(r.w.check(1).matched, [], 'read once');
});

test('t144: patterns can be simple regular expressions; bad and nested ones are refused', async (t) => {
  const r = watchRig(t);
  r.file('app.log');
  const { call } = tool(r);
  await call({ path: 'app.log', words: ['ERROR|FATAL', 'exit code [1-9]'], regex: true });
  r.append('app.log', 'FATAL: out of memory\nwarning only\nprocess ended, exit code 2\nexit code 0\n');
  assert.deepEqual(r.w.check(1).matched, ['FATAL: out of memory', 'process ended, exit code 2']);
  await assert.rejects(call({ path: 'app.log', words: ['(oops'], regex: true }), /isn’t a pattern that works/);
  await assert.rejects(call({ path: 'app.log', words: ['(a+)+$'], regex: true }), /could take too long/);
  // Plain words stay plain: a dot is just a dot.
  assert.deepEqual(matchLines(['a.b', 'axb'], ['a.b'], { regex: false, caseIns: false }).hits.map((h) => h.line), ['a.b']);
});

test('t144: a pattern that runs past the time limit pauses its watch with one notice (the server is never held)', async (t) => {
  const r = watchRig(t);
  r.file('app.log');
  const { chat, call } = tool(r);
  await call({ path: 'app.log', words: ['(a|a)*b'], regex: true });
  r.append('app.log', `${'a'.repeat(40)}\n`);
  const t0 = Date.now();
  const c = r.w.check(1);
  assert.ok(Date.now() - t0 < 2000, 'cut off by the time limit');
  assert.equal(c.error, 'slow');
  const w = r.w.get(1)!;
  assert.equal(w.state, 'paused');
  assert.equal(w.reason, 'slow');
  assert.equal(notices(r, chat.id).length, 1);
  assert.match(notices(r, chat.id)[0].content, /took too long/);
  assert.equal(matchLines(['a'.repeat(40)], ['(a|a)*b'], { regex: true, caseIns: false }).slow, true);
});

test('t144: "tell me when a new file lands in invoices": names only, half-written, hidden and secret files left out', async (t) => {
  const r = watchRig(t);
  mkdirSync(join(r.ws, 'invoices'));
  writeFileSync(join(r.ws, 'invoices', 'old.pdf'), 'x');
  const { chat, call } = tool(r);
  const out = await call({ what: 'new_files', path: 'invoices' });
  assert.match(out, /new files in proj \/ invoices \(any new file\)/);
  assert.equal(r.w.check(1).matched.length, 0, 'files there before do not count');
  writeFileSync(join(r.ws, 'invoices', 'march.pdf.crdownload'), 'x');
  writeFileSync(join(r.ws, 'invoices', '.hidden'), 'x');
  writeFileSync(join(r.ws, 'invoices', 'id_rsa'), 'x');
  mkdirSync(join(r.ws, 'invoices', 'sub'));
  assert.deepEqual(r.w.check(1).matched, [], 'still downloading, hidden, a key, a folder');
  renameSync(join(r.ws, 'invoices', 'march.pdf.crdownload'), join(r.ws, 'invoices', 'march.pdf'));
  assert.deepEqual(r.w.check(1).matched, ['march.pdf']);
  assert.deepEqual(r.w.check(1).matched, [], 'told once');
  r.w.checkNow(1);
  assert.equal(r.pushes.length, 1);
  assert.equal(r.pushes[0].title, 'New file in invoices');
  assert.equal(r.pushes[0].text, 'march.pdf');
  const card = notices(r, chat.id)[0];
  assert.equal((card.meta as { watch: { folder?: boolean } }).watch.folder, true);
  // A name filter, and the workspace folder itself.
  await call({ what: 'new_files', path: '.', words: ['invoice-\\d+\\.pdf'], regex: true });
  writeFileSync(join(r.ws, 'notes.txt'), 'x');
  writeFileSync(join(r.ws, 'invoice-12.pdf'), 'x');
  assert.deepEqual(r.w.check(2).matched, ['invoice-12.pdf']);
});

test('t144: local watches wake on file events, a burst folds into one check, the tick stays the fallback', async (t) => {
  const r = watchRig(t);
  r.file('app.log');
  r.w.startLive();
  t.after(() => r.w.stopLive());
  const w = r.add('app.log');
  assert.deepEqual(r.w.liveIds(), [w.id]);
  let checks = 0;
  const check = r.w.check.bind(r.w);
  r.w.check = (id: number) => {
    checks++;
    return check(id);
  };
  for (let i = 0; i < 20; i++) {
    r.append('app.log', `line ${i}${i === 7 ? ' ERROR disk full' : ''}\n`);
    await sleep(10);
  }
  for (let i = 0; i < 60 && !r.pushes.length; i++) await sleep(100);
  assert.equal(r.pushes.length, 1, 'woken by the change, before the 15-minute check');
  assert.match(r.pushes[0].text, /ERROR disk full/);
  await sleep(300);
  assert.equal(checks, 1, 'twenty writes, one check');
  // Paused: no fs.watch; on again: back.
  r.w.pause(w.id);
  assert.deepEqual(r.w.liveIds(), []);
  r.w.resume(w.id);
  assert.deepEqual(r.w.liveIds(), [w.id]);
  r.w.stop(w.id);
  assert.deepEqual(r.w.liveIds(), []);
  assert.ok(WATCH.wakeGapMs >= 10_000 && WATCH.everyMinFloor >= 5, 'no polling storms');
});

/** A stand-in for the app on his computer: "Files" on, Downloads holds what `files` says. */
function fakeComputer(r: Rig) {
  const state = { connected: true, busy: false, files: ['old.pdf'], fail: '' as string, calls: [] as Record<string, unknown>[] };
  r.app.hands = {
    devices: () => [{ id: 'd1', label: 'Office PC', connected: state.connected, busy: state.busy, frames: 0, ops: ['f.list', 'f.read'], optIn: { browser: false, files: true }, fileRoots: ['desktop', 'documents', 'downloads'] }],
    request: async (_id: string, op: string, args: Record<string, unknown>) => {
      state.calls.push({ op, ...args });
      if (state.fail) throw Object.assign(new Error('refused'), { code: state.fail });
      return { result: { entries: state.files.map((name) => ({ name, bytes: 10 })), total: state.files.length } };
    },
  } as never;
  return state;
}

test('t144: a folder on his computer: listed through the app there (names only), at most every 15 minutes', async (t) => {
  const r = watchRig(t);
  const pc = fakeComputer(r);
  const { call } = tool(r);
  await assert.rejects(call({ place: 'computer', what: 'lines', path: 'Downloads/app.log', words: ['ERROR'] }), /only watch a folder/);
  await assert.rejects(call({ place: 'computer', what: 'new_files', path: 'Windows/System32' }), /Pick one of the folders she may list on Office PC/);
  await assert.rejects(call({ place: 'computer', what: 'new_files', path: 'Downloads/invoices', every_min: 5 }), /every 15 minutes/);
  const out = await call({ place: 'computer', what: 'new_files', path: 'Downloads/invoices' });
  assert.match(out, /new files in Downloads\/invoices on Office PC/);
  assert.deepEqual(pc.calls[0], { op: 'f.list', folder: 'downloads', path: 'invoices' });
  const w = r.w.get(1)!;
  assert.equal(w.rootKind, 'device');
  assert.equal(w.everyMin, 30);
  pc.files = ['old.pdf', 'april.pdf', 'april.pdf.crdownload'];
  assert.equal(r.later(10), 0, 'not due yet');
  assert.equal(r.later(20), 1);
  await sleep(20);
  assert.equal(r.pushes.length, 1);
  assert.equal(r.pushes[0].text, 'april.pdf');
  assert.equal(r.pushes[0].title, 'New file in invoices');
  // Asleep: no miss, no pause; tried again at the next check.
  pc.connected = false;
  for (let i = 0; i < 4; i++) r.later(30);
  assert.equal(r.w.get(1)!.state, 'active');
  assert.equal(r.w.get(1)!.lastError, 'offline');
  // "Files" switched off there: three refusals pause it with one notice.
  pc.connected = true;
  pc.fail = 'denied_local';
  for (let i = 0; i < 3; i++) {
    r.later(30);
    await sleep(10);
  }
  assert.equal(r.w.get(1)!.state, 'paused');
  assert.equal(r.w.get(1)!.reason, 'files-off');
});

test('t144: alerts follow Where alerts go (the files feed); by default the chat it was asked in', async (t) => {
  const r = watchRig(t);
  r.file('app.log');
  const { chat, call } = tool(r);
  await call({ path: 'app.log', words: ['ERROR'] });
  assert.deepEqual(feedItems(r.app, 'files').map((x) => x.key), ['file:1']);
  setItemDest(r.app, 'file:1', { where: 'dedicated' });
  r.append('app.log', 'ERROR one\n');
  r.w.checkNow(1);
  assert.equal(notices(r, chat.id).length, 0);
  const made = r.app.store.listConversations().find((c) => c.title === 'File watches');
  assert.ok(made, 'a chat named after the feed');
  assert.equal(notices(r, made.id).length, 1);
});

test('t144: no file_watch where there are no watches (household members, the demo)', (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-11-04T12:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const fw = createFileWatchTools(() => app)[0];
  assert.equal(fw.isAvailable?.(), false);
});

test('t144: an update keeps existing watches (v1 rows become file watches made by the owner)', (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-11-04T12:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const db = new DatabaseSync(join(dir, 'old.db'));
  t.after(() => db.close());
  db.exec(`CREATE TABLE env_watches (
      id INTEGER PRIMARY KEY AUTOINCREMENT, path_abs TEXT NOT NULL, root_kind TEXT NOT NULL, root_dir TEXT NOT NULL,
      workspace TEXT, patterns_json TEXT NOT NULL, case_ins INTEGER NOT NULL DEFAULT 0, every_min INTEGER NOT NULL,
      state TEXT NOT NULL, reason TEXT, dev TEXT, ino TEXT, offset INTEGER NOT NULL DEFAULT 0, misses INTEGER NOT NULL DEFAULT 0,
      conversation_id TEXT, last_check_at TEXT, last_match_at TEXT, last_ping_at TEXT, last_error TEXT,
      ends_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, also_to TEXT NOT NULL DEFAULT '[]')`);
  db.prepare("INSERT INTO env_watches (path_abs, root_kind, root_dir, workspace, patterns_json, case_ins, every_min, state, ends_at, created_at, updated_at) VALUES ('/w/proj/app.log', 'workspace', '/w/proj', 'proj', '[\"ERROR\"]', 1, 60, 'paused', '2099-01-01T00:00:00Z', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')").run();
  const w = new Watches(app, db).list();
  assert.equal(w.length, 1);
  assert.equal(w[0].kind, 'lines');
  assert.equal(w[0].origin, 'owner');
  assert.equal(w[0].regex, false);
  assert.deepEqual(w[0].patterns, ['ERROR']);
  assert.equal(w[0].caseIns, true);
  assert.equal(w[0].everyMin, 60);
  assert.equal(w[0].state, 'paused');
});
