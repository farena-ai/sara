// T90 (docs/DOCUMENTS.md "The viewer beside the chat"): what the chat's viewer panel shows, and how
// it is served. A document she made or one the person opens (HTML, Markdown, PDF, text, code, Word
// and other kinds the Library has read, spreadsheets as tables) opens inside the app.
//
// Security model:
// - Every page here is served from its own address (…/view) with its own Content-Security-Policy.
//   A web page she wrote runs with `sandbox allow-scripts` and never allow-same-origin: it gets an
//   opaque origin, even when opened on its own in a new tab, so its scripts can't read Sara's
//   cookies, storage or API, and the SameSite=Strict session cookie is never sent from it.
// - Network off by default: `connect-src 'none'`, and pictures, fonts, scripts and media only from
//   the page itself (inline, data: and blob:). The per-document "Let it load from the internet"
//   switch (kept on the server, so a page can't turn it on for itself by reloading with a flag)
//   adds https: only. Even then Sara's API refuses it: no cookie is sent from an opaque origin,
//   and every request that changes something must come from Sara's own origin.
// - No forms, popups, top navigation, nested frames or plugins. WebGL, canvas, audio after a
//   click and fullscreen (the frame's allow attribute) work.
// - Every other kind is a still page: `sandbox` with no scripts at all, pictures inline only.
import type { DatabaseSync } from 'node:sqlite';
import type { ServerResponse } from 'node:http';
import type { AppContext } from '../chat.ts';
import { esc, makeHtml } from './html.ts';
import type { DocSpec } from './spec.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';

/**
 * The policy a viewer page is served with. `run`: a web page whose scripts may run (in the sandbox).
 * `self` (T121, a workspace page): its own files load from its own address too (src/documents/workspace-view.ts).
 */
export function viewerCsp(o: { run: boolean; net?: boolean; self?: boolean }): string {
  if (!o.run) return "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
  const web = `${o.self ? " 'self'" : ''}${o.net ? ' https:' : ''}`;
  const connect = [...(o.self ? ["'self'"] : []), ...(o.net ? ['https:', 'wss:'] : [])];
  return [
    'sandbox allow-scripts',
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' data: blob:${web}`,
    `style-src 'unsafe-inline' data: blob:${web}`,
    `img-src data: blob:${web}`,
    `media-src data: blob:${web}`,
    `font-src data:${web}`,
    `connect-src ${connect.length ? connect.join(' ') : "'none'"}`,
    'worker-src blob:',
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
  ].join('; ');
}

/** The headers of a viewer page (never the app's own policy: these pages are not the app). */
export function viewerHeaders(o: { run: boolean; net?: boolean }): Record<string, string> {
  return {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': viewerCsp(o),
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'SAMEORIGIN',
    'referrer-policy': 'no-referrer',
    'cross-origin-resource-policy': 'same-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), clipboard-read=(), display-capture=()',
    'cache-control': 'private, no-store',
  };
}

export function sendView(res: ServerResponse, html: string, o: { run: boolean; net?: boolean }): void {
  const body = Buffer.from(html, 'utf8');
  res.writeHead(200, { ...viewerHeaders(o), 'content-length': String(body.length) });
  res.end(body);
}

/** A PDF shown in the browser's own viewer inside the panel (framed by this app only). */
export function pdfHeaders(name: string, size: number): Record<string, string> {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return {
    'content-type': 'application/pdf',
    'content-disposition': `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    'content-length': String(size),
    'content-security-policy': "frame-ancestors 'self'",
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'SAMEORIGIN',
    'referrer-policy': 'no-referrer',
    'cross-origin-resource-policy': 'same-origin',
    'cache-control': 'private, no-store',
  };
}

/** What a file opens as in the viewer, by its name. */
export type ViewKind = 'html' | 'pdf' | 'md' | 'csv' | 'text' | 'read' | 'media' | 'none';
const CODE = new Set(['txt', 'log', 'json', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'sh', 'ps1', 'bat', 'css', 'scss', 'sql', 'xml', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'swift', 'lua', 'r', 'svg', 'vtt', 'srt']);
const READ = new Set(['docx', 'doc', 'odt', 'rtf', 'xlsx', 'xls', 'ods', 'pptx', 'odp', 'epub']);
const MEDIA = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'mp4', 'webm', 'mov', 'm4v', 'mp3', 'm4a', 'ogg', 'wav']);
export function viewKind(name: string): ViewKind {
  const ext = /\.([a-z0-9]{1,6})$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  if (ext === 'html' || ext === 'htm') return 'html';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'md' || ext === 'markdown') return 'md';
  if (ext === 'csv' || ext === 'tsv') return 'csv';
  if (CODE.has(ext)) return 'text';
  if (READ.has(ext)) return 'read';
  if (MEDIA.has(ext)) return 'media';
  return 'none';
}

const STILL_CSS = ':root{color-scheme:light}body{margin:0;background:#fff;color:#1f2937;font:15px/1.55 system-ui,"Segoe UI",Arial,sans-serif}main{max-width:860px;margin:0 auto;padding:18px 22px}h1{font-size:20px;margin:0 0 12px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.5 Consolas,ui-monospace,monospace;background:#f3f4f6;padding:12px;border-radius:6px}table{border-collapse:collapse;font-size:13px}th,td{border:1px solid #d1d5db;padding:4px 8px;text-align:left;vertical-align:top}th{background:#f3f4f6}.place{color:#6b7280;font-size:12px;margin:14px 0 2px}p{margin:0 0 8px;white-space:pre-wrap}';
const stillPage = (title: string, body: string) => `<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>${STILL_CSS}</style></head><body><main>${body}</main></body></html>\n`;

/** T121: a picture (an SVG too: as a picture its scripts never run) as a still page. */
export function pictureViewPage(name: string, mime: string, bytes: Buffer): string {
  return stillPage(name, `<img alt="${esc(name)}" style="display:block;max-width:100%;height:auto;margin:0 auto" src="data:${mime};base64,${bytes.toString('base64')}">`);
}

/** Rows of a CSV or TSV file (quotes handled; at most 2,000 rows of 60 columns). */
export function csvRows(text: string, tab = false): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const sep = tab ? '\t' : ',';
  for (let i = 0; i < text.length && rows.length < 2000; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && !cell) quoted = true;
    else if (ch === sep) row.push(cell), (cell = '');
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row.slice(0, 60));
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) rows.push([...row, cell].slice(0, 60));
  return rows;
}

const tableHtml = (rows: string[][]) => `<table>${rows.map((r, i) => `<tr>${r.map((v) => (i === 0 ? `<th>${esc(v)}</th>` : `<td>${esc(v)}</td>`)).join('')}</tr>`).join('')}</table>`;

/** A text file as a still page: Markdown laid out, a CSV as a table, anything else as plain text. */
export function textViewPage(name: string, text: string, kind: 'md' | 'csv' | 'text'): string {
  const capped = text.slice(0, 600_000);
  if (kind === 'md') {
    const spec: DocSpec = { format: 'html', title: name.replace(/\.(md|markdown)$/i, ''), template: 'plain', content: capped };
    return makeHtml(spec, () => undefined);
  }
  if (kind === 'csv') return stillPage(name, `<h1>${esc(name)}</h1>${tableHtml(csvRows(capped, /\.tsv$/i.test(name)))}`);
  return stillPage(name, `<h1>${esc(name)}</h1><pre>${esc(capped)}</pre>`);
}

/** A document the Library has read (Word, Excel, PowerPoint, e-book…): its passages, in order, as text. */
export function passagesViewPage(name: string, passages: { place: string; heading: string | null; text: string }[]): string {
  if (!passages.length) return stillPage(name, `<h1>${esc(name)}</h1><p>Sara hasn't read this one yet. Download it to open it.</p>`);
  let last = '';
  const body = passages
    .map((p) => {
      const where = p.place && p.place !== last ? `<div class="place">${esc(p.place)}</div>` : '';
      last = p.place;
      const rows = p.text.includes('\t') || / \| /.test(p.text) ? p.text.split('\n').map((l) => l.split(/\t| \| /)) : null;
      return `${where}${p.heading ? `<h2>${esc(p.heading)}</h2>` : ''}${rows && rows.length > 1 && rows.every((r) => r.length > 1) ? tableHtml(rows) : `<p>${esc(p.text)}</p>`}`;
    })
    .join('');
  return stillPage(name, `<h1>${esc(name)}</h1>${body}`);
}

/** D1: the viewer's per-document internet switch (versioned: src/db-schema.ts). */
export const VIEWER_NET_SCHEMA = defineSchema('documents-viewer', 1, (db) => {
  db.exec('CREATE TABLE IF NOT EXISTS viewer_net (key TEXT PRIMARY KEY, at TEXT NOT NULL)');
});

/**
 * The per-document "Let it load from the internet" switch, in this companion's own database (so
 * one companion's choice never reaches another's documents). Keys: `made:<family>`, `lib:<id>`, `file:<id>`.
 */
export class ViewerNet {
  readonly #db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.#db = db;
    ensureSchema(db, VIEWER_NET_SCHEMA);
  }
  get(key: string): boolean {
    return Boolean(this.#db.prepare('SELECT 1 FROM viewer_net WHERE key = ?').get(key));
  }
  set(key: string, on: boolean, at: string): boolean {
    if (on) this.#db.prepare('INSERT OR REPLACE INTO viewer_net (key, at) VALUES (?, ?)').run(key, at);
    else this.#db.prepare('DELETE FROM viewer_net WHERE key = ?').run(key);
    return on;
  }
}
const nets = new WeakMap<DatabaseSync, ViewerNet>();
export function viewerNet(app: AppContext): ViewerNet {
  const db = app.store.db;
  let n = nets.get(db);
  if (!n) nets.set(db, (n = new ViewerNet(db)));
  return n;
}

/** Sniffed picture, video or audio kind of a file's first bytes (what may be shown inline), or undefined. */
export function sniffMedia(head: Buffer): string | undefined {
  if (head.length < 12) return undefined;
  if (head[0] === 0x89 && head.toString('latin1', 1, 4) === 'PNG') return 'image/png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (head.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WAVE') return 'audio/wav';
  if (head.toString('latin1', 4, 8) === 'ftyp') {
    const brand = head.toString('latin1', 8, 12);
    if (brand === 'qt  ') return 'video/quicktime';
    if (/^M4A/.test(brand)) return 'audio/mp4';
    return 'video/mp4';
  }
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'video/webm';
  if (head.toString('latin1', 0, 4) === 'OggS') return 'audio/ogg';
  if (head.toString('latin1', 0, 3) === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  return undefined;
}

/**
 * T90: the viewer is opened from one chat (`?c=` its conversation): that chat must be this
 * companion's own, and a document or file that belongs to a chat must belong to that one. So a
 * card left on screen after another tab switched companions never shows the other companion's
 * document with the same number. False: answer 404.
 */
export function viewAllowed(app: AppContext, conversationId: string | null, ownerConversation: string | null | undefined): boolean {
  if (!conversationId) return true;
  if (!app.store.getConversation(conversationId)) return false;
  return !ownerConversation || ownerConversation === conversationId;
}
