// T194: structured answers, round two. The label judge, the background calls (src/life.ts complete,
// src/cheap.ts cheapCall) and the extractors on them (people from notes, the weekly look back, a
// group chat's running summary and weekly memory, the research plan, /learn's searches, the inbox
// mail reader) send their shape where the service holds it, read the same result either way, and
// fall back to the prompt alone on a refusal. Also: a fenced bare JSON list is read as a list, and
// the Claude CLI gets --json-schema for judges. Fake servers and a fake CLI only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { AnthropicProvider } from '../src/providers/anthropic.ts';
import { OpenAICompatibleProvider, resetOllamaContext } from '../src/providers/openai-compatible.ts';
import { CliAgentProvider } from '../src/providers/cli-agent.ts';
import type { ProviderConfig } from '../src/providers/types.ts';
import { noteOllamaDaemon, resetDaemonHardware } from '../src/model-context.ts';
import { askLabel, askShaped, LABEL_SCHEMA, LABEL_SHAPED_TOKENS, labelIn, resetSchemaRefusals, schemaHeld } from '../src/judge-schema.ts';
import { CLAIM_VERDICT_SCHEMA } from '../src/receipts.ts';
import { judgeClaims } from '../src/chat.ts';
import { complete } from '../src/life.ts';
import { cheapCall } from '../src/cheap.ts';
import { jsonIn } from '../src/security/pass.ts';
import { BACKFILL_SCHEMA, parseBackfill } from '../src/people-backfill.ts';
import { REFLECTION_SCHEMA, WeeklyWorker } from '../src/weekly.ts';
import { FOLD_SCHEMA, parseFold, parseSummary, SUMMARY_SCHEMA } from '../src/bridges/keepup.ts';
import { cleanPlan, PLAN_SCHEMA } from '../src/research.ts';
import { SEARCHES_SCHEMA } from '../src/learn.ts';
import { findingFromModel, MAIL_SCHEMA } from '../src/inbox/classify.ts';
import { listen, makeApp, readBody, tempDir, type TestApp } from './helpers.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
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
/** What a held model returns (the JSON alone) and what a loose one says (chatter around fenced JSON). */
const shaped = (v: unknown) => JSON.stringify(v);
const loose = (v: unknown) => `Sure, here it is:\n\`\`\`json\n${JSON.stringify(v, null, 2)}\n\`\`\`\nHope that helps.`;

// ---- the fake Claude API: claude-sonnet-4-5 refuses the shape ----
let claudeAnswer = '';
const claudeSeen: Record<string, unknown>[] = [];
const claude = await listen(async (req, res) => {
  const body = JSON.parse(await readBody(req)) as Record<string, unknown>;
  claudeSeen.push(body);
  if (body.model === 'claude-sonnet-4-5' && (body.output_config as { format?: unknown } | undefined)?.format) {
    res.writeHead(400, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'output_config.format: structured outputs are not available for this request' } }));
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.end(claudeText(claudeAnswer));
});
// ---- a fake Ollama daemon (old-llama refuses the shape), and by its other name another server ----
let ollamaAnswer = '';
const ollamaSeen: Record<string, unknown>[] = [];
const ollama = await listen(async (req, res) => {
  const raw = await readBody(req);
  if (req.url === '/api/ps') return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: [] }));
  if (req.url !== '/v1/chat/completions') return void res.writeHead(404).end('not found');
  const body = JSON.parse(raw) as Record<string, unknown>;
  ollamaSeen.push(body);
  if (body.model === 'old-llama' && body.response_format) {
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

const CLAUDE_CFG: ProviderConfig = { id: 'c', label: 'Claude', kind: 'anthropic', baseUrl: `${claude.url}/v1` };
const DAEMON_CFG: ProviderConfig = { id: 'o', label: 'Ollama', kind: 'openai-compatible', baseUrl: `${ollama.url}/v1`, local: true };
const OTHER_CFG: ProviderConfig = { id: 'x', label: 'Other', kind: 'openai-compatible', baseUrl: `${ollama.url.replace('127.0.0.1', 'localhost')}/v1` };
const make = (c: ProviderConfig) => (c.kind === 'anthropic' ? new AnthropicProvider(c, 'ak-test') : new OpenAICompatibleProvider(c));
const lastFormat = () => (claudeSeen.at(-1)!.output_config as { format?: unknown } | undefined)?.format;

/** A test app whose models are the fake servers above (real provider code, fake services). */
function appOn(t: { after: (fn: () => void) => void }, providerId: 'c' | 'o' | 'x', model: string): TestApp {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-01T12:00:00Z') });
  app.providerFactory = (config) => make(config);
  app.settings.update({ providers: [CLAUDE_CFG, DAEMON_CFG, OTHER_CFG], defaultProviderId: providerId, defaultModel: model, ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: '2026-12-01T00:00:00Z' });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return app;
}

test('T194 jsonIn: a fenced bare JSON list is read as the list (one object in it too); objects as before', () => {
  const F = '```';
  assert.deepEqual(jsonIn(`${F}json\n[{"file":"a.ts","line":3}]\n${F}`), [{ file: 'a.ts', line: 3 }], 'was read as its one object');
  assert.deepEqual(jsonIn('[{"a":1}]'), [{ a: 1 }]);
  assert.deepEqual(jsonIn(`Here:\n${F}json\n[{"a":1},{"b":2}]\n${F}`), [{ a: 1 }, { b: 2 }]);
  assert.deepEqual(jsonIn(`${F}json\n{"findings":[{"a":1}]}\n${F}`), { findings: [{ a: 1 }] }, 'an object with a list inside is still the object');
  assert.deepEqual(jsonIn('See [1] below. {"edits":[]}'), { edits: [] }, 'brackets in words before an object do not hide it');
  assert.equal(jsonIn('no json here'), undefined);
});

test('T194 which services hold a shape: the Claude CLI does (--json-schema), the Grok CLI does not', () => {
  assert.equal(schemaHeld({ kind: 'claude-code', baseUrl: '' }, 'sonnet'), true);
  assert.equal(schemaHeld({ kind: 'grok-cli', baseUrl: '' }, 'grok-4'), false);
});

test('T194 Claude CLI: a judge sends --json-schema where the CLI documents it, and nothing to an older CLI', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const log = join(dir, 'fake-log.json');
  const cli = (help: string) =>
    new CliAgentProvider(
      { id: `claude-sub-${help.length}`, label: 'Claude', kind: 'claude-code', baseUrl: '' },
      { kind: 'claude', bin: process.execPath, binArgs: ['--disable-warning=ExperimentalWarning', join(ROOT, 'test', 'fixtures', 'fake-claude.ts')], home: join(dir, 'home'), tmpDir: join(dir, 'tmp'), env: () => ({ FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_HELP: help }), tools: false },
    );
  const ask = (p: CliAgentProvider) => askShaped(p, { model: 'sonnet', messages: [{ role: 'system', content: 'Judge.' }, { role: 'user', content: 'x' }], maxTokens: 160, reasoning: 'none' }, CLAIM_VERDICT_SCHEMA);
  const args = () => (JSON.parse(readFileSync(log, 'utf8')) as { args: string[] }).args;
  const knows = await ask(cli('Options:\n  --json-schema <schema>  JSON Schema for structured output validation.\n'));
  assert.equal(knows.shaped, true);
  assert.deepEqual(JSON.parse(args()[args().indexOf('--json-schema') + 1]), CLAIM_VERDICT_SCHEMA);
  const old = await ask(cli('Options:\n  --model <model>\n'));
  assert.equal(args().includes('--json-schema'), false, 'an older CLI: the prompt alone, read as before');
  assert.match(old.text, /^echo: /);
});

test('T194 label judge: "2 FILE" and {"sentence":2,"label":"FILE"} read the same; NONE is nothing', () => {
  assert.deepEqual(labelIn('2 FILE'), { n: 2, label: 'FILE' });
  assert.deepEqual(labelIn('{"sentence": 2, "label": "FILE"}'), labelIn('2 FILE'));
  assert.deepEqual(labelIn('{"sentence":12,"label":"REMINDER"}'), labelIn('12. reminder'));
  assert.equal(labelIn('NONE'), undefined);
  assert.equal(labelIn('{"sentence": 0, "label": "NONE"}'), undefined);
  assert.equal(labelIn('{"sentence": 3, "label": "BAKE"}'), undefined);
});

test('T194 label judge: shaped where held (with room for it), the same claim either way, a refusal asked without', async (t) => {
  resetSchemaRefusals();
  const reply = 'Good morning! I saved the notes to notes.md for you. Anything else?';
  // Claude on a key: the shape and room for it; the answer comes as JSON.
  claudeAnswer = shaped({ sentence: 2, label: 'FILE' });
  const viaClaude = appOn(t, 'c', 'claude-opus-5-5');
  viaClaude.settings.update({ safetyClassifier: { providerId: 'c', model: 'claude-opus-5-5' } });
  const a = await judgeClaims(viaClaude, reply, []);
  assert.deepEqual(lastFormat(), { type: 'json_schema', schema: LABEL_SCHEMA });
  assert.equal(claudeSeen.at(-1)!.max_tokens !== 8, true, 'more than the 8 tokens the words need');
  // Another server: the words, as before (8 tokens, no shape).
  ollamaAnswer = '2 FILE';
  const viaOther = appOn(t, 'x', 'm');
  viaOther.settings.update({ safetyClassifier: { providerId: 'x', model: 'm' } });
  const b = await judgeClaims(viaOther, reply, []);
  assert.equal('response_format' in ollamaSeen.at(-1)!, false);
  assert.equal(ollamaSeen.at(-1)!.max_tokens ?? ollamaSeen.at(-1)!.max_completion_tokens, 8);
  assert.equal(a.length, 1);
  assert.deepEqual(b, a, 'the same claim from the shaped answer and the words');
  // A model that refuses the shape: asked once more without it (8 tokens), then never sent it again.
  claudeAnswer = '2 FILE';
  const n = claudeSeen.length;
  const p = make(CLAUDE_CFG);
  assert.equal(labelIn(await askLabel(p, 'claude-sonnet-4-5', [{ role: 'user', content: '1. x' }]))?.label, 'FILE');
  assert.equal(claudeSeen.length, n + 2);
  assert.equal(lastFormat(), undefined);
  await askLabel(p, 'claude-sonnet-4-5', [{ role: 'user', content: '1. x' }]);
  assert.equal(claudeSeen.length, n + 3, 'straight away without it');
  assert.ok(LABEL_SHAPED_TOKENS > 8);
});

test('T194 complete(): the shape goes where held, the same text comes back, and a refusal is asked again without it by the same model', async (t) => {
  resetSchemaRefusals();
  const people = { people: [{ name: 'Dana', relation: 'sister', notes: [1, 3] }, { name: 'Jeff', relation: '', notes: [2] }] };
  claudeAnswer = shaped(people);
  const app = appOn(t, 'c', 'claude-opus-5-5');
  const conv = app.store.createConversation({ title: 'Chat' });
  const out = await complete(app, conv, [{ role: 'user', content: 'notes' }], 700, 'background', undefined, BACKFILL_SCHEMA);
  assert.deepEqual(lastFormat(), { type: 'json_schema', schema: BACKFILL_SCHEMA });
  // Without a schema nothing changes.
  await complete(app, conv, [{ role: 'user', content: 'hi' }], 100);
  assert.equal(lastFormat(), undefined);
  // A loose answer from a server that is not sent the shape reads the same.
  ollamaAnswer = loose({ people: [{ name: 'Dana', relation: 'sister', notes: [1, 3] }, { name: 'Jeff', relation: null, notes: [2] }] });
  const other = appOn(t, 'x', 'm');
  const out2 = await complete(other, other.store.createConversation({ title: 'Chat' }), [{ role: 'user', content: 'notes' }], 700, 'background', undefined, BACKFILL_SCHEMA);
  assert.equal('response_format' in ollamaSeen.at(-1)!, false);
  assert.deepEqual(parseBackfill(out), parseBackfill(out2));
  assert.deepEqual(parseBackfill(out), [{ name: 'Dana', relation: 'sister', notes: [1, 3] }, { name: 'Jeff', relation: null, notes: [2] }], 'no relation ("" shaped, null loose) is null either way');
  // A daemon model that refuses: the same model answers without it, once; then straight away.
  ollamaAnswer = loose(people);
  const old = appOn(t, 'o', 'old-llama');
  const oc = old.store.createConversation({ title: 'Chat' });
  const n = ollamaSeen.length;
  assert.deepEqual(parseBackfill(await complete(old, oc, [{ role: 'user', content: 'notes' }], 700, 'background', undefined, BACKFILL_SCHEMA)), parseBackfill(out));
  assert.equal(ollamaSeen.length, n + 2);
  assert.ok(ollamaSeen.at(-2)!.response_format, 'first with the shape');
  assert.equal('response_format' in ollamaSeen.at(-1)!, false, 'then without');
  await complete(old, oc, [{ role: 'user', content: 'notes' }], 700, 'background', undefined, BACKFILL_SCHEMA);
  assert.equal(ollamaSeen.length, n + 3);
});

test('T194 weekly look back: the same patterns and replaced facts from a shaped answer and a loose one', async (t) => {
  resetSchemaRefusals();
  const run = async (providerId: 'c' | 'x', model: string, answer: (v: unknown) => string) => {
    const app = appOn(t, providerId, model);
    app.store.createConversation({ title: 'Chat' });
    const mem = app.memory!;
    const f1 = mem.add({ kind: 'fact', content: 'Alex lives in Austin.', conversationId: null, sourceMessageId: null, happenedOn: '2026-11-01' });
    const f2 = mem.add({ kind: 'fact', content: 'Alex moved to Denver.', conversationId: null, sourceMessageId: null, happenedOn: '2026-11-28' });
    const v = { noticed: ['Alex has been working late most nights this week.'], outdated: [{ old: f1.id, new: f2.id }] };
    if (providerId === 'c') claudeAnswer = answer(v);
    else ollamaAnswer = answer(v);
    const said = await new WeeklyWorker(app, mem, app.life).reflect(true);
    return { said, reflections: mem.list({ kind: 'reflection', limit: 10 }).map((m) => m.content), superseded: mem.get(f1.id)?.supersededBy };
  };
  const a = await run('c', 'claude-opus-5-5', shaped);
  assert.deepEqual(lastFormat(), { type: 'json_schema', schema: REFLECTION_SCHEMA });
  const b = await run('x', 'm', loose);
  assert.equal('response_format' in ollamaSeen.at(-1)!, false);
  assert.equal(a.said, 'noticed 1, replaced 1');
  assert.deepEqual(b, a);
});

test('T194 cheapCall(): the shape where held, the prompt alone elsewhere, a refusal asked again without it', async (t) => {
  resetSchemaRefusals();
  const app = appOn(t, 'c', 'claude-opus-5-5');
  const conv = app.store.createConversation({ title: 'Room' });
  const call = (provider: ProviderConfig, model: string) =>
    cheapCall(app, { source: 'room:1', purpose: 'room-summary', conv, model: 'quick', route: [{ provider: make(provider), model, from: 'default' }], messages: [{ role: 'system', content: 'sum up' }, { role: 'user', content: 'lines' }], maxTokens: 300, schema: SUMMARY_SCHEMA, cap: { runs: 50, tokens: 1_000_000 }, estTokens: 100 });
  const sum = { topic: 'weekend plans', threads: [{ topic: 'the hike', who: ['Dana', 'Ghost'], last: '10:42', open: true }], changed: 'They picked Saturday.', forHer: '' };
  claudeAnswer = shaped(sum);
  const a = await call(CLAUDE_CFG, 'claude-opus-5-5');
  assert.deepEqual(lastFormat(), { type: 'json_schema', schema: SUMMARY_SCHEMA });
  ollamaAnswer = loose(sum);
  const b = await call(OTHER_CFG, 'm');
  assert.equal('response_format' in ollamaSeen.at(-1)!, false);
  assert.ok(a.ok && b.ok);
  assert.deepEqual(parseSummary(a.text, ['Dana']), parseSummary(b.text, ['Dana']));
  assert.deepEqual(parseSummary(a.text, ['Dana'])!.threads[0]!.who, ['Dana'], 'names still checked against the lines');
  const n = ollamaSeen.length;
  const c = await call(DAEMON_CFG, 'old-llama');
  assert.ok(c.ok);
  assert.equal(ollamaSeen.length, n + 2);
  assert.equal('response_format' in ollamaSeen.at(-1)!, false);
  assert.deepEqual(parseSummary(c.text, ['Dana']), parseSummary(a.text, ['Dana']));
});

test('T194 the other extractors read the same result from the shaped answer and from loose words', () => {
  // A group chat's weekly memory.
  const fold = { summary: 'They planned a hike and a dinner.', topics: ['hike', 'dinner'], people: [{ name: 'Dana', notes: ['likes early starts'] }] };
  assert.deepEqual(parseFold(shaped(fold)), parseFold(loose(fold)));
  assert.equal(parseFold(shaped(fold))!.people.length, 1);
  // The research plan.
  const plan = { steps: [{ question: 'What does it cost?', searches: ['heat pump cost 2026'] }, { question: 'Is it worth it?', searches: ['heat pump savings cold climate'] }] };
  const read = (out: string) => cleanPlan(JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1)), 'heat pumps');
  assert.deepEqual(read(shaped(plan)), read(loose(plan)));
  assert.equal(read(shaped(plan)).steps.length, 2);
  // /learn's searches.
  const searches = { searches: ['solid state batteries', 'solid state batteries news'] };
  const list = (out: string) => (JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1)) as { searches: string[] }).searches;
  assert.deepEqual(list(shaped(searches)), list(loose(searches)));
  // The inbox mail reader: amounts are strings in the shape, numbers or strings in words.
  assert.deepEqual(findingFromModel(shaped({ kind: 'bill', payee: 'City Power', amount: '84.20', due: '2026-12-15' })), findingFromModel(loose({ kind: 'bill', payee: 'City Power', amount: 84.2, due: '2026-12-15' })));
  assert.ok(findingFromModel(shaped({ kind: 'bill', payee: 'City Power', amount: '$84.20', due: '2026-12-15' })));
  assert.equal(findingFromModel(shaped({ kind: 'none' })), undefined);
  // Every shape is one a strict service takes: objects closed, every listed field known.
  for (const s of [BACKFILL_SCHEMA, REFLECTION_SCHEMA, SUMMARY_SCHEMA, FOLD_SCHEMA, PLAN_SCHEMA, SEARCHES_SCHEMA, MAIL_SCHEMA, LABEL_SCHEMA]) {
    const walk = (o: Record<string, unknown>) => {
      if (o.type === 'object') {
        assert.equal(o.additionalProperties, false);
        const props = Object.keys(o.properties as object);
        for (const r of (o.required as string[]) ?? []) assert.ok(props.includes(r), r);
        for (const p of Object.values(o.properties as Record<string, Record<string, unknown>>)) walk(p);
      }
      if (o.type === 'array') walk(o.items as Record<string, unknown>);
    };
    walk(s);
  }
});
