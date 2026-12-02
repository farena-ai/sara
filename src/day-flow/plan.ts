// T207 C (item 13): plan my day. She lays today's to-dos (each with an estimate: asked once, else her
// guess from Settings → Your day) around the calendar's events inside the working hours (Your day's
// work hours when they are set, else Settings → Your day) as time blocks. The plan shows in the
// Calendar's day view (kind "block", dashed while it is a draft) and can be dragged; Accept keeps the
// blocks here (local), and only with the owner's OK on an approval card also adds them to Google
// Calendar. "Re-plan" when something ran over: the past stays, the rest is laid out again from now.
// The layout is plain code (no model): the same to-dos and events always give the same plan.
import type { AppContext } from '../chat.ts';
import { en } from '../i18n.ts';
import { localDate } from '../memory-worker.ts';
import { myDayOf } from '../my-day.ts';
import { zonedParts, zonedToUtc, type Task } from '../planner.ts';
import { calendarEvents, dayBounds, hasCalendar } from '../today.ts';
import { dayFlowOf, minutesOf } from './settings.ts';
import { clip, dayStore, dayStoreIfAny, DayError } from './store.ts';

export interface PlanBlock {
  id: number;
  day: string;
  title: string;
  start: string;
  end: string;
  taskId: number | null;
  estMin: number;
  /** The estimate is her guess (the person never gave one for this to-do). */
  guessed: boolean;
  state: 'draft' | 'accepted';
  /** Added to Google Calendar (its event id). */
  googleId: string | null;
}
export interface BusySpan {
  start: string;
  end: string;
  title: string;
}
export interface DayPlan {
  day: string;
  window: { from: string; to: string };
  blocks: PlanBlock[];
  busy: BusySpan[];
  /** To-dos that did not fit today. */
  unplaced: { taskId: number; title: string; estMin: number }[];
  /** Drafts waiting for Accept. */
  drafts: number;
}
export type EventSource = (app: AppContext, from: Date, to: Date) => Promise<{ title: string; start: string; end?: string; allDay: boolean }[]>;

type Row = Record<string, unknown>;
const toBlock = (r: Row): PlanBlock => ({
  id: Number(r.id),
  day: String(r.day),
  title: String(r.title),
  start: String(r.start),
  end: String(r.end),
  taskId: r.task_id === null || r.task_id === undefined ? null : Number(r.task_id),
  estMin: Number(r.est_min),
  guessed: Number(r.guessed) === 1,
  state: r.state === 'accepted' ? 'accepted' : 'draft',
  googleId: (r.google_id as string | null) ?? null,
});

const STEP = 5 * 60_000;
const GAP = 5 * 60_000;

/** The estimate the person gave for a to-do (minutes), if any. */
export function estimateOf(app: AppContext, taskId: number): number | undefined {
  const v = dayStoreIfAny(app)?.get<number | null>(`est:${taskId}`, null);
  return typeof v === 'number' && v > 0 ? v : undefined;
}
export function setEstimate(app: AppContext, taskId: number, minutes: unknown): number {
  const n = Math.round(Number(minutes));
  if (!Number.isFinite(n) || n < 5 || n > 8 * 60) throw new DayError(en('An estimate is 5 minutes to 8 hours.'));
  if (!app.planner?.task(taskId)) throw new DayError(en('That to-do is gone.'), 404);
  dayStore(app).set(`est:${taskId}`, n);
  return n;
}

/** Her guess when there is no estimate: the setting, a little more for long or high-priority ones. */
export function guessEstimate(t: Pick<Task, 'title' | 'notes' | 'priority'>, base: number): number {
  const words = `${t.title} ${t.notes}`.split(/\s+/).filter(Boolean).length;
  let n = base;
  if (/\b(write|draft|prepare|review|plan|design|build|study|research|report|presentation)\b/i.test(t.title)) n = Math.max(n, 60);
  if (/\b(call|email|mail|send|pay|book|buy|order|text|reply|check)\b/i.test(t.title)) n = Math.min(n, 15);
  if (words > 40) n += 15;
  return Math.max(5, Math.min(240, n));
}

/** Today's working window: Your day's work hours today when set, else Settings → Your day. */
export function workWindow(app: AppContext, day: string): { from: Date; to: Date } {
  const s = app.settings.get();
  const tz = s.timeZone;
  const [y, mo, d] = day.split('-').map(Number);
  const wd = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  const mine = myDayOf(s as Parameters<typeof myDayOf>[0]);
  const w = mine && mine.preset !== 'none' ? mine.week[wd]?.work : undefined;
  const set = dayFlowOf(s);
  const fromHm = w?.from ?? set.plan.from;
  const toHm = w?.to ?? set.plan.to;
  const a = minutesOf(fromHm);
  let b = minutesOf(toHm);
  if (b <= a) b += 24 * 60;
  const from = zonedToUtc(y, mo, d, Math.floor(a / 60), a % 60, tz);
  return { from, to: new Date(from.getTime() + (b - a) * 60_000) };
}

export function planBlocks(app: AppContext, day: string): PlanBlock[] {
  const s = dayStoreIfAny(app);
  if (!s) return [];
  return (s.db.prepare('SELECT * FROM blocks WHERE day = ? ORDER BY start, id').all(day) as Row[]).map(toBlock);
}
/** Blocks between two instants (the Calendar). */
export function blocksBetween(app: AppContext, from: string, to: string): PlanBlock[] {
  const s = dayStoreIfAny(app);
  if (!s) return [];
  return (s.db.prepare('SELECT * FROM blocks WHERE start < ? AND end > ? ORDER BY start, id').all(to, from) as Row[]).map(toBlock);
}
export function planBlock(app: AppContext, id: number): PlanBlock | undefined {
  const r = dayStoreIfAny(app)?.db.prepare('SELECT * FROM blocks WHERE id = ?').get(id) as Row | undefined;
  return r ? toBlock(r) : undefined;
}

/** Today's to-dos for the plan: overdue and due today, then undated high-priority ones. */
export function todaysTodos(app: AppContext, now: Date): Task[] {
  const tz = app.settings.get().timeZone;
  const end = dayBounds(now, tz).end.getTime();
  const rank = { high: 0, normal: 1, low: 2 } as const;
  return (app.planner?.tasks({ status: 'open' }) ?? [])
    .filter((t) => (t.dueAt ? Date.parse(t.dueAt) < end : t.priority === 'high'))
    .sort((a, b) => {
      const ao = a.dueAt && Date.parse(a.dueAt) < now.getTime() ? 0 : 1;
      const bo = b.dueAt && Date.parse(b.dueAt) < now.getTime() ? 0 : 1;
      return ao - bo || rank[a.priority] - rank[b.priority] || (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9') || a.id - b.id;
    });
}

const defaultEvents: EventSource = async (app, from, to) => (hasCalendar(app) ? calendarEvents(app, from, to, 50) : []);

/** Free stretches of the window, between the busy spans (each at least `min` ms). */
export function freeGaps(from: number, to: number, busy: { start: number; end: number }[], min = 15 * 60_000): { start: number; end: number }[] {
  const spans = busy.filter((b) => b.end > from && b.start < to).sort((a, b) => a.start - b.start);
  const out: { start: number; end: number }[] = [];
  let at = from;
  for (const b of spans) {
    if (b.start - at >= min) out.push({ start: at, end: b.start });
    at = Math.max(at, b.end);
  }
  if (to - at >= min) out.push({ start: at, end: to });
  return out;
}

/**
 * Lays out today (or lays it out again: "Re-plan"). Past blocks and accepted blocks already on Google
 * stay; drafts and the rest of the accepted ones are placed again from now. Returns the plan.
 */
export async function planDay(app: AppContext, o: { events?: EventSource } = {}): Promise<DayPlan> {
  if (!app.planner) throw new DayError(en('The Planner is not available here.'), 404);
  const s = app.settings.get();
  const tz = s.timeZone;
  const now = app.now();
  const day = localDate(now, tz);
  const win = workWindow(app, day);
  const set = dayFlowOf(s);
  let events: Awaited<ReturnType<EventSource>> = [];
  try {
    events = await (o.events ?? defaultEvents)(app, win.from, win.to);
  } catch {
    events = [];
  }
  const busy: BusySpan[] = events
    .filter((e) => !e.allDay && e.end)
    .map((e) => ({ start: new Date(e.start).toISOString(), end: new Date(e.end!).toISOString(), title: clip(e.title, 120) }))
    .filter((e) => Date.parse(e.end) > Date.parse(e.start));
  const store = dayStore(app);
  const nowMs = now.getTime();
  // What stays: blocks that already began, and those on Google (moving them there needs the owner).
  const keep = planBlocks(app, day).filter((b) => Date.parse(b.start) <= nowMs || (b.state === 'accepted' && b.googleId));
  const keepIds = new Set(keep.map((b) => b.id));
  for (const b of planBlocks(app, day)) if (!keepIds.has(b.id)) store.db.prepare('DELETE FROM blocks WHERE id = ?').run(b.id);
  // A block that ran over (its time is past, its to-do still open) no longer covers it: it is placed again.
  const ranOver = (b: PlanBlock) => Date.parse(b.end) <= nowMs && app.planner?.task(b.taskId!)?.status === 'open';
  const covered = new Set(keep.filter((b) => b.taskId !== null && !ranOver(b)).map((b) => b.taskId!));
  const taken = [...busy.map((b) => ({ start: Date.parse(b.start), end: Date.parse(b.end) })), ...keep.map((b) => ({ start: Date.parse(b.start), end: Date.parse(b.end) }))];
  const startAt = Math.max(win.from.getTime(), Math.ceil(nowMs / STEP) * STEP);
  const unplaced: DayPlan['unplaced'] = [];
  for (const t of todaysTodos(app, now)) {
    if (covered.has(t.id)) continue;
    const given = estimateOf(app, t.id);
    const est = given ?? guessEstimate(t, set.plan.estimate);
    const need = est * 60_000;
    const gap = freeGaps(startAt, win.to.getTime(), taken, Math.min(need, 15 * 60_000)).find((g) => g.end - g.start >= need);
    if (!gap) {
      unplaced.push({ taskId: t.id, title: t.title, estMin: est });
      continue;
    }
    const st = gap.start;
    const en0 = st + need;
    store.db.prepare("INSERT INTO blocks (day, title, start, end, task_id, est_min, guessed, state) VALUES (?, ?, ?, ?, ?, ?, ?, 'draft')").run(day, clip(t.title, 200), new Date(st).toISOString(), new Date(en0).toISOString(), t.id, est, given === undefined ? 1 : 0);
    taken.push({ start: st, end: en0 + GAP });
  }
  store.set(`plan:${day}`, { at: now.toISOString(), unplaced });
  app.events?.publish({ type: 'day', what: 'plan' });
  return { ...planView(app, day), busy, unplaced };
}

/** The plan as it is now (no new layout). */
export function planView(app: AppContext, day?: string): DayPlan {
  const tz = app.settings.get().timeZone;
  const d = day ?? localDate(app.now(), tz);
  const win = workWindow(app, d);
  const blocks = planBlocks(app, d);
  const saved = dayStoreIfAny(app)?.get<{ unplaced?: DayPlan['unplaced'] } | null>(`plan:${d}`, null);
  return { day: d, window: { from: win.from.toISOString(), to: win.to.toISOString() }, blocks, busy: [], unplaced: saved?.unplaced ?? [], drafts: blocks.filter((b) => b.state === 'draft').length };
}

/** Moves a block (a drag): a new start, and an end (else the same length). Times as instants. */
export function moveBlock(app: AppContext, id: number, o: { start?: unknown; end?: unknown }): PlanBlock {
  const b = planBlock(app, id);
  if (!b) throw new DayError(en('That block is gone.'), 404);
  const st = Date.parse(String(o.start ?? ''));
  if (!Number.isFinite(st)) throw new DayError(en('I couldn’t read that time.'));
  const len = Date.parse(b.end) - Date.parse(b.start);
  const en0 = o.end !== undefined && o.end !== null && o.end !== '' ? Date.parse(String(o.end)) : st + len;
  if (!Number.isFinite(en0) || en0 <= st || en0 - st > 12 * 3_600_000) throw new DayError(en('A block ends after it starts, within the day.'));
  const tz = app.settings.get().timeZone;
  dayStore(app).db.prepare('UPDATE blocks SET start = ?, end = ?, day = ? WHERE id = ?').run(new Date(st).toISOString(), new Date(en0).toISOString(), localDate(new Date(st), tz), id);
  if (b.taskId !== null && Math.round((en0 - st) / 60_000) !== Math.round(len / 60_000)) dayStore(app).set(`est:${b.taskId}`, Math.round((en0 - st) / 60_000));
  app.events?.publish({ type: 'day', what: 'plan' });
  return planBlock(app, id)!;
}

export function removeBlock(app: AppContext, id: number): boolean {
  const s = dayStoreIfAny(app);
  const ok = Boolean(s && Number(s.db.prepare('DELETE FROM blocks WHERE id = ?').run(id).changes) > 0);
  if (ok) app.events?.publish({ type: 'day', what: 'plan' });
  return ok;
}

/** Accept: the drafts become the day's blocks (kept here). */
export function acceptPlan(app: AppContext, day?: string): PlanBlock[] {
  const d = day ?? localDate(app.now(), app.settings.get().timeZone);
  const s = dayStore(app);
  s.db.prepare("UPDATE blocks SET state = 'accepted' WHERE day = ? AND state = 'draft'").run(d);
  app.events?.publish({ type: 'day', what: 'plan' });
  return planBlocks(app, d);
}

/** Clears today's drafts (Accepted blocks stay). */
export function clearDrafts(app: AppContext, day?: string): number {
  const d = day ?? localDate(app.now(), app.settings.get().timeZone);
  const n = Number(dayStore(app).db.prepare("DELETE FROM blocks WHERE day = ? AND state = 'draft'").run(d).changes);
  app.events?.publish({ type: 'day', what: 'plan' });
  return n;
}

/** The calendar_add arguments for one block (local wall times: the calendar applies the zone). */
export function googleArgs(app: AppContext, b: PlanBlock): { title: string; start: string; end: string; notes: string } {
  const tz = app.settings.get().timeZone;
  const wall = (iso: string) => {
    const p = zonedParts(new Date(iso), tz);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
  };
  return { title: b.title, start: wall(b.start), end: wall(b.end), notes: 'Planned with Plan my day.' };
}

export function markGoogle(app: AppContext, id: number, googleId: string): void {
  dayStore(app).db.prepare('UPDATE blocks SET google_id = ? WHERE id = ?').run(clip(googleId, 200) || 'added', id);
}

/** Has the day run over: a block that should be finished whose to-do is still open. */
export function runningOver(app: AppContext, now: Date = app.now()): PlanBlock[] {
  const tz = app.settings.get().timeZone;
  return planBlocks(app, localDate(now, tz)).filter((b) => b.taskId !== null && Date.parse(b.end) <= now.getTime() && app.planner?.task(b.taskId)?.status === 'open');
}
