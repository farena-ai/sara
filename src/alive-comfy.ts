// 3.52 "Alive look": one short clip of her from ComfyUI on the owner's PC (free, private), through
// ComfyUI's own HTTP API via netFetch (not the comfyui tool server, which is for pictures):
//   GET  /system_stats, /object_info  pre-flight (reachable, GPU, the nodes and models the workflow needs)
//   GET  /queue                       busy? (with free VRAM: wait before a clip so his own work comes first)
//   POST /upload/image                her portrait (first and last frame)
//   POST /prompt                      the workflow (assets/comfy/alive-wan22-flf.json, filled by node title)
//   GET  /history/{id}                done? the VideoHelperSuite output file
//   GET  /view?filename&subfolder&type  the mp4
//   POST /free                        unload models after the batch
// VERIFIED against ComfyUI's server.py routes (names and shapes as of ComfyUI 0.3.x, from knowledge, not a
// live run): the endpoints above. T84: the workflow's nodes, inputs and options checked against a live ComfyUI
// 0.46 /object_info (no run). ASSUMED: VHS_VideoCombine lists its file under outputs[node].gifs.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ComfyWorkflow } from './image-engines.ts';
import { en } from './i18n.ts';
import { netFetch } from './net-guard.ts';
import type { Settings } from './settings.ts';

export const DEFAULT_COMFY_URL = 'http://127.0.0.1:8188';
/** Free VRAM a clip needs before it starts (GB). */
export const MIN_FREE_VRAM_GB = 20;

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface ComfyHttpDeps {
  base: string;
  fetch?: FetchLike;
}

export class ComfyVideoError extends Error {
  /** unreachable: the PC is off or ComfyUI isn't running; setup: nodes or models are missing; failed: the run failed. */
  readonly code: 'unreachable' | 'setup' | 'failed';
  constructor(code: ComfyVideoError['code'], message: string) {
    super(message);
    this.name = 'ComfyVideoError';
    this.code = code;
  }
}

export const UNREACHABLE_MESSAGE = en("Your PC didn't answer: is it on, with ComfyUI running?");

/**
 * Where ComfyUI is: Settings `alive.comfyUrl`, else the comfyui tool server's COMFYUI_URL (Settings →
 * Pictures from her uses that server), else this computer's default port.
 */
export function comfyBaseUrl(s: Settings): string {
  const own = (s as { alive?: { comfyUrl?: unknown } }).alive?.comfyUrl;
  const named = s.photos?.comfy?.server;
  const servers = (s.mcpServers ?? []) as { name?: string; env?: Record<string, string>; args?: string[] }[];
  const m = servers.find((x) => x.name === named) ?? servers.find((x) => /comfy/i.test(`${x.name ?? ''} ${(x.args ?? []).join(' ')}`));
  const url = typeof own === 'string' && own ? own : (m?.env?.COMFYUI_URL ?? DEFAULT_COMFY_URL);
  return cleanBase(url);
}

/** True when the owner has ComfyUI set up at all (so a look change may try it on its own). */
export function comfyConfigured(s: Settings): boolean {
  const own = (s as { alive?: { comfyUrl?: unknown } }).alive?.comfyUrl;
  return Boolean((typeof own === 'string' && own) || (s.mcpServers ?? []).some((x) => /comfy/i.test(`${(x as { name?: string }).name ?? ''}`)) || s.photos?.comfy?.server);
}

export function cleanBase(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new ComfyVideoError('setup', 'The ComfyUI address is not a web address.');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new ComfyVideoError('setup', 'The ComfyUI address must start with http:// or https://.');
  if (u.username || u.password) throw new ComfyVideoError('setup', 'The ComfyUI address must not carry a user name or password.');
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
}

async function call(d: ComfyHttpDeps, path: string, init: RequestInit = {}, ms = 30_000, signal?: AbortSignal): Promise<Response> {
  try {
    return await (d.fetch ?? netFetch)(`${d.base}${path}`, { ...init, signal: AbortSignal.any([AbortSignal.timeout(ms), ...(signal ? [signal] : [])]) });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ComfyVideoError('unreachable', UNREACHABLE_MESSAGE);
  }
}

async function json<T>(d: ComfyHttpDeps, path: string, init?: RequestInit, signal?: AbortSignal): Promise<T> {
  const res = await call(d, path, init, 30_000, signal);
  const text = await res.text();
  if (!res.ok) throw new ComfyVideoError(res.status >= 500 ? 'failed' : 'setup', `ComfyUI said ${res.status}: ${comfyError(text)}`);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ComfyVideoError('failed', 'ComfyUI sent something that is not JSON.');
  }
}

/** The readable part of a ComfyUI error body. */
export function comfyError(text: string): string {
  try {
    const j = JSON.parse(text) as { error?: { message?: string; details?: string } | string; node_errors?: Record<string, { errors?: { message?: string; details?: string }[]; class_type?: string }> };
    const top = typeof j.error === 'string' ? j.error : [j.error?.message, j.error?.details].filter(Boolean).join(': ');
    const nodes = Object.values(j.node_errors ?? {})
      .flatMap((n) => (n.errors ?? []).map((e) => `${n.class_type ?? 'node'}: ${[e.message, e.details].filter(Boolean).join(' ')}`))
      .slice(0, 3);
    return [top, ...nodes].filter(Boolean).join(' · ').slice(0, 300) || text.slice(0, 300);
  } catch {
    return text.slice(0, 300);
  }
}

// ------------------------------------------------------------------------------------------------
// the workflow
// ------------------------------------------------------------------------------------------------

export const ALIVE_TITLES = ['SARA_FIRST', 'SARA_LAST', 'SARA_PROMPT', 'SARA_NEG', 'SARA_SEED', 'SARA_FRAMES', 'SARA_SIZE', 'SARA_OUT'] as const;

/** The shipped Wan 2.2 first-last-frame workflow (keys starting with "_" are notes, not nodes). */
export function loadAliveTemplate(rootDir: string = resolve(import.meta.dirname, '..')): ComfyWorkflow {
  const raw = JSON.parse(readFileSync(join(rootDir, 'assets', 'comfy', 'alive-wan22-flf.json'), 'utf8')) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(raw).filter(([k]) => !k.startsWith('_'))) as ComfyWorkflow;
}

export interface AliveFill {
  first: string;
  last: string;
  prompt: string;
  negative: string;
  seed: number;
  frames: number;
  size: number;
  prefix: string;
}

/** Fills the workflow by node title (works on the shipped template and on the owner's own export with the same titles). */
export function fillAliveWorkflow(template: ComfyWorkflow, f: AliveFill): ComfyWorkflow {
  const wf = structuredClone(template);
  const byTitle = (t: string) => Object.values(wf).filter((n) => n?._meta?.title === t);
  const missing = ALIVE_TITLES.filter((t) => !byTitle(t).length);
  if (missing.length) throw new ComfyVideoError('setup', `The video workflow has no node titled ${missing.join(', ')}.`);
  const set = (t: string, keys: string[], v: unknown) => {
    for (const n of byTitle(t)) {
      const ins = (n.inputs ??= {});
      const k = keys.filter((x) => x in ins && !Array.isArray(ins[x]));
      if (!k.length) throw new ComfyVideoError('setup', `The video workflow's ${t} node has none of these inputs: ${keys.join(', ')}.`);
      for (const x of k) ins[x] = v;
    }
  };
  set('SARA_FIRST', ['image'], f.first);
  set('SARA_LAST', ['image'], f.last);
  set('SARA_PROMPT', ['text', 'prompt', 'positive_prompt', 'value'], f.prompt);
  set('SARA_NEG', ['text', 'prompt', 'negative_prompt', 'value'], f.negative);
  set('SARA_SEED', ['value', 'seed', 'noise_seed'], f.seed);
  set('SARA_FRAMES', ['value', 'length', 'num_frames', 'frames'], f.frames);
  set('SARA_SIZE', ['value', 'width', 'height', 'size'], f.size);
  set('SARA_OUT', ['filename_prefix'], f.prefix);
  return wf;
}

/** Frames for a clip at 16 fps: Wan wants 4n+1. */
export const wanFrames = (seconds: number, fps = 16): number => Math.max(5, Math.round((seconds * fps) / 4) * 4 + 1);

// ------------------------------------------------------------------------------------------------
// pre-flight and GPU sharing
// ------------------------------------------------------------------------------------------------

interface SystemStats {
  system?: { comfyui_version?: string };
  devices?: { name?: string; type?: string; vram_total?: number; vram_free?: number; torch_vram_free?: number }[];
}

export interface ComfyPreflight {
  ok: boolean;
  reachable: boolean;
  message?: string;
  missingNodes: string[];
  missingModels: string[];
  gpu?: string;
  vramFreeGb?: number;
  /** The workflow with each model file name as ComfyUI lists it (its own folder and spelling, or an installed stand-in). */
  workflow?: ComfyWorkflow;
  /** Model files the workflow names that are installed under another name or folder, or replaced by a stand-in. */
  swaps?: ModelSwap[];
}

const GB = 1024 ** 3;

/** The combo options of one node input in /object_info (old list form, or the newer COMBO form). */
function comboOptions(info: Record<string, unknown>, cls: string, input: string): string[] | undefined {
  const node = info[cls] as { input?: { required?: Record<string, unknown>; optional?: Record<string, unknown> } } | undefined;
  const spec = (node?.input?.required?.[input] ?? node?.input?.optional?.[input]) as unknown[] | undefined;
  if (!Array.isArray(spec)) return undefined;
  if (Array.isArray(spec[0])) return (spec[0] as unknown[]).map(String);
  const opts = (spec[1] as { options?: unknown[] } | undefined)?.options;
  return spec[0] === 'COMBO' && Array.isArray(opts) ? opts.map(String) : undefined;
}

/** Inputs that name a model file (checked against what ComfyUI lists), and where such a file goes, in plain words. */
const MODEL_INPUTS: Record<string, string> = {
  unet_name: "a video or picture model: it goes in ComfyUI's models/diffusion_models folder",
  ckpt_name: "a checkpoint: it goes in ComfyUI's models/checkpoints folder",
  clip_name: "a text encoder: it goes in ComfyUI's models/text_encoders folder",
  vae_name: "a VAE: it goes in ComfyUI's models/vae folder",
  lora_name: "a LoRA: it goes in ComfyUI's models/loras folder",
  clip_vision_name: "a CLIP vision model: it goes in ComfyUI's models/clip_vision folder",
  model_name: "a model file for ComfyUI's models folder",
};

export interface ModelSwap {
  node: string;
  input: string;
  from: string;
  to: string;
  /** true: a different file (a stand-in from the node's sara_alternatives); false: the same file in another folder. */
  standIn: boolean;
}

const fold = (name: string) => name.replace(/\\/g, '/').toLowerCase();
const fileOf = (name: string) => fold(name).split('/').pop() ?? '';

/**
 * Each model file the workflow names, matched to what ComfyUI lists: the exact name, else the same file in a
 * subfolder (ComfyUI on Windows lists "SDXL\\sd_xl_base_1.0.safetensors" for a file in models/checkpoints/SDXL), else the
 * first installed stand-in from the node's `_meta.sara_alternatives[input]` (in order). What none of these
 * finds is missing. Inputs fed by another node, and inputs ComfyUI has no list for, are left alone.
 */
export function resolveModels(info: Record<string, unknown>, template: ComfyWorkflow): { workflow: ComfyWorkflow; swaps: ModelSwap[]; missing: { file: string; input: string }[] } {
  const wf = structuredClone(template);
  const swaps: ModelSwap[] = [];
  const missing: { file: string; input: string }[] = [];
  for (const [id, n] of Object.entries(wf)) {
    const cls = String(n?.class_type);
    if (!(cls in info)) continue;
    for (const input of Object.keys(MODEL_INPUTS)) {
      const v = n.inputs?.[input];
      if (typeof v !== 'string') continue;
      const opts = comboOptions(info, cls, input);
      if (!opts || opts.includes(v)) continue;
      const alts = (n._meta as { sara_alternatives?: Record<string, unknown> } | undefined)?.sara_alternatives?.[input];
      const wanted = [v, ...(Array.isArray(alts) ? alts.filter((x): x is string => typeof x === 'string') : [])];
      let hit: string | undefined;
      for (const w of wanted) {
        hit = opts.find((o) => fold(o) === fold(w)) ?? opts.find((o) => fileOf(o) === fileOf(w));
        if (hit) break;
      }
      if (hit) {
        n.inputs![input] = hit;
        swaps.push({ node: id, input, from: v, to: hit, standIn: fileOf(hit) !== fileOf(v) });
      } else missing.push({ file: v, input });
    }
  }
  return { workflow: wf, swaps, missing };
}

/** Is ComfyUI there, with every node class and model file the workflow uses? Plain words when not. */
export async function comfyPreflight(d: ComfyHttpDeps, wf: ComfyWorkflow): Promise<ComfyPreflight> {
  let stats: SystemStats;
  let info: Record<string, unknown>;
  try {
    stats = await json<SystemStats>(d, '/system_stats');
    info = await json<Record<string, unknown>>(d, '/object_info');
  } catch (err) {
    const e = err as ComfyVideoError;
    return { ok: false, reachable: e.code !== 'unreachable', message: e.message, missingNodes: [], missingModels: [] };
  }
  const missingNodes = [...new Set(Object.values(wf).map((n) => String(n.class_type)).filter((c) => !(c in info)))];
  const r = resolveModels(info, wf);
  const missingModels = [...new Set(r.missing.map((m) => m.file))];
  const said = [...new Map(r.missing.map((m) => [m.file, `${m.file} (${MODEL_INPUTS[m.input]})`])).values()];
  const dev = stats.devices?.[0];
  const vramFreeGb = typeof dev?.vram_free === 'number' ? Math.round((dev.vram_free / GB) * 10) / 10 : undefined;
  const parts: string[] = [];
  if (missingNodes.length) parts.push(`ComfyUI is missing these nodes: ${missingNodes.join(', ')} (install them with ComfyUI Manager)`);
  if (missingModels.length) parts.push(`ComfyUI is missing these models: ${said.join('; ')}`);
  const ok = !parts.length;
  return {
    ok,
    reachable: true,
    ...(parts.length ? { message: `${parts.join('. ')}.` } : {}),
    missingNodes,
    missingModels,
    ...(dev?.name ? { gpu: dev.name } : {}),
    ...(vramFreeGb !== undefined ? { vramFreeGb } : {}),
    ...(ok ? { workflow: r.workflow } : {}),
    swaps: r.swaps,
  };
}

/** Busy = something is queued or running, or less than 20 GB of VRAM is free (his own work comes first). */
export async function comfyBusy(d: ComfyHttpDeps, minFreeGb = MIN_FREE_VRAM_GB): Promise<{ busy: boolean; why?: 'queue' | 'vram'; vramFreeGb?: number }> {
  const q = await json<{ queue_running?: unknown[]; queue_pending?: unknown[] }>(d, '/queue');
  if ((q.queue_running?.length ?? 0) + (q.queue_pending?.length ?? 0) > 0) return { busy: true, why: 'queue' };
  const stats = await json<SystemStats>(d, '/system_stats');
  const free = stats.devices?.[0]?.vram_free;
  const gb = typeof free === 'number' ? free / GB : undefined;
  if (gb !== undefined && gb < minFreeGb) return { busy: true, why: 'vram', vramFreeGb: Math.round(gb * 10) / 10 };
  return { busy: false, ...(gb !== undefined ? { vramFreeGb: Math.round(gb * 10) / 10 } : {}) };
}

/** Is this prompt still waiting or running in ComfyUI's queue? */
export async function comfyQueued(d: ComfyHttpDeps, promptId: string): Promise<boolean> {
  const q = await json<{ queue_running?: unknown[][]; queue_pending?: unknown[][] }>(d, '/queue');
  return [...(q.queue_running ?? []), ...(q.queue_pending ?? [])].some((item) => Array.isArray(item) && item[1] === promptId);
}

// ------------------------------------------------------------------------------------------------
// one clip
// ------------------------------------------------------------------------------------------------

/** Uploads a picture into ComfyUI's input folder; returns the name to put in LoadImage. */
export async function comfyUpload(d: ComfyHttpDeps, bytes: Buffer, name: string, signal?: AbortSignal): Promise<string> {
  const form = new FormData();
  const type = bytes[0] === 0x89 ? 'image/png' : 'image/jpeg';
  form.append('image', new Blob([new Uint8Array(bytes)], { type }), name);
  form.append('type', 'input');
  form.append('subfolder', 'sara-alive');
  form.append('overwrite', 'true');
  const j = await json<{ name?: string; subfolder?: string }>(d, '/upload/image', { method: 'POST', body: form }, signal);
  if (!j.name) throw new ComfyVideoError('failed', 'ComfyUI took the picture but said no name.');
  return j.subfolder ? `${j.subfolder}/${j.name}` : j.name;
}

export async function comfyQueue(d: ComfyHttpDeps, wf: ComfyWorkflow, clientId: string, signal?: AbortSignal): Promise<string> {
  const res = await call(d, '/prompt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: wf, client_id: clientId }) }, 30_000, signal);
  const text = await res.text();
  if (!res.ok) throw new ComfyVideoError('setup', `ComfyUI didn't take the video workflow: ${comfyError(text)}`);
  const id = (JSON.parse(text) as { prompt_id?: unknown }).prompt_id;
  if (typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id)) throw new ComfyVideoError('failed', 'ComfyUI took the workflow but gave no prompt id.');
  return id;
}

export interface ComfyFile {
  filename: string;
  subfolder: string;
  type: string;
}

export type ComfyHistory = { state: 'unknown' } | { state: 'pending' } | { state: 'done'; file: ComfyFile } | { state: 'error'; reason: string };

/** One look at /history/{id}: unknown (not there: still queued, or ComfyUI restarted), pending, done, error. */
export async function comfyHistory(d: ComfyHttpDeps, promptId: string, signal?: AbortSignal): Promise<ComfyHistory> {
  const all = await json<Record<string, { status?: { status_str?: string; completed?: boolean; messages?: [string, Record<string, unknown>][] }; outputs?: Record<string, Record<string, ComfyFile[] | unknown>> }>>(d, `/history/${encodeURIComponent(promptId)}`, undefined, signal);
  const h = all[promptId];
  if (!h) return { state: 'unknown' };
  if (h.status?.status_str === 'error') {
    const msg = h.status.messages?.find((m) => m[0] === 'execution_error')?.[1] as { exception_message?: string; node_type?: string } | undefined;
    return { state: 'error', reason: `${msg?.exception_message ?? 'the workflow failed'}${msg?.node_type ? ` (${msg.node_type})` : ''}`.slice(0, 300) };
  }
  for (const out of Object.values(h.outputs ?? {})) {
    for (const key of ['gifs', 'videos', 'video', 'images']) {
      const files = out[key];
      if (!Array.isArray(files)) continue;
      const f = (files as ComfyFile[]).find((x) => typeof x?.filename === 'string' && /\.(mp4|webm|mov)$/i.test(x.filename));
      if (f) return { state: 'done', file: { filename: f.filename, subfolder: f.subfolder ?? '', type: f.type ?? 'output' } };
    }
  }
  if (h.status?.completed || h.status?.status_str === 'success') return { state: 'error', reason: 'ComfyUI finished but the workflow saved no video: check it ends in Video Combine (mp4).' };
  return { state: 'pending' };
}

export async function comfyView(d: ComfyHttpDeps, f: ComfyFile, signal?: AbortSignal): Promise<Buffer> {
  const q = new URLSearchParams({ filename: f.filename, subfolder: f.subfolder, type: f.type });
  const res = await call(d, `/view?${q}`, {}, 120_000, signal);
  if (!res.ok) throw new ComfyVideoError('failed', `ComfyUI couldn't send the video (${res.status}).`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 100 || buf.length > 200 * 1024 * 1024) throw new ComfyVideoError('failed', 'The video from ComfyUI is empty or too big.');
  return buf;
}

/** Unloads the models after a batch so his PC is his again. Never fails the job. */
export async function comfyFree(d: ComfyHttpDeps): Promise<boolean> {
  try {
    const res = await call(d, '/free', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ unload_models: true, free_memory: true }) });
    return res.ok;
  } catch {
    return false;
  }
}
