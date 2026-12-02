// T131 (src/quota.ts): the subscription quota meters of the top bar (web/quota.js).
//   GET /api/quota → { show, meters: [QuotaMeter], choices: [{ providerId, kind, label, shown }], hidden: [providerId] }
// T134: every signed-in subscription (ChatGPT plan, Claude subscription, Grok subscription) and every
// Ollama Cloud key has a meter, even before numbers come: `state` says what it shows
//   live        numbers whose window is still running (windows filled)
//   waiting     nothing reported yet (no reply since the start, or Ollama not asked yet)
//   quiet       replies came, but carried no numbers (Claude reports only near a limit)
//   unreported  the provider never reports what is left (Grok)
// and `usageUrl` is the provider's own usage page.
// T202: a meter without numbers also carries `used` (replies and tokens through Noetrel in the last
// five hours and seven days, counted by the board) and, for ChatGPT and Grok, `limit` when the
// provider said its limit is reached (or, ChatGPT 503, that usage couldn't be checked). `choices` lists them all for Settings (each can be
// taken out of the top bar: settings.quotaHidden); `meters` only the ones shown.
// The owner sees all of theirs; a household member only those of the providers the owner shares with
// them; a hosted friend only their own Ollama Cloud key; the demo nothing. Asking costs no model call:
// ChatGPT and Claude are read off the replies chats already get; Ollama Cloud's free balance endpoint
// is asked at most once every five minutes per key, and only while its meter is shown.
import { vaultKeyFor } from '../chat.ts';
import { HttpError, send } from '../http.ts';
import { netFetch } from '../net-guard.ts';
import type { ProviderConfig } from '../providers/types.ts';
import { quotaHiddenIds, quotaMetersOn } from '../features/quota-meters.ts';
import { USAGE_URL } from '../subscriptions/chatgpt.ts';
import { FIVE_HOURS_MS, isOllamaCloud, lastHeard, liveWindows, ollamaBalanceUrl, parseOllamaBalance, percentLeft, quotaBoard, WEEK_MS, type QuotaBoard, type QuotaKind, type QuotaLimit, type QuotaReading, type UsedCount } from '../quota.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

/** How often Ollama Cloud's balance is asked (its limit is 10 a minute; the meters need far less). */
export const OLLAMA_EVERY_MS = 5 * 60_000;
/** After a refused key or a failure: wait longer before asking again. */
const OLLAMA_BACKOFF_MS = 30 * 60_000;

/** Each provider's own usage page (the "See usage at …" link). */
export const USAGE_PAGES: Record<QuotaKind, string> = {
  chatgpt: USAGE_URL,
  claude: 'https://claude.ai/settings/usage',
  grok: 'https://accounts.x.ai/',
  'ollama-cloud': 'https://ollama.com/settings',
};

/** When each Ollama Cloud entry was last asked (board key → ms). */
const asked = new Map<string, { at: number; wait: number }>();
/** Test hook: forget when Ollama Cloud was last asked. */
export function resetQuotaPolls(): void {
  asked.clear();
}

export type MeterState = 'live' | 'waiting' | 'quiet' | 'unreported';

export interface QuotaMeter {
  providerId: string;
  kind: QuotaKind;
  label: string;
  state: MeterState;
  usageUrl: string;
  windows: { id: string; left: number; resetsAt?: number; windowMinutes?: number }[];
  updatedAt?: number;
  source?: QuotaReading['source'];
  purchasedUsd?: number;
  /** T202: through Noetrel, when the meter has no numbers (subscriptions only). */
  used?: { fiveHours: UsedCount; week: UsedCount };
  /** T202: the provider said its limit is reached / usage couldn't be checked. */
  limit?: QuotaLimit;
}

const meterOf = (p: ProviderConfig, kind: QuotaKind, r: QuotaReading | undefined, now: number, heardAt: number | undefined, board?: QuotaBoard): QuotaMeter => {
  const ws = r ? liveWindows(r, now) : [];
  const base = { providerId: p.id, kind, label: p.label, usageUrl: USAGE_PAGES[kind] };
  if (!r || !ws.length) {
    const state: MeterState = kind === 'grok' ? 'unreported' : kind !== 'ollama-cloud' && heardAt !== undefined ? 'quiet' : 'waiting';
    if (!board || kind === 'ollama-cloud') return { ...base, state, windows: [] };
    const week = board.used(p.id, WEEK_MS, now);
    const limit = board.limit(p.id, now);
    return { ...base, state, windows: [], ...(week.replies ? { used: { fiveHours: board.used(p.id, FIVE_HOURS_MS, now), week } } : {}), ...(limit ? { limit } : {}) };
  }
  return {
    ...base,
    state: 'live',
    windows: ws.map((w) => ({ id: w.id, left: percentLeft(w), ...(w.resetsAt !== undefined ? { resetsAt: w.resetsAt } : {}), ...(w.windowMinutes ? { windowMinutes: w.windowMinutes } : {}) })),
    updatedAt: r.updatedAt,
    source: r.source,
    ...(r.purchasedUsd !== undefined ? { purchasedUsd: r.purchasedUsd } : {}),
  };
};

/** Asks Ollama Cloud's balance for one key (free; no model call) and keeps the answer on the board. */
async function askOllama(board: QuotaBoard, key: string, apiKey: string, now: number, fetcher: typeof fetch): Promise<void> {
  const last = asked.get(key);
  if (last && now - last.at < last.wait) return;
  asked.set(key, { at: now, wait: OLLAMA_EVERY_MS });
  try {
    const res = await fetcher(ollamaBalanceUrl(), { headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' }, signal: AbortSignal.timeout(6000) });
    if (!res.ok) {
      // A refused key, a plan without a balance, too many asks: no numbers, asked again later.
      asked.set(key, { at: now, wait: OLLAMA_BACKOFF_MS });
      if (res.status === 401 || res.status === 403 || res.status === 404) board.forget(key);
      return;
    }
    const { windows, purchasedUsd } = parseOllamaBalance(await res.json());
    if (windows.length) board.note(key, 'ollama-cloud', windows, 'endpoint', now, { replace: true, ...(purchasedUsd !== undefined ? { purchasedUsd } : {}) });
    else board.forget(key);
  } catch {
    asked.set(key, { at: now, wait: OLLAMA_BACKOFF_MS });
  }
}

export function createQuotaRoutes(ctx: RouteCtx, opts: { fetch?: typeof fetch } = {}): RouteHandler {
  const { app } = ctx;
  const fetcher = opts.fetch ?? netFetch;
  return async (_req, res, method, parts) => {
    const [a, b] = parts;
    if (a !== 'quota' || b) return NEXT;
    if (method !== 'GET') throw new HttpError(405, 'Method not allowed');
    const s = app.settings.get();
    const show = quotaMetersOn(s);
    const board = quotaBoard();
    if (!board || ctx.opts.demo) return send(res, 200, { show, meters: [], choices: [] });
    const hidden = new Set(quotaHiddenIds(s));
    const rec = typeof ctx.opts.member?.record === 'function' ? ctx.opts.member.record() : app.member?.record();
    const member = Boolean(ctx.opts.member || app.member);
    // Household members: only the providers the owner shares with them. Hosted friends: their own keys, no subscriptions.
    const shared = member && !rec?.hosted ? new Set((rec?.limits.models ?? []).map((m) => m.providerId)) : undefined;
    const subsAllowed = !rec?.hosted;
    const subs = app.subscriptions;
    const now = app.now().getTime();
    const meters: QuotaMeter[] = [];
    const choices: { providerId: string; kind: QuotaKind; label: string; shown: boolean }[] = [];
    /** A signed-in subscription or key: a choice in Settings, and a meter unless it is hidden. */
    const add = async (p: ProviderConfig, kind: QuotaKind, boardKey: string, apiKey?: string) => {
      const shown = !hidden.has(p.id);
      choices.push({ providerId: p.id, kind, label: p.label, shown });
      if (!show || !shown) return;
      if (apiKey) await askOllama(board, boardKey, apiKey, now, fetcher);
      meters.push(meterOf(p, kind, board.get(boardKey), now, lastHeard(p.id), board));
    };
    for (const p of s.providers ?? []) {
      if (shared && !shared.has(p.id)) continue;
      if (p.kind === 'chatgpt' && subsAllowed) {
        const st = subs?.chatgpt.status();
        if (!st?.signedIn || !st.planUsage) {
          // Signed out: what that account reported is forgotten (a new sign-in may be someone else's plan).
          if (!member) board.forget(p.id);
          continue;
        }
        await add(p, 'chatgpt', p.id);
      } else if (p.kind === 'claude-code' && subsAllowed) {
        if (!subs?.claudeStatus().signedIn) {
          if (!member) board.forget(p.id);
          continue;
        }
        await add(p, 'claude', p.id);
      } else if (p.kind === 'grok-cli' && subsAllowed) {
        if (!subs?.grokStatus().signedIn) continue;
        await add(p, 'grok', p.id);
      } else if (isOllamaCloud(p)) {
        const apiKey = app.vault.get(vaultKeyFor(p.id));
        if (!apiKey) continue;
        // Each space (and so each key) has its own entry.
        await add(p, 'ollama-cloud', `${ctx.spaceId}/${p.id}`, apiKey);
      }
    }
    return send(res, 200, { show, meters: show ? meters : [], choices, hidden: [...hidden] });
  };
}
