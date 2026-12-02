// T207 C (item 26): do not disturb everywhere. One switch for the person, with a length (30 minutes,
// an hour, two, four, until the morning, until turned off). It also follows a running focus block and,
// when turned on, a busy calendar event (the tick notes the event: src/day-flow/tick.ts). While it is
// on, the quiet-hours checks say "quiet" (src/life.ts quietNow and the others that follow it), so her
// messages she starts herself, loops and nudges wait; notifications are held here (src/push.ts calls
// `holdNotice`); approvals still go out, without a sound. When it ends, one summary says what waited.
//
// This module only reads and writes the state (kept light: src/life.ts imports it, so it imports no
// server code). The end summary and the calendar check are in tick.ts.
import type { AppContext } from '../chat.ts';
import { zonedParts, zonedToUtc } from '../planner.ts';
import { dayFlowOf } from './settings.ts';
import { clip, dayStore, dayStoreIfAny, DayError, type DayStore } from './store.ts';
import { en } from '../i18n.ts';

export type DndReason = 'manual' | 'focus' | 'calendar';
export interface DndState {
  on: boolean;
  reason: DndReason | null;
  /** When it ends by itself (null: until turned off, or not on). */
  until: string | null;
  since: string | null;
  /** The calendar event or focus block it follows (its title). */
  what?: string;
  /** Notices held so far. */
  held: number;
}
interface Manual {
  since: string;
  until: string | null;
}
export interface CalBusy {
  until: string;
  title: string;
  /** When the tick last looked (it looks again every few minutes). */
  checked: string;
}

/** The lengths the switch offers (minutes); 'morning' and 'off' are words. */
export const DND_LENGTHS = [30, 60, 120, 240] as const;

type DndApp = Pick<AppContext, 'member' | 'dataDir' | 'companions' | 'settings' | 'now'>;

function runningFocus(s: DayStore, now: Date): { what: string; ends: string; started: string } | undefined {
  const r = s.db.prepare("SELECT what, ends_at, started_at FROM focus WHERE state = 'running' ORDER BY id DESC LIMIT 1").get() as { what: string; ends_at: string; started_at: string } | undefined;
  return r && Date.parse(r.ends_at) > now.getTime() ? { what: r.what, ends: r.ends_at, started: r.started_at } : undefined;
}

/** Is it on now, and why. Never makes the store (a person who never used it has it off). */
export function dndNow(app: DndApp, now: Date = app.now()): DndState {
  const off: DndState = { on: false, reason: null, until: null, since: null, held: 0 };
  let s: DayStore | undefined;
  try {
    s = dayStoreIfAny(app);
  } catch {
    return off;
  }
  if (!s) return off;
  const held = Number((s.db.prepare('SELECT count(*) AS n FROM held').get() as { n: number }).n);
  const m = s.get<Manual | null>('dnd', null);
  if (m && (m.until === null || Date.parse(m.until) > now.getTime())) return { on: true, reason: 'manual', until: m.until, since: m.since, held };
  const set = dayFlowOf(app.settings.get());
  if (set.dnd.followFocus) {
    const f = runningFocus(s, now);
    if (f && s.get<string | null>('dnd.focusOff', null) !== f.started) return { on: true, reason: 'focus', until: f.ends, since: f.started, what: f.what, held };
  }
  if (set.dnd.followCalendar) {
    const c = s.get<CalBusy | null>('dnd.cal', null);
    if (c && Date.parse(c.until) > now.getTime()) return { on: true, reason: 'calendar', until: c.until, since: c.checked, what: c.title, held };
  }
  return { ...off, held };
}

/** True while do not disturb is on (the quiet checks). */
export function dndOn(app: DndApp, now?: Date): boolean {
  try {
    return dndNow(app, now).on;
  } catch {
    return false;
  }
}

/** The person's wake time tomorrow (Your day), else 08:00, as an instant. */
function morningAfter(app: DndApp, now: Date): Date {
  const tz = app.settings.get().timeZone;
  // After midnight and before 5, "the morning" is this one.
  const early = zonedParts(now, tz).h < 5;
  const p = zonedParts(new Date(now.getTime() + (early ? 0 : 86_400_000)), tz);
  // Tonight's sleep (it starts on the evening's weekday: Your day keeps it there) ends at the wake time.
  const today = zonedParts(new Date(now.getTime() - (early ? 86_400_000 : 0)), tz).wd;
  const week = (app.settings.get() as { myDay?: { preset?: string; week?: ({ sleep?: { to?: string } | null } | null)[] } }).myDay;
  const wake = week && week.preset && week.preset !== 'none' ? week.week?.[today]?.sleep?.to : undefined;
  const [h, mi] = /^\d{2}:\d{2}$/.test(wake ?? '') ? wake!.split(':').map(Number) : [8, 0];
  return zonedToUtc(p.y, p.mo, p.d, h, mi, tz);
}

/**
 * Turns it on for a length (minutes, 'morning', 'off' = until turned off) or off (`false`). Turning it
 * off also ends a focus block's and a calendar event's hold for now (the person said so).
 */
export function setDnd(app: DndApp, length: number | 'morning' | 'off' | false): DndState {
  const s = dayStore(app);
  const now = app.now();
  if (length === false) {
    s.set('dnd', null);
    const st = dndNow(app, now);
    // A focus block or an event still holds it: "off" means off, so it lets go of them for now.
    if (st.on) {
      if (st.reason === 'calendar') {
        const c = s.get<CalBusy | null>('dnd.cal', null);
        if (c) {
          s.set('dnd.calOff', `${c.title}|${c.until}`);
          s.set('dnd.cal', { ...c, until: now.toISOString() });
        }
      }
      if (st.reason === 'focus') s.set('dnd.focusOff', st.since);
    }
    return dndNow(app, now);
  }
  let until: string | null;
  if (length === 'off') until = null;
  else if (length === 'morning') until = morningAfter(app, now).toISOString();
  else {
    const n = Number(length);
    if (!Number.isFinite(n) || n < 5 || n > 24 * 60) throw new DayError(en('Pick how long: 30 minutes, an hour, two, four, until the morning or until you turn it off.'));
    until = new Date(now.getTime() + Math.round(n) * 60_000).toISOString();
  }
  const cur = s.get<Manual | null>('dnd', null);
  s.set('dnd', { since: cur && (cur.until === null || Date.parse(cur.until) > now.getTime()) ? cur.since : now.toISOString(), until } satisfies Manual);
  return dndNow(app, now);
}

export interface HeldNotice {
  id: number;
  at: string;
  kind: string;
  title: string;
  text: string;
  conv: string;
}

/**
 * A notification that arrives while it is on: kept for the summary (true = held, don't send it).
 * Approvals are never held (the caller sends them without a sound instead).
 */
export function holdNotice(app: DndApp, n: { kind: string; title: string; text: string; conv?: string }): boolean {
  if (!dndOn(app)) return false;
  const s = dayStore(app);
  s.db.prepare('INSERT INTO held (at, kind, title, text, conv) VALUES (?, ?, ?, ?, ?)').run(app.now().toISOString(), clip(n.kind, 40), clip(n.title, 160), clip(n.text, 400), clip(n.conv, 80));
  // At most 200 kept (the oldest go first).
  s.db.prepare('DELETE FROM held WHERE id NOT IN (SELECT id FROM held ORDER BY id DESC LIMIT 200)').run();
  return true;
}

export function heldNotices(app: DndApp): HeldNotice[] {
  const s = dayStoreIfAny(app);
  if (!s) return [];
  return (s.db.prepare('SELECT * FROM held ORDER BY id').all() as Record<string, unknown>[]).map((r) => ({ id: Number(r.id), at: String(r.at), kind: String(r.kind), title: String(r.title), text: String(r.text), conv: String(r.conv) }));
}

/** Takes the held notices out (the summary has them now). */
export function takeHeld(app: DndApp): HeldNotice[] {
  const list = heldNotices(app);
  if (list.length) dayStore(app).db.prepare('DELETE FROM held WHERE id <= ?').run(list[list.length - 1].id);
  return list;
}

/** Is this a notice about an approval (`ok-<id>` tags: they always go out, silently)? */
export const isApprovalTag = (tag: string): boolean => /^ok-/.test(tag);

/** The push service's hook (src/push.ts `hold`): approvals go out silently, the rest waits for the summary. */
export function pushHold(app: DndApp, n: { kind: string; title: string; text: string; conversationId: string; tag: string }): 'send' | 'hold' | 'silent' {
  if (!dndOn(app)) return 'send';
  if (isApprovalTag(n.tag)) return 'silent';
  return holdNotice(app, { kind: n.kind, title: n.title, text: n.text, conv: n.conversationId }) ? 'hold' : 'send';
}
