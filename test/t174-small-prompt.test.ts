// T174: on a processor daemon (8k context) her instructions and the short tool list are sized to the
// context (src/small-prompt.ts), so the prompt check (fitOllamaCall) does not raise it to 16k. Safety
// and crisis guidance always stay; tools left out stay findable. The fake Ollama answers like 0.40.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { DEFAULT_LEAN, leanFor, type LeanInput } from '../src/lean.ts';
import { ModelContextStore, noteOllamaDaemon, resetDaemonHardware } from '../src/model-context.ts';
import { OpenAICompatibleProvider, resetOllamaContext, resetOllamaFit } from '../src/providers/openai-compatible.ts';
import type { ProviderConfig } from '../src/providers/types.ts';
import { everydayFor, fitSections, fitSmallPrompt, smallPromptChars, SMALL_PROMPT, specChars, trimOffered } from '../src/small-prompt.ts';
import type { Tool } from '../src/tools/types.ts';
import { listen, makeApp, readBody, tempDir, type TestApp } from './helpers.ts';

const GB = 1024 ** 3;
/** At most 55% of 8k with the everyday tools in (45% otherwise). */
const ceiling = Math.floor(8_192 * SMALL_PROMPT.everydayShare * 4);
type Sent = { messages: { role: string; content: string }[]; tools?: { function: { name: string } }[]; options: { num_ctx: number } };

async function fakeOllama(vram: number) {
  const chats: Sent[] = [];
  const { server, url } = await listen(async (req, res) => {
    const body = await readBody(req);
    const json = (x: unknown) => void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(x));
    if (req.url === '/api/ps') return json({ models: [{ name: 'qwen3.5:4b', model: 'qwen3.5:4b', size: 4.2 * GB, size_vram: vram * GB, context_length: 32_768 }] });
    if (req.url === '/api/tags') return json({ models: [{ name: 'qwen3.5:4b', model: 'qwen3.5:4b', details: { family: 'qwen35' } }] });
    if (req.url === '/api/show') return json({ model_info: { 'general.architecture': 'qwen35', 'qwen35.context_length': 262_144 }, capabilities: ['completion', 'tools'] });
    if (req.url === '/api/chat') {
      chats.push(JSON.parse(body) as Sent);
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      return void res.end(`${JSON.stringify({ message: { role: 'assistant', content: 'Hi.' }, done: true, done_reason: 'stop', prompt_eval_count: 10, eval_count: 2 })}\n`);
    }
    res.writeHead(404).end('not found');
  });
  return { chats, url, close: () => server.close() };
}

async function turn(t: { after: (fn: () => void) => void }, o: { vram: number; mode?: 'coding'; text: string; here?: number }) {
  const ol = await fakeOllama(o.vram);
  t.after(ol.close);
  resetOllamaContext();
  resetOllamaFit();
  resetDaemonHardware();
  noteOllamaDaemon(`${ol.url}/v1`);
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-11-11T12:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const config: ProviderConfig = { id: 'srv', label: 'Ollama on the server', kind: 'openai-compatible', baseUrl: `${ol.url}/v1`, local: true };
  app.settings.update({ providers: [config], defaultProviderId: 'srv', defaultModel: 'qwen3.5:4b', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-01T00:00:00Z' });
  app.modelContext = new ModelContextStore(dir, () => new Date());
  app.modelContext.hardwareKnown = true;
  if (o.here) app.modelContext.vramGb = o.here;
  app.providerFactory = (c) => new OpenAICompatibleProvider(c);
  const conv = app.store.createConversation();
  if (o.mode) app.store.updateConversation(conv.id, { mode: o.mode });
  const evs: ChatEvent[] = [];
  for await (const ev of runTurn(app, conv.id, o.text, new AbortController().signal)) evs.push(ev);
  const sent = ol.chats[0]!;
  const system = sent.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const names = (sent.tools ?? []).map((x) => x.function.name);
  return { sent, system, names, toolChars: JSON.stringify(sent.tools ?? []).length, evs };
}

test('the budget: only a context of 8k or less is small; 45% of it for instructions and tools', () => {
  assert.equal(smallPromptChars(undefined), undefined, 'not an Ollama daemon');
  assert.equal(smallPromptChars(16_384), undefined);
  assert.equal(smallPromptChars(32_768), undefined);
  assert.equal(smallPromptChars(8_192), Math.floor(8_192 * 0.45 * 4));
  assert.equal(smallPromptChars(4_096), Math.floor(4_096 * 0.45 * 4));
});

test('a plain chat turn on the processor: the call stays at 8k, the prompt fits the budget, the safety parts are all there', async (t) => {
  const r = await turn(t, { vram: 0, text: 'hello, how was your day?' });
  assert.equal(r.sent.options.num_ctx, 8_192, 'not raised to 16k');
  assert.ok(r.system.length + r.toolChars <= ceiling, `${r.system.length} + ${r.toolChars} chars`);
  for (const must of ['## Staying in character', 'Honesty rule', '## Boundaries', '## When Alex is going through something hard', 'crisis line', '## Important for this reply', '## Right now', '## What you can do']) assert.ok(r.system.includes(must), must);
  assert.ok(r.names.includes('find_tools'), 'the way to the other tools stays');
  // The names line lists exactly what is sent, and the rest are named in the directory.
  const line = /with tools: ([^.]+)\./.exec(r.system)?.[1]?.split(', ') ?? [];
  assert.deepEqual([...line].sort(), [...r.names].sort());
  assert.match(r.system, /More tools are ready if you need them; call find_tools/);
  assert.ok(!r.names.includes('shell') && !r.names.includes('write_file'), 'no file tools for a chat hello');
  assert.ok(!/## Looking things up on the web/.test(r.system), 'no guide for a tool that is not offered');
  assert.equal(r.evs.filter((e) => e.type === 'error').length, 0);
});

test('a coding turn on the processor: 8k, the coding steps and the file tools stay', async (t) => {
  const r = await turn(t, { vram: 0, mode: 'coding', text: 'fix the failing test in parser.ts' });
  assert.equal(r.sent.options.num_ctx, 8_192);
  assert.ok(r.system.length + r.toolChars <= ceiling, `${r.system.length} + ${r.toolChars} chars`);
  assert.match(r.system, /## Coding mode/);
  for (const n of ['read_file', 'edit_file', 'write_file', 'shell', 'search', 'list_dir', 'find_tools', 'remind', 'todo']) assert.ok(r.names.includes(n), n);
});

test('a tool the message names is kept; a crisis message keeps all the danger guidance', async (t) => {
  const r = await turn(t, { vram: 0, text: 'remind me tomorrow at 9 to call the dentist' });
  assert.equal(r.sent.options.num_ctx, 8_192);
  assert.ok(r.names.includes('remind'));
  const c = await turn(t, { vram: 0, text: "I can't do this anymore, I have the pills here and tonight it ends" });
  assert.equal(c.sent.options.num_ctx, 8_192);
  assert.match(c.system, /## When Alex is going through something hard/);
  assert.match(c.system, /## Important for this reply/);
});

test('on a graphics card (a bigger context) nothing is cut: every tool and section as before', async (t) => {
  const r = await turn(t, { vram: 4.2, here: 32, text: 'hello, how was your day?' });
  assert.ok(r.sent.options.num_ctx > 8_192);
  assert.ok(r.names.includes('shell') && r.names.includes('web_fetch') && r.names.includes('remind'), r.names.join(','));
  assert.ok(!r.names.includes('find_tools'), 'the short list stays off for a small tool set');
  assert.match(r.system, /## Looking things up on the web/);
});

test('fitSections: optional sections go first, in order; who she is and every safety part stay even when over', () => {
  const sys = [
    'You are Sara, 29.',
    '## Who you are\n- x',
    '## Staying in character\n- Honesty rule',
    '## Boundaries\n- adults only',
    '## When Alex is going through something hard\n- crisis line',
    '## Your life\n' + 'l'.repeat(400),
    '## Getting facts right\n' + 'f'.repeat(400),
    '## What you\'re into lately\n' + 't'.repeat(400),
    '## Important for this reply\n- adult mode is off',
  ].join('\n\n');
  const a = fitSections(sys, sys.length - 300);
  assert.ok(!a.includes("## What you're into lately") && a.includes('## Your life') && a.includes('## Getting facts right'), 'the first optional one only');
  const b = fitSections(sys, 10);
  for (const must of ['You are Sara', '## Who you are', '## Staying in character', '## Boundaries', '## When Alex is going through something hard', '## Important for this reply']) assert.ok(b.includes(must), must);
  assert.ok(!b.includes('## Your life') && !b.includes('## Getting facts right'));
  assert.equal(fitSections(sys, sys.length), sys, 'fits: unchanged');
});

test('trimOffered: unnamed pins first, then the core from its end; stop_job, the best matches and find_tools stay', () => {
  const tool = (name: string, size = 600): Tool => ({ spec: { name, description: `${name} ${'d'.repeat(size)}`, parameters: { type: 'object', properties: {} } }, defaultPermission: 'auto', summarize: () => name, run: async () => '' }) as Tool;
  const tools = ['todo', 'note', 'remind', 'recall', 'stop_job', 'job_status', 'ssh_revoke_key', 'gmail_search', 'gmail_read', 'gmail_send', 'find_tools'].map((n) => tool(n));
  const input: LeanInput = { text: 'search my gmail for the invoice', mode: 'chat', local: true, turnId: 1, ownerTurnIds: [1], force: 'on' };
  const tt = leanFor(DEFAULT_LEAN.tools, tools, input);
  const before = tt.offeredNames(tools);
  assert.ok(before.includes('gmail_search') && before.includes('recall'));
  const max = ['stop_job', 'gmail_search', 'gmail_read', 'find_tools', 'todo'].reduce((n, x) => n + specChars(tool(x).spec), 0);
  const dropped = trimOffered(tt, tools, max, input.text);
  const now = tt.offeredNames(tools);
  assert.deepEqual(dropped.slice(0, 2).sort(), ['job_status', 'ssh_revoke_key'], `unnamed pins first: ${dropped.join(',')}`);
  assert.ok(dropped.indexOf('recall') < dropped.indexOf('note'), `core from its end: ${dropped.join(',')}`);
  for (const n of ['stop_job', 'find_tools', 'gmail_search']) assert.ok(now.includes(n), n);
  // A pin the message names is kept like any good match.
  const tt2 = leanFor(DEFAULT_LEAN.tools, tools, { ...input, text: 'revoke the ssh key you made' });
  trimOffered(tt2, tools, max, 'revoke the ssh key you made');
  assert.ok(tt2.offeredNames(tools).includes('ssh_revoke_key'));
  assert.ok(tt.isEligible('recall') && /recall/.test(tt.directory()), 'left out, still findable');
  assert.ok(tt.offeredSpecs(tools).reduce((n, s) => n + specChars(s), 0) <= max);
  assert.equal(SMALL_PROMPT.keepBest, 2);
});

test('a coding chat keeps its everyday tools (files, commands, to-dos, reminders); a plain chat has none and goes by match', () => {
  const tool = (name: string, size = 1_500): Tool => ({ spec: { name, description: `${name} ${'d'.repeat(size)}`, parameters: { type: 'object', properties: {} } }, defaultPermission: 'auto', summarize: () => name, run: async () => '' }) as Tool;
  const names = ['list_dir', 'read_file', 'write_file', 'edit_file', 'search', 'find_files', 'shell', 'code_map', 'git', 'web_fetch', 'todo', 'remind', 'note', 'stop_job', 'job_status', 'find_tools'];
  const tools = names.map((n) => tool(n));
  const lean = (mode: 'chat' | 'coding') => leanFor(DEFAULT_LEAN.tools, tools, { text: 'what does the parser do', mode, local: false, turnId: 1, ownerTurnIds: [1], force: 'on' });
  const tt = lean('coding');
  assert.deepEqual(everydayFor(tt, true), ['read_file', 'edit_file', 'write_file', 'shell', 'search', 'list_dir', 'todo', 'remind']);
  const r = fitSmallPrompt(() => 'You are Sara.\n\n## Boundaries\n- adults only', tt, tools, smallPromptChars(8_192)!, 'what does the parser do', true);
  const sent = tt.offeredNames(tools);
  for (const n of [...everydayFor(tt, true), 'find_tools', 'stop_job']) assert.ok(sent.includes(n), `${n} kept`);
  for (const n of ['git', 'code_map', 'job_status']) assert.ok(!sent.includes(n), `${n} gave way`);
  const size = tt.offeredSpecs(tools).reduce((n, x) => n + specChars(x), 0) + r.system.length;
  assert.ok(size <= Math.floor(8_192 * SMALL_PROMPT.everydayShare * 4), `${size} chars: within 55%`);
  assert.deepEqual(everydayFor(lean('chat')), [], 'a plain chat: match only');
});
