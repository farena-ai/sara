// T134 (owner request on 3.63: "I see Ollama Cloud but I do not see Codex, Claude, or Grok"): every
// signed-in subscription has a meter from the start (muted, with the honest reason and the provider's
// usage page), numbers replace it as soon as they come, each one can be taken out of the top bar, and
// each reply tells the server log which usage fields it carried (names only). Fakes only: no live call.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { vaultKeyFor } from '../src/chat.ts';
import { ChatGptProvider } from '../src/providers/chatgpt.ts';
import { CliAgentProvider } from '../src/providers/cli-agent.ts';
import type { ProviderConfig } from '../src/providers/types.ts';
import { lastHeard, noteUsageFields, QuotaBoard, resetHeard, setQuotaBoard, usageHeaderNames, usageKeyPaths } from '../src/quota.ts';
import { resetQuotaPolls, USAGE_PAGES } from '../src/routes/quota.ts';
import { createSaraServer } from '../src/server.ts';
import type { ChatGptAuth } from '../src/subscriptions/chatgpt.ts';
import type { Subscriptions } from '../src/subscriptions/index.ts';
import { listen, makeApp, ROOT, tempDir } from './helpers.ts';

registerHooks({
  resolve: (spec, context, next) => (spec === './identity.js' && String(context.parentURL).endsWith('/web/naming.js') ? next(pathToFileURL(join(ROOT, 'src', 'identity.ts')).href, context) : next(spec, context)),
});
const web = () => import(pathToFileURL(join(ROOT, 'web', 'quota.js')).href);
const FIX = join(ROOT, 'test', 'fixtures', 'quota');
const NOW = Date.parse('2026-11-30T16:00:00Z');

type Meter = { providerId: string; kind: string; state: string; usageUrl: string; windows: { id: string; left: number }[] };
type Answer = { show: boolean; meters: Meter[]; choices: { providerId: string; kind: string; shown: boolean }[]; hidden: string[] };

const PROVIDERS: ProviderConfig[] = [
  { id: 'chatgpt', label: 'ChatGPT (your plan)', kind: 'chatgpt', baseUrl: 'https://api.openai.com/v1' },
  { id: 'claude-sub', label: 'Claude (your subscription)', kind: 'claude-code', baseUrl: 'https://api.anthropic.com' },
  { id: 'grok-sub', label: 'Grok (SuperGrok / X Premium+)', kind: 'grok-cli', baseUrl: 'https://cli-chat-proxy.grok.com' },
  { id: 'ollama-cloud', label: 'Ollama Cloud (API key)', kind: 'openai-compatible', baseUrl: 'https://ollama.com/v1', needsKey: true },
];

async function serve(t: { after: (fn: () => unknown) => void }, signedIn: { chatgpt?: boolean; claude?: boolean; grok?: boolean }) {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date(NOW) });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  app.settings.update({ providers: PROVIDERS });
  app.subscriptions = { chatgpt: { status: () => ({ signedIn: Boolean(signedIn.chatgpt), planUsage: Boolean(signedIn.chatgpt) }) }, claudeStatus: () => ({ signedIn: Boolean(signedIn.claude) }), grokStatus: () => ({ signedIn: Boolean(signedIn.grok) }) } as unknown as Subscriptions;
  const auth = new OwnerAuth(dir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), info: { version: '3.64.0', revision: null, startedAt: new Date().toISOString() } } as never);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const h = { authorization: `Bearer ${auth.newToken}` };
  const get = async (): Promise<Answer> => (await (await fetch(`${base}/api/quota`, { headers: h })).json()) as Answer;
  const put = async (body: unknown) => (await fetch(`${base}/api/settings`, { method: 'PUT', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify(body) })).status;
  const settings = async () => (await (await fetch(`${base}/api/settings`, { headers: h })).json()) as Record<string, unknown>;
  return { app, get, put, settings };
}

/** ollama.com/api/balance stand-in: not answered yet (a busy service) unless a body is given. */
async function fakeOllama(t: { after: (fn: () => unknown) => void }, body?: unknown) {
  let asked = 0;
  const { server, url } = await listen((_req, res) => {
    asked++;
    if (body === undefined) res.writeHead(503).end();
    else res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  const before = process.env.SARA_OLLAMA_BALANCE_URL;
  process.env.SARA_OLLAMA_BALANCE_URL = `${url}/api/balance`;
  resetQuotaPolls();
  t.after(() => {
    server.close();
    if (before === undefined) delete process.env.SARA_OLLAMA_BALANCE_URL;
    else process.env.SARA_OLLAMA_BALANCE_URL = before;
  });
  return () => asked;
}

test('T134 route: every signed-in subscription has a meter at once (muted, honest, with its usage page); numbers fill it', async (t) => {
  const board = new QuotaBoard();
  setQuotaBoard(board);
  resetHeard();
  t.after(() => setQuotaBoard(undefined));
  await fakeOllama(t);
  const { app, get } = await serve(t, { chatgpt: true, claude: true, grok: true });
  app.vault.set(vaultKeyFor('ollama-cloud'), 'test-ollama-key');
  const first = await get();
  assert.deepEqual(first.meters.map((m) => [m.providerId, m.kind, m.state, m.windows.length]), [
    ['chatgpt', 'chatgpt', 'waiting', 0],
    ['claude-sub', 'claude', 'waiting', 0],
    ['grok-sub', 'grok', 'unreported', 0],
    ['ollama-cloud', 'ollama-cloud', 'waiting', 0],
  ]);
  assert.deepEqual(first.meters.map((m) => m.usageUrl), [USAGE_PAGES.chatgpt, USAGE_PAGES.claude, USAGE_PAGES.grok, USAGE_PAGES['ollama-cloud']]);
  for (const u of Object.values(USAGE_PAGES)) assert.match(u, /^https:\/\/[a-z.]+\//);
  // A Claude reply came with no numbers ("allowed", as usual far from a limit): quiet, not waiting.
  noteUsageFields('claude-sub', 'claude', ['rate_limit_event.rate_limit_info.status'], NOW, () => {});
  // Then numbers: they replace the muted state.
  board.note('chatgpt', 'chatgpt', [{ id: 'primary', usedPercent: 30, windowMinutes: 300, resetsAt: NOW + 3600_000 }], 'headers', NOW);
  const after = await get();
  assert.deepEqual(after.meters.map((m) => [m.providerId, m.state, m.windows.map((w) => w.left)]), [
    ['chatgpt', 'live', [70]],
    ['claude-sub', 'quiet', []],
    ['grok-sub', 'unreported', []],
    ['ollama-cloud', 'waiting', []],
  ]);
  assert.equal(app.providerCalls, 0, 'no model call to learn any of it');
});

test('T134 route: nothing signed in shows nothing; signing in to Grok alone shows one muted meter', async (t) => {
  setQuotaBoard(new QuotaBoard());
  t.after(() => setQuotaBoard(undefined));
  assert.deepEqual((await (await serve(t, {})).get()).meters, []);
  const one = await (await serve(t, { grok: true })).get();
  assert.deepEqual(one.meters.map((m) => [m.providerId, m.state]), [['grok-sub', 'unreported']]);
});

test('T134 setting: one choice per signed-in subscription, all shown by default (existing installs too); hiding one keeps the rest', async (t) => {
  setQuotaBoard(new QuotaBoard());
  t.after(() => setQuotaBoard(undefined));
  const asked = await fakeOllama(t, { included: { balance_usd: 50, allowance_usd: 100 } });
  const { app, get, put, settings } = await serve(t, { chatgpt: true, claude: true, grok: true });
  app.vault.set(vaultKeyFor('ollama-cloud'), 'test-ollama-key');
  assert.equal(app.settings.get().quotaHidden, undefined, 'nothing written for an existing install');
  assert.deepEqual((await settings()).quotaHidden, []);
  let r = await get();
  assert.deepEqual(r.choices.map((c) => [c.providerId, c.shown]), [['chatgpt', true], ['claude-sub', true], ['grok-sub', true], ['ollama-cloud', true]]);
  assert.equal(r.meters.length, 4);
  assert.equal(await put({ quotaHidden: ['grok-sub', 'ollama-cloud'] }), 200);
  resetQuotaPolls();
  const before = asked();
  r = await get();
  assert.deepEqual(r.meters.map((m) => m.providerId), ['chatgpt', 'claude-sub']);
  assert.deepEqual(r.choices.map((c) => [c.providerId, c.shown]), [['chatgpt', true], ['claude-sub', true], ['grok-sub', false], ['ollama-cloud', false]], 'still listed in Settings, unticked');
  assert.deepEqual(r.hidden, ['grok-sub', 'ollama-cloud']);
  assert.equal(asked(), before, 'a hidden Ollama meter is not asked for');
  assert.equal(await put({ quotaHidden: 'grok-sub' }), 400);
  assert.equal(await put({ quotaHidden: ['../x'] }), 400);
  // Another setting saved later leaves the choice as it was; the main switch off still lists the choices.
  assert.equal(await put({ quotaMeters: false }), 200);
  assert.deepEqual(app.settings.get().quotaHidden, ['grok-sub', 'ollama-cloud']);
  r = await get();
  assert.deepEqual(r.meters, []);
  assert.equal(r.choices.length, 4);
});

test('T134 Claude program: the current stream shape (unifiedWindows) fills both windows; the log names the fields once, no values', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const board = new QuotaBoard();
  setQuotaBoard(board);
  resetHeard();
  t.after(() => setQuotaBoard(undefined));
  const logged: string[] = [];
  t.mock.method(console, 'log', (...a: unknown[]) => void logged.push(a.join(' ')));
  const p = new CliAgentProvider(
    { id: 'claude-sub', label: 'Claude', kind: 'claude-code', baseUrl: '' },
    { kind: 'claude', bin: process.execPath, binArgs: ['--disable-warning=ExperimentalWarning', join(ROOT, 'test', 'fixtures', 'fake-claude.ts')], home: join(dir, 'home'), tmpDir: join(dir, 'tmp'), env: () => ({ FAKE_CLAUDE_REPLAY: join(FIX, 'claude-unified-windows.jsonl') }), tools: false },
  );
  for (let i = 0; i < 2; i++) {
    let text = '';
    for await (const ev of p.stream({ model: 'sonnet', messages: [{ role: 'user', content: 'hello' }] })) if (ev.type === 'text') text += ev.text;
    assert.equal(text, 'Hi.', 'the answer is unchanged');
  }
  assert.deepEqual(board.get('claude-sub')!.windows.map((w) => [w.id, Math.round(w.usedPercent)]), [['five_hour', 9], ['seven_day', 15]]);
  const lines = logged.filter((l) => l.startsWith('[quota]'));
  assert.equal(lines.length, 1, 'the same fields again: no second line');
  assert.match(lines[0]!, /^\[quota\] claude reply from claude-sub carried usage fields: .*rate_limit_event\.rate_limit_info\.unifiedWindows\.five_hour/);
  assert.match(lines[0]!, /result\.usage/);
  assert.doesNotMatch(lines[0]!, /0\.09|1893456000|session_id|uuid/, 'names only');
  assert.ok(lastHeard('claude-sub'));
});

test('T134 Grok program: nothing about the pool in its stream; the log says what it did carry; no meter numbers', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const board = new QuotaBoard();
  setQuotaBoard(board);
  resetHeard();
  t.after(() => setQuotaBoard(undefined));
  const logged: string[] = [];
  t.mock.method(console, 'log', (...a: unknown[]) => void logged.push(a.join(' ')));
  const p = new CliAgentProvider(
    { id: 'grok-sub', label: 'Grok', kind: 'grok-cli', baseUrl: '' },
    { kind: 'grok', bin: process.execPath, binArgs: ['--disable-warning=ExperimentalWarning', join(ROOT, 'test', 'fixtures', 'fake-grok.ts')], home: join(dir, 'agents', 'grok'), tmpDir: join(dir, 'tmp'), env: () => ({}), tools: false },
  );
  for await (const _ev of p.stream({ model: 'grok-4.6', messages: [{ role: 'user', content: 'hello' }] })) void _ev;
  assert.equal(board.get('grok-sub'), undefined);
  assert.deepEqual(logged.filter((l) => l.startsWith('[quota]')), ['[quota] grok reply from grok-sub carried usage fields: none']);
});

test('T134 ChatGPT plan: the log names the rate-limit headers a reply carried (one request, no token, no values)', async (t) => {
  setQuotaBoard(new QuotaBoard());
  resetHeard();
  t.after(() => setQuotaBoard(undefined));
  const logged: string[] = [];
  t.mock.method(console, 'log', (...a: unknown[]) => void logged.push(a.join(' ')));
  let requests = 0;
  const { server, url } = await listen((_req, res) => {
    requests++;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'x-codex-primary-used-percent': '12', 'x-codex-primary-window-minutes': '300', 'x-ratelimit-remaining-requests': '99' });
    res.end(`data: ${JSON.stringify({ type: 'response.completed', response: { usage: { input_tokens: 1, output_tokens: 1 } } })}\n\n`);
  });
  t.after(() => server.close());
  const auth = { accessToken: async () => 'test-token-not-logged' } as unknown as ChatGptAuth;
  const p = new ChatGptProvider({ id: 'chatgpt', label: 'ChatGPT', kind: 'chatgpt', baseUrl: 'https://api.openai.com/v1' }, auth, { api: `${url}/v1` });
  for await (const _ev of p.stream({ model: 'gpt-x', messages: [{ role: 'user', content: 'hi' }] })) void _ev;
  assert.equal(requests, 1);
  assert.deepEqual(logged.filter((l) => l.startsWith('[quota]')), ['[quota] chatgpt reply from chatgpt carried usage fields: x-codex-primary-used-percent, x-codex-primary-window-minutes, x-ratelimit-remaining-requests']);
  assert.ok(!logged.some((l) => l.includes('test-token-not-logged')));
});

test('T134 field names: headers and stream lines (names only, deltas skipped by the caller)', () => {
  assert.deepEqual(usageHeaderNames(new Headers({ 'X-Codex-Secondary-Used-Percent': '1', 'content-type': 'x', authorization: 'Bearer y' })), ['x-codex-secondary-used-percent']);
  assert.deepEqual(usageHeaderNames({ 'x-ratelimit-limit-tokens': '5' }), ['x-ratelimit-limit-tokens']);
  assert.deepEqual(usageKeyPaths({ type: 'result', usage: { input_tokens: 3 }, total_cost_usd: 0, result: 'words', session_id: 's' }), ['result.usage', 'result.usage.input_tokens']);
  assert.deepEqual(usageKeyPaths({ type: 'system', tools: [] }), []);
  assert.deepEqual(usageKeyPaths(null), []);
  const seen: string[] = [];
  resetHeard();
  noteUsageFields('x', 'grok', [], NOW, (s) => seen.push(s));
  noteUsageFields('x', 'grok', [], NOW + 1, (s) => seen.push(s));
  noteUsageFields('x', 'grok', ['line.weekly_limit'], NOW + 2, (s) => seen.push(s));
  assert.deepEqual(seen, ['[quota] grok reply from x carried usage fields: none', '[quota] grok reply from x carried usage fields: line.weekly_limit'], 'one line per change');
  assert.equal(lastHeard('x'), NOW + 2);
});

test('T134 web: muted meters with the reason and the usage link; numbers replace them; one phone ring (lowest known, else muted)', async () => {
  const { quotaView, lowestKnown } = await web();
  const data = (meters: unknown[]) => ({ show: true, meters });
  const muted = quotaView(
    data([
      { providerId: 'chatgpt', kind: 'chatgpt', state: 'waiting', usageUrl: 'https://chatgpt.com/settings/usage', windows: [] },
      { providerId: 'claude-sub', kind: 'claude', state: 'quiet', usageUrl: 'https://claude.ai/settings/usage', windows: [] },
      { providerId: 'grok-sub', kind: 'grok', state: 'unreported', usageUrl: 'https://accounts.x.ai/', windows: [] },
      { providerId: 'oc', kind: 'ollama-cloud', state: 'waiting', usageUrl: 'javascript:alert(1)', windows: [] },
    ]),
    NOW,
    'en-US',
  );
  assert.deepEqual(muted.map((v: { name: string; left: unknown; level: string; note: string }) => [v.name, v.left, v.level, v.note]), [
    ['ChatGPT', null, 'muted', 'Waiting for the first reply to report usage'],
    ['Claude', null, 'muted', 'Claude reports how much is left only near a limit'],
    ['Grok', null, 'muted', "Grok doesn't report how much is left"],
    ['Ollama Cloud', null, 'muted', 'Waiting for Ollama to report usage'],
  ]);
  assert.deepEqual(muted.map((v: { manage: string; manageLabel: string }) => [v.manage, v.manageLabel]), [
    ['https://chatgpt.com/settings/usage', 'See usage at ChatGPT'],
    ['https://claude.ai/settings/usage', 'See usage at Claude'],
    ['https://accounts.x.ai/', 'See usage at Grok'],
    ['', 'See usage at Ollama Cloud'],
  ], 'only https links');
  assert.equal(lowestKnown(muted), null, 'phones: a muted ring while nothing is known');
  const mixed = quotaView(data([{ providerId: 'grok-sub', kind: 'grok', state: 'unreported', windows: [] }, { providerId: 'chatgpt', kind: 'chatgpt', state: 'live', usageUrl: 'https://chatgpt.com/settings/usage', windows: [{ id: 'primary', left: 40 }], updatedAt: NOW }, { providerId: 'c', kind: 'claude', state: 'live', usageUrl: 'https://claude.ai/settings/usage', windows: [{ id: 'five_hour', left: 70 }], updatedAt: NOW }]), NOW, 'en-US');
  assert.equal(lowestKnown(mixed).name, 'ChatGPT', 'phones: the lowest known one');
  assert.equal(mixed[1].manageLabel, 'Manage usage', "ChatGPT keeps OpenAI's wording");
  assert.equal(mixed[2].manageLabel, 'See usage at Claude');
});
