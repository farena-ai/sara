// T121 (G17): a workspace file opens in the chat's viewer from its file chip. A web page runs in the
// T90 sandbox (opaque origin, no cookies, no API, internet only by its own switch) and its relative
// files load from the workspace only, through a short-lived key; hidden and secret files never load.
// A PDF opens in the browser's viewer, an SVG or picture as a still page.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { viewerCsp } from '../src/documents/viewer.ts';
import { cleanRel, wsPathRefused, wsViewKey, wsViewKeyInfo, wsViewKind } from '../src/documents/workspace-view.ts';
import { createSaraServer } from '../src/server.ts';
import { workspaceDir, workspacesBase } from '../src/tools/workspace.ts';
import { makeApp, PNG, ROOT, tempDir } from './helpers.ts';

const PAGE = `<!doctype html><html><head><title>Site</title><link rel="stylesheet" href="css/style.css"></head>
<body><img src="img/dot.png"><script type="module" src="app.js"></script></body></html>`;
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script><rect width="10" height="10"/></svg>';
const PDF = '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n';

test('T121 kinds, refused paths and chip paths', () => {
  assert.equal(wsViewKind('site/index.html'), 'html');
  assert.equal(wsViewKind('docs/Spec.PDF'), 'pdf');
  assert.equal(wsViewKind('logo.svg'), 'svg', 'an SVG is a picture here, not code');
  assert.equal(wsViewKind('shot.jpeg'), 'picture');
  assert.equal(wsViewKind('notes.md'), 'md');
  assert.equal(wsViewKind('app.exe'), 'none');
  for (const p of ['.env', 'site/.env.local', '.git/config', 'a/.ssh/id_rsa', 'keys/server.pem', 'id_ed25519', 'site/.hidden/x.css', '']) assert.equal(wsPathRefused(p), true, p);
  for (const p of ['site/index.html', 'css/style.css', 'img/dot.png', 'node_modules/lib/x.js']) assert.equal(wsPathRefused(p), false, p);
  assert.equal(cleanRel('/workspace/site/index.html'), 'site/index.html');
  assert.equal(cleanRel('./site\\index.html'), 'site/index.html');
});

test('T121 the page policy: files beside it from its own address only; the internet only by the switch', () => {
  const off = viewerCsp({ run: true, self: true });
  assert.match(off, /^sandbox allow-scripts;/);
  assert.doesNotMatch(off, /allow-same-origin|https:|http:/);
  assert.match(off, /connect-src 'self';/);
  assert.match(off, /img-src data: blob: 'self';/);
  const on = viewerCsp({ run: true, self: true, net: true });
  assert.match(on, /connect-src 'self' https: wss:;/);
  // T90's own pages are unchanged.
  assert.match(viewerCsp({ run: true }), /connect-src 'none'/);
  assert.doesNotMatch(viewerCsp({ run: true }).replace("frame-ancestors 'self'", ''), /'self'/);
});

test('T121 keys expire when unused', () => {
  const now = 1_000_000;
  const k = wsViewKey('/nowhere', false, now);
  assert.ok(k.length >= 32, 'unguessable');
  assert.equal(wsViewKeyInfo(k, now + 60_000)?.root, '/nowhere', 'used: kept alive');
  assert.equal(wsViewKeyInfo(k, now + 60_000 + 3 * 3600_000), undefined, 'two hours unused: gone');
  assert.equal(wsViewKeyInfo('nope'), undefined);
});

async function serve(dir: string) {
  const now = new Date('2026-11-30T12:00:00Z');
  const app = makeApp(dir, { now });
  app.settings.update({ disclosureAcceptedAt: now.toISOString() });
  const auth = new OwnerAuth(app.dataDir);
  const srv = createSaraServer({ app, auth, webDir: join(ROOT, 'web') } as never);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const bearer = ['Bearer', auth.newToken].join(' ');
  const get = (path: string) => fetch(base + path, { headers: { authorization: bearer }, redirect: 'manual' });
  const put = (path: string, body: unknown, origin = base) => fetch(base + path, { method: 'PUT', headers: { authorization: bearer, origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  // What a page in the sandbox can send: no cookie, no token, Origin: null.
  const bare = (path: string) => fetch(base + path, { headers: { origin: 'null' }, redirect: 'manual' });
  const close = async () => {
    srv.closeAllConnections();
    await new Promise<void>((r) => srv.close(() => r()));
  };
  return { app, base, get, put, bare, close };
}

test('T121 routes: a workspace page runs in the sandbox with its own files beside it, from the workspace only', async () => {
  const { dir, cleanup } = tempDir();
  const s = await serve(dir);
  try {
    const ws = workspaceDir(workspacesBase(s.app), 'main');
    mkdirSync(join(ws, 'site', 'css'), { recursive: true });
    mkdirSync(join(ws, 'site', 'img'), { recursive: true });
    writeFileSync(join(ws, 'site', 'index.html'), PAGE);
    writeFileSync(join(ws, 'site', 'css', 'style.css'), 'body{background:navy}');
    writeFileSync(join(ws, 'site', 'img', 'dot.png'), Buffer.from(PNG, 'base64'));
    writeFileSync(join(ws, 'site', 'app.js'), 'document.title = "ran";');
    writeFileSync(join(ws, '.env'), 'TOKEN=secret');
    writeFileSync(join(ws, 'site', 'server.pem'), 'KEY');
    const conv = s.app.store.createConversation({ title: 'Coding', mode: 'coding', workspace: 'main' });
    const elsewhere = s.app.store.createConversation({ title: 'Other', workspace: 'other' });

    const view = await s.get(`/api/workspaces/main/view?path=site/index.html&c=${conv.id}`);
    assert.equal(view.status, 302);
    const loc = view.headers.get('location') ?? '';
    assert.match(loc, /^\/api\/wsview\/[\w-]{32}\/site\/index\.html$/);
    // The page and its files load with no sign-in at all (the key is the credential), each with the sandbox policy.
    const page = await s.bare(loc);
    assert.equal(page.status, 200);
    assert.equal(await page.text(), PAGE);
    const csp = page.headers.get('content-security-policy') ?? '';
    assert.match(csp, /^sandbox allow-scripts;/);
    assert.doesNotMatch(csp, /allow-same-origin/);
    assert.match(csp, /connect-src 'self';/);
    assert.equal(page.headers.get('x-frame-options'), 'SAMEORIGIN');
    const keyBase = loc.replace(/site\/index\.html$/, '');
    const css = await s.bare(`${keyBase}site/css/style.css`);
    assert.equal(css.status, 200);
    assert.equal(css.headers.get('content-type'), 'text/css; charset=utf-8');
    assert.equal(css.headers.get('access-control-allow-origin'), '*', 'module scripts and fetch() from the opaque origin');
    assert.match(css.headers.get('content-security-policy') ?? '', /^sandbox allow-scripts;/);
    assert.equal((await s.bare(`${keyBase}site/img/dot.png`)).headers.get('content-type'), 'image/png');
    assert.equal((await s.bare(`${keyBase}site/app.js`)).headers.get('content-type'), 'text/javascript; charset=utf-8');
    // Never hidden or secret files, never outside the workspace, never with a made-up key.
    assert.equal((await s.bare(`${keyBase}.env`)).status, 404);
    assert.equal((await s.bare(`${keyBase}site/server.pem`)).status, 404);
    assert.equal((await s.bare(`${keyBase}..%2F..%2Fstore.db`)).status, 404);
    assert.equal((await s.bare(`${keyBase}site/%2e%2e/%2e%2e/x`)).status, 404);
    assert.equal((await s.bare('/api/wsview/not-a-key/site/index.html')).status, 404);
    // The sandbox still can't reach the API.
    assert.equal((await s.bare('/api/conversations')).status, 401);
    // Opened from a chat that works in another workspace, or a chat that isn't here: not here.
    assert.equal((await s.get(`/api/workspaces/main/view?path=site/index.html&c=${elsewhere.id}`)).status, 404);
    assert.equal((await s.get('/api/workspaces/main/view?path=site/index.html&c=nope')).status, 404);
    assert.equal((await s.get('/api/workspaces/main/view?path=.env')).status, 404);
    assert.equal((await s.get('/api/workspaces/main/view?path=missing.html')).status, 404);

    // Let it load from the internet: this file only, kept on the server, not switchable from the sandbox.
    assert.equal((await (await s.get('/api/workspaces/main/net?path=site/index.html')).json()).net, false);
    assert.equal((await s.put('/api/workspaces/main/net?path=site/index.html', { on: true }, 'null')).status, 403);
    assert.equal((await s.put('/api/workspaces/main/net?path=site/index.html', { on: true })).status, 200);
    const again = (await s.get(`/api/workspaces/main/view?path=site/index.html&c=${conv.id}`)).headers.get('location') ?? '';
    assert.notEqual(again, loc, 'a fresh key each time it opens');
    assert.match((await s.bare(again)).headers.get('content-security-policy') ?? '', /connect-src 'self' https: wss:/);
    assert.match((await s.bare(loc)).headers.get('content-security-policy') ?? '', /connect-src 'self';/, 'the older key keeps what it had');

    // Download: the file itself.
    const dl = await s.get('/api/workspaces/main/view?path=site/index.html&download=1');
    assert.equal(dl.headers.get('content-type'), 'application/octet-stream');
    assert.match(dl.headers.get('content-disposition') ?? '', /^attachment; filename="index\.html"/);
  } finally {
    await s.close();
    cleanup();
  }
});

test('T121 routes: a PDF in the browser viewer; an SVG and a picture as still pages; a fake picture refused', async () => {
  const { dir, cleanup } = tempDir();
  const s = await serve(dir);
  try {
    const ws = workspaceDir(workspacesBase(s.app), 'main');
    writeFileSync(join(ws, 'spec.pdf'), PDF);
    writeFileSync(join(ws, 'logo.svg'), SVG);
    writeFileSync(join(ws, 'shot.png'), Buffer.from(PNG, 'base64'));
    writeFileSync(join(ws, 'evil.png'), PAGE);
    const pdf = await s.get('/api/workspaces/main/view?path=spec.pdf');
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.equal(pdf.headers.get('content-security-policy'), "frame-ancestors 'self'");
    assert.equal(await pdf.text(), PDF);
    const svg = await s.get('/api/workspaces/main/view?path=logo.svg');
    assert.match(svg.headers.get('content-security-policy') ?? '', /^sandbox;/);
    const body = await svg.text();
    assert.match(body, /<img alt="logo\.svg"[^>]*src="data:image\/svg\+xml;base64,/);
    assert.doesNotMatch(body, /<script/, 'its script stays inside the picture, where it never runs');
    const png = await s.get('/api/workspaces/main/view?path=shot.png');
    assert.match(await png.text(), /src="data:image\/png;base64,/);
    assert.equal((await s.get('/api/workspaces/main/view?path=evil.png')).status, 415);
  } finally {
    await s.close();
    cleanup();
  }
});

test('T145 routes: a workspace Markdown or text file opens as a still page (no scripts); hidden files stay refused', async () => {
  const { dir, cleanup } = tempDir();
  const s = await serve(dir);
  try {
    const ws = workspaceDir(workspacesBase(s.app), 'main');
    mkdirSync(join(ws, 'docs'), { recursive: true });
    writeFileSync(join(ws, 'docs', 'PLAN.md'), '# The plan\n\n- step one <script>alert(1)</script>\n');
    writeFileSync(join(ws, 'notes.txt'), 'plain notes here');
    writeFileSync(join(ws, '.secret.txt'), 'hidden');
    const md = await s.get('/api/workspaces/main/view?path=docs/PLAN.md');
    assert.equal(md.status, 200);
    assert.match(md.headers.get('content-security-policy') ?? '', /^sandbox;/, 'no scripts run');
    const mdBody = await md.text();
    assert.match(mdBody, /The plan/);
    assert.doesNotMatch(mdBody, /<script>alert/, 'markup in the file is shown, not run');
    const txt = await s.get('/api/workspaces/main/view?path=notes.txt');
    assert.equal(txt.status, 200);
    assert.match(await txt.text(), /plain notes here/);
    assert.equal((await s.get('/api/workspaces/main/view?path=.secret.txt')).status, 404);
  } finally {
    await s.close();
    cleanup();
  }
});
