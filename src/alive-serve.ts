// 3.52 "Alive look" (design 3.4): serving her loops and the assets view.
// /sara/alive/<file> comes from the open companion's look/alive/ folder (each companion has her own
// server, picked by the sara_companion cookie, src/server.ts pickCompanion). Videos need byte ranges
// (iOS Safari will not play an mp4 without 206 Partial Content). A URL carrying the manifest's current
// ?v=<version> names one exact file, so it may be kept for good; anything else is checked every time.
import { createReadStream, existsSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { type AliveLoop, type AliveManifest, aliveFileFor, readAliveManifest } from './alive-manifest.ts';
import { SECURITY_HEADERS } from './http.ts';

export type ByteRange = { start: number; end: number };

/**
 * One `Range: bytes=…` header against a file of `size` bytes: a range (inclusive ends) for 206,
 * 'unsatisfiable' for 416, or undefined to send the whole file (no header, another unit, several
 * ranges, or a malformed one: RFC 9110 says to ignore those).
 */
export function parseRange(header: string | undefined, size: number): ByteRange | 'unsatisfiable' | undefined {
  if (!header) return undefined;
  const m = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header);
  if (!m || (!m[1] && !m[2])) return undefined;
  if (!m[1]) {
    // A suffix: the last n bytes.
    const n = Number(m[2]);
    if (n === 0 || size === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(m[1]);
  const end = m[2] ? Number(m[2]) : size - 1;
  if (m[2] && end < start) return undefined;
  if (start >= size) return 'unsatisfiable';
  return { start, end: Math.min(end, size - 1) };
}

const TYPES: Record<string, string> = { mp4: 'video/mp4', jpg: 'image/jpeg' };

/**
 * Sends one file of look/alive/ with ETag, accept-ranges and Range/206/416. `version` is the manifest's
 * current version: a request asking for exactly that (?v=) gets a year-long immutable private cache.
 */
export function sendAliveFile(req: IncomingMessage, res: ServerResponse, file: string, version: number): void {
  const st = statSync(file);
  const asked = new URL(req.url ?? '/', 'http://x').searchParams.get('v');
  const keep = asked !== null && version > 0 && asked === String(version) ? 'private, max-age=31536000, immutable' : 'private, no-cache';
  const etag = `"a${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  const base = { 'content-type': TYPES[file.slice(file.lastIndexOf('.') + 1)] ?? 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': keep, etag, ...SECURITY_HEADERS };
  const inm = req.headers['if-none-match'];
  if (inm && inm.split(',').some((t) => t.trim() === etag || t.trim() === `W/${etag}`)) {
    res.writeHead(304, base);
    return void res.end();
  }
  // If-Range with another validator: the file changed, so the whole file (never a piece of the new one).
  const ifRange = req.headers['if-range'];
  const range = ifRange && ifRange !== etag ? undefined : parseRange(req.headers.range, st.size);
  if (range === 'unsatisfiable') {
    res.writeHead(416, { ...base, 'content-range': `bytes */${st.size}`, 'content-length': 0 });
    return void res.end();
  }
  if (range) {
    res.writeHead(206, { ...base, 'content-range': `bytes ${range.start}-${range.end}/${st.size}`, 'content-length': range.end - range.start + 1 });
    if (req.method === 'HEAD') return void res.end();
    return void createReadStream(file, { start: range.start, end: range.end }).on('error', () => res.destroy()).pipe(res);
  }
  res.writeHead(200, { ...base, 'content-length': st.size });
  if (req.method === 'HEAD') return void res.end();
  createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

/**
 * GET/HEAD /sara/alive/<name> for the signed-in owner of this companion. Only files a current loop
 * entry names (anything else, a path with folders in it, or another portrait's loops: 404); an
 * adults-only look's loops only with Adult mode on. Returns false when it is not to be served.
 */
export function serveAlive(req: IncomingMessage, res: ServerResponse, lookDir: string, name: string, o: { adultOk: boolean }): boolean {
  const hit = aliveFileFor(lookDir, name);
  if (!hit || (hit.manifest.adult && !o.adultOk) || !existsSync(hit.file)) return false;
  sendAliveFile(req, res, hit.file, hit.manifest.version);
  return true;
}

export interface AliveAssetLoop extends Omit<AliveLoop, 'small' | 'poster'> {
  small: string | null;
  /** Always a picture: the loop's own poster, else the portrait (or the mood portrait) it starts from. */
  poster: string;
}

/** GET /api/look/assets (frozen contract, design 3.3). */
export interface AliveAssets extends Omit<AliveManifest, 'loops'> {
  /** A custom look (false: the built-in art, no loops). */
  custom: boolean;
  loops: Record<string, AliveAssetLoop>;
  /** Loops left out because the look is adults-only and Adult mode is off. */
  adultHidden: boolean;
  /** Her portrait (the poster when a loop has none). */
  portrait: string;
  /** Changes whenever her icons may (src/app-face.ts tag, which carries this manifest's version). */
  iconTag: string;
}

/** The assets view: the manifest with /sara/alive/<file>?v=<version> addresses. */
export function aliveAssets(lookDir: string, o: { custom: boolean; adultOk: boolean; iconTag: string }): AliveAssets {
  const m = readAliveManifest(lookDir);
  const hide = !o.custom || (m.adult && !o.adultOk);
  const url = (f: string) => `/sara/alive/${encodeURIComponent(f)}?v=${m.version}`;
  const loops: Record<string, AliveAssetLoop> = {};
  if (!hide) {
    for (const [id, l] of Object.entries(m.loops)) {
      const mood = /^idle-(\w+)$/.exec(id)?.[1];
      const still = mood && existsSync(join(lookDir, 'sara', `portrait-${mood}.jpg`)) ? `/sara/portrait-${mood}.jpg` : '/sara-portrait.jpg';
      loops[id] = { ...l, src: url(l.src), small: l.small ? url(l.small) : null, poster: l.poster ? url(l.poster) : still };
    }
  }
  return { ...m, custom: o.custom, loops, adultHidden: o.custom && m.adult && !o.adultOk && Object.keys(m.loops).length > 0, portrait: '/sara-portrait.jpg', iconTag: o.iconTag };
}
