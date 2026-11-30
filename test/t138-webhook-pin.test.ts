// T138: outgoing requests to an owner-typed address connect to the address that passed the
// public-address check (no second DNS lookup between the check and the request: DNS rebinding).
// Covers pinnedFetch itself (a name that does not resolve still reaches the pinned address, with
// the right Host header, SNI and certificate check), resolvePublicTarget, the webhook's outgoing
// copy, the guarded feed fetch and publicGet.
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { gzipSync } from 'node:zlib';
import { OwnerAuth } from '../src/auth.ts';
import { openFeed } from '../src/feed-together.ts';
import { pinnedFetch, publicGet, resolvePublicTarget, setPinnedConnect } from '../src/net-guard.ts';
import { createSaraServer } from '../src/server.ts';
import { HookManager } from '../src/webhooks.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';
import { makeCert } from './x509-test.ts';

const TEST_NET = '203.0.113.7'; // a documentation address: public by the rules, never reached for real

async function httpServer(t: TestContext, handle: (req: IncomingMessage, body: string) => { status?: number; headers?: Record<string, string | undefined>; body?: string | Buffer }) {
  const seen: { host?: string; method?: string; url?: string; body: string }[] = [];
  const s = createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      seen.push({ host: req.headers.host, method: req.method, url: req.url, body: b });
      const out = handle(req, b);
      res.writeHead(out.status ?? 200, Object.fromEntries(Object.entries(out.headers ?? {}).filter(([, v]) => v !== undefined)) as Record<string, string>).end(out.body ?? '');
    });
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => new Promise<void>((r) => (s.closeAllConnections(), s.close(() => r()))));
  return { port: (s.address() as AddressInfo).port, seen };
}

/** A local TLS server with a self-signed certificate for `name`: records the SNI name each connection asked for. */
async function tlsServer(t: TestContext, name: string) {
  const now = new Date();
  const cert = makeCert({ cn: name, dns: [name], notBefore: new Date(now.getTime() - 86_400_000), notAfter: new Date(now.getTime() + 86_400_000) });
  const sni: string[] = [];
  const s = createTlsServer({ cert: cert.pem, key: cert.key.export({ type: 'pkcs1', format: 'pem' }), SNICallback: (servername, cb) => (sni.push(servername), cb(null, undefined as never)) }, (_req, res) => res.writeHead(204).end());
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => new Promise<void>((r) => (s.closeAllConnections(), s.close(() => r()))));
  return { port: (s.address() as AddressInfo).port, sni };
}

test('pinnedFetch connects to the pinned address, never the name: Host header, method, body and a gzip answer', async (t) => {
  const srv = await httpServer(t, () => ({ status: 201, headers: { 'content-encoding': 'gzip', 'x-test': 'yes' }, body: gzipSync('hello back') }));
  // `.invalid` never resolves (RFC 6761): only the pin can reach the server.
  const url = new URL(`http://pinned.invalid:${srv.port}/in?x=1`);
  const r = await pinnedFetch(url, '127.0.0.1', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'hi', redirect: 'manual' });
  assert.equal(r.status, 201);
  assert.equal(r.headers.get('x-test'), 'yes');
  assert.equal(await r.text(), 'hello back');
  assert.deepEqual(srv.seen, [{ host: `pinned.invalid:${srv.port}`, method: 'POST', url: '/in?x=1', body: 'hi' }]);
  // A redirect comes back as it is (never followed).
  const redir = await httpServer(t, () => ({ status: 302, headers: { location: 'http://elsewhere.invalid/' } }));
  const r2 = await pinnedFetch(new URL(`http://pinned.invalid:${redir.port}/`), '127.0.0.1');
  assert.equal(r2.status, 302);
  assert.equal(r2.headers.get('location'), 'http://elsewhere.invalid/');
  await r2.body?.cancel();
});

test('pinnedFetch over https sends the real name as SNI and checks the certificate (a self-signed one is refused)', async (t) => {
  const tls = await tlsServer(t, 'hooks.example');
  await assert.rejects(pinnedFetch(new URL(`https://hooks.example:${tls.port}/in`), '127.0.0.1', { method: 'POST', body: '{}' }), (e: Error & { code?: string }) => /certificate|self.signed/i.test(`${e.code} ${e.message}`));
  assert.deepEqual(tls.sni, ['hooks.example']);
});

test('resolvePublicTarget resolves once and returns the checked address; private answers and names are refused', async () => {
  let calls = 0;
  const lookup = async () => (calls++, calls === 1 ? [TEST_NET, '198.51.100.9'] : ['127.0.0.1']);
  const got = await resolvePublicTarget('https://hooks.example/in', { lookup });
  assert.equal(got.url.hostname, 'hooks.example');
  assert.equal(got.address, TEST_NET);
  assert.equal(calls, 1);
  await assert.rejects(resolvePublicTarget('https://hooks.example/in', { lookup }), /private address/);
  await assert.rejects(resolvePublicTarget('https://10.0.0.5/in'), /public addresses/);
  assert.equal((await resolvePublicTarget('https://93.184.216.34/x')).address, '93.184.216.34');
  assert.equal((await resolvePublicTarget('http://localhost:9/x', { allowLoopback: true })).address, '127.0.0.1');
});

test("a webhook's outgoing copy: one lookup, connected to that address even when the name would now answer a private one", async (t) => {
  const tls = await tlsServer(t, 'hooks.example');
  const lookups: string[] = [];
  // The rebinding answer: public for the check, private for anyone who asks again.
  const lookup = async (h: string) => (lookups.push(h), lookups.length === 1 ? [TEST_NET] : ['127.0.0.1']);
  const connected: string[] = [];
  setPinnedConnect((a) => (connected.push(a), a === TEST_NET ? '127.0.0.1' : '192.0.2.1'));
  t.after(() => setPinnedConnect());
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date() };
  const app = makeApp(dir, clock);
  app.companionId = 'main';
  app.settings.update({ ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: new Date().toISOString() });
  const hm = new HookManager({ db: app.store.db, vault: app.vault, scrub: (s) => app.redactor.redact(s), now: () => clock.now, lookup });
  app.hooks = hm;
  hm.attach('main', app);
  const auth = new OwnerAuth(dir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), info: { version: '0.0.0', revision: null, startedAt: new Date().toISOString() } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => (hm.stop(), server.close(), app.store.close(), cleanup()));
  const made = hm.create({ name: 'Forwarder', verify: 'url', action: { kind: 'tell', template: 'hello {{n}}' }, forward: `https://hooks.example:${tls.port}/in` });
  const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${made.path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"n":7}' });
  assert.equal(res.status, 202);
  await hm.settle();
  assert.deepEqual(lookups, ['hooks.example'], 'the name is looked up once');
  assert.deepEqual(connected, [TEST_NET], 'the copy connects to the address that passed the check');
  assert.deepEqual(tls.sni, ['hooks.example'], 'TLS still names the real host');
  const forward = hm.store.deliveries(made.hook.id)[0].result.forward as { status: number | null; error?: string };
  assert.equal(forward.status, null);
  assert.match(String(forward.error), /certificate|self.signed/i, 'the test certificate is not trusted: the check is still made');
});

test('the guarded feed fetch and publicGet connect to the checked address on every hop', async (t) => {
  const RSS = '<?xml version="1.0"?><rss version="2.0"><channel><title>Pinned</title><item><title>One</title><guid>1</guid></item></channel></rss>';
  const srv = await httpServer(t, (req) => (req.url === '/start' ? { status: 302, headers: { location: '/feed' } } : { headers: { 'content-type': 'application/rss+xml' }, body: RSS }));
  const lookups: string[] = [];
  setPinnedConnect((a) => (a === TEST_NET ? '127.0.0.1' : '192.0.2.1'));
  t.after(() => setPinnedConnect());
  // publicGet (http allowed, like a calendar link): the redirect is checked again, and each hop is pinned.
  const page = await publicGet(`http://cal.example:${srv.port}/start`, { allowHttp: true, lookup: async (h) => (lookups.push(h), [TEST_NET]) });
  assert.match(page.text, /Pinned/);
  assert.equal(page.url, `http://cal.example:${srv.port}/feed`);
  assert.deepEqual(lookups, ['cal.example', 'cal.example'], 'each hop checked once');
  assert.deepEqual(srv.seen.map((s) => s.host), [`cal.example:${srv.port}`, `cal.example:${srv.port}`]);
  // The feed opener needs https; its refusal of a rebinding answer comes from the one check.
  await assert.rejects(openFeed('https://feeds.example/rss', { lookup: async () => ['10.0.0.1'] }), (e: { reason?: string }) => e.reason === 'address');
});
