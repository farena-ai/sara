// T212 wave 0 (docs/GPU.md): the GPU host, in one place. Owner order 2026-12-04: the server has no
// graphics card, so anything that needs one (pictures, video, music, voice, training, 3D, local large
// models) runs ONLY on a GPU host the person connects:
//   - a ComfyUI on a computer with a graphics card (settings.gpu.comfyUrl, checked with Test), and/or
//   - existing model providers (settings.providers, OpenAI- or Ollama-compatible) marked as running on
//     that host (settings.gpu.providerIds; the providers themselves are never copied).
// A ComfyUI that reports only a CPU device is not a GPU. Until a host is connected, every GPU feature
// shows the same plain "Connect a GPU (remote ComfyUI)" state (gpuConnectState) with the setup steps,
// and the rest of its page keeps working.
//
// Updates keep settings: on first read, the older addresses (alive.comfyUrl, then the comfyui tool
// server's COMFYUI_URL) are copied into settings.gpu.comfyUrl (migrateGpuHost); the old keys are left
// as they are and still count when gpu.comfyUrl is empty.
//
// For developers (wave 1 and 2 groups): call gpuReady(settings, kind) before any GPU work and show
// gpuConnectState() / web/gpu-connect.js renderGpuConnect() when it says no; run the work through the
// queue (src/gpu-queue.ts gpuGate().run). Never look up a ComfyUI address yourself (gpuComfyUrl here).
import { netFetch } from './net-guard.ts';
import type { ProviderConfig } from './providers/types.ts';
import type { Settings } from './settings.ts';

export const DEFAULT_COMFY = 'http://127.0.0.1:8188';

/** What GPU work is for: each feature asks for its kind (llm = local large models on the host's endpoint). */
export type GpuKind = 'image' | 'video' | 'music' | 'voice' | 'train' | '3d' | 'llm';
export const GPU_KINDS: readonly GpuKind[] = ['image', 'video', 'music', 'voice', 'train', '3d', 'llm'];

/** Graphics devices ComfyUI reports (torch backends); "cpu" never counts. */
const GPU_TYPES = /^(cuda|rocm|hip|mps|xpu|directml|privateuseone|npu)$/i;
const GPU_NAME = /\b(cuda|rocm|hip|mps|xpu|directml|nvidia|geforce|radeon|rtx|gtx|quadro|tesla|apple m\d|intel arc)\b/i;

export interface GpuDevice {
  name: string;
  type: string;
  vramTotalGb?: number;
  vramFreeGb?: number;
}

/**
 * ok: a GPU answered; cpu-only: ComfyUI answered with only a CPU; unreachable: nothing answered;
 * not-comfy: something answered that is not ComfyUI; bad-url: the address is not usable.
 */
export type GpuTestCode = 'ok' | 'cpu-only' | 'unreachable' | 'not-comfy' | 'bad-url';

export interface GpuProviderCheck {
  id: string;
  label: string;
  reachable: boolean;
}

/** The last Test (kept in settings.gpu.lastTest with its time). */
export interface GpuTest {
  at: string;
  url: string;
  code: GpuTestCode;
  gpu: boolean;
  reachable: boolean;
  /** The first graphics device (or the CPU it reported). */
  device?: GpuDevice;
  devices?: number;
  /** How many node types /object_info lists. */
  nodes?: number;
  queue?: { running: number; pending: number };
  version?: string;
  /** Plain English for chat and logs (the page shows its own translated words by `code`). */
  message: string;
  providers?: GpuProviderCheck[];
}

export interface GpuLimits {
  /** Jobs that may wait in the queue (the running one not counted). */
  maxQueued: number;
  /** Minutes one job may run on the host before it is stopped (ComfyUI /interrupt). */
  maxMinutes: number;
  /** GPU minutes a day; 0 = no daily cap. */
  dailyMinutes: number;
  /** Wait while the host's ComfyUI is busy with other work (its own queue, or too little free graphics memory). */
  pauseWhenBusy: boolean;
  /** With pauseWhenBusy: graphics memory (GB) that must be free before a job starts; 0 = only the queue counts. */
  minFreeVramGb: number;
}

export const DEFAULT_LIMITS: GpuLimits = { maxQueued: 10, maxMinutes: 30, dailyMinutes: 240, pauseWhenBusy: true, minFreeVramGb: 0 };
/** The allowed ranges (Settings, PUT /api/gpu). */
export const LIMIT_RANGES: Record<Exclude<keyof GpuLimits, 'pauseWhenBusy'>, [number, number]> = { maxQueued: [1, 50], maxMinutes: [1, 240], dailyMinutes: [0, 1440], minFreeVramGb: [0, 192] };

export interface GpuSettings extends Partial<GpuLimits> {
  /** The remote ComfyUI (http(s)://host:port). */
  comfyUrl?: string;
  /** Ids of settings.providers entries that run on the GPU host (OpenAI- or Ollama-compatible). */
  providerIds?: string[];
  lastTest?: GpuTest;
  /** Set once the older addresses were looked at (migrateGpuHost), with where the address came from. */
  migrated?: 'alive.comfyUrl' | 'COMFYUI_URL' | 'none';
}

export type SettingsLike = { get(): Settings; update(patch: Partial<Settings>): Settings };
export type VaultLike = { get(name: string): string | undefined };
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const GB = 1024 ** 3;
const round1 = (n: number) => Math.round(n * 10) / 10;

export function gpuSettings(s: Settings): GpuSettings {
  const g = (s as { gpu?: unknown }).gpu;
  return g && typeof g === 'object' && !Array.isArray(g) ? (g as GpuSettings) : {};
}

/** The limits with their defaults, each kept inside its range. */
export function gpuLimits(s: Settings): GpuLimits {
  const g = gpuSettings(s);
  const num = (k: keyof typeof LIMIT_RANGES) => {
    const v = Number(g[k]);
    const [lo, hi] = LIMIT_RANGES[k];
    return g[k] === undefined || !Number.isFinite(v) ? DEFAULT_LIMITS[k] : Math.min(hi, Math.max(lo, Math.round(v)));
  };
  return { maxQueued: num('maxQueued'), maxMinutes: num('maxMinutes'), dailyMinutes: num('dailyMinutes'), minFreeVramGb: num('minFreeVramGb'), pauseWhenBusy: g.pauseWhenBusy !== false };
}

/** A ComfyUI address as typed: http(s), no user name or password; the base without a trailing slash. Undefined when unusable. */
export function cleanGpuUrl(raw: unknown): string | undefined {
  const t = String(raw ?? '').trim();
  if (!t || t.length > 300) return undefined;
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `http://${t}`);
  } catch {
    return undefined;
  }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password || !u.hostname || u.search || u.hash) return undefined;
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
}

/** The comfyui tool server (the one Pictures from her names, else one named like ComfyUI). */
export function comfyServerOf(s: Settings): { name: string; transport?: string; env?: Record<string, string> } | undefined {
  const servers = (s.mcpServers ?? []) as { name?: string; transport?: string; env?: Record<string, string>; args?: string[] }[];
  const named = s.photos?.comfy?.server;
  const m = servers.find((x) => x.name === named) ?? servers.find((x) => /comfy/i.test(`${x.name ?? ''} ${(x.args ?? []).join(' ')}`));
  return m?.name ? (m as { name: string }) : undefined;
}

/** The address an older version kept: alive.comfyUrl, else the comfyui tool server's COMFYUI_URL (settings or its vault entry). */
export function legacyComfyUrl(s: Settings, vault?: VaultLike): { url: string; from: 'alive.comfyUrl' | 'COMFYUI_URL' } | undefined {
  const own = cleanGpuUrl((s as { alive?: { comfyUrl?: unknown } }).alive?.comfyUrl);
  if (own) return { url: own, from: 'alive.comfyUrl' };
  const m = comfyServerOf(s);
  if (!m) return undefined;
  let env = m.env?.COMFYUI_URL;
  if (!env && vault) {
    try {
      env = (JSON.parse(vault.get(`mcp:${m.name}`) ?? '{}') as { env?: Record<string, string> }).env?.COMFYUI_URL;
    } catch {
      env = undefined;
    }
  }
  const url = cleanGpuUrl(env);
  return url ? { url, from: 'COMFYUI_URL' } : undefined;
}

/**
 * Once per install (main.ts at start, and the GPU page on first read): the older ComfyUI address is
 * copied into settings.gpu.comfyUrl. The old keys stay as they were (and keep working).
 */
export function migrateGpuHost(store: SettingsLike, vault?: VaultLike): boolean {
  const s = store.get();
  const g = gpuSettings(s);
  if (g.migrated) return false;
  const old = g.comfyUrl ? undefined : legacyComfyUrl(s, vault);
  // Nothing to copy: the settings file stays as it was (an update keeps it byte for byte).
  if (!old) return false;
  store.update({ gpu: { ...g, ...(old ? { comfyUrl: old.url } : {}), migrated: old?.from ?? 'none' } } as Partial<Settings>);
  return true;
}

/** The connected ComfyUI address (gpu.comfyUrl, else an older key), or undefined when none is set. */
export function gpuComfyUrl(s: Settings, vault?: VaultLike): string | undefined {
  return cleanGpuUrl(gpuSettings(s).comfyUrl) ?? legacyComfyUrl(s, vault)?.url;
}

/** Where ComfyUI calls go: the connected address, else this computer's default port (counts only when it reports a GPU). */
export const gpuComfyBase = (s: Settings, vault?: VaultLike): string => gpuComfyUrl(s, vault) ?? DEFAULT_COMFY;

/** Providers that can run on a GPU host (OpenAI- or Ollama-compatible endpoints). */
export const gpuCapableProviders = (s: Settings): ProviderConfig[] => (s.providers ?? []).filter((p) => p.kind === 'openai-compatible');

/** The providers marked as running on the GPU host (that still exist). */
export function gpuProviders(s: Settings): ProviderConfig[] {
  const ids = new Set(gpuSettings(s).providerIds ?? []);
  return gpuCapableProviders(s).filter((p) => ids.has(p.id));
}

/** The first graphics device in a /system_stats answer, else the first device (a CPU). */
export function pickDevice(devices: unknown): { device?: GpuDevice; gpu: boolean; count: number } {
  const list = Array.isArray(devices) ? (devices as Record<string, unknown>[]) : [];
  const toDev = (d: Record<string, unknown>): GpuDevice => ({
    // "cuda:0 NVIDIA GeForce RTX 4090 : cudaMallocAsync" → "NVIDIA GeForce RTX 4090"
    name: (String(d.name ?? d.type ?? 'device').replace(/^(?:cuda|rocm|hip|mps|xpu|directml|privateuseone):\d+\s+/i, '').replace(/\s+:\s+\w+$/, '').trim() || String(d.type ?? 'device')).slice(0, 120),
    type: String(d.type ?? '').slice(0, 30),
    ...(typeof d.vram_total === 'number' && d.vram_total > 0 ? { vramTotalGb: round1(d.vram_total / GB) } : {}),
    ...(typeof d.vram_free === 'number' && d.vram_free >= 0 ? { vramFreeGb: round1(d.vram_free / GB) } : {}),
  });
  const isGpu = (d: Record<string, unknown>) => String(d.type ?? '').toLowerCase() !== 'cpu' && (GPU_TYPES.test(String(d.type ?? '')) || GPU_NAME.test(String(d.name ?? '')));
  const g = list.find(isGpu);
  if (g) return { device: toDev(g), gpu: true, count: list.length };
  return { ...(list[0] ? { device: toDev(list[0]) } : {}), gpu: false, count: list.length };
}

const MESSAGES: Record<GpuTestCode, string> = {
  ok: 'A GPU answered: {device}.',
  'cpu-only': 'ComfyUI answered, but it reports only a CPU, no graphics card. That is not a GPU host: GPU work stays off. Start ComfyUI on a computer with a graphics card.',
  unreachable: "Nothing answered at that address. Is the computer on, with ComfyUI started with --listen, and reachable over Tailscale or your private network?",
  'not-comfy': 'Something answered, but it is not ComfyUI (no /system_stats).',
  'bad-url': 'That is not a usable address. Use http:// or https://, the host and the port, with no user name or password.',
};

async function getJson(f: FetchLike, url: string, ms: number): Promise<{ ok: boolean; status: number; body?: unknown }> {
  const res = await f(url, { signal: AbortSignal.timeout(ms) });
  const text = await res.text();
  try {
    return { ok: res.ok, status: res.status, body: JSON.parse(text) };
  } catch {
    return { ok: res.ok, status: res.status };
  }
}

export interface TestOptions {
  /** The address to test (default: the connected one, else this computer's default port). */
  url?: string;
  fetch?: FetchLike;
  now?: () => Date;
  vault?: VaultLike;
  /** Keep the result in settings.gpu.lastTest (default: when it is the connected address). */
  save?: boolean;
}

/**
 * Test: /system_stats (a cuda, rocm, mps or xpu device, its name and graphics memory), /object_info
 * (how many nodes), /queue (running and waiting), and the marked providers (do they answer). The result
 * is kept with its time. A ComfyUI that reports only a CPU is "no GPU", said plainly.
 */
export async function testGpuHost(store: SettingsLike, o: TestOptions = {}): Promise<GpuTest> {
  const s = store.get();
  const f = o.fetch ?? netFetch;
  const at = (o.now?.() ?? new Date()).toISOString();
  const connected = gpuComfyUrl(s, o.vault);
  const typed = o.url === undefined ? (connected ?? DEFAULT_COMFY) : o.url;
  const url = cleanGpuUrl(typed);
  const out: GpuTest = { at, url: url ?? String(typed).slice(0, 300), code: 'bad-url', gpu: false, reachable: false, message: MESSAGES['bad-url'] };
  if (url) {
    try {
      const st = await getJson(f, `${url}/system_stats`, 10_000);
      out.reachable = true;
      const body = st.body as { devices?: unknown; system?: { comfyui_version?: unknown } } | undefined;
      if (!st.ok || !body || !Array.isArray(body.devices)) out.code = 'not-comfy';
      else {
        const d = pickDevice(body.devices);
        if (d.device) out.device = d.device;
        out.devices = d.count;
        out.gpu = d.gpu;
        out.code = d.gpu ? 'ok' : 'cpu-only';
        if (typeof body.system?.comfyui_version === 'string') out.version = body.system.comfyui_version.slice(0, 40);
        try {
          const info = await getJson(f, `${url}/object_info`, 20_000);
          if (info.ok && info.body && typeof info.body === 'object') out.nodes = Object.keys(info.body).length;
        } catch {
          /* the node list is a detail */
        }
        try {
          const q = await getJson(f, `${url}/queue`, 10_000);
          const b = q.body as { queue_running?: unknown[]; queue_pending?: unknown[] } | undefined;
          if (q.ok && b) out.queue = { running: b.queue_running?.length ?? 0, pending: b.queue_pending?.length ?? 0 };
        } catch {
          /* the queue is a detail */
        }
      }
    } catch {
      out.code = 'unreachable';
    }
    out.message = MESSAGES[out.code].replace('{device}', out.device ? `${out.device.name}${out.device.vramTotalGb ? `, ${out.device.vramTotalGb} GB` : ''}` : 'a graphics card');
  }
  const provs = gpuProviders(s);
  if (provs.length) {
    out.providers = [];
    for (const p of provs.slice(0, 8)) {
      let reachable = false;
      try {
        const base = p.baseUrl.replace(/\/+$/, '');
        const res = await f(`${base}/models`, { signal: AbortSignal.timeout(5_000) });
        await res.arrayBuffer().catch(() => undefined);
        reachable = true;
      } catch {
        reachable = false;
      }
      out.providers.push({ id: p.id, label: p.label.slice(0, 80), reachable });
    }
  }
  const save = o.save ?? (url !== undefined && url === (connected ?? DEFAULT_COMFY));
  if (save) store.update({ gpu: { ...gpuSettings(store.get()), lastTest: out } } as Partial<Settings>);
  return out;
}

// ------------------------------------------------------------------------------------------------
// ready or not, and the connect state
// ------------------------------------------------------------------------------------------------

/** Why GPU work can't run now: none (nothing connected), cpu-only, unreachable, not-comfy, bad-url, no-llm (no endpoint marked). */
export type GpuWhy = 'none' | Exclude<GpuTestCode, 'ok'> | 'no-llm';

export interface GpuConnectStep {
  id: 'listen' | 'private' | 'test' | 'llm';
  text: string;
}

/** The shared "Connect a GPU (remote ComfyUI)" state (the page shows it with web/gpu-connect.js). */
export interface GpuConnectState {
  state: 'connect';
  title: string;
  kind?: GpuKind;
  why: GpuWhy;
  /** Plain English (chat, tools); the page shows its own translated words by `why`. */
  message: string;
  steps: GpuConnectStep[];
  /** The Settings page with the address, Test and the limits. */
  settingsPage: 'models-gpu';
  /** The address that was tried, when one was. */
  url?: string;
}

export interface GpuHostInfo {
  /** comfyui: a ComfyUI with a GPU; provider: an OpenAI/Ollama-compatible endpoint on the host. */
  type: 'comfyui' | 'provider';
  url: string;
  device?: GpuDevice;
  providers?: { id: string; label: string }[];
}

export type GpuReady = { ok: true; host: GpuHostInfo } | { ok: false; state: GpuConnectState };

export const CONNECT_TITLE = 'Connect a GPU (remote ComfyUI)';

const WHY_TEXT: Record<GpuWhy, string> = {
  none: 'No GPU host is connected. This server has no graphics card, so this runs only on a computer with one that you connect.',
  'cpu-only': MESSAGES['cpu-only'],
  unreachable: 'The GPU host did not answer. Is that computer on, with ComfyUI running?',
  'not-comfy': MESSAGES['not-comfy'],
  'bad-url': MESSAGES['bad-url'],
  'no-llm': 'No model endpoint on a GPU host is marked yet. Mark an Ollama or OpenAI-compatible provider that runs on your GPU computer.',
};

/** The setup steps (generic; the example person is Alex). */
export const CONNECT_STEPS: GpuConnectStep[] = [
  { id: 'listen', text: 'On a computer with a graphics card (for example Alex\'s desktop PC), start ComfyUI with --listen so other computers can reach it (it listens on port 8188).' },
  { id: 'private', text: 'Reach it over Tailscale or your own private network, never the open internet: for example http://alex-pc:8188 or http://100.64.0.12:8188.' },
  { id: 'test', text: 'Paste that address in Settings → Models & usage → GPU (remote ComfyUI) and press Test. It must report a graphics card, not only a CPU.' },
  { id: 'llm', text: 'For local large models: add the Ollama or OpenAI-compatible endpoint on that computer as a provider, then mark it as on the GPU host there.' },
];

/** The plain "Connect a GPU (remote ComfyUI)" state with the setup steps. */
export function gpuConnectState(kind?: GpuKind, test?: Pick<GpuTest, 'code' | 'url'> | 'none' | 'no-llm'): GpuConnectState {
  const why: GpuWhy = test === undefined || test === 'none' ? 'none' : test === 'no-llm' ? 'no-llm' : test.code === 'ok' ? 'none' : test.code;
  return {
    state: 'connect',
    title: CONNECT_TITLE,
    ...(kind ? { kind } : {}),
    why,
    message: `${WHY_TEXT[why]} Set it up in Settings → Models & usage → GPU (remote ComfyUI).`,
    steps: CONNECT_STEPS.map((x) => ({ ...x })),
    settingsPage: 'models-gpu',
    ...(typeof test === 'object' && test.url ? { url: test.url } : {}),
  };
}

export interface ReadyOptions {
  fetch?: FetchLike;
  now?: () => Date;
  vault?: VaultLike;
  /** How long a good Test counts (default 2 minutes); a failed one is tried again after 20 seconds. */
  maxAgeMs?: number;
}

/** Tests in flight per address (many callers at once ask ComfyUI once). */
const inFlight = new Map<string, Promise<GpuTest>>();
/** The default-port check when nothing is connected (not saved in settings). */
let defaultCheck: GpuTest | undefined;

/**
 * Can GPU work of this kind run now? { ok: true, host } or { ok: false, state: gpuConnectState() }.
 * image/video/music/voice/train/3d need a ComfyUI that reports a GPU (the connected address; with none,
 * this computer's port 8188 counts only when a ComfyUI there reports a GPU). llm needs a provider marked
 * as on the GPU host. A recent Test result is reused.
 */
export async function gpuReady(store: SettingsLike, kind: GpuKind, o: ReadyOptions = {}): Promise<GpuReady> {
  const s = store.get();
  if (kind === 'llm') {
    const provs = gpuProviders(s);
    if (!provs.length) return { ok: false, state: gpuConnectState(kind, 'no-llm') };
    return { ok: true, host: { type: 'provider', url: provs[0].baseUrl, providers: provs.map((p) => ({ id: p.id, label: p.label })) } };
  }
  const connected = gpuComfyUrl(s, o.vault);
  const url = connected ?? DEFAULT_COMFY;
  const now = (o.now?.() ?? new Date()).getTime();
  const last = connected ? gpuSettings(s).lastTest : defaultCheck;
  const age = last ? now - Date.parse(last.at) : Infinity;
  let t: GpuTest | undefined = last && last.url === url && age >= 0 && age < (last.gpu ? (o.maxAgeMs ?? 120_000) : 20_000) ? last : undefined;
  if (!t) {
    let p = inFlight.get(url);
    if (!p) {
      p = testGpuHost(store, { url, save: Boolean(connected), ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.now ? { now: o.now } : {}), ...(o.vault ? { vault: o.vault } : {}) }).finally(() => inFlight.delete(url));
      inFlight.set(url, p);
    }
    t = await p;
    if (!connected) defaultCheck = t;
  }
  if (t.gpu) return { ok: true, host: { type: 'comfyui', url: t.url, ...(t.device ? { device: t.device } : {}) } };
  // Nothing connected and nothing with a GPU on this computer: the plain "connect one" state.
  return { ok: false, state: gpuConnectState(kind, connected ? t : 'none') };
}

/** Without asking the host: was the connected host's last Test a GPU? (for quick checks like a tool's availability). */
export function gpuLastKnown(s: Settings, vault?: VaultLike): boolean {
  const url = gpuComfyUrl(s, vault);
  const t = gpuSettings(s).lastTest;
  return Boolean(url && t && t.url === url && t.gpu);
}

/** Tests: forget the default-port check and tests in flight. */
export function resetGpuHostCache(): void {
  defaultCheck = undefined;
  inFlight.clear();
}

/** What the GPU page shows about the host (no secrets: the address, its source, the last Test, the providers). */
export function gpuHostView(s: Settings, vault?: VaultLike) {
  const g = gpuSettings(s);
  const own = cleanGpuUrl(g.comfyUrl);
  const old = own ? undefined : legacyComfyUrl(s, vault);
  const url = own ?? old?.url;
  const ids = new Set(g.providerIds ?? []);
  return {
    comfyUrl: url ?? '',
    source: own ? 'gpu' : old ? old.from : 'none',
    lastTest: g.lastTest && url && g.lastTest.url === url ? g.lastTest : undefined,
    limits: gpuLimits(s),
    providers: gpuCapableProviders(s).map((p) => ({ id: p.id, label: p.label, onHost: ids.has(p.id) })),
    migrated: g.migrated ?? null,
  };
}
