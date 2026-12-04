// T212 wave 0, P2 (docs/GPU.md): one queue for all GPU work on the connected GPU host (src/gpu-host.ts).
// Every GPU caller (media studio, Alive look, look edits on ComfyUI, the ComfyUI picture engine, and the
// wave 1/2 features: LoRA training, music, voice, video, image to 3D) asks for a slot here and does its
// work inside it, so the host does one job at a time.
//
// Limits (Settings → Models & usage → GPU (remote ComfyUI), settings.gpu; defaults in gpu-host.ts):
//   - one job at a time on the host;
//   - a cap on waiting jobs (a new one past it is refused with plain words);
//   - minutes per job: past it the job is stopped (its signal aborts), ComfyUI is told /interrupt and the
//     job's prompt is taken out of ComfyUI's queue;
//   - a daily cap on GPU minutes (a job that would start after the cap is refused; a running one finishes);
//   - "pause when the host is busy": before a job starts, ComfyUI's own queue and its free graphics memory
//     are checked (comfyBusy, src/alive-comfy.ts); the job waits while the owner's own work runs.
// The queue rides the tick-jobs timer (src/tick-jobs.ts everyJob 'gpu-queue') and keeps its rows in the
// owner's database. After a restart, jobs that were waiting or running are not resumed blindly: they wait
// for a review (the job-recovery pattern, src/job-recovery.ts) with Run again (when their feature can
// start them again from what was saved) or Dismiss. Jobs show in the jobs strip (web/gpu-connect.js) and
// can be cancelled there, on the GPU page and with her gpu_queue tool.
import type { DatabaseSync } from 'node:sqlite';
import { comfyBusy } from './alive-comfy.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';
import { gpuComfyBase, gpuLimits, gpuReady, type GpuKind, type GpuReady, type ReadyOptions, type SettingsLike, type VaultLike } from './gpu-host.ts';
import { netFetch } from './net-guard.ts';
import { everyJob, type EveryJob } from './tick-jobs.ts';

/** What runs on the host (llm work goes to the host's endpoint directly, not through this queue). */
export type GpuJobKind = Exclude<GpuKind, 'llm'>;
export const GPU_JOB_KINDS: readonly GpuJobKind[] = ['image', 'video', 'music', 'train', 'voice', '3d'];

/**
 * queued, waiting-host (the host is busy with other work, or didn't answer), running; then done, failed,
 * cancelled, timeout (stopped at the minutes per job), refused (the daily cap); review (was waiting or
 * running when the server stopped), dismissed (a review closed, or run again).
 */
export type GpuJobState = 'queued' | 'waiting-host' | 'running' | 'done' | 'failed' | 'cancelled' | 'timeout' | 'refused' | 'review' | 'dismissed';
const LIVE: readonly GpuJobState[] = ['queued', 'waiting-host', 'running'];

export interface GpuJobView {
  id: number;
  kind: GpuJobKind;
  label: string;
  /** The feature that asked (media, alive, look, photos, …). */
  source: string;
  state: GpuJobState;
  createdAt: string;
  startedAt?: string;
  endedAt?: string;
  /** GPU minutes it used (one decimal). */
  minutes?: number;
  error?: string;
  /** waiting-host: queue (ComfyUI has other work), vram (too little free graphics memory), unreachable. */
  why?: 'queue' | 'vram' | 'unreachable';
  /** Waiting jobs: 1 = next. */
  position?: number;
  /** review: its feature can start it again from what was saved. */
  canRerun?: boolean;
}

export interface GpuRunSpec {
  kind: GpuJobKind;
  /** What the owner sees in the jobs strip (no secrets: it is stored). */
  label: string;
  /** The feature that asks (a registered resumer of the same name can run it again after a restart). */
  source: string;
  /** What that feature needs to start it again after a restart (stored as JSON; no secrets, no picture bytes). */
  payload?: Record<string, unknown>;
  /** Skip the "host busy" check (a caller that waits for the host itself, like the Alive look). */
  busyCheck?: boolean;
  /** Graphics memory (GB) this job needs free before it starts (default: the Settings value). */
  minFreeVramGb?: number;
  /** Give up waiting for a turn after this long (GpuQueueError 'busy'); default: wait until cancelled. */
  maxWaitMs?: number;
  /** The caller's own stop (cancels the job, waiting or running). */
  signal?: AbortSignal;
}

/** A turn on the GPU host: do the work, watch `signal`, name ComfyUI's prompt id so a stop reaches ComfyUI. */
export interface GpuSlot {
  id: number;
  /** The ComfyUI base address the job must use. */
  host: string;
  /** Aborts on Cancel, on the time limit, or the caller's own signal. */
  signal: AbortSignal;
  /** The ComfyUI prompt id of this job's work (taken out of ComfyUI's queue on a stop). */
  setPromptId(promptId: string): void;
  /** True once the job was stopped at the minutes per job. */
  readonly timedOut: boolean;
}

export type GpuQueueCode = 'full' | 'daily-cap' | 'cancelled' | 'timeout' | 'busy' | 'stopped';
export class GpuQueueError extends Error {
  readonly code: GpuQueueCode;
  constructor(code: GpuQueueCode, message: string) {
    super(message);
    this.name = 'GpuQueueError';
    this.code = code;
  }
}

export const QUEUE_MESSAGES: Record<GpuQueueCode, string> = {
  full: 'The GPU queue is full ({n} jobs waiting). Wait for one to finish, or cancel one, then try again.',
  'daily-cap': "Today's GPU time is used up ({n} minutes). It starts again tomorrow, or raise the daily cap in Settings → Models & usage → GPU (remote ComfyUI).",
  cancelled: 'Cancelled.',
  timeout: 'Stopped: it ran longer than the {n} minutes a GPU job may take (Settings → Models & usage → GPU (remote ComfyUI)).',
  busy: 'The GPU host stayed busy with other work, so this did not start. Try again later.',
  stopped: 'The server is stopping.',
};
const msg = (code: GpuQueueCode, n?: number) => QUEUE_MESSAGES[code].replace('{n}', String(n ?? ''));

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface GpuQueueOptions {
  settings: SettingsLike;
  /** The owner's database (rows survive a restart and become reviews). Without one, memory only. */
  db?: DatabaseSync;
  vault?: VaultLike;
  fetch?: FetchLike;
  now?: () => Date;
  /** Every queue change ({ type: 'gpu', job }); main.ts passes the owner's event hub. */
  publish?: (ev: { type: 'gpu'; job: GpuJobView }) => void;
  /** How often waiting jobs and time limits are checked (default 5 s); 0 = only when tick() is called. */
  tickMs?: number;
}

interface Row {
  id: number;
  kind: GpuJobKind;
  label: string;
  source: string;
  state: GpuJobState;
  payload: string | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  ms: number;
  error: string | null;
}

interface Live {
  row: Row;
  spec: GpuRunSpec;
  ctl: AbortController;
  waitSince: number;
  why?: GpuJobView['why'];
  promptId?: string;
  timedOut: boolean;
  /** Being stopped in ComfyUI (cancel or the time limit): its own release() no longer counts. */
  stopping?: boolean;
  resolve?: (slot: GpuSlot) => void;
  reject?: (err: Error) => void;
  unlink?: () => void;
}

/** D1: the queue's rows and the GPU minutes per day (versioned: src/db-schema.ts). */
const GPU_QUEUE_SCHEMA = defineSchema('gpu-queue', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS gpu_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, label TEXT NOT NULL, source TEXT NOT NULL,
    state TEXT NOT NULL, payload TEXT, created_at TEXT NOT NULL, started_at TEXT, ended_at TEXT,
    ms INTEGER NOT NULL DEFAULT 0, error TEXT);
  CREATE TABLE IF NOT EXISTS gpu_usage (day TEXT PRIMARY KEY, ms INTEGER NOT NULL DEFAULT 0);`);
});

const KEEP = 40;

export class GpuQueue {
  readonly #o: GpuQueueOptions;
  readonly #db?: DatabaseSync;
  readonly #live = new Map<number, Live>();
  /** Memory rows (no database). */
  readonly #mem: Row[] = [];
  readonly #memUsage = new Map<string, number>();
  readonly #resumers = new Map<string, (payload: Record<string, unknown>) => Promise<unknown> | unknown>();
  #nextId = 1;
  #pumping = false;
  #again = false;
  #timer?: EveryJob;
  #stopped = false;

  constructor(o: GpuQueueOptions) {
    this.#o = o;
    this.#db = o.db;
    if (this.#db) {
      ensureSchema(this.#db, GPU_QUEUE_SCHEMA);
      // After a restart nothing resumes by itself: what was waiting or running waits for a review.
      this.#db.prepare(`UPDATE gpu_jobs SET state = 'review', ended_at = ? WHERE state IN ('queued', 'waiting-host', 'running')`).run(this.#now().toISOString());
    }
    const every = o.tickMs ?? 5_000;
    if (every > 0) this.#timer = everyJob('gpu-queue', every, () => this.tick());
  }

  #now(): Date {
    return this.#o.now?.() ?? new Date();
  }

  #day(d = this.#now()): string {
    const tz = this.#o.settings.get().timeZone;
    try {
      return d.toLocaleDateString('en-CA', tz ? { timeZone: tz } : {});
    } catch {
      return d.toISOString().slice(0, 10);
    }
  }

  // ---------- rows ----------

  #insert(r: Omit<Row, 'id'>): Row {
    if (this.#db) {
      const id = Number(this.#db.prepare('INSERT INTO gpu_jobs (kind, label, source, state, payload, created_at, started_at, ended_at, ms, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(r.kind, r.label, r.source, r.state, r.payload, r.createdAt, r.startedAt, r.endedAt, r.ms, r.error).lastInsertRowid);
      return { ...r, id };
    }
    const row = { ...r, id: this.#nextId++ };
    this.#mem.push(row);
    while (this.#mem.length > KEEP * 2) this.#mem.shift();
    return row;
  }

  #save(r: Row): void {
    if (this.#db) this.#db.prepare('UPDATE gpu_jobs SET state = ?, started_at = ?, ended_at = ?, ms = ?, error = ? WHERE id = ?').run(r.state, r.startedAt, r.endedAt, r.ms, r.error, r.id);
  }

  #rows(limit = KEEP): Row[] {
    if (!this.#db) return [...this.#mem].reverse().slice(0, limit);
    const rows = this.#db.prepare('SELECT * FROM gpu_jobs ORDER BY id DESC LIMIT ?').all(limit) as Record<string, string | number | null>[];
    return rows.map((x) => ({ id: Number(x.id), kind: x.kind as GpuJobKind, label: String(x.label), source: String(x.source), state: x.state as GpuJobState, payload: (x.payload as string | null) ?? null, createdAt: String(x.created_at), startedAt: (x.started_at as string | null) ?? null, endedAt: (x.ended_at as string | null) ?? null, ms: Number(x.ms ?? 0), error: (x.error as string | null) ?? null }));
  }

  #row(id: number): Row | undefined {
    const l = this.#live.get(id);
    if (l) return l.row;
    if (!this.#db) return this.#mem.find((r) => r.id === id);
    return this.#rows(10_000).find((r) => r.id === id);
  }

  /** GPU minutes used today (finished jobs, plus the running one so far). */
  usedMsToday(): number {
    const day = this.#day();
    let ms = this.#db ? Number((this.#db.prepare('SELECT ms FROM gpu_usage WHERE day = ?').get(day) as { ms?: number } | undefined)?.ms ?? 0) : (this.#memUsage.get(day) ?? 0);
    for (const l of this.#live.values()) if (l.row.state === 'running' && l.row.startedAt) ms += Math.max(0, this.#now().getTime() - Date.parse(l.row.startedAt));
    return ms;
  }

  #addUsage(ms: number): void {
    if (ms <= 0) return;
    const day = this.#day();
    if (this.#db) this.#db.prepare('INSERT INTO gpu_usage (day, ms) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET ms = ms + excluded.ms').run(day, Math.round(ms));
    else this.#memUsage.set(day, (this.#memUsage.get(day) ?? 0) + Math.round(ms));
  }

  // ---------- views ----------

  #view(r: Row): GpuJobView {
    const l = this.#live.get(r.id);
    const waiting = [...this.#live.values()].filter((x) => x.row.state === 'queued' || x.row.state === 'waiting-host');
    const pos = waiting.findIndex((x) => x.row.id === r.id);
    return {
      id: r.id,
      kind: r.kind,
      label: r.label,
      source: r.source,
      state: r.state,
      createdAt: r.createdAt,
      ...(r.startedAt ? { startedAt: r.startedAt } : {}),
      ...(r.endedAt ? { endedAt: r.endedAt } : {}),
      ...(r.ms ? { minutes: Math.round((r.ms / 60_000) * 10) / 10 } : {}),
      ...(r.error ? { error: r.error } : {}),
      ...(l?.why && r.state === 'waiting-host' ? { why: l.why } : {}),
      ...(pos >= 0 ? { position: pos + 1 } : {}),
      ...(r.state === 'review' ? { canRerun: Boolean(r.payload && this.#resumers.has(r.source)) } : {}),
    };
  }

  #publish(r: Row): void {
    try {
      this.#o.publish?.({ type: 'gpu', job: this.#view(r) });
    } catch {
      /* a listener's problem never breaks the queue */
    }
  }

  /** The queue now: live jobs first, then recent ones and reviews (newest first). */
  list(limit = 30): GpuJobView[] {
    const live = [...this.#live.values()].map((l) => l.row);
    const ids = new Set(live.map((r) => r.id));
    const rest = this.#rows(KEEP).filter((r) => !ids.has(r.id) && r.state !== 'dismissed');
    const order = (r: Row) => (r.state === 'running' ? 0 : r.state === 'review' ? 2 : LIVE.includes(r.state) ? 1 : 3);
    return [...live, ...rest].sort((a, b) => order(a) - order(b) || (order(a) === 1 ? a.id - b.id : b.id - a.id)).slice(0, limit).map((r) => this.#view(r));
  }

  get(id: number): GpuJobView | undefined {
    const r = this.#row(id);
    return r ? this.#view(r) : undefined;
  }

  /** Numbers for the GPU page and her gpu_status tool. */
  status() {
    const limits = gpuLimits(this.#o.settings.get());
    const live = [...this.#live.values()];
    const running = live.find((l) => l.row.state === 'running');
    return {
      running: running ? this.#view(running.row) : null,
      waiting: live.filter((l) => l.row.state !== 'running').length,
      reviews: this.#rows(KEEP).filter((r) => r.state === 'review').length,
      usedMinutesToday: Math.round((this.usedMsToday() / 60_000) * 10) / 10,
      limits,
    };
  }

  // ---------- a turn on the host ----------

  /**
   * Waits for this job's turn on the GPU host and returns its slot. Throws GpuQueueError: full (too many
   * waiting), daily-cap, cancelled, busy (maxWaitMs passed), stopped. Call release() when the work ends.
   */
  acquire(spec: GpuRunSpec): Promise<GpuSlot> {
    if (this.#stopped) return Promise.reject(new GpuQueueError('stopped', msg('stopped')));
    const limits = gpuLimits(this.#o.settings.get());
    if (limits.dailyMinutes > 0 && this.usedMsToday() >= limits.dailyMinutes * 60_000) return Promise.reject(new GpuQueueError('daily-cap', msg('daily-cap', limits.dailyMinutes)));
    const waiting = [...this.#live.values()].filter((l) => l.row.state !== 'running').length;
    if (waiting >= limits.maxQueued) return Promise.reject(new GpuQueueError('full', msg('full', waiting)));
    if (spec.signal?.aborted) return Promise.reject(new GpuQueueError('cancelled', msg('cancelled')));
    const kind = (GPU_JOB_KINDS as readonly string[]).includes(spec.kind) ? spec.kind : 'image';
    const row = this.#insert({ kind, label: String(spec.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || kind, source: String(spec.source ?? 'other').slice(0, 40), state: 'queued', payload: spec.payload ? JSON.stringify(spec.payload).slice(0, 20_000) : null, createdAt: this.#now().toISOString(), startedAt: null, endedAt: null, ms: 0, error: null });
    const live: Live = { row, spec, ctl: new AbortController(), waitSince: this.#now().getTime(), timedOut: false };
    const p = new Promise<GpuSlot>((resolve, reject) => {
      live.resolve = resolve;
      live.reject = reject;
    });
    // Nobody may be listening yet when it is refused right away.
    p.catch(() => undefined);
    if (spec.signal) {
      const onAbort = () => void this.cancel(row.id);
      spec.signal.addEventListener('abort', onAbort, { once: true });
      live.unlink = () => spec.signal!.removeEventListener('abort', onAbort);
    }
    this.#live.set(row.id, live);
    this.#publish(row);
    void this.#pump();
    return p;
  }

  /** The work in a slot ended (ok or not). A slot already stopped (cancel, time limit) is left as it is. */
  release(id: number, outcome: { ok: boolean; error?: string } = { ok: true }): void {
    const l = this.#live.get(id);
    if (!l || l.row.state !== 'running' || l.stopping) return;
    this.#finish(l, outcome.ok ? 'done' : 'failed', outcome.ok ? undefined : outcome.error);
  }

  /**
   * acquire → fn(slot) → release, the usual way to run GPU work. A job stopped at its time limit throws
   * GpuQueueError('timeout'); one cancelled throws GpuQueueError('cancelled').
   */
  async run<T>(spec: GpuRunSpec, fn: (slot: GpuSlot) => Promise<T>): Promise<T> {
    const slot = await this.acquire(spec);
    try {
      const out = await fn(slot);
      this.release(slot.id, { ok: true });
      return out;
    } catch (err) {
      this.release(slot.id, { ok: false, error: (err as Error).message });
      if (slot.timedOut) throw new GpuQueueError('timeout', msg('timeout', gpuLimits(this.#o.settings.get()).maxMinutes));
      if (slot.signal.aborted && !spec.signal?.aborted) throw new GpuQueueError('cancelled', msg('cancelled'));
      throw err;
    }
  }

  #finish(l: Live, state: GpuJobState, error?: string): void {
    const r = l.row;
    const now = this.#now();
    if (r.state === 'running' && r.startedAt) {
      const ms = Math.max(0, now.getTime() - Date.parse(r.startedAt));
      r.ms = ms;
      this.#addUsage(ms);
    }
    r.state = state;
    r.endedAt = now.toISOString();
    if (error) r.error = error.slice(0, 300);
    l.unlink?.();
    this.#live.delete(r.id);
    this.#save(r);
    this.#publish(r);
    void this.#pump();
  }

  /** Cancels a waiting or running job (a running one is stopped in ComfyUI too). */
  async cancel(id: number): Promise<GpuJobView | undefined> {
    const l = this.#live.get(id);
    if (!l || l.stopping) return this.get(id);
    const err = new GpuQueueError('cancelled', msg('cancelled'));
    l.ctl.abort(err);
    if (l.row.state === 'running') {
      // ComfyUI is told first: the next job starts only after this one is out of the way.
      l.stopping = true;
      await this.#stopInComfy(l);
      if (this.#live.has(id)) this.#finish(l, 'cancelled');
    } else {
      this.#finish(l, 'cancelled');
      l.reject?.(err);
    }
    return this.get(id);
  }

  /** Tells ComfyUI to stop the running work and takes the job's prompt out of its queue. Never throws. */
  async #stopInComfy(l: Live): Promise<void> {
    const base = gpuComfyBase(this.#o.settings.get(), this.#o.vault);
    const f = this.#o.fetch ?? netFetch;
    const post = async (path: string, body: unknown) => {
      try {
        const res = await f(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
        await res.arrayBuffer().catch(() => undefined);
      } catch {
        /* the host may be off; the job is stopped here either way */
      }
    };
    await post('/interrupt', l.promptId ? { prompt_id: l.promptId } : {});
    if (l.promptId) await post('/queue', { delete: [l.promptId] });
  }

  /** Waiting jobs move on, the time limit is kept. Runs on the queue's timer; tests call it directly. */
  async tick(): Promise<void> {
    const limits = gpuLimits(this.#o.settings.get());
    for (const l of [...this.#live.values()]) {
      if (l.row.state !== 'running' || !l.row.startedAt) continue;
      if (this.#now().getTime() - Date.parse(l.row.startedAt) <= limits.maxMinutes * 60_000) continue;
      if (l.stopping) continue;
      l.timedOut = true;
      l.stopping = true;
      l.ctl.abort(new GpuQueueError('timeout', msg('timeout', limits.maxMinutes)));
      await this.#stopInComfy(l);
      if (this.#live.has(l.row.id)) this.#finish(l, 'timeout', msg('timeout', limits.maxMinutes));
    }
    await this.#pump();
  }

  async #pump(): Promise<void> {
    if (this.#pumping) {
      this.#again = true;
      return;
    }
    this.#pumping = true;
    try {
      do {
        this.#again = false;
        await this.#pumpOnce();
      } while (this.#again);
    } finally {
      this.#pumping = false;
    }
  }

  async #pumpOnce(): Promise<void> {
    if (this.#stopped) return;
    const live = [...this.#live.values()];
    if (live.some((l) => l.row.state === 'running')) return;
    const s = this.#o.settings.get();
    const limits = gpuLimits(s);
    for (const l of live) {
      if (l.row.state !== 'queued' && l.row.state !== 'waiting-host') continue;
      if (limits.dailyMinutes > 0 && this.usedMsToday() >= limits.dailyMinutes * 60_000) {
        const e = new GpuQueueError('daily-cap', msg('daily-cap', limits.dailyMinutes));
        this.#finish(l, 'refused', e.message);
        l.reject?.(e);
        continue;
      }
      if (l.spec.maxWaitMs !== undefined && this.#now().getTime() - l.waitSince > l.spec.maxWaitMs) {
        const e = new GpuQueueError('busy', msg('busy'));
        this.#finish(l, 'failed', e.message);
        l.reject?.(e);
        continue;
      }
      const base = gpuComfyBase(s, this.#o.vault);
      if (limits.pauseWhenBusy && l.spec.busyCheck !== false) {
        let why: GpuJobView['why'];
        try {
          const b = await comfyBusy({ base, ...(this.#o.fetch ? { fetch: this.#o.fetch } : {}) }, l.spec.minFreeVramGb ?? limits.minFreeVramGb);
          if (b.busy) why = b.why;
        } catch {
          why = 'unreachable';
        }
        if (!this.#live.has(l.row.id)) return;
        if (why) {
          const changed = l.row.state !== 'waiting-host' || l.why !== why;
          l.row.state = 'waiting-host';
          l.why = why;
          if (changed) {
            this.#save(l.row);
            this.#publish(l.row);
          }
          // One at a time, in order: the first waiting job holds the line.
          return;
        }
      }
      l.row.state = 'running';
      l.row.startedAt = this.#now().toISOString();
      delete l.why;
      this.#save(l.row);
      this.#publish(l.row);
      const slot: GpuSlot = {
        id: l.row.id,
        host: base,
        signal: l.ctl.signal,
        setPromptId: (p) => {
          if (typeof p === 'string' && /^[\w-]{1,100}$/.test(p)) l.promptId = p;
        },
        get timedOut() {
          return l.timedOut;
        },
      };
      l.resolve?.(slot);
      return;
    }
  }

  // ---------- after a restart ----------

  /** A feature that can start its saved jobs again (Run again on a review). */
  registerResumer(source: string, fn: (payload: Record<string, unknown>) => Promise<unknown> | unknown): void {
    this.#resumers.set(source, fn);
  }

  /** Closes a review (or any ended job) without running it. */
  dismiss(id: number): GpuJobView | undefined {
    const r = this.#row(id);
    if (!r || LIVE.includes(r.state)) return r ? this.#view(r) : undefined;
    r.state = 'dismissed';
    this.#save(r);
    this.#publish(r);
    return this.#view(r);
  }

  /** Runs a reviewed job again through its feature (the owner pressed Run again). */
  async rerun(id: number): Promise<GpuJobView | undefined> {
    const r = this.#row(id);
    if (!r || r.state !== 'review') throw new GpuQueueError('cancelled', 'Only a job waiting for a review can run again.');
    const fn = this.#resumers.get(r.source);
    if (!fn || !r.payload) throw new GpuQueueError('cancelled', 'This job cannot be started again from here; ask for it again.');
    const payload = JSON.parse(r.payload) as Record<string, unknown>;
    r.state = 'dismissed';
    this.#save(r);
    this.#publish(r);
    await fn(payload);
    return this.#view(r);
  }

  /** Server shutdown: waiting jobs are refused, the running one is left to its caller; the timer stops. */
  stop(): void {
    this.#stopped = true;
    this.#timer?.stop();
    for (const l of [...this.#live.values()]) {
      if (l.row.state === 'running') continue;
      l.reject?.(new GpuQueueError('stopped', msg('stopped')));
    }
  }
}

// ------------------------------------------------------------------------------------------------
// the server's one queue, and the gate GPU callers use
// ------------------------------------------------------------------------------------------------

let shared: GpuQueue | undefined;

/** main.ts: the owner's queue (with the owner's database and event hub). */
export function setGpuQueue(q: GpuQueue | undefined): void {
  shared?.stop();
  shared = q;
}

/** The server's queue; made in memory on first use when main.ts set none (tests, tools). */
export function gpuQueue(settings: SettingsLike): GpuQueue {
  shared ??= new GpuQueue({ settings });
  return shared;
}

/** The server's queue if one exists (no new one is made). */
export const gpuQueueIfAny = (): GpuQueue | undefined => shared;

/** What every GPU caller uses: is a GPU host ready, and one turn on it at a time. */
export interface GpuGate {
  ready(kind: GpuKind): Promise<GpuReady>;
  run<T>(spec: GpuRunSpec, fn: (slot: GpuSlot) => Promise<T>): Promise<T>;
  acquire(spec: GpuRunSpec): Promise<GpuSlot>;
  release(id: number, outcome?: { ok: boolean; error?: string }): void;
}

/** The real gate over the owner's settings and the server's queue. */
export function gpuGate(settings: SettingsLike, o: ReadyOptions & { queue?: GpuQueue } = {}): GpuGate {
  const q = () => o.queue ?? gpuQueue(settings);
  return {
    ready: (kind) => gpuReady(settings, kind, o),
    run: (spec, fn) => q().run(spec, fn),
    acquire: (spec) => q().acquire(spec),
    release: (id, outcome) => q().release(id, outcome),
  };
}
