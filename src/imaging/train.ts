// T212 D item I4 (docs/IMAGE_STUDIO.md "Train a style"): a small LoRA trained on the owner's OWN pictures,
// on the connected GPU host only, through the GPU queue (kind "train"). The rules (owner order):
//   - Only his own pictures: Library pictures he added himself (not ones she made, not edits of them, not
//     pictures that came in from Discord, Telegram, a plugin or a room archive, where they may be someone
//     else's). The page lists only those.
//   - A clear consent step: he confirms the pictures are his own and that nobody else can be recognised in
//     them (or they agreed). The words, their version, the time and each picture's file hash are kept with
//     the training; a picture changed after that is not trained.
//   - Never on the server's CPU: no GPU host, no training (the shared "Connect a GPU" card).
// The LoRA is saved by ComfyUI on the GPU host (its output folder); a style preset that uses it is made
// when it finishes. ComfyUI's own training nodes (nodes_train) or his own training workflow from the library.
import type { AppContext } from '../chat.ts';
import { ToolError } from '../tools/types.ts';
import type { ImagingStore, Training } from './store.ts';

/** The consent words (shown on the page; their version is kept with each training). */
export const CONSENT_VERSION = 1;
export const CONSENT_TEXT = {
  own: 'These are my own pictures: I took or made them myself.',
  others: 'Nobody else can be recognised in them, or everyone who can has agreed.',
} as const;

export const TRAIN_LIMITS = { minPictures: 5, maxPictures: 40, minSteps: 100, maxSteps: 3000, ranks: [4, 8, 16, 32] } as const;
/** Where a picture came from that may be someone else's. */
const NOT_OWN_ORIGINS = new Set(['discord', 'telegram', 'plugin', 'room-archive']);

export interface OwnPicture {
  id: number;
  name: string;
  sha: string;
  addedAt: string;
}

/** The Library pictures that count as the owner's own (what the training page offers). */
export function ownPictures(app: AppContext): OwnPicture[] {
  const lib = app.library;
  if (!lib) return [];
  const made = new Set<number>();
  try {
    for (const r of app.store.db.prepare("SELECT ref FROM creations WHERE ref LIKE 'library:%'").all() as { ref: string }[]) made.add(Number(r.ref.slice(8)));
  } catch {
    /* no creations yet */
  }
  try {
    for (const r of app.store.db.prepare('SELECT library_id FROM media_versions').all() as { library_id: number }[]) made.add(Number(r.library_id));
  } catch {
    /* no media versions yet */
  }
  return lib
    .list()
    .filter((d) => d.kind === 'image' && d.status === 'ready' && d.keep && !NOT_OWN_ORIGINS.has(d.origin) && !made.has(d.id) && /\.(png|jpe?g|webp)$/i.test(d.name))
    .slice(0, 400)
    .map((d) => ({ id: d.id, name: d.title || d.name, sha: d.sha, addedAt: d.addedAt }));
}

const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '').slice(0, 24);

/**
 * Prepares a training: checks the pictures are his own, the consent is given (both boxes), the numbers fit.
 * Nothing runs yet (startTraining does that, in the GPU queue).
 */
export function prepareTraining(app: AppContext, store: ImagingStore, b: Record<string, unknown>): Training {
  if (app.member || app.demo) throw new ToolError('Only the owner of this server can train a style.');
  const consent = (b.consent ?? {}) as Record<string, unknown>;
  if (consent.own !== true || consent.others !== true) throw new ToolError('Training needs your consent first: confirm both that these are your own pictures and that nobody else can be recognised in them (or they agreed).');
  const name = String(b.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!name) throw new ToolError('Give the style a name.');
  const ids = [...new Set((Array.isArray(b.pictures) ? b.pictures : []).map(Number))];
  if (ids.length < TRAIN_LIMITS.minPictures) throw new ToolError(`Pick at least ${TRAIN_LIMITS.minPictures} of your own pictures.`);
  if (ids.length > TRAIN_LIMITS.maxPictures) throw new ToolError(`Pick at most ${TRAIN_LIMITS.maxPictures} pictures.`);
  const own = new Map(ownPictures(app).map((p) => [p.id, p]));
  const notOwn = ids.filter((id) => !own.has(id));
  if (notOwn.length) throw new ToolError(`Only your own pictures can be used. These are not (she made them, or they came from someone else): ${notOwn.map((x) => `#${x}`).join(', ')}.`);
  const steps = Math.round(Number(b.steps) || 600);
  if (steps < TRAIN_LIMITS.minSteps || steps > TRAIN_LIMITS.maxSteps) throw new ToolError(`Steps must be between ${TRAIN_LIMITS.minSteps} and ${TRAIN_LIMITS.maxSteps}.`);
  const rank = Number(b.rank) || 16;
  if (!(TRAIN_LIMITS.ranks as readonly number[]).includes(rank)) throw new ToolError('The size (rank) must be 4, 8, 16 or 32.');
  const workflowId = Number(b.workflowId) || null;
  if (workflowId && store.workflow(workflowId)?.kind !== 'train') throw new ToolError('That library workflow is not a training workflow.');
  if (store.trainings().some((t) => t.status === 'queued' || t.status === 'running')) throw new ToolError('A style is already training; wait for it or cancel it.');
  const trigger = String(b.trigger ?? '').trim() ? slug(String(b.trigger)) : `${slug(name) || 'mystyle'}style`;
  return store.addTraining({ name, trigger: trigger || 'mystyle', pictures: ids.map((id) => ({ id, sha: own.get(id)!.sha })), consent: { own: true, others: true, version: CONSENT_VERSION, at: app.now().toISOString() }, steps, rank, workflowId });
}

/** The training's pictures, each still the file he agreed to (else a plain refusal). */
export function trainingPictures(app: AppContext, t: Training): { id: number; bytes: Buffer; ext: string }[] {
  const lib = app.library;
  if (!lib) throw new ToolError('The Library is not available here.');
  return t.pictures.map((p) => {
    const doc = lib.get(p.id);
    if (!doc || doc.sha !== p.sha) throw new ToolError(`Picture #${p.id} was removed or changed after you gave consent; make the training again.`);
    const bytes = lib.file(doc);
    if (!bytes) throw new ToolError(`Picture #${p.id} has no file.`);
    return { id: p.id, bytes, ext: bytes[0] === 0x89 ? 'png' : bytes[0] === 0x52 ? 'webp' : 'jpg' };
  });
}

/** The LoRA file a finished run saved (from its history), else the name it was told to use. */
export function loraFileOf(files: { filename: string; subfolder: string }[], prefix: string): string {
  const f = files.find((x) => /\.safetensors$/i.test(x.filename));
  if (f) return f.subfolder ? `${f.subfolder}/${f.filename}` : f.filename;
  return `${prefix}.safetensors`;
}

/** The LoRA a finished run made, among the names ComfyUI's LoraLoader lists (SaveLoRANode adds the steps and a counter). */
export function findLora(options: string[], prefix: string): string | undefined {
  const base = (prefix.split('/').pop() ?? prefix).toLowerCase();
  const mine = (o: string) => {
    const n = (o.split(/[\\/]/).pop() ?? o).toLowerCase();
    // "noetrel-x-1_…" but never "noetrel-x-10_…" (another training's file)
    return n.endsWith('.safetensors') && (n === `${base}.safetensors` || n.startsWith(`${base}_`));
  };
  return options.filter(mine).sort().pop();
}

/** Where the LoRA is and what to do with it, when ComfyUI does not list it yet (its API cannot write models/loras). */
export function loraPlaceNote(file: string): string {
  return `Saved on the GPU host in ComfyUI's output folder: output/${file} (ComfyUI adds the step count and a number to the name). To use it, move it into ComfyUI/models/loras, or once add output/loras as a "loras" folder in ComfyUI's extra_model_paths.yaml so every trained style is found by itself (see docs/GPU.md). Then press Check again.`;
}

export function trainingLine(t: Training): string {
  return `#${t.id} ${t.name} (trigger word "${t.trigger}", ${t.pictures.length} pictures, ${t.steps} steps): ${t.status}${t.loraFile ? `, LoRA ${t.loraFile}${t.loraPlace === 'output' ? ' (still in the output folder: move it to models/loras)' : ''}` : ''}${t.error ? ` — ${t.error}` : ''}`;
}
