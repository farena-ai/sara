// T90 (web/doc-viewer.js, web/media-inline.js): where each document opens from, the frame's sandbox
// (scripts only for her web page, never allow-same-origin), which shared files show inline, and
// which open in the viewer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { ROOT } from './helpers.ts';

/** A web module with its naming.js import swapped for a small t() (identity.js is made by the server). */
async function load(name: string): Promise<Record<string, any>> {
  const stub = 'const t = (s, p = {}) => String(s).replace(/\\{(\\w+)\\}/g, (m, k) => (k in p ? String(p[k]) : m));';
  const src = readFileSync(join(ROOT, 'web', name), 'utf8').replace(/^import \{[^}]*\} from '\.\/naming\.js';$/m, stub)
    // T94: doc-viewer.js uses chat-side.js (no DOM at import): imported from its file.
    .replace("from './chat-side.js';", `from '${pathToFileURL(join(ROOT, 'web', 'chat-side.js')).href}';`);
  assert.ok(src.includes(stub), 'naming.js import replaced');
  return import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`);
}
const { canView, frameSandbox, viewTarget } = await load('doc-viewer.js');
const { inlineUrl, mediaKind } = await load('media-inline.js');

test('T90 viewer: addresses name the chat; her web page runs, other kinds are still pages, a PDF uses the browser viewer', () => {
  const page = viewTarget({ type: 'made', id: 7, name: 'Black hole.html', format: 'html', live: true }, 'c-1');
  assert.deepEqual(page, { kind: 'run', view: '/api/library/made/7/view?c=c-1', download: '/api/library/made/7/file', net: '/api/library/made/7/net' });
  const md = viewTarget({ type: 'made', id: 8, name: 'Notes.html', format: 'html' }, 'c-1');
  assert.equal(md.kind, 'still', 'an html document made from Markdown has no scripts');
  assert.equal(md.net, null);
  assert.equal(viewTarget({ type: 'made', id: 9, name: 'a.pdf', format: 'pdf' }, null).kind, 'pdf');
  assert.equal(viewTarget({ type: 'made', id: 9, name: 'a.pdf', format: 'pdf' }, null).view, '/api/library/made/9/view');
  const lib = viewTarget({ type: 'lib', id: 3, name: 'game.html' }, 'c 2');
  assert.deepEqual(lib, { kind: 'run', view: '/api/library/3/view?c=c%202', download: '/api/library/3/file', net: '/api/library/3/net' });
  assert.equal(viewTarget({ type: 'lib', id: 4, name: 'Report.docx' }, 'c').kind, 'still');
  const file = viewTarget({ type: 'file', id: 'ab/c', name: 'demo.htm' }, 'c');
  assert.equal(file.view, '/api/files/ab%2Fc/view?c=c');
  assert.equal(file.download, '/api/files/ab%2Fc');
});

test('T90 viewer: sandbox="allow-scripts" for a page, empty for still pages, never allow-same-origin', () => {
  assert.equal(frameSandbox('run'), 'allow-scripts');
  assert.equal(frameSandbox('still'), '');
  assert.equal(frameSandbox('pdf'), null);
  for (const k of ['run', 'still']) assert.doesNotMatch(String(frameSandbox(k)), /same-origin/);
});

test('T90 media: pictures, videos and sound show inline; SVG and pages do not; viewer kinds', () => {
  assert.equal(mediaKind('image/png', 'x.png'), 'image');
  assert.equal(mediaKind('image/jpeg'), 'image');
  assert.equal(mediaKind('video/mp4', 'clip.mp4'), 'video');
  assert.equal(mediaKind('video/webm'), 'video');
  assert.equal(mediaKind('audio/mpeg', 'song.mp3'), 'audio');
  assert.equal(mediaKind('image/svg+xml', 'logo.svg'), '', 'SVG can hold scripts: a download');
  assert.equal(mediaKind('text/html', 'page.png'), '', 'the type wins over the name');
  assert.equal(mediaKind('application/octet-stream', 'clip.MP4'), 'video', 'an unknown type falls back to the name');
  assert.equal(mediaKind('', 'notes.txt'), '');
  assert.equal(inlineUrl('a b'), '/api/files/a%20b?inline=1');
  assert.equal(canView('page.html'), true);
  assert.equal(canView('a.pdf'), true);
  assert.equal(canView('main.py'), true);
  assert.equal(canView('setup.exe'), false);
  assert.equal(canView('photo.png'), false);
});
