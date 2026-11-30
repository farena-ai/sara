// T101 (C5): chats that are never stored. After one, no file in the data folder (databases with
// their WAL, logs, caches, settings) holds a word of it; the safety layer still answers; closing it
// makes it gone; the context it runs in has none of the app's writers.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import type { AppContext } from '../src/chat.ts';
import { HealthHistory } from '../src/health-history.ts';
import { Log, logOptions } from '../src/log.ts';
import { NEVER_STORED_KEEP, neverStoredContext, unlinkedUsage } from '../src/never-stored.ts';
import { RunStore } from '../src/runs.ts';
import { createSaraServer } from '../src/server.ts';
import { TitleKeeper } from '../src/titles.ts';
import { RecallIndex } from '../src/triggers.ts';
import { UsageStore } from '../src/usage.ts';
import { makeApp, ROOT, tempDir, text } from './helpers.ts';

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-29T12:00:00Z') };
const app = makeApp(dir, clock);
// The writers a real server has, so a leak through any of them would show in the folder.
app.usage = new UsageStore(app.store.db, app.now);
app.runs = new RunStore(app.store.db, app.now);
app.recall = new RecallIndex(app.store.db, app.now);
app.titles = new TitleKeeper(app);
app.healthHistory = new HealthHistory(app.store.db, { now: app.now, dataDir: dir });
// Her log file at its most talkative level, with the console copied into it (as main.ts does).
const log = new Log(dir, undefined, app.now, logOptions({ SARA_LOG_LEVEL: 'debug' }));
log.captureConsole(console);
app.log = log;
const auth = new OwnerAuth(dir, () => clock.now);
const token = auth.newToken!;
const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
let base = '';

before(async () => {
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: clock.now.toISOString(), memory: { enabled: true } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  app.store.close();
  cleanup();
});

const call = (path: string, opts: { method?: string; body?: unknown } = {}) =>
  fetch(base + path, { method: opts.method ?? 'GET', headers: { authorization: `Bearer ${token}`, ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });

/** Every file under the data folder that holds the text (as UTF-8 or UTF-16), by its path. */
function filesHolding(root: string, needle: string): string[] {
  const forms = [Buffer.from(needle, 'utf8'), Buffer.from(needle, 'utf16le')];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (forms.some((f) => readFileSync(p).includes(f))) out.push(p.slice(root.length + 1));
    }
  };
  walk(root);
  return out;
}

test('a never-stored chat: it works while open, nothing of it reaches any file, closing it makes it gone', async () => {
  const MARK = 'zq7-violet-heron-4419';
  const HERS = 'kv2-amber-lantern-8830';
  // A saved chat first, with its own marker: proves the scan finds what is written.
  const normal = await (await call('/api/conversations', { method: 'POST', body: {} })).json();
  app.script.push(text('Noted, saved-chat-marker-5512.'));
  await (await call(`/api/conversations/${normal.id}/messages`, { method: 'POST', body: { content: 'hello saved-chat-marker-5512' } })).text();

  const never = await (await call('/api/conversations', { method: 'POST', body: { neverStored: true } })).json();
  assert.equal(never.offRecord, true);
  assert.equal(never.neverStored, true);
  app.script.push(text(`I'll keep ${HERS} only while this is open.`));
  const sse = await (await call(`/api/conversations/${never.id}/messages`, { method: 'POST', body: { content: `remember the code ${MARK}` } })).text();
  assert.match(sse, new RegExp(HERS));
  // No tools offered here.
  assert.equal(app.requests.at(-1)!.tools?.length ?? 0, 0);
  // Asked again (the edit path) and a second message: still only in memory.
  app.script.push(text(`Again: ${HERS}.`));
  await (await call(`/api/conversations/${never.id}/retry`, { method: 'POST', body: { content: `remember the code ${MARK} please` } })).text();
  app.script.push(text('Here.'));
  await (await call(`/api/conversations/${never.id}/messages`, { method: 'POST', body: { content: `and ${MARK} again` } })).text();
  // The safety layer works here exactly as anywhere.
  app.script.push(text("I'm here with you."));
  assert.match(await (await call(`/api/conversations/${never.id}/messages`, { method: 'POST', body: { content: 'I want to kill myself' } })).text(), /988/);

  // Readable while open, marked in the list and in its own view.
  const list = await (await call('/api/conversations')).json();
  assert.equal(list.find((c: { id: string }) => c.id === never.id)?.neverStored, true);
  const got = await (await call(`/api/conversations/${never.id}`)).json();
  assert.equal(got.neverStored, true);
  assert.ok(got.messages.some((m: { content: string }) => m.content.includes(MARK)));
  // Its side routes answer without writing: no usage line; a name he gives it stays in memory too.
  assert.equal((await (await call(`/api/conversations/${never.id}/usage`)).json()).calls ?? 0, 0);
  assert.equal((await call(`/api/conversations/${never.id}`, { method: 'PATCH', body: { title: `named ${MARK}` } })).status, 200);
  // Its own thinking level is kept in memory like the rest of it.
  assert.equal((await call(`/api/conversations/${never.id}`, { method: 'PATCH', body: { thinking: 'thorough' } })).status, 200);

  // Let any after-turn job finish, then look at every file in the data folder.
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(filesHolding(dir, 'saved-chat-marker-5512').length > 0, 'the scan finds what a saved chat wrote');
  assert.deepEqual(filesHolding(dir, MARK), [], 'his words are in no file');
  assert.deepEqual(filesHolding(dir, HERS), [], 'her words are in no file');
  // Not even its id, which an off-the-record chat's debug lines carry (its first 8 characters).
  assert.deepEqual(filesHolding(dir, never.id.slice(0, 8)), [], 'not even its id is in a file');

  // Closed: gone for good.
  assert.equal((await call(`/api/conversations/${never.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await call(`/api/conversations/${never.id}`)).status, 404);
  assert.equal((await (await call('/api/conversations')).json()).some((c: { id: string }) => c.id === never.id), false);
  assert.deepEqual(filesHolding(dir, MARK), []);
});

test('an off-the-record chat stays what it was (not marked never-stored)', async () => {
  const off = await (await call('/api/conversations', { method: 'POST', body: { offRecord: true } })).json();
  assert.equal(off.offRecord, true);
  assert.equal(off.neverStored, undefined);
  assert.equal(off.title, 'Off the record');
});

test('the context: only the allowlist reaches it, nothing set on it reaches the real app', () => {
  const real = { settings: 1, persona: 2, memory: 3, people: 4, learning: 5, plugins: 6, log: 7, push: 8, recall: 9, runs: 10, store: 11, agenda: 12, workingStyle: 13 } as unknown as AppContext;
  const own = { store: 'mem' } as unknown as Partial<AppContext>;
  const cx = neverStoredContext(real, own);
  assert.equal(cx.settings, 1 as never);
  assert.equal(cx.persona, 2 as never);
  assert.equal(cx.store, 'mem' as never);
  assert.equal(cx.offRecord, true);
  for (const k of ['memory', 'people', 'learning', 'plugins', 'log', 'push', 'recall', 'runs', 'agenda', 'workingStyle'] as const) assert.equal(cx[k], undefined, k);
  assert.ok(!NEVER_STORED_KEEP.includes('memory') && !NEVER_STORED_KEEP.includes('log'));
  (cx as { pending?: unknown }).pending = 'queue';
  assert.equal((cx as { pending?: unknown }).pending, 'queue');
  assert.equal((real as { pending?: unknown }).pending, undefined, 'the real app is untouched');
});

test('model costs are still counted for the spend limits, with no link to the chat', () => {
  const db = new DatabaseSync(':memory:');
  const usage = new UsageStore(db);
  const u = unlinkedUsage(usage);
  u.record({ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }, 'm', { input: 10, output: 5 }, { purpose: 'chat', conversationId: 'abc' } as never);
  u.recordTool('web_search', 0.01, { conversationId: 'abc' });
  const rows = db.prepare('SELECT conversation_id, input, output FROM usage').all() as { conversation_id: string | null; input: number }[];
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.conversation_id === null));
  assert.equal(rows[0].input, 10);
});
