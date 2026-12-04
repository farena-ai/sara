// T212 H (docs/VISUAL.md "Photo cleanup"): the photo work that needs a whole decoded photo (fingerprint,
// sharpness, fixes) runs in its own thread with a memory limit and a time limit per photo, so a big or
// odd file never stalls the server, and only one photo is worked on at a time (one core). The photo is
// read from disk here and never written back: fixed copies come back as JPEG bytes.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { encodeJpeg } from './jpeg-encode.ts';
import { applyFixes, blurScore, dHash, Deadline, readPicture, shrink, type FixName } from './pixels.ts';

/** The most pixels a fix works on (a 36 MP photo is made smaller first). */
export const FIX_MAX_SIDE = 6000;
export const LOOK_TIMEOUT_MS = 30_000;
export const FIX_TIMEOUT_MS = 90_000;
const MEMORY_MB = 1024;

export interface LookResult {
  sha1: string;
  /** Empty when the photo could not be decoded here (progressive JPEG, WebP, GIF). */
  dhash: string;
  blur: number | null;
  w: number;
  h: number;
}
export interface FixResult {
  jpeg: Uint8Array;
  did: string[];
  w: number;
  h: number;
}
type Ask = { op: 'look'; path: string } | { op: 'fix'; path?: string; bytes?: Uint8Array; fixes: FixName[]; aspect?: string; angle?: number; quality?: number };

/** The work itself (also called directly by tests). */
export function doWork(ask: Ask): LookResult | FixResult {
  const bytes = ask.op === 'look' || ask.path ? readFileSync(ask.path!) : Buffer.from(ask.bytes!);
  if (ask.op === 'look') {
    const sha1 = createHash('sha1').update(bytes).digest('hex');
    const img = readPicture(bytes);
    if (!img) return { sha1, dhash: '', blur: null, w: 0, h: 0 };
    const dl = new Deadline(LOOK_TIMEOUT_MS, 'Looking at this photo');
    return { sha1, dhash: dHash(img, dl), blur: blurScore(img, dl), w: img.w, h: img.h };
  }
  const img = readPicture(bytes);
  if (!img) throw new Error('This photo is in a format that can only be fixed on the GPU host (a progressive JPEG, WebP or GIF).');
  const dl = new Deadline(FIX_TIMEOUT_MS, 'Fixing this photo');
  const r = applyFixes(shrink(img, FIX_MAX_SIDE, dl), ask.fixes, { ...(ask.aspect ? { aspect: ask.aspect } : {}), ...(ask.angle !== undefined ? { angle: ask.angle } : {}) }, dl);
  const jpeg = encodeJpeg(r.img, ask.quality ?? 90, () => dl.check());
  return { jpeg: new Uint8Array(jpeg), did: r.did, w: r.img.w, h: r.img.h };
}

if (!isMainThread && (workerData as { saraPhotos?: boolean } | null)?.saraPhotos) {
  parentPort!.on('message', (ask: Ask & { n: number }) => {
    try {
      parentPort!.postMessage({ n: ask.n, ok: true, result: doWork(ask) });
    } catch (err) {
      parentPort!.postMessage({ n: ask.n, ok: false, message: (err as Error).message });
    }
  });
}

/**
 * One photo thread for a pass: `run` sends one photo at a time and waits (a photo over its time limit
 * ends the thread, and the next call starts a fresh one). `close` when the pass is done.
 */
export class PhotoThread {
  #w: Worker | undefined;
  #n = 0;
  /** Tests: work in this thread instead (no Worker). */
  static inline = false;

  async run<T extends LookResult | FixResult>(ask: Ask, timeoutMs: number, signal?: AbortSignal): Promise<T> {
    if (PhotoThread.inline) return doWork(ask) as T;
    const w = (this.#w ??= new Worker(new URL(import.meta.url), { workerData: { saraPhotos: true }, resourceLimits: { maxOldGenerationSizeMb: MEMORY_MB }, execArgv: ['--disable-warning=ExperimentalWarning'] }));
    const n = ++this.#n;
    return new Promise<T>((resolve, reject) => {
      let done = false;
      const finish = (fn: () => void, kill = false) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        w.off('message', onMsg);
        w.off('error', onErr);
        w.off('exit', onExit);
        if (kill) this.close();
        fn();
      };
      const onMsg = (m: { n: number; ok: boolean; result?: T; message?: string }) => {
        if (m.n !== n) return;
        finish(() => (m.ok ? resolve(m.result!) : reject(new Error(m.message ?? 'The photo could not be read.'))));
      };
      const onErr = (err: Error & { code?: string }) => finish(() => reject(new Error(err.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'This photo needs more memory than allowed.' : err.message)), true);
      const onExit = () => finish(() => reject(new Error('The photo thread stopped.')), true);
      const onAbort = () => finish(() => reject(new Error('Stopped.')), true);
      const timer = setTimeout(() => finish(() => reject(new Error('This photo took too long and was skipped.')), true), timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
      w.on('message', onMsg);
      w.once('error', onErr);
      w.once('exit', onExit);
      w.postMessage({ ...ask, n });
    });
  }

  close(): void {
    const w = this.#w;
    this.#w = undefined;
    if (w) void w.terminate();
  }
}
