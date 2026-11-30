// T140 (C22): each stock exchange's own hours and market holidays, worked out here with no network.
// A symbol's exchange comes from its Yahoo-style suffix (.L London, .TO Toronto, .DE Xetra, .PA/.AS/.BR/.LS
// Euronext, .T Tokyo, .HK Hong Kong, .AX Sydney; none = New York) or a known index (^GSPC, ^FTSE …).
// Holidays are computed by rule (Easter, nth weekdays, weekend substitutes, Japan's equinoxes and
// in-between days); Hong Kong's lunar holidays can't be, so its list is a table for the years below and
// any other year is "not known" (null: callers then behave as before). Crypto, currencies, futures and
// unknown suffixes are null too. Used by the stocks ticker (src/tickers.ts: a closed market is not
// refreshed), the Today stock tile (src/stock-trackers.ts) and the "tell me when" price alerts
// (src/live-watch.ts: no checks while the market is closed and its last prices are in).

export type ClosedWhy = 'weekend' | 'holiday' | 'before' | 'after' | 'break';

export interface MarketStatus {
  /** The exchange (its ISO 10383 code, e.g. XNYS). */
  exchange: string;
  /** The exchange's city, for plain sentences ("London"). */
  city: string;
  tz: string;
  open: boolean;
  /** Closed: why. */
  why?: ClosedWhy;
  /** Closed today for a holiday: its English name. */
  holiday?: string;
  /** Today's close is early (a half day). */
  early?: boolean;
  /** Open: when this session ends (ISO). */
  closesAt?: string;
  /** Closed: when the next session starts (ISO). */
  opensAt?: string;
  /** Closed: when the last session ended (ISO). */
  closedAt?: string;
}

type Days = Map<string, string>;
interface Exchange {
  id: string;
  city: string;
  tz: string;
  /** Regular sessions, minutes after local midnight ([start, end), a lunch break between two). */
  sessions: [number, number][];
  /** "MM-DD" → name for a year; null when the year isn't known. */
  holidays: (year: number) => Days | null;
  /** "MM-DD" → the early close (minutes after midnight) for a year. */
  early: (year: number) => Map<string, number>;
}

// ------------------------------------------------------------------ date rules

const pad = (n: number) => String(n).padStart(2, '0');
export const mmdd = (m: number, d: number) => `${pad(m)}-${pad(d)}`;
const wday = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
const shift = (y: number, m: number, d: number, by: number): [number, number, number] => {
  const x = new Date(Date.UTC(y, m - 1, d + by));
  return [x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()];
};
const weekend = (y: number, m: number, d: number) => [0, 6].includes(wday(y, m, d));

/** The n-th (1-based) given weekday of a month, or the last one (n = -1). Weekday 0 = Sunday. */
export function nthWeekday(year: number, month: number, weekday: number, n: number): number {
  if (n > 0) return 1 + ((weekday - wday(year, month, 1) + 7) % 7) + (n - 1) * 7;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return days - ((wday(year, month, days) - weekday + 7) % 7);
}
/** Easter Sunday (Gregorian), as [month, day]. */
export function easter(year: number): [number, number] {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const g = Math.floor((8 * b + 13) / 25), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return [Math.floor((h + l - 7 * m + 114) / 31), ((h + l - 7 * m + 114) % 31) + 1];
}
const fromEaster = (year: number, by: number): string => {
  const [m, d] = easter(year);
  const [, mm, dd] = shift(year, m, d, by);
  return mmdd(mm, dd);
};
/** The Monday before a day ("Monday preceding May 25", Canada's Victoria Day). */
const mondayBefore = (y: number, m: number, d: number): string => {
  const back = ((wday(y, m, d) - 1 + 7) % 7) || 7;
  const [, mm, dd] = shift(y, m, d, -back);
  return mmdd(mm, dd);
};

/**
 * Fixed-date holidays with British-style substitutes: the weekday ones stay; one on a weekend moves to
 * the next weekday that is free (Christmas on a Saturday → Monday 27, Boxing Day → Tuesday 28).
 */
function substituted(year: number, list: [number, number, string][], into: Days): void {
  const rolled: [number, number, string][] = [];
  for (const [m, d, name] of list) {
    if (weekend(year, m, d)) rolled.push([m, d, name]);
    else into.set(mmdd(m, d), name);
  }
  for (const [m, d, name] of rolled) {
    let [y2, m2, d2] = [year, m, d];
    do [y2, m2, d2] = shift(y2, m2, d2, 1);
    while (weekend(y2, m2, d2) || into.has(mmdd(m2, d2)));
    if (y2 === year) into.set(mmdd(m2, d2), name);
  }
}

// ------------------------------------------------------------------ New York (NYSE, Nasdaq)

/** The days the US stock exchanges are closed (the NYSE's rules), "MM-DD" → name. */
export function usHolidays(year: number): Days {
  const out: Days = new Map();
  const observed = (m: number, d: number, name: string, saturday = true) => {
    const w = wday(year, m, d);
    if (w === 6) {
      if (saturday) out.set(mmdd(m, d - 1), name);
    } else if (w === 0) out.set(mmdd(m, d + 1), name);
    else out.set(mmdd(m, d), name);
  };
  // New Year's Day on a Saturday is not kept on the Friday before (the exchange's own exception).
  observed(1, 1, "New Year's Day", false);
  out.set(mmdd(1, nthWeekday(year, 1, 1, 3)), 'Martin Luther King Jr. Day');
  out.set(mmdd(2, nthWeekday(year, 2, 1, 3)), "Washington's Birthday");
  out.set(fromEaster(year, -2), 'Good Friday');
  out.set(mmdd(5, nthWeekday(year, 5, 1, -1)), 'Memorial Day');
  if (year >= 2022) observed(6, 19, 'Juneteenth');
  observed(7, 4, 'Independence Day');
  out.set(mmdd(9, nthWeekday(year, 9, 1, 1)), 'Labor Day');
  out.set(mmdd(11, nthWeekday(year, 11, 4, 4)), 'Thanksgiving');
  observed(12, 25, 'Christmas');
  return out;
}
/** The 1:00 pm closes: July 3 (Mon–Thu), the day after Thanksgiving, Christmas Eve on a weekday. */
function usEarly(year: number): Map<string, number> {
  const out = new Map<string, number>([[mmdd(11, nthWeekday(year, 11, 4, 4) + 1), 13 * 60]]);
  const hol = usHolidays(year);
  if ([1, 2, 3, 4].includes(wday(year, 7, 3))) out.set('07-03', 13 * 60);
  if (!weekend(year, 12, 24) && !hol.has('12-24')) out.set('12-24', 13 * 60);
  return out;
}

// ------------------------------------------------------------------ the others

function tsxHolidays(year: number): Days {
  const out: Days = new Map();
  out.set(mmdd(2, nthWeekday(year, 2, 1, 3)), 'Family Day');
  out.set(fromEaster(year, -2), 'Good Friday');
  out.set(mondayBefore(year, 5, 25), 'Victoria Day');
  out.set(mmdd(8, nthWeekday(year, 8, 1, 1)), 'Civic Holiday');
  out.set(mmdd(9, nthWeekday(year, 9, 1, 1)), 'Labour Day');
  out.set(mmdd(10, nthWeekday(year, 10, 1, 2)), 'Thanksgiving');
  substituted(year, [[1, 1, "New Year's Day"], [7, 1, 'Canada Day'], [12, 25, 'Christmas'], [12, 26, 'Boxing Day']], out);
  return out;
}
function lseHolidays(year: number): Days {
  const out: Days = new Map();
  out.set(fromEaster(year, -2), 'Good Friday');
  out.set(fromEaster(year, 1), 'Easter Monday');
  out.set(mmdd(5, nthWeekday(year, 5, 1, 1)), 'Early May bank holiday');
  out.set(mmdd(5, nthWeekday(year, 5, 1, -1)), 'Spring bank holiday');
  out.set(mmdd(8, nthWeekday(year, 8, 1, -1)), 'Summer bank holiday');
  substituted(year, [[1, 1, "New Year's Day"], [12, 25, 'Christmas'], [12, 26, 'Boxing Day']], out);
  return out;
}
function xetraHolidays(year: number): Days {
  return new Map([
    ['01-01', "New Year's Day"],
    [fromEaster(year, -2), 'Good Friday'],
    [fromEaster(year, 1), 'Easter Monday'],
    ['05-01', 'Labour Day'],
    ['12-24', 'Christmas Eve'],
    ['12-25', 'Christmas'],
    ['12-26', 'Boxing Day'],
    ['12-31', "New Year's Eve"],
  ]);
}
function euronextHolidays(year: number): Days {
  return new Map([
    ['01-01', "New Year's Day"],
    [fromEaster(year, -2), 'Good Friday'],
    [fromEaster(year, 1), 'Easter Monday'],
    ['05-01', 'Labour Day'],
    ['12-25', 'Christmas'],
    ['12-26', 'Boxing Day'],
  ]);
}
function asxHolidays(year: number): Days {
  const out: Days = new Map();
  out.set(fromEaster(year, -2), 'Good Friday');
  out.set(fromEaster(year, 1), 'Easter Monday');
  if (!weekend(year, 4, 25)) out.set('04-25', 'Anzac Day');
  out.set(mmdd(6, nthWeekday(year, 6, 1, 2)), "King's Birthday");
  substituted(year, [[1, 1, "New Year's Day"], [1, 26, 'Australia Day'], [12, 25, 'Christmas'], [12, 26, 'Boxing Day']], out);
  return out;
}

/** Japan's equinox days (the formula the Cabinet Office's tables follow, 1980–2099). */
const equinox = (year: number, base: number) => Math.floor(base + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));

/** Japan's national holidays (the rules since 2020), the in-between "citizens' holiday" and Sunday substitutes, plus the exchange's own Dec 31–Jan 3. */
export function jpxHolidays(year: number): Days {
  const out: Days = new Map([
    ['01-01', "New Year's Day"], ['01-02', 'Exchange holiday'], ['01-03', 'Exchange holiday'],
    [mmdd(1, nthWeekday(year, 1, 1, 2)), 'Coming of Age Day'],
    ['02-11', 'National Foundation Day'], ['02-23', "Emperor's Birthday"],
    [mmdd(3, equinox(year, 20.8431)), 'Vernal Equinox Day'],
    ['04-29', 'Showa Day'], ['05-03', 'Constitution Day'], ['05-04', 'Greenery Day'], ['05-05', "Children's Day"],
    [mmdd(7, nthWeekday(year, 7, 1, 3)), 'Marine Day'], ['08-11', 'Mountain Day'],
    [mmdd(9, nthWeekday(year, 9, 1, 3)), 'Respect for the Aged Day'],
    [mmdd(9, equinox(year, 23.2488)), 'Autumnal Equinox Day'],
    [mmdd(10, nthWeekday(year, 10, 1, 2)), 'Sports Day'],
    ['11-03', 'Culture Day'], ['11-23', 'Labor Thanksgiving Day'], ['12-31', 'Exchange holiday'],
  ]);
  const national = [...out.keys()].filter((k) => !['01-02', '01-03', '12-31'].includes(k));
  const isNat = (m: number, d: number) => national.includes(mmdd(m, d));
  // A day between two national holidays is one too.
  for (const k of national) {
    const [m, d] = k.split('-').map(Number);
    const [y2, m2, d2] = shift(year, m, d, 2);
    const [, m1, d1] = shift(year, m, d, 1);
    if (y2 === year && isNat(m2, d2) && !isNat(m1, d1) && wday(year, m1, d1) !== 0) out.set(mmdd(m1, d1), "Citizens' holiday");
  }
  // A national holiday on a Sunday: the next day that isn't one is off.
  for (const k of national) {
    const [m, d] = k.split('-').map(Number);
    if (wday(year, m, d) !== 0) continue;
    let [y2, m2, d2] = [year, m, d];
    do [y2, m2, d2] = shift(y2, m2, d2, 1);
    while (y2 === year && (isNat(m2, d2) || out.get(mmdd(m2, d2)) === "Citizens' holiday" || out.get(mmdd(m2, d2)) === 'Substitute holiday'));
    if (y2 === year) out.set(mmdd(m2, d2), 'Substitute holiday');
  }
  return out;
}

/**
 * Hong Kong: the weekday closures of HKEX (the general holidays; the lunar ones can't be worked out by
 * rule), and its half days (the eves of Lunar New Year, Christmas and New Year). From HKEX's 2026
 * calendar and the government's 2027 holiday list.
 */
const HKEX: Record<number, { days: Record<string, string>; half: string[] }> = {
  2026: {
    days: { '01-01': "New Year's Day", '02-17': 'Lunar New Year', '02-18': 'Lunar New Year', '02-19': 'Lunar New Year', '04-03': 'Good Friday', '04-06': 'Ching Ming Festival', '04-07': 'The day following Easter Monday', '05-01': 'Labour Day', '05-25': "Buddha's Birthday", '06-19': 'Tuen Ng Festival', '07-01': 'HKSAR Establishment Day', '10-01': 'National Day', '10-19': 'Chung Yeung Festival', '12-25': 'Christmas' },
    half: ['02-16', '12-24', '12-31'],
  },
  2027: {
    days: { '01-01': "New Year's Day", '02-08': 'Lunar New Year', '02-09': 'Lunar New Year', '03-26': 'Good Friday', '03-29': 'Easter Monday', '04-05': 'Ching Ming Festival', '05-13': "Buddha's Birthday", '06-09': 'Tuen Ng Festival', '07-01': 'HKSAR Establishment Day', '09-16': 'The day following Mid-Autumn Festival', '10-01': 'National Day', '10-08': 'Chung Yeung Festival', '12-27': 'Christmas' },
    half: ['02-05', '12-24', '12-31'],
  },
};

const halfDays = (list: string[], close: number) => (year: number) => {
  const out = new Map<string, number>();
  for (const k of list) {
    const [m, d] = k.split('-').map(Number);
    if (!weekend(year, m, d)) out.set(k, close);
  }
  return out;
};
const none = () => new Map<string, number>();

export const EXCHANGES: Record<string, Exchange> = {
  XNYS: { id: 'XNYS', city: 'New York', tz: 'America/New_York', sessions: [[570, 960]], holidays: usHolidays, early: usEarly },
  XTSE: { id: 'XTSE', city: 'Toronto', tz: 'America/Toronto', sessions: [[570, 960]], holidays: tsxHolidays, early: (y) => (tsxHolidays(y).has('12-24') ? none() : halfDays(['12-24'], 13 * 60)(y)) },
  XLON: { id: 'XLON', city: 'London', tz: 'Europe/London', sessions: [[480, 990]], holidays: lseHolidays, early: (y) => new Map([...halfDays(['12-24', '12-31'], 750)(y)].filter(([k]) => !lseHolidays(y).has(k))) },
  XETR: { id: 'XETR', city: 'Frankfurt', tz: 'Europe/Berlin', sessions: [[540, 1050]], holidays: xetraHolidays, early: none },
  XPAR: { id: 'XPAR', city: 'Paris', tz: 'Europe/Paris', sessions: [[540, 1050]], holidays: euronextHolidays, early: halfDays(['12-24', '12-31'], 845) },
  XTKS: { id: 'XTKS', city: 'Tokyo', tz: 'Asia/Tokyo', sessions: [[540, 690], [750, 930]], holidays: jpxHolidays, early: none },
  XHKG: {
    id: 'XHKG', city: 'Hong Kong', tz: 'Asia/Hong_Kong', sessions: [[570, 720], [780, 960]],
    holidays: (y) => (HKEX[y] ? new Map(Object.entries(HKEX[y].days)) : null),
    early: (y) => (HKEX[y] ? halfDays(HKEX[y].half, 720)(y) : none()),
  },
  XASX: { id: 'XASX', city: 'Sydney', tz: 'Australia/Sydney', sessions: [[600, 960]], holidays: asxHolidays, early: (y) => new Map([...halfDays(['12-24', '12-31'], 850)(y)].filter(([k]) => !asxHolidays(y).has(k))) },
};
// Euronext's other cash markets keep Paris's hours and calendar.
const EURONEXT = new Set(['PA', 'AS', 'BR', 'LS']);
const SUFFIX: Record<string, string> = { TO: 'XTSE', V: 'XTSE', NE: 'XTSE', CN: 'XTSE', L: 'XLON', IL: 'XLON', DE: 'XETR', T: 'XTKS', HK: 'XHKG', AX: 'XASX' };
const INDEX: Record<string, string> = {
  '^GSPC': 'XNYS', '^DJI': 'XNYS', '^IXIC': 'XNYS', '^NDX': 'XNYS', '^RUT': 'XNYS', '^NYA': 'XNYS', '^VIX': 'XNYS',
  '^GSPTSE': 'XTSE', '^FTSE': 'XLON', '^FTMC': 'XLON', '^GDAXI': 'XETR', '^FCHI': 'XPAR', '^AEX': 'XPAR', '^N225': 'XTKS', '^HSI': 'XHKG', '^AXJO': 'XASX', '^AORD': 'XASX',
};

/** A symbol's exchange; undefined for crypto, currencies, futures, other indexes and unknown suffixes. */
export function exchangeOf(raw: string): Exchange | undefined {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s || s.includes('=')) return undefined;
  if (s.startsWith('^')) return EXCHANGES[INDEX[s]];
  const dot = /^[A-Z0-9-]+\.([A-Z]{1,3})$/.exec(s);
  if (dot) {
    if (EURONEXT.has(dot[1])) return EXCHANGES.XPAR;
    if (SUFFIX[dot[1]]) return EXCHANGES[SUFFIX[dot[1]]];
    // BRK.B style share classes are American; any other suffix is not known here.
    return /^[A-C]$/.test(dot[1]) && /^[A-Z]{1,5}\.[A-C]$/.test(s) ? EXCHANGES.XNYS : undefined;
  }
  // Plain US tickers (BRK-B for a share class); "BTC-USD" style pairs are crypto.
  return /^[A-Z]{1,5}(-[A-Z])?$/.test(s) ? EXCHANGES.XNYS : undefined;
}

// ------------------------------------------------------------------ clocks

const fmts = new Map<string, Intl.DateTimeFormat>();
function wall(t: number, tz: string): { y: number; m: number; d: number; min: number } {
  let f = fmts.get(tz);
  if (!f) fmts.set(tz, (f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' })));
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), min: Number(p.hour) * 60 + Number(p.minute) + Number(p.second) / 60 };
}
/** The instant of a wall-clock time in a zone. */
function instant(y: number, m: number, d: number, min: number, tz: string): number {
  const guess = Date.UTC(y, m - 1, d, 0, min);
  let t = guess;
  for (let i = 0; i < 2; i++) {
    const w = wall(t, tz);
    t += guess - Date.UTC(w.y, w.m - 1, w.d, 0, Math.round(w.min));
  }
  return t;
}

/** A local day's sessions (none on a weekend or holiday; cut at an early close); null when the year isn't known. */
function sessionsOn(x: Exchange, y: number, m: number, d: number): { list: [number, number][]; holiday?: string; early?: boolean } | null {
  const hol = x.holidays(y);
  if (!hol) return null;
  if (weekend(y, m, d)) return { list: [] };
  const name = hol.get(mmdd(m, d));
  if (name) return { list: [], holiday: name };
  const close = x.early(y).get(mmdd(m, d));
  if (close === undefined) return { list: x.sessions };
  return { list: x.sessions.filter(([s]) => s < close).map(([s, e]) => [s, Math.min(e, close)] as [number, number]), early: true };
}

/** Whether a symbol's market is open now, and when it closes or opens next; null when not known. */
export function marketStatus(symbol: string, now: number | Date): MarketStatus | null {
  const x = exchangeOf(symbol);
  return x ? exchangeStatus(x, typeof now === 'number' ? now : now.getTime()) : null;
}

export function exchangeStatus(x: Exchange, t: number): MarketStatus | null {
  const w = wall(t, x.tz);
  const today = sessionsOn(x, w.y, w.m, w.d);
  if (!today) return null;
  const base = { exchange: x.id, city: x.city, tz: x.tz };
  const at = (y: number, m: number, d: number, min: number) => new Date(instant(y, m, d, min, x.tz)).toISOString();
  const cur = today.list.find(([s, e]) => w.min >= s && w.min < e);
  if (cur) return { ...base, open: true, closesAt: at(w.y, w.m, w.d, cur[1]), ...(today.early ? { early: true } : {}) };
  // The next session: later today, else the next trading day (at most three weeks on).
  let opensAt: string | undefined;
  const later = today.list.find(([s]) => s > w.min);
  if (later) opensAt = at(w.y, w.m, w.d, later[0]);
  else
    for (let k = 1; k <= 21 && !opensAt; k++) {
      const [y, m, d] = shift(w.y, w.m, w.d, k);
      const day = sessionsOn(x, y, m, d);
      if (!day) return null;
      if (day.list.length) opensAt = at(y, m, d, day.list[0][0]);
    }
  // The last session's end: earlier today, else the last trading day before.
  let closedAt: string | undefined;
  const done = today.list.filter(([, e]) => e <= w.min).pop();
  if (done) closedAt = at(w.y, w.m, w.d, done[1]);
  else
    for (let k = 1; k <= 21 && !closedAt; k++) {
      const [y, m, d] = shift(w.y, w.m, w.d, -k);
      const day = sessionsOn(x, y, m, d);
      if (!day) break;
      if (day.list.length) closedAt = at(y, m, d, day.list[day.list.length - 1][1]);
    }
  const why: ClosedWhy = today.holiday ? 'holiday' : weekend(w.y, w.m, w.d) ? 'weekend' : later && done ? 'break' : later ? 'before' : 'after';
  return { ...base, open: false, why, ...(today.holiday ? { holiday: today.holiday } : {}), ...(opensAt ? { opensAt } : {}), ...(closedAt ? { closedAt } : {}) };
}

/** US stock market hours: 9:30–16:00 New York time, Monday to Friday, closed on its holidays, 13:00 on its short days. */
export function usMarketOpen(now: number | Date): boolean {
  return exchangeStatus(EXCHANGES.XNYS, typeof now === 'number' ? now : now.getTime())?.open ?? false;
}

/** Delayed quotes keep arriving this long after a close; one fetch after it has the closing prices. */
export const SETTLE_MS = 20 * 60_000;
/** The longest a closed market waits before asking again (in case a calendar is wrong). */
export const MAX_CLOSED_WAIT_MS = 12 * 3600_000;

/**
 * How long a list of symbols can wait before its prices are asked for again: `openMs` while any of their
 * markets is open, `closedMs` when one isn't known (crypto, an unknown exchange: as before), else once
 * the last close has settled, and then not until the first market opens again.
 * `open` = some market is open (an unknown symbol counts by New York's hours, as before).
 */
export function refreshWait(symbols: readonly string[], now: number, openMs: number, closedMs: number): { open: boolean; wait: number } {
  const st = [...new Set(symbols)].map((s) => marketStatus(s, now));
  const unknown = st.some((s) => !s);
  if (st.some((s) => s?.open) || (unknown && usMarketOpen(now))) return { open: true, wait: openMs };
  if (unknown || !st.length) return { open: false, wait: closedMs };
  const known = st as MarketStatus[];
  const settled = Math.max(...known.map((s) => (s.closedAt ? Date.parse(s.closedAt) : 0))) + SETTLE_MS;
  if (now < settled) return { open: false, wait: Math.min(closedMs, settled - now) };
  const opens = Math.min(...known.map((s) => (s.opensAt ? Date.parse(s.opensAt) : Infinity)));
  return { open: false, wait: Math.max(15_000, Math.min(MAX_CLOSED_WAIT_MS, opens - now + 60_000)) };
}

/** A price alert on this symbol need not be checked now: its market is closed and its last check had the settled closing price. */
export function priceCheckCanWait(symbol: string, now: number, lastOkCheck: string | null): boolean {
  const s = marketStatus(symbol, now);
  if (!s || s.open || !s.closedAt || !lastOkCheck) return false;
  const settled = Date.parse(s.closedAt) + SETTLE_MS;
  return now >= settled && Date.parse(lastOkCheck) >= settled;
}
