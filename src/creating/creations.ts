// T207 item 21 (docs/CREATING.md "Everything she made"): one searchable list of everything she made,
// whatever made it: her pictures (take_photo through Grok Imagine, OpenAI images, ComfyUI or an image
// tool), media-studio edits and clips (ComfyUI), documents she wrote (make_document) and overnight
// batch pictures. Not a second store of the files: each row points at where the file already lives
// (an upload, a Library item, a made document) and keeps what made it: prompt, seed, engine, model, date.
//
// Rows come two ways: the makers record them as they finish (take_photo, the media studio, batches,
// make_document), and sync() picks up older ones from their own stores (her taken photos, media
// versions, made documents) once, so the list is whole from the first day.
//
// "Make another like this" re-runs through the same engine (src/creating/again.ts): pictures and clips
// only after the owner's OK (the approval card), because they spend money or GPU time.
//
// Table (additive, the space's own store.db): creations.
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from '../chat.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';

export const CREATION_KINDS = ['picture', 'video', 'document', 'audio', 'text'] as const;
export type CreationKind = (typeof CREATION_KINDS)[number];
export const CREATION_SOURCES = ['photo', 'media', 'document', 'batch', 'look', 'other'] as const;
export type CreationSource = (typeof CREATION_SOURCES)[number];
/** kept: in the list; pick: waiting on the morning pick page; favourite: kept and starred; discarded: hidden. */
export const CREATION_STATES = ['kept', 'pick', 'favourite', 'discarded'] as const;
export type CreationState = (typeof CREATION_STATES)[number];

export interface Creation {
  id: number;
  kind: CreationKind;
  source: CreationSource;
  /** What made it: grok, openai, comfyui, tool, documents. */
  engine: string;
  /** The model, workflow or format inside that engine. */
  model: string;
  prompt: string;
  seed: string | null;
  /** What the engine needs to make it again (the media studio's start picture and step). */
  params: Record<string, unknown>;
  /** Where the file is: an upload id ("<hash>.png"), "library:<id>" or "made:<id>". */
  ref: string;
  title: string;
  conversationId: string | null;
  batchId: number | null;
  state: CreationState;
  createdAt: string;
}

export type CreationIn = Omit<Creation, 'id' | 'state' | 'createdAt' | 'batchId' | 'conversationId' | 'seed' | 'title' | 'model' | 'params'> & Partial<Pick<Creation, 'state' | 'createdAt' | 'batchId' | 'conversationId' | 'seed' | 'title' | 'model' | 'params'>>;

export const CREATIONS = { pageSize: 60, maxPrompt: 2000, syncRows: 500 } as const;

const SCHEMA = defineSchema('creations', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS creations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, source TEXT NOT NULL, engine TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '', prompt TEXT NOT NULL DEFAULT '', seed TEXT, params TEXT NOT NULL DEFAULT '{}', ref TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
    conversation_id TEXT, batch_id INTEGER, state TEXT NOT NULL DEFAULT 'kept', created_at TEXT NOT NULL);
  CREATE UNIQUE INDEX IF NOT EXISTS creations_ref ON creations(source, ref);
  CREATE INDEX IF NOT EXISTS creations_batch ON creations(batch_id, id);
  CREATE INDEX IF NOT EXISTS creations_made ON creations(created_at);`);
});

type Row = Record<string, unknown>;
const toCreation = (r: Row): Creation => ({
  id: Number(r.id),
  kind: String(r.kind) as CreationKind,
  source: String(r.source) as CreationSource,
  engine: String(r.engine ?? ''),
  model: String(r.model ?? ''),
  prompt: String(r.prompt ?? ''),
  seed: r.seed === null || r.seed === undefined ? null : String(r.seed),
  params: parseParams(r.params),
  ref: String(r.ref),
  title: String(r.title ?? ''),
  conversationId: (r.conversation_id as string | null) ?? null,
  batchId: r.batch_id === null || r.batch_id === undefined ? null : Number(r.batch_id),
  state: String(r.state) as CreationState,
  createdAt: String(r.created_at),
});

function parseParams(v: unknown): Record<string, unknown> {
  try {
    const o = JSON.parse(String(v ?? '{}'));
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch {
    return {};
  }
}
const line = (s: unknown, max: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const tableExists = (db: DatabaseSync, name: string) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

export class CreationStore {
  readonly db: DatabaseSync;
  readonly #now: () => Date;
  /** Told after a change (the routes push nothing; the page reloads on its own actions). */
  constructor(db: DatabaseSync, now: () => Date = () => new Date()) {
    this.db = db;
    this.#now = now;
    ensureSchema(db, SCHEMA);
  }

  /** Records one thing she made (the same source and file twice is one row: the first one wins). */
  record(c: CreationIn): Creation {
    if (!(CREATION_KINDS as readonly string[]).includes(c.kind)) throw new Error(`Unknown kind ${c.kind}`);
    const ref = line(c.ref, 200);
    if (!ref) throw new Error('A creation needs the file it points at.');
    this.db
      .prepare('INSERT OR IGNORE INTO creations (kind, source, engine, model, prompt, seed, params, ref, title, conversation_id, batch_id, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(c.kind, c.source, line(c.engine, 40), line(c.model, 120), String(c.prompt ?? '').trim().slice(0, CREATIONS.maxPrompt), c.seed ?? null, JSON.stringify(c.params ?? {}).slice(0, 2000), ref, line(c.title, 200), c.conversationId ?? null, c.batchId ?? null, c.state ?? 'kept', c.createdAt ?? this.#now().toISOString());
    return toCreation(this.db.prepare('SELECT * FROM creations WHERE source = ? AND ref = ?').get(c.source, ref) as Row);
  }

  get(id: number): Creation | undefined {
    const r = this.db.prepare('SELECT * FROM creations WHERE id = ?').get(id) as Row | undefined;
    return r ? toCreation(r) : undefined;
  }

  /**
   * The list, newest first. `q` finds words in the prompt, title, engine and model; `kind` and
   * `engine` narrow it; discarded and still-to-pick ones only when asked for by `state`.
   */
  list(o: { q?: string; kind?: string; engine?: string; state?: string; batchId?: number; limit?: number; offset?: number } = {}): { items: Creation[]; total: number } {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (o.state && (CREATION_STATES as readonly string[]).includes(o.state)) {
      where.push('state = ?');
      args.push(o.state);
    } else where.push("state IN ('kept', 'favourite')");
    if (o.kind && (CREATION_KINDS as readonly string[]).includes(o.kind)) {
      where.push('kind = ?');
      args.push(o.kind);
    }
    if (o.engine) {
      where.push('engine = ?');
      args.push(line(o.engine, 40));
    }
    if (o.batchId !== undefined) {
      where.push('batch_id = ?');
      args.push(o.batchId);
    }
    for (const w of line(o.q, 200).toLowerCase().split(' ').filter(Boolean).slice(0, 8)) {
      where.push("lower(prompt || ' ' || title || ' ' || engine || ' ' || model) LIKE ? ESCAPE '\\'");
      args.push(`%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    }
    const sql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM creations ${sql}`).get(...args) as Row).n);
    const limit = Math.min(200, Math.max(1, Math.floor(o.limit ?? CREATIONS.pageSize)));
    const offset = Math.max(0, Math.floor(o.offset ?? 0));
    const items = (this.db.prepare(`SELECT * FROM creations ${sql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset) as Row[]).map(toCreation);
    return { items, total };
  }

  /** The engines that made something (for the page's pick-list). */
  engines(): string[] {
    return (this.db.prepare("SELECT DISTINCT engine FROM creations WHERE engine != '' ORDER BY engine").all() as Row[]).map((r) => String(r.engine));
  }

  byRef(source: CreationSource, ref: string): Creation | undefined {
    const r = this.db.prepare('SELECT * FROM creations WHERE source = ? AND ref = ?').get(source, ref) as Row | undefined;
    return r ? toCreation(r) : undefined;
  }

  /** Marks a row as one of a batch's results (and where it stands on the pick page). */
  tag(id: number, t: { batchId: number | null; state: CreationState }): Creation | undefined {
    this.db.prepare('UPDATE creations SET batch_id = ?, state = ? WHERE id = ?').run(t.batchId, t.state, id);
    return this.get(id);
  }

  setState(id: number, state: CreationState): Creation | undefined {
    if (!(CREATION_STATES as readonly string[]).includes(state)) throw new Error('Unknown state');
    this.db.prepare('UPDATE creations SET state = ? WHERE id = ?').run(state, id);
    return this.get(id);
  }

  /** Forgets the row (the file stays where it is: in the chat, the Library or her documents). */
  remove(id: number): boolean {
    return this.db.prepare('DELETE FROM creations WHERE id = ?').run(id).changes > 0;
  }

  /**
   * Picks up what was made before this list existed (or by a path that doesn't record): her taken
   * photos, media-studio versions and made documents. Idempotent; returns how many rows it added.
   */
  sync(app: Pick<AppContext, 'settings'> & { store: { db: DatabaseSync } }): number {
    let added = 0;
    const add = (c: CreationIn) => {
      const before = Number((this.db.prepare('SELECT COUNT(*) AS n FROM creations').get() as Row).n);
      this.record(c);
      if (Number((this.db.prepare('SELECT COUNT(*) AS n FROM creations').get() as Row).n) > before) added++;
    };
    const photos = (app.settings.get() as { photos?: { taken?: { id: string; scene: string; at: string }[]; engine?: string } }).photos;
    for (const p of photos?.taken ?? []) if (p?.id) add({ kind: 'picture', source: 'photo', engine: '', prompt: p.scene ?? '', ref: p.id, createdAt: p.at });
    const db = app.store.db;
    if (tableExists(db, 'made_docs')) {
      for (const r of db.prepare('SELECT id, format, title, conversation_id, created_at FROM made_docs ORDER BY id DESC LIMIT ?').all(CREATIONS.syncRows) as Row[]) {
        add({ kind: 'document', source: 'document', engine: 'documents', model: String(r.format), prompt: String(r.title), title: String(r.title), ref: `made:${Number(r.id)}`, conversationId: (r.conversation_id as string | null) ?? null, createdAt: String(r.created_at) });
      }
    }
    if (tableExists(db, 'media_versions') && tableExists(db, 'library_docs')) {
      for (const r of db.prepare('SELECT v.library_id, v.parent_id, v.op, v.note, v.created_at, d.name FROM media_versions v JOIN library_docs d ON d.id = v.library_id ORDER BY v.id DESC LIMIT ?').all(CREATIONS.syncRows) as Row[]) {
        const op = String(r.op);
        add({ kind: op === 't2v' || op === 'i2v' ? 'video' : 'picture', source: 'media', engine: 'comfyui', model: op, prompt: String(r.note ?? ''), title: String(r.name ?? ''), params: r.parent_id === null ? {} : { sourceId: Number(r.parent_id), op }, ref: `library:${Number(r.library_id)}`, createdAt: String(r.created_at) });
      }
    }
    return added;
  }
}

const STORES = new WeakMap<DatabaseSync, CreationStore>();
/** The space's list (one per store.db). */
export function creationsFor(app: Pick<AppContext, 'store' | 'now'>): CreationStore {
  let s = STORES.get(app.store.db);
  if (!s) STORES.set(app.store.db, (s = new CreationStore(app.store.db, app.now)));
  return s;
}

/** Where the page shows or downloads it: an upload as a picture, a Library item or a made document. */
export function creationLink(c: Pick<Creation, 'ref'>): { preview?: string; open?: string; library?: number } {
  if (/^[0-9a-f]{32}\.(jpg|png|webp|gif)$/.test(c.ref)) return { preview: `/api/uploads/${c.ref}`, open: `/api/uploads/${c.ref}` };
  const lib = /^library:(\d+)$/.exec(c.ref);
  if (lib) return { library: Number(lib[1]), open: `/api/library/${lib[1]}/file` };
  return {};
}
