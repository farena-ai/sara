// T83: Suggest my next message tuned on real models (scripts/eval-next-ask.ts). What the tuning
// changed: no call at all when her reply ends without a question or an offer, room for models that
// think first, a higher confidence floor, and a prompt that names the endings where people often say
// something else (and asks for the likely other reply first).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { endsWithAsk, forgetNextAsks, NEXT_ASK, NEXT_ASK_SYSTEM, nextAskBlocked, parseNextAsk, suggestNextAsk } from '../src/next-ask.ts';
import type { Conversation } from '../src/store.ts';
import { makeApp, tempDir, text, type TestApp } from './helpers.ts';

const LOCAL = { id: 'home', label: 'Home', kind: 'openai-compatible' as const, baseUrl: 'http://127.0.0.1:11434/v1', local: true };

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-11-29T12:00:00Z') });
  app.settings.update({ providers: [LOCAL], defaultProviderId: LOCAL.id, defaultModel: 'coder', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-01T00:00:00Z' });
  forgetNextAsks();
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return app;
}

function chat(app: TestApp, her: string): Conversation {
  const conv = app.store.createConversation({ title: 'c', mode: 'coding' });
  app.store.addMessage(conv.id, 'user', 'update the settings pages to the new layout');
  app.store.addMessage(conv.id, 'assistant', her);
  return conv;
}

test('T83: her reply must end with a question or an offer', () => {
  assert.equal(endsWithAsk('Tests pass. Want me to commit?'), true);
  assert.equal(endsWithAsk('I can also add a CHANGELOG line if you want.'), true);
  assert.equal(endsWithAsk('Let me know if you want me to run the type check'), true);
  assert.equal(endsWithAsk('¿Quieres que lo suba ahora?'), true);
  assert.equal(endsWithAsk('Done, all five pages use the new layout and the tests pass.'), false);
  assert.equal(endsWithAsk('That means port 3000 is taken. Stop that process or use another port.'), false);
  // A question early in a long answer does not count: only the end, where the next step is.
  assert.equal(endsWithAsk(`Why does this fail? Because the clock moves. ${'More detail here. '.repeat(30)}`), false);
});

test('T83: a finished answer makes no model call', async (t) => {
  const app = setup(t);
  const conv = chat(app, 'Done, all five pages use the new layout and the tests pass.');
  assert.equal(nextAskBlocked({ mode: 'projects', paid: false }, conv, app.store.messages(conv.id)), 'no-offer');
  const r = await suggestNextAsk(app, conv);
  assert.deepEqual([r.text, (r as { why: string }).why], [null, 'no-offer']);
  assert.equal(app.requests.length, 0);
});

test('T83: the call leaves room for a model that thinks first, and the floor is the measured one', async (t) => {
  const app = setup(t);
  const conv = chat(app, 'All five pages are done and the tests pass. Want me to commit this?');
  app.script.push(text(JSON.stringify({ other: 'let me look first', next: 'yes, commit it', confidence: 0.9 })));
  const r = await suggestNextAsk(app, conv);
  assert.equal(r.text, 'yes, commit it', 'the "other" field is read past');
  assert.ok((app.requests[0].maxTokens ?? 0) >= 600, 'room to think before the short answer');
  assert.match(NEXT_ASK_SYSTEM, /"other"/);
  // Just under the floor: nothing.
  assert.equal(parseNextAsk(JSON.stringify({ next: 'yes, commit it', confidence: NEXT_ASK.minConfidence - 0.05 })), null);
  assert.equal(parseNextAsk(JSON.stringify({ next: 'yes, commit it', confidence: NEXT_ASK.minConfidence })), 'yes, commit it');
  assert.ok(NEXT_ASK.minConfidence >= 0.85);
});
