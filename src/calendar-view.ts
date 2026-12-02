// T95: the Calendar view (web/calendar.js). One batched answer, like GET /api/today: everything she knows
// is coming up between two days, each item with its kind, where it came from and what can be done to it
// here. Sources: every calendar of this companion (her own accounts, the accounts shared with her and the
// calendars added by link: src/mail/calendars.ts), Planner to-dos with a date and time reminders, bills
// (Money), birthdays and dates (memory and People cards), leave-by times, her own plans, packages from the
// inbox, trips, the family calendar, and the person's work and sleep hours (Your day) as background blocks.
// Each source is optional and quietly left out when it isn't there; one calendar failing doesn't hide the
// others (its error is in `sources`). Changes go through the existing routes and the calendar tools
// (src/routes/calendar-view.ts); nothing here writes.
import type { AppContext } from './chat.ts';
import { calendarSources, type CalSource } from './mail/calendars.ts';
import { localDate } from './memory-worker.ts';
import { dayStartUtc, PLACE_DUE, type Repeat, zonedParts, zonedToUtc } from './planner.ts';
import { keptTimes } from './planner-repeat.ts';
import { comingDates } from './today.ts';
import { myDayOf } from './my-day.ts';
import { planOf } from './family-plan.ts';
import { moneyStore } from './money/store.ts';
import { nextDue } from './money/core.ts';
import { en } from './i18n.ts';
import { blocksBetween } from './day-flow/plan.ts';

export const CAL_KINDS = ['event', 'task', 'reminder', 'bill', 'date', 'leave', 'plan', 'package', 'trip', 'family', 'block'] as const;
export type CalKind = (typeof CAL_KINDS)[number];
/** The longest range one answer covers (a year and a bit: the agenda's search and the .ics export). */
export const CAL_MAX_DAYS = 400;

export interface CalItem {
  /** Unique in the answer: `<kind>:<source>:<id>` (a repeat's later times add `@<day>`). */
  id: string;
  kind: CalKind;
  title: string;
  /** An instant (ISO with Z), or YYYY-MM-DD for an all-day item. */
  start: string;
  /** Exclusive: an instant, or the day after the last day of an all-day item. */
  end?: string;
  allDay: boolean;
  /** Where it came from, in words ("me@gmail.com", "Planner", "Money"…). */
  source: string;
  /** Events: the account id the calendar tools take ('google', 'ms_…', 'shared:…', a link's id). */
  account?: string;
  /** Its id in its own store (event id, task id, reminder id, bill id, plan id…). */
  ref?: string | number;
  /** What the person can do to it here. */
  can: { edit?: boolean; move?: boolean; remove?: boolean; done?: boolean; paid?: boolean };
  /** Why it can't be changed here (a calendar added by link, a calendar shared for reading…). */
  readOnly?: string;
  location?: string;
  notes?: string;
  done?: boolean;
  overdue?: boolean;
  repeat?: string;
  /** A later time of something that repeats (the first one is the one that moves). */
  series?: boolean;
  /** T150: an event that is one time of a repeating one (a change asks: this one, this and later ones, or all). */
  recurring?: boolean;
  /** T159: a repeating to-do's or reminder's time as its rule has it (the routes' `occ`). */
  occ?: string;
  /** T159: the same for every time of one series (the .ics export writes them as one event with RRULE). */
  seriesId?: string;
  /** T159: an event's time as its series has it (Google's original start), when it was moved. */
  originalStart?: string;
  amountCents?: number | null;
  autopay?: boolean;
  person?: string;
  personId?: number;
  /** A to-do's project. */
  project?: string;
  years?: number | null;
  status?: string;
}
export interface CalBlock {
  kind: 'work' | 'sleep';
  start: string;
  end: string;
}
export interface CalSourceInfo {
  id: string;
  name: string;
  kind: string;
  /** New events can go here (the Add form's calendar list). */
  writable: boolean;
  error?: string;
}
export interface CalendarAnswer {
  from: string;
  to: string;
  today: string;
  timeZone: string | null;
  items: CalItem[];
  blocks: CalBlock[];
  calendars: CalSourceInfo[];
  /** The kinds this person can add here (no bills for a child or the demo, no events without a calendar). */
  canAdd: CalKind[];
  at: string;
  cached?: boolean;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/** Checks a range from the query (YYYY-MM-DD, `to` inclusive, at most CAL_MAX_DAYS); throws a plain message. */
export function cleanRange(from: unknown, to: unknown, today: string): { from: string; to: string } {
  const f = typeof from === 'string' && DAY_RE.test(from) ? from : today;
  const t = typeof to === 'string' && DAY_RE.test(to) ? to : addDays(f, 41);
  if (Number.isNaN(Date.parse(`${f}T12:00:00Z`)) || Number.isNaN(Date.parse(`${t}T12:00:00Z`))) throw new Error(en('Use days like 2026-12-01.'));
  if (t < f) throw new Error(en('The range ends before it starts.'));
  if (daysBetween(f, t) > CAL_MAX_DAYS) throw new Error(en('Pick a range of at most a year.'));
  return { from: f, to: t };
}

/** The wall time of an instant in the zone, as "YYYY-MM-DDTHH:MM". */
export function wallTime(iso: string, tz?: string): string {
  const p = zonedParts(new Date(iso), tz);
  const z = (n: number) => String(n).padStart(2, '0');
  return `${p.y}-${z(p.mo)}-${z(p.d)}T${z(p.h)}:${z(p.mi)}`;
}
/** A wall time in the zone ("YYYY-MM-DDTHH:MM") as an instant. */
export function fromWall(wall: string, tz?: string): string {
  const [y, mo, d, h, mi] = wall.split(/[-T:]/).map(Number);
  return zonedToUtc(y, mo, d, h || 0, mi || 0, tz).toISOString();
}

/**
 * The times a repeating thing falls on between two instants, from its first time (the wall clock in the
 * zone stays the same across clock changes). At most `cap`. 'none' gives the first time when it is inside.
 */
export function occurrences(first: string, repeat: Repeat | string, from: number, to: number, tz?: string, cap = 62): string[] {
  const out: string[] = [];
  const start = Date.parse(first);
  if (Number.isNaN(start)) return out;
  if (repeat === 'none' || !['daily', 'weekdays', 'weekly', 'monthly'].includes(repeat)) return start >= from && start < to ? [new Date(start).toISOString()] : [];
  const p = zonedParts(new Date(start), tz);
  for (let i = 0, guard = 0; out.length < cap && guard < 2000; i++, guard++) {
    let at: Date;
    if (repeat === 'monthly') {
      const m = p.mo - 1 + i;
      const y = p.y + Math.floor(m / 12);
      const mo = (m % 12) + 1;
      const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      at = zonedToUtc(y, mo, Math.min(p.d, last), p.h, p.mi, tz);
    } else {
      const step = repeat === 'weekly' ? 7 * i : i;
      const base = new Date(Date.UTC(p.y, p.mo - 1, p.d + step));
      if (repeat === 'weekdays' && (base.getUTCDay() === 0 || base.getUTCDay() === 6)) continue;
      at = zonedToUtc(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), p.h, p.mi, tz);
    }
    const ms = at.getTime();
    if (ms >= to) break;
    if (ms >= from) out.push(at.toISOString());
  }
  return out;
}

/** Can the person use this calendar tool from the calendar view (there, available, not switched off)? */
export function toolOn(app: AppContext, name: string): boolean {
  const tool = app.tools?.get(name);
  if (!tool || (tool.isAvailable && !tool.isAvailable())) return false;
  return app.tools.permission(name, app.settings.get().toolPermissions) !== 'never';
}

/** What can be done to an event of this calendar here, and why not. */
function eventRights(app: AppContext, s: CalSource, calendarId: string | undefined): { can: CalItem['can']; readOnly?: string } {
  const add = toolOn(app, 'calendar_add');
  const remove = toolOn(app, 'calendar_remove');
  const update = toolOn(app, 'calendar_update');
  if ((s.kind as string) === 'link') return { can: {}, readOnly: en('A calendar added by link is read only. Change it in the app it comes from.') };
  if (s.kind === 'google' && calendarId) return { can: {}, readOnly: en('Only events on the main calendar of a Google account can be changed here.') };
  if (!add && !remove && !update) return { can: {}, readOnly: en('Changing calendars is turned off in your tool settings.') };
  return { can: { edit: update, move: update, remove } };
}

const isChild = (app: AppContext): boolean => {
  const f = app.family;
  try {
    return Boolean(f && f.people().find((p) => p.id === f.person)?.child);
  } catch {
    return false;
  }
};

/**
 * Where one time of a repeating calendar event was before it was moved (only when it moved). T163: an
 * all-day time too (Google and CalDAV give the date; Outlook an instant, read as its day in the zone).
 */
function originalOf(orig: string | undefined, start: string, allDay: boolean, tz?: string): { originalStart?: string } {
  if (!orig || Number.isNaN(Date.parse(orig))) return {};
  if (allDay) {
    // Outlook's instant is midnight in the event's own zone: its day in the companion's zone when it is
    // midnight there, else the nearest day (midnight anywhere from UTC-11 to UTC+11 rounds to its date).
    const z = zonedParts(new Date(orig), tz);
    const day = DAY_RE.test(orig) ? orig : z.h === 0 && z.mi === 0 ? localDate(orig, tz) : new Date(Date.parse(orig) + 12 * 3_600_000).toISOString().slice(0, 10);
    return day !== start ? { originalStart: day } : {};
  }
  const at = new Date(orig).toISOString();
  return Date.parse(at) !== Date.parse(start) ? { originalStart: at } : {};
}

interface CacheEntry {
  key: string;
  at: number;
  value: { items: CalItem[]; calendars: CalSourceInfo[] };
}
const eventCache = new WeakMap<object, Map<string, CacheEntry>>();
const EVENT_TTL = 2 * 60_000;
/** After a change made here (or a sign-in): the next answer reads the calendars again. */
export function forgetCalendar(app: AppContext): void {
  eventCache.delete(app);
}

async function calendarItems(app: AppContext, from: Date, to: Date, fresh: boolean): Promise<{ items: CalItem[]; calendars: CalSourceInfo[]; cached?: boolean }> {
  const sources = calendarSources(app);
  if (!sources.length) return { items: [], calendars: [] };
  const tz = app.settings.get().timeZone;
  const key = `${app.companionId ?? 'main'}|${from.toISOString()}|${to.toISOString()}|${sources.map((s) => s.id).join(',')}`;
  let cache = eventCache.get(app);
  if (!cache) eventCache.set(app, (cache = new Map()));
  const hit = cache.get(key);
  if (!fresh && hit && app.now().getTime() - hit.at < EVENT_TTL) return { ...hit.value, cached: true };
  const signal = AbortSignal.timeout(9000);
  const res = await Promise.allSettled(sources.map((s) => s.events(from, to, 500, signal)));
  const items: CalItem[] = [];
  const calendars: CalSourceInfo[] = [];
  const addOn = toolOn(app, 'calendar_add');
  res.forEach((r, i) => {
    const s = sources[i];
    const kind = String(s.kind);
    calendars.push({ id: s.id, name: s.address, kind, writable: addOn && kind !== 'link', ...(r.status === 'rejected' ? { error: String((r.reason as Error)?.message ?? r.reason).slice(0, 200) } : {}) });
    if (r.status !== 'fulfilled') return;
    for (const e of r.value) {
      if (!e.start) continue;
      const allDay = e.allDay || DAY_RE.test(e.start);
      const start = allDay ? e.start.slice(0, 10) : new Date(e.start).toISOString();
      let end = e.end ? (allDay ? e.end.slice(0, 10) : new Date(e.end).toISOString()) : undefined;
      if (allDay && (!end || end <= start)) end = addDays(start, 1);
      const rights = eventRights(app, s, e.calendarId);
      items.push({ id: `event:${s.id}:${e.calendarId ? `${e.calendarId}:` : ''}${e.id}`, kind: 'event', title: e.title || en('(no title)'), start, ...(end ? { end } : {}), allDay, source: s.address, account: s.id, ref: e.id, ...rights, ...(e.location ? { location: e.location } : {}), ...(e.recurring ? { recurring: true } : {}), ...(e.series ? { seriesId: `event:${s.id}:${e.series}` } : {}), ...originalOf(e.originalStart, start, allDay, tz) });
    }
  });
  // Many entries (month after month) only hold the last few.
  if (cache.size > 12) cache.delete(cache.keys().next().value!);
  cache.set(key, { key, at: app.now().getTime(), value: { items, calendars } });
  return { items, calendars };
}

/** Everything between `from` and `to` (local days, inclusive) for this companion. */
export async function buildCalendar(app: AppContext, opts: { from?: string; to?: string; fresh?: boolean; q?: string; demo?: boolean } = {}): Promise<CalendarAnswer> {
  const s = app.settings.get();
  const tz = s.timeZone;
  const now = app.now();
  const today = localDate(now.toISOString(), tz);
  const { from, to } = cleanRange(opts.from, opts.to, today);
  const start = dayStartUtc(from, tz);
  const end = dayStartUtc(addDays(to, 1), tz);
  const lo = start.getTime();
  const hi = end.getTime();
  const items: CalItem[] = [];
  const child = isChild(app);
  const demo = Boolean(opts.demo);
  const inRange = (iso: string | null | undefined) => {
    const t = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(t) && t >= lo && t < hi;
  };

  // Calendars (every account of this companion and what is shared with her).
  let calendars: CalSourceInfo[] = [];
  let cached = false;
  if (!demo) {
    try {
      const c = await calendarItems(app, start, end, Boolean(opts.fresh));
      items.push(...c.items);
      calendars = c.calendars;
      cached = Boolean(c.cached);
    } catch {
      /* no calendar answered: the rest still shows */
    }
  }

  // Planner: to-dos with a date (done ones too, struck through) and time reminders (not bills' own).
  const pl = app.planner;
  const billReminders = new Set<number>();
  let bills: ReturnType<ReturnType<typeof moneyStore>['bills']> = [];
  if (!demo && !child) {
    try {
      bills = moneyStore(app).bills();
      for (const b of bills) if (b.reminderId) billReminders.add(b.reminderId);
    } catch {
      bills = [];
    }
  }
  if (pl) {
    for (const t of pl.tasks({ status: 'all' })) {
      if (!t.dueAt) continue;
      const open = t.status !== 'done';
      // T159: every time of a repeating to-do can be changed on its own (src/planner-repeat.ts): skipped
      // times leave, times ticked off on their own show done, and the series ends at its untilAt.
      const reps = open && t.repeat && t.repeat !== 'none';
      const times = reps ? keptTimes(t, occurrences(t.dueAt, t.repeat, lo, hi, tz)) : inRange(t.dueAt) ? [{ at: t.dueAt, done: false }] : [];
      times.forEach(({ at, done }) => {
        const later = at !== new Date(t.dueAt!).toISOString();
        const isOpen = open && !done;
        items.push({ id: `task:${t.id}${later ? `@${localDate(at, tz)}` : ''}`, kind: 'task', title: t.title, start: new Date(at).toISOString(), allDay: false, source: en('Planner'), ...(t.project ? { project: t.project } : {}), ref: t.id, can: done ? {} : { edit: true, move: isOpen, remove: true, done: isOpen }, done: !isOpen, overdue: isOpen && !later && Date.parse(at) < now.getTime(), ...(t.notes ? { notes: t.notes.slice(0, 500) } : {}), ...(t.repeat !== 'none' ? { repeat: t.repeat } : {}), ...(reps ? { recurring: true, occ: new Date(at).toISOString(), seriesId: `task:${t.id}` } : {}) });
      });
    }
    for (const r of pl.reminders({ status: 'pending', kind: 'timed', limit: 2000 })) {
      if (r.dueAt === PLACE_DUE || r.placeId !== null || billReminders.has(r.id)) continue;
      const reps = r.repeat !== 'none';
      for (const { at } of keptTimes(r, occurrences(r.dueAt, r.repeat, lo, hi, tz))) {
        const later = at !== new Date(r.dueAt).toISOString();
        items.push({ id: `reminder:${r.id}${later ? `@${localDate(at, tz)}` : ''}`, kind: 'reminder', title: r.text, start: at, allDay: false, source: en('Planner'), ref: r.id, can: { edit: true, move: true, remove: true }, ...(reps ? { repeat: r.repeat, recurring: true, occ: at, seriesId: `reminder:${r.id}` } : {}) });
      }
    }
  }

  // Bills from Money: each due date in the range (paid ones marked), all day.
  for (const b of bills) {
    if (b.done) continue;
    let day = nextDue(b, from);
    for (let n = 0; day && day <= to && n < 14; n++) {
      const paid = b.paidFor === day;
      const first = n === 0;
      items.push({ id: `bill:${b.id}@${day}`, kind: 'bill', title: b.name, start: day, end: addDays(day, 1), allDay: true, source: en('Money'), ref: b.id, can: first ? { edit: true, move: true, remove: true, paid: !paid } : { paid: false }, amountCents: b.amountCents, autopay: b.autopay, done: paid, repeat: b.repeat, ...(first ? {} : { series: true }), ...(b.repeat !== 'once' ? { seriesId: `bill:${b.id}` } : {}), overdue: !paid && day < today });
      if (b.repeat === 'once') break;
      day = nextDue(b, from, day);
    }
  }

  // Birthdays and other dates (memory notes and People cards; sensitive notes never show).
  if (!demo) {
    try {
      for (const d of comingDates(app, from, daysBetween(from, to))) {
        const day = addDays(from, d.inDays);
        items.push({ id: `date:${d.personId ?? 'm'}:${day}:${d.what.slice(0, 40)}`, kind: 'date', title: d.what, start: day, end: addDays(day, 1), allDay: true, source: d.person ? en('People') : en('Memory'), can: {}, readOnly: en('Dates come from what she remembers. Change them in Memory or on the person’s card.'), ...(d.person ? { person: d.person, personId: d.personId } : {}), years: d.years });
      }
    } catch {
      /* memory off */
    }
  }

  // Her own plans (reach-outs, follow-ups, check-ins she planned with the person).
  if (app.agenda && !demo) {
    try {
      for (const x of app.agenda.store.items({ status: ['planned', 'paused'] })) {
        if (!inRange(x.dueAt)) continue;
        items.push({ id: `plan:${x.id}`, kind: 'plan', title: x.what, start: new Date(x.dueAt).toISOString(), allDay: false, source: en('Her plans'), ref: x.id, can: { edit: true, move: true, remove: true }, notes: x.why.slice(0, 300), status: x.status });
      }
    } catch {
      /* agenda off */
    }
  }

  // T207 C (item 13): Plan my day's time blocks (drafts until accepted; dragged like events).
  if (!demo) {
    try {
      for (const b of blocksBetween(app, start.toISOString(), end.toISOString())) {
        const done = b.taskId !== null && app.planner?.task(b.taskId)?.status === 'done';
        items.push({ id: `block:${b.id}`, kind: 'block', title: b.title, start: b.start, end: b.end, allDay: false, source: en('Plan my day'), ref: b.id, can: { move: true, remove: true }, status: b.state, ...(done ? { done: true } : {}), ...(b.guessed ? { notes: String(b.estMin) } : {}) });
      }
    } catch {
      /* no day plan */
    }
  }

  // Packages on their way (from the inbox), on the day they are expected.
  if (app.inbox && !demo) {
    try {
      for (const p of app.inbox.packages()) {
        const day = p.eta && DAY_RE.test(p.eta.slice(0, 10)) ? p.eta.slice(0, 10) : '';
        if (!day || day < from || day > to || p.status === 'delivered') continue;
        items.push({ id: `package:${p.id}`, kind: 'package', title: p.vendor ? `${p.vendor} (${p.carrier})` : p.carrier, start: day, end: addDays(day, 1), allDay: true, source: en('Your inbox'), ref: p.id, can: {}, readOnly: en('Packages come from your inbox.'), status: p.status, notes: p.tracking });
      }
    } catch {
      /* no inbox */
    }
  }

  // Trips: the trip as a bar over its days, each booking not already in a calendar at its time.
  if (app.travel && !demo) {
    try {
      for (const trip of app.travel.trips()) {
        const s0 = trip.startsAt ? localDate(trip.startsAt, tz) : '';
        const e0 = trip.endsAt ? localDate(trip.endsAt, tz) : s0;
        if (s0 && s0 <= to && e0 >= from) items.push({ id: `trip:${trip.id}`, kind: 'trip', title: trip.title, start: s0, end: addDays(e0 < s0 ? s0 : e0, 1), allDay: true, source: en('Trips'), ref: trip.id, can: {}, readOnly: en('Trips come from your bookings. Change them in Trips.') });
        for (const b of trip.bookings) {
          if (b.inCalendar || !inRange(b.startsAt)) continue;
          items.push({ id: `trip:${trip.id}:${b.id}`, kind: 'trip', title: b.title, start: new Date(b.startsAt).toISOString(), ...(b.endsAt && Date.parse(b.endsAt) > Date.parse(b.startsAt) && Date.parse(b.endsAt) - Date.parse(b.startsAt) < 86_400_000 ? { end: new Date(b.endsAt).toISOString() } : {}), allDay: false, source: en('Trips'), ref: trip.id, can: {}, readOnly: en('Trips come from your bookings. Change them in Trips.'), ...(b.place ? { location: b.place } : {}), ...(b.status ? { status: String(b.status) } : {}) });
        }
      }
    } catch {
      /* no trips */
    }
  }

  // The family calendar (approved family events and this person's own), in the household's time.
  const fam = demo ? undefined : app.family;
  if (fam) {
    try {
      const ftz = fam.tz() ?? tz;
      for (const e of planOf(fam.store).events(fam.person, from, to)) {
        const allDay = e.allDay || DAY_RE.test(e.start);
        const st = allDay ? e.start.slice(0, 10) : fromWall(e.start.slice(0, 16), ftz);
        const en0 = e.end ? (allDay ? (DAY_RE.test(e.end.slice(0, 10)) ? addDays(e.end.slice(0, 10), 1) : undefined) : fromWall(e.end.slice(0, 16), ftz)) : allDay ? addDays(st, 1) : undefined;
        items.push({ id: `family:${e.id}`, kind: 'family', title: e.title, start: st, ...(en0 ? { end: en0 } : {}), allDay, source: e.who === 'family' ? en('Family') : en('Family (just you)'), ref: e.id, can: {}, readOnly: en('Family events are kept in Family.') });
      }
    } catch {
      /* no family */
    }
  }

  // Leave by: for timed events with a place in the next two days (the leave-by worker's own rules).
  if (app.leaveBy?.planFor && !demo) {
    const soon = items.filter((x) => x.kind === 'event' && !x.allDay && x.location && Date.parse(x.start) > now.getTime() && Date.parse(x.start) < now.getTime() + 2 * 86_400_000);
    if (soon.length) {
      try {
        let timer: NodeJS.Timeout | undefined;
        const plans = await Promise.race([app.leaveBy.planFor(soon.map((x) => ({ id: String(x.ref), start: x.start, allDay: false, location: x.location }))), new Promise<[]>((r) => (timer = setTimeout(() => r([]), 6000)))]).finally(() => clearTimeout(timer));
        for (const p of plans) {
          const ev = soon.find((x) => String(x.ref) === p.eventId);
          if (ev && inRange(p.leaveAt)) items.push({ id: `leave:${ev.id}`, kind: 'leave', title: ev.title, start: new Date(p.leaveAt).toISOString(), end: ev.start, allDay: false, source: en('Leave by'), ref: ev.id, can: {}, readOnly: en('Worked out from the event’s place and the travel time.'), notes: String(p.minutes), ...(ev.location ? { location: ev.location } : {}) });
        }
      } catch {
        /* no leave-by */
      }
    }
  }

  // Your day: work and sleep hours as background blocks (the week and day views).
  const blocks: CalBlock[] = [];
  const myDay = myDayOf(s);
  if (myDay && daysBetween(from, to) <= 62) {
    for (let day = addDays(from, -1); day <= to; day = addDays(day, 1)) {
      const plan = myDay.week[new Date(`${day}T12:00:00Z`).getUTCDay()];
      for (const kind of ['work', 'sleep'] as const) {
        const sp = plan?.[kind];
        if (!sp) continue;
        const bs = fromWall(`${day}T${sp.from}`, tz);
        const be = fromWall(`${sp.to <= sp.from ? addDays(day, 1) : day}T${sp.to}`, tz);
        if (Date.parse(be) > lo && Date.parse(bs) < hi) blocks.push({ kind, start: bs, end: be });
      }
    }
  }

  const q = opts.q?.trim().toLowerCase();
  const shown = (q ? items.filter((x) => `${x.title} ${x.location ?? ''} ${x.notes ?? ''} ${x.person ?? ''}`.toLowerCase().includes(q)) : items).sort((a, b) => startKey(a, tz).localeCompare(startKey(b, tz)) || Number(b.allDay) - Number(a.allDay) || a.title.localeCompare(b.title));
  const canAdd: CalKind[] = ['task', 'reminder'];
  if (calendars.some((c) => c.writable)) canAdd.unshift('event');
  if (!child && !demo) canAdd.push('bill');
  return { from, to, today, timeZone: tz ?? null, items: shown, blocks, calendars, canAdd: demo ? [] : canAdd, at: now.toISOString(), ...(cached ? { cached: true } : {}) };
}

/** Sorts all-day items at their day's start in the zone. */
function startKey(x: CalItem, tz?: string): string {
  return x.allDay ? `${x.start}T00:00` : wallTime(x.start, tz);
}
