// 3.52 "Alive look": one short clip of her from Grok Imagine video (xAI). Asked for with her portrait as
// the first AND last frame so the clip loops seamlessly; the temporary video URL is downloaded at once and
// never reaches the browser.
//   POST https://api.x.ai/v1/videos/generations {model, prompt, image, last_frame, duration, resolution, generate_audio:false} → {request_id}
//   GET  https://api.x.ai/v1/videos/{request_id} → {status: pending|done|failed, video?: {url, duration, respect_moderation}}
// VERIFIED: nothing yet (no paid call was made while writing this). ASSUMED from docs.x.ai (read
// 2026-11-28): the field names above; `image` / `last_frame` as {url: <data URL>} like the image edits;
// `respect_moderation: false` on a filtered clip; lite accepting last_frame (if it refuses, the caller
// falls back to grok-imagine-video-1.5). scripts/alive-smoke.ts makes the one real check.
import { en } from './i18n.ts';
import { netFetch } from './net-guard.ts';

export const XAI_VIDEO_BASE = 'https://api.x.ai/v1';
export const XAI_LITE = 'grok-imagine-video-1.5-lite';
export const XAI_FULL = 'grok-imagine-video-1.5';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface XaiVideoDeps {
  key: () => Promise<string | undefined>;
  fetch?: FetchLike;
}

export type XaiErrorCode = 'no-key' | 'filtered' | 'failed' | 'http' | 'last-frame' | 'expired';

export class XaiVideoError extends Error {
  readonly code: XaiErrorCode;
  readonly status?: number;
  constructor(code: XaiErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'XaiVideoError';
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

/** What Sara says when Grok's filter stopped a clip (no silent retry). */
export const FILTERED_MESSAGE = en("Grok's filter stopped this video");
export const NO_KEY_MESSAGE = en('Add an xAI key (Settings → Pictures from her) or sign in to Grok to make her videos with Grok Imagine.');

const mimeOf = (b: Buffer) => (b[0] === 0x89 ? 'image/png' : b[0] === 0x52 ? 'image/webp' : 'image/jpeg');
export const dataUrl = (b: Buffer): string => `data:${mimeOf(b)};base64,${b.toString('base64')}`;

export interface XaiClipAsk {
  model: string;
  prompt: string;
  first: Buffer;
  /** The last frame (her portrait again, for a seamless loop). */
  last?: Buffer;
  seconds: number;
  resolution?: '480p' | '720p' | '1080p';
}

/** The request body, exactly as sent (the smoke script prints it with --dry-run). */
export function xaiVideoBody(a: XaiClipAsk): Record<string, unknown> {
  return {
    model: a.model,
    prompt: a.prompt.slice(0, 2000),
    image: { url: dataUrl(a.first) },
    ...(a.last ? { last_frame: { url: dataUrl(a.last) } } : {}),
    duration: Math.max(1, Math.min(15, Math.round(a.seconds))),
    resolution: a.resolution ?? '720p',
    generate_audio: false,
  };
}

async function errorText(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const j = JSON.parse(text) as { error?: string | { message?: string }; message?: string; code?: string };
    return (typeof j.error === 'string' ? j.error : (j.error?.message ?? j.message ?? text)).slice(0, 300);
  } catch {
    return text.slice(0, 300);
  }
}

async function auth(d: XaiVideoDeps): Promise<string> {
  const key = await d.key();
  if (!key) throw new XaiVideoError('no-key', NO_KEY_MESSAGE);
  return key;
}

/** Asks for one clip; returns xAI's request id (persist it before anything else). */
export async function xaiCreate(d: XaiVideoDeps, a: XaiClipAsk, signal?: AbortSignal): Promise<string> {
  const key = await auth(d);
  const res = await (d.fetch ?? netFetch)(`${XAI_VIDEO_BASE}/videos/generations`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify(xaiVideoBody(a)),
    signal: AbortSignal.any([AbortSignal.timeout(120_000), ...(signal ? [signal] : [])]),
  });
  if (!res.ok) {
    const msg = await errorText(res);
    // Lite may not take a last frame: the caller tries grok-imagine-video-1.5 (no silent retry of anything else).
    if (a.last && (res.status === 400 || res.status === 422) && /last[_ ]?frame/i.test(msg)) throw new XaiVideoError('last-frame', msg, res.status);
    if (/moderat|safety|filter/i.test(msg) && res.status === 400) throw new XaiVideoError('filtered', FILTERED_MESSAGE, res.status);
    throw new XaiVideoError('http', `Grok Imagine said ${res.status}: ${msg}`, res.status);
  }
  const j = (await res.json().catch(() => ({}))) as { request_id?: unknown; id?: unknown };
  const id = typeof j.request_id === 'string' ? j.request_id : typeof j.id === 'string' ? j.id : '';
  if (!/^[\w-]{4,200}$/.test(id)) throw new XaiVideoError('http', 'Grok Imagine took the request but returned no request id.');
  return id;
}

export type XaiPoll = { state: 'pending' } | { state: 'done'; url: string; duration?: number } | { state: 'failed'; reason: string; code: XaiErrorCode };

/** One look at a request (pending / done / failed / filtered). */
export async function xaiPoll(d: XaiVideoDeps, requestId: string, signal?: AbortSignal): Promise<XaiPoll> {
  if (!/^[\w-]{4,200}$/.test(requestId)) throw new XaiVideoError('http', 'Bad request id.');
  const key = await auth(d);
  const res = await (d.fetch ?? netFetch)(`${XAI_VIDEO_BASE}/videos/${encodeURIComponent(requestId)}`, {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.any([AbortSignal.timeout(60_000), ...(signal ? [signal] : [])]),
  });
  if (res.status === 404) return { state: 'failed', reason: 'Grok Imagine no longer knows this video.', code: 'expired' };
  if (!res.ok) throw new XaiVideoError('http', `Grok Imagine said ${res.status}: ${await errorText(res)}`, res.status);
  const j = (await res.json().catch(() => ({}))) as { status?: string; video?: { url?: string; duration?: number; respect_moderation?: boolean }; error?: unknown };
  const status = String(j.status ?? '').toLowerCase();
  if (status === 'done' || status === 'completed' || status === 'succeeded') {
    if (j.video?.respect_moderation === false) return { state: 'failed', reason: FILTERED_MESSAGE, code: 'filtered' };
    const url = j.video?.url;
    if (typeof url !== 'string' || !/^https:\/\//.test(url)) return { state: 'failed', reason: 'Grok Imagine finished but sent no video.', code: 'failed' };
    return { state: 'done', url, ...(typeof j.video?.duration === 'number' ? { duration: j.video.duration } : {}) };
  }
  if (status === 'failed' || status === 'error' || status === 'expired') {
    const why = typeof j.error === 'string' ? j.error : (j.error as { message?: string } | undefined)?.message;
    if (why && /moderat|safety|filter/i.test(why)) return { state: 'failed', reason: FILTERED_MESSAGE, code: 'filtered' };
    return { state: 'failed', reason: `Grok Imagine couldn't make it${why ? `: ${String(why).slice(0, 200)}` : '.'}`, code: status === 'expired' ? 'expired' : 'failed' };
  }
  return { state: 'pending' };
}

/** Downloads the finished clip at once (the URL is temporary). At most 80 MB. */
export async function xaiDownload(d: XaiVideoDeps, url: string, signal?: AbortSignal): Promise<Buffer> {
  const res = await (d.fetch ?? netFetch)(url, { signal: AbortSignal.any([AbortSignal.timeout(180_000), ...(signal ? [signal] : [])]) });
  if (!res.ok) throw new XaiVideoError('http', `Downloading the video failed (${res.status}).`, res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 100 || buf.length > 80 * 1024 * 1024) throw new XaiVideoError('failed', 'The video Grok Imagine sent is empty or too big.');
  return buf;
}
