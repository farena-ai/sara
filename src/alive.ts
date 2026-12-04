// 3.52 "Alive look" (design: Sara-handoff/designs/ALIVE_LOOK.md §1, §4, §6): "Bring her to life".
// One job per companion makes what her look is missing, in order: her pictures and frames (the existing
// look.complete()), then short silent loops (idle, listen, greet, laugh, optional mood idles) with her
// portrait as the first and the last frame, on ComfyUI on the owner's PC (free) or Grok Imagine video.
//
//   - Persisted in <look>/alive/job.json after every step; resumable after a restart without paying twice
//     (an xAI request id is re-polled, a ComfyUI prompt id re-checked; a request sent whose id was never
//     saved is not sent again).
//   - Pinned to the look's fingerprint: if the look changes mid-job, the clip in progress is finished into
//     that look's own folder (now in the closet) and the job stops.
//   - Paid clips go through the spend limits (tool `her-video`, $5 a month by default); at a limit the job
//     pauses. Grok's filter stopping a clip fails that clip with a plain message (no silent retry).
//   - Runs in the background (never blocks chat); SSE `look-progress` per step, `look` per finished clip.
//   - Camera isolation: the job takes only the look's fingerprint and files inside look/; nothing here
//     accepts picture bytes from a caller.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { ALL_CLIPS, ALIVE_DIR, BASE_CLIPS, CLIP_SECONDS, type ClipId, clipFile, isClipId, MOOD_CLIPS } from './alive-clips.ts';
// P2's manifest module (src/alive-manifest.ts; the copy in this branch is a stub with the same signatures).
import { aliveFingerprint, postProcessLoop, readAliveManifest, writeAliveLoop } from './alive-manifest.ts';
import { comfyBaseUrl, comfyBusy, comfyConfigured, comfyFree, comfyHistory, comfyPreflight, comfyQueue, comfyQueued, comfyUpload, comfyView, ComfyVideoError, fillAliveWorkflow, loadAliveTemplate, MIN_FREE_VRAM_GB, wanFrames } from './alive-comfy.ts';
import { type AliveEngine, estimateAlive, type VideoResolution, xaiClipUsd } from './alive-estimate.ts';
import { FILTERED_MESSAGE, NO_KEY_MESSAGE, XAI_FULL, XAI_LITE, xaiCreate, xaiDownload, xaiPoll, type XaiVideoDeps, XaiVideoError } from './alive-xai.ts';
import type { HubEvent } from './events.ts';
import { writeFileAtomic } from './fs-util.ts';
import { en } from './i18n.ts';
import type { ComfyWorkflow } from './image-engines.ts';
import { gpuGate, GpuQueueError, type GpuGate, type GpuSlot } from './gpu-queue.ts';
import { ADULT_ONLY, KEEP, LOOK_PATHS, type LookMeta } from './look.ts';
import { CHILD_WORDS, xaiImageKey } from './photos.ts';
import { policy } from './policy-profile.ts';
import { detectMinorSexualContent } from './safety.ts';
import { adultModeOn, type Settings } from './settings.ts';
import { herVideoPrice, HER_VIDEO_TOOL, type SpendStop, spendCheck, spendSettings, spentNow } from './spend.ts';

// ------------------------------------------------------------------------------------------------
// settings
// ------------------------------------------------------------------------------------------------

/** After a new look: bring her to life on her own? Never paid automatically: only ComfyUI on his PC. */
export type AliveAuto = 'off' | 'pc' | 'always';
export interface AliveSettings {
  /** off; pc = only when his PC answers now (default); always = on his PC, waiting for it when it's off. */
  auto: AliveAuto;
  /** ComfyUI's address when it isn't the comfyui tool server's COMFYUI_URL. */
  comfyUrl?: string;
  resolution?: VideoResolution;
}
export const DEFAULT_ALIVE: AliveSettings = { auto: 'pc' };

export const ALIVE_AUTOS: readonly AliveAuto[] = ['off', 'pc', 'always'];
const isAuto = (v: unknown): v is AliveAuto => (ALIVE_AUTOS as readonly unknown[]).includes(v);

export function aliveSettings(s: Settings): AliveSettings {
  const a = (s.alive ?? {}) as Partial<AliveSettings>;
  // P5: the automatic setting is each companion's own (Settings `aliveAuto`, src/companions.ts); where
  // ComfyUI is and the resolution stay the server's (`alive`). An older `alive.auto` still counts.
  const auto: AliveAuto = isAuto(s.aliveAuto) ? s.aliveAuto : isAuto(a.auto) ? a.auto : DEFAULT_ALIVE.auto;
  return { auto, ...(typeof a.comfyUrl === 'string' && a.comfyUrl ? { comfyUrl: a.comfyUrl.slice(0, 300) } : {}), resolution: a.resolution === '480p' ? '480p' : '720p' };
}

// ------------------------------------------------------------------------------------------------
// the fixed motion prompts (design §1; no owner-typed prompts in 3.52)
// ------------------------------------------------------------------------------------------------

const MOOD_WORDS: Record<string, string> = { happy: 'happy and bright', caring: 'warm and caring', sleepy: 'sleepy and cozy', hurt: 'a little hurt and quiet', playful: 'playful and teasing' };
const IDLE = 'Subtle natural breathing, one gentle blink, a tiny sway of the head and shoulders, mouth closed, relaxed.';
export const MOTION = {
  idle: IDLE,
  listen: 'Attentive listening: a small nod, the eyebrows lift slightly, eyes on the viewer, mouth closed.',
  greet: 'A warm smile and a small friendly wave of one hand, then back to the exact starting pose.',
  laugh: 'A short, soft laugh, the eyes squint a little, then back to the exact starting pose.',
  ...(Object.fromEntries(Object.entries(MOOD_WORDS).map(([m, w]) => [`idle-${m}`, `${IDLE} In a ${w} mood, as in the picture.`])) as Record<`idle-${string}`, string>),
} as Record<ClipId, string>;
/** Video wording of the look's KEEP sentence (src/look.ts), the seamless-loop rule and "an adult". */
const VIDEO_KEEP = `${KEEP.replace('Edit this exact picture. Keep everything identical', 'Keep everything else identical')} The first and the last frame are exactly this picture, so it loops seamlessly. The camera stays completely still. The person is an adult.`;
export const motionPrompt = (id: ClipId): string => `${MOTION[id]} ${VIDEO_KEEP}`;
export const NEGATIVE = 'camera movement, zoom, pan, cut, scene change, text, watermark, subtitles, extra people, extra fingers, deformed face, changing clothes, changing background, blurry, low quality';

// ------------------------------------------------------------------------------------------------
// the job
// ------------------------------------------------------------------------------------------------

export type EngineChoice = 'auto' | 'comfyui' | 'xai' | 'none';
export const ENGINE_CHOICES: readonly EngineChoice[] = ['auto', 'comfyui', 'xai', 'none'];
export type JobState = 'running' | 'paused' | 'waiting-pc' | 'done' | 'failed' | 'cancelled' | 'stopped';
export type ItemState = 'todo' | 'running' | 'done' | 'failed' | 'skipped';

export interface AliveItem {
  id: 'frames' | ClipId;
  state: ItemState;
  engine?: 'comfyui' | 'xai';
  model?: string;
  /** xAI's request id (saved before polling: a restart re-polls it, never asks again). */
  requestId?: string;
  /** ComfyUI's prompt id. */
  promptId?: string;
  /** When a paid request was sent (with no requestId yet: it is never sent again). */
  sentAt?: string;
  usd?: number;
  /** ComfyUI: times queued (ComfyUI may forget a prompt when it restarts). */
  tries?: number;
  error?: string;
  doneAt?: string;
}

export interface AliveJob {
  v: 1;
  lookFp: string;
  engine: EngineChoice;
  /** The engine actually used for the loops. */
  use: 'comfyui' | 'xai' | 'none';
  moods: boolean;
  auto: boolean;
  state: JobState;
  /** Why it is paused, waiting, failed or stopped (English; `reasonKey` + `params` to translate). */
  reason?: string;
  reasonKey?: string;
  params?: Record<string, string>;
  /** The xAI model (lite, or 1.5 once lite refused a last frame). */
  xaiModel?: string;
  /** The model refused last_frame: clips are made without it (the app crossfades the seam). */
  xaiNoLast?: boolean;
  createdAt: string;
  updatedAt: string;
  items: AliveItem[];
}

export const MSG = {
  lookChanged: en('Her look changed, so the videos for the old look stopped. The one being made was kept with that look.'),
  waitingPc: en('Waiting for your PC: ComfyUI is busy or its graphics memory is in use.'),
  unreachable: en("Your PC didn't answer: is it on, with ComfyUI running?"),
  neverTwice: en("Sara stopped while this video was being asked for, so it isn't asked for again (it is never paid twice). Start again to make it."),
  noPortrait: en('This mood has no picture yet, so it has no video.'),
  tooLong: en('This video took too long; nothing more is waited for.'),
  busyLook: en('A look is being made: try again when it is done.'),
  defaultLook: en('This is the default look: make a custom look first.'),
  adultOff: en('This look is adults-only: its videos need Adult mode (in a web browser).'),
  adultLook: en('The look must be an adult.'),
  confirm: en('This look was made from an uploaded photo. Confirm it shows an adult who agreed to be animated, or an original character.'),
  oneJob: en('Her videos are already being made: pause, resume or cancel that first.'),
  nothing: en('Nothing to make: her look already has every picture and video.'),
  pcSetup: en('Your PC can make her videos once this is fixed: {why}'),
  demo: en('Not on the demo server.'),
  badField: en('Unknown field {key}.'),
  badEngine: en('Pick My PC, Grok Imagine video or Skip videos.'),
  filtered: FILTERED_MESSAGE as string,
  noKey: NO_KEY_MESSAGE as string,
  xaiOff: en('Grok Imagine video is not used for adults-only looks: pick My PC.'),
  /** T212: no GPU host connected (or it reports only a CPU): the job waits for one. */
  gpuConnect: en('Connect a GPU first: Settings → Models & usage → GPU (remote ComfyUI).'),
  gpuStopped: en('The GPU queue stopped this video (cancelled there, or past its time limit).'),
};

export class AliveError extends Error {
  readonly status: number;
  readonly extra?: Record<string, unknown>;
  constructor(status: number, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.name = 'AliveError';
    this.status = status;
    if (extra) this.extra = extra;
  }
}

/** What the job may use of the look builder (src/look.ts LookBuilder fits). */
export interface AliveLookPort {
  readonly dir: string;
  readonly savedDir: string;
  readonly custom: boolean;
  readonly status: { state: string };
  missingFrames(): string[];
  noFramesEngine(): string | undefined;
  complete(): Promise<void>;
  /** C15: her look's pictures are on a paid engine (OpenAI): never made by an automatic start. */
  paidEdits?(): boolean;
  currentMeta(): LookMeta;
  keepInCloset?(now?: Date): void;
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface AliveIntervals {
  xaiPollMs: number;
  comfyPollMs: number;
  gpuRecheckMs: number;
  gpuMaxWaitMs: number;
  /** Longest a single clip is waited for. */
  clipMaxMs: number;
  /** After a look event, how long to wait before an automatic start (looks often change twice in a row). */
  autoDelayMs: number;
}
export const DEFAULT_INTERVALS: AliveIntervals = { xaiPollMs: 4_000, comfyPollMs: 5_000, gpuRecheckMs: 30_000, gpuMaxWaitMs: 2 * 3600_000, clipMaxMs: 30 * 60_000, autoDelayMs: 3_000 };

export interface AliveSpend {
  /** Dollars this clip costs (the owner's own price wins). */
  price(builtInUsd: number): number;
  /** A stop when this would pass a limit. */
  check(usd: number): SpendStop | undefined;
  record(usd: number): void;
}

export interface AliveDeps {
  look: AliveLookPort;
  publish?: (ev: HubEvent) => void;
  now?: () => Date;
  /** Waits (aborted by pause/cancel). Tests pass one that moves a fake clock. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  xai: XaiVideoDeps;
  comfy: { base: () => string; fetch?: FetchLike; template?: () => ComfyWorkflow };
  spend: AliveSpend;
  adultOk: () => boolean;
  resolution?: () => VideoResolution;
  /** After a clip is saved: P2's FFmpeg pass (faststart, small copy, poster); default postProcessLoop. */
  postProcess?: (lookDir: string, id: ClipId) => Promise<unknown>;
  intervals?: Partial<AliveIntervals>;
  random?: () => number;
  /**
   * T212: the GPU host check and the GPU queue (src/gpu-queue.ts gpuGate): ComfyUI clips run only on a
   * connected GPU host, one GPU job at a time. aliveFor passes the real one (unless a test swapped `comfy`).
   */
  gpu?: GpuGate;
}

export interface StartOptions {
  engine?: EngineChoice;
  moods?: boolean;
  /** The one-time OK for an uploaded-photo look. */
  confirm?: boolean;
  /** Started on its own after a look change (ComfyUI only). */
  auto?: boolean;
  /** Auto "always": start even while the PC is off (the job waits for it). */
  waitForPc?: boolean;
}
const START_KEYS = new Set(['engine', 'moods', 'confirm', 'auto', 'waitForPc']);

const abortable = (ms: number, signal: AbortSignal) =>
  new Promise<void>((res) => {
    if (signal.aborted) return res();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      res();
    }
    signal.addEventListener('abort', done, { once: true });
  });

/** The look's fingerprint (P2's aliveFingerprint; undefined when there is no portrait). */
const lookFingerprint = (dir: string): string | undefined => aliveFingerprint(dir) || undefined;

/** The loops valid for this look now (the manifest is for this portrait and the file is there). */
export function liveLoops(lookDir: string): Partial<Record<ClipId, { src: string }>> {
  const fp = lookFingerprint(lookDir);
  const m = readAliveManifest(lookDir);
  if (!fp || !m || m.lookFp !== fp) return {};
  const out: Partial<Record<ClipId, { src: string }>> = {};
  for (const [id, l] of Object.entries(m.loops ?? {})) if (isClipId(id) && l && existsSync(join(lookDir, 'alive', l.src ?? `${id}.mp4`))) out[id] = { src: `alive/${l.src ?? `${id}.mp4`}` };
  return out;
}

/** The picture a clip starts and ends on (inside the look folder). */
export const sourceOf = (id: ClipId): string => (id.startsWith('idle-') ? `sara/portrait-${id.slice(5)}.jpg` : 'sara-portrait.jpg');

/** Uploaded-photo looks (and looks made before 3.52 that never said their style) ask once before animating. */
export function needsAnimateOk(meta: LookMeta): boolean {
  return (meta.source === 'upload' || !meta.style) && !meta.animateOk;
}

/** The look's words never describe a minor (checked before any engine call). */
export function lookWordsOk(meta: LookMeta): boolean {
  const words = [meta.wear, meta.place].filter((x): x is string => typeof x === 'string').join(' ');
  return !(words && (ADULT_ONLY.test(words) || CHILD_WORDS.test(words) || detectMinorSexualContent(words)));
}

function inside(dir: string, rel: string): string {
  const base = resolve(dir);
  const f = resolve(base, rel);
  if (!f.startsWith(base + sep)) throw new Error('Path outside the look folder.');
  return f;
}

export interface AliveView {
  job: (Omit<AliveJob, 'items'> & { items: (Omit<AliveItem, 'requestId' | 'promptId'> & { asked?: boolean })[] }) | null;
  custom: boolean;
  adult: boolean;
  needsConfirm: boolean;
  loops: ClipId[];
  missing: { base: ClipId[]; moods: ClipId[] };
  stills: { count: number; of: number };
  frames: { have: number; of: number };
  estimate: Record<'base' | 'withMoods', Record<AliveEngine, ReturnType<typeof estimateAlive>>>;
}

/** What the Look page offers (message: English, `params` filled in by the page's translation). */
export interface AliveEngines {
  comfyui: { ok: boolean; reachable: boolean; message?: string; params?: Record<string, string> };
  xai: { ok: boolean; message?: string };
}

export class AliveRunner {
  readonly #d: AliveDeps;
  readonly #iv: AliveIntervals;
  #job: AliveJob | undefined;
  #loop: Promise<void> | undefined;
  #abort: AbortController | undefined;
  #want: 'pause' | 'cancel' | 'halt' | undefined;
  #comfyUsed = false;
  /** This batch's workflow with its model names as ComfyUI lists them (set by the batch's first pre-flight). */
  #comfyWf: ComfyWorkflow | undefined;

  constructor(d: AliveDeps) {
    this.#d = d;
    this.#iv = { ...DEFAULT_INTERVALS, ...d.intervals };
  }

  #now = () => (this.#d.now?.() ?? new Date());
  #sleep(ms: number): Promise<void> {
    const signal = this.#abort?.signal ?? new AbortController().signal;
    return (this.#d.sleep ?? abortable)(ms, signal);
  }

  /** The job of the current look (in memory, else its saved job.json). */
  get job(): AliveJob | undefined {
    if (this.#job && (this.#loop || this.#job.lookFp === lookFingerprint(this.#d.look.dir))) return this.#job;
    try {
      const j = JSON.parse(readFileSync(join(this.#d.look.dir, ALIVE_DIR, 'job.json'), 'utf8')) as AliveJob;
      return j?.v === 1 && Array.isArray(j.items) ? j : undefined;
    } catch {
      return undefined;
    }
  }

  get busy(): boolean {
    return Boolean(this.#loop);
  }

  /** Resolves when the background loop is idle (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.#loop) await this.#loop;
  }

  // ---------- what the look has ----------

  #folderFor(fp: string): string | undefined {
    if (lookFingerprint(this.#d.look.dir) === fp) return this.#d.look.dir;
    const saved = this.#d.look.savedDir;
    if (!existsSync(saved)) return undefined;
    for (const id of readdirSync(saved)) {
      const dir = join(saved, id);
      if (lookFingerprint(dir) === fp) return dir;
    }
    return undefined;
  }

  #facts(dir: string) {
    const meta = this.#meta(dir);
    const stillPaths = LOOK_PATHS.filter((r) => !r.startsWith('sara/frames/'));
    const framePaths = LOOK_PATHS.filter((r) => r.startsWith('sara/frames/'));
    return {
      ...(meta.style ? { style: meta.style } : {}),
      adult: meta.adult === true,
      stills: { count: stillPaths.filter((r) => existsSync(join(dir, r))).length },
      frames: { have: framePaths.filter((r) => existsSync(join(dir, r))).length, of: framePaths.length },
      stillsOf: stillPaths.length,
    };
  }

  #meta(dir: string): LookMeta {
    try {
      return JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) as LookMeta;
    } catch {
      return {};
    }
  }

  /** The clips this look doesn't have yet. */
  missingClips(moods: boolean): ClipId[] {
    const have = liveLoops(this.#d.look.dir);
    return (moods ? ALL_CLIPS : BASE_CLIPS).filter((id) => !have[id]);
  }

  async view(): Promise<AliveView> {
    const look = this.#d.look;
    const meta = look.custom ? look.currentMeta() : {};
    const f = look.custom ? this.#facts(look.dir) : { stills: { count: 0 }, frames: { have: 0, of: 30 }, stillsOf: 7, adult: false };
    const have = look.custom ? liveLoops(look.dir) : {};
    const base = BASE_CLIPS.filter((id) => !have[id]);
    const moods = MOOD_CLIPS.filter((id) => !have[id]);
    const res = this.#d.resolution?.() ?? '720p';
    const price = this.#d.spend.price(0);
    const prices = { resolution: res, ...(price > 0 ? { herVideo: price } : {}) };
    const est = (clips: ClipId[]) => ({ comfyui: estimateAlive({ clips }, 'comfyui'), 'xai-lite': estimateAlive({ clips }, 'xai-lite', prices), 'xai-1.5': estimateAlive({ clips }, 'xai-1.5', prices) });
    const j = this.job;
    const pub = j && j.lookFp === lookFingerprint(look.dir) ? { ...j, items: j.items.map(({ requestId, promptId, ...it }) => ({ ...it, ...(requestId || promptId ? { asked: true } : {}) })) } : null;
    return { job: pub, custom: look.custom, adult: meta.adult === true, needsConfirm: look.custom && needsAnimateOk(meta), loops: Object.keys(have).filter(isClipId), missing: { base, moods }, stills: { count: f.stills.count, of: f.stillsOf }, frames: f.frames, estimate: { base: est(base), withMoods: est([...base, ...moods]) } };
  }

  // ---------- which engines can make her videos now (the Look page) ----------

  #engines: { at: number; v: AliveEngines } | undefined;

  /**
   * My PC: ComfyUI answers and its pre-flight passes (nodes and models), else the plain reason. Grok
   * Imagine video: an xAI key and not an adults-only look. Kept 20 s (the page asks on open and after a
   * start), so ComfyUI is not asked for its node list on every progress step.
   */
  async engines(fresh = false): Promise<AliveEngines> {
    const now = this.#now().getTime();
    if (!fresh && this.#engines && now - this.#engines.at < 20_000) return this.#engines.v;
    const adult = this.#d.look.custom && this.#d.look.currentMeta().adult === true;
    let comfyui: AliveEngines['comfyui'];
    const gpu = await this.#d.gpu?.ready('video');
    if (gpu && !gpu.ok) comfyui = { ok: false, reachable: false, message: MSG.gpuConnect };
    else try {
      const pre = await comfyPreflight(this.#comfyDeps(), this.#template());
      comfyui = pre.ok ? { ok: true, reachable: true } : { ok: false, reachable: pre.reachable, message: pre.reachable ? MSG.pcSetup : MSG.unreachable, ...(pre.reachable ? { params: { why: pre.message ?? '' } } : {}) };
    } catch (err) {
      // A bad ComfyUI address (cleanBase) is a setup problem, said plainly.
      comfyui = { ok: false, reachable: false, message: MSG.pcSetup, params: { why: (err as Error).message.slice(0, 300) } };
    }
    const key = Boolean(await this.#d.xai.key().catch(() => undefined));
    const xai: AliveEngines['xai'] = adult ? { ok: false, message: MSG.xaiOff } : key ? { ok: true } : { ok: false, message: MSG.noKey };
    const v = { comfyui, xai };
    this.#engines = { at: now, v };
    return v;
  }

  // ---------- start / pause / resume / cancel ----------

  /** Starts making what the look is missing. Throws AliveError with an HTTP status and plain words. */
  async start(o: StartOptions = {}): Promise<AliveJob> {
    for (const k of Object.keys(o)) if (!START_KEYS.has(k)) throw new AliveError(400, MSG.badField, { params: { key: k.slice(0, 40) } });
    const engine: EngineChoice = o.engine ?? 'auto';
    if (!ENGINE_CHOICES.includes(engine)) throw new AliveError(400, MSG.badEngine);
    if (o.auto && engine !== 'comfyui') throw new AliveError(400, MSG.badEngine);
    const look = this.#d.look;
    if (!look.custom) throw new AliveError(400, MSG.defaultLook);
    if (look.status.state === 'drafting' || look.status.state === 'building') throw new AliveError(409, MSG.busyLook);
    const fp = lookFingerprint(look.dir)!;
    const cur = this.job;
    if (this.#loop || (cur && cur.lookFp === fp && ['running', 'paused', 'waiting-pc'].includes(cur.state))) throw new AliveError(409, MSG.oneJob);
    const meta = look.currentMeta();
    if (!lookWordsOk(meta)) throw new AliveError(400, MSG.adultLook);
    if (meta.adult && !this.#d.adultOk()) throw new AliveError(403, MSG.adultOff);
    if (needsAnimateOk(meta)) {
      if (o.confirm !== true || o.auto) throw new AliveError(400, MSG.confirm, { needsConfirm: true });
      this.#writeAnimateOk(fp);
    }
    const moods = o.moods === true;
    const items: AliveItem[] = [];
    if (look.missingFrames().length && !look.noFramesEngine() && !(o.auto && look.paidEdits?.())) items.push({ id: 'frames', state: 'todo' });
    let use: AliveJob['use'] = 'none';
    let state: JobState = 'running';
    let reason: string | undefined;
    if (engine !== 'none') {
      const clips = this.missingClips(moods);
      if (clips.length) {
        use = await this.#pickEngine(engine, meta.adult === true, o.waitForPc === true);
        if (use === 'comfyui' && this.#pending) ({ state, reason } = this.#pending);
        this.#pending = undefined;
        items.push(...clips.map((id): AliveItem => ({ id, state: 'todo', engine: use as 'comfyui' | 'xai' })));
      }
    }
    if (!items.length) throw new AliveError(400, MSG.nothing);
    const at = this.#now().toISOString();
    const job: AliveJob = { v: 1, lookFp: fp, engine, use, moods, auto: o.auto === true, state, ...(reason ? { reason } : {}), createdAt: at, updatedAt: at, items };
    this.#job = job;
    this.#save();
    this.#progress('start');
    if (state === 'running') this.#go();
    return job;
  }

  #pending: { state: JobState; reason: string } | undefined;

  async #pickEngine(engine: EngineChoice, adult: boolean, waitForPc: boolean): Promise<'comfyui' | 'xai'> {
    if (engine === 'xai') {
      if (adult) throw new AliveError(400, MSG.xaiOff);
      if (!(await this.#d.xai.key())) throw new AliveError(400, MSG.noKey);
      return 'xai';
    }
    // T212: no GPU host: like a PC that is off (wait for one, Grok Imagine on Automatic, else say so).
    const gpu = await this.#d.gpu?.ready('video');
    if (gpu && !gpu.ok) {
      if (engine === 'comfyui' && waitForPc) {
        this.#pending = { state: 'waiting-pc', reason: MSG.gpuConnect };
        return 'comfyui';
      }
      if (engine === 'auto' && !adult && (await this.#d.xai.key())) return 'xai';
      throw new AliveError(409, MSG.gpuConnect);
    }
    const pre = await comfyPreflight(this.#comfyDeps(), this.#template()).catch((e: Error) => ({ ok: false, reachable: false, message: e.message, missingNodes: [], missingModels: [] }));
    if (pre.ok) return 'comfyui';
    if (pre.reachable) {
      if (engine === 'auto' && !adult && (await this.#d.xai.key())) return 'xai';
      throw new AliveError(400, MSG.pcSetup, { params: { why: pre.message ?? '' } });
    }
    if (engine === 'comfyui' && waitForPc) {
      this.#pending = { state: 'waiting-pc', reason: MSG.unreachable };
      return 'comfyui';
    }
    if (engine === 'auto' && !adult && (await this.#d.xai.key())) return 'xai';
    throw new AliveError(409, MSG.unreachable);
  }

  pause(): AliveJob | undefined {
    const j = this.job;
    if (!j || !['running', 'waiting-pc'].includes(j.state)) return j;
    this.#job = j;
    this.#set('paused');
    if (this.#loop) {
      this.#want = 'pause';
      this.#abort?.abort();
    }
    return j;
  }

  resume(): AliveJob | undefined {
    const j = this.job;
    if (!j || !['paused', 'waiting-pc'].includes(j.state) || this.#loop) return j;
    if (j.lookFp !== lookFingerprint(this.#d.look.dir)) return j;
    this.#job = j;
    this.#set('running');
    this.#go();
    return j;
  }

  cancel(): AliveJob | undefined {
    const j = this.job;
    if (!j || !['running', 'paused', 'waiting-pc'].includes(j.state)) return j;
    this.#job = j;
    this.#set('cancelled');
    if (this.#loop) {
      this.#want = 'cancel';
      this.#abort?.abort();
    }
    return j;
  }

  /** Server shutdown: stops waiting without changing the job (it resumes after the restart). */
  stop(): void {
    if (!this.#loop) return;
    this.#want = 'halt';
    this.#abort?.abort();
  }

  /** After a restart: a job that was running for the current look carries on (re-polling, never re-paying). */
  resumeAfterRestart(): boolean {
    const j = this.job;
    if (!j || j.state !== 'running' || this.#loop) return false;
    if (j.lookFp !== lookFingerprint(this.#d.look.dir)) return false;
    this.#job = j;
    this.#go();
    return true;
  }

  // ---------- the loop ----------

  #go(): void {
    this.#want = undefined;
    this.#abort = new AbortController();
    this.#loop = this.#run()
      .catch((err: Error) => {
        if (this.#job && this.#job.state === 'running') this.#set('failed', err.message.slice(0, 300));
      })
      .finally(() => {
        this.#loop = undefined;
        this.#abort = undefined;
      });
  }

  async #run(): Promise<void> {
    const job = this.#job!;
    this.#comfyUsed = false;
    this.#comfyWf = undefined;
    for (;;) {
      if (this.#want || job.state !== 'running') return;
      const changed = lookFingerprint(this.#d.look.dir) !== job.lookFp;
      if (changed) {
        this.#set('stopped', MSG.lookChanged);
        await this.#afterBatch();
        return;
      }
      const item = job.items.find((x) => x.state === 'running') ?? job.items.find((x) => x.state === 'todo');
      if (!item) {
        const failed = job.items.filter((x) => x.state === 'failed');
        // Nothing made at all: the job failed, with the first reason.
        if (failed.length && !job.items.some((x) => x.state === 'done')) this.#set('failed', failed[0].error);
        else this.#set('done');
        await this.#afterBatch();
        try {
          this.#d.look.keepInCloset?.(this.#now());
        } catch {
          /* a full closet: the loops are in the look itself */
        }
        return;
      }
      const r = item.id === 'frames' ? await this.#frames(item) : await this.#clip(item as AliveItem & { id: ClipId });
      if (r === 'halt') {
        // Models are unloaded when the batch ends here, never while his own work waits (or at shutdown).
        if (this.#want !== 'halt' && (job.state as JobState) !== 'waiting-pc') await this.#afterBatch();
        return;
      }
    }
  }

  async #afterBatch(): Promise<void> {
    if (!this.#comfyUsed) return;
    this.#comfyUsed = false;
    await comfyFree(this.#comfyDeps());
  }

  async #frames(item: AliveItem): Promise<'next' | 'halt'> {
    const look = this.#d.look;
    this.#item(item, 'running');
    if (look.status.state === 'drafting' || look.status.state === 'building') {
      this.#item(item, 'failed', MSG.busyLook);
      return 'next';
    }
    try {
      await look.complete();
      this.#item(item, 'done');
      this.#d.publish?.({ type: 'look', asset: 'frames' });
    } catch (err) {
      this.#item(item, 'failed', (err as Error).message.slice(0, 300));
    }
    return 'next';
  }

  async #clip(item: AliveItem & { id: ClipId }): Promise<'next' | 'halt'> {
    const job = this.#job!;
    const dir = this.#folderFor(job.lookFp);
    if (!dir) {
      this.#set('stopped', MSG.lookChanged);
      return 'halt';
    }
    const src = join(dir, sourceOf(item.id));
    if (!existsSync(src)) {
      this.#item(item, 'skipped', MSG.noPortrait);
      return 'next';
    }
    // The look's words are checked again before every engine call.
    if (!lookWordsOk(this.#meta(dir))) {
      this.#item(item, 'failed', MSG.adultLook);
      return 'next';
    }
    if (this.#meta(dir).adult && !this.#d.adultOk()) {
      this.#set('paused', MSG.adultOff);
      return 'halt';
    }
    const got = item.engine === 'comfyui' ? await this.#comfyClip(item, src) : await this.#xaiClip(item, src);
    if (got === 'halt' || got === 'next') return got;
    // Into the folder of the look it was made for (the closet copy if the look changed meanwhile).
    const target = this.#folderFor(job.lookFp);
    if (!target) {
      this.#item(item, 'failed', MSG.lookChanged);
      return 'next';
    }
    mkdirSync(join(target, ALIVE_DIR), { recursive: true, mode: 0o700 });
    const file = inside(target, clipFile(item.id));
    const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
    writeFileSync(tmp, got.bytes, { mode: 0o600 });
    renameSync(tmp, file);
    const written = writeAliveLoop(target, item.id, { w: got.size, h: got.size, fps: got.fps, dur: got.dur, engine: got.engine, usd: item.usd ?? 0 }, { lookFp: job.lookFp, now: this.#now() });
    if (!written) {
      this.#item(item, 'failed', MSG.lookChanged);
      return 'next';
    }
    try {
      await (this.#d.postProcess ?? ((dir: string, id: ClipId) => postProcessLoop(dir, id)))(target, item.id);
    } catch {
      /* the plain mp4 is enough */
    }
    this.#item(item, 'done');
    if (target === this.#d.look.dir) {
      // The closet copy gets it too, so switching looks mid-job never loses a finished clip.
      try {
        this.#d.look.keepInCloset?.(this.#now());
      } catch {
        /* a full closet */
      }
      this.#d.publish?.({ type: 'look', asset: item.id });
    }
    return 'next';
  }

  // ---------- xAI ----------

  async #xaiClip(item: AliveItem & { id: ClipId }, src: string): Promise<{ bytes: Buffer; size: number; fps: number; dur: number; engine: string } | 'next' | 'halt'> {
    const job = this.#job!;
    const seconds = CLIP_SECONDS[item.id];
    const res = this.#d.resolution?.() ?? '720p';
    const signal = this.#abort!.signal;
    if (!item.requestId) {
      if (item.sentAt) {
        this.#item(item, 'failed', MSG.neverTwice);
        return 'next';
      }
      const img = readFileSync(src);
      let model = job.xaiModel ?? XAI_LITE;
      for (;;) {
        const usd = this.#d.spend.price(xaiClipUsd(model, seconds, res));
        const stop = this.#d.spend.check(usd);
        if (stop) {
          this.#set('paused', stop.message, stop.params);
          return 'halt';
        }
        item.sentAt = this.#now().toISOString();
        item.model = model;
        this.#item(item, 'running');
        try {
          item.requestId = await xaiCreate(this.#d.xai, { model, prompt: motionPrompt(item.id), first: img, ...(job.xaiNoLast ? {} : { last: img }), seconds, resolution: res }, signal);
          item.usd = usd;
          // Money is committed once xAI took the request: on the ledger now, so the limit holds.
          this.#d.spend.record(usd);
          this.#item(item, 'running');
          break;
        } catch (err) {
          if (signal.aborted) {
            // Maybe sent: kept as sent, so it is never asked for (and paid) twice.
            this.#save();
            return 'halt';
          }
          delete item.sentAt;
          // Owner, 2026-11-28: never a pricier model by itself. Lite refusing last_frame makes the clip on
          // lite without it (first frame still pinned; the app's crossfade hides the seam).
          if (err instanceof XaiVideoError && err.code === 'last-frame' && !job.xaiNoLast) {
            job.xaiNoLast = true;
            continue;
          }
          this.#item(item, 'failed', err instanceof XaiVideoError && err.code === 'filtered' ? MSG.filtered : (err as Error).message.slice(0, 300));
          return 'next';
        }
      }
    }
    const started = this.#now().getTime();
    for (;;) {
      if (this.#want) return 'halt';
      let p;
      try {
        p = await xaiPoll(this.#d.xai, item.requestId!, signal);
      } catch (err) {
        if (this.#want) return 'halt';
        // A network blip: try again on the next poll (the request id is kept).
        p = { state: 'pending' as const, err };
      }
      if (p.state === 'failed') {
        this.#item(item, 'failed', p.code === 'filtered' ? MSG.filtered : p.reason);
        return 'next';
      }
      if (p.state === 'done') {
        try {
          const bytes = await xaiDownload(this.#d.xai, p.url, signal);
          return { bytes, size: res === '480p' ? 480 : 720, fps: 24, dur: p.duration ?? seconds, engine: item.model ?? XAI_LITE };
        } catch (err) {
          if (this.#want) return 'halt';
          this.#item(item, 'failed', (err as Error).message.slice(0, 300));
          return 'next';
        }
      }
      if (this.#now().getTime() - started > this.#iv.clipMaxMs) {
        this.#item(item, 'failed', MSG.tooLong);
        return 'next';
      }
      await this.#sleep(this.#iv.xaiPollMs);
    }
  }

  // ---------- ComfyUI ----------

  #comfyDeps() {
    return { base: this.#d.comfy.base(), ...(this.#d.comfy.fetch ? { fetch: this.#d.comfy.fetch } : {}) };
  }
  #template(): ComfyWorkflow {
    return this.#d.comfy.template?.() ?? loadAliveTemplate();
  }

  /** The PC is off or busy for too long: the job waits for it (resumed from the Look page). */
  #waitPc(reason: string = MSG.unreachable): 'halt' {
    this.#set('waiting-pc', reason);
    return 'halt';
  }

  async #comfyClip(item: AliveItem & { id: ClipId }, src: string): Promise<{ bytes: Buffer; size: number; fps: number; dur: number; engine: string } | 'next' | 'halt'> {
    const d = this.#comfyDeps();
    const own = this.#abort!.signal;
    const seconds = CLIP_SECONDS[item.id];
    const size = 640;
    let slot: GpuSlot | undefined;
    let signal = own;
    try {
      // T212: only on a connected GPU host, and in its turn in the GPU queue (this job waits for the
      // owner's own work itself below, so the queue's busy check is skipped).
      if (this.#d.gpu) {
        const g = await this.#d.gpu.ready('video');
        if (!g.ok) return this.#waitPc(MSG.gpuConnect);
        try {
          slot = await this.#d.gpu.acquire({ kind: 'video', label: `Her alive look: ${item.id}`, source: 'alive', busyCheck: false, signal: own });
        } catch (err) {
          if (this.#want) return 'halt';
          this.#set('paused', (err as Error).message.slice(0, 300));
          return 'halt';
        }
        signal = AbortSignal.any([own, slot.signal]);
      }
      if (!this.#comfyUsed) {
        const pre = await comfyPreflight(d, this.#template());
        if (!pre.reachable) return this.#waitPc();
        if (!pre.ok) {
          this.#set('failed', MSG.pcSetup, { why: pre.message ?? '' });
          return 'halt';
        }
        this.#comfyUsed = true;
        this.#comfyWf = pre.workflow;
      }
      // A prompt from before a restart: still there? (free to queue again when ComfyUI forgot it)
      if (item.promptId) {
        const h = await comfyHistory(d, item.promptId, signal);
        if (h.state === 'unknown' && !(await comfyQueued(d, item.promptId))) delete item.promptId;
      }
      if (!item.promptId) {
        // His own work comes first: wait while ComfyUI is busy or the graphics memory is in use.
        const since = this.#now().getTime();
        for (;;) {
          if (this.#want) return 'halt';
          const b = await comfyBusy(d, MIN_FREE_VRAM_GB);
          if (!b.busy) break;
          if (this.#now().getTime() - since >= this.#iv.gpuMaxWaitMs) return this.#waitPc(MSG.waitingPc);
          await this.#sleep(this.#iv.gpuRecheckMs);
        }
        this.#item(item, 'running');
        const name = await comfyUpload(d, readFileSync(src), `${this.#job!.lookFp.slice(0, 12)}-${sourceOf(item.id).replace(/^.*\//, '')}`, signal);
        const wf = fillAliveWorkflow(this.#comfyWf ?? this.#template(), { first: name, last: name, prompt: motionPrompt(item.id), negative: NEGATIVE, seed: Math.floor((this.#d.random ?? Math.random)() * 2 ** 31), frames: wanFrames(seconds), size, prefix: `sara-alive/${item.id}` });
        item.promptId = await comfyQueue(d, wf, `sara-alive-${this.#job!.lookFp.slice(0, 8)}`, signal);
        slot?.setPromptId(item.promptId);
        item.tries = (item.tries ?? 0) + 1;
        this.#item(item, 'running');
      }
      const started = this.#now().getTime();
      let unknown = 0;
      if (item.promptId) slot?.setPromptId(item.promptId);
      for (;;) {
        if (this.#want) return 'halt';
        if (slot?.signal.aborted) {
          this.#item(item, 'failed', slot.timedOut ? MSG.tooLong : MSG.gpuStopped);
          return 'next';
        }
        const h = await comfyHistory(d, item.promptId!, signal);
        if (h.state === 'error') {
          this.#item(item, 'failed', `ComfyUI couldn't finish the video: ${h.reason}`.slice(0, 300));
          return 'next';
        }
        if (h.state === 'done') {
          const bytes = await comfyView(d, h.file, signal);
          return { bytes, size, fps: 16, dur: seconds, engine: 'comfyui' };
        }
        if (h.state === 'unknown' && !(await comfyQueued(d, item.promptId!))) {
          // Gone from the queue and not in the history (ComfyUI restarted): queue it again (free), twice at most.
          if (++unknown >= 2) {
            delete item.promptId;
            if ((item.tries ?? 1) >= 3) {
              this.#item(item, 'failed', MSG.tooLong);
              return 'next';
            }
            this.#save();
            return 'next';
          }
        } else unknown = 0;
        if (this.#now().getTime() - started > this.#iv.clipMaxMs) {
          this.#item(item, 'failed', MSG.tooLong);
          return 'next';
        }
        await this.#sleep(this.#iv.comfyPollMs);
      }
    } catch (err) {
      if (this.#want) return 'halt';
      if (slot?.signal.aborted || err instanceof GpuQueueError) {
        this.#item(item, 'failed', slot?.timedOut ? MSG.tooLong : MSG.gpuStopped);
        return 'next';
      }
      if (err instanceof ComfyVideoError && err.code === 'unreachable') {
        this.#save();
        return this.#waitPc();
      }
      if (err instanceof ComfyVideoError && err.code === 'setup') {
        this.#set('failed', MSG.pcSetup, { why: err.message });
        return 'halt';
      }
      this.#item(item, 'failed', (err as Error).message.slice(0, 300));
      return 'next';
    } finally {
      if (slot) this.#d.gpu?.release(slot.id, { ok: item.state !== 'failed' });
    }
  }

  // ---------- state ----------

  #set(state: JobState, reason?: string, params?: Record<string, string>): void {
    const j = this.#job!;
    j.state = state;
    delete j.reason;
    delete j.reasonKey;
    delete j.params;
    if (reason) {
      j.reason = params ? reason.replace(/\{(\w+)\}/g, (m, k: string) => params[k] ?? m) : reason;
      j.reasonKey = reason;
      if (params) j.params = params;
    }
    this.#save();
    this.#progress(state);
  }

  #item(item: AliveItem, state: ItemState, error?: string): void {
    item.state = state;
    if (error) item.error = error;
    else delete item.error;
    if (state === 'done' || state === 'failed' || state === 'skipped') item.doneAt = this.#now().toISOString();
    this.#save();
    this.#progress(item.id);
  }

  #save(): void {
    const j = this.#job;
    if (!j) return;
    j.updatedAt = this.#now().toISOString();
    const dir = this.#folderFor(j.lookFp);
    if (!dir) return;
    mkdirSync(join(dir, ALIVE_DIR), { recursive: true, mode: 0o700 });
    writeFileAtomic(join(dir, ALIVE_DIR, 'job.json'), JSON.stringify(j), 0o600);
  }

  #progress(item: string): void {
    const j = this.#job;
    if (!j) return;
    const done = j.items.filter((x) => x.state === 'done' || x.state === 'failed' || x.state === 'skipped').length;
    this.#d.publish?.({ type: 'look-progress', done, total: j.items.length, item, state: j.state });
  }

  #writeAnimateOk(fp: string): void {
    const at = this.#now().toISOString();
    for (const dir of [this.#d.look.dir, this.#closetDir(fp)]) {
      if (!dir) continue;
      const meta = { ...this.#meta(dir), animateOk: at };
      writeFileAtomic(join(dir, 'meta.json'), JSON.stringify(meta), 0o600);
    }
  }

  #closetDir(fp: string): string | undefined {
    const saved = this.#d.look.savedDir;
    if (!existsSync(saved)) return undefined;
    return readdirSync(saved)
      .map((id) => join(saved, id))
      .find((dir) => lookFingerprint(dir) === fp);
  }
}

// ------------------------------------------------------------------------------------------------
// the app's runner (one per companion), its deps, and the automatic start after a new look
// ------------------------------------------------------------------------------------------------

/** What the app needs to offer here (a slice of src/chat.ts AppContext). */
export interface AliveApp {
  look?: AliveLookPort;
  settings: { get(): Settings };
  vault: { get(name: string): string | undefined };
  subscriptions?: { grokAccessToken(): Promise<string | undefined> };
  usage?: import('./usage.ts').UsageStore;
  events?: { publish(ev: HubEvent): void; subscribe(fn: (ev: HubEvent) => void): () => void };
  now: () => Date;
  demo?: boolean;
  member?: unknown;
}

const runners = new WeakMap<object, AliveRunner>();
const overrides = new WeakMap<object, Partial<AliveDeps>>();

/** Tests (and the smoke script) swap engines, clock and spend before the first use. */
export function configureAlive(app: object, o: Partial<AliveDeps>): void {
  overrides.set(app, o);
  runners.delete(app);
}

/** The key her videos use: the same order as her pictures (src/photos.ts xaiImageKey). */
export function aliveKey(app: Pick<AliveApp, 'vault' | 'settings' | 'subscriptions'>): () => Promise<string | undefined> {
  return async () =>
    (await xaiImageKey({
      vault: app.vault as never,
      // src/chat.ts vaultKeyFor: provider keys live in the vault as provider:<id>.
      xaiProviderKey: () => {
        const p = app.settings.get().providers.find((x) => /api\.x\.ai/.test(x.baseUrl));
        return p ? app.vault.get(`provider:${p.id}`) : undefined;
      },
      grokToken: async () => app.subscriptions?.grokAccessToken().catch(() => undefined),
    }).catch(() => undefined)) || undefined;
}

export function aliveSpend(app: Pick<AliveApp, 'settings' | 'usage' | 'now'>): AliveSpend {
  return {
    price: (builtIn) => herVideoPrice(app.settings.get(), builtIn).usd ?? builtIn,
    check: (usd) => {
      const s = app.settings.get();
      return spendCheck(spendSettings(s), spentNow(app.usage, app.now(), s.timeZone, HER_VIDEO_TOOL), { usd, source: 'built-in' }, HER_VIDEO_TOOL, policy().get().pins.spendCap);
    },
    record: (usd) => void app.usage?.recordTool(HER_VIDEO_TOOL, usd),
  };
}

/** The companion's one runner (made on first use; undefined where there are no custom looks). */
export function aliveFor(app: AliveApp): AliveRunner | undefined {
  if (!app.look) return undefined;
  const have = runners.get(app);
  if (have) return have;
  const o = overrides.get(app) ?? {};
  const runner = new AliveRunner({
    look: app.look,
    publish: (ev) => app.events?.publish(ev),
    now: app.now,
    xai: { key: aliveKey(app) },
    comfy: { base: () => comfyBaseUrl(app.settings.get()) },
    // T212: the GPU host and queue (a test that swaps the ComfyUI engine brings its own gate, or none).
    ...(o.comfy || !hasStore(app.settings) ? {} : { gpu: gpuGate(app.settings) }),
    spend: aliveSpend(app),
    adultOk: () => adultModeOn(app.settings.get()),
    resolution: () => aliveSettings(app.settings.get()).resolution ?? '720p',
    ...o,
  });
  runners.set(app, runner);
  if (!app.demo && !app.member && app.events) {
    let timer: NodeJS.Timeout | undefined;
    app.events.subscribe((ev) => {
      if (ev.type !== 'look' || ev.asset) return;
      clearTimeout(timer);
      timer = setTimeout(() => void autoStart(app, runner).catch(() => undefined), o.intervals?.autoDelayMs ?? DEFAULT_INTERVALS.autoDelayMs);
      timer.unref?.();
    });
  }
  return runner;
}

const hasStore = (s: AliveApp['settings']): s is AliveApp['settings'] & { update(p: Partial<Settings>): Settings } => typeof (s as { update?: unknown }).update === 'function';

/** The runner if one was made (shutdown). */
export const aliveRunnerOf = (app: object): AliveRunner | undefined => runners.get(app);

/**
 * After a new look: on his PC only, never paid. "pc" starts only when ComfyUI answers now; "always" starts
 * and waits for the PC. Adults-only looks need Adult mode; uploaded-photo looks need the owner's OK first.
 */
export async function autoStart(app: AliveApp, runner: AliveRunner): Promise<AliveJob | undefined> {
  const s = app.settings.get();
  const a = aliveSettings(s);
  const look = app.look;
  if (a.auto === 'off' || !look?.custom || app.demo || app.member || runner.busy || !comfyConfigured(s)) return undefined;
  const j = runner.job;
  if (j && j.lookFp === lookFingerprint(look.dir) && ['running', 'paused', 'waiting-pc'].includes(j.state)) return undefined;
  const meta = look.currentMeta();
  if ((meta.adult && !adultModeOn(s)) || needsAnimateOk(meta) || !lookWordsOk(meta)) return undefined;
  if (!runner.missingClips(false).length) return undefined;
  try {
    return await runner.start({ engine: 'comfyui', moods: false, auto: true, waitForPc: a.auto === 'always' });
  } catch {
    return undefined;
  }
}

/** For the manifest reader of the routes: is the manifest of the current look valid? */
export function aliveManifestOf(lookDir: string) {
  const m = readAliveManifest(lookDir);
  return m && m.lookFp === lookFingerprint(lookDir) ? m : undefined;
}
