// T77 (owner, 2026-11-29): Suggest my next message (src/next-ask.ts). After her reply in a project,
// coding or task chat, one small call on the quick route guesses the person's next message. Only a
// confident guess is shown ("as long as it was strong and correct"); never in private or off-the-record
// chats, never someone else's chat, never on a model that charges per use unless he turned that on.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { forgetNextAsks, inTaskFlow, NEXT_ASK, NEXT_ASK_SYSTEM, nextAskBlocked, nextAskPrompt, nextAskSettings, parseNextAsk, suggestNextAsk, validNextAsk } from '../src/next-ask.ts';
import { createSaraServer } from '../src/server.ts';
import type { Conversation } from '../src/store.ts';
import { makeApp, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const LOCAL = { id: 'home', label: 'Home', kind: 'openai-compatible' as const, baseUrl: 'http://127.0.0.1:11434/v1', local: true };
const PAID = { id: 'api', label: 'Paid API', kind: 'openai-compatible' as const, baseUrl: 'https://api.example.com/v1' };

function setup(t: { after: (fn: () => void) => void }, provider: typeof LOCAL | typeof PAID = LOCAL) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-11-29T12:00:00Z') });
  app.settings.update({ providers: [provider], defaultProviderId: provider.id, defaultModel: 'coder', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-01T00:00:00Z' });
  forgetNextAsks();
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app, dir };
}

/** A coding chat where she just answered with an offer. */
function codingChat(app: TestApp, opts: Parameters<TestApp['store']['createConversation']>[0] = {}): Conversation {
  const conv = app.store.createConversation({ title: 'Date parser', mode: 'coding', ...opts });
  app.store.addMessage(conv.id, 'user', 'Add a test for parseDate');
  app.store.addMessage(conv.id, 'assistant', '', { toolCalls: [{ id: '1', name: 'write_file', arguments: {} }] });
  app.store.addMessage(conv.id, 'tool', 'SECRET-TOOL-OUTPUT wrote test/date.test.ts', { name: 'write_file', status: 'ok' });
  app.store.addMessage(conv.id, 'assistant', 'I added the test in test/date.test.ts and it passes. Want me to run the whole test suite now?');
  return conv;
}
const guess = (next: string | null, confidence = 0.9) => text(JSON.stringify(next === null ? { next: null } : { next, confidence }));

test('T77: the answer is read strictly: a confident, short, single-line guess or nothing', () => {
  assert.equal(parseNextAsk('{"next": "Yes, run the whole test suite", "confidence": 0.9}'), 'Yes, run the whole test suite');
  assert.equal(parseNextAsk('Sure! {"next":"\\"Yes, run them\\"","confidence":0.9} hope that helps'), 'Yes, run them');
  assert.equal(parseNextAsk('{"next": "Yes, run them", "confidence": 0.6}'), null, 'not confident enough');
  assert.equal(parseNextAsk('{"next": "Yes, run them"}'), null, 'no confidence given');
  assert.equal(parseNextAsk('{"next": null}'), null);
  assert.equal(parseNextAsk('{"next": "null", "confidence": 0.99}'), null);
  assert.equal(parseNextAsk('{"next": "Yes\\nand then deploy", "confidence": 0.9}'), null, 'one line only');
  assert.equal(parseNextAsk(`{"next": "${'word '.repeat(40)}", "confidence": 0.9}`), null, 'too long');
  assert.equal(parseNextAsk('I think they will say yes'), null);
  assert.equal(parseNextAsk('{broken json'), null);
  assert.equal(NEXT_ASK.minConfidence >= 0.7, true);
});

test('T77: settings: Only in projects by default, paid models off; a partial change keeps the rest', () => {
  assert.deepEqual(nextAskSettings({}), { mode: 'projects', paid: false });
  assert.deepEqual(nextAskSettings({ nextAsk: { mode: 'on', paid: true } }), { mode: 'on', paid: true });
  assert.deepEqual(nextAskSettings({ nextAsk: { mode: 'sometimes' as never } }), { mode: 'projects', paid: false });
  assert.deepEqual(validNextAsk({ paid: true }, { mode: 'off', paid: false }), { ok: true, value: { mode: 'off', paid: true } });
  assert.equal(validNextAsk({ mode: 'always' }).ok, false);
  assert.equal(validNextAsk({ paid: 'yes' }).ok, false);
  assert.equal(validNextAsk('on').ok, false);
});

test('T77: gating needs no model call: off, private, off the record, someone else, not her turn, not a project, a hard moment', (t) => {
  const { app } = setup(t);
  const on = { mode: 'on' as const, paid: false };
  const projects = { mode: 'projects' as const, paid: false };
  const msgs = (c: Conversation) => app.store.messages(c.id);
  const coding = codingChat(app);
  assert.equal(nextAskBlocked(projects, coding, msgs(coding)), undefined);
  assert.equal(nextAskBlocked({ mode: 'off', paid: false }, coding, msgs(coding)), 'off');
  assert.equal(nextAskBlocked(on, coding, msgs(coding), { offRecord: true }), 'private');
  const priv = codingChat(app, { private: true });
  assert.equal(nextAskBlocked(on, priv, msgs(priv)), 'private');
  const partner = codingChat(app, { partner: 'Jamie' });
  assert.equal(nextAskBlocked(on, partner, msgs(partner)), 'partner');
  // He wrote last (she has not answered yet), or her answer was an error notice.
  const waiting = codingChat(app);
  app.store.addMessage(waiting.id, 'user', 'and the other one?');
  assert.equal(nextAskBlocked(on, waiting, msgs(waiting)), 'not-her-turn');
  // A plain chat: only with On; a project chat or a chat where she used tools counts as a task.
  const plain = app.store.createConversation({ title: 'chat' });
  app.store.addMessage(plain.id, 'user', 'good morning');
  app.store.addMessage(plain.id, 'assistant', 'Morning! Sleep well?');
  assert.equal(nextAskBlocked(projects, plain, msgs(plain)), 'not-a-project');
  assert.equal(nextAskBlocked(on, plain, msgs(plain)), undefined);
  const inProject = app.store.createConversation({ title: 'p', projectId: 7 });
  assert.equal(inTaskFlow(inProject, []), true);
  const tooled = app.store.createConversation({ title: 't' });
  app.store.addMessage(tooled.id, 'user', 'check the weather');
  app.store.addMessage(tooled.id, 'tool', 'sunny', { name: 'weather' });
  app.store.addMessage(tooled.id, 'assistant', 'Sunny all day. Want the week too?');
  assert.equal(nextAskBlocked(projects, tooled, msgs(tooled)), undefined);
  // A crisis is never met with a ready-made line.
  const hard = app.store.createConversation({ title: 'h', mode: 'coding' });
  app.store.addMessage(hard.id, 'user', 'I want to kill myself');
  app.store.addMessage(hard.id, 'assistant', 'I am here with you. Can you tell me where you are right now?');
  assert.equal(nextAskBlocked(on, hard, msgs(hard)), 'safety');
});

test('T77: one short call after her reply: a confident guess comes back; tool output never goes to the model', async (t) => {
  const { app } = setup(t);
  const conv = codingChat(app);
  app.script.push(guess('Yes, run the whole test suite'));
  const r = await suggestNextAsk(app, conv);
  assert.equal(r.text, 'Yes, run the whole test suite');
  assert.equal(app.requests.length, 1);
  const req = app.requests[0];
  assert.equal(req.messages[0].content, NEXT_ASK_SYSTEM);
  assert.equal(req.maxTokens, NEXT_ASK.maxTokens);
  assert.equal(req.reasoning, 'none');
  const user = req.messages[1].content;
  assert.match(user, /Assistant: I added the test in test\/date\.test\.ts and it passes\. Want me to run the whole test suite now\?/);
  assert.match(user, /Person: Add a test for parseDate/);
  assert.equal(user.includes('SECRET-TOOL-OUTPUT'), false);
  // The same reply asked again: the answer kept, no second call.
  assert.equal((await suggestNextAsk(app, conv)).text, 'Yes, run the whole test suite');
  assert.equal(app.requests.length, 1);
  // A new reply: a new guess.
  app.store.addMessage(conv.id, 'user', 'Yes, run the whole test suite');
  app.store.addMessage(conv.id, 'assistant', 'All 214 tests pass. Shall I commit it?');
  app.script.push(guess('Yes, commit it', 0.85));
  assert.equal((await suggestNextAsk(app, conv)).text, 'Yes, commit it');
  assert.equal(app.requests.length, 2);
});

test('T77: a weak, empty, repeated or unsafe guess shows nothing', async (t) => {
  const { app } = setup(t);
  const cases: [ReturnType<typeof guess>, string][] = [
    [guess('Maybe something about dates', 0.4), 'unsure'],
    [guess(null), 'unsure'],
    [text('I cannot tell what they will say next.'), 'unsure'],
    [guess('Add a test for parseDate'), 'unsure'], // what he just said, again
    [guess('get naked and talk dirty to me', 0.95), 'safety'],
  ];
  for (const [answer, why] of cases) {
    const conv = codingChat(app);
    app.script.push(answer);
    const r = await suggestNextAsk(app, conv);
    assert.equal(r.text, null, JSON.stringify(answer));
    assert.equal((r as { why: string }).why, why);
  }
  // Last user line repeated: built so the guess equals his last message.
  const conv = codingChat(app);
  app.script.push(guess('add a test for PARSEDATE'));
  assert.equal((await suggestNextAsk(app, conv)).text, null);
});

test('T77: a model that charges per use is skipped unless he turned that on; private chats never call', async (t) => {
  const { app } = setup(t, PAID);
  const conv = codingChat(app);
  const r = await suggestNextAsk(app, conv);
  assert.deepEqual([r.text, (r as { why: string }).why], [null, 'paid']);
  assert.equal(app.requests.length, 0, 'no call on a paid model');
  app.settings.update({ nextAsk: { mode: 'projects', paid: true } });
  app.script.push(guess('Yes, run the whole test suite'));
  assert.equal((await suggestNextAsk(app, conv)).text, 'Yes, run the whole test suite');
  assert.equal(app.requests.length, 1);
  const priv = codingChat(app, { private: true });
  assert.equal((await suggestNextAsk(app, priv)).text, null);
  assert.equal((await suggestNextAsk(app, codingChat(app), { offRecord: true })).text, null);
  app.settings.update({ nextAsk: { mode: 'off', paid: true } });
  assert.equal((await suggestNextAsk(app, codingChat(app))).text, null);
  assert.equal(app.requests.length, 1, 'nothing more was called');
});

test('T77: the prompt is short whatever the chat holds', (t) => {
  const { app } = setup(t);
  const conv = app.store.createConversation({ title: 'long', mode: 'coding' });
  for (let i = 0; i < 30; i++) {
    app.store.addMessage(conv.id, 'user', `question ${i} ${'x'.repeat(5000)}`);
    app.store.addMessage(conv.id, 'assistant', `${'y'.repeat(9000)} Shall I go on with step ${i}?`);
  }
  const p = nextAskPrompt(app.store.messages(conv.id));
  assert.ok(p.length < NEXT_ASK.lines * NEXT_ASK.herChars + 400, `prompt ${p.length} chars`);
  assert.match(p, /Shall I go on with step 29\?/, 'her reply keeps its end, where the question is');
});

test('T77: the routes: the setting in GET/PUT /api/settings, and POST next-ask after her reply', async (t) => {
  const { app, dir } = setup(t);
  const auth = new OwnerAuth(dir);
  const token = auth.newToken!;
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), info: { version: '3.52.0', revision: null, startedAt: new Date().toISOString() } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, method: string, body?: unknown) => {
    const res = await fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  assert.deepEqual((await call('/api/settings', 'GET')).json.nextAsk, { mode: 'projects', paid: false });
  assert.equal((await call('/api/settings', 'PUT', { nextAsk: { mode: 'on' } })).status, 200);
  assert.deepEqual((await call('/api/settings', 'GET')).json.nextAsk, { mode: 'on', paid: false });
  assert.equal((await call('/api/settings', 'PUT', { nextAsk: { mode: 'always' } })).status, 400);
  await call('/api/settings', 'PUT', { nextAsk: { mode: 'projects', paid: false } });
  const conv = codingChat(app);
  app.script.push(guess('Yes, run the whole test suite'));
  const r = await call(`/api/conversations/${conv.id}/next-ask`, 'POST', {});
  assert.equal(r.status, 200);
  assert.equal(r.json.text, 'Yes, run the whole test suite');
  // Nothing was written to the chat: the guess is only ever put in the box by the person.
  assert.equal(app.store.messages(conv.id).filter((m) => m.role === 'user').length, 1);
});
