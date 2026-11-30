// T131 (owner request, Track H): how much of each signed-in subscription is left, for the meters in
// the top bar (web/quota.js). Only what a provider really reports, and never a model call to learn it:
//   - ChatGPT plan: the Codex rate-limit headers (x-codex-primary-used-percent, -window-minutes,
//     -reset-at; the same for secondary) and the `codex.rate_limits` stream event, read off the replies
//     the owner's chats already get. OpenAI's Sign in with ChatGPT docs do not promise them on
//     api.openai.com, so the meter shows only when they really come.
//   - Claude subscription: the Claude Code program's `rate_limit_event` lines (stream-json) on the
//     calls she already makes: utilization (0 to 1) and resetsAt, per window when it says which.
//   - Ollama Cloud (API key): GET https://ollama.com/api/balance, a free account endpoint (no model
//     call, 10 a minute allowed), at most once every five minutes while someone looks at the meters.
//   - Grok: the Grok program reports nothing about what is left (only an error once the pool is used
//     up), so there is no Grok meter.
// Pure parsers (tested with recorded shapes in test/t131-quota.test.ts) and a small board that keeps
// the latest reading per provider, saved to <data>/quota-meters.json so a restart keeps it.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

/** One limit window: how much of it is used (0 to 100) and when it starts again. */
export interface QuotaWindow {
  /** five_hour, seven_day, seven_day_opus, seven_day_sonnet, primary, secondary, session, weekly, period, plan. */
  id: string;
  usedPercent: number;
  /** When it starts again (ms since 1970), when the provider says. */
  resetsAt?: number;
  /** How long the window is, when the provider says (Codex headers). */
  windowMinutes?: number;
}

export type QuotaSource = 'headers' | 'stream' | 'endpoint';

export interface QuotaReading {
  providerId: string;
  /** chatgpt, claude or ollama-cloud: which icon and words the meter uses. */
  kind: QuotaKind;
  windows: QuotaWindow[];
  /** When the provider told us (ms). */
  updatedAt: number;
  source: QuotaSource;
  /** Ollama Cloud: credits bought on top of the plan (USD), when it says. */
  purchasedUsd?: number;
}

export type QuotaKind = 'chatgpt' | 'claude' | 'ollama-cloud';

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v.trim()) : typeof v === 'number' ? v : NaN;
  return v !== '' && v !== null && Number.isFinite(n) ? n : undefined;
};
/** A time the provider gave in seconds or milliseconds since 1970, or as an ISO date, as ms. */
export function toMs(v: unknown): number | undefined {
  if (typeof v === 'string' && /\D/.test(v.trim()) && !/^\d+(\.\d+)?$/.test(v.trim())) {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : undefined;
  }
  const n = num(v);
  if (n === undefined || n <= 0) return undefined;
  return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
}
const clampPct = (n: number) => Math.min(100, Math.max(0, n));

/** Percent left of a window (whole number, 0 to 100). */
export const percentLeft = (w: Pick<QuotaWindow, 'usedPercent'>): number => Math.round(100 - clampPct(w.usedPercent));

// ---------------------------------------------------------------------------------------------
// ChatGPT plan: the Codex rate-limit family (headers and the codex.rate_limits event)
// ---------------------------------------------------------------------------------------------

type HeaderLike = Headers | Record<string, string | string[] | undefined>;
const header = (h: HeaderLike, name: string): string | undefined => {
  if (typeof (h as Headers).get === 'function') return (h as Headers).get(name) ?? undefined;
  const r = h as Record<string, string | string[] | undefined>;
  const k = Object.keys(r).find((x) => x.toLowerCase() === name);
  const v = k ? r[k] : undefined;
  return Array.isArray(v) ? v[0] : v;
};

function codexWindow(h: HeaderLike, id: 'primary' | 'secondary'): QuotaWindow | undefined {
  const used = num(header(h, `x-codex-${id}-used-percent`));
  if (used === undefined) return undefined;
  const minutes = num(header(h, `x-codex-${id}-window-minutes`));
  const resetAt = toMs(header(h, `x-codex-${id}-reset-at`));
  const after = num(header(h, `x-codex-${id}-reset-after-seconds`));
  // As the Codex program reads them: a window with nothing in it (0 %, no length, no reset) is no window.
  if (used === 0 && !minutes && resetAt === undefined && after === undefined) return undefined;
  return { id, usedPercent: clampPct(used), ...(minutes ? { windowMinutes: minutes } : {}), ...(resetAt !== undefined ? { resetsAt: resetAt } : {}) };
}

/** The ChatGPT plan's windows from a reply's headers (none when the headers are not there). */
export function parseCodexHeaders(h: HeaderLike, now = Date.now()): QuotaWindow[] {
  const out: QuotaWindow[] = [];
  for (const id of ['primary', 'secondary'] as const) {
    const w = codexWindow(h, id);
    if (!w) continue;
    if (w.resetsAt === undefined) {
      const after = num(header(h, `x-codex-${id}-reset-after-seconds`));
      if (after !== undefined && after >= 0) w.resetsAt = now + Math.round(after * 1000);
    }
    out.push(w);
  }
  return out;
}

/** The ChatGPT plan's windows from a `codex.rate_limits` stream event (none for any other event). */
export function parseCodexEvent(ev: unknown): QuotaWindow[] {
  const e = ev as { type?: string; rate_limits?: Record<string, { used_percent?: unknown; window_minutes?: unknown; reset_at?: unknown } | null> } | null;
  if (!e || e.type !== 'codex.rate_limits' || !e.rate_limits) return [];
  const out: QuotaWindow[] = [];
  for (const id of ['primary', 'secondary'] as const) {
    const w = e.rate_limits[id];
    const used = num(w?.used_percent);
    if (!w || used === undefined) continue;
    const minutes = num(w.window_minutes);
    const at = toMs(w.reset_at);
    out.push({ id, usedPercent: clampPct(used), ...(minutes ? { windowMinutes: minutes } : {}), ...(at !== undefined ? { resetsAt: at } : {}) });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Claude subscription: the Claude Code program's rate_limit_event
// ---------------------------------------------------------------------------------------------

const CLAUDE_WINDOWS = new Set(['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet']);

/**
 * The Claude subscription's windows from one `rate_limit_event` line. Documented: status, resetsAt and
 * utilization (0 to 1, often only once a warning is near). Newer programs also name the window
 * (rateLimitType) and may carry every window (unifiedWindows); both are read when they are there.
 * A refusal ("rejected") with no number means that window is used up. Nothing else is guessed.
 */
export function parseClaudeRateLimit(ev: unknown): QuotaWindow[] {
  const e = ev as { type?: string; rate_limit_info?: Record<string, unknown> } | null;
  if (!e || e.type !== 'rate_limit_event' || !e.rate_limit_info) return [];
  const info = e.rate_limit_info;
  const out = new Map<string, QuotaWindow>();
  const add = (id: string, util: unknown, reset: unknown, rejected = false) => {
    let u = num(util);
    if (u === undefined && rejected) u = 1;
    if (u === undefined) return;
    // utilization is a fraction (0.85); a value over 1.5 can only be a percent already.
    const used = u > 1.5 ? u : u * 100;
    const at = toMs(reset);
    out.set(id, { id, usedPercent: clampPct(used), ...(at !== undefined ? { resetsAt: at } : {}) });
  };
  const uw = info.unifiedWindows ?? info.unified_windows;
  if (uw && typeof uw === 'object') {
    for (const [k, v] of Object.entries(uw as Record<string, Record<string, unknown> | null>)) {
      if (!v || !CLAUDE_WINDOWS.has(k)) continue;
      add(k, v.utilization, v.resetsAt ?? v.resets_at, v.status === 'rejected');
    }
  }
  const type = String(info.rateLimitType ?? info.rate_limit_type ?? '');
  // "overage" is paid extra use beyond the plan, not the plan's own quota.
  if (type !== 'overage') {
    const id = CLAUDE_WINDOWS.has(type) ? type : 'plan';
    if (!out.has(id)) add(id, info.utilization, info.resetsAt ?? info.resets_at, info.status === 'rejected');
  }
  return [...out.values()];
}

// ---------------------------------------------------------------------------------------------
// Ollama Cloud: GET https://ollama.com/api/balance
// ---------------------------------------------------------------------------------------------

/**
 * An Ollama Cloud balance as windows. Current plans: included credits left of the period's allowance
 * (resets at the period's end). Older plans: the session and weekly limits, as remaining percent.
 */
export function parseOllamaBalance(body: unknown): { windows: QuotaWindow[]; purchasedUsd?: number } {
  const b = body as { included?: Record<string, unknown>; purchased?: { balance_usd?: unknown } } | null;
  const inc = b?.included;
  const windows: QuotaWindow[] = [];
  if (inc && typeof inc === 'object') {
    const balance = num(inc.balance_usd);
    const allowance = num(inc.allowance_usd);
    if (balance !== undefined && allowance !== undefined && allowance > 0) {
      const until = toMs((inc.period as { until?: unknown } | undefined)?.until);
      windows.push({ id: 'period', usedPercent: clampPct(100 - (balance / allowance) * 100), ...(until !== undefined ? { resetsAt: until } : {}) });
    }
    for (const id of ['session', 'weekly'] as const) {
      const w = inc[id] as { remaining_percent?: unknown; resets_at?: unknown } | undefined;
      const left = num(w?.remaining_percent);
      if (left === undefined) continue;
      const at = toMs(w?.resets_at);
      windows.push({ id, usedPercent: clampPct(100 - left), ...(at !== undefined ? { resetsAt: at } : {}) });
    }
  }
  const bought = num(b?.purchased?.balance_usd);
  return { windows, ...(bought !== undefined && windows.length ? { purchasedUsd: bought } : {}) };
}

/** Test-only: a loopback stand-in for ollama.com's balance endpoint (SARA_OLLAMA_BALANCE_URL). */
export function ollamaBalanceUrl(env: Record<string, string | undefined> = process.env): string {
  const v = env.SARA_OLLAMA_BALANCE_URL?.trim();
  return v && /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{2,5}\/[\w/-]*$/.test(v) ? v : 'https://ollama.com/api/balance';
}

/** Whether a provider is Ollama Cloud with an API key (ollama.com, not a local daemon). */
export function isOllamaCloud(config: { kind: string; baseUrl: string }): boolean {
  if (config.kind !== 'openai-compatible') return false;
  try {
    const h = new URL(config.baseUrl).hostname;
    return h === 'ollama.com' || h === 'www.ollama.com';
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// The board: the latest reading per provider
// ---------------------------------------------------------------------------------------------

/** A window still running (one whose reset time has passed no longer says anything true). */
export const liveWindows = (r: QuotaReading, now: number): QuotaWindow[] => r.windows.filter((w) => w.resetsAt === undefined || w.resetsAt > now);

/** Shortest window first (the one that runs out soonest), then the longer ones. */
const ORDER = ['five_hour', 'primary', 'session', 'plan', 'seven_day', 'seven_day_sonnet', 'seven_day_opus', 'secondary', 'weekly', 'period'];
const byWindow = (a: QuotaWindow, b: QuotaWindow) => (ORDER.indexOf(a.id) + 1 || 99) - (ORDER.indexOf(b.id) + 1 || 99);

export class QuotaBoard {
  readonly #readings = new Map<string, QuotaReading>();
  #file: string | undefined;

  /** Keeps the readings in this file (read now, written on each change). */
  persistTo(file: string): this {
    this.#file = file;
    try {
      if (existsSync(file)) {
        const saved = JSON.parse(readFileSync(file, 'utf8')) as QuotaReading[];
        for (const r of Array.isArray(saved) ? saved : []) if (r && typeof r.providerId === 'string' && Array.isArray(r.windows)) this.#readings.set(r.providerId, r);
      }
    } catch {
      /* a damaged file: start empty */
    }
    return this;
  }

  /**
   * A provider reported windows. Claude reports one window per event, so a new reading keeps the
   * other windows it already had (each window is replaced by its newer self).
   */
  note(providerId: string, kind: QuotaKind, windows: QuotaWindow[], source: QuotaSource, now = Date.now(), extra: { purchasedUsd?: number; replace?: boolean } = {}): void {
    if (!windows.length) return;
    const prev = this.#readings.get(providerId);
    const merged = new Map<string, QuotaWindow>();
    if (prev && !extra.replace && prev.kind === kind) for (const w of liveWindows(prev, now)) merged.set(w.id, w);
    for (const w of windows) merged.set(w.id, w);
    this.#readings.set(providerId, { providerId, kind, windows: [...merged.values()].sort(byWindow), updatedAt: now, source, ...(extra.purchasedUsd !== undefined ? { purchasedUsd: extra.purchasedUsd } : {}) });
    this.#save();
  }

  get(providerId: string): QuotaReading | undefined {
    return this.#readings.get(providerId);
  }

  /** Forgets a provider (signed out). */
  forget(providerId: string): void {
    if (this.#readings.delete(providerId)) this.#save();
  }

  all(): QuotaReading[] {
    return [...this.#readings.values()];
  }

  #save(): void {
    if (!this.#file) return;
    try {
      writeFileSync(this.#file, JSON.stringify(this.all()), { mode: 0o600 });
    } catch {
      /* the meters are a convenience: a failed save loses nothing that matters */
    }
  }
}

/** The server's one board; providers report into it (no board set: nothing is kept). */
let board: QuotaBoard | undefined;
export function setQuotaBoard(b: QuotaBoard | undefined): void {
  board = b;
}
export function quotaBoard(): QuotaBoard | undefined {
  return board;
}
/** From a provider: windows it just reported (ignored when empty or when no board is set). */
export function reportQuota(providerId: string, kind: QuotaKind, windows: QuotaWindow[], source: QuotaSource): void {
  if (windows.length) board?.note(providerId, kind, windows, source);
}
