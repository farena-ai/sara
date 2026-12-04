// T208 group C (owner, 2026-12-03): the build loop's own tables, in the space's own database
// (app.store.db, like the board and the brief). One row per card build, per "point and say" mark,
// per done-means test link, per crash, per quality pass and finding, and the per-project choice of
// how cards are built (alone or architect → builder → reviewer). Nothing here copies the board, the
// brief or the worktrees: rows point at them by id.
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from '../chat.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import { en } from '../i18n.ts';

export const BUILD_SCHEMA = defineSchema('build-loop', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS build_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, task_id INTEGER NOT NULL,
    conversation_id TEXT NOT NULL, worktree_id INTEGER, mode TEXT NOT NULL, state TEXT NOT NULL,
    phase TEXT, round INTEGER NOT NULL DEFAULT 1, checks TEXT, preview TEXT, roles TEXT, notes TEXT,
    error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, ended_at TEXT
  );
  CREATE INDEX IF NOT EXISTS build_runs_project ON build_runs(project_id, id);
  CREATE INDEX IF NOT EXISTS build_runs_task ON build_runs(task_id, id);
  CREATE TABLE IF NOT EXISTS build_prefs (project_id INTEGER PRIMARY KEY, mode TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS build_marks (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, conversation_id TEXT,
    url TEXT NOT NULL, shot TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
    elements TEXT NOT NULL, note TEXT, target TEXT, state TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS build_test_links (
    project_id INTEGER NOT NULL, done_id TEXT NOT NULL, test TEXT NOT NULL, state TEXT NOT NULL,
    checked_at TEXT, detail TEXT, PRIMARY KEY (project_id, done_id)
  );
  CREATE TABLE IF NOT EXISTS build_crashes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, source TEXT NOT NULL,
    text TEXT NOT NULL, headline TEXT NOT NULL, frames TEXT NOT NULL, conversation_id TEXT,
    state TEXT NOT NULL, before TEXT, after TEXT, created_at TEXT NOT NULL, ended_at TEXT
  );
  CREATE INDEX IF NOT EXISTS build_crashes_project ON build_crashes(project_id, id);
  CREATE TABLE IF NOT EXISTS build_passes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, url TEXT NOT NULL,
    summary TEXT NOT NULL, shots TEXT NOT NULL, errors TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS build_findings (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, pass_id INTEGER NOT NULL,
    area TEXT NOT NULL, rule TEXT NOT NULL, severity TEXT NOT NULL, text TEXT NOT NULL, params TEXT,
    selector TEXT, state TEXT NOT NULL, conversation_id TEXT, created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS build_findings_project ON build_findings(project_id, pass_id);`);
});

/** The build loop's database (the space's own; created on first use). */
export function buildDb(app: Pick<AppContext, 'store'>): DatabaseSync {
  ensureSchema(app.store.db, BUILD_SCHEMA);
  return app.store.db;
}

export type Row = Record<string, string | number | null>;

/** A JSON column read back (the fallback when empty or broken). */
export function json<T>(v: unknown, d: T): T {
  if (v === null || v === undefined || v === '') return d;
  try {
    return JSON.parse(String(v)) as T;
  } catch {
    return d;
  }
}

export const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** How cards of a project are built: by her alone, by three roles (architect, builder, reviewer) or, T212 C16, by a crew of four (planner, coder, tester, reviewer) each in its own worktree. */
export type BuildMode = 'solo' | 'roles' | 'crew';
export const BUILD_MODES: readonly BuildMode[] = ['solo', 'roles', 'crew'];

export function buildMode(app: Pick<AppContext, 'store'>, projectId: number): BuildMode {
  const r = buildDb(app).prepare('SELECT mode FROM build_prefs WHERE project_id = ?').get(projectId) as Row | undefined;
  return r?.mode === 'roles' || r?.mode === 'crew' ? r.mode : 'solo';
}

export function setBuildMode(app: Pick<AppContext, 'store'>, projectId: number, mode: unknown): BuildMode {
  if (!BUILD_MODES.includes(mode as BuildMode)) throw new BuildError(en('Pick how cards are built: alone or with three roles.'));
  buildDb(app).prepare('INSERT INTO build_prefs (project_id, mode) VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET mode = excluded.mode').run(projectId, String(mode));
  return mode as BuildMode;
}

/** A refusal or bad value (the routes answer 400, or the status given). */
export class BuildError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** A project's rows go with it (routes/planner.ts deletes a project; nothing is left behind). */
export function dropBuild(app: Pick<AppContext, 'store'>, projectId: number): void {
  const db = buildDb(app);
  for (const t of ['build_runs', 'build_prefs', 'build_marks', 'build_test_links', 'build_crashes', 'build_passes', 'build_findings']) db.prepare(`DELETE FROM ${t} WHERE project_id = ?`).run(projectId);
}
