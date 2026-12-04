// T212 group G (owner, 2026-12-04; docs/PLATFORMS_AND_LANGUAGES.md): the limits of the long runs of
// phone apps, language packs, game projects and notebooks, and where their last results are kept.
//   - the Android emulator (C10): OFF until the owner turns it on; a time limit, a core cap, a memory cap;
//   - notebook kernels (C19): a time limit and at most 2 cores by default;
//   - game builds and checks (C18): Godot's headless export, the Lua lint and tests: a time limit.
// Every run also goes through src/devloop/capped.ts (taskset and nice on Linux, a lower priority and
// thread caps everywhere, the whole process tree stopped at the limit). The last results per project
// live in the platform's per-project config (src/platform/common.ts), so they go with the project.
import type { AppContext } from '../chat.ts';
import type { Settings } from '../settings.ts';
import { getConfig, setConfig } from '../platform/common.ts';

export interface LangSettings {
  /** The Android emulator may run on this server (opt-in: off by default). */
  emulator?: boolean;
  /** Longest an emulator session may run, in minutes (then it is stopped). */
  emulatorMinutes?: number;
  /** Memory the emulator may use, in MB. */
  emulatorMemoryMb?: number;
  /** Longest a notebook run (its kernel) may take, in minutes. */
  kernelMinutes?: number;
  /** Longest a game export, Lua lint or test run may take, in minutes. */
  buildMinutes?: number;
  /** CPU cores a run may use (Linux: pinned with taskset; elsewhere a lower priority and thread caps). */
  cores?: number;
}

export const LANG_DEFAULTS: Required<LangSettings> = { emulator: false, emulatorMinutes: 20, emulatorMemoryMb: 2048, kernelMinutes: 10, buildMinutes: 15, cores: 2 };
const RANGE: Record<Exclude<keyof LangSettings, 'emulator'>, [number, number]> = { emulatorMinutes: [5, 120], emulatorMemoryMb: [1024, 8192], kernelMinutes: [1, 60], buildMinutes: [1, 60], cores: [1, 8] };

/** The limits now (defaults for anything not set, clamped to the allowed range). */
export function langLimits(s: Pick<Settings, 'langs'>): Required<LangSettings> {
  const cur = (s.langs ?? {}) as LangSettings;
  const out = { ...LANG_DEFAULTS, emulator: cur.emulator === true };
  for (const k of Object.keys(RANGE) as (keyof typeof RANGE)[]) {
    const v = Number(cur[k]);
    if (cur[k] !== undefined && Number.isFinite(v)) out[k] = Math.round(Math.min(RANGE[k][1], Math.max(RANGE[k][0], v)));
  }
  return out;
}

/** A checked patch of the limits (throws LangError on a bad value). */
export function cleanLangLimits(v: unknown, cur: Pick<Settings, 'langs'>): LangSettings {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new LangError('Send the limits as an object.');
  const next: LangSettings = { ...(cur.langs ?? {}) };
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    if (k === 'emulator') {
      if (typeof raw !== 'boolean') throw new LangError('emulator must be true or false.');
      next.emulator = raw;
      continue;
    }
    if (!(k in RANGE)) continue;
    const n = Number(raw);
    const [lo, hi] = RANGE[k as keyof typeof RANGE];
    if (!Number.isFinite(n) || n < lo || n > hi) throw new LangError(`${k} must be a number from ${lo} to ${hi}.`);
    next[k as keyof typeof RANGE] = Math.round(n);
  }
  return next;
}

/** A refusal or a bad value (the routes answer 400, or the status given). */
export class LangError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** The last result of one kind of run of a project (lint, tests, export, notebook…). */
export interface LastRun {
  kind: string;
  ok: boolean;
  at: string;
  /** One plain line. */
  line: string;
  /** The details (findings, files…), small. */
  data?: Record<string, unknown>;
}

const KEY = 'langs-last';
export function lastRuns(app: AppContext, projectId: number): Record<string, LastRun> {
  return getConfig<Record<string, LastRun>>(app, projectId, KEY) ?? {};
}
export function saveLastRun(app: AppContext, projectId: number, run: LastRun): LastRun {
  const all = lastRuns(app, projectId);
  all[run.kind] = run;
  setConfig(app, projectId, KEY, all);
  return run;
}
