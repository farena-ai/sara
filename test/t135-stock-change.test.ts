// T135 (owner request): the stocks ticker shows the day's change as a percent (the default), dollars
// (the quote's own currency; an index in points) or both. No network: recorded Yahoo answers in
// test/fixtures/t130 served by a fake transport.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { DataSources, parseYahooScreener, type FetchLike } from '../src/data-sources.ts';
import { setNetTransport } from '../src/net-guard.ts';
import { createSaraServer } from '../src/server.ts';
import { defaultTickers, normTickers, resetTickerCaches, tickerData, tickersOf, type StockItem } from '../src/tickers.ts';
// @ts-expect-error plain JS module shared with the browser
import { amountText, changeAmount, changeText, pctText } from '../web/ticker-logic.js';
import { makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

const FX = join(ROOT, 'test', 'fixtures', 't130');
const fx = (name: string) => JSON.parse(readFileSync(join(FX, name), 'utf8'));
const L = 'en-US';

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const clock = { t: Date.parse('2026-11-30T12:00:00Z') };
  const app: TestApp = makeApp(dir, { now: new Date(clock.t) });
  t.after(() => {
    app.store.close();
    cleanup();
    resetTickerCaches();
    setNetTransport();
  });
  resetTickerCaches();
  return { app, clock, dir };
}

/** The stocks ticker on, with these symbols, over the recorded spark answers (indexes + SAP.DE, 7203.T, VOD.L). */
async function stockItems(t: { after: (fn: () => void) => void }, edit: (spark: any) => void = () => {}) {
  const { app, clock } = setup(t);
  app.settings.update({ tickers: { stocks: { on: true, indices: true, active: false, gainers: false, losers: false, symbols: ['SAP.DE', '7203.T', 'VOD.L', 'AAPL'] } } });
  const spark = fx('yahoo-spark-indices.json');
  spark.spark.result.push(...fx('yahoo-spark-world.json').spark.result);
  spark.spark.result.push({ symbol: 'AAPL', response: [{ meta: { symbol: 'AAPL', regularMarketPrice: 200, chartPreviousClose: 198.77, regularMarketTime: 1795800000, currency: 'USD', shortName: 'Apple' } }] });
  edit(spark);
  const urls: string[] = [];
  const f: FetchLike = async (url) => {
    urls.push(String(url));
    if (String(url).includes('v7/finance/spark')) return new Response(JSON.stringify(spark), { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response('', { status: 503 });
  };
  app.dataSources = new DataSources({ choices: () => ({}), keys: { get: () => undefined }, fetch: f, now: () => clock.t });
  const d = await tickerData(app, 'stocks', { now: () => clock.t });
  const items = d.items as StockItem[];
  const by = (sym: string) => items.find((i) => i.symbol === sym)!;
  return { app, clock, urls, items, by };
}

const modes = (it: object) => ['percent', 'dollars', 'both'].map((m) => changeText(it, m, L));

test('T135 a US stock, an index and quotes in euros, yen and pence, in each mode', async (t) => {
  const { by } = await stockItems(t);
  // A US stock: dollars with the $ sign.
  assert.deepEqual(modes(by('AAPL')), ['+0.62%', '+$1.23', '+$1.23 (+0.62%)']);
  // An index: points, never $.
  const dow = by('^DJI');
  assert.equal(dow.group, 'index');
  assert.deepEqual(modes(dow), ['+1.18%', '+592.04 pts', '+592.04 pts (+1.18%)']);
  // Euros (a fall), yen (no cents) and London's pence.
  assert.deepEqual(modes(by('SAP.DE')), ['-0.88%', '-€1.72', '-€1.72 (-0.88%)']);
  assert.deepEqual(modes(by('7203.T')), ['+0.74%', '+¥25', '+¥25 (+0.74%)']);
  const vod = by('VOD.L');
  assert.equal(vod.currency, 'GBp');
  assert.match(changeText(vod, 'dollars', L), /^\+\d+\.\d{2}p$/, 'pence, not pounds');
  // The index wording is the translated one the page passes.
  assert.equal(amountText(dow, L, (n: string) => `${n} Pkt.`), '+592.04 Pkt.');
  // Other languages format the number their way.
  assert.equal(changeText(by('SAP.DE'), 'both', 'de').replace(/\s/g, ' '), '-1,72 € (-0,88%)');
});

test('T135 decimals: two, up to four under a price of 1; a missing or unknown mode is percent', () => {
  assert.equal(amountText({ symbol: 'PENNY', price: 0.5, change: 0.0123, pct: 2.5, currency: 'USD' }, L), '+$0.0123');
  assert.equal(amountText({ symbol: 'BIG', price: 1234.5, change: 12.4, pct: 1, currency: 'USD' }, L), '+$12.40');
  assert.equal(amountText({ symbol: 'Z', price: 10, change: 0, pct: 0, currency: 'USD' }, L), '$0.00');
  assert.equal(amountText({ symbol: 'Q', price: 10, change: 0.5, pct: 5, currency: 'XQQ1' }, L), '+0.50', 'an odd currency code: the plain number');
  assert.equal(changeText({ symbol: 'A', price: 10, change: 1, pct: 11.11, currency: 'USD' }, undefined, L), '+11.11%');
  assert.equal(changeText({ symbol: 'A', price: 10, change: 1, pct: 11.11, currency: 'USD' }, 'nonsense', L), '+11.11%');
  assert.equal(pctText(-0.5, L), '-0.50%');
});

test('T135 missing previous close: no change shows nothing (never NaN); a percent alone gives the amount; the screener falls back to the previous close', async (t) => {
  const { by } = await stockItems(t, (spark) => {
    const sap = spark.spark.result.find((r: any) => r.symbol === 'SAP.DE');
    delete sap.response[0].meta.chartPreviousClose;
  });
  const sap = by('SAP.DE');
  assert.equal(sap.change, null);
  assert.equal(sap.pct, null);
  assert.deepEqual(modes(sap), ['', '', '']);
  // A quote with a percent but no amount: the amount from the previous close the percent implies.
  const pctOnly = { symbol: 'X', price: 105, change: null, pct: 5, currency: 'USD' };
  assert.equal(changeAmount(pctOnly), 105 - 100);
  assert.equal(changeText(pctOnly, 'dollars', L), '+$5.00');
  // An amount but no percent: Both shows what it has.
  assert.equal(changeText({ symbol: 'Y', price: 10, change: 0.25, pct: null, currency: 'USD' }, 'both', L), '+$0.25');
  assert.equal(changeText({ symbol: 'Y', price: 10, change: 0.25, pct: null, currency: 'USD' }, 'percent', L), '');
  // Yahoo's screener without its change fields: price minus the previous close.
  const screen = fx('yahoo-screener-day_gainers.json');
  const q = screen.finance.result[0].quotes[0];
  delete q.regularMarketChange;
  delete q.regularMarketChangePercent;
  q.regularMarketPreviousClose = 5.15;
  const got = parseYahooScreener(screen, '2026-11-30T12:00:00Z').quotes[0];
  assert.equal(got.change, 1.23);
  assert.ok(Math.abs((got.changePct ?? 0) - 23.88) < 0.01);
});

test('T135 the setting: Percent by default, an update without it stays Percent, a bad value keeps the old one; switching fetches nothing new', async (t) => {
  assert.equal(defaultTickers().stocks.changeAs, 'percent');
  // Settings saved by 3.63/3.64 (before this choice existed) read as Percent.
  const old = { stocks: { on: true, speed: 'fast', indices: true, active: true, gainers: true, losers: true, symbols: ['AAPL'], count: 5 } };
  assert.equal(normTickers(old).stocks.changeAs, 'percent');
  assert.equal(normTickers(old).stocks.speed, 'fast', 'the rest kept');
  const both = normTickers({ stocks: { changeAs: 'both' } }, normTickers(old));
  assert.equal(both.stocks.changeAs, 'both');
  assert.equal(normTickers({ stocks: { changeAs: 'euros' } }, both, true).stocks.changeAs, 'both');
  // Switching it is display only: the cached prices answer, no new request.
  const { app, clock, urls } = await stockItems(t);
  const before = urls.length;
  app.settings.update({ tickers: { ...tickersOf(app), stocks: { ...tickersOf(app).stocks, changeAs: 'dollars' } } });
  await tickerData(app, 'stocks', { now: () => clock.t });
  assert.equal(urls.length, before);
});

test('T135 settings round trip through the server: PUT the choice, GET it back, the rest untouched', async (t) => {
  const { app, dir } = setup(t);
  app.settings.update({ tickers: { stocks: { on: true, symbols: ['MSFT'] } } });
  const auth = new OwnerAuth(dir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), info: { version: '3.64.0', revision: null, startedAt: new Date().toISOString() } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
  assert.equal((await call('/api/tickers')).json.settings.stocks.changeAs, 'percent', 'saved before the choice existed: Percent');
  assert.equal((await call('/api/tickers', 'PUT', { stocks: { changeAs: 'both' } })).status, 200);
  const again = (await call('/api/tickers')).json.settings.stocks;
  assert.equal(again.changeAs, 'both');
  assert.deepEqual(again.symbols, ['MSFT']);
  assert.equal(again.on, true);
  assert.equal(tickersOf(app).stocks.changeAs, 'both');
});
