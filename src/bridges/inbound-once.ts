// T92 (3.56.1): every message that comes in from Discord or Telegram is handled at most once per
// companion. A message the gateway (or the Bot API) delivers twice, one a stale connection still
// carries after a reconnect, or one Telegram hands out again after Sara restarted (its offset is
// only confirmed on the next poll) starts no second turn. The ids are kept in the companion's own
// database for a few days (only the platform's message id, never the text), so a restart of Sara
// doesn't forget them; when the database can't be written, a list in memory still covers the run.
import type { AppContext } from '../chat.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';

/** How long a message id is remembered (redeliveries come within seconds or, after a restart, minutes). */
export const INBOUND_KEEP_MS = 3 * 24 * 3600_000;
const PRUNE_EVERY_MS = 3600_000;
const MEMORY_MAX = 5000;

const ready = new WeakSet<object>();
const pruned = new WeakMap<object, number>();
const memory = new WeakMap<object, Map<string, number>>();

type Db = AppContext['store']['db'];

/** D1: bridge message ids seen once (versioned: src/db-schema.ts). */
export const INBOUND_ONCE_SCHEMA = defineSchema('bridges-inbound-once', 1, (db) => {
  db.exec('CREATE TABLE IF NOT EXISTS bridge_inbound (bridge TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (bridge, id))');
});

function table(db: Db): void {
  if (ready.has(db)) return;
  ensureSchema(db, INBOUND_ONCE_SCHEMA);
  ready.add(db);
}

function inMemory(app: AppContext, key: string, now: number): boolean {
  const owner = (app.store ?? app) as object;
  let m = memory.get(owner);
  if (!m) memory.set(owner, (m = new Map()));
  if (m.has(key) && now - m.get(key)! < INBOUND_KEEP_MS) return false;
  m.set(key, now);
  // The oldest go first (a Map keeps insertion order).
  while (m.size > MEMORY_MAX) m.delete(m.keys().next().value!);
  return true;
}

/**
 * True the first time this companion sees `id` on `bridge` (then it is noted), false for a copy.
 * `bridge` names the bot as well as the app ("discord", "telegram:<bot id>"), so ids of two bots never meet.
 */
export function firstDelivery(app: AppContext, bridge: string, id: string): boolean {
  if (!id) return true;
  const now = app.now?.().getTime() ?? Date.now();
  // A copy delivered while the first is still being handled is caught here too (no await before the insert).
  try {
    const db = app.store.db;
    table(db);
    if (now - (pruned.get(db) ?? 0) > PRUNE_EVERY_MS) {
      pruned.set(db, now);
      db.prepare('DELETE FROM bridge_inbound WHERE at < ?').run(now - INBOUND_KEEP_MS);
    }
    const r = db.prepare('INSERT OR IGNORE INTO bridge_inbound (bridge, id, at) VALUES (?, ?, ?)').run(bridge, id, now) as { changes: number | bigint };
    return Number(r.changes) > 0;
  } catch {
    return inMemory(app, `${bridge}\u0000${id}`, now);
  }
}
