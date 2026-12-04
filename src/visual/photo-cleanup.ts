// T212 H item I7 (docs/VISUAL.md "Photo cleanup"): tidying the Photo library (src/photo-library.ts).
//   look      a background pass gives every indexed photo a fingerprint (SHA-1 of the file and a
//             difference hash of the picture) and a sharpness score, a few photos per tick, in a thread
//             of its own (src/visual/photo-worker.ts) with a time limit per photo
//   doubles   the same file twice, or the same picture at another size or with a little editing
//             (difference hashes at most 4 bits apart, same shape), grouped, the best one marked
//   blurry    photos under the sharpness line (Settings: how strict)
//   fix       a batch of photos with light, crop, straighten and denoise on this computer's CPU, or an
//             AI touch-up on the GPU host (through the GPU queue; no host: the Connect a GPU card)
// The photos themselves are NEVER changed, moved or deleted: fixed copies go to the Library, and
// doubles and blurry photos are only listed (the owner deletes what he wants in his own folder).
import { existsSync, statSync } from 'node:fs';
import type { AppContext } from '../chat.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import { gpuGate, type GpuGate } from '../gpu-queue.ts';
import type { GpuConnectState } from '../gpu-host.ts';
import { checkWorkflow, fetchPicture, objectInfo, queuePrompt, uploadPicture, waitRun, type ComfyHost } from '../imaging/comfy.ts';
import { pickCheckpoint } from '../imaging/recipes.ts';
import type { ComfyWorkflow } from '../image-engines.ts';
import { isLoopbackHost, privateLocalOn } from '../net-guard.ts';
import { photoLibraryOf, type PhotoLibrary, type PhotoView } from '../photo-library.ts';
import { hamming, FIX_NAMES, type FixName } from './pixels.ts';
import { FIX_TIMEOUT_MS, LOOK_TIMEOUT_MS, PhotoThread, type FixResult, type LookResult } from './photo-worker.ts';
import { checkAfterUpload, keepInLibrary, startVisualJob, VisualError, type VisualJob } from './jobs.ts';
import { DEFAULT_BLUR_LINE } from './prefs.ts';

/** Files bigger than this are fingerprinted (SHA-1) but not decoded. */
export const LOOK_MAX_BYTES = 40 * 1024 * 1024;
/** Photos looked at per tick (the tick is every 15 seconds), and the time a tick may take. */
export const LOOK_PER_TICK = 6;
export const LOOK_TICK_MS = 12_000;
/** Difference-hash bits two photos may differ in and still be the same picture. */
export const NEAR_BITS = 4;
/** One fix batch: at most this many photos, and this long in all. */
export const FIX_LIMITS = { photos: 50, minutes: 20, aspect: ['1:1', '4:3', '3:2', '16:9', '4:5'] } as const;

type Row = Record<string, string | number | null>;

/** T212 H: the cleanup tables, in the photo index's own database (photos.db). */
export const PHOTO_CLEANUP_SCHEMA = defineSchema('photo-cleanup', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS photo_looks (
    photo_id INTEGER PRIMARY KEY, size INTEGER NOT NULL, mtime REAL NOT NULL, sha1 TEXT NOT NULL,
    dhash TEXT NOT NULL DEFAULT '', blur REAL, w INTEGER NOT NULL DEFAULT 0, h INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL, checked_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS photo_looks_sha ON photo_looks(sha1);
  CREATE TABLE IF NOT EXISTS photo_dismissed (kind TEXT NOT NULL, key TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (kind, key));
  CREATE TABLE IF NOT EXISTS photo_fixes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, photo_id INTEGER NOT NULL, fixes TEXT NOT NULL, engine TEXT NOT NULL,
    library_id INTEGER NOT NULL, did TEXT NOT NULL, created_at TEXT NOT NULL
  );`);
});

function db(lib: PhotoLibrary) {
  ensureSchema(lib.db, PHOTO_CLEANUP_SCHEMA);
  return lib.db;
}

export interface LookStatus {
  /** Photos in the index. */
  total: number;
  /** Photos with a fingerprint (current). */
  looked: number;
  /** Photos that could not be decoded here (exact doubles still found by their file). */
  unreadable: number;
  looking: boolean;
}

const busy = new WeakSet<PhotoLibrary>();

/** How far the look pass is. */
export function lookStatus(lib: PhotoLibrary): LookStatus {
  const d = db(lib);
  const n = (sql: string) => Number((d.prepare(sql).get() as Row).n);
  return {
    total: lib.count(),
    looked: n('SELECT COUNT(*) AS n FROM photo_looks l JOIN photos p ON p.id = l.photo_id AND p.size = l.size AND p.mtime = l.mtime'),
    unreadable: n("SELECT COUNT(*) AS n FROM photo_looks l JOIN photos p ON p.id = l.photo_id AND p.size = l.size AND p.mtime = l.mtime WHERE l.state = 'unreadable'"),
    looking: busy.has(lib),
  };
}

/** Photos still to look at (new, or changed since they were looked at). */
function waiting(lib: PhotoLibrary, n: number): { id: number; size: number; mtime: number }[] {
  return (db(lib).prepare('SELECT p.id, p.size, p.mtime FROM photos p LEFT JOIN photo_looks l ON l.photo_id = p.id WHERE l.photo_id IS NULL OR l.size != p.size OR l.mtime != p.mtime ORDER BY p.taken_at DESC, p.id DESC LIMIT ?').all(n) as Row[]).map((r) => ({ id: Number(r.id), size: Number(r.size), mtime: Number(r.mtime) }));
}

/** Looks at up to `max` waiting photos within `ms`. Returns how many were looked at. */
export async function lookNext(lib: PhotoLibrary, now: () => Date, o: { max?: number; ms?: number; thread?: PhotoThread } = {}): Promise<number> {
  if (busy.has(lib)) return 0;
  busy.add(lib);
  const thread = o.thread ?? new PhotoThread();
  const end = Date.now() + (o.ms ?? LOOK_TICK_MS);
  let done = 0;
  try {
    // Photos gone from the index leave the cleanup tables too.
    db(lib).exec('DELETE FROM photo_looks WHERE photo_id NOT IN (SELECT id FROM photos)');
    for (const p of waiting(lib, o.max ?? LOOK_PER_TICK)) {
      if (Date.now() > end) break;
      const f = lib.filePath(p.id);
      let r: LookResult | undefined;
      let state = 'done';
      if (!f) state = 'missing';
      else {
        try {
          const size = statSync(f.path).size;
          r = await thread.run<LookResult>({ op: 'look', path: f.path }, LOOK_TIMEOUT_MS);
          if (!r.dhash || size > LOOK_MAX_BYTES) state = 'unreadable';
        } catch {
          state = 'unreadable';
        }
      }
      db(lib)
        .prepare('INSERT INTO photo_looks (photo_id, size, mtime, sha1, dhash, blur, w, h, state, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(photo_id) DO UPDATE SET size = excluded.size, mtime = excluded.mtime, sha1 = excluded.sha1, dhash = excluded.dhash, blur = excluded.blur, w = excluded.w, h = excluded.h, state = excluded.state, checked_at = excluded.checked_at')
        .run(p.id, p.size, p.mtime, r?.sha1 ?? '', r?.dhash ?? '', r?.blur ?? null, r?.w ?? 0, r?.h ?? 0, state, now().toISOString());
      done++;
    }
  } finally {
    if (!o.thread) thread.close();
    busy.delete(lib);
  }
  return done;
}

/** The reminder tick: a few photos at a time, only when a folder is indexed and not being scanned. */
export function photoCleanupTick(app: AppContext): void {
  if (app.member || app.demo) return;
  if (!existsSync(`${app.dataDir}/photo-library/photos.db`)) return;
  const lib = photoLibraryOf(app);
  if (!lib.folder() || lib.scanning || busy.has(lib)) return;
  if (!waiting(lib, 1).length) return;
  void lookNext(lib, () => app.now()).catch((err: Error) => console.warn(`photo cleanup: ${err.message}`));
}

// ------------------------------------------------------------------------------- doubles and blurry

export interface PhotoLook {
  id: number;
  name: string;
  folder: string;
  takenAt: string;
  w: number;
  h: number;
  size: number;
  blur: number | null;
}
export interface DoubleGroup {
  /** "same" (the very same file) or "near" (the same picture, another size or a small edit). */
  kind: 'same' | 'near';
  key: string;
  /** Best first: the most pixels, then the sharpest, then the oldest. */
  photos: PhotoLook[];
  best: number;
}

interface LookRow {
  id: number;
  sha1: string;
  dhash: string;
  blur: number | null;
  w: number;
  h: number;
  size: number;
}

function current(lib: PhotoLibrary): LookRow[] {
  return (db(lib).prepare("SELECT l.photo_id AS id, l.sha1, l.dhash, l.blur, l.w, l.h, p.size FROM photo_looks l JOIN photos p ON p.id = l.photo_id AND p.size = l.size AND p.mtime = l.mtime WHERE l.state IN ('done', 'unreadable')").all() as Row[]).map((r) => ({ id: Number(r.id), sha1: String(r.sha1), dhash: String(r.dhash), blur: r.blur === null ? null : Number(r.blur), w: Number(r.w), h: Number(r.h), size: Number(r.size) }));
}

const dismissed = (lib: PhotoLibrary, kind: string): Set<string> => new Set((db(lib).prepare('SELECT key FROM photo_dismissed WHERE kind = ?').all(kind) as Row[]).map((r) => String(r.key)));

function lookOf(v: PhotoView, r: LookRow): PhotoLook {
  return { id: v.id, name: v.name, folder: v.folder, takenAt: v.takenAt, w: r.w, h: r.h, size: r.size, blur: r.blur };
}

/** Groups of doubles (the same file, or the same picture), biggest groups first. Pure over the rows. */
export function groupDoubles(rows: readonly LookRow[], skip: ReadonlySet<string> = new Set()): { kind: 'same' | 'near'; ids: number[] }[] {
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    let p = parent.get(x) ?? x;
    while (p !== (parent.get(p) ?? p)) p = parent.get(p) ?? p;
    parent.set(x, p);
    return p;
  };
  const near = new Set<number>();
  const join = (a: number, b: number, isNear: boolean) => {
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (skip.has(key)) return;
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
    if (isNear) near.add(a).add(b);
  };
  // The very same file.
  const bySha = new Map<string, number[]>();
  for (const r of rows) if (r.sha1) bySha.set(r.sha1, [...(bySha.get(r.sha1) ?? []), r.id]);
  for (const ids of bySha.values()) for (let i = 1; i < ids.length; i++) join(ids[0], ids[i], false);
  // The same picture: hashes split in 5 parts; two hashes at most 4 bits apart share one part exactly.
  const withHash = rows.filter((r) => /^[0-9a-f]{16}$/.test(r.dhash) && r.w && r.h);
  const bits = (h: string) => BigInt(`0x${h}`);
  const parts = [[0, 13], [13, 13], [26, 13], [39, 13], [52, 12]] as const;
  const buckets = new Map<string, LookRow[]>();
  for (const r of withHash) {
    const v = bits(r.dhash);
    parts.forEach(([at, len], i) => {
      const k = `${i}:${(v >> BigInt(at)) & ((1n << BigInt(len)) - 1n)}`;
      const list = buckets.get(k);
      if (list) list.push(r);
      else buckets.set(k, [r]);
    });
  }
  const tried = new Set<string>();
  for (const list of buckets.values()) {
    if (list.length < 2 || list.length > 400) continue;
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const key = a.id < b.id ? `${a.id}-${b.id}` : `${b.id}-${a.id}`;
        if (tried.has(key)) continue;
        tried.add(key);
        if (Math.abs(a.w / a.h - b.w / b.h) > 0.03) continue;
        if (a.sha1 !== b.sha1 && hamming(a.dhash, b.dhash) <= NEAR_BITS) join(a.id, b.id, true);
      }
  }
  const groups = new Map<number, number[]>();
  for (const r of rows) {
    if (!parent.has(r.id)) continue;
    const root = find(r.id);
    groups.set(root, [...(groups.get(root) ?? []), r.id]);
  }
  return [...groups.values()].filter((g) => g.length > 1).map((ids) => ({ kind: ids.some((id) => near.has(id)) ? ('near' as const) : ('same' as const), ids })).sort((a, b) => b.ids.length - a.ids.length);
}

/** Doubles in the index, without the groups the owner said are not doubles. At most 200 groups. */
export function doubles(lib: PhotoLibrary): DoubleGroup[] {
  const rows = current(lib);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: DoubleGroup[] = [];
  for (const g of groupDoubles(rows, dismissed(lib, 'pair')).slice(0, 200)) {
    const photos = g.ids
      .map((id) => {
        const v = lib.get(id);
        return v ? lookOf(v, byId.get(id)!) : undefined;
      })
      .filter((x): x is PhotoLook => Boolean(x))
      .sort((a, b) => b.w * b.h - a.w * a.h || (b.blur ?? 0) - (a.blur ?? 0) || a.takenAt.localeCompare(b.takenAt));
    if (photos.length < 2) continue;
    out.push({ kind: g.kind, key: photos.map((p) => p.id).sort((a, b) => a - b).join('-'), photos, best: photos[0].id });
  }
  return out;
}

/** "These are not doubles": every pair in the group is remembered and never grouped again. */
export function notDoubles(lib: PhotoLibrary, ids: number[], now: () => Date): void {
  const clean = [...new Set(ids.map(Number).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 50);
  if (clean.length < 2) throw new VisualError('Pick the photos of one group.');
  const st = db(lib).prepare('INSERT OR IGNORE INTO photo_dismissed (kind, key, at) VALUES (?, ?, ?)');
  for (let i = 0; i < clean.length; i++) for (let j = i + 1; j < clean.length; j++) st.run('pair', clean[i] < clean[j] ? `${clean[i]}-${clean[j]}` : `${clean[j]}-${clean[i]}`, now().toISOString());
}

/** Blurry photos (sharpness under the line), blurriest first, without those the owner kept. */
export function blurry(lib: PhotoLibrary, line = DEFAULT_BLUR_LINE): PhotoLook[] {
  const skip = dismissed(lib, 'blur');
  const out: PhotoLook[] = [];
  for (const r of current(lib).filter((x) => x.blur !== null && x.blur < line && !skip.has(String(x.id))).sort((a, b) => (a.blur ?? 0) - (b.blur ?? 0)).slice(0, 300)) {
    const v = lib.get(r.id);
    if (v) out.push(lookOf(v, r));
  }
  return out;
}

/** "It is meant to be soft": the photo leaves the blurry list. */
export function keepSoft(lib: PhotoLibrary, id: number, now: () => Date): void {
  if (!lib.get(Number(id))) throw new VisualError('Photo not found', 404);
  db(lib).prepare('INSERT OR IGNORE INTO photo_dismissed (kind, key, at) VALUES (?, ?, ?)').run('blur', String(Number(id)), now().toISOString());
}

// ------------------------------------------------------------------------------- fixing

export interface FixAsk {
  ids: number[];
  fixes: FixName[];
  aspect?: string;
  /** cpu: this computer (light, crop, straighten, denoise). gpu: an AI touch-up on the GPU host. */
  engine?: 'cpu' | 'gpu';
  conversationId?: string;
}

export interface FixDeps {
  thread?: PhotoThread;
  gpu?: GpuGate;
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
  sleep?: (ms: number) => Promise<void>;
  pollMs?: number;
}

export function cleanFixAsk(a: Partial<FixAsk>): FixAsk {
  const ids = [...new Set((Array.isArray(a.ids) ? a.ids : []).map(Number).filter((x) => Number.isInteger(x) && x > 0))];
  if (!ids.length) throw new VisualError('Pick the photos to fix.');
  if (ids.length > FIX_LIMITS.photos) throw new VisualError(`At most ${FIX_LIMITS.photos} photos in one go.`);
  const engine = a.engine === 'gpu' ? 'gpu' : 'cpu';
  const fixes = [...new Set((Array.isArray(a.fixes) ? a.fixes : []).map(String).filter((f): f is FixName => (FIX_NAMES as readonly string[]).includes(f)))];
  if (engine === 'cpu' && !fixes.length) throw new VisualError('Pick at least one fix: light, crop, straighten or denoise.');
  const aspect = a.aspect && (FIX_LIMITS.aspect as readonly string[]).includes(String(a.aspect)) ? String(a.aspect) : undefined;
  return { ids, fixes, engine, ...(aspect ? { aspect } : {}), ...(a.conversationId ? { conversationId: String(a.conversationId) } : {}) };
}

/** The AI touch-up: the photo through the picture model at a low strength (img2img), on the GPU host. */
export function touchUpWorkflow(checkpoint: string, image: string, seed: number): ComfyWorkflow {
  return {
    '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: checkpoint } },
    '2': { class_type: 'LoadImage', inputs: { image } },
    '3': { class_type: 'VAEEncode', inputs: { pixels: ['2', 0], vae: ['1', 2] } },
    '4': { class_type: 'CLIPTextEncode', inputs: { text: 'a clean, sharp, well exposed photo, natural colours, fine detail', clip: ['1', 1] } },
    '5': { class_type: 'CLIPTextEncode', inputs: { text: 'blurry, noisy, grainy, oversaturated, artifacts, distorted faces', clip: ['1', 1] } },
    '6': { class_type: 'KSampler', inputs: { model: ['1', 0], positive: ['4', 0], negative: ['5', 0], latent_image: ['3', 0], seed, steps: 20, cfg: 5, sampler_name: 'euler', scheduler: 'normal', denoise: 0.28 } },
    '7': { class_type: 'VAEDecode', inputs: { samples: ['6', 0], vae: ['1', 2] } },
    '8': { class_type: 'SaveImage', inputs: { images: ['7', 0], filename_prefix: 'sara-photos/fixed' } },
  } as unknown as ComfyWorkflow;
}

/** Fixes a batch as a job: copies into the Library, the originals untouched. `{gpu}` when the AI touch-up has no host. */
export async function fixPhotos(app: AppContext, ask: FixAsk, deps: FixDeps = {}): Promise<VisualJob | { gpu: GpuConnectState }> {
  if (app.member || app.demo) throw new VisualError('Only the owner of this server can use this.', 403);
  const lib = photoLibraryOf(app);
  const a = cleanFixAsk(ask);
  const photos = a.ids.map((id) => lib.get(id)).filter((p): p is PhotoView => Boolean(p));
  if (!photos.length) throw new VisualError('Those photos are not in the index.', 404);
  const gate = deps.gpu ?? gpuGate(app.settings, { vault: app.vault });
  if (a.engine === 'gpu') {
    const ready = await gate.ready('image');
    if (!ready.ok) return { gpu: ready.state };
  }
  const label = `${a.engine === 'gpu' ? 'AI touch-up' : 'Fix'}: ${photos.length === 1 ? photos[0].name : `${photos.length} photos`}`;
  return startVisualJob(app, { kind: 'photo-fix', label, timeoutMs: FIX_LIMITS.minutes * 60_000, ...(a.conversationId ? { conversationId: a.conversationId } : {}) }, async (io) => {
    const thread = deps.thread ?? new PhotoThread();
    const skipped: string[] = [];
    let fixed = 0;
    try {
      for (const [i, p] of photos.entries()) {
        if (io.signal.aborted) break;
        io.step(`${i + 1} of ${photos.length}: ${p.name}`, i / photos.length);
        const f = lib.filePath(p.id);
        if (!f) {
          skipped.push(`${p.name} (not in the folder any more)`);
          continue;
        }
        try {
          let bytes: Buffer;
          let did: string[];
          if (a.engine === 'gpu') {
            ({ bytes, did } = await aiTouchUp(app, gate, f.path, p.name, io.signal, deps, p.id));
          } else {
            const r = await thread.run<FixResult>({ op: 'fix', path: f.path, fixes: a.fixes, ...(a.aspect ? { aspect: a.aspect } : {}) }, FIX_TIMEOUT_MS, io.signal);
            bytes = Buffer.from(r.jpeg);
            did = r.did;
          }
          const base = p.name.replace(/\.[^.]+$/, '');
          const id = keepInLibrary(app, `${base} (fixed).${bytes[0] === 0x89 ? 'png' : 'jpg'}`, bytes, `A fixed copy of the photo ${p.folder ? `${p.folder}/` : ''}${p.name} (${did.join(', ')}). The original was not changed.`);
          db(lib).prepare('INSERT INTO photo_fixes (photo_id, fixes, engine, library_id, did, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(p.id, JSON.stringify(a.fixes), a.engine ?? 'cpu', id, JSON.stringify(did), app.now().toISOString());
          io.made(id);
          fixed++;
        } catch (err) {
          if (io.signal.aborted) break;
          skipped.push(`${p.name} (${(err as Error).message.slice(0, 120)})`);
        }
      }
    } finally {
      if (!deps.thread) thread.close();
    }
    if (!fixed && skipped.length && !io.signal.aborted) throw new VisualError(`Nothing could be fixed: ${skipped.slice(0, 3).join('; ')}`);
    return { note: skipped.length ? `Skipped: ${skipped.slice(0, 8).join('; ')}${skipped.length > 8 ? ` and ${skipped.length - 8} more` : ''}.` : 'The originals in your folder were not changed.' };
  });
}

async function aiTouchUp(app: AppContext, gate: GpuGate, path: string, name: string, signal: AbortSignal, deps: FixDeps, photoId: number): Promise<{ bytes: Buffer; did: string[] }> {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(path);
  if (src.length > 25 * 1024 * 1024) throw new VisualError('This photo is too big to send to the GPU host (over 25 MB).');
  let out: Buffer | undefined;
  await gate.run({ kind: 'image', label: `AI touch-up: ${name}`.slice(0, 120), source: 'photo-fix', payload: { ids: [photoId], engine: 'gpu' }, signal }, async (slot) => {
    if (privateLocalOn()) {
      try {
        if (!isLoopbackHost(new URL(slot.host).hostname)) throw new VisualError('"Nothing leaves this computer" is on and the GPU host is another computer, so photos are not sent there.');
      } catch (err) {
        if (err instanceof VisualError) throw err;
      }
    }
    const h: ComfyHost = { base: slot.host, ...(deps.fetch ? { fetch: deps.fetch } : {}), ...(deps.sleep ? { sleep: deps.sleep } : {}), ...(deps.pollMs ? { pollMs: deps.pollMs } : {}) };
    const info = await objectInfo(h, slot.signal);
    const checkpoint = pickCheckpoint(info, (app.settings.get() as { imageStudio?: { checkpoint?: string } }).imageStudio?.checkpoint);
    if (!checkpoint) throw new VisualError('No picture model (checkpoint) is installed in ComfyUI on the GPU host.');
    const image = await uploadPicture(h, src, `photo-${Date.now()}.${src[0] === 0x89 ? 'png' : 'jpg'}`, 'sara-photos', slot.signal);
    const c = checkAfterUpload(checkWorkflow(info, touchUpWorkflow(checkpoint, image, Math.floor(Math.random() * 2 ** 31))), image);
    if (!c.ok) throw new VisualError(`ComfyUI on the GPU host is missing what the touch-up needs: ${[...c.missingNodes, ...c.missingModels, ...c.problems].join(', ')}.`);
    const id = await queuePrompt(h, c.workflow, slot.signal);
    slot.setPromptId(id);
    out = await fetchPicture(h, await waitRun(h, id, slot.signal), slot.signal);
  });
  if (!out) throw new VisualError('The GPU host sent nothing back.');
  return { bytes: out, did: ['AI touch-up on the GPU host'] };
}

/** Run again after a restart (a GPU queue review row): the AI touch-up of that photo. */
export function resumePhotoFix(app: AppContext, p: Record<string, unknown>): Promise<unknown> {
  return fixPhotos(app, { ids: Array.isArray(p.ids) ? p.ids.map(Number) : [], fixes: [], engine: 'gpu' });
}

/** The fixed copies made from photos, newest first. */
export function fixedCopies(lib: PhotoLibrary, limit = 40): { photoId: number; libraryId: number; engine: string; did: string[]; createdAt: string }[] {
  return (db(lib).prepare('SELECT * FROM photo_fixes ORDER BY id DESC LIMIT ?').all(limit) as Row[]).map((r) => ({ photoId: Number(r.photo_id), libraryId: Number(r.library_id), engine: String(r.engine), did: JSON.parse(String(r.did)) as string[], createdAt: String(r.created_at) }));
}
