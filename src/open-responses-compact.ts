// T149: the sealed content of a /v1/responses/compact item. The summary is encrypted (AES-256-GCM)
// with a key kept in the data folder and bound to the API key that made it, so an app can neither
// read another key's summary nor pass its own words off as one (a changed item fails to open).
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from './chat.ts';

const PREFIX = 'noc1.';
const KEY_FILE = 'responses-compact.key';
/** Largest sealed item accepted (the summary is at most a few KB). */
const MAX_SEALED = 64 * 1024;
const keys = new Map<string, Buffer>();

function keyOf(app: AppContext): Buffer {
  const dir = app.rootDir ?? app.dataDir;
  const had = keys.get(dir);
  if (had) return had;
  const file = join(dir, KEY_FILE);
  if (!existsSync(file)) {
    try {
      writeFileSync(file, randomBytes(32).toString('base64'), { mode: 0o600, flag: 'wx' });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    try {
      chmodSync(file, 0o600);
    } catch {
      /* not on this system */
    }
  }
  const key = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64');
  if (key.length !== 32) throw new Error(`${KEY_FILE} is damaged.`);
  keys.set(dir, key);
  return key;
}

const aad = (callerId: string) => Buffer.from(`noetrel-compaction-v1:${callerId}`);

/** The `encrypted_content` of a compaction item. */
export function sealCompaction(app: AppContext, callerId: string, summary: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyOf(app), iv);
  c.setAAD(aad(callerId));
  const ct = Buffer.concat([c.update(JSON.stringify({ v: 1, s: summary }), 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
}

/** The summary in a compaction item made here for this key, or undefined (another server or key, or changed). */
export function openCompaction(app: AppContext, callerId: string, sealed: string): string | undefined {
  if (!sealed.startsWith(PREFIX) || sealed.length > MAX_SEALED) return undefined;
  try {
    const raw = Buffer.from(sealed.slice(PREFIX.length), 'base64url');
    if (raw.length < 29) return undefined;
    const d = createDecipheriv('aes-256-gcm', keyOf(app), raw.subarray(0, 12));
    d.setAAD(aad(callerId));
    d.setAuthTag(raw.subarray(12, 28));
    const j = JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8')) as { s?: unknown };
    return typeof j.s === 'string' ? j.s : undefined;
  } catch {
    return undefined;
  }
}
