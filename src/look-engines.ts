// C15: her look on engines other than Grok Imagine. Outfits, expressions, blink/talk frames and one-part
// changes keep her face on the engine the owner picks on the Look page (Settings → Look):
//   grok     Grok Imagine (the default; src/look.ts talks to it itself, unchanged)
//   openai   OpenAI image edits (gpt-image, POST /v1/images/edits) with the OpenAI provider's API key.
//            Paid per picture: every edit is checked against the spend limits first (tool `her-look`,
//            $5 a month by default) and recorded on the ledger; nothing paid runs on its own.
//   comfyui  ComfyUI image to image on the owner's PC (src/look-comfy.ts): free and private.
// The words checks (adults only, adults-only outfits need Adult mode, the uploaded-photo confirmation)
// sit in front of every engine (src/look.ts and src/routes/her.ts), never inside one.
import { OPENAI_IMAGE_MODEL } from './image-engines.ts';
import { comfyLookEdit, type ComfyLookDeps, LookEngineError } from './look-comfy.ts';
import { errorText, isRefusal, REFUSED } from './look-refusals.ts';
import { netFetch } from './net-guard.ts';
import { policy } from './policy-profile.ts';
import type { Settings } from './settings.ts';
import { HER_LOOK_TOOL, spendCheck, spendSettings, spentNow } from './spend.ts';
import type { UsageStore } from './usage.ts';

export { LookEngineError } from './look-comfy.ts';

export type LookEngineId = 'grok' | 'openai' | 'comfyui';
export const LOOK_ENGINES: readonly LookEngineId[] = ['grok', 'openai', 'comfyui'];
export const LOOK_ENGINE_LABEL: Record<LookEngineId, string> = { grok: 'Grok Imagine', openai: 'OpenAI images', comfyui: 'ComfyUI on your PC' };
/** About what one OpenAI edit of her portrait costs (gpt-image-1, 1024 px, medium, her picture as input). The owner's own price for her-look wins. */
export const OPENAI_EDIT_USD = 0.06;

/** The engine picked for her look (Grok Imagine unless another is set). */
export function lookEngineOf(photos: { lookEngine?: unknown } | undefined): LookEngineId {
  const v = photos?.lookEngine;
  return LOOK_ENGINES.includes(v as LookEngineId) ? (v as LookEngineId) : 'grok';
}

export type LookChange = 'small' | 'large';
export interface LookEditOptions {
  /** Her locked face (face lock on). */
  face?: Buffer;
  /** small: expression, blink, mouth; large: clothes, place, one part. */
  change: LookChange;
  /** An adults-only look with Adult mode on (checked before this is called). */
  adult?: boolean;
  signal?: AbortSignal;
}

/** One engine that edits a picture and keeps her face. */
export interface LookEditEngine {
  id: Exclude<LookEngineId, 'grok'>;
  label: string;
  /** Dollars one picture costs (0: free on his PC). */
  usd: number;
  edit(from: Buffer, prompt: string, o: LookEditOptions): Promise<Buffer>;
  /** A new portrait from words (engines that can; ComfyUI image to image cannot). */
  make?(prompt: string): Promise<Buffer>;
}

/** The spend limits for her look's paid pictures: a plain stop message, or undefined to go ahead. */
export interface LookSpend {
  check(usd: number): string | undefined;
  record(usd: number): void;
}

// ------------------------------------------------------------------------------------------------
// refusals in plain words
// ------------------------------------------------------------------------------------------------

export { grokError, isRefusal, REFUSED } from './look-refusals.ts';

// ------------------------------------------------------------------------------------------------
// OpenAI image edits
// ------------------------------------------------------------------------------------------------

export const NO_OPENAI_KEY = 'Add an OpenAI API key (Settings → Models) to change her look with OpenAI. A ChatGPT sign-in can\'t make pictures.';
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface OpenAiLookDeps {
  key: () => string | undefined;
  model?: () => string | undefined;
  fetch?: FetchLike;
}

const mime = (b: Buffer) => (b[0] === 0x89 ? 'image/png' : b[0] === 0x52 ? 'image/webp' : 'image/jpeg');
const ext = (b: Buffer) => (b[0] === 0x89 ? 'png' : b[0] === 0x52 ? 'webp' : 'jpg');

async function openaiAnswer(res: Response): Promise<Buffer> {
  const text = await res.text();
  if (!res.ok) {
    if (isRefusal(res.status, text)) throw new LookEngineError('refused', REFUSED.openai);
    if (res.status === 401) throw new LookEngineError('no-key', "OpenAI didn't accept the API key: check it in Settings → Models.");
    throw new LookEngineError('failed', `OpenAI said ${res.status}: ${errorText(text).message.slice(0, 200)}`);
  }
  let b64: string | undefined;
  try {
    b64 = (JSON.parse(text) as { data?: { b64_json?: string }[] }).data?.[0]?.b64_json;
  } catch {
    /* below */
  }
  if (!b64) throw new LookEngineError('failed', 'OpenAI returned no image.');
  return Buffer.from(b64, 'base64');
}

/**
 * One OpenAI image edit: her picture (and her locked face as a second picture) and the change in words.
 * VERIFIED from OpenAI's API reference (not a live run): multipart POST /v1/images/edits with model,
 * prompt, image[] (several pictures allowed for gpt-image), size, quality, n; the answer's data[0].b64_json.
 * ASSUMED: input_fidelity=high (gpt-image-1, not the mini model) keeps the face closer.
 */
export async function openaiLookEdit(d: OpenAiLookDeps, from: Buffer, prompt: string, o: LookEditOptions): Promise<Buffer> {
  const key = d.key();
  if (!key) throw new LookEngineError('no-key', NO_OPENAI_KEY);
  const model = d.model?.() || OPENAI_IMAGE_MODEL;
  const form = new FormData();
  form.append('model', model);
  const words = o.face ? `${prompt} The person's face must be exactly the face in the second picture: the same person, same features. Keep the art style of the first picture exactly.` : prompt;
  form.append('prompt', words.slice(0, 4000));
  form.append('image[]', new Blob([new Uint8Array(from)], { type: mime(from) }), `portrait.${ext(from)}`);
  if (o.face) form.append('image[]', new Blob([new Uint8Array(o.face)], { type: mime(o.face) }), `face.${ext(o.face)}`);
  form.append('size', '1024x1024');
  form.append('quality', 'medium');
  form.append('n', '1');
  if (/^gpt-image-1(?!-mini)/.test(model)) form.append('input_fidelity', 'high');
  let res: Response;
  try {
    res = await (d.fetch ?? netFetch)('https://api.openai.com/v1/images/edits', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}` },
      body: form,
      signal: AbortSignal.any([AbortSignal.timeout(180_000), ...(o.signal ? [o.signal] : [])]),
    });
  } catch (err) {
    if (o.signal?.aborted) throw err;
    throw new LookEngineError('unreachable', "OpenAI didn't answer. Try again in a moment.");
  }
  return openaiAnswer(res);
}

/** A new portrait from words with OpenAI (her first picture when OpenAI is her look's engine). */
export async function openaiLookMake(d: OpenAiLookDeps, prompt: string): Promise<Buffer> {
  const key = d.key();
  if (!key) throw new LookEngineError('no-key', NO_OPENAI_KEY);
  const res = await (d.fetch ?? netFetch)('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: d.model?.() || OPENAI_IMAGE_MODEL, prompt: prompt.slice(0, 4000), size: '1024x1024', quality: 'medium', n: 1 }),
    signal: AbortSignal.timeout(180_000),
  });
  return openaiAnswer(res);
}

// ------------------------------------------------------------------------------------------------
// the engine picked
// ------------------------------------------------------------------------------------------------

export interface LookEngineDeps {
  choice: () => LookEngineId;
  openai: OpenAiLookDeps;
  comfy: ComfyLookDeps;
  /** Dollars one OpenAI edit costs (the owner's own price for her-look, else OPENAI_EDIT_USD). */
  openaiUsd?: () => number;
}

/** The engine her look's edits use now; undefined for Grok Imagine (src/look.ts talks to it itself). */
export function lookEditEngine(d: LookEngineDeps): LookEditEngine | undefined {
  const id = d.choice();
  if (id === 'openai') {
    return {
      id,
      label: LOOK_ENGINE_LABEL.openai,
      usd: d.openaiUsd?.() ?? OPENAI_EDIT_USD,
      edit: (from, prompt, o) => openaiLookEdit(d.openai, from, prompt, o),
      make: (prompt) => openaiLookMake(d.openai, prompt),
    };
  }
  if (id === 'comfyui') return { id, label: LOOK_ENGINE_LABEL.comfyui, usd: 0, edit: (from, prompt, o) => comfyLookEdit(d.comfy, from, prompt, o) };
  return undefined;
}

/** The price of one paid look picture: the owner's own price for her-look wins. */
export function lookEditPrice(s: Settings): number {
  const own = spendSettings(s).prices[HER_LOOK_TOOL];
  return own !== undefined ? own : OPENAI_EDIT_USD;
}

/** The spend limits for her look's paid pictures, on the usage ledger (tool `her-look`). */
export function lookSpend(app: { settings: { get(): Settings }; usage?: UsageStore; now?: () => Date }): LookSpend {
  return {
    check: (usd) => {
      const s = app.settings.get();
      const stop = spendCheck(spendSettings(s), spentNow(app.usage, app.now?.() ?? new Date(), s.timeZone, HER_LOOK_TOOL), { usd, source: 'built-in' }, HER_LOOK_TOOL, policy().get().pins.spendCap);
      if (!stop) return undefined;
      const msg = stop.message.replace(/\{(\w+)\}/g, (_, k: string) => stop.params[k] ?? '');
      return `${msg} Nothing was made or spent. Raise the limit in Settings → Usage and costs, or pick ComfyUI on your PC (free).`;
    },
    record: (usd) => void app.usage?.recordTool(HER_LOOK_TOOL, usd),
  };
}
