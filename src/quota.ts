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
//     up): T134 gives it a muted meter that says so, with a link to the account page.
// T134: every signed-in subscription has a meter from the start (muted until numbers come), and each
// reply says once in the server log which usage fields it carried (names only, never values or
// tokens), so a real server shows what really arrives. Researched 2026-11 (no extra calls added):
// the Claude program has no usage command for scripts (`claude auth status` is the account only;
// /usage is an interactive screen on an undocumented endpoint); the Codex program's /status asks a
// private chatgpt.com endpoint with its own client, not the Sign in with ChatGPT API Sara uses;
// `grok usage` prints a session's token counts, not the pool.
// Pure parsers (tested with recorded shapes in test/t131-quota.test.ts) and a small board that keeps
// the latest reading per provider, saved to <data>/quota-meters.json so a restart keeps it.
// T202 (owner report: "Grok and ChatGPT still do not show"): neither ever reports what is left (the
// server log shows ChatGPT's replies carry only x-codex-safety-* / turn-state headers, Grok's only
// token counts and cost; OpenAI's Sign in with ChatGPT docs name no usage header or endpoint). So the
// board also counts what went through Noetrel (replies and tokens per provider, 10-minute buckets,
// seven days at most) and remembers a reached limit (ChatGPT's 429
// subscription_sharing_usage_limit_exceeded, Grok's "usage limit" error) until the next good reply.
// Saved next to the readings in <data>/quota-used.json. Never a guessed percent, never a model call.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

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

export type QuotaKind = 'chatgpt' | 'claude' | 'grok' | 'ollama-cloud';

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

/** T202: how long a counting bucket is, and how far back the counts go. */
export const USED_BUCKET_MS = 10 * 60_000;
export const FIVE_HOURS_MS = 5 * 3600_000;
export const WEEK_MS = 7 * 86400_000;
/** Replies and tokens through Noetrel in a span. */
export interface UsedCount {
  replies: number;
  tokens: number;
}
/**
 * T202: a limit the provider said is reached (ChatGPT 429, Grok's usage-limit error), or that it
 * could not check usage (ChatGPT 503). Gone with the next good reply; a reset time only when the
 * provider gave one (ChatGPT never does: its docs say not to infer one).
 */
export interface QuotaLimit {
  state: 'reached' | 'unavailable';
  at: number;
  resetsAt?: number;
}
type Bucket = [at: number, replies: number, tokens: number];

export class QuotaBoard {
  readonly #readings = new Map<string, QuotaReading>();
  readonly #used = new Map<string, Bucket[]>();
  readonly #limits = new Map<string, QuotaLimit>();
  #file: string | undefined;
  #usedFile: string | undefined;

  /** Keeps the readings in this file (read now, written on each change); the counts go next to it. */
  persistTo(file: string): this {
    this.#file = file;
    this.#usedFile = join(dirname(file), 'quota-used.json');
    try {
      if (existsSync(file)) {
        const saved = JSON.parse(readFileSync(file, 'utf8')) as QuotaReading[];
        for (const r of Array.isArray(saved) ? saved : []) if (r && typeof r.providerId === 'string' && Array.isArray(r.windows)) this.#readings.set(r.providerId, r);
      }
    } catch {
      /* a damaged file: start empty */
    }
    try {
      if (existsSync(this.#usedFile)) {
        const saved = JSON.parse(readFileSync(this.#usedFile, 'utf8')) as { used?: Record<string, unknown>; limits?: Record<string, unknown> };
        for (const [id, list] of Object.entries(saved.used ?? {})) {
          const rows = Array.isArray(list) ? list.filter((b): b is Bucket => Array.isArray(b) && b.length === 3 && b.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0)) : [];
          if (rows.length) this.#used.set(id, rows.slice(-Math.ceil(WEEK_MS / USED_BUCKET_MS)));
        }
        for (const [id, l] of Object.entries(saved.limits ?? {})) {
          const x = l as QuotaLimit;
          if (x && (x.state === 'reached' || x.state === 'unavailable') && typeof x.at === 'number') this.#limits.set(id, { state: x.state, at: x.at, ...(typeof x.resetsAt === 'number' ? { resetsAt: x.resetsAt } : {}) });
        }
      }
    } catch {
      /* a damaged file: start counting again */
    }
    return this;
  }

  /** T202: a good reply came through Noetrel (its tokens when the provider gave them); a reached limit is over. */
  noteReply(providerId: string, tokens: number, now = Date.now()): void {
    const at = Math.floor(now / USED_BUCKET_MS) * USED_BUCKET_MS;
    const list = (this.#used.get(providerId) ?? []).filter((b) => b[0] > now - WEEK_MS);
    const last = list.at(-1);
    const k = Number.isFinite(tokens) && tokens > 0 ? Math.round(tokens) : 0;
    if (last && last[0] === at) {
      last[1]++;
      last[2] += k;
    } else list.push([at, 1, k]);
    this.#used.set(providerId, list);
    this.#limits.delete(providerId);
    this.#saveUsed();
  }

  /** T202: replies and tokens through Noetrel in the last `span` ms (10-minute steps). */
  used(providerId: string, span: number, now = Date.now()): UsedCount {
    const from = Math.floor((now - span) / USED_BUCKET_MS) * USED_BUCKET_MS;
    let replies = 0;
    let tokens = 0;
    for (const [at, r, k] of this.#used.get(providerId) ?? []) {
      if (at < from || at > now) continue;
      replies += r;
      tokens += k;
    }
    return { replies, tokens };
  }

  /** T202: the provider said its limit is reached (or that it could not check usage). */
  noteLimit(providerId: string, state: QuotaLimit['state'], now = Date.now(), resetsAt?: number): void {
    // "Couldn't be checked" never hides a reached limit that is still there.
    if (state === 'unavailable' && this.#limits.get(providerId)?.state === 'reached') return;
    this.#limits.set(providerId, { state, at: now, ...(resetsAt !== undefined && resetsAt > now ? { resetsAt } : {}) });
    this.#saveUsed();
  }

  /** T202: a reached limit still standing (gone after its reset time, when it had one, or after a week). */
  limit(providerId: string, now = Date.now()): QuotaLimit | undefined {
    const l = this.#limits.get(providerId);
    if (!l) return undefined;
    if ((l.resetsAt !== undefined && l.resetsAt <= now) || now - l.at > WEEK_MS) return undefined;
    return l;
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

  /** Forgets a provider (signed out: a new sign-in may be someone else's plan). */
  forget(providerId: string): void {
    if (this.#readings.delete(providerId)) this.#save();
    const a = this.#used.delete(providerId);
    if (this.#limits.delete(providerId) || a) this.#saveUsed();
  }

  #saveUsed(): void {
    if (!this.#usedFile) return;
    try {
      writeFileSync(this.#usedFile, JSON.stringify({ used: Object.fromEntries(this.#used), limits: Object.fromEntries(this.#limits) }), { mode: 0o600 });
    } catch {
      /* a convenience, like the readings */
    }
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
/** T202, from a provider: a good reply finished (tokens in + out when it said). */
export function reportReply(providerId: string, tokens = 0): void {
  board?.noteReply(providerId, tokens);
}
/** T202, from a provider: its limit is reached / its usage couldn't be checked. */
export function reportLimit(providerId: string, state: QuotaLimit['state'], resetsAt?: number): void {
  board?.noteLimit(providerId, state, Date.now(), resetsAt);
}

/**
 * T202: whether a subscription program's error says its usage pool is used up, and when it starts
 * again if (and only if) the words say so. A short per-minute "rate limit" alone is not a used-up pool.
 */
export function cliLimitReached(text: string, now = Date.now()): { resetsAt?: number } | undefined {
  const s = String(text ?? '').replace(/\s+/g, ' ');
  if (!/usage limit|limit (has been )?reached|reached (your|the) (usage |weekly |daily |monthly )?limit|quota (exceeded|reached)|out of (credits|usage)|used up|\b429\b/i.test(s)) return undefined;
  const iso = /\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))/.exec(s);
  if (iso) {
    const at = Date.parse(iso[1]!);
    if (Number.isFinite(at) && at > now) return { resetsAt: at };
  }
  const rel = /\b(?:in|after)\s+(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d)\b/i.exec(s);
  if (rel && /reset|again|retry|available|wait/i.test(s)) {
    const n = Number(rel[1]);
    const u = rel[2]!.toLowerCase();
    const ms = u.startsWith('s') ? 1000 : u.startsWith('m') ? 60_000 : u.startsWith('h') ? 3600_000 : 86400_000;
    if (n > 0 && n * ms <= 31 * 86400_000) return { resetsAt: now + Math.round(n * ms) };
  }
  return {};
}

// ---------------------------------------------------------------------------------------------
// T134: which usage fields a reply carried (a log line per change, and "heard" for the meters)
// ---------------------------------------------------------------------------------------------

/** When each provider last finished a reply (ms) and which usage fields it carried. In memory only. */
const heard = new Map<string, { at: number; fields: string }>();

/** Names of the rate-limit headers a reply carried (the Codex family and OpenAI's per-minute ones). */
export function usageHeaderNames(h: HeaderLike): string[] {
  const names: string[] = [];
  if (typeof (h as Headers).forEach === 'function' && typeof (h as Headers).get === 'function') (h as Headers).forEach((_v, k) => names.push(k.toLowerCase()));
  else names.push(...Object.keys(h).map((k) => k.toLowerCase()));
  return names.filter((k) => /^x-(codex|ratelimit)-/.test(k)).sort();
}

const USAGE_KEY = /limit|quota|usage|utiliz|remaining|credit|balance|reset/i;
/**
 * Key paths in one stream line that look like usage (for the log: names only). A Grok program line
 * `{ type: 'result', usage: { input_tokens: 5 } }` gives `result.usage` and `result.usage.input_tokens`.
 */
export function usageKeyPaths(line: unknown, depth = 3): string[] {
  const out: string[] = [];
  const t = (line as { type?: unknown } | null)?.type;
  const type = typeof t === 'string' ? t : 'line';
  const walk = (v: unknown, path: string, d: number, inside: boolean) => {
    if (!v || typeof v !== 'object' || Array.isArray(v) || d > depth) return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (d === 1 && (k === 'type' || k === 'uuid' || k === 'session_id')) continue;
      const hit = inside || USAGE_KEY.test(k);
      if (hit) out.push(`${path}.${k}`);
      walk(x, `${path}.${k}`, d + 1, hit);
    }
  };
  walk(line, type, 1, USAGE_KEY.test(type));
  return out;
}

/**
 * A reply finished: the usage fields it carried (names only). The first reply and every change in
 * what arrives write one info line to the server log; the meters learn that the provider has spoken.
 */
export function noteUsageFields(providerId: string, kind: QuotaKind, fields: Iterable<string>, now = Date.now(), log: (s: string) => void = console.log): void {
  const list = [...new Set(fields)].sort().slice(0, 40).join(', ');
  const prev = heard.get(providerId);
  heard.set(providerId, { at: now, fields: list });
  if (prev && prev.fields === list) return;
  try {
    log(`[quota] ${kind} reply from ${providerId} carried usage fields: ${list || 'none'}`);
  } catch {
    /* a log line never breaks a reply */
  }
}

/** When a provider last finished a reply (and so could have reported), if it has since the start. */
export const lastHeard = (providerId: string): number | undefined => heard.get(providerId)?.at;
/** Test hook. */
export function resetHeard(): void {
  heard.clear();
}
