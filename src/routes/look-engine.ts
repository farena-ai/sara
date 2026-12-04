// C15: the Look page's engine picker and the checks in front of every engine (src/routes/her.ts calls
// these). The adult and minors checks stay where they were (before any engine is called); here:
//   - which engine makes her look's edits (PUT /api/look/engine), owner only, never on the demo;
//   - an uploaded-photo look asks once before it goes to an engine other than Grok Imagine;
//   - a whole set on a paid engine (OpenAI) is confirmed with its price first;
//   - ComfyUI's pre-flight on request (GET /api/look/engine/check), in plain words.
import { comfyBaseUrl } from '../alive-comfy.ts';
import { HttpError } from '../http.ts';
import { comfyLookCheck } from '../look-comfy.ts';
import { gpuGate } from '../gpu-queue.ts';
import { LOOK_ENGINES, type LookEngineId, NO_OPENAI_KEY } from '../look-engines.ts';
import type { LookBuilder } from '../look.ts';
import { photoSettings } from '../photos.ts';
import type { SettingsStore } from '../settings.ts';

/** What the Look page shows about the engine (ids and numbers; the page has the words). */
export function lookEngineView(look: LookBuilder) {
  const per = look.editUsd();
  return {
    id: look.engineId(),
    ready: { grok: true, openai: false, comfyui: false, ...look.engineReady() },
    perPicture: per,
    wholeSet: Math.round(per * look.rebuildCount * 100) / 100,
    paid: look.paidEdits(),
    needsUploadOk: look.needsUploadOk(),
  };
}

/** Saves the engine picked for her look (Grok Imagine stays the default). */
export function setLookEngine(look: LookBuilder, settings: SettingsStore, raw: unknown): void {
  const id = raw as LookEngineId;
  if (!LOOK_ENGINES.includes(id)) throw new HttpError(400, 'Pick Grok Imagine, OpenAI images or ComfyUI on your PC.');
  if (id === 'openai' && look.engineReady().openai === false) throw new HttpError(400, NO_OPENAI_KEY);
  const cur = photoSettings(settings);
  settings.update({ photos: { ...cur, lookEngine: id } });
}

/** Is ComfyUI on his PC there, with the nodes and model the look workflow needs? T212: on a GPU host only. */
export async function checkLookComfy(settings: SettingsStore, fetch?: (url: string, init?: RequestInit) => Promise<Response>) {
  return comfyLookCheck({ base: () => comfyBaseUrl(settings.get()), ...(fetch ? { fetch } : {}), gpu: gpuGate(settings, fetch ? { fetch } : {}) });
}

/**
 * An uploaded-photo look asks once before it goes to an engine other than Grok Imagine. `consent: true`
 * in the body is the owner's OK (kept with the look); without it a 400 the page answers with a question.
 */
export function uploadOkGate(look: LookBuilder, body: Record<string, unknown>, now: Date): void {
  if (!look.needsUploadOk()) return;
  if (body.consent !== true) throw new HttpError(400, 'This look was made from an uploaded photo. Before it goes to {engine}, confirm the picture is AI-made, of you, or used with permission.', { params: { engine: engineName(look.engineId()) }, needsUploadOk: true });
  look.confirmUpload(now);
}

/** A whole set (or the missing pictures) on a paid engine is confirmed with its price first. */
export function costGate(look: LookBuilder, body: Record<string, unknown>, pictures: number): void {
  if (!look.paidEdits() || pictures <= 0 || body.confirm === true) return;
  const usd = look.editUsd() * pictures;
  throw new HttpError(400, 'This makes {n} pictures with {engine}, about {usd}. Confirm first.', { params: { n: String(pictures), engine: engineName(look.engineId()), usd: `$${usd.toFixed(2)}` }, needsCost: true });
}

function engineName(id: LookEngineId): string {
  return id === 'openai' ? 'OpenAI images' : id === 'comfyui' ? 'ComfyUI on your PC' : 'Grok Imagine';
}
