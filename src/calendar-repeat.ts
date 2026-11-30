// T150: one time of a repeating event, "this and following" or all of them, the way iCalendar keeps it
// (RFC 5545): a changed time is an override with RECURRENCE-ID, a removed time an EXDATE, "this and
// following" ends the old series with UNTIL and starts a new one from that time. The same three choices
// for each kind of calendar:
//   - CalDAV (iCloud, Fastmail, Yahoo): the stored .ics is read, changed here and written back (If-Match).
//   - Google: one time is its instance (Google keeps the exception); all = the series' own event;
//     following = UNTIL on the series plus a new series.
//   - Outlook (Graph): one time is its occurrence (Graph keeps the exception); all = the series master;
//     following = an end date on the master's range plus a new series.
// Times come in as wall times in the owner's zone ("2026-12-08T10:00", or a day for all day). Moving all
// of them moves every time by the same amount (the weekday in a weekly rule follows the move).
import { randomUUID } from 'node:crypto';
import { expandRule } from './calendar-links.ts';
import { zonedParts, zonedToUtc } from './planner.ts';

export const REPEAT_SCOPES = ['one', 'following', 'all'] as const;
export type RepeatScope = (typeof REPEAT_SCOPES)[number];
/** Anything else is 'one' (what a calendar did before: only the time that was picked). */
export const scopeOf = (v: unknown): RepeatScope => ((REPEAT_SCOPES as readonly string[]).includes(String(v)) ? (v as RepeatScope) : 'one');
/** The tools' words for the parameter. */
export const SCOPE_PARAM = { type: 'string', enum: [...REPEAT_SCOPES], description: "Only for a repeating event (marked 'repeats'): 'one' (default) this time only, 'following' this time and every later one, 'all' every time." } as const;

/** What changes (only what is given). Times are wall times in the owner's zone, or days for all day. */
export interface SeriesChange {
  title?: string;
  start?: string;
  end?: string;
  location?: string;
  notes?: string;
}

export class SeriesError extends Error {}

// ---------------------------------------------------------------- wall times and days
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const WALL_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/;
const MIN = 60_000;
const DAY_MS = 86_400_000;
const z2 = (n: number) => String(n).padStart(2, '0');
/** Minutes since 1970 of a wall time read as if it were UTC (for differences only). */
export function wallMinutes(w: string): number {
  const m = WALL_RE.exec(w);
  if (!m) throw new SeriesError('Give times like 2026-10-24T15:00 (or 2026-10-24 for all day).');
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0)) / MIN;
}
const wallFromMinutes = (n: number): string => new Date(n * MIN).toISOString().slice(0, 16);
export const addDaysTo = (day: string, n: number): string => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/** An instant as a wall time in a zone ("YYYY-MM-DDTHH:MM"). */
export function wallOf(ms: number, tz?: string): string {
  const p = zonedParts(new Date(ms), tz);
  return `${p.y}-${z2(p.mo)}-${z2(p.d)}T${z2(p.h)}:${z2(p.mi)}`;
}
/** A wall time in a zone as an instant. */
export function instantOf(wall: string, tz?: string): number {
  const m = WALL_RE.exec(wall);
  if (!m) throw new SeriesError('Give times like 2026-10-24T15:00 (or 2026-10-24 for all day).');
  return zonedToUtc(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0), tz).getTime();
}
/** A wall time moved by minutes on the wall clock, then read in the zone (the same clock time across a clock change). */
const shiftInstant = (ms: number, minutes: number, tz?: string): number => (minutes ? instantOf(wallFromMinutes(wallMinutes(wallOf(ms, tz)) + minutes), tz) : ms);

/**
 * The move of one time: how many minutes its start moves on the wall clock (whole days for all day), its new
 * length, and whether it stays all day. `occ` is the time as it is now (instants, or days for all day).
 */
export function moveOf(occ: { start: string; end?: string }, change: SeriesChange, tz?: string): { delta: number; length: number; allDay: boolean; start: string; end: string } {
  const allDayNow = DAY_RE.test(occ.start);
  const toWall = (v: string) => (DAY_RE.test(v) ? v : wallOf(Date.parse(v), tz));
  const s0 = toWall(occ.start);
  const e0 = occ.end ? toWall(occ.end) : allDayNow ? addDaysTo(occ.start, 1) : wallFromMinutes(wallMinutes(s0) + 60);
  const allDay = change.start ? DAY_RE.test(change.start) : allDayNow;
  const s1 = change.start ?? s0;
  let e1 = change.end;
  if (!e1) e1 = allDay === allDayNow ? (allDay ? addDaysTo(s1, Math.round((wallMinutes(e0) - wallMinutes(s0)) / 1440)) : wallFromMinutes(wallMinutes(s1) + wallMinutes(e0) - wallMinutes(s0))) : allDay ? addDaysTo(s1, 1) : wallFromMinutes(wallMinutes(s1) + 60);
  if (DAY_RE.test(e1) !== allDay) throw new SeriesError('Give the start and the end the same way: both with a time, or both as days.');
  const length = wallMinutes(e1) - wallMinutes(s1);
  if (length < 0) throw new SeriesError('The end is before the start.');
  return { delta: wallMinutes(s1) - wallMinutes(s0), length, allDay, start: s1.slice(0, allDay ? 10 : 16), end: e1.slice(0, allDay ? 10 : 16) };
}

// ---------------------------------------------------------------- RRULE
const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
function ruleParts(rule: string): [string, string][] {
  return rule
    .replace(/^RRULE:/i, '')
    .split(';')
    .filter(Boolean)
    .map((p) => {
      const i = p.indexOf('=');
      return [p.slice(0, i).toUpperCase(), p.slice(i + 1)] as [string, string];
    });
}
const ruleText = (parts: [string, string][]) => parts.map(([k, v]) => `${k}=${v}`).join(';');
/** A rule whose weekdays / day of the month follow a move by whole days (weekly BYDAY, monthly "2TU", BYMONTHDAY). */
export function shiftRule(rule: string, days: number): string {
  if (!days) return rule.replace(/^RRULE:/i, '');
  return ruleText(
    ruleParts(rule).map(([k, v]) => {
      if (k === 'BYDAY')
        return [k, v.split(',').map((d) => {
          const m = /^([+-]?\d+)?([A-Z]{2})$/i.exec(d.trim());
          const i = m ? WD.indexOf(m[2].toUpperCase()) : -1;
          return i < 0 ? d : `${m![1] ?? ''}${WD[(((i + days) % 7) + 7) % 7]}`;
        }).join(',')];
      if (k === 'BYMONTHDAY' && /^\d{1,2}$/.test(v)) return [k, String(Math.min(31, Math.max(1, Number(v) + days)))];
      return [k, v];
    }),
  );
}
/** The rule ending with UNTIL (COUNT dropped): the old series of "this and following". */
export const ruleUntil = (rule: string, until: string): string => ruleText([...ruleParts(rule).filter(([k]) => k !== 'UNTIL' && k !== 'COUNT'), ['UNTIL', until]]);
/** The rule for the new series when `before` times were already in the old one (COUNT shrinks; UNTIL stays). */
export function ruleAfter(rule: string, before: number): string {
  return ruleText(ruleParts(rule).map(([k, v]) => (k === 'COUNT' ? [k, String(Math.max(1, Number(v) - before))] : [k, v])));
}
const hasCount = (rule: string) => ruleParts(rule).some(([k]) => k === 'COUNT');
/**
 * How many times a series had before an instant (COUNT rules only need it). T168: a timed series steps on
 * its zone's wall clock like the calendar-link reader (in UTC a time after a clock change was an hour off,
 * so the moved time itself could be counted as one before it).
 */
function timesBefore(firstMs: number, rule: string, beforeMs: number, zone?: string): number {
  return expandRule(new Date(firstMs), rule, new Date(firstMs), new Date(beforeMs), new Set(), 100_000, zone).length;
}
/** UNTIL for "everything before this time": the day before (all day), else one second before, in UTC. */
const untilBefore = (occ: { ms: number; day?: string }): string => (occ.day ? addDaysTo(occ.day, -1).replace(/-/g, '') : utcStamp(occ.ms - 1000));
const utcStamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

// ---------------------------------------------------------------- iCalendar stamps
type Fmt = { kind: 'date' } | { kind: 'utc' } | { kind: 'tz'; tzid: string } | { kind: 'floating' };
interface Prop {
  name: string;
  params: Record<string, string>;
  /** The text between the name and the colon, as it was (";TZID=Europe/Berlin"). */
  paramText: string;
  value: string;
}
function parseProp(line: string): Prop | undefined {
  const i = line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  if (i < 0) return undefined;
  const head = line.slice(0, i);
  const semi = head.indexOf(';');
  const name = (semi < 0 ? head : head.slice(0, semi)).toUpperCase();
  const paramText = semi < 0 ? '' : head.slice(semi);
  const params: Record<string, string> = {};
  for (const p of paramText.split(';').slice(1)) {
    const [k, v] = p.split('=');
    if (k) params[k.toUpperCase()] = (v ?? '').replace(/^"|"$/g, '');
  }
  return { name, params, paramText, value: line.slice(i + 1) };
}
const fmtOf = (p: Prop): Fmt => (p.params.VALUE === 'DATE' || /^\d{8}$/.test(p.value.trim()) ? { kind: 'date' } : /Z$/i.test(p.value.trim()) ? { kind: 'utc' } : p.params.TZID ? { kind: 'tz', tzid: p.params.TZID } : { kind: 'floating' });
/** One stamp value as an instant (and its day for dates). Floating times are read in `tz`. */
function readStamp(value: string, fmt: Fmt, tz?: string): { ms: number; day?: string } {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/i.exec(value.trim());
  if (!m) throw new SeriesError('The calendar sent a time this can’t read.');
  if (fmt.kind === 'date' || !m[4]) return { ms: Date.UTC(+m[1], +m[2] - 1, +m[3]), day: `${m[1]}-${m[2]}-${m[3]}` };
  if (fmt.kind === 'utc') return { ms: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) };
  return { ms: zonedToUtc(+m[1], +m[2], +m[3], +m[4], +m[5], fmt.kind === 'tz' ? fmt.tzid : tz).getTime() + +m[6] * 1000 };
}
/** An instant (or a day) written in a format: the params text and the value. */
function writeStamp(at: { ms: number; day?: string }, fmt: Fmt, tz?: string): { paramText: string; value: string } {
  if (fmt.kind === 'date') return { paramText: ';VALUE=DATE', value: (at.day ?? wallOf(at.ms, tz).slice(0, 10)).replace(/-/g, '') };
  if (fmt.kind === 'utc') return { paramText: '', value: utcStamp(at.ms) };
  const w = wallOf(at.ms, fmt.kind === 'tz' ? fmt.tzid : tz).replace(/[-:]/g, '');
  return { paramText: fmt.kind === 'tz' ? `;TZID=${fmt.tzid}` : '', value: `${w}00` };
}
/** A stamp moved by `minutes` on the wall clock (whole days for dates). */
function shiftStamp(at: { ms: number; day?: string }, fmt: Fmt, minutes: number, tz?: string): { ms: number; day?: string } {
  if (at.day) {
    const day = addDaysTo(at.day, Math.round(minutes / 1440));
    return { ms: Date.parse(`${day}T00:00:00Z`), day };
  }
  return { ms: shiftInstant(at.ms, minutes, fmt.kind === 'tz' ? fmt.tzid : tz) };
}
/** "P1D", "PT1H30M", "P1W": milliseconds. */
function durationMs(v: string): number {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(v.trim());
  if (!m) return 0;
  return (m[1] === '-' ? -1 : 1) * ((+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * DAY_MS + (+(m[4] ?? 0) * 60 + +(m[5] ?? 0)) * MIN + +(m[6] ?? 0) * 1000);
}
const escapeText = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');

// ---------------------------------------------------------------- one .ics file (a CalDAV resource)
type Part = string | string[];
/** Unfolded lines; each VEVENT is one array (BEGIN … END), everything else stays a line. */
function splitIcs(ics: string): Part[] {
  const lines = ics.replace(/\r?\n[ \t]/g, '').split(/\r?\n/).filter((l) => l !== '');
  const out: Part[] = [];
  let cur: string[] | undefined;
  let depth = 0;
  for (const line of lines) {
    if (!cur) {
      if (/^BEGIN:VEVENT$/i.test(line)) {
        cur = [line];
        depth = 0;
      } else out.push(line);
      continue;
    }
    cur.push(line);
    if (/^BEGIN:/i.test(line)) depth++;
    else if (/^END:VEVENT$/i.test(line) && depth === 0) {
      out.push(cur);
      cur = undefined;
    } else if (/^END:/i.test(line)) depth--;
  }
  return out;
}
/** Lines folded at 75 octets (RFC 5545 3.1), CRLF. */
function joinIcs(parts: Part[]): string {
  const fold = (line: string): string => {
    const out: string[] = [];
    let cur = '';
    let bytes = 0;
    for (const ch of line) {
      const n = Buffer.byteLength(ch);
      if (bytes + n > (out.length ? 74 : 75)) {
        out.push(cur);
        cur = '';
        bytes = 0;
      }
      cur += ch;
      bytes += n;
    }
    out.push(cur);
    return out.join('\r\n ');
  };
  return `${parts.flat().map(fold).join('\r\n')}\r\n`;
}
/** The top-level lines of an event (not inside a VALARM), with their place. */
function topProps(ev: string[]): { i: number; p: Prop }[] {
  const out: { i: number; p: Prop }[] = [];
  let depth = 0;
  for (let i = 1; i < ev.length - 1; i++) {
    if (/^BEGIN:/i.test(ev[i])) depth++;
    else if (/^END:/i.test(ev[i])) depth--;
    else if (depth === 0) {
      const p = parseProp(ev[i]);
      if (p) out.push({ i, p });
    }
  }
  return out;
}
const getProp = (ev: string[], name: string): Prop | undefined => topProps(ev).find((x) => x.p.name === name)?.p;
function delProp(ev: string[], name: string): void {
  for (const { i } of topProps(ev).filter((x) => x.p.name === name).reverse()) ev.splice(i, 1);
}
function setProp(ev: string[], name: string, paramText: string, value: string): void {
  const line = `${name}${paramText}:${value}`;
  const at = topProps(ev).find((x) => x.p.name === name);
  if (at) {
    ev[at.i] = line;
    return;
  }
  addProp(ev, name, paramText, value);
}
/** Always a new line (EXDATE may be there more than once), before the first VALARM (or the END). */
function addProp(ev: string[], name: string, paramText: string, value: string): void {
  const nested = ev.findIndex((l, i) => i > 0 && /^BEGIN:/i.test(l));
  ev.splice(nested > 0 ? nested : ev.length - 1, 0, `${name}${paramText}:${value}`);
}
const putStamp = (ev: string[], name: string, at: { ms: number; day?: string }, fmt: Fmt, tz?: string) => {
  const s = writeStamp(at, fmt, tz);
  setProp(ev, name, s.paramText, s.value);
};
const bump = (ev: string[], now: Date) => {
  setProp(ev, 'SEQUENCE', '', String(Number(getProp(ev, 'SEQUENCE')?.value ?? 0) + 1));
  setProp(ev, 'DTSTAMP', '', utcStamp(now.getTime()));
};
function setWords(ev: string[], c: SeriesChange): void {
  if (c.title !== undefined && c.title.trim()) setProp(ev, 'SUMMARY', '', escapeText(c.title));
  if (c.location !== undefined) {
    if (c.location) setProp(ev, 'LOCATION', '', escapeText(c.location));
    else delProp(ev, 'LOCATION');
  }
  if (c.notes !== undefined) {
    if (c.notes) setProp(ev, 'DESCRIPTION', '', escapeText(c.notes));
    else delProp(ev, 'DESCRIPTION');
  }
}

/** The start, end and format of an event block (DTEND from DURATION when that is what it has). */
function timesOf(ev: string[], tz?: string): { fmt: Fmt; start: { ms: number; day?: string }; end: { ms: number; day?: string } } {
  const ds = getProp(ev, 'DTSTART');
  if (!ds) throw new SeriesError('The calendar sent an event without a start.');
  const fmt = fmtOf(ds);
  const start = readStamp(ds.value, fmt, tz);
  const de = getProp(ev, 'DTEND');
  const dur = getProp(ev, 'DURATION');
  let end: { ms: number; day?: string };
  if (de) end = readStamp(de.value, fmtOf(de), tz);
  else {
    const ms = start.ms + (dur ? durationMs(dur.value) : start.day ? DAY_MS : 0);
    end = start.day ? { ms, day: new Date(ms).toISOString().slice(0, 10) } : { ms };
  }
  return { fmt, start, end };
}
/** The occurrence key: its day (all day) or its instant. */
const keyOf = (at: { ms: number; day?: string }) => at.day ?? String(at.ms);

export interface IcsResult {
  /** The resource's new text, or null to delete it (every time was removed). */
  ics: string | null;
  /** "This and following" changed: the new series, as its own resource. */
  added?: { uid: string; ics: string };
}

/**
 * Changes (or removes, `change` null) one time of the event in a stored .ics (a CalDAV resource), this one,
 * this and following, or all of them. `rid` is the time's RECURRENCE-ID value as the server's expanded
 * answer gave it (UTC or a date); absent for an event that doesn't repeat. `tz` is the owner's zone (for
 * the walls in `change` and floating times).
 */
export function icsScoped(ics: string, rid: string | undefined, scope: RepeatScope, change: SeriesChange | null, tz: string, opts: { now?: Date; uid?: () => string } = {}): IcsResult {
  const now = opts.now ?? new Date();
  const parts = splitIcs(ics);
  const events = parts.filter((p): p is string[] => Array.isArray(p));
  const master = events.find((ev) => !getProp(ev, 'RECURRENCE-ID'));
  const rule = master ? getProp(master, 'RRULE')?.value : undefined;
  // Not a series (or a lone override): the event itself.
  if (!master || !rule || !rid) {
    const ev = master ?? events[0];
    if (!ev) throw new SeriesError('That event is not in the calendar any more.');
    if (!change) return { ics: null };
    const t = timesOf(ev, tz);
    applyTimes(ev, t, change, tz);
    setWords(ev, change);
    bump(ev, now);
    return { ics: joinIcs(parts) };
  }
  const mt = timesOf(master, tz);
  const ridFmt: Fmt = /^\d{8}$/.test(rid) ? { kind: 'date' } : /Z$/i.test(rid) ? { kind: 'utc' } : mt.fmt.kind === 'tz' ? mt.fmt : { kind: 'floating' };
  const occ0 = readStamp(rid, ridFmt, tz);
  const occ = mt.start.day && !occ0.day ? { ms: occ0.ms, day: wallOf(occ0.ms, tz).slice(0, 10) } : occ0;
  const ridKey = keyOf(occ);
  const overrideAt = (ev: string[]) => {
    const r = getProp(ev, 'RECURRENCE-ID');
    if (!r) return undefined;
    const at = readStamp(r.value, fmtOf(r), tz);
    return mt.start.day && !at.day ? { ms: at.ms, day: wallOf(at.ms, tz).slice(0, 10) } : at;
  };
  const override = events.find((ev) => {
    const at = overrideAt(ev);
    return at && keyOf(at) === ridKey;
  });
  const isFirst = ridKey === keyOf(mt.start);
  if (scope === 'following' && isFirst) scope = 'all';

  // The time as it is now (its override's, else the rule's with the series' length).
  const len = mt.end.ms - mt.start.ms;
  const cur = override ? timesOf(override, tz) : { fmt: mt.fmt, start: occ, end: occ.day ? { ms: occ.ms + len, day: new Date(occ.ms + len).toISOString().slice(0, 10) } : { ms: occ.ms + len } };
  const iso = (at: { ms: number; day?: string }) => at.day ?? new Date(at.ms).toISOString();

  if (scope === 'all') {
    if (!change) return { ics: null };
    const mv = moveOf({ start: iso(cur.start), end: iso(cur.end) }, change, tz);
    if (mv.allDay !== Boolean(mt.start.day)) throw new SeriesError('To change every time of a repeating event between all day and a set time, change it in its calendar app.');
    shiftSeries(master, events, mt, mv.delta, mv.length === Math.round((cur.end.ms - cur.start.ms) / MIN) ? undefined : mv.length, tz, overrideAt);
    setWords(master, change);
    bump(master, now);
    return { ics: joinIcs(parts) };
  }

  if (scope === 'one') {
    if (!change) {
      // EXDATE in the series' own format; its override (if any) goes.
      const s = writeStamp(occ, mt.fmt, tz);
      const ex = topProps(master).find((x) => x.p.name === 'EXDATE' && x.p.paramText === s.paramText);
      if (ex) master[ex.i] = `${ex.p.name}${ex.p.paramText}:${ex.p.value},${s.value}`;
      else addProp(master, 'EXDATE', s.paramText, s.value);
      if (override) parts.splice(parts.indexOf(override), 1);
      bump(master, now);
      return { ics: joinIcs(parts) };
    }
    let ev = override;
    if (!ev) {
      ev = master.filter((l, i) => {
        if (i === 0 || i === master.length - 1) return true;
        const p = parseProp(l);
        return !p || !['RRULE', 'RDATE', 'EXDATE', 'DTSTART', 'DTEND', 'DURATION', 'RECURRENCE-ID', 'DTSTAMP', 'SEQUENCE', 'EXRULE'].includes(p.name);
      });
      const r = writeStamp(occ, mt.fmt, tz);
      setProp(ev, 'RECURRENCE-ID', r.paramText, r.value);
      putStamp(ev, 'DTSTART', cur.start, mt.fmt, tz);
      putStamp(ev, 'DTEND', cur.end, mt.fmt, tz);
      parts.splice(parts.indexOf(master) + 1, 0, ev);
    }
    applyTimes(ev, timesOf(ev, tz), change, tz);
    setWords(ev, change);
    bump(ev, now);
    return { ics: joinIcs(parts) };
  }

  // This and following: the old series ends before this time; the later overrides and EXDATEs move to the new one.
  const later = (at: { ms: number; day?: string }) => (at.day ? at.day >= (occ.day ?? '') : at.ms >= occ.ms);
  const laterOverrides = events.filter((ev) => {
    const at = overrideAt(ev);
    return at && later(at);
  });
  const exLater: { paramText: string; values: string[] }[] = [];
  for (const { i, p } of topProps(master).filter((x) => x.p.name === 'EXDATE').reverse()) {
    const f = fmtOf(p);
    const keep: string[] = [];
    const move: string[] = [];
    for (const v of p.value.split(',')) (later(readStamp(v, f, tz)) ? move : keep).push(v);
    if (move.length) exLater.push({ paramText: p.paramText, values: move });
    if (keep.length) master[i] = `EXDATE${p.paramText}:${keep.join(',')}`;
    else master.splice(i, 1);
  }
  const before = hasCount(rule) ? timesBefore(mt.start.ms, rule, occ.ms, mt.start.day ? undefined : mt.fmt.kind === 'tz' ? mt.fmt.tzid : mt.fmt.kind === 'floating' ? tz : undefined) : 0;
  setProp(master, 'RRULE', '', ruleUntil(rule, untilBefore(occ)));
  for (const ev of laterOverrides) parts.splice(parts.indexOf(ev), 1);
  bump(master, now);
  if (!change) return { ics: joinIcs(parts) };

  // The new series: a copy of the old one from this time, with a new UID, then moved like "all".
  const uid = (opts.uid ?? (() => `${randomUUID()}@noetrel`))();
  const fresh = master.slice();
  setProp(fresh, 'UID', '', uid);
  setProp(fresh, 'RRULE', '', ruleAfter(rule, before));
  delProp(fresh, 'EXDATE');
  delProp(fresh, 'SEQUENCE');
  putStamp(fresh, 'DTSTART', occ, mt.fmt, tz);
  putStamp(fresh, 'DTEND', occ.day ? { ms: occ.ms + len, day: new Date(occ.ms + len).toISOString().slice(0, 10) } : { ms: occ.ms + len }, mt.fmt, tz);
  delProp(fresh, 'DURATION');
  for (const x of exLater) addProp(fresh, 'EXDATE', x.paramText, x.values.join(','));
  const moved = laterOverrides.map((ev) => {
    const c = ev.slice();
    setProp(c, 'UID', '', uid);
    return c;
  });
  const fresh0 = { fmt: mt.fmt, start: occ, end: timesOf(fresh, tz).end };
  const mv = moveOf({ start: iso(cur.start), end: iso(cur.end) }, change, tz);
  if (mv.allDay !== Boolean(mt.start.day)) throw new SeriesError('To change every time of a repeating event between all day and a set time, change it in its calendar app.');
  shiftSeries(fresh, [fresh, ...moved], fresh0, mv.delta, mv.length === Math.round((cur.end.ms - cur.start.ms) / MIN) ? undefined : mv.length, tz, overrideAt);
  setWords(fresh, change);
  setProp(fresh, 'DTSTAMP', '', utcStamp(now.getTime()));
  // Everything but the old events (VTIMEZONE and the calendar's own lines) goes with it.
  const shell = parts.filter((p) => !Array.isArray(p));
  const endAt = shell.findIndex((l) => /^END:VCALENDAR$/i.test(l as string));
  const newParts: Part[] = endAt < 0 ? [...shell, fresh, ...moved] : [...shell.slice(0, endAt), fresh, ...moved, ...shell.slice(endAt)];
  return { ics: joinIcs(parts), added: { uid, ics: joinIcs(newParts) } };
}

/** One event's own start and end from a change (a single event, or one time's override). */
function applyTimes(ev: string[], t: ReturnType<typeof timesOf>, change: SeriesChange, tz: string): void {
  if (!change.start && !change.end) return;
  const iso = (at: { ms: number; day?: string }) => at.day ?? new Date(at.ms).toISOString();
  const mv = moveOf({ start: iso(t.start), end: iso(t.end) }, change, tz);
  const fmt: Fmt = mv.allDay ? { kind: 'date' } : t.fmt.kind === 'date' ? { kind: 'tz', tzid: tz } : t.fmt;
  const at = (v: string) => (mv.allDay ? { ms: Date.parse(`${v}T00:00:00Z`), day: v } : { ms: instantOf(v, tz) });
  putStamp(ev, 'DTSTART', at(mv.start), fmt, tz);
  delProp(ev, 'DURATION');
  putStamp(ev, 'DTEND', at(mv.end), fmt, tz);
}

/**
 * Moves a whole series by `delta` wall minutes (whole days for all day): its start and end, the weekdays in
 * its rule, UNTIL, its EXDATEs and its overrides' RECURRENCE-IDs (so they still match their times; an
 * override keeps its own start). `length` (minutes) sets a new length.
 */
function shiftSeries(master: string[], events: string[][], mt: ReturnType<typeof timesOf>, delta: number, length: number | undefined, tz: string, overrideAt: (ev: string[]) => { ms: number; day?: string } | undefined): void {
  if (delta) {
    const start = shiftStamp(mt.start, mt.fmt, delta, tz);
    putStamp(master, 'DTSTART', start, mt.fmt, tz);
    if (length === undefined) {
      const end = mt.start.day ? { ms: mt.end.ms + (start.ms - mt.start.ms), day: new Date(mt.end.ms + (start.ms - mt.start.ms)).toISOString().slice(0, 10) } : { ms: start.ms + (mt.end.ms - mt.start.ms) };
      if (getProp(master, 'DTEND')) putStamp(master, 'DTEND', end, mt.fmt, tz);
    }
    const days = mt.start.day ? Math.round(delta / 1440) : Math.round((wallMinutes(wallOf(start.ms, tz).slice(0, 10)) - wallMinutes(wallOf(mt.start.ms, tz).slice(0, 10))) / 1440);
    const rule = getProp(master, 'RRULE');
    if (rule) {
      let r = shiftRule(rule.value, days);
      const until = ruleParts(r).find(([k]) => k === 'UNTIL')?.[1];
      if (until) {
        const f: Fmt = /^\d{8}$/.test(until) ? { kind: 'date' } : /Z$/i.test(until) ? { kind: 'utc' } : mt.fmt;
        r = ruleText(ruleParts(r).map(([k, v]) => (k === 'UNTIL' ? [k, writeStamp(shiftStamp(readStamp(v, f, tz), f, delta, tz), f, tz).value] : [k, v])));
      }
      setProp(master, 'RRULE', '', r);
    }
    for (const { i, p } of topProps(master).filter((x) => x.p.name === 'EXDATE')) {
      const f = fmtOf(p);
      master[i] = `EXDATE${p.paramText}:${p.value.split(',').map((v) => writeStamp(shiftStamp(readStamp(v, f, tz), f, delta, tz), f, tz).value).join(',')}`;
    }
    for (const ev of events) {
      if (ev === master) continue;
      const r = getProp(ev, 'RECURRENCE-ID');
      const at = overrideAt(ev);
      if (!r || !at) continue;
      const f = fmtOf(r);
      const s = writeStamp(shiftStamp(at, f, delta, tz), f, tz);
      setProp(ev, 'RECURRENCE-ID', s.paramText, s.value);
    }
  }
  if (length !== undefined) {
    const start = timesOf(master, tz).start;
    delProp(master, 'DURATION');
    putStamp(master, 'DTEND', start.day ? { ms: start.ms + length * MIN, day: new Date(start.ms + length * MIN).toISOString().slice(0, 10) } : { ms: start.ms + length * MIN }, mt.fmt, tz);
  }
}

// ---------------------------------------------------------------- Google
type GTime = { dateTime?: string; date?: string; timeZone?: string };
interface GEvent {
  id: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: GTime;
  end?: GTime;
  recurrence?: string[];
  recurringEventId?: string;
  originalStartTime?: GTime;
  attendees?: unknown[];
  colorId?: string;
  transparency?: string;
  visibility?: string;
  reminders?: unknown;
}
type GApi = (url: string, init?: { method?: string; body?: unknown; signal?: AbortSignal }) => Promise<unknown>;
const gIso = (t?: GTime): string => (t?.date ? t.date : t?.dateTime ? new Date(t.dateTime).toISOString() : '');
const gMs = (t?: GTime): number => (t?.date ? Date.parse(`${t.date}T00:00:00Z`) : Date.parse(t?.dateTime ?? ''));

/** A Google time moved by `delta` wall minutes, in its own zone (or the owner's). */
function gShift(t: GTime, delta: number, tz: string): GTime {
  if (t.date) return { date: addDaysTo(t.date, Math.round(delta / 1440)) };
  const zone = t.timeZone ?? tz;
  return { dateTime: `${wallFromMinutes(wallMinutes(wallOf(Date.parse(t.dateTime ?? ''), zone)) + delta)}:00`, timeZone: zone };
}
/** Google's recurrence lines moved by `delta` (RRULE weekdays and UNTIL, EXDATE values). */
function gRecurrence(lines: string[], delta: number, days: number, tz: string, keep: (line: string) => boolean = () => true): string[] {
  return lines.filter(keep).map((line) => {
    if (/^RRULE:/i.test(line)) {
      let r = shiftRule(line, days);
      const until = ruleParts(r).find(([k]) => k === 'UNTIL')?.[1];
      if (until && delta) {
        const f: Fmt = /^\d{8}$/.test(until) ? { kind: 'date' } : { kind: 'utc' };
        r = ruleText(ruleParts(r).map(([k, v]) => (k === 'UNTIL' ? [k, writeStamp(shiftStamp(readStamp(v, f, tz), f, delta, tz), f, tz).value] : [k, v])));
      }
      return `RRULE:${r}`;
    }
    if (/^EXDATE/i.test(line) && delta) {
      const p = parseProp(line);
      if (!p) return line;
      const f = fmtOf(p);
      return `EXDATE${p.paramText}:${p.value.split(',').map((v) => writeStamp(shiftStamp(readStamp(v, f, tz), f, delta, tz), f, tz).value).join(',')}`;
    }
    return line;
  });
}
const gWords = (c: SeriesChange): Record<string, unknown> => ({
  ...(c.title?.trim() ? { summary: c.title } : {}),
  ...(c.location !== undefined ? { location: c.location } : {}),
  ...(c.notes !== undefined ? { description: c.notes } : {}),
});

/**
 * Google: "this and following" or "all" for a time of a repeating event (`id` is its instance). Returns
 * undefined when the event doesn't repeat (the caller changes it as before), 'removed', or the event that
 * now holds the change (the series, or the new series).
 */
export async function googleScoped(api: GApi, base: string, id: string, scope: Exclude<RepeatScope, 'one'>, change: SeriesChange | null, tz: string, signal?: AbortSignal): Promise<GEvent | 'removed' | undefined> {
  const inst = (await api(`${base}/${encodeURIComponent(id)}`, { signal })) as GEvent;
  if (!inst?.recurringEventId && !inst?.recurrence?.length) return undefined;
  const masterId = inst.recurringEventId ?? inst.id;
  const master = inst.recurringEventId ? ((await api(`${base}/${encodeURIComponent(masterId)}`, { signal })) as GEvent) : inst;
  const rules = master.recurrence ?? [];
  const rrule = rules.find((l) => /^RRULE:/i.test(l));
  const orig = inst.recurringEventId ? (inst.originalStartTime ?? inst.start) : master.start;
  const isFirst = gMs(orig) === gMs(master.start);
  const sc = scope === 'following' && (isFirst || !rrule) ? 'all' : scope;
  const url = `${base}/${encodeURIComponent(masterId)}`;
  const occ = { ms: gMs(orig), ...(orig?.date ? { day: orig.date } : {}) };
  const ending = () => [`RRULE:${ruleUntil(rrule!, untilBefore(occ))}`, ...rules.filter((l) => !/^RRULE:/i.test(l) && !(/^EXDATE/i.test(l) && laterEx(l)))];
  const laterEx = (l: string) => {
    const p = parseProp(l);
    return Boolean(p && p.value.split(',').some((v) => readStamp(v, fmtOf(p), tz).ms >= occ.ms));
  };
  if (!change) {
    if (sc === 'all') {
      await api(url, { method: 'DELETE', signal });
      return 'removed';
    }
    await api(url, { method: 'PATCH', body: { recurrence: ending() }, signal });
    return 'removed';
  }
  const mv = moveOf({ start: gIso(inst.start), ...(inst.end ? { end: gIso(inst.end) } : {}) }, change, tz);
  if (mv.allDay !== Boolean(master.start?.date)) throw new SeriesError('To change every time of a repeating event between all day and a set time, change it in Google Calendar.');
  const curLen = Math.round((gMs(inst.end) - gMs(inst.start)) / MIN);
  const newLen = mv.length === curLen ? undefined : mv.length;
  const timesFrom = (start: GTime, end: GTime | undefined) => {
    const s = gShift(start, mv.delta, tz);
    const e = newLen === undefined && end ? gShift(end, mv.delta, tz) : s.date ? { date: addDaysTo(s.date, Math.round((newLen ?? 1440) / 1440)) } : { dateTime: `${wallFromMinutes(wallMinutes(s.dateTime!) + (newLen ?? curLen))}:00`, timeZone: s.timeZone };
    const days = s.date ? Math.round(mv.delta / 1440) : Math.round((wallMinutes(s.dateTime!.slice(0, 10)) - wallMinutes(wallOf(gMs(start), s.timeZone).slice(0, 10))) / 1440);
    return { start: s, end: e, days };
  };
  if (sc === 'all') {
    const t = mv.delta || newLen !== undefined ? timesFrom(master.start!, master.end) : undefined;
    const body = { ...gWords(change), ...(t ? { start: t.start, end: t.end, ...(rules.length ? { recurrence: gRecurrence(rules, mv.delta, t.days, tz) } : {}) } : {}) };
    return (await api(url, { method: 'PATCH', body, signal })) as GEvent;
  }
  // Following: the old series ends; a new one starts at this time (moved), with the later EXDATEs.
  const before = hasCount(rrule!) ? timesBefore(gMs(master.start), rrule!.replace(/^RRULE:/i, ''), occ.ms, master.start?.dateTime ? (master.start.timeZone ?? tz) : undefined) : 0;
  await api(url, { method: 'PATCH', body: { recurrence: ending() }, signal });
  const len = gMs(master.end) - gMs(master.start);
  const origStart: GTime = orig?.date ? { date: orig.date } : { dateTime: `${wallOf(occ.ms, master.start?.timeZone ?? tz)}:00`, timeZone: master.start?.timeZone ?? tz };
  const origEnd: GTime = orig?.date ? { date: new Date(occ.ms + len).toISOString().slice(0, 10) } : { dateTime: `${wallOf(occ.ms + len, master.start?.timeZone ?? tz)}:00`, timeZone: master.start?.timeZone ?? tz };
  const t = timesFrom(origStart, origEnd);
  const rec = gRecurrence([`RRULE:${ruleAfter(rrule!, before)}`, ...rules.filter((l) => /^EXDATE/i.test(l) && laterEx(l))], mv.delta, t.days, tz);
  const copy: Record<string, unknown> = {};
  for (const k of ['summary', 'description', 'location', 'colorId', 'transparency', 'visibility', 'reminders', 'attendees'] as const) if (master[k] !== undefined) copy[k] = master[k];
  return (await api(base, { method: 'POST', body: { ...copy, ...gWords(change), start: t.start, end: t.end, recurrence: rec }, signal })) as GEvent;
}

// ---------------------------------------------------------------- Outlook (Microsoft Graph)
interface MsTime {
  dateTime?: string;
  timeZone?: string;
}
interface MsRecurrence {
  pattern: { type: string; interval?: number; daysOfWeek?: string[]; dayOfMonth?: number; month?: number; index?: string; firstDayOfWeek?: string };
  range: { type: string; startDate: string; endDate?: string; numberOfOccurrences?: number; recurrenceTimeZone?: string };
}
interface MsEvent {
  id: string;
  subject?: string;
  type?: string;
  seriesMasterId?: string;
  originalStart?: string;
  start?: MsTime;
  end?: MsTime;
  isAllDay?: boolean;
  recurrence?: MsRecurrence | null;
  body?: { contentType?: string; content?: string };
  location?: { displayName?: string };
  categories?: string[];
  showAs?: string;
  sensitivity?: string;
  isReminderOn?: boolean;
  reminderMinutesBeforeStart?: number;
  attendees?: unknown[];
}
type MsCall = (path: string, init?: { method?: string; body?: unknown; signal?: AbortSignal; headers?: Record<string, string> }) => Promise<unknown>;
const MS_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** Graph's times are asked for in UTC ("2026-12-08T15:00:00.0000000"). */
const msMs = (t?: MsTime): number => Date.parse(`${(t?.dateTime ?? '').replace(/\.\d+$/, '').replace(/Z$/i, '')}Z`);
/** The pattern after a move by whole days (weekdays, day of the month). */
export function msPattern(p: MsRecurrence['pattern'], days: number): MsRecurrence['pattern'] {
  if (!days) return p;
  const out = { ...p };
  if (p.daysOfWeek?.length) out.daysOfWeek = p.daysOfWeek.map((d) => MS_DAYS[(((MS_DAYS.indexOf(d.toLowerCase()) + days) % 7) + 7) % 7] ?? d);
  if (p.dayOfMonth) out.dayOfMonth = Math.min(31, Math.max(1, p.dayOfMonth + days));
  return out;
}

/**
 * Outlook: "this and following" or "all" for a time of a repeating event (`id` is its occurrence). Returns
 * undefined when it doesn't repeat (the caller changes it as before), 'removed', or the changed event.
 */
export async function graphScoped(call: MsCall, id: string, scope: Exclude<RepeatScope, 'one'>, change: SeriesChange | null, tz: string, signal?: AbortSignal): Promise<MsEvent | 'removed' | undefined> {
  const utc = { prefer: 'outlook.timezone="UTC"' };
  const occ = (await call(`/me/events/${encodeURIComponent(id)}?$select=id,subject,type,seriesMasterId,originalStart,start,end,isAllDay`, { signal, headers: utc })) as MsEvent;
  if (!occ?.seriesMasterId || !['occurrence', 'exception'].includes(String(occ.type))) return undefined;
  const mid = occ.seriesMasterId;
  const master = (await call(`/me/events/${encodeURIComponent(mid)}?$select=id,subject,start,end,isAllDay,recurrence,body,location,categories,showAs,sensitivity,isReminderOn,reminderMinutesBeforeStart`, { signal, headers: utc })) as MsEvent;
  const rec = master.recurrence;
  const allDay = Boolean(master.isAllDay);
  const origMs = occ.originalStart ? Date.parse(occ.originalStart) : msMs(occ.start);
  const day = (ms: number) => (allDay ? new Date(ms).toISOString().slice(0, 10) : wallOf(ms, tz).slice(0, 10));
  const isFirst = day(origMs) === day(msMs(master.start)) && (allDay || Math.abs(origMs - msMs(master.start)) < MIN);
  const sc = scope === 'following' && (isFirst || !rec) ? 'all' : scope;
  const url = `/me/events/${encodeURIComponent(mid)}`;
  const ending = (): MsRecurrence => {
    const { numberOfOccurrences: _n, ...range } = rec!.range;
    return { pattern: rec!.pattern, range: { ...range, type: 'endDate', endDate: addDaysTo(day(origMs), -1) } };
  };
  if (!change) {
    if (sc === 'all') await call(url, { method: 'DELETE', signal });
    else await call(url, { method: 'PATCH', body: { recurrence: ending() }, signal });
    return 'removed';
  }
  const iso = (t?: MsTime) => (allDay ? new Date(msMs(t)).toISOString().slice(0, 10) : new Date(msMs(t)).toISOString());
  const mv = moveOf({ start: iso(occ.start), end: iso(occ.end) }, change, tz);
  if (mv.allDay !== allDay) throw new SeriesError('To change every time of a repeating event between all day and a set time, change it in Outlook.');
  const curLen = Math.round((msMs(occ.end) - msMs(occ.start)) / MIN);
  const length = mv.length === curLen ? Math.round((msMs(master.end) - msMs(master.start)) / MIN) : mv.length;
  const words = { ...(change.title?.trim() ? { subject: change.title } : {}), ...(change.location !== undefined ? { location: { displayName: change.location } } : {}), ...(change.notes !== undefined ? { body: { contentType: 'Text', content: change.notes } } : {}) };
  /** Start and end (owner's zone, or midnight days for all day) from a first time moved by the change. */
  const times = (fromMs: number) => {
    if (allDay) {
      const s = addDaysTo(new Date(fromMs).toISOString().slice(0, 10), Math.round(mv.delta / 1440));
      return { start: { dateTime: `${s}T00:00:00`, timeZone: tz }, end: { dateTime: `${addDaysTo(s, Math.max(1, Math.round(length / 1440)))}T00:00:00`, timeZone: tz }, day: s, days: Math.round(mv.delta / 1440) };
    }
    const w0 = wallOf(fromMs, tz);
    const s = wallFromMinutes(wallMinutes(w0) + mv.delta);
    return { start: { dateTime: `${s}:00`, timeZone: tz }, end: { dateTime: `${wallFromMinutes(wallMinutes(s) + length)}:00`, timeZone: tz }, day: s.slice(0, 10), days: Math.round((wallMinutes(s.slice(0, 10)) - wallMinutes(w0.slice(0, 10))) / 1440) };
  };
  if (sc === 'all') {
    const moved = mv.delta !== 0 || mv.length !== curLen;
    const t = moved ? times(msMs(master.start)) : undefined;
    const body = { ...words, ...(t ? { start: t.start, end: t.end, ...(rec ? { recurrence: { pattern: msPattern(rec.pattern, t.days), range: { ...rec.range, startDate: t.day } } } : {}) } : {}) };
    return (await call(url, { method: 'PATCH', body, signal })) as MsEvent;
  }
  // Following: count what the old series had (a numbered range), end it, start a new one.
  let remaining = 0;
  if (rec!.range.type === 'numbered' && rec!.range.numberOfOccurrences) {
    const q = new URLSearchParams({ startDateTime: new Date(msMs(master.start)).toISOString(), endDateTime: new Date(origMs).toISOString(), $select: 'id', $top: '999' });
    const had = ((await call(`${url}/instances?${q}`, { signal })) as { value?: unknown[] }).value?.length ?? 0;
    remaining = Math.max(1, rec!.range.numberOfOccurrences - had);
  }
  await call(url, { method: 'PATCH', body: { recurrence: ending() }, signal });
  const t = times(origMs);
  const range = { ...rec!.range, startDate: t.day, ...(remaining ? { numberOfOccurrences: remaining } : {}) };
  const copy: Record<string, unknown> = { subject: master.subject, isAllDay: allDay };
  for (const k of ['body', 'location', 'categories', 'showAs', 'sensitivity', 'isReminderOn', 'reminderMinutesBeforeStart'] as const) if (master[k] !== undefined) copy[k] = master[k];
  return (await call('/me/events', { method: 'POST', body: { ...copy, ...words, start: t.start, end: t.end, recurrence: { pattern: msPattern(rec!.pattern, t.days), range } }, signal })) as MsEvent;
}
