// T146: the memory notes can ask Ollama for a fixed answer shape (MEMORY_SCHEMA), opt-in and off by
// default; when on, the first try of each model has it and the second is the old free-text JSON.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runTurn } from '../src/chat.ts';
import { MEMORY_SCHEMA, notesShaped, summarizeConversation } from '../src/memory-worker.ts';
import type { ChatRequest, Provider, ProviderConfig } from '../src/providers/types.ts';
import { FakeProvider, makeApp, tempDir, text, type TestApp } from './helpers.ts';

const OLLAMA = { id: 'p', label: 'Ollama', kind: 'openai-compatible' as const, baseUrl: 'http://127.0.0.1:11434/v1' };
const OTHER = { id: 'p', label: 'P', kind: 'openai-compatible' as const, baseUrl: 'http://x' };

function setup(t: { after: (fn: () => void) => void }, provider: ProviderConfig): { app: TestApp; clock: { now: Date } } {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-11-30T20:00:00Z') };
  const app = makeApp(dir, clock);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  app.settings.update({ providers: [provider], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'America/Chicago' });
  return { app, clock };
}

async function chat(app: TestApp, clock: { now: Date }): Promise<{ id: string; userId: number }> {
  const conv = app.store.createConversation();
  app.script.push(text('Got it.'));
  for await (const _ of runTurn(app, conv.id, "My dog's name is Biscuit, he's a beagle.")) void _;
  clock.now = new Date(clock.now.getTime() + 40 * 60_000);
  app.requests.length = 0;
  return { id: conv.id, userId: app.store.messages(conv.id).find((m) => m.role === 'user')!.id };
}

const notes = (userId: number) => text(JSON.stringify({ summary: 'Alex talked about his dog.', facts: [{ fact: "Alex's dog is a beagle named Biscuit.", message_id: userId, quote: "dog's name is Biscuit" }], sara: [], dates: [], decisions: [], promises: [], milestones: [], kept: [], outdated: [] }));
const facts = (app: TestApp) => app.memory!.list({ kind: 'fact' }).map((f) => f.content);

test('switched on, on Ollama the first try asks for the answer shape, and the answer is read as before', async (t) => {
  const { app, clock } = setup(t, OLLAMA);
  const { id, userId } = await chat(app, clock);
  app.script.push(notes(userId));
  const r = await summarizeConversation(app, app.memory!, id, { shape: true });
  assert.equal(r.error, undefined);
  assert.equal(app.requests.length, 1);
  assert.deepEqual(app.requests[0]!.json, { schema: MEMORY_SCHEMA });
  assert.deepEqual(facts(app), ["Alex's dog is a beagle named Biscuit."]);
});

test('a shaped answer that is not usable: the second try is the old free-text one, and its notes are kept', async (t) => {
  const { app, clock } = setup(t, OLLAMA);
  const { id, userId } = await chat(app, clock);
  app.script.push(text(''), notes(userId));
  const r = await summarizeConversation(app, app.memory!, id, { shape: true });
  assert.equal(r.error, undefined);
  assert.equal(app.requests.length, 2);
  assert.ok(app.requests[0]!.json);
  assert.equal(app.requests[1]!.json, undefined, 'the old way');
  assert.match(String(app.requests[1]!.messages[1]!.content), /not valid JSON/);
  assert.deepEqual(facts(app), ["Alex's dog is a beagle named Biscuit."]);
});

test('a server that refuses the answer shape: the same model is asked again the old way', async (t) => {
  const { app, clock } = setup(t, OLLAMA);
  const { id, userId } = await chat(app, clock);
  const make = app.providerFactory;
  app.providerFactory = (config: ProviderConfig) => {
    const real = make!(config) as FakeProvider;
    return {
      config: real.config,
      listModels: () => real.listModels(),
      stream: (req: ChatRequest) => {
        if (req.json) throw new Error('400: unknown field format');
        return real.stream(req);
      },
    } as Provider;
  };
  app.script.push(notes(userId));
  const r = await summarizeConversation(app, app.memory!, id, { shape: true });
  assert.equal(r.error, undefined);
  assert.equal(app.requests.length, 1, 'only the free-text try reached the model');
  assert.equal(app.requests[0]!.json, undefined);
  assert.doesNotMatch(String(app.requests[0]!.messages[1]!.content), /not valid JSON/, 'no false note about bad JSON');
  assert.deepEqual(facts(app), ["Alex's dog is a beagle named Biscuit."]);
});

test('off by default: an install on Ollama asks exactly as before', async (t) => {
  const was = process.env.SARA_NOTES_SCHEMA;
  delete process.env.SARA_NOTES_SCHEMA;
  t.after(() => {
    if (was === undefined) delete process.env.SARA_NOTES_SCHEMA;
    else process.env.SARA_NOTES_SCHEMA = was;
  });
  const { app, clock } = setup(t, OLLAMA);
  const { id, userId } = await chat(app, clock);
  app.script.push(notes(userId));
  const r = await summarizeConversation(app, app.memory!, id);
  assert.equal(r.error, undefined);
  assert.equal(app.requests[0]!.json, undefined);
  assert.equal(notesShaped({ config: OLLAMA }, 0), false);
  // The owner's switch: SARA_NOTES_SCHEMA=1.
  process.env.SARA_NOTES_SCHEMA = '1';
  assert.equal(notesShaped({ config: OLLAMA }, 0), true);
  assert.equal(notesShaped({ config: OLLAMA }, 0, false), false, 'the caller can still say no');
});

test('switched on: other servers still get no answer shape; only the first try of an Ollama model has it', async (t) => {
  const { app, clock } = setup(t, OTHER);
  const { id, userId } = await chat(app, clock);
  app.script.push(notes(userId));
  await summarizeConversation(app, app.memory!, id, { shape: true });
  assert.equal(app.requests[0]!.json, undefined);
  const ollama = { config: OLLAMA };
  assert.equal(notesShaped(ollama, 0, true), true);
  assert.equal(notesShaped(ollama, 1, true), false);
  assert.equal(notesShaped({ config: { ...OLLAMA, baseUrl: 'https://ollama.com/v1' } }, 0, true), true, 'Ollama cloud too');
  assert.equal(notesShaped({ config: { ...OLLAMA, kind: 'anthropic' } }, 0, true), false);
  assert.equal(notesShaped({ config: OTHER }, 0, true), false);
});
