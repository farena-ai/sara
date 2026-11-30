// T131 (owner request, Track H): the subscription quota meters. Parsers on recorded shapes
// (test/fixtures/quota/), the providers reporting off the calls they already make (no extra call),
// the route's "only when signed in and reported" rule, sharing with members, the setting, and the
// web helpers that turn the answer into meters. No live calls: ChatGPT, Claude and Ollama Cloud are
// local fakes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { vaultKeyFor } from '../src/chat.ts';
import { ChatGptProvider } from '../src/providers/chatgpt.ts';
import { CliAgentProvider } from '../src/providers/cli-agent.ts';
import type { ProviderConfig, StreamEvent } from '../src/providers/types.ts';
import { liveWindows, parseClaudeRateLimit, parseCodexEvent, parseCodexHeaders, parseOllamaBalance, percentLeft, QuotaBoard, quotaBoard, setQuotaBoard, toMs } from '../src/quota.ts';
import { resetQuotaPolls } from '../src/routes/quota.ts';
import { createSaraServer } from '../src/server.ts';
import type { ChatGptAuth } from '../src/subscriptions/chatgpt.ts';
import type { Subscriptions } from '../src/subscriptions/index.ts';
import { listen, makeApp, ROOT, tempDir } from './helpers.ts';

// web/naming.js imports /identity.js, which the server builds from src/identity.ts: the same here.
registerHooks({
  resolve: (spec, context, next) => (spec === './identity.js' && String(context.parentURL).endsWith('/web/naming.js') ? next(pathToFileURL(join(ROOT, 'src', 'identity.ts')).href, context) : next(spec, context)),
});
const web = () => import(pathToFileURL(join(ROOT, 'web', 'quota.js')).href);

const FIX = join(ROOT, 'test', 'fixtures', 'quota');
const fixture = (name: string) => JSON.parse(readFileSync(join(FIX, name), 'utf8'));
const NOW = Date.parse('2026-11-29T16:00:00Z');

test('T131 ChatGPT: the Codex rate-limit headers become windows with percent left and reset times', () => {
  const ws = parseCodexHeaders(fixture('codex-headers.json'), NOW);
  assert.deepEqual(ws, [
    { id: 'primary', usedPercent: 38, windowMinutes: 300, resetsAt: Date.parse('2030-01-01T00:00:00Z') },
    { id: 'secondary', usedPercent: 12.5, windowMinutes: 10080, resetsAt: NOW + 432_000_000 },
  ]);
  assert.deepEqual(ws.map(percentLeft), [62, 88], '100 minus used, whole numbers');
  assert.deepEqual(parseCodexHeaders(new Headers({ 'content-type': 'text/event-stream' })), [], 'no headers: nothing (no made-up numbers)');
  assert.deepEqual(parseCodexHeaders({ 'x-codex-primary-used-percent': '0' }), [], 'an empty window (0 %, no length, no reset) is no window, as Codex reads it');
  assert.deepEqual(parseCodexHeaders({ 'x-codex-primary-used-percent': 'lots' }), []);
  assert.deepEqual(parseCodexEvent({ type: 'codex.rate_limits', rate_limits: { primary: { used_percent: 91, window_minutes: 300, reset_at: 1893456000 }, secondary: null } }), [{ id: 'primary', usedPercent: 91, windowMinutes: 300, resetsAt: 1893456000000 }]);
  assert.deepEqual(parseCodexEvent({ type: 'response.completed' }), []);
});

test('T131 Claude: rate_limit_event lines give a window only when they carry a number (or a refusal)', () => {
  const lines = readFileSync(join(FIX, 'claude-rate-limit.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(parseClaudeRateLimit(lines[1]), [], '"allowed" with no utilization: nothing is guessed');
  assert.deepEqual(parseClaudeRateLimit(lines[4]), [{ id: 'five_hour', usedPercent: 85, resetsAt: 1893456000000 }]);
  assert.deepEqual(parseClaudeRateLimit({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1893456000000, rateLimitType: 'seven_day' } }), [{ id: 'seven_day', usedPercent: 100, resetsAt: 1893456000000 }], 'a refusal is a used-up window (ms times read as ms)');
  assert.deepEqual(parseClaudeRateLimit({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', utilization: 0.5 } }), [{ id: 'plan', usedPercent: 50 }], 'a window with no name is the plan limit');
  assert.deepEqual(parseClaudeRateLimit({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', utilization: 0.95, rateLimitType: 'overage' } }), [], 'paid extra use is not the plan');
  const both = parseClaudeRateLimit({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.2, resetsAt: 1893456000 }, seven_day: { utilization: 0.41, resets_at: '2026-12-01T00:00:00Z' }, mystery: { utilization: 0.9 } } } });
  assert.deepEqual(both, [{ id: 'five_hour', usedPercent: 20, resetsAt: 1893456000000 }, { id: 'seven_day', usedPercent: 41, resetsAt: Date.parse('2026-12-01T00:00:00Z') }]);
  assert.deepEqual(parseClaudeRateLimit({ type: 'assistant' }), []);
  assert.equal(toMs('1893456000'), 1893456000000);
  assert.equal(toMs(1893456000123), 1893456000123);
  assert.equal(toMs(''), undefined);
});

test('T131 Ollama Cloud: the balance endpoint, current plans and older session/weekly plans', () => {
  const cur = parseOllamaBalance(fixture('ollama-balance.json'));
  assert.deepEqual(cur.windows, [{ id: 'period', usedPercent: 27.5, resetsAt: Date.parse('2026-12-15T09:30:00Z') }]);
  assert.equal(percentLeft(cur.windows[0]!), 73, '72.50 of 100 dollars left is 73 %');
  assert.equal(cur.purchasedUsd, 25);
  const old = parseOllamaBalance(fixture('ollama-balance-legacy.json'));
  assert.deepEqual(old.windows.map((w) => [w.id, percentLeft(w), new Date(w.resetsAt!).toISOString()]), [['session', 64, '2026-11-30T17:00:00.000Z'], ['weekly', 92, '2026-12-04T00:00:00.000Z']]);
  assert.deepEqual(parseOllamaBalance({ purchased: { balance_usd: 3 } }), { windows: [] }, 'no plan numbers: no meter (bought credits alone are not a quota)');
  assert.deepEqual(parseOllamaBalance({ included: { balance_usd: 5, allowance_usd: 0 } }).windows, []);
});

test('T131 board: windows merge per provider, a passed reset drops its window, and a restart keeps the rest', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const file = join(dir, 'quota-meters.json');
  const b = new QuotaBoard().persistTo(file);
  b.note('claude-sub', 'claude', [{ id: 'seven_day', usedPercent: 20, resetsAt: NOW + 86400_000 }], 'stream', NOW);
  b.note('claude-sub', 'claude', [{ id: 'five_hour', usedPercent: 85, resetsAt: NOW + 3600_000 }], 'stream', NOW + 1000);
  assert.deepEqual(b.get('claude-sub')!.windows.map((w) => w.id), ['five_hour', 'seven_day'], 'one window per event: the others are kept (shortest first)');
  assert.equal(b.get('claude-sub')!.updatedAt, NOW + 1000);
  assert.deepEqual(liveWindows(b.get('claude-sub')!, NOW + 2 * 3600_000).map((w) => w.id), ['seven_day'], 'the 5-hour window has started again: its old number is not shown');
  b.note('x', 'claude', [], 'stream', NOW);
  assert.equal(b.get('x'), undefined, 'nothing reported, nothing kept');
  const again = new QuotaBoard().persistTo(file);
  assert.equal(again.get('claude-sub')!.windows.length, 2);
  again.forget('claude-sub');
  assert.equal(new QuotaBoard().persistTo(file).get('claude-sub'), undefined);
});

test('T131 ChatGPT provider: the reply it already gets reports the plan (one request, no extra call)', async (t) => {
  const board = new QuotaBoard();
  setQuotaBoard(board);
  t.after(() => setQuotaBoard(undefined));
  let requests = 0;
  const { server, url } = await listen((req, res) => {
    requests++;
    res.writeHead(200, { 'content-type': 'text/event-stream', ...fixture('codex-headers.json') });
    res.write(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'Hi.' })}\n\n`);
    res.write(`data: ${JSON.stringify({ type: 'codex.rate_limits', rate_limits: { primary: { used_percent: 40, window_minutes: 300, reset_at: 1893456000 } } })}\n\n`);
    res.end(`data: ${JSON.stringify({ type: 'response.completed', response: { usage: { input_tokens: 5, output_tokens: 2 } } })}\n\n`);
  });
  t.after(() => server.close());
  const auth = { accessToken: async () => 'test-token' } as unknown as ChatGptAuth;
  const p = new ChatGptProvider({ id: 'chatgpt', label: 'ChatGPT', kind: 'chatgpt', baseUrl: 'https://api.openai.com/v1' }, auth, { api: `${url}/v1` });
  const evs: StreamEvent[] = [];
  for await (const ev of p.stream({ model: 'gpt-x', messages: [{ role: 'user', content: 'hi' }] })) evs.push(ev);
  assert.equal(requests, 1, 'no request of its own for the quota');
  assert.deepEqual(evs.filter((e) => e.type === 'text'), [{ type: 'text', text: 'Hi.' }], 'the chat itself is unchanged');
  const r = board.get('chatgpt')!;
  assert.equal(r.kind, 'chatgpt');
  assert.deepEqual(r.windows.map((w) => [w.id, percentLeft(w)]), [['primary', 60], ['secondary', 88]], 'the stream event updates the 5-hour window the headers gave');
});

test('T131 Claude subscription: the program\'s rate_limit_event lines reach the board; the answer is unchanged', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const board = new QuotaBoard();
  setQuotaBoard(board);
  t.after(() => setQuotaBoard(undefined));
  const p = new CliAgentProvider(
    { id: 'claude-sub', label: 'Claude', kind: 'claude-code', baseUrl: '' },
    { kind: 'claude', bin: process.execPath, binArgs: ['--disable-warning=ExperimentalWarning', join(ROOT, 'test', 'fixtures', 'fake-claude.ts')], home: join(dir, 'home'), tmpDir: join(dir, 'tmp'), env: () => ({ FAKE_CLAUDE_REPLAY: join(FIX, 'claude-rate-limit.jsonl') }), tools: false },
  );
  let text = '';
  for await (const ev of p.stream({ model: 'sonnet', messages: [{ role: 'user', content: 'hello' }] })) if (ev.type === 'text') text += ev.text;
  assert.equal(text, 'Hello there.');
  const r = board.get('claude-sub')!;
  assert.deepEqual(r.windows, [{ id: 'five_hour', usedPercent: 85, resetsAt: 1893456000000 }], 'only the line with a number');
  assert.equal(r.source, 'stream');
});

/** A server for the quota route: the owner, or a member (household or hosted). */
async function serve(t: { after: (fn: () => unknown) => void }, o: { signedIn?: { chatgpt?: boolean; claude?: boolean; grok?: boolean }; member?: { hosted?: boolean; models: { providerId: string; model: string }[] }; providers?: ProviderConfig[]; demo?: boolean } = {}) {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date(NOW) });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const providers: ProviderConfig[] = o.providers ?? [
    { id: 'chatgpt', label: 'ChatGPT (your plan)', kind: 'chatgpt', baseUrl: 'https://api.openai.com/v1' },
    { id: 'claude-sub', label: 'Claude (your subscription)', kind: 'claude-code', baseUrl: 'https://api.anthropic.com' },
    { id: 'grok-sub', label: 'Grok', kind: 'grok-cli', baseUrl: 'https://cli-chat-proxy.grok.com' },
    { id: 'ollama-cloud', label: 'Ollama Cloud (API key)', kind: 'openai-compatible', baseUrl: 'https://ollama.com/v1', needsKey: true },
  ];
  app.settings.update({ providers });
  const s = o.signedIn ?? {};
  app.subscriptions = { chatgpt: { status: () => ({ signedIn: Boolean(s.chatgpt), planUsage: Boolean(s.chatgpt) }) }, claudeStatus: () => ({ signedIn: Boolean(s.claude) }), grokStatus: () => ({ signedIn: Boolean(s.grok) }) } as unknown as Subscriptions;
  const auth = new OwnerAuth(dir);
  const member = o.member ? { spaceId: 'm1', member: { record: () => ({ id: 'm1', name: 'Alex', status: 'active', ...(o.member!.hosted ? { hosted: true } : {}), limits: { models: o.member!.models, voice: false, pictures: false, messagesPerDay: 0, costPerDay: 0 } }), apps: () => [app], deleteSelf: async () => {} } } : {};
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), info: { version: '3.62.0', revision: null, startedAt: new Date().toISOString() }, ...member, ...(o.demo ? { demo: true } : {}) } as never);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = async (path = '/api/quota') => {
    const res = await fetch(`${base}${path}`, { headers: { authorization: `Bearer ${auth.newToken}` } });
    return { status: res.status, json: (await res.json()) as { show: boolean; meters: { providerId: string; kind: string; windows: { id: string; left: number }[] }[] } & Record<string, unknown> };
  };
  const put = async (body: unknown) => (await fetch(`${base}/api/settings`, { method: 'PUT', headers: { authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })).status;
  return { app, get, put };
}

/** A local stand-in for ollama.com/api/balance (counts how often it is asked). */
async function fakeOllama(t: { after: (fn: () => unknown) => void }, body: unknown, status = 200) {
  const seen: string[] = [];
  const { server, url } = await listen((req, res) => {
    seen.push(String(req.headers.authorization));
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  const before = process.env.SARA_OLLAMA_BALANCE_URL;
  process.env.SARA_OLLAMA_BALANCE_URL = `${url}/api/balance`;
  resetQuotaPolls();
  t.after(() => {
    server.close();
    if (before === undefined) delete process.env.SARA_OLLAMA_BALANCE_URL;
    else process.env.SARA_OLLAMA_BALANCE_URL = before;
  });
  return seen;
}

test('T131 route: numbers only for a signed-in subscription that reported something (T134: Grok muted); signing out forgets', async (t) => {
  const board = new QuotaBoard();
  setQuotaBoard(board);
  t.after(() => setQuotaBoard(undefined));
  board.note('chatgpt', 'chatgpt', parseCodexHeaders(fixture('codex-headers.json'), NOW), 'headers', NOW - 120_000);
  board.note('claude-sub', 'claude', [{ id: 'five_hour', usedPercent: 85, resetsAt: NOW + 3600_000 }], 'stream', NOW);
  const none = await serve(t);
  assert.deepEqual((await none.get()).json, { show: true, meters: [], choices: [], hidden: [] }, 'nobody signed in: nothing at all');
  assert.equal(board.get('chatgpt'), undefined, 'signed out: what that account reported is forgotten');
  board.note('chatgpt', 'chatgpt', parseCodexHeaders(fixture('codex-headers.json'), NOW), 'headers', NOW - 120_000);
  board.note('claude-sub', 'claude', [{ id: 'five_hour', usedPercent: 85, resetsAt: NOW + 3600_000 }], 'stream', NOW);
  const { get } = await serve(t, { signedIn: { chatgpt: true, claude: true, grok: true } });
  const r = (await get()).json;
  assert.deepEqual(r.meters.filter((m) => m.windows.length).map((m) => [m.providerId, m.kind, m.windows.map((w) => [w.id, w.left])]), [
    ['chatgpt', 'chatgpt', [['primary', 62], ['secondary', 88]]],
    ['claude-sub', 'claude', [['five_hour', 15]]],
  ], 'Grok is signed in but reports nothing: no numbers; Ollama Cloud has no key: no meter');
  assert.deepEqual(r.meters.map((m) => [m.providerId, (m as unknown as { state: string }).state]), [['chatgpt', 'live'], ['claude-sub', 'live'], ['grok-sub', 'unreported']], 'T134: Grok has a muted meter that says so');
  const claude = r.meters[1] as unknown as { label: string; updatedAt: number; source: string; windows: { resetsAt: number }[] };
  assert.equal(claude.label, 'Claude (your subscription)');
  assert.equal(claude.source, 'stream');
  assert.equal(claude.windows[0]!.resetsAt, NOW + 3600_000);
});

test('T131 route: Ollama Cloud is asked on its free balance endpoint at most every five minutes, with its own key', async (t) => {
  setQuotaBoard(new QuotaBoard());
  t.after(() => setQuotaBoard(undefined));
  const seen = await fakeOllama(t, fixture('ollama-balance.json'));
  const { app, get } = await serve(t);
  assert.deepEqual((await get()).json.meters, [], 'no key: not asked, no meter');
  assert.equal(seen.length, 0);
  app.vault.set(vaultKeyFor('ollama-cloud'), 'test-ollama-key');
  const r = (await get()).json;
  assert.deepEqual(r.meters.map((m) => [m.providerId, m.kind, m.windows.map((w) => [w.id, w.left])]), [['ollama-cloud', 'ollama-cloud', [['period', 73]]]]);
  assert.equal((r.meters[0] as unknown as { purchasedUsd: number }).purchasedUsd, 25);
  await get();
  await get();
  assert.deepEqual(seen, ['Bearer test-ollama-key'], 'asked once, however often the page looks');
  assert.equal(app.providerCalls, 0, 'no model call anywhere');
});

test('T131 route: a refused Ollama key shows no numbers (no error clutter; T134: a muted meter)', async (t) => {
  setQuotaBoard(new QuotaBoard());
  t.after(() => setQuotaBoard(undefined));
  await fakeOllama(t, { error: 'unauthorized' }, 401);
  const { app, get } = await serve(t);
  app.vault.set(vaultKeyFor('ollama-cloud'), 'wrong');
  const r = (await get()).json;
  assert.deepEqual(r.meters.map((m) => [m.providerId, (m as unknown as { state: string }).state, m.windows.length]), [['ollama-cloud', 'waiting', 0]]);
});

test('T131 setting: on by default, off hides every meter and stops asking; an update keeps what was saved', async (t) => {
  const board = new QuotaBoard();
  setQuotaBoard(board);
  t.after(() => setQuotaBoard(undefined));
  const seen = await fakeOllama(t, fixture('ollama-balance.json'));
  board.note('claude-sub', 'claude', [{ id: 'five_hour', usedPercent: 10, resetsAt: NOW + 3600_000 }], 'stream', NOW);
  const { app, get, put } = await serve(t, { signedIn: { claude: true } });
  app.vault.set(vaultKeyFor('ollama-cloud'), 'test-ollama-key');
  assert.equal(app.settings.get().quotaMeters, undefined, 'nothing written for an existing install');
  const settings = async () => (await get('/api/settings')).json.quotaMeters;
  assert.equal(await settings(), true);
  assert.equal(await put({ quotaMeters: false }), 200);
  assert.equal(app.settings.get().quotaMeters, false);
  const off = (await get()).json;
  assert.equal(off.show, false);
  assert.deepEqual(off.meters, []);
  assert.equal(seen.length, 0, 'off: Ollama Cloud is not asked');
  assert.equal(await put({ quotaMeters: 'yes' }), 400);
  // Another setting saved later leaves this one as it was.
  assert.equal(await put({ grokWebSearch: true }), 200);
  assert.equal(app.settings.get().quotaMeters, false);
  assert.equal(await put({ quotaMeters: true }), 200);
  assert.equal((await get()).json.meters.length, 2);
});

test('T131 route: members see only the subscriptions the owner shares; hosted friends and the demo see none of the owner\'s', async (t) => {
  const board = new QuotaBoard();
  setQuotaBoard(board);
  t.after(() => setQuotaBoard(undefined));
  board.note('chatgpt', 'chatgpt', [{ id: 'primary', usedPercent: 50 }], 'headers', NOW);
  board.note('claude-sub', 'claude', [{ id: 'five_hour', usedPercent: 30 }], 'stream', NOW);
  const shared = await serve(t, { signedIn: { chatgpt: true, claude: true }, member: { models: [{ providerId: 'claude-sub', model: 'sonnet' }] } });
  assert.deepEqual((await shared.get()).json.meters.map((m) => m.providerId), ['claude-sub']);
  const nothing = await serve(t, { signedIn: { chatgpt: true, claude: true }, member: { models: [] } });
  assert.deepEqual((await nothing.get()).json.meters, []);
  const hosted = await serve(t, { signedIn: { chatgpt: true, claude: true }, member: { hosted: true, models: [] } });
  assert.deepEqual((await hosted.get()).json.meters, [], "a hosted friend never sees the owner's subscriptions");
  assert.ok(board.get('chatgpt'), 'a member looking never forgets the owner\'s readings');
  const demo = await serve(t, { signedIn: { chatgpt: true, claude: true }, demo: true });
  const d = await demo.get();
  assert.ok(d.status !== 200 || d.json.meters.length === 0);
});

test('T131 web: meters from the answer (lowest window, levels, words), and none when nothing is reported', async () => {
  const { levelOf, quotaView, resetWords, ringDash, windowName } = await web();
  assert.deepEqual(quotaView(null), []);
  assert.deepEqual(quotaView({ show: false, meters: [{ providerId: 'c', kind: 'claude', windows: [{ id: 'five_hour', left: 5 }], updatedAt: NOW }] }), [], 'the setting is off');
  assert.deepEqual(quotaView({ show: true, meters: [] }), []);
  const v = quotaView(
    {
      show: true,
      meters: [
        { providerId: 'chatgpt', kind: 'chatgpt', windows: [{ id: 'primary', left: 62, windowMinutes: 300, resetsAt: NOW + 3 * 3600_000 }, { id: 'secondary', left: 88, windowMinutes: 10080 }], updatedAt: NOW - 120_000 },
        { providerId: 'claude-sub', kind: 'claude', windows: [{ id: 'five_hour', left: 15 }, { id: 'seven_day', left: 70 }], updatedAt: NOW },
        { providerId: 'oc', kind: 'ollama-cloud', windows: [{ id: 'period', left: 8 }], updatedAt: NOW, purchasedUsd: 25 },
      ],
    },
    NOW,
    'en-US',
  );
  assert.deepEqual(v.map((m: { name: string; left: number; level: string }) => [m.name, m.left, m.level]), [['ChatGPT', 62, 'ok'], ['Claude', 15, 'warn'], ['Ollama Cloud', 8, 'low']]);
  assert.match(v[0]!.lines[0]!, /^5-hour: 62% left, resets \d{1,2}:\d{2}\s?[AP]M$/);
  assert.equal(v[0]!.lines[1], 'Week: 88% left');
  assert.equal(v[0]!.updated, 'Updated 2 min ago, from ChatGPT');
  assert.equal(v[0]!.manage, 'https://chatgpt.com/settings/usage', "OpenAI's guidelines: a Manage usage link with the plan's usage");
  assert.deepEqual(v[1]!.lines, ['5-hour: 15% left', 'Week: 70% left']);
  assert.deepEqual(v[2]!.lines, ['Included credits: 8% left', 'Bought credits: $25.00']);
  assert.equal(windowName({ id: 'primary', windowMinutes: 1440 }), '1-day');
  assert.equal(windowName({ id: 'secondary' }), 'Longer limit');
  assert.deepEqual([levelOf(100), levelOf(26), levelOf(25), levelOf(11), levelOf(10), levelOf(0)], ['ok', 'ok', 'warn', 'warn', 'low', 'low']);
  assert.match(resetWords(NOW + 3 * 86400_000, NOW, 'en-US'), /^[A-Z][a-z]{2} \d{1,2}:\d{2}\s?[AP]M$/, 'later this week: the day and time');
  assert.match(resetWords(NOW + 20 * 86400_000, NOW, 'en-US'), /^[A-Z][a-z]{2} \d{1,2}$/, 'further out: the date');
  assert.equal(resetWords(undefined, NOW), '');
  assert.equal(ringDash(100, 7), `${(2 * Math.PI * 7).toFixed(2)} 0.00`);
  assert.equal(ringDash(0, 7), `0.00 ${(2 * Math.PI * 7).toFixed(2)}`);
});

test('T131: no board (the demo) keeps nothing and costs nothing', () => {
  setQuotaBoard(undefined);
  assert.equal(quotaBoard(), undefined);
});
