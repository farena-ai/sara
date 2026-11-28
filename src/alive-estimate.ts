// 3.52 "Alive look": what bringing her to life costs and takes, before anything runs. Pure (no I/O).
// Prices are dated: they are what docs.x.ai said on ALIVE_PRICES_DATE. The owner's own price for the
// tool `her-video` (Settings → Usage and costs, src/spend.ts `prices`, dollars per clip) wins.
import { CLIP_SECONDS, type ClipId } from './alive-clips.ts';

export const ALIVE_PRICES_DATE = '2026-11-28';

export type AliveEngine = 'comfyui' | 'xai-lite' | 'xai-1.5';
export type VideoResolution = '480p' | '720p' | '1080p';

export const XAI_VIDEO_MODEL: Record<Exclude<AliveEngine, 'comfyui'>, string> = { 'xai-lite': 'grok-imagine-video-1.5-lite', 'xai-1.5': 'grok-imagine-video-1.5' };

/** Dollars per output second (docs.x.ai model pages, read 2026-11-28). */
export const XAI_VIDEO_PER_SECOND: Record<string, Partial<Record<VideoResolution, number>>> = {
  'grok-imagine-video-1.5-lite': { '480p': 0.02, '720p': 0.03, '1080p': 0.14 },
  'grok-imagine-video-1.5': { '480p': 0.08, '720p': 0.14, '1080p': 0.25 },
  'grok-imagine-video': { '480p': 0.05, '720p': 0.07 },
};
/** Per input picture (the 1.5 pages say ~$0.01; the classic page says $0.002: the higher one is used). */
export const XAI_INPUT_IMAGE_USD = 0.01;
/** Retries and re-rolls: the high end of an estimate. */
export const RETRY_FACTOR = 1.3;
/** ComfyUI on the owner's PC: minutes per clip warm (unbenchmarked: design §1 estimate), plus a cold model load. */
export const COMFY_MINUTES_PER_CLIP: [number, number] = [1, 3];
export const COMFY_COLD_MINUTES: [number, number] = [1, 2];
export const XAI_MINUTES_PER_CLIP: [number, number] = [1, 3];

/** One clip's built-in price on xAI: seconds × per-second price + two input pictures (first and last frame). */
export function xaiClipUsd(model: string, seconds: number, resolution: VideoResolution = '720p', images = 2): number {
  const per = XAI_VIDEO_PER_SECOND[model]?.[resolution];
  if (per === undefined) throw new Error(`No price for ${model} at ${resolution}.`);
  return round(per * seconds + XAI_INPUT_IMAGE_USD * images);
}

export interface AlivePlan {
  clips: ClipId[];
  /** Pictures still to make first (mood portraits, blink and mouth frames: Grok Imagine edits, priced elsewhere). */
  frames?: number;
}

export interface AliveEstimate {
  engine: AliveEngine;
  clips: number;
  seconds: number;
  usd: number;
  /** With retries (×1.3). */
  usdHigh: number;
  /** Minutes, low and high. */
  minutes: [number, number];
  /** 'owner' when the owner's own per-clip price was used. */
  source: 'built-in' | 'owner' | 'free';
  pricesDate: string;
  resolution: VideoResolution;
}

export interface AlivePrices {
  /** The owner's own dollars per clip for her-video (src/spend.ts prices['her-video']). */
  herVideo?: number;
  resolution?: VideoResolution;
}

export function estimateAlive(plan: AlivePlan, engine: AliveEngine, prices: AlivePrices = {}): AliveEstimate {
  const resolution = prices.resolution ?? '720p';
  const n = plan.clips.length;
  const seconds = plan.clips.reduce((s, id) => s + CLIP_SECONDS[id], 0);
  if (engine === 'comfyui') {
    const cold = n ? COMFY_COLD_MINUTES : [0, 0];
    return { engine, clips: n, seconds, usd: 0, usdHigh: 0, minutes: [n * COMFY_MINUTES_PER_CLIP[0] + cold[0], n * COMFY_MINUTES_PER_CLIP[1] + cold[1]], source: 'free', pricesDate: ALIVE_PRICES_DATE, resolution };
  }
  const own = prices.herVideo;
  const usd = own !== undefined && Number.isFinite(own) && own >= 0 ? round(own * n) : round(plan.clips.reduce((s, id) => s + xaiClipUsd(XAI_VIDEO_MODEL[engine], CLIP_SECONDS[id], resolution), 0));
  // The job makes one clip at a time (resumable, never paid twice).
  return { engine, clips: n, seconds, usd, usdHigh: round(usd * RETRY_FACTOR), minutes: [n * XAI_MINUTES_PER_CLIP[0], n * XAI_MINUTES_PER_CLIP[1]], source: own !== undefined ? 'owner' : 'built-in', pricesDate: ALIVE_PRICES_DATE, resolution };
}

const round = (n: number) => Math.round(n * 10_000) / 10_000;
