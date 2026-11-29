// F5 Easy start (docs/ROADMAP_AFTER_3.42.md, R2 on the public roadmap): from download to the first
// chat with no terminal. The first-run guide (web/setup-wizard.js, web/easy-start.js) asks this
// module what the computer is (system, memory, graphics card, free disk), which talking model fits
// it, and what would be downloaded and how big it is. Nothing is downloaded until the person presses
// the button (the route needs `confirm: true`); then one job, step by step:
//   download-ollama  the official installer from ollama.com (Windows .exe, Mac .zip), resumable
//   install-ollama   checked first (Windows: signed by Ollama Inc.; Mac: accepted by Gatekeeper)
//   start-ollama     opens the Ollama app and waits until it answers
//   embed            the memory-search model through Ollama's /api/pull (Ollama resumes it itself)
//   chat             the talking model sized for this computer
// The job is saved in <data>/easy-start.json, so a closed app or a cancel comes back as Continue,
// and a failure is one plain code (the web says it in plain words and offers a cloud model instead).
import { spawn } from 'node:child_process';
import { accessSync, closeSync, constants as fsc, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { homedir, platform as osPlatform } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { modelPlan, tiersFor, type ModelPath } from './first-ten.ts';
import { chatModels, detectHardware, detectOllama, PullProgress, type Graphics, type Hardware, type ModelTier, type OllamaStatus } from './local-models.ts';
import { EMBED_MODEL_NAME, isCloudModelName } from './model-names.ts';
import { isPrivateLocalError, netFetch } from './net-guard.ts';

const GB = 1024 ** 3;

/** The memory-search (embedding) model: small, and Meaning search turns itself on with it (src/meaning-auto.ts). */
export const EMBED_MODEL = { model: 'nomic-embed-text', sizeGb: 0.3 } as const;

/** Ollama's own downloads (ollama.com sends them on to its GitHub releases). Sizes are a fallback when the size can't be asked. */
export const OLLAMA_SOURCES: Readonly<Record<'win32' | 'darwin', { url: string; file: string; approxGb: number }>> = {
  win32: { url: 'https://ollama.com/download/OllamaSetup.exe', file: 'OllamaSetup.exe', approxGb: 2 },
  darwin: { url: 'https://ollama.com/download/Ollama-darwin.zip', file: 'Ollama-darwin.zip', approxGb: 0.25 },
};

/** True for an address Ollama's own download may come from (https; ollama.com or Ollama's GitHub releases). */
export function officialUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  const h = u.hostname.toLowerCase();
  if (h === 'ollama.com') return u.pathname.startsWith('/download/');
  if (h === 'github.com') return u.pathname.startsWith('/ollama/ollama/releases/');
  return h === 'release-assets.githubusercontent.com' || h === 'objects.githubusercontent.com';
}

export type StepId = 'download-ollama' | 'install-ollama' | 'start-ollama' | 'embed' | 'chat';
export const STEP_IDS: readonly StepId[] = ['download-ollama', 'install-ollama', 'start-ollama', 'embed', 'chat'];

/** Why it stopped, one code each; the web says it in plain words (web/easy-start-words.js). */
export type FailCode = 'offline' | 'disk' | 'source' | 'install' | 'start' | 'pull' | 'busy' | 'private' | 'interrupted' | 'unknown';
export const FAIL_CODES: readonly FailCode[] = ['offline', 'disk', 'source', 'install', 'start', 'pull', 'busy', 'private', 'interrupted', 'unknown'];

/** An error that already knows its plain code. */
export class EasyError extends Error {
  readonly code: FailCode;
  constructor(code: FailCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** The plain code for an error during a step. */
export function failureOf(err: unknown, step: StepId | null): FailCode {
  if (err instanceof EasyError) return err.code;
  if (isPrivateLocalError(err)) return 'private';
  const e = err as { code?: unknown; message?: unknown; cause?: { code?: unknown; message?: unknown } } | undefined;
  const code = String(e?.code ?? e?.cause?.code ?? '');
  const text = `${String(e?.message ?? '')} ${String(e?.cause?.message ?? '')}`;
  if (code === 'ENOSPC' || /no space left|not enough (disk )?space|disk (is )?full/i.test(text)) return 'disk';
  if (/^(ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET)$/.test(code) || /fetch failed|network|getaddrinfo|timed? ?out/i.test(text)) return 'offline';
  if (step === 'install-ollama') return 'install';
  if (step === 'start-ollama') return 'start';
  if (step === 'embed' || step === 'chat') return 'pull';
  return 'unknown';
}

// ---------------------------------------------------------------- what this computer is

export interface Machine {
  platform: string;
  arch: string;
  ramGb: number;
  cpu?: { name: string; cores: number };
  gpu?: Hardware['gpu'];
  /** T79: the graphics found, also when Ollama can't use them (the web says why in plain words). */
  graphics?: Graphics;
  appleSilicon?: boolean;
  /** Free space where Ollama keeps its models, in GB (null: could not be read). */
  diskFreeGb: number | null;
}

/** Free space on the drive that holds `path` (GB, one decimal), or null. */
export function diskFreeGb(path: string): number | null {
  try {
    const s = statfsSync(path);
    return Math.round(((Number(s.bavail) * Number(s.bsize)) / GB) * 10) / 10;
  } catch {
    return null;
  }
}

/** Where Ollama keeps models (its OLLAMA_MODELS, else the home folder). */
export const modelsDrive = (): string => {
  const env = process.env.OLLAMA_MODELS;
  return env && existsSync(env) ? env : homedir();
};

/** Where the Ollama app is once installed (Windows per user; Mac in Applications). */
export function ollamaAppPath(plat: string, env: NodeJS.ProcessEnv = process.env, home = homedir(), exists: (p: string) => boolean = existsSync): string | null {
  if (plat === 'win32') {
    const base = env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Programs', 'Ollama') : '';
    const app = base && join(base, 'ollama app.exe');
    return app && exists(app) ? app : null;
  }
  if (plat === 'darwin') {
    for (const p of ['/Applications/Ollama.app', posix.join(home, 'Applications', 'Ollama.app')]) if (exists(p)) return p;
  }
  return null;
}

// ---------------------------------------------------------------- the plan (no downloads)

export interface EasyPlan {
  /** The way recommended for this computer: a model of its own, or a free cloud model / a subscription. */
  way: 'local' | 'cloud';
  /** A model here is possible at all. */
  localOk: boolean;
  /** Why the cloud is recommended or local is not possible. */
  why: 'weak' | 'disk' | 'platform' | 'private' | null;
  ollama: { found: boolean; installed: boolean; canInstall: boolean; sizeGb: number; exact: boolean };
  chat: ModelTier & { here: boolean };
  embed: { model: string; sizeGb: number; here: boolean };
  /** The steps still to do, in order (nothing done yet). */
  steps: StepId[];
  /** GB to download for those steps. */
  totalGb: number;
  /** GB of disk the steps need (downloads, the installed program and some room). */
  needGb: number;
  diskFreeGb: number | null;
  /** The graphics card, processor or cloud way the size came from. */
  path: ModelPath;
  /** Other talking models that fit this computer, biggest first (the person may pick one). */
  smaller: ModelTier[];
}

export interface PlanInput {
  hw: Hardware;
  ollama: OllamaStatus;
  installed: boolean;
  diskFreeGb: number | null;
  /** Ollama's download size (asked from ollama.com), else the fallback. */
  ollamaSizeGb?: number;
  privateLocal?: boolean;
  /** A talking model the person picked from `smaller` (must be one of the table's). */
  chat?: string;
  /** T79: Getting started's model step picked "On the processor": size from the processor's table. */
  path?: 'gpu' | 'cpu';
}

/** Room left over on the disk after everything (GB). */
const ROOM_GB = 2;
/** An installed Ollama takes about this many times its download. */
const INSTALLED_FACTOR = 1.6;

const writable = (p: string): boolean => {
  try {
    accessSync(p, fsc.W_OK);
    return true;
  } catch {
    return false;
  }
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/** What to download for this computer, with sizes. Pure: it only says what the button would do. */
export function easyPlan(i: PlanInput): EasyPlan {
  const plat = i.hw.platform;
  const canInstall = plat === 'win32' || plat === 'darwin';
  const src = canInstall ? OLLAMA_SOURCES[plat as 'win32' | 'darwin'] : null;
  const ollamaGb = round1(i.ollamaSizeGb ?? src?.approxGb ?? 0);
  const mp = modelPlan(i.hw, i.ollama, { privateLocal: i.privateLocal });
  const localPath: ModelPath = mp.options.gpu && i.path !== 'cpu' ? 'gpu' : 'cpu';
  const table = tiersFor(localPath);
  const here = chatModels(i.ollama.models).map((m) => m.name);
  const has = (name: string) => here.includes(name) || here.includes(`${name}:latest`);
  const embedHere = i.ollama.models.some((m) => EMBED_MODEL_NAME.test(m.name) && !m.cloud);
  const ollamaSteps: StepId[] = i.ollama.found ? [] : i.installed ? ['start-ollama'] : canInstall ? ['download-ollama', 'install-ollama', 'start-ollama'] : [];
  const fixedGb = (ollamaSteps.includes('download-ollama') ? ollamaGb : 0) + (embedHere ? 0 : EMBED_MODEL.sizeGb);
  const fixedNeed = (ollamaSteps.includes('download-ollama') ? ollamaGb * (1 + INSTALLED_FACTOR) : 0) + (embedHere ? 0 : EMBED_MODEL.sizeGb);
  const fits = (t: ModelTier) => i.diskFreeGb === null || i.diskFreeGb >= fixedNeed + (has(t.model) ? 0 : t.sizeGb) + ROOM_GB;
  // The table's pick for this hardware, stepped down while it does not fit on the disk.
  const best = mp.options[localPath]?.model ?? table[0];
  const sizedIdx = table.indexOf(best);
  let idx = sizedIdx;
  while (idx > 0 && !fits(table[idx])) idx--;
  let chat = table[idx] ?? best;
  const picked = i.chat ? table.find((t) => t.model === i.chat && table.indexOf(t) <= sizedIdx) : undefined;
  if (picked && fits(picked)) chat = picked;
  const diskOk = fits(chat);
  const ollamaOk = i.ollama.found || i.installed || canInstall;
  const localOk = ollamaOk && diskOk && !(!i.ollama.found && i.privateLocal && !i.installed);
  const why: EasyPlan['why'] = !ollamaOk ? 'platform' : !diskOk ? 'disk' : !i.ollama.found && !i.installed && i.privateLocal ? 'private' : mp.path === 'cloud' ? 'weak' : null;
  const chatHere = has(chat.model);
  const steps: StepId[] = localOk ? [...ollamaSteps, ...(embedHere ? [] : (['embed'] as StepId[])), ...(chatHere ? [] : (['chat'] as StepId[]))] : [];
  const totalGb = round1(fixedGb + (chatHere ? 0 : chat.sizeGb));
  const needGb = round1(fixedNeed + (chatHere ? 0 : chat.sizeGb) + ROOM_GB);
  return {
    way: localOk && why === null ? 'local' : 'cloud',
    localOk,
    why,
    ollama: { found: i.ollama.found, installed: i.installed || i.ollama.found, canInstall, sizeGb: ollamaGb, exact: i.ollamaSizeGb !== undefined },
    chat: { ...chat, here: chatHere },
    embed: { model: EMBED_MODEL.model, sizeGb: EMBED_MODEL.sizeGb, here: embedHere },
    steps,
    totalGb,
    needGb,
    diskFreeGb: i.diskFreeGb,
    path: localPath,
    smaller: table.slice(0, sizedIdx + 1).filter((t) => t.model !== chat.model && fits(t)).reverse(),
  };
}

// ---------------------------------------------------------------- the seams (tests replace them)

export interface RunResult {
  code: number;
  out: string;
}

export interface EasyDeps {
  platform: string;
  env: NodeJS.ProcessEnv;
  home: string;
  /** Downloads (the installer) and the progress file go here. */
  fetch: typeof fetch;
  /** Ollama's own address (no /v1). */
  root: () => string;
  hardware: () => Promise<Hardware>;
  ollama: (root: string) => Promise<OllamaStatus>;
  disk: () => number | null;
  installedAt: () => string | null;
  /** Runs a program and waits (stdout + stderr in `out`). */
  run: (file: string, args: string[], o?: { env?: NodeJS.ProcessEnv; timeoutMs?: number }) => Promise<RunResult>;
  /** Starts a program and leaves it running. */
  launch: (file: string, args: string[]) => void;
  official: (url: string) => boolean;
  sleep: (ms: number) => Promise<void>;
  /** How long to wait for Ollama to answer after starting it. */
  startWaitMs: number;
  /** Another download is running (the Models page's). */
  busy: () => boolean;
}

const runProgram: EasyDeps['run'] = (file, args, o = {}) =>
  new Promise((resolve) => {
    let out = '';
    let p: ReturnType<typeof spawn>;
    try {
      p = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: o.env ?? process.env });
    } catch (err) {
      return resolve({ code: -1, out: (err as Error).message });
    }
    const take = (d: Buffer) => (out = (out + d.toString('utf8')).slice(-4000));
    p.stdout?.on('data', take);
    p.stderr?.on('data', take);
    const timer = setTimeout(() => p.kill(), o.timeoutMs ?? 15 * 60_000);
    p.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: -1, out: `${out}\n${err.message}` });
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, out });
    });
  });

const launchProgram: EasyDeps['launch'] = (file, args) => {
  const p = spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: true });
  p.on('error', () => undefined);
  p.unref();
};

export function defaultDeps(o: { root: () => string; busy?: () => boolean }): EasyDeps {
  const plat = osPlatform();
  return {
    platform: plat,
    env: process.env,
    home: homedir(),
    fetch: netFetch,
    root: o.root,
    hardware: () => detectHardware(),
    ollama: (root) => detectOllama(root),
    disk: () => diskFreeGb(modelsDrive()),
    installedAt: () => ollamaAppPath(plat),
    run: runProgram,
    launch: launchProgram,
    official: officialUrl,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    startWaitMs: 90_000,
    busy: o.busy ?? (() => false),
  };
}

// ---------------------------------------------------------------- the job

export interface EasyJob {
  state: 'idle' | 'running' | 'paused' | 'done' | 'failed';
  steps: StepId[];
  done: StepId[];
  step: StepId | null;
  chat: string;
  embed: string;
  /** GB per step (for the overall bar). */
  sizes: Partial<Record<StepId, number>>;
  /** 0..100 of the step running, or null while unknown. */
  percent: number | null;
  /** 0..100 of everything. */
  overall: number;
  failure?: { code: FailCode; step: StepId | null; detail: string };
  /** Paused because the person pressed Cancel (not a failure). */
  cancelled?: boolean;
  startedAt?: string;
  updatedAt?: string;
}

const IDLE: EasyJob = { state: 'idle', steps: [], done: [], step: null, chat: '', embed: '', sizes: {}, percent: null, overall: 0 };

export class EasyStart {
  readonly #file: string;
  readonly #dir: string;
  readonly deps: EasyDeps;
  #job: EasyJob;
  #ctl: AbortController | undefined;
  #run: Promise<void> | undefined;
  #sizeCache: { at: number; gb: number } | undefined;
  /** Called when the talking model is on this computer. */
  onDone: ((chat: string) => void) | undefined;

  constructor(dataDir: string, deps: EasyDeps) {
    this.#dir = join(dataDir, 'easy-start');
    this.#file = join(dataDir, 'easy-start.json');
    this.deps = deps;
    this.#job = { ...IDLE };
    try {
      const saved = JSON.parse(readFileSync(this.#file, 'utf8')) as EasyJob;
      if (saved && Array.isArray(saved.steps)) {
        this.#job = { ...IDLE, ...saved };
        // The app closed while it ran: it waits for Continue (nothing restarts by itself).
        if (saved.state === 'running') this.#job = { ...this.#job, state: 'paused', failure: { code: 'interrupted', step: saved.step, detail: '' } };
      }
    } catch {
      /* none yet */
    }
  }

  job(): EasyJob {
    return { ...this.#job, steps: [...this.#job.steps], done: [...this.#job.done], sizes: { ...this.#job.sizes } };
  }

  get running(): boolean {
    return this.#job.state === 'running';
  }

  /** Waits for the running job (tests). */
  settled(): Promise<void> {
    return this.#run ?? Promise.resolve();
  }

  /** Ollama's download size from ollama.com (a HEAD request: nothing is downloaded), cached an hour. */
  async ollamaSize(): Promise<number | undefined> {
    const src = OLLAMA_SOURCES[this.deps.platform as 'win32' | 'darwin'];
    if (!src) return undefined;
    if (this.#sizeCache && Date.now() - this.#sizeCache.at < 3_600_000) return this.#sizeCache.gb;
    try {
      const r = await this.deps.fetch(src.url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(5000) });
      const n = Number(r.headers.get('content-length'));
      if (!r.ok || !(n > 0) || !this.deps.official(r.url || src.url)) return undefined;
      const gb = round1(n / GB);
      this.#sizeCache = { at: Date.now(), gb };
      return gb;
    } catch {
      return undefined;
    }
  }

  /** The machine and the plan, read fresh (no downloads). */
  async view(o: { privateLocal?: boolean; chat?: string; path?: 'gpu' | 'cpu' } = {}): Promise<{ machine: Machine; plan: EasyPlan; job: EasyJob }> {
    const [hw, ollama] = await Promise.all([this.deps.hardware(), this.deps.ollama(this.deps.root())]);
    const installed = Boolean(this.deps.installedAt());
    const disk = this.deps.disk();
    const ollamaSizeGb = !ollama.found && !installed && !o.privateLocal ? await this.ollamaSize() : undefined;
    const plan = easyPlan({ hw, ollama, installed, diskFreeGb: disk, ...(ollamaSizeGb !== undefined ? { ollamaSizeGb } : {}), privateLocal: o.privateLocal, ...(o.chat || this.#job.chat ? { chat: o.chat || this.#job.chat } : {}), ...(o.path ? { path: o.path } : {}) });
    const machine: Machine = { platform: hw.platform, arch: hw.arch, ramGb: hw.ramGb, ...(hw.cpu ? { cpu: hw.cpu } : {}), ...(hw.gpu ? { gpu: hw.gpu } : {}), ...(hw.graphics ? { graphics: hw.graphics } : {}), ...(hw.appleSilicon ? { appleSilicon: true } : {}), diskFreeGb: disk };
    return { machine, plan, job: this.job() };
  }

  /**
   * Starts (or continues) the job. Only the route calls this, and only after the person pressed the
   * button (`confirm: true`). A job that stopped continues from its step; a new plan starts fresh.
   */
  start(plan: EasyPlan): EasyJob {
    if (this.running) return this.job();
    if (!plan.localOk) throw new EasyError(plan.why === 'disk' ? 'disk' : plan.why === 'private' ? 'private' : 'source', 'A model on this computer is not possible here.');
    const j = this.#job;
    const same = (j.state === 'paused' || j.state === 'failed') && j.chat === plan.chat.model;
    const steps = same ? j.steps : plan.steps;
    let done = same ? j.done.filter((s) => steps.includes(s)) : [];
    // T79: the installer was thrown away (a wrong signature, Gatekeeper said no) or is gone: Continue downloads it again.
    const src = OLLAMA_SOURCES[this.deps.platform as 'win32' | 'darwin'];
    if (done.includes('download-ollama') && !done.includes('install-ollama') && (!src || !existsSync(join(this.#dir, src.file)))) done = done.filter((s) => s !== 'download-ollama');
    const sizes: EasyJob['sizes'] = { 'download-ollama': plan.ollama.sizeGb, embed: plan.embed.sizeGb, chat: plan.chat.sizeGb };
    this.#job = { ...IDLE, state: 'running', steps, done, step: null, chat: plan.chat.model, embed: plan.embed.model, sizes: same ? { ...sizes, ...j.sizes } : sizes, percent: null, overall: 0, startedAt: new Date().toISOString() };
    this.#job.overall = this.#overall(null);
    this.#save();
    const ctl = new AbortController();
    this.#ctl = ctl;
    this.#run = this.#work(ctl.signal);
    return this.job();
  }

  /** Stops the running step; Continue picks it up again (Ollama and the installer download resume). */
  cancel(): EasyJob {
    if (this.running) {
      this.#job.cancelled = true;
      this.#ctl?.abort();
    }
    return this.job();
  }

  /** Forgets a finished or stopped job (the partly downloaded installer goes too). */
  reset(): EasyJob {
    if (this.running) return this.job();
    this.#job = { ...IDLE };
    rmSync(this.#dir, { recursive: true, force: true });
    rmSync(this.#file, { force: true });
    return this.job();
  }

  #save(): void {
    this.#job.updatedAt = new Date().toISOString();
    try {
      mkdirSync(dirname(this.#file), { recursive: true });
      writeFileSync(`${this.#file}.tmp`, JSON.stringify(this.#job));
      renameSync(`${this.#file}.tmp`, this.#file);
    } catch {
      /* the data folder is read-only: progress lives in memory only */
    }
  }

  #overall(stepFraction: number | null): number {
    const j = this.#job;
    const w = (s: StepId) => Math.max(0.05, j.sizes[s] ?? 0.05);
    const total = j.steps.reduce((n, s) => n + w(s), 0);
    if (!total) return 100;
    let got = j.done.reduce((n, s) => n + w(s), 0);
    if (j.step && stepFraction !== null) got += w(j.step) * stepFraction;
    return Math.min(100, Math.floor((got / total) * 100));
  }

  #progress(fraction: number | null): void {
    this.#job.percent = fraction === null ? null : Math.min(99, Math.floor(fraction * 100));
    this.#job.overall = this.#overall(fraction);
  }

  async #work(signal: AbortSignal): Promise<void> {
    const j = this.#job;
    for (const step of j.steps) {
      if (j.done.includes(step)) continue;
      j.step = step;
      j.percent = null;
      this.#save();
      try {
        await this.#do(step, signal);
        if (signal.aborted) throw new Error('cancelled');
        j.done.push(step);
        this.#progress(null);
        this.#save();
      } catch (err) {
        if (signal.aborted) {
          j.state = 'paused';
          j.failure = undefined;
          j.cancelled = true;
        } else {
          j.state = 'failed';
          j.failure = { code: failureOf(err, step), step, detail: String((err as Error)?.message ?? err).slice(0, 300) };
        }
        j.percent = null;
        this.#save();
        return;
      }
    }
    j.state = 'done';
    j.step = null;
    j.percent = 100;
    j.overall = 100;
    j.failure = undefined;
    this.#save();
    rmSync(this.#dir, { recursive: true, force: true });
    try {
      this.onDone?.(j.chat);
    } catch {
      /* the wizard picks it too */
    }
  }

  async #do(step: StepId, signal: AbortSignal): Promise<void> {
    const src = OLLAMA_SOURCES[this.deps.platform as 'win32' | 'darwin'];
    if (step === 'download-ollama') {
      if (!src) throw new EasyError('source', 'Ollama can only be installed for you on Windows and macOS.');
      return this.#download(src.url, join(this.#dir, src.file), signal);
    }
    if (step === 'install-ollama') {
      if (!src) throw new EasyError('source', 'Ollama can only be installed for you on Windows and macOS.');
      return this.#install(join(this.#dir, src.file));
    }
    if (step === 'start-ollama') return this.#start(signal);
    if (this.deps.busy()) throw new EasyError('busy', 'Another model download is running.');
    return this.#pull(step === 'embed' ? this.#job.embed : this.#job.chat, signal);
  }

  /** The installer from ollama.com into <data>/easy-start/, continuing a partial file with a Range request. */
  async #download(url: string, dest: string, signal: AbortSignal): Promise<void> {
    if (existsSync(dest)) return;
    mkdirSync(dirname(dest), { recursive: true });
    const part = `${dest}.part`;
    let have = existsSync(part) ? statSync(part).size : 0;
    const res = await this.deps.fetch(url, { redirect: 'follow', signal, headers: have ? { range: `bytes=${have}-` } : {} });
    if (!this.deps.official(res.url || url)) {
      await res.body?.cancel().catch(() => undefined);
      throw new EasyError('source', `The download did not come from ollama.com (${new URL(res.url || url).hostname}).`);
    }
    if (res.status === 416 && have > 0) {
      renameSync(part, dest);
      return;
    }
    if (res.status === 200) have = 0;
    else if (res.status !== 206) throw new Error(`ollama.com answered HTTP ${res.status}.`);
    if (!res.body) throw new Error('ollama.com sent nothing.');
    const rest = Number(res.headers.get('content-length')) || 0;
    const total = rest ? have + rest : 0;
    const fd = openSync(part, have ? 'a' : 'w');
    let got = have;
    try {
      const reader = res.body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        writeSync(fd, value);
        got += value.byteLength;
        this.#progress(total ? got / total : null);
      }
    } finally {
      closeSync(fd);
    }
    if (total && got < total) throw new EasyError('offline', 'The download stopped before it was finished.');
    renameSync(part, dest);
  }

  /** Checks who made the installer, then installs it (Windows: silent, for this user; Mac: into Applications). */
  async #install(file: string): Promise<void> {
    if (!existsSync(file)) throw new EasyError('install', 'The downloaded installer is missing.');
    const d = this.deps;
    if (d.platform === 'win32') {
      const ps = await d.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '$s = Get-AuthenticodeSignature -LiteralPath $env:SARA_CHECK_FILE; Write-Output ($s.Status.ToString() + "|" + $s.SignerCertificate.Subject)'], { env: { ...d.env, SARA_CHECK_FILE: file }, timeoutMs: 60_000 });
      if (!/^Valid\|.*\bO="?Ollama Inc\./m.test(ps.out.trim())) {
        rmSync(file, { force: true });
        throw new EasyError('source', 'The installer is not signed by Ollama, so it was not opened.');
      }
      const r = await d.run(file, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-']);
      if (r.code !== 0) throw new EasyError('install', `The Ollama installer stopped (code ${r.code}).`);
    } else if (d.platform === 'darwin') {
      const dest = writable('/Applications') ? '/Applications' : posix.join(d.home, 'Applications');
      mkdirSync(dest, { recursive: true });
      const unzip = await d.run('ditto', ['-x', '-k', file, dest]);
      if (unzip.code !== 0) throw new EasyError('install', 'The Ollama download could not be unpacked.');
      const app = posix.join(dest, 'Ollama.app');
      const ok = await d.run('spctl', ['--assess', '--type', 'execute', app]);
      if (ok.code !== 0) {
        rmSync(app, { recursive: true, force: true });
        throw new EasyError('source', 'macOS did not accept the Ollama app, so it was removed.');
      }
    } else throw new EasyError('source', 'Ollama can only be installed for you on Windows and macOS.');
    rmSync(file, { force: true });
  }

  /** Opens Ollama (when it does not answer yet) and waits until it does. */
  async #start(signal: AbortSignal): Promise<void> {
    const d = this.deps;
    if ((await d.ollama(d.root())).found) return;
    const app = d.installedAt();
    if (!app) throw new EasyError('start', 'Ollama is not installed where it should be.');
    if (d.platform === 'darwin') await d.run('open', ['-a', app], { timeoutMs: 30_000 });
    else d.launch(app, []);
    const until = Date.now() + d.startWaitMs;
    for (;;) {
      if (signal.aborted) throw new Error('cancelled');
      if ((await d.ollama(d.root())).found) return;
      if (Date.now() >= until) throw new EasyError('start', 'Ollama did not answer after it was started.');
      await d.sleep(1000);
    }
  }

  /** One model through Ollama's /api/pull; Ollama keeps what it already has, so Continue resumes. */
  async #pull(model: string, signal: AbortSignal): Promise<void> {
    if (!/^[\w.\-/:]{1,200}$/.test(model) || isCloudModelName(model)) throw new EasyError('pull', 'That is not a model Ollama can download here.');
    const res = await this.deps.fetch(`${this.deps.root()}/api/pull`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, stream: true }), signal });
    if (!res.ok || !res.body) throw new EasyError('pull', `Ollama answered HTTP ${res.status}.`);
    const prog = new PullProgress();
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      prog.push(dec.decode(value, { stream: true }));
      this.#progress(prog.percent === null ? null : prog.percent / 100);
      if (prog.error) break;
    }
    prog.end();
    if (prog.error) throw new EasyError(failureOf(new Error(prog.error), 'chat'), prog.error);
    if (!prog.done) throw new EasyError('offline', 'The download stopped before Ollama said it was finished.');
  }
}

/** Every step's model name is one Sara itself offered (never a name sent by the page). */
export const offeredChat = (plan: EasyPlan, name: unknown): boolean => typeof name === 'string' && (name === plan.chat.model || plan.smaller.some((t) => t.model === name));
