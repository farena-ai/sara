// T130 (owner request): the news, stocks and sports tickers. No network: every answer is a saved
// sample in test/fixtures/t130 (and e1/e4) served by a fake transport or a fake fetch.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { DataSources, leagueOf, parseYahooScreener, type FetchLike } from '../src/data-sources.ts';
import { openFeed } from '../src/feed-together.ts';
import { setNetTransport, setPrivateLocal } from '../src/net-guard.ts';
import { createSaraServer } from '../src/server.ts';
import { backoff, defaultTickers, espnGameLink, INTERVAL, newsFeeds, normTickers, resetTickerCaches, tickerData, tickersOf, usMarketOpen, type SportItem, type StockItem, type NewsItem, type TickerDeps } from '../src/tickers.ts';
// @ts-expect-error plain JS module shared with the browser
import { barMode, loopSeconds, nextPoll, reducedMotion } from '../web/ticker-logic.js';
import { makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

const FX = join(ROOT, 'test', 'fixtures', 't130');
const fx = (name: string) => readFileSync(join(FX, name), 'utf8');
const e4 = (name: string) => readFileSync(join(ROOT, 'test', 'fixtures', 'e4', name), 'utf8');

/** A fake network: answers by URL part, counts every request. */
function fakeNet(routes: Record<string, string | (() => string) | { status: number }>) {
  const urls: string[] = [];
  const f: FetchLike = async (url) => {
    urls.push(String(url));
    const hit = Object.entries(routes).find(([k]) => String(url).includes(k));
    if (!hit) throw new TypeError('fetch failed');
    const v = hit[1];
    if (typeof v === 'object') return new Response('', { status: v.status });
    return new Response(typeof v === 'function' ? v() : v, { status: 200, headers: { 'content-type': String(url).includes('.json') || String(url).includes('finance') || String(url).includes('espn.com/apis') ? 'application/json' : 'application/rss+xml' } });
  };
  return { f, urls };
}

function setup(t: { after: (fn: () => void) => void }, clockAt = '2026-11-30T12:00:00Z') {
  const { dir, cleanup } = tempDir();
  const clock = { t: Date.parse(clockAt) };
  const app: TestApp = makeApp(dir, { now: new Date(clockAt) });
  app.settings.update({ timeZone: 'America/Chicago' });
  t.after(() => {
    app.store.close();
    cleanup();
    resetTickerCaches();
    setNetTransport();
    setPrivateLocal(false);
  });
  resetTickerCaches();
  return { app, clock, dir };
}

/** The feed loader the server uses (the guarded fetch and the real parser), with a public DNS answer. */
const realFeed: TickerDeps['feed'] = (u) => openFeed(u, { lookup: async () => ['93.184.216.34'] });

// ---------------------------------------------------------------- settings

test('T130 settings: all three off by default, and settings saved before the tickers existed read as off', (t) => {
  const { app } = setup(t);
  const s = tickersOf(app);
  assert.equal(s.news.on, false);
  assert.equal(s.stocks.on, false);
  assert.equal(s.sports.on, false);
  assert.deepEqual(normTickers({}), defaultTickers());
  // A patch keeps what it doesn't name; unknown sources, leagues and categories are dropped.
  const n = normTickers({ news: { on: true, sources: ['bbc', 'nope'], categories: ['world', 'gossip'] }, sports: { leagues: ['nfl', 'ncaaw', 'xfl'], show: 'sometimes' } }, s);
  assert.deepEqual(n.news.sources, ['bbc']);
  assert.deepEqual(n.news.categories, ['world']);
  assert.deepEqual(n.sports.leagues, ['nfl', 'ncaaw']);
  assert.equal(n.sports.show, 'today', 'a bad choice keeps the old one');
  assert.equal(n.stocks.on, false, 'untouched');
  // Strict (PUT): a bad symbol or feed is an error, not dropped quietly.
  assert.throws(() => normTickers({ stocks: { symbols: ['AAPL', 'not a symbol'] } }, s, true), /isn’t a ticker symbol/);
  assert.throws(() => normTickers({ news: { custom: ['http://plain.example.com/rss'] } }, s, true), /isn’t a feed address/);
  assert.equal(normTickers({ stocks: { count: 99 } }, s).stocks.count, 10);
});

test('T130 settings round trip through the server: GET, PUT a part, the rest and other settings stay', async (t) => {
  const { app, dir } = setup(t);
  app.settings.update({ disclosureAcceptedAt: '2026-11-01T00:00:00Z', ownerName: 'Pat' });
  const auth = new OwnerAuth(dir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), info: { version: '3.63.0', revision: null, startedAt: new Date().toISOString() } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
  const first = await call('/api/tickers');
  assert.equal(first.status, 200);
  assert.equal(first.json.settings.news.on, false);
  assert.ok(first.json.sources.some((s: { id: string }) => s.id === 'bbc'));
  assert.ok(first.json.leagues.includes('ncaaw'), 'NCAA leagues beyond the data tools');
  const put = await call('/api/tickers', 'PUT', { sports: { on: true, favorites: [{ league: 'nhl', id: '4', abbr: 'CHI', name: 'Chicago Blackhawks' }], speed: 'fast' } });
  assert.equal(put.status, 200);
  const again = (await call('/api/tickers')).json.settings;
  assert.equal(again.sports.on, true);
  assert.equal(again.sports.speed, 'fast');
  assert.deepEqual(again.sports.favorites, [{ league: 'nhl', id: '4', abbr: 'CHI', name: 'Chicago Blackhawks' }]);
  assert.equal(again.news.on, false, 'news untouched');
  assert.equal(app.settings.get().ownerName, 'Pat', 'other settings untouched');
  assert.equal((await call('/api/tickers', 'PUT', { stocks: { symbols: ['$$$ nope'] } })).status, 400);
  assert.equal((await call('/api/tickers/data/weather')).status, 404);
  // Off: nothing is fetched, the answer says so.
  const off = await call('/api/tickers/data/news');
  assert.equal(off.json.state, 'off');
});

// ---------------------------------------------------------------- off and private: no fetch

test('T130 off by default: asking for data fetches nothing', async (t) => {
  const { app, clock } = setup(t);
  const net = fakeNet({});
  setNetTransport(net.f as typeof fetch);
  app.dataSources = new DataSources({ choices: () => ({}), keys: { get: () => undefined }, fetch: net.f, now: () => clock.t });
  let feeds = 0;
  for (const k of ['news', 'stocks', 'sports'] as const) {
    const d = await tickerData(app, k, { now: () => clock.t, feed: async () => (feeds++, { title: '', items: [] }) });
    assert.equal(d.state, 'off');
    assert.deepEqual(d.items, []);
  }
  assert.equal(net.urls.length + feeds, 0, 'no request at all');
});

test('T130 “Nothing leaves this computer” stops every ticker fetch and says so', async (t) => {
  const { app, clock } = setup(t);
  app.settings.update({ tickers: { news: { on: true }, stocks: { on: true }, sports: { on: true } } });
  const net = fakeNet({});
  app.dataSources = new DataSources({ choices: () => ({}), keys: { get: () => undefined }, fetch: net.f, now: () => clock.t });
  setPrivateLocal(true);
  let feeds = 0;
  for (const k of ['news', 'stocks', 'sports'] as const) assert.equal((await tickerData(app, k, { now: () => clock.t, feed: async () => (feeds++, { title: '', items: [] }) })).state, 'private');
  assert.equal(net.urls.length + feeds, 0);
});

// ---------------------------------------------------------------- news

test('T130 news: RSS, Atom and RDF samples through the guarded fetch → one list, newest first, with sources and links', async (t) => {
  const { app, clock } = setup(t);
  app.settings.update({ tickers: { news: { on: true, sources: ['bbc', 'verge', 'dw'], categories: ['top', 'technology'] } } });
  const net = fakeNet({ 'feeds.bbci.co.uk': fx('bbc-news.xml'), 'theverge.com': fx('verge-atom.xml'), 'rss.dw.com': fx('dw-rdf.xml') });
  setNetTransport(net.f as typeof fetch);
  // Which feeds: BBC top + technology, The Verge (technology), DW has neither, so its main feed.
  assert.deepEqual(newsFeeds(tickersOf(app).news).map((f) => f.url), ['https://feeds.bbci.co.uk/news/rss.xml', 'https://feeds.bbci.co.uk/news/technology/rss.xml', 'https://www.theverge.com/rss/index.xml', 'https://rss.dw.com/rdf/rss-en-all']);
  const d = await tickerData(app, 'news', { now: () => clock.t, feed: realFeed });
  assert.equal(d.state, 'ok');
  assert.deepEqual(d.sources.sort(), ['BBC News', 'DW', 'The Verge']);
  const items = d.items as NewsItem[];
  assert.ok(items.length >= 10, `${items.length} headlines`);
  const times = items.map((i) => i.at ?? '');
  assert.deepEqual(times, [...times].sort().reverse(), 'newest first');
  assert.ok(items.every((i) => i.link === null || i.link.startsWith('https://') || i.link.startsWith('http://')));
  assert.equal(new Set(items.map((i) => i.title.toLowerCase())).size, items.length, 'the same headline once (BBC top and tech share a sample)');
  assert.equal(d.next, INTERVAL.news);
  assert.equal(d.at, new Date(clock.t).toISOString(), 'the time of the data is shown');
});

test('T130 news: cached for 10 minutes, then fetched again; a failure backs off and keeps the last items, marked stale', async (t) => {
  const { app, clock } = setup(t);
  app.settings.update({ tickers: { news: { on: true, sources: ['bbc'], categories: ['top'] } } });
  let fail = false;
  let calls = 0;
  const feed: TickerDeps['feed'] = async () => {
    calls++;
    if (fail) throw new Error('no connection');
    return { title: 'BBC', items: [{ key: 'a', title: 'A headline', link: 'https://www.bbc.co.uk/news/a', published: new Date(clock.t - 60_000).toISOString() }] };
  };
  const first = await tickerData(app, 'news', { now: () => clock.t, feed });
  assert.equal(calls, 1);
  clock.t += 5 * 60_000;
  const cached = await tickerData(app, 'news', { now: () => clock.t, feed });
  assert.equal(calls, 1, 'within 10 minutes: no fetch');
  assert.equal(cached.next, 5 * 60_000);
  clock.t += 6 * 60_000;
  fail = true;
  const stale = await tickerData(app, 'news', { now: () => clock.t, feed });
  assert.equal(calls, 2);
  assert.equal(stale.stale, true);
  assert.equal(stale.items.length, 1, 'the last good items stay');
  assert.equal(stale.at, first.at, 'with their own time, not now');
  // Backoff: 1 minute, then 2, then 4 …, up to 30.
  assert.deepEqual([1, 2, 3, 6, 9].map(backoff), [60_000, 120_000, 240_000, 1_800_000, 1_800_000]);
  clock.t += 30_000;
  await tickerData(app, 'news', { now: () => clock.t, feed });
  assert.equal(calls, 2, 'no retry before the backoff ends');
  clock.t += 31_000;
  fail = false;
  const back = await tickerData(app, 'news', { now: () => clock.t, feed });
  assert.equal(calls, 3);
  assert.equal(back.stale, undefined);
});

// ---------------------------------------------------------------- stocks

test('T130 stocks: Yahoo screener samples → gainers up, losers down, market state read', () => {
  const g = parseYahooScreener(JSON.parse(fx('yahoo-screener-day_gainers.json')), '2026-11-30T12:00:00Z');
  const l = parseYahooScreener(JSON.parse(fx('yahoo-screener-day_losers.json')), '2026-11-30T12:00:00Z');
  const a = parseYahooScreener(JSON.parse(fx('yahoo-screener-most_actives.json')), '2026-11-30T12:00:00Z');
  assert.equal(g.quotes.length, 4);
  assert.ok(g.quotes.every((q) => (q.changePct ?? 0) > 0));
  assert.ok(l.quotes.every((q) => (q.changePct ?? 0) < 0));
  assert.ok(a.quotes.every((q) => q.price > 0 && q.symbol && q.source === 'Yahoo Finance'));
  assert.equal(g.marketState, 'PRE');
});

test('T130 stocks: indexes, my symbols and the three lists, in groups; closed market → no refresh until it opens; a keyed provider is never spent', async (t) => {
  const { app, clock } = setup(t);
  app.settings.update({ tickers: { stocks: { on: true, symbols: ['AAPL'], count: 4 } } });
  const spark = JSON.parse(fx('yahoo-spark-indices.json'));
  spark.spark.result.push({ symbol: 'AAPL', response: [{ meta: { symbol: 'AAPL', regularMarketPrice: 200, chartPreviousClose: 190, regularMarketTime: 1795800000, currency: 'USD', shortName: 'Apple' } }] });
  const net = fakeNet({ 'scrIds=most_actives': fx('yahoo-screener-most_actives.json'), 'scrIds=day_gainers': fx('yahoo-screener-day_gainers.json'), 'scrIds=day_losers': fx('yahoo-screener-day_losers.json'), 'v7/finance/spark': JSON.stringify(spark), 'api.nasdaq.com': { status: 503 } });
  // The person picked Alpha Vantage (25 requests a day): the ticker goes keyless instead.
  app.dataSources = new DataSources({ choices: () => ({ quote: 'alphavantage' }), keys: { get: () => 'KEY' }, fetch: net.f, now: () => clock.t });
  const d = await tickerData(app, 'stocks', { now: () => clock.t });
  assert.equal(d.state, 'ok');
  assert.ok(!net.urls.some((u) => u.includes('alphavantage')), 'no keyed request');
  const items = d.items as StockItem[];
  const groups = [...new Set(items.map((i) => i.group))];
  assert.deepEqual(groups, ['index', 'mine', 'active', 'gainers', 'losers']);
  assert.deepEqual(items.filter((i) => i.group === 'index').map((i) => i.name), ['S&P 500', 'Dow', 'Nasdaq', 'Russell 2000']);
  const aapl = items.find((i) => i.group === 'mine')!;
  assert.equal(aapl.symbol, 'AAPL');
  assert.ok((aapl.pct ?? 0) > 0);
  assert.ok(items.filter((i) => i.group === 'losers').every((i) => (i.pct ?? 0) < 0));
  assert.match(aapl.link, /^https:\/\/finance\.yahoo\.com\/quote\/AAPL$/);
  assert.equal(d.live, false, 'Monday 7:00 in New York: before the open');
  assert.equal(d.delayed, true);
  // T140: closed since Friday's close, so not asked again until a minute after Monday's 9:30 open.
  assert.equal(d.next, Date.parse('2026-11-30T14:31:00Z') - clock.t);
  assert.ok(d.next > INTERVAL.stocksClosed);
  // Market hours: Monday 10:00 in New York is open; Saturday is not.
  assert.equal(usMarketOpen(Date.parse('2026-11-30T15:00:00Z')), true);
  assert.equal(usMarketOpen(Date.parse('2026-11-28T15:00:00Z')), false);
});

// ---------------------------------------------------------------- sports

function sportsApp(t: { after: (fn: () => void) => void }, nhl: string, settings: Record<string, unknown>) {
  const { app, clock } = setup(t, '2026-11-29T23:30:00Z');
  app.settings.update({ tickers: { sports: { on: true, leagues: ['nhl', 'ncaaf'], ...settings } } });
  const net = fakeNet({ 'hockey/nhl/scoreboard': nhl, 'college-football/scoreboard': fx('espn-ncaaf-scoreboard.json') });
  app.dataSources = new DataSources({ choices: () => ({}), keys: { get: () => undefined }, fetch: net.f, now: () => clock.t });
  return { app, clock, net };
}

test('T130 sports: today’s games from ESPN samples; a favorite team is marked and comes first; links go to ESPN', async (t) => {
  const { app, clock } = sportsApp(t, fx('espn-nhl-scoreboard.json'), { favorites: [{ league: 'nhl', id: '1', abbr: 'BOS', name: 'Boston Bruins' }] });
  const d = await tickerData(app, 'sports', { now: () => clock.t });
  const items = d.items as SportItem[];
  assert.deepEqual(items.map((i) => i.id), ['nhl:401892824', 'nhl:401892823'], 'only today’s (Chicago) games; the favorite first');
  assert.equal(items[0].fav, true);
  assert.equal(items[1].fav, false);
  assert.equal(items[0].home.abbr, 'BOS');
  assert.equal(items[0].winner, 'home');
  assert.equal(items[0].link, 'https://www.espn.com/nhl/game/_/gameId/401892824');
  assert.equal(espnGameLink('epl', '7'), 'https://www.espn.com/soccer/match/_/gameId/7');
  assert.equal(d.live, false);
  assert.equal(d.next, INTERVAL.sportsQuiet);
});

test('T130 sports: a game on now → live first, refreshed every minute; “only games on now” leaves the rest out; upcoming adds later games', async (t) => {
  const nhl = JSON.parse(fx('espn-nhl-scoreboard.json'));
  const st = nhl.events[1].competitions[0].status;
  st.type = { ...st.type, state: 'in', shortDetail: '2nd 05:12', completed: false };
  const live = sportsApp(t, JSON.stringify(nhl), { show: 'live', pin: false });
  const d = await tickerData(live.app, 'sports', { now: () => live.clock.t });
  assert.deepEqual((d.items as SportItem[]).map((i) => i.state), ['in']);
  assert.equal(d.live, true);
  assert.equal(d.next, INTERVAL.sportsLive);
  const up = sportsApp(t, fx('espn-nhl-scoreboard.json'), { show: 'upcoming' });
  const u = await tickerData(up.app, 'sports', { now: () => up.clock.t });
  assert.ok((u.items as SportItem[]).some((i) => i.league === 'ncaaf' && i.state === 'pre'), 'next week’s college games too');
});

test('T130 sports: the extra leagues are real league keys with ESPN paths (and the data tools’ list is unchanged)', () => {
  assert.equal(leagueOf('ncaaw'), 'ncaaw');
  assert.equal(leagueOf('nwsl'), 'nwsl');
  assert.throws(() => leagueOf('quidditch'), /Leagues: nfl, nba/);
  // The teams list for a favorite search reads e4's saved NHL-style answer through the same parser.
  assert.ok(e4('espn-nba-teams.json').length > 100);
});

// ---------------------------------------------------------------- the bar's motion

test('T130 the bar: reduced motion (the app’s or the system’s) steps one item at a time; otherwise it scrolls', () => {
  const doc = (on: boolean) => ({ documentElement: { classList: { contains: (c: string) => on && c === 'reduce-motion' } } });
  const win = (on: boolean) => ({ matchMedia: () => ({ matches: on }) });
  assert.equal(reducedMotion(doc(false), win(false)), false);
  assert.equal(reducedMotion(doc(true), win(false)), true);
  assert.equal(reducedMotion(doc(false), win(true)), true);
  assert.equal(barMode(true, 5), 'step');
  assert.equal(barMode(false, 5), 'run');
  assert.equal(barMode(false, 0), 'empty');
  // Speed: a wider list takes longer; faster is shorter; never under 12 s.
  assert.ok(loopSeconds(3000, 'slow') > loopSeconds(3000, 'medium'));
  assert.ok(loopSeconds(3000, 'medium') > loopSeconds(3000, 'fast'));
  assert.equal(loopSeconds(100, 'fast'), 12);
  assert.equal(nextPoll(5), 15000);
  assert.equal(nextPoll(undefined), 600000);
});
