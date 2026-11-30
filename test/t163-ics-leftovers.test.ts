// T163: the leftovers of T145/T150/T159. The .ics export writes a VTIMEZONE for each zone it uses (read
// back by a strict RFC 5545 reader, test/ics-strict.ts, and compared with the runtime's zone data); monthly
// Planner times after the 28th and bills are one repeating event (BYMONTHDAY=-1 or BYSETPOS); a moved
// all-day calendar time is exported at its moved date; the calendar-link reader reads those rules back;
// and a coding session that went on after it was brought in gets its new messages on the next Bring in.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import type { AppContext } from '../src/chat.ts';
import { buildCalendar, forgetCalendar } from '../src/calendar-view.ts';
import { expandRule, linkEvents } from '../src/calendar-links.ts';
import { moneyStore } from '../src/money/store.ts';
import { createSaraServer } from '../src/server.ts';
import { parseStrict, zoneOffset } from './ics-strict.ts';
import { makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';
import { CC_SESSION, claudeCodeSession, codexSession } from './t117-session-fixtures.ts';

const L = await import(pathToFileURL(join(ROOT, 'web', 'calendar-logic.js')).href);
const TZ = 'America/Chicago';
const NOW = new Date('2026-11-30T15:00:00Z');
const startsOf = (ics: string, from: string, to: string) => linkEvents(ics, 'x', new Date(from), new Date(to)).map((e) => e.start).sort();
const zoned = (day: string, hm: string, tz = TZ) => L.fromWall(`${day}T${hm}`, tz);
const series = (days: string[], o: { tz?: string; hm?: string; kind?: string; repeat?: string; id?: string } = {}) =>
  days.map((d) => {
    const at = zoned(d, o.hm ?? '09:00', o.tz);
    return { id: `${o.kind ?? 'task'}:${o.id ?? '1'}@${d}`, kind: o.kind ?? 'task', title: 'Pay rent', start: at, allDay: false, source: 'Planner', repeat: o.repeat ?? 'monthly', recurring: true, occ: at, seriesId: `${o.kind ?? 'task'}:${o.id ?? '1'}` };
  });
/** The zone's offset for a wall time, from the runtime's zone data. */
const intlOffset = (w: string, tz: string) => (Date.parse(`${w}:00Z`) - Date.parse(L.fromWall(w, tz))) / 60_000;
const icsWall = (w: string) => `${w.replace(/[-:]/g, '')}00`;

test('T163.1 VTIMEZONE: every zone used gets one, a strict reader takes the file, and its offsets match the zone data', () => {
  for (const tz of ['America/Chicago', 'Europe/Berlin', 'Australia/Sydney', 'Asia/Kolkata', 'Asia/Kathmandu', 'America/Sao_Paulo']) {
    // A weekly series over two years (Sao Paulo: across 2019, when it stopped daylight saving).
    const first = tz === 'America/Sao_Paulo' ? '2018-06-04' : '2026-12-07';
    const days = Array.from({ length: 100 }, (_, i) => L.addDays(first, 7 * i));
    const ics = L.toIcs(series(days, { tz, kind: 'reminder', repeat: 'weekly' }), { now: NOW, tz });
    const cal = parseStrict(ics);
    const zones = cal.comps.filter((c) => c.name === 'VTIMEZONE');
    assert.equal(zones.length, 1, tz);
    assert.match(ics, new RegExp(`BEGIN:VTIMEZONE\\r\\nTZID:${tz.replace('/', '\\/')}\\r\\n`));
    assert.ok(ics.indexOf('END:VTIMEZONE') < ics.indexOf('BEGIN:VEVENT'), 'before the events');
    // Noon on every day the file covers (and the year around it): the VTIMEZONE says what the zone data says.
    for (let d = L.addDays(first, -200); d <= L.addDays(days.at(-1), 200); d = L.addDays(d, 3)) {
      assert.equal(zoneOffset(cal, tz, icsWall(`${d}T12:00`)), intlOffset(`${d}T12:00`, tz), `${tz} ${d}`);
    }
  }
  // The rules a zone keeps are written as yearly rules; a zone without changes is one STANDARD part.
  const chi = L.vtimezone('America/Chicago', 2026, 2028).join('\n');
  assert.match(chi, /BEGIN:STANDARD\nDTSTART:20251102T020000\nRRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU\nTZOFFSETFROM:-0500\nTZOFFSETTO:-0600\nEND:STANDARD/);
  assert.match(chi, /RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU\nTZOFFSETFROM:-0600\nTZOFFSETTO:-0500/);
  assert.match(L.vtimezone('Europe/Berlin', 2026, 2027).join('\n'), /RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU\nTZOFFSETFROM:\+0200\nTZOFFSETTO:\+0100/);
  assert.deepEqual(L.vtimezone('Asia/Kolkata', 2026, 2027), ['BEGIN:VTIMEZONE', 'TZID:Asia/Kolkata', 'BEGIN:STANDARD', 'DTSTART:20250101T000000', 'TZOFFSETFROM:+0530', 'TZOFFSETTO:+0530', 'END:STANDARD', 'END:VTIMEZONE']);
  // Right at the change: 01:30 is still standard time, 03:30 daylight time (Chicago, 2026-03-08).
  const cal = parseStrict(L.toIcs(series(['2026-03-02', '2026-03-09'], { kind: 'reminder', repeat: 'weekly' }), { now: NOW, tz: TZ }));
  assert.equal(zoneOffset(cal, TZ, '20260308T013000'), -360);
  assert.equal(zoneOffset(cal, TZ, '20260308T033000'), -300);
  // All-day and UTC-only files need none.
  assert.doesNotMatch(L.toIcs([{ id: 'event:a', kind: 'event', title: 'Lunch', start: '2026-12-03T18:00:00.000Z', allDay: false }], { now: NOW, tz: TZ }), /VTIMEZONE/);
  // A zone the browser doesn't know: the times go in UTC, no TZID and no VTIMEZONE.
  const bad = L.toIcs(series(['2026-12-01', '2026-12-08'], { kind: 'reminder', repeat: 'weekly' }), { now: NOW, tz: 'Nowhere/Land' });
  parseStrict(bad);
  assert.doesNotMatch(bad, /TZID|VTIMEZONE/);
});

test('T163.2 the strict reader is strict: a TZID without its VTIMEZONE, a bad rule, a long line or LF endings fail', () => {
  const ok = L.toIcs(series(['2026-12-01', '2026-12-08'], { kind: 'reminder', repeat: 'weekly' }), { now: NOW, tz: TZ });
  parseStrict(ok);
  assert.throws(() => parseStrict(ok.replace(/BEGIN:VTIMEZONE[\s\S]*END:VTIMEZONE\r\n/, '')), /no VTIMEZONE for America\/Chicago/);
  assert.throws(() => parseStrict(ok.replace('RRULE:FREQ=WEEKLY', 'RRULE:FREQ=WEEKLY;BYSETPOS=-1')), /BYSETPOS without/);
  assert.throws(() => parseStrict(ok.replace(/UNTIL=(\d{8}T\d{6})Z/, 'UNTIL=$1')), /UNTIL must be UTC/);
  assert.throws(() => parseStrict(ok.replace(/\r\n/g, '\n')), /CRLF/);
  assert.throws(() => parseStrict(ok.replace('SUMMARY:Pay rent', `SUMMARY:${'x'.repeat(80)}`)), /75 octets/);
  assert.throws(() => parseStrict(ok.replace('DTEND;TZID=America/Chicago:20261201T093000', 'DTEND;VALUE=DATE:20261202')), /DTEND is not a DATE-TIME/);
});

test('T163.3 monthly after the 28th: one repeating event (the 31st is the last day; the 29th/30th the last of 28…n); read back the same', () => {
  // The 31st, timed (Dec–Feb: no clock change, so the UTC-stepping link reader reads it exactly).
  const m31 = series(['2026-12-31', '2027-01-31', '2027-02-28']);
  const ics = L.toIcs(m31, { now: NOW, tz: TZ });
  parseStrict(ics);
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 1);
  assert.match(ics, /DTSTART;TZID=America\/Chicago:20261231T090000\r\nDTEND;TZID=America\/Chicago:20261231T093000\r\nRRULE:FREQ=MONTHLY;BYMONTHDAY=-1;UNTIL=20270228T170000Z\r\n/);
  assert.deepEqual(startsOf(ics, '2026-12-01T00:00:00Z', '2027-04-01T00:00:00Z'), m31.map((x) => x.start));
  // The 30th (a zone without clock changes): Feb gets its last day, the rest the 30th.
  const m30 = series(['2027-01-30', '2027-02-28', '2027-03-30', '2027-04-30', '2027-05-30'], { tz: 'Asia/Kolkata' });
  const ics30 = L.toIcs(m30, { now: NOW, tz: 'Asia/Kolkata' });
  parseStrict(ics30);
  assert.match(ics30, /RRULE:FREQ=MONTHLY;BYMONTHDAY=28,29,30;BYSETPOS=-1;UNTIL=/);
  assert.deepEqual(startsOf(ics30, '2027-01-01T00:00:00Z', '2027-07-01T00:00:00Z'), m30.map((x) => x.start));
  // The 29th in a leap year and the next: Feb 29, then Feb 28.
  const m29 = series(['2028-01-29', '2028-02-29', '2028-03-29', '2029-01-29', '2029-02-28'], { tz: 'Asia/Kolkata' });
  const ics29 = L.toIcs(m29, { now: NOW, tz: 'Asia/Kolkata' });
  assert.match(ics29, /BYMONTHDAY=28,29;BYSETPOS=-1/);
  assert.match(ics29, /EXDATE;TZID=Asia\/Kolkata:20280429T090000,/, 'the times left out between');
  assert.deepEqual(startsOf(ics29, '2028-01-01T00:00:00Z', '2029-04-01T00:00:00Z'), m29.map((x) => x.start));
  // Up to the 28th stays a plain monthly rule; days that don't fit the month-end rule go in one by one.
  assert.match(L.toIcs(series(['2026-12-15', '2027-01-15']), { now: NOW, tz: TZ }), /RRULE:FREQ=MONTHLY;UNTIL=/);
  assert.equal(L.toIcs(series(['2026-12-30', '2027-01-29']), { now: NOW, tz: TZ }).match(/BEGIN:VEVENT/g).length, 2);
  // A calendar's own series on the 31st skips the shorter months (as Google does): a plain monthly rule.
  const g31 = ['2026-12-31', '2027-01-31', '2027-03-31'].map((d) => ({ id: `event:g:${d}`, kind: 'event', title: 'Close the books', start: d, end: L.addDays(d, 1), allDay: true, recurring: true, seriesId: 'event:g:books' }));
  const icsG = L.toIcs(g31, { now: NOW, tz: TZ });
  assert.match(icsG, /RRULE:FREQ=MONTHLY;UNTIL=20270331\r\n/);
  assert.deepEqual(startsOf(icsG, '2026-12-01T00:00:00Z', '2027-05-01T00:00:00Z'), g31.map((x) => x.start));
});

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date(NOW) });
  app.settings.update({ ownerName: 'Alex', timeZone: TZ, disclosureAcceptedAt: NOW.toISOString() });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return app;
}

test('T163.4 bills: a monthly bill on the 31st is one all-day repeating event (paid time as its own); a one-off stays one', async (t) => {
  const app = setup(t);
  const ms = moneyStore(app as unknown as AppContext);
  const rent = ms.addBill({ name: 'Rent; flat 2', amountCents: 120000, repeat: 'monthly', dueDay: 31, dueDate: null, autopay: false, leadDays: 3 });
  ms.addBill({ name: 'Plumber', amountCents: 9000, repeat: 'once', dueDay: null, dueDate: '2026-12-20', autopay: false, leadDays: 1 });
  forgetCalendar(app as unknown as AppContext);
  const d = await buildCalendar(app as unknown as AppContext, { from: '2026-12-01', to: '2027-04-30' });
  const bills = d.items.filter((x) => x.kind === 'bill');
  const rents = bills.filter((x) => x.ref === rent.id);
  assert.deepEqual(rents.map((x) => x.start), ['2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  assert.ok(rents.every((x) => x.seriesId === `bill:${rent.id}`));
  assert.equal(bills.find((x) => x.title === 'Plumber')!.seriesId, undefined);
  // As the Download button does: later times of a bill go in with their series.
  const items = bills.filter((x) => !x.series || x.seriesId).map((x) => (x.start === '2027-01-31' ? { ...x, done: true } : x));
  const ics = L.toIcs(items, { now: NOW, tz: TZ });
  const cal = parseStrict(ics);
  assert.equal(cal.comps.filter((c) => c.name === 'VEVENT').length, 3, 'the rent series, its paid January, the plumber');
  assert.match(ics, /DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101\r\nRRULE:FREQ=MONTHLY;BYMONTHDAY=-1;UNTIL=20270430\r\n/);
  assert.match(ics, /RECURRENCE-ID;VALUE=DATE:20270131\r\nDTSTART;VALUE=DATE:20270131/);
  assert.match(ics, /SUMMARY:Rent\\; flat 2/);
  assert.doesNotMatch(ics, /VTIMEZONE/, 'all-day only');
  assert.deepEqual(startsOf(ics, '2026-12-01T00:00:00Z', '2027-05-01T00:00:00Z'), ['2026-12-20', ...rents.map((x) => x.start)].sort());
  // A yearly bill: its times make a yearly rule.
  const yr = ['2027-03-01', '2028-03-01'].map((day) => ({ id: `bill:9@${day}`, kind: 'bill', title: 'Car insurance', start: day, end: L.addDays(day, 1), allDay: true, repeat: 'yearly', seriesId: 'bill:9' }));
  assert.match(L.toIcs(yr, { now: NOW, tz: TZ }), /RRULE:FREQ=YEARLY;UNTIL=20280301/);
});

test('T163.5 a moved all-day time of a calendar series keeps where it was (Google/CalDAV date, Outlook instant) and exports at its moved date', async (t) => {
  const app = setup(t);
  // Bin day, Fridays; the Dec 18 one moved to Saturday Dec 19. One account gives the date (Google, CalDAV),
  // the other an instant (Outlook: midnight in the zone, as UTC).
  const fri = ['2026-12-04', '2026-12-11', '2026-12-18', '2026-12-25'];
  const events = (instant: boolean) =>
    fri.map((d) => ({ id: `bin_${d}`, title: 'Bin day', start: d === '2026-12-18' ? '2026-12-19' : d, end: L.addDays(d === '2026-12-18' ? '2026-12-19' : d, 1), allDay: true, recurring: true, series: 'bins', originalStart: instant ? L.fromWall(`${d}T00:00`, TZ) : d }));
  app.mailAccounts = {
    member: false,
    list: () => [
      { id: 'im_1', kind: 'imap', provider: 'icloud', address: 'alex@icloud.com', calendar: true },
      { id: 'ms_1', kind: 'microsoft', provider: 'microsoft', address: 'alex@work.com', calendar: true },
    ],
    provider: (id: string) => ({ calendar: { events: async () => events(id === 'ms_1') } }),
    default: () => undefined,
    view: () => ({}),
  } as never;
  forgetCalendar(app as unknown as AppContext);
  const d = await buildCalendar(app as unknown as AppContext, { from: '2026-12-01', to: '2026-12-31' });
  for (const acct of ['im_1', 'ms_1']) {
    const bins = d.items.filter((x) => x.account === acct);
    assert.equal(bins.length, 4);
    const moved = bins.find((x) => x.start === '2026-12-19')!;
    assert.equal(moved.originalStart, '2026-12-18', acct);
    assert.ok(bins.filter((x) => x !== moved).every((x) => x.originalStart === undefined), 'unmoved ones have none');
    const ics = L.toIcs(bins, { now: NOW, tz: TZ });
    parseStrict(ics);
    assert.match(ics, /DTSTART;VALUE=DATE:20261204\r\nDTEND;VALUE=DATE:20261205\r\nRRULE:FREQ=WEEKLY;UNTIL=20261225\r\n/);
    assert.match(ics, /RECURRENCE-ID;VALUE=DATE:20261218\r\nDTSTART;VALUE=DATE:20261219\r\nDTEND;VALUE=DATE:20261220/);
    assert.deepEqual(startsOf(ics, '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z'), ['2026-12-04', '2026-12-11', '2026-12-19', '2026-12-25']);
  }
});

test('T163.6 the calendar-link reader: monthly BYMONTHDAY (negative too) and BYSETPOS', () => {
  const day = (s: string) => new Date(`${s}T09:00:00.000Z`);
  const iso = (list: Date[]) => list.map((x) => x.toISOString().slice(0, 10));
  const from = day('2027-01-01');
  const to = day('2027-07-01');
  assert.deepEqual(iso(expandRule(day('2027-01-31'), 'FREQ=MONTHLY;BYMONTHDAY=-1', from, to)), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31', '2027-06-30']);
  assert.deepEqual(iso(expandRule(day('2027-01-30'), 'FREQ=MONTHLY;BYMONTHDAY=28,29,30;BYSETPOS=-1', from, to)), ['2027-01-30', '2027-02-28', '2027-03-30', '2027-04-30', '2027-05-30', '2027-06-30']);
  assert.deepEqual(iso(expandRule(day('2027-01-01'), 'FREQ=MONTHLY;BYMONTHDAY=1,15;COUNT=3', from, to)), ['2027-01-01', '2027-01-15', '2027-02-01']);
  assert.deepEqual(iso(expandRule(day('2027-01-15'), 'FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=15;UNTIL=20270515T090000Z', from, to)), ['2027-01-15', '2027-03-15', '2027-05-15']);
  // The time of day stays.
  assert.equal(expandRule(day('2027-01-31'), 'FREQ=MONTHLY;BYMONTHDAY=-1', from, to)[1].toISOString(), '2027-02-28T09:00:00.000Z');
});

// ---------------------------------------------------------------- a session that went on

function server(t: { after: (fn: () => void | Promise<void>) => void }) {
  const { dir, cleanup } = tempDir();
  const clock = { now: NOW };
  const app = makeApp(dir, clock);
  app.settings.update({ ownerName: 'Alex', disclosureAcceptedAt: NOW.toISOString() });
  const auth = new OwnerAuth(dir, () => clock.now);
  const token = auth.newToken!;
  const srv = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
  t.after(async () => {
    app.historyImport?.stop();
    await new Promise<void>((r) => srv.close(() => r()));
    app.store.close();
    cleanup();
  });
  const ready = new Promise<string>((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(srv.address() as AddressInfo).port}`)));
  const call = async (path: string, method = 'GET', body?: unknown, raw?: Buffer) =>
    (await fetch(`${await ready}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(raw ? { 'content-type': 'application/octet-stream' } : body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: raw ? new Uint8Array(raw) : body !== undefined ? JSON.stringify(body) : undefined,
    })).json();
  const bring = async (file: string) => {
    const pv = await call('/history-import/preview', 'POST', undefined, Buffer.from(file));
    const st = pv.conversations - pv.already > 0 ? await call('/history-import/run', 'POST', { id: pv.id, options: { learn: false } }) : undefined;
    return { pv, st };
  };
  return { app, bring };
}

const ccBase = { cwd: '/home/dev/projects/todo-api', sessionId: CC_SESSION, version: '1.0.0', isSidechain: false };
const ccLine = (o: Record<string, unknown>) => `${JSON.stringify({ ...ccBase, ...o })}\n`;

test('T163.7 Bring in again: a Claude Code session that went on gets its new messages, once; the chat keeps what was said here', async (t) => {
  const { app, bring } = server(t);
  const first = claudeCodeSession();
  assert.equal((await bring(first)).st.imported, 1);
  const conv = app.store.listConversations().find((c) => c.channel === 'import-claudecode')!;
  const before = app.store.messages(conv.id).map((m) => [m.role, m.content]);
  assert.equal(before.length, 4);
  // The person went on in the chat here.
  app.store.addMessage(conv.id, 'user', 'Noted here: ship it Friday.');
  // The session went on: her last reply grew (a step), a new question and answer (one with a key).
  const grown =
    first +
    ccLine({ type: 'assistant', uuid: 'a4b', parentUuid: 'a4', timestamp: '2026-11-20T10:05:03.000Z', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_9', name: 'Bash', input: { command: 'git status' } }] } }) +
    ccLine({ type: 'user', uuid: 'u3', parentUuid: 'a4b', timestamp: '2026-11-22T08:00:00.000Z', message: { role: 'user', content: `Now add a README. Deploy key: sk-ant-api03-${'y'.repeat(40)}` } }) +
    ccLine({ type: 'assistant', uuid: 'a5', parentUuid: 'u3', timestamp: '2026-11-22T08:00:05.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'README added.' }] } });
  const { pv, st } = await bring(grown);
  assert.equal(pv.grown, 1);
  assert.equal(pv.already, 0, 'not skipped: it has new messages');
  assert.equal(st.imported, 0);
  assert.equal(st.updated, 1);
  assert.match(st.message, /1 already here got their new messages/);
  const after = app.store.messages(conv.id);
  assert.equal(after.length, 4 + 1 + 2, 'two new ones, the note from here kept, nothing twice');
  assert.equal(after[4].content, 'Noted here: ship it Friday.');
  assert.match(after[3].content, /^Any time\.\n\nSteps \(1\): Bash: git status$/, 'her last reply got its new step');
  assert.deepEqual(after.slice(5).map((m) => [m.role, m.createdAt]), [['user', '2026-11-22T08:00:00.000Z'], ['assistant', '2026-11-22T08:00:05.000Z']]);
  assert.ok(after.slice(5).every((m) => m.meta?.importedFrom === 'claudecode'));
  assert.ok(!JSON.stringify(after).includes('sk-ant-api03-'), 'scrubbed like the first time');
  assert.equal(app.store.listConversations().filter((c) => c.channel === 'import-claudecode').length, 1, 'the same chat');
  // Again with nothing new: already here, nothing added.
  const again = await bring(grown);
  assert.equal(again.pv.grown, 0);
  assert.equal(again.pv.already, 1);
  assert.equal(again.st, undefined);
  assert.equal(app.store.messages(conv.id).length, 7);
  // An older copy of the file (fewer lines) adds nothing and takes nothing away.
  assert.equal((await bring(first)).pv.already, 1);
  assert.equal(app.store.messages(conv.id).length, 7);
});

test('T163.8 Bring in again: a Codex session that went on; a rewritten session (no line in common) is left as it is', async (t) => {
  const { app, bring } = server(t);
  const first = codexSession();
  await bring(first);
  const conv = app.store.listConversations().find((c) => c.channel === 'import-codex')!;
  const n = app.store.messages(conv.id).length;
  const ts = (s: number) => `2026-11-21T09:00:${String(s).padStart(2, '0')}.000Z`;
  const more = [
    { timestamp: ts(1), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'And a --verbose flag.' }] } },
    { timestamp: ts(2), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Added --verbose.' }] } },
  ];
  const { pv, st } = await bring(first + more.map((l) => `${JSON.stringify(l)}\n`).join(''));
  assert.equal(pv.grown, 1);
  assert.equal(st.updated, 1);
  const msgs = app.store.messages(conv.id);
  assert.equal(msgs.length, n + 2);
  assert.deepEqual(msgs.slice(-2).map((m) => m.content), ['And a --verbose flag.', 'Added --verbose.']);
  assert.ok(Date.parse(app.store.getConversation(conv.id)!.updatedAt) >= Date.parse(ts(2)), 'the chat moves up with its new messages');
  // The same session id with other times throughout: nothing lines up, nothing is added.
  const rewritten = first.replace(/2026-11-21T08/g, '2026-11-25T08');
  const r = await bring(rewritten);
  assert.equal(r.pv.grown, 0);
  assert.equal(r.pv.already, 1);
  assert.equal(app.store.messages(conv.id).length, n + 2);
});

// ---------------------------------------------------------------- the link reader on the zone's wall clock

const vcal = (head: string[], ...events: string[][]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//t//t//EN', ...head, ...events.flatMap((e) => ['BEGIN:VEVENT', 'DTSTAMP:20261101T000000Z', ...e, 'END:VEVENT']), 'END:VCALENDAR', ''].join('\r\n');
const starts = (ics: string, from: string, to: string, tz?: string) => linkEvents(ics, 'x', new Date(from), new Date(to), 500, tz).map((e) => e.start);
const walls = (list: string[], tz: string) => list.map((s) => L.wall(s, tz));

test('T163.9 calendar links: a timed series keeps its wall-clock time across US and EU clock changes', () => {
  // US: Tuesdays 09:00 Chicago across Nov 1 2026 (back) and Mar 14 2027 (forward).
  const chi = vcal([], ['UID:chi', 'SUMMARY:Standup', 'DTSTART;TZID=America/Chicago:20261020T090000', 'DTEND;TZID=America/Chicago:20261020T091500', 'RRULE:FREQ=WEEKLY;BYDAY=TU']);
  assert.deepEqual(starts(chi, '2026-10-20T00:00:00Z', '2026-11-11T00:00:00Z'), ['2026-10-20T14:00:00.000Z', '2026-10-27T14:00:00.000Z', '2026-11-03T15:00:00.000Z', '2026-11-10T15:00:00.000Z']);
  assert.deepEqual(starts(chi, '2027-03-08T00:00:00Z', '2027-03-24T00:00:00Z'), ['2027-03-09T15:00:00.000Z', '2027-03-16T14:00:00.000Z', '2027-03-23T14:00:00.000Z']);
  const ev = linkEvents(chi, 'x', new Date('2026-11-03T00:00:00Z'), new Date('2026-11-04T00:00:00Z'))[0];
  assert.equal(ev.end, '2026-11-03T15:15:00.000Z', 'the length stays');
  // EU: daily 08:00 Berlin across Oct 25 2026 and Mar 28 2027.
  const ber = vcal([], ['UID:ber', 'SUMMARY:Run', 'DTSTART;TZID=Europe/Berlin:20261023T080000', 'RRULE:FREQ=DAILY']);
  assert.deepEqual(starts(ber, '2026-10-23T00:00:00Z', '2026-10-27T00:00:00Z'), ['2026-10-23T06:00:00.000Z', '2026-10-24T06:00:00.000Z', '2026-10-25T07:00:00.000Z', '2026-10-26T07:00:00.000Z']);
  assert.deepEqual(walls(starts(ber, '2027-03-26T00:00:00Z', '2027-03-31T00:00:00Z'), 'Europe/Berlin'), ['2027-03-26T08:00', '2027-03-27T08:00', '2027-03-28T08:00', '2027-03-29T08:00', '2027-03-30T08:00']);
  // A New York series across both spring changes (US Mar 14, EU Mar 28): 09:00 in New York the whole way,
  // so for an owner in London it is 14:00, then 13:00 for two weeks, then 14:00 again.
  const ny = vcal([], ['UID:ny', 'SUMMARY:Call', 'DTSTART;TZID=America/New_York:20270301T090000', 'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=6']);
  const nyStarts = starts(ny, '2027-03-01T00:00:00Z', '2027-05-01T00:00:00Z', 'Europe/London');
  assert.deepEqual(walls(nyStarts, 'America/New_York').map((w) => w.slice(11)), Array(6).fill('09:00'));
  assert.deepEqual(walls(nyStarts, 'Europe/London').map((w) => w.slice(11)), ['14:00', '14:00', '13:00', '13:00', '14:00', '14:00']);
  // Monthly and yearly in the zone too.
  const mon = vcal([], ['UID:m', 'SUMMARY:Rent', 'DTSTART;TZID=Europe/Berlin:20261015T090000', 'RRULE:FREQ=MONTHLY;COUNT=7']);
  assert.ok(walls(starts(mon, '2026-10-01T00:00:00Z', '2027-06-01T00:00:00Z'), 'Europe/Berlin').every((w) => w.endsWith('T09:00')));
  // EXDATE and RECURRENCE-ID after the change match exactly (no hour of slack needed).
  const ex = vcal([], ['UID:e', 'SUMMARY:Standup', 'DTSTART;TZID=America/Chicago:20261027T090000', 'RRULE:FREQ=WEEKLY;COUNT=4', 'EXDATE;TZID=America/Chicago:20261103T090000'], ['UID:e', 'SUMMARY:Standup late', 'RECURRENCE-ID;TZID=America/Chicago:20261110T090000', 'DTSTART;TZID=America/Chicago:20261110T110000']);
  assert.deepEqual(starts(ex, '2026-10-01T00:00:00Z', '2026-12-01T00:00:00Z'), ['2026-10-27T14:00:00.000Z', '2026-11-10T17:00:00.000Z', '2026-11-17T15:00:00.000Z']);
  // UNTIL in UTC is an instant: the last time is kept, the next is not.
  const until = vcal([], ['UID:u', 'SUMMARY:x', 'DTSTART;TZID=America/Chicago:20261027T090000', 'RRULE:FREQ=WEEKLY;UNTIL=20261110T150000Z']);
  assert.deepEqual(starts(until, '2026-10-01T00:00:00Z', '2026-12-01T00:00:00Z'), ['2026-10-27T14:00:00.000Z', '2026-11-03T15:00:00.000Z', '2026-11-10T15:00:00.000Z']);
  // A UTC start steps in UTC (that's what it says).
  const utc = vcal(['X-WR-TIMEZONE:America/Chicago'], ['UID:z', 'SUMMARY:x', 'DTSTART:20261027T140000Z', 'RRULE:FREQ=WEEKLY;COUNT=2']);
  assert.deepEqual(starts(utc, '2026-10-01T00:00:00Z', '2026-12-01T00:00:00Z'), ['2026-10-27T14:00:00.000Z', '2026-11-03T14:00:00.000Z']);
});

test('T163.10 calendar links: floating times are in the calendar\'s X-WR-TIMEZONE, else the owner\'s zone; Windows zone names read too', () => {
  const ev = ['UID:f', 'SUMMARY:Swim', 'DTSTART:20261023T080000', 'DTEND:20261023T090000', 'RRULE:FREQ=DAILY;COUNT=4'];
  const withX = vcal(['X-WR-TIMEZONE:Europe/Berlin'], ev);
  assert.deepEqual(walls(starts(withX, '2026-10-01T00:00:00Z', '2026-11-01T00:00:00Z', 'America/Chicago'), 'Europe/Berlin').map((w) => w.slice(11)), Array(4).fill('08:00'));
  const bare = vcal([], ev);
  const own = starts(bare, '2026-10-01T00:00:00Z', '2026-11-01T00:00:00Z', 'Europe/Berlin');
  assert.deepEqual(own, ['2026-10-23T06:00:00.000Z', '2026-10-24T06:00:00.000Z', '2026-10-25T07:00:00.000Z', '2026-10-26T07:00:00.000Z']);
  assert.equal(linkEvents(bare, 'x', new Date('2026-10-25T00:00:00Z'), new Date('2026-10-26T00:00:00Z'), 500, 'Europe/Berlin')[0].end, '2026-10-25T08:00:00.000Z');
  // No zone anywhere: as before (UTC).
  assert.equal(starts(bare, '2026-10-01T00:00:00Z', '2026-11-01T00:00:00Z')[0], '2026-10-23T08:00:00.000Z');
  // Outlook's Windows zone names (unknown to the runtime) no longer stop the whole calendar: read in the calendar's zone.
  const win = vcal(['X-WR-TIMEZONE:America/New_York'], ['UID:w', 'SUMMARY:Sync', 'DTSTART;TZID=Eastern Standard Time:20261027T090000', 'RRULE:FREQ=WEEKLY;COUNT=2']);
  assert.deepEqual(walls(starts(win, '2026-10-01T00:00:00Z', '2026-12-01T00:00:00Z'), 'America/New_York'), ['2026-10-27T09:00', '2026-11-03T09:00']);
});

test('T163.11 the export of a timed series across a clock change reads back exactly through a calendar link', () => {
  const days = ['2026-10-20', '2026-10-27', '2026-11-03', '2026-11-10'];
  const items = series(days, { kind: 'reminder', repeat: 'weekly' });
  const ics = L.toIcs(items, { now: NOW, tz: TZ });
  assert.deepEqual(startsOf(ics, '2026-10-01T00:00:00Z', '2026-12-01T00:00:00Z'), items.map((x) => x.start));
});

test("T163.12 an Outlook all-day time moved, in a zone other than the companion's: its original day still comes out right", async (t) => {
  // The companion is in Chicago; the event's zone is Berlin (midnight there is 23:00 UTC the day before).
  const app = setup(t);
  const ev = (d: string, moved?: string) => ({ id: `o_${d}`, title: 'Bins', start: moved ?? d, end: L.addDays(moved ?? d, 1), allDay: true, recurring: true, series: 'bins', originalStart: L.fromWall(`${d}T00:00`, 'Europe/Berlin') });
  app.mailAccounts = {
    member: false,
    list: () => [{ id: 'ms_1', kind: 'microsoft', provider: 'microsoft', address: 'a@work.com', calendar: true }],
    provider: () => ({ calendar: { events: async () => [ev('2026-12-04'), ev('2026-12-11', '2026-12-12'), ev('2026-12-18')] } }),
    default: () => undefined,
    view: () => ({}),
  } as never;
  forgetCalendar(app as unknown as AppContext);
  const d = await buildCalendar(app as unknown as AppContext, { from: '2026-12-01', to: '2026-12-31' });
  const moved = d.items.find((x) => x.start === '2026-12-12')!;
  assert.equal(moved.originalStart, '2026-12-11');
  assert.ok(d.items.filter((x) => x !== moved && x.account === 'ms_1').every((x) => x.originalStart === undefined));
});
