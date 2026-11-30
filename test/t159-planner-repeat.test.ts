// T159: one time of the Planner's own repeating to-dos and reminders ("only this one", "this and later
// ones", "all of them") in the store, the calendar view, the routes and her todo/remind tools; the .ics
// export writes a series as one VEVENT with RRULE, EXDATE and RECURRENCE-ID overrides, read back by the
// calendar-link reader (round trip). Fakes only, fixed dates.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { buildCalendar, forgetCalendar } from '../src/calendar-view.ts';
import { linkEvents } from '../src/calendar-links.ts';
import { createPlannerTools, nextKept, PlannerStore } from '../src/planner.ts';
import { plannerScoped, PlannerRepeatError, timeOnDay } from '../src/planner-repeat.ts';
import { createSaraServer } from '../src/server.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

const L = await import(pathToFileURL(join(ROOT, 'web', 'calendar-logic.js')).href);
const TZ = 'America/Chicago';
const NOW = new Date('2026-11-30T15:00:00Z');
// Tuesdays at 09:00 Chicago (15:00Z in winter).
const TUE = (d: number) => new Date(Date.UTC(2026, 11, d, 15, 0)).toISOString();

function store(now = NOW) {
  const clock = { now: new Date(now) };
  const pl = new PlannerStore(new DatabaseSync(':memory:'), () => clock.now);
  pl.timeZone = () => TZ;
  return { pl, clock };
}

test('T159.1 only this one: a later time is skipped or ticked off; the first time moves the series on', () => {
  const { pl, clock } = store();
  const r = pl.addReminder({ text: 'Bins out', dueAt: TUE(1), repeat: 'weekly' });
  const out = plannerScoped(pl, 'reminder', r.id, TUE(15), 'one', { kind: 'remove' }, TZ);
  assert.match(out.what, /Skipped only the time on 2026-12-15 09:00/);
  assert.deepEqual(pl.reminder(r.id)!.skips, { [TUE(15)]: 'skip' });
  assert.equal(pl.reminder(r.id)!.dueAt, TUE(1), 'the series itself stays');
  // The reminder tick passes over the skipped time.
  clock.now = new Date(TUE(8));
  assert.equal(nextKept(TUE(8), 'weekly', new Date(TUE(8)), TZ, null, pl.reminder(r.id)!.skips)?.toISOString(), TUE(22));
  // The first time: the series moves on (no skip kept for it).
  plannerScoped(pl, 'reminder', r.id, TUE(1), 'one', { kind: 'remove' }, TZ);
  assert.equal(pl.reminder(r.id)!.dueAt, TUE(8));
  // A time that isn't one of its times is refused in plain words.
  assert.throws(() => plannerScoped(pl, 'reminder', r.id, TUE(9), 'one', { kind: 'remove' }, TZ), PlannerRepeatError);
  assert.throws(() => plannerScoped(pl, 'reminder', r.id, TUE(1), 'one', { kind: 'remove' }, TZ), /not one of the times/, 'a time before its first one');

  clock.now = new Date(NOW);
  const t = pl.addTask({ title: 'Water the plants', dueAt: TUE(1), repeat: 'weekly' });
  plannerScoped(pl, 'task', t.id, TUE(15), 'one', { kind: 'done' }, TZ);
  assert.deepEqual(pl.task(t.id)!.skips, { [TUE(15)]: 'done' });
  // Ticking off the first time works as before (next time), and passes over the time already done.
  pl.updateTask(t.id, { status: 'done' });
  assert.equal(pl.task(t.id)!.dueAt, TUE(8));
  plannerScoped(pl, 'task', t.id, TUE(8), 'one', { kind: 'done' }, TZ);
  assert.equal(pl.task(t.id)!.dueAt, TUE(22), 'Dec 15 was done on its own, so the next open time is Dec 22');
  assert.equal(pl.task(t.id)!.status, 'open');
});

test('T159.2 only this one with a change: a one-off copy at the new time; the series skips that time', () => {
  const { pl } = store();
  const t = pl.addTask({ title: 'Standup notes', dueAt: TUE(1), repeat: 'weekly', project: 'Work', notes: 'n' });
  const out = plannerScoped(pl, 'task', t.id, TUE(15), 'one', { kind: 'change', dueAt: new Date(Date.UTC(2026, 11, 16, 16)).toISOString(), title: 'Standup notes (moved)' }, TZ);
  const made = out.made as { id: number; title: string; dueAt: string; repeat: string; project: string | null };
  assert.equal(made.title, 'Standup notes (moved)');
  assert.equal(made.repeat, 'none');
  assert.equal(made.project, 'Work', 'the copy keeps the project');
  assert.equal(made.dueAt, '2026-12-16T16:00:00.000Z');
  assert.deepEqual(pl.task(t.id)!.skips, { [TUE(15)]: 'skip' });
  assert.equal(pl.task(t.id)!.title, 'Standup notes', 'the series keeps its words');
});

test('T159.3 this and later ones: the series ends there; a change starts a new series with the later skips', () => {
  const { pl } = store();
  const r = pl.addReminder({ text: 'Gym', dueAt: TUE(1), repeat: 'weekly' });
  plannerScoped(pl, 'reminder', r.id, TUE(29), 'one', { kind: 'remove' }, TZ);
  const out = plannerScoped(pl, 'reminder', r.id, TUE(15), 'following', { kind: 'change', dueAt: new Date(Date.UTC(2026, 11, 15, 17)).toISOString() }, TZ);
  const old = pl.reminder(r.id)!;
  assert.equal(old.untilAt, TUE(15));
  assert.equal(old.skips, undefined, 'the later skip went with the new series');
  const made = out.made as { id: number; dueAt: string; skips?: Record<string, string>; repeat: string };
  assert.equal(made.dueAt, '2026-12-15T17:00:00.000Z');
  assert.equal(made.repeat, 'weekly');
  assert.deepEqual(made.skips, { '2026-12-29T17:00:00.000Z': 'skip' }, 'moved with the series (11:00 now)');
  // The old series has no time from Dec 15 on: the tick ends it after Dec 8.
  assert.equal(nextKept(TUE(8), 'weekly', new Date(TUE(8)), TZ, null, old.skips, old.untilAt), null);
  // Removing this and later ones from the first time is all of them.
  plannerScoped(pl, 'reminder', made.id, made.dueAt, 'following', { kind: 'remove' }, TZ);
  assert.equal(pl.reminder(made.id)!.status, 'cancelled');
});

test('T159.4 all of them: every time moves by the same wall-clock amount, across a clock change', () => {
  const { pl } = store(new Date('2026-10-01T12:00:00Z'));
  // Weekly Tuesday 09:00 Chicago from Oct 27 (CDT, 14:00Z); the clocks go back on Nov 1.
  const r = pl.addReminder({ text: 'Call mom', dueAt: '2026-10-27T14:00:00.000Z', repeat: 'weekly' });
  plannerScoped(pl, 'reminder', r.id, '2026-11-17T15:00:00.000Z', 'one', { kind: 'remove' }, TZ);
  // Nov 10 (CST, 15:00Z) moved to 10:00 for all of them.
  plannerScoped(pl, 'reminder', r.id, '2026-11-10T15:00:00.000Z', 'all', { kind: 'change', dueAt: '2026-11-10T16:00:00.000Z' }, TZ);
  const now = pl.reminder(r.id)!;
  assert.equal(now.dueAt, '2026-10-27T15:00:00.000Z', 'Oct 27 at 10:00 CDT');
  assert.deepEqual(now.skips, { '2026-11-17T16:00:00.000Z': 'skip' }, 'the skipped time moved to 10:00 CST too');
  // Delete all: cancelled; a to-do is deleted.
  plannerScoped(pl, 'reminder', r.id, now.dueAt, 'all', { kind: 'remove' }, TZ);
  assert.equal(pl.reminder(r.id)!.status, 'cancelled');
  // A day named loosely finds its time.
  const t = pl.addTask({ title: 'Plants', dueAt: '2026-10-27T14:00:00.000Z', repeat: 'weekly' });
  assert.equal(timeOnDay(t, '2026-11-24T18:00:00.000Z', TZ), '2026-11-24T15:00:00.000Z');
  assert.equal(timeOnDay(t, '2026-11-25T18:00:00.000Z', TZ), undefined);
  plannerScoped(pl, 'task', t.id, t.dueAt!, 'all', { kind: 'done' }, TZ);
  assert.equal(pl.task(t.id)!.status, 'done', 'finished for good');
});

test('T159.5 an update keeps every row and setting: the new columns are added to an older database', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const file = join(dir, 'planner.db');
  const db = new DatabaseSync(file);
  const pl = new PlannerStore(db, () => NOW);
  const r = pl.addReminder({ text: 'Old one', dueAt: TUE(1), repeat: 'daily' });
  const task = pl.addTask({ title: 'Old to-do', dueAt: TUE(1), repeat: 'weekly' });
  // As a database from before T159: no new columns, the planner step at version 1.
  db.exec('ALTER TABLE reminders DROP COLUMN skips; ALTER TABLE reminders DROP COLUMN until_at; ALTER TABLE tasks DROP COLUMN skips; ALTER TABLE tasks DROP COLUMN until_at');
  db.prepare("UPDATE schema_versions SET version = 1 WHERE module = 'planner'").run();
  db.close();
  // A restart: the step runs once more and adds the columns; every row stays as it was.
  const db2 = new DatabaseSync(file);
  t.after(() => db2.close());
  const again = new PlannerStore(db2, () => NOW);
  const cols = (db2.prepare('PRAGMA table_info(reminders)').all() as { name: string }[]).map((c) => c.name);
  assert.ok(cols.includes('skips') && cols.includes('until_at'));
  const back = again.reminder(r.id)!;
  assert.deepEqual([back.text, back.dueAt, back.repeat, back.status, back.skips, back.untilAt], ['Old one', TUE(1), 'daily', 'pending', undefined, undefined]);
  const tb = again.task(task.id)!;
  assert.deepEqual([tb.title, tb.dueAt, tb.repeat, tb.status], ['Old to-do', TUE(1), 'weekly', 'open']);
});

test('T159.6 the calendar: every time of a repeating to-do or reminder can change; skipped ones leave, done ones show done', async (t) => {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date(NOW) };
  const app: TestApp = makeApp(dir, clock);
  app.settings.update({ ownerName: 'Alex', timeZone: TZ, disclosureAcceptedAt: NOW.toISOString() });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const pl = app.planner!;
  const task = pl.addTask({ title: 'Water the plants', dueAt: TUE(1), repeat: 'weekly' });
  const rem = pl.addReminder({ text: 'Bins out', dueAt: TUE(1), repeat: 'weekly' });
  const auth = new OwnerAuth(app.dataDir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const req = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json', origin: base.replace('/api', '') }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  // The routes: tick off Dec 15, skip the reminder's Dec 8, move its Dec 22 to 10:00 (only this one).
  assert.equal((await req('PATCH', `/tasks/${task.id}`, { status: 'done', occ: TUE(15), scope: 'one' })).status, 200);
  assert.equal((await req('DELETE', `/reminders/${rem.id}?occ=${encodeURIComponent(TUE(8))}&scope=one`)).status, 200);
  const moved = await req('PATCH', `/reminders/${rem.id}`, { when: '2026-12-22T10:00', occ: TUE(22), scope: 'one' });
  assert.equal(moved.status, 200);
  assert.match(String(moved.body.what), /Changed only the time/);
  assert.equal((await req('PATCH', `/reminders/${rem.id}`, { when: '2026-12-22T10:00', occ: TUE(23), scope: 'one' })).status, 400, 'not one of its times');
  forgetCalendar?.(app);
  const d = await buildCalendar(app, { from: '2026-12-01', to: '2026-12-31' });
  const plants = d.items.filter((x) => x.title === 'Water the plants');
  assert.equal(plants.length, 5);
  const dec15 = plants.find((x) => x.start === TUE(15))!;
  assert.equal(dec15.done, true, 'ticked off on its own');
  assert.deepEqual(dec15.can, {});
  assert.deepEqual(plants.find((x) => x.start === TUE(22))!.can, { edit: true, move: true, remove: true, done: true });
  assert.ok(plants.every((x) => x.recurring && x.occ && x.seriesId === `task:${task.id}`));
  const bins = d.items.filter((x) => x.title === 'Bins out');
  assert.deepEqual(bins.filter((x) => x.recurring).map((x) => x.start), [TUE(1), TUE(15), TUE(29)], 'Dec 8 skipped, Dec 22 is its own one-off now');
  assert.deepEqual(bins.filter((x) => !x.recurring).map((x) => x.start), ['2026-12-22T16:00:00.000Z']);
  // This and later ones from Dec 15 for the to-do: the series ends before it.
  assert.equal((await req('DELETE', `/tasks/${task.id}?occ=${encodeURIComponent(TUE(22))}&scope=following`)).status, 200);
  assert.equal(pl.task(task.id)!.untilAt, TUE(22));
  // A plain DELETE still deletes the whole thing.
  assert.equal((await req('DELETE', `/reminders/${rem.id}`)).status, 200);
  assert.equal(pl.reminder(rem.id)!.status, 'cancelled');
});

test('T159.7 her tools: skip, done, update and cancel one time with occurrence and scope', async () => {
  const { pl, clock } = store();
  const tools = createPlannerTools({ planner: pl, now: () => clock.now, timeZone: () => TZ });
  const ctx = { workspaceDir: '.', signal: new AbortController().signal } as unknown as ToolContext;
  const todo = (a: Record<string, unknown>) => tools.find((x) => x.spec.name === 'todo')!.run(a, ctx);
  const remind = (a: Record<string, unknown>) => tools.find((x) => x.spec.name === 'remind')!.run(a, ctx);
  const added = await todo({ action: 'add', title: 'Plants', due: '2026-12-01 09:00', repeat: 'weekly' });
  assert.match(added, /repeats weekly/);
  assert.match(await todo({ action: 'skip', id: 1, occurrence: '2026-12-15' }), /Skipped only the time on 2026-12-15 09:00/);
  assert.match(await todo({ action: 'done', id: 1, occurrence: '2026-12-22' }), /Ticked off only the time on 2026-12-22/);
  assert.match(await todo({ action: 'list' }), /1 later time skipped, 1 later time already done/);
  await assert.rejects(todo({ action: 'skip', id: 1, occurrence: '2026-12-16' }), /has no time on 2026-12-16/);
  await assert.rejects(todo({ action: 'skip', id: 1 }), /Give the occurrence/);

  await remind({ action: 'set', text: 'Gym', when: '2026-12-01 18:00', repeat: 'daily' });
  assert.match(await remind({ action: 'update', id: 1, occurrence: '2026-12-10', scope: 'following', when: '2026-12-10 19:00' }), /from 2026-12-10 18:00 on \(now #2\)/);
  assert.equal(pl.reminder(2)!.dueAt, '2026-12-11T01:00:00.000Z');
  assert.match(await remind({ action: 'cancel', id: 2, occurrence: '2026-12-12' }), /Skipped only/);
  assert.match(await remind({ action: 'update', id: 2, text: 'Gym (evening)' }), /Reminder #2 is now .*Gym \(evening\)/);
  assert.match(await remind({ action: 'list' }), /#1 .*ends before/);
});

// ------------------------------------------------------------------ the .ics export

const zoned = (day: string, hm: string) => L.fromWall(`${day}T${hm}`, TZ);
const startsOf = (ics: string, from: string, to: string) => linkEvents(ics, 'x', new Date(from), new Date(to)).map((e) => e.start).sort();

test('T159.8 .ics: a Planner series is one VEVENT with RRULE, EXDATE for skipped times and an override for one done', () => {
  // Weekly Tuesday 09:00 from Dec 1; Dec 15 skipped (missing), Dec 22 ticked off on its own.
  const days = ['2026-12-01', '2026-12-08', '2026-12-22', '2026-12-29'];
  const items = days.map((d) => ({ id: `task:7@${d}`, kind: 'task', title: 'Plants', start: zoned(d, '09:00'), allDay: false, source: 'Planner', repeat: 'weekly', recurring: true, occ: zoned(d, '09:00'), seriesId: 'task:7', done: d === '2026-12-22' }));
  const other = { id: 'event:google:a', kind: 'event', title: 'Lunch', start: '2026-12-03T18:00:00.000Z', end: '2026-12-03T19:00:00.000Z', allDay: false, source: 'me' };
  const ics = L.toIcs([...items, other], { name: 'Noetrel', now: NOW, tz: TZ });
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 3, 'the series, its one override and the lunch');
  assert.match(ics, /DTSTART;TZID=America\/Chicago:20261201T090000\r\nDTEND;TZID=America\/Chicago:20261201T093000\r\nRRULE:FREQ=WEEKLY;UNTIL=20261229T170000Z\r\nEXDATE;TZID=America\/Chicago:20261215T090000/);
  assert.match(ics, /RECURRENCE-ID;TZID=America\/Chicago:20261222T090000/);
  assert.equal((ics.match(/UID:task:7@sara/g) ?? []).length, 2, 'the override has the series\' UID');
  // Round trip: the reader gives the same times back.
  assert.deepEqual(startsOf(ics, '2026-12-01T00:00:00Z', '2027-01-15T00:00:00Z'), [...items.map((x) => x.start), other.start].sort());
  // Weekdays: BYDAY.
  const wk = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07'].map((d) => ({ id: `reminder:3@${d}`, kind: 'reminder', title: 'Stand up', start: zoned(d, '08:30'), allDay: false, source: 'Planner', repeat: 'weekdays', recurring: true, occ: zoned(d, '08:30'), seriesId: 'reminder:3' }));
  const ics2 = L.toIcs(wk, { now: NOW, tz: TZ });
  assert.match(ics2, /RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;UNTIL=/);
  assert.doesNotMatch(ics2, /EXDATE/);
  assert.deepEqual(startsOf(ics2, '2026-11-30T00:00:00Z', '2026-12-31T00:00:00Z'), wk.map((x) => x.start));
  // A monthly time after the 28th: T163 writes it as the month's last day (it was separate events before).
  const m31 = ['2026-12-31', '2027-01-31'].map((d) => ({ id: `task:9@${d}`, kind: 'task', title: 'Pay', start: zoned(d, '09:00'), allDay: false, source: 'Planner', repeat: 'monthly', recurring: true, occ: zoned(d, '09:00'), seriesId: 'task:9' }));
  assert.match(L.toIcs(m31, { now: NOW, tz: TZ }), /RRULE:FREQ=MONTHLY;BYMONTHDAY=-1;UNTIL=/);
});

test('T159.9 .ics: a calendar series (instances with a series id) gets its rule worked out; a moved time is an override', () => {
  // Google-style instances: Mon/Wed/Fri 07:00 for two weeks, Wed Dec 9 moved to 08:00, Fri Dec 11 cancelled.
  const days = ['2026-12-07', '2026-12-09', '2026-12-14', '2026-12-16', '2026-12-18', '2026-12-04'];
  const items = days.map((d) => {
    const orig = zoned(d, '07:00');
    const start = d === '2026-12-09' ? zoned(d, '08:00') : orig;
    return { id: `event:google:run_${d}`, kind: 'event', title: 'Run', start, end: new Date(Date.parse(start) + 3_600_000).toISOString(), allDay: false, source: 'me@gmail.com', recurring: true, seriesId: 'event:google:run', ...(start !== orig ? { originalStart: orig } : {}) };
  });
  const ics = L.toIcs(items, { now: NOW, tz: TZ });
  assert.match(ics, /RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=/);
  assert.match(ics, /EXDATE;TZID=America\/Chicago:20261211T070000/);
  assert.match(ics, /RECURRENCE-ID;TZID=America\/Chicago:20261209T070000\r\nDTSTART:20261209T140000Z/);
  assert.match(ics, /DTEND;TZID=America\/Chicago:20261204T080000/, 'the hour-long length');
  assert.deepEqual(startsOf(ics, '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z'), items.map((x) => x.start).sort());
  // All-day yearly-ish or scattered times don't make a rule: each goes in on its own.
  const odd = ['2026-12-01', '2026-12-02', '2026-12-20'].map((d) => ({ id: `event:o:${d}`, kind: 'event', title: 'Odd', start: d, end: L.addDays(d, 1), allDay: true, source: 'x', recurring: true, seriesId: 'event:o' }));
  const ics2 = L.toIcs(odd, { now: NOW, tz: TZ });
  assert.doesNotMatch(ics2, /RRULE/);
  assert.equal(ics2.match(/BEGIN:VEVENT/g).length, 3);
  // An all-day daily series: dates, UNTIL as a date.
  const daily = ['2026-12-24', '2026-12-25', '2026-12-26'].map((d) => ({ id: `event:h:${d}`, kind: 'event', title: 'Holidays off', start: d, end: L.addDays(d, 1), allDay: true, source: 'x', recurring: true, seriesId: 'event:h' }));
  const ics3 = L.toIcs(daily, { now: NOW, tz: TZ });
  assert.match(ics3, /DTSTART;VALUE=DATE:20261224\r\nDTEND;VALUE=DATE:20261225\r\nRRULE:FREQ=DAILY;UNTIL=20261226/);
  assert.deepEqual(startsOf(ics3, '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z'), daily.map((x) => x.start));
  assert.equal(L.seriesRule(['2026-12-01'], undefined), null, 'one time is no series');
});
