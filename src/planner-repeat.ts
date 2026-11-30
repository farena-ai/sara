// T159: one time of the Planner's own repeating to-dos and reminders, the way T150 does it for calendar
// events (src/calendar-repeat.ts): "Only this one", "This and later ones" or "All of them".
//   - A time is named by its instant from the rule (`occ`, ISO), the one the calendar shows.
//   - Only this one: skipping or deleting it marks it skipped; ticking a to-do off marks it done; a change
//     makes a one-off copy with the change and skips the time in the series. The first time (the one the
//     row holds) moves the series on to its next kept time instead.
//   - This and later ones: the series ends before that time (`untilAt`); a change starts a new series there
//     with the change (its later skips move with it). From the first time it is the same as all of them.
//   - All of them: the series itself changes; a new time moves every time by the same wall-clock amount.
// Kept on the row itself (`skips`, `until_at`; src/planner.ts), so the reminder tick and "done" pass over
// skipped times (nextKept) and every other reader still sees one row per series.
import { REPEATS, nextKept, nextOccurrence, type PlannerStore, type Reminder, type Repeat, type RepeatSkips, type Task } from './planner.ts';
import { instantOf, wallMinutes, wallOf, type RepeatScope } from './calendar-repeat.ts';

export type PlannerKind = 'task' | 'reminder';
/** What happens to the time (and, by scope, the ones after it). Times are instants (ISO). */
export type PlannerAction = { kind: 'change'; title?: string; notes?: string; dueAt?: string; repeat?: Repeat } | { kind: 'remove' } | { kind: 'done' };
export interface PlannerScopedResult {
  /** What happened, in plain words for her tools ("Skipped the time on …"). */
  what: string;
  /** The series as it is now (undefined when it is gone). */
  item?: Task | Reminder;
  /** A one-off copy or a new series made by the change. */
  made?: Task | Reminder;
}

export class PlannerRepeatError extends Error {}

const iso = (v: string | number | Date) => new Date(v).toISOString();
/** The same wall-clock move (minutes) applied to an instant in the zone. */
function shift(at: string, minutes: number, tz?: string): string {
  if (!minutes) return iso(at);
  const w = wallMinutes(wallOf(Date.parse(at), tz)) + minutes;
  return iso(instantOf(new Date(w * 60_000).toISOString().slice(0, 16), tz));
}
const moveSkips = (skips: RepeatSkips, from: number, minutes: number, tz?: string): RepeatSkips => Object.fromEntries(Object.entries(skips).filter(([k]) => Date.parse(k) >= from).map(([k, v]) => [shift(k, minutes, tz), v]));
const before = (skips: RepeatSkips | undefined, at: number): RepeatSkips => Object.fromEntries(Object.entries(skips ?? {}).filter(([k]) => Date.parse(k) < at));

function load(pl: PlannerStore, kind: PlannerKind, id: number): Task | Reminder {
  const item = kind === 'task' ? pl.task(id) : pl.reminder(id);
  if (!item) throw new PlannerRepeatError(kind === 'task' ? `No to-do #${id}.` : `No reminder #${id}.`);
  if (kind === 'reminder' && ((item as Reminder).status !== 'pending' || (item as Reminder).placeId !== null || (item as Reminder).trigger)) throw new PlannerRepeatError(`Reminder #${id} is not a waiting time reminder.`);
  return item;
}

/** Is `occ` one of the item's own times still in the series (from its first time, not skipped, before its end)? */
export function isTimeOf(item: Task | Reminder, occ: string, tz?: string): boolean {
  if (!item.dueAt || item.repeat === 'none') return false;
  const ms = Date.parse(occ);
  const first = Date.parse(item.dueAt);
  if (Number.isNaN(ms) || ms < first) return false;
  if (item.untilAt && ms >= Date.parse(item.untilAt)) return false;
  if (ms === first) return true;
  const anchor = 'anchorDay' in item ? item.anchorDay : null;
  return nextOccurrence(item.dueAt, item.repeat, new Date(ms - 1), tz, anchor)?.getTime() === ms;
}

/** The time the calendar names, as an instant; a bad or foreign time is refused in plain words. */
export function timeOf(item: Task | Reminder, occ: unknown, tz?: string): string {
  const s = String(occ ?? '');
  if (!s || Number.isNaN(Date.parse(s)) || !isTimeOf(item, iso(s), tz)) throw new PlannerRepeatError(`That time is not one of the times of "${'title' in item ? item.title : item.text}" (give one from its list or the calendar).`);
  return iso(s);
}

/** The series moves on from its first time to its next kept one; with none left it ends. */
function dropFirst(pl: PlannerStore, kind: PlannerKind, item: Task | Reminder, tz: string | undefined): Task | Reminder | undefined {
  const anchor = 'anchorDay' in item ? item.anchorDay : null;
  const next = nextKept(item.dueAt!, item.repeat, new Date(Date.parse(item.dueAt!)), tz, anchor, item.skips, item.untilAt);
  if (kind === 'task') {
    if (next) {
      pl.setRepeatState('task', item.id, { dueAt: iso(next) });
      return pl.task(item.id);
    }
    // No time left: the to-do is finished (done) or, skipped, left done too so it leaves the list.
    pl.setRepeatState('task', item.id, { untilAt: item.dueAt });
    return pl.updateTask(item.id, { status: 'done' });
  }
  if (next) {
    pl.setRepeatState('reminder', item.id, { dueAt: iso(next) });
    return pl.reminder(item.id);
  }
  pl.cancelReminder(item.id);
  return undefined;
}

function copyOf(pl: PlannerStore, kind: PlannerKind, item: Task | Reminder, a: { title?: string; notes?: string; dueAt: string; repeat: Repeat; skips?: RepeatSkips; untilAt?: string | null }): Task | Reminder {
  if (kind === 'task') {
    const t = item as Task;
    const made = pl.addTask({ title: a.title ?? t.title, project: t.project, notes: a.notes ?? t.notes, priority: t.priority, dueAt: a.dueAt, conversationId: t.conversationId, repeat: a.repeat });
    if (a.skips || a.untilAt) pl.setRepeatState('task', made.id, { ...(a.skips ? { skips: a.skips } : {}), ...(a.untilAt ? { untilAt: a.untilAt } : {}) });
    return pl.task(made.id)!;
  }
  const r = item as Reminder;
  const made = pl.addReminder({ text: a.title ?? r.text, dueAt: a.dueAt, repeat: a.repeat, conversationId: r.conversationId, call: r.call });
  if (a.skips || a.untilAt) pl.setRepeatState('reminder', made.id, { ...(a.skips ? { skips: a.skips } : {}), ...(a.untilAt ? { untilAt: a.untilAt } : {}) });
  return pl.reminder(made.id)!;
}

/**
 * One time of a repeating to-do or reminder (`occ`, an instant from its rule), this and later ones, or all of
 * them. A to-do or reminder that doesn't repeat is refused (the plain routes and tools handle it).
 */
export function plannerScoped(pl: PlannerStore, kind: PlannerKind, id: number, occ: unknown, scope: RepeatScope, action: PlannerAction, tz?: string): PlannerScopedResult {
  const item = load(pl, kind, id);
  if (item.repeat === 'none') throw new PlannerRepeatError(`${kind === 'task' ? 'To-do' : 'Reminder'} #${id} doesn't repeat.`);
  if (action.kind === 'done' && kind !== 'task') throw new PlannerRepeatError('Only to-dos can be ticked off.');
  if (action.kind === 'change' && action.repeat !== undefined && !REPEATS.includes(action.repeat)) throw new PlannerRepeatError(`repeat must be one of ${REPEATS.join(', ')}.`);
  const at = timeOf(item, occ, tz);
  const atMs = Date.parse(at);
  const first = at === iso(item.dueAt!);
  const sc: RepeatScope = scope === 'following' && first ? 'all' : scope;
  const when = wallOf(atMs, tz).replace('T', ' ');
  const name = 'title' in item ? item.title : item.text;

  if (sc === 'one') {
    if (action.kind === 'change') {
      // The copy first (it keeps the words), then the time leaves the series.
      const made = copyOf(pl, kind, item, { ...(action.title !== undefined ? { title: action.title } : {}), ...(action.notes !== undefined ? { notes: action.notes } : {}), dueAt: action.dueAt ? iso(action.dueAt) : at, repeat: 'none' });
      const left = first ? dropFirst(pl, kind, item, tz) : (pl.setRepeatState(kind, id, { skips: { ...item.skips, [at]: 'skip' } }), kind === 'task' ? pl.task(id) : pl.reminder(id));
      return { what: `Changed only the time on ${when} of "${name}" (now its own #${made.id}); the other times stay.`, ...(left ? { item: left } : {}), made };
    }
    const mark = action.kind === 'done' ? 'done' : 'skip';
    if (first && mark === 'done') {
      const t = pl.updateTask(id, { status: 'done' });
      return { what: `Ticked off "${name}" for ${when}${t?.status === 'open' && t.dueAt ? `; next time ${wallOf(Date.parse(t.dueAt), tz).replace('T', ' ')}` : ''}.`, ...(t ? { item: t } : {}) };
    }
    const left = first ? dropFirst(pl, kind, item, tz) : (pl.setRepeatState(kind, id, { skips: { ...item.skips, [at]: mark } }), kind === 'task' ? pl.task(id) : pl.reminder(id));
    return { what: `${mark === 'done' ? 'Ticked off' : 'Skipped'} only the time on ${when} of "${name}"; the other times stay.`, ...(left ? { item: left } : {}) };
  }

  if (sc === 'following') {
    // The series ends before this time; what was skipped from here on goes with the end (or the new series).
    pl.setRepeatState(kind, id, { untilAt: at, skips: before(item.skips, atMs) });
    if (action.kind === 'remove') return { what: `"${name}" now ends before ${when}; the earlier times stay.`, item: (kind === 'task' ? pl.task(id) : pl.reminder(id))! };
    if (action.kind === 'done') {
      // Ticked off from here on: this time shows done and the series ends after it.
      pl.setRepeatState(kind, id, { untilAt: iso(atMs + 60_000), skips: { ...before(item.skips, atMs), [at]: 'done' } });
      return { what: `Ticked off "${name}" for ${when}; it doesn't come back after that.`, item: pl.task(id)! };
    }
    const dueAt = action.dueAt ? iso(action.dueAt) : at;
    const minutes = wallMinutes(wallOf(Date.parse(dueAt), tz)) - wallMinutes(wallOf(atMs, tz));
    const repeat = action.repeat ?? item.repeat;
    const sameRule = repeat === item.repeat;
    const made = copyOf(pl, kind, item, {
      ...(action.title !== undefined ? { title: action.title } : {}),
      ...(action.notes !== undefined ? { notes: action.notes } : {}),
      dueAt,
      repeat,
      ...(sameRule ? { skips: moveSkips(item.skips ?? {}, atMs, minutes, tz) } : {}),
      ...(item.untilAt ? { untilAt: shift(item.untilAt, minutes, tz) } : {}),
    });
    return { what: `Changed "${name}" from ${when} on (now #${made.id}); the earlier times stay as they were (#${id}).`, item: (kind === 'task' ? pl.task(id) : pl.reminder(id))!, made };
  }

  // All of them.
  if (action.kind === 'remove') {
    if (kind === 'task') pl.deleteTask(id);
    else pl.cancelReminder(id);
    return { what: `${kind === 'task' ? 'Deleted' : 'Cancelled'} every time of "${name}".` };
  }
  if (action.kind === 'done') {
    // Finished for good: no time after the first one, and done.
    pl.setRepeatState('task', id, { untilAt: item.dueAt! });
    const t = pl.updateTask(id, { status: 'done' });
    return { what: `Finished "${name}" for good; it doesn't come back.`, ...(t ? { item: t } : {}) };
  }
  const minutes = action.dueAt ? wallMinutes(wallOf(Date.parse(action.dueAt), tz)) - wallMinutes(wallOf(atMs, tz)) : 0;
  const repeat = action.repeat ?? item.repeat;
  const dueAt = shift(item.dueAt!, minutes, tz);
  pl.setRepeatState(kind, id, {
    skips: repeat === item.repeat ? moveSkips(item.skips ?? {}, -Infinity, minutes, tz) : {},
    untilAt: item.untilAt ? shift(item.untilAt, minutes, tz) : null,
  });
  const now = kind === 'task'
    ? pl.updateTask(id, { ...(action.title !== undefined ? { title: action.title } : {}), ...(action.notes !== undefined ? { notes: action.notes } : {}), dueAt, repeat })
    : pl.updateReminder(id, { ...(action.title !== undefined ? { text: action.title } : {}), dueAt, repeat });
  // setRepeatState ran before the new first time: drop skips from before it now.
  if (now) pl.setRepeatState(kind, id, {});
  return { what: `Changed every time of "${name}"${minutes ? ` (each moves ${minutes > 0 ? 'later' : 'earlier'} by ${Math.abs(minutes) >= 1440 && minutes % 1440 === 0 ? `${Math.abs(minutes) / 1440} day(s)` : `${Math.abs(minutes)} minutes`})` : ''}.`, ...(now ? { item: (kind === 'task' ? pl.task(id) : pl.reminder(id))! } : {}) };
}

/** The item's own times between two instants (skipped ones left out, done ones marked), for the calendar. */
export function keptTimes(item: Task | Reminder, times: string[]): { at: string; done: boolean }[] {
  const end = item.untilAt ? Date.parse(item.untilAt) : Infinity;
  return times.filter((at) => Date.parse(at) < end && item.skips?.[iso(at)] !== 'skip').map((at) => ({ at, done: item.skips?.[iso(at)] === 'done' }));
}

/**
 * Her tools name a time loosely ("2026-12-08", "tuesday 9am"): the exact time when it is one, else the
 * series' time on that local day. Undefined when the day has none.
 */
export function timeOnDay(item: Task | Reminder, at: string, tz?: string): string | undefined {
  if (isTimeOf(item, iso(at), tz)) return iso(at);
  if (!item.dueAt || item.repeat === 'none') return undefined;
  const day = wallOf(Date.parse(at), tz).slice(0, 10);
  const start = instantOf(`${day}T00:00`, tz);
  const anchor = 'anchorDay' in item ? item.anchorDay : null;
  const n = wallOf(Date.parse(item.dueAt), tz).slice(0, 10) === day ? new Date(item.dueAt) : nextOccurrence(item.dueAt, item.repeat, new Date(start - 1), tz, anchor);
  return n && wallOf(n.getTime(), tz).slice(0, 10) === day && isTimeOf(item, iso(n), tz) ? iso(n) : undefined;
}

/** Her todo and remind tools: one time (`occurrence`, in the owner's words, already read as an instant). */
export function toolScoped(pl: PlannerStore, kind: PlannerKind, id: number, occurrence: string, scope: unknown, action: PlannerAction, tz?: string): string {
  const item = load(pl, kind, id);
  if (item.repeat === 'none') throw new PlannerRepeatError(`${kind === 'task' ? 'To-do' : 'Reminder'} #${id} doesn't repeat; leave out occurrence.`);
  const at = timeOnDay(item, occurrence, tz);
  if (!at) throw new PlannerRepeatError(`"${'title' in item ? item.title : item.text}" has no time on ${wallOf(Date.parse(occurrence), tz).slice(0, 10)}. Its next time is ${wallOf(Date.parse(item.dueAt!), tz).replace('T', ' ')} (${item.repeat}).`);
  const sc = scope === 'following' || scope === 'all' ? scope : 'one';
  return plannerScoped(pl, kind, id, at, sc, action, tz).what;
}
