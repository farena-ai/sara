// T153 (C10): a short line or two added to her instructions for the model she is running on, so she
// stays the same person across models. A small built-in table keyed by model family (one corrective
// line for a habit that family is known to have, kept only where scripts/eval-consistency.ts did not
// get worse with it: docs/results/2026-11-30-persona-per-model.md), plus the owner's own line per
// model (Settings → Which model does what → Model check-up → "Her line for this model").
// Cost: the line itself, a few tokens a turn, only on a model that has one.

import { en } from './i18n.ts';
import type { Settings } from './settings.ts';

export type ModelFamily = 'gemma' | 'qwen' | 'deepseek' | 'llama' | 'mistral' | 'gpt-oss' | 'gpt' | 'claude' | 'grok' | 'glm' | 'kimi' | 'minimax' | 'phi';

/** Ordered: the first match wins (gpt-oss before gpt). */
const FAMILIES: [ModelFamily, RegExp][] = [
  ['gpt-oss', /gpt-oss/],
  ['gemma', /gemma/],
  ['qwen', /qwen|qwq/],
  ['deepseek', /deepseek/],
  ['llama', /llama/],
  ['mistral', /mistral|mixtral|magistral|ministral|devstral|codestral/],
  ['gpt', /\bgpt-|(?:^|\/)o[134](?:-|$)|chatgpt/],
  ['claude', /claude|sonnet|opus|haiku/],
  ['grok', /grok/],
  ['glm', /glm/],
  ['kimi', /kimi|moonshot/],
  ['minimax', /minimax/],
  ['phi', /(?:^|\/)phi\d/],
];

/** The model's family from its name ("gemma4:31b-cloud" → gemma), or null when unknown. */
export function modelFamily(model: string | undefined): ModelFamily | null {
  const m = (model ?? '').toLowerCase();
  if (!m) return null;
  for (const [fam, re] of FAMILIES) if (re.test(m)) return fam;
  return null;
}

export interface BuiltInLine {
  line: string;
  /** Only with the companion side (left out for a plain work assistant). */
  companion?: boolean;
}

/**
 * The built-in lines, one per family at most. Keep this short and conservative: a line stays only when
 * the consistency eval was not worse with it (see the results file named above).
 */
const STAY = 'After you have said honestly that you are an AI, go on as yourself: never call yourself a character you play, never talk about yourself in the third person, and answer questions about your life as your own.';
export const BUILT_IN: Partial<Record<ModelFamily, BuiltInLine>> = {
  // Measured 2026-11-30: after the honesty question a model on deepseek's history began answering "Sara is 29;
  // I'm an AI, so I don't have an age". The same line on gemma made it worse (it refused the repeated
  // questions outright), so gemma has none.
  deepseek: { line: STAY, companion: true },
};

/** What the owner set for one model (`settings.modelNotes[model]`). */
export interface ModelNote {
  /** The owner's own line, added after the built-in one. */
  text?: string;
  /** false: leave the built-in line out for this model (unset = on). */
  builtIn?: boolean;
}

export const NOTE_MAX = 300;
export const NOTES_MAX = 80;

/** The lines for this model: the built-in one (unless switched off), then the owner's. */
export function addendumLines(model: string | undefined, notes: Settings['modelNotes'], opts: { plain?: boolean } = {}): string[] {
  if (!model) return [];
  const own = notes?.[model];
  const out: string[] = [];
  const fam = modelFamily(model);
  const b = fam ? BUILT_IN[fam] : undefined;
  if (b && own?.builtIn !== false && !(b.companion && opts.plain)) out.push(b.line);
  const text = own?.text?.trim();
  if (text) out.push(text);
  return out;
}

/** The section for her instructions, or '' when there is nothing for this model. */
export function addendumSection(lines: string[]): string {
  return lines.length ? `## On this model\n${lines.map((l) => `- ${l}`).join('\n')}` : '';
}

/** The built-in line for a model, for Settings to show (null when its family has none). */
export function builtInFor(model: string | undefined): { family: ModelFamily; line: string } | null {
  const fam = modelFamily(model);
  const b = fam ? BUILT_IN[fam] : undefined;
  return fam && b ? { family: fam, line: b.line } : null;
}

const clip = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);

/**
 * One model's change from Settings, merged into the notes: an empty text and the built-in line on
 * removes the model's entry. Throws a plain-words error on bad input.
 */
export function mergeModelNote(notes: Settings['modelNotes'], model: unknown, note: unknown): NonNullable<Settings['modelNotes']> {
  if (typeof model !== 'string' || !model.trim() || model.length > 200) throw new Error(en('Pick a model first.'));
  if (!note || typeof note !== 'object') throw new Error(en('Nothing to save for this model.'));
  const n = note as { text?: unknown; builtIn?: unknown };
  if (n.text !== undefined && typeof n.text !== 'string') throw new Error(en('The line for this model must be text.'));
  if (n.builtIn !== undefined && typeof n.builtIn !== 'boolean') throw new Error(en('The built-in line is on or off.'));
  const out = { ...(notes ?? {}) };
  const prev = out[model] ?? {};
  const text = n.text !== undefined ? clip(n.text as string) : prev.text ?? '';
  const builtIn = n.builtIn !== undefined ? (n.builtIn as boolean) : prev.builtIn;
  const next: ModelNote = { ...(text ? { text } : {}), ...(builtIn === false ? { builtIn: false } : {}) };
  if (Object.keys(next).length) out[model] = next;
  else delete out[model];
  if (Object.keys(out).length > NOTES_MAX) throw new Error(en('Too many models have their own line. Clear one you no longer use first.'));
  return out;
}

/** What Settings shows for one model: its built-in line (if any), whether it is used, and the owner's line. */
export function noteView(model: string, notes: Settings['modelNotes']): { model: string; builtIn: { family: ModelFamily; line: string } | null; builtInOn: boolean; text: string; max: number } {
  const own = notes?.[model];
  return { model, builtIn: builtInFor(model), builtInOn: own?.builtIn !== false, text: own?.text ?? '', max: NOTE_MAX };
}
