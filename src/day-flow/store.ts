// T207 group C ("your day", docs/YOUR_DAY.md): one small database per person for quick capture, focus
// blocks, do-not-disturb, the day plan and the evening wrap-up. It lives in the person's own space
// (<space>/day/day.db; a household member's in their own folder), next to the journal, and is shared by
// that person's companions (do-not-disturb is about the person, not one companion). Nothing here calls
// a model or the network; the modules beside this one hold the rules.
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AppContext } from '../chat.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';

export const DAY_SCHEMA = defineSchema('day-flow', 1, (db) => {
  db.exec(`
CREATE TABLE IF NOT EXISTS captures (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, source TEXT NOT NULL, at TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'inbox', guess TEXT, guess_json TEXT, result TEXT, sorted_at TEXT);
CREATE INDEX IF NOT EXISTS captures_state ON captures (state, at);
CREATE TABLE IF NOT EXISTS focus (id INTEGER PRIMARY KEY AUTOINCREMENT, what TEXT NOT NULL, project TEXT, minutes INTEGER NOT NULL, started_at TEXT NOT NULL, ends_at TEXT NOT NULL, ended_at TEXT, state TEXT NOT NULL DEFAULT 'running', asked INTEGER NOT NULL DEFAULT 0, outcome TEXT, journal_id INTEGER, time_id INTEGER);
CREATE INDEX IF NOT EXISTS focus_state ON focus (state, started_at);
CREATE TABLE IF NOT EXISTS held (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, conv TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS blocks (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, title TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, task_id INTEGER, est_min INTEGER NOT NULL DEFAULT 30, guessed INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'draft', google_id TEXT);
CREATE INDEX IF NOT EXISTS blocks_day ON blocks (day, start);
CREATE TABLE IF NOT EXISTS wrap (day TEXT PRIMARY KEY, sent_at TEXT, conv TEXT, items_json TEXT NOT NULL DEFAULT '[]', line TEXT, journal_id INTEGER, done_at TEXT);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);
});

const OPEN = new Map<string, DayStore>();

/** The person's own folder: a household member's space, else the owner's (shared by the companions). */
export function personDir(app: Pick<AppContext, 'member' | 'dataDir' | 'companions'>): string {
  if (app.member) return app.dataDir;
  return app.companions?.dataDir ?? app.dataDir;
}

export class DayStore {
  readonly db: DatabaseSync;
  private constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    ensureSchema(this.db, DAY_SCHEMA);
  }

  /** The store of a person folder (one per folder in this process). */
  static open(dir: string): DayStore {
    let s = OPEN.get(dir);
    if (!s) {
      mkdirSync(join(dir, 'day'), { recursive: true });
      OPEN.set(dir, (s = new DayStore(join(dir, 'day', 'day.db'))));
    }
    return s;
  }

  /** The store only when it exists already (the quiet checks run everywhere; they never make one). */
  static peek(dir: string): DayStore | undefined {
    return OPEN.get(dir) ?? (existsSync(join(dir, 'day', 'day.db')) ? DayStore.open(dir) : undefined);
  }

  static closeFor(dir: string): void {
    const s = OPEN.get(dir);
    if (!s) return;
    OPEN.delete(dir);
    try {
      s.db.close();
    } catch {
      /* already closed */
    }
  }

  get<T>(key: string, fallback: T): T {
    const r = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined;
    if (!r) return fallback;
    try {
      return JSON.parse(r.value) as T;
    } catch {
      return fallback;
    }
  }

  set(key: string, value: unknown): void {
    if (value === undefined || value === null) this.db.prepare('DELETE FROM kv WHERE key = ?').run(key);
    else this.db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
  }
}

/** The person's day store (made on first use). */
export const dayStore = (app: Pick<AppContext, 'member' | 'dataDir' | 'companions'>): DayStore => DayStore.open(personDir(app));
/** The store if it exists (never makes one). */
export const dayStoreIfAny = (app: Pick<AppContext, 'member' | 'dataDir' | 'companions'>): DayStore | undefined => DayStore.peek(personDir(app));

/** Plain text for one line (no control characters, collapsed spaces, at most `n` characters). */
export const clip = (v: unknown, n: number): string =>
  String(v ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n);

export { DayError } from './settings.ts';
