// T212 E (docs/AUDIO_VIDEO.md): what the audio and video parts share: the owner's settings (settings.av),
// one list of jobs (each also in the jobs strip when it was asked for in a chat), FFmpeg runs that are
// capped and time-limited (src/av/ffmpeg.ts), and keeping results in the Library.
import { en, enf, keyedText } from '../i18n.ts';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import type { Conversation } from '../store.ts';
import { avTools, DEFAULT_MINUTES, ffmpegReason, MAX_CORES, MINUTES_RANGE, oneAtATime, parseProbe, type Probe } from './ffmpeg.ts';

/** Settings → Pictures from her → Audio and video. */
export interface AvPrefs {
  /** The longest one FFmpeg run may take (minutes). */
  minutes: number;
  /** Processor cores one FFmpeg run may use (1 or 2). */
  cores: number;
  /** The second voice of two-voice audio (a voice id of the voice on this computer; '' = picked for you). */
  secondVoice: string;
  /** Captions burnt into the picture (else a captions track and an .srt file). */
  burnCaptions: boolean;
}
export const DEFAULT_AV: AvPrefs = { minutes: DEFAULT_MINUTES, cores: MAX_CORES, secondVoice: '', burnCaptions: true };

export function avPrefs(app: Pick<AppContext, 'settings'>): AvPrefs {
  const raw = (app.settings.get() as { av?: Partial<AvPrefs> }).av ?? {};
  return { ...DEFAULT_AV, ...raw };
}

export class AvError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'AvError';
    this.status = status;
  }
}

export function setAvPrefs(app: Pick<AppContext, 'settings'>, p: Record<string, unknown>): AvPrefs {
  const next = { ...avPrefs(app) };
  if (p.minutes !== undefined) {
    const m = Number(p.minutes);
    if (!Number.isFinite(m) || m < MINUTES_RANGE[0] || m > MINUTES_RANGE[1]) throw new AvError(enf('Pick a number from {min} to {max}.', { min: MINUTES_RANGE[0], max: MINUTES_RANGE[1] }));
    next.minutes = Math.round(m);
  }
  if (p.cores !== undefined) next.cores = Number(p.cores) === 1 ? 1 : MAX_CORES;
  if (p.secondVoice !== undefined) next.secondVoice = String(p.secondVoice ?? '').slice(0, 120);
  if (p.burnCaptions !== undefined) next.burnCaptions = p.burnCaptions !== false;
  app.settings.update({ av: next } as never);
  return next;
}

// ---------------------------------------------------------------- jobs

export type AvJobKind = 'clip' | 'edit' | 'tutorial' | 'song' | 'stems' | 'loop' | 'voice' | 'dub' | 'podcast';
export type AvJobStatus = 'running' | 'done' | 'failed' | 'cancelled';
export interface AvJob {
  id: string;
  kind: AvJobKind;
  label: string;
  status: AvJobStatus;
  /** What it is doing now (plain English; the page shows its own words by `step`). */
  step: string;
  /** 0..1 when known. */
  progress?: number;
  /** Library items it made. */
  made: number[];
  /** Music tracks it made (src/av/music.ts). */
  tracks?: number[];
  note?: string;
  error?: string;
  /** The English template and values of `error` when it has values in it (the page shows it in the app language). */
  errorKey?: string;
  params?: Record<string, unknown>;
  /** The jobs strip's job number, when it runs there (asked for in a chat). */
  stripJob?: number;
  startedAt: string;
  endedAt?: string;
}
export interface JobIO {
  signal: AbortSignal;
  step: (step: string, progress?: number) => void;
}
export interface JobResult {
  made: number[];
  tracks?: number[];
  note?: string;
}

const lists = new WeakMap<object, Map<string, AvJob & { ctl: AbortController }>>();
const jobsOf = (app: AppContext) => {
  let m = lists.get(app.store.db);
  if (!m) lists.set(app.store.db, (m = new Map()));
  return m;
};

export const avJobs = (app: AppContext): AvJob[] =>
  [...jobsOf(app).values()]
    .reverse()
    .slice(0, 30)
    .map(({ ctl: _c, ...j }) => ({ ...j }));
export const avJob = (app: AppContext, id: string): AvJob | undefined => {
  const j = jobsOf(app).get(id);
  if (!j) return undefined;
  const { ctl: _c, ...rest } = j;
  return { ...rest };
};
export function cancelAvJob(app: AppContext, id: string): AvJob | undefined {
  const j = jobsOf(app).get(id);
  if (j?.status === 'running') {
    j.ctl.abort();
    if (j.stripJob) app.jobs?.stop(j.stripJob);
  }
  return avJob(app, id);
}

/**
 * Starts a job and returns at once. Asked for in a chat (with the jobs manager), it also runs as a
 * background job there: the jobs strip shows it with Stop, and she tells the owner when it ends.
 */
export function startAvJob(app: AppContext, spec: { kind: AvJobKind; label: string; conversationId?: string }, work: (io: JobIO) => Promise<JobResult>): AvJob {
  const map = jobsOf(app);
  if ([...map.values()].filter((x) => x.status === 'running').length >= 4) throw new AvError(en('Four audio and video jobs are already running; wait for one to finish or stop one.'), 429);
  const id = randomBytes(6).toString('hex');
  const j: AvJob & { ctl: AbortController } = { id, kind: spec.kind, label: spec.label.slice(0, 160), status: 'running', step: 'Starting…', made: [], startedAt: app.now().toISOString(), ctl: new AbortController() };
  map.set(id, j);
  while (map.size > 60) map.delete(map.keys().next().value!);
  const run = async (signal: AbortSignal, line?: (s: string) => void): Promise<JobResult | undefined> => {
    const stop = () => j.ctl.abort();
    signal.addEventListener('abort', stop, { once: true });
    try {
      const r = await work({
        signal: j.ctl.signal,
        step: (s, p) => {
          j.step = s;
          j.progress = p;
          line?.(s);
        },
      });
      j.made = r.made;
      if (r.tracks) j.tracks = r.tracks;
      if (r.note) j.note = r.note;
      j.status = 'done';
      return r;
    } catch (err) {
      j.status = j.ctl.signal.aborted ? 'cancelled' : 'failed';
      if (j.status === 'failed') {
        j.error = (err as Error).message.slice(0, 600);
        const keyed = keyedText((err as Error).message);
        if (keyed) Object.assign(j, { errorKey: keyed.key, params: keyed.params });
      }
      return undefined;
    } finally {
      signal.removeEventListener('abort', stop);
      j.endedAt = app.now().toISOString();
      if (j.made.length) app.events?.publish({ type: 'library', id: j.made[0] });
    }
  };
  const ws = spec.conversationId ? app.store.getConversation(spec.conversationId)?.workspace : undefined;
  if (app.jobs && spec.conversationId && ws) {
    try {
      const { job } = app.jobs.startTask({
        conversationId: spec.conversationId,
        workspace: ws,
        label: spec.label,
        run: async (signal, progress) => {
          const r = await run(signal, progress);
          const out = j.status === 'done' ? `Done: ${spec.label}. Library items: ${j.made.map((x) => `#${x}`).join(', ') || 'none'}.${j.note ? ` ${j.note}` : ''}` : j.status === 'cancelled' ? 'Stopped.' : `Failed: ${j.error ?? ''}`;
          return { ok: Boolean(r), output: out, result: { summary: out, library: j.made } };
        },
      });
      j.stripJob = job.id;
      return avJob(app, id)!;
    } catch {
      /* the strip is full: it runs on its own below */
    }
  }
  void run(j.ctl.signal);
  return avJob(app, id)!;
}

/** Waits for a job (her tools); still running after `ms` = the job as it is. */
export async function waitAvJob(app: AppContext, id: string, ms: number, signal?: AbortSignal): Promise<AvJob> {
  const end = Date.now() + ms;
  for (;;) {
    const j = avJob(app, id)!;
    if (j.status !== 'running' || Date.now() > end || signal?.aborted) return j;
    await new Promise((r) => setTimeout(r, 200));
  }
}

// ---------------------------------------------------------------- FFmpeg on this server

export const NO_FFMPEG = en('FFmpeg is not installed on this server, so cutting, captions and mixing are off. Install it in Settings → Programs.');

/** Runs one capped, time-limited FFmpeg command (one at a time on the server); throws plain words when it fails. */
export async function ffmpeg(app: AppContext, args: string[], o: { signal: AbortSignal; cwd?: string; onTime?: (s: number) => void }): Promise<string> {
  const bin = avTools.ffmpeg();
  if (!bin) throw new AvError(NO_FFMPEG, 409);
  const prefs = avPrefs(app);
  const r = await oneAtATime(() => (o.signal.aborted ? Promise.resolve({ code: 1, stderr: '', timedOut: false, stopped: true }) : avTools.run(bin, args, { signal: o.signal, timeoutMs: prefs.minutes * 60_000, cwd: o.cwd, onTime: o.onTime })));
  if (r.code !== 0) throw new AvError(ffmpegReason(r, prefs.minutes));
  return r.stderr;
}

/** What a file is (length, size, sound): `ffmpeg -i` (it exits 1 with no output file; the text is what counts). */
export async function probe(app: AppContext, path: string, signal: AbortSignal): Promise<Probe> {
  const bin = avTools.ffmpeg();
  if (!bin) throw new AvError(NO_FFMPEG, 409);
  const r = await avTools.run(bin, ['-hide_banner', '-nostdin', '-i', path], { signal, timeoutMs: 30_000 });
  const p = parseProbe(r.stderr);
  if (!p.video && !p.audio) throw new AvError(en("That file couldn't be opened (it may be damaged, or in a format FFmpeg doesn't know)."));
  return p;
}

/** A scratch folder for one job, removed afterwards. */
export async function withScratch<T>(app: AppContext, fn: (dir: string) => Promise<T>): Promise<T> {
  const base = join(app.dataDir, 'tmp');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const dir = mkdtempSync(join(base, 'av-'));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- the Library

export const AV_COLLECTION = 'Audio and video';

/** A Library file by id, with its path on disk (FFmpeg reads it there). */
export function libraryFile(app: AppContext, id: number, want?: 'video' | 'audio' | 'media'): { id: number; name: string; path: string; kind: string } {
  const lib = app.library;
  const doc = lib?.get(Number(id));
  const path = doc ? lib!.filePath(doc) : undefined;
  if (!doc || !path) throw new AvError(enf('There is no file #{id} in the Library.', { id }), 404);
  const kind = doc.kind ?? '';
  const isVideo = kind === 'video' || /\.(mp4|webm|mov|mkv|webp|gif)$/i.test(doc.name);
  const isAudio = kind === 'audio' || /\.(wav|mp3|flac|ogg|opus|m4a)$/i.test(doc.name);
  if (want === 'video' && !isVideo) throw new AvError(enf('Library item #{id} is not a video.', { id }));
  if (want === 'audio' && !isAudio) throw new AvError(enf('Library item #{id} is not a sound file.', { id }));
  if (want === 'media' && !isVideo && !isAudio) throw new AvError(enf('Library item #{id} is not a video or a sound file.', { id }));
  return { id: doc.id, name: doc.title || doc.name, path, kind: isVideo ? 'video' : isAudio ? 'audio' : kind };
}

/** Keeps a result in the Library (collection "Audio and video"), read at once with `text` for search. */
export function keepResult(app: AppContext, f: { name: string; bytes: Buffer; kind: 'video' | 'audio' | 'document'; text: string; collection?: string }): number {
  const lib = app.library;
  if (!lib) throw new AvError(en('The Library is not available here.'), 409);
  const doc = lib.add({ name: f.name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120), bytes: f.bytes, keep: true, origin: 'library', learn: false, conversationId: null });
  lib.setCollection(doc.id, f.collection ?? AV_COLLECTION);
  lib.setRead(doc.id, { kind: f.kind, title: f.name.replace(/\.\w{2,5}$/, '').slice(0, 120), parts: [{ text: f.text.slice(0, 6000) || f.name, where: f.kind }], warnings: [] });
  app.libraryNudge?.();
  return doc.id;
}

export const clipText = (s: unknown, n: number): string => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** One answer from her model for app work (a synthetic conversation, the writing route). */
export async function writeWith(app: AppContext, prompt: string, maxTokens: number, signal?: AbortSignal): Promise<string> {
  const { complete } = await import('../life.ts');
  const conv = { providerId: null, model: null, mode: 'chat', private: false } as unknown as Conversation;
  return complete(app, conv, [{ role: 'user', content: prompt }], maxTokens, 'writing', signal);
}
