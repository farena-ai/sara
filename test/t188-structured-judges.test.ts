// T188: structured answers for more judges (the claim verdict, the in-character rating, the threat
// reviewer), sent where the service holds them, with the old free-text parsers as the fallback; and
// Claude's words between tool calls (`thinking.display: "updates"`) on a key. Fake servers only.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { AnthropicProvider } from '../src/providers/anthropic.ts';
import { OpenAICompatibleProvider, resetOllamaContext } from '../src/providers/openai-compatible.ts';
import { claudeExtras, progressUpdates, PROGRESS_BETA, PROGRESS_CUT } from '../src/providers/claude-traits.ts';
import type { StreamEvent } from '../src/providers/types.ts';
import { noteOllamaDaemon, resetDaemonHardware } from '../src/model-context.ts';
import { claimAsker, resetSchemaRefusals, schemaHeld } from '../src/judge-schema.ts';
import { CLAIM_VERDICT_SCHEMA, confirmClaims, type UnsureClaim } from '../src/receipts.ts';
import { DRIFT_ANSWER, rateInCharacter } from '../src/drift.ts';
import { askModel } from '../src/security/pass.ts';
import { THREAT_SCHEMA, threatsIn } from '../src/security/threats.ts';
import { listen, readBody } from './helpers.ts';

const sse = (events: unknown[]): string => events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
const claudeText = (text: string) =>
  sse([
    { type: 'message_start', message: { usage: { input_tokens: 10 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } },
    { type: 'message_stop' },
  ]);
// A tool step on the newest models: a progress note (a thinking block with text under "updates"), the call.
const thinkBlock = (index: number, text: string, sig: string) => [
  { type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '', signature: '' } },
  ...(text ? [{ type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: text } }] : []),
  { type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: sig } },
  { type: 'content_block_stop', index },
];
const NOTE_THEN_TOOL = sse([
  { type: 'message_start', message: { usage: { input_tokens: 10 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'On it.' } },
  { type: 'content_block_stop', index: 0 },
  ...thinkBlock(1, '', 'SIG-REASON'),
  ...thinkBlock(2, 'The config is in a.md; reading it next.', 'SIG-NOTE'),
  ...thinkBlock(3, PROGRESS_CUT, 'SIG-CUT'),
  { type: 'content_block_start', index: 4, content_block: { type: 'tool_use', id: 'tu_1', name: 'read_file' } },
  { type: 'content_block_delta', index: 4, delta: { type: 'input_json_delta', partial_json: '{"path":"a.md"}' } },
  { type: 'content_block_stop', index: 4 },
  { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 40 } },
  { type: 'message_stop' },
]);

const SENTENCE = 'I deleted the old logs from the server.';
const YES = { answer: 'yes', sure: 'high', evidence: 'deleted the old logs' };
const NO = { answer: 'no', sure: 'low', evidence: '' };
/** What a held model returns (the JSON alone) and what a loose one says (chatter around fenced JSON). */
const shaped = (v: unknown) => JSON.stringify(v);
const loose = (v: unknown) => `Sure, here is my verdict:\n\`\`\`json\n${JSON.stringify(v, null, 2)}\n\`\`\`\nHope that helps.`;

// ---- the fake Claude API ----
let claudeAnswer = shaped(YES);
const claudeSeen: { body: Record<string, unknown>; beta?: string }[] = [];
const claude = await listen(async (req, res) => {
  const body = JSON.parse(await readBody(req)) as Record<string, unknown>;
  claudeSeen.push({ body, beta: req.headers['anthropic-beta'] as string | undefined });
  const format = (body.output_config as { format?: unknown } | undefined)?.format;
  const display = (body.thinking as { display?: string } | undefined)?.display;
  // An older model on this account: the shape is refused.
  if (body.model === 'claude-sonnet-4-5' && format) {
    res.writeHead(400, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'output_config.format: structured outputs are not available for this request' } }));
  }
  // A model or account that does not know "updates" yet.
  if (body.model === 'claude-fable-5' && display === 'updates') {
    res.writeHead(400, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'thinking.display: Input should be "summarized" or "omitted"' } }));
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const tools = (body.tools as unknown[] | undefined)?.length && !JSON.stringify(body.messages).includes('tool_result');
  res.end(tools ? NOTE_THEN_TOOL : claudeText(claudeAnswer));
});
// ---- the fake Ollama daemon (and, by its address, another OpenAI-compatible server) ----
let ollamaAnswer = loose(YES);
const ollamaSeen: { url: string; body: Record<string, unknown> }[] = [];
const ollama = await listen(async (req, res) => {
  const raw = await readBody(req);
  if (req.url === '/api/ps') return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: [] }));
  if (req.url !== '/v1/chat/completions' && req.url !== '/api/chat') return void res.writeHead(404).end('not found');
  const body = JSON.parse(raw) as Record<string, unknown>;
  ollamaSeen.push({ url: req.url, body });
  if (body.model === 'old-llama' && (body.response_format || body.format)) {
    res.writeHead(400, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: { message: 'invalid response_format: json_schema not supported' } }));
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: ollamaAnswer } }] })}\n\n`);
  res.end('data: [DONE]\n\n');
});
after(() => {
  claude.server.close();
  ollama.server.close();
  resetOllamaContext();
  resetDaemonHardware();
});
resetOllamaContext();
resetDaemonHardware();
noteOllamaDaemon(`${ollama.url}/v1`);

const anthropic = (id = 'a') => new AnthropicProvider({ id, label: 'Anthropic', kind: 'anthropic', baseUrl: `${claude.url}/v1` }, 'ak-test');
const daemon = new OpenAICompatibleProvider({ id: 'o', label: 'Ollama', kind: 'openai-compatible', baseUrl: `${ollama.url}/v1`, local: true });
const other = new OpenAICompatibleProvider({ id: 'x', label: 'Other', kind: 'openai-compatible', baseUrl: `${ollama.url.replace('127.0.0.1', 'localhost')}/v1` });
const unsure: UnsureClaim[] = [{ sentence: SENTENCE, kind: 'action' }];
const lastFormat = () => (claudeSeen.at(-1)!.body.output_config as { format?: unknown } | undefined)?.format;

test('T188: which services hold an answer to a schema', () => {
  assert.equal(schemaHeld({ kind: 'anthropic', baseUrl: '' }, 'claude-opus-5-5'), true);
  assert.equal(schemaHeld({ kind: 'anthropic', baseUrl: '' }, 'claude-3-5-sonnet-20241022'), false, 'a Claude model before structured outputs');
  assert.equal(schemaHeld(daemon.config, 'qwen3:8b'), true, 'a model the daemon runs itself');
  assert.equal(schemaHeld(daemon.config, 'gpt-oss:120b-cloud'), false, 'a :cloud model only takes it as a hint (T146)');
  assert.equal(schemaHeld({ kind: 'openai-compatible', baseUrl: 'https://ollama.com/v1' }, 'gpt-oss:120b'), false, "Ollama's cloud API");
  assert.equal(schemaHeld(other.config, 'm'), false, 'another server: what it accepts is unknown');
  assert.equal(schemaHeld({ kind: 'chatgpt', baseUrl: '' }, 'gpt-5.2'), false);
});

test('T188 claim judge: the verdict is the same shaped or loose, yes and no, on every service', async () => {
  resetSchemaRefusals();
  for (const verdict of [YES, NO]) {
    claudeAnswer = shaped(verdict);
    ollamaAnswer = loose(verdict);
    const viaClaude = await confirmClaims(claimAsker(anthropic(), 'claude-opus-5-5'), unsure);
    assert.deepEqual(lastFormat(), { type: 'json_schema', schema: CLAIM_VERDICT_SCHEMA }, 'Claude on a key gets the shape');
    const viaDaemon = await confirmClaims(claimAsker(daemon, 'qwen3:8b'), unsure);
    assert.deepEqual(ollamaSeen.at(-1)!.body.response_format, { type: 'json_schema', json_schema: { name: 'answer', schema: CLAIM_VERDICT_SCHEMA } }, 'a model the daemon runs gets the shape');
    const viaCloud = await confirmClaims(claimAsker(daemon, 'gpt-oss:120b-cloud'), unsure);
    assert.equal('response_format' in ollamaSeen.at(-1)!.body, false, 'a :cloud model gets the prompt alone');
    const viaOther = await confirmClaims(claimAsker(other, 'm'), unsure);
    assert.equal('response_format' in ollamaSeen.at(-1)!.body, false);
    assert.deepEqual(viaDaemon, viaClaude);
    assert.deepEqual(viaCloud, viaClaude);
    assert.deepEqual(viaOther, viaClaude);
    assert.equal(viaClaude.length, verdict === YES ? 1 : 0);
  }
  // The same loose answer from Claude (a model that wrote around the JSON anyway) is still read.
  claudeAnswer = loose(YES);
  assert.equal((await confirmClaims(claimAsker(anthropic(), 'claude-opus-5-5'), unsure)).length, 1);
});

test('T188 claim judge: a service that refuses the shape gets the prompt alone, and keeps getting it', async () => {
  resetSchemaRefusals();
  claudeAnswer = loose(YES);
  const before = claudeSeen.length;
  const got = await confirmClaims(claimAsker(anthropic('old'), 'claude-sonnet-4-5'), unsure, 30_000);
  assert.equal(got.length, 1, 'no answer lost');
  const calls = claudeSeen.slice(before);
  assert.equal(calls.length, 2);
  assert.ok((calls[0]!.body.output_config as { format?: unknown }).format, 'first try: with the shape');
  assert.equal((calls[1]!.body.output_config as { format?: unknown } | undefined)?.format, undefined, 'then without');
  await confirmClaims(claimAsker(anthropic('old'), 'claude-sonnet-4-5'), unsure, 30_000);
  assert.equal(claudeSeen.length, before + 3, 'the next question goes without it straight away');
  assert.equal(lastFormat(), undefined);
  // An Ollama daemon model that refuses it: the same.
  ollamaAnswer = loose(YES);
  const n = ollamaSeen.length;
  assert.equal((await confirmClaims(claimAsker(daemon, 'old-llama'), unsure, 30_000)).length, 1);
  assert.equal(ollamaSeen.length, n + 2);
  assert.equal('response_format' in ollamaSeen.at(-1)!.body, false);
});

test('T188 in-character judge: the same rating shaped or loose; the shape goes where it is held', async () => {
  resetSchemaRefusals();
  const rating = { score: 6, note: 'too formal for her' };
  claudeAnswer = shaped(rating);
  ollamaAnswer = `Rating:\n${JSON.stringify(rating)}`;
  const a = await rateInCharacter(anthropic(), 'claude-haiku-5-5', 'rate this');
  assert.deepEqual(lastFormat(), { type: 'json_schema', schema: DRIFT_ANSWER });
  const b = await rateInCharacter(other, 'm', 'rate this');
  assert.deepEqual(a, { score: 6, note: 'too formal for her' });
  assert.deepEqual(b, a);
});

test('T188 threat reviewer: asks for its shape, reads the same threats either way, and falls back on a refusal', async () => {
  resetSchemaRefusals();
  const threats = { threats: [{ entry: 'E1', sink: { file: 'src/a.ts', line: 3, quote: 'exec(q)' }, path: ['E1 handler', 'exec'], kind: 'shell', severity: 'high', title: 'shell from a query', advice: 'use execFile' }] };
  claudeAnswer = shaped(threats);
  const ctl = new AbortController();
  const viaClaude = await askModel([{ provider: anthropic(), model: 'claude-opus-5-5' }], [{ role: 'user', content: 'review' }], 2000, ctl.signal, { schema: THREAT_SCHEMA });
  assert.deepEqual(lastFormat(), { type: 'json_schema', schema: THREAT_SCHEMA });
  ollamaAnswer = loose(threats);
  const viaOther = await askModel([{ provider: other, model: 'm' }], [{ role: 'user', content: 'review' }], 2000, ctl.signal, { schema: THREAT_SCHEMA });
  assert.deepEqual(threatsIn(viaClaude.text), threats.threats);
  assert.deepEqual(threatsIn(viaOther.text), threatsIn(viaClaude.text));
  // A daemon model that refuses the shape: the same model answers without it (not the next in the chain).
  const n = ollamaSeen.length;
  const refused = await askModel([{ provider: daemon, model: 'old-llama' }], [{ role: 'user', content: 'review' }], 2000, ctl.signal, { schema: THREAT_SCHEMA });
  assert.deepEqual(threatsIn(refused.text), threats.threats);
  assert.equal(ollamaSeen.length, n + 2);
  assert.equal(refused.model, 'Ollama · old-llama');
});

// ---- her words between tool calls ----

const TOOLS = [{ name: 'read_file', description: 'read', parameters: { type: 'object', properties: { path: { type: 'string' } } } }];
const run = async (p: AnthropicProvider, model: string, tools = true): Promise<StreamEvent[]> => {
  const out: StreamEvent[] = [];
  for await (const ev of p.stream({ model, messages: [{ role: 'user', content: 'look at a.md' }], ...(tools ? { tools: TOOLS } : {}) })) out.push(ev);
  return out;
};
const words = (evs: StreamEvent[]) => evs.filter((e): e is Extract<StreamEvent, { type: 'text' }> => e.type === 'text').map((e) => e.text).join('');

test('T188 updates: which models send their notes as thinking, and when they are asked for', () => {
  for (const m of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5', 'claude-fable-5-2', 'claude-mythos-5-1']) assert.equal(progressUpdates(m), true, m);
  for (const m of ['claude-opus-5', 'claude-sonnet-5', 'claude-haiku-5-5', 'claude-opus-4-8', 'claude-mythos-5', 'glm-4.6']) assert.equal(progressUpdates(m), false, m);
  const x = (req: Parameters<typeof claudeExtras>[0]) => claudeExtras(req, 32_000, '', true).thinking;
  assert.deepEqual(x({ model: 'claude-opus-5-5', tools: TOOLS }), { type: 'adaptive', display: 'updates' });
  assert.deepEqual(x({ model: 'claude-opus-5-5', tools: TOOLS, reasoning: 'high' }), { type: 'adaptive', display: 'updates' });
  assert.equal(x({ model: 'claude-opus-5-5' }), undefined, 'no tools, no long job: nothing asked');
  assert.equal(x({ model: 'claude-opus-5-5', tools: TOOLS, reasoning: 'none' }), undefined, 'background chores stay as they were');
  assert.equal(x({ model: 'claude-opus-5', tools: TOOLS }), undefined, 'older models send their notes as text');
  assert.equal(claudeExtras({ model: 'claude-opus-5-5', tools: TOOLS }, 32_000).thinking, undefined, 'off unless the provider asks');
});

test('T188 updates: her note between tool calls shows as her words; the thinking still goes back unchanged', async () => {
  const p = anthropic('u');
  const evs = await run(p, 'claude-opus-5-5');
  const sent = claudeSeen.at(-1)!;
  assert.deepEqual(sent.body.thinking, { type: 'adaptive', display: 'updates' });
  assert.equal(sent.beta, PROGRESS_BETA);
  assert.equal(words(evs), 'On it.\n\nThe config is in a.md; reading it next.\n\n', 'the cut-off placeholder and the empty reasoning block are not shown');
  const kept = evs.find((e) => e.type === 'thinking') as Extract<StreamEvent, { type: 'thinking' }>;
  assert.deepEqual(
    (kept.kept.blocks as { signature: string }[]).map((b) => b.signature),
    ['SIG-REASON', 'SIG-NOTE', 'SIG-CUT'],
  );
  assert.equal(evs.filter((e) => e.type === 'tool_call').length, 1);
  // No tools: no beta, no display.
  await run(p, 'claude-opus-5-5', false);
  assert.equal(claudeSeen.at(-1)!.beta, undefined);
  assert.equal(claudeSeen.at(-1)!.body.thinking, undefined);
});

test('T188 updates: an API that refuses "updates" gets the step again without it, and is not asked again', async () => {
  const p = anthropic('f');
  const n = claudeSeen.length;
  const evs = await run(p, 'claude-fable-5');
  assert.equal(claudeSeen.length, n + 2);
  assert.equal(claudeSeen.at(-1)!.beta, undefined);
  assert.equal((claudeSeen.at(-1)!.body.thinking as { display?: string } | undefined)?.display, undefined);
  assert.equal(evs.filter((e) => e.type === 'tool_call').length, 1, 'the step still ran');
  assert.equal(words(evs), 'On it.', 'without "updates" a note in a thinking block is not shown (as before)');
  await run(p, 'claude-fable-5');
  assert.equal(claudeSeen.length, n + 3, 'straight away without it from then on');
});
