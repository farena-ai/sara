// T95: the Calendar view's pure helpers (no DOM; tested in Node, test/t95-calendar.test.ts). Days are
// "YYYY-MM-DD" in the companion's time zone (the server's `timeZone`), so an item lands on the same day
// in every browser; all-day items are dates with an exclusive end, timed items are instants.

/** Every kind, in legend order. */
export const KINDS = ['event', 'task', 'reminder', 'bill', 'date', 'holiday', 'leave', 'plan', 'package', 'trip', 'family', 'block'];
/** The legend's words (English; the view translates them). */
export const KIND_WORDS = { event: 'Events', task: 'To-dos', reminder: 'Reminders', bill: 'Bills', date: 'Birthdays and dates', holiday: 'Holidays', leave: 'Leave by', plan: 'Her plans', package: 'Packages', trip: 'Trips', family: 'Family', block: 'Plan my day' };
export const VIEWS = ['month', 'week', 'day', 'agenda'];
/** Below this width the calendar is a phone layout: agenda first, the month as dots. */
export const PHONE_MAX = 600;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const fmts = new Map();
function partsFmt(tz) {
  const key = tz || '';
  let f = fmts.get(key);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', { timeZone: tz || undefined, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
    } catch {
      f = new Intl.DateTimeFormat('en-US', { hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
    }
    fmts.set(key, f);
  }
  return f;
}
const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
/** An instant's wall clock in the zone. */
export function partsIn(ms, tz) {
  const o = {};
  for (const p of partsFmt(tz).formatToParts(new Date(ms))) o[p.type] = p.value;
  return { y: Number(o.year), mo: Number(o.month), d: Number(o.day), h: Number(o.hour) % 24, mi: Number(o.minute), wd: WD[o.weekday] ?? 0 };
}
const pad = (n) => String(n).padStart(2, '0');
/** The day an instant (or a date) falls on in the zone. */
export function dayKey(v, tz) {
  if (typeof v === 'string' && DAY_RE.test(v)) return v;
  const p = partsIn(typeof v === 'number' ? v : Date.parse(v), tz);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}`;
}
/** "YYYY-MM-DDTHH:MM" in the zone. */
export function wall(iso, tz) {
  const p = partsIn(Date.parse(iso), tz);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
}
/** A wall time in the zone ("YYYY-MM-DDTHH:MM") as an instant (ISO with Z). */
export function fromWall(w, tz) {
  const want = Date.parse(`${w}:00Z`);
  let t = want;
  for (let i = 0; i < 3; i++) {
    const got = Date.parse(`${wall(new Date(t).toISOString(), tz)}:00Z`);
    t += want - got;
  }
  return new Date(t).toISOString();
}
/** Minutes after the zone's midnight. */
export function minutesIn(iso, tz) {
  const p = partsIn(Date.parse(iso), tz);
  return p.h * 60 + p.mi;
}
export const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
export const weekday = (day) => new Date(`${day}T12:00:00Z`).getUTCDay();
/** A wall time plus minutes, still a wall time ("2026-12-01T23:30" + 60 = "2026-12-02T00:30"). */
export function addWall(w, minutes) {
  const ms = Date.parse(`${w}:00Z`) + minutes * 60_000;
  return new Date(ms).toISOString().slice(0, 16);
}

/** The first day of the week for a locale (0 Sunday … 6 Saturday): the locale's own, else Sunday for en-US and Monday elsewhere. */
export function weekStartFor(locale) {
  try {
    const l = new Intl.Locale(locale);
    const info = typeof l.getWeekInfo === 'function' ? l.getWeekInfo() : l.weekInfo;
    if (info && info.firstDay) return info.firstDay % 7;
  } catch {
    /* older browsers */
  }
  return /^en(-US)?$|^pt-BR$|^ja|^he|^ko|^zh-TW/i.test(locale || 'en-US') ? 0 : 1;
}
export function startOfWeek(day, weekStart = 0) {
  return addDays(day, -((weekday(day) - weekStart + 7) % 7));
}
/** The month's grid: whole weeks from the week of the 1st to the week of the last day. */
export function monthGrid(year, month, weekStart = 0) {
  const first = `${year}-${pad(month)}-01`;
  const last = addDays(`${month === 12 ? year + 1 : year}-${pad(month === 12 ? 1 : month + 1)}-01`, -1);
  const start = startOfWeek(first, weekStart);
  const end = addDays(startOfWeek(last, weekStart), 6);
  const weeks = [];
  for (let d = start; d <= end; d = addDays(d, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
  return weeks;
}
/** The days a view shows for an anchor day (agenda: `agendaDays` from the anchor). */
export function rangeFor(view, anchor, weekStart = 0, agendaDays = 30) {
  if (view === 'month') {
    const weeks = monthGrid(Number(anchor.slice(0, 4)), Number(anchor.slice(5, 7)), weekStart);
    return { from: weeks[0][0], to: weeks.at(-1)[6] };
  }
  if (view === 'week') {
    const from = startOfWeek(anchor, weekStart);
    return { from, to: addDays(from, 6) };
  }
  if (view === 'day') return { from: anchor, to: anchor };
  return { from: anchor, to: addDays(anchor, agendaDays - 1) };
}
/** Previous / next: a month, a week, a day, or the agenda's length. */
export function step(view, anchor, dir, agendaDays = 30) {
  if (view === 'month') {
    const y = Number(anchor.slice(0, 4));
    const m = Number(anchor.slice(5, 7)) - 1 + dir;
    const yy = y + Math.floor(m / 12);
    const mm = ((m % 12) + 12) % 12 + 1;
    return `${yy}-${pad(mm)}-01`;
  }
  return addDays(anchor, dir * (view === 'week' ? 7 : view === 'day' ? 1 : agendaDays));
}

/** The first and last day an item covers (inclusive). */
export function itemDays(x, tz) {
  if (x.allDay) {
    const first = x.start.slice(0, 10);
    const endEx = x.end && DAY_RE.test(x.end.slice(0, 10)) ? x.end.slice(0, 10) : addDays(first, 1);
    return [first, endEx > first ? addDays(endEx, -1) : first];
  }
  const first = dayKey(x.start, tz);
  if (!x.end) return [first, first];
  const last = dayKey(Math.max(Date.parse(x.start), Date.parse(x.end) - 1), tz);
  return [first, last < first ? first : last];
}
/** Bars (all-day items and timed ones over midnight) span days; everything else sits in one day. */
export const isBar = (x, tz) => x.allDay || itemDays(x, tz)[1] > itemDays(x, tz)[0];

/** Items by day (an item over several days is listed on each of them), each day sorted. */
export function byDay(items, tz) {
  const out = new Map();
  for (const x of items) {
    const [a, b] = itemDays(x, tz);
    for (let d = a, n = 0; d <= b && n < 400; d = addDays(d, 1), n++) {
      if (!out.has(d)) out.set(d, []);
      out.get(d).push(x);
    }
  }
  for (const list of out.values()) list.sort(order(tz));
  return out;
}
/** All day first, then by time, then by title. */
export const order = (tz) => (a, b) => Number(b.allDay) - Number(a.allDay) || (a.allDay ? 0 : Date.parse(a.start) - Date.parse(b.start)) || String(a.title).localeCompare(String(b.title));

/**
 * One week row's bars, packed into lanes: [{ item, col, span, lane, cutStart, cutEnd }]. `days` is the
 * row's seven days. Longer bars first, so the row stays tidy.
 */
export function layoutBars(items, days, tz) {
  const first = days[0];
  const last = days.at(-1);
  const bars = items
    .filter((x) => isBar(x, tz))
    .map((x) => ({ x, d: itemDays(x, tz) }))
    .filter(({ d }) => d[1] >= first && d[0] <= last)
    .sort((a, b) => a.d[0].localeCompare(b.d[0]) || daysBetween(b.d[0], b.d[1]) - daysBetween(a.d[0], a.d[1]) || String(a.x.title).localeCompare(String(b.x.title)));
  const lanes = [];
  const out = [];
  for (const { x, d } of bars) {
    const s = d[0] < first ? first : d[0];
    const e = d[1] > last ? last : d[1];
    const col = daysBetween(first, s);
    const span = daysBetween(s, e) + 1;
    let lane = lanes.findIndex((end) => end < col);
    if (lane < 0) lane = lanes.push(-1) - 1;
    lanes[lane] = col + span - 1;
    out.push({ item: x, col, span, lane, cutStart: d[0] < first, cutEnd: d[1] > last });
  }
  return out;
}

/** Point items (to-dos, reminders, plans) take this long in the week and day grids. */
export const POINT_MIN = 30;
/** A timed item's minutes in one day's grid ([start, end] after that day's midnight, clipped to 0–1440). */
export function spanInDay(x, day, tz) {
  const s = dayKey(x.start, tz) < day ? 0 : minutesIn(x.start, tz);
  let e;
  if (!x.end) e = s + POINT_MIN;
  else e = dayKey(Date.parse(x.end) - 1, tz) > day ? 1440 : minutesIn(x.end, tz) || 1440;
  return [s, Math.min(1440, Math.max(e, s + 15))];
}
/** Side-by-side columns for overlapping timed items in one day: [{ item, top, bottom, col, cols }]. */
export function timedColumns(items, day, tz) {
  const rows = items.filter((x) => !x.allDay).map((x) => {
    const [top, bottom] = spanInDay(x, day, tz);
    return { item: x, top, bottom, col: 0, cols: 1 };
  }).sort((a, b) => a.top - b.top || b.bottom - a.bottom);
  let group = [];
  let groupEnd = -1;
  const flush = () => {
    const cols = [];
    for (const r of group) {
      let c = cols.findIndex((end) => end <= r.top);
      if (c < 0) c = cols.push(0) - 1;
      cols[c] = r.bottom;
      r.col = c;
    }
    for (const r of group) r.cols = cols.length;
    group = [];
  };
  for (const r of rows) {
    if (r.top >= groupEnd && group.length) flush();
    group.push(r);
    groupEnd = Math.max(groupEnd, r.bottom);
  }
  if (group.length) flush();
  return rows;
}

/** Kinds that hold real time (two of them at once is a clash): events, trip bookings, family events. */
const BUSY = new Set(['event', 'trip', 'family']);
/** Ids of timed items that overlap another timed item (only those with an end). */
export function conflicts(items) {
  const timed = items.filter((x) => BUSY.has(x.kind) && !x.allDay && x.end).map((x) => ({ id: x.id, s: Date.parse(x.start), e: Date.parse(x.end) })).sort((a, b) => a.s - b.s);
  const out = new Set();
  for (let i = 0; i < timed.length; i++) {
    for (let j = i + 1; j < timed.length && timed[j].s < timed[i].e; j++) {
      if (timed[j].s < timed[i].e && timed[i].s < timed[j].e) {
        out.add(timed[i].id);
        out.add(timed[j].id);
      }
    }
  }
  return out;
}
/** How full a day looks (the month's heat hint): 0 empty … 4 very busy (birthdays, dates and holidays don't count). */
export function busyLevel(list) {
  const n = (list ?? []).filter((x) => x.kind !== 'date' && x.kind !== 'holiday' && !x.done).length;
  return n === 0 ? 0 : n <= 1 ? 1 : n <= 3 ? 2 : n <= 5 ? 3 : 4;
}

/**
 * Where an item goes when it is moved to another day (and, in the week and day grids, a time): the new
 * start and end as wall times (or dates for all-day items). The length stays the same.
 */
export function moveTo(x, day, tz, minutes) {
  if (x.allDay) {
    const [a, b] = itemDays(x, tz);
    const shift = daysBetween(a, day);
    return { start: day, end: addDays(b, shift + 1), allDay: true };
  }
  const s0 = wall(x.start, tz);
  const startWall = `${day}T${minutes === undefined ? s0.slice(11) : `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`}`;
  const delta = Math.round((Date.parse(`${startWall}:00Z`) - Date.parse(`${s0}:00Z`)) / 60_000);
  return { start: startWall, ...(x.end ? { end: addWall(wall(x.end, tz), delta) } : {}), allDay: false };
}
/** Whether a drop is a real change. */
export const sameMove = (x, m, tz) => (x.allDay ? x.start.slice(0, 10) === m.start : wall(x.start, tz) === m.start);

/** The legend's hidden kinds from what this device saved (a broken value shows everything). */
export function hiddenFrom(raw) {
  try {
    const v = JSON.parse(raw ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((k) => KINDS.includes(k)) : []);
  } catch {
    return new Set();
  }
}
/** The view a device opens with: its saved one for this size, else agenda on a phone and month elsewhere. */
export function startView(width, saved) {
  const phone = width < PHONE_MAX;
  let v;
  try {
    v = JSON.parse(saved ?? '{}')?.[phone ? 'phone' : 'wide'];
  } catch {
    v = undefined;
  }
  return VIEWS.includes(v) ? v : phone ? 'agenda' : 'month';
}
export const isPhone = (width) => width < PHONE_MAX;

/** Words matching (title, place, notes, person, where it came from). */
export function matches(x, q) {
  const w = String(q ?? '').trim().toLowerCase();
  if (!w) return true;
  return `${x.title} ${x.location ?? ''} ${x.notes ?? ''} ${x.person ?? ''} ${x.source ?? ''} ${x.project ?? ''}`.toLowerCase().includes(w);
}

/** One line per item for "Ask her about this day" (the view passes its own time words and kind names). */
export function dayLines(list, timeOf, kindOf) {
  return list.map((x) => `- ${x.allDay ? kindOf('all day') : timeOf(x)} · ${x.title} (${kindOf(x.kind)}${x.location ? `, ${x.location}` : ''})`);
}

// ---------------------------------------------------------------- touch drag (T102)

/** Hold this long without moving to lift an item on a touch screen; moving further first is a scroll. */
export const HOLD_MS = 450;
export const SLOP_PX = 10;
/**
 * One finger on an item: idle → pending (down) → lifted (held still for HOLD_MS) → dropped (up), or
 * cancelled (moved before the hold, a second finger, the browser took it). Pure: `ev` is
 * { type: 'down' | 'move' | 'hold' | 'up' | 'cancel', x, y, t }.
 */
export function press(state, ev) {
  const s = state ?? { phase: 'idle' };
  if (ev.type === 'down') return { phase: 'pending', x0: ev.x, y0: ev.y, t0: ev.t, x: ev.x, y: ev.y };
  if (ev.type === 'cancel') return s.phase === 'idle' ? s : { ...s, phase: 'cancelled' };
  if (s.phase === 'pending') {
    if (ev.type === 'move') return Math.hypot(ev.x - s.x0, ev.y - s.y0) > SLOP_PX ? { ...s, phase: 'cancelled' } : { ...s, x: ev.x, y: ev.y };
    if (ev.type === 'hold') return ev.t - s.t0 >= HOLD_MS ? { ...s, phase: 'lifted' } : s;
    if (ev.type === 'up') return { ...s, phase: 'idle' };
  }
  if (s.phase === 'lifted') {
    if (ev.type === 'move') return { ...s, x: ev.x, y: ev.y };
    if (ev.type === 'up') return { ...s, phase: 'dropped' };
  }
  if (s.phase === 'cancelled' && ev.type === 'up') return { phase: 'idle' };
  return s;
}
/** The drop target under a point: the smallest of the zones whose box holds it (zones: [{ rect, … }]). */
export function pickZone(zones, x, y) {
  let best = null;
  let area = Infinity;
  for (const z of zones) {
    const r = z.rect;
    if (x < r.left || x >= r.right || y < r.top || y >= r.bottom) continue;
    const a = (r.right - r.left) * (r.bottom - r.top);
    if (a < area) {
      best = z;
      area = a;
    }
  }
  return best;
}
/** Scrolling at a scroller's edge while dragging: pixels per frame, negative up, 0 away from the edges. */
export function edgeSpeed(pos, start, end, edge = 48, max = 14) {
  if (end - start < edge * 3) edge = Math.max(12, (end - start) / 4);
  if (pos < start + edge) return -Math.ceil(max * Math.min(1, (start + edge - pos) / edge));
  if (pos > end - edge) return Math.ceil(max * Math.min(1, (pos - (end - edge)) / edge));
  return 0;
}
/** A point in a day column (pixels from its top) as minutes, to the quarter hour, inside the day. */
export function snapMinutes(px, hourPx) {
  const min = Math.round(((px / (24 * hourPx)) * 1440) / 15) * 15;
  return Math.max(0, Math.min(1440 - 15, min));
}

// ---------------------------------------------------------------- .ics export

const icsText = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
/** Lines longer than 75 octets go on with a space (RFC 5545 §3.1). */
function fold(line) {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out = [];
  let cur = '';
  let n = 0;
  for (const ch of line) {
    const len = new TextEncoder().encode(ch).length;
    if (n + len > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      n = 0;
    }
    cur += ch;
    n += len;
  }
  out.push(cur);
  return out.join('\r\n ');
}
const icsUtc = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsDate = (day) => day.replace(/-/g, '');
const icsLocal = (w) => `${w.replace(/[-:]/g, '')}00`;
const WD_ICS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
/**
 * The Planner's and the bills' repeat words as rules. `clamp`: a monthly time after the 28th falls on the
 * month's last day in a shorter month (the Planner and Money do that), written as BYMONTHDAY=-1 or
 * BYMONTHDAY=28,…,n;BYSETPOS=-1 (T163); a plain monthly rule skips the months without that day.
 */
const plannerRules = { daily: { freq: 'DAILY' }, weekdays: { freq: 'WEEKLY', byDay: [1, 2, 3, 4, 5] }, weekly: { freq: 'WEEKLY' }, monthly: { freq: 'MONTHLY', clamp: true } };
const billRules = { monthly: { freq: 'MONTHLY', clamp: true }, yearly: { freq: 'YEARLY' } };
const monthLen = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The days a rule gives from `first` to `last` (inclusive), in local days. */
function ruleDays(first, last, rule) {
  const out = [];
  if (rule.freq === 'MONTHLY' || rule.freq === 'YEARLY') {
    const [y, m, d] = first.split('-').map(Number);
    const want = rule.monthDay ?? d;
    for (let k = 0; k < 600; k++) {
      const mm = m - 1 + (rule.freq === 'YEARLY' ? 12 * k : k);
      const yy = y + Math.floor(mm / 12);
      const len = monthLen(yy, (mm % 12) + 1);
      if (want > len && !rule.clamp) {
        if (`${yy}-${pad((mm % 12) + 1)}-01` > last) break;
        continue;
      }
      const day = `${yy}-${pad((mm % 12) + 1)}-${pad(Math.min(want, len))}`;
      if (day > last) break;
      out.push(day);
    }
    return out;
  }
  const step = rule.freq === 'WEEKLY' && !rule.byDay ? 7 : 1;
  for (let day = first, k = 0; day <= last && k < 5000; day = addDays(day, step), k++) if (!rule.byDay || rule.byDay.includes(weekday(day))) out.push(day);
  return out;
}

/**
 * T159: the rule behind one series' times (local days), with the days it leaves out (EXDATE). `known` is the
 * Planner's own rule; otherwise the simplest rule that fits (daily, weekly on the weekdays seen, monthly)
 * with fewer left-out days than times. Null when nothing fits.
 */
export function seriesRule(days, known) {
  if (days.length < 2) return null;
  const sorted = [...new Set(days)].sort();
  if (sorted.length !== days.length) return null;
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const fits = (base) => {
    let rule = base;
    if (rule.clamp) {
      // T163: the day it was set for is the largest day seen (any two months in a row include a 31-day one).
      const want = Math.max(...sorted.map((d) => Number(d.slice(8))));
      rule = want > 28 ? { ...rule, monthDay: want } : { freq: rule.freq };
    }
    const all = ruleDays(first, last, rule);
    const have = new Set(all);
    if (!sorted.every((d) => have.has(d))) return null;
    const keep = new Set(sorted);
    return { ...rule, exdates: all.filter((d) => !keep.has(d)) };
  };
  if (known) return fits(known);
  const wds = [...new Set(sorted.map(weekday))].sort((a, b) => a - b);
  const tries = [{ freq: 'DAILY' }, wds.length > 1 ? { freq: 'WEEKLY', byDay: wds } : { freq: 'WEEKLY' }];
  if (sorted.every((d) => d.slice(8) === first.slice(8))) tries.push({ freq: 'MONTHLY' });
  let best = null;
  for (const r of tries) {
    const f = fits(r);
    if (f && (!best || f.exdates.length < best.exdates.length)) best = f;
  }
  return best && best.exdates.length < sorted.length ? best : null;
}

/** T163: the month-end rule part: the 31st is the last day; the 29th or 30th is the last of 28…n there is. */
function monthDayPart(rule) {
  if (!rule.monthDay || !rule.clamp) return '';
  if (rule.monthDay === 31) return ';BYMONTHDAY=-1';
  const days = [];
  for (let d = 28; d <= rule.monthDay; d++) days.push(d);
  return `;BYMONTHDAY=${days.join(',')};BYSETPOS=-1`;
}

/** Is this an IANA zone the browser knows (else times go in UTC)? */
function zoneValid(tz) {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function eventLines(x, uid, stamp, kindOf, extra = []) {
  const lines = ['BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stamp}`, ...extra];
  if (x.allDay) {
    lines.push(`DTSTART;VALUE=DATE:${icsDate(x.start.slice(0, 10))}`, `DTEND;VALUE=DATE:${icsDate((x.end ?? addDays(x.start.slice(0, 10), 1)).slice(0, 10))}`);
  } else {
    lines.push(`DTSTART:${icsUtc(x.start)}`, `DTEND:${icsUtc(x.end ?? new Date(Date.parse(x.start) + POINT_MIN * 60_000).toISOString())}`);
  }
  lines.push(`SUMMARY:${icsText(x.title)}`);
  if (x.location) lines.push(`LOCATION:${icsText(x.location)}`);
  const desc = [x.source, x.notes].filter(Boolean).join('\n');
  if (desc) lines.push(`DESCRIPTION:${icsText(desc)}`);
  lines.push(`CATEGORIES:${icsText(kindOf(x.kind))}`);
  if (x.done) lines.push('STATUS:CONFIRMED');
  lines.push('END:VEVENT');
  return lines;
}

/** Where a time of a series falls by its rule (a moved time keeps its original place). */
const origOf = (x) => x.occ ?? x.originalStart ?? x.start;
const isPlanner = (x) => x.kind === 'task' || x.kind === 'reminder';

/**
 * T159: one series as one VEVENT with RRULE (from its first to its last time in the file, UNTIL), EXDATE for
 * the times it leaves out, and a VEVENT with RECURRENCE-ID for each time that was moved or differs. Timed
 * series are written in the zone (TZID) so the clock time stays across a clock change. Null when the times
 * don't make one rule (they then go in one by one).
 */
function seriesLines(group, { tz, stamp, kindOf }) {
  const allDay = group[0].allDay;
  if (!group.every((x) => x.allDay === allDay)) return null;
  const orig = (x) => (allDay ? origOf(x).slice(0, 10) : wall(origOf(x), tz));
  const list = [...group].sort((a, b) => orig(a).localeCompare(orig(b)));
  const clock = allDay ? '' : orig(list[0]).slice(11);
  if (!allDay && !list.every((x) => orig(x).slice(11) === clock)) return null;
  const days = list.map((x) => orig(x).slice(0, 10));
  const rules = isPlanner(list[0]) ? plannerRules : list[0].kind === 'bill' ? billRules : null;
  const known = rules ? rules[list[0].repeat] : undefined;
  if (rules && !known) return null;
  const rule = seriesRule(days, known);
  if (!rule) return null;
  const moved = (x) => (allDay ? x.start.slice(0, 10) !== orig(x) : Date.parse(x.start) !== Date.parse(origOf(x)));
  const master = list.find((x) => !moved(x) && !x.done) ?? list.find((x) => !moved(x)) ?? list[0];
  const zoneOk = zoneValid(tz) && !allDay;
  const at = (day) => (allDay ? `;VALUE=DATE:${icsDate(day)}` : zoneOk ? `;TZID=${tz}:${icsLocal(`${day}T${clock}`)}` : `:${icsUtc(fromWall(`${day}T${clock}`, tz))}`);
  const lastDay = days[days.length - 1];
  // UNTIL is inclusive and in UTC for a timed series: two hours after the last time (a reader that steps in
  // UTC lands up to an hour off after a clock change; the next time is a day later at least).
  const until = allDay ? icsDate(lastDay) : icsUtc(new Date(Date.parse(fromWall(`${lastDay}T${clock}`, tz)) + 2 * 3_600_000).toISOString());
  const rrule = `RRULE:FREQ=${rule.freq}${rule.byDay ? `;BYDAY=${rule.byDay.map((d) => WD_ICS[d]).join(',')}` : ''}${monthDayPart(rule)};UNTIL=${until}`;
  const uid = `${String(master.seriesId).replace(/[^\w@.:-]/g, '_')}@sara`;
  let dtend;
  if (allDay) {
    const span = daysBetween(master.start.slice(0, 10), (master.end ?? addDays(master.start.slice(0, 10), 1)).slice(0, 10)) || 1;
    dtend = `DTEND;VALUE=DATE:${icsDate(addDays(days[0], span))}`;
  } else {
    const length = (master.end ? Date.parse(master.end) - Date.parse(master.start) : 0) || POINT_MIN * 60_000;
    const endWall = addWall(`${days[0]}T${clock}`, Math.round(length / 60_000));
    dtend = zoneOk ? `DTEND;TZID=${tz}:${icsLocal(endWall)}` : `DTEND:${icsUtc(fromWall(endWall, tz))}`;
  }
  const main = eventLines({ ...master, start: allDay ? days[0] : fromWall(`${days[0]}T${clock}`, tz) }, uid, stamp, kindOf);
  const i = main.findIndex((l) => l.startsWith('DTSTART'));
  main.splice(i, 2, `DTSTART${at(days[0])}`, dtend, rrule, ...(rule.exdates.length ? [`EXDATE${allDay ? ';VALUE=DATE' : zoneOk ? `;TZID=${tz}` : ''}:${rule.exdates.map((d) => at(d).replace(/^.*:/, '')).join(',')}`] : []));
  const out = [...main];
  for (const x of list) {
    if (!moved(x) && x.title === master.title && Boolean(x.done) === Boolean(master.done) && (x.location ?? '') === (master.location ?? '')) continue;
    out.push(...eventLines(x, uid, stamp, kindOf, [`RECURRENCE-ID${at(orig(x).slice(0, 10))}`]));
  }
  return out;
}

// ---------------------------------------------------------------- VTIMEZONE (T163)

/** The zone's offset from UTC in minutes at an instant. */
function offsetAt(ms, tz) {
  const t = Math.floor(ms / 60_000) * 60_000;
  const p = partsIn(t, tz);
  return Math.round((Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - t) / 60_000);
}
const icsOffset = (min) => `${min < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(min) / 60))}${pad(Math.abs(min) % 60)}`;
const localStamp = (ms) => new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '');

/** The zone's offset changes from Jan 1 of `fromYear` to the end of `toYear`: { at (ms, the first minute of the new offset), from, to }. */
export function zoneChanges(tz, fromYear, toYear) {
  const out = [];
  const end = Date.UTC(toYear + 1, 0, 1);
  let t = Date.UTC(fromYear, 0, 1);
  let off = offsetAt(t, tz);
  // Day by day, then the minute inside the day by halving (offsets change at most a few times a year).
  for (; t < end; t += 86_400_000) {
    const next = offsetAt(t + 86_400_000, tz);
    if (next === off) continue;
    let lo = t;
    let hi = t + 86_400_000;
    while (hi - lo > 60_000) {
      const mid = lo + Math.floor((hi - lo) / 120_000) * 60_000;
      if (offsetAt(mid, tz) === off) lo = mid;
      else hi = mid;
    }
    out.push({ at: hi, from: off, to: next });
    off = next;
  }
  return out;
}

/** Each change written as a yearly rule when the zone keeps one (the nth or last weekday of a month at one wall time). */
function yearlyRule(list) {
  const facts = list.map((c) => {
    const w = new Date(c.at + c.from * 60_000);
    const len = monthLen(w.getUTCFullYear(), w.getUTCMonth() + 1);
    const d = w.getUTCDate();
    return { m: w.getUTCMonth() + 1, wd: w.getUTCDay(), clock: w.toISOString().slice(11, 19), nth: Math.ceil(d / 7), last: d + 7 > len, year: w.getUTCFullYear() };
  });
  const f0 = facts[0];
  if (!facts.every((f, i) => f.m === f0.m && f.wd === f0.wd && f.clock === f0.clock && f.year === f0.year + i && list[i].from === list[0].from && list[i].to === list[0].to)) return null;
  const pos = facts.every((f) => f.last) ? -1 : facts.every((f) => f.nth === f0.nth) ? f0.nth : null;
  return pos === null ? null : `RRULE:FREQ=YEARLY;BYMONTH=${f0.m};BYDAY=${pos}${WD_ICS[f0.wd]}`;
}

/**
 * T163: a VTIMEZONE for the zone covering `fromYear`…`toYear` (strict readers want one for every TZID). Worked
 * out from the browser's zone data: a zone with daylight saving gets a STANDARD and a DAYLIGHT part with
 * yearly rules when its changes follow one; otherwise each change in the years is written out on its own,
 * after one part that holds from the start.
 */
export function vtimezone(tz, fromYear, toYear) {
  const lines = ['BEGIN:VTIMEZONE', `TZID:${tz}`];
  const changes = zoneChanges(tz, fromYear - 1, toYear + 1);
  const part = (kind, at, from, to, rule) => [`BEGIN:${kind}`, `DTSTART:${at}`, ...(rule ? [rule] : []), `TZOFFSETFROM:${icsOffset(from)}`, `TZOFFSETTO:${icsOffset(to)}`, `END:${kind}`];
  const kindOf = (c) => (c.to > c.from ? 'DAYLIGHT' : 'STANDARD');
  const byKind = { DAYLIGHT: changes.filter((c) => kindOf(c) === 'DAYLIGHT'), STANDARD: changes.filter((c) => kindOf(c) === 'STANDARD') };
  const rules = changes.length >= 2 && byKind.DAYLIGHT.length && byKind.STANDARD.length ? { DAYLIGHT: yearlyRule(byKind.DAYLIGHT), STANDARD: yearlyRule(byKind.STANDARD) } : null;
  if (rules?.DAYLIGHT && rules.STANDARD) {
    for (const kind of ['STANDARD', 'DAYLIGHT']) {
      const c = byKind[kind][0];
      lines.push(...part(kind, localStamp(c.at + c.from * 60_000), c.from, c.to, rules[kind]));
    }
  } else {
    const off = offsetAt(Date.UTC(fromYear - 1, 0, 1), tz);
    const later = changes.map((c) => c.to);
    lines.push(...part(later.some((o) => o < off) ? 'DAYLIGHT' : 'STANDARD', `${fromYear - 1}0101T000000`, off, off));
    for (const c of changes) lines.push(...part(kindOf(c), localStamp(c.at + c.from * 60_000), c.from, c.to));
  }
  lines.push('END:VTIMEZONE');
  return lines;
}

/**
 * A .ics file of the items (all day as dates, the rest in UTC), one VEVENT each; T159: the times of one
 * series (`seriesId`) as one VEVENT with RRULE, EXDATE and RECURRENCE-ID overrides. `tz`: the zone.
 */
export function toIcs(items, { name = 'Sara', now = new Date(), kindOf = (k) => k, tz } = {}) {
  const stamp = icsUtc(now.toISOString());
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Sara//Calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsText(name)}`];
  const groups = new Map();
  for (const x of items) if (x.seriesId) groups.set(x.seriesId, [...(groups.get(x.seriesId) ?? []), x]);
  const done = new Set();
  for (const x of items) {
    if (done.has(x)) continue;
    const group = x.seriesId ? groups.get(x.seriesId) : null;
    const series = group && group.length > 1 ? seriesLines(group, { tz, stamp, kindOf }) : null;
    if (series) {
      lines.push(...series);
      for (const y of group) done.add(y);
      continue;
    }
    lines.push(...eventLines(x, `${String(x.id).replace(/[^\w@.:-]/g, '_')}@sara`, stamp, kindOf));
    done.add(x);
  }
  // T163: a VTIMEZONE for each zone a time is written in, covering the years it is used in.
  const zones = new Map();
  for (const l of lines) {
    const m = /;TZID=([^:;]+)(?:;[^:]*)?:(.*)$/.exec(l);
    const years = m ? [...m[2].matchAll(/(\d{4})\d{4}T/g)].map((y) => Number(y[1])) : [];
    if (!years.length) continue;
    const z = zones.get(m[1]) ?? { lo: Infinity, hi: -Infinity };
    zones.set(m[1], { lo: Math.min(z.lo, ...years), hi: Math.max(z.hi, ...years) });
  }
  const head = lines.findIndex((l) => l.startsWith('X-WR-CALNAME')) + 1;
  lines.splice(head, 0, ...[...zones].flatMap(([zone, z]) => vtimezone(zone, z.lo, z.hi)));
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
