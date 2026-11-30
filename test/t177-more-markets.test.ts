// T177 (C22): more exchanges' hours and holidays (Milan, Madrid, Zurich, the Nordic markets, Shanghai,
// Shenzhen, India, Korea, Taiwan, Singapore, São Paulo, Mexico City), the days not published yet left
// unknown, and each row of the Today stock tile with its own market note. Fixed clocks; no network.
import assert from 'node:assert/strict';
import test from 'node:test';
import { DataSources, type FetchLike } from '../src/data-sources.ts';
import { LiveWatches } from '../src/live-watch.ts';
import { EXCHANGES, exchangeOf, marketBrief, marketStatus, refreshWait } from '../src/market-hours.ts';
import { stocksOf } from '../src/stock-trackers.ts';
import { makeApp, tempDir } from './helpers.ts';

const at = (iso: string) => Date.parse(iso);
const open = (sym: string, iso: string) => marketStatus(sym, at(iso))?.open;
const weekdayHolidays = (id: string, year: number) => {
  const h = EXCHANGES[id].holidays(year);
  if (!h) return null;
  return [...h.keys()].filter((k) => {
    const [m, d] = k.split('-').map(Number);
    const w = new Date(Date.UTC(year, m - 1, d)).getUTCDay();
    return w > 0 && w < 6;
  }).sort();
};

test('T177 a symbol’s exchange from the new suffixes and indexes', () => {
  const ex = (s: string) => exchangeOf(s)?.id;
  const want: [string, string][] = [
    ['ENI.MI', 'XMIL'], ['SAN.MC', 'XMAD'], ['NESN.SW', 'XSWX'], ['VOLV-B.ST', 'XSTO'], ['EQNR.OL', 'XOSL'], ['NOVO-B.CO', 'XCSE'], ['NOKIA.HE', 'XHEL'],
    ['600519.SS', 'XSHG'], ['000001.SZ', 'XSHE'], ['RELIANCE.NS', 'XNSE'], ['500325.BO', 'XBOM'], ['005930.KS', 'XKRX'], ['035720.KQ', 'XKRX'],
    ['2330.TW', 'XTAI'], ['D05.SI', 'XSES'], ['PETR4.SA', 'XBSP'], ['WALMEX.MX', 'XMEX'],
    ['^IBEX', 'XMAD'], ['^SSMI', 'XSWX'], ['^NSEI', 'XNSE'], ['^BSESN', 'XBOM'], ['^KS11', 'XKRX'], ['^TWII', 'XTAI'], ['^STI', 'XSES'], ['^BVSP', 'XBSP'], ['^MXX', 'XMEX'],
  ];
  for (const [s, id] of want) assert.equal(ex(s), id, s);
  assert.equal(ex('NPN.JO'), undefined, 'Johannesburg: its calendar could not be checked, so not known');
});

test('T177 holidays by rule match the exchanges’ published 2026 and 2027 lists (Madrid, Zurich, the Nordic markets, São Paulo)', () => {
  assert.deepEqual(weekdayHolidays('XMAD', 2026), ['01-01', '04-03', '04-06', '05-01', '12-25']);
  assert.deepEqual(weekdayHolidays('XMAD', 2027), ['01-01', '03-26', '03-29']);
  assert.deepEqual(weekdayHolidays('XSWX', 2026), ['01-01', '01-02', '04-03', '04-06', '05-01', '05-14', '05-25', '12-24', '12-25', '12-31']);
  assert.deepEqual(weekdayHolidays('XSWX', 2027), ['01-01', '03-26', '03-29', '05-06', '05-17', '12-24', '12-31']);
  assert.deepEqual(weekdayHolidays('XSTO', 2026), ['01-01', '01-06', '04-03', '04-06', '05-01', '05-14', '06-19', '12-24', '12-25', '12-31']);
  assert.deepEqual(weekdayHolidays('XSTO', 2027), ['01-01', '01-06', '03-26', '03-29', '05-06', '06-25', '12-24', '12-31']);
  assert.deepEqual(weekdayHolidays('XSTO', 2025), ['01-01', '01-06', '04-18', '04-21', '05-01', '05-29', '06-06', '06-20', '12-24', '12-25', '12-26', '12-31'], 'National Day and Boxing Day in a year they are weekdays');
  assert.deepEqual(weekdayHolidays('XOSL', 2026), ['01-01', '04-02', '04-03', '04-06', '05-01', '05-14', '05-25', '12-24', '12-25', '12-31']);
  assert.deepEqual(weekdayHolidays('XOSL', 2027), ['01-01', '03-25', '03-26', '03-29', '05-06', '05-17', '12-24', '12-31']);
  assert.ok(weekdayHolidays('XOSL', 2024)!.includes('05-17'), 'Constitution Day');
  assert.deepEqual(weekdayHolidays('XCSE', 2026), ['01-01', '04-02', '04-03', '04-06', '05-14', '05-15', '05-25', '06-05', '12-24', '12-25', '12-31']);
  assert.deepEqual(weekdayHolidays('XCSE', 2027), ['01-01', '03-25', '03-26', '03-29', '05-06', '05-07', '05-17', '12-24', '12-31']);
  assert.deepEqual(weekdayHolidays('XHEL', 2026), ['01-01', '01-06', '04-03', '04-06', '05-01', '05-14', '06-19', '12-24', '12-25', '12-31']);
  assert.deepEqual(weekdayHolidays('XHEL', 2027), ['01-01', '01-06', '03-26', '03-29', '05-06', '06-25', '12-06', '12-24', '12-31']);
  assert.deepEqual(weekdayHolidays('XBSP', 2026), ['01-01', '02-16', '02-17', '04-03', '04-21', '05-01', '06-04', '09-07', '10-12', '11-02', '11-20', '12-24', '12-25', '12-31']);
  assert.deepEqual(weekdayHolidays('XBSP', 2027), ['01-01', '02-08', '02-09', '03-26', '04-21', '05-27', '09-07', '10-12', '11-02', '11-15', '12-24', '12-31']);
});

test('T177 tables: Milan, China, India, Korea, Taiwan, Singapore, Mexico; a year not published is not known', () => {
  assert.deepEqual(weekdayHolidays('XMIL', 2026), ['01-01', '04-03', '04-06', '05-01', '12-24', '12-25', '12-31']);
  assert.deepEqual(weekdayHolidays('XMIL', 2027), ['01-01', '03-26', '03-29']);
  assert.equal(weekdayHolidays('XSHG', 2026)!.length, 19);
  assert.equal(open('600519.SS', '2026-10-05T02:00:00Z'), false, 'National Day week');
  assert.equal(open('000001.SZ', '2026-10-08T02:00:00Z'), true);
  assert.ok(weekdayHolidays('XNSE', 2026)!.includes('01-15'), 'the one-off election closure');
  assert.equal(open('RELIANCE.NS', '2026-11-24T05:00:00Z'), false, 'Guru Nanak Jayanti');
  assert.ok(weekdayHolidays('XKRX', 2026)!.includes('06-03'), 'local elections');
  assert.equal(open('005930.KS', '2026-12-31T02:00:00Z'), false, 'the year-end closure');
  assert.equal(open('005930.KS', '2027-09-15T02:00:00Z'), false, 'Chuseok');
  assert.equal(open('2330.TW', '2027-02-02T02:00:00Z'), false, 'clearing only, no trading');
  assert.equal(open('D05.SI', '2027-10-28T02:00:00Z'), false, 'Deepavali');
  assert.equal(open('WALMEX.MX', '2026-11-16T16:00:00Z'), false, 'Revolution Day');
  for (const [sym, iso] of [['600519.SS', '2027-01-05T02:00:00Z'], ['RELIANCE.NS', '2027-01-05T05:00:00Z'], ['WALMEX.MX', '2027-01-05T16:00:00Z'], ['ENI.MI', '2028-01-05T10:00:00Z']])
    assert.equal(marketStatus(sym, at(iso)), null, `${sym}: its ${iso.slice(0, 4)} calendar isn't published`);
});

test('T177 days that can’t be vouched for are not known; the day before says closed with no next open', () => {
  assert.equal(marketStatus('ENI.MI', at('2027-12-24T09:00:00Z')), null, 'Milan’s 2027 half day has no published time');
  assert.equal(marketStatus('ENI.MI', at('2027-12-23T10:00:00Z'))?.open, true);
  const eve = marketStatus('ENI.MI', at('2027-12-23T17:00:00Z'))!;
  assert.deepEqual([eve.open, eve.opensAt, eve.closedAt], [false, undefined, '2027-12-23T16:30:00.000Z']);
  assert.equal(marketStatus('005930.KS', at('2027-01-04T02:00:00Z')), null, 'Korea’s first 2027 session: its late open isn’t announced');
  assert.equal(marketStatus('D05.SI', at('2027-12-24T02:00:00Z')), null, 'SGX has not published its 2027 half days');
  assert.equal(marketStatus('SAN.MC', at('2028-12-26T10:00:00Z')), null, 'a weekday Dec 26 never appeared in Madrid’s published years');
  assert.equal(marketStatus('NESN.SW', at('2028-08-01T10:00:00Z')), null, 'nor Aug 1 in Zurich’s');
  // Shanghai after its last 2026 session: closed, the next open not known; the pace waits the longest (12 h).
  const sh = marketStatus('600519.SS', at('2026-12-31T08:00:00Z'))!;
  assert.deepEqual([sh.open, sh.why, sh.opensAt, sh.closedAt], [false, 'after', undefined, '2026-12-31T07:00:00.000Z']);
  assert.deepEqual(refreshWait(['600519.SS'], at('2026-12-31T09:00:00Z'), 60_000, 900_000), { open: false, wait: 12 * 3600_000 });
});

test('T177 hours: lunch breaks, half days, São Paulo’s and Mexico City’s hours following the US clock change, Ash Wednesday', () => {
  // Shanghai 9:30–11:30, 13:00–15:00 (UTC+8).
  assert.equal(open('600519.SS', '2026-11-30T03:29:00Z'), true);
  assert.equal(marketStatus('600519.SS', at('2026-11-30T04:00:00Z'))?.why, 'break');
  assert.equal(open('600519.SS', '2026-11-30T06:59:00Z'), true);
  assert.equal(open('600519.SS', '2026-11-30T07:00:00Z'), false);
  // India 9:15–15:30 IST.
  assert.equal(open('RELIANCE.NS', '2026-11-30T03:44:00Z'), false);
  assert.equal(open('RELIANCE.NS', '2026-11-30T03:45:00Z'), true);
  assert.equal(open('RELIANCE.NS', '2026-11-30T10:00:00Z'), false);
  // Singapore: a midday break, and the morning only on Christmas Eve.
  assert.equal(marketStatus('D05.SI', at('2026-11-30T04:30:00Z'))?.why, 'break');
  const sgx = marketStatus('D05.SI', at('2026-12-24T03:00:00Z'))!;
  assert.deepEqual([sgx.open, sgx.early, sgx.closesAt], [true, true, '2026-12-24T04:00:00.000Z']);
  // Taiwan 9:00–13:30, Korea 9:00–15:30.
  assert.equal(open('2330.TW', '2026-11-30T05:29:00Z'), true);
  assert.equal(open('2330.TW', '2026-11-30T05:30:00Z'), false);
  assert.equal(open('005930.KS', '2026-11-30T06:29:00Z'), true);
  // Europe: Zurich and Milan to 17:30, Oslo to 16:25, Copenhagen to 17:00, Helsinki 10:00–18:30.
  assert.equal(open('NESN.SW', '2026-11-30T16:29:00Z'), true);
  assert.equal(open('NESN.SW', '2026-11-30T16:30:00Z'), false);
  assert.equal(open('EQNR.OL', '2026-11-30T15:24:00Z'), true);
  assert.equal(open('EQNR.OL', '2026-11-30T15:25:00Z'), false);
  assert.equal(open('NOVO-B.CO', '2026-11-30T16:00:00Z'), false);
  assert.equal(open('NOKIA.HE', '2026-11-30T07:59:00Z'), false);
  assert.equal(open('NOKIA.HE', '2026-11-30T16:29:00Z'), true);
  // Half days: Stockholm 13:00 (the Friday before All Saints’ Day), Oslo 13:05 the Wednesday before Easter, Madrid 14:00 on Christmas Eve.
  const st = marketStatus('VOLV-B.ST', at('2026-10-30T11:00:00Z'))!;
  assert.deepEqual([st.early, st.closesAt], [true, '2026-10-30T12:00:00.000Z']);
  assert.equal(marketStatus('VOLV-B.ST', at('2027-01-05T11:00:00Z'))?.early, true, 'the day before Epiphany');
  assert.equal(marketStatus('EQNR.OL', at('2027-03-24T11:00:00Z'))?.closesAt, '2027-03-24T12:05:00.000Z');
  assert.equal(marketStatus('SAN.MC', at('2026-12-24T12:00:00Z'))?.closesAt, '2026-12-24T13:00:00.000Z');
  // São Paulo: 10:00–18:00 now (the US is on standard time), 10:00–17:00 in July, Ash Wednesday from 13:00.
  assert.equal(open('PETR4.SA', '2026-11-30T20:59:00Z'), true, '17:59 in São Paulo');
  assert.equal(open('PETR4.SA', '2026-07-01T20:00:00Z'), false, '17:00 in July: closed');
  assert.equal(open('PETR4.SA', '2026-07-01T19:59:00Z'), true);
  assert.equal(open('PETR4.SA', '2027-02-10T15:59:00Z'), false, 'Ash Wednesday, 12:59');
  assert.equal(marketStatus('PETR4.SA', at('2027-02-10T14:00:00Z'))?.opensAt, '2027-02-10T16:00:00.000Z');
  // Mexico City (no clock change of its own): 8:30–15:00 now, 7:30–14:00 while the US is on summer time.
  assert.equal(open('WALMEX.MX', '2026-11-30T14:29:00Z'), false);
  assert.equal(open('WALMEX.MX', '2026-11-30T14:30:00Z'), true);
  assert.equal(open('WALMEX.MX', '2026-06-01T13:30:00Z'), true, '7:30 in June');
  assert.equal(open('WALMEX.MX', '2026-06-01T20:00:00Z'), false, '14:00 in June');
});

// ---------------------------------------------------------------- the Today stock tile

test('T177 Today tile: each row carries its own market note; crypto has none', async (t) => {
  const { dir, cleanup } = tempDir();
  const now = '2026-11-30T12:00:00Z'; // Monday: London and Zurich open, New York not yet, Tokyo closed
  const app = makeApp(dir, { now: new Date(now) });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const f: FetchLike = async (url) => {
    const syms = decodeURIComponent(/symbols=([^&]+)/.exec(String(url))?.[1] ?? '').split(',').filter(Boolean);
    return new Response(JSON.stringify({ spark: { result: syms.map((s) => ({ symbol: s, response: [{ meta: { symbol: s, regularMarketPrice: 100, chartPreviousClose: 99, regularMarketTime: at(now) / 1000 - 60, currency: 'USD' } }] })) } }));
  };
  app.dataSources = new DataSources({ choices: () => ({ quote: 'yahoo' }), keys: { get: () => undefined }, fetch: f, now: () => at(now) });
  app.liveWatches = new LiveWatches(app, app.store.db);
  for (const s of ['NESN.SW', 'AAPL', '7203.T', 'BTC-USD']) app.liveWatches.add({ kind: 'price', symbol: s, when: 'track', how: 'chat' });
  const view = await stocksOf(app)!.view();
  const by = (s: string) => view.trackers.find((r) => r.symbol === s)!;
  assert.deepEqual(by('NESN.SW').market, { open: true, at: '2026-11-30T16:30:00.000Z' });
  assert.deepEqual(by('AAPL').market, { open: false, at: '2026-11-30T14:30:00.000Z' });
  assert.deepEqual(by('7203.T').market, { open: false, at: '2026-12-01T00:00:00.000Z' });
  assert.equal(by('BTC-USD').market, undefined);
  assert.equal(by('NESN.SW').price, 100);
  assert.deepEqual(marketBrief('VOLV-B.ST', at('2026-10-30T11:00:00Z')), { open: true, at: '2026-10-30T12:00:00.000Z', early: true });
  assert.deepEqual(marketBrief('PETR4.SA', at('2026-11-20T15:00:00Z')), { open: false, at: '2026-11-23T13:00:00.000Z', holiday: true });
});
