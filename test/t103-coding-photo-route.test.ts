// T103 (B7): a screenshot in a coding conversation stays with the Coding model (the routing eval found the
// Pictures model, often a small model without tools, taking over the whole coding turn). A photo in an
// everyday chat still goes to the Pictures model.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runTurn } from '../src/chat.ts';
import type { Provider } from '../src/providers/types.ts';
import { FakeProvider, makeApp, tempDir } from './helpers.ts';

const NOW = new Date('2026-11-29T15:00:00Z');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function setup(t: { after: (fn: () => void) => void }, codingSees: boolean) {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: NOW });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const calls: string[] = [];
  app.providerFactory = (config): Provider => {
    const fake = new FakeProvider(config, app.script, app.requests);
    const stream = fake.stream.bind(fake);
    fake.stream = (req) => {
      calls.push(`${req.model}${req.messages.some((m) => (m as { images?: unknown[] }).images?.length) ? '+picture' : ''}`);
      return stream(req);
    };
    return fake;
  };
  app.vault.set('provider:key', 'sk-test');
  app.settings.update({
    providers: [
      { id: 'home', label: 'Home', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', defaultModel: 'qwen3:8b', local: true },
      { id: 'key', label: 'API', kind: 'openai-compatible', baseUrl: 'https://api.example.com/v1', defaultModel: 'coder-1', needsKey: true },
    ],
    defaultProviderId: 'home',
    defaultModel: 'qwen3:8b',
    ownerName: 'Alex',
    disclosureAcceptedAt: NOW.toISOString(),
    autoJobs: [],
    routes: { coding: { providerId: 'key', model: 'coder-1' }, vision: { providerId: 'home', model: 'llava:13b' } },
  });
  (app as unknown as { modelContext: unknown }).modelContext = new Proxy(
    { limits: (_p: unknown, model: string) => ({ limits: { vision: model === 'llava:13b' || (codingSees && model === 'coder-1') } }), hardware: () => ({ kind: 'gpu', basis: 'this-machine', vramGb: 24 }) },
    { get: (o, k) => (k in o ? o[k as keyof typeof o] : () => undefined) },
  );
  return { app, calls };
}

async function turn(app: ReturnType<typeof setup>['app'], mode: 'chat' | 'coding', text: string) {
  const conv = app.store.createConversation({ title: 't', mode });
  for await (const ev of runTurn(app, conv.id, text, undefined, { images: [app.uploads!.save(PNG).id] })) if (ev.type === 'error') throw new Error(ev.message);
}

test('T103: a screenshot in a coding chat: the Coding model that sees gets the picture and answers', async (t) => {
  const { app, calls } = setup(t, true);
  await turn(app, 'coding', 'This error shows up when I run it, fix it');
  assert.equal(calls[0], 'coder-1+picture', calls.join(', '));
  assert.ok(!calls.some((c) => c.startsWith('llava')), calls.join(', '));
});

test('T103: a screenshot in a coding chat, the Coding model does not see: it answers, the Pictures model reads the picture for it', async (t) => {
  const { app, calls } = setup(t, false);
  await turn(app, 'coding', 'The layout breaks like this on my phone, fix the CSS');
  assert.ok(calls.includes('llava:13b+picture'), `the picture is read: ${calls.join(', ')}`);
  assert.ok(calls.includes('coder-1'), `Coding answers: ${calls.join(', ')}`);
});

test('T103: a photo in an everyday chat still goes to the Pictures model', async (t) => {
  const { app, calls } = setup(t, true);
  await turn(app, 'chat', 'What plant is this?');
  assert.equal(calls[0], 'llava:13b+picture', calls.join(', '));
});
