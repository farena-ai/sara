// T212 W2 (Noetrel 4.0.0): research that acts. A comparison table of products or vendors: rows (a name,
// a page, a price) and the columns that matter to him (battery hours, warranty, support…), each with a
// weight and which way is better. "Fill in" reads a row's page through the guarded reader (public
// addresses only), takes the price from the shop's own data (src/shopping/extract.ts, the product
// finder's reader) and asks a small model for the other columns from the page text (fenced as data).
// The scores are worked out in code, never by the model. "Watch the price" makes a product watch
// (src/shopping/watch.ts: checked on the reminder tick, an alert when it drops below his price).
// Buying always stays his step: no cart, no checkout, no sign-in; the table only links to the page.
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from '../chat.ts';
import { fenceLines } from '../cheap.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import { en } from '../i18n.ts';
import { readProductPage } from '../shopping/extract.ts';
import { askModel, clip, jsonIn, longText, plainText, readPublic, webUrl, WorkError } from './common.ts';

export const CMP = { tables: 50, rows: 30, columns: 12, pageChars: 12_000 } as const;
export type Better = 'higher' | 'lower' | 'text';
export interface Column {
  name: string;
  /** 0 (ignored) to 5 (matters most). */
  weight: number;
  better: Better;
}
export interface CmpRow {
  id: number;
  name: string;
  url: string;
  price: number | null;
  currency: string;
  values: Record<string, string>;
  notes: string;
  watchId: number | null;
  filledAt: string | null;
  error: string | null;
  score: number | null;
}
export interface CmpTable {
  id: number;
  title: string;
  kind: 'product' | 'vendor';
  columns: Column[];
  notes: string;
  rows: CmpRow[];
  /** The row with the best score (ties: the cheaper one). */
  best: number | null;
  createdAt: string;
  updatedAt: string;
}

const SCHEMA = defineSchema('work-compare', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS cmp_tables (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'product', columns TEXT NOT NULL DEFAULT '[]', notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cmp_rows (id INTEGER PRIMARY KEY AUTOINCREMENT, table_id INTEGER NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL DEFAULT '', price REAL, currency TEXT NOT NULL DEFAULT '', vals TEXT NOT NULL DEFAULT '{}', notes TEXT NOT NULL DEFAULT '', watch_id INTEGER, filled_at TEXT, error TEXT);
CREATE INDEX IF NOT EXISTS cmp_rows_table ON cmp_rows (table_id, id);`);
});
const db = (app: AppContext): DatabaseSync => {
  ensureSchema(app.store.db, SCHEMA);
  return app.store.db;
};

/** Columns as given (names unique, weights 0–5, better higher/lower/text). */
export function cleanColumns(v: unknown): Column[] {
  const out: Column[] = [];
  for (const c of Array.isArray(v) ? v : []) {
    const x = (typeof c === 'string' ? { name: c } : c) as Partial<Column>;
    const name = clip(x?.name, 60);
    if (!name || /^price$/i.test(name) || out.some((o) => o.name.toLowerCase() === name.toLowerCase())) continue;
    const w = Number(x.weight ?? 3);
    out.push({ name, weight: Number.isFinite(w) ? Math.min(5, Math.max(0, Math.round(w))) : 3, better: x.better === 'lower' || x.better === 'text' ? x.better : 'higher' });
    if (out.length >= CMP.columns) break;
  }
  return out;
}

/** The first number in a cell ("12 h", "1,299", "2 years" → 12, 1299, 2). */
export function cellNumber(s: string | undefined): number | null {
  const m = /-?\d[\d,]*(?:\.\d+)?/.exec(String(s ?? ''));
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/**
 * Scores 0–100: every numeric column (and the price, lower is better, weight 3) scaled between the
 * worst and best row, weighted; a missing value counts as the worst. Pure (tests call it).
 */
export function scoreRows(columns: Column[], rows: Pick<CmpRow, 'id' | 'price' | 'values'>[]): Map<number, number> {
  const crit: { get: (r: Pick<CmpRow, 'price' | 'values'>) => number | null; weight: number; lower: boolean }[] = [{ get: (r) => r.price, weight: 3, lower: true }, ...columns.filter((c) => c.better !== 'text' && c.weight > 0).map((c) => ({ get: (r: Pick<CmpRow, 'price' | 'values'>) => cellNumber(r.values[c.name]), weight: c.weight, lower: c.better === 'lower' }))];
  const out = new Map<number, number>();
  let total = 0;
  const parts = new Map<number, number>(rows.map((r) => [r.id, 0]));
  for (const c of crit) {
    const vals = rows.map((r) => c.get(r)).filter((x): x is number => x !== null);
    if (vals.length < 1) continue;
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    total += c.weight;
    for (const r of rows) {
      const v = c.get(r);
      const s = v === null ? 0 : hi === lo ? 1 : c.lower ? (hi - v) / (hi - lo) : (v - lo) / (hi - lo);
      parts.set(r.id, (parts.get(r.id) ?? 0) + s * c.weight);
    }
  }
  for (const r of rows) out.set(r.id, total ? Math.round(((parts.get(r.id) ?? 0) / total) * 100) : 0);
  return out;
}

/** The table as CSV (his own spreadsheet; the price watch and links stay in Sara). */
export function tableCsv(t: CmpTable): string {
  const q = (s: unknown) => {
    const v = String(s ?? '');
    return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  const head = ['Name', 'Price', ...t.columns.map((c) => c.name), 'Score', 'Page', 'Notes'];
  return [head, ...t.rows.map((r) => [r.name, r.price === null ? '' : `${r.price}${r.currency ? ` ${r.currency}` : ''}`, ...t.columns.map((c) => r.values[c.name] ?? ''), r.score ?? '', r.url, r.notes])].map((l) => l.map(q).join(',')).join('\n');
}

type TRow = { id: number; title: string; kind: 'product' | 'vendor'; columns: string; notes: string; created_at: string; updated_at: string };
type RRow = { id: number; table_id: number; name: string; url: string; price: number | null; currency: string; vals: string; notes: string; watch_id: number | null; filled_at: string | null; error: string | null };

export class Compare {
  readonly #app: AppContext;
  constructor(app: AppContext) {
    this.#app = app;
  }
  #now = () => this.#app.now().toISOString();
  #touch(id: number) {
    db(this.#app).prepare('UPDATE cmp_tables SET updated_at = ? WHERE id = ?').run(this.#now(), id);
  }

  list(): { id: number; title: string; kind: string; rows: number; updatedAt: string }[] {
    return (db(this.#app).prepare('SELECT t.id, t.title, t.kind, t.updated_at, (SELECT COUNT(*) FROM cmp_rows r WHERE r.table_id = t.id) AS n FROM cmp_tables t ORDER BY t.updated_at DESC LIMIT 100').all() as { id: number; title: string; kind: string; updated_at: string; n: number }[]).map((r) => ({ id: r.id, title: r.title, kind: r.kind, rows: r.n, updatedAt: r.updated_at }));
  }
  get(id: number): CmpTable {
    const t = db(this.#app).prepare('SELECT * FROM cmp_tables WHERE id = ?').get(id) as TRow | undefined;
    if (!t) throw new WorkError(404, en('Not found'));
    const columns = JSON.parse(t.columns) as Column[];
    const rows: CmpRow[] = (db(this.#app).prepare('SELECT * FROM cmp_rows WHERE table_id = ? ORDER BY id').all(id) as RRow[]).map((r) => ({ id: r.id, name: r.name, url: r.url, price: r.price, currency: r.currency, values: JSON.parse(r.vals) as Record<string, string>, notes: r.notes, watchId: r.watch_id, filledAt: r.filled_at, error: r.error, score: null }));
    const scores = scoreRows(columns, rows);
    for (const r of rows) r.score = rows.length > 1 ? (scores.get(r.id) ?? 0) : null;
    const best = rows.length > 1 ? [...rows].sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || (a.price ?? Infinity) - (b.price ?? Infinity))[0].id : null;
    return { id: t.id, title: t.title, kind: t.kind, columns, notes: t.notes, rows, best, createdAt: t.created_at, updatedAt: t.updated_at };
  }
  make(v: { title?: unknown; kind?: unknown; columns?: unknown; notes?: unknown }): CmpTable {
    const title = clip(v.title, 120);
    if (!title) throw new WorkError(400, en('Give it a name.'));
    const n = (db(this.#app).prepare('SELECT COUNT(*) AS n FROM cmp_tables').get() as { n: number }).n;
    if (n >= CMP.tables) throw new WorkError(409, en('You have 50 tables. Remove one first.'));
    const now = this.#now();
    const r = db(this.#app).prepare('INSERT INTO cmp_tables (title, kind, columns, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(title, v.kind === 'vendor' ? 'vendor' : 'product', JSON.stringify(cleanColumns(v.columns)), longText(v.notes, 2000), now, now);
    return this.get(Number(r.lastInsertRowid));
  }
  update(id: number, v: { title?: unknown; columns?: unknown; notes?: unknown }): CmpTable {
    const t = this.get(id);
    db(this.#app).prepare('UPDATE cmp_tables SET title = ?, columns = ?, notes = ?, updated_at = ? WHERE id = ?').run(v.title !== undefined ? clip(v.title, 120) || t.title : t.title, JSON.stringify(v.columns !== undefined ? cleanColumns(v.columns) : t.columns), v.notes !== undefined ? longText(v.notes, 2000) : t.notes, this.#now(), id);
    return this.get(id);
  }
  remove(id: number): boolean {
    this.get(id);
    db(this.#app).prepare('DELETE FROM cmp_rows WHERE table_id = ?').run(id);
    return db(this.#app).prepare('DELETE FROM cmp_tables WHERE id = ?').run(id).changes > 0;
  }
  #row(id: number): RRow {
    const r = db(this.#app).prepare('SELECT * FROM cmp_rows WHERE id = ?').get(id) as RRow | undefined;
    if (!r) throw new WorkError(404, en('Not found'));
    return r;
  }
  addRow(tableId: number, v: { name?: unknown; url?: unknown; price?: unknown; values?: unknown; notes?: unknown }): CmpTable {
    const t = this.get(tableId);
    if (t.rows.length >= CMP.rows) throw new WorkError(409, en('A table holds 30 rows.'));
    const name = clip(v.name, 160);
    const url = v.url ? webUrl(v.url).href : '';
    if (!name && !url) throw new WorkError(400, en('Give a name or a web address.'));
    const price = v.price === undefined || v.price === null || v.price === '' ? null : cellNumber(String(v.price));
    db(this.#app).prepare('INSERT INTO cmp_rows (table_id, name, url, price, vals, notes) VALUES (?, ?, ?, ?, ?, ?)').run(tableId, name || new URL(url).hostname.replace(/^www\./, ''), url, price, JSON.stringify(this.#values(t.columns, v.values)), longText(v.notes, 1000));
    this.#touch(tableId);
    return this.get(tableId);
  }
  #values(columns: Column[], v: unknown, base: Record<string, string> = {}): Record<string, string> {
    const out = { ...base };
    if (v && typeof v === 'object') for (const c of columns) {
      const x = (v as Record<string, unknown>)[c.name];
      if (x !== undefined && x !== null) out[c.name] = clip(x, 200);
    }
    return out;
  }
  editRow(id: number, v: { name?: unknown; url?: unknown; price?: unknown; values?: unknown; notes?: unknown }): CmpTable {
    const r = this.#row(id);
    const t = this.get(r.table_id);
    const price = v.price === undefined ? r.price : v.price === null || v.price === '' ? null : cellNumber(String(v.price));
    db(this.#app).prepare('UPDATE cmp_rows SET name = ?, url = ?, price = ?, vals = ?, notes = ? WHERE id = ?').run(v.name !== undefined ? clip(v.name, 160) || r.name : r.name, v.url !== undefined ? (v.url ? webUrl(v.url).href : '') : r.url, price, JSON.stringify(this.#values(t.columns, v.values, JSON.parse(r.vals) as Record<string, string>)), v.notes !== undefined ? longText(v.notes, 1000) : r.notes, id);
    this.#touch(r.table_id);
    return this.get(r.table_id);
  }
  removeRow(id: number): CmpTable {
    const r = this.#row(id);
    db(this.#app).prepare('DELETE FROM cmp_rows WHERE id = ?').run(id);
    this.#touch(r.table_id);
    return this.get(r.table_id);
  }

  /** Reads the row's page: the price from the shop's data, the other columns by a small model (page text fenced as data). */
  async fill(id: number): Promise<CmpTable> {
    const r = this.#row(id);
    const t = this.get(r.table_id);
    if (!r.url) throw new WorkError(400, en('This row has no web address to read.'));
    const set = (vals: Record<string, string>, price: number | null, currency: string, error: string | null) => db(this.#app).prepare('UPDATE cmp_rows SET vals = ?, price = ?, currency = ?, error = ?, filled_at = ? WHERE id = ?').run(JSON.stringify(vals), price, currency, error, this.#now(), id);
    let html: string;
    try {
      html = (await readPublic(this.#app, new URL(r.url), AbortSignal.timeout(40_000), { html: true })).text;
    } catch (err) {
      set(JSON.parse(r.vals) as Record<string, string>, r.price, r.currency, clip((err as Error).message, 300));
      this.#touch(r.table_id);
      return this.get(r.table_id);
    }
    const page = readProductPage({ url: r.url, status: 200, html });
    const offer = page.offers.find((o) => o.price !== undefined);
    const price = offer?.price ?? r.price;
    const currency = offer?.currency ?? r.currency;
    const vals = JSON.parse(r.vals) as Record<string, string>;
    const want = t.columns.filter((c) => !vals[c.name]);
    if (want.length) {
      const text = plainText(html).slice(0, CMP.pageChars);
      const out = await askModel(this.#app, 'compare', `You read a ${t.kind === 'vendor' ? 'vendor' : 'product'} page and fill in a comparison table. Answer with one JSON object: each key is a column name, each value a short cell (a number with its unit where there is one). Use only what the page says; leave a column out when the page does not say it.`, `${fenceLines(text.match(/.{1,400}/g) ?? [], `The page of "${r.name}"`)}\n\nColumns: ${want.map((c) => c.name).join(', ')}`, 400);
      const got = jsonIn<Record<string, unknown>>(out) ?? {};
      for (const c of want) if (got[c.name] !== undefined && got[c.name] !== null && String(got[c.name]).trim()) vals[c.name] = clip(got[c.name], 200);
    }
    set(vals, price ?? null, currency ?? '', page.blocked ? clip(page.blocked, 300) : null);
    this.#touch(r.table_id);
    return this.get(r.table_id);
  }

  /** A price watch on the row's page (alerts when it drops below `below`). Never buys. */
  watch(id: number, below: unknown, conversationId?: string): CmpTable {
    const r = this.#row(id);
    if (!r.url) throw new WorkError(400, en('This row has no web address to read.'));
    const w = this.#app.productWatches;
    if (!w) throw new WorkError(409, en('Price watches are not available here.'));
    const n = Number(below);
    const threshold = Number.isFinite(n) && n > 0 ? n : r.price ? Math.round(r.price * 95) / 100 : NaN;
    if (!Number.isFinite(threshold)) throw new WorkError(400, en('Give the price to watch for.'));
    let made;
    try {
      made = w.add({ url: r.url, label: r.name, condition: 'price_below', threshold, ...(r.price !== null ? { price: r.price } : {}), ...(conversationId ? { conversationId } : {}) });
    } catch (err) {
      throw new WorkError(409, (err as Error).message);
    }
    db(this.#app).prepare('UPDATE cmp_rows SET watch_id = ? WHERE id = ?').run(made.id, id);
    this.#touch(r.table_id);
    return this.get(r.table_id);
  }
  unwatch(id: number): CmpTable {
    const r = this.#row(id);
    if (r.watch_id) (this.#app.productWatches as unknown as { remove?: (id: number) => unknown } | undefined)?.remove?.(r.watch_id);
    db(this.#app).prepare('UPDATE cmp_rows SET watch_id = NULL WHERE id = ?').run(id);
    return this.get(r.table_id);
  }

  /** One table as text for chat. */
  text(id: number): string {
    const t = this.get(id);
    const cols = ['Name', 'Price', ...t.columns.map((c) => c.name), 'Score'];
    const lines = t.rows.map((r) => `| ${[r.name, r.price === null ? '?' : `${r.price}${r.currency ? ` ${r.currency}` : ''}`, ...t.columns.map((c) => r.values[c.name] ?? '?'), r.score ?? '-'].join(' | ')} |${r.watchId ? ' (price watched)' : ''}`);
    return [`${t.title} (table ${t.id}, ${t.kind})`, `| ${cols.join(' | ')} |`, `|${cols.map(() => '---').join('|')}|`, ...lines, t.best ? `Best by the weights: ${t.rows.find((r) => r.id === t.best)?.name}.` : ''].filter(Boolean).join('\n');
  }
}

const ONE = new WeakMap<object, Compare>();
export function compareFor(app: AppContext): Compare {
  let c = ONE.get(app);
  if (!c) ONE.set(app, (c = new Compare(app)));
  return c;
}
