// T130 (owner request): the news, stocks and sports tickers. Choices per companion (settings.tickers,
// a companion key), all three off until turned on. Data comes from free, keyless public sources through
// the code Sara already has: news from public RSS/Atom feeds (src/feed-together.ts openFeed, the
// guarded fetch: https public targets only), stocks from Yahoo Finance and Nasdaq (src/data-sources.ts:
// quotes, and the screens for most active, gainers and losers), sports from ESPN's public scoreboards
// (DataSources.scores, teams). Nothing is fetched for a ticker that is off; "Nothing leaves this
// computer" stops every fetch (the ticker says so). Each answer carries the time of its data and when
// to ask again (news ~10 min; stocks 90 s while one of its markets is open, then once after the close,
// then not until the next open (T140: each exchange's own hours and holidays, src/market-hours.ts); sports 60 s
// while a game is on, slower otherwise); a source that fails backs off (1, 2, 4… up to 30 min) and the
// last good items stay, marked stale with their own time, never shown as live.
import type { AppContext } from './chat.ts';
import { DataError, LEAGUES, MORE_LEAGUES, leagueDef, type Game, type Quote, type Screen } from './data-sources.ts';
import { openFeed } from './feed-together.ts';
import { en, enf } from './i18n.ts';
import { marketStatus, refreshWait, usMarketOpen as usOpen } from './market-hours.ts';
import { localDate } from './memory-worker.ts';
import { privateLocalOn } from './net-guard.ts';

export type TickerKind = 'news' | 'stocks' | 'sports';
export const TICKER_KINDS: readonly TickerKind[] = ['news', 'stocks', 'sports'];
export type TickerSpeed = 'slow' | 'medium' | 'fast';
const SPEEDS: readonly TickerSpeed[] = ['slow', 'medium', 'fast'];

// ------------------------------------------------------------------ the catalog

export const NEWS_CATEGORIES = ['top', 'world', 'us', 'business', 'technology', 'science', 'health', 'politics', 'sports', 'entertainment'] as const;
export type NewsCategory = (typeof NEWS_CATEGORIES)[number];

export interface NewsSource {
  id: string;
  label: string;
  /** Feed per category; `main` is what a source shows when none of the chosen categories is its own. */
  feeds: Partial<Record<NewsCategory, string>> & { main: string };
}

const BBC = 'https://feeds.bbci.co.uk/news';
const NPR = (n: number) => `https://feeds.npr.org/${n}/rss.xml`;
const NYT = (s: string) => `https://rss.nytimes.com/services/xml/rss/nyt/${s}.xml`;
const GDN = (s: string) => `https://www.theguardian.com/${s}/rss`;
const CBS = (s: string) => `https://www.cbsnews.com/latest/rss/${s}`;
const CNBC = (n: number) => `https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=${n}`;

/**
 * Public feeds checked on 2026-11-30 (each answered with fresh items). Left out because they did not:
 * AP (no public feed, 403), Reuters (401), CNN (its feeds stopped in 2023), NYT Sports (empty).
 */
export const NEWS_SOURCES: readonly NewsSource[] = [
  { id: 'bbc', label: 'BBC News', feeds: { main: `${BBC}/rss.xml`, top: `${BBC}/rss.xml`, world: `${BBC}/world/rss.xml`, us: `${BBC}/world/us_and_canada/rss.xml`, business: `${BBC}/business/rss.xml`, technology: `${BBC}/technology/rss.xml`, science: `${BBC}/science_and_environment/rss.xml`, health: `${BBC}/health/rss.xml`, politics: `${BBC}/politics/rss.xml`, entertainment: `${BBC}/entertainment_and_arts/rss.xml`, sports: 'https://feeds.bbci.co.uk/sport/rss.xml' } },
  { id: 'npr', label: 'NPR', feeds: { main: NPR(1001), top: NPR(1001), world: NPR(1004), us: NPR(1003), business: NPR(1006), technology: NPR(1019), science: NPR(1007), health: NPR(1128), politics: NPR(1014), entertainment: NPR(1008) } },
  { id: 'nyt', label: 'The New York Times', feeds: { main: NYT('HomePage'), top: NYT('HomePage'), world: NYT('World'), us: NYT('US'), business: NYT('Business'), technology: NYT('Technology'), science: NYT('Science'), health: NYT('Health'), politics: NYT('Politics'), entertainment: NYT('Arts') } },
  { id: 'guardian', label: 'The Guardian', feeds: { main: GDN('international'), top: GDN('international'), world: GDN('world'), us: GDN('us-news'), business: GDN('business'), technology: GDN('technology'), science: GDN('science'), health: GDN('society/health'), politics: GDN('politics'), sports: GDN('sport'), entertainment: GDN('culture') } },
  { id: 'cbs', label: 'CBS News', feeds: { main: CBS('main'), top: CBS('main'), world: CBS('world'), us: CBS('us'), business: CBS('moneywatch'), technology: CBS('technology'), science: CBS('science'), health: CBS('health'), politics: CBS('politics'), entertainment: CBS('entertainment') } },
  { id: 'abc', label: 'ABC News', feeds: { main: 'https://abcnews.go.com/abcnews/topstories', top: 'https://abcnews.go.com/abcnews/topstories' } },
  { id: 'fox', label: 'Fox News', feeds: { main: 'https://moxie.foxnews.com/google-publisher/latest.xml', top: 'https://moxie.foxnews.com/google-publisher/latest.xml' } },
  { id: 'cnbc', label: 'CNBC', feeds: { main: CNBC(100003114), top: CNBC(100003114), business: CNBC(10001147), technology: CNBC(19854910) } },
  { id: 'aljazeera', label: 'Al Jazeera', feeds: { main: 'https://www.aljazeera.com/xml/rss/all.xml', top: 'https://www.aljazeera.com/xml/rss/all.xml', world: 'https://www.aljazeera.com/xml/rss/all.xml' } },
  { id: 'dw', label: 'DW', feeds: { main: 'https://rss.dw.com/rdf/rss-en-all', top: 'https://rss.dw.com/rdf/rss-en-all', world: 'https://rss.dw.com/rdf/rss-en-world', business: 'https://rss.dw.com/rdf/rss-en-bus' } },
  { id: 'france24', label: 'France 24', feeds: { main: 'https://www.france24.com/en/rss', top: 'https://www.france24.com/en/rss', world: 'https://www.france24.com/en/rss' } },
  { id: 'ars', label: 'Ars Technica', feeds: { main: 'https://feeds.arstechnica.com/arstechnica/index', technology: 'https://feeds.arstechnica.com/arstechnica/index' } },
  { id: 'verge', label: 'The Verge', feeds: { main: 'https://www.theverge.com/rss/index.xml', technology: 'https://www.theverge.com/rss/index.xml' } },
  { id: 'wired', label: 'Wired', feeds: { main: 'https://www.wired.com/feed/rss', technology: 'https://www.wired.com/feed/rss' } },
  { id: 'hn', label: 'Hacker News', feeds: { main: 'https://news.ycombinator.com/rss', technology: 'https://news.ycombinator.com/rss' } },
  { id: 'espn', label: 'ESPN', feeds: { main: 'https://www.espn.com/espn/rss/news', sports: 'https://www.espn.com/espn/rss/news' } },
];
const sourceOf = (id: string) => NEWS_SOURCES.find((s) => s.id === id);

/** The major US indexes, with the names the ticker shows. */
export const INDICES: readonly { symbol: string; name: string }[] = [
  { symbol: '^GSPC', name: 'S&P 500' },
  { symbol: '^DJI', name: 'Dow' },
  { symbol: '^IXIC', name: 'Nasdaq' },
  { symbol: '^RUT', name: 'Russell 2000' },
];

/** Every league the sports ticker offers (ESPN's public scoreboards). */
export const TICKER_LEAGUES: readonly string[] = [...Object.keys(LEAGUES), ...Object.keys(MORE_LEAGUES)];

// ------------------------------------------------------------------ settings

export interface FavoriteTeam {
  league: string;
  id: string;
  abbr: string;
  name: string;
}
export interface NewsTicker {
  on: boolean;
  speed: TickerSpeed;
  sources: string[];
  categories: NewsCategory[];
  /** The person's own feed addresses (https, at most 5). */
  custom: string[];
}
export interface StocksTicker {
  on: boolean;
  speed: TickerSpeed;
  indices: boolean;
  active: boolean;
  gainers: boolean;
  losers: boolean;
  symbols: string[];
  /** How many from each list (most active, gainers, losers): 3 to 10. */
  count: number;
  /** T135: the day's change as a percent (the default), an amount in the quote's currency (points for an index), or both. */
  changeAs: StockChangeAs;
}
export const STOCK_CHANGE_AS = ['percent', 'dollars', 'both'] as const;
export type StockChangeAs = (typeof STOCK_CHANGE_AS)[number];
export type SportsShow = 'live' | 'today' | 'upcoming';
export interface SportsTicker {
  on: boolean;
  speed: TickerSpeed;
  leagues: string[];
  favorites: FavoriteTeam[];
  show: SportsShow;
  /** Favorite teams' games first. */
  pin: boolean;
}
export interface TickerSettings {
  news: NewsTicker;
  stocks: StocksTicker;
  sports: SportsTicker;
}
/** What settings.json may hold (anything missing takes the default). */
export type TickerSettingsInput = { [K in TickerKind]?: Partial<TickerSettings[K]> };

export function defaultTickers(): TickerSettings {
  return {
    news: { on: false, speed: 'medium', sources: ['bbc', 'npr'], categories: ['top'], custom: [] },
    stocks: { on: false, speed: 'medium', indices: true, active: true, gainers: true, losers: true, symbols: [], count: 5, changeAs: 'percent' },
    sports: { on: false, speed: 'medium', leagues: ['nfl', 'nba', 'mlb', 'nhl'], favorites: [], show: 'today', pin: true },
  };
}

export class TickerError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const SYMBOL = /^\^?[A-Z0-9][A-Z0-9.\-^=]{0,14}$/;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** A custom feed address as saved: https, no user name or password, at most 300 characters; '' when not. */
export function feedUrl(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s || s.length > 300) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) return '';
    return u.href;
  } catch {
    return '';
  }
}

/**
 * The checked settings: `raw` over `base` (the saved ones, or the defaults). Unknown sources, leagues
 * and categories are dropped; strict = a bad custom feed or symbol is an error (PUT), not dropped quietly.
 */
export function normTickers(raw: unknown, base: TickerSettings = defaultTickers(), strict = false): TickerSettings {
  const r = obj(raw);
  const out = structuredClone(base);
  const n = obj(r.news);
  if (r.news !== undefined) {
    out.news.on = bool(n.on, out.news.on);
    out.news.speed = pick(n.speed, SPEEDS, out.news.speed);
    if (n.sources !== undefined) out.news.sources = [...new Set(list(n.sources).map(String).filter((id) => sourceOf(id)))];
    if (n.categories !== undefined) out.news.categories = [...new Set(list(n.categories).map(String).filter((c): c is NewsCategory => (NEWS_CATEGORIES as readonly string[]).includes(c)))];
    if (n.custom !== undefined) {
      const urls: string[] = [];
      for (const u of list(n.custom)) {
        const ok = feedUrl(u);
        if (!ok && strict) throw new TickerError(enf('“{value}” isn’t a feed address. Use an https:// address.', { value: String(u).slice(0, 60) }));
        if (ok && !urls.includes(ok)) urls.push(ok);
      }
      if (urls.length > 5 && strict) throw new TickerError(en('At most 5 feeds of your own.'));
      out.news.custom = urls.slice(0, 5);
    }
  }
  const s = obj(r.stocks);
  if (r.stocks !== undefined) {
    out.stocks.on = bool(s.on, out.stocks.on);
    out.stocks.speed = pick(s.speed, SPEEDS, out.stocks.speed);
    for (const k of ['indices', 'active', 'gainers', 'losers'] as const) out.stocks[k] = bool(s[k], out.stocks[k]);
    out.stocks.changeAs = pick(s.changeAs, STOCK_CHANGE_AS, out.stocks.changeAs);
    if (s.count !== undefined) {
      const c = Math.round(Number(s.count));
      out.stocks.count = Number.isFinite(c) ? Math.min(10, Math.max(3, c)) : out.stocks.count;
    }
    if (s.symbols !== undefined) {
      const syms: string[] = [];
      for (const x of list(s.symbols)) {
        const sym = String(x ?? '').trim().toUpperCase().replace(/^\$/, '');
        if (!SYMBOL.test(sym)) {
          if (strict) throw new TickerError(enf('“{value}” isn’t a ticker symbol.', { value: sym.slice(0, 20) }));
          continue;
        }
        if (!syms.includes(sym)) syms.push(sym);
      }
      if (syms.length > 20 && strict) throw new TickerError(en('At most 20 symbols of your own.'));
      out.stocks.symbols = syms.slice(0, 20);
    }
  }
  const p = obj(r.sports);
  if (r.sports !== undefined) {
    out.sports.on = bool(p.on, out.sports.on);
    out.sports.speed = pick(p.speed, SPEEDS, out.sports.speed);
    out.sports.show = pick(p.show, ['live', 'today', 'upcoming'] as const, out.sports.show);
    out.sports.pin = bool(p.pin, out.sports.pin);
    if (p.leagues !== undefined) out.sports.leagues = [...new Set(list(p.leagues).map(String).filter((l) => TICKER_LEAGUES.includes(l)))];
    if (p.favorites !== undefined) {
      const favs: FavoriteTeam[] = [];
      for (const f of list(p.favorites)) {
        const o = obj(f);
        const league = String(o.league ?? '');
        const id = String(o.id ?? '').slice(0, 20);
        if (!TICKER_LEAGUES.includes(league) || !/^[A-Za-z0-9-]{1,20}$/.test(id) || favs.some((x) => x.league === league && x.id === id)) continue;
        favs.push({ league, id, abbr: String(o.abbr ?? '').slice(0, 10), name: String(o.name ?? '').slice(0, 80) });
      }
      out.sports.favorites = favs.slice(0, 24);
    }
  }
  return out;
}

/** This companion's tickers (the defaults, all off, when nothing is saved). */
export const tickersOf = (app: AppContext): TickerSettings => normTickers(app.settings.get().tickers ?? {});

/** PUT /api/tickers: a patch over what is saved, checked; answers the whole settings. */
export function putTickers(app: AppContext, patch: unknown): TickerSettings {
  const next = normTickers(patch, tickersOf(app), true);
  app.settings.update({ tickers: next });
  return next;
}

/** GET /api/tickers: her settings, the catalog the page lists, and whether fetching is possible now. */
export function tickerView(app: AppContext): { settings: TickerSettings; sources: { id: string; label: string; categories: string[] }[]; categories: readonly string[]; leagues: readonly string[]; privateLocal: boolean; live: boolean } {
  return {
    settings: tickersOf(app),
    sources: NEWS_SOURCES.map((s) => ({ id: s.id, label: s.label, categories: Object.keys(s.feeds).filter((k) => k !== 'main') })),
    categories: NEWS_CATEGORIES,
    leagues: TICKER_LEAGUES,
    privateLocal: privateLocalOn(),
    live: Boolean(app.dataSources),
  };
}

// ------------------------------------------------------------------ the data

export interface NewsItem {
  id: string;
  title: string;
  link: string | null;
  source: string;
  at: string | null;
}
export interface StockItem {
  id: string;
  group: 'index' | 'mine' | 'active' | 'gainers' | 'losers';
  symbol: string;
  name: string;
  price: number;
  change: number | null;
  pct: number | null;
  currency?: string;
  link: string;
  /** T140: its market now (worked out on every answer, no fetch): open until `at`, or closed until `at`. Missing when not known (crypto, an unknown exchange). */
  market?: { open: boolean; at?: string; holiday?: boolean; early?: boolean };
}
export interface SportItem {
  id: string;
  league: string;
  state: Game['state'];
  detail: string;
  start: string;
  home: { abbr: string; name: string; score: number | null; record?: string };
  away: { abbr: string; name: string; score: number | null; record?: string };
  winner?: 'home' | 'away';
  fav: boolean;
  link: string;
}
export type TickerItem = NewsItem | StockItem | SportItem;

export interface TickerData {
  kind: TickerKind;
  /** 'off' (not turned on: nothing fetched), 'private' (Nothing leaves this computer), 'unavailable' (demo), 'ok'. */
  state: 'ok' | 'off' | 'private' | 'unavailable';
  items: TickerItem[];
  /** The sources' names, for "Data from …". */
  sources: string[];
  /** When the data shown is from (ISO); null before the first answer. */
  at: string | null;
  /** Ask again in this many ms. */
  next: number;
  /** The last fetch failed: these are the last good items (or none). */
  stale?: boolean;
  error?: string;
  /** Some sources didn't answer (the rest did). */
  missing?: string[];
  /** Stocks: one of its markets is open now. Sports: a game is on now. */
  live?: boolean;
  /** Prices are delayed (stocks). */
  delayed?: boolean;
}

export interface TickerDeps {
  now?: () => number;
  /** One feed (the guarded fetch and parse); tests pass a fake. */
  feed?: (url: string) => Promise<{ title: string; items: { key: string; title: string; link: string | null; published: string | null }[] }>;
}

export const INTERVAL = { news: 10 * 60_000, stocksOpen: 90_000, stocksClosed: 20 * 60_000, sportsLive: 60_000, sportsSoon: 5 * 60_000, sportsQuiet: 15 * 60_000, retryFirst: 60_000, retryMax: 30 * 60_000 } as const;

/** The US stock market's regular hours (Mon–Fri 9:30–16:00 New York time; T140: its holidays and short days too). */
export const usMarketOpen = (t: number): boolean => usOpen(t);

/** T140: each stock item's market as of `now` (cheap: no fetch), and whether any is open. */
export function withMarkets(d: TickerData, now: number): TickerData {
  if (d.kind !== 'stocks' || !d.items.length) return d;
  const items = (d.items as StockItem[]).map((it) => {
    const s = marketStatus(it.symbol, now);
    const { market: _old, ...rest } = it;
    if (!s) return rest;
    const at = s.open ? s.closesAt : s.opensAt;
    return { ...rest, market: { open: s.open, ...(at ? { at } : {}), ...(s.why === 'holiday' ? { holiday: true } : {}), ...(s.open && s.early ? { early: true } : {}) } };
  });
  return { ...d, items, live: refreshWait(items.map((i) => i.symbol), now, 1, 1).open };
}

/** Retry wait after `fails` failures in a row: 1, 2, 4, 8, 16, 30 minutes. */
export const backoff = (fails: number): number => Math.min(INTERVAL.retryMax, INTERVAL.retryFirst * 2 ** Math.max(0, fails - 1));

interface Slot {
  sig: string;
  data?: TickerData;
  until: number;
  fails: number;
  retryAt: number;
  inflight?: Promise<TickerData>;
}

/** Per companion (her settings object) and kind: the last answer and its backoff. */
const slots = new WeakMap<object, Map<TickerKind, Slot>>();
/** Feeds are public and the same for everyone: one cache for the whole server. */
const feeds = new Map<string, { until: number; fails: number; retryAt: number; snap?: Awaited<ReturnType<NonNullable<TickerDeps['feed']>>>; at?: string }>();

/** Tests: forget every cached answer. */
export function resetTickerCaches(): void {
  feeds.clear();
}

const errText = (err: unknown): string => (err instanceof DataError || err instanceof Error ? err.message : String(err)).slice(0, 200);

/** GET /api/tickers/data/:kind. Off, private or no data sources: nothing is fetched. */
export async function tickerData(app: AppContext, kind: TickerKind, deps: TickerDeps = {}): Promise<TickerData> {
  const now = deps.now?.() ?? Date.now();
  const all = tickersOf(app);
  const set = all[kind];
  const empty = (state: TickerData['state']): TickerData => ({ kind, state, items: [], sources: [], at: null, next: INTERVAL.news });
  if (!set.on) return empty('off');
  if (privateLocalOn()) return empty('private');
  if ((kind === 'stocks' || kind === 'sports') && !app.dataSources) return empty('unavailable');
  let bySet = slots.get(app.settings);
  if (!bySet) slots.set(app.settings, (bySet = new Map()));
  // Display-only choices (speed, how a change shows) never cost a new fetch.
  const sig = JSON.stringify({ ...set, speed: undefined, changeAs: undefined });
  let slot = bySet.get(kind);
  if (!slot || slot.sig !== sig) bySet.set(kind, (slot = { sig, until: 0, fails: 0, retryAt: 0 }));
  const s = slot;
  const left = (t: number) => Math.max(15_000, t - now);
  if (s.data && now < s.until) return withMarkets({ ...s.data, next: left(s.until) }, now);
  if (now < s.retryAt) return withMarkets({ ...(s.data ?? empty('ok')), state: 'ok', stale: true, error: s.data?.error ?? 'No answer yet.', next: left(s.retryAt) }, now);
  if (s.inflight) return s.inflight;
  s.inflight = (async () => {
    try {
      const built = kind === 'news' ? await buildNews(set as NewsTicker, now, deps) : kind === 'stocks' ? await buildStocks(app, set as StocksTicker, now) : await buildSports(app, set as SportsTicker, now);
      s.fails = 0;
      s.retryAt = 0;
      s.until = now + built.wait;
      s.data = built.data;
      return withMarkets({ ...built.data, next: left(s.until) }, now);
    } catch (err) {
      s.fails += 1;
      s.retryAt = now + backoff(s.fails);
      const last = s.data ?? empty('ok');
      return withMarkets({ ...last, state: 'ok' as const, stale: true, error: errText(err), next: left(s.retryAt) }, now);
    } finally {
      s.inflight = undefined;
    }
  })();
  return s.inflight;
}

// ---------------------------------------------------------------- news

/** The feeds a news ticker reads: each chosen source's chosen categories (its main feed when it has none of them), then her own. At most 12. */
export function newsFeeds(set: NewsTicker): { url: string; source: string }[] {
  const out: { url: string; source: string }[] = [];
  const add = (url: string, source: string) => {
    if (!out.some((f) => f.url === url)) out.push({ url, source });
  };
  for (const id of set.sources) {
    const src = sourceOf(id);
    if (!src) continue;
    const own = set.categories.map((c) => src.feeds[c]).filter((u): u is string => Boolean(u));
    for (const u of own.length ? own : [src.feeds.main]) add(u, src.label);
  }
  for (const u of set.custom) add(u, new URL(u).hostname.replace(/^www\./, ''));
  return out.slice(0, 12);
}

const PER_FEED = 8;
const MAX_NEWS = 40;
const NEWS_DAYS = 3;

/**
 * One feed, cached 10 minutes. T140 fix: a feed that fails keeps its last good headlines (with their own
 * time, flagged `old`) while it backs off, instead of its source dropping out of a ticker whose other
 * feeds answered.
 */
async function oneFeed(url: string, now: number, deps: TickerDeps): Promise<{ snap?: Awaited<ReturnType<NonNullable<TickerDeps['feed']>>>; at?: string; old?: boolean }> {
  const hit = feeds.get(url);
  if (hit?.snap && now < hit.until) return hit;
  if (hit && now < hit.retryAt) {
    if (hit.snap) return { snap: hit.snap, at: hit.at, old: true };
    throw new Error('waiting to try again');
  }
  const load = deps.feed ?? ((u: string) => openFeed(u));
  try {
    const snap = await load(url);
    const e = { snap, until: now + INTERVAL.news, fails: 0, retryAt: 0, at: new Date(now).toISOString() };
    feeds.set(url, e);
    if (feeds.size > 200) feeds.delete(feeds.keys().next().value!);
    return e;
  } catch (err) {
    const fails = (hit?.fails ?? 0) + 1;
    feeds.set(url, { until: 0, fails, retryAt: now + backoff(fails), ...(hit?.snap ? { snap: hit.snap, at: hit.at } : {}) });
    if (hit?.snap) return { snap: hit.snap, at: hit.at, old: true };
    throw err;
  }
}

async function buildNews(set: NewsTicker, now: number, deps: TickerDeps): Promise<{ data: TickerData; wait: number }> {
  const list = newsFeeds(set);
  if (!list.length) return { data: { kind: 'news', state: 'ok', items: [], sources: [], at: new Date(now).toISOString(), next: 0 }, wait: INTERVAL.news };
  const got = await Promise.allSettled(list.map((f) => oneFeed(f.url, now, deps)));
  const items: NewsItem[] = [];
  const seen = new Set<string>();
  const sources: string[] = [];
  const missing: string[] = [];
  let oldest = '';
  // Only old headlines everywhere = this update failed (the ticker keeps its last answer, marked stale).
  if (got.every((r) => r.status === 'rejected' || r.value.old || !r.value.snap)) throw new Error(`No feed answered (${[...new Set(list.map((f) => f.source))].join(', ')}).`);
  got.forEach((r, i) => {
    const f = list[i];
    if (r.status === 'rejected' || !r.value.snap) {
      if (!missing.includes(f.source)) missing.push(f.source);
      return;
    }
    if (!sources.includes(f.source)) sources.push(f.source);
    if (r.value.at && (!oldest || r.value.at < oldest)) oldest = r.value.at;
    const fresh = r.value.snap.items.filter((x) => x.title && (!x.published || !/^\d{4}-/.test(x.published) || now - Date.parse(x.published) < NEWS_DAYS * 86_400_000));
    for (const x of fresh.slice(0, PER_FEED)) {
      const key = x.title.toLowerCase().replace(/\W+/g, ' ').trim();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ id: x.key, title: x.title.slice(0, 200), link: x.link, source: f.source, at: x.published && /^\d{4}-/.test(x.published) ? x.published : null });
    }
  });
  if (!sources.length) throw new Error(`No feed answered (${missing.join(', ')}).`);
  items.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
  return { data: { kind: 'news', state: 'ok', items: items.slice(0, MAX_NEWS), sources, at: oldest || new Date(now).toISOString(), next: 0, ...(missing.filter((m) => !sources.includes(m)).length ? { missing: missing.filter((m) => !sources.includes(m)) } : {}) }, wait: INTERVAL.news };
}

// ---------------------------------------------------------------- stocks

async function buildStocks(app: AppContext, set: StocksTicker, now: number): Promise<{ data: TickerData; wait: number }> {
  const ds = app.dataSources!;
  const items: StockItem[] = [];
  const sources = new Set<string>();
  const missing: string[] = [];
  let latest = '';
  const push = (group: StockItem['group'], q: Quote, name?: string) => {
    sources.add(q.source);
    if (q.at > latest) latest = q.at;
    items.push({ id: `${group}:${q.symbol}`, group, symbol: q.symbol, name: name ?? q.name ?? q.symbol, price: q.price, change: q.change, pct: q.changePct, ...(q.currency ? { currency: q.currency } : {}), link: `https://finance.yahoo.com/quote/${encodeURIComponent(q.symbol)}` });
  };
  const direct = [...(set.indices ? INDICES.map((i) => i.symbol) : []), ...set.symbols];
  const screens = (['active', 'gainers', 'losers'] as Screen[]).filter((k) => set[k]);
  const [quotes, ...lists] = await Promise.allSettled([direct.length ? ds.quotes(direct, { keyless: true }) : Promise.resolve(undefined), ...screens.map((k) => ds.screen(k, set.count))]);
  if (quotes.status === 'fulfilled' && quotes.value) {
    const bySym = new Map(quotes.value.quotes.map((q) => [q.symbol, q]));
    if (set.indices) for (const i of INDICES) if (bySym.has(i.symbol)) push('index', bySym.get(i.symbol)!, i.name);
    for (const sym of set.symbols) if (bySym.has(sym)) push('mine', bySym.get(sym)!);
  } else if (quotes.status === 'rejected') missing.push(errText(quotes.reason));
  lists.forEach((r, i) => {
    if (r.status === 'rejected') return void missing.push(errText(r.reason));
    if (!r.value) return;
    for (const q of r.value.quotes) push(screens[i], q);
  });
  if (!items.length) throw new Error(missing[0] ?? 'No prices came back.');
  // T140: each symbol's own exchange hours and holidays (the screens' lists are US stocks): 90 s while
  // one is open; a closed market is fetched once its closing prices are in, then not until it opens.
  const pace = refreshWait(items.map((i) => i.symbol), now, INTERVAL.stocksOpen, INTERVAL.stocksClosed);
  return { data: { kind: 'stocks', state: 'ok', items, sources: [...sources], at: latest || new Date(now).toISOString(), next: 0, live: pace.open, delayed: true, ...(missing.length ? { missing } : {}) }, wait: pace.wait };
}

// ---------------------------------------------------------------- sports

/** ESPN's page for a game (its game page; soccer's are "match" pages). */
export function espnGameLink(league: string, id: string): string {
  const path = leagueDef(league)?.espn ?? '';
  const [sport, name] = path.split('/');
  if (sport === 'soccer') return `https://www.espn.com/soccer/match/_/gameId/${encodeURIComponent(id)}`;
  return `https://www.espn.com/${name}/game/_/gameId/${encodeURIComponent(id)}`;
}

const MAX_LEAGUES = 12;
const MAX_GAMES = 60;

async function buildSports(app: AppContext, set: SportsTicker, now: number): Promise<{ data: TickerData; wait: number }> {
  const ds = app.dataSources!;
  const leagues = set.leagues.slice(0, MAX_LEAGUES);
  if (!leagues.length) return { data: { kind: 'sports', state: 'ok', items: [], sources: [], at: new Date(now).toISOString(), next: 0 }, wait: INTERVAL.sportsQuiet };
  const tz = app.settings.get().timeZone;
  const today = localDate(new Date(now), tz);
  const got = await Promise.allSettled(leagues.map((l) => ds.scores(l)));
  const favs = new Set(set.favorites.map((f) => `${f.league}:${f.id}`));
  const items: SportItem[] = [];
  const missing: string[] = [];
  let oldest = '';
  got.forEach((r, i) => {
    if (r.status === 'rejected') return void missing.push(leagues[i]);
    if (!oldest || r.value.fetchedAt < oldest) oldest = r.value.fetchedAt;
    for (const g of r.value.games) {
      const start = Date.parse(g.start);
      const keep = set.show === 'live' ? g.state === 'in' : set.show === 'today' ? g.state === 'in' || (Number.isFinite(start) && localDate(new Date(start), tz) === today) : g.state !== 'post' || (Number.isFinite(start) && now - start < 36 * 3600_000);
      if (!keep) continue;
      const side = (x: Game['home']) => ({ abbr: x.abbr, name: x.name, score: x.score, ...(x.record ? { record: x.record } : {}) });
      const fav = [g.home.id, g.away.id].some((id) => id !== undefined && favs.has(`${leagues[i]}:${id}`));
      items.push({ id: `${leagues[i]}:${g.id}`, league: leagues[i], state: g.state, detail: g.detail, start: g.start, home: side(g.home), away: side(g.away), ...(g.winner ? { winner: g.winner } : {}), fav, link: espnGameLink(leagues[i], g.id) });
    }
  });
  if (missing.length === leagues.length) throw new Error('ESPN didn’t answer.');
  const rank = (x: SportItem) => (x.state === 'in' ? 0 : x.state === 'pre' ? 1 : 2);
  items.sort((a, b) => (set.pin ? Number(b.fav) - Number(a.fav) : 0) || rank(a) - rank(b) || (rank(a) === 2 ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start)));
  const live = items.some((x) => x.state === 'in');
  const soon = items.some((x) => x.state === 'pre' && Date.parse(x.start) - now < 2 * 3600_000);
  return { data: { kind: 'sports', state: 'ok', items: items.slice(0, MAX_GAMES), sources: ['ESPN'], at: oldest || new Date(now).toISOString(), next: 0, live, ...(missing.length ? { missing } : {}) }, wait: live ? INTERVAL.sportsLive : soon ? INTERVAL.sportsSoon : INTERVAL.sportsQuiet };
}

/** GET /api/tickers/teams?league=&q=: teams from ESPN's list for the favorite-team search (fetched only when asked). */
export async function tickerTeams(app: AppContext, league: string, q: string): Promise<{ id: string; abbr: string; name: string }[]> {
  if (!TICKER_LEAGUES.includes(league)) throw new TickerError(en('Pick a league first.'));
  if (privateLocalOn()) throw new TickerError(en('“Nothing leaves this computer” is on, so the team list can’t be read.'), 409);
  if (!app.dataSources) throw new TickerError(en('Live data is not available here.'), 404);
  const teams = await app.dataSources.teams(league);
  const s = q.trim().toLowerCase().slice(0, 40);
  const hits = s ? teams.filter((t) => t.names.some((n) => n.includes(s)) || t.name.toLowerCase().includes(s)) : teams;
  return hits.slice(0, 20).map((t) => ({ id: t.id, abbr: t.abbr, name: t.name }));
}
