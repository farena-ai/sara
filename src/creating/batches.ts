// T207 item 22 (docs/CREATING.md "Overnight batches"): "make 20 variations by morning". A batch is a
// count and a limit (dollars for a paid picture engine, minutes of GPU time for ComfyUI) on one thing
// she made (or new words for her picture engine). It is made only after the owner's OK (the approval
// card at creation; her tool asks the same way), and it runs one picture at a time on the reminder
// tick (src/reminders.ts, no timer of its own) inside the owner's quiet hours (Settings → Her life →
// quiet hours, src/life.ts quietNow), unless he chose "start now". It stops at the count or the limit,
// whichever comes first; a picture that fails is counted and the batch goes on (three failures in a
// row stop it). In the morning the results wait on the pick page (favourite / keep / discard), which
// feeds "Everything she made" (src/creating/creations.ts).
//
// Table (additive, the space's own store.db): creation_batches.
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from '../chat.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import { en } from '../i18n.ts';
import { quietNow } from '../life.ts';
import { againPlan, makersOf, runAgain } from './again.ts';
import { type Creation, creationsFor } from './creations.ts';

export const BATCH = { maxCount: 50, maxUsd: 25, maxMinutes: 600, defaultMinutes: 120, failStop: 3, open: 10 } as const;
export const BATCH_STATUSES = ['asking', 'waiting', 'running', 'done', 'stopped', 'declined'] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];

export interface Batch {
  id: number;
  /** The thing it makes more of (null: new words for her picture engine). */
  creationId: number | null;
  prompt: string;
  count: number;
  made: number;
  failed: number;
  maxUsd: number;
  maxMinutes: number;
  spentUsd: number;
  spentMs: number;
  /** Start now instead of waiting for the quiet hours. */
  now: boolean;
  status: BatchStatus;
  /** Why it ended (count, limit, failures, stopped, declined) or the last error. */
  note: string;
  engine: string;
  conversationId: string | null;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

const SCHEMA = defineSchema('creation-batches', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS creation_batches (
    id INTEGER PRIMARY KEY AUTOINCREMENT, creation_id INTEGER, prompt TEXT NOT NULL DEFAULT '', count INTEGER NOT NULL,
    made INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, fails_in_row INTEGER NOT NULL DEFAULT 0,
    max_usd REAL NOT NULL DEFAULT 0, max_minutes INTEGER NOT NULL DEFAULT 120, spent_usd REAL NOT NULL DEFAULT 0, spent_ms INTEGER NOT NULL DEFAULT 0,
    run_now INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', engine TEXT NOT NULL DEFAULT '',
    conversation_id TEXT, created_at TEXT NOT NULL, started_at TEXT, ended_at TEXT)`);
});

type Row = Record<string, unknown>;
const toBatch = (r: Row): Batch => ({
  id: Number(r.id),
  creationId: r.creation_id === null ? null : Number(r.creation_id),
  prompt: String(r.prompt ?? ''),
  count: Number(r.count),
  made: Number(r.made),
  failed: Number(r.failed),
  maxUsd: Number(r.max_usd),
  maxMinutes: Number(r.max_minutes),
  spentUsd: Math.round(Number(r.spent_usd) * 100) / 100,
  spentMs: Number(r.spent_ms),
  now: Boolean(r.run_now),
  status: String(r.status) as BatchStatus,
  note: String(r.note ?? ''),
  engine: String(r.engine ?? ''),
  conversationId: (r.conversation_id as string | null) ?? null,
  createdAt: String(r.created_at),
  startedAt: (r.started_at as string | null) ?? null,
  endedAt: (r.ended_at as string | null) ?? null,
});

export class BatchError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface BatchDraft {
  creationId?: number | null;
  prompt?: string;
  count: number;
  maxUsd?: number;
  maxMinutes?: number;
  now?: boolean;
}

/** The thing a batch makes more of: a saved one, or new words for her picture engine (a stand-in row, not listed). */
function baseOf(app: AppContext, b: Pick<Batch, 'creationId' | 'prompt'>): Creation {
  if (b.creationId) {
    const c = creationsFor(app).get(b.creationId);
    if (!c) throw new BatchError(404, en('That one isn’t in Everything she made any more.'));
    return c;
  }
  return { id: 0, kind: 'picture', source: 'photo', engine: '', model: '', prompt: b.prompt, seed: null, params: {}, ref: '', title: b.prompt.slice(0, 80), conversationId: null, batchId: null, state: 'kept', createdAt: '' };
}

export class Batches {
  readonly #app: AppContext;
  readonly #db: DatabaseSync;
  #busy = false;

  constructor(app: AppContext) {
    this.#app = app;
    this.#db = app.store.db;
    ensureSchema(this.#db, SCHEMA);
  }

  get(id: number): Batch | undefined {
    const r = this.#db.prepare('SELECT * FROM creation_batches WHERE id = ?').get(id) as Row | undefined;
    return r ? toBatch(r) : undefined;
  }

  list(limit = 30): Batch[] {
    return (this.#db.prepare('SELECT * FROM creation_batches ORDER BY id DESC LIMIT ?').all(limit) as Row[]).map(toBatch);
  }

  /**
   * Checks a draft and says what it will do (the approval card's line). The limit is filled in when
   * not given: the count times the price for a paid engine, two hours of GPU time for ComfyUI.
   */
  plan(d: BatchDraft): { draft: Required<Omit<BatchDraft, 'creationId'>> & { creationId: number | null }; summary: string; engine: string; usd: number; gpu: boolean } {
    const count = Math.floor(Number(d.count));
    if (!Number.isFinite(count) || count < 1 || count > BATCH.maxCount) throw new BatchError(400, en('Pick how many: 1 to 50.'));
    const creationId = d.creationId ? Number(d.creationId) : null;
    const prompt = String(d.prompt ?? '').replace(/\s+/g, ' ').trim().slice(0, 1200);
    if (!creationId && !prompt) throw new BatchError(400, en('Say what to make, or pick one of her pictures.'));
    const base = baseOf(this.#app, { creationId, prompt });
    if (base.kind !== 'picture' && base.kind !== 'video') throw new BatchError(409, en('Overnight batches make pictures and clips.'));
    let p;
    try {
      p = againPlan(this.#app, base);
    } catch (err) {
      throw new BatchError((err as { status?: number }).status ?? 409, (err as Error).message);
    }
    const usd = Math.max(0, p.usd);
    const maxUsd = d.maxUsd !== undefined && d.maxUsd !== null ? Math.min(BATCH.maxUsd, Math.max(0, Number(d.maxUsd) || 0)) : Math.min(BATCH.maxUsd, Math.round(usd * count * 100) / 100);
    const maxMinutes = Math.min(BATCH.maxMinutes, Math.max(5, Math.floor(Number(d.maxMinutes ?? BATCH.defaultMinutes)) || BATCH.defaultMinutes));
    if (usd > 0 && maxUsd < usd) throw new BatchError(400, en('The limit is less than one picture costs.'));
    const what = (base.prompt || base.title).slice(0, 100);
    const limit = usd > 0 ? `up to $${maxUsd.toFixed(2)}` : `up to ${maxMinutes} minutes of GPU time`;
    const summary = `Make ${count} variations of “${what}” (${p.engine}), ${limit}, ${d.now ? 'starting now' : 'in your quiet hours'}`;
    return { draft: { creationId, prompt: base.prompt, count, maxUsd, maxMinutes, now: Boolean(d.now) }, summary, engine: p.engine, usd, gpu: p.gpu };
  }

  /** Saves a batch: `asking` until the owner's OK (the routes), `waiting` when her tool was already allowed. */
  create(d: BatchDraft, o: { approved: boolean; conversationId?: string | null }): Batch {
    const open = Number((this.#db.prepare("SELECT COUNT(*) AS n FROM creation_batches WHERE status IN ('asking', 'waiting', 'running')").get() as Row).n);
    if (open >= BATCH.open) throw new BatchError(409, en('Ten batches are already waiting; stop one first.'));
    const p = this.plan(d);
    const id = Number(
      this.#db
        .prepare('INSERT INTO creation_batches (creation_id, prompt, count, max_usd, max_minutes, run_now, status, engine, conversation_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(p.draft.creationId, p.draft.prompt, p.draft.count, p.draft.maxUsd, p.draft.maxMinutes, p.draft.now ? 1 : 0, o.approved ? 'waiting' : 'asking', p.engine, o.conversationId ?? null, this.#app.now().toISOString()).lastInsertRowid,
    );
    return this.get(id)!;
  }

  /** The owner's answer on the card. */
  decide(id: number, ok: boolean): Batch | undefined {
    this.#db.prepare("UPDATE creation_batches SET status = ?, note = ?, ended_at = ? WHERE id = ? AND status = 'asking'").run(ok ? 'waiting' : 'declined', ok ? '' : 'declined', ok ? null : this.#app.now().toISOString(), id);
    return this.get(id);
  }

  stop(id: number): Batch | undefined {
    this.#db.prepare("UPDATE creation_batches SET status = 'stopped', note = 'stopped', ended_at = ? WHERE id = ? AND status IN ('asking', 'waiting', 'running')").run(this.#app.now().toISOString(), id);
    return this.get(id);
  }

  remove(id: number): boolean {
    return this.#db.prepare("DELETE FROM creation_batches WHERE id = ? AND status NOT IN ('running')").run(id).changes > 0;
  }

  /** Results still waiting on the pick page (all batches, newest batch first). */
  toPick(): { batch: Batch; items: Creation[] }[] {
    const out: { batch: Batch; items: Creation[] }[] = [];
    for (const b of this.list(50)) {
      const items = creationsFor(this.#app).list({ batchId: b.id, state: 'pick', limit: 200 }).items;
      if (items.length) out.push({ batch: b, items });
    }
    return out;
  }

  #end(b: Batch, note: string): void {
    this.#db.prepare("UPDATE creation_batches SET status = 'done', note = ?, ended_at = ? WHERE id = ? AND status IN ('waiting', 'running')").run(note, this.#app.now().toISOString(), b.id);
    const conv = b.conversationId;
    const text = `Overnight batch: ${b.made} of ${b.count} made. They wait for you in Create → Overnight.`;
    if (conv && this.#app.store.getConversation(conv)) {
      const msg = this.#app.store.addMessage(conv, 'notice', `job:${text}`, { status: 'ok' });
      this.#app.events?.publish({ type: 'message', conversationId: conv, message: { id: msg.id, role: msg.role, content: msg.content, createdAt: msg.createdAt, meta: { status: 'ok' } }, reason: 'job' });
    }
  }

  /**
   * One step on the reminder tick: in the quiet hours (or for a "start now" batch), the oldest
   * waiting batch makes one more. Never two at once. Returns whether it started one.
   */
  tick(now: Date = this.#app.now()): boolean {
    if (this.#busy) return false;
    const quiet = quietNow(this.#app, now);
    const r = this.#db.prepare(`SELECT * FROM creation_batches WHERE status IN ('waiting', 'running') ${quiet ? '' : 'AND run_now = 1'} ORDER BY id LIMIT 1`).get() as Row | undefined;
    if (!r) return false;
    const b = toBatch(r);
    if (b.made >= b.count) return this.#end(b, 'count'), false;
    let usd = 0;
    try {
      usd = againPlan(this.#app, baseOf(this.#app, b)).usd;
    } catch (err) {
      this.#db.prepare("UPDATE creation_batches SET status = 'stopped', note = ?, ended_at = ? WHERE id = ?").run((err as Error).message.slice(0, 300), now.toISOString(), b.id);
      return false;
    }
    if (usd > 0 && b.spentUsd + usd > b.maxUsd + 1e-9) return this.#end(b, 'limit'), false;
    if (b.spentMs >= b.maxMinutes * 60_000) return this.#end(b, 'limit'), false;
    this.#busy = true;
    this.#db.prepare("UPDATE creation_batches SET status = 'running', started_at = COALESCE(started_at, ?) WHERE id = ?").run(now.toISOString(), b.id);
    void this.#one(b, usd).finally(() => {
      this.#busy = false;
    });
    return true;
  }

  /** Waits for the step that is running (tests). */
  async settle(): Promise<void> {
    while (this.#busy) await new Promise((r) => setTimeout(r, 5));
  }

  async #one(b: Batch, usd: number): Promise<void> {
    const t0 = Date.now();
    try {
      const { ms } = await runAgain(this.#app, baseOf(this.#app, b), { batchId: b.id, state: 'pick' });
      this.#db.prepare('UPDATE creation_batches SET made = made + 1, fails_in_row = 0, spent_usd = spent_usd + ?, spent_ms = spent_ms + ? WHERE id = ?').run(usd, ms, b.id);
    } catch (err) {
      this.#db.prepare("UPDATE creation_batches SET failed = failed + 1, fails_in_row = fails_in_row + 1, spent_ms = spent_ms + ?, note = ? WHERE id = ?").run(Date.now() - t0, (err as Error).message.slice(0, 300), b.id);
    }
    const now = this.get(b.id);
    if (!now || now.status !== 'running') return;
    const fails = Number((this.#db.prepare('SELECT fails_in_row FROM creation_batches WHERE id = ?').get(b.id) as Row).fails_in_row);
    if (now.made >= now.count) this.#end(now, 'count');
    else if (fails >= BATCH.failStop) this.#end(now, 'failures');
    else this.#db.prepare("UPDATE creation_batches SET status = 'waiting' WHERE id = ? AND status = 'running'").run(b.id);
  }

  /** After a restart nothing is running: those go back to waiting. */
  sweep(): void {
    this.#db.prepare("UPDATE creation_batches SET status = 'waiting' WHERE status = 'running'").run();
  }
}

const BATCHES = new WeakMap<object, Batches>();
export function batchesFor(app: AppContext): Batches {
  let b = BATCHES.get(app.store.db);
  if (!b) {
    BATCHES.set(app.store.db, (b = new Batches(app)));
    b.sweep();
  }
  return b;
}

/** The reminder tick's job: only spaces that ever made a batch (no table, nothing to do). */
export function batchTick(app: AppContext, now: Date): boolean {
  if (!app.store?.db || !makersOf(app) || !Boolean(app.store.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'creation_batches'").get())) return false;
  return batchesFor(app).tick(now);
}
