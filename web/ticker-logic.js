// T130: the tickers' small decisions, kept free of the page so tests run them (web/tickers.js uses them).

/** Pixels per second for each speed (the scrolling bar). */
export const SPEED_PX = { slow: 28, medium: 50, fast: 85 };
/** Milliseconds per item for each speed (reduced motion: one item at a time). */
export const STEP_MS = { slow: 7000, medium: 5000, fast: 3200 };

/** Reduced motion: the app's own setting (Settings → Appearance → Motion: Reduced) or the system's. */
export function reducedMotion(doc = globalThis.document, win = globalThis.window) {
  return Boolean(doc?.documentElement?.classList?.contains('reduce-motion')) || Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

/** How a bar shows its items: scrolling, one at a time (reduced motion), or an empty line. */
export const barMode = (reduced, count) => (count === 0 ? 'empty' : reduced ? 'step' : 'run');

/** One loop's length in seconds for a list this wide at this speed (at least 12 s). */
export const loopSeconds = (width, speed) => Math.max(12, Math.round(width / (SPEED_PX[speed] ?? SPEED_PX.medium)));

/** When to ask the server again: what it said, at least 15 s, 10 min when it said nothing usable. */
export const nextPoll = (ms) => Math.max(15000, Number(ms) || 600000);

// ---------------------------------------------------------------- T135: how a stock's change shows

/** Settings → Tickers → Stocks → "Show the change as": percent (the default), dollars (the quote's own currency; points for an index) or both. */
export const CHANGE_AS = ['percent', 'dollars', 'both'];

/** The amount a quote moved today: its own change, else the price minus the previous close its percent implies; null when neither is known. */
export function changeAmount(it) {
  if (Number.isFinite(it?.change)) return it.change;
  if (Number.isFinite(it?.pct) && Number.isFinite(it?.price) && it.pct !== -100) return it.price - it.price / (1 + it.pct / 100);
  return null;
}

/** An index (the S&P 500, the Dow …) moves in points, not money. */
export const isIndex = (it) => it?.group === 'index' || String(it?.symbol ?? '').startsWith('^');

/** Quotes in a currency's hundredths (London's pence, Johannesburg's cents): the number and a short unit after it. */
const MINOR = { GBp: 'p', GBX: 'p', ZAc: 'c', ZAC: 'c', ILA: 'ag' };

/** The day's change as a percent, e.g. "+0.85%" ('' when unknown). */
export function pctText(pct, locale) {
  if (!Number.isFinite(pct)) return '';
  return `${new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' }).format(pct)}%`;
}

/**
 * The day's change as an amount: "+$1.23", "−€1.72", "+¥25", "+1.00p", or for an index "+592.04 pts"
 * (`points` words it; tickers.js passes a translated one). Two decimals, up to four under a price of 1;
 * a currency without cents (yen) shows none unless it moved by a fraction. '' when unknown.
 */
export function amountText(it, locale, points = (n) => `${n} pts`) {
  const n = changeAmount(it);
  if (n === null) return '';
  const small = Number.isFinite(it.price) && Math.abs(it.price) < 1;
  const num = (min, max) => new Intl.NumberFormat(locale, { minimumFractionDigits: min, maximumFractionDigits: Math.max(min, max), signDisplay: 'exceptZero' });
  if (isIndex(it)) return points(num(2, 2).format(n));
  const cur = typeof it.currency === 'string' ? it.currency.trim() : '';
  if (MINOR[cur]) return `${num(2, small ? 4 : 2).format(n)}${MINOR[cur]}`;
  if (/^[A-Za-z]{3}$/.test(cur)) {
    try {
      const own = new Intl.NumberFormat(locale, { style: 'currency', currency: cur }).resolvedOptions().maximumFractionDigits ?? 2;
      return new Intl.NumberFormat(locale, { style: 'currency', currency: cur, currencyDisplay: 'narrowSymbol', signDisplay: 'exceptZero', minimumFractionDigits: own, maximumFractionDigits: Math.max(own, small ? 4 : 2) }).format(n);
    } catch {
      // An unknown code: the plain number.
    }
  }
  return num(2, small ? 4 : 2).format(n);
}

/** The change as the person chose: "+0.85%", "+$1.23" or "+$1.23 (+0.85%)"; whichever part is known when the other isn't. */
export function changeText(it, mode, locale, points) {
  const p = pctText(it?.pct, locale);
  if (mode !== 'dollars' && mode !== 'both') return p;
  const a = amountText(it, locale, points);
  if (mode === 'dollars') return a || p;
  return a && p ? `${a} (${p})` : a || p;
}

// ---------------------------------------------------------------- T140: the item's market, in the popover

/**
 * Which quiet note a stock's popover shows about its market (the server works it out per exchange, with
 * holidays): 'open' (closes at …), 'early' (a short day), 'holiday', 'closed' (opens at …), or null
 * when the market isn't known (crypto, an unknown exchange) or has no time.
 */
export function marketNote(m) {
  if (!m || typeof m.open !== 'boolean' || !m.at || Number.isNaN(Date.parse(m.at))) return null;
  if (m.open) return m.early ? 'early' : 'open';
  return m.holiday ? 'holiday' : 'closed';
}

/** The note's time: just the time when it is the same day here, else the weekday too. */
export const sameLocalDay = (iso, now = Date.now()) => new Date(iso).toDateString() === new Date(now).toDateString();
