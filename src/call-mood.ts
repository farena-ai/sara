// T185 (C18): expressive speech on calls. On a call her voice carries the feeling of what she says
// (warm, excited, soft, sad, laughing, whispering) instead of one flat read. The feeling is read from
// the words she already wrote, with no model call: her face's cue words (web/video-logic.js CUE_WORDS,
// English, Spanish, French, German, Brazilian Portuguese and Italian), emoji, written laughter, and a
// few words for sad, funny and private things in the same languages.
// T196: the reader skips quoted words (someone else's), cue words that are negated ("not funny",
// "no es broma", "pas drôle", "nicht lustig", "não é engraçado", "non è divertente") and lets the
// heavier feeling of a mixed reply win (a sad sentence with a joke at the end reads sad; "oh no,
// hahaha" reads as laughing). How strongly it shows is per companion (voice.moodStrength: subtle,
// normal, strong), and voice notes in chat apps and her read-aloud replies get it only when the
// person turns that on (voice.moodOutsideCalls, off for everyone).
// Each voice service gets the feeling only in a form its documentation describes (checked 2026-12-01):
//   - OpenAI speech: gpt-4o-mini-tts `instructions` "control ... accent, emotional range, intonation,
//     impressions, speed of speech, tone, whispering" (developers.openai.com → Text to speech). One
//     delivery line per mood; tts-1 takes none (openaiSpeak leaves it out).
//   - ElevenLabs Eleven v3/v4: audio tags (elevenlabs.io → Best practices → Prompting Eleven v3): the
//     voice-related list [laughs] [laughs harder] [whispers] [sighs] [exhales] [excited]
//     [mischievously] [curious] [sarcastic] [crying], and in the guide's examples [sympathetic]
//     [reassuring]. The v3 "Robust" stability mutes tags; the voice's own stability is left alone.
//   - ElevenLabs models without tags: `voice_settings` for that one request (API reference → Text to
//     speech → voice_settings): stability default 0.5 (lower = wider emotional range), similarity_boost
//     0.75, style 0 (anything else adds latency), use_speaker_boost true; speed 1.0, from 0.7 to 1.2
//     (Best practices → Controls).
//   - Grok voice (xAI POST /v1/tts, docs.x.ai → Inference API → Voice): inline [laugh] [chuckle] [sigh]
//     [exhale] ...; wrapping <soft> <whisper> <slow> <fast> ... (the guide's own example nests
//     <slow><soft>); speed 1.0 default, 0.7 to 1.5.
//   - Live calls (Grok and OpenAI realtime): one line in her call instructions (src/live.ts).
//   - Voices on this computer (Kokoro, Piper): as before, plain words.
// Tags go only to the voice service: never into the chat, the captions or anything saved.
// Setting: `expressiveCalls` (Settings → Voice → Expressive voice on calls). Missing reads as off: a
// first start writes it on (migrateExpressiveCalls, src/main.ts); an update never changes it.
import type { Settings } from './settings.ts';
import { CUE_MARKS, CUE_WORDS } from '../web/video-logic.js';

export type CallMood = 'warm' | 'excited' | 'soft' | 'sad' | 'laughing' | 'whisper' | 'playful';
/** T196: how strongly the feeling shows (per companion: voice.moodStrength; missing = normal). */
export type MoodStrength = 'subtle' | 'normal' | 'strong';
export const MOOD_STRENGTHS: readonly MoodStrength[] = ['subtle', 'normal', 'strong'];
export const moodStrengthOf = (v: { moodStrength?: unknown } | undefined): MoodStrength => (MOOD_STRENGTHS.includes(v?.moodStrength as MoodStrength) ? (v!.moodStrength as MoodStrength) : 'normal');

const A = "['’]";
/** Words for something private, per language (whole words, lower case regex pieces). */
const WHISPER_WORDS = [
  'between you and me', `don${A}?t tell anyone`, 'just between us', `it${A}?s a secret`,
  'entre tú y yo', 'no se lo digas a nadie', 'es un secreto',
  'entre nous', 'ne le dis à personne', `c${A}est un secret`,
  'unter uns', 'sag es niemandem', 'verrat es niemandem', 'das ist ein geheimnis',
  'entre nós', 'não conta (pra|para) ninguém', 'é (um )?segredo',
  'tra (noi|di noi)', 'non dirlo a nessuno', 'è un segreto',
];
/** Words for sadness, per language. */
const SAD_WORDS = [
  `i${A}?m (so |really )?sad`, `that${A}?s (so |really )?sad`, 'makes me sad', 'heartbroken', 'i miss (him|her|them)',
  'qué triste', 'estoy triste', 'me pone triste', 'me da pena',
  `c${A}est (si |tellement )?triste`, 'je suis triste', 'ça me rend triste',
  'das ist (so )?traurig', 'ich bin (so )?traurig', 'das macht mich traurig',
  'que triste', '(tô|estou) triste', 'me deixa triste',
  'che tristezza', 'sono triste', 'mi rende triste',
];
/** T196: words for something funny, per language (laughing unless negated). */
const FUNNY_WORDS = [
  'funny', 'hilarious',
  'gracios[oa]', 'qué risa', 'me muero de risa',
  'drôle', 'hilarante?', 'mort de rire',
  'lustig', 'witzig', 'urkomisch',
  'engraçad[oa]', 'hilári[oa]', 'morri de rir',
  'divertente', 'che ridere', 'esilarante',
];
/** Written laughter in the cue languages (never negated: "no haha" is still a laugh). */
const LAUGH_TOKEN = '(?:ha){2,}h?|ahaha+|(?:he){2,}|hihi+|lol|lmao|(?:ja){2,}|(?:je){2,}|k{3,}|rs(?:rs)+|mdr|ptdr|(?:ah){2,}h?';
const LAUGH_ONLY = new RegExp(`^(?:${LAUGH_TOKEN})$`, 'iu');
/** "oh no" and its kin: caring, but light (a laugh next to it wins). */
const LIGHT_CARE = /^(?:oh|ay|ah|ai),?\s*(?:no|non|nein|não)$/iu;
/** Words that turn the next cue around, per language (up to three words before it, no punctuation between). */
const NEGATION = new RegExp(`(?<![\\p{L}])(?:not|never|no|\\p{L}+n${A}t|nunca|ni|tampoco|pas|jamais|nicht|kein\\p{L}*|nie|niemals|não|nem|non|mai|né)(?:\\s+[\\p{L}'’]+){0,3}\\s+$`, 'iu');
/** Quoted words (someone else's) and Markdown quote lines are not her feeling. Apostrophes stay. */
const QUOTED = /"[^"\n]*"|“[^”\n]*”|„[^“”\n]*[“”]|«[^»\n]*»|»[^«\n]*«|‹[^›\n]*›|「[^」\n]*」|^\s*>.*$/gmu;

const wordsRe = (list: string[], marks: string[] = []) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.join('|')})(?![\\p{L}\\p{N}])${marks.length ? `|${marks.join('|')}` : ''}`, 'giu');
const all = (k: keyof typeof CUE_WORDS) => Object.values(CUE_WORDS[k]).flat();
// The face's "happy" words include written laughter; laughter is counted once, as laughing.
const HAPPY_WORDS = all('happy').filter((w) => !/^(?:haha\+|hehe\+|lol|ja\(ja\)\+|je\(je\)\+|mdr|k\{3,\}|rs\(rs\)\+|ah\(ah\)\+)$/.test(w));
const SCAN: [CallMood | 'care-light', RegExp][] = [
  ['whisper', new RegExp(`${wordsRe(WHISPER_WORDS).source}|[*(]\\s*(?:whisper|susurr|chuchot|flüster|sussurr)|🤫|<whisper>`, 'giu')],
  ['sad', wordsRe([...SAD_WORDS, ...all('hurt')], ['😢', '😭', '💔', '🥺', '😞', '😔'])],
  ['warm', wordsRe(all('caring'), CUE_MARKS.caring)],
  ['soft', wordsRe(all('sleepy'), CUE_MARKS.sleepy)],
  ['laughing', new RegExp(`${wordsRe([LAUGH_TOKEN, ...FUNNY_WORDS]).source}|[*(]\\s*(?:laugh|giggl|chuckl|ríe|rie\\b|rit\\b|lacht|ri\\b|ride)|😂|🤣|😆|\\[(?:laugh|laughs|giggle|chuckle)\\]`, 'giu')],
  ['playful', wordsRe(all('playful'), CUE_MARKS.playful)],
  ['excited', wordsRe(HAPPY_WORDS, CUE_MARKS.happy.filter((m) => m !== '😂' && !m.startsWith('\\[')))],
];

/** How many times each feeling shows in the text (quoted and negated words left out). */
function moodCounts(text: string): Map<CallMood | 'care-light', number> {
  const s = text.replace(QUOTED, ' ');
  const out = new Map<CallMood | 'care-light', number>();
  for (const [mood, re] of SCAN) {
    re.lastIndex = 0;
    for (const m of s.matchAll(re)) {
      const hit = m[0];
      const word = /^\p{L}/u.test(hit) && !LAUGH_ONLY.test(hit);
      if (word && NEGATION.test(s.slice(Math.max(0, m.index - 60), m.index))) continue;
      const key = mood === 'warm' && LIGHT_CARE.test(hit) ? 'care-light' : mood;
      out.set(key, (out.get(key) ?? 0) + 1);
    }
  }
  return out;
}

/**
 * The feeling of one piece of her reply, or null (read as before). Order: private first, then the
 * heavy feelings (sad over caring), sleepy, laughter, a light "oh no", teasing, good news.
 */
export function callMoodOf(text: string): CallMood | null {
  const s = String(text ?? '');
  if (!s.trim()) return null;
  const n = moodCounts(s);
  for (const mood of ['whisper', 'sad', 'warm', 'soft', 'laughing'] as const) if (n.get(mood)) return mood;
  if (n.get('care-light')) return 'warm';
  if (n.get('playful')) return 'playful';
  if (n.get('excited')) return 'excited';
  return null;
}

/** On for this install (missing: off; a fresh install writes it on). */
export function expressiveCallsOn(s: Pick<Settings, 'expressiveCalls' | 'voice'>): boolean {
  return s.expressiveCalls === true && (s.voice?.expressive ?? 'subtle') !== 'off';
}

/** T196: voice notes in chat apps and her read-aloud replies (outside calls): only when turned on. */
export function moodOutsideCallsOn(s: Pick<Settings, 'voice'>): boolean {
  return s.voice?.moodOutsideCalls === true && (s.voice?.expressive ?? 'subtle') !== 'off';
}

/** OpenAI speech: one delivery line per mood (sent only to gpt-4o speech models). */
export const OPENAI_MOOD_LINE: Record<CallMood, string> = {
  warm: 'This line is caring: sound warm and gentle.',
  excited: 'This line is good news: sound excited and happy.',
  soft: 'Speak softly and a little slower, relaxed.',
  sad: 'This line is sad: a quieter, heavier voice, unhurried.',
  laughing: 'This line is funny: let a laugh come through your voice.',
  whisper: 'This line is private: speak in a low whisper.',
  playful: 'This line is teasing: sound playful and a little mischievous.',
};
const OPENAI_STRENGTH: Record<MoodStrength, string> = { subtle: ' Keep it light: just a hint of it.', normal: '', strong: ' Let the feeling come through clearly.' };
/** The OpenAI line for this mood at this strength (normal: the line as it is). */
export const openaiMoodLine = (mood: CallMood, strength: MoodStrength = 'normal'): string => (mood === 'whisper' ? OPENAI_MOOD_LINE.whisper : OPENAI_MOOD_LINE[mood] + OPENAI_STRENGTH[strength]);

/**
 * ElevenLabs Eleven v3/v4: the documented audio tag in front, per strength. Subtle keeps the clear
 * sounds only (a laugh, a whisper, a sigh); strong laughs harder.
 */
export const ELEVEN_V3_MOOD_TAG: Record<MoodStrength, Partial<Record<CallMood, string>>> = {
  subtle: { laughing: '[laughs]', whisper: '[whispers]', sad: '[sighs]' },
  normal: { laughing: '[laughs]', excited: '[excited]', playful: '[mischievously]', whisper: '[whispers]', sad: '[sighs]', warm: '[sympathetic]', soft: '[exhales]' },
  strong: { laughing: '[laughs harder]', excited: '[excited]', playful: '[mischievously]', whisper: '[whispers]', sad: '[sighs]', warm: '[sympathetic]', soft: '[exhales]' },
};

export type ElevenVoiceSettings = { stability: number; similarity_boost: number; style: number; use_speaker_boost: boolean; speed: number };
/** The documented defaults (stability 0.5, similarity 0.75, style 0, speaker boost on, speed 1). */
const ELEVEN_DEFAULT = { stability: 0.5, similarity_boost: 0.75, style: 0, use_speaker_boost: true, speed: 1 } as const;
/**
 * ElevenLabs models without audio tags (multilingual v2, flash, turbo): how far each mood moves from
 * the documented defaults at "normal". Lower stability widens the emotional range (strong feelings);
 * higher keeps soft and private lines even; style is kept small (it adds latency on a call); speed
 * stays inside 0.7 to 1.2.
 */
const ELEVEN_MOOD_SHIFT: Record<CallMood, { stability: number; style: number; speed: number }> = {
  warm: { stability: -0.1, style: 0.15, speed: -0.03 },
  excited: { stability: -0.2, style: 0.3, speed: 0.05 },
  soft: { stability: 0.1, style: 0, speed: -0.07 },
  sad: { stability: -0.1, style: 0.2, speed: -0.08 },
  laughing: { stability: -0.2, style: 0.3, speed: 0.03 },
  whisper: { stability: 0.1, style: 0, speed: -0.05 },
  playful: { stability: -0.15, style: 0.25, speed: 0.04 },
};
const STRENGTH_SCALE: Record<MoodStrength, number> = { subtle: 0.5, normal: 1, strong: 1.5 };
const clamp = (n: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, n)) * 100) / 100;
/** `voice_settings` for one ElevenLabs request (no tags) at this strength; `speed` is her own speed. */
export function elevenMoodSettings(mood: CallMood, strength: MoodStrength = 'normal', speed = 1): ElevenVoiceSettings {
  const k = STRENGTH_SCALE[strength];
  const d = ELEVEN_MOOD_SHIFT[mood];
  return {
    stability: clamp(ELEVEN_DEFAULT.stability + d.stability * k, 0, 1),
    similarity_boost: ELEVEN_DEFAULT.similarity_boost,
    // Subtle: style stays at 0 (the documented default, no added latency).
    style: strength === 'subtle' ? 0 : clamp(d.style * k, 0, 1),
    use_speaker_boost: ELEVEN_DEFAULT.use_speaker_boost,
    speed: clamp(speed * (1 + d.speed * k), 0.7, 1.2),
  };
}

/** Eleven v3/v4 (audio tags) or another ElevenLabs model. */
export const elevenTags = (model = ''): boolean => /^eleven_v[34]\b/.test(model);

/** ElevenLabs v3/v4 text: the mood's tag in front, unless the text already starts with a tag. */
export function elevenMoodText(text: string, mood: CallMood | null, strength: MoodStrength = 'normal'): string {
  const tag = mood ? ELEVEN_V3_MOOD_TAG[strength][mood] : undefined;
  if (!tag || /^\s*\[[a-z ]+\]/i.test(text)) return text;
  return `${tag} ${text}`;
}

/**
 * Grok voice text (already tagged by expressive.ts forEngine). Subtle: whisper, sad softer, a chuckle
 * for laughter. Normal: also soft for sleepy and caring lines, sad slow and soft (the docs' own
 * <slow><soft> pairing). Strong: a sigh before sad, sleepy slow too, a full laugh. Text that already
 * starts with a wrapping tag is left as it is; a laugh tag already there is not doubled.
 */
export function xaiMoodText(text: string, mood: CallMood | null, strength: MoodStrength = 'normal'): string {
  if (!mood) return text;
  const wrapped = /^\s*<\w/.test(text);
  const slowSoft = (t: string) => `<slow><soft>${t}</soft></slow>`;
  if (mood === 'whisper') return wrapped ? text : `<whisper>${text}</whisper>`;
  if (mood === 'sad' && !wrapped) return strength === 'subtle' ? `<soft>${text}</soft>` : strength === 'strong' ? `[sigh] ${slowSoft(text)}` : slowSoft(text);
  if (mood === 'soft' && !wrapped && strength !== 'subtle') return strength === 'strong' ? slowSoft(text) : `<soft>${text}</soft>`;
  if (mood === 'warm' && !wrapped && strength !== 'subtle') return `<soft>${text}</soft>`;
  if (mood === 'laughing' && !/\[(?:laugh|chuckle|giggle)\]/.test(text)) return `${strength === 'strong' ? '[laugh]' : '[chuckle]'} ${text}`;
  return text;
}

/**
 * Grok voice speed for the mood (sent inside the documented 0.7 to 1.5): a touch quicker for good
 * news and teasing; slower lines use the <slow> tag instead. Subtle leaves the speed alone.
 */
export function moodSpeedFactor(mood: CallMood | null, strength: MoodStrength = 'normal'): number {
  if (strength === 'subtle' || !mood) return 1;
  const up = mood === 'excited' ? 0.05 : mood === 'playful' ? 0.03 : 0;
  return Math.round((1 + up * STRENGTH_SCALE[strength]) * 1000) / 1000;
}

/** The line for her live-call instructions (Grok and OpenAI realtime take instructions, nothing else). */
export const LIVE_MOOD_LINE = 'Let your voice carry the feeling of what you say: warm when you care, excited for good news, softer and slower for something sad, a laugh in your voice when it is funny, a whisper for something private.';
const LIVE_STRENGTH: Record<MoodStrength, string> = { subtle: ' Keep it gentle: a hint of feeling, never acted.', normal: '', strong: ' Let it show clearly, the way you would with someone close.' };
/** The live-call line at this strength (normal: LIVE_MOOD_LINE as it is). */
export const liveMoodLine = (strength: MoodStrength = 'normal'): string => LIVE_MOOD_LINE + LIVE_STRENGTH[strength];

/** T185: on for a first start; an existing install keeps what it had (missing = off, the old read). */
export function migrateExpressiveCalls(settings: { get(): Pick<Settings, 'expressiveCalls'>; update(patch: Pick<Settings, 'expressiveCalls'>): unknown }, existingInstall: boolean): boolean {
  if (existingInstall || settings.get().expressiveCalls !== undefined) return false;
  settings.update({ expressiveCalls: true });
  return true;
}
