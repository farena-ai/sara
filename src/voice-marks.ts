// T152 (C16): mouth-shape timing from the voice provider. ElevenLabs can return, with the audio, when
// each character is spoken ("with timestamps"). Those times become a short list of mouth shapes (the
// shapes of web/mouth.js), sent to the page in one response header, so her portrait's mouth follows the
// words instead of guessing from loudness. Providers without timing send no header: the page then uses
// the sound itself, as before.

/** One-letter codes for the mouth shapes of web/mouth.js (web/viseme-track.js reads them). */
export const MARK_CODES = { rest: 'r', mbp: 'm', fv: 'f', teeth: 't', half: 'h', open: 'o', wide: 'w', round: 'u', ee: 'e' } as const;
export type MarkShape = keyof typeof MARK_CODES;
export interface VoiceMark {
  /** Milliseconds from the start of the audio. */
  t: number;
  s: MarkShape;
}

/** The longest header we send (the rest of a long reply simply goes back to the sound). */
export const MARKS_MAX_CHARS = 12_000;

/** The mouth shape a written character asks for (null: keeps the shape before it, e.g. a space). */
export function shapeOfChar(ch: string): MarkShape | null {
  const c = ch.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (!c || /\s/.test(c)) return null;
  if (/[.,!?;:…—–()"“”«»]/.test(c)) return 'rest';
  if (/[mbp]/.test(c)) return 'mbp';
  if (/[fv]/.test(c)) return 'fv';
  if (/[sztdncjxß]/.test(c)) return 'teeth';
  if (/[a]/.test(c)) return 'open';
  if (/[ouwq]/.test(c)) return 'round';
  if (/[eiy]/.test(c)) return 'ee';
  if (/[lrkgh]/.test(c)) return 'half';
  return /\p{L}/u.test(c) ? 'half' : null;
}

export interface Alignment {
  characters?: unknown;
  character_start_times_seconds?: unknown;
  character_end_times_seconds?: unknown;
}

/**
 * ElevenLabs' character alignment → mouth marks: one mark where the shape changes, a closed mouth
 * after the last sound. Speech tags in square brackets ([sighs]) are not spoken words: they close the
 * mouth. Returns [] for anything malformed.
 */
export function marksFromAlignment(a: Alignment | null | undefined): VoiceMark[] {
  const chars = Array.isArray(a?.characters) ? (a.characters as unknown[]) : [];
  const starts = Array.isArray(a?.character_start_times_seconds) ? (a.character_start_times_seconds as unknown[]) : [];
  const ends = Array.isArray(a?.character_end_times_seconds) ? (a.character_end_times_seconds as unknown[]) : [];
  if (!chars.length || starts.length !== chars.length) return [];
  const out: VoiceMark[] = [];
  let inTag = false;
  let last = 0;
  for (let i = 0; i < chars.length; i++) {
    const ch = String(chars[i] ?? '');
    const t = Number(starts[i]);
    if (!Number.isFinite(t) || t < 0) return [];
    const ms = Math.round(t * 1000);
    if (ms < last) return [];
    last = ms;
    let s: MarkShape | null;
    if (ch === '[') inTag = true;
    if (inTag) s = 'rest';
    else s = shapeOfChar(ch);
    if (ch === ']') inTag = false;
    if (!s) continue;
    if (out.length && out[out.length - 1].s === s) continue;
    out.push({ t: ms, s });
  }
  const end = Number(ends[ends.length - 1]);
  if (out.length && Number.isFinite(end) && end * 1000 >= last && out[out.length - 1].s !== 'rest') out.push({ t: Math.round(end * 1000), s: 'rest' });
  return out;
}

/** Marks → the header value ("0r,120o,260e"), cut at MARKS_MAX_CHARS (a closed mouth at the cut). */
export function encodeMarks(marks: VoiceMark[], max = MARKS_MAX_CHARS): string {
  let s = '';
  for (const m of marks) {
    const part = `${s ? ',' : ''}${Math.max(0, Math.round(m.t))}${MARK_CODES[m.s]}`;
    if (s.length + part.length > max) break;
    s += part;
  }
  return s;
}
