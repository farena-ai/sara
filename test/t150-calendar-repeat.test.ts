// T150: one time of a repeating calendar event: "only this one", "this and later ones" or "all of them",
// kept the iCalendar way (an override with RECURRENCE-ID, an EXDATE, UNTIL plus a new series), for CalDAV
// (the stored .ics changed and read back by the same reader as a calendar link), Google (instance, series,
// split) and Outlook (occurrence, master, split), through the tools she uses in chat and the calendar view's
// route; and the holidays of regions (US states, Canadian provinces, Australian states, German Länder,
// Alsace-Moselle) with fixed dates. Fakes only, no network.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { icsScoped, moveOf, ruleAfter, ruleUntil, scopeOf, shiftRule } from '../src/calendar-repeat.ts';
import { linkEvents } from '../src/calendar-links.ts';
import { CalDav } from '../src/mail/caldav.ts';
import type { GoogleAccount } from '../src/google.ts';
import { createGoogleTools } from '../src/tools/google.ts';
import { routeCalendarTools } from '../src/tools/mail.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { GraphMail } from '../src/mail/graph.ts';
import { ROOT } from './helpers.ts';

const H = await import(pathToFileURL(join(ROOT, 'web', 'calendar-holidays.js')).href);
const TZ = 'America/Chicago';
const NOW = new Date('2026-11-29T15:00:00Z');
const ctx = { workspaceDir: '.', signal: AbortSignal.timeout(5000), sandbox: { mode: 'none', network: true, detail: 'test' } } as ToolContext;

/** A weekly Tuesday 9:00 Chicago meeting from 1 Dec 2026, 6 times, with an alarm. */
const SERIES = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Test//EN',
  'BEGIN:VTIMEZONE',
  'TZID:America/Chicago',
  'END:VTIMEZONE',
  'BEGIN:VEVENT',
  'UID:standup@test',
  'DTSTAMP:20261101T000000Z',
  'DTSTART;TZID=America/Chicago:20261201T090000',
  'DTEND;TZID=America/Chicago:20261201T093000',
  'RRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=6',
  'SUMMARY:Stand-up',
  'LOCATION:Room 4',
  'BEGIN:VALARM',
  'ACTION:DISPLAY',
  'TRIGGER:-PT10M',
  'END:VALARM',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n');
const RANGE = [new Date('2026-11-30T00:00:00Z'), new Date('2027-02-01T00:00:00Z')] as const;
/** The times a reader of the .ics sees (the calendar-link reader: RRULE, EXDATE and RECURRENCE-ID). */
const seen = (...files: string[]) =>
  files
    .flatMap((f, i) => linkEvents(f, `f${i}`, RANGE[0], RANGE[1]))
    .map((e) => `${e.start.slice(0, 16)} ${e.title}`)
    .sort();
const uid = () => 'new@test';

test('T150.1 the rule and move helpers', () => {
  assert.equal(scopeOf('all'), 'all');
  assert.equal(scopeOf('everything'), 'one', 'anything else is this one only');
  assert.equal(shiftRule('FREQ=WEEKLY;BYDAY=TU,TH', 1), 'FREQ=WEEKLY;BYDAY=WE,FR');
  assert.equal(shiftRule('RRULE:FREQ=MONTHLY;BYDAY=2SA', 1), 'FREQ=MONTHLY;BYDAY=2SU', 'the nth weekday follows, Saturday wraps to Sunday');
  assert.equal(shiftRule('FREQ=MONTHLY;BYMONTHDAY=15', -2), 'FREQ=MONTHLY;BYMONTHDAY=13');
  assert.equal(ruleUntil('FREQ=WEEKLY;COUNT=6;BYDAY=TU', '20261214T235959Z'), 'FREQ=WEEKLY;BYDAY=TU;UNTIL=20261214T235959Z');
  assert.equal(ruleAfter('FREQ=WEEKLY;COUNT=6', 2), 'FREQ=WEEKLY;COUNT=4');
  // A move on the wall clock: 9:00 → 10:30 the next day, same length.
  assert.deepEqual(moveOf({ start: '2026-12-08T15:00:00.000Z', end: '2026-12-08T15:30:00.000Z' }, { start: '2026-12-09T10:30' }, TZ), { delta: 1530, length: 30, allDay: false, start: '2026-12-09T10:30', end: '2026-12-09T11:00' });
  assert.deepEqual(moveOf({ start: '2026-12-24', end: '2026-12-26' }, { start: '2026-12-25' }, TZ), { delta: 1440, length: 2880, allDay: true, start: '2026-12-25', end: '2026-12-27' });
  assert.throws(() => moveOf({ start: '2026-12-24' }, { start: '2026-12-25T10:00', end: '2026-12-26' }, TZ), /same way/);
});

test('T150.2 .ics: only this one is an override (RECURRENCE-ID), removing it an EXDATE; read back the same', () => {
  assert.deepEqual(seen(SERIES), ['2026-12-01T15:00 Stand-up', '2026-12-08T15:00 Stand-up', '2026-12-15T15:00 Stand-up', '2026-12-22T15:00 Stand-up', '2026-12-29T15:00 Stand-up', '2027-01-05T15:00 Stand-up']);
  // The server's expanded answer names the time in UTC.
  const moved = icsScoped(SERIES, '20261215T150000Z', 'one', { start: '2026-12-16T10:00', title: 'Stand-up (moved)' }, TZ, { now: NOW });
  assert.equal(moved.added, undefined);
  const text = moved.ics!;
  assert.match(text, /BEGIN:VEVENT\r\nUID:standup@test\r\n(?:.*\r\n)*?RECURRENCE-ID;TZID=America\/Chicago:20261215T090000\r\n/, 'the override names the time in the series\' own zone');
  assert.match(text, /DTSTART;TZID=America\/Chicago:20261216T100000\r\nDTEND;TZID=America\/Chicago:20261216T103000/);
  assert.equal((text.match(/BEGIN:VALARM/g) ?? []).length, 2, 'the override keeps the alarm');
  assert.equal((text.match(/^RRULE:/gm) ?? []).length, 1, 'only the series has the rule');
  assert.deepEqual(seen(text), ['2026-12-01T15:00 Stand-up', '2026-12-08T15:00 Stand-up', '2026-12-16T16:00 Stand-up (moved)', '2026-12-22T15:00 Stand-up', '2026-12-29T15:00 Stand-up', '2027-01-05T15:00 Stand-up']);
  // Changing the same time again changes its override (no second one).
  const again = icsScoped(text, '20261215T150000Z', 'one', { location: 'Room 9' }, TZ, { now: NOW }).ics!;
  assert.equal((again.match(/RECURRENCE-ID/g) ?? []).length, 1);
  assert.match(again, /LOCATION:Room 9\r\nRECURRENCE-ID;TZID=America\/Chicago:20261215T090000/);
  // Removing one time: an EXDATE (and its override goes).
  const gone = icsScoped(again, '20261215T150000Z', 'one', null, TZ, { now: NOW }).ics!;
  assert.match(gone, /EXDATE;TZID=America\/Chicago:20261215T090000/);
  assert.doesNotMatch(gone, /RECURRENCE-ID/);
  assert.deepEqual(seen(gone).length, 5);
  assert.ok(!seen(gone).some((x) => x.startsWith('2026-12-15') || x.startsWith('2026-12-16')));
  // A second removal adds to the same EXDATE line.
  const two = icsScoped(gone, '20261222T150000Z', 'one', null, TZ, { now: NOW }).ics!;
  assert.match(two, /EXDATE;TZID=America\/Chicago:20261215T090000,20261222T090000/);
  assert.match(two, /SEQUENCE:\d+/);
  // Lines stay within 75 octets.
  const long = icsScoped(SERIES, '20261208T150000Z', 'one', { notes: 'ü'.repeat(120) }, TZ, { now: NOW }).ics!;
  for (const line of long.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line);
  assert.equal(linkEvents(long, 'x', RANGE[0], RANGE[1]).length, 6);
});

test('T150.3 .ics: all of them moves the series, its weekday, EXDATEs and overrides with it', () => {
  // An override on the 15th and an EXDATE on the 22nd first.
  let f = icsScoped(SERIES, '20261215T150000Z', 'one', { title: 'Demo day' }, TZ, { now: NOW }).ics!;
  f = icsScoped(f, '20261222T150000Z', 'one', null, TZ, { now: NOW }).ics!;
  // Drag the 8th (a Tuesday 9:00) to Wednesday 10:00, every time.
  const all = icsScoped(f, '20261208T150000Z', 'all', { start: '2026-12-09T10:00' }, TZ, { now: NOW }).ics!;
  assert.match(all, /DTSTART;TZID=America\/Chicago:20261202T100000/);
  assert.match(all, /DTEND;TZID=America\/Chicago:20261202T103000/);
  assert.match(all, /RRULE:FREQ=WEEKLY;BYDAY=WE;COUNT=6/);
  assert.match(all, /EXDATE;TZID=America\/Chicago:20261223T100000/);
  assert.match(all, /RECURRENCE-ID;TZID=America\/Chicago:20261216T100000/);
  assert.deepEqual(seen(all), ['2026-12-02T16:00 Stand-up', '2026-12-09T16:00 Stand-up', '2026-12-15T15:00 Demo day', '2026-12-30T16:00 Stand-up', '2027-01-06T16:00 Stand-up']);
  // Words only: the series' own title; the time stays.
  const words = icsScoped(SERIES, '20261208T150000Z', 'all', { title: 'Daily stand-up', location: '' }, TZ, { now: NOW }).ics!;
  assert.match(words, /SUMMARY:Daily stand-up/);
  assert.doesNotMatch(words, /LOCATION/);
  assert.match(words, /DTSTART;TZID=America\/Chicago:20261201T090000/);
  // Removing all of them deletes the resource; all day ↔ timed for every time is refused.
  assert.equal(icsScoped(SERIES, '20261208T150000Z', 'all', null, TZ).ics, null);
  assert.throws(() => icsScoped(SERIES, '20261208T150000Z', 'all', { start: '2026-12-08' }, TZ), /all day and a set time/);
});

test('T150.4 .ics: this and later ones ends the old series (UNTIL) and starts a new one, COUNT split', () => {
  let f = icsScoped(SERIES, '20261229T150000Z', 'one', { title: 'Year-end stand-up' }, TZ, { now: NOW }).ics!;
  f = icsScoped(f, '20261208T150000Z', 'one', null, TZ, { now: NOW }).ics!;
  const r = icsScoped(f, '20261215T150000Z', 'following', { start: '2026-12-15T08:30' }, TZ, { now: NOW, uid });
  assert.match(r.ics!, /RRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=20261215T145959Z/);
  assert.match(r.ics!, /EXDATE;TZID=America\/Chicago:20261208T090000/, 'the earlier EXDATE stays');
  assert.doesNotMatch(r.ics!, /Year-end/, 'the later override moved to the new series');
  assert.equal(r.added!.uid, 'new@test');
  const n = r.added!.ics;
  assert.match(n, /^BEGIN:VCALENDAR\r\n/);
  assert.match(n, /BEGIN:VTIMEZONE/, 'the zone goes with it');
  assert.match(n, /UID:new@test/);
  assert.doesNotMatch(n, /UID:standup@test/);
  assert.match(n, /DTSTART;TZID=America\/Chicago:20261215T083000/);
  assert.match(n, /RRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=4/, 'six times, two already had');
  assert.match(n, /RECURRENCE-ID;TZID=America\/Chicago:20261229T083000/, 'the override still matches its moved time');
  assert.deepEqual(seen(r.ics!, n), ['2026-12-01T15:00 Stand-up', '2026-12-15T14:30 Stand-up', '2026-12-22T14:30 Stand-up', '2026-12-29T15:00 Year-end stand-up', '2027-01-05T14:30 Stand-up']);
  // Removing this and later ones: only UNTIL.
  const cut = icsScoped(SERIES, '20261222T150000Z', 'following', null, TZ, { now: NOW });
  assert.equal(cut.added, undefined);
  assert.equal(seen(cut.ics!).length, 3);
  // From the first time, "following" is "all".
  const first = icsScoped(SERIES, '20261201T150000Z', 'following', { title: 'Renamed' }, TZ, { uid });
  assert.equal(first.added, undefined);
  assert.match(first.ics!, /SUMMARY:Renamed/);
  // A single event: the event itself (and removing it deletes the resource).
  const single = SERIES.replace('RRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=6\r\n', '');
  assert.match(icsScoped(single, undefined, 'one', { start: '2026-12-02T11:00', end: '2026-12-02T12:15' }, TZ).ics!, /DTSTART;TZID=America\/Chicago:20261202T110000\r\nDTEND;TZID=America\/Chicago:20261202T121500/);
  assert.equal(icsScoped(single, undefined, 'one', null, TZ).ics, null);
});

test('T150.5 .ics: an all-day series and a series in UTC', () => {
  const allDay = SERIES.replace('DTSTART;TZID=America/Chicago:20261201T090000', 'DTSTART;VALUE=DATE:20261201').replace('DTEND;TZID=America/Chicago:20261201T093000', 'DTEND;VALUE=DATE:20261202');
  const one = icsScoped(allDay, '20261208', 'one', { start: '2026-12-10' }, TZ).ics!;
  assert.match(one, /RECURRENCE-ID;VALUE=DATE:20261208/);
  assert.match(one, /DTSTART;VALUE=DATE:20261210\r\nDTEND;VALUE=DATE:20261211/);
  const fol = icsScoped(allDay, '20261215', 'following', { start: '2026-12-16' }, TZ, { uid });
  assert.match(fol.ics!, /UNTIL=20261214\b/, 'an all-day series ends on the day before');
  assert.match(fol.added!.ics, /DTSTART;VALUE=DATE:20261216/);
  assert.match(fol.added!.ics, /BYDAY=WE/);
  const utc = SERIES.replace('DTSTART;TZID=America/Chicago:20261201T090000', 'DTSTART:20261201T150000Z').replace('DTEND;TZID=America/Chicago:20261201T093000', 'DTEND:20261201T153000Z');
  const ex = icsScoped(utc, '20261208T150000Z', 'one', null, TZ).ics!;
  assert.match(ex, /EXDATE:20261208T150000Z/);
  assert.equal(seen(ex).length, 5);
});

test('T150.6 CalDAV: the stored .ics is read, changed and written back (If-Match); a new series is its own resource', async () => {
  const CAL = 'https://dav.example.com/cal/home/';
  const store = new Map<string, { text: string; etag: string }>([[`${CAL}standup.ics`, { text: SERIES, etag: '"1"' }]]);
  const calls: { method: string; url: string; headers: Record<string, string> }[] = [];
  let n = 1;
  const fetch = (async (url: string, init: RequestInit) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ method: String(init.method), url, headers });
    const have = store.get(url);
    if (init.method === 'GET') return have ? new Response(have.text, { status: 200, headers: { etag: have.etag } }) : new Response('', { status: 404 });
    if (init.method === 'PUT') {
      if (headers['if-match'] && headers['if-match'] !== have?.etag) return new Response('', { status: 412 });
      if (headers['if-none-match'] === '*' && have) return new Response('', { status: 412 });
      store.set(url, { text: String(init.body), etag: `"${++n}"` });
      return new Response('', { status: 201 });
    }
    if (init.method === 'DELETE') return store.delete(url) ? new Response(null, { status: 204 }) : new Response('', { status: 404 });
    return new Response('', { status: 400 });
  }) as unknown as typeof globalThis.fetch;
  const dav = new CalDav({ url: 'https://dav.example.com/', user: 'u', calendars: [{ id: CAL, name: 'Home' }] }, () => 'pw', { fetch });
  const id = `${CAL}standup.ics#20261215T150000Z`;
  await dav.update(id, { start: '2026-12-16T10:00', timeZone: TZ }, undefined, 'one');
  assert.deepEqual(calls.slice(-2).map((c) => [c.method, c.headers['if-match']]), [['GET', undefined], ['PUT', '"1"']]);
  assert.match(store.get(`${CAL}standup.ics`)!.text, /RECURRENCE-ID;TZID=America\/Chicago:20261215T090000/);
  const out = await dav.update(`${CAL}standup.ics#20261222T150000Z`, { title: 'Stand-up 2', timeZone: TZ }, undefined, 'following');
  assert.ok(out.id.startsWith(CAL) && out.id !== `${CAL}standup.ics`, 'the new series has its own address');
  assert.equal(store.size, 2);
  assert.equal(calls.filter((c) => c.method === 'PUT' && c.headers['if-none-match'] === '*').length, 1);
  await dav.remove(`${CAL}standup.ics#20261208T150000Z`, undefined, 'one', TZ);
  assert.match(store.get(`${CAL}standup.ics`)!.text, /EXDATE;TZID=America\/Chicago:20261208T090000/, 'one time removed: the series stays');
  await dav.remove(`${CAL}standup.ics`, undefined, 'all', TZ);
  assert.equal(store.has(`${CAL}standup.ics`), false, 'a non-repeating id (or all) deletes the resource');
  await assert.rejects(dav.update('https://elsewhere.example/x.ics', { title: 'x', timeZone: TZ }), /not on one of this account/);
});

/** A fake Google Calendar API with one weekly series (instances expanded like singleEvents=true). */
function fakeGoogle() {
  const calls: { url: string; method: string; body?: Record<string, unknown> }[] = [];
  const master = { id: 'ser1', summary: 'Piano', location: 'Hall', start: { dateTime: '2026-12-01T17:00:00-06:00', timeZone: TZ }, end: { dateTime: '2026-12-01T18:00:00-06:00', timeZone: TZ }, recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=8', 'EXDATE;TZID=America/Chicago:20261222T170000'], reminders: { useDefault: true } };
  const inst = (day: string) => ({ id: `ser1_${day.replace(/-/g, '')}T230000Z`, recurringEventId: 'ser1', summary: 'Piano', originalStartTime: { dateTime: `${day}T17:00:00-06:00`, timeZone: TZ }, start: { dateTime: `${day}T17:00:00-06:00`, timeZone: TZ }, end: { dateTime: `${day}T18:00:00-06:00`, timeZone: TZ } });
  const single = { id: 'single1', summary: 'Dentist', start: { dateTime: '2026-12-03T09:00:00-06:00' }, end: { dateTime: '2026-12-03T10:00:00-06:00' } };
  const g = {
    id: 'google',
    status: () => ({ configured: true, connected: true, email: 'alex@example.com', gmail: true, calendar: true, canOrganize: true }),
    api: async (url: string, init: { method?: string; body?: unknown } = {}) => {
      calls.push({ url, method: init.method ?? 'GET', ...(init.body !== undefined ? { body: init.body as Record<string, unknown> } : {}) });
      const id = decodeURIComponent(/\/events\/([^?/]+)$/.exec(url)?.[1] ?? '');
      if (init.method === 'POST') return { id: 'ser2', ...(init.body as object) };
      if (init.method === 'PATCH') return { id, summary: 'Piano', ...(init.body as object) };
      if (init.method === 'DELETE') return {};
      if (id === 'ser1') return master;
      if (id === 'single1') return single;
      const m = /^ser1_(\d{4})(\d{2})(\d{2})T230000Z$/.exec(id);
      if (m) return inst(`${m[1]}-${m[2]}-${m[3]}`);
      if (/\/events\?/.test(url)) return { items: [inst('2026-12-08'), single] };
      throw new Error(`no ${url}`);
    },
  };
  return { g: g as unknown as GoogleAccount, calls };
}

test('T150.7 Google: this one is its instance; all moves the series; this and later ones splits it', async () => {
  const google = fakeGoogle();
  const tools = createGoogleTools(google.g, () => TZ);
  const upd = tools.find((x) => x.spec.name === 'calendar_update')!;
  const rem = tools.find((x) => x.spec.name === 'calendar_remove')!;
  const list = tools.find((x) => x.spec.name === 'calendar_events')!;
  assert.match(String(await list.run({ from: '2026-12-01', to: '2026-12-10' }, ctx)), /\[ser1_20261208T230000Z\][^\n]*· repeats\n- \[single1\][^\n]*Dentist$/, 'a repeating event is marked, so she can ask which times');
  assert.deepEqual((upd.spec.parameters as { properties: Record<string, { enum?: string[] }> }).properties.scope.enum, ['one', 'following', 'all']);
  assert.match(upd.summarize({ id: 'x', start: '2026-12-09T17:00', scope: 'all' }), /\(every time\)$/, 'the approval says which times');
  // One: the instance is patched (Google keeps the exception); no series call.
  await upd.run({ id: 'ser1_20261208T230000Z', start: '2026-12-09T17:00' }, ctx);
  assert.equal(google.calls.length, 2);
  assert.match(google.calls.at(-1)!.url, /events\/ser1_20261208T230000Z$/);
  // All: the series moves a day and an hour; its weekday and EXDATE with it.
  google.calls.length = 0;
  assert.match(String(await upd.run({ id: 'ser1_20261208T230000Z', start: '2026-12-09T18:00', scope: 'all' }, ctx)), /every time of/);
  const all = google.calls.at(-1)!;
  assert.equal(all.method, 'PATCH');
  assert.match(all.url, /events\/ser1$/);
  assert.deepEqual(all.body!.start, { dateTime: '2026-12-02T18:00:00', timeZone: TZ });
  assert.deepEqual(all.body!.end, { dateTime: '2026-12-02T19:00:00', timeZone: TZ });
  assert.deepEqual(all.body!.recurrence, ['RRULE:FREQ=WEEKLY;BYDAY=WE;COUNT=8', 'EXDATE;TZID=America/Chicago:20261223T180000']);
  // Following from the 15th: the series ends, a new one starts (moved to 16:00, the later EXDATE, 6 left).
  google.calls.length = 0;
  await upd.run({ id: 'ser1_20261215T230000Z', start: '2026-12-15T16:00', end: '2026-12-15T17:30', scope: 'following' }, ctx);
  const [, , patch, post] = google.calls;
  assert.deepEqual(patch.body, { recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=20261215T225959Z'] });
  assert.equal(post.method, 'POST');
  assert.deepEqual(post.body!.start, { dateTime: '2026-12-15T16:00:00', timeZone: TZ });
  assert.deepEqual(post.body!.end, { dateTime: '2026-12-15T17:30:00', timeZone: TZ });
  assert.deepEqual(post.body!.recurrence, ['RRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=6', 'EXDATE;TZID=America/Chicago:20261222T160000']);
  assert.equal(post.body!.summary, 'Piano');
  assert.deepEqual(post.body!.reminders, { useDefault: true });
  // Removing: this and later ones = UNTIL; all = the series; one = the instance.
  google.calls.length = 0;
  assert.match(String(await rem.run({ id: 'ser1_20261215T230000Z', scope: 'following' }, ctx)), /every later one/);
  assert.equal(google.calls.at(-1)!.method, 'PATCH');
  await rem.run({ id: 'ser1_20261215T230000Z', scope: 'all' }, ctx);
  assert.deepEqual([google.calls.at(-1)!.method, google.calls.at(-1)!.url.endsWith('/ser1')], ['DELETE', true]);
  await rem.run({ id: 'ser1_20261215T230000Z' }, ctx);
  assert.match(google.calls.at(-1)!.url, /events\/ser1_20261215T230000Z$/);
  // An event that doesn't repeat: scope changes nothing.
  google.calls.length = 0;
  await upd.run({ id: 'single1', title: 'Dentist (moved)', scope: 'all' }, ctx);
  assert.deepEqual(google.calls.map((c) => c.method), ['GET', 'PATCH']);
  assert.match(google.calls[1].url, /events\/single1$/);
  await assert.rejects(upd.run({ id: 'ser1_20261208T230000Z', start: '2026-12-09', scope: 'all' }, ctx), /all day and a set time/);
});

test('T150.8 Outlook: all patches the master (pattern and range follow); this and later ones ends the range and starts a new series', async () => {
  const calls: { path: string; method: string; body?: Record<string, unknown> }[] = [];
  const master = { id: 'M1', subject: 'Yoga', isAllDay: false, start: { dateTime: '2026-12-02T13:00:00.0000000' }, end: { dateTime: '2026-12-02T14:00:00.0000000' }, recurrence: { pattern: { type: 'weekly', interval: 1, daysOfWeek: ['wednesday'], firstDayOfWeek: 'sunday' }, range: { type: 'numbered', startDate: '2026-12-02', numberOfOccurrences: 10, recurrenceTimeZone: 'Central Standard Time' } }, body: { contentType: 'text', content: 'Bring a mat' } };
  const g = new GraphMail({ graph: 'https://graph.test', access: async () => 'tok' } as never, 'ms_1', 'alex@work.com');
  (g as unknown as { call: (p: string, i?: { method?: string; body?: unknown }) => Promise<unknown> }).call = async (path, init = {}) => {
    calls.push({ path, method: init.method ?? 'GET', ...(init.body !== undefined ? { body: init.body as Record<string, unknown> } : {}) });
    if (init.method === 'POST') return { id: 'M2', subject: 'Yoga', isAllDay: false };
    if (init.method) return { id: path.split('/').pop()!.split('?')[0], subject: 'Yoga', isAllDay: false };
    if (path.startsWith('/me/events/O3?')) return { id: 'O3', type: 'occurrence', seriesMasterId: 'M1', originalStart: '2026-12-16T13:00:00Z', start: { dateTime: '2026-12-16T13:00:00.0000000' }, end: { dateTime: '2026-12-16T14:00:00.0000000' }, isAllDay: false };
    if (path.startsWith('/me/events/S1?')) return { id: 'S1', type: 'singleInstance', start: { dateTime: '2026-12-03T15:00:00.0000000' } };
    if (path.startsWith('/me/events/M1/instances')) return { value: [{ id: 'a' }, { id: 'b' }] };
    if (path.startsWith('/me/events/M1?')) return master;
    throw new Error(path);
  };
  // All: Wednesday 7:00 Chicago → Thursday 8:00, every time.
  await g.calendar.update('O3', { start: '2026-12-17T08:00', timeZone: TZ }, undefined, 'all');
  const all = calls.at(-1)!;
  assert.equal(all.path, '/me/events/M1');
  assert.deepEqual(all.body!.start, { dateTime: '2026-12-03T08:00:00', timeZone: TZ });
  assert.deepEqual(all.body!.end, { dateTime: '2026-12-03T09:00:00', timeZone: TZ });
  assert.deepEqual(all.body!.recurrence, { pattern: { ...master.recurrence.pattern, daysOfWeek: ['thursday'] }, range: { ...master.recurrence.range, startDate: '2026-12-03' } });
  // Following from the 16th: the old range ends on the 15th, a new series of the 8 left.
  calls.length = 0;
  const r = await g.calendar.update('O3', { title: 'Yoga (new room)', timeZone: TZ }, undefined, 'following');
  assert.equal(r.id, 'M2');
  const patch = calls.find((c) => c.method === 'PATCH')!;
  assert.deepEqual(patch.body, { recurrence: { pattern: master.recurrence.pattern, range: { type: 'endDate', startDate: '2026-12-02', endDate: '2026-12-15', recurrenceTimeZone: 'Central Standard Time' } } });
  const post = calls.find((c) => c.method === 'POST')!;
  assert.equal(post.body!.subject, 'Yoga (new room)');
  assert.deepEqual(post.body!.start, { dateTime: '2026-12-16T07:00:00', timeZone: TZ });
  assert.deepEqual((post.body!.recurrence as { range: unknown }).range, { type: 'numbered', startDate: '2026-12-16', numberOfOccurrences: 8, recurrenceTimeZone: 'Central Standard Time' });
  assert.deepEqual(post.body!.body, master.body);
  // Removing: following = the range's end; all = the master; one = the occurrence itself.
  calls.length = 0;
  await g.calendar.remove('O3', undefined, 'following', TZ);
  assert.deepEqual(calls.map((c) => c.method), ['GET', 'GET', 'PATCH']);
  await g.calendar.remove('O3', undefined, 'all', TZ);
  assert.deepEqual([calls.at(-1)!.method, calls.at(-1)!.path], ['DELETE', '/me/events/M1']);
  await g.calendar.remove('O3', undefined, 'one', TZ);
  assert.deepEqual([calls.at(-1)!.method, calls.at(-1)!.path], ['DELETE', '/me/events/O3']);
  // Not a series: the plain change, and a move without a title keeps the title (no empty subject).
  calls.length = 0;
  await g.calendar.update('S1', { start: '2026-12-04T09:00', end: '2026-12-04T10:00', timeZone: TZ, allDay: false }, undefined, 'all');
  assert.deepEqual(calls.at(-1)!.body, { start: { dateTime: '2026-12-04T09:00:00', timeZone: TZ }, end: { dateTime: '2026-12-04T10:00:00', timeZone: TZ }, isAllDay: false });
});

test('T150.9 the routed tools in chat: scope reaches Outlook and CalDAV; a move keeps the title', async () => {
  const got: { what: string; id: string; scope?: string; e?: Record<string, unknown>; tz?: string }[] = [];
  const cal = {
    events: async () => [{ id: 'O3', title: 'Yoga', start: '2026-12-16T13:00:00Z', end: '2026-12-16T14:00:00Z', allDay: false, recurring: true }],
    add: async () => ({ id: 'n', title: 'n', start: '', allDay: false }),
    update: async (id: string, e: Record<string, unknown>, _s?: AbortSignal, scope?: string) => (got.push({ what: 'update', id, e, ...(scope ? { scope } : {}) }), { id, title: 'Yoga', start: '', allDay: false }),
    remove: async (id: string, _s?: AbortSignal, scope?: string, tz?: string) => void got.push({ what: 'remove', id, ...(scope ? { scope } : {}), ...(tz ? { tz } : {}) }),
  };
  const ms = { id: 'ms_1', kind: 'microsoft', provider: 'microsoft', address: 'alex@work.com', calendar: true };
  const accts = { member: false, list: () => [ms], default: () => ms, resolve: () => ms, view: () => ({}), provider: () => ({ calendar: cal }) };
  const routed = routeCalendarTools([], accts as never, () => TZ);
  const by = (n: string) => routed.find((x) => x.spec.name === n)!;
  assert.equal(routed.length, 1, 'without Google tools only calendar_update is made here');
  assert.match(String(await by('calendar_update').run({ id: 'O3', start: '2026-12-17T08:00', scope: 'all' }, ctx)), /every time of “Yoga”/);
  assert.deepEqual([got.at(-1)!.what, got.at(-1)!.id, got.at(-1)!.scope, got.at(-1)!.e!.start, got.at(-1)!.e!.timeZone], ['update', 'O3', 'all', '2026-12-17T08:00', TZ]);
  assert.ok(!('title' in got.at(-1)!.e!), 'no title given: none sent (an empty one blanked Outlook titles)');
  // With Google's tools (the routed remove comes from them): scope and the zone reach the provider.
  const google = fakeGoogle();
  const all = routeCalendarTools(createGoogleTools(google.g, () => TZ).filter((x) => x.spec.name.startsWith('calendar_')), accts as never, () => TZ);
  await all.find((x) => x.spec.name === 'calendar_remove')!.run({ id: 'O3', account: 'ms_1', scope: 'following' }, ctx);
  assert.deepEqual(got.at(-1), { what: 'remove', id: 'O3', scope: 'following', tz: TZ });
  const listed = String(await all.find((x) => x.spec.name === 'calendar_events')!.run({ account: 'ms_1', from: '2026-12-15', to: '2026-12-20' }, ctx));
  assert.match(listed, /Yoga · repeats/);
});

test('T150.10 regional holidays: fixed dates for states, provinces and Länder', () => {
  const days = (code: string, y: number) => H.holidaysFor(code, y).map((h: { day: string; en: string; observed?: boolean }) => `${h.day} ${h.en}${h.observed ? ' *' : ''}`);
  const has = (code: string, y: number, line: string) => assert.ok(days(code, y).includes(line), `${code} ${y}: ${line}\n${days(code, y).join('\n')}`);
  const hasNot = (code: string, y: number, re: RegExp) => assert.ok(!days(code, y).some((l: string) => re.test(l)), `${code} ${y}: not ${re}`);
  // The country's days stay; the region adds its own.
  assert.ok(days('DE', 2026).every((l: string) => days('DE-BY', 2026).includes(l)));
  has('DE-BY', 2026, '2026-01-06 Epiphany');
  has('DE-BY', 2026, '2026-06-04 Corpus Christi');
  has('DE-BY', 2026, "2026-11-01 All Saints' Day");
  hasNot('DE-BY', 2026, /Reformation/);
  has('DE-SN', 2026, '2026-11-18 Repentance and Prayer Day');
  has('DE-SN', 2025, '2025-11-19 Repentance and Prayer Day');
  has('DE-SN', 2026, '2026-10-31 Reformation Day');
  has('DE-NI', 2018, '2018-10-31 Reformation Day');
  hasNot('DE-NI', 2016, /Reformation/);
  assert.equal(days('DE-NI', 2017).filter((l: string) => /Reformation/.test(l)).length, 1, '2017: once, from the national list');
  has('DE-BE', 2026, "2026-03-08 International Women's Day");
  has('DE-BE', 2025, '2025-05-08 Liberation Day');
  hasNot('DE-BE', 2026, /Liberation/);
  has('DE-MV', 2023, "2023-03-08 International Women's Day");
  hasNot('DE-MV', 2022, /Women/);
  has('DE-TH', 2026, "2026-09-20 World Children's Day");
  has('DE-SL', 2026, '2026-08-15 Assumption Day');
  has('DE-BB', 2026, '2026-04-05 Easter Sunday');
  has('DE-BB', 2026, '2026-05-24 Whit Sunday');
  // United States: the state's days; DC moves a weekend one like the federal ones.
  has('US-MA', 2026, "2026-04-20 Patriots' Day");
  has('US-MA', 2027, "2027-04-19 Patriots' Day");
  has('US-TX', 2026, '2026-03-02 Texas Independence Day');
  has('US-TX', 2026, '2026-11-27 Day after Thanksgiving');
  has('US-CA', 2026, '2026-03-31 César Chávez Day');
  has('US-NY', 2026, '2026-11-03 Election Day');
  has('US-NY', 2027, '2027-11-02 Election Day');
  has('US-HI', 2026, '2026-06-11 King Kamehameha I Day');
  has('US-HI', 2026, '2026-08-21 Statehood Day');
  has('US-DC', 2027, '2027-04-16 DC Emancipation Day');
  has('US-DC', 2028, '2028-04-17 DC Emancipation Day *');
  has('US-DC', 2029, '2029-01-20 Inauguration Day');
  has('US-NV', 2026, '2026-10-30 Nevada Day');
  has('US-VT', 2026, '2026-03-03 Town Meeting Day');
  has('US-UT', 2027, '2027-07-23 Pioneer Day *');
  // Canada: Family Day and the like; Québec has Patriots' Day instead of Victoria Day.
  has('CA-ON', 2026, '2026-02-16 Family Day');
  hasNot('CA-ON', 2007, /Family Day/);
  has('CA-BC', 2018, '2018-02-12 Family Day');
  has('CA-BC', 2026, '2026-02-16 Family Day');
  has('CA-BC', 2026, '2026-08-03 British Columbia Day');
  has('CA-MB', 2026, '2026-02-16 Louis Riel Day');
  has('CA-QC', 2026, "2026-05-18 National Patriots' Day");
  hasNot('CA-QC', 2026, /Victoria Day/);
  has('CA-QC', 2026, '2026-06-24 Fête nationale du Québec');
  has('CA-YT', 2026, '2026-08-17 Discovery Day');
  // Australia: Labour Day by state; Queensland's and Western Australia's King's Birthday.
  has('AU-VIC', 2026, '2026-03-09 Labour Day');
  has('AU-VIC', 2026, '2026-11-03 Melbourne Cup Day');
  has('AU-VIC', 2022, '2022-11-01 Melbourne Cup Day');
  has('AU-WA', 2026, '2026-03-02 Labour Day');
  has('AU-WA', 2026, '2026-06-01 Western Australia Day');
  hasNot('AU-WA', 2026, /Birthday/);
  has('AU-NSW', 2026, '2026-10-05 Labour Day');
  has('AU-NSW', 2026, '2026-04-04 Easter Saturday');
  has('AU-QLD', 2026, '2026-05-04 Labour Day');
  has('AU-QLD', 2026, "2026-10-05 King's Birthday");
  hasNot('AU-QLD', 2026, /2026-06-08/);
  has('AU-QLD', 2014, '2014-10-06 Labour Day');
  has('AU-SA', 2026, '2026-03-09 Adelaide Cup Day');
  has('AU-TAS', 2026, '2026-03-09 Eight Hours Day');
  has('AU-ACT', 2026, '2026-03-09 Canberra Day');
  has('AU-ACT', 2026, '2026-06-01 Reconciliation Day');
  has('AU-NT', 2026, '2026-08-03 Picnic Day');
  has('AU-NSW', 2026, "2026-06-08 King's Birthday");
  // France: Alsace and Moselle.
  has('FR-ALS', 2026, '2026-04-03 Good Friday');
  has('FR-ALS', 2026, "2026-12-26 St Stephen's Day");
  // Lists, choices and items.
  assert.deepEqual(H.regionsOf('IT'), []);
  assert.equal(H.regionCountry('DE-BY'), 'DE');
  assert.equal(H.regionCountry('GB-SCT'), '', 'the UK nations are places of their own');
  assert.equal(H.regionChoice('DE-BY', 'DE'), 'DE-BY');
  assert.equal(H.regionChoice('DE-BY', 'AU'), '', 'a region of another country is the whole country');
  assert.equal(H.regionChoice('junk', 'DE'), '');
  for (const r of Object.values(H.HOLIDAY_REGIONS).flat() as { code: string }[]) assert.ok(H.holidaysFor(r.code, 2026).length > H.holidaysFor(H.regionCountry(r.code), 2026).length - 2, r.code);
  const items = H.holidayItems('DE-BY', '2026-01-01', '2026-01-31', { lang: 'de', words: { source: 'Deutschland (Bayern)' } });
  assert.deepEqual(items.map((x: { title: string; source: string }) => `${x.title} · ${x.source}`), ['Neujahr · Deutschland (Bayern)', 'Heilige Drei Könige · Deutschland (Bayern)']);
  const us = H.holidayItems('US-DC', '2028-04-01', '2028-04-30', { words: { observed: (n: string, style: string) => `${n} [${style}]` } });
  assert.deepEqual(us.map((x: { title: string }) => x.title), ['DC Emancipation Day', 'DC Emancipation Day [observed]']);
});
