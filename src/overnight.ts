// T212 P4 (docs/OVERNIGHT.md): long tasks overnight. A run is a short list of commands in one project
// workspace (a full build, the whole test suite, a data job, a long script), made only after the
// owner's OK (his own button, or the approval card her tool overnight_run asks with). It waits for the
// quiet hours (Settings → Her life, src/life.ts quietNow) unless he chose "Start now", then runs one
// step at a time as a background job (src/jobs.ts: the jobs strip, Stop, the job card in its chat).
//
// - Checkpoints: after each step the run's place is saved (the step done, its exit code and last lines).
//   A run that stopped (a failed step, a limit, a restart, his Stop) resumes from that checkpoint:
//   the steps already done are never run again. After a restart a run never resumes by itself; it
//   waits, paused, for his Resume (the job-recovery rule: a review, not a blind resume).
// - A CPU cap: every step runs pinned to the allowed cores at a low priority (src/devloop/capped.ts:
//   taskset and nice on Linux, thread caps for the common build tools) with a time limit per step.
// - Hard stops: when the server's load stays over the CPU limit for three checks in a row, or the
//   money spent since the run started passes its cost limit, the step is stopped and the run pauses
//   with the reason. Nothing goes over a limit unseen.
// - A morning report: at the report time (07:00 by default) one note with what ran overnight (each
//   run, its steps, why it stopped, what it cost, what's next) and the picture batches that ended,
//   kept on the Overnight page and sent as one notification.
//
// Tables (additive, the space's own store.db): overnight_runs, overnight_reports.
import { cpus, loadavg } from 'node:os';
import type { DatabaseSync } from 'node:sqlite';
import { capEnv, capPrefix } from './devloop/capped.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';
import { overnightLimits } from './features/platform-plus.ts';
import { en, enf } from './i18n.ts';
import { zonedParts } from './planner.ts';
import { periodStarts, spentNow } from './spend.ts';
import type { Job, JobSpec } from './jobs.ts';
import type { Settings } from './settings.ts';
import type { UsageStore } from './usage.ts';

export const OVERNIGHT = { steps: 12, commandChars: 2000, labelChars: 120, titleChars: 120, maxStepMinutes: 120, defaultStepMinutes: 60, cpuStrikes: 3, open: 20, tail: 1200 } as const;
export const RUN_STATUSES = ['waiting', 'running', 'paused', 'done', 'failed', 'stopped'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
/** Why a run paused or stopped (the app words it). */
export type RunWhy = 'failed-step' | 'cpu' | 'cost' | 'restart' | 'stopped' | 'busy' | '';

export interface RunStep {
  label: string;
  command: string;
  minutes: number;
}
export interface StepResult {
  i: number;
  status: 'ok' | 'failed' | 'stopped';
  exitCode: number | null;
  jobId: number | null;
  startedAt: string;
  endedAt: string;
  tail: string;
}
export interface OvernightRun {
  id: number;
  title: string;
  workspace: string;
  conversationId: string;
  steps: RunStep[];
  status: RunStatus;
  why: RunWhy;
  /** The checkpoint: the index of the next step to run. */
  next: number;
  results: StepResult[];
  /** Start at once instead of waiting for the quiet hours. */
  now: boolean;
  /** Stop at the first failed step (else go on to the next). */
  stopOnFail: boolean;
  maxUsd: number;
  spentUsd: number;
  /** The running step's job. */
  jobId: number | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  checkpointAt: string | null;
}
export interface MorningReport {
  id: number;
  day: string;
  at: string;
  lines: { kind: 'run' | 'batch'; title: string; status: string; why?: string; done: number; total: number; usd?: number; next?: string; failed?: string }[];
  text: string;
}

export class OvernightError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const SCHEMA = defineSchema('overnight', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS overnight_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, workspace TEXT NOT NULL, conversation_id TEXT NOT NULL,
    steps TEXT NOT NULL, status TEXT NOT NULL, why TEXT NOT NULL DEFAULT '', next_step INTEGER NOT NULL DEFAULT 0,
    results TEXT NOT NULL DEFAULT '[]', run_now INTEGER NOT NULL DEFAULT 0, stop_on_fail INTEGER NOT NULL DEFAULT 1,
    max_usd REAL NOT NULL DEFAULT 0, spent_usd REAL NOT NULL DEFAULT 0, spend_base REAL, job_id INTEGER, cpu_strikes INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, started_at TEXT, ended_at TEXT, checkpoint_at TEXT, reported INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS overnight_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL UNIQUE, at TEXT NOT NULL, body TEXT NOT NULL);`);
});

type Row = Record<string, unknown>;
const json = <T>(v: unknown, d: T): T => {
  try {
    return JSON.parse(String(v)) as T;
  } catch {
    return d;
  }
};
const toRun = (r: Row): OvernightRun => ({
  id: Number(r.id),
  title: String(r.title),
  workspace: String(r.workspace),
  conversationId: String(r.conversation_id),
  steps: json<RunStep[]>(r.steps, []),
  status: (RUN_STATUSES as readonly string[]).includes(String(r.status)) ? (r.status as RunStatus) : 'stopped',
  why: String(r.why ?? '') as RunWhy,
  next: Number(r.next_step) || 0,
  results: json<StepResult[]>(r.results, []),
  now: Number(r.run_now) === 1,
  stopOnFail: Number(r.stop_on_fail) !== 0,
  maxUsd: Number(r.max_usd) || 0,
  spentUsd: Number(r.spent_usd) || 0,
  jobId: r.job_id === null || r.job_id === undefined ? null : Number(r.job_id),
  createdAt: String(r.created_at),
  startedAt: r.started_at ? String(r.started_at) : null,
  endedAt: r.ended_at ? String(r.ended_at) : null,
  checkpointAt: r.checkpoint_at ? String(r.checkpoint_at) : null,
});
const clip = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim().slice(0, n);
const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** What the runs need from the server (src/main.ts gives the real ones; tests give fakes). */
export interface OvernightDeps {
  db: DatabaseSync;
  now: () => Date;
  settings: () => Settings;
  jobs?: { start(spec: JobSpec): { job: Job; done: Promise<Job> }; stop(id: number): boolean; get(id: number): Job | undefined };
  usage?: UsageStore;
  /** A new chat for a run made from the page (its job cards go there). */
  newConversation: (title: string, workspace: string) => string;
  quiet: (now: Date) => boolean;
  notify: (title: string, text: string, conversationId: string) => void;
  /** The server's load as a share of all its cores (0 to 100). */
  load?: () => number;
  /** Picture batches that ended since a time (the morning report's other lines). */
  batches?: (since: string) => { title: string; status: string; made: number; count: number; usd: number; note: string }[];
}

export const serverLoad = (): number => {
  const n = Math.max(1, cpus().length);
  return Math.round((loadavg()[0] / n) * 100);
};

/** Checks a run as the page or her tool sends it. */
export function cleanSteps(v: unknown): RunStep[] {
  if (!Array.isArray(v) || !v.length) throw new OvernightError(400, en('Add at least one step (a command to run).'));
  if (v.length > OVERNIGHT.steps) throw new OvernightError(400, enf('Up to {n} steps in one run.', { n: OVERNIGHT.steps }));
  return v.map((raw) => {
    const s = (typeof raw === 'string' ? { command: raw } : (raw ?? {})) as Record<string, unknown>;
    const command = String(s.command ?? '').trim().slice(0, OVERNIGHT.commandChars);
    if (!command) throw new OvernightError(400, en('Add at least one step (a command to run).'));
    const m = Number(s.minutes);
    const minutes = Number.isFinite(m) && m > 0 ? Math.min(OVERNIGHT.maxStepMinutes, Math.round(m)) : OVERNIGHT.defaultStepMinutes;
    return { label: clip(s.label, OVERNIGHT.labelChars) || command.replace(/\s+/g, ' ').slice(0, 80), command, minutes };
  });
}

export class Overnight {
  readonly #d: OvernightDeps;
  readonly #live = new Map<number, Promise<unknown>>();

  constructor(d: OvernightDeps) {
    this.#d = d;
    ensureSchema(d.db, SCHEMA);
    // A run that was running when the server stopped waits for his Resume (from its checkpoint).
    d.db.prepare("UPDATE overnight_runs SET status = 'paused', why = 'restart', job_id = NULL WHERE status = 'running'").run();
  }

  get #db(): DatabaseSync {
    return this.#d.db;
  }
  #iso(): string {
    return this.#d.now().toISOString();
  }

  list(limit: number = OVERNIGHT.open): OvernightRun[] {
    return (this.#db.prepare('SELECT * FROM overnight_runs ORDER BY id DESC LIMIT ?').all(limit) as Row[]).map(toRun);
  }
  get(id: number): OvernightRun | undefined {
    const r = this.#db.prepare('SELECT * FROM overnight_runs WHERE id = ?').get(id) as Row | undefined;
    return r ? toRun(r) : undefined;
  }
  #need(id: number): OvernightRun {
    const r = this.get(id);
    if (!r) throw new OvernightError(404, en('That run is gone.'));
    return r;
  }

  /** Makes a run (the caller has his OK: his own button, or the approval card of her tool). */
  create(o: { title?: unknown; workspace?: unknown; steps: unknown; now?: unknown; stopOnFail?: unknown; maxUsd?: unknown; conversationId?: string }): OvernightRun {
    const steps = cleanSteps(o.steps);
    const workspace = /^[\w.-]{1,64}$/.test(String(o.workspace ?? 'main')) ? String(o.workspace ?? 'main') : 'main';
    const title = clip(o.title, OVERNIGHT.titleChars) || steps[0].label;
    const lim = overnightLimits(this.#d.settings());
    const m = Number(o.maxUsd);
    const maxUsd = Number.isFinite(m) && m >= 0 ? Math.min(100, Math.round(m * 100) / 100) : lim.maxUsd;
    const conv = o.conversationId || this.#d.newConversation(`Overnight: ${title}`.slice(0, 120), workspace);
    const id = Number(
      this.#db
        .prepare("INSERT INTO overnight_runs (title, workspace, conversation_id, steps, status, run_now, stop_on_fail, max_usd, created_at) VALUES (?, ?, ?, ?, 'waiting', ?, ?, ?, ?)")
        .run(title, workspace, conv, JSON.stringify(steps), o.now === true ? 1 : 0, o.stopOnFail === false ? 0 : 1, maxUsd, this.#iso()).lastInsertRowid,
    );
    return this.get(id)!;
  }

  /** Stops a run: the running step is stopped, the checkpoint stays (Resume carries on from it). */
  stop(id: number): OvernightRun {
    const r = this.#need(id);
    if (r.status === 'done' || r.status === 'stopped') return r;
    if (r.jobId !== null) this.#d.jobs?.stop(r.jobId);
    this.#db.prepare("UPDATE overnight_runs SET status = 'stopped', why = 'stopped', job_id = NULL, ended_at = ? WHERE id = ?").run(this.#iso(), id);
    return this.get(id)!;
  }

  /** Resumes a paused, failed or stopped run from its checkpoint (the next step not done). */
  resume(id: number, o: { now?: boolean } = {}): OvernightRun {
    const r = this.#need(id);
    if (r.status === 'running' || r.status === 'waiting') return r;
    if (r.next >= r.steps.length) throw new OvernightError(409, en('Every step of this run is done.'));
    this.#db.prepare("UPDATE overnight_runs SET status = 'waiting', why = '', run_now = ?, cpu_strikes = 0, ended_at = NULL, reported = 0 WHERE id = ?").run(o.now === false ? 0 : 1, id);
    return this.get(id)!;
  }

  remove(id: number): boolean {
    const r = this.get(id);
    if (r && (r.status === 'running' || r.status === 'waiting')) throw new OvernightError(409, en('Stop the run first.'));
    return this.#db.prepare('DELETE FROM overnight_runs WHERE id = ?').run(id).changes > 0;
  }

  /** Spent since the run started (the month's spend now minus at its start). */
  #spent(r: Row): number {
    const s = this.#d.settings();
    const month = spentNow(this.#d.usage, this.#d.now(), s.timeZone).month;
    const base = r.spend_base === null || r.spend_base === undefined ? month : Number(r.spend_base);
    return Math.max(0, Math.round((month - base) * 100) / 100);
  }

  /** The reminder tick: start what may start, watch the limits, write the morning report. */
  tick(now: Date = this.#d.now()): void {
    const lim = overnightLimits(this.#d.settings());
    for (const row of this.#db.prepare("SELECT * FROM overnight_runs WHERE status IN ('waiting', 'running') ORDER BY id").all() as Row[]) {
      const r = toRun(row);
      if (r.status === 'running' && r.jobId !== null) {
        this.#watch(row, r, lim);
        continue;
      }
      if (r.status === 'waiting' && !r.now && !this.#d.quiet(now)) continue;
      // One overnight step at a time on this server.
      if (this.#live.size) continue;
      this.#startStep(row, r, lim);
    }
    this.#maybeReport(now, lim.reportAt);
  }

  #watch(row: Row, r: OvernightRun, lim: ReturnType<typeof overnightLimits>): void {
    const spent = this.#spent(row);
    if (spent !== r.spentUsd) this.#db.prepare('UPDATE overnight_runs SET spent_usd = ? WHERE id = ?').run(spent, r.id);
    if (r.maxUsd > 0 && spent > r.maxUsd) return this.#halt(r, 'cost');
    const load = this.#d.load?.() ?? 0;
    const strikes = load > lim.cpuStopPct ? Number(row.cpu_strikes) + 1 : 0;
    this.#db.prepare('UPDATE overnight_runs SET cpu_strikes = ? WHERE id = ?').run(strikes, r.id);
    if (strikes >= OVERNIGHT.cpuStrikes) this.#halt(r, 'cpu');
  }

  /** A hard stop: the step is stopped, the run pauses with the reason (Resume carries on from the checkpoint). */
  #halt(r: OvernightRun, why: RunWhy): void {
    this.#db.prepare("UPDATE overnight_runs SET status = 'paused', why = ?, ended_at = ? WHERE id = ?").run(why, this.#iso(), r.id);
    if (r.jobId !== null) this.#d.jobs?.stop(r.jobId);
  }

  #startStep(row: Row, r: OvernightRun, lim: ReturnType<typeof overnightLimits>): void {
    if (r.next >= r.steps.length) {
      this.#db.prepare("UPDATE overnight_runs SET status = 'done', why = '', job_id = NULL, ended_at = ? WHERE id = ?").run(this.#iso(), r.id);
      return;
    }
    const jobs = this.#d.jobs;
    if (!jobs) return;
    const step = r.steps[r.next];
    const at = this.#iso();
    let started: { job: Job; done: Promise<Job> };
    try {
      started = jobs.start({
        conversationId: r.conversationId,
        workspace: r.workspace,
        label: `Overnight ${r.next + 1}/${r.steps.length}: ${step.label}`,
        command: `${capPrefix(lim.cores)}sh -c ${shq(step.command)}`,
        recoveryIntent: { kind: 'command', command: step.command },
        timeoutMs: step.minutes * 60_000,
        env: capEnv(lim.cores),
        quiet: true,
      });
    } catch {
      // The jobs strip is full (three jobs at once): try again on a later tick.
      return;
    }
    const base = row.spend_base === null || row.spend_base === undefined ? spentNow(this.#d.usage, this.#d.now(), this.#d.settings().timeZone).month : Number(row.spend_base);
    this.#db.prepare("UPDATE overnight_runs SET status = 'running', why = '', job_id = ?, started_at = COALESCE(started_at, ?), spend_base = ?, cpu_strikes = 0 WHERE id = ?").run(started.job.id, at, base, r.id);
    const i = r.next;
    const p = started.done
      .then((job) => this.#stepEnded(r.id, i, job, at))
      .catch((err: Error) => console.warn(`overnight: ${err.message}`))
      .finally(() => this.#live.delete(r.id));
    this.#live.set(r.id, p);
  }

  /** The checkpoint: the step's result is saved and the run moves on (or pauses). */
  #stepEnded(id: number, i: number, job: Job, startedAt: string): void {
    const row = this.#db.prepare('SELECT * FROM overnight_runs WHERE id = ?').get(id) as Row | undefined;
    if (!row) return;
    const r = toRun(row);
    const status: StepResult['status'] = job.status === 'ok' ? 'ok' : job.status === 'stopped' || job.status === 'interrupted' ? 'stopped' : 'failed';
    const results = [...r.results.filter((x) => x.i !== i), { i, status, exitCode: job.exitCode, jobId: job.id, startedAt, endedAt: job.endedAt ?? this.#iso(), tail: job.tail.slice(-OVERNIGHT.tail) }];
    const at = this.#iso();
    // A stopped step (his Stop, a limit) stays the next step: Resume runs it again.
    const next = status === 'ok' || (status === 'failed' && !r.stopOnFail) ? i + 1 : i;
    this.#db.prepare('UPDATE overnight_runs SET results = ?, next_step = ?, job_id = NULL, checkpoint_at = ?, spent_usd = ? WHERE id = ?').run(JSON.stringify(results), next, at, this.#spent(row), id);
    if (r.status !== 'running') return; // paused or stopped meanwhile: the reason is already saved
    if (status === 'failed' && r.stopOnFail) this.#db.prepare("UPDATE overnight_runs SET status = 'failed', why = 'failed-step', ended_at = ? WHERE id = ?").run(at, id);
    else if (status === 'stopped') this.#db.prepare("UPDATE overnight_runs SET status = 'stopped', why = 'stopped', ended_at = ? WHERE id = ?").run(at, id);
    else if (next >= r.steps.length) this.#db.prepare("UPDATE overnight_runs SET status = 'done', why = '', ended_at = ? WHERE id = ?").run(at, id);
  }

  /** Waits for the running steps (tests). */
  async idle(): Promise<void> {
    while (this.#live.size) await Promise.allSettled([...this.#live.values()]);
  }

  // ---- the morning report --------------------------------------------------------------------------

  reports(limit = 7): MorningReport[] {
    return (this.#db.prepare('SELECT * FROM overnight_reports ORDER BY id DESC LIMIT ?').all(limit) as Row[]).map((r) => ({ id: Number(r.id), day: String(r.day), at: String(r.at), ...json<Pick<MorningReport, 'lines' | 'text'>>(r.body, { lines: [], text: '' }) }));
  }

  /** The report's lines: runs not reported yet that ran or ended, and batches that ended since the last report. */
  buildReport(now: Date = this.#d.now()): Omit<MorningReport, 'id' | 'day' | 'at'> {
    const last = (this.#db.prepare('SELECT at FROM overnight_reports ORDER BY id DESC LIMIT 1').get() as { at?: string } | undefined)?.at ?? new Date(now.getTime() - 86_400_000).toISOString();
    const lines: MorningReport['lines'] = [];
    for (const row of this.#db.prepare("SELECT * FROM overnight_runs WHERE reported = 0 AND started_at IS NOT NULL AND status <> 'waiting' ORDER BY id").all() as Row[]) {
      const r = toRun(row);
      const done = r.results.filter((x) => x.status === 'ok').length;
      const failed = r.results.filter((x) => x.status === 'failed').map((x) => r.steps[x.i]?.label ?? `#${x.i + 1}`).join(', ');
      lines.push({ kind: 'run', title: r.title, status: r.status, ...(r.why ? { why: r.why } : {}), done, total: r.steps.length, usd: r.spentUsd, ...(r.next < r.steps.length ? { next: r.steps[r.next].label } : {}), ...(failed ? { failed } : {}) });
    }
    for (const b of this.#d.batches?.(last) ?? []) lines.push({ kind: 'batch', title: b.title, status: b.status, ...(b.note ? { why: b.note } : {}), done: b.made, total: b.count, usd: b.usd });
    return { lines, text: reportText(lines) };
  }

  #maybeReport(now: Date, reportAt: string): void {
    const s = this.#d.settings();
    const p = zonedParts(now, s.timeZone);
    const [h, m] = reportAt.split(':').map(Number);
    if (p.h * 60 + p.mi < h * 60 + m) return;
    const day = periodStarts(now, s.timeZone).day;
    if (this.#db.prepare('SELECT 1 FROM overnight_reports WHERE day = ?').get(day)) return;
    // Only a morning with something to say gets a report (and only once that day).
    const rep = this.buildReport(now);
    if (!rep.lines.length) return;
    this.#db.prepare('INSERT INTO overnight_reports (day, at, body) VALUES (?, ?, ?)').run(day, now.toISOString(), JSON.stringify(rep));
    this.#db.prepare("UPDATE overnight_runs SET reported = 1 WHERE reported = 0 AND started_at IS NOT NULL AND status NOT IN ('waiting', 'running')").run();
    const conv = (this.#db.prepare('SELECT conversation_id FROM overnight_runs ORDER BY id DESC LIMIT 1').get() as { conversation_id?: string } | undefined)?.conversation_id ?? '';
    this.#d.notify(en('Your morning report'), rep.text, conv);
  }
}

const WHY: Record<string, string> = { 'failed-step': 'a step failed', cpu: 'the server was too busy (CPU limit)', cost: 'it reached its cost limit', restart: 'the server restarted', stopped: 'it was stopped', busy: 'the jobs strip was full' };

/** The report in plain English (her tool and the notification; the page words each line itself). */
export function reportText(lines: MorningReport['lines']): string {
  if (!lines.length) return 'Nothing ran overnight.';
  return lines
    .map((l) => {
      if (l.kind === 'batch') return `Pictures "${l.title}": ${l.done} of ${l.total} made${l.usd ? `, $${l.usd.toFixed(2)}` : ''}${l.why ? ` (${l.why})` : ''}.`;
      const state = l.status === 'done' ? 'finished' : l.status === 'running' ? 'still running' : `${l.status}${l.why ? `: ${WHY[l.why] ?? l.why}` : ''}`;
      return `"${l.title}": ${state}, ${l.done} of ${l.total} steps done${l.failed ? `, failed: ${l.failed}` : ''}${l.usd ? `, $${l.usd.toFixed(2)} spent` : ''}${l.next && l.status !== 'done' ? `. Next: ${l.next}` : ''}.`;
    })
    .join('\n');
}

/** One line per run for her tool. */
export function runLine(r: OvernightRun): string {
  const done = r.results.filter((x) => x.status === 'ok').length;
  return `#${r.id} "${r.title}" (${r.workspace}): ${r.status}${r.why ? ` (${WHY[r.why] ?? r.why})` : ''}, ${done} of ${r.steps.length} steps done${r.next < r.steps.length ? `, next: ${r.steps[r.next].label}` : ''}${r.spentUsd ? `, $${r.spentUsd.toFixed(2)} spent` : ''}.`;
}
