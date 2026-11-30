// T179 (C27): EventSource hot reload (webpack-hot-middleware's "/__webpack_hmr") through a preview,
// with T143's protections: only the sandboxed app (never Sara's own page), the preview's own port
// re-checked first, at most 16 open per preview, closed when the preview stops or its job ends; and
// the page script puts a root-path EventSource under the preview.
import assert from 'node:assert/strict';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { OwnerAuth } from '../src/auth.ts';
import { PreviewManager, type PreviewJobs } from '../src/preview.ts';
import { MAX_PREVIEW_SOCKETS, socketShim } from '../src/preview-ws.ts';
import { createSaraServer } from '../src/server.ts';
import { listen, makeApp, ROOT, tempDir } from './helpers.ts';

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-30T12:00:00Z') };
const app = makeApp(dir, clock);
const auth = new OwnerAuth(dir, () => clock.now);
let base = '';
let appPort = 0;

// The dev server her job runs: webpack-hot-middleware's event stream, and a way to push to it.
const streams = new Set<ServerResponse>();
const seen: { url: string; cookie?: string }[] = [];
const devApp = await listen((req, res) => {
  seen.push({ url: req.url ?? '', ...(req.headers.cookie ? { cookie: req.headers.cookie } : {}) });
  if (req.url === '/__webpack_hmr') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'set-cookie': 'dev=1' });
    res.write('data: {"action":"connected"}\n\n');
    streams.add(res);
    res.on('close', () => streams.delete(res));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/plain' });
  res.end('ok');
});
const push = (data: string) => {
  for (const s of streams) s.write(`data: ${data}\n\n`);
};

let jobAlive = true;
let owned = true;
const jobs: PreviewJobs = {
  running: () => (jobAlive ? [{ id: 1, conversationId: 'c', workspace: 'main', label: 'webpack serve', kind: 'command', status: 'running', exitCode: null, startedAt: '', endedAt: null, tail: '' }] : []),
  pidOf: (id) => (id === 1 && jobAlive ? 4242 : undefined),
};
const previews = new PreviewManager({ owns: async (pid, port) => owned && pid === 4242 && port === appPort });
app.previews = previews;
const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });

before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  appPort = Number(new URL(devApp.url).port);
});
after(async () => {
  server.close();
  server.closeAllConnections();
  devApp.server.close();
  devApp.server.closeAllConnections();
  app.store.close();
  await new Promise((r) => setTimeout(r, 200));
  cleanup();
});

async function open(): Promise<string> {
  jobAlive = true;
  owned = true;
  const c = app.store.createConversation({ title: 'webpack app' });
  return (await previews.start({ conversationId: c.id, workspace: 'main', port: appPort, jobs })).token;
}

/** The sandboxed app's EventSource request (opaque origin: cross-site, Origin null). */
const FROM_APP = { accept: 'text/event-stream', origin: 'null', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty', cookie: 'sara_session=secret' };

/** Opens a stream; resolves with its response and a reader that waits for text. */
async function stream(token: string, headers: Record<string, string> = FROM_APP) {
  const ctl = new AbortController();
  const res = await fetch(`${base}/preview/${token}/__webpack_hmr`, { headers, signal: ctl.signal });
  const reader = res.body!.getReader();
  let got = '';
  const until = async (re: RegExp, ms = 3000): Promise<boolean> => {
    const end = Date.now() + ms;
    while (!re.test(got)) {
      const left = end - Date.now();
      if (left <= 0) return false;
      const r = await Promise.race([reader.read(), new Promise<null>((ok) => setTimeout(() => ok(null), left))]);
      if (r === null) return false;
      if (r.done) return re.test(got);
      got += new TextDecoder().decode(r.value);
    }
    return true;
  };
  const closed = async (ms = 3000): Promise<boolean> => {
    const end = Date.now() + ms;
    for (;;) {
      const left = end - Date.now();
      if (left <= 0) return false;
      const r = await Promise.race([reader.read().catch(() => ({ done: true, value: undefined })), new Promise<null>((ok) => setTimeout(() => ok(null), left))]);
      if (r === null) return false;
      if (r.done) return true;
    }
  };
  return { res, until, closed, stop: () => ctl.abort() };
}

test('hot reload over EventSource: events from the dev server arrive in the sandboxed app, as they come', async () => {
  const t = await open();
  const s = await stream(t);
  assert.equal(s.res.status, 200);
  assert.match(s.res.headers.get('content-type') ?? '', /text\/event-stream/);
  assert.equal(s.res.headers.get('set-cookie'), null, 'no cookie from the dev server comes back');
  assert.match(s.res.headers.get('content-security-policy') ?? '', /sandbox/, 'the preview headers as on every preview response');
  assert.ok(await s.until(/connected/), 'the first event');
  push('{"action":"built","hash":"abc"}');
  assert.ok(await s.until(/"built"/), 'a later event arrives while the stream stays open');
  assert.ok(!seen.some((x) => x.cookie), 'Sara’s cookies never reach the dev server');
  s.stop();
  previews.stop(t);
});

test('refused from Sara’s own page, and for a preview whose port her job no longer owns', async () => {
  const t = await open();
  const own = await fetch(`${base}/preview/${t}/__webpack_hmr`, { headers: { accept: 'text/event-stream', 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' } });
  assert.equal(own.status, 403);
  await own.body?.cancel();
  const before = streams.size;
  owned = false;
  const lost = await fetch(`${base}/preview/${t}/__webpack_hmr`, { headers: FROM_APP });
  assert.equal(lost.status, 404, 're-checked before the stream starts');
  await lost.body?.cancel();
  assert.equal(streams.size, before, 'the dev server never saw it');
  assert.equal(previews.get(t), undefined, 'and the preview is closed');
});

test('streams close when the preview is stopped or its job ends', async () => {
  let t = await open();
  let s = await stream(t);
  assert.ok(await s.until(/connected/));
  previews.stop(t);
  assert.ok(await s.closed(), 'closed with the preview');
  t = await open();
  s = await stream(t);
  assert.ok(await s.until(/connected/));
  previews.jobEnded(1, jobs);
  assert.ok(await s.closed(), 'closed when the job ends');
});

test(`at most ${MAX_PREVIEW_SOCKETS} open hot-reload connections per preview`, async () => {
  const t = await open();
  const open16 = [];
  for (let i = 0; i < MAX_PREVIEW_SOCKETS; i++) {
    const s = await stream(t);
    assert.ok(await s.until(/connected/));
    open16.push(s);
  }
  const more = await fetch(`${base}/preview/${t}/__webpack_hmr`, { headers: FROM_APP });
  assert.equal(more.status, 429);
  await more.body?.cancel();
  // An ordinary request still works.
  const page = await fetch(`${base}/preview/${t}/index.txt`, { headers: { 'sec-fetch-site': 'cross-site' } });
  assert.equal(page.status, 200);
  await page.text();
  for (const s of open16) s.stop();
  previews.stop(t);
});

test('the page script puts a root-path EventSource under the preview (WebSockets as before)', () => {
  const b = '/preview/0123456789abcdef0123456789abcdef/';
  const code = /<script>([\s\S]*?)<\/script>/.exec(socketShim(b))![1];
  const opened: { kind: string; url: string; opts?: unknown }[] = [];
  class FakeEs {
    constructor(url: string, opts?: unknown) {
      opened.push({ kind: 'es', url, ...(opts !== undefined ? { opts } : {}) });
    }
  }
  class FakeWs {
    constructor(url: string) {
      opened.push({ kind: 'ws', url });
    }
  }
  const window = { EventSource: FakeEs as unknown, WebSocket: FakeWs as unknown };
  const location = { href: `https://sara.example${b}index.html`, host: 'sara.example' };
  runInNewContext(code, { window, location, URL, String });
  runInNewContext(code, { window, location, URL, String }); // rewritten twice: still one layer
  const E = window.EventSource as new (u: string, o?: unknown) => unknown;
  const W = window.WebSocket as new (u: string) => unknown;
  new E('/__webpack_hmr'); // webpack-hot-middleware's default
  new E('https://sara.example/__webpack_hmr', { withCredentials: false });
  new E(`${b}__webpack_hmr`); // already inside the preview
  new E('https://other.example/events'); // another host: left alone
  new W('wss://sara.example/ws');
  assert.deepEqual(opened, [
    { kind: 'es', url: `https://sara.example${b}__webpack_hmr` },
    { kind: 'es', url: `https://sara.example${b}__webpack_hmr`, opts: { withCredentials: false } },
    { kind: 'es', url: `https://sara.example${b}__webpack_hmr` },
    { kind: 'es', url: 'https://other.example/events' },
    { kind: 'ws', url: `wss://sara.example${b}ws` },
  ]);
  // A page without EventSource (or WebSocket) is left alone.
  const bare: Record<string, unknown> = {};
  runInNewContext(code, { window: bare, location, URL, String });
  assert.deepEqual(bare, {});
});
