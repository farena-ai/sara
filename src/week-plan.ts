// T207 (16, owner 2026-12-02): weekly planning, one more step after the weekly look back
// (src/review.ts). Pick next week's top three from goals (their next step), board cards and to-dos,
// and give each a time: a to-do gets that due date (src/planner.ts), a goal step its new date
// (src/long-goals.ts), and, when the person ticks "On my calendar", an event through the same
// calendar_add tool the Calendar page uses (the person's click is the OK there, as on the Calendar;
// in chat her calendar tools ask as they always do). The three are kept per week so Today, the
// review and her tool can show them.
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from './chat.ts';
import { boardFor } from './board.ts';
import { localDay } from './family.ts';
import { en } from './i18n.ts';
import { zonedToUtc, type Task } from './planner.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';

export const WEEK_TOP = 3;
const DAY_MS = 86_400_000;
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

export interface WeekCandidate {
  key: string;
  kind: 'goal' | 'card' | 'todo';
  title: string;
  /** The goal's title, the to-do's project. */
  from?: string;
  /** Its date now (YYYY-MM-DD). */
  due?: string;
  /** Why it is on the list, an English key for t(). */
  why: string;
}
export interface WeekPick {
  key: string;
  title: string;
  day: string;
  time?: string;
  /** The calendar account the event went to. */
  calendar?: string;
}
export class WeekPlanError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export const WEEK_LINES = [en('Overdue'), en('Due next week'), en('In Doing'), en('High priority'), en('Next step of a goal'), en('Open'), en('Pick up to three.'), en('Pick a day in next week.'), en('That is not on the list any more.')];

const SCHEMA = defineSchema('week-plan', 1, (db) => {
  db.exec('CREATE TABLE IF NOT EXISTS week_plans (week TEXT PRIMARY KEY, picks TEXT NOT NULL, at TEXT NOT NULL);');
});

/** Monday of the week after `today` (a local YYYY-MM-DD). On a Sunday or Monday morning review "next week" is still the coming Monday. */
export function nextWeekOf(today: string): string {
  const wd = new Date(`${today}T12:00:00Z`).getUTCDay();
  return addDays(today, wd === 0 ? 1 : 8 - wd);
}

export class WeekPlanner {
  readonly #app: AppContext;
  readonly #db: DatabaseSync;
  constructor(app: AppContext, db: DatabaseSync = app.store.db) {
    this.#app = app;
    this.#db = db;
    ensureSchema(db, SCHEMA);
  }
  #tz(): string | undefined {
    return this.#app.settings.get().timeZone || undefined;
  }
  week(): string {
    return nextWeekOf(localDay(this.#app.now(), this.#tz()));
  }
  days(week = this.week()): string[] {
    return Array.from({ length: 7 }, (_, i) => addDays(week, i));
  }
  saved(week = this.week()): WeekPick[] {
    const r = this.#db.prepare('SELECT picks FROM week_plans WHERE week = ?').get(week) as { picks: string } | undefined;
    try {
      return r ? (JSON.parse(r.picks) as WeekPick[]) : [];
    } catch {
      return [];
    }
  }
  /** This week's three (the plan made last week), for Today and her tool. */
  thisWeek(): { week: string; picks: WeekPick[] } {
    const today = localDay(this.#app.now(), this.#tz());
    const wd = new Date(`${today}T12:00:00Z`).getUTCDay();
    const monday = addDays(today, -((wd + 6) % 7));
    return { week: monday, picks: this.saved(monday) };
  }

  /** What can be picked: goals' next steps, then cards and to-dos (overdue, due next week, in Doing, high priority, the rest). */
  candidates(): WeekCandidate[] {
    const tz = this.#tz();
    const week = this.week();
    const end = addDays(week, 7);
    const now = this.#app.now().getTime();
    const day = (iso: string) => localDay(new Date(iso), tz);
    const out: WeekCandidate[] = [];
    for (const g of this.#app.longGoals?.list({ open: true }) ?? []) {
      if (g.status !== 'active') continue;
      const i = g.milestones.findIndex((m) => m.status === 'todo');
      if (i < 0) continue;
      const m = g.milestones[i];
      out.push({ key: `goal:${g.id}:${i}`, kind: 'goal', title: m.text, from: g.title, ...(m.due ? { due: m.due } : {}), why: 'Next step of a goal' });
    }
    const planner = this.#app.planner;
    if (planner) {
      const board = this.#app.board ?? boardFor(planner);
      const roleOf = (t: Task) => {
        try {
          const c = board.card(t.id);
          return c ? board.column(c.columnId)?.role : undefined;
        } catch {
          return undefined;
        }
      };
      const rank = (t: Task, role: string | undefined): [number, string] => {
        if (t.dueAt && Date.parse(t.dueAt) < now) return [0, 'Overdue'];
        if (role === 'doing') return [1, 'In Doing'];
        if (t.dueAt && day(t.dueAt) < end) return [2, 'Due next week'];
        if (t.priority === 'high') return [3, 'High priority'];
        return [4, 'Open'];
      };
      const tasks = planner.tasks({ status: 'open' }).filter((t) => t.status === 'open').slice(0, 300);
      const ranked = tasks.map((t) => {
        const role = roleOf(t);
        const [n, why] = rank(t, role);
        return { t, n, why, card: role === 'doing' || role === 'waiting' };
      });
      ranked.sort((a, b) => a.n - b.n || String(a.t.dueAt ?? '9').localeCompare(String(b.t.dueAt ?? '9')) || a.t.id - b.t.id);
      for (const r of ranked.slice(0, 30)) out.push({ key: `task:${r.t.id}`, kind: r.card ? 'card' : 'todo', title: r.t.title, ...(r.t.project ? { from: r.t.project } : {}), ...(r.t.dueAt ? { due: day(r.t.dueAt) } : {}), why: r.why });
    }
    return out;
  }

  /**
   * Keeps the three for next week and gives each its time: a to-do's due date, a goal step's date.
   * `addEvent` (the route): puts one on a calendar too; errors there are reported per pick.
   */
  async save(raw: unknown, o: { addEvent?: (p: WeekPick) => Promise<string> } = {}): Promise<{ week: string; picks: WeekPick[]; results: { key: string; ok: boolean; text: string }[] }> {
    const list = Array.isArray(raw) ? raw : [];
    if (list.length > WEEK_TOP) throw new WeekPlanError(400, en('Pick up to three.'));
    const week = this.week();
    const days = new Set(this.days(week));
    const known = new Map(this.candidates().map((c) => [c.key, c]));
    const picks: WeekPick[] = [];
    for (const x of list) {
      const p = (x ?? {}) as Record<string, unknown>;
      const key = String(p.key ?? '');
      const c = known.get(key);
      if (!c) throw new WeekPlanError(409, en('That is not on the list any more.'));
      const day = String(p.day ?? '');
      if (!days.has(day)) throw new WeekPlanError(400, en('Pick a day in next week.'));
      const time = typeof p.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(p.time) ? p.time : undefined;
      const calendar = typeof p.calendar === 'string' && p.calendar ? p.calendar.slice(0, 200) : undefined;
      picks.push({ key, title: c.title, day, ...(time ? { time } : {}), ...(calendar ? { calendar } : {}) });
    }
    const tz = this.#tz();
    const results: { key: string; ok: boolean; text: string }[] = [];
    for (const p of picks) {
      const [y, mo, d] = p.day.split('-').map(Number);
      const [h, mi] = (p.time ?? '17:00').split(':').map(Number);
      const at = zonedToUtc(y, mo, d, h, mi, tz).toISOString();
      try {
        if (p.key.startsWith('task:')) {
          this.#app.planner?.updateTask(Number(p.key.slice(5)), { dueAt: at });
        } else if (p.key.startsWith('goal:')) {
          const [, gid, idx] = p.key.split(':').map(Number);
          this.#app.longGoals?.update(gid, { milestoneDue: { index: idx, due: p.day } }, { by: 'person' });
        }
        let text = 'dated';
        if (p.calendar && o.addEvent) text = await o.addEvent(p);
        results.push({ key: p.key, ok: true, text });
      } catch (err) {
        results.push({ key: p.key, ok: false, text: (err as Error).message.slice(0, 300) });
      }
    }
    this.#db.prepare('INSERT INTO week_plans (week, picks, at) VALUES (?, ?, ?) ON CONFLICT(week) DO UPDATE SET picks = excluded.picks, at = excluded.at').run(week, JSON.stringify(picks), this.#app.now().toISOString());
    this.#app.events?.publish({ type: 'today', part: 'board' } as never);
    return { week, picks, results };
  }
}

/** The event's start and end (one hour; a pick without a time is all day). */
export function eventTimes(p: WeekPick): { start: string; end?: string } {
  if (!p.time) return { start: p.day };
  const [h, m] = p.time.split(':').map(Number);
  const endM = Math.min(23 * 60 + 59, h * 60 + m + 60);
  return { start: `${p.day}T${p.time}`, end: `${p.day}T${String(Math.floor(endM / 60)).padStart(2, '0')}:${String(endM % 60).padStart(2, '0')}` };
}

const PLANNERS = new WeakMap<object, WeekPlanner>();
export function weekPlanFor(app: AppContext): WeekPlanner {
  let w = PLANNERS.get(app);
  if (!w) PLANNERS.set(app, (w = new WeekPlanner(app, app.store.db)));
  return w;
}
