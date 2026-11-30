// T121 (G17, docs/ROADMAP_AFTER_3.42.md Track G): a file in her workspace opens in the
// chat's viewer from its file chip, the way T90 opens a document she made.
//
// - A web page (.html) runs in the same sandbox as a made page (src/documents/viewer.ts): its own
//   address, `sandbox allow-scripts` and never allow-same-origin, so it has an opaque origin, no
//   Sara cookies, storage or API. The internet stays off unless the per-file switch is on (then any
//   https address, as for made pages).
// - Its relative files (CSS, scripts, pictures, fonts, data) load from the workspace only, through a
//   short-lived address that names an unguessable key: /api/wsview/<key>/<path>. A page in the
//   sandbox sends no cookie, so the key is what lets it read the files beside it; it reaches only
//   that one workspace (or her task worktree), never hidden files or folders (.env, .git, .ssh) or
//   key files, and never anything outside it (links are resolved and checked).
// - A PDF opens in the browser's own viewer; an SVG or a picture as a still page (an SVG as a
//   picture, so its scripts never run); Markdown, CSV and text as T90 shows them.
import { randomBytes } from 'node:crypto';
import { closeSync, createReadStream, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AppContext } from '../chat.ts';
import { HttpError, readJson, SECURITY_HEADERS, send } from '../http.ts';
import type { Conversation } from '../store.ts';
import { isSecretPath, resolveInside, workspaceDir } from '../tools/workspace.ts';
import { pdfHeaders, pictureViewPage, sendView, sniffMedia, textViewPage, viewerCsp, viewerNet, viewKind } from './viewer.ts';

/** What a workspace file opens as in the viewer. */
export type WsViewKind = 'html' | 'pdf' | 'svg' | 'picture' | 'md' | 'csv' | 'text' | 'none';
const PICTURE = /\.(png|jpe?g|gif|webp)$/i;
export function wsViewKind(path: string): WsViewKind {
  if (/\.svg$/i.test(path)) return 'svg';
  if (PICTURE.test(path)) return 'picture';
  const k = viewKind(path);
  return k === 'html' || k === 'pdf' || k === 'md' || k === 'csv' || k === 'text' ? k : 'none';
}

/**
 * Paths a workspace page may never load (nor be opened): the secret names send_file and
 * @-references refuse (src/tools/workspace.ts isSecretPath), and any hidden file or folder.
 */
export function wsPathRefused(rel: string): boolean {
  const parts = rel.split(/[\\/]/).filter(Boolean);
  if (!parts.length) return true;
  return parts.some((p) => p.startsWith('.')) || isSecretPath(rel);
}

type Key = { root: string; net: boolean; until: number };
const KEY_MS = 2 * 60 * 60_000;
const KEYS_MAX = 400;
const keys = new Map<string, Key>();

/** A new key for one opened page: the folder its files come from and whether it may use the internet. */
export function wsViewKey(root: string, net: boolean, now = Date.now()): string {
  for (const [k, v] of keys) if (v.until <= now) keys.delete(k);
  while (keys.size >= KEYS_MAX) keys.delete(keys.keys().next().value!);
  const key = randomBytes(24).toString('base64url');
  keys.set(key, { root, net, until: now + KEY_MS });
  return key;
}

/** The key's record, kept alive while the page uses it; undefined when unknown or expired. */
export function wsViewKeyInfo(key: string, now = Date.now()): Key | undefined {
  const k = keys.get(key);
  if (!k) return undefined;
  if (k.until <= now) {
    keys.delete(key);
    return undefined;
  }
  k.until = now + KEY_MS;
  return k;
}

/** The address a workspace page is served from (each part of its path encoded). */
export const wsViewPath = (key: string, rel: string) => `/api/wsview/${key}/${rel.replace(/\\/g, '/').split('/').filter(Boolean).map(encodeURIComponent).join('/')}`;

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8', map: 'application/json; charset=utf-8', txt: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8', xml: 'application/xml', svg: 'image/svg+xml',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', wasm: 'application/wasm',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', oga: 'audio/ogg', wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm', m4v: 'video/mp4', vtt: 'text/vtt; charset=utf-8',
  glb: 'model/gltf-binary', gltf: 'model/gltf+json', obj: 'text/plain; charset=utf-8', pdf: 'application/pdf',
};
const typeOf = (rel: string) => TYPES[/\.([a-z0-9]{1,6})$/i.exec(rel)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream';
const FILE_MAX = 64 * 1024 * 1024;

/**
 * GET /api/wsview/<key>/<path>: a workspace page and the files beside it (no sign-in: the key is
 * the credential). Every answer carries the sandbox policy, so even a file opened on its own (an
 * SVG, a page) runs with an opaque origin. Byte ranges for audio and video.
 */
export function serveWsView(req: IncomingMessage, res: ServerResponse, method: string, parts: string[]): void {
  if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, 'Not allowed');
  const k = wsViewKeyInfo(parts[1] ?? '');
  if (!k) throw new HttpError(404, 'This page has closed. Open it again from the chat.');
  const rel = parts.slice(2).join('/');
  if (wsPathRefused(rel)) throw new HttpError(404, 'Not found');
  let full: string;
  try {
    full = resolveInside(k.root, rel);
  } catch {
    throw new HttpError(404, 'Not found');
  }
  const st = statSync(full, { throwIfNoEntry: false });
  if (!st?.isFile()) throw new HttpError(404, 'Not found');
  if (st.size > FILE_MAX) throw new HttpError(413, 'That file is too big to show here. Download it to open it.');
  const headers: Record<string, string> = {
    'content-type': typeOf(rel),
    'content-security-policy': viewerCsp({ run: true, net: k.net, self: true }),
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'SAMEORIGIN',
    'referrer-policy': 'no-referrer',
    // The page has an opaque origin ("null"): its module scripts and fetch() of the files beside it
    // are cross-origin requests, without credentials.
    'access-control-allow-origin': '*',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), clipboard-read=(), display-capture=()',
    'accept-ranges': 'bytes',
    'cache-control': 'private, no-store',
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
  if (range && (range[1] || range[2])) {
    const size = st.size;
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
    if (start >= size || start > end) {
      res.writeHead(416, { 'content-range': `bytes */${size}` });
      return void res.end();
    }
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) });
    if (method === 'HEAD') return void res.end();
    return void createReadStream(full, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'content-length': String(st.size) });
  if (method === 'HEAD') return void res.end();
  createReadStream(full).pipe(res);
}

/**
 * GET /api/workspaces/:ws/view?path=: a workspace file in the viewer. `root` is the folder her tools
 * work in for that chat (the workspace, or her task worktree). A web page gets a fresh key and is
 * sent on to its own address, so its relative files load beside it.
 */
/** A path from a file chip as the workspace sees it: forward slashes, no leading "/workspace/", "/" or "./". */
export const cleanRel = (rel: string) => rel.replace(/\\/g, '/').replace(/^\/+workspace(\/|$)/, '').replace(/^\/+/, '').replace(/^(\.\/)+/, '');

export function viewWorkspaceFile(res: ServerResponse, root: string, rel: string, net: boolean): void {
  const clean = cleanRel(rel);
  if (wsPathRefused(clean)) throw new HttpError(404, 'That file is not here.');
  let full: string;
  try {
    full = resolveInside(root, clean);
  } catch {
    throw new HttpError(404, 'That file is not here.');
  }
  const st = statSync(full, { throwIfNoEntry: false });
  if (!st?.isFile()) throw new HttpError(404, 'That file is not here.');
  const name = clean.split('/').pop() ?? 'file';
  const kind = wsViewKind(clean);
  if (kind === 'html') {
    res.writeHead(302, { location: wsViewPath(wsViewKey(root, net), clean), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
    return void res.end();
  }
  if (kind === 'pdf') {
    res.writeHead(200, pdfHeaders(name, st.size));
    return void createReadStream(full).pipe(res);
  }
  if (kind === 'none') throw new HttpError(415, 'This kind of file opens after you download it.');
  if (st.size > 12 * 1024 * 1024) throw new HttpError(413, 'That file is too big to show here. Download it to open it.');
  if (kind === 'svg') return sendView(res, pictureViewPage(name, 'image/svg+xml', readFileSync(full)), { run: false });
  if (kind === 'picture') {
    const head = Buffer.alloc(64);
    const fd = openSync(full, 'r');
    try {
      readSync(fd, head, 0, 64, 0);
    } finally {
      closeSync(fd);
    }
    const mime = sniffMedia(head);
    if (!mime?.startsWith('image/')) throw new HttpError(415, 'This kind of file opens after you download it.');
    return sendView(res, pictureViewPage(name, mime, readFileSync(full)), { run: false });
  }
  if (st.size > 4 * 1024 * 1024) throw new HttpError(413, 'That file is too big to show here. Download it to open it.');
  sendView(res, textViewPage(name, readFileSync(full).toString('utf8'), kind), { run: false });
}

/** The folder a chat's tools work in: her task worktree in a coding chat that has one, else the workspace. */
function chatRoot(app: AppContext, wsRoot: string, conv: Conversation | undefined): string {
  const tree = conv?.mode === 'coding' ? app.worktrees?.active(conv.id) : undefined;
  if (!tree) return wsRoot;
  try {
    const d = app.worktrees!.dirOf(tree, wsRoot);
    return existsSync(d) ? d : wsRoot;
  } catch {
    return wsRoot;
  }
}

/**
 * The signed-in routes (src/routes/coding.ts):
 *   GET /api/workspaces/:ws/view?path=&c=   the file in the viewer (`c`: the chat it was opened from;
 *                                           it must be this companion's and work in this workspace)
 *   GET|PUT /api/workspaces/:ws/net?path=   Let it load from the internet (this file), { on }
 */
export async function workspaceViewRoute(app: AppContext, wsBase: string, req: IncomingMessage, res: ServerResponse, method: string, ws: string, sub: 'view' | 'net'): Promise<void> {
  const q = new URL(req.url ?? '/', 'http://x').searchParams;
  const rel = cleanRel(q.get('path') ?? '');
  if (!rel || wsPathRefused(rel)) throw new HttpError(404, 'That file is not here.');
  const netKey = `ws:${ws}:${rel}`;
  if (sub === 'net') {
    if (method === 'GET') return send(res, 200, { net: viewerNet(app).get(netKey) });
    if (method === 'PUT') {
      const body = await readJson(req);
      return send(res, 200, { net: viewerNet(app).set(netKey, body.on === true, app.now().toISOString()) });
    }
    throw new HttpError(405, 'Not allowed');
  }
  if (method !== 'GET') throw new HttpError(405, 'Not allowed');
  const c = q.get('c');
  const conv = c ? app.store.getConversation(c) : undefined;
  if (c && (!conv || (conv.workspace ?? 'main') !== ws)) throw new HttpError(404, 'That file is not here.');
  const root = chatRoot(app, workspaceDir(wsBase, ws), conv);
  if (q.get('download') === '1') return downloadWorkspaceFile(res, root, rel);
  viewWorkspaceFile(res, root, rel, viewerNet(app).get(netKey));
}

/** The viewer's Download: the file itself, as an attachment. */
function downloadWorkspaceFile(res: ServerResponse, root: string, rel: string): void {
  let full: string;
  try {
    full = resolveInside(root, rel);
  } catch {
    throw new HttpError(404, 'That file is not here.');
  }
  const st = statSync(full, { throwIfNoEntry: false });
  if (!st?.isFile()) throw new HttpError(404, 'That file is not here.');
  const name = rel.split('/').pop() ?? 'file';
  res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`, 'content-length': String(st.size), 'cache-control': 'private, no-store' });
  createReadStream(full).pipe(res);
}
