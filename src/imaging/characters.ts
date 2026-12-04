// T212 D item I3 (docs/IMAGE_STUDIO.md "Characters"): consistent characters (companions, game art). A
// character keeps its words (name, description, outfit), its reference pictures (Library pictures, or her
// own look for a companion), a reference sheet she draws (front, side, back and faces on one picture) and
// how the same face and outfit are held across pictures:
//   reference  IP-Adapter (ComfyUI_IPAdapter_plus) from the main reference picture or the sheet
//   lora       a LoRA file trained for the character (ComfyUI lists it under models/loras)
//   words      only the words and a fixed seed (works everywhere, steadier with a seed)
// The pictures run on the GPU host only (src/imaging/studio.ts).
import { readFileSync } from 'node:fs';
import type { AppContext } from '../chat.ts';
import { measure } from '../documents/images.ts';
import { ToolError } from '../tools/types.ts';
import type { Character, ImagingStore } from './store.ts';

export const CHARACTER_METHODS = ['reference', 'lora', 'words'] as const;

const clean = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** A Library picture (PNG, JPEG or WebP)? */
export function isLibraryPicture(app: AppContext, id: number): boolean {
  const doc = Number.isInteger(id) && id > 0 ? app.library?.get(id) : undefined;
  const bytes = doc ? app.library!.file(doc) : undefined;
  const pic = bytes ? measure(bytes) : undefined;
  return Boolean(pic && /^image\/(png|jpeg|webp)$/.test(pic.mime));
}

/** Saves a character (new, or the fields given), checked. */
export function saveCharacter(app: AppContext, store: ImagingStore, b: Record<string, unknown>): Character {
  const id = Number(b.id) || undefined;
  const cur = id ? store.character(id) : undefined;
  if (id && !cur) throw new ToolError('That character is gone.');
  if (!cur && store.characters().length >= 100) throw new ToolError('There are 100 characters; remove one first.');
  const name = b.name === undefined ? (cur?.name ?? '') : clean(b.name, 60);
  if (!name) throw new ToolError('Give the character a name.');
  let refs = cur?.refs ?? [];
  if (Array.isArray(b.refs)) {
    refs = [...new Set((b.refs as unknown[]).map(Number))].slice(0, 6);
    const bad = refs.find((r) => !isLibraryPicture(app, r));
    if (bad !== undefined) throw new ToolError(`Library item #${bad} is not a picture.`);
  }
  const method = (CHARACTER_METHODS as readonly string[]).includes(String(b.method)) ? (String(b.method) as Character['method']) : (cur?.method ?? 'reference');
  const lora = b.lora === undefined ? (cur?.lora ?? '') : clean(b.lora, 200);
  if (method === 'lora' && !lora) throw new ToolError('Name the LoRA file (as ComfyUI lists it) to hold this character with a LoRA.');
  const n = (v: unknown, lo: number, hi: number, d: number) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Math.min(hi, Math.max(lo, Number(v))));
  const seed = b.seed === undefined ? (cur?.seed ?? null) : b.seed === null || b.seed === '' ? null : Math.floor(Math.abs(Number(b.seed))) % 2 ** 48;
  return store.saveCharacter({
    ...(id ? { id } : {}),
    name,
    description: b.description === undefined ? (cur?.description ?? '') : clean(b.description, 500),
    outfit: b.outfit === undefined ? (cur?.outfit ?? '') : clean(b.outfit, 300),
    refs,
    sheetId: cur?.sheetId ?? null,
    method,
    weight: n(b.weight, 0.1, 1.5, cur?.weight ?? 0.8),
    lora,
    loraStrength: n(b.loraStrength, -2, 2, cur?.loraStrength ?? 0.8),
    seed: Number.isFinite(seed as number) ? seed : null,
    companion: cur?.companion ?? false,
  });
}

/**
 * A character from her own look (the companion): her current portrait goes into the Library once (the
 * same file is found again next time) and is the main reference.
 */
export function companionCharacter(app: AppContext, store: ImagingStore): Character {
  const lib = app.library;
  if (!lib) throw new ToolError('The Library is not available here.');
  const file = app.look?.fileOrDefault('sara-portrait.jpg');
  let bytes: Buffer | undefined;
  try {
    bytes = file ? readFileSync(file) : undefined;
  } catch {
    bytes = undefined;
  }
  if (!bytes) throw new ToolError('She has no portrait yet: make her look first (Her → Look).');
  const name = app.persona?.name ?? 'Sara';
  const doc = lib.findKept(bytes) ?? lib.add({ name: `${name} portrait.jpg`, bytes, keep: true, origin: 'library', learn: false, conversationId: null });
  if (doc.status !== 'ready') lib.setRead(doc.id, { kind: 'image', title: `${name} portrait`, parts: [{ text: `${name}'s portrait, the reference for her character in the Image studio.`, where: 'picture' }], warnings: [] });
  const had = store.characters().find((c) => c.companion && c.name === name);
  const c = had ?? store.saveCharacter({ name, description: `${name}, the companion`, outfit: '', refs: [doc.id], sheetId: null, method: 'reference', weight: 0.8, lora: '', loraStrength: 0.8, seed: null, companion: true });
  if (had && !had.refs.includes(doc.id)) return store.saveCharacter({ ...had, refs: [doc.id, ...had.refs].slice(0, 6) });
  return c;
}

/** The words a picture of the character starts with. */
export function characterWords(c: Pick<Character, 'name' | 'description' | 'outfit'>): string {
  return [c.description || c.name, c.outfit ? `wearing ${c.outfit}` : ''].filter(Boolean).join(', ');
}

/** The picture that holds the look: the main reference, else the sheet. */
export const mainReference = (c: Pick<Character, 'refs' | 'sheetId'>): number | undefined => c.refs[0] ?? c.sheetId ?? undefined;

export function characterLine(c: Character): string {
  const how = c.method === 'lora' ? `LoRA ${c.lora}` : c.method === 'reference' ? (mainReference(c) ? `reference picture #${mainReference(c)}` : 'reference picture (none yet)') : 'words only';
  return `#${c.id} ${c.name}${c.companion ? ' (companion)' : ''}: ${c.description || '—'}${c.outfit ? `; outfit: ${c.outfit}` : ''}; held by ${how}${c.sheetId ? `; sheet #${c.sheetId}` : ''}`;
}
