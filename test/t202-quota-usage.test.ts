// T202 (owner report on 3.73: "Grok and ChatGPT still do not show", even after a test message each).
// What the owner's server showed: ChatGPT's replies carry only x-codex-safety-buffering-* and
// x-codex-turn-state headers, Grok's results only token counts and modelUsage.<model>.costUSD; OpenAI's
// Sign in with ChatGPT docs name no usage header or endpoint, only the 429
// subscription_sharing_usage_limit_exceeded / 503 subscription_sharing_usage_unavailable errors. So
// those meters now show what went through Noetrel (replies and tokens, 5 hours and a week), a reached
// limit until the next good reply, and never a percent. Fakes only: no model call, no live service.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { vaultKeyFor } from '../src/chat.ts';
import { ChatGptProvider } from '../src/providers/chatgpt.ts';
import { CliAgentProvider } from '../src/providers/cli-agent.ts';
import type { ProviderConfig } from '../src/providers/types.ts';
import { cliLimitReached, FIVE_HOURS_MS, QuotaBoard, resetHeard, setQuotaBoard, USED_BUCKET_MS, WEEK_MS } from '../src/quota.ts';
import { resetQuotaPolls } from '../src/routes/quota.ts';
import { createSaraServer } from '../src/server.ts';
import type { ChatGptAuth } from '../src/subscriptions/chatgpt.ts';
import type { Subscriptions } from '../src/subscriptions/index.ts';
import { installFakeDom, hookWebIdentity, settle, type FakeElement } from './helpers/fake-dom.ts';
import { listen, makeApp, ROOT, tempDir } from './helpers.ts';

hookWebIdentity();
const web = () => import(pathToFileURL(join(ROOT, 'web', 'quota.js')).href);
const NOW = Date.parse('2026-12-01T16:00:00Z');

/** The headers a real ChatGPT plan reply carried on the owner's server (names from the T134 log line; values made up). */
const CHATGPT_HEADERS = { 'content-type': 'text/event-stream', 'x-codex-safety-buffering-enabled': 'false', 'x-codex-safety-buffering-faster-model': 'false', 'x-codex-turn-state': 'test-state' };
const completed = (input: number, output: number) => `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'Hi.' })}\n\ndata: ${JSON.stringify({ type: 'response.completed', response: { usage: { input_tokens: input, output_tokens: output } } })}\n\n`;

function fakeChatGpt(t: { after: (fn: () => unknown) => void }) {
  const replies: ((res: import('node:http').ServerResponse) => void)[] = [];
  return listen((_req, res) => (replies.shift() ?? ((r) => r.writeHead(500).end()))(res)).then(({ server, url }) => {
    t.after(() => server.close());
    const auth = { accessToken: async () => 'test-token' } as unknown as ChatGptAuth;
    const p = new ChatGptProvider({ id: 'chatgpt', label: 'ChatGPT', kind: 'chatgpt', baseUrl: 'https://api.openai.com/v1' }, auth, { api: `${url}/v1` });
    const run = async () => {
      let text = '';
      try {
        for await (const ev of p.stream({ model: 'gpt-x', messages: [{ role: 'user', content: 'test' }] })) if (ev.type === 'text') text += ev.text;
        return text;
      } catch (e) {
        return `error: ${(e as Error).message}`;
      }
    };
    return { replies, run };
  });
}

test('T202 board: replies and tokens through Noetrel per provider, five hours and a week, kept over a restart', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const file = join(dir, 'quota-meters.json');
  const b = new QuotaBoard().persistTo(file);
  b.noteReply('chatgpt', 1500, NOW - 6 * 86400_000);
  b.noteReply('chatgpt', 100, NOW - 6 * 3600_000);
  b.noteReply('chatgpt', 1000, NOW - 3600_000);
  b.noteReply('chatgpt', 0, NOW - 3600_000 + 1000);
  b.noteReply('chatgpt', 2000, NOW - 60_000);
  b.noteReply('grok-sub', Number.NaN, NOW);
  assert.deepEqual(b.used('chatgpt', FIVE_HOURS_MS, NOW), { replies: 3, tokens: 3000 });
  assert.deepEqual(b.used('chatgpt', WEEK_MS, NOW), { replies: 5, tokens: 4600 });
  assert.deepEqual(b.used('grok-sub', FIVE_HOURS_MS, NOW), { replies: 1, tokens: 0 }, 'no token count: the reply still counts');
  assert.deepEqual(b.used('nobody', WEEK_MS, NOW), { replies: 0, tokens: 0 });
  // A restart keeps the counts (the readings file stays the array it always was).
  const again = new QuotaBoard().persistTo(file);
  assert.deepEqual(again.used('chatgpt', WEEK_MS, NOW), { replies: 5, tokens: 4600 });
  // Older than a week falls out at the next reply.
  again.noteReply('chatgpt', 10, NOW + 2 * 86400_000);
  assert.deepEqual(again.used('chatgpt', WEEK_MS, NOW + 2 * 86400_000), { replies: 5, tokens: 3110 });
  // The store stays bounded: eight days of a reply every 5 minutes keep at most a week of 10-minute buckets.
  for (let i = 0; i < 8 * 288; i++) again.noteReply('busy', 1, NOW + i * 300_000);
  const saved = JSON.parse(readFileSync(join(dir, 'quota-used.json'), 'utf8')) as { used: Record<string, unknown[]> };
  assert.ok(saved.used.busy!.length <= WEEK_MS / USED_BUCKET_MS + 1, String(saved.used.busy!.length));
  const n = again.used('busy', WEEK_MS, NOW + (8 * 288 - 1) * 300_000).replies;
  assert.ok(n >= 7 * 288 && n <= 7 * 288 + 2, String(n));
  // A damaged counts file: start counting again, readings untouched.
  writeFileSync(join(dir, 'quota-used.json'), '{nope');
  assert.deepEqual(new QuotaBoard().persistTo(file).used('chatgpt', WEEK_MS, NOW), { replies: 0, tokens: 0 });
});

test('T202 board: a reached limit stands until the next good reply; "couldn\'t be checked" never hides it; signing out forgets', () => {
  const b = new QuotaBoard();
  b.noteLimit('chatgpt', 'reached', NOW);
  assert.deepEqual(b.limit('chatgpt', NOW + 3 * 3600_000), { state: 'reached', at: NOW }, 'ChatGPT: no reset time is made up');
  b.noteLimit('chatgpt', 'unavailable', NOW + 1000);
  assert.equal(b.limit('chatgpt', NOW + 2000)?.state, 'reached');
  b.noteReply('chatgpt', 5, NOW + 4 * 3600_000);
  assert.equal(b.limit('chatgpt', NOW + 4 * 3600_000), undefined, 'the next good reply clears it');
  b.noteLimit('chatgpt', 'unavailable', NOW + 5 * 3600_000);
  assert.equal(b.limit('chatgpt', NOW + 5 * 3600_000)?.state, 'unavailable');
  // Grok with a reset time from its words: gone once that time passes.
  b.noteLimit('grok-sub', 'reached', NOW, NOW + 3600_000);
  assert.equal(b.limit('grok-sub', NOW + 1000)?.resetsAt, NOW + 3600_000);
  assert.equal(b.limit('grok-sub', NOW + 3600_000), undefined);
  b.noteLimit('grok-sub', 'reached', NOW);
  assert.equal(b.limit('grok-sub', NOW + WEEK_MS + 1), undefined, 'after a week it says nothing true any more');
  b.forget('chatgpt');
  assert.equal(b.limit('chatgpt', NOW + 5 * 3600_000), undefined);
  assert.deepEqual(b.used('chatgpt', WEEK_MS, NOW + 5 * 3600_000), { replies: 0, tokens: 0 });
});

test('T202 Grok words: a used-up pool (with a reset only when the words give one); a per-minute rate limit is not', () => {
  assert.deepEqual(cliLimitReached("You've hit your usage limit. Upgrade or wait.", NOW), {});
  assert.deepEqual(cliLimitReached('Usage limit reached. Resets in 3 hours.', NOW), { resetsAt: NOW + 3 * 3600_000 });
  assert.deepEqual(cliLimitReached('quota exceeded, try again after 2026-12-02T08:00:00Z', NOW), { resetsAt: Date.parse('2026-12-02T08:00:00Z') });
  assert.deepEqual(cliLimitReached('HTTP 429: limit reached, retry in 90 seconds', NOW), { resetsAt: NOW + 90_000 });
  assert.equal(cliLimitReached('rate limit: slow down', NOW), undefined);
  assert.equal(cliLimitReached('Not signed in. Run grok login.', NOW), undefined);
  assert.equal(cliLimitReached('', NOW), undefined);
});

test('T202 ChatGPT: the reply shapes the server saw count as used; a 429 limit shows until the next good reply; 503 = couldn\'t be checked', async (t) => {
  const board = new QuotaBoard();
  setQuotaBoard(board);
  t.after(() => setQuotaBoard(undefined));
  const { replies, run } = await fakeChatGpt(t);
  replies.push((res) => res.writeHead(200, CHATGPT_HEADERS).end(completed(1200, 340)));
  assert.equal(await run(), 'Hi.');
  assert.equal(board.get('chatgpt'), undefined, 'no numbers: no percent made up');
  assert.deepEqual(board.used('chatgpt', FIVE_HOURS_MS, Date.now()), { replies: 1, tokens: 1540 });
  // The 429 OpenAI documents (Sign in with ChatGPT, errors and recovery).
  replies.push((res) => res.writeHead(429, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'Usage limit exceeded.' } })));
  assert.match(await run(), /usage limit for now\. Manage usage: https:\/\/chatgpt\.com\/settings\/usage/);
  const hit = board.limit('chatgpt', Date.now());
  assert.equal(hit?.state, 'reached');
  assert.equal(hit?.resetsAt, undefined, 'never a guessed reset');
  assert.equal(board.used('chatgpt', WEEK_MS, Date.now()).replies, 1, 'a refused call is no reply');
  // The same code inside response.failed.
  board.noteReply('chatgpt', 0);
  replies.push((res) => res.writeHead(200, CHATGPT_HEADERS).end(`data: ${JSON.stringify({ type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'x' } } })}\n\n`));
  assert.match(await run(), /^error: /);
  assert.equal(board.limit('chatgpt', Date.now())?.state, 'reached');
  // The next good reply clears it.
  replies.push((res) => res.writeHead(200, CHATGPT_HEADERS).end(completed(10, 5)));
  assert.equal(await run(), 'Hi.');
  assert.equal(board.limit('chatgpt', Date.now()), undefined);
  // 503: couldn't be checked (the call fails as before; the meter says so without blocking anything).
  replies.push((res) => res.writeHead(503, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code: 'subscription_sharing_usage_unavailable' } })));
  assert.match(await run(), /usage isn't available right now/);
  assert.equal(board.limit('chatgpt', Date.now())?.state, 'unavailable');
  // Any other error leaves the meter alone.
  board.noteReply('chatgpt', 0);
  replies.push((res) => res.writeHead(500).end('boom'));
  await run();
  assert.equal(board.limit('chatgpt', Date.now()), undefined);
});

test('T202 Grok program: results with token counts count as used; its usage-limit error shows Limit reached (reset only from its words)', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const board = new QuotaBoard();
  setQuotaBoard(board);
  resetHeard();
  t.after(() => setQuotaBoard(undefined));
  t.mock.method(console, 'log', () => {});
  let env: Record<string, string> = { FAKE_GROK_USAGE: '1' };
  const p = new CliAgentProvider(
    { id: 'grok-sub', label: 'Grok', kind: 'grok-cli', baseUrl: '' },
    { kind: 'grok', bin: process.execPath, binArgs: ['--disable-warning=ExperimentalWarning', join(ROOT, 'test', 'fixtures', 'fake-grok.ts')], home: join(dir, 'agents', 'grok'), tmpDir: join(dir, 'tmp'), env: () => env, tools: false },
  );
  const run = async () => {
    let failed = '';
    try {
      for await (const ev of p.stream({ model: 'grok-4.6', messages: [{ role: 'user', content: 'test' }] })) void ev;
    } catch (e) {
      failed = (e as Error).message;
    }
    return failed;
  };
  assert.equal(await run(), '');
  assert.equal(board.get('grok-sub'), undefined, 'no pool numbers');
  assert.deepEqual(board.used('grok-sub', FIVE_HOURS_MS, Date.now()), { replies: 1, tokens: 1500 });
  env = { FAKE_GROK_LIMIT: "You've reached your usage limit. It resets in 2 hours." };
  const before = Date.now();
  assert.match(await run(), /usage limit is reached/);
  const hit = board.limit('grok-sub', Date.now());
  assert.equal(hit?.state, 'reached');
  assert.ok(hit!.resetsAt! >= before + 2 * 3600_000 && hit!.resetsAt! <= Date.now() + 2 * 3600_000);
  env = { FAKE_GROK_LIMIT: 'usage limit reached' };
  await run();
  assert.equal(board.limit('grok-sub', Date.now())?.resetsAt, undefined, 'no reset in the words: none shown');
  env = {};
  assert.equal(await run(), '');
  assert.equal(board.limit('grok-sub', Date.now()), undefined, 'the next good reply clears it');
  assert.equal(board.used('grok-sub', WEEK_MS, Date.now()).replies, 2);
});

const PROVIDERS: ProviderConfig[] = [
  { id: 'chatgpt', label: 'ChatGPT (your plan)', kind: 'chatgpt', baseUrl: 'https://api.openai.com/v1' },
  { id: 'claude-sub', label: 'Claude (your subscription)', kind: 'claude-code', baseUrl: 'https://api.anthropic.com' },
  { id: 'grok-sub', label: 'Grok (SuperGrok / X Premium+)', kind: 'grok-cli', baseUrl: 'https://cli-chat-proxy.grok.com' },
  { id: 'ollama-cloud', label: 'Ollama Cloud (API key)', kind: 'openai-compatible', baseUrl: 'https://ollama.com/v1', needsKey: true },
];

test('T202 route: ChatGPT and Grok carry used counts and a reached limit; Claude and Ollama numbers stay exactly as they were', async (t) => {
  const board = new QuotaBoard();
  setQuotaBoard(board);
  resetHeard();
  t.after(() => setQuotaBoard(undefined));
  const { server: ollama, url } = await listen((_req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ included: { balance_usd: 60, allowance_usd: 100 } })));
  const before = process.env.SARA_OLLAMA_BALANCE_URL;
  process.env.SARA_OLLAMA_BALANCE_URL = `${url}/api/balance`;
  resetQuotaPolls();
  t.after(() => {
    ollama.close();
    if (before === undefined) delete process.env.SARA_OLLAMA_BALANCE_URL;
    else process.env.SARA_OLLAMA_BALANCE_URL = before;
  });
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date(NOW) });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  app.settings.update({ providers: PROVIDERS });
  app.vault.set(vaultKeyFor('ollama-cloud'), 'test-ollama-key');
  app.subscriptions = { chatgpt: { status: () => ({ signedIn: true, planUsage: true }) }, claudeStatus: () => ({ signedIn: true }), grokStatus: () => ({ signedIn: true }) } as unknown as Subscriptions;
  const auth = new OwnerAuth(dir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), info: { version: '3.73.0', revision: null, startedAt: new Date().toISOString() } } as never);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const get = async () => (await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/quota`, { headers: { authorization: `Bearer ${auth.newToken}` } })).json()) as { meters: Record<string, unknown>[] };
  board.noteReply('chatgpt', 1500, NOW - 3600_000);
  board.noteReply('chatgpt', 500, NOW - 2 * 86400_000);
  board.noteReply('grok-sub', 1500, NOW - 600_000);
  board.noteLimit('grok-sub', 'reached', NOW - 300_000);
  board.noteReply('claude-sub', 99, NOW - 600_000);
  board.note('claude-sub', 'claude', [{ id: 'five_hour', usedPercent: 30, resetsAt: NOW + 3600_000 }], 'stream', NOW);
  const r = await get();
  const by = Object.fromEntries(r.meters.map((m) => [m.providerId, m]));
  assert.deepEqual(by.chatgpt, { providerId: 'chatgpt', kind: 'chatgpt', label: 'ChatGPT (your plan)', usageUrl: 'https://chatgpt.com/settings/usage', state: 'waiting', windows: [], used: { fiveHours: { replies: 1, tokens: 1500 }, week: { replies: 2, tokens: 2000 } } });
  assert.deepEqual(by['grok-sub']!.limit, { state: 'reached', at: NOW - 300_000 });
  assert.deepEqual(by['grok-sub']!.used, { fiveHours: { replies: 1, tokens: 1500 }, week: { replies: 1, tokens: 1500 } });
  assert.equal(by['grok-sub']!.state, 'unreported');
  // Claude with numbers and Ollama Cloud: exactly the T131 shape, no counts added.
  assert.deepEqual(by['claude-sub'], { providerId: 'claude-sub', kind: 'claude', label: 'Claude (your subscription)', usageUrl: 'https://claude.ai/settings/usage', state: 'live', windows: [{ id: 'five_hour', left: 70, resetsAt: NOW + 3600_000 }], updatedAt: NOW, source: 'stream' });
  assert.equal(by['ollama-cloud']!.state, 'live');
  assert.equal('used' in by['ollama-cloud']!, false);
  assert.equal(app.providerCalls, 0, 'no model call to learn any of it');
});

type View = { name: string; left: number | null; level: string; label: string; big: string; lines: string[]; note: string; manage: string; manageLabel: string; limit: string };

test('T202 web: quotaView for used, limit reached, couldn\'t be checked and quiet Claude; never a percent for ChatGPT or Grok', async () => {
  const { quotaView, phoneView } = await web();
  const data = (meters: unknown[]) => ({ show: true, meters });
  const used = { fiveHours: { replies: 3, tokens: 12400 }, week: { replies: 21, tokens: 98000 } };
  const v: View[] = quotaView(
    data([
      { providerId: 'chatgpt', kind: 'chatgpt', state: 'quiet', usageUrl: 'https://chatgpt.com/settings/usage', windows: [], used },
      { providerId: 'grok-sub', kind: 'grok', state: 'unreported', usageUrl: 'https://accounts.x.ai/', windows: [], used: { fiveHours: { replies: 1, tokens: 0 }, week: { replies: 1, tokens: 0 } }, limit: { state: 'reached', at: NOW - 600_000, resetsAt: NOW + 2 * 3600_000 } },
      { providerId: 'chatgpt-2', kind: 'chatgpt', state: 'quiet', usageUrl: 'https://chatgpt.com/settings/usage', windows: [], used: { fiveHours: { replies: 0, tokens: 0 }, week: { replies: 4, tokens: 900 } }, limit: { state: 'reached', at: NOW - 3600_000 } },
      { providerId: 'chatgpt-3', kind: 'chatgpt', state: 'quiet', usageUrl: 'https://chatgpt.com/settings/usage', windows: [], used, limit: { state: 'unavailable', at: NOW - 120_000 } },
      { providerId: 'claude-sub', kind: 'claude', state: 'quiet', usageUrl: 'https://claude.ai/settings/usage', windows: [], used: { fiveHours: { replies: 2, tokens: 500 }, week: { replies: 2, tokens: 500 } } },
    ]),
    NOW,
    'en-US',
  );
  assert.deepEqual(v[0], {
    key: 'chatgpt', kind: 'chatgpt', name: 'ChatGPT', left: null, level: 'used', label: '3 used in 5 h', big: '3 used in 5 h',
    lines: ['Used here in the last 5 hours: 3 replies, 12,400 tokens', 'This week: 21 replies, 98,000 tokens'],
    note: "ChatGPT doesn't share your plan's limit with apps", updated: '', manage: 'https://chatgpt.com/settings/usage', manageLabel: 'Manage usage', used5: 3, limit: '',
  });
  assert.equal(v[1]!.level, 'low');
  assert.equal(v[1]!.label, 'Limit reached');
  assert.equal(v[1]!.lines[0], 'Reached 10 min ago');
  assert.match(v[1]!.lines[1]!, /^Starts again \d{1,2}:\d{2}\s?PM$/, 'Grok: the reset its words gave');
  assert.deepEqual(v[1]!.lines.slice(2), ['Used here in the last 5 hours: 1 reply', 'This week: 1 reply'], 'no token count: replies only');
  assert.equal(v[1]!.manageLabel, 'See usage at Grok');
  assert.deepEqual(v[2]!.lines.slice(0, 2), ['Reached 1 h ago', "ChatGPT doesn't say when it starts again"], 'ChatGPT: no reset inferred');
  assert.equal(v[2]!.lines[2], 'Used here in the last 5 hours: 0 replies');
  assert.equal(v[3]!.lines[0], "Usage couldn't be checked 2 min ago");
  assert.equal(v[3]!.level, 'used', "couldn't be checked: quiet, not an alarm");
  assert.equal(v[4]!.note, 'Claude reports how much is left only near a limit', 'Claude keeps its own reason');
  assert.equal(v[4]!.label, '2 used in 5 h');
  for (const x of v) assert.equal(x.left, null, 'never a percent without numbers');
  for (const x of v) assert.doesNotMatch(`${x.label} ${x.lines.join(' ')}`, /%/);
  // Phones: a reached limit first, else the lowest known percent, else the replies used, else muted.
  assert.deepEqual(phoneView(v), { level: 'low', left: null, label: 'Limit reached', aria: 'Grok: limit reached' });
  const live: View[] = quotaView(data([{ providerId: 'c', kind: 'claude', state: 'live', windows: [{ id: 'five_hour', left: 40 }], updatedAt: NOW }, { providerId: 'chatgpt', kind: 'chatgpt', state: 'quiet', windows: [], used }]), NOW, 'en-US');
  assert.deepEqual(phoneView(live), { level: 'ok', left: 40, label: '40%', aria: 'Subscriptions: 40% left at the lowest' });
  assert.equal(live[0]!.label, '40%', 'numbers read as before');
  assert.equal(live[0]!.big, '40% left');
  const usedOnly: View[] = quotaView(data([{ providerId: 'chatgpt', kind: 'chatgpt', state: 'quiet', windows: [], used }, { providerId: 'g', kind: 'grok', state: 'unreported', windows: [], used: { fiveHours: { replies: 2, tokens: 0 }, week: { replies: 2, tokens: 0 } } }]), NOW, 'en-US');
  assert.equal(phoneView(usedOnly).label, '5 used in 5 h');
  assert.equal(phoneView(usedOnly).level, 'used');
  const none: View[] = quotaView(data([{ providerId: 'g', kind: 'grok', state: 'unreported', windows: [] }]), NOW, 'en-US');
  assert.deepEqual(phoneView(none), { level: 'muted', left: null, label: '', aria: 'What is left of your subscriptions' });
  assert.equal(none[0]!.note, "Grok doesn't report how much is left", 'nothing used yet: the T134 words');
});

test('T202 web (fake page, phone width): one ring with the combined state that opens every signed-in meter', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const w = installFakeDom({ addEventListener() {}, innerWidth: 375 });
  t.after(() => w.restore());
  const doc = w.document;
  const host = doc.createElement('div');
  host.id = 'quota-meters';
  host.hidden = true;
  const pop = doc.createElement('div');
  pop.id = 'quota-pop';
  pop.hidden = true;
  (pop as unknown as { style: Record<string, string> }).style = {};
  doc.body.append(host, pop);
  const answer = {
    show: true,
    meters: [
      { providerId: 'chatgpt', kind: 'chatgpt', state: 'quiet', usageUrl: 'https://chatgpt.com/settings/usage', windows: [], used: { fiveHours: { replies: 2, tokens: 300 }, week: { replies: 2, tokens: 300 } } },
      { providerId: 'grok-sub', kind: 'grok', state: 'unreported', usageUrl: 'https://accounts.x.ai/', windows: [], used: { fiveHours: { replies: 1, tokens: 0 }, week: { replies: 1, tokens: 0 } } },
      { providerId: 'claude-sub', kind: 'claude', state: 'quiet', usageUrl: 'https://claude.ai/settings/usage', windows: [] },
    ],
  };
  const { initQuota } = await web();
  initQuota({ api: async () => answer });
  await settle();
  assert.equal(host.hidden, false);
  const pills = host.querySelectorAll('.qm:not(.qm-one)');
  assert.deepEqual(pills.map((b: FakeElement) => b.dataset.provider), ['chatgpt', 'grok-sub', 'claude-sub']);
  assert.equal(pills[0]!.querySelector('.qm-pct')?.textContent, '2 used in 5 h');
  assert.ok(pills[0]!.classList.contains('qm-used'));
  assert.equal(pills[2]!.querySelector('.qm-pct'), null, 'nothing used on Claude yet: the muted ring as before');
  const one = host.querySelector('.qm-one')!;
  assert.ok(one.classList.contains('qm-used'), 'phones: no percent anywhere, so the replies used, not a hidden ring');
  assert.equal(one.querySelector('.qm-pct')?.textContent, '3 used in 5 h');
  assert.match(one.title, /ChatGPT: 2 used in 5 h\nGrok: 1 used in 5 h\nClaude$/);
  one.click();
  assert.equal(pop.hidden, false);
  assert.deepEqual(pop.querySelectorAll('.qm-sec strong').map((s: FakeElement) => s.textContent), ['ChatGPT', 'Grok', 'Claude'], 'every signed-in subscription in the list');
  assert.match(pop.textContent, /Used here in the last 5 hours: 2 replies, 300 tokens/);
  assert.match(pop.textContent, /Grok doesn't share your plan's limit with apps/);
  assert.deepEqual(pop.querySelectorAll('a').map((a: FakeElement) => a.textContent), ['Manage usage', 'See usage at Grok', 'See usage at Claude']);
  // A reached limit on one of them: the phone ring says so.
  answer.meters[1] = { ...answer.meters[1]!, limit: { state: 'reached', at: Date.now() } } as never;
  const { quotaKick } = await web();
  await quotaKick();
  const ring = host.querySelector('.qm-one')!;
  assert.ok(ring.classList.contains('qm-low'));
  assert.equal(ring.querySelector('.qm-pct')?.textContent, 'Limit reached');
  assert.ok(ring.querySelector('svg')!.getAttribute('class')!.includes('low none'), 'the ring drawn in danger, no arc');
});
