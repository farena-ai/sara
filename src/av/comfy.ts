// T212 E (docs/AUDIO_VIDEO.md): ComfyUI's own HTTP API on the GPU host, for sound (music, stems, a
// cloned voice). Only ever called inside a GPU queue turn (src/gpu-queue.ts), at the address the queue
// hands out (slot.host): never a second address lookup, never the server's own processor.
//   GET  /object_info              which nodes and model files the host has
//   POST /upload/image             a sound file into ComfyUI's input folder (LoadAudio reads it)
//   POST /prompt                   the workflow
//   GET  /history/{id}             done? the saved files (SaveAudio lists them under "audio")
//   GET  /view?filename&subfolder&type  a file
// ASSUMED (from ComfyUI's server.py and comfy_extras/nodes_audio.py and nodes_ace.py, not a live run):
// SaveAudio writes FLAC and lists it under outputs[node].audio; LoadAudio takes a file in input/.
import { en, enf } from '../i18n.ts';
import type { ComfyWorkflow } from '../image-engines.ts';
import { comfyError } from '../alive-comfy.ts';
import { netFetch } from '../net-guard.ts';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
export interface ComfyIO {
  base: string;
  fetch?: FetchLike;
}

export class ComfyAvError extends Error {
  readonly code: 'unreachable' | 'setup' | 'failed';
  constructor(code: ComfyAvError['code'], message: string) {
    super(message);
    this.name = 'ComfyAvError';
    this.code = code;
  }
}

async function call(d: ComfyIO, path: string, init: RequestInit = {}, ms = 30_000, signal?: AbortSignal): Promise<Response> {
  try {
    return await (d.fetch ?? netFetch)(`${d.base.replace(/\/+$/, '')}${path}`, { ...init, signal: AbortSignal.any([AbortSignal.timeout(ms), ...(signal ? [signal] : [])]) });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ComfyAvError('unreachable', en("The GPU host didn't answer: is that computer on, with ComfyUI running?"));
  }
}

async function json<T>(d: ComfyIO, path: string, init?: RequestInit, signal?: AbortSignal): Promise<T> {
  const res = await call(d, path, init, 30_000, signal);
  const text = await res.text();
  if (!res.ok) throw new ComfyAvError(res.status >= 500 ? 'failed' : 'setup', enf('ComfyUI said {status}: {why}', { status: res.status, why: comfyError(text) }));
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ComfyAvError('failed', en('ComfyUI sent something that is not JSON.'));
  }
}

export type ObjectInfo = Record<string, { input?: { required?: Record<string, unknown[]>; optional?: Record<string, unknown[]> }; output?: string[]; output_name?: string[] }>;

export const objectInfo = (d: ComfyIO, signal?: AbortSignal): Promise<ObjectInfo> => json<ObjectInfo>(d, '/object_info', undefined, signal);

/** Puts a file into ComfyUI's input folder; returns the name LoadAudio (or LoadImage) takes. */
export async function uploadInput(d: ComfyIO, bytes: Buffer, name: string, type: string, signal?: AbortSignal): Promise<string> {
  const form = new FormData();
  form.append('image', new Blob([new Uint8Array(bytes)], { type }), name);
  form.append('type', 'input');
  form.append('subfolder', 'sara-av');
  form.append('overwrite', 'true');
  const j = await json<{ name?: string; subfolder?: string }>(d, '/upload/image', { method: 'POST', body: form }, signal);
  if (!j.name) throw new ComfyAvError('failed', en('ComfyUI took the file but said no name.'));
  return j.subfolder ? `${j.subfolder}/${j.name}` : j.name;
}

export async function queuePrompt(d: ComfyIO, wf: ComfyWorkflow, signal?: AbortSignal): Promise<string> {
  const res = await call(d, '/prompt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: wf, client_id: 'sara-av' }) }, 30_000, signal);
  const text = await res.text();
  if (!res.ok) throw new ComfyAvError('setup', enf("ComfyUI didn't take the workflow: {why}", { why: comfyError(text) }));
  const id = (JSON.parse(text) as { prompt_id?: unknown }).prompt_id;
  if (typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id)) throw new ComfyAvError('failed', en('ComfyUI took the workflow but gave no prompt id.'));
  return id;
}

export interface ComfyOut {
  filename: string;
  subfolder: string;
  type: string;
  /** The node that saved it (stems: one SaveAudio per part). */
  node: string;
}
export type OutState = { state: 'pending' } | { state: 'done'; files: ComfyOut[] } | { state: 'error'; reason: string };

const SOUND = /\.(flac|wav|mp3|ogg|opus|m4a)$/i;

/** One look at /history/{id}: the sound files it saved (in node order), still going, or why it failed. */
export async function soundOutputs(d: ComfyIO, promptId: string, signal?: AbortSignal): Promise<OutState> {
  const all = await json<Record<string, { status?: { status_str?: string; completed?: boolean; messages?: [string, Record<string, unknown>][] }; outputs?: Record<string, Record<string, unknown>> }>>(d, `/history/${encodeURIComponent(promptId)}`, undefined, signal);
  const h = all[promptId];
  if (!h) return { state: 'pending' };
  if (h.status?.status_str === 'error') {
    const m = h.status.messages?.find((x) => x[0] === 'execution_error')?.[1] as { exception_message?: string; node_type?: string } | undefined;
    return { state: 'error', reason: `${m?.exception_message ?? 'the workflow failed'}${m?.node_type ? ` (${m.node_type})` : ''}`.slice(0, 300) };
  }
  const files: ComfyOut[] = [];
  for (const [node, out] of Object.entries(h.outputs ?? {}).sort((a, b) => Number(a[0]) - Number(b[0]))) {
    for (const key of ['audio', 'audios']) {
      const list = out[key];
      if (!Array.isArray(list)) continue;
      for (const f of list as Partial<ComfyOut>[]) if (typeof f?.filename === 'string' && SOUND.test(f.filename)) files.push({ filename: f.filename, subfolder: f.subfolder ?? '', type: f.type ?? 'output', node });
    }
  }
  if (files.length) return { state: 'done', files };
  if (h.status?.completed || h.status?.status_str === 'success') return { state: 'error', reason: 'ComfyUI finished but saved no sound file.' };
  return { state: 'pending' };
}

export async function viewFile(d: ComfyIO, f: Pick<ComfyOut, 'filename' | 'subfolder' | 'type'>, signal?: AbortSignal): Promise<Buffer> {
  const q = new URLSearchParams({ filename: f.filename, subfolder: f.subfolder, type: f.type });
  const res = await call(d, `/view?${q}`, {}, 120_000, signal);
  if (!res.ok) throw new ComfyAvError('failed', enf("ComfyUI couldn't send the file ({status}).", { status: res.status }));
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 44 || buf.length > 200 * 1024 * 1024) throw new ComfyAvError('failed', en('The file from ComfyUI is empty or too big.'));
  return buf;
}

/** Waits for a prompt's sound files (polls every `everyMs`), until the signal stops it. */
export async function waitForSound(d: ComfyIO, promptId: string, o: { signal: AbortSignal; sleep?: (ms: number) => Promise<void>; everyMs?: number; maxPolls?: number }): Promise<ComfyOut[]> {
  const sleep = o.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  for (let i = 0; i < (o.maxPolls ?? 3600); i++) {
    if (o.signal.aborted) throw new ComfyAvError('failed', en('Stopped.'));
    const st = await soundOutputs(d, promptId, o.signal);
    if (st.state === 'done') return st.files;
    if (st.state === 'error') throw new ComfyAvError('failed', enf("ComfyUI couldn't finish: {why}", { why: st.reason }));
    await sleep(o.everyMs ?? 2000);
  }
  throw new ComfyAvError('failed', en('ComfyUI took too long; nothing was saved.'));
}

// ---------------------------------------------------------------- filling a node by its inputs

const PRIMITIVE = new Set(['INT', 'FLOAT', 'STRING', 'BOOLEAN']);

/** The value an input takes when nobody says: its default, the first choice of a list, or nothing (a link). */
export function inputDefault(spec: unknown[]): unknown {
  const [type, cfg] = spec as [unknown, { default?: unknown; options?: unknown[] } | undefined];
  if (Array.isArray(type)) return type[0];
  if (type === 'COMBO') return cfg?.options?.[0];
  if (typeof type === 'string' && PRIMITIVE.has(type)) return cfg?.default ?? (type === 'STRING' ? '' : type === 'BOOLEAN' ? false : 0);
  return undefined;
}
/** The choices of a list input (old list form or the COMBO form). */
export function inputChoices(spec: unknown[] | undefined): string[] | undefined {
  if (!spec) return undefined;
  if (Array.isArray(spec[0])) return (spec[0] as unknown[]).map(String);
  const o = (spec[1] as { options?: unknown[] } | undefined)?.options;
  return spec[0] === 'COMBO' && Array.isArray(o) ? o.map(String) : undefined;
}
const linkType = (spec: unknown[]): string | undefined => (typeof spec[0] === 'string' && !PRIMITIVE.has(spec[0]) && spec[0] !== 'COMBO' ? spec[0] : undefined);

export interface WireAsk {
  /** A value for an input of any node by its name (undefined: the default). */
  value: (cls: string, input: string, spec: unknown[]) => unknown;
  /** The node that gives a link type nobody else gives (LoadAudio for the reference voice). */
  source?: (type: string, cls: string, input: string) => { class_type: string; inputs: Record<string, unknown>; output?: number } | undefined;
}

/**
 * Builds a workflow around one node class from /object_info alone (for node packs whose layout we
 * can't know ahead: YuE, voice cloning, stem splitting): fills its inputs by name, and for each input
 * that needs another node, adds a loader that makes that type (its own inputs filled the same way,
 * two levels deep at most). Undefined when a needed input can't be filled.
 */
export function wireNode(info: ObjectInfo, cls: string, ask: WireAsk, wf: ComfyWorkflow = {}): { wf: ComfyWorkflow; id: string } | undefined {
  let next = Object.keys(wf).reduce((m, k) => Math.max(m, Number(k) || 0), 0) + 1;
  const add = (name: string, depth: number, from?: { cls: string; input: string }): string | undefined => {
    const node = info[name];
    if (!node) return undefined;
    const id = String(next++);
    const inputs: Record<string, unknown> = {};
    wf[id] = { class_type: name, inputs };
    for (const [input, spec] of Object.entries(node.input?.required ?? {})) {
      const asked = ask.value(name, input, spec);
      if (asked !== undefined) {
        inputs[input] = asked;
        continue;
      }
      const lt = linkType(spec);
      if (!lt) {
        inputs[input] = inputDefault(spec);
        continue;
      }
      const given = ask.source?.(lt, name, input);
      if (given) {
        const gid = String(next++);
        wf[gid] = { class_type: given.class_type, inputs: given.inputs };
        inputs[input] = [gid, given.output ?? 0];
        continue;
      }
      if (depth >= 2) return undefined;
      const maker = Object.entries(info)
        .filter(([c, n]) => c !== name && c !== from?.cls && (n.output ?? []).includes(lt) && !(n.input?.required && Object.values(n.input.required).some((s) => linkType(s))))
        .sort(([a], [b]) => Number(/load/i.test(b)) - Number(/load/i.test(a)))[0];
      if (!maker) return undefined;
      const mid = add(maker[0], depth + 1, { cls: name, input });
      if (!mid) return undefined;
      inputs[input] = [mid, (info[maker[0]].output ?? []).indexOf(lt)];
    }
    for (const [input, spec] of Object.entries(node.input?.optional ?? {})) {
      const asked = ask.value(name, input, spec);
      if (asked !== undefined && !linkType(spec)) inputs[input] = asked;
    }
    return id;
  };
  const id = add(cls, 0);
  return id ? { wf, id } : undefined;
}

/** Adds one SaveAudio per AUDIO output of node `id` (names each part by its output name). */
export function saveAudioOutputs(info: ObjectInfo, wf: ComfyWorkflow, id: string, prefix: string): string[] {
  const cls = String(wf[id]?.class_type);
  const outs = info[cls]?.output ?? [];
  const names = info[cls]?.output_name ?? [];
  const parts: string[] = [];
  let next = Object.keys(wf).reduce((m, k) => Math.max(m, Number(k) || 0), 0) + 1;
  outs.forEach((t, i) => {
    if (t !== 'AUDIO') return;
    const part = String(names[i] ?? `part${i + 1}`).toLowerCase().replace(/[^a-z0-9]+/g, '-') || `part${i + 1}`;
    wf[String(next++)] = { class_type: 'SaveAudio', inputs: { audio: [id, i], filename_prefix: `${prefix}-${part}` } };
    parts.push(part);
  });
  return parts;
}

/** The first node class whose name matches and that makes sound (an AUDIO output). */
export function findSoundNode(info: ObjectInfo, re: RegExp, need?: (cls: string) => boolean): string | undefined {
  return Object.keys(info)
    .filter((c) => re.test(c) && (info[c].output ?? []).includes('AUDIO') && (!need || need(c)))
    .sort()[0];
}

/** The names of an input list on one node (e.g. the checkpoints CheckpointLoaderSimple offers). */
export const choicesOf = (info: ObjectInfo, cls: string, input: string): string[] => inputChoices(info[cls]?.input?.required?.[input] ?? info[cls]?.input?.optional?.[input]) ?? [];
