// T152 (C16): mouth shapes timed by the voice provider. The server sends them with her voice in the
// `x-voice-marks` header ("0r,120o,260e": milliseconds + a one-letter shape, src/voice-marks.ts) when the
// provider gives timing (ElevenLabs). The speaker remembers them per audio URL (web/voice.js); the
// portrait asks for the shape at the playing audio's time (web/avatar.js). Pure apart from the small map.

const CODES = { r: 'rest', m: 'mbp', f: 'fv', t: 'teeth', h: 'half', o: 'open', w: 'wide', u: 'round', e: 'ee' };
const MAX_MARKS = 4000;

/** The header value → [{ t, s }] in time order, or null when missing or malformed. */
export function decodeMarks(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 20_000) return null;
  const out = [];
  let last = -1;
  for (const part of raw.split(',')) {
    const m = /^(\d{1,7})([a-z])$/.exec(part.trim());
    if (!m || !CODES[m[2]]) return null;
    const t = Number(m[1]);
    if (t < last) return null;
    last = t;
    out.push({ t, s: CODES[m[2]] });
    if (out.length >= MAX_MARKS) break;
  }
  return out.length ? out : null;
}

/**
 * The shape at `ms` into the audio (the last mark at or before it), or null before the first mark and
 * well after the last (the sound decides there).
 */
export function shapeAt(marks, ms) {
  if (!Array.isArray(marks) || !marks.length || !(ms >= marks[0].t)) return null;
  let lo = 0;
  let hi = marks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (marks[mid].t <= ms) lo = mid;
    else hi = mid - 1;
  }
  const m = marks[lo];
  if (lo === marks.length - 1 && m.s !== 'rest' && ms - m.t > 400) return null;
  return m.s;
}

// ---------- per audio URL ----------
const tracks = new Map();

/** web/voice.js: the marks that came with the audio now at `url` (a blob: URL). */
export function rememberTrack(url, marks) {
  if (!url || !marks) return;
  tracks.set(url, marks);
  while (tracks.size > 8) tracks.delete(tracks.keys().next().value);
}
export const forgetTrack = (url) => void tracks.delete(url);
export const trackFor = (url) => tracks.get(url) ?? null;

/**
 * The shape her voice is on now: the playing audio's marks at its current time, a little ahead (the
 * lips move just before the sound). Null when nothing timed is playing.
 */
export function timedShape(audio, leadMs = 40) {
  if (!audio || audio.paused || audio.ended) return null;
  const marks = trackFor(audio.currentSrc || audio.src);
  return marks ? shapeAt(marks, audio.currentTime * 1000 + leadMs) : null;
}
