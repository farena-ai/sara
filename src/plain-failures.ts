// T189 (D10): failures the soak run found, in plain words. A full disk, recognized wherever it shows up (ENOSPC from a file write, SQLITE_FULL from
// the store), told to the owner in plain words, and survived: nothing is half-written when it happens
// (SQLite rolls the write back, a file write fails as a whole), so a running server reports it and keeps
// going, and works again as soon as there is space.
import { en } from './i18n.ts';

/** What the owner sees when something could not be saved because the server's disk is full. */
export const DISK_FULL_TEXT = en("The server's disk is full, so this could not be saved. Free some space on it, then try again.");

/** True for "no space left on the device" from a file write and "database or disk is full" from SQLite. */
export function isDiskFull(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; errcode?: unknown; message?: unknown; cause?: unknown };
  if (e.code === 'ENOSPC' || e.code === 'EDQUOT') return true;
  // SQLITE_FULL is 13 (extended codes keep 13 in the low byte).
  if (typeof e.errcode === 'number' && (e.errcode & 0xff) === 13) return true;
  if (typeof e.message === 'string' && /\b(?:database or disk is full|no space left on device|ENOSPC)\b/i.test(e.message)) return true;
  return e.cause !== undefined && e.cause !== err ? isDiskFull(e.cause) : false;
}

/** The words for a turn or a request that failed: the plain disk-full text, or the error's own message. */
export function failureText(err: unknown): string {
  if (isDiskFull(err)) return DISK_FULL_TEXT;
  return (err as Error)?.message || String(err);
}

let lastNote = 0;
/**
 * An error nothing caught. Before the server listens, every error still stops it (main.ts explains
 * a full disk there). Once it runs, a full disk is logged (at most once a minute) and the server keeps
 * running; anything else stops it so the service manager starts a clean one. Returns true to keep going.
 */
export function survivesUncaught(err: unknown, listening: boolean, log: (s: string) => void = console.error, now = Date.now()): boolean {
  if (!listening || !isDiskFull(err)) return false;
  if (now - lastNote >= 60_000) {
    lastNote = now;
    log(`The disk is full: something could not be saved (${(err as Error)?.message ?? err}). Still running; free some space on the data disk.`);
  }
  return true;
}

/**
 * T189: the model's connection closed in the middle of an answer. Node's fetch says only "terminated"
 * (its cause: "other side closed"); the owner reads what happened instead.
 */
export function isDroppedStream(err: unknown): boolean {
  const e = err as { name?: string; message?: string; code?: string; cause?: { code?: string; message?: string } } | undefined;
  if (!e || e.name === 'AbortError') return false;
  return /^(terminated|other side closed|socket hang up|aborted)$/i.test(String(e.message ?? '').trim()) || /^(UND_ERR_SOCKET|ECONNRESET|EPIPE)$/.test(String(e.cause?.code ?? e.code ?? ''));
}

export const DROPPED_STREAM_TEXT = en('The connection to {model} broke off before the answer was finished. Try again.');
