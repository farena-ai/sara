// T145 (G13): Bring your history finds Claude Code, Codex and Cursor sessions on this computer by
// itself: only after the owner turns it on, only in the tools' standard folders, read-only, and they
// come in as coding chats in their projects like an uploaded file.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { readCursor } from '../src/history-import/cursor.ts';
import { type FindOpts, findSessions, readFound, sessionPlaces } from '../src/history-import/find-sessions.ts';
import { HistoryImporter } from '../src/history-import/index.ts';
import { createSaraServer } from '../src/server.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';
import { CURSOR_COMPOSER, fakeHome } from './t145-session-fixtures.ts';

const NOW = new Date('2026-11-30T12:00:00Z');

function homeFixture() {
  const { dir, cleanup } = tempDir();
  const home = join(dir, 'home');
  fakeHome(home);
  const find: FindOpts = { home, env: { HOME: home }, platform: 'linux' };
  return { dir, home, find, cleanup };
}

/** Every file under a folder with its bytes' hash and time (to prove nothing was changed). */
function snapshot(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.set(p, `${createHash('sha256').update(readFileSync(p)).digest('hex')}:${statSync(p).mtimeMs}`);
    }
  };
  walk(root);
  return out;
}

test('T145 places: each tool\'s standard folders per system, the env overrides first, only folders that exist', () => {
  const { dir, cleanup } = tempDir();
  try {
    const home = join(dir, 'h');
    for (const p of ['.claude/projects', 'cfg/claude/projects', 'alt-claude/projects', '.codex/sessions', 'codex-home/sessions', 'codex-home/archived_sessions', 'AppData/Roaming/Cursor/User', 'Library/Application Support/Cursor/User', 'cfg/Cursor/User']) mkdirSync(join(home, p), { recursive: true });
    const linux = { home, platform: 'linux' as const, env: { XDG_CONFIG_HOME: join(home, 'cfg') } };
    assert.deepEqual(sessionPlaces('claudecode', linux), [join(home, '.claude', 'projects'), join(home, 'cfg', 'claude', 'projects')]);
    assert.deepEqual(sessionPlaces('claudecode', { ...linux, env: { CLAUDE_CONFIG_DIR: join(home, 'alt-claude') } })[0], join(home, 'alt-claude', 'projects'));
    assert.deepEqual(sessionPlaces('codex', linux), [join(home, '.codex', 'sessions')], 'archived_sessions only where it exists');
    assert.deepEqual(sessionPlaces('codex', { ...linux, env: { CODEX_HOME: join(home, 'codex-home') } }), [join(home, 'codex-home', 'sessions'), join(home, 'codex-home', 'archived_sessions')]);
    assert.deepEqual(sessionPlaces('cursor', linux), [join(home, 'cfg', 'Cursor', 'User')]);
    assert.deepEqual(sessionPlaces('cursor', { home, platform: 'darwin', env: {} }), [join(home, 'Library', 'Application Support', 'Cursor', 'User')]);
    assert.deepEqual(sessionPlaces('cursor', { home, platform: 'win32', env: { APPDATA: join(home, 'AppData', 'Roaming') } }), [join(home, 'AppData', 'Roaming', 'Cursor', 'User')]);
    assert.deepEqual(sessionPlaces('claudecode', { home, platform: 'win32', env: { XDG_CONFIG_HOME: join(home, 'cfg') } }), [join(home, '.claude', 'projects')], 'no XDG folder on Windows');
    assert.deepEqual(sessionPlaces('cursor', { home: join(dir, 'nobody'), platform: 'linux', env: {} }), []);
  } finally {
    cleanup();
  }
});

test('T145 found: counts per tool, places shown with ~, stray files and Codex history left alone', () => {
  const { find, cleanup } = homeFixture();
  try {
    const found = findSessions(find);
    assert.deepEqual(found.map((f) => [f.kind, f.name, f.sessions]), [['claudecode', 'Claude Code', 1], ['codex', 'Codex', 2], ['cursor', 'Cursor', 3]]);
    assert.deepEqual(found[0].where, [`~${sep}${join('.claude', 'projects')}`]);
    for (const f of found) for (const w of f.where) assert.ok(w.startsWith('~'), w);
    assert.ok(found[0].bytes > 0 && found[0].newest);
  } finally {
    cleanup();
  }
});

test('T145 read: Claude Code, Codex (both layouts) and Cursor sessions as coding chats with their projects; files unchanged', () => {
  const { home, find, cleanup } = homeFixture();
  try {
    const before = snapshot(home);
    const cc = readFound('claudecode', NOW, find);
    assert.equal(cc.parsed.source, 'claudecode');
    assert.equal(cc.parsed.conversations.length, 1, 'the cut-off last line is skipped; the stray copy in Documents is never read');
    assert.equal(cc.parsed.conversations[0].coding?.project, 'todo-api');
    const cx = readFound('codex', NOW, find);
    assert.equal(cx.parsed.conversations.length, 2);
    assert.deepEqual(cx.parsed.conversations.map((c) => c.coding?.project).sort(), [null, 'weather-cli']);
    const cu = readFound('cursor', NOW, find);
    assert.equal(cu.parsed.source, 'cursor');
    const byId = new Map(cu.parsed.conversations.map((c) => [c.sourceId, c]));
    assert.deepEqual([...byId.keys()].sort(), [`cursor:${CURSOR_COMPOSER}`, 'cursor:c0c0c0c0-5555-4000-8000-000000000005', 'cursor-chat:tab-1'].sort());
    const main = byId.get(`cursor:${CURSOR_COMPOSER}`)!;
    assert.equal(main.title, 'Dark mode toggle');
    assert.equal(main.coding?.project, 'my site');
    assert.deepEqual(main.messages.map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
    assert.match(main.messages[1].text, /^Added the toggle; it remembers the choice\.\n\nSteps \(2\): read_file: src\/Header\.tsx · edit_file: src\/Header\.tsx$/);
    assert.equal(main.messages[0].createdAt, '2026-11-22T14:00:01.000Z');
    assert.equal(byId.get('cursor-chat:tab-1')!.title, 'Regex help');
    assert.equal(cu.parsed.skipped.emptyConversations, 1);
    assert.ok(cu.parsed.skipped.hidden >= 1 && cu.parsed.skipped.images === 1);
    assert.deepEqual(snapshot(home), before, 'nothing in the tools\' folders was changed');
  } finally {
    cleanup();
  }
});

test('T145 read: newest files first up to the size limit; the rest counted as left out', () => {
  const { home, find, cleanup } = homeFixture();
  try {
    const old = join(home, '.codex', 'sessions', 'rollout-2025-05-01-0188bb00-3333-4000-8000-000000000003.jsonl');
    utimesSync(old, new Date('2025-05-01T12:00:00Z'), new Date('2025-05-01T12:00:00Z'));
    const newest = join(home, '.codex', 'sessions', '2026', '11', '21', 'rollout-2026-11-21T08-00-00-0199aa00-2222-7c3d-8e4f-000000000002.jsonl');
    const one = readFound('codex', NOW, { ...find, maxBytes: statSync(newest).size });
    assert.equal(one.parsed.conversations.length, 1);
    assert.equal(one.filesLeft, 1);
    assert.equal(one.parsed.conversations[0].coding?.project, 'weather-cli', 'the newest one');
    assert.throws(() => readFound('codex', NOW, { ...find, maxBytes: 10 }), /No Codex sessions/);
  } finally {
    cleanup();
  }
});

test('T145 Cursor: a user folder with no chats reads as none; a damaged store does not throw', () => {
  const { dir, cleanup } = tempDir();
  try {
    assert.equal(readCursor(join(dir, 'missing'), NOW).conversations.length, 0);
    mkdirSync(join(dir, 'Bad', 'globalStorage'), { recursive: true });
    writeFileSync(join(dir, 'Bad', 'globalStorage', 'state.vscdb'), 'not a database');
    assert.equal(readCursor(join(dir, 'Bad'), NOW).conversations.length, 0);
  } finally {
    cleanup();
  }
});

function setup(t: { after: (fn: () => void | Promise<void>) => void }, find: FindOpts) {
  const { dir, cleanup } = tempDir();
  const clock = { now: NOW };
  const app = makeApp(dir, clock);
  app.settings.update({ ownerName: 'Alex', disclosureAcceptedAt: NOW.toISOString() });
  app.historyImport = new HistoryImporter(() => app, { find });
  const auth = new OwnerAuth(dir, () => clock.now);
  const token = auth.newToken!;
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
  t.after(async () => {
    app.historyImport?.stop();
    await new Promise<void>((r) => server.close(() => r()));
    app.store.close();
    cleanup();
  });
  const ready = new Promise<string>((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
  const call = async (path: string, method = 'GET', body?: unknown) =>
    fetch(`${await ready}/api${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { app, call };
}

test('T145 routes: off until turned on (nothing read), then found, previewed and brought in as coding chats', async (t) => {
  const h = homeFixture();
  t.after(h.cleanup);
  const { app, call } = setup(t, h.find);
  // A new install and an existing one alike: off, and nothing is looked for.
  assert.equal(app.settings.get().historyFind, undefined);
  assert.deepEqual(await (await call('/history-import/found')).json(), { on: false, found: [] });
  const refused = await call('/history-import/found/claudecode/preview', 'POST', {});
  assert.equal(refused.status, 403);
  // Turned on: found, by tool.
  const on = await (await call('/history-import/found', 'PUT', { on: true })).json();
  assert.equal(on.on, true);
  assert.deepEqual(on.found.map((f: { kind: string }) => f.kind), ['claudecode', 'codex', 'cursor']);
  assert.ok(!JSON.stringify(on).includes(h.home), 'no full path goes to the page');
  assert.equal(app.settings.get().historyFind?.sessions, true);
  // The page names a tool, never a path.
  assert.equal((await call('/history-import/found/..%2F..%2Fetc/preview', 'POST', {})).status, 404);
  for (const [kind, channel, count] of [['claudecode', 'import-claudecode', 1], ['codex', 'import-codex', 2], ['cursor', 'import-cursor', 3]] as const) {
    const pv = await (await call(`/history-import/found/${kind}/preview`, 'POST', {})).json();
    assert.equal(pv.conversations, count, kind);
    const st = await (await call('/history-import/run', 'POST', { id: pv.id, options: { learn: false } })).json();
    assert.equal(st.imported, count, kind);
    const convs = app.store.listConversations().filter((c) => c.channel === channel);
    assert.equal(convs.length, count);
    assert.ok(convs.every((c) => c.mode === 'coding' && c.archivedAt === null));
    // Again: only new sessions would come in.
    assert.equal((await (await call(`/history-import/found/${kind}/preview`, 'POST', {})).json()).already, count);
  }
  const cursorChat = app.store.listConversations().find((c) => c.channel === 'import-cursor' && c.title === 'Dark mode toggle')!;
  assert.equal(app.planner!.projects().find((p) => p.id === cursorChat.projectId)?.name, 'my site');
  assert.ok(!JSON.stringify(app.store.messages(cursorChat.id)).includes('ghp_zzzz'), 'keys in a session are scrubbed');
  // Turned off again: nothing is looked for.
  assert.deepEqual(await (await call('/history-import/found', 'PUT', { on: false })).json(), { on: false, found: [] });
});
