// T212 P8 (docs/OFFLINE.md): offline and local-first. When the internet drops, she keeps talking on a
// model that runs on the owner's connected GPU host (an Ollama- or OpenAI-compatible provider ticked
// as "on the GPU host" in Settings → Models & usage → GPU, src/gpu-host.ts gpuProviders), never on
// this server's processor. With no GPU host connected, she says so plainly and the Settings card shows
// the shared "Connect a GPU" state.
//
// How "the internet is down" is known: no timer and no third-party address. A model call that fails
// the way a dropped connection fails (DNS, refused, unreachable, reset, "fetch failed") makes her ask
// the cloud providers' own addresses once (any HTTP answer, even 401, means online); when none
// answers, the internet counts as down. While it is down, each new turn first re-checks (at most once
// a minute), so the cloud models come back by themselves. Private local mode ("Nothing leaves this
// computer") is its own rule and wins: then nothing here changes anything.
//
// Privacy-sensitive work: with "Private conversations use the GPU host" on, a private conversation
// with no Private model of its own talks to the GPU host's model (the owner's own machine).
import type { ProviderConfig } from './providers/types.ts';
import type { Settings } from './settings.ts';
import { gpuProviders } from './gpu-host.ts';
import { isLoopbackHost, netFetch, privateLocalOn } from './net-guard.ts';
import { SUBSCRIPTION_KINDS } from './providers/types.ts';
import { en } from './i18n.ts';

export interface OfflineSettings {
  /** Switch to the GPU host's model when the internet drops (default on). */
  on: boolean;
  /** The GPU host's model to use (default: the first GPU-host provider's default model). */
  model?: { providerId: string; model: string };
  /** Private conversations without their own Private model use the GPU host's model (default off). */
  private: boolean;
}

export function offlineSettings(s: { offlineFallback?: unknown } | undefined): OfflineSettings {
  const v = (s?.offlineFallback ?? {}) as Record<string, unknown>;
  const m = v.model as Record<string, unknown> | undefined;
  return {
    on: v.on !== false,
    ...(m && typeof m.providerId === 'string' && typeof m.model === 'string' && m.providerId && m.model ? { model: { providerId: m.providerId.slice(0, 41), model: m.model.slice(0, 200) } } : {}),
    private: v.private === true,
  };
}

/** PUT /api/settings offlineFallback: the checked value. */
export function cleanOfflineSettings(body: unknown, s: Settings): OfflineSettings {
  const b = (body ?? {}) as Record<string, unknown>;
  const cur = offlineSettings(s);
  const out: OfflineSettings = { on: b.on === undefined ? cur.on : b.on === true, private: b.private === undefined ? cur.private : b.private === true };
  const m = b.model === undefined ? cur.model : (b.model as Record<string, unknown> | null);
  if (m && typeof m.providerId === 'string' && typeof m.model === 'string' && m.model.trim()) {
    if (!gpuProviders(s).some((p) => p.id === m.providerId)) throw new Error('Pick a model from a provider on your GPU host.');
    out.model = { providerId: m.providerId, model: m.model.trim().slice(0, 200) };
  }
  return out;
}

/** The GPU host's model for offline and private work (undefined: no GPU host provider). */
export function hostModel(s: Settings): { providerId: string; model: string } | undefined {
  const provs = gpuProviders(s);
  if (!provs.length) return undefined;
  const o = offlineSettings(s);
  if (o.model && provs.some((p) => p.id === o.model!.providerId)) return o.model;
  const p = provs.find((x) => x.defaultModel) ?? provs[0];
  const model = p.defaultModel || (s.defaultProviderId === p.id ? s.defaultModel : undefined);
  return model ? { providerId: p.id, model } : undefined;
}

/** Is this provider on the GPU host (so it needs no internet)? */
export function onGpuHost(s: Settings, config: Pick<ProviderConfig, 'id'>): boolean {
  return gpuProviders(s).some((p) => p.id === config.id);
}

// ---- the internet's state (one per server) -------------------------------------------------------

export interface NetState {
  down: boolean;
  /** When it went down (ms). */
  since?: number;
  /** The last check (ms). */
  checkedAt?: number;
}
const state: NetState = { down: false };
let checking: Promise<boolean> | undefined;
/** A turn re-checks a down internet at most this often. */
export const RECHECK_MS = 60_000;
const PROBE_MS = 5_000;

export const netState = (): NetState => ({ ...state });
export const internetDown = (): boolean => state.down;
/** Tests: start from "online". */
export function resetNetState(): void {
  state.down = false;
  delete state.since;
  delete state.checkedAt;
  checking = undefined;
}

/** A failure that looks like no connection at all (not a refusal, a limit or a bad answer). */
export function looksOffline(err: unknown): boolean {
  const e = err as { code?: unknown; cause?: { code?: unknown; message?: unknown }; message?: unknown } | undefined;
  const codes = [e?.code, e?.cause?.code].map((c) => String(c ?? ''));
  if (codes.some((c) => /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|ECONNRESET|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET)$/.test(c))) return true;
  const msg = `${String(e?.message ?? '')} ${String(e?.cause?.message ?? '')}`;
  return /fetch failed|getaddrinfo|network is unreachable|could not resolve|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH/i.test(msg);
}

/** The addresses to ask: the cloud providers' own (never loopback, never the GPU host, never a subscription program). */
export function probeTargets(s: Settings): string[] {
  const host = new Set(gpuProviders(s).map((p) => p.id));
  const out: string[] = [];
  for (const p of s.providers ?? []) {
    if (host.has(p.id) || SUBSCRIPTION_KINDS.includes(p.kind)) continue;
    try {
      const u = new URL(p.baseUrl);
      if (!['http:', 'https:'].includes(u.protocol) || isLoopbackHost(u.hostname)) continue;
      if (!out.includes(u.origin)) out.push(u.origin);
    } catch {
      /* no address */
    }
  }
  return out.slice(0, 3);
}

/**
 * Asks the cloud providers' addresses once (in parallel, 5 seconds each). True when online. With no
 * address to ask, nothing is decided (the state stays as it was).
 */
export async function checkInternet(s: Settings, o: { fetch?: typeof fetch; now?: () => number } = {}): Promise<boolean> {
  if (checking) return checking;
  const now = o.now ?? Date.now;
  const targets = probeTargets(s);
  if (!targets.length || privateLocalOn()) return !state.down;
  const f = o.fetch ?? netFetch;
  checking = (async () => {
    const answers = await Promise.all(
      targets.map(async (t) => {
        try {
          const res = await f(t, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(PROBE_MS) });
          await res.arrayBuffer().catch(() => undefined);
          return true;
        } catch (err) {
          // Only a connection failure counts as "down"; anything else means something answered.
          return !looksOffline(err) && !/abort|timeout/i.test(String((err as Error)?.name ?? ''));
        }
      }),
    );
    const online = answers.some(Boolean);
    const t = now();
    if (!online && !state.down) state.since = t;
    if (online) delete state.since;
    state.down = !online;
    state.checkedAt = t;
    return online;
  })().finally(() => {
    checking = undefined;
  });
  return checking;
}

/** Before a turn: a down internet is asked again when the last check is older than a minute. */
export async function recheckIfDown(s: Settings, o: { fetch?: typeof fetch; now?: () => number } = {}): Promise<void> {
  const now = (o.now ?? Date.now)();
  if (state.down && now - (state.checkedAt ?? 0) >= RECHECK_MS) await checkInternet(s, o).catch(() => undefined);
}

/** What the fallback does now (for Settings and her tool). */
export interface OfflineView {
  settings: OfflineSettings;
  internet: 'online' | 'down';
  since?: string;
  checkedAt?: string;
  /** The GPU host's model in use for offline and private work, if any. */
  model?: { providerId: string; model: string; label: string };
  /** No provider is ticked as on the GPU host: show the connect card. */
  needsHost: boolean;
  privateLocal: boolean;
}

export function offlineView(s: Settings): OfflineView {
  const m = hostModel(s);
  const label = m ? (s.providers.find((p) => p.id === m.providerId)?.label ?? m.providerId) : '';
  return {
    settings: offlineSettings(s),
    internet: state.down ? 'down' : 'online',
    ...(state.since ? { since: new Date(state.since).toISOString() } : {}),
    ...(state.checkedAt ? { checkedAt: new Date(state.checkedAt).toISOString() } : {}),
    ...(m ? { model: { ...m, label } } : {}),
    needsHost: !m,
    privateLocal: privateLocalOn(),
  };
}

/** The one line her tool and the chat say (English; the app shows the card). */
export function offlineLine(v: OfflineView): string {
  if (v.privateLocal) return 'Nothing leaves this computer is on, so only models on this computer are used.';
  const host = v.model ? `${v.model.label} (${v.model.model}) on your GPU host` : '';
  if (v.internet === 'down') return host ? `The internet is down, so she talks on ${host}.` : 'The internet is down and no GPU host model is connected, so she cannot answer until it comes back. Connect one in Settings → Models & usage → GPU.';
  if (!v.settings.on) return 'The offline fallback is off.';
  return host ? `Online. If the internet drops, she switches to ${host}.` : 'Online. To keep talking when the internet drops, connect a model on your GPU host in Settings → Models & usage → GPU.';
}

/** The message when the internet is down and there is no GPU host model (translated by the app). */
export const OFFLINE_NO_HOST = en('The internet is down and no model on a GPU host is connected, so she can’t answer right now. Connect one in Settings → Models & usage → GPU (remote ComfyUI), or try again when the internet is back.');
