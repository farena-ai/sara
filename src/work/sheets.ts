// T212 W3 (Noetrel 4.0.0): spreadsheets. A sheet comes from a CSV or Excel file (the Library or an
// upload, read with the analyze_table readers in src/table-query.ts) or from a public web address (a
// CSV or JSON feed: a "live sheet"). Cleaning is a list of steps he picks (trim, empty rows and
// columns, duplicates, numbers, dates, header names); the same steps run again after every refresh,
// so a live sheet stays clean. Analysis and charts are worked out in code (src/table-query.ts runQuery:
// sums, averages, groups; never the model's arithmetic). A live sheet refreshes on the reminder tick
// every N hours through the guarded reader (public addresses only), keeps a short history of what
// changed, and can tell him when it changed. Exports go out as CSV or Excel (src/documents/xlsx.ts).
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from '../chat.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import { makeCsv, makeXlsx } from '../documents/xlsx.ts';
import { en, trOwner } from '../i18n.ts';
import { readTable, runQuery, tableFromGrid, toDate, toNumber, TableError, type AggFn, type Table } from '../table-query.ts';
import { parseCsv } from '../library/read.ts';
import { clip, deskNote, readPublic, webUrl, WorkError } from './common.ts';

export const SHEETS = { max: 40, rows: 20_000, columns: 60, history: 20, minHours: 1, maxHours: 168, fileBytes: 10 * 1024 * 1024 } as const;
export const CLEAN_STEPS = ['trim', 'empty', 'dupes', 'numbers', 'dates', 'headers'] as const;
export type CleanStep = (typeof CLEAN_STEPS)[number];
export type ColumnKind = 'number' | 'date' | 'text';
export interface ColumnStats {
  name: string;
  kind: ColumnKind;
  filled: number;
  distinct: number;
  sum?: number;
  avg?: number;
  min?: number | string;
  max?: number | string;
  top?: { value: string; count: number }[];
}
export interface Refresh {
  at: string;
  rows: number;
  added: number;
  removed: number;
  error?: string;
}
export interface SheetInfo {
  id: number;
  title: string;
  source: 'file' | 'url';
  /** The file's name or the address. */
  from: string;
  steps: CleanStep[];
  everyHours: number;
  alert: boolean;
  columns: string[];
  rowCount: number;
  lastRefresh: string | null;
  error: string | null;
  history: Refresh[];
  createdAt: string;
}
export interface Sheet extends SheetInfo {
  rows: string[][];
  report: Record<string, number>;
}

const SCHEMA = defineSchema('work-sheets', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS desk_sheets (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, source TEXT NOT NULL, src TEXT NOT NULL, steps TEXT NOT NULL DEFAULT '[]', every_hours INTEGER NOT NULL DEFAULT 0, alert INTEGER NOT NULL DEFAULT 0, raw TEXT NOT NULL DEFAULT '{"columns":[],"rows":[]}', columns TEXT NOT NULL DEFAULT '[]', rows TEXT NOT NULL DEFAULT '[]', report TEXT NOT NULL DEFAULT '{}', history TEXT NOT NULL DEFAULT '[]', last_refresh TEXT, error TEXT, created_at TEXT NOT NULL);`);
});
const db = (app: AppContext): DatabaseSync => {
  ensureSchema(app.store.db, SCHEMA);
  return app.store.db;
};

// ---------------------------------------------------------------- cleaning (pure)

/** "$1,299.50", "1.299,50 €", "(12)", "45%" → a plain number as text; anything else unchanged. */
export function cleanNumber(s: string): string {
  const t = s.trim();
  if (!/\d/.test(t) || /[a-z]{2,}/i.test(t.replace(/(usd|eur|gbp|chf)/gi, ''))) return s;
  let v = t.replace(/[\s$€£¥]|usd|eur|gbp|chf/gi, '');
  const neg = /^\(.*\)$/.test(v) || /^-/.test(v);
  v = v.replace(/[()]/g, '').replace(/^-/, '').replace(/%$/, '');
  if (!/^[\d.,]+$/.test(v)) return s;
  const lastDot = v.lastIndexOf('.');
  const lastComma = v.lastIndexOf(',');
  if (lastComma > lastDot && v.length - lastComma - 1 !== 3) v = v.replace(/\./g, '').replace(',', '.');
  else if (lastComma > lastDot && lastDot >= 0) v = v.replace(/\./g, '').replace(',', '.');
  else v = v.replace(/,/g, '');
  const n = Number(v);
  return Number.isFinite(n) ? String(neg ? -n : n) : s;
}
/** A date in a common shape → YYYY-MM-DD; anything else unchanged. */
export function cleanDate(s: string): string {
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  if (!/\d/.test(t) || /^-?[\d.,]+$/.test(t)) return s;
  const ms = toDate(t);
  return ms === null ? s : new Date(ms).toISOString().slice(0, 10);
}
const kindOf = (vals: string[]): ColumnKind => {
  const f = vals.filter((v) => v.trim());
  if (!f.length) return 'text';
  if (f.filter((v) => toNumber(v) !== null).length / f.length >= 0.8) return 'number';
  if (f.filter((v) => /\d/.test(v) && toDate(v) !== null && toNumber(v) === null).length / f.length >= 0.8) return 'date';
  return 'text';
};

/** Runs the cleaning steps over a table; returns the clean table and how many cells or rows each step changed. */
export function cleanTable(t: { columns: string[]; rows: string[][] }, steps: readonly CleanStep[]): { columns: string[]; rows: string[][]; report: Record<string, number> } {
  let columns = [...t.columns];
  let rows = t.rows.map((r) => columns.map((_, i) => String(r[i] ?? '')));
  const report: Record<string, number> = {};
  const count = (k: string, n: number) => {
    if (n) report[k] = (report[k] ?? 0) + n;
  };
  if (steps.includes('trim')) {
    let n = 0;
    rows = rows.map((r) => r.map((c) => {
      const v = c.replace(/\s+/g, ' ').trim();
      if (v !== c) n++;
      return v;
    }));
    count('trim', n);
  }
  if (steps.includes('empty')) {
    const before = rows.length;
    rows = rows.filter((r) => r.some((c) => c.trim()));
    count('empty rows', before - rows.length);
    const keep = columns.map((_, i) => rows.some((r) => r[i]?.trim()));
    count('empty columns', keep.filter((k) => !k).length);
    columns = columns.filter((_, i) => keep[i]);
    rows = rows.map((r) => r.filter((_, i) => keep[i]));
  }
  if (steps.includes('dupes')) {
    const seen = new Set<string>();
    const before = rows.length;
    rows = rows.filter((r) => {
      const k = JSON.stringify(r.map((c) => c.trim().toLowerCase()));
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    count('duplicates', before - rows.length);
  }
  for (const step of ['numbers', 'dates'] as const) {
    if (!steps.includes(step)) continue;
    let n = 0;
    columns.forEach((_, i) => {
      const vals = rows.map((r) => r[i]);
      const fixed = vals.map((v) => (step === 'numbers' ? cleanNumber(v) : cleanDate(v)));
      const ok = fixed.filter((v, j) => v.trim() && (step === 'numbers' ? toNumber(v) !== null && /^-?\d+(\.\d+)?$/.test(v) : /^\d{4}-\d{2}-\d{2}$/.test(v)) && vals[j].trim()).length;
      if (ok / Math.max(1, vals.filter((v) => v.trim()).length) < 0.8) return;
      rows.forEach((r, j) => {
        if (fixed[j] !== r[i]) {
          r[i] = fixed[j];
          n++;
        }
      });
    });
    count(step, n);
  }
  if (steps.includes('headers')) {
    const seen = new Map<string, number>();
    let n = 0;
    columns = columns.map((c, i) => {
      let v = c.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || `Column ${i + 1}`;
      v = v.charAt(0).toUpperCase() + v.slice(1);
      const k = v.toLowerCase();
      const times = (seen.get(k) ?? 0) + 1;
      seen.set(k, times);
      if (times > 1) v = `${v} ${times}`;
      if (v !== c) n++;
      return v;
    });
    count('headers', n);
  }
  return { columns, rows, report };
}

/** Per column: its kind, how many cells are filled and distinct, sums for numbers, ranges for dates, top values for text. */
export function columnStats(t: { columns: string[]; rows: string[][] }): ColumnStats[] {
  return t.columns.map((name, i) => {
    const vals = t.rows.map((r) => r[i] ?? '');
    const filled = vals.filter((v) => v.trim());
    const kind = kindOf(vals);
    const s: ColumnStats = { name, kind, filled: filled.length, distinct: new Set(filled).size };
    if (kind === 'number') {
      const nums = filled.map((v) => toNumber(v)).filter((x): x is number => x !== null);
      const sum = nums.reduce((a, b) => a + b, 0);
      Object.assign(s, { sum: Math.round(sum * 100) / 100, avg: nums.length ? Math.round((sum / nums.length) * 100) / 100 : 0, min: nums.length ? Math.min(...nums) : 0, max: nums.length ? Math.max(...nums) : 0 });
    } else if (kind === 'date') {
      const ds = filled.map((v) => toDate(v)).filter((x): x is number => x !== null).sort((a, b) => a - b);
      if (ds.length) Object.assign(s, { min: new Date(ds[0]).toISOString().slice(0, 10), max: new Date(ds.at(-1)!).toISOString().slice(0, 10) });
    } else {
      const c = new Map<string, number>();
      for (const v of filled) c.set(v, (c.get(v) ?? 0) + 1);
      s.top = [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([value, count]) => ({ value: value.slice(0, 80), count }));
    }
    return s;
  });
}

/** A JSON feed (an array of objects, or an object holding one) → a table. */
export function tableFromJson(name: string, text: string): Table {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new TableError(`${name} is not CSV or JSON.`);
  }
  const list = Array.isArray(v) ? v : Object.values(v as Record<string, unknown>).find((x) => Array.isArray(x));
  if (!Array.isArray(list) || !list.length) throw new TableError(`${name} has no list of rows.`);
  const columns: string[] = [];
  for (const o of list.slice(0, SHEETS.rows)) if (o && typeof o === 'object') for (const k of Object.keys(o)) if (!columns.includes(k) && columns.length < SHEETS.columns) columns.push(k);
  const cell = (x: unknown) => (x === null || x === undefined ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x));
  return { name, columns, rows: list.slice(0, SHEETS.rows).map((o) => columns.map((c) => cell((o as Record<string, unknown>)?.[c]))) };
}

/** A chart's series: y summed (or counted, averaged) per x, in x order; at most 50 points. */
export function chartSeries(t: { columns: string[]; rows: string[][] }, x: string, y: string | undefined, fn: AggFn = 'sum'): { labels: string[]; values: number[] } {
  if (!t.columns.includes(x)) throw new WorkError(400, en('That column is not in the sheet.'));
  if (y && !t.columns.includes(y)) throw new WorkError(400, en('That column is not in the sheet.'));
  const agg = y && fn !== 'count' ? { fn, column: y, as: 'v' } : { fn: 'count' as const, as: 'v' };
  const r = runQuery({ name: 'sheet', columns: t.columns, rows: t.rows }, { groupBy: [x], aggregates: [agg], sort: { by: x, dir: 'asc' }, limit: 200 });
  const pts = r.rows.slice(0, 50);
  return { labels: pts.map((p) => String(p[0] ?? '')), values: pts.map((p) => Number(p[1] ?? 0) || 0) };
}

const diffCount = (a: string[][], b: string[][]) => {
  const before = new Set(a.map((r) => JSON.stringify(r)));
  const after = new Set(b.map((r) => JSON.stringify(r)));
  return { added: [...after].filter((r) => !before.has(r)).length, removed: [...before].filter((r) => !after.has(r)).length };
};

type Row = { id: number; title: string; source: 'file' | 'url'; src: string; steps: string; every_hours: number; alert: number; raw: string; columns: string; rows: string; report: string; history: string; last_refresh: string | null; error: string | null; created_at: string };
const info = (r: Row): SheetInfo => ({ id: r.id, title: r.title, source: r.source, from: r.src, steps: JSON.parse(r.steps) as CleanStep[], everyHours: r.every_hours, alert: Boolean(r.alert), columns: JSON.parse(r.columns) as string[], rowCount: (JSON.parse(r.rows) as unknown[]).length, lastRefresh: r.last_refresh, error: r.error, history: JSON.parse(r.history) as Refresh[], createdAt: r.created_at });
const cleanSteps = (v: unknown): CleanStep[] => (Array.isArray(v) ? CLEAN_STEPS.filter((s) => v.includes(s)) : [...CLEAN_STEPS]);
const hoursOf = (v: unknown): number => {
  const n = Math.round(Number(v ?? 0));
  return !Number.isFinite(n) || n <= 0 ? 0 : Math.min(SHEETS.maxHours, Math.max(SHEETS.minHours, n));
};

export class Sheets {
  readonly #app: AppContext;
  constructor(app: AppContext) {
    this.#app = app;
  }
  #now = () => this.#app.now().toISOString();
  #row(id: number): Row {
    const r = db(this.#app).prepare('SELECT * FROM desk_sheets WHERE id = ?').get(id) as Row | undefined;
    if (!r) throw new WorkError(404, en('Not found'));
    return r;
  }
  list(): SheetInfo[] {
    return (db(this.#app).prepare('SELECT * FROM desk_sheets ORDER BY id DESC LIMIT 100').all() as Row[]).map(info);
  }
  get(id: number, limit = 200): Sheet {
    const r = this.#row(id);
    return { ...info(r), rows: (JSON.parse(r.rows) as string[][]).slice(0, limit), report: JSON.parse(r.report) as Record<string, number> };
  }
  table(id: number): Table {
    const r = this.#row(id);
    return { name: r.title, columns: JSON.parse(r.columns) as string[], rows: JSON.parse(r.rows) as string[][] };
  }
  #store(id: number, raw: Table, steps: CleanStep[], o: { refresh?: boolean } = {}): void {
    if (raw.columns.length > SHEETS.columns) raw = { ...raw, columns: raw.columns.slice(0, SHEETS.columns), rows: raw.rows.map((r) => r.slice(0, SHEETS.columns)) };
    if (raw.rows.length > SHEETS.rows) raw = { ...raw, rows: raw.rows.slice(0, SHEETS.rows) };
    const clean = cleanTable(raw, steps);
    const r = this.#row(id);
    const history = JSON.parse(r.history) as Refresh[];
    if (o.refresh) {
      const d = diffCount(JSON.parse(r.rows) as string[][], clean.rows);
      history.unshift({ at: this.#now(), rows: clean.rows.length, ...d });
    }
    db(this.#app).prepare('UPDATE desk_sheets SET raw = ?, columns = ?, rows = ?, report = ?, history = ?, last_refresh = ?, error = NULL WHERE id = ?').run(JSON.stringify({ columns: raw.columns, rows: raw.rows }), JSON.stringify(clean.columns), JSON.stringify(clean.rows), JSON.stringify(clean.report), JSON.stringify(history.slice(0, SHEETS.history)), this.#now(), id);
  }
  #insert(title: string, source: 'file' | 'url', src: string, v: { steps?: unknown; everyHours?: unknown; alert?: unknown }): number {
    const n = (db(this.#app).prepare('SELECT COUNT(*) AS n FROM desk_sheets').get() as { n: number }).n;
    if (n >= SHEETS.max) throw new WorkError(409, en('You have 40 sheets. Remove one first.'));
    const r = db(this.#app).prepare('INSERT INTO desk_sheets (title, source, src, steps, every_hours, alert, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(clip(title, 120) || 'Sheet', source, src, JSON.stringify(cleanSteps(v.steps)), source === 'url' ? hoursOf(v.everyHours) : 0, v.alert ? 1 : 0, this.#now());
    return Number(r.lastInsertRowid);
  }
  /** From a file's bytes (an upload or a Library document). */
  fromFile(v: { name?: unknown; bytes: Buffer; title?: unknown; steps?: unknown; sheet?: unknown }): Sheet {
    const name = clip(v.name, 200) || 'table.csv';
    if (v.bytes.length > SHEETS.fileBytes) throw new WorkError(413, en('That file is too big (10 MB at most).'));
    let t: Table;
    try {
      t = readTable(name, v.bytes, v.sheet ? String(v.sheet) : undefined);
    } catch (err) {
      throw new WorkError(400, (err as Error).message);
    }
    const id = this.#insert(clip(v.title, 120) || name.replace(/\.[^.]+$/, ''), 'file', name, v);
    this.#store(id, t, cleanSteps(v.steps));
    return this.get(id);
  }
  fromLibrary(docId: number, v: { title?: unknown; steps?: unknown; sheet?: unknown }): Sheet {
    const lib = this.#app.library;
    const doc = lib?.get(docId);
    if (!lib || !doc) throw new WorkError(404, en('Not found'));
    const bytes = lib.file(doc);
    if (!bytes) throw new WorkError(404, en('Not found'));
    return this.fromFile({ name: doc.name, bytes, title: v.title ?? doc.title ?? doc.name, steps: v.steps, sheet: v.sheet });
  }
  /** A live sheet: read now from a public CSV or JSON address, then every `everyHours` hours. */
  async fromUrl(v: { url?: unknown; title?: unknown; steps?: unknown; everyHours?: unknown; alert?: unknown }): Promise<Sheet> {
    const u = webUrl(v.url);
    const t = await this.#read(u);
    const id = this.#insert(clip(v.title, 120) || u.hostname.replace(/^www\./, ''), 'url', u.href, { ...v, everyHours: v.everyHours ?? 24 });
    this.#store(id, t, cleanSteps(v.steps));
    return this.get(id);
  }
  async #read(u: URL): Promise<Table> {
    let got: { text: string; type: string };
    try {
      got = await readPublic(this.#app, u, AbortSignal.timeout(45_000));
    } catch (err) {
      throw new WorkError(502, (err as Error).message);
    }
    try {
      const t = got.text.trimStart();
      return /json/i.test(got.type) || /^[[{]/.test(t) ? tableFromJson(u.pathname.split('/').pop() || u.host, t) : tableFromGrid(u.host, parseCsv(got.text, /\t/.test(t.split('\n')[0] ?? '') ? '\t' : undefined));
    } catch (err) {
      throw new WorkError(400, (err as Error).message);
    }
  }
  update(id: number, v: { title?: unknown; steps?: unknown; everyHours?: unknown; alert?: unknown }): Sheet {
    const r = this.#row(id);
    const steps = v.steps !== undefined ? cleanSteps(v.steps) : (JSON.parse(r.steps) as CleanStep[]);
    db(this.#app).prepare('UPDATE desk_sheets SET title = ?, steps = ?, every_hours = ?, alert = ? WHERE id = ?').run(v.title !== undefined ? clip(v.title, 120) || r.title : r.title, JSON.stringify(steps), r.source === 'url' && v.everyHours !== undefined ? hoursOf(v.everyHours) : r.every_hours, v.alert !== undefined ? (v.alert ? 1 : 0) : r.alert, id);
    if (v.steps !== undefined) this.#store(id, JSON.parse(r.raw) as Table, steps);
    return this.get(id);
  }
  remove(id: number): boolean {
    this.#row(id);
    return db(this.#app).prepare('DELETE FROM desk_sheets WHERE id = ?').run(id).changes > 0;
  }
  /** Reads a live sheet again now (the same cleaning steps run on the new rows). */
  async refresh(id: number): Promise<Sheet> {
    const r = this.#row(id);
    if (r.source !== 'url') throw new WorkError(409, en('Only a live sheet refreshes from its address.'));
    try {
      const t = await this.#read(new URL(r.src));
      this.#store(id, t, JSON.parse(r.steps) as CleanStep[], { refresh: true });
    } catch (err) {
      const history = JSON.parse(r.history) as Refresh[];
      history.unshift({ at: this.#now(), rows: (JSON.parse(r.rows) as unknown[]).length, added: 0, removed: 0, error: clip((err as Error).message, 200) });
      db(this.#app).prepare('UPDATE desk_sheets SET error = ?, last_refresh = ?, history = ? WHERE id = ?').run(clip((err as Error).message, 300), this.#now(), JSON.stringify(history.slice(0, SHEETS.history)), id);
    }
    const s = this.get(id, 0);
    const last = s.history[0];
    if (s.alert && last && !last.error && (last.added || last.removed)) deskNote(this.#app, trOwner(en('The live sheet "{title}" changed: {added} new rows, {removed} gone.'), this.#app.settings.get(), { title: s.title, added: last.added, removed: last.removed }), { title: trOwner(en('Work desk'), this.#app.settings.get()), tag: `desk-sheet-${id}` });
    return this.get(id);
  }
  stats(id: number): ColumnStats[] {
    return columnStats(this.table(id));
  }
  chart(id: number, v: { x?: unknown; y?: unknown; fn?: unknown }): { labels: string[]; values: number[]; x: string; y: string | null; fn: AggFn } {
    const t = this.table(id);
    const x = String(v.x ?? t.columns[0] ?? '');
    const y = v.y ? String(v.y) : null;
    const fn = (['sum', 'avg', 'count', 'min', 'max'] as const).includes(v.fn as AggFn) ? (v.fn as AggFn) : y ? 'sum' : 'count';
    return { ...chartSeries(t, x, y ?? undefined, fn), x, y, fn };
  }
  export(id: number, format: 'csv' | 'xlsx'): { bytes: Buffer; name: string; type: string } {
    const t = this.table(id);
    const spec = { format, title: t.name, template: 'plain', content: '', sheets: [{ name: t.name.slice(0, 31) || 'Sheet', rows: [t.columns, ...t.rows].map((r) => r.map((c) => (/^-?\d+(\.\d+)?$/.test(c) ? Number(c) : c))) }] } as unknown as Parameters<typeof makeXlsx>[0];
    const safe = t.name.replace(/[^\w.-]+/g, '-').slice(0, 60) || 'sheet';
    return format === 'xlsx' ? { bytes: makeXlsx(spec), name: `${safe}.xlsx`, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } : { bytes: makeCsv(spec), name: `${safe}.csv`, type: 'text/csv; charset=utf-8' };
  }
  /** The tick: live sheets that are due (one per tick, so a slow feed never holds the others up). */
  async due(now: Date): Promise<void> {
    for (const r of db(this.#app).prepare("SELECT * FROM desk_sheets WHERE source = 'url' AND every_hours > 0").all() as Row[]) {
      if (r.last_refresh && now.getTime() - Date.parse(r.last_refresh) < r.every_hours * 3600_000) continue;
      await this.refresh(r.id);
      return;
    }
  }
}

const ONE = new WeakMap<object, Sheets>();
export function sheetsFor(app: AppContext): Sheets {
  let s = ONE.get(app);
  if (!s) ONE.set(app, (s = new Sheets(app)));
  return s;
}
