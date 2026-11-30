// P2 (docs/design/P2STOCKS.md): stock trackers and graphs on Today. A tracker is a live watch of
// kind price with when "track" (src/live-watch.ts): the same list the "tell me when" alerts use,
// so the Stocks tile shows every symbol someone tracks OR has an alert on, with the alert levels
// marked on its chart. Nothing here is checked in the background: the tile asks when it is open.
// Polite refresh: quotes are reused for a minute while a tracked symbol's market is open (T140: each
// exchange's own hours and holidays, src/market-hours.ts), fetched once after a close, then not until
// the next open; after a failed fetch the next try waits (1, 2, 5, 15, 30 min) and the last good
// prices stay with their time. Private local mode: nothing is fetched and the tile says so.
// Per space (each household member has their own); never on a child's account.
// Order and "shown once" live in <dataDir>/stock-trackers.json (a view preference, not a list).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from './chat.ts';
import { CHART_RANGES, DataError, type ChartRange, type Quote, type StockChart, type SymbolHit } from './data-sources.ts';
import { LiveWatchError, type LiveWatch } from './live-watch.ts';
import { marketBrief, refreshWait, usHolidays, usMarketOpen, type MarketBrief } from './market-hours.ts';
import { privateLocalOn } from './net-guard.ts';

export const STOCKS = {
  maxTrackers: 12,
  /** Quotes reused this long (ms): market open / closed. */
  openEveryMs: 60_000,
  closedEveryMs: 15 * 60_000,
  /** Waits after 1, 2, 3, 4, 5+ failed fetches in a row. */
  backoffMs: [60_000, 2 * 60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000],
} as const;

const SYMBOL = /^[A-Z0-9][A-Z0-9.\-^=]{0,14}$/;
const LOCAL_ONLY = 'Private local mode is on ("Nothing leaves this computer"), so prices can\u2019t be fetched.';

/** T43 (C22): the days the US stock exchanges are closed, as "MM-DD" for a year (T140: the rules live in src/market-hours.ts). */
export function usMarketHolidays(year: number): Set<string> {
  return new Set(usHolidays(year).keys());
}
export { usMarketOpen };

export interface StockAlert {
  id: number;
  when: LiveWatch['when'];
  value: number | null;
  label: string;
  state: LiveWatch['state'];
}
export interface StockRow {
  symbol: string;
  name?: string;
  /** Has a tracker (else it is on the list because of an alert). */
  tracked: boolean;
  alerts: StockAlert[];
  price?: number;
  change?: number | null;
  changePct?: number | null;
  currency?: string;
  /** The price's market time, ISO. */
  at?: string;
  /** T177: its own market now (open until / closed until); none when not known (crypto, an unknown exchange). */
  market?: MarketBrief;
}
export interface StockView {
  trackers: StockRow[];
  /** The oldest price time shown, ISO. */
  asOf?: string;
  fetchedAt?: string;
  source?: string;
  /** Plain words when the last fetch failed or can't happen. */
  error?: string;
  /** Prices are from an earlier fetch (the last one failed). */
  stale: boolean;
  localOnly: boolean;
  market: { open: boolean };
  /** When the tile should ask again (ms). */
  nextMs: number;
  max: number;
}

interface Prefs {
  order: string[];
  introduced: boolean;
}

const engines = new WeakMap<AppContext, StockTrackers>();
/** The space's trackers; undefined on a child's account, in the demo, or without live data. */
export function stocksOf(app: AppContext): StockTrackers | undefined {
  if (app.member?.child?.() || !app.liveWatches || !app.dataSources) return undefined;
  let e = engines.get(app);
  if (!e) engines.set(app, (e = new StockTrackers(app)));
  return e;
}

export class StockError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class StockTrackers {
  readonly #app: AppContext;
  #quotes = new Map<string, Quote>();
  #lastAt = 0;
  #fails = 0;
  #retryAt = 0;
  #error: string | undefined;

  constructor(app: AppContext) {
    this.#app = app;
  }

  #now(): number {
    return this.#app.now().getTime();
  }
  #file(): string {
    return join(this.#app.dataDir, 'stock-trackers.json');
  }
  #prefs(): Prefs {
    try {
      const p = existsSync(this.#file()) ? (JSON.parse(readFileSync(this.#file(), 'utf8')) as Partial<Prefs>) : {};
      return { order: Array.isArray(p.order) ? p.order.filter((s) => typeof s === 'string').slice(0, 60) : [], introduced: p.introduced === true };
    } catch {
      return { order: [], introduced: false };
    }
  }
  #save(patch: Partial<Prefs>): void {
    writeFileSync(this.#file(), JSON.stringify({ ...this.#prefs(), ...patch }));
  }

  /** Every price watch that is not done, by symbol, in the person's order (new ones last). */
  #rows(): StockRow[] {
    const by = new Map<string, StockRow>();
    for (const w of this.#app.liveWatches?.list() ?? []) {
      if (w.kind !== 'price' || w.state === 'done' || !w.target.symbol) continue;
      const s = w.target.symbol;
      const row = by.get(s) ?? { symbol: s, tracked: false, alerts: [] };
      if (w.when === 'track') {
        row.tracked = true;
        if (w.target.name) row.name = w.target.name;
      } else row.alerts.push({ id: w.id, when: w.when, value: w.value, label: w.label, state: w.state });
      by.set(s, row);
    }
    const order = this.#prefs().order;
    const rank = (s: string) => (order.includes(s) ? order.indexOf(s) : 1000);
    return [...by.values()].sort((a, b) => rank(a.symbol) - rank(b.symbol));
  }

  symbols(): string[] {
    return this.#rows().map((r) => r.symbol);
  }

  /** Adds a tracker. Checks the symbol has a price (not in private local mode: added unchecked). */
  async add(raw: string): Promise<StockRow> {
    const symbol = String(raw ?? '').trim().toUpperCase().replace(/^\$/, '');
    if (!SYMBOL.test(symbol)) throw new StockError(400, 'Give a ticker symbol, like AAPL.');
    const lw = this.#app.liveWatches!;
    if (lw.list().some((w) => w.kind === 'price' && w.when === 'track' && w.state !== 'done' && w.target.symbol === symbol)) throw new StockError(409, `${symbol} is already on your list.`);
    if (lw.list().filter((w) => w.when === 'track' && w.state !== 'done').length >= STOCKS.maxTrackers) throw new StockError(409, `You track ${STOCKS.maxTrackers} stocks. Remove one first.`);
    let name: string | undefined;
    if (!privateLocalOn()) {
      try {
        const r = await this.#app.dataSources!.quotes([symbol]);
        const q = r.quotes.find((x) => x.symbol === symbol);
        if (!q) throw new StockError(400, `No price found for ${symbol}. Check the symbol.`);
        this.#quotes.set(symbol, q);
        name = q.name;
      } catch (err) {
        if (err instanceof StockError) throw err;
        if (err instanceof DataError && err.code === 'bad-input') throw new StockError(400, err.message);
        /* the source is down: add it anyway; prices come when it answers */
      }
    }
    try {
      lw.add({ kind: 'price', symbol, when: 'track', how: 'chat', name, until: new Date(this.#now() + 90 * 86_400_000).toISOString() });
    } catch (err) {
      if (err instanceof LiveWatchError) throw new StockError(err.status, err.message);
      throw err;
    }
    const order = this.#prefs().order.filter((s) => s !== symbol);
    this.#save({ order: [...(order.length ? order : this.symbols().filter((s) => s !== symbol)), symbol] });
    return this.#rows().find((r) => r.symbol === symbol)!;
  }

  /** Removes a symbol from the list: its tracker and its alerts. Returns how many watches went. */
  remove(raw: string): number {
    const symbol = String(raw ?? '').trim().toUpperCase();
    const lw = this.#app.liveWatches!;
    let n = 0;
    for (const w of lw.list()) if (w.kind === 'price' && w.target.symbol === symbol && lw.remove(w.id)) n++;
    this.#save({ order: this.#prefs().order.filter((s) => s !== symbol) });
    this.#quotes.delete(symbol);
    return n;
  }

  setOrder(symbols: unknown): void {
    if (!Array.isArray(symbols)) throw new StockError(400, 'Give the symbols in order.');
    const want = symbols.map((s) => String(s).toUpperCase()).filter((s) => SYMBOL.test(s)).slice(0, 60);
    this.#save({ order: [...new Set(want)] });
  }

  /** Adds a price alert on a symbol from the big chart (the same \u201ctell me when\u201d watch the chat makes). */
  addAlert(input: { symbol?: unknown; when?: unknown; value?: unknown }): LiveWatch {
    const when = String(input.when ?? '');
    if (!['above', 'below', 'moves_pct'].includes(when)) throw new StockError(400, 'Choose above, below or a move in %.');
    try {
      return this.#app.liveWatches!.add({ kind: 'price', symbol: input.symbol, when, value: input.value, how: 'phone' });
    } catch (err) {
      if (err instanceof LiveWatchError) throw new StockError(err.status, err.message);
      throw err;
    }
  }

  /** T140: by each symbol's own market: a minute while one is open; once after a close settles, then not until the next open. */
  #every(syms: string[], now: number): { open: boolean; wait: number } {
    return refreshWait(syms.length ? syms : ['^GSPC'], now, STOCKS.openEveryMs, STOCKS.closedEveryMs);
  }

  /** The tile's list with prices: cached, polite, and honest about errors and age. */
  async view(opts: { fresh?: boolean } = {}): Promise<StockView> {
    const rows = this.#rows();
    const now = this.#now();
    const local = privateLocalOn();
    const syms = rows.map((r) => r.symbol);
    const pace = this.#every(syms, now);
    const open = pace.open;
    const missing = syms.filter((s) => !this.#quotes.has(s));
    // Due by what the pace was at the last fetch (a market that closed since still gets its closing prices once).
    const due = opts.fresh || missing.length > 0 || !this.#lastAt || now - this.#lastAt >= this.#every(syms, this.#lastAt).wait;
    if (local) this.#error = LOCAL_ONLY;
    else if (syms.length && due && now >= this.#retryAt) {
      try {
        const r = await this.#app.dataSources!.quotes(syms.slice(0, 25), { fresh: opts.fresh });
        for (const q of r.quotes) this.#quotes.set(q.symbol, q);
        this.#lastAt = now;
        this.#fails = 0;
        this.#retryAt = 0;
        this.#error = undefined;
      } catch (err) {
        this.#fails++;
        this.#retryAt = now + STOCKS.backoffMs[Math.min(this.#fails, STOCKS.backoffMs.length) - 1];
        this.#error = err instanceof Error ? err.message : String(err);
      }
    } else if (local === false && this.#error === LOCAL_ONLY) this.#error = undefined;
    const out: StockRow[] = rows.map((r) => {
      const market = marketBrief(r.symbol, now);
      const row = market ? { ...r, market } : r;
      const q = this.#quotes.get(r.symbol);
      if (!q) return row;
      return { ...row, name: r.name ?? q.name, price: q.price, change: q.change, changePct: q.changePct, ...(q.currency ? { currency: q.currency } : {}), at: q.at };
    });
    const times = out.map((r) => r.at).filter((x): x is string => Boolean(x)).sort();
    const any = [...this.#quotes.values()][0];
    const failing = Boolean(this.#error);
    const wait = failing && !local ? Math.max(this.#retryAt - now, 30_000) : pace.wait;
    return {
      trackers: out,
      ...(times.length ? { asOf: times[0] } : {}),
      ...(this.#lastAt ? { fetchedAt: new Date(this.#lastAt).toISOString() } : {}),
      ...(any ? { source: any.source } : {}),
      ...(this.#error ? { error: this.#error } : {}),
      stale: failing && times.length > 0,
      localOnly: local,
      market: { open },
      nextMs: wait,
      max: STOCKS.maxTrackers,
    };
  }

  /** One symbol's chart for a range, with its alert levels to mark. */
  async chart(raw: string, range: ChartRange): Promise<StockChart & { range: ChartRange; levels: { id: number; when: string; value: number }[] }> {
    if (!CHART_RANGES[range]) throw new StockError(400, 'The range is 1d, 1w, 1m or 1y.');
    const symbol = String(raw ?? '').trim().toUpperCase();
    if (privateLocalOn()) throw new StockError(503, LOCAL_ONLY);
    try {
      const c = await this.#app.dataSources!.chart(symbol, range);
      const row = this.#rows().find((r) => r.symbol === symbol);
      const levels = (row?.alerts ?? []).filter((a) => (a.when === 'above' || a.when === 'below') && typeof a.value === 'number').map((a) => ({ id: a.id, when: a.when, value: a.value as number }));
      return { ...c, range, levels };
    } catch (err) {
      if (err instanceof DataError) throw new StockError(err.code === 'bad-input' ? 400 : err.code === 'not-found' ? 404 : 502, err.message);
      throw err;
    }
  }

  async search(q: string): Promise<{ results: SymbolHit[]; error?: string }> {
    if (privateLocalOn()) return { results: [], error: LOCAL_ONLY };
    try {
      return { results: await this.#app.dataSources!.searchSymbols(q) };
    } catch (err) {
      return { results: [], error: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Today's part: how many symbols, and whether the tile should show itself once (no network). */
  todayPart(): { count: number; symbols: string[]; intro: boolean } | undefined {
    const syms = this.symbols();
    if (!syms.length) return undefined;
    return { count: syms.length, symbols: syms.slice(0, 12), intro: !this.#prefs().introduced };
  }

  markIntroduced(): void {
    this.#save({ introduced: true });
  }
}
