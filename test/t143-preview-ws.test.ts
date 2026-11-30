// T143: hot reload in previews. WebSocket upgrades pass through the preview proxy to the dev
// server her job runs (a local fake with a WebSocket endpoint), with the preview's protections:
// the token, the one port, only the sandboxed app; and the doctor names the testing browser's version.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { OwnerAuth } from '../src/auth.ts';
import { BrowserGuard, PREVIEW_HOST } from '../src/browser-guard.ts';
import { browserVersion, type BrowserInfo } from '../src/browser.ts';
import { runDoctor } from '../src/doctor.ts';
import { PreviewManager, rewriteHtml, type PreviewJobs } from '../src/preview.ts';
import { socketShim } from '../src/preview-ws.ts';
import { createSaraServer } from '../src/server.ts';
import { acceptWebSocket, connectWebSocket, type WsConnection } from '../src/ws.ts';
import { listen, makeApp, ROOT, tempDir } from './helpers.ts';

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-30T12:00:00Z') };
const app = makeApp(dir, clock);
const auth = new OwnerAuth(dir, () => clock.now);
const ownerToken = auth.newToken!;
let base = '';
let appPort = 0;
let otherPort = 0;
let cookie = '';

// The dev server her job runs: a page and a hot-reload socket that greets, then echoes.
const handshakes: { url: string; headers: IncomingHttpHeaders }[] = [];
const devApp = await listen((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<!doctype html><html><head><script type="module" src="/@vite/client"></script></head><body>app</body></html>');
});
devApp.server.on('upgrade', (req, socket, head) => {
  handshakes.push({ url: req.url ?? '', headers: req.headers });
  if (req.url === '/cookie') {
    // A handshake answer with extras: only the WebSocket headers may come back.
    const accept = createHash('sha1').update(`${String(req.headers['sec-websocket-key'])}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: vite-hmr\r\nSet-Cookie: dev=1\r\nX-Powered-By: devserver\r\n\r\n`);
    return;
  }
  const ws = acceptWebSocket(req, socket, head);
  if (!ws) return;
  // A raw client sees the greeting at once; a client object asks for a push ("update").
  if (req.url?.includes('greet')) ws.send(JSON.stringify({ type: 'connected' }));
  ws.onMessage = (m) => ws.send(String(m) === 'push' ? JSON.stringify({ type: 'update' }) : `echo:${String(m)}`);
});
// Another local service her job did not open: must never see an upgrade.
let otherUpgrades = 0;
const otherService = await listen((_req, res) => res.end('SECRET'));
otherService.server.on('upgrade', (_req, socket) => {
  otherUpgrades++;
  socket.destroy();
});

let jobAlive = true;
let owned = true;
const jobs: PreviewJobs = {
  running: () => (jobAlive ? [{ id: 1, conversationId: 'c', workspace: 'main', label: 'npx vite', kind: 'command', status: 'running', exitCode: null, startedAt: '', endedAt: null, tail: '' }] : []),
  pidOf: (id) => (id === 1 && jobAlive ? 4242 : undefined),
};
const previews = new PreviewManager({ owns: async (pid, port) => owned && pid === 4242 && port === appPort, ownPorts: () => [Number(new URL(base || 'http://x:1').port)] });
app.previews = previews;
const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });

before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  appPort = Number(new URL(devApp.url).port);
  otherPort = Number(new URL(otherService.url).port);
  const res = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: ownerToken }) });
  cookie = res.headers.get('set-cookie')!.split(';')[0];
});
after(async () => {
  server.close();
  server.closeAllConnections();
  devApp.server.close();
  devApp.server.closeAllConnections();
  otherService.server.close();
  app.store.close();
  await new Promise((r) => setTimeout(r, 200));
  cleanup();
});

async function open(): Promise<string> {
  jobAlive = true;
  owned = true;
  const c = app.store.createConversation({ title: 'vite app' });
  return (await previews.start({ conversationId: c.id, workspace: 'main', port: appPort, jobs })).token;
}

const KEY = 'dGhlIHNhbXBsZSBub25jZQ==';

/** A raw handshake to `port`; resolves with the answer's head (or what came before the close). */
function handshake(port: number, target: string, headers: Record<string, string> = {}, pre = ''): Promise<{ head: string; socket: Socket }> {
  return new Promise((resolve) => {
    const s = connect(port, '127.0.0.1');
    let got = '';
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve({ head: got, socket: s });
    };
    s.on('data', (d) => {
      got += d.toString('latin1');
      if (got.includes('\r\n\r\n')) finish();
    });
    s.on('close', finish);
    s.on('error', finish);
    const h = { Host: `127.0.0.1:${port}`, Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Key': KEY, 'Sec-WebSocket-Version': '13', ...headers };
    s.write(`${pre}GET ${target} HTTP/1.1\r\n${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
  });
}

function nextMessage(ws: WsConnection): Promise<string> {
  return new Promise((resolve) => {
    ws.onMessage = (m) => resolve(String(m));
  });
}

test('hot reload: messages pass both ways between the sandboxed app and the dev server', async () => {
  const t = await open();
  const ws = await connectWebSocket(`${base.replace('http:', 'ws:')}/preview/${t}/?token=hmr1`, { headers: { Origin: 'null', 'Sec-WebSocket-Protocol': 'vite-hmr', Cookie: cookie, Authorization: `Bearer ${ownerToken}`, 'X-Forwarded-For': '1.2.3.4' } });
  const pushed = nextMessage(ws);
  ws.send('push');
  assert.equal(await pushed, '{"type":"update"}', 'the dev server’s message reaches the page');
  const echoed = nextMessage(ws);
  ws.send('ping 1');
  assert.equal(await echoed, 'echo:ping 1', 'the page’s message reaches the dev server and back');
  // The handshake the dev server saw was rebuilt: its own address, nothing of the owner's.
  const h = handshakes.at(-1)!;
  assert.equal(h.url, '/?token=hmr1');
  assert.equal(h.headers.host, `127.0.0.1:${appPort}`);
  assert.equal(h.headers.origin, `http://127.0.0.1:${appPort}`);
  assert.equal(h.headers['sec-websocket-protocol'], 'vite-hmr');
  for (const k of ['cookie', 'authorization', 'x-forwarded-for']) assert.equal(h.headers[k], undefined, `${k} must not reach the app`);
  ws.close();
});

test('only the WebSocket headers of the dev server’s answer come back (no Set-Cookie)', async () => {
  const t = await open();
  const { head, socket } = await handshake(Number(new URL(base).port), `/preview/${t}/cookie`, { Origin: 'null' });
  socket.destroy();
  assert.match(head, /^HTTP\/1\.1 101 /);
  assert.match(head, /sec-websocket-accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=/i);
  assert.match(head, /sec-websocket-protocol: vite-hmr/i);
  assert.doesNotMatch(head, /set-cookie|x-powered-by/i);
});

test('refused: no token, a wrong token, another site, Sara’s own page, a bad path', async () => {
  const t = await open();
  const port = Number(new URL(base).port);
  const before = handshakes.length;
  assert.match((await handshake(port, '/preview/', { Origin: 'null' })).head, /^HTTP\/1\.1 404/);
  assert.match((await handshake(port, `/preview/${'0'.repeat(32)}/`, { Origin: 'null' })).head, /^HTTP\/1\.1 404/);
  assert.match((await handshake(port, `/preview/${t}/`, { Origin: 'https://evil.example' })).head, /^HTTP\/1\.1 403/, 'a page on another site');
  assert.match((await handshake(port, `/preview/${t}/`, { Origin: base })).head, /^HTTP\/1\.1 403/, 'Sara’s own page');
  assert.match((await handshake(port, `/preview/${t}/a/../../x`, { Origin: 'null' })).head, /^HTTP\/1\.1 400/);
  assert.match((await handshake(port, `/preview/${t}/`, { Origin: 'null', 'Sec-WebSocket-Key': 'short' })).head, /^HTTP\/1\.1 400/);
  // Signed in as the owner is not enough: the preview token is what opens it.
  assert.match((await handshake(port, '/preview/x/', { Origin: base, Cookie: cookie })).head, /^HTTP\/1\.1 404/);
  assert.equal(handshakes.length, before, 'the dev server saw none of them');
});

test('never another port: the Host header, an absolute address or a lost port reach nothing else', async () => {
  const t = await open();
  const port = Number(new URL(base).port);
  const before = handshakes.length;
  // The Host header names another local port: ignored, the preview's own port is used.
  const viaHost = await handshake(port, `/preview/${t}/?token=h`, { Origin: 'null', Host: `127.0.0.1:${otherPort}` });
  viaHost.socket.destroy();
  // An absolute request target to the other port is not a preview at all.
  const absolute = await handshake(port, `http://127.0.0.1:${otherPort}/`, { Origin: 'null' });
  absolute.socket.destroy();
  assert.doesNotMatch(absolute.head, /^HTTP\/1\.1 101/);
  // A path that spells out another address stays a path on the app's port.
  const spelled = await handshake(port, `/preview/${t}/http:/127.0.0.1:${otherPort}/`, { Origin: 'null' });
  spelled.socket.destroy();
  // Her job no longer listens there (another program took the port): refused and the preview ends.
  owned = false;
  assert.match((await handshake(port, `/preview/${t}/`, { Origin: 'null' })).head, /^HTTP\/1\.1 404/);
  assert.equal(previews.get(t), undefined);
  // A preview can't be opened for a port her job doesn't own.
  owned = true;
  await assert.rejects(previews.start({ conversationId: 'c', workspace: 'main', port: otherPort, jobs }));
  assert.equal(otherUpgrades, 0, 'the other local service never saw an upgrade');
  assert.ok(handshakes.slice(before).every((h) => h.headers.host === `127.0.0.1:${appPort}`));
});

test('open sockets close when the preview is stopped or its job ends', async () => {
  let t = await open();
  const wsUrl = () => `${base.replace('http:', 'ws:')}/preview/${t}/`;
  let ws = await connectWebSocket(wsUrl(), { headers: { Origin: 'null' } });
  let closed = new Promise<void>((r) => (ws.onClose = () => r()));
  previews.stop(t);
  await closed;
  t = await open();
  ws = await connectWebSocket(wsUrl(), { headers: { Origin: 'null' } });
  closed = new Promise<void>((r) => (ws.onClose = () => r()));
  previews.jobEnded(1, jobs);
  await closed;
});

test('member and demo servers refuse preview sockets', async () => {
  const t = await open();
  const demo = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), demo: true } as never);
  await new Promise<void>((r) => demo.listen(0, '127.0.0.1', r));
  try {
    const port = (demo.address() as AddressInfo).port;
    assert.doesNotMatch((await handshake(port, `/preview/${t}/`, { Origin: 'null' })).head, /^HTTP\/1\.1 101/);
  } finally {
    demo.close();
    demo.closeAllConnections();
  }
});

test('the testing browser: a WebSocket through a CONNECT tunnel to the preview host reaches the app', async () => {
  const t = await open();
  const guard = new BrowserGuard({ preview: (req, res, raw) => previews.handle(req, res, raw), previewUpgrade: (req, socket, head, raw) => previews.handleUpgrade(req, socket, head, raw), webAllowed: () => false });
  const gport = await guard.listen();
  try {
    const tunnel = `CONNECT ${PREVIEW_HOST}:80 HTTP/1.1\r\nHost: ${PREVIEW_HOST}:80\r\n\r\n`;
    const r = await new Promise<string>((resolve) => {
      const s = connect(gport, '127.0.0.1');
      let got = '';
      s.on('data', (d) => {
        got += d.toString('latin1');
        // The dev server's first message: an unmasked text frame.
        if (got.includes('{"type":"connected"}')) {
          s.destroy();
          resolve(got);
        }
      });
      s.on('close', () => resolve(got));
      s.write(`${tunnel}GET /preview/${t}/?greet=1 HTTP/1.1\r\nHost: ${PREVIEW_HOST}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nOrigin: null\r\nSec-WebSocket-Key: ${KEY}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
    });
    assert.match(r, /^HTTP\/1\.1 200 Connection Established/);
    assert.match(r, /HTTP\/1\.1 101 /);
    assert.match(r, /\{"type":"connected"\}/);
    // A page in it can't tunnel to another local port, nor open a socket from another site.
    const other = await handshake(gport, '/', {}, `CONNECT 127.0.0.1:${otherPort} HTTP/1.1\r\nHost: 127.0.0.1:${otherPort}\r\n\r\n`);
    other.socket.destroy();
    assert.match(other.head, /^HTTP\/1\.1 403/);
    const foreign = await handshake(gport, `/preview/${t}/`, { Origin: 'https://evil.example', Host: PREVIEW_HOST }, tunnel);
    foreign.socket.destroy();
    assert.match(foreign.head.split('\r\n\r\n').slice(1).join('\r\n\r\n'), /^HTTP\/1\.1 403/);
    assert.equal(otherUpgrades, 0);
  } finally {
    guard.close();
  }
});

test('pages get a small script that keeps root-path hot-reload sockets inside the preview', () => {
  const b = '/preview/0123456789abcdef0123456789abcdef/';
  const html = rewriteHtml('<!doctype html><html><head><script type="module" src="/@vite/client"></script></head></html>', b);
  assert.ok(html.indexOf(socketShim(b)) < html.indexOf('@vite/client'), 'runs before the app’s own scripts');
  const code = /<script>([\s\S]*?)<\/script>/.exec(socketShim(b))![1];
  const opened: { url: string; protocols?: unknown }[] = [];
  class FakeWs {
    constructor(url: string, protocols?: unknown) {
      opened.push({ url, ...(protocols !== undefined ? { protocols } : {}) });
    }
  }
  const window = { WebSocket: FakeWs as unknown };
  const location = { href: `https://sara.example${b}index.html`, host: 'sara.example' };
  runInNewContext(code, { window, location, URL, String });
  const W = window.WebSocket as new (u: string, p?: unknown) => unknown;
  new W('wss://sara.example/?token=abc', 'vite-hmr'); // Vite
  new W('wss://sara.example/_next/webpack-hmr'); // Next.js
  new W(`https://sara.example${b}ws`); // already inside the preview, http(s) form
  new W('wss://other.example/socket'); // another host: left alone
  assert.deepEqual(opened, [
    { url: `wss://sara.example${b}?token=abc`, protocols: 'vite-hmr' },
    { url: `wss://sara.example${b}_next/webpack-hmr` },
    { url: `wss://sara.example${b}ws` },
    { url: 'wss://other.example/socket' },
  ]);
  // Put in twice (a page that is rewritten again): still one layer.
  runInNewContext(code, { window, location, URL, String });
  opened.length = 0;
  new (window.WebSocket as new (u: string) => unknown)('wss://sara.example/x');
  assert.deepEqual(opened, [{ url: `wss://sara.example${b}x` }]);
});

test('doctor: the testing browser line names its version, read without starting it', async (t) => {
  const win: BrowserInfo = { found: true, path: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', name: 'Microsoft Edge', kind: 'edge', how: '' };
  assert.equal(browserVersion(win, 'win32', { readdir: () => ['msedge.exe', '131.0.2903.70', '142.0.3595.53', 'SetupMetrics', '99.0.1.2'] }), '142.0.3595.53');
  assert.equal(browserVersion(win, 'win32', { readdir: () => ['msedge.exe'] }), undefined);
  const mac: BrowserInfo = { found: true, path: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', name: 'Google Chrome', kind: 'chrome', how: '' };
  let read = '';
  assert.equal(browserVersion(mac, 'darwin', { readFile: (f) => ((read = f), '<dict><key>CFBundleShortVersionString</key>\n\t<string>143.0.7499.40</string></dict>') }), '143.0.7499.40');
  assert.equal(read, '/Applications/Google Chrome.app/Contents/Info.plist');
  const linux: BrowserInfo = { found: true, path: '/opt/sara-browser/chrome-linux64/chrome', name: 'Google Chrome', kind: 'chrome', how: '' };
  assert.equal(browserVersion(linux, 'linux', { run: () => 'Google Chrome for Testing 141.0.7390.54 \n' }), '141.0.7390.54');
  assert.equal(browserVersion(linux, 'linux', { run: () => { throw new Error('no'); } }), undefined);
  assert.equal(browserVersion({ found: false, how: '' }, 'linux', { run: () => '1.2.3' }), undefined);

  const d = tempDir();
  const a = makeApp(d.dir, { now: new Date('2026-11-30T12:00:00Z') });
  t.after(() => {
    a.store.close();
    d.cleanup();
  });
  const checks = await runDoctor({ dataDir: d.dir, settings: a.settings, vault: a.vault, browser: () => win, browserVersion: (b) => (b === win ? '142.0.3595.53' : undefined) });
  const line = checks.find((c) => c.name === 'Testing browser')!;
  assert.equal(line.status, 'ok');
  assert.match(line.detail, /^Microsoft Edge 142\.0\.3595\.53 found at /);
  const unknown = await runDoctor({ dataDir: d.dir, settings: a.settings, vault: a.vault, browser: () => win, browserVersion: () => undefined });
  assert.match(unknown.find((c) => c.name === 'Testing browser')!.detail, /^Microsoft Edge found at /);
});
