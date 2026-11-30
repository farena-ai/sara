// T117 (G13): Export this chat (Markdown and JSON, with steps and outputs, secrets scrubbed; never for
// never-stored chats), the JSON brought back with the same messages and steps, and Claude Code and
// Codex session files moving in as coding chats in a project.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { buildChatExport, chatMarkdown, exportRefusal, importChatExport, readChatExport } from '../src/chat-export.ts';
import { readExport } from '../src/history-import/index.ts';
import { projectOf } from '../src/history-import/sessions.ts';
import { exportFileName } from '../src/routes/chat-export.ts';
import { createSaraServer } from '../src/server.ts';
import { makeZip } from './history-fixtures.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';
import { CC_SESSION, claudeCodeSession, CODEX_SESSION, codexOldSession, codexSession } from './t117-session-fixtures.ts';

const NOW = new Date('2026-11-30T12:00:00Z');
const KEY = `sk-proj-${'k'.repeat(30)}`;

function setup(t: { after: (fn: () => void | Promise<void>) => void }) {
  const { dir, cleanup } = tempDir();
  const clock = { now: NOW };
  const app = makeApp(dir, clock);
  app.settings.update({ ownerName: 'Alex', disclosureAcceptedAt: NOW.toISOString() });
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
  const call = async (path: string, method = 'GET', body?: unknown, raw?: Buffer) =>
    fetch(`${await ready}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(raw ? { 'content-type': 'application/octet-stream' } : body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: raw ? new Uint8Array(raw) : body !== undefined ? JSON.stringify(body) : undefined,
    });
  return { app, call };
}

/** A coding chat with two steps (one of them with a key in its output), in a project. */
function codingChat(app: ReturnType<typeof makeApp>) {
  const project = app.planner!.projectId('todo-api')!;
  const c = app.store.createConversation({ title: 'Fix the date test', mode: 'coding', projectId: project });
  app.store.addMessage(c.id, 'user', 'The date test fails. Fix it.');
  app.store.addMessage(c.id, 'assistant', 'Running the tests first.', { toolCalls: [{ id: 'call_a', name: 'run_command', arguments: { command: 'npm test' } }] });
  app.store.addMessage(c.id, 'tool', `FAIL date.test.ts (env had OPENAI_API_KEY=${KEY})`, { toolCallId: 'call_a', name: 'run_command', args: { command: 'npm test' }, status: 'error', ms: 812 });
  app.store.addMessage(c.id, 'assistant', '', { toolCalls: [{ id: 'call_b', name: 'edit_file', arguments: { path: 'src/date.ts', old: 'getDate()', new: 'getUTCDate()' } }] });
  app.store.addMessage(c.id, 'tool', 'Edited src/date.ts (1 change).', { toolCallId: 'call_b', name: 'edit_file', status: 'ok', ms: 4 });
  app.store.addMessage(c.id, 'notice', 'tools:2 steps');
  app.store.addMessage(c.id, 'assistant', 'Fixed: it reads UTC now, and the tests pass. Here is ```code``` in a reply.');
  return c;
}

test('T117 export: Markdown and JSON carry the messages, the steps and their outputs; secrets scrubbed; notices left out', async (t) => {
  const { app, call } = setup(t);
  const c = codingChat(app);
  const r = await call(`/conversations/${c.id}/export?format=json`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type') ?? '', /application\/json/);
  assert.match(r.headers.get('content-disposition') ?? '', /attachment; filename="fix-the-date-test-2026-11-30\.json"/);
  const text = await r.text();
  assert.ok(!text.includes(KEY), 'the key is scrubbed');
  const e = JSON.parse(text);
  assert.equal(e.format, 'sara-chat');
  assert.equal(e.chat.mode, 'coding');
  assert.equal(e.chat.project, 'todo-api');
  assert.ok(e.scrubbed >= 1);
  assert.deepEqual(e.messages.map((m: { role: string }) => m.role), ['user', 'assistant', 'tool', 'assistant', 'tool', 'assistant']);
  assert.deepEqual(e.messages[1].toolCalls, [{ id: 'call_a', name: 'run_command', arguments: { command: 'npm test' } }]);
  assert.deepEqual(e.messages[2].tool, { callId: 'call_a', name: 'run_command', args: { command: 'npm test' }, status: 'error', ms: 812 });
  assert.match(e.messages[2].text, /FAIL date\.test\.ts .*\[REDACTED/);

  const md = await call(`/conversations/${c.id}/export?format=md`);
  assert.equal(md.status, 200);
  assert.match(md.headers.get('content-type') ?? '', /text\/markdown/);
  const body = await md.text();
  assert.ok(body.startsWith('# Fix the date test\n'));
  assert.match(body, /coding chat · project todo-api/);
  assert.match(body, /### You · /);
  assert.match(body, /Step: \*\*run_command\*\*\n\n```json\n\{\n {2}"command": "npm test"\n\}\n```/);
  assert.match(body, /Output of \*\*run_command\*\* \(error, 812 ms\):/);
  assert.match(body, /Output of \*\*edit_file\*\* \(ok, 4 ms\):\n\n```\nEdited src\/date\.ts/);
  assert.ok(!body.includes(KEY) && !body.includes('tools:2 steps'));
  // A reply holding backticks can't close the fence early.
  assert.equal(chatMarkdown(e).includes('```code```'), true);
});

test('T117 export: never-stored chats are refused, off-the-record chats export, the demo has none', async (t) => {
  const { call } = setup(t);
  const never = await (await call('/conversations', 'POST', { neverStored: true })).json();
  const r = await call(`/conversations/${never.id}/export?format=md`);
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /Never stored chats are never exported/);
  const off = await (await call('/conversations', 'POST', { offRecord: true })).json();
  const o = await call(`/conversations/${off.id}/export?format=json`);
  assert.equal(o.status, 200);
  assert.equal((await o.json()).chat.title, 'Off the record');
  assert.equal((await call('/conversations/nope-not-here/export')).status, 404);
  assert.equal(exportRefusal({ demo: true }), 'Not in the demo.');
  assert.equal(exportRefusal({}), undefined);
});

test('T117 round trip: the JSON comes back through Bring your history with the same messages and steps', async (t) => {
  const one = setup(t);
  const c = codingChat(one.app);
  const exported = Buffer.from(await (await one.call(`/conversations/${c.id}/export?format=json`)).text());
  const before = JSON.parse(exported.toString());

  const two = setup(t);
  const pv = await (await two.call('/history-import/preview', 'POST', undefined, exported)).json();
  assert.equal(pv.source, 'sarachat');
  assert.equal(pv.conversations, 1);
  assert.equal(pv.already, 0);
  const st = await (await two.call('/history-import/run', 'POST', { id: pv.id, options: { learn: false } })).json();
  assert.equal(st.imported, 1);
  const back = two.app.store.getConversation(c.id)!;
  assert.equal(back.title, 'Fix the date test');
  assert.equal(back.mode, 'coding');
  assert.equal(back.channel, 'web');
  assert.equal(two.app.planner!.projects().find((p) => p.id === back.projectId)?.name, 'todo-api');
  // Exporting it again gives the same messages and steps.
  const again = await (await two.call(`/conversations/${c.id}/export?format=json`)).json();
  assert.deepEqual(again.messages, before.messages);
  // Her lines are her own; nothing in it counts as something the owner just said.
  const msgs = two.app.store.messages(c.id);
  assert.ok(msgs.every((m) => m.meta?.importedFrom === 'sara-chat' && m.meta?.herPast === true));
  // The same file twice adds nothing.
  const pv2 = await (await two.call('/history-import/preview', 'POST', undefined, exported)).json();
  assert.equal(pv2.already, 1);
  const st2 = await (await two.call('/history-import/run', 'POST', { id: pv2.id, options: { learn: false } })).json();
  assert.equal(st2.imported, 0);
  assert.equal(two.app.store.messages(c.id).length, msgs.length);
});

test('T117 chat export file: checked on the way in (newer versions, no id, private kept private)', () => {
  const { dir, cleanup } = tempDir();
  try {
    const app = makeApp(dir, { now: NOW });
    const c = app.store.createConversation({ title: 'Private one', private: true });
    app.store.addMessage(c.id, 'user', 'hello');
    const e = buildChatExport(c, app.store.messages(c.id), { redactor: app.redactor, companion: 'Sara', now: NOW });
    assert.throws(() => readChatExport({ ...e, version: 99 }, NOW), /newer/);
    assert.throws(() => readChatExport({ ...e, chat: { ...e.chat, id: '' } }, NOW), /no chat id/);
    assert.throws(() => readChatExport({ format: 'other' }, NOW), /Not a Noetrel chat export/);
    const { chat: _c, ...noChatPrivate } = e;
    assert.equal(readChatExport({ ...noChatPrivate, chat: { ...e.chat, private: undefined } }, NOW).chat.private, true, 'only an explicit false is not private');
    app.store.deleteConversation(c.id);
    const r = importChatExport(app, readChatExport(e, NOW));
    assert.equal(r.already, false);
    assert.equal(app.store.getConversation(c.id)!.private, true);
    assert.equal(exportFileName('Grüße / plans: 2027!', '2026-11-30', 'md'), 'grue-plans-2027-2026-11-30.md');
    assert.equal(exportFileName('???', '2026-11-30', 'json'), 'chat-2026-11-30.json');
    app.store.close();
  } finally {
    cleanup();
  }
});

test('T117 Claude Code session: one reply per turn with its steps; thinking, results, sub-agents, commands left out', () => {
  const p = readExport(Buffer.from(claudeCodeSession()), NOW);
  assert.equal(p.source, 'claudecode');
  assert.equal(p.conversations.length, 1);
  const c = p.conversations[0];
  assert.equal(c.sourceId, CC_SESSION);
  assert.equal(c.title, 'Fix the failing date test');
  assert.deepEqual(c.coding, { project: 'todo-api' });
  assert.deepEqual(c.messages.map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
  assert.match(c.messages[0].text, /^The date test fails on CI\./);
  assert.equal(c.messages[1].text, "I'll run the tests first.\n\nFixed: the test used local time. It reads UTC now and passes.\n\nSteps (2): Bash: npm test -- date · Edit: /home/dev/projects/todo-api/src/date.ts");
  assert.equal(c.messages[1].createdAt, '2026-11-20T10:00:04.000Z');
  assert.equal(c.messages[3].text, 'Any time.');
  assert.ok(!JSON.stringify(c).includes('Sub-agent') && !JSON.stringify(c).includes('/clear'));
  assert.deepEqual({ tool: p.skipped.tool, hidden: p.skipped.hidden, system: p.skipped.system }, { tool: 2, hidden: 2, system: 2 });
});

test('T117 Codex session: context lines and event copies left out, shell and patch steps named, both layouts read', () => {
  const p = readExport(Buffer.from(codexSession()), NOW);
  assert.equal(p.source, 'codex');
  const [c] = p.conversations;
  assert.equal(c.sourceId, CODEX_SESSION);
  assert.deepEqual(c.coding, { project: 'weather-cli' });
  assert.equal(c.title, 'Add a --metric flag to the CLI.');
  assert.deepEqual(c.messages.map((m) => [m.role, m.text]), [
    ['user', 'Add a --metric flag to the CLI.'],
    ['assistant', 'Added --metric: it switches the units to metric.\n\nSteps (2): shell: grep -n parseArgs src/cli.ts · apply_patch: src/cli.ts'],
  ]);
  assert.deepEqual({ tool: p.skipped.tool, hidden: p.skipped.hidden, system: p.skipped.system }, { tool: 2, hidden: 1, system: 1 });
  const old = readExport(Buffer.from(codexOldSession()), NOW);
  assert.equal(old.source, 'codex');
  assert.equal(old.conversations[0].sourceId, '0188bb00-3333-4000-8000-000000000003');
  assert.equal(old.conversations[0].messages[1].text, 'Renamed.\n\nSteps (1): shell: sed -i s/foo/bar/ x.ts');
  // A zip of session files reads too (each file one session).
  const z = readExport(makeZip({ 'sessions/2026/11/21/rollout-a.jsonl': codexSession(), 'sessions/2025/05/01/rollout-b.jsonl': codexOldSession() }), NOW);
  assert.equal(z.conversations.length, 2);
  assert.equal(projectOf('C:\\'), null);
  assert.equal(projectOf('/'), null);
  assert.throws(() => readExport(Buffer.from('{"a":1}\n{"b":2}\n'), NOW), /Claude Code or Codex session/);
});

test('T117 move in: the fixture sessions become coding chats in their projects, scrubbed, marked as from Claude Code and Codex', async (t) => {
  const { app, call } = setup(t);
  for (const [file, name, project] of [[claudeCodeSession(), 'Claude Code', 'todo-api'], [codexSession(), 'Codex', 'weather-cli']] as const) {
    const pv = await (await call('/history-import/preview', 'POST', undefined, Buffer.from(file))).json();
    assert.equal(pv.name, name);
    assert.equal(pv.conversations, 1);
    const st = await (await call('/history-import/run', 'POST', { id: pv.id, options: { learn: false } })).json();
    assert.equal(st.imported, 1);
    const conv = app.store.listConversations().find((c) => c.channel === (name === 'Codex' ? 'import-codex' : 'import-claudecode'))!;
    assert.equal(conv.mode, 'coding');
    assert.equal(conv.archivedAt, null, 'shows in its project');
    assert.equal(app.planner!.projects().find((p) => p.id === conv.projectId)?.name, project);
    const msgs = app.store.messages(conv.id);
    assert.ok(msgs.every((m) => typeof m.meta?.importedFrom === 'string' && !m.meta?.herPast));
    assert.ok(!JSON.stringify(msgs).includes('sk-ant-api03-'), 'keys in a session are scrubbed');
    // Again: already here.
    const pv2 = await (await call('/history-import/preview', 'POST', undefined, Buffer.from(file))).json();
    assert.equal(pv2.already, 1);
  }
  const st = await (await call('/history-import')).json();
  assert.deepEqual(st.onServer.bySource, { 'Claude Code': 1, Codex: 1 });
});
