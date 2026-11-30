// T171 (roadmap B10): the vectors of meaning search (src/tool-meaning.ts) kept in her own database,
// so a restart does not make them all again. A row belongs to one embedding model and one text:
// the key is the model's name, what the text is (a tool, a family, a research ask, small talk) and
// a hash of the exact text embedded. A tool whose name or description changes gets a new hash, so
// its old row is simply never read again; another embedding model has its own rows. Rows of other
// models and rows nobody has asked for in a month are dropped when a model's rows are first read.
import type { DatabaseSync } from 'node:sqlite';
import { defineSchema, ensureSchema } from './db-schema.ts';

export const TOOL_VECTORS_SCHEMA = defineSchema('tool-vectors', 1, (db) => {
  db.exec(`
CREATE TABLE IF NOT EXISTS tool_vectors (
  model TEXT NOT NULL,
  kind TEXT NOT NULL,
  sig TEXT NOT NULL,
  vec BLOB NOT NULL,
  seen_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (model, kind, sig)
);
`);
});

/** How long a row nobody asked for is kept (ms). */
export const TOOL_VECTORS_KEEP_MS = 30 * 24 * 3_600_000;

const toBlob = (v: Float32Array): Uint8Array => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
const fromBlob = (b: Uint8Array): Float32Array => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

export class ToolVectorStore {
  readonly #db: DatabaseSync;
  readonly #now: () => number;

  constructor(db: DatabaseSync, now: () => number = Date.now) {
    this.#db = db;
    this.#now = now;
    ensureSchema(db, TOOL_VECTORS_SCHEMA);
  }

  /**
   * Every row of `model`, keyed `kind\0sig`. Drops the rows of other models (the job moved to
   * another model) and rows not asked for in TOOL_VECTORS_KEEP_MS (a tool that changed or left).
   */
  load(model: string): Map<string, Float32Array> {
    this.#db.prepare('DELETE FROM tool_vectors WHERE model <> ? OR seen_at < ?').run(model, this.#now() - TOOL_VECTORS_KEEP_MS);
    const rows = this.#db.prepare('SELECT kind, sig, vec FROM tool_vectors WHERE model = ?').all(model) as { kind: string; sig: string; vec: Uint8Array }[];
    return new Map(rows.map((r) => [`${r.kind}\0${r.sig}`, fromBlob(r.vec)]));
  }

  /** New vectors, and rows that were read again (`seen`, keyed `kind\0sig`): their time moves up. */
  save(model: string, put: { kind: string; sig: string; vec: Float32Array }[], seen: string[] = []): void {
    if (!put.length && !seen.length) return;
    const at = this.#now();
    const ins = this.#db.prepare('INSERT INTO tool_vectors (model, kind, sig, vec, seen_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(model, kind, sig) DO UPDATE SET vec = excluded.vec, seen_at = excluded.seen_at');
    const touch = this.#db.prepare('UPDATE tool_vectors SET seen_at = ? WHERE model = ? AND kind = ? AND sig = ?');
    this.#db.exec('BEGIN');
    try {
      for (const p of put) ins.run(model, p.kind, p.sig, toBlob(p.vec), at);
      for (const k of seen) {
        const [kind, sig] = k.split('\0') as [string, string];
        touch.run(at, model, kind, sig);
      }
      this.#db.exec('COMMIT');
    } catch (err) {
      this.#db.exec('ROLLBACK');
      throw err;
    }
  }

  /** Forgets a model's rows (its vectors came back another size: the model itself changed). */
  drop(model: string): void {
    this.#db.prepare('DELETE FROM tool_vectors WHERE model = ?').run(model);
  }
}
