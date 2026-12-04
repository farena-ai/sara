// T207 B (owner, 2026-12-02): shipping a coding project. One store per owner space (her store.db):
// each project's shipping choices (CI watch, package upkeep, the release recipe), its deploy targets,
// the uptime checks and the history of every run (CI failures with their log, package checks and
// updates, releases, deploys, rollbacks, problems found by the uptime checks). A project is a
// workspace (its folder name). Nothing here runs anything; src/shipping/*.ts do.
import type { DatabaseSync } from 'node:sqlite';
import { defineSchema, ensureSchema } from '../db-schema.ts';

export const SHIPPING_SCHEMA = defineSchema('shipping', 1, (db) => {
  db.exec(`
CREATE TABLE IF NOT EXISTS ship_projects (
  workspace TEXT PRIMARY KEY, config TEXT NOT NULL DEFAULT '{}', state TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ship_targets (
  id INTEGER PRIMARY KEY AUTOINCREMENT, workspace TEXT NOT NULL, name TEXT NOT NULL, server TEXT NOT NULL,
  commands TEXT NOT NULL, health_url TEXT, rollback TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ship_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, workspace TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT, status TEXT NOT NULL,
  title TEXT NOT NULL, output TEXT NOT NULL DEFAULT '', data TEXT NOT NULL DEFAULT '{}', started_at TEXT NOT NULL, ended_at TEXT
);
CREATE INDEX IF NOT EXISTS ship_runs_ws ON ship_runs(workspace, kind, id);
CREATE TABLE IF NOT EXISTS ship_monitors (
  id INTEGER PRIMARY KEY AUTOINCREMENT, workspace TEXT, url TEXT NOT NULL, every_min INTEGER NOT NULL,
  paused INTEGER NOT NULL DEFAULT 0, log TEXT, state TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
);`);
});

export type RunKind = 'ci' | 'packages' | 'update' | 'release' | 'publish' | 'deploy' | 'rollback' | 'uptime' | 'log' | /* T212 B */ 'prwatch' | 'rerun' | 'scan';
export type RunStatus = 'waiting' | 'running' | 'ok' | 'failed' | 'declined' | 'open' | 'fixed';

export interface ShipRun {
  id: number;
  workspace: string;
  kind: RunKind;
  /** What it was about: a target id, a monitor id, a tag, a CI run id. */
  ref: string | null;
  status: RunStatus;
  title: string;
  output: string;
  data: Record<string, unknown>;
  startedAt: string;
  endedAt: string | null;
}

export interface ReleaseRecipe {
  /** Which part of the version goes up by default. */
  bump: 'patch' | 'minor' | 'major';
  /** The changelog file the notes go into ('' = none). */
  changelog: string;
  /** Tags are this plus the version ("v1.2.3"). */
  tagPrefix: string;
  /** Publish: push the branch and the tag. */
  push: boolean;
  /** Publish: also a GitHub release with the notes (needs GitHub connected and a github.com remote). */
  githubRelease: boolean;
}
export const DEFAULT_RECIPE: ReleaseRecipe = { bump: 'patch', changelog: 'CHANGELOG.md', tagPrefix: 'v', push: true, githubRelease: false };

export interface ShipConfig {
  ci?: { on: boolean; repo?: string; branch?: string };
  packages?: { weekly: boolean };
  release?: ReleaseRecipe;
  /** T212 C11: each deploy target's kind and fields, by target id (src/shipping/deploy-kinds.ts). */
  deployKinds?: Record<string, import('./deploy-kinds.ts').DeployExtras>;
}

export interface CiRunInfo { id: number; name: string; conclusion: string | null; url: string; number: number; branch: string; at: string }
export interface ShipState {
  ci?: { lastCheck?: string; seen?: number; failing?: boolean; last?: CiRunInfo; error?: string };
  packages?: { lastCheck?: string; runId?: number };
}

export interface DeployTarget {
  id: number;
  workspace: string;
  name: string;
  /** The SSH server's id (src/ssh.ts). */
  server: string;
  commands: string[];
  healthUrl: string | null;
  rollback: string | null;
  createdAt: string;
}

export interface LogWatch {
  server: string;
  path: string;
  /** Lines that count as a problem (a plain word list, any of them, case-insensitive). */
  words: string[];
  /** When the owner OK'd reading it (the approval card); unset = not running yet. */
  approvedAt?: string;
}
export interface MonitorState {
  lastAt?: string;
  ok?: boolean;
  status?: number;
  ms?: number;
  error?: string;
  /** Since when it has been down (unset while up). */
  downSince?: string;
  /** The open problem's run id (a notice was sent; cleared when it is up again). */
  incident?: number;
  /** The log's last lines already seen (hashes), so only new lines count. */
  seen?: string[];
  logAt?: string;
  logError?: string;
}
export interface Monitor {
  id: number;
  workspace: string | null;
  url: string;
  everyMin: number;
  paused: boolean;
  log: LogWatch | null;
  state: MonitorState;
  createdAt: string;
}

const json = <T>(v: unknown, fallback: T): T => {
  try {
    return typeof v === 'string' && v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
};
const KEEP_RUNS = 200;

export class ShipStore {
  readonly db: DatabaseSync;
  readonly #now: () => Date;
  constructor(db: DatabaseSync, now: () => Date = () => new Date()) {
    this.db = db;
    this.#now = now;
    ensureSchema(db, SHIPPING_SCHEMA);
  }
  #iso(): string {
    return this.#now().toISOString();
  }

  // ---------------------------------------------------------------- projects
  config(workspace: string): ShipConfig {
    const r = this.db.prepare('SELECT config FROM ship_projects WHERE workspace = ?').get(workspace) as { config: string } | undefined;
    return json<ShipConfig>(r?.config, {});
  }
  state(workspace: string): ShipState {
    const r = this.db.prepare('SELECT state FROM ship_projects WHERE workspace = ?').get(workspace) as { state: string } | undefined;
    return json<ShipState>(r?.state, {});
  }
  #put(workspace: string, config: ShipConfig, state: ShipState): void {
    this.db.prepare('INSERT INTO ship_projects (workspace, config, state, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(workspace) DO UPDATE SET config = excluded.config, state = excluded.state, updated_at = excluded.updated_at').run(workspace, JSON.stringify(config), JSON.stringify(state), this.#iso());
  }
  setConfig(workspace: string, patch: ShipConfig): ShipConfig {
    const next = { ...this.config(workspace), ...patch };
    this.#put(workspace, next, this.state(workspace));
    return next;
  }
  setState(workspace: string, patch: ShipState): ShipState {
    const next = { ...this.state(workspace), ...patch };
    this.#put(workspace, this.config(workspace), next);
    return next;
  }
  /** Every project with something set. */
  projects(): string[] {
    return (this.db.prepare('SELECT workspace FROM ship_projects ORDER BY workspace').all() as { workspace: string }[]).map((r) => r.workspace);
  }

  // ---------------------------------------------------------------- runs
  addRun(r: { workspace: string; kind: RunKind; ref?: string | null; status: RunStatus; title: string; output?: string; data?: Record<string, unknown> }): ShipRun {
    const id = Number(this.db.prepare('INSERT INTO ship_runs (workspace, kind, ref, status, title, output, data, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(r.workspace, r.kind, r.ref ?? null, r.status, r.title.slice(0, 300), (r.output ?? '').slice(0, 40_000), JSON.stringify(r.data ?? {}), this.#iso()).lastInsertRowid);
    this.db.prepare('DELETE FROM ship_runs WHERE workspace = ? AND id NOT IN (SELECT id FROM ship_runs WHERE workspace = ? ORDER BY id DESC LIMIT ?)').run(r.workspace, r.workspace, KEEP_RUNS);
    return this.run(id)!;
  }
  updateRun(id: number, patch: { status?: RunStatus; output?: string; data?: Record<string, unknown>; title?: string; ended?: boolean }): ShipRun | undefined {
    const cur = this.run(id);
    if (!cur) return undefined;
    const status = patch.status ?? cur.status;
    const output = (patch.output ?? cur.output).slice(-40_000);
    const data = patch.data ? { ...cur.data, ...patch.data } : cur.data;
    const ended = patch.ended ? this.#iso() : cur.endedAt;
    this.db.prepare('UPDATE ship_runs SET status = ?, output = ?, data = ?, title = ?, ended_at = ? WHERE id = ?').run(status, output, JSON.stringify(data), (patch.title ?? cur.title).slice(0, 300), ended, id);
    return this.run(id);
  }
  run(id: number): ShipRun | undefined {
    const r = this.db.prepare('SELECT * FROM ship_runs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? toRun(r) : undefined;
  }
  runs(workspace: string | null, kinds?: RunKind[], limit = 30): ShipRun[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (workspace !== null) {
      where.push('workspace = ?');
      args.push(workspace);
    }
    if (kinds?.length) {
      where.push(`kind IN (${kinds.map(() => '?').join(', ')})`);
      args.push(...kinds);
    }
    const sql = `SELECT * FROM ship_runs${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`;
    return (this.db.prepare(sql).all(...args, limit) as Record<string, unknown>[]).map(toRun);
  }

  // ---------------------------------------------------------------- deploy targets
  targets(workspace: string): DeployTarget[] {
    return (this.db.prepare('SELECT * FROM ship_targets WHERE workspace = ? ORDER BY id').all(workspace) as Record<string, unknown>[]).map(toTarget);
  }
  target(id: number): DeployTarget | undefined {
    const r = this.db.prepare('SELECT * FROM ship_targets WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? toTarget(r) : undefined;
  }
  addTarget(t: Omit<DeployTarget, 'id' | 'createdAt'>): DeployTarget {
    const id = Number(this.db.prepare('INSERT INTO ship_targets (workspace, name, server, commands, health_url, rollback, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(t.workspace, t.name, t.server, JSON.stringify(t.commands), t.healthUrl, t.rollback, this.#iso()).lastInsertRowid);
    return this.target(id)!;
  }
  updateTarget(id: number, t: Omit<DeployTarget, 'id' | 'createdAt' | 'workspace'>): DeployTarget | undefined {
    this.db.prepare('UPDATE ship_targets SET name = ?, server = ?, commands = ?, health_url = ?, rollback = ? WHERE id = ?').run(t.name, t.server, JSON.stringify(t.commands), t.healthUrl, t.rollback, id);
    return this.target(id);
  }
  removeTarget(id: number): boolean {
    return Number(this.db.prepare('DELETE FROM ship_targets WHERE id = ?').run(id).changes) > 0;
  }

  // ---------------------------------------------------------------- uptime checks
  monitors(workspace?: string | null): Monitor[] {
    const rows = (workspace === undefined ? this.db.prepare('SELECT * FROM ship_monitors ORDER BY id').all() : this.db.prepare('SELECT * FROM ship_monitors WHERE workspace IS ? ORDER BY id').all(workspace)) as Record<string, unknown>[];
    return rows.map(toMonitor);
  }
  monitor(id: number): Monitor | undefined {
    const r = this.db.prepare('SELECT * FROM ship_monitors WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? toMonitor(r) : undefined;
  }
  addMonitor(m: { workspace: string | null; url: string; everyMin: number; log: LogWatch | null }): Monitor {
    const id = Number(this.db.prepare('INSERT INTO ship_monitors (workspace, url, every_min, log, created_at) VALUES (?, ?, ?, ?, ?)').run(m.workspace, m.url, m.everyMin, m.log ? JSON.stringify(m.log) : null, this.#iso()).lastInsertRowid);
    return this.monitor(id)!;
  }
  updateMonitor(id: number, patch: { url?: string; everyMin?: number; paused?: boolean; log?: LogWatch | null; state?: MonitorState }): Monitor | undefined {
    const cur = this.monitor(id);
    if (!cur) return undefined;
    const log = patch.log === undefined ? cur.log : patch.log;
    this.db.prepare('UPDATE ship_monitors SET url = ?, every_min = ?, paused = ?, log = ?, state = ? WHERE id = ?').run(patch.url ?? cur.url, patch.everyMin ?? cur.everyMin, (patch.paused ?? cur.paused) ? 1 : 0, log ? JSON.stringify(log) : null, JSON.stringify(patch.state ?? cur.state), id);
    return this.monitor(id);
  }
  removeMonitor(id: number): boolean {
    return Number(this.db.prepare('DELETE FROM ship_monitors WHERE id = ?').run(id).changes) > 0;
  }
}

function toRun(r: Record<string, unknown>): ShipRun {
  return { id: Number(r.id), workspace: String(r.workspace), kind: String(r.kind) as RunKind, ref: (r.ref as string | null) ?? null, status: String(r.status) as RunStatus, title: String(r.title), output: String(r.output ?? ''), data: json<Record<string, unknown>>(r.data, {}), startedAt: String(r.started_at), endedAt: (r.ended_at as string | null) ?? null };
}
function toTarget(r: Record<string, unknown>): DeployTarget {
  return { id: Number(r.id), workspace: String(r.workspace), name: String(r.name), server: String(r.server), commands: json<string[]>(r.commands, []), healthUrl: (r.health_url as string | null) ?? null, rollback: (r.rollback as string | null) ?? null, createdAt: String(r.created_at) };
}
function toMonitor(r: Record<string, unknown>): Monitor {
  return { id: Number(r.id), workspace: (r.workspace as string | null) ?? null, url: String(r.url), everyMin: Number(r.every_min), paused: Number(r.paused) === 1, log: json<LogWatch | null>(r.log, null), state: json<MonitorState>(r.state, {}), createdAt: String(r.created_at) };
}

const stores = new WeakMap<DatabaseSync, ShipStore>();
/** The shipping store of this space (her store.db), made on first use. */
export function shipStore(app: { store: { db: DatabaseSync }; now: () => Date }): ShipStore {
  let s = stores.get(app.store.db);
  if (!s) {
    s = new ShipStore(app.store.db, () => app.now());
    stores.set(app.store.db, s);
  }
  return s;
}
