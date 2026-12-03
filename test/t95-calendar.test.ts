// T95: the Calendar view. The pure helpers of web/calendar-logic.js (days in a time zone, the month grid,
// bars and lanes, overlaps, the heat hint, moving with the wall clock across a clock change, filters,
// the phone rule, .ics), the nav pin for older devices (web/nav.js), the batched GET /api/calendar over
// every source (fakes only: a fake Google with a main and a second calendar, a fake Outlook, a CalDAV
// calendar, a calendar added by link, Planner, Money, memory and People dates, her plans, packages,
// trips, the family calendar, Your day), what can be changed where, and the writes: events through the
// calendar tools (refused for a calendar added by link and when the tool is switched off), reminders
// and bills through their new PATCH routes, to-dos through the old one. No network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import type { AppContext } from '../src/chat.ts';
import { buildCalendar, cleanRange, forgetCalendar, occurrences } from '../src/calendar-view.ts';
import type { GoogleAccount } from '../src/google.ts';
import { moneyStore } from '../src/money/store.ts';
import { PeopleStore } from '../src/people.ts';
import { createSaraServer } from '../src/server.ts';
import { createGoogleTools } from '../src/tools/google.ts';
import { routeCalendarTools } from '../src/tools/mail.ts';
import type { Tool, ToolContext } from '../src/tools/types.ts';
import { makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

const L = await import(pathToFileURL(join(ROOT, 'web', 'calendar-logic.js')).href);
const web = (f: string) => readFileSync(join(ROOT, 'web', f), 'utf8');
const TZ = 'America/Chicago';
const NOW = new Date('2026-11-29T15:00:00Z'); // 9:00 AM in Chicago, a Sunday

// ------------------------------------------------------------------ 1 · days, the grid, moving

test('T95.1 days in the companion\'s zone, the month grid, ranges and steps', () => {
  // 03:30 UTC on Dec 1 is still Nov 30 in Chicago.
  assert.equal(L.dayKey('2026-12-01T03:30:00.000Z', TZ), '2026-11-30');
  assert.equal(L.dayKey('2026-12-01T03:30:00.000Z', 'Europe/Berlin'), '2026-12-01');
  assert.equal(L.dayKey('2026-12-24', TZ), '2026-12-24', 'a date stays a date');
  const weeks = L.monthGrid(2026, 12, 0);
  assert.equal(weeks[0][0], '2026-11-29', 'Sunday first');
  assert.equal(weeks.at(-1)[6], '2027-01-02');
  assert.equal(weeks.length, 5);
  assert.equal(L.monthGrid(2026, 12, 1)[0][0], '2026-11-30', 'Monday first');
  assert.deepEqual(L.rangeFor('week', '2026-12-03', 0), { from: '2026-11-29', to: '2026-12-05' });
  assert.deepEqual(L.rangeFor('day', '2026-12-03', 0), { from: '2026-12-03', to: '2026-12-03' });
  assert.deepEqual(L.rangeFor('agenda', '2026-12-03', 0, 30), { from: '2026-12-03', to: '2027-01-01' });
  assert.equal(L.step('month', '2026-12-01', 1), '2027-01-01');
  assert.equal(L.step('month', '2026-01-01', -1), '2025-12-01');
  assert.equal(L.step('week', '2026-12-03', -1), '2026-11-26');
  assert.equal(L.weekStartFor('en-US'), 0);
  assert.equal(L.weekStartFor('de'), 1);
});

test('T95.2 all-day and multi-day items, bars in lanes, overlaps side by side, clashes and the heat hint', () => {
  const allDay = { id: 'a', kind: 'trip', title: 'Lisbon', start: '2026-12-02', end: '2026-12-06', allDay: true };
  assert.deepEqual(L.itemDays(allDay, TZ), ['2026-12-02', '2026-12-05'], 'the end is exclusive');
  const one = { id: 'b', kind: 'date', title: 'Ana', start: '2026-12-03', allDay: true };
  assert.deepEqual(L.itemDays(one, TZ), ['2026-12-03', '2026-12-03']);
  // 10 PM to 2 AM in Chicago runs over midnight: a bar on two days.
  const late = { id: 'c', kind: 'event', title: 'Night shift', start: '2026-12-04T04:00:00.000Z', end: '2026-12-04T08:00:00.000Z', allDay: false };
  assert.deepEqual(L.itemDays(late, TZ), ['2026-12-03', '2026-12-04']);
  assert.equal(L.isBar(late, TZ), true);
  // Ending exactly at midnight stays on its day.
  const toMidnight = { id: 'd', kind: 'event', title: 'Dinner', start: '2026-12-04T01:00:00.000Z', end: '2026-12-04T06:00:00.000Z', allDay: false };
  assert.deepEqual(L.itemDays(toMidnight, TZ), ['2026-12-03', '2026-12-03']);
  const by = L.byDay([allDay, one, late], TZ);
  assert.deepEqual(by.get('2026-12-03').map((x: { id: string }) => x.id), ['b', 'a', 'c'], 'all day first, then by title');
  const week = Array.from({ length: 7 }, (_, i) => L.addDays('2026-11-29', i));
  const bars = L.layoutBars([allDay, one, late, { id: 'e', kind: 'event', title: 'Long', start: '2026-11-25', end: '2026-12-01', allDay: true }], week, TZ);
  const lane = Object.fromEntries(bars.map((b: { item: { id: string }; lane: number; col: number; span: number; cutStart: boolean }) => [b.item.id, b]));
  assert.equal(lane.e.cutStart, true, 'started the week before');
  assert.equal(lane.e.col, 0);
  assert.equal(lane.e.span, 2);
  assert.equal(lane.a.col, 3);
  assert.equal(lane.a.span, 4);
  assert.notEqual(lane.a.lane, lane.b.lane, 'overlapping bars get their own lane');
  assert.equal(lane.e.lane, lane.a.lane, 'bars that don\'t overlap share a lane');
  // Timed items in a day: two overlapping side by side, a third alone.
  const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 3, h + 6, m)).toISOString();
  const x1 = { id: 'x1', kind: 'event', title: 'A', start: at(9), end: at(10), allDay: false };
  const x2 = { id: 'x2', kind: 'event', title: 'B', start: at(9, 30), end: at(11), allDay: false };
  const x3 = { id: 'x3', kind: 'task', title: 'C', start: at(14), allDay: false };
  const cols = Object.fromEntries(L.timedColumns([x1, x2, x3], '2026-12-03', TZ).map((r: { item: { id: string } }) => [r.item.id, r]));
  assert.equal(cols.x1.cols, 2);
  assert.notEqual(cols.x1.col, cols.x2.col);
  assert.equal(cols.x3.cols, 1);
  assert.deepEqual([cols.x1.top, cols.x1.bottom], [540, 600]);
  assert.deepEqual([cols.x3.top, cols.x3.bottom], [840, 840 + L.POINT_MIN], 'a to-do has a point\'s height');
  assert.deepEqual([...L.conflicts([x1, x2, x3])].sort(), ['x1', 'x2'], 'two events at once clash; a to-do never does');
  assert.equal(L.busyLevel([]), 0);
  assert.equal(L.busyLevel([x1, x2, x3, one]), 2, 'birthdays don\'t make a day busy');
  assert.equal(L.busyLevel(Array.from({ length: 7 }, () => x1)), 4);
});

test('T95.3 moving keeps the wall clock and the length, across the clock change too', () => {
  // 9:00 AM on Oct 30 (CDT, UTC-5) moved to Nov 2 (CST, UTC-6) stays 9:00 AM.
  const ev = { id: 'e', kind: 'event', title: 'Standup', start: '2026-10-30T14:00:00.000Z', end: '2026-10-30T14:30:00.000Z', allDay: false };
  const m = L.moveTo(ev, '2026-11-02', TZ);
  assert.deepEqual(m, { start: '2026-11-02T09:00', end: '2026-11-02T09:30', allDay: false });
  assert.equal(L.fromWall(m.start, TZ), '2026-11-02T15:00:00.000Z');
  assert.equal(L.wall('2026-11-02T15:00:00.000Z', TZ), '2026-11-02T09:00');
  // In the week grid, to a time (the end follows).
  assert.deepEqual(L.moveTo(ev, '2026-10-31', TZ, 23 * 60 + 45), { start: '2026-10-31T23:45', end: '2026-11-01T00:15', allDay: false });
  // An all-day trip keeps its days.
  assert.deepEqual(L.moveTo({ id: 't', kind: 'trip', title: 'x', start: '2026-12-02', end: '2026-12-06', allDay: true }, '2026-12-10', TZ), { start: '2026-12-10', end: '2026-12-14', allDay: true });
  assert.equal(L.sameMove(ev, L.moveTo(ev, '2026-10-30', TZ), TZ), true);
  // A to-do without an end.
  assert.deepEqual(L.moveTo({ id: 'k', kind: 'task', title: 'x', start: '2026-12-01T23:00:00.000Z', allDay: false }, '2026-12-05', TZ), { start: '2026-12-05T17:00', allDay: false });
});

test('T95.4 filters, the phone rule, search words and the .ics file', () => {
  assert.deepEqual([...L.hiddenFrom('["bill","nope","date"]')], ['bill', 'date']);
  assert.equal(L.hiddenFrom('{oops').size, 0);
  assert.equal(L.hiddenFrom(null).size, 0);
  assert.equal(L.startView(390, null), 'agenda', 'a phone opens the agenda');
  assert.equal(L.startView(1280, null), 'month');
  assert.equal(L.startView(390, '{"phone":"month","wide":"week"}'), 'month', 'what this device chose wins');
  assert.equal(L.startView(1280, '{"phone":"month","wide":"week"}'), 'week');
  assert.equal(L.startView(1280, '{"wide":"nonsense"}'), 'month');
  assert.equal(L.isPhone(599), true);
  assert.equal(L.isPhone(600), false);
  assert.equal(L.matches({ title: 'Dentist', location: 'Oak Ave', source: 'Planner' }, 'oak'), true);
  assert.equal(L.matches({ title: 'Dentist' }, 'zoo'), false);
  const ics = L.toIcs(
    [
      { id: 'event:google:abc', kind: 'event', title: 'Lunch, with Ana; maybe', start: '2026-12-03T18:00:00.000Z', end: '2026-12-03T19:00:00.000Z', allDay: false, location: 'Café Lisboa', source: 'me@gmail.com', notes: 'line one\nline two' },
      { id: 'date:1:2026-12-10', kind: 'date', title: 'Ana’s birthday', start: '2026-12-10', end: '2026-12-11', allDay: true, source: 'People' },
      { id: 'task:9', kind: 'task', title: 'A very long to-do title that goes on and on and on so that the line has to fold somewhere', start: '2026-12-04T15:00:00.000Z', allDay: false, source: 'Planner' },
    ],
    { name: 'Sara', now: NOW },
  );
  assert.match(ics, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/);
  assert.match(ics, /\r\nEND:VCALENDAR\r\n$/);
  assert.equal(ics.match(/BEGIN:VEVENT/g)!.length, 3);
  assert.match(ics, /DTSTART:20261203T180000Z\r\nDTEND:20261203T190000Z/);
  assert.match(ics, /DTSTART;VALUE=DATE:20261210\r\nDTEND;VALUE=DATE:20261211/);
  assert.match(ics, /SUMMARY:Lunch\\, with Ana\\; maybe/);
  assert.match(ics, /DESCRIPTION:me@gmail\.com\\nline one\\nline two/);
  assert.match(ics, /DTEND:20261204T153000Z/, 'a to-do gets half an hour');
  for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, `folded: ${line}`);
  assert.match(ics, /\r\n [^\r\n]/, 'long lines go on with a space');
});

test('T95.5 the sidebar: Calendar is a place under Planner, pinned by default, and once on devices that saved their pins', async () => {
  // nav.js in Node: its naming.js import becomes a small stand-in.
  const stub = 'const t = (s) => s;';
  const src = web('nav.js').replace(/^import \{[^}]*\} from '\.\/naming\.js';$/m, stub).replace(/from '\.\/(icons|features|ui-level)\.js';/g, (_m, f) => `from '${pathToFileURL(join(ROOT, 'web', `${f}.js`)).href}';`);
  const nav = await import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`);
  assert.deepEqual(nav.DESTS.slice(0, 3), ['today', 'planner', 'calendar']);
  assert.deepEqual(nav.DEFAULT_PINS.slice(0, 3), ['today', 'planner', 'calendar']);
  assert.deepEqual(nav.withNewPins(null, null), { pins: nav.DEFAULT_PINS, changed: false }, 'a new device: the defaults');
  assert.deepEqual(nav.withNewPins('["today","library"]', null), { pins: ['today', 'calendar', 'library'], changed: true }, 'an older device gets it once');
  assert.deepEqual(nav.withNewPins('["today","library"]', '1'), { pins: ['today', 'library'], changed: false }, 'unpinned later: it stays unpinned');
  const html = web('index.html');
  assert.ok(html.indexOf('data-dest="planner"') < html.indexOf('data-dest="calendar"') && html.indexOf('data-dest="calendar"') < html.indexOf('data-dest="errands"'));
  // A view over the chat column (a section, not a window: Esc, the bottom bar and the shortcuts treat it as the page), after Today; the sheet is a window.
  assert.match(html, /<section id="calendar" tabindex="-1" class="cal-view" aria-labelledby="cal-title" hidden>/);
  assert.ok(html.indexOf('<section id="calendar"') > html.indexOf('<dialog id="today"') && html.indexOf('<section id="calendar"') < html.indexOf('</main>'));
  assert.match(html, /<dialog id="cal-sheet" class="cal-sheet"/);
  const css = web('calendar.css');
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /#[0-9a-f]{3,8}\b(?![\w-])/i, 'theme tokens only');
  assert.match(css, /html\.cal-open #chat > :not\(#calendar\) \{ visibility: hidden; \}/);
  assert.match(css, /@media print/);
  for (const k of L.KINDS) assert.match(css, new RegExp(`\\.k-${k} \\{ --k: (var\\(--[\\w-]+\\)|color-mix\\(in srgb, var\\(--[\\w-]+\\) \\d+%, var\\(--[\\w-]+\\)\\)); \\}`), k);
});

// ------------------------------------------------------------------ 2 · the batched answer

interface GEvent { id: string; summary: string; start: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; location?: string }
function fakeGoogle(events: Record<string, GEvent[]>) {
  const calls: { url: string; method: string; body?: unknown }[] = [];
  const g = {
    id: 'google',
    status: () => ({ configured: true, connected: true, email: 'alex@example.com', gmail: true, calendar: true, canOrganize: true }),
    api: async (url: string, init: { method?: string; body?: unknown } = {}) => {
      calls.push({ url, method: init.method ?? 'GET', ...(init.body !== undefined ? { body: init.body } : {}) });
      const m = /calendars\/([^/]+)\/events(?:\/([^?]+))?/.exec(url);
      if (!m) return {};
      const cal = decodeURIComponent(m[1]);
      if (init.method === 'PATCH') return { id: m[2], summary: 'Moved', start: (init.body as { start?: unknown }).start, end: (init.body as { end?: unknown }).end };
      const q = new URL(url).searchParams;
      const from = Date.parse(q.get('timeMin')!);
      const to = Date.parse(q.get('timeMax')!);
      return { items: (events[cal] ?? []).filter((e) => { const s = Date.parse(e.start.dateTime ?? `${e.start.date}T12:00:00Z`); return s >= from && s < to; }) };
    },
  };
  return { g: g as unknown as GoogleAccount, calls };
}

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date(NOW) };
  const app: TestApp = makeApp(dir, clock);
  app.settings.update({ ownerName: 'Alex', timeZone: TZ, disclosureAcceptedAt: NOW.toISOString() });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app, clock, dir };
}

/** Every calendar kind: Google (main + a second calendar), Outlook, CalDAV, a link; one can fail. */
function accounts(app: AppContext, o: { failOutlook?: boolean } = {}) {
  const google = fakeGoogle({
    primary: [
      { id: 'g1', summary: 'Dentist', start: { dateTime: '2026-12-03T09:00:00-06:00' }, end: { dateTime: '2026-12-03T10:00:00-06:00' }, location: '12 Oak Ave' },
      { id: 'g2', summary: 'Holiday market', start: { date: '2026-12-05' }, end: { date: '2026-12-07' } },
    ],
    'family@group.calendar.google.com': [{ id: 'g3', summary: 'Recital', start: { dateTime: '2026-12-03T09:30:00-06:00' }, end: { dateTime: '2026-12-03T10:30:00-06:00' } }],
  });
  const msEvents = [{ id: 'o1', title: 'Team sync', start: '2026-12-04T15:00:00.000Z', end: '2026-12-04T16:00:00.000Z', allDay: false }];
  app.mailAccounts = {
    member: false,
    googleAccounts: () => [google.g],
    chosenCalendars: (id: string) => (id === 'google' ? ['primary', 'family@group.calendar.google.com'] : undefined),
    list: () => [
      { id: 'google', kind: 'google', provider: 'google', address: 'alex@example.com', calendar: true },
      { id: 'ms_1', kind: 'microsoft', provider: 'microsoft', address: 'alex@work.com', calendar: true },
      { id: 'im_1', kind: 'imap', provider: 'icloud', address: 'alex@icloud.com', calendar: true },
    ],
    provider: (id: string) => ({
      calendar: {
        events: async () => {
          if (id === 'ms_1' && o.failOutlook) throw new Error('Outlook said no');
          return id === 'ms_1' ? msEvents : [{ id: 'i1', title: 'Yoga', start: '2026-12-01T13:00:00.000Z', end: '2026-12-01T14:00:00.000Z', allDay: false }];
        },
      },
    }),
    default: () => undefined,
    view: () => ({}),
    calendarLinks: { sources: () => [{ id: 'cl_1', address: 'School', kind: 'link', events: async () => [{ id: 's1', title: 'No school', start: '2026-12-11', end: '2026-12-12', allDay: true }] }] },
  } as never;
  return google;
}

test('T95.6 GET /api/calendar merges every source, each item with its kind, source and what can be done', async (t) => {
  const { app } = setup(t);
  accounts(app);
  // Planner: a to-do, a done one, a weekly one (expanded), a reminder that repeats daily, one a bill made.
  const pl = app.planner!;
  const task = pl.addTask({ title: 'Send the forms', dueAt: '2026-12-02T23:30:00.000Z' }); // 5:30 PM Chicago
  const done = pl.addTask({ title: 'Book flights', dueAt: '2026-12-01T18:00:00.000Z' });
  pl.updateTask(done.id, { status: 'done' });
  const weekly = pl.addTask({ title: 'Water the plants', dueAt: '2026-11-30T15:00:00.000Z' });
  pl.updateTask(weekly.id, { repeat: 'weekly' } as never);
  const rem = pl.addReminder({ text: 'Take vitamins', dueAt: '2026-12-01T14:00:00.000Z', repeat: 'daily' });
  // Money: a monthly bill on the 15th (its own reminder must not show twice).
  const ms = moneyStore(app);
  const bill = ms.addBill({ name: 'Rent', amountCents: 120000, repeat: 'monthly', dueDay: 15, dueDate: null, autopay: false, leadDays: 3 });
  const billRem = pl.addReminder({ text: 'Rent is due', dueAt: '2026-12-12T15:00:00.000Z' });
  ms.setBill(bill.id, { reminderId: billRem.id });
  // Memory and People: a dated note and a birthday on a card.
  app.memory!.add({ kind: 'date', content: 'Anniversary with Sam', conversationId: null, sourceMessageId: null, happenedOn: '2026-01-01', onDate: '12-08' });
  app.people = new PeopleStore(app.store.db, { now: () => NOW } as never);
  app.people.create({ name: 'Ana', birthday: '1990-12-10', status: 'active' });
  // Her plans, packages, a trip, the family calendar.
  app.agenda = { store: { items: () => [{ id: 4, what: 'Ask how the interview went', why: 'You said the interview is on Friday', dueAt: '2026-12-04T23:00:00.000Z', status: 'planned' }] } } as never;
  app.inbox = { packages: () => [{ id: 2, tracking: '1Z999', carrier: 'UPS', vendor: 'Books & Co', status: 'shipped', eta: '2026-12-02' }] } as never;
  app.travel = { trips: () => [{ id: 7, title: 'Lisbon', startsAt: '2026-12-16T14:00:00.000Z', endsAt: '2026-12-20T20:00:00.000Z', bookings: [{ id: 1, title: 'TP 222', startsAt: '2026-12-16T14:00:00.000Z', endsAt: '2026-12-16T22:00:00.000Z', inCalendar: false }, { id: 2, title: 'Hotel', startsAt: '2026-12-16T22:00:00.000Z', endsAt: null, inCalendar: true }] }] } as never;
  // Your day: nights.
  app.settings.update({ myDay: { preset: 'night', week: Array.from({ length: 7 }, (_, i) => ({ work: i < 5 ? { from: '22:00', to: '06:00' } : null, sleep: { from: '08:00', to: '16:00' } })) } } as never);

  const d = await buildCalendar(app, { from: '2026-11-29', to: '2027-01-02' });
  const kinds = new Set(d.items.map((x) => x.kind));
  for (const k of ['event', 'task', 'reminder', 'bill', 'date', 'plan', 'package', 'trip']) assert.ok(kinds.has(k as never), `has ${k}`);
  const by = (title: string) => d.items.filter((x) => x.title === title);
  // Calendars: each event knows its account; the second Google calendar and the link are read only; CalDAV removes only.
  const dentist = by('Dentist')[0];
  assert.equal(dentist.account, 'google');
  assert.equal(dentist.ref, 'g1');
  assert.equal(dentist.source, 'alex@example.com');
  assert.equal(dentist.location, '12 Oak Ave');
  const recital = by('Recital')[0];
  assert.match(recital.readOnly ?? '', /main calendar/);
  assert.deepEqual(recital.can, {});
  assert.deepEqual(by('No school')[0].can, {});
  assert.match(by('No school')[0].readOnly ?? '', /read only/);
  assert.equal(by('Yoga')[0].account, 'im_1');
  assert.equal(by('Team sync')[0].source, 'alex@work.com');
  // All day: the market runs two days (exclusive end).
  const market = by('Holiday market')[0];
  assert.deepEqual([market.start, market.end, market.allDay], ['2026-12-05', '2026-12-07', true]);
  // The tools aren't registered in this app: changes are off and it says so.
  assert.match(dentist.readOnly ?? '', /turned off/);
  // Planner.
  assert.equal(by('Send the forms')[0].start, '2026-12-02T23:30:00.000Z');
  assert.equal(L.dayKey(by('Send the forms')[0].start, TZ), '2026-12-02', 'lands on its own day in her zone');
  assert.equal(by('Book flights')[0].done, true);
  assert.equal(by('Book flights')[0].can.move, false);
  const plants = by('Water the plants');
  assert.equal(plants.length, 5, 'a weekly to-do on each week of the range');
  assert.equal(plants.filter((x) => x.recurring && x.seriesId).length, 5, 'T159: every time is one time of the series');
  assert.deepEqual(plants[1].can, { edit: true, move: true, remove: true, done: true }, 'T159: a later time can change on its own');
  const vit = by('Take vitamins');
  assert.equal(vit.length, 33, 'every day from Dec 1 to Jan 2');
  assert.equal(L.wall(vit.at(-1)!.start, TZ).slice(11), '08:00', 'the same wall time every day');
  assert.equal(by('Rent is due').length, 0, 'a bill\'s own reminder is the bill');
  // Bills: Dec 15 (and none in January, the range ends Jan 2).
  const rent = by('Rent');
  assert.deepEqual(rent.map((x) => x.start), ['2026-12-15']);
  assert.equal(rent[0].amountCents, 120000);
  assert.deepEqual(rent[0].can, { edit: true, move: true, remove: true, paid: true });
  // Dates.
  assert.equal(by('Anniversary with Sam')[0].start, '2026-12-08');
  const ana = by("Ana's birthday")[0];
  assert.equal(ana.start, '2026-12-10');
  assert.equal(ana.person, 'Ana');
  // Her plans, packages, trips.
  assert.equal(by('Ask how the interview went')[0].can.move, true);
  assert.equal(by('Books & Co (UPS)')[0].start, '2026-12-02');
  const trip = by('Lisbon')[0];
  assert.deepEqual([trip.start, trip.end, trip.allDay], ['2026-12-16', '2026-12-21', true]);
  assert.equal(by('TP 222').length, 1);
  assert.equal(by('Hotel').length, 0, 'a booking already in a calendar shows once, there');
  // Your day.
  assert.ok(d.blocks.some((b) => b.kind === 'work' && b.start === '2026-11-30T04:00:00.000Z' && b.end === '2026-11-30T12:00:00.000Z'), 'Sunday 10 PM to Monday 6 AM');
  assert.ok(d.blocks.some((b) => b.kind === 'sleep'));
  // The calendars list for the Add form, the kinds that can be added, today in her zone.
  assert.deepEqual(d.calendars.map((c) => c.id), ['google', 'ms_1', 'im_1', 'cl_1']);
  assert.equal(d.calendars.find((c) => c.id === 'cl_1')!.writable, false);
  assert.equal(d.today, '2026-11-29');
  assert.deepEqual(d.canAdd, ['task', 'reminder', 'bill'], 'no events while the calendar tools are off');
  // Sorted by time in her zone.
  const keys = d.items.map((x) => (x.allDay ? `${x.start}T00:00` : L.wall(x.start, TZ)));
  assert.deepEqual(keys, [...keys].sort());
  // Search words over a long range.
  const found = await buildCalendar(app, { from: '2026-11-01', to: '2027-11-01', q: 'oak' });
  assert.deepEqual(found.items.map((x) => x.title), ['Dentist']);
});

test('T95.7 one calendar failing doesn\'t hide the others; ranges are checked; repeats in a clock change', async (t) => {
  const { app } = setup(t);
  accounts(app, { failOutlook: true });
  const d = await buildCalendar(app, { from: '2026-12-01', to: '2026-12-07', fresh: true });
  assert.equal(d.calendars.find((c) => c.id === 'ms_1')!.error, 'Outlook said no');
  assert.ok(d.items.some((x) => x.title === 'Dentist'));
  assert.ok(!d.items.some((x) => x.title === 'Team sync'));
  assert.throws(() => cleanRange('2026-12-10', '2026-12-01', '2026-11-29'), /ends before/);
  assert.throws(() => cleanRange('2026-01-01', '2027-06-01', '2026-11-29'), /at most a year/);
  assert.deepEqual(cleanRange(undefined, undefined, '2026-11-29'), { from: '2026-11-29', to: '2027-01-09' });
  // A daily 9 AM over the November clock change stays 9 AM.
  const times = occurrences('2026-10-30T14:00:00.000Z', 'daily', Date.parse('2026-10-30T00:00:00Z'), Date.parse('2026-11-04T00:00:00Z'), TZ);
  assert.deepEqual(times.map((x) => L.wall(x, TZ).slice(11)), ['09:00', '09:00', '09:00', '09:00', '09:00']);
  assert.equal(times[3], '2026-11-02T15:00:00.000Z');
  // Weekdays skip the weekend; monthly on the 31st stays at the end of shorter months.
  assert.equal(occurrences('2026-12-04T15:00:00.000Z', 'weekdays', Date.parse('2026-12-04T00:00:00Z'), Date.parse('2026-12-09T00:00:00Z'), TZ).length, 3);
  assert.deepEqual(occurrences('2027-01-31T15:00:00.000Z', 'monthly', Date.parse('2027-01-01T00:00:00Z'), Date.parse('2027-04-01T00:00:00Z'), TZ).map((x) => L.dayKey(x, TZ)), ['2027-01-31', '2027-02-28', '2027-03-31']);
  // The demo: nothing outside the planner, nothing to add.
  const demo = await buildCalendar(app, { from: '2026-12-01', to: '2026-12-07', demo: true });
  assert.ok(!demo.items.some((x) => x.kind === 'event'));
  assert.deepEqual(demo.canAdd, []);
});

test('T95.8 a household member\'s calendar has no Google (the owner\'s sign-in) and a child gets no bills', async (t) => {
  const { app } = setup(t);
  accounts(app);
  (app.mailAccounts as unknown as { member: boolean }).member = true;
  (app as AppContext).member = {} as never;
  moneyStore(app).addBill({ name: 'Phone', amountCents: 3000, repeat: 'monthly', dueDay: 2, dueDate: null, autopay: true, leadDays: 3 });
  const d = await buildCalendar(app, { from: '2026-12-01', to: '2026-12-07', fresh: true });
  assert.ok(!d.items.some((x) => x.account === 'google'), 'no Google events for a member');
  assert.ok(d.items.some((x) => x.title === 'Team sync'), 'their own Outlook');
  assert.ok(d.items.some((x) => x.kind === 'bill'));
  (app as AppContext).family = { person: 'kid', people: () => [{ id: 'kid', name: 'Kid', child: { band: '8-12' } }], store: { events: () => [] }, tz: () => TZ } as never;
  const kid = await buildCalendar(app, { from: '2026-12-01', to: '2026-12-07' });
  assert.ok(!kid.items.some((x) => x.kind === 'bill'), 'a child sees no bills');
  assert.ok(!kid.canAdd.includes('bill'));
});

// ------------------------------------------------------------------ 3 · changes

async function serve(t: { after: (fn: () => void) => void }, app: TestApp) {
  const auth = new OwnerAuth(app.dataDir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  return async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json', origin: base.replace('/api', '') }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
}
function stubTool(name: string, calls: { name: string; args: Record<string, unknown> }[], out: (a: Record<string, unknown>) => string): Tool {
  return { defaultPermission: 'ask', spec: { name, description: name, parameters: { type: 'object', properties: {} } }, summarize: () => name, run: async (args) => (calls.push({ name, args }), out(args)) } as Tool;
}

test('T95.9 events change through her calendar tools (the person\'s click is the OK); a link calendar and a tool switched off refuse', async (t) => {
  const { app } = setup(t);
  accounts(app);
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  app.tools.add(stubTool('calendar_add', calls, (a) => `Added “${String(a.title)}” Dec 3 (event new1).`));
  app.tools.add(stubTool('calendar_update', calls, (a) => `Changed “x” (event ${String(a.id)}).`));
  app.tools.add(stubTool('calendar_remove', calls, () => 'Deleted.'));
  const req = await serve(t, app);
  const g = await req('GET', '/calendar?from=2026-12-01&to=2026-12-07');
  assert.equal(g.status, 200);
  const items = g.body.items as { title: string; can: Record<string, boolean>; readOnly?: string }[];
  assert.deepEqual(items.find((x) => x.title === 'Dentist')!.can, { edit: true, move: true, remove: true }, 'with the tools there, the main Google calendar can change');
  assert.deepEqual(items.find((x) => x.title === 'Yoga')!.can, { edit: true, move: true, remove: true }, 'CalDAV changes in place too (T150)');
  assert.deepEqual((g.body.canAdd as string[])[0], 'event');
  const add = await req('POST', '/calendar/events', { account: 'ms_1', title: 'Lunch', start: '2026-12-03T12:00', end: '2026-12-03T13:00', location: 'Café' });
  assert.equal(add.status, 201, JSON.stringify(add.body));
  assert.equal(add.body.id, 'new1');
  assert.deepEqual(calls.at(-1), { name: 'calendar_add', args: { account: 'ms_1', title: 'Lunch', start: '2026-12-03T12:00', end: '2026-12-03T13:00', location: 'Café' } });
  const mv = await req('PATCH', '/calendar/events', { account: 'google', id: 'g1', start: '2026-12-04T09:00', end: '2026-12-04T10:00' });
  assert.equal(mv.status, 200);
  assert.deepEqual(calls.at(-1), { name: 'calendar_update', args: { account: 'google', id: 'g1', start: '2026-12-04T09:00', end: '2026-12-04T10:00' } });
  const del = await req('DELETE', '/calendar/events', { account: 'im_1', id: 'i1' });
  assert.equal(del.status, 200);
  assert.deepEqual(calls.at(-1), { name: 'calendar_remove', args: { account: 'im_1', id: 'i1' } });
  // Refusals: a calendar added by link, an account she doesn't have, a bad time, a tool switched off.
  assert.equal((await req('POST', '/calendar/events', { account: 'cl_1', title: 'x', start: '2026-12-03' })).status, 409);
  assert.equal((await req('POST', '/calendar/events', { account: 'someone-else', title: 'x', start: '2026-12-03' })).status, 404);
  assert.equal((await req('POST', '/calendar/events', { account: 'ms_1', title: 'x', start: 'tomorrow' })).status, 400);
  app.settings.update({ toolPermissions: { calendar_remove: 'never' } } as never);
  const off = await req('DELETE', '/calendar/events', { account: 'google', id: 'g1' });
  assert.equal(off.status, 409);
  assert.match(String(off.body.error), /turned off/);
  assert.equal(calls.length, 3, 'nothing ran for the refusals');
  forgetCalendar(app);
});

test('T95.10 to-dos, reminders and bills move and change through their routes; Today follows', async (t) => {
  const { app } = setup(t);
  const req = await serve(t, app);
  const pl = app.planner!;
  const task = pl.addTask({ title: 'Send the forms', dueAt: '2026-12-02T23:30:00.000Z' });
  // A to-do moved to Friday at the same wall time (the old route takes a wall time in her zone).
  assert.equal((await req('PATCH', `/tasks/${task.id}`, { due: '2026-12-04T17:30' })).status, 200);
  assert.equal(pl.tasks({ status: 'all' })[0].dueAt, '2026-12-04T23:30:00.000Z');
  // Reminders: the new PATCH (words, time, repeat); place and "when it comes up" reminders are not here.
  const r = pl.addReminder({ text: 'Call Mom', dueAt: '2026-12-01T23:00:00.000Z' });
  const p1 = await req('PATCH', `/reminders/${r.id}`, { when: '2026-12-02T18:00', text: 'Call Mom back', repeat: 'weekly' });
  assert.equal(p1.status, 200, JSON.stringify(p1.body));
  assert.deepEqual([p1.body.dueAt, p1.body.text, p1.body.repeat], ['2026-12-03T00:00:00.000Z', 'Call Mom back', 'weekly']);
  assert.equal((await req('PATCH', `/reminders/${r.id}`, { repeat: 'hourly' })).status, 400);
  assert.equal((await req('PATCH', `/reminders/${r.id}`, { when: 'whenever' })).status, 400);
  pl.cancelReminder(r.id);
  assert.equal((await req('PATCH', `/reminders/${r.id}`, { text: 'x' })).status, 404, 'a cancelled reminder stays cancelled');
  // Bills: a monthly bill dragged to the 20th becomes due on the 20th; its reminder follows.
  const ms = moneyStore(app);
  const bill = ms.addBill({ name: 'Rent', amountCents: 120000, repeat: 'monthly', dueDay: 15, dueDate: null, autopay: false, leadDays: 3 });
  const b1 = await req('PATCH', `/money/bills/${bill.id}`, { due: '2026-12-20', amount: '1250.50', name: 'Rent (flat)' });
  assert.equal(b1.status, 200, JSON.stringify(b1.body));
  const saved = ms.bill(bill.id)!;
  assert.deepEqual([saved.dueDay, saved.amountCents, saved.name], [20, 125050, 'Rent (flat)']);
  assert.ok(saved.reminderId, 'the bill has its reminder again');
  assert.equal(pl.reminder(saved.reminderId!)!.dueAt, '2026-12-17T15:00:00.000Z', 'three days before, at 9 AM');
  const yearly = ms.addBill({ name: 'Car insurance', amountCents: null, repeat: 'yearly', dueDay: null, dueDate: '2027-03-01', autopay: false, leadDays: 3 });
  await req('PATCH', `/money/bills/${yearly.id}`, { due: '2027-03-10' });
  assert.equal(ms.bill(yearly.id)!.dueDate, '2027-03-10');
  assert.equal((await req('PATCH', `/money/bills/${bill.id}`, { due: 'soon' })).status, 400);
  // The calendar shows the moves.
  const d = await req('GET', '/calendar?from=2026-12-01&to=2026-12-31');
  const titles = (d.body.items as { title: string; start: string }[]).map((x) => `${x.title}@${x.start.slice(0, 10)}`);
  assert.ok(titles.includes('Send the forms@2026-12-04'));
  assert.ok(titles.includes('Rent (flat)@2026-12-20'));
});

test('T95.11 Google events change in place: calendar_update for Google, and the routed tool reaches it', async () => {
  const google = fakeGoogle({ primary: [] });
  const tools = createGoogleTools(google.g, () => TZ);
  const upd = tools.find((x) => x.spec.name === 'calendar_update')!;
  assert.equal(upd.defaultPermission, 'ask', 'changing an event asks first, like adding');
  const ctx = { workspaceDir: '.', signal: AbortSignal.timeout(5000), sandbox: { mode: 'none', network: true, detail: 'test' } } as ToolContext;
  const out = await upd.run({ id: 'g1abc', start: '2026-12-04T09:00', end: '2026-12-04T10:00' }, ctx);
  assert.match(String(out), /\(event g1abc\)/);
  const call = google.calls.at(-1)!;
  assert.equal(call.method, 'PATCH');
  assert.match(call.url, /calendars\/primary\/events\/g1abc$/);
  assert.deepEqual(call.body, { start: { dateTime: '2026-12-04T09:00:00', timeZone: TZ, date: null }, end: { dateTime: '2026-12-04T10:00:00', timeZone: TZ, date: null } });
  await upd.run({ id: 'g1abc', start: '2026-12-05', end: '2026-12-06' }, ctx);
  assert.deepEqual((google.calls.at(-1)!.body as { start: unknown }).start, { date: '2026-12-05', dateTime: null }, 'a date makes it all day');
  await assert.rejects(upd.run({ id: 'g1abc' }, ctx), /Nothing to change/);
  await assert.rejects(upd.run({ id: 'g1abc', start: 'Friday' }, ctx), /Give times like/);
  // Routed: account "google" goes to the Google tool (Outlook stays Graph).
  const accts = { member: false, list: () => [{ id: 'google', kind: 'google', provider: 'google', address: 'alex@example.com', calendar: true }], default: () => ({ id: 'google', kind: 'google', provider: 'google', address: 'alex@example.com', calendar: true }), resolve: () => ({ id: 'google', kind: 'google', provider: 'google', address: 'alex@example.com', calendar: true }), view: () => ({}), googleOf: () => google.g, provider: () => ({}) };
  const routed = routeCalendarTools(tools.filter((x) => x.spec.name.startsWith('calendar_')), accts as never, () => TZ).find((x) => x.spec.name === 'calendar_update')!;
  assert.equal(routed.isAvailable!(), true);
  assert.match(String(await routed.run({ id: 'g2xyz', title: 'Dentist (moved)', account: 'google' }, ctx)), /\(event g2xyz\)/);
  assert.deepEqual(google.calls.at(-1)!.body, { summary: 'Dentist (moved)' });
});
