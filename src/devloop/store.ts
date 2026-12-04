// T212 group A (owner, 2026-12-04; docs/DEV_LOOP.md): the dev loop's own tables and limits, in the
// space's own database (app.store.db, next to the build loop's tables in src/build/store.ts). Rows
// point at build runs and projects by id; nothing here copies the board, the brief or the worktrees.
//   build_redgreen   C1: each check run of a card build (red before, rounds, green at the end)
//   build_crew       C16: the planner, coder, tester and reviewer of a card, each with its own chat
//                    and worktree
//   dev_prefs        per project: test first on or off
//   dev_profiles     C9: CPU, memory and counter profiles with their numbers and flame graph
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from '../chat.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import type { Settings } from '../settings.ts';

export const DEVLOOP_SCHEMA = defineSchema('dev-loop', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS build_redgreen (
    id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL, project_id INTEGER NOT NULL,
    round INTEGER NOT NULL, step TEXT NOT NULL, ok INTEGER NOT NULL, passed INTEGER, failed INTEGER,
    quote TEXT, at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS build_redgreen_run ON build_redgreen(run_id, id);
  CREATE TABLE IF NOT EXISTS build_crew (
    run_id INTEGER NOT NULL, role TEXT NOT NULL, conversation_id TEXT NOT NULL, worktree_id INTEGER,
    state TEXT NOT NULL, text TEXT, at TEXT NOT NULL, PRIMARY KEY (run_id, role)
  );
  CREATE TABLE IF NOT EXISTS dev_prefs (project_id INTEGER PRIMARY KEY, test_first INTEGER NOT NULL DEFAULT 0, debug_chat TEXT, profile_chat TEXT);
  CREATE TABLE IF NOT EXISTS dev_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, kind TEXT NOT NULL,
    command TEXT NOT NULL, label TEXT NOT NULL, state TEXT NOT NULL, unit TEXT NOT NULL DEFAULT 'ms',
    total REAL, samples INTEGER, top TEXT, flame TEXT, counters TEXT, compare_to INTEGER,
    conversation_id TEXT, job_id INTEGER, error TEXT, created_at TEXT NOT NULL, ended_at TEXT
  );
  CREATE INDEX IF NOT EXISTS dev_profiles_project ON dev_profiles(project_id, id);`);
});

/** The dev loop's database (the space's own; created on first use). */
export function devDb(app: Pick<AppContext, 'store'>): DatabaseSync {
  ensureSchema(app.store.db, DEVLOOP_SCHEMA);
  return app.store.db;
}

export type Row = Record<string, string | number | null>;

/** The owner's limits for debugging, profiling and test-first builds (Settings → Projects & building). */
export interface DevLoopSettings {
  /** Longest a debug session may run, in minutes (then the adapter and the program are stopped). */
  debugMinutes?: number;
  /** Longest a profile run may take, in minutes. */
  profileMinutes?: number;
  /** How many CPU cores a debug or profile run may use (Linux: pinned with taskset; elsewhere a lower priority). */
  cores?: number;
  /** How many fix rounds a test-first build gets to turn the tests green. */
  testFirstRounds?: number;
}

export const DEVLOOP_DEFAULTS: Required<DevLoopSettings> = { debugMinutes: 10, profileMinutes: 5, cores: 2, testFirstRounds: 3 };
const RANGE: Record<keyof DevLoopSettings, [number, number]> = { debugMinutes: [1, 60], profileMinutes: [1, 30], cores: [1, 8], testFirstRounds: [1, 6] };

/** The limits now (defaults for anything not set, clamped to the allowed range). */
export function devLimits(s: Pick<Settings, 'devLoop'>): Required<DevLoopSettings> {
  const cur = (s.devLoop ?? {}) as DevLoopSettings;
  const out = { ...DEVLOOP_DEFAULTS };
  for (const k of Object.keys(RANGE) as (keyof DevLoopSettings)[]) {
    const v = Number(cur[k]);
    if (cur[k] !== undefined && Number.isFinite(v)) out[k] = Math.round(Math.min(RANGE[k][1], Math.max(RANGE[k][0], v)));
  }
  return out;
}

/** A checked patch of the limits (throws DevError on a bad value). */
export function cleanDevLimits(v: unknown, cur: Pick<Settings, 'devLoop'>): DevLoopSettings {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new DevError('Send the limits as an object.');
  const next: DevLoopSettings = { ...(cur.devLoop ?? {}) };
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    if (!(k in RANGE)) continue;
    const n = Number(raw);
    const [lo, hi] = RANGE[k as keyof DevLoopSettings];
    if (!Number.isFinite(n) || n < lo || n > hi) throw new DevError(`${k} must be a number from ${lo} to ${hi}.`);
    next[k as keyof DevLoopSettings] = Math.round(n);
  }
  return next;
}

export function testFirst(app: Pick<AppContext, 'store'>, projectId: number): boolean {
  const r = devDb(app).prepare('SELECT test_first FROM dev_prefs WHERE project_id = ?').get(projectId) as Row | undefined;
  return Number(r?.test_first ?? 0) === 1;
}

export function setTestFirst(app: Pick<AppContext, 'store'>, projectId: number, on: boolean): boolean {
  devDb(app).prepare('INSERT INTO dev_prefs (project_id, test_first) VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET test_first = excluded.test_first').run(projectId, on ? 1 : 0);
  return on;
}

/** The project's own chat for debug sessions or profile runs (made once; a new one if it was deleted). */
export function devChat(app: AppContext, projectId: number, which: 'debug' | 'profile', make: () => string): string {
  const col = which === 'debug' ? 'debug_chat' : 'profile_chat';
  const r = devDb(app).prepare(`SELECT ${col} AS c FROM dev_prefs WHERE project_id = ?`).get(projectId) as Row | undefined;
  if (r?.c && app.store.getConversation(String(r.c))) return String(r.c);
  const id = make();
  devDb(app).prepare(`INSERT INTO dev_prefs (project_id, ${col}) VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET ${col} = excluded.${col}`).run(projectId, id);
  return id;
}

/** A refusal or a bad value (the routes answer 400, or the status given). */
export class DevError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function jsonOf<T>(v: unknown, d: T): T {
  if (v === null || v === undefined || v === '') return d;
  try {
    return JSON.parse(String(v)) as T;
  } catch {
    return d;
  }
}

export const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** A project's dev-loop rows go with it. */
export function dropDevLoop(app: Pick<AppContext, 'store'>, projectId: number): void {
  const db = devDb(app);
  for (const t of ['build_redgreen', 'dev_prefs', 'dev_profiles']) db.prepare(`DELETE FROM ${t} WHERE project_id = ?`).run(projectId);
}
