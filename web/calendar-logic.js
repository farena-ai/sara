// T95: the Calendar view's pure helpers (no DOM; tested in Node, test/t95-calendar.test.ts). Days are
// "YYYY-MM-DD" in the companion's time zone (the server's `timeZone`), so an item lands on the same day
// in every browser; all-day items are dates with an exclusive end, timed items are instants.

/** Every kind, in legend order. */
export const KINDS = ['event', 'task', 'reminder', 'bill', 'date', 'holiday', 'leave', 'plan', 'package', 'trip', 'family'];
/** The legend's words (English; the view translates them). */
export const KIND_WORDS = { event: 'Events', task: 'To-dos', reminder: 'Reminders', bill: 'Bills', date: 'Birthdays and dates', holiday: 'Holidays', leave: 'Leave by', plan: 'Her plans', package: 'Packages', trip: 'Trips', family: 'Family' };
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
/** A .ics file of the items (all day as dates, the rest in UTC), one VEVENT each. */
export function toIcs(items, { name = 'Sara', now = new Date(), kindOf = (k) => k } = {}) {
  const stamp = icsUtc(now.toISOString());
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Sara//Calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsText(name)}`];
  for (const x of items) {
    const uid = `${String(x.id).replace(/[^\w@.:-]/g, '_')}@sara`;
    lines.push('BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stamp}`);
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
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
