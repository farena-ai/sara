// 3.52 "Alive look" (Sara-handoff/designs/ALIVE_LOOK.md 3.1-3.2): the manifest of her moving pictures.
// Loops live in <companionDir>/look/alive/ (idle.mp4, idle-256.mp4, idle.jpg, …) and the manifest in
// <companionDir>/look/alive.json, both inside look/ so saving, switching, the closet and the wardrobe
// carry them with the look. The closet fingerprint still hashes only the portrait.
//
// Schema (frozen contract, design 3.2):
//   { v, version, lookFp, style, adult, stills:{count}, frames:{have,of},
//     loops: { <id>: { src, small, poster, w, h, fps, dur, seam, engine, usd, madeAt } } }
// `version` only grows (max(old + 1, now in ms)) and changes on every write, so a URL with ?v=<version>
// names one exact set of files (cacheable for good). Loops made for another portrait (lookFp differs)
// are ignored. stills/frames are counted from what is in the folder on every read and write.
//
// Everything here is synchronous: one Node process never interleaves two read-modify-writes.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { writeFileAtomic } from './fs-util.ts';
import { FRAME_PATHS, type LookMeta, STILL_PATHS } from './look.ts';
import { program } from './prereqs/catalog.ts';
import { detect } from './prereqs/detect.ts';

export const ALIVE_DIR = 'alive';
export const ALIVE_MANIFEST = 'alive.json';
export const ALIVE_SCHEMA = 1;
/** The loops 3.52 makes (design 1): base set, then the optional mood idles. */
export const ALIVE_BASE_LOOPS = ['idle', 'listen', 'greet', 'laugh'] as const;
export const ALIVE_MOOD_LOOPS = ['idle-happy', 'idle-caring', 'idle-sleepy', 'idle-hurt', 'idle-playful'] as const;
/** A loop id: lower-case words joined by one dash ("idle", "idle-happy"); never a "-256" variant name. */
export const ALIVE_LOOP_ID = /^[a-z]{2,20}(-[a-z]{2,20})?$/;
/** A file name in alive/ that may be served: <id>.mp4, <id>-256.mp4 or <id>.jpg. */
export const ALIVE_FILE = /^[a-z]{2,20}(-[a-z]{2,20})?(-256)?\.(mp4|jpg)$/;

export interface AliveLoop {
  /** File names inside look/alive/ (the API turns them into /sara/alive/<file>?v=<version>). */
  src: string;
  /** The 256 px copy (FFmpeg only), or null. */
  small: string | null;
  /** A JPEG of frame 0 (FFmpeg only), or null: the portrait (or the mood portrait) stands in. */
  poster: string | null;
  w: number;
  h: number;
  fps: number;
  /** Seconds. */
  dur: number;
  /** The seam check's score (first vs last frame), or null when not measured. */
  seam: number | null;
  /** 'xai' | 'comfy' | … (who made it). */
  engine: string;
  /** What it cost (0 on the owner's PC). */
  usd: number;
  madeAt: string;
}

export interface AliveManifest {
  v: typeof ALIVE_SCHEMA;
  version: number;
  /** The portrait fingerprint the loops were made for ('' for no custom look). */
  lookFp: string;
  style: string;
  adult: boolean;
  stills: { count: number };
  frames: { have: number; of: number };
  loops: Record<string, AliveLoop>;
}

/** What P1 hands over for one loop; small/poster/seam/madeAt/src may be left out (filled in here). */
export type AliveLoopInput = Partial<Pick<AliveLoop, 'src' | 'small' | 'poster' | 'seam' | 'madeAt'>> & Pick<AliveLoop, 'w' | 'h' | 'fps' | 'dur' | 'engine' | 'usd'>;

/** A look folder (its path) or anything with one (LookBuilder: `.dir`). */
export type LookRef = string | { dir: string };
const dirOf = (look: LookRef): string => (typeof look === 'string' ? look : look.dir);

const fpCache = new Map<string, { size: number; mtime: number; fp: string }>();

/**
 * The portrait fingerprint of a look (the same SHA-256 as the closet's, src/look.ts
 * portraitFingerprint), cached by the portrait's size and time; '' when there is no portrait.
 */
export function aliveFingerprint(look: LookRef): string {
  const file = join(dirOf(look), 'sara-portrait.jpg');
  let st;
  try {
    st = statSync(file);
  } catch {
    fpCache.delete(file);
    return '';
  }
  const hit = fpCache.get(file);
  if (hit && hit.size === st.size && hit.mtime === st.mtimeMs) return hit.fp;
  let fp = '';
  try {
    fp = createHash('sha256').update(readFileSync(file)).digest('hex');
  } catch {
    return '';
  }
  fpCache.set(file, { size: st.size, mtime: st.mtimeMs, fp });
  if (fpCache.size > 64) fpCache.delete(fpCache.keys().next().value!);
  return fp;
}

function meta(lookDir: string): LookMeta {
  try {
    return JSON.parse(readFileSync(join(lookDir, 'meta.json'), 'utf8')) as LookMeta;
  } catch {
    return {};
  }
}

/** The manifest exactly as stored (no checks), or undefined. */
function readRaw(lookDir: string): Partial<AliveManifest> | undefined {
  try {
    const m = JSON.parse(readFileSync(join(lookDir, ALIVE_MANIFEST), 'utf8')) as Partial<AliveManifest>;
    return m && typeof m === 'object' ? m : undefined;
  } catch {
    return undefined;
  }
}

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const fileName = (v: unknown): string | null => (typeof v === 'string' && ALIVE_FILE.test(v) ? v : null);

/** One stored loop entry, cleaned; undefined when it is unusable (bad id, no video file). */
function cleanLoop(lookDir: string, id: string, raw: unknown): AliveLoop | undefined {
  if (!ALIVE_LOOP_ID.test(id) || !raw || typeof raw !== 'object') return undefined;
  const r = raw as Partial<AliveLoop>;
  const src = fileName(r.src);
  const there = (f: string | null) => (f && existsSync(join(lookDir, ALIVE_DIR, f)) ? f : null);
  if (!src || !src.endsWith('.mp4') || !there(src)) return undefined;
  const small = fileName(r.small);
  const poster = fileName(r.poster);
  return {
    src,
    small: small?.endsWith('.mp4') ? there(small) : null,
    poster: poster?.endsWith('.jpg') ? there(poster) : null,
    w: num(r.w),
    h: num(r.h),
    fps: num(r.fps),
    dur: num(r.dur),
    seam: typeof r.seam === 'number' && Number.isFinite(r.seam) ? r.seam : null,
    engine: typeof r.engine === 'string' ? r.engine.slice(0, 40) : 'unknown',
    usd: num(r.usd),
    madeAt: typeof r.madeAt === 'string' ? r.madeAt.slice(0, 40) : '',
  };
}

/** The manifest's counted parts (what the folder has now). */
function counted(lookDir: string): Pick<AliveManifest, 'style' | 'adult' | 'stills' | 'frames'> {
  const m = meta(lookDir);
  return {
    style: typeof m.style === 'string' ? m.style : '',
    adult: m.adult === true,
    stills: { count: STILL_PATHS.filter((p) => existsSync(join(lookDir, p))).length },
    frames: { have: FRAME_PATHS.filter((p) => existsSync(join(lookDir, p))).length, of: FRAME_PATHS.length },
  };
}

/**
 * The manifest of a look folder as it is now: stills/frames counted from the folder, style/adult from
 * its meta.json, and only the loops made for the current portrait whose video file exists. A folder
 * without a manifest (or without a look) gives version 0 and no loops. Never throws.
 */
export function readAliveManifest(lookDir: string): AliveManifest {
  const raw = readRaw(lookDir);
  const fp = aliveFingerprint(lookDir);
  const loops: Record<string, AliveLoop> = {};
  if (fp && raw?.lookFp === fp && raw.loops && typeof raw.loops === 'object') {
    for (const [id, entry] of Object.entries(raw.loops)) {
      const l = cleanLoop(lookDir, id, entry);
      if (l) loops[id] = l;
    }
  }
  return { v: ALIVE_SCHEMA, version: Math.max(0, Math.floor(num(raw?.version))), lookFp: fp, ...counted(lookDir), loops };
}

/** Just the stored version (0 without a manifest): cheap, for tags read on every page load. */
export function aliveVersion(lookDir: string): number {
  return Math.max(0, Math.floor(num(readRaw(lookDir)?.version)));
}

const nextVersion =(old: number): number => Math.max(Math.floor(old) + 1, Date.now());

function write(lookDir: string, loops: Record<string, AliveLoop>, oldVersion: number): AliveManifest {
  const m: AliveManifest = { v: ALIVE_SCHEMA, version: nextVersion(oldVersion), lookFp: aliveFingerprint(lookDir), ...counted(lookDir), loops };
  mkdirSync(lookDir, { recursive: true, mode: 0o700 });
  writeFileAtomic(join(lookDir, ALIVE_MANIFEST), `${JSON.stringify(m, null, 1)}\n`, 0o600);
  return m;
}

/**
 * A new version for a look folder's manifest (after any change to the look: frames made, a look
 * switched in). Recounts stills/frames, keeps the loops that still fit the portrait. Returns the new
 * version; 0 (nothing written) when the folder has no portrait.
 */
export function bumpAliveVersion(lookDir: string): number {
  if (!aliveFingerprint(lookDir)) return 0;
  const cur = readAliveManifest(lookDir);
  return write(lookDir, cur.loops, cur.version).version;
}

/**
 * Adds or replaces one loop (its files already in look/alive/), bumps the version and writes the
 * manifest atomically. `src` defaults to <id>.mp4; small/poster default to <id>-256.mp4 / <id>.jpg when
 * those files exist; madeAt defaults to now. Loops kept for another portrait are dropped. With
 * `opts.lookFp` (the portrait the job started from) nothing is written when the look has changed
 * since: returns undefined. Throws on a bad id or a missing video file.
 */
export function writeAliveLoop(lookDir: string, id: string, entry: AliveLoopInput, opts: { lookFp?: string; now?: Date } = {}): AliveManifest | undefined {
  if (!ALIVE_LOOP_ID.test(id)) throw new Error(`Not a loop name: ${id.slice(0, 40)}`);
  const fp = aliveFingerprint(lookDir);
  if (!fp) throw new Error('This look has no portrait.');
  if (opts.lookFp !== undefined && opts.lookFp !== fp) return undefined;
  const dir = join(lookDir, ALIVE_DIR);
  const has = (f: string) => existsSync(join(dir, f));
  const pick = (given: string | null | undefined, dflt: string): string | null => (given === undefined ? (has(dflt) ? dflt : null) : given);
  const loop = cleanLoop(lookDir, id, {
    ...entry,
    src: entry.src ?? `${id}.mp4`,
    small: pick(entry.small, `${id}-256.mp4`),
    poster: pick(entry.poster, `${id}.jpg`),
    madeAt: entry.madeAt ?? (opts.now ?? new Date()).toISOString(),
  });
  if (!loop) throw new Error(`The video for "${id}" is not in the look's alive folder.`);
  const cur = readAliveManifest(lookDir);
  return write(lookDir, { ...cur.loops, [id]: loop }, cur.version);
}

/** Forgets one loop in the manifest (its files are left to the caller). Returns the new manifest. */
export function removeAliveLoop(lookDir: string, id: string): AliveManifest {
  const cur = readAliveManifest(lookDir);
  const { [id]: _gone, ...rest } = cur.loops;
  return write(lookDir, rest, cur.version);
}

// ---------------- optional FFmpeg pass (design 1: format) ----------------

/** Runs one FFmpeg command; resolves with its exit code (non-zero or a spawn error: it failed). */
export type FfmpegRun = (bin: string, args: string[]) => Promise<number>;

export interface PostProcessOpts {
  /** The FFmpeg program; undefined: found the way Settings → Programs finds it (src/prereqs); null: none. */
  ffmpeg?: string | null;
  run?: FfmpegRun;
}

export interface PostProcessResult {
  /** An FFmpeg was found (false: no variants; the portrait stands in for the poster). */
  ffmpeg: boolean;
  faststart: boolean;
  small: boolean;
  poster: boolean;
}

/** The FFmpeg the prerequisites check finds on this computer (PATH first, then known folders), or undefined. */
export function findFfmpeg(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const plat = process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'linux';
  const d = detect(program('ffmpeg'), {
    platform: plat,
    pathVar: env.PATH ?? env.Path ?? '',
    vars: { ProgramFiles: env.ProgramFiles, 'ProgramFiles(x86)': env['ProgramFiles(x86)'], LOCALAPPDATA: env.LOCALAPPDATA, USERPROFILE: env.USERPROFILE, HOME: env.HOME ?? env.USERPROFILE ?? homedir() },
    exists: (f) => {
      try {
        return statSync(f).isFile();
      } catch {
        return false;
      }
    },
    list: (dir) => readdirSync(dir),
  });
  return d.found ? d.path : undefined;
}

const runFfmpeg: FfmpegRun = (bin, args) =>
  new Promise((resolve) => {
    execFile(bin, args, { timeout: 180_000, windowsHide: true, shell: false, maxBuffer: 1 << 20 }, (err) => resolve(err ? (typeof err.code === 'number' ? err.code : 1) : 0));
  });

/**
 * After P1 downloads look/alive/<id>.mp4: with FFmpeg, moves its index to the front (+faststart, no
 * audio track), writes a 256 px copy (<id>-256.mp4) and a poster JPEG of frame 0 (<id>.jpg), each
 * through a temporary file so a half-made file is never served. Without FFmpeg it does nothing (no
 * variants; the API gives the portrait as the poster). When the loop is already in the manifest, its
 * entry is updated (a new version). Never throws for an FFmpeg failure: that variant is just missing.
 */
export async function postProcessLoop(lookDir: string, id: string, opts: PostProcessOpts = {}): Promise<PostProcessResult> {
  if (!ALIVE_LOOP_ID.test(id)) throw new Error(`Not a loop name: ${id.slice(0, 40)}`);
  const dir = join(lookDir, ALIVE_DIR);
  const src = join(dir, `${id}.mp4`);
  if (!existsSync(src)) throw new Error(`The video for "${id}" is not in the look's alive folder.`);
  const bin = opts.ffmpeg === undefined ? findFfmpeg() : (opts.ffmpeg ?? undefined);
  const out: PostProcessResult = { ffmpeg: Boolean(bin), faststart: false, small: false, poster: false };
  if (!bin) return out;
  const run = opts.run ?? runFfmpeg;
  const make = async (final: string, args: (tmp: string) => string[]): Promise<boolean> => {
    const tmp = join(dir, `${id}.part-${process.pid}${final.slice(final.lastIndexOf('.'))}`);
    rmSync(tmp, { force: true });
    const code = await run(bin, args(tmp)).catch(() => 1);
    const ok = code === 0 && existsSync(tmp) && statSync(tmp).size > 0;
    if (ok) renameSync(tmp, final);
    else rmSync(tmp, { force: true });
    return ok;
  };
  const q = ['-hide_banner', '-loglevel', 'error', '-y', '-i', src];
  out.faststart = await make(src, (t) => [...q, '-map', '0:v:0', '-c', 'copy', '-an', '-movflags', '+faststart', t]);
  out.small = await make(join(dir, `${id}-256.mp4`), (t) => [...q, '-map', '0:v:0', '-an', '-vf', 'scale=256:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '26', '-movflags', '+faststart', t]);
  out.poster = await make(join(dir, `${id}.jpg`), (t) => [...q, '-frames:v', '1', '-update', '1', '-q:v', '3', t]);
  const entry = readAliveManifest(lookDir).loops[id];
  if (entry) {
    const { small: _s, poster: _p, ...keep } = entry;
    writeAliveLoop(lookDir, id, keep);
  }
  return out;
}

/**
 * The file in look/alive/ a request for /sara/alive/<name> may get: only names a current loop entry
 * uses (src, small, poster), so a stale, half-written or unknown file is never served.
 */
export function aliveFileFor(lookDir: string, name: string): { file: string; manifest: AliveManifest } | undefined {
  if (!ALIVE_FILE.test(name)) return undefined;
  const manifest = readAliveManifest(lookDir);
  for (const l of Object.values(manifest.loops)) {
    if (l.src === name || l.small === name || l.poster === name) return { file: join(lookDir, ALIVE_DIR, name), manifest };
  }
  return undefined;
}
