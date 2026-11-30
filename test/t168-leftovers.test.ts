// T168: small leftovers of T163 and T165. The receipt check reads gone states with a negation word
// ("nicht mehr da", "não está mais lá") as done and "vorhin" as this turn; an Outlook all-day time moved in
// a zone near the date line (UTC+12 to +14) keeps its original day; a Cursor session that went on gets its
// new messages on the next Bring in; and the remaining series expansions step on the zone's wall clock.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import type { AppContext } from '../src/chat.ts';
import { icsScoped } from '../src/calendar-repeat.ts';
import { linkEvents } from '../src/calendar-links.ts';
import { buildCalendar, forgetCalendar } from '../src/calendar-view.ts';
import type { FindOpts } from '../src/history-import/find-sessions.ts';
import { HistoryImporter } from '../src/history-import/index.ts';
import { calendarSources } from '../src/mail/calendars.ts';
import { GraphMail } from '../src/mail/graph.ts';
import { allDayOriginals, type GraphOccurrence } from '../src/mail/outlook-allday.ts';
import { checkClaims, type Receipt } from '../src/receipts.ts';
import { createSaraServer } from '../src/server.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';
import { CURSOR_COMPOSER, fakeHome } from './t145-session-fixtures.ts';

const L = await import(pathToFileURL(join(ROOT, 'web', 'calendar-logic.js')).href);
const NOW = new Date('2026-11-30T15:00:00Z');
const ok = (name: string, args: Record<string, unknown> = {}): Receipt => ({ name, status: 'ok', args, output: '[exit code 0]\n' });
const flagged = (s: string, receipts: Receipt[] = [], prior: Receipt[] = []) => checkClaims(s, receipts, prior).length > 0;

// ---------------------------------------------------------------- receipts

test('T168.1 receipts: a gone state with a negation word is a done claim, in six languages', () => {
  for (const s of [
    "Done: the old backup folder doesn't exist anymore, that freed 4 GB.",
    'Der alte Screenshot-Ordner ist nicht mehr da.',
    'Die doppelten Screenshots sind jetzt nicht mehr vorhanden.',
    'Den alten Branch gibt es nicht mehr.',
    'A pasta de screenshots antigos não está mais lá.',
    'Os arquivos duplicados não existem mais.',
    'Hecho: la rama vieja no existe más en el repositorio.',
    "Le dossier des vieux téléchargements n'existe plus.",
    'Les doublons ne sont plus là, 1 Go de gagné.',
    'I file duplicati non esistono più, ho liberato 2 GB.',
    'La cartella vecchia non è più lì.',
  ])
    assert.ok(flagged(s), s);
});

test('T168.2 receipts: still a negation when nothing is gone ("noch nicht weg", "não está mais funcionando"), feelings, or backed by a step', () => {
  for (const s of [
    'Der Ordner ist noch nicht weg, ich warte auf dein Okay.',
    'A pasta ainda não sumiu, espero seu ok.',
    'O arquivo de configuração não está mais funcionando depois da atualização.',
    'Die Datei ist nicht mehr aktuell, seit du die Preise geändert hast.',
    'El archivo de configuración no está más actualizado desde el lunes.',
    "Le fichier n'est plus à jour depuis lundi.",
    'Il file non è più aggiornato da lunedì.',
    'Die Kopfschmerzen sind nicht mehr da, zum Glück.',
    "My headache doesn't exist anymore, the walk helped.",
    "The backup folder isn't gone yet, I'm waiting for your OK.",
  ])
    assert.ok(!flagged(s), s);
  assert.ok(!flagged('Der alte Ordner ist nicht mehr da, ich habe ihn gelöscht.', [ok('shell', { command: 'rm -r alt' })]));
  assert.ok(!flagged("La branche n'existe plus, je l'ai supprimée.", [ok('shell', { command: 'git branch -D x' })]), 'a branch deleted with git backs it');
});

test('T168.3 receipts: "vorhin" is this turn unless a step (now or earlier in the chat) backs it', () => {
  const s = 'Die Rechnung an Herrn Vogel ist raus, ich habe sie ihm vorhin weitergeschickt.';
  assert.ok(flagged(s), 'no step sent it');
  assert.ok(!flagged(s, [ok('gmail_send')]), 'sent this turn');
  assert.ok(!flagged(s, [], [ok('gmail_send')]), 'sent earlier in the chat');
  assert.ok(flagged('Erledigt, ich habe die doppelte Datei vorhin gelöscht.'));
  assert.ok(!flagged('Ich habe die doppelte Datei vorhin gelöscht.', [], [ok('shell', { command: 'rm dup.txt' })]));
  assert.ok(!flagged('Wie ich vorhin sagte, liegt die Datei im Ordner docs.'), 'talk, not a claim');
  assert.ok(!flagged('Den Ordner habe ich gestern gelöscht.'), '"gestern" is still earlier work');
});

// ---------------------------------------------------------------- Outlook all-day near the date line

/** Midnight of a day in a zone, as Graph gives `originalStart` (UTC). */
const midnight = (day: string, zone: string) => new Date(L.fromWall(`${day}T00:00`, zone)).toISOString().replace('.000Z', 'Z');
const row = (day: string, zone: string, o: { moved?: string; type?: string; series?: string; tzName?: string } = {}): GraphOccurrence & { id: string; subject: string; end: { dateTime: string } } => ({
  id: `o_${day}`,
  subject: 'Bins',
  isAllDay: true,
  type: o.type ?? (o.moved ? 'exception' : 'occurrence'),
  seriesMasterId: o.series ?? 'm1',
  originalStart: midnight(day, zone),
  ...(o.tzName ? { originalStartTimeZone: o.tzName } : {}),
  start: { dateTime: `${o.moved ?? day}T00:00:00.0000000` },
  end: { dateTime: `${L.addDays(o.moved ?? day, 1)}T00:00:00.0000000` },
});

test('T168.4 Outlook all-day at UTC+13/+14: the original day comes from the series, else its zone; Hawaii stays right', () => {
  // Auckland in December is UTC+13: midnight Dec 11 is 11:00 UTC on Dec 10 (the nearest-day rule said Dec 10).
  assert.equal(midnight('2026-12-11', 'Pacific/Auckland'), '2026-12-10T11:00:00Z');
  const nz = [row('2026-12-04', 'Pacific/Auckland'), row('2026-12-11', 'Pacific/Auckland', { moved: '2026-12-12' }), row('2026-12-18', 'Pacific/Auckland')];
  assert.deepEqual(allDayOriginals(nz), ['2026-12-04', '2026-12-11', '2026-12-18']);
  // The only time in view, moved: the series' zone (a Windows name near the date line, or an IANA one).
  assert.deepEqual(allDayOriginals([row('2026-12-11', 'Pacific/Tongatapu', { moved: '2026-12-12', tzName: 'Tonga Standard Time' })]), ['2026-12-11']);
  assert.deepEqual(allDayOriginals([row('2026-12-11', 'Pacific/Kiritimati', { moved: '2026-12-10', tzName: 'Line Islands Standard Time' })]), ['2026-12-11'], 'UTC+14');
  assert.deepEqual(allDayOriginals([row('2026-12-11', 'Pacific/Apia', { moved: '2026-12-12', tzName: 'Pacific/Apia' })]), ['2026-12-11']);
  // Hawaii (UTC-10): midnight is 10:00 UTC the same day, the hour Kiribati's midnight has the day before.
  assert.deepEqual(allDayOriginals([row('2026-12-11', 'Pacific/Honolulu', { moved: '2026-12-12', tzName: 'Hawaiian Standard Time' })]), ['2026-12-11']);
  const hi = [row('2026-12-04', 'Pacific/Honolulu'), row('2026-12-11', 'Pacific/Honolulu', { moved: '2026-12-12' })];
  assert.deepEqual(allDayOriginals(hi), ['2026-12-04', '2026-12-11']);
  // A clock change between the unmoved and the moved time (Auckland goes to +13 on Sep 27, 2026).
  const dst = [row('2026-09-18', 'Pacific/Auckland', { series: 's2' }), row('2026-10-02', 'Pacific/Auckland', { series: 's2', moved: '2026-10-03' })];
  assert.deepEqual(allDayOriginals(dst), ['2026-09-18', '2026-10-02']);
  // Nothing to tell it by (no sibling, no zone): left as the instant for the calendar's nearest-day rule.
  assert.deepEqual(allDayOriginals([row('2026-12-11', 'Pacific/Auckland', { moved: '2026-12-12', tzName: 'Custom zone' })]), [undefined]);
  // Timed rows are not this function's.
  assert.deepEqual(allDayOriginals([{ ...row('2026-12-11', 'Pacific/Auckland'), isAllDay: false }]), [undefined]);
});

test('T168.5 Outlook all-day at UTC+13 through Graph and the calendar: the moved time keeps its original day (companion in Chicago)', async (t) => {
  const rows = [row('2026-12-04', 'Pacific/Auckland'), row('2026-12-11', 'Pacific/Auckland', { moved: '2026-12-12', tzName: 'New Zealand Standard Time' }), row('2026-12-18', 'Pacific/Auckland')];
  const asked: string[] = [];
  const auth = { graph: 'https://graph.test/v1.0', access: async () => 'token' } as never;
  const fetch = (async (url: string) => {
    asked.push(url);
    return new Response(JSON.stringify({ value: rows }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as never;
  const g = new GraphMail(auth, 'ms_1', 'a@work.com', { fetch });
  const evs = await g.calendar.events(new Date('2026-12-01T00:00:00Z'), new Date('2026-12-31T00:00:00Z'), undefined);
  assert.match(decodeURIComponent(asked[0]), /\$select=[^&]*originalStartTimeZone/);
  assert.deepEqual(evs.map((e) => [e.start, e.originalStart]), [['2026-12-04', '2026-12-04'], ['2026-12-12', '2026-12-11'], ['2026-12-18', '2026-12-18']]);
  // The calendar view (companion in Chicago) marks only the moved one, at its original day.
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date(NOW) });
  app.settings.update({ ownerName: 'Alex', timeZone: 'America/Chicago', disclosureAcceptedAt: NOW.toISOString() });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  app.mailAccounts = {
    member: false,
    list: () => [{ id: 'ms_1', kind: 'microsoft', provider: 'microsoft', address: 'a@work.com', calendar: true }],
    provider: () => ({ calendar: { events: async () => evs } }),
    default: () => undefined,
    view: () => ({}),
  } as never;
  forgetCalendar(app as unknown as AppContext);
  const d = await buildCalendar(app as unknown as AppContext, { from: '2026-12-01', to: '2026-12-31' });
  const items = d.items.filter((x) => x.account === 'ms_1');
  assert.deepEqual(items.map((x) => [x.start, x.originalStart]), [['2026-12-04', undefined], ['2026-12-12', '2026-12-11'], ['2026-12-18', undefined]]);
  const ics = L.toIcs(items, { now: NOW, tz: 'America/Chicago' });
  assert.match(ics, /RECURRENCE-ID;VALUE=DATE:20261211\r\nDTSTART;VALUE=DATE:20261212/);
});

// ---------------------------------------------------------------- Cursor session that went on

test('T168.6 Bring in again: a Cursor chat that went on gets its new messages, once; the chat keeps what was said here', async (t) => {
  const { dir, cleanup } = tempDir();
  const home = join(dir, 'home');
  fakeHome(home);
  const find: FindOpts = { home, env: { HOME: home }, platform: 'linux' };
  const clock = { now: NOW };
  const app = makeApp(dir, clock);
  app.settings.update({ ownerName: 'Alex', disclosureAcceptedAt: NOW.toISOString(), historyFind: { sessions: true } } as never);
  app.historyImport = new HistoryImporter(() => app, { find });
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
  const call = async (path: string, method = 'GET', body?: unknown) =>
    (await fetch(`${await ready}/api${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined })).json();
  const bring = async () => {
    const pv = await call('/history-import/found/cursor/preview', 'POST', {});
    const st = pv.conversations - pv.already > 0 ? await call('/history-import/run', 'POST', { id: pv.id, options: { learn: false } }) : undefined;
    return { pv, st };
  };
  assert.equal((await bring()).st.imported, 3);
  const conv = app.store.listConversations().find((c) => c.channel === 'import-cursor' && c.title === 'Dark mode toggle')!;
  const before = app.store.messages(conv.id).length;
  app.store.addMessage(conv.id, 'user', 'Noted here: check Safari too.');
  // The Cursor chat went on: a new question and answer in its store (one with a key in it).
  const db = new DatabaseSync(join(home, '.config', 'Cursor', 'User', 'globalStorage', 'state.vscdb'));
  const key = `composerData:${CURSOR_COMPOSER}`;
  const data = JSON.parse(String((db.prepare('SELECT value FROM cursorDiskKV WHERE key = ?').get(key) as { value: string }).value));
  data.fullConversationHeadersOnly.push({ bubbleId: 'b7', type: 1 }, { bubbleId: 'b8', type: 2 });
  data.lastUpdatedAt = Date.parse('2026-11-25T09:00:05Z');
  const put = db.prepare('INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)');
  put.run(key, JSON.stringify(data));
  put.run(`bubbleId:${CURSOR_COMPOSER}:b7`, Buffer.from(JSON.stringify({ _v: 2, bubbleId: 'b7', type: 1, text: `Now make it follow the system setting. Token ghp_${'q'.repeat(36)}`, createdAt: '2026-11-25T09:00:00.000Z' })));
  put.run(`bubbleId:${CURSOR_COMPOSER}:b8`, Buffer.from(JSON.stringify({ _v: 2, bubbleId: 'b8', type: 2, text: 'It follows prefers-color-scheme now.', createdAt: '2026-11-25T09:00:05.000Z' })));
  db.close();
  const { pv, st } = await bring();
  assert.equal(pv.grown, 1, 'the one that went on');
  assert.equal(st.imported, 0);
  assert.equal(st.updated, 1);
  const after = app.store.messages(conv.id);
  assert.equal(after.length, before + 1 + 2, 'the note from here kept, two new ones, nothing twice');
  assert.equal(after[before].content, 'Noted here: check Safari too.');
  assert.deepEqual(after.slice(-2).map((m) => [m.role, m.createdAt]), [['user', '2026-11-25T09:00:00.000Z'], ['assistant', '2026-11-25T09:00:05.000Z']]);
  assert.equal(after.at(-1)!.content, 'It follows prefers-color-scheme now.');
  assert.ok(after.slice(-2).every((m) => m.meta?.importedFrom === 'cursor'));
  assert.ok(!JSON.stringify(after).includes('ghp_qqqq'), 'scrubbed like the first time');
  assert.equal(app.store.listConversations().filter((c) => c.channel === 'import-cursor').length, 3, 'no new chat');
  // Again with nothing new: already here.
  const again = await bring();
  assert.equal(again.pv.grown, 0);
  assert.equal(again.st, undefined);
  assert.equal(app.store.messages(conv.id).length, before + 3);
});

// ---------------------------------------------------------------- wall-clock stepping elsewhere

test('T168.7 "this and later" on a CalDAV series with COUNT across a clock change counts the times before on the wall clock', () => {
  // Weekly Thursdays 09:00 Chicago from Oct 15, 10 times; the US clocks go back on Nov 1. From Nov 5 on:
  // 3 times were before (Oct 15, 22, 29), so the new series has 7. Stepping in UTC counted Nov 5 itself.
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//EN', 'BEGIN:VEVENT', 'UID:class@test', 'DTSTAMP:20261001T000000Z', 'DTSTART;TZID=America/Chicago:20261015T090000', 'DTEND;TZID=America/Chicago:20261015T100000', 'RRULE:FREQ=WEEKLY;COUNT=10', 'SUMMARY:Class', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  const r = icsScoped(ics, '20261105T150000Z', 'following', { title: 'Class (new room)' }, 'America/Chicago', { now: NOW, uid: () => 'new@test' });
  assert.ok(r.added);
  assert.match(r.added!.ics, /RRULE:FREQ=WEEKLY;COUNT=7/);
  // A floating series (no zone) steps on the owner's wall clock the same way.
  const floating = ics.replace(/;TZID=America\/Chicago/g, '');
  assert.match(icsScoped(floating, '20261105T090000', 'following', { title: 'x' }, 'America/Chicago', { now: NOW, uid: () => 'n2@test' }).added!.ics, /RRULE:FREQ=WEEKLY;COUNT=7/);
  // Together the two series still make 10 times at 09:00.
  const old = linkEvents(r.ics!, 'x', new Date('2026-10-01T00:00:00Z'), new Date('2027-01-31T00:00:00Z'), 50, 'America/Chicago');
  const fresh = linkEvents(r.added!.ics, 'y', new Date('2026-10-01T00:00:00Z'), new Date('2027-01-31T00:00:00Z'), 50, 'America/Chicago');
  assert.equal(old.length + fresh.length, 10);
  assert.ok([...old, ...fresh].every((e) => L.wall(e.start, 'America/Chicago').endsWith('09:00')));
});

test("T168.8 the chat's calendar tools read a calendar link's floating times on the owner's wall clock too", async () => {
  // A published calendar without any zone: 09:00 every Monday, across the US clock change.
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//t//t//EN', 'BEGIN:VEVENT', 'UID:gym@x', 'DTSTAMP:20261001T000000Z', 'DTSTART:20261026T090000', 'DTEND:20261026T100000', 'RRULE:FREQ=WEEKLY', 'SUMMARY:Gym', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  const accounts = {
    list: () => [],
    member: false,
    calendarLinks: { sources: (tz?: string) => [{ id: 'link_1', address: 'Gym', kind: 'link', events: async (from: Date, to: Date, max: number) => linkEvents(ics, 'link_1', from, to, max, tz) }] },
  } as never;
  // As src/tools/mail.ts asks (no settings object there): the zone comes from the tools' own timeZone().
  const [src] = calendarSources({ mailAccounts: accounts, member: false, timeZone: () => 'America/Chicago' });
  const evs = await src.events(new Date('2026-10-25T00:00:00Z'), new Date('2026-11-10T00:00:00Z'), 10, AbortSignal.timeout(5000));
  assert.deepEqual(evs.map((e) => L.wall(e.start, 'America/Chicago')), ['2026-10-26T09:00', '2026-11-02T09:00', '2026-11-09T09:00']);
});
