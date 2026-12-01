// T193 (C22): 2027 market holidays and short days, each checked against the exchange's own published
// calendar on 2026-12-01 (sources in src/market-hours.ts), London's half days when Dec 24/31 fall on a
// weekend (2028), and the exchanges whose 2027 calendar isn't published yet staying "not known". Fixed clocks.
import assert from 'node:assert/strict';
import test from 'node:test';
import { EXCHANGES, marketStatus } from '../src/market-hours.ts';

const at = (iso: string) => Date.parse(iso);
const weekdayHolidays = (id: string, year: number) => {
  const h = EXCHANGES[id].holidays(year);
  if (!h) return null;
  return [...h.keys()].filter((k) => {
    const [m, d] = k.split('-').map(Number);
    const w = new Date(Date.UTC(year, m - 1, d)).getUTCDay();
    return w > 0 && w < 6;
  }).sort();
};
const early = (id: string, year: number) => [...EXCHANGES[id].early(year)].sort();

test('T193 New York 2027 and 2028 match the NYSE’s published holidays and early closes', () => {
  assert.deepEqual(weekdayHolidays('XNYS', 2027), ['01-01', '01-18', '02-15', '03-26', '05-31', '06-18', '07-05', '09-06', '11-25', '12-24']);
  assert.deepEqual(early('XNYS', 2027), [['11-26', 780]]);
  assert.deepEqual(weekdayHolidays('XNYS', 2028), ['01-17', '02-21', '04-14', '05-29', '06-19', '07-04', '09-04', '11-23', '12-25'], 'no New Year’s Day kept for Saturday 1 January 2028');
  assert.deepEqual(early('XNYS', 2028), [['07-03', 780], ['11-24', 780]]);
  assert.equal(marketStatus('AAPL', at('2027-12-31T15:00:00Z'))?.open, true, 'open on Friday 31 December 2027');
});

test('T193 Toronto, Xetra, Euronext Paris and Sydney 2027 match their exchanges’ calendars', () => {
  assert.deepEqual(weekdayHolidays('XTSE', 2027), ['01-01', '02-15', '03-26', '05-24', '07-01', '08-02', '09-06', '10-11', '12-27', '12-28']);
  assert.deepEqual(early('XTSE', 2027), [['12-24', 780]]);
  assert.deepEqual(weekdayHolidays('XETR', 2027), ['01-01', '03-26', '03-29', '12-24', '12-31']);
  assert.deepEqual(weekdayHolidays('XETR', 2028), ['04-14', '04-17', '05-01', '12-25', '12-26']);
  assert.deepEqual(weekdayHolidays('XPAR', 2027), ['01-01', '03-26', '03-29']);
  assert.deepEqual(early('XPAR', 2027).map(([k]) => k), ['12-24', '12-31']);
  assert.deepEqual(weekdayHolidays('XASX', 2027), ['01-01', '01-26', '03-26', '03-29', '06-14', '12-27', '12-28']);
  assert.deepEqual(early('XASX', 2027), [['12-24', 850], ['12-31', 850]], 'trading ceases at 14:10 Sydney time');
});

test('T193 Tokyo 2027 matches JPX’s market holidays', () => {
  assert.deepEqual(weekdayHolidays('XTKS', 2027), [
    '01-01', '01-11', '02-11', '02-23', '03-22', '04-29', '05-03', '05-04', '05-05',
    '07-19', '08-11', '09-20', '09-23', '10-11', '11-03', '11-23', '12-31',
  ]);
});

test('T193 London 2027 and 2028: holidays and the 12:30 half days, also when Dec 24 and 31 fall on a Sunday', () => {
  assert.deepEqual(weekdayHolidays('XLON', 2027), ['01-01', '03-26', '03-29', '05-03', '05-31', '08-30', '12-27', '12-28']);
  assert.deepEqual(early('XLON', 2027), [['12-24', 750], ['12-31', 750]]);
  assert.deepEqual(weekdayHolidays('XLON', 2028), ['01-03', '04-14', '04-17', '05-01', '05-29', '08-28', '12-25', '12-26']);
  assert.deepEqual(early('XLON', 2028), [['12-22', 750], ['12-29', 750]], 'the Fridays before');
  assert.deepEqual(early('XLON', 2026), [['12-24', 750], ['12-31', 750]], 'a weekday eve is unchanged');
  const fri = marketStatus('VOD.L', at('2028-12-22T12:00:00Z'))!;
  assert.deepEqual([fri.open, fri.early, fri.closesAt], [true, true, '2028-12-22T12:30:00.000Z']);
  assert.equal(marketStatus('VOD.L', at('2028-12-22T13:00:00Z'))?.open, false);
});

test('T193 Hong Kong 2027 matches HKEX circular CT/077/26; 2028 stays not known', () => {
  assert.deepEqual(weekdayHolidays('XHKG', 2027), ['01-01', '02-08', '02-09', '03-26', '03-29', '04-05', '05-13', '06-09', '07-01', '09-16', '10-01', '10-08', '12-27']);
  assert.deepEqual(early('XHKG', 2027), [['02-05', 720], ['12-24', 720], ['12-31', 720]]);
  assert.equal(marketStatus('0700.HK', at('2027-02-05T02:00:00Z'))?.open, true, 'the Lunar New Year eve: a morning session');
  assert.equal(marketStatus('0700.HK', at('2027-02-05T06:00:00Z'))?.open, false, 'no afternoon');
  assert.equal(marketStatus('0700.HK', at('2027-02-09T02:00:00Z'))?.open, false, 'the fourth day of Lunar New Year');
  assert.equal(EXCHANGES.XHKG.holidays(2028), null);
  // The last 2027 session's close: the next open is in 2028, which isn't published, so no next open is given.
  const last = marketStatus('0700.HK', at('2027-12-31T05:00:00Z'))!;
  assert.deepEqual([last.open, last.opensAt], [false, undefined]);
});

test('T193 exchanges with no published 2027 calendar say not known instead of guessing', () => {
  for (const id of ['XSHG', 'XSHE', 'XNSE', 'XBOM', 'XMEX']) assert.equal(EXCHANGES[id].holidays(2027), null, id);
  for (const [sym, iso] of [['600519.SS', '2027-01-04T02:00:00Z'], ['RELIANCE.NS', '2027-01-04T05:00:00Z'], ['WALMEX.MX', '2027-01-04T16:00:00Z']])
    assert.equal(marketStatus(sym, at(iso)), null, sym);
  assert.equal(marketStatus('ENI.MI', at('2027-12-31T09:00:00Z')), null, 'Milan’s 2027 half days: no closing time published');
  assert.equal(marketStatus('D05.SI', at('2027-02-05T02:00:00Z')), null, 'SGX’s 2027 half days are not published');
  assert.equal(marketStatus('005930.KS', at('2027-01-04T02:00:00Z')), null, 'Korea’s first 2027 session');
});
