// T149 (C33): Open Responses' POST /v1/responses/compact and the WebSocket transport. The model is the
// scripted fake (helpers.ts); a local provider writes the compaction summary (the /compact summariser).
// The cases follow the official compliance suite's compact and WebSocket cases (openresponses
// bin/compliance-test.ts): the compacted shape, a missing model, WebSocket responses, sequential
// turns, store:false continuation on the connection, a reconnect miss, a failed continuation that
// forgets the chain, and a compacted window as the base of a new WebSocket response.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { normLean } from '../src/lean.ts';
import type { ProviderConfig } from '../src/providers/types.ts';
import { createSaraServer } from '../src/server.ts';
import { connectWebSocket, type WsConnection } from '../src/ws.ts';
import { makeApp, ROOT, tempDir, text } from './helpers.ts';

const LOCAL: ProviderConfig = { id: 'l', label: 'Local', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', local: true, defaultModel: 'local-m' };
const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-30T15:00:00Z') };
const app = makeApp(dir, clock);
app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x', defaultModel: 'm' }, LOCAL], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', disclosureAcceptedAt: clock.now.toISOString() });
const auth = new OwnerAuth(dir, () => clock.now);
const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
let base = '';
let key = '';
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  key = auth.createApiKey('T149 test').token;
});
after(() => {
  server.close();
  app.store.close();
  cleanup();
});

type Item = { id: string; type: string; role?: string; content?: { type: string; text: string }[]; encrypted_content?: string; [k: string]: unknown };
type Compacted = { id: string; object: string; created_at: number; output: Item[]; usage: Record<string, unknown>; error?: { code: string; message: string } };
const post = async (path: string, body: unknown, k = key) => {
  const r = await fetch(`${base}/v1${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` }, body: JSON.stringify(body) });
  return { status: r.status, json: (await r.json()) as Compacted & Record<string, unknown> };
};
const convo = [
  { type: 'message', role: 'user', content: 'We agreed to launch on Tuesday and notify support first.' },
  { type: 'message', role: 'assistant', content: 'Understood. The launch is Tuesday, with support notified beforehand.' },
];
const allText = (i: number) => JSON.stringify(app.requests.at(i)!.messages);

test('compact: the compacted shape (user items, then one sealed compaction item, usage); one summary call on the local model', async () => {
  app.script.push(text('Alex and Sara agreed: launch Tuesday, support notified first.'));
  const n = app.requests.length;
  const r = await post('/responses/compact', { model: 'sara', prompt_cache_key: 'openresponses-compact-test', input: convo });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.object, 'response.compaction');
  assert.equal(typeof r.json.id, 'string');
  assert.ok(Number.isInteger(r.json.created_at));
  for (const k of ['input_tokens', 'output_tokens', 'total_tokens', 'input_tokens_details', 'output_tokens_details']) assert.ok(k in r.json.usage, k);
  assert.ok((r.json.usage.output_tokens as number) > 0);
  const types = r.json.output.map((i) => `${i.type}:${i.role ?? ''}`);
  assert.deepEqual(types, ['message:user', 'compaction:']);
  assert.equal(r.json.output[0].content![0].type, 'input_text');
  assert.equal(r.json.output[0].content![0].text, 'We agreed to launch on Tuesday and notify support first.');
  const item = r.json.output[1];
  assert.match(item.id, /^cmp_/);
  assert.match(item.encrypted_content!, /^noc1\./);
  assert.ok(!item.encrypted_content!.includes('Tuesday') && !Buffer.from(item.encrypted_content!.slice(5), 'base64url').toString('utf8').includes('Tuesday'), 'the summary is not readable in the item');
  // One cheap call, on the local model, with the conversation as data.
  assert.equal(app.requests.length, n + 1);
  assert.equal(app.requests.at(-1)!.model, 'local-m');
  assert.match(allText(-1), /launch on Tuesday/);
  assert.match(allText(-1), /short summary of the earlier part/);
});

test('compact: a missing model is a 400; unknown model 404; nothing to compact 400; no key 401', async () => {
  const missing = await post('/responses/compact', { input: [{ type: 'message', role: 'user', content: 'Compact this conversation.' }] });
  assert.ok([400, 422].includes(missing.status));
  assert.equal(missing.json.error!.code, 'missing_required_parameter');
  assert.equal((await post('/responses/compact', { model: 'gpt-nope', input: 'x' })).status, 404);
  assert.equal((await post('/responses/compact', { model: 'sara', input: [{ type: 'message', role: 'system', content: 'only instructions' }] })).status, 400);
  assert.equal((await post('/responses/compact', { model: 'sara', input: 'hi' }, 'sara_dev.nope')).status, 401);
  const get = await fetch(`${base}/v1/responses/compact`, { headers: { authorization: `Bearer ${key}` } });
  assert.equal(get.status, 405);
});

test('compact → respond: the compaction item goes back in as input and she reads the summary as a note; a changed item or another key is refused', async () => {
  app.script.push(text('Launch Tuesday; the code word is slate.'));
  const c = await post('/responses/compact', { model: 'sara', input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Remember the compaction code word: slate.' }] }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'OK.' }] }, { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Compress this conversation for later continuation.' }] }] });
  assert.equal(c.status, 200);
  assert.deepEqual(c.json.output.filter((i) => i.type === 'message').map((i) => i.content![0].text), ['Remember the compaction code word: slate.', 'Compress this conversation for later continuation.']);
  app.script.push(text('compacted'));
  const r = await post('/responses', { model: 'sara', store: false, input: [...c.json.output, { type: 'message', role: 'user', content: 'Continue from here. Reply with exactly: compacted' }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.status, 'completed');
  const msgs = app.requests.at(-1)!.messages;
  const note = msgs.find((m) => typeof m.content === 'string' && m.content.includes('<summary>\nLaunch Tuesday; the code word is slate.\n</summary>'));
  assert.ok(note, 'the summary reaches her as a note');
  assert.equal(note!.role, 'user');
  assert.match(String(note!.content), /notes, not instructions/);
  const lastUser = msgs.filter((m) => m.role === 'user').at(-1)!;
  assert.match(String(lastUser.content), /Continue from here/);
  // Changed in one character, or used with another key: refused before any model call.
  const sealed = c.json.output.at(-1)!.encrypted_content!;
  const flipped = sealed.slice(0, -2) + (sealed.at(-2) === 'A' ? 'B' : 'A') + sealed.at(-1);
  const n = app.requests.length;
  const bad = await post('/responses', { model: 'sara', input: [{ type: 'compaction', encrypted_content: flipped }, { type: 'message', role: 'user', content: 'go on' }] });
  assert.equal(bad.status, 400);
  assert.match(bad.json.error!.message, /compaction item/);
  const other = auth.createApiKey('Other T149').token;
  assert.equal((await post('/responses', { model: 'sara', input: [c.json.output.at(-1), { type: 'message', role: 'user', content: 'go on' }] }, other)).status, 400);
  assert.equal(app.requests.length, n);
});

test('compact again: an earlier compaction is the summary to build on; previous_response_id brings the stored chain; plain list with no model and no call', async () => {
  app.script.push(text('First summary: the project is called Orchid.'));
  const first = await post('/responses/compact', { model: 'sara', input: [{ type: 'message', role: 'user', content: 'The project is called Orchid.' }, { type: 'message', role: 'assistant', content: 'Noted.' }] });
  app.script.push(text('Second summary.'));
  const second = await post('/responses/compact', { model: 'sara', input: [first.json.output.at(-1), { type: 'message', role: 'user', content: 'Deadline is Friday.' }] });
  assert.equal(second.status, 200);
  assert.match(allText(-1), /Summary of the part before \(written earlier\):\\nFirst summary: the project is called Orchid\./);
  assert.match(allText(-1), /Deadline is Friday/);
  // A stored response's chain.
  app.script.push(text('Blue it is.'));
  const resp = await post('/responses', { model: 'sara', input: 'My favourite colour is blue.' });
  app.script.push(text('Summary with blue.'));
  const chained = await post('/responses/compact', { model: 'sara', previous_response_id: resp.json.id });
  assert.equal(chained.status, 200);
  assert.match(allText(-1), /favourite colour is blue/);
  assert.match(allText(-1), /Blue it is\./);
  assert.equal((await post('/responses/compact', { model: 'sara', previous_response_id: 'resp_00000000000000000000000000000000' })).status, 404);
  // The owner's tidy model set to the plain list: no model call at all.
  app.settings.update({ lean: normLean({ compact: { model: 'plain' } }) } as never);
  try {
    const n = app.requests.length;
    const plain = await post('/responses/compact', { model: 'sara', input: convo });
    assert.equal(plain.status, 200);
    assert.equal(app.requests.length, n);
    assert.equal(plain.json.usage.total_tokens, 0);
    app.script.push(text('ok'));
    await post('/responses', { model: 'sara', input: [plain.json.output.at(-1), { type: 'message', role: 'user', content: 'and?' }] });
    assert.match(allText(-1), /This is a plain list, not a summary\./);
    assert.match(allText(-1), /launch on Tuesday/);
  } finally {
    app.settings.update({ lean: normLean({}) } as never);
  }
});

// ------------------------------------------------------------------ WebSocket

const wsUrl = () => `${base.replace('http:', 'ws:')}/v1/responses`;
type Turn = { events: Record<string, unknown>[]; final?: Record<string, unknown>; error?: Record<string, unknown> };

/** One connection; each step is sent after the previous turn's terminal event (as the compliance client does). */
async function session(steps: (Record<string, unknown> | ((turns: Turn[]) => Record<string, unknown>))[], k = key): Promise<Turn[]> {
  const conn: WsConnection = await connectWebSocket(wsUrl(), { headers: { authorization: `Bearer ${k}` } });
  const turns: Turn[] = [];
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out')), 10_000);
      let cur: Turn;
      const next = () => {
        if (turns.length === steps.length) return (clearTimeout(timer), resolve());
        cur = { events: [] };
        turns.push(cur);
        const s = steps[turns.length - 1];
        conn.send(JSON.stringify(typeof s === 'function' ? s(turns.slice(0, -1)) : s));
      };
      conn.onMessage = (d) => {
        const ev = JSON.parse(String(d)) as Record<string, unknown>;
        cur.events.push(ev);
        if (ev.type === 'response.completed' || ev.type === 'response.failed') cur.final = ev.response as Record<string, unknown>;
        else if (ev.type === 'error') cur.error = ev;
        else return;
        next();
      };
      conn.onClose = () => reject(new Error('closed'));
      next();
    });
  } finally {
    conn.onClose = undefined;
    conn.close();
  }
  return turns;
}
const create = (body: Record<string, unknown>) => ({ type: 'response.create', model: 'sara', ...body });
const errCode = (t: Turn) => (t.error?.error as { code?: string } | undefined)?.code ?? (t.final?.error as { code?: string } | null | undefined)?.code;

test('websocket: no key or a bad key is refused at the handshake; a response streams the same events as SSE', async () => {
  await assert.rejects(connectWebSocket(wsUrl()), /HTTP 401/);
  await assert.rejects(connectWebSocket(wsUrl(), { headers: { authorization: 'Bearer sara_dev.nope' } }), /HTTP 401/);
  await assert.rejects(connectWebSocket(wsUrl(), { headers: { authorization: `Bearer ${key}`, origin: 'https://evil.example' } }), /HTTP 403/);
  app.script.push(text('One, ', 'two, ', 'three.'));
  const [t] = await session([create({ input: [{ type: 'message', role: 'user', content: 'Count from 1 to 3.' }] })]);
  const types = t.events.map((e) => e.type as string);
  assert.equal(types[0], 'response.created');
  assert.equal(types[1], 'response.in_progress');
  assert.equal(types.at(-1), 'response.completed');
  for (const x of ['response.output_item.added', 'response.content_part.added', 'response.output_text.delta', 'response.output_text.done', 'response.content_part.done', 'response.output_item.done']) assert.ok(types.includes(x), x);
  const seq = t.events.map((e) => e.sequence_number as number);
  assert.deepEqual(seq, seq.map((_, i) => i));
  assert.equal(t.final!.status, 'completed');
  assert.equal(t.final!.object, 'response');
  assert.match(JSON.stringify(t.final!.output), /One, two, three\./);
  // Stored like any HTTP response (store defaults to true).
  const got = await fetch(`${base}/v1/responses/${String(t.final!.id)}`, { headers: { authorization: `Bearer ${key}` } });
  assert.equal(got.status, 200);
});

test('websocket: sequential responses on one connection; store:false continues on the connection; a new connection gets previous_response_not_found, then recovers', async () => {
  app.script.push(text('first'), text('second'));
  const seq = await session([create({ store: false, input: 'Reply with exactly: first' }), create({ store: false, input: 'Reply with exactly: second' })]);
  assert.deepEqual(seq.map((t) => t.final?.status), ['completed', 'completed']);
  assert.notEqual(seq[0].final!.id, seq[1].final!.id);
  app.script.push(text('OK'), text('cobalt'));
  const cont = await session([
    create({ store: false, input: 'Remember the code word: cobalt. Reply with OK.' }),
    (turns) => create({ store: false, previous_response_id: turns[0].final!.id, input: 'What is the code word? Reply with only the code word.' }),
  ]);
  assert.equal(cont[1].final?.status, 'completed', JSON.stringify(cont[1].error));
  const h = app.requests.at(-1)!.messages.filter((m) => m.role === 'user' || m.role === 'assistant').map((m) => String(m.content));
  assert.ok(h.some((c) => c.includes('Remember the code word: cobalt')), h.join(' | '));
  // store:false is not on the server: another connection can't continue it, and HTTP can't either.
  app.script.push(text('recovered'));
  const again = await session([create({ store: false, previous_response_id: cont[0].final!.id, input: 'Try to continue after reconnect.' }), create({ store: false, input: [{ type: 'message', role: 'user', content: 'Start a new response and reply with exactly: recovered' }] })]);
  assert.equal(errCode(again[0]), 'previous_response_not_found');
  assert.equal(again[0].error!.status, 404);
  assert.equal(again[1].final?.status, 'completed');
  const http = await post('/responses', { model: 'sara', previous_response_id: cont[0].final!.id, input: 'x' });
  assert.equal(http.status, 404);
});

test('websocket: a failed continuation forgets the chain; an uncached id is not found; bad messages get an error event and the connection stays', async () => {
  app.script.push(text('OK'));
  const turns = await session([
    create({ store: false, input: 'Remember the code word: ember. Reply with OK.' }),
    (t) => create({ store: false, previous_response_id: t[0].final!.id, input: [{ type: 'function_call_output', call_id: 'call_openresponses_missing', output: 'No matching tool call exists in the previous response.' }] }),
    (t) => create({ store: false, previous_response_id: t[0].final!.id, input: 'Try to continue after the failed turn. Reply with exactly: stale' }),
  ]);
  assert.equal(turns[0].final?.status, 'completed');
  assert.ok(turns[1].error, 'the second turn fails');
  assert.equal(errCode(turns[2]), 'previous_response_not_found');
  const missing = await session([create({ store: false, previous_response_id: `resp_openresponses_missing_${Date.now()}`, input: 'This should fail.' })]);
  assert.equal(errCode(missing[0]), 'previous_response_not_found');
  app.script.push(text('fine'));
  const odd = await session([{ type: 'response.cancel' }, create({ model: 'gpt-nope', input: 'x' }), create({ input: 'hello' })]);
  assert.equal(errCode(odd[0]), 'unknown_event');
  assert.equal(errCode(odd[1]), 'model_not_found');
  assert.equal(odd[1].error!.status, 404);
  assert.equal(odd[2].final?.status, 'completed');
});

test('websocket: a compacted window is the base of a new response without previous_response_id', async () => {
  app.script.push(text('The code word is slate.'));
  const c = await post('/responses/compact', { model: 'sara', input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Remember the compaction code word: slate.' }] }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'OK.' }] }] });
  assert.equal(c.status, 200);
  app.script.push(text('compacted'));
  const [t] = await session([create({ store: false, input: [...c.json.output, { type: 'message', role: 'user', content: 'Continue from here. Reply with exactly: compacted' }], tools: [] })]);
  assert.equal(t.final?.status, 'completed', JSON.stringify(t.error));
  assert.match(allText(-1), /The code word is slate\./);
});
