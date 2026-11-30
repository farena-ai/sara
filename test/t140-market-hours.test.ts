// T140 (C22): each exchange's own hours and holidays for the stocks ticker, the Today stock tile and the
// "tell me when" price alerts. Fixed clocks only; no network (fake fetches over recorded answers).
import assert from 'node:assert/strict';
import test from 'node:test';
import { DataSources, type FetchLike } from '../src/data-sources.ts';
import { LiveWatches } from '../src/live-watch.ts';
import { EXCHANGES, exchangeOf, jpxHolidays, marketStatus, priceCheckCanWait, refreshWait, SETTLE_MS, usMarketOpen } from '../src/market-hours.ts';
import { INTERVAL, resetTickerCaches, tickerData, type NewsItem, type StockItem, type TickerDeps } from '../src/tickers.ts';
// @ts-expect-error plain JS module shared with the browser
import { marketNote, sameLocalDay } from '../web/ticker-logic.js';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

const at = (iso: string) => Date.parse(iso);
const open = (sym: string, iso: string) => marketStatus(sym, at(iso))?.open;
const weekdayHolidays = (id: string, year: number) =>
  [...(EXCHANGES[id].holidays(year) ?? new Map()).keys()].filter((k) => {
    const [m, d] = k.split('-').map(Number);
    const w = new Date(Date.UTC(year, m - 1, d)).getUTCDay();
    return w > 0 && w < 6;
  }).sort();

// ---------------------------------------------------------------- which exchange

test('T140 a symbol’s exchange from its suffix or index; crypto, currencies, futures and unknown suffixes are not known', () => {
  const ex = (s: string) => exchangeOf(s)?.id;
  assert.equal(ex('AAPL'), 'XNYS');
  assert.equal(ex('brk-b'), 'XNYS');
  assert.equal(ex('BRK.B'), 'XNYS');
  assert.equal(ex('^GSPC'), 'XNYS');
  assert.equal(ex('SHOP.TO'), 'XTSE');
  assert.equal(ex('VOD.L'), 'XLON');
  assert.equal(ex('^FTSE'), 'XLON');
  assert.equal(ex('SAP.DE'), 'XETR');
  assert.equal(ex('MC.PA'), 'XPAR');
  assert.equal(ex('ASML.AS'), 'XPAR');
  assert.equal(ex('7203.T'), 'XTKS');
  assert.equal(ex('0700.HK'), 'XHKG');
  assert.equal(ex('BHP.AX'), 'XASX');
  for (const s of ['BTC-USD', 'EURUSD=X', 'ES=F', '^XYZ', 'FOO.ZZ', '']) assert.equal(ex(s), undefined, s);
  assert.equal(marketStatus('BTC-USD', at('2026-11-28T12:00:00Z')), null, 'crypto: not known, so callers behave as before');
});

// ---------------------------------------------------------------- holidays

test('T140 holidays by rule: Toronto, London, Xetra, Euronext and Sydney for 2026 and 2027', () => {
  assert.deepEqual(weekdayHolidays('XTSE', 2026), ['01-01', '02-16', '04-03', '05-18', '07-01', '08-03', '09-07', '10-12', '12-25', '12-28']);
  assert.deepEqual(weekdayHolidays('XTSE', 2027), ['01-01', '02-15', '03-26', '05-24', '07-01', '08-02', '09-06', '10-11', '12-27', '12-28']);
  assert.deepEqual(weekdayHolidays('XLON', 2026), ['01-01', '04-03', '04-06', '05-04', '05-25', '08-31', '12-25', '12-28']);
  assert.deepEqual(weekdayHolidays('XLON', 2027), ['01-01', '03-26', '03-29', '05-03', '05-31', '08-30', '12-27', '12-28']);
  assert.deepEqual(weekdayHolidays('XETR', 2026), ['01-01', '04-03', '04-06', '05-01', '12-24', '12-25', '12-31']);
  assert.deepEqual(weekdayHolidays('XPAR', 2027), ['01-01', '03-26', '03-29'], 'Christmas Eve and New Year’s Eve are short days there, not holidays');
  assert.deepEqual(weekdayHolidays('XASX', 2026), ['01-01', '01-26', '04-03', '04-06', '06-08', '12-25', '12-28']);
  // Anzac Day on a Sunday (2027) is not moved for the exchange.
  assert.equal(open('BHP.AX', '2027-04-26T01:00:00Z'), true);
});

test('T140 Japan: equinoxes, the in-between citizens’ holiday, Sunday substitutes and the exchange’s year-end days', () => {
  const h26 = jpxHolidays(2026);
  assert.equal(h26.get('03-20'), 'Vernal Equinox Day');
  assert.equal(h26.get('09-23'), 'Autumnal Equinox Day');
  assert.equal(h26.get('09-22'), "Citizens' holiday", 'between Respect for the Aged Day (21) and the equinox (23)');
  assert.equal(h26.get('05-06'), 'Substitute holiday', 'Constitution Day on a Sunday, the 4th and 5th already off');
  assert.equal(jpxHolidays(2027).get('03-22'), 'Substitute holiday', 'the equinox on Sunday 21 March');
  assert.equal(jpxHolidays(2023).get('01-02'), 'Substitute holiday', 'Jan 1 on a Sunday');
  assert.equal(jpxHolidays(2023).has('01-04'), false, 'trading starts again on the 4th');
  assert.equal(open('7203.T', '2026-09-22T01:00:00Z'), false);
  assert.equal(open('7203.T', '2026-12-31T01:00:00Z'), false);
  // The lunch break (11:30–12:30) and the 15:30 close.
  assert.equal(open('7203.T', '2026-11-30T02:00:00Z'), true);
  const lunch = marketStatus('7203.T', at('2026-11-30T03:00:00Z'))!;
  assert.deepEqual([lunch.open, lunch.why, lunch.opensAt], [false, 'break', '2026-11-30T03:30:00.000Z']);
  assert.equal(open('7203.T', '2026-11-30T06:29:00Z'), true);
  assert.equal(open('7203.T', '2026-11-30T06:30:00Z'), false);
});

test('T140 Hong Kong: the lunar holidays from a table for 2026–2027; any other year is not known', () => {
  assert.equal(open('0700.HK', '2026-02-17T02:00:00Z'), false, 'Lunar New Year');
  assert.equal(open('0700.HK', '2026-02-16T02:00:00Z'), true, 'the eve: a morning session');
  assert.equal(open('0700.HK', '2026-02-16T06:00:00Z'), false, 'no afternoon on the eve');
  const gf = marketStatus('0700.HK', at('2026-04-03T03:00:00Z'))!;
  assert.equal(gf.holiday, 'Good Friday');
  assert.equal(gf.opensAt, '2026-04-08T01:30:00.000Z', 'past the weekend, Ching Ming and the day after Easter Monday');
  assert.equal(open('0700.HK', '2027-09-16T02:00:00Z'), false);
  assert.equal(marketStatus('0700.HK', at('2028-03-01T02:00:00Z')), null);
});

// ---------------------------------------------------------------- hours

test('T140 New York: holidays, short days and the clocks changing; London on summer time; Paris’s short Christmas Eve', () => {
  const tg = marketStatus('AAPL', at('2026-11-26T16:00:00Z'))!;
  assert.deepEqual([tg.open, tg.why, tg.holiday, tg.opensAt, tg.closedAt], [false, 'holiday', 'Thanksgiving', '2026-11-27T14:30:00.000Z', '2026-11-25T21:00:00.000Z']);
  const after = marketStatus('AAPL', at('2026-11-27T15:00:00Z'))!;
  assert.deepEqual([after.open, after.early, after.closesAt], [true, true, '2026-11-27T18:00:00.000Z']);
  assert.equal(usMarketOpen(at('2026-03-09T13:29:00Z')), false, 'the Monday after the US clocks go forward: 9:29 EDT');
  assert.equal(usMarketOpen(at('2026-03-09T13:30:00Z')), true);
  assert.equal(open('VOD.L', '2026-07-01T07:00:00Z'), true, '8:00 in London on summer time');
  assert.equal(open('VOD.L', '2026-07-01T15:30:00Z'), false, '16:30 BST');
  assert.equal(open('VOD.L', '2026-12-24T12:15:00Z'), true);
  assert.equal(open('VOD.L', '2026-12-24T12:31:00Z'), false, 'closes 12:30 on Christmas Eve');
  assert.equal(open('MC.PA', '2026-12-24T13:00:00Z'), true);
  assert.equal(open('MC.PA', '2026-12-24T13:06:00Z'), false, 'closes 14:05 on Christmas Eve');
  assert.equal(open('SAP.DE', '2026-12-24T10:00:00Z'), false, 'Xetra is shut on Christmas Eve');
  assert.equal(open('SHOP.TO', '2026-05-18T15:00:00Z'), false, 'Victoria Day');
  assert.equal(marketStatus('SAP.DE', at('2026-11-28T12:00:00Z'))!.why, 'weekend');
});

test('T140 how long prices can wait: 90 s while one market is open, once after a close, then until the next open', () => {
  const O = 90_000, C = 20 * 60_000;
  // Monday 12:00 UTC: London is open, New York isn't yet.
  assert.deepEqual(refreshWait(['AAPL', 'VOD.L'], at('2026-11-30T12:00:00Z'), O, C), { open: true, wait: O });
  // 16:05 New York, just closed: one more fetch when the closing prices are in.
  assert.deepEqual(refreshWait(['AAPL'], at('2026-11-30T21:05:00Z'), O, C), { open: false, wait: 15 * 60_000 });
  // Later that evening: not until a minute after Tuesday's open.
  assert.deepEqual(refreshWait(['AAPL'], at('2026-12-01T05:00:00Z'), O, C), { open: false, wait: at('2026-12-01T14:31:00Z') - at('2026-12-01T05:00:00Z') });
  // Saturday: the first market to open (London, Monday 8:00), capped at 12 hours.
  assert.deepEqual(refreshWait(['AAPL', 'VOD.L'], at('2026-11-28T12:00:00Z'), O, C), { open: false, wait: 12 * 3600_000 });
  // Something not known (crypto): as before, New York's hours and 20 minutes.
  assert.deepEqual(refreshWait(['BTC-USD'], at('2026-11-28T12:00:00Z'), O, C), { open: false, wait: C });
  assert.deepEqual(refreshWait(['BTC-USD'], at('2026-11-30T15:00:00Z'), O, C), { open: true, wait: O });
  // A price alert waits only once the closing price was checked.
  const sat = at('2026-11-28T12:00:00Z');
  assert.equal(priceCheckCanWait('AAPL', sat, '2026-11-27T18:30:00.000Z'), true, 'checked after Friday’s 13:00 close settled');
  assert.equal(priceCheckCanWait('AAPL', sat, '2026-11-27T18:05:00.000Z'), false, 'last check before the close settled');
  assert.equal(priceCheckCanWait('AAPL', sat, null), false);
  assert.equal(priceCheckCanWait('BTC-USD', sat, '2026-11-28T11:59:00.000Z'), false);
  assert.equal(priceCheckCanWait('AAPL', at('2026-11-27T18:00:00Z') + SETTLE_MS - 1, '2026-11-27T18:19:00.000Z'), false);
});

// ---------------------------------------------------------------- "tell me when" price alerts

const spark = (syms: string[]) => JSON.stringify({ spark: { result: syms.map((s) => ({ symbol: s, response: [{ meta: { symbol: s, regularMarketPrice: 100, chartPreviousClose: 100, regularMarketTime: 1794584978, currency: s.endsWith('.L') ? 'GBp' : 'USD' } }] })) } });

test('T140 price alerts are not checked while their market is closed and its closing price is in; each market by its own hours', async (t) => {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-11-13T20:55:00Z') }; // Friday 15:55 in New York, London closed at 16:30 UTC
  const app = makeApp(dir, clock);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const asked: string[][] = [];
  const f: FetchLike = async (url) => {
    const syms = decodeURIComponent(/symbols=([^&]+)/.exec(String(url))?.[1] ?? '').split(',').filter(Boolean);
    asked.push(syms.sort());
    return new Response(spark(syms), { status: 200 });
  };
  app.dataSources = new DataSources({ choices: () => ({ quote: 'yahoo' }), keys: { get: () => undefined }, fetch: f, now: () => clock.now.getTime() });
  const w = new LiveWatches(app, app.store.db);
  app.liveWatches = w;
  w.add({ kind: 'price', symbol: 'AAPL', when: 'above', value: 400, how: 'chat' });
  w.add({ kind: 'price', symbol: 'VOD.L', when: 'above', value: 400, how: 'chat' });
  const go = async (iso: string) => {
    clock.now = new Date(iso);
    const n = asked.length;
    await w.check(clock.now);
    return asked.length > n ? asked.at(-1)! : [];
  };
  assert.deepEqual(await go('2026-11-13T20:55:00Z'), ['AAPL', 'VOD.L'], 'first check: London’s closing price too');
  assert.deepEqual(await go('2026-11-13T20:56:01Z'), ['AAPL'], 'London closed and its close is in: only New York');
  assert.deepEqual(await go('2026-11-13T21:10:00Z'), ['AAPL'], 'just after the close: still checked');
  assert.deepEqual(await go('2026-11-13T21:21:00Z'), ['AAPL'], 'once more when the closing price is in');
  assert.deepEqual(await go('2026-11-13T21:23:00Z'), [], 'then nothing');
  assert.deepEqual(await go('2026-11-14T15:00:00Z'), [], 'nothing on Saturday');
  assert.deepEqual(await go('2026-11-16T08:01:00Z'), ['VOD.L'], 'London opens first on Monday');
  assert.deepEqual(await go('2026-11-16T14:31:00Z'), ['AAPL', 'VOD.L']);
});

// ---------------------------------------------------------------- the ticker

function tickerSetup(t: { after: (fn: () => void) => void }, iso: string, symbols: string[]) {
  const { dir, cleanup } = tempDir();
  const clock = { t: at(iso) };
  const app: TestApp = makeApp(dir, { now: new Date(iso) });
  t.after(() => {
    app.store.close();
    cleanup();
    resetTickerCaches();
  });
  resetTickerCaches();
  app.settings.update({ tickers: { stocks: { on: true, indices: false, active: false, gainers: false, losers: false, symbols } } });
  const urls: string[] = [];
  const f: FetchLike = async (url) => {
    urls.push(String(url));
    if (String(url).includes('v7/finance/spark')) {
      const syms = decodeURIComponent(/symbols=([^&]+)/.exec(String(url))?.[1] ?? '').split(',');
      return new Response(spark(syms), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('', { status: 503 });
  };
  app.dataSources = new DataSources({ choices: () => ({}), keys: { get: () => undefined }, fetch: f, now: () => clock.t });
  const get = () => tickerData(app, 'stocks', { now: () => clock.t });
  return { clock, urls, get };
}

test('T140 ticker: each item carries its market (open until / closed until); 90 s while any is open', async (t) => {
  const { get } = tickerSetup(t, '2026-11-30T12:00:00Z', ['VOD.L', 'AAPL', 'BTC-USD']);
  const d = await get();
  const by = (s: string) => (d.items as StockItem[]).find((i) => i.symbol === s)!;
  assert.deepEqual(by('VOD.L').market, { open: true, at: '2026-11-30T16:30:00.000Z' });
  assert.deepEqual(by('AAPL').market, { open: false, at: '2026-11-30T14:30:00.000Z' });
  assert.equal(by('BTC-USD').market, undefined, 'not known: no note');
  assert.equal(d.live, true);
  assert.equal(d.next, INTERVAL.stocksOpen);
});

test('T140 ticker: a closed market is not fetched again until it opens; the cached answer’s market notes stay current', async (t) => {
  const { clock, urls, get } = tickerSetup(t, '2026-11-28T12:00:00Z', ['VOD.L', 'AAPL']); // Saturday
  const first = await get();
  assert.equal(first.live, false);
  assert.equal(first.next, 12 * 3600_000, 'the longest wait');
  const n = urls.length;
  clock.t = at('2026-11-28T20:00:00Z');
  await get();
  assert.equal(urls.length, n, 'no fetch on a closed weekend');
  // Sunday night the wait runs out: one fetch, and then until London's Monday open.
  clock.t = at('2026-11-29T00:00:01Z');
  const sun = await get();
  assert.ok(urls.length > n, 'fetched again');
  assert.equal(sun.next, at('2026-11-29T12:00:01Z') - clock.t);
  clock.t = at('2026-11-30T08:00:30Z');
  const mon = await get();
  const vod = (mon.items as StockItem[]).find((i) => i.symbol === 'VOD.L')!;
  assert.equal(vod.market?.open, true, 'open now, before the next fetch');
  assert.equal(mon.live, true);
});

test('T140 ticker: a holiday is marked; the US screens on Thanksgiving are not asked again all day', async (t) => {
  const { clock, urls, get } = tickerSetup(t, '2026-11-26T15:00:00Z', ['AAPL']);
  const d = await get();
  assert.deepEqual((d.items[0] as StockItem).market, { open: false, at: '2026-11-27T14:30:00.000Z', holiday: true });
  const n = urls.length;
  clock.t = at('2026-11-26T22:00:00Z');
  await get();
  assert.equal(urls.length, n);
});

// ---------------------------------------------------------------- the popover note (web/ticker-logic.js)

test('T140 popover note: open, a short day, a holiday, closed; nothing when the market is not known', () => {
  assert.equal(marketNote({ open: true, at: '2026-11-30T21:00:00Z' }), 'open');
  assert.equal(marketNote({ open: true, at: '2026-11-27T18:00:00Z', early: true }), 'early');
  assert.equal(marketNote({ open: false, at: '2026-11-27T14:30:00Z', holiday: true }), 'holiday');
  assert.equal(marketNote({ open: false, at: '2026-11-30T14:30:00Z' }), 'closed');
  assert.equal(marketNote(undefined), null);
  assert.equal(marketNote({ open: false }), null);
  const now = at('2026-11-30T12:00:00Z');
  assert.equal(sameLocalDay(new Date(now + 60_000).toISOString(), now), true);
  assert.equal(sameLocalDay(new Date(now + 3 * 86_400_000).toISOString(), now), false, 'another day: the weekday is shown too');
});

// ---------------------------------------------------------------- news: a failing feed keeps its headlines

test('T140 news fix: one failing feed keeps its last headlines (its own time) while the other feeds update', async (t) => {
  const { dir, cleanup } = tempDir();
  const clock = { t: at('2026-11-30T12:00:00Z') };
  const app: TestApp = makeApp(dir, { now: new Date(clock.t) });
  t.after(() => {
    app.store.close();
    cleanup();
    resetTickerCaches();
  });
  resetTickerCaches();
  app.settings.update({ tickers: { news: { on: true, sources: ['bbc', 'npr'], categories: ['top'] } } });
  let nprDown = false;
  const feed: TickerDeps['feed'] = async (url) => {
    if (url.includes('npr') && nprDown) throw new Error('timed out');
    const who = url.includes('npr') ? 'npr' : 'bbc';
    return { title: who, items: [{ key: `${who}-${clock.t}`, title: `${who} story ${clock.t}`, link: null, published: new Date(clock.t - 60_000).toISOString() }] };
  };
  const first = await tickerData(app, 'news', { now: () => clock.t, feed });
  assert.deepEqual(first.sources.sort(), ['BBC News', 'NPR']);
  clock.t += INTERVAL.news + 1000;
  nprDown = true;
  const second = await tickerData(app, 'news', { now: () => clock.t, feed });
  assert.equal(second.stale, undefined);
  const items = second.items as NewsItem[];
  assert.ok(items.some((i) => i.source === 'NPR'), 'NPR’s last headlines stay');
  assert.ok(items.some((i) => i.source === 'BBC News' && i.title.endsWith(String(clock.t))), 'BBC updated');
  assert.equal(second.at, first.at, 'the time shown is the oldest data’s');
  // Every feed failing is still a failed update (the last answer, marked stale).
  clock.t += INTERVAL.news + 1000;
  const all = await tickerData(app, 'news', { now: () => clock.t, feed: async () => { throw new Error('offline'); } });
  assert.equal(all.stale, true);
  assert.match(all.error ?? '', /No feed answered/);
});

