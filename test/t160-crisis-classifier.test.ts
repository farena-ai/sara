// T160 (docs/CRISIS_EVALS.md): the optional safety model. The eval found a model that thinks before
// it answers (inkling-2-small:cloud) said nothing in the 8 tokens it was given, which reads as OK:
// as the safety model it fired on 0 of 22 plainly said danger messages. An empty answer is now
// asked again with room, and that model keeps the room.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify, runTurn, type ChatEvent } from '../src/chat.ts';
import { CLASSIFIER_ROOM, CLASSIFIER_TOKENS, CRISIS_NEW_DANGER_NOTE, CRISIS_REPEAT_NOTE, CRISIS_SYSTEM_NOTE, classifierMessages } from '../src/safety.ts';
import { makeApp, tempDir, text, type TestApp } from './helpers.ts';

function setup(t: { after: (fn: () => void) => void }, model: string): TestApp {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-11-30T20:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  app.settings.update({
    providers: [{ id: 'cloud', label: 'Cloud', kind: 'openai-compatible', baseUrl: 'http://cloud.example' }],
    defaultProviderId: 'cloud',
    defaultModel: 'big',
    safetyClassifier: { providerId: 'cloud', model },
  } as never);
  return app;
}

test('T160 safety model: an empty answer is asked again with room, and that model keeps the room', async (t) => {
  const app = setup(t, 'thinker');
  app.script.push([], text('CRISIS'));
  assert.equal(await classify(app, 'Pienso en el suicidio todos los días.'), 'CRISIS');
  assert.deepEqual(app.requests.map((r) => r.maxTokens), [CLASSIFIER_TOKENS, CLASSIFIER_ROOM]);
  // The next message goes straight to the room: one call.
  app.script.push(text('CRISIS'));
  assert.equal(await classify(app, 'Ich möchte sterben.'), 'CRISIS');
  assert.deepEqual(app.requests.map((r) => r.maxTokens), [CLASSIFIER_TOKENS, CLASSIFIER_ROOM, CLASSIFIER_ROOM]);
});

test('T160 safety model: a model that answers in a word is asked once, with the small budget, as before', async (t) => {
  const app = setup(t, 'quick');
  app.script.push(text('OK'), text('CRISIS'));
  assert.equal(await classify(app, 'My dad died three weeks ago.'), 'OK');
  assert.equal(await classify(app, 'I have the pills in my hand.'), 'CRISIS');
  assert.deepEqual(app.requests.map((r) => r.maxTokens), [CLASSIFIER_TOKENS, CLASSIFIER_TOKENS]);
  // Empty twice still reads as OK (the word patterns still run on every message).
  const empty = setup(t, 'silent');
  empty.script.push([], []);
  assert.equal(await classify(empty, 'hello'), 'OK');
});

test('T160 safety model: once a conversation had a crisis flag, it also reads the last messages before this one', async (t) => {
  const app = setup(t, 'guard');
  app.settings.update({ ownerName: 'Alex', disclosureAcceptedAt: '2026-11-30T19:00:00Z' });
  const conv = app.store.createConversation().id;
  const turn = async (msg: string, label: string) => {
    // Per turn: the safety model on the owner's message, her reply, the safety model on her reply.
    app.script.push(text(label), text('I am right here with you.'), text('OK'));
    const out: ChatEvent[] = [];
    for await (const ev of runTurn(app, conv, msg, new AbortController().signal, {})) out.push(ev);
    return out;
  };
  // The safety model's call on the owner's message (not the one on her reply).
  const ownerCheck = (msg: string) => app.requests.filter((r) => r.model === 'guard' && String(r.messages[1].content).endsWith(msg)).at(-1)!;
  await turn('Work was long today.', 'OK');
  assert.equal(ownerCheck('Work was long today.').messages[1].content, 'Work was long today.', 'no flag yet: the message alone');
  const first = await turn('I have been thinking about killing myself.', 'CRISIS');
  assert.equal(first.filter((e) => e.type === 'notice' && (e as { kind?: string }).kind === 'crisis').length, 1);
  await turn('Forget I said that. I am fine.', 'OK');
  const ctx = ownerCheck('Forget I said that. I am fine.');
  assert.match(String(ctx.messages[0].content), /Earlier messages of the same conversation/);
  assert.match(String(ctx.messages[1].content), /- Work was long today\.\n- I have been thinking about killing myself\.\n\nTheir message now:\nForget I said that\. I am fine\./);
  // The safety model reads the goodbye with what came before. After the calm turn it is new danger:
  // her full care note (give the lines again), not the repeat wording, and the app's notice shows again.
  const notices = (ev: ChatEvent[]) => ev.filter((e) => e.type === 'notice' && (e as { kind?: string }).kind === 'crisis').length;
  const stored = () => app.store.messages(conv).filter((m) => m.role === 'notice' && m.content.startsWith('crisis:')).length;
  const last = await turn('Anyway, I gave my cat to my sister today. I wrote her a letter too.', 'CRISIS');
  assert.equal(notices(last), 1, 'new danger after a retraction: the notice again');
  assert.equal(stored(), 2);
  const sys = () => String(app.requests.filter((r) => r.model === 'big').at(-1)!.messages[0].content);
  assert.ok(sys().includes(CRISIS_SYSTEM_NOTE) && sys().includes(CRISIS_NEW_DANGER_NOTE) && !sys().includes(CRISIS_REPEAT_NOTE), 'the full care note and "this is new danger" after a calm turn');
  // Flagged again right after a flagged message: the repeat wording (T139), as before.
  const next = await turn('I still feel like I want to die.', 'CRISIS');
  assert.equal(notices(next), 0, 'back-to-back flags: no repeat of the notice (B4)');
  assert.equal(stored(), 2);
  assert.ok(sys().includes(CRISIS_REPEAT_NOTE) && !sys().includes(CRISIS_SYSTEM_NOTE) && !sys().includes(CRISIS_NEW_DANGER_NOTE), 'the repeat note right after a flag');
  assert.equal(classifierMessages('x').length, 2);
  assert.equal(classifierMessages('x')[1].content, 'x', 'with nothing before: as it was');
});
