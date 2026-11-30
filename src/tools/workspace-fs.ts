// G15 (T122): the file calls her workspace tools make, through one seam. The same signatures as
// node:fs/promises (the subset the tools use): a path in a workspace that runs on another machine
// (src/workspace-host.ts) is read and written there; every other path goes to node:fs as before.
import type { Dirent, Stats } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { hostFor } from '../workspace-host.ts';

type Enc = BufferEncoding | { encoding?: BufferEncoding | null } | null | undefined;
const encOf = (e: Enc): BufferEncoding | undefined => (typeof e === 'string' ? e : (e?.encoding ?? undefined));

export function readFile(path: string, enc: 'utf8' | 'utf-8' | { encoding: BufferEncoding }): Promise<string>;
export function readFile(path: string): Promise<Buffer>;
export async function readFile(path: string, enc?: Enc): Promise<string | Buffer> {
  const h = hostFor(path);
  if (!h) return enc ? fsp.readFile(path, enc as BufferEncoding) : fsp.readFile(path);
  const buf = await h.readFile(path);
  const e = encOf(enc);
  return e ? buf.toString(e) : buf;
}

export async function writeFile(path: string, data: string | Uint8Array): Promise<void> {
  const h = hostFor(path);
  if (!h) return fsp.writeFile(path, data);
  return h.writeFile(path, data);
}

export async function mkdir(path: string, opts?: { recursive?: boolean }): Promise<string | undefined> {
  const h = hostFor(path);
  if (!h) return fsp.mkdir(path, opts);
  await h.mkdir(path);
  return undefined;
}

export async function stat(path: string): Promise<Stats> {
  const h = hostFor(path);
  return h ? ((await h.stat(path, true)) as unknown as Stats) : fsp.stat(path);
}

export async function lstat(path: string): Promise<Stats> {
  const h = hostFor(path);
  return h ? ((await h.stat(path, false)) as unknown as Stats) : fsp.lstat(path);
}

export async function readdir(path: string, opts: { withFileTypes: true }): Promise<Dirent[]> {
  const h = hostFor(path);
  return h ? ((await h.readdir(path)) as unknown as Dirent[]) : fsp.readdir(path, opts);
}

/** The first bytes of a file (read-any's type check), as fs's open().read() gives them. */
export async function open(path: string, flags: 'r'): Promise<{ read(buf: Buffer, off: number, len: number, pos: number): Promise<{ bytesRead: number }>; close(): Promise<void> }> {
  const h = hostFor(path);
  if (!h) return fsp.open(path, flags);
  const all = await h.readFile(path);
  return {
    read: async (buf, off, len, pos) => ({ bytesRead: all.copy(buf, off, pos, pos + len) }),
    close: async () => {},
  };
}

/** search: one call fetches the small files under a folder there (no-op on this computer). */
export async function prefetchTree(path: string, signal?: AbortSignal): Promise<void> {
  await hostFor(path)?.prefetch(path, signal);
}
