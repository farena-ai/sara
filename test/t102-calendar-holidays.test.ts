// T102: the Calendar's public holidays (web/calendar-holidays.js: worked out on the device, no outside
// service) with known dates over several years for each country, the observed and substitute days, which
// country "Automatic" picks, the holiday items the view shows; and the touch drag's pure parts in
// web/calendar-logic.js (hold before drag, a move first is a scroll, the drop place under the finger,
// scrolling at the edges, the time in the grids).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { ROOT } from './helpers.ts';

const H = await import(pathToFileURL(join(ROOT, 'web', 'calendar-holidays.js')).href);
const L = await import(pathToFileURL(join(ROOT, 'web', 'calendar-logic.js')).href);

interface Hol { day: string; en: string; local?: string; observed?: boolean }
const year = (code: string, y: number): Hol[] => H.holidaysFor(code, y);
/** "day name" lines, observed ones marked with a star. */
const lines = (code: string, y: number) => year(code, y).map((h) => `${h.day} ${h.en}${h.observed ? ' *' : ''}`);
const has = (code: string, y: number, day: string, en: string, observed = false) =>
  assert.ok(year(code, y).some((h) => h.day === day && h.en === en && Boolean(h.observed) === observed), `${code} ${y}: ${day} ${en}${observed ? ' (observed)' : ''}\n${lines(code, y).join('\n')}`);
const hasNot = (code: string, y: number, en: string) => assert.ok(!year(code, y).some((h) => h.en === en), `${code} ${y}: no ${en}`);

test('T102.1 Easter and the weekday rules', () => {
  const known: Record<number, string> = { 2000: '2000-04-23', 2019: '2019-04-21', 2024: '2024-03-31', 2025: '2025-04-20', 2026: '2026-04-05', 2027: '2027-03-28', 2028: '2028-04-16', 2038: '2038-04-25' };
  for (const [y, d] of Object.entries(known)) assert.equal(H.easter(Number(y)), d, `Easter ${y}`);
  assert.equal(H.nthWeekday(2026, 11, 4, 4), '2026-11-26', 'fourth Thursday');
  assert.equal(H.nthWeekday(2026, 5, 1, -1), '2026-05-25', 'last Monday');
  assert.equal(H.nthWeekday(2026, 9, 1, 1), '2026-09-07', 'first Monday');
});

test('T102.2 United States: federal holidays, Saturday to Friday and Sunday to Monday', () => {
  assert.deepEqual(lines('US', 2026), [
    "2026-01-01 New Year's Day",
    '2026-01-19 Martin Luther King Jr. Day',
    "2026-02-16 Presidents' Day",
    '2026-05-25 Memorial Day',
    '2026-06-19 Juneteenth',
    '2026-07-03 Independence Day *',
    '2026-07-04 Independence Day',
    '2026-09-07 Labor Day',
    '2026-10-12 Columbus Day',
    '2026-11-11 Veterans Day',
    '2026-11-26 Thanksgiving Day',
    '2026-12-25 Christmas Day',
  ]);
  has('US', 2025, '2025-01-20', 'Martin Luther King Jr. Day');
  has('US', 2025, '2025-11-27', 'Thanksgiving Day');
  has('US', 2024, '2024-11-28', 'Thanksgiving Day');
  has('US', 2024, '2024-05-27', 'Memorial Day');
  has('US', 2027, '2027-07-05', 'Independence Day', true);
  has('US', 2027, '2027-12-24', 'Christmas Day', true);
  hasNot('US', 2020, 'Juneteenth');
  // New Year's Day 2028 is a Saturday: observed on Friday 31 December 2027.
  const dec = H.holidaysBetween('US', '2027-12-20', '2027-12-31').map((h: Hol) => `${h.day} ${h.en}${h.observed ? ' *' : ''}`);
  assert.deepEqual(dec, ['2027-12-24 Christmas Day *', '2027-12-25 Christmas Day', "2027-12-31 New Year's Day *"]);
});

test('T102.3 the UK nations: bank holidays, substitute days, the moved and extra days', () => {
  assert.deepEqual(lines('GB', 2026), [
    "2026-01-01 New Year's Day",
    '2026-04-03 Good Friday',
    '2026-04-06 Easter Monday',
    '2026-05-04 Early May bank holiday',
    '2026-05-25 Spring bank holiday',
    '2026-08-31 Summer bank holiday',
    '2026-12-25 Christmas Day',
    '2026-12-26 Boxing Day',
    '2026-12-28 Boxing Day *',
  ]);
  // 2022: Christmas on a Sunday (Boxing Day keeps Monday, Christmas moves to Tuesday); New Year on a Saturday.
  has('GB', 2022, '2022-12-27', 'Christmas Day', true);
  has('GB', 2022, '2022-01-03', "New Year's Day", true);
  has('GB', 2022, '2022-06-02', 'Spring bank holiday');
  has('GB', 2022, '2022-06-03', 'Platinum Jubilee');
  has('GB', 2022, '2022-09-19', 'State Funeral of Queen Elizabeth II');
  has('GB', 2020, '2020-05-08', 'Early May bank holiday');
  has('GB', 2023, '2023-05-08', 'Coronation of King Charles III');
  // 2027: Christmas Saturday and Boxing Day Sunday: Monday 27 and Tuesday 28.
  has('GB', 2027, '2027-12-27', 'Christmas Day', true);
  has('GB', 2027, '2027-12-28', 'Boxing Day', true);
  // Scotland: 2 January, the first Monday of August, St Andrew's Day; no Easter Monday.
  has('GB-SCT', 2022, '2022-01-03', "New Year's Day", true);
  has('GB-SCT', 2022, '2022-01-04', '2nd January', true);
  has('GB-SCT', 2026, '2026-08-03', 'Summer bank holiday');
  has('GB-SCT', 2025, '2025-12-01', "St Andrew's Day", true);
  hasNot('GB-SCT', 2026, 'Easter Monday');
  // Northern Ireland: St Patrick's Day and the Boyne, with substitutes.
  has('GB-NIR', 2026, '2026-03-17', "St Patrick's Day");
  has('GB-NIR', 2026, '2026-07-13', 'Battle of the Boyne', true);
  has('GB-NIR', 2026, '2026-08-31', 'Summer bank holiday');
});

test('T102.4 Ireland, Canada and Australia', () => {
  has('IE', 2026, '2026-02-02', "St Brigid's Day");
  has('IE', 2030, '2030-02-01', "St Brigid's Day", false);
  hasNot('IE', 2022, "St Brigid's Day");
  has('IE', 2024, '2024-03-18', "St Patrick's Day", true);
  has('IE', 2026, '2026-10-26', 'October bank holiday');
  has('IE', 2026, '2026-12-28', "St Stephen's Day", true);
  has('IE', 2026, '2026-06-01', 'June bank holiday');

  has('CA', 2025, '2025-05-19', 'Victoria Day');
  has('CA', 2026, '2026-05-18', 'Victoria Day');
  has('CA', 2027, '2027-05-24', 'Victoria Day');
  has('CA', 2025, '2025-10-13', 'Thanksgiving');
  has('CA', 2026, '2026-09-30', 'National Day for Truth and Reconciliation');
  has('CA', 2023, '2023-07-03', 'Canada Day', true);
  hasNot('CA', 2020, 'National Day for Truth and Reconciliation');
  has('CA', 2026, '2026-12-28', 'Boxing Day', true);

  has('AU', 2025, '2025-01-27', 'Australia Day', true);
  has('AU', 2026, '2026-01-26', 'Australia Day');
  has('AU', 2026, '2026-06-08', "King's Birthday");
  has('AU', 2022, '2022-06-13', "Queen's Birthday");
  has('AU', 2026, '2026-04-25', 'Anzac Day');
  has('AU', 2026, '2026-04-06', 'Easter Monday');
});

test('T102.5 Germany, France, Spain, Italy and the Netherlands (no weekend moves), own-language names', () => {
  assert.deepEqual(year('DE', 2025).map((h) => `${h.day} ${h.local}`), [
    '2025-01-01 Neujahr',
    '2025-04-18 Karfreitag',
    '2025-04-21 Ostermontag',
    '2025-05-01 Tag der Arbeit',
    '2025-05-29 Christi Himmelfahrt',
    '2025-06-09 Pfingstmontag',
    '2025-10-03 Tag der Deutschen Einheit',
    '2025-12-25 1. Weihnachtstag',
    '2025-12-26 2. Weihnachtstag',
  ]);
  has('DE', 2017, '2017-10-31', 'Reformation Day');
  hasNot('DE', 2018, 'Reformation Day');
  has('DE', 2026, '2026-05-14', 'Ascension Day');
  has('DE', 2026, '2026-05-25', 'Whit Monday');

  assert.equal(year('FR', 2026).length, 11);
  has('FR', 2026, '2026-05-14', 'Ascension Day');
  has('FR', 2026, '2026-05-25', 'Whit Monday');
  has('FR', 2026, '2026-07-14', 'Bastille Day');
  assert.ok(year('FR', 2026).every((h) => !h.observed), 'France does not move holidays');

  assert.equal(year('ES', 2026).length, 10);
  has('ES', 2026, '2026-04-03', 'Good Friday');
  has('ES', 2026, '2026-12-08', 'Immaculate Conception');

  has('IT', 2026, '2026-04-05', 'Easter Sunday');
  has('IT', 2026, '2026-04-06', 'Easter Monday');
  has('IT', 2026, '2026-10-04', 'Saint Francis of Assisi');
  hasNot('IT', 2025, 'Saint Francis of Assisi');
  has('IT', 2026, '2026-06-02', 'Republic Day');

  has('NL', 2025, '2025-04-26', "King's Day");
  has('NL', 2026, '2026-04-27', "King's Day");
  has('NL', 2026, '2026-05-24', 'Whit Sunday');
  has('NL', 2026, '2026-12-26', 'Second Day of Christmas');
});

test('T102.6 Brazil and Mexico', () => {
  has('BR', 2026, '2026-02-16', 'Carnival Monday');
  has('BR', 2026, '2026-02-17', 'Carnival Tuesday');
  has('BR', 2026, '2026-06-04', 'Corpus Christi');
  has('BR', 2025, '2025-03-04', 'Carnival Tuesday');
  has('BR', 2026, '2026-11-20', 'Black Consciousness Day');
  hasNot('BR', 2023, 'Black Consciousness Day');
  has('BR', 2026, '2026-04-21', 'Tiradentes');

  has('MX', 2026, '2026-02-02', 'Constitution Day');
  has('MX', 2026, '2026-03-16', "Benito Juárez's Birthday");
  has('MX', 2026, '2026-11-16', 'Revolution Day');
  has('MX', 2025, '2025-11-17', 'Revolution Day');
  has('MX', 2024, '2024-10-01', 'Inauguration Day');
  has('MX', 2030, '2030-10-01', 'Inauguration Day');
  has('MX', 2018, '2018-12-01', 'Inauguration Day');
  hasNot('MX', 2026, 'Inauguration Day');
});

test('T102.7 which country: the time zone first, then the browser languages; None and a broken choice', () => {
  assert.equal(H.placeFromZone('America/Chicago'), 'US');
  assert.equal(H.placeFromZone('America/Indiana/Indianapolis'), 'US');
  assert.equal(H.placeFromZone('Pacific/Honolulu'), 'US');
  assert.equal(H.placeFromZone('Europe/London'), 'GB');
  assert.equal(H.placeFromZone('Europe/Dublin'), 'IE');
  assert.equal(H.placeFromZone('America/Toronto'), 'CA');
  assert.equal(H.placeFromZone('Australia/Sydney'), 'AU');
  assert.equal(H.placeFromZone('Europe/Berlin'), 'DE');
  assert.equal(H.placeFromZone('Europe/Paris'), 'FR');
  assert.equal(H.placeFromZone('Atlantic/Canary'), 'ES');
  assert.equal(H.placeFromZone('Europe/Rome'), 'IT');
  assert.equal(H.placeFromZone('Europe/Amsterdam'), 'NL');
  assert.equal(H.placeFromZone('America/Sao_Paulo'), 'BR');
  assert.equal(H.placeFromZone('America/Mexico_City'), 'MX');
  assert.equal(H.placeFromZone('Asia/Tokyo'), '');
  assert.equal(H.placeFromZone(undefined), '');
  assert.equal(H.placeFromLocale('en-GB'), 'GB');
  assert.equal(H.placeFromLocale('pt-BR'), 'BR');
  assert.equal(H.placeFromLocale('de'), '', 'a language alone says nothing');
  assert.equal(H.placeFromLocale('ja-JP'), '');
  assert.equal(H.autoPlace('Europe/Berlin', ['en-US']), 'DE', 'where she lives beats the browser language');
  assert.equal(H.autoPlace('Asia/Tokyo', ['ja-JP', 'en-GB']), 'GB');
  assert.equal(H.autoPlace('UTC', ['es-MX']), 'MX');
  assert.equal(H.autoPlace('Asia/Tokyo', ['ja']), '');
  assert.equal(H.holidayChoice(null), 'auto', 'a new device: Automatic');
  assert.equal(H.holidayChoice('nonsense'), 'auto');
  assert.equal(H.holidayChoice('none'), 'none');
  assert.equal(H.holidayChoice('GB-SCT'), 'GB-SCT');
  assert.equal(H.holidayPlace('none', 'America/Chicago', ['en-US']), '');
  assert.equal(H.holidayPlace('auto', 'America/Chicago', ['en-US']), 'US');
  assert.equal(H.holidayPlace('FR', 'America/Chicago', ['en-US']), 'FR');
  for (const code of ['US', 'GB', 'CA', 'AU', 'DE', 'FR', 'ES', 'IT', 'BR', 'MX', 'IE', 'NL']) assert.ok(H.HOLIDAY_CODES.includes(code), code);
  for (const code of H.HOLIDAY_CODES) for (let y = 2000; y <= 2040; y++) {
    const list = year(code, y);
    assert.ok(list.length >= 7, `${code} ${y}: ${list.length}`);
    assert.ok(list.every((h) => /^\d{4}-\d{2}-\d{2}$/.test(h.day) && h.en), `${code} ${y}`);
    assert.equal(new Set(list.map((h) => `${h.day}|${h.en}`)).size, list.length, `${code} ${y}: no doubles`);
  }
});

test('T102.8 the calendar items: all day, read only, their own kind; the country\'s names in its language', () => {
  const words = { observed: (n: string, s: string) => `${n} [${s}]`, source: 'Germany', readOnly: 'Worked out here.' };
  const de = H.holidayItems('DE', '2026-12-20', '2027-01-02', { lang: 'de', words });
  assert.deepEqual(de.map((x: { title: string }) => x.title), ['1. Weihnachtstag', '2. Weihnachtstag', 'Neujahr']);
  const x = de[0];
  assert.equal(x.kind, 'holiday');
  assert.equal(x.allDay, true);
  assert.equal(x.start, '2026-12-25');
  assert.equal(x.end, '2026-12-26', 'the end is the next day');
  assert.deepEqual(x.can, {}, 'nothing to change, move or remove');
  assert.equal(x.source, 'Germany');
  assert.equal(x.readOnly, 'Worked out here.');
  assert.deepEqual(L.itemDays(x, 'Europe/Berlin'), ['2026-12-25', '2026-12-25']);
  assert.equal(new Set(de.map((i: { id: string }) => i.id)).size, de.length, 'ids are unique');
  assert.deepEqual(H.holidayItems('DE', '2026-12-24', '2026-12-26', { lang: 'en' }).map((i: { title: string }) => i.title), ['Christmas Day', 'Second Day of Christmas'], 'English when the app speaks another language');
  const us = H.holidayItems('US', '2026-07-01', '2026-07-05', { lang: 'en', words });
  assert.deepEqual(us.map((i: { title: string }) => i.title), ['Independence Day [observed]', 'Independence Day']);
  const gb = H.holidayItems('GB', '2026-12-26', '2026-12-31', { lang: 'en', words });
  assert.deepEqual(gb.map((i: { title: string }) => i.title), ['Boxing Day', 'Boxing Day [substitute]']);
  assert.deepEqual(H.holidayItems('XX', '2026-01-01', '2026-12-31'), []);
  assert.deepEqual(H.holidaysBetween('US', '2026-12-31', '2026-01-01'), [], 'a backwards range is empty');
  // The legend has the kind; holidays don't make a day look busy; a saved filter keeps it hidden.
  assert.ok(L.KINDS.includes('holiday'));
  assert.equal(L.busyLevel([x, x]), 0);
  assert.deepEqual([...L.hiddenFrom('["holiday"]')], ['holiday']);
  // A device that saved its filters before holidays existed shows them (nothing the person chose changes).
  assert.equal(L.hiddenFrom('["bill"]').has('holiday'), false);
});

// ------------------------------------------------------------------ touch drag

test('T102.9 touch: hold to lift, a move first is a scroll, letting go drops; a second finger cancels', () => {
  let s = L.press(null, { type: 'down', x: 100, y: 200, t: 0 });
  assert.equal(s.phase, 'pending');
  s = L.press(s, { type: 'move', x: 104, y: 205, t: 120 });
  assert.equal(s.phase, 'pending', 'a small wobble is still a hold');
  s = L.press(s, { type: 'hold', t: 300 });
  assert.equal(s.phase, 'pending', 'too soon');
  s = L.press(s, { type: 'hold', t: L.HOLD_MS });
  assert.equal(s.phase, 'lifted');
  s = L.press(s, { type: 'move', x: 180, y: 420, t: 700 });
  assert.equal(s.phase, 'lifted');
  assert.deepEqual([s.x, s.y], [180, 420], 'it follows the finger');
  s = L.press(s, { type: 'up', t: 800 });
  assert.equal(s.phase, 'dropped');

  // Moving before the hold is a scroll: never lifts.
  let r = L.press(null, { type: 'down', x: 100, y: 200, t: 0 });
  r = L.press(r, { type: 'move', x: 100, y: 200 + L.SLOP_PX + 1, t: 80 });
  assert.equal(r.phase, 'cancelled');
  r = L.press(r, { type: 'hold', t: 1000 });
  assert.equal(r.phase, 'cancelled', 'the hold comes too late');
  assert.equal(L.press(r, { type: 'up', t: 1100 }).phase, 'idle');

  // A quick tap: no lift (the item opens as before).
  let q = L.press(null, { type: 'down', x: 5, y: 5, t: 0 });
  q = L.press(q, { type: 'up', t: 90 });
  assert.equal(q.phase, 'idle');

  // The browser takes the touch (or a second finger): cancelled, even when lifted.
  let c = L.press(L.press(null, { type: 'down', x: 0, y: 0, t: 0 }), { type: 'hold', t: 600 });
  c = L.press(c, { type: 'cancel', t: 700 });
  assert.equal(c.phase, 'cancelled');
});

test('T102.10 touch: the drop place under the finger, scrolling at the edges, the time in the grids', () => {
  const col = { id: 'col', rect: { left: 40, right: 90, top: -200, bottom: 856 } };
  const slot = { id: 'slot', rect: { left: 40, right: 90, top: 100, bottom: 122 } };
  const cell = { id: 'cell', rect: { left: 90, right: 140, top: 100, bottom: 400 } };
  assert.equal(L.pickZone([col, slot, cell], 60, 110).id, 'slot', 'the smaller place wins (the all-day row over the hours)');
  assert.equal(L.pickZone([col, slot, cell], 60, 300).id, 'col');
  assert.equal(L.pickZone([col, slot, cell], 100, 300).id, 'cell');
  assert.equal(L.pickZone([col, slot, cell], 10, 300), null, 'nowhere');
  assert.equal(L.pickZone([], 10, 10), null);

  assert.equal(L.edgeSpeed(400, 100, 800), 0, 'the middle: no scroll');
  assert.ok(L.edgeSpeed(110, 100, 800) < 0, 'near the top: up');
  assert.ok(L.edgeSpeed(790, 100, 800) > 0, 'near the bottom: down');
  assert.ok(Math.abs(L.edgeSpeed(101, 100, 800)) > Math.abs(L.edgeSpeed(140, 100, 800)), 'faster closer to the edge');
  assert.equal(L.edgeSpeed(2000, 100, 800), 14, 'never faster than the cap');
  assert.ok(L.edgeSpeed(105, 100, 160) < 0, 'a short scroller has smaller edges');
  assert.equal(L.edgeSpeed(130, 100, 160), 0);

  const HOUR = 44;
  assert.equal(L.snapMinutes(9.5 * HOUR, HOUR), 570, '9:30');
  assert.equal(L.snapMinutes(9.5 * HOUR + 5, HOUR), 570, 'to the quarter hour');
  assert.equal(L.snapMinutes(-30, HOUR), 0);
  assert.equal(L.snapMinutes(30 * HOUR, HOUR), 1425, 'stays inside the day');
  // A drop in the week grid keeps the length and lands at the time (the same move as the mouse).
  const ev = { id: 'e', kind: 'event', title: 'Standup', start: '2026-12-01T15:00:00.000Z', end: '2026-12-01T15:30:00.000Z', allDay: false };
  assert.deepEqual(L.moveTo(ev, '2026-12-03', 'America/Chicago', L.snapMinutes(14.25 * HOUR, HOUR)), { start: '2026-12-03T14:15', end: '2026-12-03T14:45', allDay: false });
});
