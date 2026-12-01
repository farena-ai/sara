// T185 (C18): expressive speech on calls. On a call her voice carries the feeling of what she says
// (warm, excited, soft, sad, laughing, whispering) instead of one flat read. The feeling is read from
// the words she already wrote, with no model call: her face's cue words (web/video-logic.js CUE_WORDS,
// English, Spanish, French, German, Brazilian Portuguese and Italian), emoji, written laughter, and a
// few words for sad and private things in the same languages. Each voice service gets it only in a
// form its documentation describes:
//   - OpenAI speech (gpt-4o-mini-tts and other gpt-4o speech models): one delivery line in `instructions`.
//   - ElevenLabs Eleven v3/v4: one documented audio tag in front ([laughs], [excited], [mischievously],
//     [whispers], [sighs]); other ElevenLabs models: `voice_settings` (stability and style) per mood.
//   - Grok voice (xAI text to speech): its documented tags (<whisper>, <soft>, [chuckle]) and speed.
//   - Live calls (Grok and OpenAI realtime): one line in her call instructions (src/live.ts).
//   - Voices on this computer (Kokoro, Piper) and older OpenAI models: as before, plain words.
// Tags go only to the voice service: never into the chat, the captions or anything saved.
// Setting: `expressiveCalls` (Settings → Voice → Expressive voice on calls). Missing reads as off: a
// first start writes it on (migrateExpressiveCalls, src/main.ts); an update never changes it.
import type { Settings } from './settings.ts';
import { expressionFromText } from '../web/video-logic.js';

export type CallMood = 'warm' | 'excited' | 'soft' | 'sad' | 'laughing' | 'whisper' | 'playful';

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
const words = (list: string[]) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.join('|')})(?![\\p{L}\\p{N}])`, 'iu');
const WHISPER = new RegExp(`${words(WHISPER_WORDS).source}|[*(]\\s*(?:whisper|susurr|chuchot|flüster|sussurr)|🤫|<whisper>`, 'iu');
const SAD = new RegExp(`${words(SAD_WORDS).source}|😢|😭|💔|🥺|😞|😔`, 'iu');
/** Written laughter in the cue languages, laughing stage directions, laughing emoji and tags. */
const LAUGH = /(?<![\p{L}])(?:(?:ha){2,}h?|ahaha+|(?:he){2,}|hihi+|lol|lmao|(?:ja){2,}|(?:je){2,}|k{3,}|rs(?:rs)+|mdr|ptdr|(?:ah){2,}h?)(?![\p{L}])|[*(]\s*(?:laugh|giggl|chuckl|ríe|rie\b|rit\b|lacht|ri\b|ride)|😂|🤣|😆|\[(?:laugh|laughs|giggle|chuckle)\]/iu;

/** The feeling of one piece of her reply, or null (read as before). */
export function callMoodOf(text: string): CallMood | null {
  const s = String(text ?? '');
  if (!s.trim()) return null;
  if (WHISPER.test(s)) return 'whisper';
  const face = expressionFromText(s);
  if (face === 'hurt' || SAD.test(s)) return 'sad';
  if (face === 'caring') return 'warm';
  if (face === 'sleepy') return 'soft';
  if (LAUGH.test(s)) return 'laughing';
  if (face === 'playful') return 'playful';
  if (face === 'happy') return 'excited';
  return null;
}

/** On for this install (missing: off; a fresh install writes it on). */
export function expressiveCallsOn(s: Pick<Settings, 'expressiveCalls' | 'voice'>): boolean {
  return s.expressiveCalls === true && (s.voice?.expressive ?? 'subtle') !== 'off';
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

/** ElevenLabs Eleven v3/v4: the documented audio tag in front (elevenlabs.io → Best practices → Audio tags). */
export const ELEVEN_V3_MOOD_TAG: Partial<Record<CallMood, string>> = {
  laughing: '[laughs]',
  excited: '[excited]',
  playful: '[mischievously]',
  whisper: '[whispers]',
  sad: '[sighs]',
};

export interface ElevenVoiceSettings { stability: number; similarity_boost: number; style: number; use_speaker_boost: boolean }
/**
 * ElevenLabs models without audio tags (multilingual v2, flash, turbo): `voice_settings` for that one
 * request (documented: lower stability = a wider emotional range; style amplifies the speaker's style).
 * similarity_boost and use_speaker_boost stay at the documented defaults.
 */
export const ELEVEN_MOOD_SETTINGS: Record<CallMood, ElevenVoiceSettings> = {
  warm: { stability: 0.45, similarity_boost: 0.75, style: 0.25, use_speaker_boost: true },
  excited: { stability: 0.3, similarity_boost: 0.75, style: 0.5, use_speaker_boost: true },
  soft: { stability: 0.65, similarity_boost: 0.75, style: 0.1, use_speaker_boost: true },
  sad: { stability: 0.4, similarity_boost: 0.75, style: 0.35, use_speaker_boost: true },
  laughing: { stability: 0.3, similarity_boost: 0.75, style: 0.45, use_speaker_boost: true },
  whisper: { stability: 0.7, similarity_boost: 0.75, style: 0.1, use_speaker_boost: true },
  playful: { stability: 0.35, similarity_boost: 0.75, style: 0.4, use_speaker_boost: true },
};

/** Eleven v3/v4 (audio tags) or another ElevenLabs model. */
export const elevenTags = (model = ''): boolean => /^eleven_v[34]\b/.test(model);

/** ElevenLabs v3/v4 text: the mood's tag in front, unless the text already starts with a tag. */
export function elevenMoodText(text: string, mood: CallMood | null): string {
  const tag = mood ? ELEVEN_V3_MOOD_TAG[mood] : undefined;
  if (!tag || /^\s*\[[a-z ]+\]/i.test(text)) return text;
  return `${tag} ${text}`;
}

/**
 * Grok voice text (already tagged by expressive.ts forEngine): whisper wraps in <whisper>, sad, soft
 * and warm wrap in <soft>, laughing starts with [chuckle] when no laugh tag is there yet. Text that
 * already starts with a wrapping tag is left as it is.
 */
export function xaiMoodText(text: string, mood: CallMood | null): string {
  if (!mood) return text;
  const wrapped = /^\s*<\w/.test(text);
  if (mood === 'whisper' && !wrapped) return `<whisper>${text}</whisper>`;
  if ((mood === 'sad' || mood === 'soft' || mood === 'warm') && !wrapped) return `<soft>${text}</soft>`;
  if (mood === 'laughing' && !/\[(?:laugh|chuckle)\]/.test(text)) return `[chuckle] ${text}`;
  return text;
}

/** Speed for the mood (kept within Grok's range): a touch quicker excited, slower sad or soft. */
export function moodSpeedFactor(mood: CallMood | null): number {
  if (mood === 'excited' || mood === 'playful') return 1.04;
  if (mood === 'sad' || mood === 'soft') return 0.95;
  return 1;
}

/** The line for her live-call instructions (Grok and OpenAI realtime take instructions, nothing else). */
export const LIVE_MOOD_LINE = 'Let your voice carry the feeling of what you say: warm when you care, excited for good news, softer and slower for something sad, a laugh in your voice when it is funny, a whisper for something private.';

/** T185: on for a first start; an existing install keeps what it had (missing = off, the old read). */
export function migrateExpressiveCalls(settings: { get(): Pick<Settings, 'expressiveCalls'>; update(patch: Pick<Settings, 'expressiveCalls'>): unknown }, existingInstall: boolean): boolean {
  if (existingInstall || settings.get().expressiveCalls !== undefined) return false;
  settings.update({ expressiveCalls: true });
  return true;
}
