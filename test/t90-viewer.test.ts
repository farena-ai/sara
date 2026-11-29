// T90: documents and media inside the app. A whole web page she writes with make_document is kept
// as written and runs only in the viewer's sandbox (scripts yes, Sara's origin never; no internet
// unless the owner allows it for that document); every other kind is a still page; pictures and
// videos she shares show in the chat by what their bytes are; a companion's documents open only
// from her own chats.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { recordShared, sharedDir } from '../src/bridges/media.ts';
import { madeDocs, makeDocument, renderDocument } from '../src/documents/make.ts';
import { cleanSpec, isHtmlPage } from '../src/documents/spec.ts';
import { csvRows, sniffMedia, viewAllowed, viewerCsp, viewKind } from '../src/documents/viewer.ts';
import { LibraryStore } from '../src/library/store.ts';
import { createSaraServer } from '../src/server.ts';
import { createMakeDocumentTool } from '../src/tools/make-document.ts';
import { makeApp, PNG, ROOT, tempDir } from './helpers.ts';

const PAGE = `<!doctype html>
<html><head><title>Black hole</title><style>body{margin:0;background:#000}</style></head>
<body><canvas id="c"></canvas><script>
const gl = document.getElementById('c').getContext('webgl');
if (a || b) { document.title = 'x | y'; }
</script></body></html>`;

test('T90 spec: a whole HTML page is kept as written; Markdown html is laid out as before', () => {
  assert.equal(isHtmlPage(PAGE), true);
  assert.equal(isHtmlPage('<body><script>1</script></body>'), true);
  assert.equal(isHtmlPage('# Title\n\nSome <b>bold</b> words.'), false);
  assert.equal(isHtmlPage('<!doctype html><p>hi'), true);
  const spec = cleanSpec({ format: 'html', content: PAGE });
  assert.equal(spec.rawHtml, true);
  assert.equal(spec.title, 'Black hole', 'its <title> names it');
  // A "|" in a script is not a table (no "row has more cells" refusal).
  assert.equal(renderDocument(spec, () => undefined).toString('utf8'), PAGE);
  // The same page as a Word file is still Markdown (no raw HTML anywhere else).
  assert.equal(cleanSpec({ format: 'docx', content: '# Hi\n\ntext' }).rawHtml, undefined);
  const md = cleanSpec({ format: 'html', title: 'Notes', content: '# Notes\n\n<script>alert(1)</script>' });
  assert.equal(md.rawHtml, undefined);
  const out = renderDocument(md, () => undefined).toString('utf8');
  assert.doesNotMatch(out, /<script>/, 'Markdown never becomes a script');
});

test('T90 policies: the page runs scripts in a sandbox, never with allow-same-origin; network off unless allowed', () => {
  const run = viewerCsp({ run: true });
  assert.match(run, /^sandbox allow-scripts;/);
  assert.doesNotMatch(run, /allow-same-origin|allow-top-navigation|allow-popups|allow-forms/);
  assert.match(run, /connect-src 'none'/);
  assert.match(run, /img-src data: blob:;/);
  assert.match(run, /frame-ancestors 'self'/);
  assert.match(run, /form-action 'none'/);
  const net = viewerCsp({ run: true, net: true });
  assert.match(net, /connect-src https: wss:/);
  assert.match(net, /script-src [^;]*https:/);
  assert.doesNotMatch(net, /allow-same-origin|http:/);
  const still = viewerCsp({ run: false });
  assert.match(still, /^sandbox;/);
  assert.doesNotMatch(still, /script-src|allow-scripts/);
});

test('T90 kinds, CSV rows and sniffed media', () => {
  assert.equal(viewKind('page.html'), 'html');
  assert.equal(viewKind('a.PDF'), 'pdf');
  assert.equal(viewKind('notes.md'), 'md');
  assert.equal(viewKind('data.csv'), 'csv');
  assert.equal(viewKind('main.py'), 'text');
  assert.equal(viewKind('Report.docx'), 'read');
  assert.equal(viewKind('clip.mp4'), 'media');
  assert.equal(viewKind('thing.exe'), 'none');
  assert.deepEqual(csvRows('a,b\n"x, y","say ""hi"""\n'), [['a', 'b'], ['x, y', 'say "hi"']]);
  assert.equal(sniffMedia(Buffer.from(PNG, 'base64')), 'image/png');
  const mp4 = Buffer.alloc(32);
  mp4.write('ftypisom', 4, 'latin1');
  assert.equal(sniffMedia(mp4), 'video/mp4');
  assert.equal(sniffMedia(Buffer.from('<!doctype html><script>alert(1)</script>')), undefined, 'a page named .png is not a picture');
});

async function serve(dir: string) {
  const now = new Date('2026-11-29T12:00:00Z');
  const app = makeApp(dir, { now });
  app.library = new LibraryStore(app.store.db, dir, () => now);
  app.settings.update({ disclosureAcceptedAt: now.toISOString() });
  const auth = new OwnerAuth(app.dataDir);
  const srv = createSaraServer({ app, auth, webDir: join(ROOT, 'web') } as never);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const bearer = ['Bearer', auth.newToken].join(' ');
  const get = (path: string, h: Record<string, string> = {}) => fetch(base + path, { headers: { authorization: bearer, ...h } });
  const put = (path: string, body: unknown, origin = base) => fetch(base + path, { method: 'PUT', headers: { authorization: bearer, origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const close = async () => {
    srv.closeAllConnections();
    await new Promise<void>((r) => srv.close(() => r()));
  };
  return { app, base, get, put, close };
}

test('T90 routes: the made page in the viewer, its internet switch, still pages, and the chat it belongs to', async () => {
  const { dir, cleanup } = tempDir();
  const s = await serve(dir);
  try {
    const conv = s.app.store.createConversation({ title: 'Chat' });
    const other = s.app.store.createConversation({ title: 'Another chat' });
    const { made } = makeDocument(s.app, { format: 'html', content: PAGE }, { conversationId: conv.id });
    const view = await s.get(`/api/library/made/${made.id}/view?c=${conv.id}`);
    assert.equal(view.status, 200);
    const csp = view.headers.get('content-security-policy') ?? '';
    assert.match(csp, /^sandbox allow-scripts;/);
    assert.doesNotMatch(csp, /allow-same-origin/);
    assert.match(csp, /connect-src 'none'/);
    assert.equal(view.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(await view.text(), PAGE);
    // The old preview still runs nothing.
    const pre = await s.get(`/api/library/made/${made.id}/preview`);
    assert.match(pre.headers.get('content-security-policy') ?? '', /default-src 'none'.*sandbox$/);
    // Opened from another chat, or a chat that isn't this companion's: not here.
    assert.equal((await s.get(`/api/library/made/${made.id}/view?c=${other.id}`)).status, 404);
    assert.equal((await s.get(`/api/library/made/${made.id}/view?c=nope`)).status, 404);
    // Let it load from the internet: kept on the server for this document (every version).
    const info = await (await s.get(`/api/library/made/${made.id}`)).json();
    assert.equal(info.live, true);
    assert.equal(info.net, false);
    // A page in the sandbox has the origin "null": the switch can't be flipped from it.
    assert.equal((await s.put(`/api/library/made/${made.id}/net`, { on: true }, 'null')).status, 403);
    assert.equal((await s.put(`/api/library/made/${made.id}/net`, { on: true })).status, 200);
    const again = await s.get(`/api/library/made/${made.id}/view?c=${conv.id}`);
    assert.match(again.headers.get('content-security-policy') ?? '', /connect-src https: wss:/);
    const v2 = makeDocument(s.app, { basedOn: made.id, content: PAGE.replace('Black hole', 'Black hole 2') }, { conversationId: conv.id }).made;
    assert.equal(v2.family, made.family);
    assert.match((await s.get(`/api/library/made/${v2.id}/view?c=${conv.id}`)).headers.get('content-security-policy') ?? '', /connect-src https:/);
    assert.equal((await s.put(`/api/library/made/${made.id}/net`, { on: false })).status, 200);
    assert.match((await s.get(`/api/library/made/${v2.id}/view`)).headers.get('content-security-policy') ?? '', /connect-src 'none'/);
    // A Word document opens as its still preview; a PDF in the browser's viewer, framed by this app only.
    const word = makeDocument(s.app, { format: 'docx', title: 'Plan', content: '# Plan\n\n- one\n- two' }, { conversationId: conv.id }).made;
    const wv = await s.get(`/api/library/made/${word.id}/view?c=${conv.id}`);
    assert.match(wv.headers.get('content-security-policy') ?? '', /^sandbox;/);
    assert.match(await wv.text(), /<li>one<\/li>/);
    const pdf = makeDocument(s.app, { format: 'pdf', title: 'Sheet', content: '# Sheet\n\nHello' }, { conversationId: conv.id }).made;
    const pv = await s.get(`/api/library/made/${pdf.id}/view?c=${conv.id}`);
    assert.equal(pv.headers.get('content-type'), 'application/pdf');
    assert.equal(pv.headers.get('content-security-policy'), "frame-ancestors 'self'");
  } finally {
    await s.close();
    cleanup();
  }
});

test('T90 routes: library documents and shared files in the viewer; pictures and videos inline by their bytes', async () => {
  const { dir, cleanup } = tempDir();
  const s = await serve(dir);
  try {
    const conv = s.app.store.createConversation({ title: 'Chat' });
    const lib = s.app.library!;
    const md = lib.add({ name: 'notes.md', bytes: Buffer.from('# Notes\n\n<script>alert(1)</script> **bold**'), keep: true, origin: 'library', learn: false });
    const mv = await s.get(`/api/library/${md.id}/view?c=${conv.id}`);
    assert.equal(mv.status, 200);
    assert.match(mv.headers.get('content-security-policy') ?? '', /^sandbox;/);
    const body = await mv.text();
    assert.match(body, /<strong>bold<\/strong>/);
    assert.doesNotMatch(body, /<script>/);
    const page = lib.add({ name: 'game.html', bytes: Buffer.from(PAGE), keep: true, origin: 'library', learn: false });
    assert.match((await s.get(`/api/library/${page.id}/view`)).headers.get('content-security-policy') ?? '', /^sandbox allow-scripts;.*connect-src 'none'/);
    assert.equal((await s.put(`/api/library/${page.id}/net`, { on: true })).status, 200);
    assert.match((await s.get(`/api/library/${page.id}/view`)).headers.get('content-security-policy') ?? '', /connect-src https:/);
    const csv = lib.add({ name: 'budget.csv', bytes: Buffer.from('Item,Cost\nRent,1200\n'), keep: true, origin: 'library', learn: false });
    assert.match(await (await s.get(`/api/library/${csv.id}/view`)).text(), /<th>Item<\/th><th>Cost<\/th><\/tr><tr><td>Rent<\/td>/);

    // Shared files: a picture shows inline (type from its bytes); a page saved as .png does not.
    const share = (name: string, bytes: Buffer, mime: string) => {
      const path = join(sharedDir(s.app), `${name}.bin`);
      writeFileSync(path, bytes);
      return recordShared(s.app, { conversationId: conv.id, direction: 'out', bridge: 'web', chatKey: conv.id, sender: 'her', kind: 'file', name, mime, bytes: bytes.length, path, status: 'ok' });
    };
    const pic = share('photo.png', Buffer.from(PNG, 'base64'), 'image/png');
    const inl = await s.get(`/api/files/${pic}?inline=1`);
    assert.equal(inl.status, 200);
    assert.equal(inl.headers.get('content-type'), 'image/png');
    assert.match(inl.headers.get('content-disposition') ?? '', /^inline/);
    const fake = share('evil.png', Buffer.from(PAGE), 'image/png');
    assert.equal((await s.get(`/api/files/${fake}?inline=1`)).status, 415);
    assert.equal((await s.get(`/api/files/${fake}`)).headers.get('content-type'), 'application/octet-stream', 'downloads stay downloads');
    const clip = Buffer.alloc(4000);
    clip.write('ftypisom', 4, 'latin1');
    const vid = share('clip.mp4', clip, 'video/mp4');
    const part = await s.get(`/api/files/${vid}?inline=1`, { range: 'bytes=100-199' });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-type'), 'video/mp4');
    assert.equal(part.headers.get('content-range'), 'bytes 100-199/4000');
    assert.equal((await part.arrayBuffer()).byteLength, 100);
    // A page she shared with send_file opens in the sandbox too; from another chat it is not there.
    const sent = share('demo.html', Buffer.from(PAGE), 'text/html');
    const fv = await s.get(`/api/files/${sent}/view?c=${conv.id}`);
    assert.match(fv.headers.get('content-security-policy') ?? '', /^sandbox allow-scripts;/);
    const elsewhere = s.app.store.createConversation({ title: 'Other' });
    assert.equal((await s.get(`/api/files/${sent}/view?c=${elsewhere.id}`)).status, 404);
  } finally {
    await s.close();
    cleanup();
  }
});

test('T90 a sandboxed page cannot use the API: no cookie, an opaque origin, and changes refused', async () => {
  const { dir, cleanup } = tempDir();
  const s = await serve(dir);
  try {
    // What a script in the sandbox can send at best (if the owner let it load from the internet):
    // no session (SameSite=Strict cookies and bearer tokens never reach it) and Origin: null.
    assert.equal((await fetch(`${s.base}/api/conversations`, { headers: { origin: 'null' } })).status, 401);
    const post = await fetch(`${s.base}/api/conversations`, { method: 'POST', headers: { origin: 'null', 'content-type': 'application/json' }, body: '{}' });
    assert.ok(post.status === 401 || post.status === 403, String(post.status));
  } finally {
    await s.close();
    cleanup();
  }
});

test('T90 separation: one companion’s documents are not opened from another’s chats', () => {
  const { dir, cleanup } = tempDir();
  try {
    const now = new Date('2026-11-29T12:00:00Z');
    for (const d of ['a', 'b']) mkdirSync(join(dir, d));
    const a = makeApp(join(dir, 'a'), { now });
    const b = makeApp(join(dir, 'b'), { now });
    const convA = a.store.createConversation({ title: 'A' });
    const convB = b.store.createConversation({ title: 'B' });
    const { made } = makeDocument(a, { format: 'html', content: PAGE }, { conversationId: convA.id });
    assert.equal(viewAllowed(a, convA.id, made.conversationId), true);
    assert.equal(viewAllowed(b, convA.id, made.conversationId), false, 'her chat is not in the other companion’s store');
    assert.equal(viewAllowed(a, convB.id, made.conversationId), false);
    assert.equal(madeDocs(b).get(made.id), undefined, 'and the other companion has no such document');
  } finally {
    cleanup();
  }
});

test('T90 make_document: a whole page comes back as a live card, not rewritten', async () => {
  const { dir, cleanup } = tempDir();
  try {
    const now = new Date('2026-11-29T12:00:00Z');
    const app = makeApp(dir, { now });
    app.library = new LibraryStore(app.store.db, dir, () => now);
    const conv = app.store.createConversation({ title: 'Chat' });
    const files: { made?: { live?: boolean; id: number } }[] = [];
    const tool = createMakeDocumentTool(() => app);
    const out = await tool.run({ format: 'html', content: PAGE, style: 'natural' }, { workspaceDir: dir, signal: new AbortController().signal, sandbox: app.sandbox, conversationId: conv.id, attachFile: (f: (typeof files)[number]) => files.push(f) } as never);
    assert.match(String(out), /opens beside it, running in a sandbox/);
    assert.equal(files.length, 1);
    assert.equal(files[0].made?.live, true);
    assert.equal(madeDocs(app).get(files[0].made!.id)!.spec.content, PAGE);
  } finally {
    cleanup();
  }
});
