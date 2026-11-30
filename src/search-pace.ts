// T172 (C23 left): research runs share one web search key (Brave, Tavily, SearXNG …), so two runs
// at once could spend a provider's rate limit twice as fast. One pace per search service and key,
// shared by every run in this process:
// - a search that follows another run's search on the same key waits until `gapMs` after it
//   (a run's own searches are not slowed: one run alone searches exactly as before);
// - a 429 (or a 5xx) seen by any run cools the key for all of them: every run's next search on that
//   key waits until the cool-down is over, so the others don't hit the same limit meanwhile.
// Nothing is stored; the key itself is never kept (only a short hash of it).
import { createHash } from 'node:crypto';

export const SEARCH_PACE = {
  /** The least time between two searches of different runs on one key (most free plans: 1 a second). */
  gapMs: 1_100,
  /** A SearXNG of your own has no plan to spend: no gap, only the shared cool-down after a 429. */
  ownGapMs: 0,
};

interface Lane {
  /** When the last search on this key started, and by whom. */
  lastAt: number;
  lastBy: string;
  /** No search on this key before this time (a 429 somewhere). */
  coolUntil: number;
}
const lanes = new Map<string, Lane>();

/** The lane of a search service: its name and a short hash of its key or address. */
export function paceKey(cfg: { provider: string; apiKey?: string; url?: string }): string {
  return `${cfg.provider}:${createHash('sha256').update(cfg.apiKey ?? cfg.url ?? '').digest('hex').slice(0, 12)}`;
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
    const lane = lanes.get(key) ?? { lastAt: 0, lastBy: '', coolUntil: 0 };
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
  const lane = lanes.get(key) ?? { lastAt: 0, lastBy: '', coolUntil: 0 };
  lanes.set(key, { ...lane, coolUntil: Math.max(lane.coolUntil, now() + ms) });
}

/** Tests: forget every lane. */
export function resetSearchPace(): void {
  lanes.clear();
}
