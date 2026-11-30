// G7 (T114): sign-in for hosted MCP servers against a local fake OAuth MCP server: discovery from
// the 401 challenge, dynamic client registration, PKCE, a tool call with the token, renewal after
// it ran out (on time and after a refusal), one-click sign-out with revocation; elicitation as a
// question for the owner (his own reply is passed on) and roots answered with the chat's workspace.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { canonicalResource, McpOAuth, mcpOAuthVaultKey, MCP_NEEDS_CLIENT, MCP_SIGN_IN_NEEDED, parseBearerChallenge, safeEndpoint } from '../src/mcp-oauth.ts';
import { elicitAnswer } from '../src/mcp-elicit.ts';
import { mcpOAuthCallback, mcpSignInView } from '../src/routes/mcp-signin.ts';
import { McpManager } from '../src/tools/mcp.ts';
import { ToolRegistry } from '../src/tools/registry.ts';
import { Vault } from '../src/vault.ts';
import type { AddressInfo } from 'node:net';
import { OwnerAuth } from '../src/auth.ts';
import { createSaraServer } from '../src/server.ts';
import { listen, makeApp, readBody, ROOT, tempDir } from './helpers.ts';

const noSandbox = { mode: 'none' as const, network: true, detail: '' };
const REDIRECT = 'http://127.0.0.1:7981/api/mcp-oauth/callback';
type Rpc = { jsonrpc: '2.0'; id?: number | string; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown> };

/** A fake hosted MCP server with its own authorization server (all on one loopback port). */
async function fakeHosted(t: { after: (fn: () => void) => void }, o: { registration?: boolean } = {}) {
  const st = {
    urls: [] as string[],
    registered: [] as Record<string, unknown>[],
    tokenCalls: [] as Record<string, string>[],
    revoked: [] as string[],
    bearers: [] as string[],
    valid: new Set<string>(),
    refresh: new Map<string, string>(), // refresh token → client
    codes: new Map<string, { challenge: string; redirect: string; resource: string; client: string }>(),
    elicited: [] as unknown[],
    n: 0,
  };
  const waiting = new Map<string, (r: Record<string, unknown>) => void>();
  let base = '';
  const json = (res: ServerResponse, status: number, body: unknown, h: Record<string, string> = {}) => res.writeHead(status, { 'content-type': 'application/json', ...h }).end(JSON.stringify(body));
  const issue = (client: string) => {
    const n = ++st.n;
    const access = `acc-${n}-${Math.random().toString(36).slice(2)}`;
    const refresh = `ref-${n}-${Math.random().toString(36).slice(2)}`;
    st.valid.add(access);
    st.refresh.set(refresh, client);
    return { access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in: 3600, scope: 'read' };
  };
  const sse = (res: ServerResponse) => res.writeHead(200, { 'content-type': 'text/event-stream' });
  const ev = (res: ServerResponse, m: unknown) => res.write(`data: ${JSON.stringify(m)}\n\n`);
  // A server request inside the call's stream; the call finishes when Sara POSTs the answer back.
  const ask = (res: ServerResponse, method: string, params: unknown, done: (r: Record<string, unknown>) => unknown) => {
    const rid = `s${++st.n}`;
    sse(res);
    ev(res, { jsonrpc: '2.0', id: rid, method, params });
    waiting.set(rid, (r) => {
      ev(res, done(r));
      res.end();
    });
  };
  const { server, url } = await listen(async (req: IncomingMessage, res: ServerResponse) => {
    st.urls.push(req.url ?? '');
    const u = new URL(req.url ?? '/', 'http://x');
    const body = req.method === 'POST' ? await readBody(req) : '';
    if (u.pathname === '/.well-known/oauth-protected-resource/mcp') return json(res, 200, { resource: `${base}/mcp`, authorization_servers: [`${base}/auth`], scopes_supported: ['read'] });
    if (u.pathname === '/.well-known/oauth-authorization-server/auth')
      return json(res, 200, { issuer: `${base}/auth`, authorization_endpoint: `${base}/auth/authorize`, token_endpoint: `${base}/auth/token`, revocation_endpoint: `${base}/auth/revoke`, ...(o.registration === false ? {} : { registration_endpoint: `${base}/auth/register` }), code_challenge_methods_supported: ['S256'], response_types_supported: ['code'] });
    if (u.pathname === '/auth/register') {
      const r = JSON.parse(body) as Record<string, unknown>;
      st.registered.push(r);
      return json(res, 201, { client_id: `client-${st.registered.length}`, redirect_uris: r.redirect_uris, token_endpoint_auth_method: 'none' });
    }
    if (u.pathname === '/auth/authorize') {
      // The consent screen, accepted at once: a code bound to the PKCE challenge, the redirect and the resource.
      const q = u.searchParams;
      if (q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge') || q.get('response_type') !== 'code') return json(res, 400, { error: 'invalid_request' });
      const code = `code-${++st.n}`;
      st.codes.set(code, { challenge: q.get('code_challenge')!, redirect: q.get('redirect_uri')!, resource: q.get('resource')!, client: q.get('client_id')! });
      return void res.writeHead(302, { location: `${q.get('redirect_uri')}?code=${code}&state=${encodeURIComponent(q.get('state') ?? '')}&iss=${encodeURIComponent(`${base}/auth`)}` }).end();
    }
    if (u.pathname === '/auth/token') {
      const f = Object.fromEntries(new URLSearchParams(body));
      st.tokenCalls.push(f);
      if (f.resource !== `${base}/mcp`) return json(res, 400, { error: 'invalid_target' });
      if (f.grant_type === 'authorization_code') {
        const c = st.codes.get(f.code);
        st.codes.delete(f.code);
        if (!c || c.client !== f.client_id || c.redirect !== f.redirect_uri || createHash('sha256').update(f.code_verifier ?? '').digest('base64url') !== c.challenge) return json(res, 400, { error: 'invalid_grant' });
        return json(res, 200, issue(f.client_id));
      }
      if (f.grant_type === 'refresh_token') {
        if (st.refresh.get(f.refresh_token) !== f.client_id) return json(res, 400, { error: 'invalid_grant' });
        st.refresh.delete(f.refresh_token);
        return json(res, 200, issue(f.client_id));
      }
      return json(res, 400, { error: 'unsupported_grant_type' });
    }
    if (u.pathname === '/auth/revoke') {
      const f = Object.fromEntries(new URLSearchParams(body));
      st.revoked.push(f.token);
      st.valid.delete(f.token);
      st.refresh.delete(f.token);
      return void res.writeHead(200).end();
    }
    if (u.pathname === '/mcp' || u.pathname === '/open') {
      if (req.method === 'DELETE') return void res.writeHead(204).end();
      const auth = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1];
      if (u.pathname === '/mcp') {
        if (auth) st.bearers.push(auth);
        if (!auth || !st.valid.has(auth)) return json(res, 401, { error: 'invalid_token' }, { 'www-authenticate': `Bearer error="invalid_token", resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="read"` });
      }
      const msg = JSON.parse(body) as Rpc;
      // Sara's answer to one of our requests.
      if (msg.method === undefined && msg.id !== undefined) {
        waiting.get(String(msg.id))?.(msg as unknown as Record<string, unknown>);
        waiting.delete(String(msg.id));
        return void res.writeHead(202).end();
      }
      if (msg.method === 'server/discover') return json(res, 400, { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } });
      if (msg.method === 'initialize') return json(res, 200, { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'hosted', version: '1' }, seenCaps: msg.params?.capabilities } });
      if (!msg.id) return void res.writeHead(202).end();
      if (msg.method === 'tools/list') return json(res, 200, { jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'issues', inputSchema: { type: 'object' } }, { name: 'pick', inputSchema: { type: 'object' } }, { name: 'roots', inputSchema: { type: 'object' } }] } });
      if (msg.method === 'tools/call' && msg.params?.name === 'pick')
        return ask(res, 'elicitation/create', { mode: 'form', message: 'Which colour should the label be?', requestedSchema: { type: 'object', properties: { colour: { type: 'string', enum: ['red', 'blue'] } }, required: ['colour'] } }, (r) => {
          st.elicited.push(r.result);
          const a = r.result as { action?: string; content?: { colour?: string } };
          return { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: a.action === 'accept' ? `label is ${a.content?.colour}` : `nothing done (${a.action})` }] } };
        });
      if (msg.method === 'tools/call' && msg.params?.name === 'roots') return ask(res, 'roots/list', {}, (r) => ({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify(r.result) }] } }));
      return json(res, 200, { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: '2 open issues' }] } });
    }
    res.writeHead(404).end();
  });
  base = url;
  t.after(() => server.close());
  return { url, st };
}

function setup(t: { after: (fn: () => Promise<void> | void) => void }) {
  const { dir, cleanup } = tempDir();
  const vault = new Vault(dir);
  let clock = Date.now();
  const oauth = new McpOAuth(vault, { now: () => clock });
  const registry = new ToolRegistry([]);
  const mgr = new McpManager(registry, { dataDir: dir, sandbox: noSandbox, secrets: () => ({}), oauth });
  t.after(async () => {
    mgr.stopAll();
    await new Promise((r) => setTimeout(r, 100));
    cleanup();
  });
  return { dir, vault, oauth, registry, mgr, advance: (ms: number) => (clock += ms) };
}

const until = async (ok: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
};

/** Opens the provider's page like a browser would and returns where it sends the browser back. */
async function consent(authUrl: string): Promise<URL> {
  const r = await fetch(authUrl, { redirect: 'manual' });
  assert.equal(r.status, 302);
  return new URL(r.headers.get('location')!);
}

test('G7: sign-in, a tool call, renewal after expiry (on time and after a refusal) and sign-out against a fake OAuth MCP server', async (t) => {
  const { url, st } = await fakeHosted(t);
  const { dir, vault, oauth, registry, mgr, advance } = setup(t);
  const cfg = { name: 'hosted', enabled: true, transport: 'http' as const, url: `${url}/mcp` };
  const ctx = { workspaceDir: dir, signal: new AbortController().signal, sandbox: noSandbox };

  // Not signed in: the server's 401 challenge makes the card offer Sign in (no bare error).
  const first = await mgr.start(cfg);
  assert.equal(first.status, 'error');
  assert.equal(first.error, MCP_SIGN_IN_NEEDED);
  assert.equal(first.signIn?.resourceMetadata, `${url}/.well-known/oauth-protected-resource/mcp`);
  assert.deepEqual(mcpSignInView(mgr, cfg, []), { signIn: { signedIn: false, needed: true, ownClient: false } });

  // Discovery + dynamic registration + PKCE.
  const { url: page } = await oauth.start('hosted', cfg.url, REDIRECT, { challenge: first.signIn! });
  assert.equal(st.registered.length, 1);
  assert.deepEqual(st.registered[0].redirect_uris, [REDIRECT]);
  assert.equal(st.registered[0].token_endpoint_auth_method, 'none');
  const q = new URL(page).searchParams;
  assert.equal(new URL(page).pathname, '/auth/authorize');
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.equal(q.get('resource'), `${url}/mcp`);
  assert.equal(q.get('scope'), 'read');
  assert.equal(q.get('client_id'), 'client-1');
  assert.ok(!q.has('code_verifier'), 'the verifier never leaves Sara before the token request');

  // The browser comes back through Sara's callback route; the server reconnects on its own.
  const back = await consent(page);
  let html = '';
  const res = { writeHead: () => res, end: (s: string) => (html = s) } as unknown as ServerResponse;
  await mcpOAuthCallback([oauth], { url: `${back.pathname}${back.search}` } as IncomingMessage, res);
  assert.match(html, /#mcp-signin=connected/);
  await until(() => mgr.get('hosted')?.status === 'ready');
  assert.deepEqual(mcpSignInView(mgr, cfg, []).signIn && { ...(mcpSignInView(mgr, cfg, []).signIn as object), expiresAt: undefined }, { signedIn: true, needed: false, ownClient: false, expiresAt: undefined });
  assert.equal(st.tokenCalls[0].grant_type, 'authorization_code');
  assert.ok(st.tokenCalls[0].code_verifier && st.tokenCalls[0].code_verifier.length >= 43);

  // A tool call with the token.
  assert.equal(await registry.get('mcp_hosted_issues')!.run({}, ctx), '2 open issues');
  const firstAccess = st.bearers.at(-1)!;

  // The token ran out (two hours later): renewed with the refresh token before the call.
  advance(2 * 3600_000);
  assert.equal(await registry.get('mcp_hosted_issues')!.run({}, ctx), '2 open issues');
  assert.equal(st.tokenCalls.at(-1)!.grant_type, 'refresh_token');
  assert.equal(st.tokenCalls.at(-1)!.resource, `${url}/mcp`);
  const second = st.bearers.at(-1)!;
  assert.notEqual(second, firstAccess);

  // The server stops taking the token early: one refusal, a renewal, the call goes through.
  st.valid.delete(second);
  assert.equal(await registry.get('mcp_hosted_issues')!.run({}, ctx), '2 open issues');
  assert.equal(st.tokenCalls.filter((c) => c.grant_type === 'refresh_token').length, 2);

  // Tokens: never in a URL, never in plain text on disk (the vault is encrypted).
  const tokens = [...st.bearers, ...st.tokenCalls.map((c) => c.refresh_token).filter(Boolean)];
  for (const u of st.urls) for (const tok of tokens) assert.ok(!u.includes(tok), `a token in a URL: ${u}`);
  const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)]));
  for (const f of files(dir)) for (const tok of tokens) assert.ok(!readFileSync(f, 'latin1').includes(tok), `a token in ${f}`);
  assert.ok(vault.get(mcpOAuthVaultKey('hosted'))?.includes('"access"'));

  // One-click Sign out: the provider is told, the tokens go, the card offers Sign in again.
  const live = st.bearers.at(-1)!;
  await oauth.signOut('hosted');
  await mgr.start(cfg);
  assert.ok(st.revoked.includes(live));
  assert.ok(!JSON.parse(vault.get(mcpOAuthVaultKey('hosted'))!).tokens);
  assert.equal(mgr.get('hosted')?.status, 'error');
  assert.equal(mcpSignInView(mgr, cfg, []).signIn && (mcpSignInView(mgr, cfg, []).signIn as { needed: boolean }).needed, true);

  // Removing the server forgets the sign-in entirely.
  oauth.forget('hosted');
  assert.equal(vault.get(mcpOAuthVaultKey('hosted')), undefined);
});

test('G7: a refused renewal signs out quietly (Sign in again); a provider without registration asks for the owner\'s own app', async (t) => {
  const { url, st } = await fakeHosted(t, { registration: false });
  const { vault, oauth, mgr, advance } = setup(t);
  const cfg = { name: 'gh', enabled: true, transport: 'http' as const, url: `${url}/mcp` };
  await mgr.start(cfg);
  await assert.rejects(oauth.start('gh', cfg.url, REDIRECT), (e: Error & { needsClient?: boolean }) => e.message === MCP_NEEDS_CLIENT && e.needsClient === true);
  const { url: page } = await oauth.start('gh', cfg.url, REDIRECT, { own: { clientId: 'owner-app', clientSecret: 'owner-secret' } });
  assert.equal(new URL(page).searchParams.get('client_id'), 'owner-app');
  const back = await consent(page);
  await oauth.finish(back.searchParams.get('state')!, back.searchParams.get('code')!, back.searchParams.get('iss'));
  assert.equal(st.tokenCalls[0].client_secret, 'owner-secret', 'a confidential app sends its secret in the token request');
  await until(() => mgr.get('gh')?.status === 'ready');
  assert.equal(oauth.status('gh', cfg.url).ownClient, true);

  // The provider no longer accepts the refresh token: no error loop, just "sign in".
  st.refresh.clear();
  advance(2 * 3600_000);
  assert.equal(await oauth.bearer('gh', cfg.url), undefined);
  assert.equal(oauth.status('gh', cfg.url).signedIn, false);
  await mgr.start(cfg);
  assert.equal(mgr.get('gh')?.error, MCP_SIGN_IN_NEEDED);
  assert.ok(vault.get(mcpOAuthVaultKey('gh'))?.includes('owner-app'), "the owner's app is kept for the next sign-in");
  // A changed address is a different server: the old sign-in is not used for it.
  assert.equal(oauth.has('gh', `${url}/other`), false);
});

test('G7: elicitation becomes a question for the owner and his own reply is passed on; roots answer with the workspace', async (t) => {
  const { url, st } = await fakeHosted(t);
  const { dir, registry, mgr } = setup(t);
  const replies: { role: string; content: string; createdAt: string }[] = [];
  mgr.readRepliesFrom({ messagesPage: () => ({ messages: replies }) });
  const conn = await mgr.start({ name: 'open', enabled: true, transport: 'http', url: `${url}/open` });
  assert.equal(conn.status, 'ready', conn.error);
  const ctx = { workspaceDir: dir, signal: new AbortController().signal, sandbox: noSandbox, conversationId: 'c1' };

  // First call: the server asks; she gets the question to put to the owner (a pick: ask_choice).
  const asked = await registry.get('mcp_open_pick')!.run({}, ctx);
  assert.match(asked, /Which colour should the label be\?/);
  assert.match(asked, /ask_choice/);
  assert.match(asked, /"red", "blue"/);
  assert.match(asked, /call mcp_open_pick again/);
  assert.deepEqual(st.elicited.at(-1), { action: 'cancel' }, 'nothing was answered for him');

  // Calling again before he replied asks again (her own words are never taken as his answer).
  assert.match(await registry.get('mcp_open_pick')!.run({}, ctx), /needs an answer from the owner/);
  assert.deepEqual(st.elicited.at(-1), { action: 'cancel' });

  // He picks "blue" on the card: the next call passes his reply to the server.
  await new Promise((r) => setTimeout(r, 5));
  replies.push({ role: 'user', content: 'blue', createdAt: new Date(Date.now() + 1000).toISOString() });
  assert.equal(await registry.get('mcp_open_pick')!.run({}, ctx), 'label is blue');
  assert.deepEqual(st.elicited.at(-1), { action: 'accept', content: { colour: 'blue' } });

  // Another conversation has no answer of his: it is asked there.
  assert.match(await registry.get('mcp_open_pick')!.run({}, { ...ctx, conversationId: 'c2' }), /ask_choice/);

  // roots/list: the chat's workspace, as a file URI.
  const roots = JSON.parse(await registry.get('mcp_open_roots')!.run({}, ctx)) as { roots: { uri: string }[] };
  assert.equal(roots.roots.length, 1);
  assert.ok(roots.roots[0].uri.startsWith('file:'));
  assert.equal(decodeURIComponent(new URL(roots.roots[0].uri).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\//g, '').toLowerCase(), dir.replace(/[\\/]/g, '').toLowerCase());
});

test('G7: a modern server that answers input_required gets the owner\'s reply in inputResponses', async (t) => {
  const seen: Record<string, unknown>[] = [];
  const { server, url } = await listen(async (req, res) => {
    const msg = JSON.parse(await readBody(req)) as Rpc;
    const out = (r: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: r }));
    if (msg.method === 'server/discover') return out({ resultType: 'complete', supportedVersions: ['2026-07-28'], capabilities: { tools: {} } });
    if (msg.method === 'tools/list') return out({ resultType: 'complete', tools: [{ name: 'go', inputSchema: { type: 'object' } }] });
    seen.push(msg.params ?? {});
    const answers = msg.params?.inputResponses as Record<string, { action?: string; content?: { ok?: boolean } }> | undefined;
    if (!answers) return out({ resultType: 'input_required', inputRequests: { q1: { method: 'elicitation/create', params: { message: 'Archive the old board?', requestedSchema: { type: 'object', properties: { ok: { type: 'boolean' } } } } } }, requestState: 'opaque-1' });
    return out({ resultType: 'complete', content: [{ type: 'text', text: `answer ${answers.q1?.action} ${answers.q1?.content?.ok}` }] });
  });
  t.after(() => server.close());
  const { dir, registry, mgr } = setup(t);
  const replies: { role: string; content: string; createdAt: string }[] = [];
  mgr.readRepliesFrom({ messagesPage: () => ({ messages: replies }) });
  const conn = await mgr.start({ name: 'modern', enabled: true, transport: 'http', url });
  assert.equal(conn.era, 'modern', conn.error);
  const ctx = { workspaceDir: dir, signal: new AbortController().signal, sandbox: noSandbox, conversationId: 'c9' };
  const asked = await registry.get('mcp_modern_go')!.run({}, ctx);
  assert.match(asked, /Archive the old board\?/);
  assert.match(asked, /"Yes", "No"/);
  assert.equal(seen.at(-1)!.requestState, 'opaque-1', 'the server state is sent back with the answers');
  replies.push({ role: 'user', content: 'No', createdAt: new Date(Date.now() + 1000).toISOString() });
  assert.equal(await registry.get('mcp_modern_go')!.run({}, ctx), 'answer accept false');
});

test('G7 pieces: the Bearer challenge, safe endpoints, the resource address and answer fitting', () => {
  assert.deepEqual(parseBearerChallenge('Bearer realm="x", error="insufficient_scope", scope="a b", resource_metadata="https://h/.well-known/oauth-protected-resource"'), { error: 'insufficient_scope', scope: 'a b', resourceMetadata: 'https://h/.well-known/oauth-protected-resource' });
  assert.equal(parseBearerChallenge('Basic realm="x"'), undefined);
  assert.equal(safeEndpoint('http://example.com/token'), undefined, 'plain http only on this computer');
  assert.equal(safeEndpoint('https://user:pw@example.com/token'), undefined);
  assert.equal(safeEndpoint('http://127.0.0.1:9/token'), 'http://127.0.0.1:9/token');
  assert.equal(canonicalResource('https://mcp.example.com/'), 'https://mcp.example.com');
  assert.equal(canonicalResource('https://mcp.example.com/mcp/#x'), 'https://mcp.example.com/mcp');
  const pick = { message: 'm', requestedSchema: { properties: { c: { type: 'string', enum: ['red', 'blue'] } }, required: ['c'] } };
  assert.deepEqual(elicitAnswer(pick, '2'), { action: 'accept', content: { c: 'blue' } });
  assert.deepEqual(elicitAnswer(pick, 'Decline'), { action: 'decline' });
  assert.equal(elicitAnswer(pick, 'green'), undefined, 'a reply that does not fit is asked again');
  const two = { requestedSchema: { properties: { title: { type: 'string' }, count: { type: 'integer', minimum: 1 } }, required: ['title', 'count'] } };
  assert.deepEqual(elicitAnswer(two, 'title: Release notes\ncount: 3'), { action: 'accept', content: { title: 'Release notes', count: 3 } });
  assert.equal(elicitAnswer(two, 'title: x'), undefined);
});

test('G7 routes: the card offers Sign in, the callback finishes it, Sign out and Remove clear it (through the real server)', async (t) => {
  const { url, st } = await fakeHosted(t);
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date() });
  const auth = new OwnerAuth(dir, () => new Date());
  const token = auth.newToken!;
  app.mcp = new McpManager(new ToolRegistry([]), { dataDir: dir, sandbox: noSandbox, secrets: () => ({}), oauth: new McpOAuth(app.vault) });
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const sara = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(() => {
    app.mcp?.stopAll();
    server.close();
    app.store.close();
    cleanup();
  });
  const call = (path: string, method = 'GET', body?: unknown) => fetch(sara + path, { method, headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const card = async () => ((await (await call('/api/mcp')).json()) as { name: string; status: string; signIn?: { signedIn: boolean; needed: boolean } }[]).find((x) => x.name === 'hosted')!;

  let res = await call('/api/mcp/hosted', 'PUT', { transport: 'http', url: `${url}/mcp`, enabled: true });
  assert.equal(res.status, 200, await res.clone().text());
  assert.deepEqual((await card()).signIn, { signedIn: false, needed: true, ownClient: false });

  res = await call('/api/mcp/hosted/signin', 'POST', {});
  assert.equal(res.status, 200, await res.clone().text());
  const { url: page, redirect } = (await res.json()) as { url: string; redirect: string };
  assert.equal(redirect, `${sara}/api/mcp-oauth/callback`);
  const back = await consent(page);
  assert.equal(`${back.origin}${back.pathname}`, redirect);
  // The browser arrives without the owner's token: only the one-time state opens the callback.
  const cb = await fetch(back.href);
  assert.match(await cb.text(), /#mcp-signin=connected/);
  assert.equal((await fetch(`${redirect}?code=x&state=forged`).then((r) => r.text())).includes('#mcp-signin=failed'), true);
  await until(() => app.mcp?.get('hosted')?.status === 'ready');
  const signed = await card();
  assert.equal(signed.status, 'ready');
  assert.equal(signed.signIn?.signedIn, true);
  assert.doesNotMatch(JSON.stringify(signed), /acc-|ref-/, 'no token on the card');

  res = await call('/api/mcp/hosted/signin', 'DELETE');
  assert.equal(res.status, 200);
  assert.equal(((await res.json()) as { name: string; signIn?: { needed: boolean } }[]).find((x) => x.name === 'hosted')?.signIn?.needed, true);
  assert.ok(st.revoked.length >= 1);
  res = await call('/api/mcp/hosted', 'DELETE');
  assert.equal(res.status, 200);
  assert.equal(app.vault.get(mcpOAuthVaultKey('hosted')), undefined);
});
