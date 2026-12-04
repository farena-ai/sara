// T212 group G: how the long runs of this group start (the owner's "no runaway processes" rule). Every
// program runs through src/devloop/capped.ts (time limit, core cap, lower priority, thread caps, the
// whole tree stopped at the limit) and, when the project has a workspace, as an in-process job, so it
// shows in the jobs strip and the strip's Stop ends it. Tests swap `langDeps` for stand-ins: no real
// emulator, Godot, Lua or Jupyter ever runs in a test.
import { existsSync } from 'node:fs';
import type { AppContext } from '../chat.ts';
import { spawnCapped } from '../devloop/capped.ts';
import { findOnPath } from '../lsp.ts';
import type { Project } from '../planner.ts';
import { clip } from '../tools/types.ts';
import { cleanEnv } from '../worktrees.ts';

export interface CappedRun {
  code: number | null;
  out: string;
  /** 'time' when the time limit stopped it, 'stop' when it was stopped. */
  stoppedBy?: 'time' | 'stop';
}

export interface CappedOpts {
  cwd: string;
  cores: number;
  timeoutMs: number;
  signal?: AbortSignal;
  env?: Record<string, string>;
  /** Each line of output as it comes (the jobs strip's line). */
  onLine?: (line: string) => void;
  /** Keep at most this much output (the tail). */
  maxBytes?: number;
}

/** The real runner: spawnCapped, output collected (the tail kept). */
async function execCapped(cmd: string, args: string[], o: CappedOpts): Promise<CappedRun> {
  const env = cleanEnv(o.env ?? {});
  let c;
  try {
    c = spawnCapped(cmd, args, { cwd: o.cwd, env, cores: o.cores, timeoutMs: o.timeoutMs, ...(o.signal ? { signal: o.signal } : {}), stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    return { code: null, out: (err as Error).message };
  }
  const max = o.maxBytes ?? 200_000;
  let out = '';
  let partial = '';
  const take = (b: Buffer) => {
    const s = b.toString('utf8');
    out = (out + s).slice(-max);
    if (o.onLine) {
      const lines = (partial + s).split(/\r?\n/);
      partial = lines.pop() ?? '';
      for (const l of lines) if (l.trim()) o.onLine(clip(l, 300));
    }
  };
  c.child.stdout?.on('data', take);
  c.child.stderr?.on('data', take);
  c.child.once('error', (err) => {
    out += `\n${err.message}`;
  });
  const code = await c.exited;
  const why = c.stoppedBy();
  return { code, out, ...(why ? { stoppedBy: why } : {}) };
}

/** What the outside world looks like (tests swap these). */
export const langDeps = {
  exec: execCapped,
  which: (bin: string): string | undefined => findOnPath(bin),
  exists: (p: string): boolean => existsSync(p),
  platform: process.platform as string,
};

/** The first of these programs on PATH (its path), or undefined. */
export const firstOnPath = (...bins: string[]): string | undefined => {
  for (const b of bins) {
    const p = langDeps.which(b);
    if (p) return p;
  }
  return undefined;
};

/**
 * Runs `work` as a job of the project (the jobs strip shows it and its Stop works); without a
 * workspace or a job runner it still runs, with its own time limit. Returns the job id (or null) and
 * a promise of the work's result.
 */
export function asJob(app: AppContext, p: Project, conversationId: string, label: string, limitMs: number, work: (signal: AbortSignal, progress: (line: string) => void) => Promise<{ ok: boolean; output: string }>): { jobId: number | null; done: Promise<{ ok: boolean; output: string }> } {
  if (app.jobs && p.workspace) {
    try {
      let result: { ok: boolean; output: string } | undefined;
      const j = app.jobs.startTask({ conversationId, workspace: p.workspace, label, run: async (signal, progress) => (result = await work(signal, progress)) });
      return { jobId: j.job.id, done: j.done.then((job) => result ?? { ok: job.status === 'ok', output: job.tail }) };
    } catch {
      /* the strip is full (three jobs): it still runs, with its own limit */
    }
  }
  return { jobId: null, done: work(AbortSignal.timeout(limitMs + 30_000), () => {}) };
}

/** The line her report and the card use for a run that a limit stopped. */
export function stoppedLine(r: CappedRun, minutes: number): string | undefined {
  if (r.stoppedBy === 'time') return `It ran longer than the ${minutes}-minute limit, so it was stopped.`;
  if (r.stoppedBy === 'stop') return 'It was stopped.';
  return undefined;
}

/** The last lines of a run's output (for an error line). */
export const tail = (out: string, n = 3, max = 300): string => clip(out.trim().split(/\r?\n/).filter((l) => l.trim()).slice(-n).join(' '), max);
