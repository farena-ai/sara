// T212 D (docs/IMAGE_STUDIO.md): the Image studio's talk with ComfyUI on the GPU host, over its own HTTP API
// (the same calls as the Alive look and her look edits, src/alive-comfy.ts and src/look-comfy.ts):
//   GET  /object_info        which nodes and model files are installed (checks for missing ones)
//   POST /upload/image       a picture into ComfyUI's input folder (a reference, training pictures)
//   POST /prompt             a workflow (API format)
//   GET  /history/{id}       done? the files it saved
//   GET  /view?...           a saved picture
// Never called without a turn from the GPU queue (src/gpu-queue.ts): the address is the slot's host,
// so nothing here can reach the server's own CPU. Tests use a fake ComfyUI on 127.0.0.1.
import { comfyError, cleanBase, resolveModels } from '../alive-comfy.ts';
import { checkComfyWorkflow } from '../comfy-check.ts';
import type { ComfyWorkflow } from '../image-engines.ts';
import { netFetch } from '../net-guard.ts';
import { ToolError } from '../tools/types.ts';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface ComfyHost {
  /** The GPU host's ComfyUI address (the queue slot's `host`). */
  base: string;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  pollMs?: number;
}

export interface ComfyFile {
  filename: string;
  subfolder: string;
  type: string;
}

async function call(h: ComfyHost, path: string, init: RequestInit = {}, ms = 30_000, signal?: AbortSignal): Promise<Response> {
  const base = cleanBase(h.base);
  try {
    return await (h.fetch ?? netFetch)(`${base}${path}`, { ...init, signal: AbortSignal.any([AbortSignal.timeout(ms), ...(signal ? [signal] : [])]) });
  } catch (err) {
    if (signal?.aborted) throw new ToolError('Stopped.');
    throw new ToolError(`The GPU host did not answer (${(err as Error).message.slice(0, 120)}). Is that computer on, with ComfyUI running?`);
  }
}

async function json<T>(h: ComfyHost, path: string, init?: RequestInit, signal?: AbortSignal): Promise<T> {
  const res = await call(h, path, init, 30_000, signal);
  const text = await res.text();
  if (!res.ok) throw new ToolError(`ComfyUI said ${res.status}: ${comfyError(text)}`);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ToolError('ComfyUI sent something that is not JSON.');
  }
}

/** Every node ComfyUI has, with its inputs (the lists of installed model files are in there). */
export async function objectInfo(h: ComfyHost, signal?: AbortSignal): Promise<Record<string, unknown>> {
  return json<Record<string, unknown>>(h, '/object_info', undefined, signal);
}

/** The listed options of one node input (a combo of file names), else []. */
export function optionsOf(info: Record<string, unknown>, cls: string, input: string): string[] {
  const node = info[cls] as { input?: { required?: Record<string, unknown>; optional?: Record<string, unknown> } } | undefined;
  const spec = (node?.input?.required?.[input] ?? node?.input?.optional?.[input]) as unknown[] | undefined;
  if (!Array.isArray(spec)) return [];
  if (Array.isArray(spec[0])) return (spec[0] as unknown[]).map(String);
  const o = (spec[1] as { options?: unknown[] } | undefined)?.options;
  return spec[0] === 'COMBO' && Array.isArray(o) ? o.map(String) : [];
}

export interface WorkflowCheck {
  ok: boolean;
  /** Node classes ComfyUI does not have (install with ComfyUI Manager). */
  missingNodes: string[];
  /** Model files it names that ComfyUI does not list. */
  missingModels: string[];
  /** Everything else that would stop it (plain words, at most 12). */
  problems: string[];
  /** The workflow with model names as ComfyUI lists them (another folder, same file). */
  workflow: ComfyWorkflow;
}

/**
 * Checks a workflow against /object_info without queueing it: missing nodes, missing models, and the
 * inputs ComfyUI would refuse. `skip` names inputs to leave unchecked (a picture uploaded just before).
 */
export function checkWorkflow(info: Record<string, unknown>, wf: ComfyWorkflow): WorkflowCheck {
  const r = resolveModels(info, wf);
  const missingNodes = [...new Set(Object.values(wf).map((n) => String(n?.class_type)).filter((c) => !(c in info)))];
  const missingModels = [...new Set(r.missing.map((m) => m.file))];
  const said = new Set([...missingModels.map((m) => `"${m}"`)]);
  const problems = checkComfyWorkflow(info, r.workflow)
    .filter((p) => !/is not installed$/.test(p))
    .filter((p) => ![...said].some((m) => p.includes(m)))
    .slice(0, 12);
  return { ok: !missingNodes.length && !missingModels.length && !problems.length, missingNodes, missingModels, problems, workflow: r.workflow };
}

/** The check in one plain sentence (chat and the page's fallback). */
export function checkText(c: Pick<WorkflowCheck, 'ok' | 'missingNodes' | 'missingModels' | 'problems'>): string {
  if (c.ok) return 'Everything this workflow needs is on the GPU host.';
  const parts: string[] = [];
  if (c.missingNodes.length) parts.push(`missing nodes: ${c.missingNodes.join(', ')} (install them with ComfyUI Manager)`);
  if (c.missingModels.length) parts.push(`missing models: ${c.missingModels.join(', ')} (put them in ComfyUI's models folders)`);
  if (c.problems.length) parts.push(c.problems.join('; '));
  return `ComfyUI on the GPU host is not ready for it: ${parts.join('. ')}.`;
}

/** Uploads a picture into ComfyUI's input folder (subfolder given); returns the name for LoadImage. */
export async function uploadPicture(h: ComfyHost, bytes: Buffer, name: string, subfolder: string, signal?: AbortSignal): Promise<string> {
  const form = new FormData();
  const type = bytes[0] === 0x89 ? 'image/png' : bytes[0] === 0x52 ? 'image/webp' : 'image/jpeg';
  form.append('image', new Blob([new Uint8Array(bytes)], { type }), name);
  form.append('type', 'input');
  form.append('subfolder', subfolder);
  form.append('overwrite', 'true');
  const j = await json<{ name?: string; subfolder?: string }>(h, '/upload/image', { method: 'POST', body: form }, signal);
  if (!j.name) throw new ToolError('ComfyUI took the picture but said no name.');
  return j.subfolder ? `${j.subfolder}/${j.name}` : j.name;
}

/** Queues a workflow; returns its prompt id. */
export async function queuePrompt(h: ComfyHost, wf: ComfyWorkflow, signal?: AbortSignal): Promise<string> {
  const res = await call(h, '/prompt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: wf, client_id: 'sara-studio' }) }, 30_000, signal);
  const text = await res.text();
  if (!res.ok) throw new ToolError(`ComfyUI didn't take the workflow: ${comfyError(text)}`);
  let id: unknown;
  try {
    id = (JSON.parse(text) as { prompt_id?: unknown }).prompt_id;
  } catch {
    /* checked below */
  }
  if (typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id)) throw new ToolError('ComfyUI took the workflow but gave no prompt id.');
  return id;
}

type HistoryEntry = { status?: { status_str?: string; completed?: boolean; messages?: [string, Record<string, unknown>][] }; outputs?: Record<string, Record<string, unknown>> };

export type RunState = { state: 'pending' } | { state: 'done'; files: ComfyFile[] } | { state: 'error'; reason: string };

/** One look at a /history answer: still going, done (every file it saved), or why it failed. */
export function readRun(all: Record<string, HistoryEntry>, id: string): RunState {
  const h = all[id];
  if (!h) return { state: 'pending' };
  if (h.status?.status_str === 'error') {
    const msg = h.status.messages?.find((m) => m[0] === 'execution_error')?.[1] as { exception_message?: string; node_type?: string } | undefined;
    return { state: 'error', reason: `${msg?.exception_message ?? 'the workflow failed'}${msg?.node_type ? ` (${msg.node_type})` : ''}`.slice(0, 300) };
  }
  const files: ComfyFile[] = [];
  for (const out of Object.values(h.outputs ?? {})) {
    for (const v of Object.values(out)) {
      if (!Array.isArray(v)) continue;
      for (const f of v as { filename?: unknown; subfolder?: unknown; type?: unknown }[]) {
        if (typeof f?.filename === 'string') files.push({ filename: f.filename, subfolder: String(f.subfolder ?? ''), type: String(f.type ?? 'output') });
      }
    }
  }
  if (h.status?.completed || h.status?.status_str === 'success') return { state: 'done', files };
  return { state: 'pending' };
}

/** Waits until the prompt is done (or failed, or stopped); `maxMs` is a backstop under the queue's own limit. */
export async function waitRun(h: ComfyHost, id: string, signal: AbortSignal, maxMs = 4 * 60 * 60_000): Promise<ComfyFile[]> {
  const sleep = h.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const poll = h.pollMs ?? 2_000;
  const end = Date.now() + maxMs;
  for (;;) {
    if (signal.aborted) throw new ToolError('Stopped.');
    const r = readRun(await json<Record<string, HistoryEntry>>(h, `/history/${encodeURIComponent(id)}`, undefined, signal), id);
    if (r.state === 'error') throw new ToolError(`ComfyUI couldn't finish: ${r.reason}`);
    if (r.state === 'done') return r.files;
    if (Date.now() > end) throw new ToolError('ComfyUI took too long; nothing was saved.');
    await sleep(poll);
  }
}

const PICTURE = /\.(png|jpe?g|webp)$/i;

/** The first picture a finished run saved (type output), fetched. */
export async function fetchPicture(h: ComfyHost, files: ComfyFile[], signal?: AbortSignal): Promise<Buffer> {
  const f = files.find((x) => PICTURE.test(x.filename) && x.type === 'output') ?? files.find((x) => PICTURE.test(x.filename));
  if (!f) throw new ToolError('ComfyUI finished but the workflow saved no picture: check it ends in Save Image.');
  const res = await call(h, `/view?${new URLSearchParams({ filename: f.filename, subfolder: f.subfolder, type: f.type })}`, {}, 60_000, signal);
  if (!res.ok) throw new ToolError(`ComfyUI couldn't send the picture (${res.status}).`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 8 || buf.length > 40 * 1024 * 1024) throw new ToolError('The picture from ComfyUI is empty or too big.');
  return buf;
}
