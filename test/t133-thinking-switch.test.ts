// T133 (owner, 2026-11-30): "a thinking switch next to the model selector ... coded correctly to have the
// desired effect depending on selection". Here, with fakes only (no real service is called):
// - thinkingLevels(): the levels each model takes on each service, and none for models without a control;
// - every provider family sends the chosen level in its own field and words (recorded request bodies
//   and CLI arguments), Max as the model's top level;
// - a level a model refuses: the call runs once more without it, and the switch stops offering it;
// - the switch writes the chat's own level (the same value Chat settings and the header read), the next
//   message's model view carries the levels, an existing chat is left as it was;
// - T132's Grok chat default (Balanced = medium outside coding) still holds.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { OwnerAuth } from '../src/auth.ts';
import { homeChatThink, runTurn } from '../src/chat.ts';
import { setNetTransport } from '../src/net-guard.ts';
import { AnthropicProvider } from '../src/providers/anthropic.ts';
import { ChatGptProvider } from '../src/providers/chatgpt.ts';
import { CliAgentProvider } from '../src/providers/cli-agent.ts';
import { OpenAICompatibleProvider } from '../src/providers/openai-compatible.ts';
import type { ChatRequest, Provider, ProviderConfig, StreamEvent } from '../src/providers/types.ts';
import { createSaraServer } from '../src/server.ts';
import { resetOllamaCaps, resetRefusals, setOllamaShow, thinkingLevels, wireEffort } from '../src/thinking-levels.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';

registerHooks({
  resolve: (spec, context, next) => (spec === './identity.js' && String(context.parentURL).endsWith('/web/naming.js') ? next(pathToFileURL(join(ROOT, 'src', 'identity.ts')).href, context) : next(spec, context)),
});

const cfg = (kind: ProviderConfig['kind'], baseUrl = '', id = kind): ProviderConfig => ({ id, label: id, kind, baseUrl });
const levels = (c: ProviderConfig, model: string) => thinkingLevels(c, model)?.levels ?? null;
const LEVELS: ChatRequest['reasoning'][] = ['low', 'high', 'max'];

test('T133 levels: each model gets only the levels it takes; models without a control get no switch', () => {
  resetRefusals();
  const anth = cfg('anthropic', 'https://api.anthropic.com/v1');
  assert.deepEqual(levels(anth, 'claude-opus-4-7'), ['quick', 'balanced', 'max'], 'high is the default: Thorough would change nothing');
  assert.deepEqual(levels(anth, 'claude-opus-5-5'), ['quick', 'balanced', 'thorough', 'max'], 'medium is the default on Opus 5.5');
  assert.deepEqual(levels(anth, 'claude-sonnet-4-5'), ['balanced', 'thorough', 'max'], 'a thinking budget: off by default, so no Quick');
  assert.equal(levels(anth, 'claude-3-5-sonnet-20241022'), null);
  const gpt = cfg('chatgpt', '');
  assert.deepEqual(levels(gpt, 'gpt-5.5'), ['quick', 'balanced', 'thorough', 'max']);
  assert.deepEqual(levels(gpt, 'gpt-5'), ['quick', 'balanced', 'thorough']);
  assert.equal(levels(gpt, 'gpt-4o'), null);
  assert.equal(levels(gpt, 'gpt-5-pro'), null, 'high only');
  const openai = cfg('openai-compatible', 'https://api.openai.com/v1');
  assert.deepEqual(levels(openai, 'o4-mini'), ['quick', 'balanced', 'thorough']);
  assert.deepEqual(levels(openai, 'gpt-6-sol'), ['quick', 'balanced', 'thorough', 'max']);
  assert.equal(levels(openai, 'gpt-4.1'), null);
  const xai = cfg('openai-compatible', 'https://api.x.ai/v1');
  assert.deepEqual(levels(xai, 'grok-4.7'), ['quick', 'balanced', 'max']);
  assert.equal(levels(xai, 'grok-4-fast-reasoning'), null);
  assert.equal(levels(xai, 'grok-code-fast-1'), null);
  const grok = cfg('grok-cli');
  assert.deepEqual(levels(grok, 'grok-4.7'), ['quick', 'balanced', 'max']);
  assert.deepEqual(levels(grok, 'grok-4.5'), ['quick', 'balanced']);
  const claude = cfg('claude-code');
  assert.deepEqual(levels(claude, 'opus'), ['quick', 'balanced', 'max']);
  assert.equal(levels(claude, 'haiku'), null, 'a bare haiku may have no effort setting');
  const ollama = cfg('openai-compatible', 'http://127.0.0.1:11434/v1');
  assert.deepEqual(levels(ollama, 'gpt-oss:120b-cloud'), ['quick', 'balanced', 'thorough']);
  assert.deepEqual(levels(ollama, 'qwen3:8b'), ['quick', 'balanced'], 'on or off: on is its own level');
  assert.deepEqual(levels(ollama, 'deepseek-v4.1-flash:1017-cloud'), ['quick', 'balanced']);
  assert.equal(levels(ollama, 'gemma4:31b-cloud'), null, 'no thinking control: the switch is hidden');
  assert.equal(levels(ollama, 'qwen3-coder:480b-cloud'), null);
  const router = cfg('openai-compatible', 'https://openrouter.ai/api/v1');
  assert.deepEqual(levels(router, 'openai/gpt-5.5'), ['quick', 'balanced', 'thorough', 'max'], 'OpenRouter stops at xhigh');
  assert.equal(levels(cfg('openai-compatible', 'https://api.deepseek.com/v1'), 'deepseek-reasoner'), null, 'an unknown service: nothing claimed');
  // What each pays for deeper thinking.
  assert.equal(thinkingLevels(anth, 'claude-opus-5-5')?.cost, 'api');
  assert.equal(thinkingLevels(gpt, 'gpt-5.5')?.cost, 'subscription');
  assert.equal(thinkingLevels({ ...ollama, local: true }, 'qwen3:8b')?.cost, 'local');
});

// ---------- recorded request bodies ----------

type Sent = { url: string; body: Record<string, unknown> };
function fakeNet(reply: (url: string, body: Record<string, unknown>, n: number) => Response): { sent: Sent[]; done: () => void } {
  const sent: Sent[] = [];
  setNetTransport((async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    sent.push({ url, body });
    return reply(url, body, sent.length);
  }) as typeof fetch);
  return { sent, done: () => setNetTransport() };
}
const sse = (events: unknown[]) => new Response(events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } });
const openAiOk = () => sse([{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }, '[DONE]']);
const responsesOk = () => sse([{ type: 'response.output_text.delta', delta: 'ok' }, { type: 'response.completed', response: {} }]);
const anthropicOk = () => sse([{ type: 'message_start', message: { usage: { input_tokens: 1 } } }, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } }, { type: 'message_stop' }]);
const refuse = (words: string) => new Response(JSON.stringify({ error: { message: words, type: 'invalid_request_error' } }), { status: 400, headers: { 'content-type': 'application/json' } });
const said = async (p: Provider, model: string, reasoning?: ChatRequest['reasoning']): Promise<string> => {
  let text = '';
  for await (const ev of p.stream({ model, messages: [{ role: 'system', content: 'You are Sara.' }, { role: 'user', content: 'hi' }], ...(reasoning ? { reasoning } : {}) })) if (ev.type === 'text') text += ev.text;
  return text;
};

test('T133 wire: ChatGPT plan (reasoning.effort), OpenAI / xAI (reasoning_effort), OpenRouter (reasoning.effort), Ollama', async (t) => {
  resetRefusals();
  const net = fakeNet((url) => (url.endsWith('/responses') ? responsesOk() : openAiOk()));
  t.after(net.done);
  const chatgpt = new ChatGptProvider({ id: 'cg', label: 'ChatGPT', kind: 'chatgpt', baseUrl: '' }, { accessToken: async () => 'test-token' } as never, { api: 'https://api.openai.com/v1' });
  for (const r of LEVELS) await said(chatgpt, 'gpt-5.5', r);
  assert.deepEqual(net.sent.map((s) => s.body.reasoning), [{ effort: 'low' }, { effort: 'high' }, { effort: 'xhigh' }], 'Max = xhigh, the top of GPT-5.5');
  await said(chatgpt, 'gpt-6-sol', 'max');
  assert.deepEqual(net.sent.at(-1)!.body.reasoning, { effort: 'max' });
  await said(chatgpt, 'gpt-5.5');
  assert.equal(net.sent.at(-1)!.body.reasoning, undefined, 'Balanced: nothing sent, the model decides');
  await said(chatgpt, 'gpt-4o', 'high');
  assert.equal(net.sent.at(-1)!.body.reasoning, undefined, 'a model with no control is not sent one');

  const openai = new OpenAICompatibleProvider({ id: 'oa', label: 'OpenAI', kind: 'openai-compatible', baseUrl: 'https://api.openai.com/v1' }, 'test-key');
  await said(openai, 'gpt-5.5', 'max');
  assert.equal(net.sent.at(-1)!.body.reasoning_effort, 'xhigh');
  await said(openai, 'gpt-5', 'low');
  assert.equal(net.sent.at(-1)!.body.reasoning_effort, 'low');
  await said(openai, 'gpt-4.1', 'high');
  assert.equal('reasoning_effort' in net.sent.at(-1)!.body, false);

  const xai = new OpenAICompatibleProvider({ id: 'x', label: 'xAI', kind: 'openai-compatible', baseUrl: 'https://api.x.ai/v1' }, 'test-key');
  await said(xai, 'grok-4.7', 'max');
  assert.equal(net.sent.at(-1)!.body.reasoning_effort, 'xhigh');
  await said(xai, 'grok-4.3', 'high');
  assert.equal(net.sent.at(-1)!.body.reasoning_effort, 'medium', "grok-4.3's top level");
  await said(xai, 'grok-4-fast-reasoning', 'high');
  assert.equal('reasoning_effort' in net.sent.at(-1)!.body, false);

  const router = new OpenAICompatibleProvider({ id: 'or', label: 'OpenRouter', kind: 'openai-compatible', baseUrl: 'https://openrouter.ai/api/v1' }, 'test-key');
  await said(router, 'openai/gpt-5.5', 'high');
  assert.deepEqual(net.sent.at(-1)!.body.reasoning, { effort: 'high' });
  assert.equal('reasoning_effort' in net.sent.at(-1)!.body, false);

  const ollama = new OpenAICompatibleProvider({ id: 'ol', label: 'Ollama', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1' });
  await said(ollama, 'gpt-oss:120b-cloud', 'max');
  assert.equal(net.sent.at(-1)!.body.reasoning_effort, 'high', 'gpt-oss tops out at high');
  await said(ollama, 'qwen3:8b', 'low');
  assert.equal(net.sent.at(-1)!.body.reasoning_effort, 'none', 'Quick turns thinking off');
  await said(ollama, 'gemma4:31b-cloud', 'low');
  assert.equal(net.sent.at(-1)!.body.reasoning_effort, 'low', 'a model the table does not know: as before');
});

test('T133 wire: Claude API key (output_config.effort, or a thinking budget on older models)', async (t) => {
  resetRefusals();
  const net = fakeNet(() => anthropicOk());
  t.after(net.done);
  const p = new AnthropicProvider({ id: 'an', label: 'Anthropic', kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' }, 'test-key');
  for (const r of LEVELS) await said(p, 'claude-opus-4-7', r);
  assert.deepEqual(net.sent.map((s) => (s.body.output_config as { effort?: string } | undefined)?.effort), ['low', 'high', 'max']);
  await said(p, 'claude-sonnet-4-5', 'high');
  const b = net.sent.at(-1)!.body as { thinking?: { type: string; budget_tokens: number }; max_tokens: number; temperature?: number };
  assert.equal(b.thinking?.type, 'enabled');
  assert.ok(b.thinking!.budget_tokens >= 1024 && b.max_tokens > b.thinking!.budget_tokens, 'room for the answer on top of the budget');
  await said(p, 'claude-sonnet-4-5', 'max');
  assert.ok((net.sent.at(-1)!.body as { thinking: { budget_tokens: number } }).thinking.budget_tokens > b.thinking!.budget_tokens, 'Max thinks longer');
  await said(p, 'claude-sonnet-4-5', 'low');
  assert.equal(net.sent.at(-1)!.body.thinking, undefined, 'Quick: as it was, no thinking');
});

test('T133 wire: the Claude and Grok CLIs (--effort / --reasoning-effort), Max as each model top', async (t) => {
  resetRefusals();
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const log = join(dir, 'log.json');
  const fake = (name: string) => [`--disable-warning=ExperimentalWarning`, join(ROOT, 'test', 'fixtures', name)];
  const claude = new CliAgentProvider({ id: 'claude-sub', label: 'Claude', kind: 'claude-code', baseUrl: '' }, { kind: 'claude', bin: process.execPath, binArgs: fake('fake-claude.ts'), home: join(dir, 'c'), tmpDir: join(dir, 'tmp'), env: () => ({ CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-test', FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_HELP: '  --effort <level>\n' }), tools: true });
  const grok = new CliAgentProvider({ id: 'grok-sub', label: 'Grok', kind: 'grok-cli', baseUrl: '' }, { kind: 'grok', bin: process.execPath, binArgs: fake('fake-grok.ts'), home: join(dir, 'g'), tmpDir: join(dir, 'tmp'), env: () => ({ FAKE_GROK_LOG: log, FAKE_GROK_HELP: 'Usage: grok\n  --reasoning-effort <EFFORT>\n  --disallowed-tools <TOOLS>\n  --deny <RULE>\n' }), tools: true });
  const args = () => (JSON.parse(readFileSync(log, 'utf8')) as { args: string[] }).args;
  const flag = (name: string) => {
    const a = args();
    return a.includes(name) ? a[a.indexOf(name) + 1] : undefined;
  };
  await said(claude, 'claude-opus-4-7', 'max');
  assert.equal(flag('--effort'), 'max');
  await said(claude, 'sonnet', 'low');
  assert.equal(flag('--effort'), 'low');
  await said(grok, 'grok-4.7', 'max');
  assert.equal(flag('--reasoning-effort'), 'xhigh', "Grok 4.7's top");
  await said(grok, 'grok-4.5', 'max');
  assert.equal(flag('--reasoning-effort'), 'high', 'Grok 4.5 has no xhigh');
  await said(grok, 'grok-4.7', 'medium');
  assert.equal(flag('--reasoning-effort'), 'medium');
});

test('T133 refusal: the call runs once more without the level, and the switch stops offering it', async (t) => {
  resetRefusals();
  // ChatGPT plan: a model that says no to xhigh by name.
  let first = true;
  const net = fakeNet((url) => {
    if (first && url.endsWith('/responses')) {
      first = false;
      return refuse("Unsupported value: 'reasoning.effort' does not support 'xhigh' with this model.");
    }
    return url.endsWith('/responses') ? responsesOk() : url.includes('/messages') ? anthropicOk() : openAiOk();
  });
  t.after(net.done);
  const gptCfg: ProviderConfig = { id: 'cg', label: 'ChatGPT', kind: 'chatgpt', baseUrl: '' };
  const chatgpt = new ChatGptProvider(gptCfg, { accessToken: async () => 'test-token' } as never, { api: 'https://api.openai.com/v1' });
  assert.equal(await said(chatgpt, 'gpt-5.5', 'max'), 'ok', 'the owner still gets the reply');
  assert.deepEqual(net.sent.map((s) => s.body.reasoning), [{ effort: 'xhigh' }, undefined]);
  assert.deepEqual(levels(gptCfg, 'gpt-5.5'), ['quick', 'balanced', 'thorough'], 'Max is no longer offered for it');
  await said(chatgpt, 'gpt-5.5', 'max');
  assert.equal(net.sent.length, 3, 'no second refusal: the level is not sent again');
  assert.equal(net.sent.at(-1)!.body.reasoning, undefined);
  await said(chatgpt, 'gpt-5.5', 'high');
  assert.deepEqual(net.sent.at(-1)!.body.reasoning, { effort: 'high' }, 'other levels still go');

  // Ollama: a model that does not think at all ("does not support thinking"): every level, and the switch hides.
  const olCfg: ProviderConfig = { id: 'ol', label: 'Ollama', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1' };
  let olFirst = true;
  setNetTransport((async (input: string | URL | Request, init?: RequestInit) => {
    net.sent.push({ url: String(input), body: JSON.parse(String(init?.body ?? '{}')) });
    if (olFirst) {
      olFirst = false;
      return new Response(JSON.stringify({ error: '"qwen3:8b" does not support thinking' }), { status: 400 });
    }
    return openAiOk();
  }) as typeof fetch);
  const ollama = new OpenAICompatibleProvider(olCfg);
  assert.equal(await said(ollama, 'qwen3:8b', 'high'), 'ok');
  assert.equal(net.sent.at(-2)!.body.reasoning_effort, 'high');
  assert.equal('reasoning_effort' in net.sent.at(-1)!.body, false);
  assert.equal(levels(olCfg, 'qwen3:8b'), null, 'no switch for it any more this session');

  // Claude API: effort refused by name.
  let anFirst = true;
  setNetTransport((async (_input: string | URL | Request, init?: RequestInit) => {
    net.sent.push({ url: 'anthropic', body: JSON.parse(String(init?.body ?? '{}')) });
    if (anFirst) {
      anFirst = false;
      return refuse("output_config.effort: 'max' is not supported on this model");
    }
    return anthropicOk();
  }) as typeof fetch);
  const anCfg: ProviderConfig = { id: 'an', label: 'Anthropic', kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' };
  const anth = new AnthropicProvider(anCfg, 'test-key');
  assert.equal(await said(anth, 'claude-opus-4-6', 'max'), 'ok');
  assert.equal((net.sent.at(-1)!.body.output_config as { effort?: string } | undefined)?.effort, undefined);
  assert.equal(levels(anCfg, 'claude-opus-4-6')?.includes('max'), false);
  assert.equal(wireEffort(anCfg, 'claude-opus-4-6', 'low'), 'low', 'Quick still goes');
});

test('T133 switch: it writes the chat level; the model view carries the levels; existing chats keep theirs', async (t) => {
  resetRefusals();
  // T138: the model view asks an Ollama daemon what a model can do; this Ollama has no answer (the names decide).
  setOllamaShow(async () => ({}));
  resetOllamaCaps();
  t.after(() => (setOllamaShow(), resetOllamaCaps()));
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-11-30T12:00:00Z') };
  const app = makeApp(dir, clock);
  const asked: (ChatRequest['reasoning'] | undefined)[] = [];
  app.providerFactory = (config: ProviderConfig): Provider => ({
    config,
    listModels: async () => ['claude-opus-4-7', 'gemma4:31b-cloud'],
    async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
      asked.push(req.reasoning);
      yield { type: 'text', text: 'ok.' };
    },
  });
  app.settings.update({
    providers: [
      { id: 'claude', label: 'Anthropic', kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' },
      { id: 'ol', label: 'Ollama', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1' },
    ],
    defaultProviderId: 'claude',
    defaultModel: 'claude-opus-4-7',
    ownerName: 'Alex',
    timeZone: 'UTC',
    disclosureAcceptedAt: clock.now.toISOString(),
  } as never);
  const old = app.store.createConversation();
  const auth = new OwnerAuth(dir, () => clock.now);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') } as never);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    app.store.close();
    cleanup();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const call = (p: string, init: { method?: string; body?: unknown } = {}) =>
    fetch(base + p, { method: init.method ?? 'GET', headers: { authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json' }, ...(init.body ? { body: JSON.stringify(init.body) } : {}) });
  const conv = await (await call('/conversations', { method: 'POST', body: {} })).json();
  let v = await (await call(`/conversations/${conv.id}/model`)).json();
  assert.deepEqual(v.thinking, { levels: ['quick', 'balanced', 'max'], cost: 'api' });

  // The switch's pick: this chat's own level, read back by the same conversation (Chat settings, header).
  const patched = await (await call(`/conversations/${conv.id}`, { method: 'PATCH', body: { thinking: 'max' } })).json();
  assert.equal(patched.thinking, 'max');
  assert.equal(app.store.getConversation(conv.id)!.thinking, 'max');
  await (await call(`/conversations/${conv.id}/messages`, { method: 'POST', body: { content: 'think hard' } })).text();
  assert.equal(asked.at(-1), 'max', 'the next message asks for Max');
  // "Same as everywhere": back to Settings.
  await call(`/conversations/${conv.id}`, { method: 'PATCH', body: { thinking: null } });
  assert.equal(app.store.getConversation(conv.id)!.thinking, undefined);
  await (await call(`/conversations/${conv.id}/messages`, { method: 'POST', body: { content: 'and now' } })).text();
  assert.equal(asked.at(-1), undefined, 'Balanced everywhere: nothing asked');
  assert.equal((await call(`/conversations/${conv.id}`, { method: 'PATCH', body: { thinking: 'extreme' } })).status, 400);

  // A model with no thinking control: no switch.
  await call(`/conversations/${conv.id}`, { method: 'PATCH', body: { providerId: 'ol', model: 'gemma4:31b-cloud' } });
  v = await (await call(`/conversations/${conv.id}/model`)).json();
  assert.equal(v.thinking, null);

  // An existing chat: nothing changed by the update.
  assert.equal(app.store.getConversation(old.id)!.thinking, undefined);
});

test("T133: T132's Grok chat default still holds (Balanced = medium outside coding), sent as medium", () => {
  resetRefusals();
  const grok = { id: 'grok-sub', kind: 'grok-cli' as const, baseUrl: '' };
  assert.equal(homeChatThink(grok, 'grok-4.7', { mode: 'chat' }), 'medium');
  assert.equal(homeChatThink(grok, 'grok-4.7', { mode: 'coding' }), undefined);
  assert.equal(wireEffort(grok, 'grok-4.7', 'medium'), 'medium');
});

test('T133 web: the menu rows and the cost note', async () => {
  const { thinkChoices, costNote, levelWord } = await import(pathToFileURL(join(ROOT, 'web', 'chat-think.js')).href);
  const rows = thinkChoices(['quick', 'balanced', 'max'], 'balanced', null);
  assert.deepEqual(rows.map((r: { value: string | null }) => r.value), [null, 'quick', 'balanced', 'max']);
  assert.equal(rows[0].checked, true, 'no level of its own: Same as everywhere');
  const own = thinkChoices(['quick', 'balanced'], 'balanced', 'thorough');
  assert.deepEqual(own.map((r: { value: string | null }) => r.value), [null, 'quick', 'balanced', 'thorough'], "the chat's own level stays shown");
  assert.equal(own.find((r: { value: string | null }) => r.value === 'thorough').checked, true);
  assert.match(costNote('api', ['balanced', 'max']), /tokens/);
  assert.match(costNote('subscription', ['balanced', 'thorough']), /plan/);
  assert.equal(costNote('local', ['balanced', 'thorough']), '');
  assert.equal(costNote('api', ['quick', 'balanced']), '', 'nothing costly offered: no note');
  assert.equal(levelWord('max'), 'Max');
});
