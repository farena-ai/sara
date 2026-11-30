// HANDSFREE 3a (docs/CALENDAR_LINKS.md): "Add a calendar by link". The easiest calendar: the private
// iCal address a calendar app publishes (Google Calendar → Settings → your calendar → Integrate calendar
// → "Secret address in iCal format"; Outlook → Settings → Shared calendars → Publish a calendar → ICS;
// iCloud → Calendar → share → Public Calendar). Read only. The address is a secret (anyone with it can
// read the calendar), so it lives in the vault; only its name and when it was last read are in a plain
// file (vault strings are redacted everywhere). Read again when older than 15 minutes (on demand and on
// the reminder tick); recurring events (RRULE daily/weekly/monthly/yearly, COUNT/UNTIL/INTERVAL/BYDAY,
// EXDATE) are expanded here, since a published calendar isn't a CalDAV server that expands them.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { en } from './i18n.ts';
import { eventsFromIcs, icsTime, parseIcs } from './mail/caldav.ts';
import type { CalSource } from './mail/calendars.ts';
import type { CalendarEventOut } from './mail/types.ts';
import { publicGet } from './net-guard.ts';
import { zonedParts, zonedToUtc } from './planner.ts';

export const CAL_LINK = { max: 10, refreshMs: 15 * 60_000, maxBytes: 5_000_000, maxEvents: 5000 } as const;
export const CAL_LINK_LINES = [en('Give the calendar a name.'), en('That is not a calendar link. Copy the address that ends in .ics (or starts with webcal://).'), en('You have the most calendar links this keeps.'), en('That calendar link didn’t answer like a calendar.'), en('Calendar link not found.')];

export interface CalLinkInfo {
  id: string;
  name: string;
  /** The host only (\"calendar.google.com\"), for the list: never the secret path. */
  host: string;
  addedAt: string;
  lastRead?: string;
  events?: number;
  problem?: string;
}

export class CalLinkError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface Vaultish {
  get(name: string): string | undefined;
  set(name: string, value: string): void;
  delete(name: string): void;
}

/** webcal:// → https://; only http(s) addresses (the read itself refuses non-public hosts: publicGet, U5.33). */
export function linkUrl(raw: string): URL {
  const s = String(raw ?? '').trim().replace(/^webcals?:\/\//i, 'https://');
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new CalLinkError(400, 'That is not a calendar link. Copy the address that ends in .ics (or starts with webcal://).');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new CalLinkError(400, 'That is not a calendar link. Copy the address that ends in .ics (or starts with webcal://).');
  if (u.username || u.password) throw new CalLinkError(400, 'That is not a calendar link. Copy the address that ends in .ics (or starts with webcal://).');
  return u;
}

// ---------------------------------------------------------------- recurring events
const DAY = 86_400_000;
const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
function icsDate(v: string): Date | undefined {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/.exec(v.trim());
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0))) : undefined;
}
/** Is this a zone name the runtime knows (an IANA name; Outlook's Windows names are not)? */
export function knownZone(tz: string | undefined): tz is string {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
/** An instant's wall clock in the zone, as a Date whose UTC fields are that wall clock. */
function wallOf(at: Date, tz: string): Date {
  const p = zonedParts(at, tz);
  return new Date(Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) + (at.getTime() % 60_000));
}
/** The other way: a wall clock (UTC fields) in the zone as the instant. */
function wallToInstant(w: Date, tz: string): Date {
  return new Date(zonedToUtc(w.getUTCFullYear(), w.getUTCMonth() + 1, w.getUTCDate(), w.getUTCHours(), w.getUTCMinutes(), tz).getTime() + (w.getTime() % 60_000));
}

/**
 * The starts of one recurring event inside [from, to): the first start (as eventsFromIcs read it) moved by
 * the rule in whole days or months. T163: with `tz` (the event's zone) the steps are taken on the wall clock
 * there, so 09:00 stays 09:00 across a clock change; without it, in UTC (all-day events, UTC-only files).
 */
export function expandRule(first: Date, rule: string, from: Date, to: Date, exdates: Set<number> = new Set(), cap = 400, tz?: string): Date[] {
  const r: Record<string, string> = {};
  for (const part of rule.split(';')) {
    const [k, v] = part.split('=');
    if (k && v) r[k.toUpperCase()] = v.toUpperCase();
  }
  const freq = r.FREQ;
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return first >= from && first < to ? [first] : [];
  const zone = knownZone(tz) ? tz : undefined;
  const real = (w: Date) => (zone ? wallToInstant(w, zone) : w);
  // Steps are taken from the wall-clock start (in UTC without a zone); `take` turns each into the instant.
  const realFirst = first;
  first = zone ? wallOf(first, zone) : first;
  const fromW = zone ? wallOf(from, zone) : from;
  const interval = Math.max(1, Math.min(1000, Number(r.INTERVAL) || 1));
  const count = r.COUNT ? Math.max(1, Math.min(5000, Number(r.COUNT))) : Infinity;
  // UNTIL in UTC (Z) is an instant; a local one (floating) or a date is on the zone's wall clock.
  const u = r.UNTIL ? icsDate(r.UNTIL) : undefined;
  const until = !u ? undefined : r.UNTIL.endsWith('Z') || !zone ? (/^\d{8}$/.test(r.UNTIL) ? new Date(u.getTime() + DAY - 1000) : u) : real(/^\d{8}$/.test(r.UNTIL) ? new Date(u.getTime() + DAY - 1000) : u);
  const byDay = freq === 'WEEKLY' && r.BYDAY ? r.BYDAY.split(',').map((d) => WD.indexOf(d.replace(/^[+-]?\d+/, ''))).filter((d) => d >= 0) : [];
  const out: Date[] = [];
  let n = 0;
  const take = (w: Date): boolean => {
    const d = w.getTime() === first.getTime() ? realFirst : real(w);
    if (until && d > until) return false;
    if (n >= count) return false;
    n++;
    if (d >= from && d < to && !exdates.has(d.getTime())) out.push(d);
    return d < to && out.length < cap;
  };
  if (freq === 'DAILY' || (freq === 'WEEKLY' && !byDay.length)) {
    const step = (freq === 'DAILY' ? 1 : 7) * interval * DAY;
    // Skip ahead without counting when there is no COUNT (COUNT needs every occurrence counted).
    let k = count === Infinity && fromW > first ? Math.max(0, Math.floor((fromW.getTime() - first.getTime()) / step) - 1) : 0;
    n = k;
    for (; k < 100_000; k++) if (!take(new Date(first.getTime() + k * step))) break;
    return out;
  }
  if (freq === 'WEEKLY') {
    const weekStart = new Date(first.getTime() - first.getUTCDay() * DAY);
    let w = count === Infinity && fromW > first ? Math.max(0, Math.floor((fromW.getTime() - weekStart.getTime()) / (7 * interval * DAY)) - 1) : 0;
    for (; w < 20_000; w++) {
      const base = weekStart.getTime() + w * 7 * interval * DAY;
      let go = true;
      for (const d of [...byDay].sort((a, b) => a - b)) {
        const at = new Date(base + d * DAY + (first.getTime() - weekStart.getTime()) % DAY);
        if (at < first) continue;
        if (!take(at)) {
          go = false;
          break;
        }
      }
      if (!go) break;
    }
    return out;
  }
  // T163: monthly by day of the month (BYMONTHDAY=-1 is the last day), picked from with BYSETPOS.
  const byMonthDay = freq === 'MONTHLY' && r.BYMONTHDAY ? r.BYMONTHDAY.split(',').map(Number).filter((n) => Number.isInteger(n) && n !== 0 && Math.abs(n) <= 31) : [];
  if (byMonthDay.length) {
    const setPos = r.BYSETPOS ? r.BYSETPOS.split(',').map(Number).filter((n) => Number.isInteger(n) && n !== 0) : [];
    const clock = first.getTime() - Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), first.getUTCDate());
    for (let k = 0; k < 5000; k++) {
      const y = first.getUTCFullYear();
      const m = first.getUTCMonth() + k * interval;
      const len = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      let days = [...new Set(byMonthDay.map((n) => (n > 0 ? n : len + n + 1)).filter((d) => d >= 1 && d <= len))].sort((a, b) => a - b);
      if (setPos.length) days = [...new Set(setPos.map((p) => days[p > 0 ? p - 1 : days.length + p]).filter((d): d is number => d !== undefined))].sort((a, b) => a - b);
      let go = true;
      for (const d of days) {
        const at = new Date(Date.UTC(y, m, d) + clock);
        if (at < first) continue;
        if (!take(at)) {
          go = false;
          break;
        }
      }
      if (!go) break;
    }
    return out;
  }
  for (let k = 0; k < 5000; k++) {
    const d = new Date(first);
    if (freq === 'MONTHLY') d.setUTCMonth(first.getUTCMonth() + k * interval);
    else d.setUTCFullYear(first.getUTCFullYear() + k * interval);
    if (d.getUTCDate() !== first.getUTCDate()) continue; // Jan 31 → no Feb 31
    if (!take(d)) break;
  }
  return out;
}

/**
 * Events of one published calendar inside [from, to), recurring ones expanded, moved occurrences replaced.
 * T163: a timed series steps on its own zone's wall clock: its DTSTART's TZID, else the calendar's
 * X-WR-TIMEZONE, else `tz` (the owner's zone); a floating time (no zone, no Z) is in the calendar's zone
 * or the owner's. UTC times step in UTC.
 */
export function linkEvents(ics: string, id: string, from: Date, to: Date, max = 500, tz?: string): CalendarEventOut[] {
  const parsed = parseIcs(ics);
  const base = eventsFromIcs(ics, id);
  const xwr = /^X-WR-TIMEZONE:(.+)$/m.exec(ics.replace(/\r?\n[ \t]/g, ''))?.[1]?.trim();
  const calZone = knownZone(xwr) ? xwr : knownZone(tz) ? tz : undefined;
  const floating = (p: { params: Record<string, string>; value: string }, v = p.value) => !knownZone(p.params.TZID) && p.params.VALUE !== 'DATE' && /^\d{8}T\d{6}$/.test(v.trim());
  /** A floating time was read as UTC: on the calendar's (or owner's) wall clock instead. */
  const local = (ms: number) => (calZone ? wallToInstant(new Date(ms), calZone).getTime() : ms);
  const out: CalendarEventOut[] = [];
  // RECURRENCE-ID overrides (a moved, changed or cancelled occurrence) replace the rule's one at that time.
  // T150: read with their TZID like DTSTART (a local-time RECURRENCE-ID used to miss, so the time showed
  // twice), and matched within an hour (the rule is expanded in whole days, so a time after a clock change
  // is an hour off; no rule here repeats more often than daily).
  const overridden = new Map<string, number[]>();
  const instant = (p: { params: Record<string, string>; value: string }): number | undefined => {
    const t = icsTime(p);
    if (!t) return undefined;
    const ms = Date.parse(t.allDay ? `${t.at}T00:00:00.000Z` : t.at);
    return floating(p) ? local(ms) : ms;
  };
  for (const ev of parsed) {
    const uid = ev.props.find((p) => p.name === 'UID')?.value ?? '';
    const rid = ev.props.find((p) => p.name === 'RECURRENCE-ID');
    const at = rid ? instant(rid) : undefined;
    if (at !== undefined) overridden.set(uid, [...(overridden.get(uid) ?? []), at]);
  }
  const near = (list: number[] | undefined, at: Date) => Boolean(list?.some((x) => Math.abs(x - at.getTime()) <= 3_600_000));
  // eventsFromIcs skips cancelled ones and ones without a start: the same filter keeps the lists in step.
  const usable = parsed.filter((ev) => !/^CANCELLED$/i.test(ev.props.find((p) => p.name === 'STATUS')?.value ?? '') && ev.props.some((p) => p.name === 'DTSTART'));
  usable.forEach((ev, i) => {
    const e = base[i];
    if (!e) return;
    const uid = ev.props.find((p) => p.name === 'UID')?.value ?? `${i}`;
    const rule = ev.props.find((p) => p.name === 'RRULE')?.value;
    const isOverride = ev.props.some((p) => p.name === 'RECURRENCE-ID');
    const dt = ev.props.find((p) => p.name === 'DTSTART')!;
    const float = !e.allDay && floating(dt);
    const start = new Date(e.allDay ? `${e.start}T00:00:00.000Z` : float ? local(Date.parse(e.start)) : e.start);
    const endProp = ev.props.find((p) => p.name === 'DTEND');
    const endMs = e.end ? (e.allDay ? Date.parse(`${e.end}T00:00:00.000Z`) : endProp && floating(endProp) ? local(Date.parse(e.end)) : Date.parse(e.end)) : undefined;
    const len = endMs !== undefined ? endMs - start.getTime() : 0;
    // The zone the series steps in (none: all day, or a UTC start).
    const stepZone = e.allDay || /Z$/i.test(dt.value.trim()) ? undefined : knownZone(dt.params.TZID) ? dt.params.TZID : calZone;
    const emit = (at: Date) => {
      const s = e.allDay ? at.toISOString().slice(0, 10) : at.toISOString();
      const end = len > 0 ? (e.allDay ? new Date(at.getTime() + len).toISOString().slice(0, 10) : new Date(at.getTime() + len).toISOString()) : undefined;
      out.push({ ...e, id: `${id}#${uid}#${at.getTime()}`, start: s, ...(end ? { end } : {}) });
    };
    if (!rule || isOverride) {
      const endAt = start.getTime() + Math.max(len, 1);
      if (endAt > from.getTime() && start < to) emit(start);
      return;
    }
    // EXDATEs read with their TZID too (T150), matched like the overrides.
    const ex: number[] = [];
    for (const p of ev.props.filter((x) => x.name === 'EXDATE')) for (const v of p.value.split(',')) {
      const at = instant({ params: p.params, value: v.trim() });
      if (at !== undefined) ex.push(at);
    }
    for (const at of expandRule(start, rule, new Date(from.getTime() - Math.max(len, 0)), to, new Set(), 400, stepZone)) {
      if (near(overridden.get(uid), at) || near(ex, at)) continue;
      emit(at);
    }
  });
  const key = (e: CalendarEventOut) => (e.allDay ? `${e.start}T00:00:00.000Z` : e.start);
  return out.sort((a, b) => key(a).localeCompare(key(b))).slice(0, max);
}

// ---------------------------------------------------------------- the store
export class CalendarLinks {
  readonly #cache = new Map<string, { at: number; text: string }>();
  readonly #inflight = new Map<string, Promise<string>>();
  now = (): number => Date.now();
  /** Tests only: replaces the request (the app connects to the checked address itself, T138). */
  fetch: ((url: string, init: RequestInit) => Promise<Response>) | undefined = undefined;
  /** U5.33: how a host name is resolved before the public-address check (tests replace it). */
  lookup: ((host: string) => Promise<string[]>) | undefined = undefined;

  readonly vault: Vaultish;
  readonly file: string;
  constructor(vault: Vaultish, file: string) {
    this.vault = vault;
    this.file = file;
  }

  list(): CalLinkInfo[] {
    if (!existsSync(this.file)) return [];
    try {
      const v = JSON.parse(readFileSync(this.file, 'utf8')) as { links?: CalLinkInfo[] };
      return Array.isArray(v.links) ? v.links.filter((l) => l && typeof l.id === 'string' && typeof l.name === 'string') : [];
    } catch {
      return [];
    }
  }
  #save(links: CalLinkInfo[]): void {
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ links }, null, 1));
    renameSync(tmp, this.file);
  }
  #patch(id: string, p: Partial<CalLinkInfo>): void {
    const links = this.list();
    const i = links.findIndex((l) => l.id === id);
    if (i < 0) return;
    links[i] = { ...links[i], ...p };
    if (p.problem === undefined && 'problem' in p) delete links[i].problem;
    this.#save(links);
  }

  /** Reads the link once (it must answer like a calendar) and keeps it. */
  async add(name: string, raw: string, signal?: AbortSignal): Promise<CalLinkInfo> {
    const label = String(name ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60);
    if (!label) throw new CalLinkError(400, 'Give the calendar a name.');
    const u = linkUrl(raw);
    const links = this.list();
    if (links.length >= CAL_LINK.max) throw new CalLinkError(400, 'You have the most calendar links this keeps.');
    const text = await this.#read(u.toString(), signal);
    const id = `cl_${randomUUID().slice(0, 8)}`;
    this.vault.set(`calendar-link:${id}`, u.toString());
    this.#cache.set(id, { at: this.now(), text });
    const info: CalLinkInfo = { id, name: label, host: u.hostname.toLowerCase(), addedAt: new Date(this.now()).toISOString(), lastRead: new Date(this.now()).toISOString(), events: parseIcs(text).length };
    this.#save([...links, info]);
    return info;
  }

  remove(id: string): boolean {
    const links = this.list();
    if (!links.some((l) => l.id === id)) return false;
    this.vault.delete(`calendar-link:${id}`);
    this.#cache.delete(id);
    this.#save(links.filter((l) => l.id !== id));
    return true;
  }

  async #read(url: string, signal?: AbortSignal): Promise<string> {
    // U5.33: public addresses only (every redirect hop checked), at most CAL_LINK.maxBytes read.
    let text: string;
    try {
      text = (await publicGet(url, { accept: 'text/calendar, text/plain;q=0.5', allowHttp: true, maxBytes: CAL_LINK.maxBytes, cut: true, ...(this.fetch ? { fetch: this.fetch } : {}), ...(this.lookup ? { lookup: this.lookup } : {}), ...(signal ? { signal } : {}) })).text;
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === 'private' || code === 'private-name' || code === 'https' || code === 'userinfo' || code === 'invalid') throw new CalLinkError(400, 'Sara only reads calendar links at public addresses (not this computer, the home network or Tailscale).');
      throw new CalLinkError(502, 'That calendar link didn’t answer like a calendar.');
    }
    if (!/BEGIN:VCALENDAR/i.test(text)) throw new CalLinkError(502, 'That calendar link didn’t answer like a calendar.');
    return text;
  }

  /** The calendar's text, read again when older than 15 minutes (a failed read keeps the last good copy). */
  async text(id: string, signal?: AbortSignal, force = false): Promise<string | undefined> {
    const have = this.#cache.get(id);
    if (have && !force && this.now() - have.at < CAL_LINK.refreshMs) return have.text;
    const url = this.vault.get(`calendar-link:${id}`);
    if (!url) return have?.text;
    let p = this.#inflight.get(id);
    if (!p) {
      p = this.#read(url, signal);
      this.#inflight.set(id, p);
    }
    try {
      const text = await p;
      this.#cache.set(id, { at: this.now(), text });
      this.#patch(id, { lastRead: new Date(this.now()).toISOString(), events: parseIcs(text).length, problem: undefined });
      return text;
    } catch (err) {
      this.#patch(id, { problem: (err as Error).message });
      if (have) return have.text;
      throw err;
    } finally {
      this.#inflight.delete(id);
    }
  }

  /** The reminder tick: links not read in 15 minutes are read again in the background. */
  tick(): void {
    for (const l of this.list()) {
      const have = this.#cache.get(l.id);
      if (have && this.now() - have.at < CAL_LINK.refreshMs) continue;
      void this.text(l.id).catch(() => {});
    }
  }

  /** One read-only calendar source per link, labeled by its name (src/mail/calendars.ts). */
  sources(tz?: string): CalSource[] {
    return this.list().map((l) => ({
      id: l.id,
      address: l.name,
      kind: 'link' as never,
      events: async (from: Date, to: Date, max: number, signal: AbortSignal, query?: string) => {
        const text = await this.text(l.id, signal);
        if (!text) return [];
        const all = linkEvents(text, l.id, from, to, query ? CAL_LINK.maxEvents : max, tz);
        const q = query?.toLowerCase();
        return (q ? all.filter((e) => `${e.title} ${e.location ?? ''}`.toLowerCase().includes(q)) : all).slice(0, max);
      },
    }));
  }
}
