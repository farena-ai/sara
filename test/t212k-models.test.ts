// T212 K, P1 (docs/CHOOSING_A_MODEL.md "What a pick costs") and P8 (docs/OFFLINE.md): the cost shown on
// each of Auto's picks, "subscriptions first", a subscription at its limit, and the offline fallback
// (the internet's state from a fake fetch, the chain on the GPU host's model, the plain no-host error,
// never a model on this server's CPU added). No real network: every probe is a fake fetch.
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import test from 'node:test';
import { autoChoose, costLine, pickCost, scoreCandidate, subsFirstOn, SUBS_FLOOR, type AutoCand } from '../src/auto-route.ts';
import { resolveChain } from '../src/chat.ts';
import { HttpError } from '../src/http.ts';
import { setPrivateLocal } from '../src/net-guard.ts';
import { checkInternet, cleanOfflineSettings, hostModel, internetDown, looksOffline, offlineLine, offlineSettings, offlineView, OFFLINE_NO_HOST, probeTargets, recheckIfDown, resetNetState, RECHECK_MS } from '../src/offline-fallback.ts';
import type { ProviderConfig } from '../src/providers/types.ts';
import { NEXT, type RouteCtx } from '../src/routes/context.ts';
import { createPlatformPlusRoutes } from '../src/routes/platform-plus.ts';
import type { Settings } from '../src/settings.ts';
import { createPlatformPlusTools } from '../src/tools/platform-plus.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { listen, makeApp, tempDir, type TestApp } from './helpers.ts';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const NOW = new Date('2026-12-04T12:00:00Z');

// ---------- P1: cost on each pick, subscriptions first ----------

const cand = (over: Partial<AutoCand>): AutoCand => ({ providerId: 'p', provider: 'P', model: 'm-1', local: false, billing: 'api', tools: true, vision: true, firstMs: 2000, calls: 10, errors: 0, ...over });

test('P1: each pick carries what it costs, in one plain line', () => {
  assert.deepEqual(pickCost({ billing: 'api', usdPerM: 3.2 }), { billing: 'api', usdPerM: 3.2 });
  assert.deepEqual(pickCost({ billing: 'api' }), { billing: 'api', usdPerM: null });
  assert.deepEqual(pickCost({ billing: 'subscription', usdPerM: 9 }), { billing: 'subscription' }, 'no price on a subscription');
  assert.deepEqual(pickCost({ billing: 'local', gpuHost: true }), { billing: 'local', gpuHost: true });
  assert.equal(costLine({ billing: 'subscription' }), 'part of your subscription');
  assert.equal(costLine({ billing: 'local' }), 'free, on your own hardware');
  assert.equal(costLine({ billing: 'local', gpuHost: true }), 'no per-use cost, on your GPU host');
  assert.equal(costLine({ billing: 'api', usdPerM: null }), 'paid per use, price unknown');
  assert.equal(costLine({ billing: 'api', usdPerM: 1.5 }), 'paid per use, about $1.50 per million tokens');
  const picks = autoChoose([cand({ providerId: 'a', billing: 'api', usdPerM: 2.25 })], 'chat');
  assert.deepEqual(picks[0].cost, { billing: 'api', usdPerM: 2.25 });
});

test('P1: subscriptions first puts a good subscription ahead of a better-scoring paid model; off, the score decides', () => {
  const paid = cand({ providerId: 'paid', provider: 'Paid', model: 'fast-1', billing: 'api', usdPerM: 4, firstMs: 800 });
  const sub = cand({ providerId: 'sub', provider: 'Sub', model: 'sub-1', billing: 'subscription', firstMs: 9000 });
  const plain = autoChoose([paid, sub], 'chat');
  const first = autoChoose([paid, sub], 'chat', { subsFirst: true });
  assert.ok((scoreCandidate(sub, 'chat')?.score ?? 0) >= SUBS_FLOOR, 'the subscription is good enough to go first');
  assert.equal(first[0].providerId, 'sub');
  assert.match(first[0].why, /your subscription first/);
  assert.equal(first[1].providerId, 'paid', 'the paid model stays the backup');
  // Without the rule the order is the plain score (the subscription is slow here).
  const sp = (id: string) => plain.find((p) => p.providerId === id)!.score;
  assert.equal(plain[0].providerId, sp('paid') >= sp('sub') ? 'paid' : 'sub');
  assert.doesNotMatch(plain.map((p) => p.why).join(' '), /subscription first/);
  // The setting: on unless turned off.
  assert.equal(subsFirstOn({}), true);
  assert.equal(subsFirstOn({ autoSubsFirst: false } as Partial<Settings>), false);
});

test('P1: a subscription at its limit drops to the back and says why, even with subscriptions first', () => {
  const paid = cand({ providerId: 'paid', billing: 'api', usdPerM: 4 });
  const sub = cand({ providerId: 'sub', billing: 'subscription', limitReached: true });
  const picks = autoChoose([sub, paid], 'chat', { subsFirst: true });
  assert.equal(picks[0].providerId, 'paid');
  assert.match(picks.find((p) => p.providerId === 'sub')!.why, /subscription limit reached/);
  assert.doesNotMatch(picks.find((p) => p.providerId === 'sub')!.why, /your subscription first/);
});

// ---------- P8: offline fallback ----------

const PROVIDERS: ProviderConfig[] = [
  { id: 'cloud', label: 'Cloud', kind: 'openai-compatible', baseUrl: 'https://api.example.com/v1', defaultModel: 'big-1', needsKey: true },
  { id: 'loc', label: 'This computer', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', defaultModel: 'llama3:8b', local: true },
  { id: 'host', label: 'Desk PC', kind: 'openai-compatible', baseUrl: 'http://192.168.1.5:11434/v1', defaultModel: 'gemma4:12b', local: true },
  { id: 'sub', label: 'Grok (subscription)', kind: 'grok-cli', baseUrl: 'https://cli-chat-proxy.grok.com', defaultModel: 'grok-4.7' },
];

function fresh(t: { after: (fn: () => void) => void }, patch: Partial<Settings> = {}): TestApp {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: NOW });
  resetNetState();
  t.after(() => {
    resetNetState();
    setPrivateLocal(false);
    app.store.close();
    cleanup();
  });
  app.vault.set('provider:cloud', 'sk-test-cloud');
  app.settings.update({ providers: PROVIDERS, defaultProviderId: 'cloud', defaultModel: 'big-1', ownerName: 'Alex', disclosureAcceptedAt: NOW.toISOString(), autoJobs: [], ...patch } as Partial<Settings>);
  return app;
}
const withHost = { gpu: { providerIds: ['host'] } } as unknown as Partial<Settings>;

const offline = Object.assign(new Error('fetch failed'), { cause: Object.assign(new Error('getaddrinfo ENOTFOUND api.example.com'), { code: 'ENOTFOUND' }) });
const downFetch = (async () => {
  throw offline;
}) as unknown as typeof fetch;
const upFetch = (async () => new Response(null, { status: 401 })) as unknown as typeof fetch;

test('P8: a dropped connection looks offline; a refusal, a limit or a bad answer does not', () => {
  assert.equal(looksOffline(offline), true);
  assert.equal(looksOffline(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })), true);
  assert.equal(looksOffline(new Error('getaddrinfo EAI_AGAIN api.example.com')), true);
  assert.equal(looksOffline(new Error('429 Too Many Requests')), false);
  assert.equal(looksOffline(new Error('401 Unauthorized')), false);
  assert.equal(looksOffline(undefined), false);
});

test('P8: the probe asks only the cloud providers (never this computer, the GPU host or a subscription program)', (t) => {
  const app = fresh(t, withHost);
  assert.deepEqual(probeTargets(app.settings.get()), ['https://api.example.com']);
});

test('P8: the internet state: down only when no cloud address answers; any HTTP answer is online; a down state is re-asked after a minute', async (t) => {
  const app = fresh(t, withHost);
  const s = app.settings.get();
  let clock = 1_000_000;
  const now = () => clock;
  assert.equal(await checkInternet(s, { fetch: upFetch, now }), true);
  assert.equal(internetDown(), false);
  assert.equal(await checkInternet(s, { fetch: downFetch, now }), false);
  assert.equal(internetDown(), true);
  // Within a minute nothing is asked again.
  let asked = 0;
  const counting = (async (...a: Parameters<typeof fetch>) => (asked++, upFetch(...a))) as typeof fetch;
  await recheckIfDown(s, { fetch: counting, now });
  assert.equal(asked, 0);
  assert.equal(internetDown(), true);
  clock += RECHECK_MS;
  await recheckIfDown(s, { fetch: counting, now });
  assert.equal(asked, 1);
  assert.equal(internetDown(), false, 'the cloud models come back by themselves');
});

test('P8: settings: on by default, the model must be on the GPU host, private off by default', (t) => {
  const app = fresh(t, withHost);
  const s = app.settings.get();
  assert.deepEqual(offlineSettings(s), { on: true, private: false });
  assert.deepEqual(hostModel(s), { providerId: 'host', model: 'gemma4:12b' });
  assert.throws(() => cleanOfflineSettings({ model: { providerId: 'loc', model: 'llama3:8b' } }, s), /GPU host/);
  assert.deepEqual(cleanOfflineSettings({ model: { providerId: 'host', model: 'qwen3:14b' }, private: true }, s), { on: true, private: true, model: { providerId: 'host', model: 'qwen3:14b' } });
  // No provider ticked as on the GPU host: the connect state.
  const none = fresh(t);
  const v = offlineView(none.settings.get());
  assert.equal(v.needsHost, true);
  assert.equal(v.model, undefined);
  assert.match(offlineLine(v), /connect a model on your GPU host/i);
});

const conv = (app: TestApp, o: object = {}) => app.store.createConversation({ title: 'Chat', ...o } as never);
const chainOf = (app: TestApp, c: ReturnType<typeof conv>, job: 'turn' | 'chat' = 'turn') => {
  try {
    return resolveChain(app, c, job, false).map((x) => `${x.provider.config.id}/${x.model}@${x.from}`);
  } catch (err) {
    return [`throws: ${(err as Error).message}`];
  }
};

test('P8: the internet down: the turn goes to the GPU host’s model; back online, the cloud model again', async (t) => {
  const app = fresh(t, withHost);
  const c = conv(app);
  assert.deepEqual(chainOf(app, c), ['cloud/big-1@default']);
  await checkInternet(app.settings.get(), { fetch: downFetch });
  assert.deepEqual(chainOf(app, c), ['host/gemma4:12b@offline']);
  await checkInternet(app.settings.get(), { fetch: upFetch });
  assert.deepEqual(chainOf(app, c), ['cloud/big-1@default']);
});

test('P8: the internet down with no GPU host: a plain message, never a model on this server’s CPU', async (t) => {
  const app = fresh(t);
  const c = conv(app);
  await checkInternet(app.settings.get(), { fetch: downFetch });
  assert.deepEqual(chainOf(app, c), [`throws: ${OFFLINE_NO_HOST}`]);
  assert.doesNotMatch(chainOf(app, c).join(' '), /loc\//, 'the model on this computer is not added');
  // His own pick on this computer stays (he chose it; it needs no internet).
  const mine = conv(app, { providerId: 'loc', model: 'llama3:8b' });
  assert.deepEqual(chainOf(app, mine), ['loc/llama3:8b@conversation']);
});

test('P8: fallback off: the chain is left alone; private local mode wins over the fallback', async (t) => {
  const app = fresh(t, { ...withHost, offlineFallback: { on: false } } as Partial<Settings>);
  const c = conv(app);
  await checkInternet(app.settings.get(), { fetch: downFetch });
  assert.deepEqual(chainOf(app, c), ['cloud/big-1@default']);
  app.settings.update({ offlineFallback: { on: true } } as Partial<Settings>);
  setPrivateLocal(true);
  assert.doesNotMatch(chainOf(app, c).join(' '), /@offline/);
});

test('P8: a private conversation goes to the GPU host when he chose that', (t) => {
  const app = fresh(t, { ...withHost, offlineFallback: { private: true } } as Partial<Settings>);
  const c = conv(app, { private: true });
  assert.deepEqual(chainOf(app, c), ['host/gemma4:12b@offline']);
  app.settings.update({ offlineFallback: { private: false } } as Partial<Settings>);
  assert.doesNotMatch(chainOf(app, c).join(' '), /host\//);
});

// ---------- routes and tool ----------

async function serve(t: { after: (fn: () => void) => void }, app: TestApp, opts: object = {}) {
  const ctx = { app, opts, active: new Map() } as unknown as RouteCtx;
  const handler = createPlatformPlusRoutes(ctx);
  const { server, url } = await listen(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const parts = new URL(req.url ?? '/', 'http://x').pathname.split('/').filter(Boolean).slice(1);
      if ((await handler(req, res, req.method ?? 'GET', parts)) === NEXT) throw new HttpError(404, 'next');
    } catch (err) {
      if (res.headersSent) return void res.end();
      res.writeHead(err instanceof HttpError ? err.status : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message }));
    }
  });
  t.after(() => server.close());
  return async (path: string, method = 'GET', body?: unknown) => {
    const r = await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, json: (await r.json().catch(() => null)) as Any };
  };
}

test('P8: GET /api/offline shows the state and its line; members get 403, the demo 404; her tool says the same', async (t) => {
  const app = fresh(t, withHost);
  const call = await serve(t, app);
  const r = await call('/offline');
  assert.equal(r.status, 200);
  assert.equal(r.json.internet, 'online');
  assert.equal(r.json.model.providerId, 'host');
  assert.equal(r.json.needsHost, false);
  assert.match(r.json.line, /Desk PC \(gemma4:12b\) on your GPU host/);
  assert.equal((await (await serve(t, app, { member: true }))('/offline')).status, 403);
  assert.equal((await (await serve(t, app, { demo: true }))('/offline')).status, 404);
  const tool = createPlatformPlusTools(() => app).find((x) => x.spec.name === 'offline_status')!;
  assert.match(String(await tool.run({}, { conversationId: '' } as ToolContext)), /GPU host/);
});
