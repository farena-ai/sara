// T212 W11 (Noetrel 4.0.0): planning a trip ahead, before anything is booked. A plan has a place, the
// dates, who is going and a budget; two comparison tables for the options (getting there, where to
// stay) made with the Work desk's comparison tables (src/work/compare.ts: weighted columns, scores in
// code, price watches); and the itinerary: a day-by-day list (travel, stay, things to see, food,
// errands) with times, places, costs and links. Picking an option puts it on the itinerary as "to book"
// with its link. Booking and buying stay HIS step: she only links out to the site; he marks an item
// booked himself, and the booking emails then make the real trip (src/travel.ts). Each person's own
// (their own space's store). Tables: trip_plans, trip_plan_items.
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from './chat.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';
import { localDay } from './family.ts';
import { compareFor, type CmpTable } from './work/compare.ts';
import { WorkError } from './work/common.ts';

export const PLAN = { plans: 40, items: 200, days: 60 } as const;
export const ITEM_KINDS = ['travel', 'stay', 'see', 'food', 'errand', 'other'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export type PlanPart = 'go' | 'stay';
export interface PlanItem {
  id: number;
  planId: number;
  /** YYYY-MM-DD, or '' for "any day" (a to-do before the trip). */
  day: string;
  time: string;
  title: string;
  kind: ItemKind;
  place: string;
  /** Whole currency units (an estimate). */
  cost: number | null;
  link: string;
  note: string;
  booked: boolean;
  /** Needs booking (a picked option), until he marks it booked. */
  toBook: boolean;
}
export interface TripPlan {
  id: number;
  title: string;
  place: string;
  start: string;
  end: string;
  people: number;
  budget: number | null;
  currency: string;
  notes: string;
  compareGo: number | null;
  compareStay: number | null;
  createdAt: string;
}
export interface TripPlanView extends TripPlan {
  days: { day: string; items: PlanItem[] }[];
  anyDay: PlanItem[];
  total: number;
  toBook: number;
  go: CmpTable | null;
  stay: CmpTable | null;
}
export class PlanError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const SCHEMA = defineSchema('travel-plan', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS trip_plans (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, place TEXT NOT NULL DEFAULT '', start TEXT NOT NULL, end TEXT NOT NULL, people INTEGER NOT NULL DEFAULT 1, budget REAL, currency TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', compare_go INTEGER, compare_stay INTEGER, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS trip_plan_items (id INTEGER PRIMARY KEY AUTOINCREMENT, plan_id INTEGER NOT NULL, day TEXT NOT NULL DEFAULT '', time TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'other', place TEXT NOT NULL DEFAULT '', cost REAL, link TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', booked INTEGER NOT NULL DEFAULT 0, to_book INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS trip_plan_items_plan ON trip_plan_items (plan_id, day, time);`);
});

const clip = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const money = (v: unknown): number | null => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(String(v).replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};
/** A web link (http or https) or ''. Never followed by the server: it is his link out. */
export function linkOf(v: unknown): string {
  const s = String(v ?? '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('x');
    return u.href.slice(0, 600);
  } catch {
    throw new PlanError(400, 'A link must be a web address starting with https://');
  }
}

interface PlanRow {
  id: number;
  title: string;
  place: string;
  start: string;
  end: string;
  people: number;
  budget: number | null;
  currency: string;
  notes: string;
  compare_go: number | null;
  compare_stay: number | null;
  created_at: string;
}
interface ItemRow {
  id: number;
  plan_id: number;
  day: string;
  time: string;
  title: string;
  kind: ItemKind;
  place: string;
  cost: number | null;
  link: string;
  note: string;
  booked: number;
  to_book: number;
}

export class TripPlans {
  readonly #app: AppContext;
  readonly #db: DatabaseSync;
  constructor(app: AppContext) {
    this.#app = app;
    this.#db = app.store.db;
    ensureSchema(this.#db, SCHEMA);
  }
  today(): string {
    return localDay(this.#app.now(), this.#app.settings.get().timeZone || undefined);
  }
  #plan(r: PlanRow): TripPlan {
    return { id: r.id, title: r.title, place: r.place, start: r.start, end: r.end, people: r.people, budget: r.budget, currency: r.currency, notes: r.notes, compareGo: r.compare_go, compareStay: r.compare_stay, createdAt: r.created_at };
  }
  #item(r: ItemRow): PlanItem {
    return { id: r.id, planId: r.plan_id, day: r.day, time: r.time, title: r.title, kind: r.kind, place: r.place, cost: r.cost, link: r.link, note: r.note, booked: Boolean(r.booked), toBook: Boolean(r.to_book) };
  }
  #table(id: number | null): CmpTable | null {
    if (!id) return null;
    try {
      return compareFor(this.#app).get(id);
    } catch {
      return null;
    }
  }
  #raw(id: number): TripPlan {
    const r = this.#db.prepare('SELECT * FROM trip_plans WHERE id = ?').get(id) as PlanRow | undefined;
    if (!r) throw new PlanError(404, 'That trip plan is not here.');
    return this.#plan(r);
  }
  get(id: number): TripPlanView {
    const p = this.#raw(id);
    const items = (this.#db.prepare("SELECT * FROM trip_plan_items WHERE plan_id = ? ORDER BY day, CASE WHEN time = '' THEN '99' ELSE time END, id").all(id) as unknown as ItemRow[]).map((r) => this.#item(r));
    const days: TripPlanView['days'] = [];
    for (let d = p.start, i = 0; d <= p.end && i < PLAN.days; d = addDays(d, 1), i++) days.push({ day: d, items: items.filter((x) => x.day === d) });
    const anyDay = items.filter((x) => !x.day || x.day < p.start || x.day > p.end);
    return { ...p, days, anyDay, total: Math.round(items.reduce((n, x) => n + (x.cost ?? 0), 0) * 100) / 100, toBook: items.filter((x) => x.toBook && !x.booked).length, go: this.#table(p.compareGo), stay: this.#table(p.compareStay) };
  }
  list(): (TripPlan & { items: number; toBook: number; total: number })[] {
    return (this.#db.prepare('SELECT * FROM trip_plans ORDER BY start, id').all() as unknown as PlanRow[]).map((r) => {
      const v = this.get(r.id);
      return { ...this.#plan(r), items: v.days.reduce((n, d) => n + d.items.length, 0) + v.anyDay.length, toBook: v.toBook, total: v.total };
    });
  }

  make(v: { title?: unknown; place?: unknown; start?: unknown; end?: unknown; people?: unknown; budget?: unknown; currency?: unknown; notes?: unknown }): TripPlanView {
    const place = clip(v.place, 120);
    const title = clip(v.title, 120) || (place ? `Trip to ${place}` : '');
    if (!title) throw new PlanError(400, 'Say where the trip goes, or give it a name.');
    if (!isDay(v.start)) throw new PlanError(400, 'Give the first day (YYYY-MM-DD).');
    const end = isDay(v.end) ? v.end : v.start;
    if (end < v.start) throw new PlanError(400, 'The last day is before the first day.');
    if (Date.parse(`${end}T12:00:00Z`) - Date.parse(`${v.start}T12:00:00Z`) > (PLAN.days - 1) * 86_400_000) throw new PlanError(400, `A plan covers at most ${PLAN.days} days.`);
    if (Number((this.#db.prepare('SELECT COUNT(*) AS n FROM trip_plans').get() as { n: number }).n) >= PLAN.plans) throw new PlanError(409, 'You have as many trip plans as this keeps. Remove an old one first.');
    const people = Math.min(30, Math.max(1, Math.round(Number(v.people) || 1)));
    const r = this.#db.prepare('INSERT INTO trip_plans (title, place, start, end, people, budget, currency, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(title, place, v.start, end, people, money(v.budget), clip(v.currency, 8).toUpperCase(), String(v.notes ?? '').slice(0, 2000), this.#app.now().toISOString());
    return this.get(Number(r.lastInsertRowid));
  }
  edit(id: number, v: { title?: unknown; place?: unknown; start?: unknown; end?: unknown; people?: unknown; budget?: unknown; currency?: unknown; notes?: unknown }): TripPlanView {
    const p = this.#raw(id);
    const start = isDay(v.start) ? v.start : p.start;
    const end = isDay(v.end) ? v.end : p.end;
    if (end < start) throw new PlanError(400, 'The last day is before the first day.');
    this.#db.prepare('UPDATE trip_plans SET title = ?, place = ?, start = ?, end = ?, people = ?, budget = ?, currency = ?, notes = ? WHERE id = ?').run(v.title !== undefined ? clip(v.title, 120) || p.title : p.title, v.place !== undefined ? clip(v.place, 120) : p.place, start, end, v.people !== undefined ? Math.min(30, Math.max(1, Math.round(Number(v.people) || 1))) : p.people, v.budget !== undefined ? money(v.budget) : p.budget, v.currency !== undefined ? clip(v.currency, 8).toUpperCase() : p.currency, v.notes !== undefined ? String(v.notes ?? '').slice(0, 2000) : p.notes, id);
    return this.get(id);
  }
  remove(id: number): void {
    const p = this.#raw(id);
    for (const t of [p.compareGo, p.compareStay]) if (t) try {
      compareFor(this.#app).remove(t);
    } catch {
      /* already gone */
    }
    this.#db.prepare('DELETE FROM trip_plan_items WHERE plan_id = ?').run(id);
    this.#db.prepare('DELETE FROM trip_plans WHERE id = ?').run(id);
  }

  /** The comparison table of one part (made on first use, with columns that fit it). */
  table(id: number, part: PlanPart): CmpTable {
    const p = this.#raw(id);
    const cur = this.#table(part === 'go' ? p.compareGo : p.compareStay);
    if (cur) return cur;
    const t = compareFor(this.#app).make(
      part === 'go'
        ? { title: `${p.title}: getting there`, kind: 'vendor', columns: [{ name: 'Travel time (hours)', weight: 4, better: 'lower' }, { name: 'Changes', weight: 2, better: 'lower' }, { name: 'Bags included', weight: 1, better: 'text' }] }
        : { title: `${p.title}: where to stay`, kind: 'vendor', columns: [{ name: 'Rating', weight: 4, better: 'higher' }, { name: 'Distance to centre (km)', weight: 3, better: 'lower' }, { name: 'Free cancellation', weight: 2, better: 'text' }] },
    );
    this.#db.prepare(`UPDATE trip_plans SET ${part === 'go' ? 'compare_go' : 'compare_stay'} = ? WHERE id = ?`).run(t.id, id);
    return t;
  }
  /** One option to compare (name, price, link, the column values, notes). */
  addOption(id: number, part: PlanPart, v: { name?: unknown; url?: unknown; price?: unknown; values?: unknown; notes?: unknown }): TripPlanView {
    const t = this.table(id, part);
    try {
      compareFor(this.#app).addRow(t.id, v);
    } catch (err) {
      if (err instanceof WorkError) throw new PlanError(err.status, err.message);
      throw err;
    }
    return this.get(id);
  }
  /** Picks an option: it goes on the itinerary as "to book", with its link (he books it himself). */
  pick(id: number, part: PlanPart, rowId: number): TripPlanView {
    const p = this.get(id);
    const t = part === 'go' ? p.go : p.stay;
    const row = t?.rows.find((r) => r.id === rowId);
    if (!row) throw new PlanError(404, 'That option is not in this plan.');
    const nights = Math.max(1, p.days.length - 1);
    this.addItem(id, part === 'go' ? { day: p.start, title: row.name, kind: 'travel', cost: row.price ?? undefined, link: row.url, note: row.notes, toBook: true } : { day: p.start, title: row.name, kind: 'stay', cost: row.price ?? undefined, link: row.url, note: [row.notes, `${nights} ${nights === 1 ? 'night' : 'nights'}`].filter(Boolean).join(' · '), toBook: true });
    return this.get(id);
  }

  addItem(id: number, v: { day?: unknown; time?: unknown; title?: unknown; kind?: unknown; place?: unknown; cost?: unknown; link?: unknown; note?: unknown; toBook?: unknown }): TripPlanView {
    this.#raw(id);
    const title = clip(v.title, 160);
    if (!title) throw new PlanError(400, 'Say what it is.');
    if (Number((this.#db.prepare('SELECT COUNT(*) AS n FROM trip_plan_items WHERE plan_id = ?').get(id) as { n: number }).n) >= PLAN.items) throw new PlanError(409, 'This plan is full. Remove something first.');
    const time = typeof v.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.time) ? v.time : '';
    const kind: ItemKind = ITEM_KINDS.includes(v.kind as ItemKind) ? (v.kind as ItemKind) : 'other';
    this.#db.prepare('INSERT INTO trip_plan_items (plan_id, day, time, title, kind, place, cost, link, note, to_book) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, isDay(v.day) ? v.day : '', time, title, kind, clip(v.place, 160), money(v.cost), linkOf(v.link), String(v.note ?? '').slice(0, 1000), v.toBook === true ? 1 : 0);
    return this.get(id);
  }
  #itemRow(itemId: number): ItemRow {
    const r = this.#db.prepare('SELECT * FROM trip_plan_items WHERE id = ?').get(itemId) as ItemRow | undefined;
    if (!r) throw new PlanError(404, 'That itinerary item is not here.');
    return r;
  }
  editItem(itemId: number, v: { day?: unknown; time?: unknown; title?: unknown; kind?: unknown; place?: unknown; cost?: unknown; link?: unknown; note?: unknown }): TripPlanView {
    const r = this.#itemRow(itemId);
    const time = v.time === undefined ? r.time : typeof v.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.time) ? v.time : '';
    this.#db.prepare('UPDATE trip_plan_items SET day = ?, time = ?, title = ?, kind = ?, place = ?, cost = ?, link = ?, note = ? WHERE id = ?').run(v.day === undefined ? r.day : isDay(v.day) ? v.day : '', time, v.title !== undefined ? clip(v.title, 160) || r.title : r.title, ITEM_KINDS.includes(v.kind as ItemKind) ? String(v.kind) : r.kind, v.place !== undefined ? clip(v.place, 160) : r.place, v.cost !== undefined ? money(v.cost) : r.cost, v.link !== undefined ? linkOf(v.link) : r.link, v.note !== undefined ? String(v.note ?? '').slice(0, 1000) : r.note, itemId);
    return this.get(r.plan_id);
  }
  /** He marks an item booked (or not); she never books. */
  booked(itemId: number, on: boolean): TripPlanView {
    const r = this.#itemRow(itemId);
    this.#db.prepare('UPDATE trip_plan_items SET booked = ? WHERE id = ?').run(on ? 1 : 0, itemId);
    return this.get(r.plan_id);
  }
  removeItem(itemId: number): TripPlanView {
    const r = this.#itemRow(itemId);
    this.#db.prepare('DELETE FROM trip_plan_items WHERE id = ?').run(itemId);
    return this.get(r.plan_id);
  }

  /** The itinerary as Markdown (to keep as a note, print or share). */
  markdown(id: number): string {
    const p = this.get(id);
    const cur = p.currency ? ` ${p.currency}` : '';
    const line = (x: PlanItem) => `- ${x.time ? `${x.time} ` : ''}**${x.title}**${x.place ? ` · ${x.place}` : ''}${x.cost !== null ? ` · ${x.cost}${cur}` : ''}${x.toBook ? (x.booked ? ' · booked' : ' · to book') : ''}${x.link ? ` · <${x.link}>` : ''}${x.note ? `\n  ${x.note.replace(/\n/g, ' ')}` : ''}`;
    const out = [`# ${p.title}`, `${p.place ? `${p.place} · ` : ''}${p.start}${p.end !== p.start ? ` to ${p.end}` : ''} · ${p.people} ${p.people === 1 ? 'person' : 'people'}`, ''];
    if (p.anyDay.length) out.push('## Before the trip', ...p.anyDay.map(line), '');
    for (const d of p.days) out.push(`## ${d.day}`, ...(d.items.length ? d.items.map(line) : ['- (free)']), '');
    out.push(`Estimated total: ${p.total}${cur}${p.budget !== null ? ` of a ${p.budget}${cur} budget` : ''}.${p.toBook ? ` Still to book: ${p.toBook}.` : ''}`);
    return out.join('\n');
  }
  text(id: number): string {
    const p = this.get(id);
    const opts = (t: CmpTable | null, label: string) => (t && t.rows.length ? `${label} options (row id · name · price · score):\n${t.rows.map((r) => `  - ${r.id} · ${r.name} · ${r.price ?? '?'} · ${r.score ?? '-'}${t.best === r.id ? ' (best)' : ''}${r.url ? ` · ${r.url}` : ''}`).join('\n')}` : '');
    return [`Trip plan #${p.id}`, this.markdown(id).replace(/^# /, ''), opts(p.go, 'Getting there'), opts(p.stay, 'Where to stay'), 'Item ids: ' + [...p.anyDay, ...p.days.flatMap((d) => d.items)].map((x) => `${x.id} ${x.title}`).join('; '), 'Booking and buying are his step: give him the link; never book.'].filter(Boolean).join('\n');
  }
}

export const tripPlansFor = (app: AppContext): TripPlans => new TripPlans(app);
