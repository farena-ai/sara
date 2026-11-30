// T131 (src/quota.ts): the subscription quota meters of the top bar (web/quota.js).
//   GET /api/quota → { show, meters: [{ providerId, kind, label, windows: [{ id, left, resetsAt?, windowMinutes? }], updatedAt, source, purchasedUsd? }] }
// A meter is there only for a provider that is signed in (ChatGPT plan, Claude subscription) or has
// its key (Ollama Cloud) and that has really reported something whose window is still running.
// The owner sees all of theirs; a household member only those of the providers the owner shares with
// them; a hosted friend only their own Ollama Cloud key; the demo nothing. Asking costs no model call:
// ChatGPT and Claude are read off the replies chats already get; Ollama Cloud's free balance endpoint
// is asked at most once every five minutes per key, and only while the meters are on.
import { vaultKeyFor } from '../chat.ts';
import { HttpError, send } from '../http.ts';
import { netFetch } from '../net-guard.ts';
import type { ProviderConfig } from '../providers/types.ts';
import { quotaMetersOn } from '../features/quota-meters.ts';
import { isOllamaCloud, liveWindows, ollamaBalanceUrl, parseOllamaBalance, percentLeft, quotaBoard, type QuotaBoard, type QuotaKind, type QuotaReading } from '../quota.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

/** How often Ollama Cloud's balance is asked (its limit is 10 a minute; the meters need far less). */
export const OLLAMA_EVERY_MS = 5 * 60_000;
/** After a refused key or a failure: wait longer before asking again. */
const OLLAMA_BACKOFF_MS = 30 * 60_000;

/** When each Ollama Cloud entry was last asked (board key → ms). */
const asked = new Map<string, { at: number; wait: number }>();
/** Test hook: forget when Ollama Cloud was last asked. */
export function resetQuotaPolls(): void {
  asked.clear();
}

export interface QuotaMeter {
  providerId: string;
  kind: QuotaKind;
  label: string;
  windows: { id: string; left: number; resetsAt?: number; windowMinutes?: number }[];
  updatedAt: number;
  source: QuotaReading['source'];
  purchasedUsd?: number;
}

const meterOf = (p: ProviderConfig, r: QuotaReading | undefined, now: number): QuotaMeter | undefined => {
  if (!r) return undefined;
  const ws = liveWindows(r, now);
  if (!ws.length) return undefined;
  return {
    providerId: p.id,
    kind: r.kind,
    label: p.label,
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
      // A refused key, a plan without a balance, too many asks: nothing shown, asked again later.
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
    if (!show || !board || ctx.opts.demo) return send(res, 200, { show, meters: [] });
    const rec = typeof ctx.opts.member?.record === 'function' ? ctx.opts.member.record() : app.member?.record();
    const member = Boolean(ctx.opts.member || app.member);
    // Household members: only the providers the owner shares with them. Hosted friends: their own keys, no subscriptions.
    const shared = member && !rec?.hosted ? new Set((rec?.limits.models ?? []).map((m) => m.providerId)) : undefined;
    const subsAllowed = !rec?.hosted;
    const subs = app.subscriptions;
    const now = app.now().getTime();
    const meters: QuotaMeter[] = [];
    for (const p of s.providers ?? []) {
      if (shared && !shared.has(p.id)) continue;
      if (p.kind === 'chatgpt' && subsAllowed) {
        const st = subs?.chatgpt.status();
        if (!st?.signedIn || !st.planUsage) {
          // Signed out: what that account reported is forgotten (a new sign-in may be someone else's plan).
          if (!member) board.forget(p.id);
          continue;
        }
        const m = meterOf(p, board.get(p.id), now);
        if (m) meters.push(m);
      } else if (p.kind === 'claude-code' && subsAllowed) {
        if (!subs?.claudeStatus().signedIn) {
          if (!member) board.forget(p.id);
          continue;
        }
        const m = meterOf(p, board.get(p.id), now);
        if (m) meters.push(m);
      } else if (isOllamaCloud(p)) {
        const apiKey = app.vault.get(vaultKeyFor(p.id));
        if (!apiKey) continue;
        // Each space (and so each key) has its own entry.
        const key = `${ctx.spaceId}/${p.id}`;
        await askOllama(board, key, apiKey, now, fetcher);
        const m = meterOf(p, board.get(key), now);
        if (m) meters.push(m);
      }
    }
    return send(res, 200, { show, meters });
  };
}
