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
