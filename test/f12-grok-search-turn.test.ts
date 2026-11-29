// F12: "Let Grok search the web itself" in a real turn (src/chat.ts grokSelfSearch / streamModelStep,
// src/grok-search.ts, src/taint.ts, src/look-first.ts). The Grok subscription is a fake provider of
// kind grok-cli here: it reports its own search the way src/providers/cli-agent.ts passes it on.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { SELF_SEARCH_NOTE } from '../src/look-first.ts';
import type { ChatRequest, Provider, ProviderConfig, StreamEvent } from '../src/providers/types.ts';
import { createSaraServer } from '../src/server.ts';
import { carriedTaint } from '../src/taint.ts';
import { makeApp, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const HIT: StreamEvent = { type: 'self_search', query: 'newest Node.js release', sources: [{ url: 'https://news.example.org/node-25', title: 'Node.js 25 released' }] };

function setup(t: { after: (fn: () => void) => void }, reply: (req: ChatRequest) => StreamEvent[], o: { local?: boolean } = {}) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-11-29T12:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const seen: ChatRequest[] = [];
  app.providerFactory = (config: ProviderConfig): Provider => ({
    config,
    listModels: async () => ['grok-4.6'],
    async *stream(req: ChatRequest) {
      seen.push(req);
      yield* reply(req);
    },
  });
  app.settings.update({ providers: [{ id: 'grok-sub', label: 'Grok', kind: 'grok-cli', baseUrl: '', ...(o.local ? { local: true } : {}) }], defaultProviderId: 'grok-sub', defaultModel: 'grok-4.6', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-01T00:00:00Z' });
  return { app, dir, seen };
}
const turn = async (app: TestApp, id: string, msg: string) => {
  const evs: ChatEvent[] = [];
  for await (const ev of runTurn(app, id, msg)) evs.push(ev);
  return evs;
};
const said = (evs: ChatEvent[]) => evs.filter((e) => e.type === 'token').map((e) => (e as { text: string }).text).join('');
const isPlanner = (req: ChatRequest) => req.messages.some((m) => m.role === 'system' && m.content.includes('You decide what an assistant must check'));

test('F12: off by default; on, Grok may search, the owner sees it, the reply names a source and the hold carries on', async (t) => {
  // Grok searches only when it may (the real CLI then has no search tool at all).
  const { app, seen } = setup(t, (req) => [...(req.selfSearch ? [HIT] : []), ...text('Node.js 25 came out this week.')]);
  const conv = app.store.createConversation({ title: 'x' });
  await turn(app, conv.id, 'Hello there, how is it going today');
  assert.equal(seen.at(-1)!.selfSearch, undefined, 'off by default');
  assert.equal(carriedTaint(app.store.messages(conv.id)), false, 'no search, no hold');

  app.settings.update({ grokWebSearch: true });
  const evs = await turn(app, conv.id, 'What is the newest version of Node.js?');
  assert.equal(seen.at(-1)!.selfSearch, true);
  const notice = evs.find((e) => e.type === 'notice' && e.kind === 'lookup') as { text: string } | undefined;
  assert.equal(notice?.text, 'Grok searched the web: newest Node.js release');
  assert.equal(said(evs), 'Node.js 25 came out this week.\n\nSources: Node.js 25 released (https://news.example.org/node-25)', 'a reply that named no source gets one');
  const stored = app.store.messages(conv.id);
  assert.ok(stored.some((m) => m.role === 'notice' && m.meta?.selfSearch === true), 'the search is kept with the chat');
  assert.match(stored.filter((m) => m.role === 'assistant').at(-1)!.content, /Sources: Node\.js 25 released/);
  // The hold (src/taint.ts) outlives the turn: his next messages still count as near outside words.
  assert.equal(carriedTaint(stored), true);
});

test('F12: a reply that already names its source is left as it is', async (t) => {
  const { app } = setup(t, () => [HIT, ...text('Node.js 25 is out, says news.example.org.')]);
  app.settings.update({ grokWebSearch: true });
  const conv = app.store.createConversation({ title: 'x' });
  const evs = await turn(app, conv.id, 'What is the newest version of Node.js?');
  assert.equal(said(evs), 'Node.js 25 is out, says news.example.org.');
});

test('F12: never in a private chat', async (t) => {
  const { app, seen } = setup(t, () => text('Fine.'), { local: true });
  app.settings.update({ grokWebSearch: true });
  const conv = app.store.createConversation({ title: 'x', private: true });
  await turn(app, conv.id, 'What is the newest version of Node.js?');
  assert.ok(seen.length, 'the turn ran');
  assert.equal(seen.at(-1)!.selfSearch, undefined);
});

test('F12: "Look it up first" leaves the web to Grok and tells her to search and name sources', async (t) => {
  const { app, seen } = setup(t, (req) => (isPlanner(req) ? text('WEB: newest Node.js version') : [HIT, ...text('Node.js 25 (news.example.org).')]));
  app.lookFirst = true;
  app.settings.update({ grokWebSearch: true });
  const conv = app.store.createConversation({ title: 'x' });
  await turn(app, conv.id, 'What is the newest version of Node.js?');
  const answer = seen.filter((r) => !isPlanner(r)).at(-1)!;
  assert.ok(answer.messages.some((m) => m.content.includes(SELF_SEARCH_NOTE)), 'the look tells her to search herself');
  assert.ok(!answer.messages.some((m) => /cannot search the web here/.test(m.content)), 'not the "you cannot search" rule');
  // Off: the old rule (no search set up for Sara).
  app.settings.update({ grokWebSearch: false });
  await turn(app, conv.id, 'What is the newest version of Python?');
  assert.ok(seen.filter((r) => !isPlanner(r)).at(-1)!.messages.some((m) => /cannot search the web here/.test(m.content)));
});

test('F12: the settings route gives and takes "Let Grok search the web itself"', async (t) => {
  const { app, dir } = setup(t, () => text('ok'));
  const auth = new OwnerAuth(dir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), info: { version: '3.52.0', revision: null, startedAt: new Date().toISOString() } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, body?: unknown) => {
    const res = await fetch(`${base}/api/settings`, { method, headers: { authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  assert.equal((await call('GET')).json.grokWebSearch, false);
  await call('PUT', { grokWebSearch: true });
  assert.equal((await call('GET')).json.grokWebSearch, true);
  assert.equal(app.settings.get().grokWebSearch, true);
  assert.equal((await call('PUT', { grokWebSearch: 'yes' })).status, 400);
  await call('PUT', { grokWebSearch: false });
  assert.equal((await call('GET')).json.grokWebSearch, false);
});
