// T212 D (docs/IMAGE_STUDIO.md): the studio's built-in ComfyUI workflows, made in code (API format) so
// each picture can carry a style's LoRA, a character's LoRA or reference picture (IP-Adapter) and the
// brand kit's colours. Every workflow is checked against the GPU host's /object_info before it is queued
// (src/imaging/comfy.ts checkWorkflow), so a missing node or model is said in plain words, never run.
//
// Nodes used: core ComfyUI (CheckpointLoaderSimple, LoraLoader, CLIPTextEncode, EmptyLatentImage, KSampler,
// VAEDecode, VAEEncode, SaveImage, LoadImage), ComfyUI_IPAdapter_plus for references
// (IPAdapterUnifiedLoader, IPAdapter) and ComfyUI's own LoRA training nodes (LoadImageSetFromFolderNode,
// TrainLoraNode, SaveLoRANode) for "Train a style".
import type { ComfyWorkflow } from '../image-engines.ts';
import { optionsOf } from './comfy.ts';

export const NEGATIVE = 'blurry, low quality, distorted, deformed hands, watermark, text, signature';
export const SIZES = { square: [1024, 1024], portrait: [832, 1216], landscape: [1216, 832], wide: [1344, 768] } as const;
export type SizeName = keyof typeof SIZES;
export const SIZE_NAMES = Object.keys(SIZES) as SizeName[];

export interface LoraUse {
  name: string;
  strength: number;
}

export interface Txt2ImgParams {
  checkpoint: string;
  prompt: string;
  negative?: string;
  width: number;
  height: number;
  seed: number;
  steps?: number;
  cfg?: number;
  loras?: LoraUse[];
  /** A reference picture (already uploaded) the result should follow: same face and outfit. */
  reference?: { image: string; weight: number; preset: string };
  /** How many pictures in one go (1-4). */
  batch?: number;
  prefix: string;
}

/** A plain text-to-image workflow, with LoRAs chained in and an optional IP-Adapter reference. */
export function txt2img(p: Txt2ImgParams): ComfyWorkflow {
  const wf: ComfyWorkflow = { '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: p.checkpoint }, _meta: { title: 'SARA_MODEL' } } };
  let model: unknown = ['1', 0];
  let clip: unknown = ['1', 1];
  let n = 20;
  for (const l of (p.loras ?? []).slice(0, 4)) {
    const id = String(n++);
    wf[id] = { class_type: 'LoraLoader', inputs: { model, clip, lora_name: l.name, strength_model: clampStrength(l.strength), strength_clip: clampStrength(l.strength) } };
    model = [id, 0];
    clip = [id, 1];
  }
  if (p.reference) {
    wf['30'] = { class_type: 'LoadImage', inputs: { image: p.reference.image }, _meta: { title: 'SARA_REFERENCE' } };
    wf['31'] = { class_type: 'IPAdapterUnifiedLoader', inputs: { model, preset: p.reference.preset } };
    wf['32'] = { class_type: 'IPAdapter', inputs: { model: ['31', 0], ipadapter: ['31', 1], image: ['30', 0], weight: Math.min(1.5, Math.max(0.1, p.reference.weight)), start_at: 0, end_at: 1, weight_type: 'standard' } };
    model = ['32', 0];
  }
  wf['3'] = { class_type: 'CLIPTextEncode', inputs: { clip, text: p.prompt }, _meta: { title: 'SARA_PROMPT' } };
  wf['4'] = { class_type: 'CLIPTextEncode', inputs: { clip, text: p.negative || NEGATIVE }, _meta: { title: 'SARA_NEG' } };
  wf['5'] = { class_type: 'EmptyLatentImage', inputs: { width: p.width, height: p.height, batch_size: Math.min(4, Math.max(1, p.batch ?? 1)) } };
  wf['6'] = { class_type: 'KSampler', inputs: { model, positive: ['3', 0], negative: ['4', 0], latent_image: ['5', 0], seed: p.seed, steps: p.steps ?? 28, cfg: p.cfg ?? 6, sampler_name: 'dpmpp_2m', scheduler: 'karras', denoise: 1 } };
  wf['7'] = { class_type: 'VAEDecode', inputs: { samples: ['6', 0], vae: ['1', 2] } };
  wf['9'] = { class_type: 'SaveImage', inputs: { images: ['7', 0], filename_prefix: p.prefix }, _meta: { title: 'SARA_OUT' } };
  return wf;
}

const clampStrength = (v: number) => Math.round(Math.min(2, Math.max(-2, Number.isFinite(v) ? v : 0.8)) * 100) / 100;

/** The picture model to draw with: the one asked for when ComfyUI lists it, else the first tame one listed. */
export function pickCheckpoint(info: Record<string, unknown>, wanted?: string): string | undefined {
  const all = optionsOf(info, 'CheckpointLoaderSimple', 'ckpt_name').filter((x) => !/ltx|wan2|hunyuan|svd|video/i.test(x));
  if (wanted && all.includes(wanted)) return wanted;
  const tame = all.filter((x) => !/nsfw|uncensor|porn|hentai|lewd|xxx|nude/i.test(x));
  return (tame.length ? tame : all)[0];
}

/** The IP-Adapter preset for a character: a face preset when there is one, else the strongest general one. */
export function pickPreset(info: Record<string, unknown>): string | undefined {
  const all = optionsOf(info, 'IPAdapterUnifiedLoader', 'preset');
  return all.find((x) => /plus face/i.test(x)) ?? all.find((x) => /^plus/i.test(x)) ?? all[0];
}

/** The words a character sheet is drawn from: the same person from the front, side and back, plus faces. */
export function sheetPrompt(c: { name: string; description: string; outfit: string }): string {
  return [
    'character reference sheet, turnaround, the same character shown from the front, three-quarter view, side view and back view, full body, plus three close-up face expressions (neutral, smiling, surprised)',
    `${c.name}: ${c.description}`.trim(),
    c.outfit ? `wearing ${c.outfit}` : '',
    'plain light grey background, even studio lighting, consistent proportions, clean lines',
  ].filter(Boolean).join(', ');
}

// ------------------------------------------------------------------ training

export const TRAIN_TITLES = ['SARA_TRAIN_IMAGES', 'SARA_TRAIN_CAPTION', 'SARA_TRAIN', 'SARA_TRAIN_SAVE'] as const;

export interface TrainParams {
  checkpoint: string;
  /** The input subfolder holding the training pictures (uploaded just before). */
  folder: string;
  /** The words the style is called up with ("in the style of xyz"). */
  trigger: string;
  steps: number;
  rank: number;
  learningRate: number;
  seed: number;
  /** Where the LoRA file is saved (under ComfyUI's output folder). */
  prefix: string;
}

/** ComfyUI's own LoRA training (nodes_train): pictures → latents → TrainLoraNode → SaveLoRANode. */
export function trainWorkflow(p: TrainParams): ComfyWorkflow {
  return {
    '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: p.checkpoint } },
    '2': { class_type: 'LoadImageSetFromFolderNode', inputs: { folder: p.folder, resize_method: 'Crop' }, _meta: { title: 'SARA_TRAIN_IMAGES' } },
    '3': { class_type: 'VAEEncode', inputs: { pixels: ['2', 0], vae: ['1', 2] } },
    '4': { class_type: 'CLIPTextEncode', inputs: { clip: ['1', 1], text: p.trigger }, _meta: { title: 'SARA_TRAIN_CAPTION' } },
    '5': {
      class_type: 'TrainLoraNode',
      inputs: { model: ['1', 0], latents: ['3', 0], positive: ['4', 0], batch_size: 1, grad_accumulation_steps: 1, steps: p.steps, learning_rate: p.learningRate, rank: p.rank, optimizer: 'AdamW', loss_function: 'MSE', seed: p.seed, training_dtype: 'bf16', lora_dtype: 'bf16', algorithm: 'LoRA', gradient_checkpointing: true, existing_lora: '[None]' },
      _meta: { title: 'SARA_TRAIN' },
    },
    '6': { class_type: 'SaveLoRANode', inputs: { lora: ['5', 1], prefix: p.prefix, steps: ['5', 3] }, _meta: { title: 'SARA_TRAIN_SAVE' } },
  };
}

/** The owner's own training workflow (from the library) filled by node titles, like the built-in one. */
export function fillTrainWorkflow(own: ComfyWorkflow, p: TrainParams): ComfyWorkflow {
  const wf = structuredClone(own);
  const by = (t: string) => Object.values(wf).filter((n) => n?._meta?.title === t);
  const missing = TRAIN_TITLES.filter((t) => !by(t).length);
  if (missing.length) throw new Error(`The training workflow has no node titled ${missing.join(', ')}.`);
  const set = (t: string, k: string, v: unknown) => {
    for (const n of by(t)) if (n.inputs && k in n.inputs && !Array.isArray(n.inputs[k])) n.inputs[k] = v;
  };
  set('SARA_TRAIN_IMAGES', 'folder', p.folder);
  set('SARA_TRAIN_CAPTION', 'text', p.trigger);
  for (const [k, v] of Object.entries({ steps: p.steps, rank: p.rank, learning_rate: p.learningRate, seed: p.seed })) set('SARA_TRAIN', k, v);
  set('SARA_TRAIN_SAVE', 'prefix', p.prefix);
  return wf;
}
