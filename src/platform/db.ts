// T208 D: the platform tables (the space's own database) and the per-project JSON values. Kept apart
// from common.ts with no heavy imports, so src/tools/coding.ts can read the project's secret names.
import type { AppContext } from '../chat.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';

export const PLATFORM_SCHEMA = defineSchema('platform', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS platform_config (
    project_id INTEGER NOT NULL, key TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, key)
  );
  CREATE TABLE IF NOT EXISTS platform_recipes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL,
    target TEXT NOT NULL, place TEXT NOT NULL, server TEXT, remote_dir TEXT, commands TEXT NOT NULL,
    artifacts TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS platform_builds (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, recipe_id INTEGER, kind TEXT NOT NULL,
    title TEXT NOT NULL, status TEXT NOT NULL, output TEXT NOT NULL DEFAULT '', artifacts TEXT NOT NULL DEFAULT '[]',
    job_id INTEGER, started_at TEXT NOT NULL, ended_at TEXT
  );
  CREATE INDEX IF NOT EXISTS platform_builds_project ON platform_builds(project_id, id);
  CREATE TABLE IF NOT EXISTS project_secrets (
    project_id INTEGER NOT NULL, name TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL, PRIMARY KEY (project_id, name)
  );`);
});

export const platformDb = (app: Pick<AppContext, 'store'>) => {
  ensureSchema(app.store.db, PLATFORM_SCHEMA);
  return app.store.db;
};

/** One JSON value per project and key (design, data, api, store, tour, mac). Project 0 holds the server-wide choices. */
export function getConfig<T>(app: Pick<AppContext, 'store'>, projectId: number, key: string): T | undefined {
  const r = platformDb(app).prepare('SELECT data FROM platform_config WHERE project_id = ? AND key = ?').get(projectId, key) as { data: string } | undefined;
  if (!r) return undefined;
  try {
    return JSON.parse(r.data) as T;
  } catch {
    return undefined;
  }
}
export function setConfig(app: Pick<AppContext, 'store' | 'now'>, projectId: number, key: string, value: unknown): void {
  platformDb(app).prepare('INSERT INTO platform_config (project_id, key, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(project_id, key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at').run(projectId, key, JSON.stringify(value), app.now().toISOString());
}

export const secretVaultKey = (projectId: number, name: string): string => `project-env:${projectId}:${name}`;
