// T138 (H3 leftover): the thinking switch on an Ollama daemon follows what Ollama itself says a model
// can do (POST /api/show "capabilities"), asked once per model and kept; the name rules remain the
// fallback (not asked yet, an older Ollama without the list, a failed ask, Ollama's cloud API).
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { nextModelViewChecked } from '../src/conv-model.ts';
import type { ProviderConfig } from '../src/providers/types.ts';
import { learnOllamaThinking, ollamaThinkingCap, resetOllamaCaps, resetRefusals, setOllamaShow, thinkingFromShow, thinkingLevels, wireEffort } from '../src/thinking-levels.ts';
import { makeApp, tempDir } from './helpers.ts';

const DAEMON: ProviderConfig = { id: 'o', label: 'Ollama', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1' };
const CLOUD_API: ProviderConfig = { id: 'c', label: 'Ollama Cloud', kind: 'openai-compatible', baseUrl: 'https://ollama.com/v1' };

/** A fake Ollama: capabilities per model ('old' = an Ollama without the list; 'down' = no answer). */
function fakeOllama(t: TestContext, models: Record<string, string[] | 'old' | 'down'>) {
  const asked: string[] = [];
  setOllamaShow(async (root, model) => {
    asked.push(`${root} ${model}`);
    const m = models[model];
    if (m === 'down' || m === undefined) throw new Error('connection refused');
    return m === 'old' ? { details: { family: 'x' } } : { capabilities: m };
  });
  resetOllamaCaps();
  resetRefusals();
  t.after(() => (setOllamaShow(), resetOllamaCaps(), resetRefusals()));
  return asked;
}

test('thinkingFromShow reads the capabilities list', () => {
  assert.equal(thinkingFromShow({ capabilities: ['completion', 'tools', 'thinking'] }), true);
  assert.equal(thinkingFromShow({ capabilities: ['completion', 'vision'] }), false);
  assert.equal(thinkingFromShow({ model_info: {} }), undefined);
  assert.equal(thinkingFromShow(undefined), undefined);
});

test("Ollama's answer beats the name rules, both ways, and is asked once per model", async (t) => {
  const asked = fakeOllama(t, { 'mystery-thinker:7b': ['completion', 'thinking'], 'qwen3:8b': ['completion', 'tools'], 'gpt-oss:20b': 'old' });
  // Before asking: the name rules (an unknown name has no switch; qwen3 has one).
  assert.equal(thinkingLevels(DAEMON, 'mystery-thinker:7b'), null);
  assert.ok(thinkingLevels(DAEMON, 'qwen3:8b'));
  for (const m of ['mystery-thinker:7b', 'qwen3:8b', 'gpt-oss:20b']) {
    await learnOllamaThinking(DAEMON, m);
    await learnOllamaThinking(DAEMON, m);
  }
  assert.deepEqual(asked, ['http://127.0.0.1:11434 mystery-thinker:7b', 'http://127.0.0.1:11434 qwen3:8b', 'http://127.0.0.1:11434 gpt-oss:20b'], 'once per model, at the daemon root');
  // A thinking model the names don't know: on/off (Quick = thinking off).
  assert.deepEqual(thinkingLevels(DAEMON, 'mystery-thinker:7b')?.levels, ['quick', 'balanced']);
  assert.equal(wireEffort(DAEMON, 'mystery-thinker:7b', 'low'), 'none');
  // A name that looks like a thinker but Ollama says it is not: no switch, nothing sent.
  assert.equal(ollamaThinkingCap(DAEMON, 'qwen3:8b'), false);
  assert.equal(thinkingLevels(DAEMON, 'qwen3:8b'), null);
  assert.equal(wireEffort(DAEMON, 'qwen3:8b', 'high'), undefined);
  // An older Ollama without the list: the name rules (gpt-oss takes low / medium / high).
  assert.equal(ollamaThinkingCap(DAEMON, 'gpt-oss:20b'), undefined);
  assert.deepEqual(thinkingLevels(DAEMON, 'gpt-oss:20b')?.levels, ['quick', 'balanced', 'thorough']);
});

test('a failed ask falls back to the names and is tried again only after a while; the cloud API is never asked', async (t) => {
  const models: Record<string, string[] | 'down'> = { 'deepseek-r1:8b': 'down' };
  const asked = fakeOllama(t, models);
  let now = 1_000_000;
  await learnOllamaThinking(DAEMON, 'deepseek-r1:8b', 1500, () => now);
  assert.ok(thinkingLevels(DAEMON, 'deepseek-r1:8b'), 'name rules while Ollama does not answer');
  now += 60_000;
  await learnOllamaThinking(DAEMON, 'deepseek-r1:8b', 1500, () => now);
  assert.equal(asked.length, 1, 'not asked again a minute later');
  models['deepseek-r1:8b'] = ['completion'];
  now += 10 * 60_000;
  await learnOllamaThinking(DAEMON, 'deepseek-r1:8b', 1500, () => now);
  assert.equal(asked.length, 2);
  assert.equal(thinkingLevels(DAEMON, 'deepseek-r1:8b'), null);
  // Ollama's cloud API (ollama.com, an API key): no /api/show ask; the names decide.
  await learnOllamaThinking(CLOUD_API, 'gpt-oss:120b');
  assert.equal(asked.length, 2);
  assert.ok(thinkingLevels(CLOUD_API, 'gpt-oss:120b'));
});

test('a slow daemon does not hold the model chip: the names answer meanwhile, its answer is kept when it comes', async (t) => {
  let release!: (v: unknown) => void;
  setOllamaShow(() => new Promise((r) => (release = r)));
  resetOllamaCaps();
  t.after(() => (setOllamaShow(), resetOllamaCaps()));
  const t0 = Date.now();
  await learnOllamaThinking(DAEMON, 'mystery-thinker:7b', 20);
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(thinkingLevels(DAEMON, 'mystery-thinker:7b'), null);
  release({ capabilities: ['thinking'] });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(thinkingLevels(DAEMON, 'mystery-thinker:7b')?.levels, ['quick', 'balanced']);
});

test("the model chip's view asks the chat's Ollama model once and shows its switch", async (t) => {
  const asked = fakeOllama(t, { 'mystery-thinker:7b': ['completion', 'thinking'] });
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-11-30T12:00:00Z') });
  t.after(() => (app.store.close(), cleanup()));
  app.settings.update({ providers: [DAEMON], defaultProviderId: 'o', defaultModel: 'mystery-thinker:7b', ownerName: 'Alex', timeZone: 'UTC' });
  const conv = app.store.createConversation();
  const v = await nextModelViewChecked(app, conv);
  assert.equal(v.next?.model, 'mystery-thinker:7b');
  assert.deepEqual(v.thinking?.levels, ['quick', 'balanced']);
  await nextModelViewChecked(app, conv);
  assert.equal(asked.length, 1);
});
