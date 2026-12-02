// T207 (15, owner 2026-12-02): habits. Small things done with a rhythm (every day, or N times a week),
// ticked off on the Today tile, the Habits page, in chat (habit_* tools), and from Telegram or Discord
// (/habit). Streaks count days (daily habits) or weeks that reached their number (weekly ones). An
// optional gentle check-in comes once a day at a time the owner picks, only while something is still
// open today, through the reminders feed (src/destinations.ts) and a phone push outside quiet hours.
// Wording is kind and never counts what was missed: a broken streak is "a fresh start".
// Each space has its own habits (a household member's live in their own database).
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from './chat.ts';
import { postAlert } from './destinations.ts';
import { localDay } from './family.ts';
import { en, trOwner } from './i18n.ts';
import { quietNow } from './life.ts';
import { privateLocalOn } from './net-guard.ts';
import { zonedParts } from './planner.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';

export const HABITS = { max: 40, nameMax: 80 } as const;
const DAY_MS = 86_400_000;

export interface Habit {
  id: number;
  name: string;
  /** Times a week; 7 = every day. */
  perWeek: number;
  daily: boolean;
  position: number;
  createdAt: string;
  archivedAt: string | null;
}
export interface HabitStatus extends Habit {
  doneToday: boolean;
  /** Ticks this week (Monday to Sunday). */
  week: number;
  /** Daily: days in a row; weekly: weeks in a row that reached the number. */
  streak: number;
  best: number;
  /** The last 7 days, oldest first: true = ticked. */
  last7: boolean[];
  /** Still open: a daily one not ticked today, or a weekly one short of its number and not ticked today. */
  open: boolean;
}
export interface HabitPrefs {
  checkin: boolean;
  at: string;
}
export class HabitError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export const HABIT_LINES = [en('Give the habit a name.'), en('Habit not found.'), en('You have the most habits this keeps.'), en('A week has 1 to 7 times.')];

const SCHEMA = defineSchema('habits', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS habits (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, per_week INTEGER NOT NULL DEFAULT 7, position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, archived_at TEXT);
CREATE TABLE IF NOT EXISTS habit_checks (habit_id INTEGER NOT NULL, day TEXT NOT NULL, at TEXT NOT NULL, via TEXT NOT NULL DEFAULT 'app', PRIMARY KEY (habit_id, day));
CREATE TABLE IF NOT EXISTS habit_prefs (k TEXT PRIMARY KEY, v TEXT NOT NULL);`);
});

type Row = { id: number; name: string; per_week: number; position: number; created_at: string; archived_at: string | null };
const toHabit = (r: Row): Habit => ({ id: r.id, name: r.name, perWeek: r.per_week, daily: r.per_week >= 7, position: r.position, createdAt: r.created_at, archivedAt: r.archived_at });
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/** The Monday of a local day's week. */
export function weekStart(day: string): string {
  const wd = new Date(`${day}T12:00:00Z`).getUTCDay();
  return addDays(day, -((wd + 6) % 7));
}
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Days in a row ending today (or yesterday, when today is not ticked yet). */
export function dayStreak(days: Set<string>, today: string): number {
  let d = days.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (days.has(d)) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}
/** Weeks in a row that reached `perWeek` ticks, ending this week (when reached) or last week. */
export function weekStreak(days: Set<string>, today: string, perWeek: number): number {
  const count = (monday: string) => Array.from({ length: 7 }, (_, i) => addDays(monday, i)).filter((d) => days.has(d)).length;
  let w = weekStart(today);
  if (count(w) < perWeek) w = addDays(w, -7);
  let n = 0;
  while (count(w) >= perWeek && n < 520) {
    n++;
    w = addDays(w, -7);
  }
  return n;
}
function bestStreak(days: string[], perWeek: number): number {
  if (!days.length) return 0;
  const set = new Set(days);
  let best = 0;
  if (perWeek >= 7) {
    for (const d of days) if (!set.has(addDays(d, -1))) best = Math.max(best, dayStreak(set, d));
    return best;
  }
  const weeks = [...new Set(days.map(weekStart))];
  for (const w of weeks) best = Math.max(best, weekStreak(set, addDays(w, 6), perWeek));
  return best;
}

export interface HabitOptions {
  notify?: (title: string, body: string, tag: string) => Promise<void>;
  quiet?: () => boolean;
}

export class HabitBook {
  readonly #app: AppContext;
  readonly #db: DatabaseSync;
  readonly #o: HabitOptions;

  constructor(app: AppContext, db: DatabaseSync = app.store.db, o: HabitOptions = {}) {
    this.#app = app;
    this.#db = db;
    this.#o = o;
    ensureSchema(db, SCHEMA);
  }
  #tz(): string | undefined {
    return this.#app.settings.get().timeZone || undefined;
  }
  today(): string {
    return localDay(this.#app.now(), this.#tz());
  }
  #T(s: string, p?: Record<string, unknown>): string {
    return trOwner(s, this.#app.settings.get(), p);
  }
  #changed(): void {
    this.#app.events?.publish({ type: 'today', part: 'habits' } as never);
  }

  list(o: { archived?: boolean } = {}): Habit[] {
    const rows = this.#db.prepare(`SELECT * FROM habits ${o.archived ? '' : 'WHERE archived_at IS NULL'} ORDER BY position, id`).all() as Row[];
    return rows.map(toHabit);
  }
  get(id: number): Habit | undefined {
    const r = this.#db.prepare('SELECT * FROM habits WHERE id = ?').get(id) as Row | undefined;
    return r ? toHabit(r) : undefined;
  }
  /** A habit by number ("#3", "3") or by its name (exact, then the first one whose name holds the words). */
  find(ref: unknown): Habit | undefined {
    const s = String(ref ?? '').trim();
    if (!s) return undefined;
    const n = Number(s.replace(/^#/, ''));
    const list = this.list();
    if (Number.isInteger(n) && n > 0) return list.find((h) => h.id === n);
    const want = fold(s);
    return list.find((h) => fold(h.name) === want) ?? list.find((h) => fold(h.name).includes(want) || want.includes(fold(h.name)));
  }
  add(d: { name: unknown; perWeek?: unknown }): Habit {
    const name = String(d.name ?? '').replace(/\s+/g, ' ').trim().slice(0, HABITS.nameMax);
    if (!name) throw new HabitError(400, en('Give the habit a name.'));
    if (this.list().length >= HABITS.max) throw new HabitError(409, en('You have the most habits this keeps.'));
    const perWeek = this.#perWeek(d.perWeek ?? 7);
    const same = this.list().find((h) => fold(h.name) === fold(name));
    if (same) return same;
    const pos = (this.#db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM habits').get() as { p: number }).p;
    const id = Number(this.#db.prepare('INSERT INTO habits (name, per_week, position, created_at) VALUES (?, ?, ?, ?)').run(name, perWeek, pos, this.#app.now().toISOString()).lastInsertRowid);
    this.#changed();
    return this.get(id)!;
  }
  #perWeek(v: unknown): number {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 7) throw new HabitError(400, en('A week has 1 to 7 times.'));
    return n;
  }
  update(id: number, p: { name?: unknown; perWeek?: unknown; archived?: unknown; position?: unknown }): Habit {
    const h = this.get(id);
    if (!h) throw new HabitError(404, en('Habit not found.'));
    if (p.name !== undefined) {
      const name = String(p.name ?? '').replace(/\s+/g, ' ').trim().slice(0, HABITS.nameMax);
      if (!name) throw new HabitError(400, en('Give the habit a name.'));
      this.#db.prepare('UPDATE habits SET name = ? WHERE id = ?').run(name, id);
    }
    if (p.perWeek !== undefined) this.#db.prepare('UPDATE habits SET per_week = ? WHERE id = ?').run(this.#perWeek(p.perWeek), id);
    if (typeof p.archived === 'boolean') this.#db.prepare('UPDATE habits SET archived_at = ? WHERE id = ?').run(p.archived ? this.#app.now().toISOString() : null, id);
    if (Number.isInteger(p.position)) this.#db.prepare('UPDATE habits SET position = ? WHERE id = ?').run(Number(p.position), id);
    this.#changed();
    return this.get(id)!;
  }
  remove(id: number): boolean {
    const n = this.#db.prepare('DELETE FROM habits WHERE id = ?').run(id).changes;
    this.#db.prepare('DELETE FROM habit_checks WHERE habit_id = ?').run(id);
    if (n) this.#changed();
    return n > 0;
  }
  /** Ticks (or unticks) a habit for a day (today by default; at most 6 days back, never ahead). */
  check(id: number, o: { day?: unknown; done?: boolean; via?: string } = {}): HabitStatus {
    const h = this.get(id);
    if (!h) throw new HabitError(404, en('Habit not found.'));
    const today = this.today();
    let day = typeof o.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.day) ? o.day : today;
    if (day > today || day < addDays(today, -6)) day = today;
    if (o.done === false) this.#db.prepare('DELETE FROM habit_checks WHERE habit_id = ? AND day = ?').run(id, day);
    else this.#db.prepare('INSERT INTO habit_checks (habit_id, day, at, via) VALUES (?, ?, ?, ?) ON CONFLICT(habit_id, day) DO NOTHING').run(id, day, this.#app.now().toISOString(), String(o.via ?? 'app').slice(0, 20));
    this.#changed();
    return this.status(id)!;
  }
  #days(id: number): string[] {
    return (this.#db.prepare('SELECT day FROM habit_checks WHERE habit_id = ? ORDER BY day').all(id) as { day: string }[]).map((r) => r.day);
  }
  status(id: number): HabitStatus | undefined {
    const h = this.get(id);
    return h ? this.#status(h, this.today()) : undefined;
  }
  #status(h: Habit, today: string): HabitStatus {
    const days = this.#days(h.id);
    const set = new Set(days);
    const mon = weekStart(today);
    const week = days.filter((d) => d >= mon && d <= today).length;
    const doneToday = set.has(today);
    return {
      ...h,
      doneToday,
      week,
      streak: h.daily ? dayStreak(set, today) : weekStreak(set, today, h.perWeek),
      best: bestStreak(days, h.perWeek),
      last7: Array.from({ length: 7 }, (_, i) => set.has(addDays(today, i - 6))),
      open: !doneToday && (h.daily || week < h.perWeek),
    };
  }
  all(): HabitStatus[] {
    const today = this.today();
    return this.list().map((h) => this.#status(h, today));
  }
  /** Today's tile: every habit with today's tick, this week's count and the streak (none: no tile). */
  todayTile(): { habits: HabitStatus[]; open: number } | undefined {
    const habits = this.all();
    if (!habits.length) return undefined;
    return { habits, open: habits.filter((h) => h.open).length };
  }

  // ---------------------------------------------------------------- the check-in
  prefs(): HabitPrefs {
    const rows = Object.fromEntries((this.#db.prepare('SELECT k, v FROM habit_prefs').all() as { k: string; v: string }[]).map((r) => [r.k, r.v]));
    return { checkin: rows.checkin === '1', at: /^\d\d:\d\d$/.test(rows.at ?? '') ? rows.at : '20:00' };
  }
  setPrefs(p: Partial<HabitPrefs>): HabitPrefs {
    const put = this.#db.prepare('INSERT INTO habit_prefs (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v');
    if (typeof p.checkin === 'boolean') put.run('checkin', p.checkin ? '1' : '0');
    if (typeof p.at === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(p.at)) put.run('at', p.at);
    return this.prefs();
  }
  /** The kind check-in line for what is still open (undefined: nothing open). */
  checkinText(): string | undefined {
    const open = this.all().filter((h) => h.open);
    if (!open.length) return undefined;
    const names = open.map((h) => h.name).join(', ');
    return this.#T(en('A gentle check-in: did you get to {names} today? Tick them off on Today, or just tell me. And if today was not the day, that is okay too.'), { names });
  }
  /** The reminder tick: one check-in a day at the chosen time, only while something is open. */
  due(now: Date = this.#app.now()): number {
    if (privateLocalOn()) return 0;
    let p: HabitPrefs;
    try {
      p = this.prefs();
    } catch {
      return 0;
    }
    if (!p.checkin) return 0;
    const z = zonedParts(now, this.#tz());
    const [h, m] = p.at.split(':').map(Number);
    if (z.h * 60 + z.mi < h * 60 + m) return 0;
    const day = localDay(now, this.#tz());
    const last = this.#db.prepare("SELECT v FROM habit_prefs WHERE k = 'lastCheckin'").get() as { v: string } | undefined;
    if (last?.v === day) return 0;
    this.#db.prepare("INSERT INTO habit_prefs (k, v) VALUES ('lastCheckin', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(day);
    const body = this.checkinText();
    if (!body) return 0;
    try {
      postAlert(this.#app, 'reminders', { role: 'notice', content: `habits: ${body}`, meta: { habits: { day } } });
    } catch {
      /* the push still goes */
    }
    if (!(this.#o.quiet ? this.#o.quiet() : quietNow(this.#app, now))) {
      const push = this.#o.notify ?? ((a: string, b: string, tag: string) => this.#app.push?.notifyOwner(a, b, '/#view=habits', tag) ?? Promise.resolve());
      void push(this.#T(en('Habits')), body, 'habits-checkin').catch(() => undefined);
    }
    return 1;
  }
}

/** One line per habit for her tools and the chat commands (kind words; no "missed" counts). */
export function habitLine(h: HabitStatus): string {
  const rhythm = h.daily ? 'every day' : `${h.perWeek}× a week`;
  const streak = h.streak ? (h.daily ? `, ${h.streak} day${h.streak === 1 ? '' : 's'} in a row` : `, ${h.streak} week${h.streak === 1 ? '' : 's'} in a row`) : '';
  const week = h.daily ? '' : `, ${h.week} of ${h.perWeek} this week`;
  return `${h.doneToday ? '✓' : '○'} #${h.id} ${h.name} (${rhythm}${week}${streak})`;
}

const BOOKS = new WeakMap<object, HabitBook>();
/** This space's habits (made on first use over the space's own database). */
export function habitsFor(app: AppContext): HabitBook {
  let b = BOOKS.get(app);
  if (!b) BOOKS.set(app, (b = new HabitBook(app, app.store.db)));
  return b;
}
/** Tests and the server's member spaces can hand in their own (fake notify/quiet). */
export function setHabitsFor(app: AppContext, book: HabitBook): void {
  BOOKS.set(app, book);
}
