// T207 items 21 and 22 (docs/CREATING.md): "Make another like this" and overnight batches re-run a thing
// she made through the engine that made it. Never a new engine of its own:
//   picture  her picture engine (Settings → Pictures from her: Grok Imagine, OpenAI images, ComfyUI or
//            an image tool), through take_photo's own path (src/photos.ts makePhoto) and its checks
//   media    the media studio (src/media-studio.ts): the same edit of the same start picture, or the
//            same clip, with a new seed (inpaint needs a hand-drawn mask, so it can't be redone)
//   document she writes another one like it in the chat (an ordinary chat request)
// Pictures and clips spend money or GPU time, so the routes and her tools put them behind the
// owner's OK (the approval card); this module only plans and runs.
import type { AppContext } from '../chat.ts';
import { en } from '../i18n.ts';
import { type Creation, type CreationState, creationsFor } from './creations.ts';

/** What one new picture costs on her picture engine, and what that engine is. */
export interface PictureEngineInfo {
  engine: string;
  label: string;
  model: string;
  /** Dollars per picture when it is paid per picture (0: free, or covered by a plan). */
  usd: number;
  /** Runs on the owner's own GPU (ComfyUI): limited by minutes, not money. */
  gpu: boolean;
  ready: boolean;
}

export interface PictureMaker {
  info(): PictureEngineInfo;
  /** Why this prompt can't be made (her picture rules), or undefined. */
  problem(prompt: string): string | undefined;
  make(prompt: string, o: { signal?: AbortSignal }): Promise<{ bytes: Buffer; seed?: string }>;
}

/** The makers of one companion's space (set in src/main.ts; tests set fakes). */
export interface Makers {
  picture?: PictureMaker;
}

const MAKERS = new WeakMap<object, Makers>();
export function setMakers(app: object, m: Makers): void {
  MAKERS.set(app, m);
}
export function makersOf(app: object): Makers {
  return MAKERS.get(app) ?? {};
}

export class AgainError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'AgainError';
    this.status = status;
  }
}

export interface AgainPlan {
  way: 'picture' | 'media' | 'document';
  /** The approval card's line. */
  summary: string;
  engine: string;
  usd: number;
  gpu: boolean;
}

const MEDIA_REDO = new Set(['outpaint', 'upscale', 'background', 'restyle', 't2v', 'i2v']);

/** How "Make another like this" would make it again (throws AgainError when it can't). */
export function againPlan(app: AppContext, c: Creation): AgainPlan {
  const short = c.prompt.replace(/\s+/g, ' ').trim().slice(0, 120) || c.title.slice(0, 120);
  if (c.kind === 'document') return { way: 'document', summary: `Write another document like “${c.title || short}”`, engine: 'documents', usd: 0, gpu: false };
  if (c.source === 'media') {
    const op = String(c.params.op ?? c.model);
    if (!app.media) throw new AgainError(409, en('The picture studio isn’t available here.'));
    if (!MEDIA_REDO.has(op)) throw new AgainError(409, en('This one was painted by hand, so it can’t be made again on its own. Open it in the Library to edit it.'));
    if (op !== 't2v' && !Number(c.params.sourceId)) throw new AgainError(409, en('The picture it started from isn’t known, so it can’t be made again.'));
    return { way: 'media', summary: `Make another like this in ComfyUI: ${short || op}`, engine: 'comfyui', usd: 0, gpu: true };
  }
  if (c.kind !== 'picture') throw new AgainError(409, en('Only pictures, clips and documents can be made again.'));
  const maker = makersOf(app).picture;
  const info = maker?.info();
  if (!maker || !info?.ready) throw new AgainError(409, en('New pictures are off or not set up: turn them on in Settings → Pictures from her.'));
  if (!c.prompt.trim()) throw new AgainError(409, en('There are no words saved for this picture, so it can’t be made again.'));
  const why = maker.problem(c.prompt);
  if (why) throw new AgainError(403, why);
  return { way: 'picture', summary: `Make another picture like this with ${info.label}: ${short}`, engine: info.engine, usd: info.usd, gpu: info.gpu };
}

/**
 * Makes it again now (after the OK). Pictures are saved like her other pictures and listed; a media
 * job is started and waited for (its result is listed by the studio itself). `state`/`batchId` mark
 * a batch's results for the morning pick. Returns the new row, and how long it took.
 */
export async function runAgain(app: AppContext, c: Creation, o: { batchId?: number; state?: CreationState; signal?: AbortSignal; waitMs?: number } = {}): Promise<{ made: Creation; ms: number }> {
  const plan = againPlan(app, c);
  const store = creationsFor(app);
  const t0 = Date.now();
  if (plan.way === 'picture') {
    const maker = makersOf(app).picture!;
    const info = maker.info();
    const out = await maker.make(c.prompt, { signal: o.signal });
    if (!app.uploads) throw new AgainError(409, en('Pictures can’t be saved here.'));
    const id = app.uploads.saveBytes(out.bytes).id;
    const made = store.record({ kind: 'picture', source: o.batchId ? 'batch' : 'photo', engine: info.engine, model: info.model, prompt: c.prompt, seed: out.seed ?? null, ref: id, title: c.title, batchId: o.batchId ?? null, state: o.state ?? 'kept', params: { from: c.id } });
    return { made, ms: Date.now() - t0 };
  }
  if (plan.way === 'media') {
    const media = app.media!;
    const op = String(c.params.op ?? c.model);
    const sourceId = Number(c.params.sourceId) || undefined;
    const job = op === 't2v' || op === 'i2v' ? await media.startVideo({ prompt: c.prompt, ...(op === 'i2v' ? { libraryId: sourceId } : {}) }) : await media.startEdit({ libraryId: sourceId!, op: op as 'restyle', prompt: c.prompt || undefined });
    const done = await media.wait(job.id, o.waitMs ?? 30 * 60_000, o.signal);
    if (done.status !== 'done' || !done.libraryId) throw new AgainError(502, done.error || en('ComfyUI didn’t finish it.'));
    const ref = `library:${done.libraryId}`;
    const row = store.byRef('media', ref) ?? store.record({ kind: c.kind, source: 'media', engine: 'comfyui', model: op, prompt: c.prompt, ref, title: c.title, params: c.params });
    const made = store.tag(row.id, { batchId: o.batchId ?? null, state: o.state ?? 'kept' }) ?? row;
    return { made, ms: Date.now() - t0 };
  }
  throw new AgainError(409, en('She writes documents in the chat: ask her there.'));
}
