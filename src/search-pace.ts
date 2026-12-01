// T172 (C23 left): research runs share one web search key (Brave, Tavily, SearXNG …), so two runs
// at once could spend a provider's rate limit twice as fast. One pace per search service and key,
// shared by every run in this process:
// - a search that follows another run's search on the same key waits until the key's gap after it
//   (a run's own searches are not slowed: one run alone searches exactly as before);
// - a 429 (or a 5xx) seen by any run cools the key for every run: each run's next search on that
//   key waits until the cool-down is over, so the others don't hit the same limit meanwhile.
// T197: the gap comes from the provider. Brave sends its plan's limits with every answer
// (X-RateLimit-Policy "1;w=1, 2000;w=2592000", X-RateLimit-Remaining, X-RateLimit-Reset: one value
// per window, the shortest first); the same headers without the X- (the IETF draft) are read too.
// Tavily and Exa send only Retry-After on a 429; their free plans' documented rates (Tavily 100 a
// minute, Exa 10 a second) are the gap until then. Ollama documents none: 1.1 s. SearXNG of your
// own: no gap. Nothing is stored; the key itself is never kept (only a short hash of it).
import { createHash } from 'node:crypto';

export const SEARCH_PACE = {
  /** The least time between two searches of different runs on one key when the provider tells nothing (most free plans: 1 a second). */
  gapMs: 1_100,
  /** A SearXNG of your own has no plan to spend: no gap, only the shared cool-down after a 429. */
  ownGapMs: 0,
  /** The documented free-plan rate of providers that send no limits (with a 10% margin). */
  providerGapMs: { tavily: 660, exa: 110 } as Record<string, number>,
  /** A window or a wait longer than this (a monthly quota) is not paced: the search fails and says so. */
  maxWaitMs: 60_000,
};

interface Lane {
  /** When the last search on this key started, and by whom. */
  lastAt: number;
  lastBy: string;
  /** No search on this key before this time (a 429 somewhere). */
  coolUntil: number;
  /** The gap the provider's own headers gave, once seen. */
  gapMs?: number;
}
const lanes = new Map<string, Lane>();
const laneOf = (key: string): Lane => lanes.get(key) ?? { lastAt: 0, lastBy: '', coolUntil: 0 };

/** The lane of a search service: its name and a short hash of its key or address. */
export function paceKey(cfg: { provider: string; apiKey?: string; url?: string }): string {
  return `${cfg.provider}:${createHash('sha256').update(cfg.apiKey ?? cfg.url ?? '').digest('hex').slice(0, 12)}`;
}

/** The gap between two runs' searches on this key: what the provider said, else its documented rate, else 1.1 s. */
export function searchGap(key: string, provider: string): number {
  if (provider === 'searxng') return SEARCH_PACE.ownGapMs;
  return lanes.get(key)?.gapMs ?? SEARCH_PACE.providerGapMs[provider] ?? SEARCH_PACE.gapMs;
}

const list = (v: string | null) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);

/** Retry-After as milliseconds (seconds or an HTTP date), or undefined. */
export function retryAfterMs(v: string | null, now: number = Date.now()): number | undefined {
  if (!v) return undefined;
  if (/^\d+(\.\d+)?$/.test(v.trim())) return Number(v) * 1000;
  const at = Date.parse(v);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

/**
 * What a search answer's headers say about the pace: `gapMs` from the shortest rate window of the
 * plan (limit per window, with a 10% margin), `coolMs` when that window is used up (its reset) or
 * a 429 says how long to wait (Retry-After). Windows and waits over `maxWaitMs` are left out.
 */
export function paceFromHeaders(status: number, h: Headers, now: number = Date.now()): { gapMs?: number; coolMs?: number } {
  const out: { gapMs?: number; coolMs?: number } = {};
  const get = (name: string) => h.get(`x-ratelimit-${name}`) ?? h.get(`ratelimit-${name}`);
  const limits = list(get('limit')).map(Number);
  const windows = list(get('policy')).map((p) => {
    const m = /^(\d+)\s*(?:;.*?\bw=(\d+))?/.exec(p);
    return m ? { limit: Number(m[1]), w: m[2] ? Number(m[2]) : undefined } : null;
  });
  const remaining = list(get('remaining')).map(Number);
  const reset = list(get('reset')).map(Number);
  let best: number | undefined;
  windows.forEach((win, i) => {
    const limit = win?.limit ?? limits[i];
    const w = win?.w;
    if (!limit || !w || w * 1000 > SEARCH_PACE.maxWaitMs) return;
    const gap = Math.ceil((w * 1100) / limit); // the window over the limit, plus 10%
    best = best === undefined ? gap : Math.max(best, gap);
    if (remaining[i] === 0 && Number.isFinite(reset[i]) && reset[i] * 1000 <= SEARCH_PACE.maxWaitMs) out.coolMs = Math.max(out.coolMs ?? 0, reset[i] * 1000);
  });
  if (best !== undefined) out.gapMs = best;
  if (status === 429) {
    const ra = retryAfterMs(h.get('retry-after'), now);
    if (ra !== undefined && ra <= SEARCH_PACE.maxWaitMs) out.coolMs = Math.max(out.coolMs ?? 0, ra);
  }
  return out;
}

/** A search answer came back on `key`: keep the gap its headers give and cool the key when they say so. */
export function searchLearn(key: string, status: number, h: Headers, now: () => number = Date.now): void {
  const { gapMs, coolMs } = paceFromHeaders(status, h, now());
  if (gapMs !== undefined) lanes.set(key, { ...laneOf(key), gapMs });
  if (coolMs) searchCool(key, coolMs, now);
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<boolean>((res) => {
    if (signal.aborted) return res(false);
    const t = setTimeout(() => (signal.removeEventListener('abort', end), res(true)), ms);
    const end = () => (clearTimeout(t), res(false));
    signal.addEventListener('abort', end, { once: true });
  });

/**
 * Waits for this run's turn to search on `key`; false when `signal` ended first. `gapMs` is the
 * spacing from another run's search (scaled down by tests through their retry seam).
 */
export async function searchTurn(key: string, who: string, gapMs: number, signal: AbortSignal, now: () => number = Date.now): Promise<boolean> {
  for (;;) {
    if (signal.aborted) return false;
    const lane = laneOf(key);
    const t = now();
    const after = Math.max(lane.coolUntil, lane.lastBy && lane.lastBy !== who ? lane.lastAt + gapMs : 0);
    if (after <= t) {
      lanes.set(key, { ...lane, lastAt: t, lastBy: who });
      return true;
    }
    if (!(await sleep(after - t, signal))) return false;
  }
}

/** A 429 or 5xx on `key`: every run waits `ms` before its next search there. */
export function searchCool(key: string, ms: number, now: () => number = Date.now): void {
  const lane = laneOf(key);
  lanes.set(key, { ...lane, coolUntil: Math.max(lane.coolUntil, now() + ms) });
}

/** Tests: forget every lane. */
export function resetSearchPace(): void {
  lanes.clear();
}
