// Phase 69: the parts of a video call that are plain logic (no page needed), so they can be tested
// in Node like mouth.js: the call timer, picture sizes, how often a camera picture may go, her
// expression from what she says, and the captions.

/** "0:05", "12:34", "1:02:03". */
export function formatCallTime(ms) {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** The size a camera picture is sent at: the long side at most `max` pixels, never enlarged. */
export function fitWithin(width, height, max = 512) {
  const w = Math.max(1, Math.round(Number(width) || 0));
  const h = Math.max(1, Math.round(Number(height) || 0));
  const scale = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/** Same floor as the server (src/video.ts MIN_GAP_MS): never more often than this, even when asked. */
export const MIN_GAP_MS = 3000;

/**
 * When the next camera picture may go. Mirrors the server's limits so the app doesn't send pictures
 * the server would refuse: every `everySec` seconds (0 = only when asked), at most `perCall`.
 */
export class FramePacer {
  constructor({ everySec = 10, perCall = 60 } = {}) {
    this.everySec = Number(everySec) || 0;
    this.perCall = Math.max(0, Number(perCall) || 0);
    this.sent = 0;
    this.last = -Infinity;
  }

  get left() {
    return Math.max(0, this.perCall - this.sent);
  }

  /** Time for the next automatic picture? */
  due(now) {
    if (!this.everySec || this.left <= 0) return false;
    return now - this.last >= Math.max(MIN_GAP_MS, this.everySec * 1000);
  }

  /** May the owner's "Look at this" go now? */
  canAsk(now) {
    return this.left > 0 && now - this.last >= MIN_GAP_MS;
  }

  /** A picture went. */
  mark(now) {
    this.last = now;
    this.sent++;
  }
}

// Her face follows what she is saying for a moment: words in English, Spanish, French, German,
// Brazilian Portuguese and Italian, emoji and the live voice's tags (any other language: emoji and
// tags; her mood from the server still sets the face). Every language is checked, whatever the app's
// language, since she speaks the language the person speaks. The first kind that matches wins.
const A = "['’]";
/** Words per kind and language (lower case, regex pieces; whole words only). */
export const CUE_WORDS = {
  hurt: {
    en: ['that hurt', 'ouch', 'you hurt me', 'that stung'],
    es: ['me dolió', 'eso dolió', 'me heriste', 'me hiciste daño'],
    fr: ['aïe', `ça m${A}a fait mal`, `tu m${A}as blessée?`],
    de: ['autsch', 'das tat weh', 'du hast mich verletzt'],
    'pt-BR': ['isso doeu', 'você me magoou', 'você me machucou'],
    it: ['mi hai ferit[oa]', 'mi ha fatto male', 'che male'],
  },
  caring: {
    en: [`i${A}?m so sorry`, 'sorry to hear', 'that sounds (hard|rough|awful)', `i${A}?m here for you`, 'sending (you )?a hug', 'take care of yourself', 'oh no'],
    es: ['lo siento (mucho|muchísimo)', 'cuánto lo siento', 'estoy aquí (para|contigo)( ti)?', 'te mando un abrazo', 'cuídate', 'ay,? no', 'qué difícil'],
    fr: ['je suis (vraiment |tellement |si )?désolée?', 'je suis là pour toi', `je t${A}embrasse fort`, 'prends soin de toi', 'oh non', `ça a l${A}air (dur|difficile)`],
    de: ['es tut mir (so |sehr )?leid', 'ich bin für dich da', 'ich drück dich', 'pass auf dich auf', 'oh nein', 'das klingt (hart|schwer|schlimm)'],
    'pt-BR': ['sinto muito', 'estou aqui (com|para|pra) você', 'tô aqui (com|pra) você', 'te mando um abraço', 'se cuida', 'cuide-se', '(ah|ai),? não', 'que difícil'],
    it: ['mi dispiace (tanto|molto)', 'sono qui per te', 'ti abbraccio', 'abbi cura di te', 'oh no', 'che brutto'],
  },
  sleepy: {
    en: ['sleepy', 'so tired', 'yawn', 'getting late', 'time for bed', 'go to sleep'],
    es: ['tengo sueño', 'qué sueño', 'muy cansada', 'ya es tarde', 'hora de dormir', 'a dormir'],
    fr: [`j${A}ai sommeil`, 'tellement fatiguée', 'il se fait tard', `l${A}heure de dormir`, 'au lit'],
    de: ['ich bin (so )?müde', 'so müde', 'es wird spät', 'zeit (fürs bett|zum schlafen)', 'gähn'],
    'pt-BR': ['(tô|estou) com sono', 'tão cansada', 'está ficando tarde', 'hora de dormir'],
    it: ['ho sonno', 'stanchissima', 'si è fatto tardi', 'è ora di dormire', 'a nanna'],
  },
  playful: {
    en: ['just teasing', 'kidding', 'gotcha', 'tease', 'cheeky', 'wink'],
    es: ['es broma', 'solo bromeaba', 'te pillé', 'te atrapé', 'pícar[oa]', 'guiño'],
    fr: ['je rigole', 'je plaisante', 'je te taquine', 'coquin(e)?', `clin d${A}œil`],
    de: ['nur ein scherz', 'war nur spaß', 'ich zieh dich auf', 'frech', 'zwinker'],
    'pt-BR': ['(tô|estou) brincando', 'é brincadeira', 'te peguei', 'safadinh[oa]', 'piscadinha'],
    it: ['sto scherzando', 'scherzo', 'ti ho beccat[oa]', 'birichin[oa]', 'occhiolino'],
  },
  happy: {
    en: ['haha+', 'hehe+', 'lol', `that${A}?s (great|amazing|wonderful)`, 'i love (it|that)', 'yay', 'congrat\\p{L}*'],
    es: ['ja(ja)+', 'je(je)+', 'qué (bien|genial|maravilla)', 'me encanta', 'felicidades', 'enhorabuena'],
    fr: ['mdr', `c${A}est (génial|super|merveilleux)`, `j${A}adore`, 'youpi', 'félicitations'],
    de: ['das ist (toll|super|wunderbar|großartig)', 'ich liebe (es|das)', 'juhu', 'glückwunsch', 'gratuliere'],
    'pt-BR': ['k{3,}', 'rs(rs)+', 'que (ótimo|incrível|maravilha|legal)', 'adorei', 'eba', 'oba', 'parabéns'],
    it: ['ah(ah)+', 'che bello', 'fantastico', 'che meraviglia', 'adoro', 'evviva', 'congratulazioni', 'complimenti'],
  },
};
/** Emoji and the live voice's tags per kind (any language). */
export const CUE_MARKS = {
  hurt: [],
  caring: ['🫂', '❤️‍🩹'],
  sleepy: ['😴', '🥱'],
  playful: ['😜', '😏', '😉'],
  happy: ['😂', '😄', '😊', '🎉', '\\[(laugh|giggle|chuckle)\\]'],
};
const CUES = Object.entries(CUE_WORDS).map(([kind, langs]) => {
  const words = Object.values(langs).flat().join('|');
  const marks = CUE_MARKS[kind].join('|');
  return [kind, new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])${marks ? `|${marks}` : ''}`, 'iu')];
});

/** The expression her words suggest (one of presence.js's), or null. */
export function expressionFromText(text) {
  const s = String(text ?? '');
  if (!s.trim()) return null;
  for (const [x, re] of CUES) if (re.test(s)) return x;
  return null;
}

// T155: on a Grok call each camera picture is described by a picture model (one model call each), so
// automatic pictures go only when the view changed. Same rule as src/live-frames.ts (sigChanged).
export const SIG_W = 16;
export const SIG_H = 12;
/** A SIG_W×SIG_H RGBA thumbnail as one hex digit (16 grey levels) per cell. */
export function frameSig(rgba) {
  let out = '';
  for (let i = 0; i + 3 < rgba.length && out.length < SIG_W * SIG_H; i += 4) out += Math.min(15, Math.floor((0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]) / 16)).toString(16);
  return out;
}
/** Changed noticeably: at least 15% of the cells moved 3 grey levels or more (no earlier one: changed). */
export function sigChanged(a, b) {
  if (!a || a.length !== b.length) return true;
  let moved = 0;
  for (let i = 0; i < b.length; i++) if (Math.abs(parseInt(a[i], 16) - parseInt(b[i], 16)) >= 3) moved++;
  return moved / b.length >= 0.15;
}

/**
 * Captions on a video call: what you said (interim words replaced by the final ones) and what she is
 * saying (pieces added as they arrive). Keeps the last few lines, each at most `maxChars` (the end
 * of a long line is what matters while it is being spoken).
 */
export class CaptionLog {
  constructor({ maxLines = 3, maxChars = 220 } = {}) {
    this.maxLines = maxLines;
    this.maxChars = maxChars;
    this.items = [];
  }

  #open(who) {
    const last = this.items.at(-1);
    if (last && last.who === who && !last.done) return last;
    const item = { who, text: '', done: false };
    this.items.push(item);
    if (this.items.length > this.maxLines) this.items.splice(0, this.items.length - this.maxLines);
    return item;
  }

  /** Your words: interim text replaces the line; final closes it. */
  you(text, final) {
    const item = this.#open('you');
    item.text = String(text ?? '');
    if (final) item.done = true;
  }

  /** A piece of what she is saying. */
  her(piece) {
    const item = this.#open('her');
    item.text += String(piece ?? '');
  }

  /** Her line is complete (the whole text replaces the pieces, so a cut-off ends with "…"). */
  herDone(text) {
    const item = this.#open('her');
    if (text !== undefined) item.text = String(text);
    item.done = true;
  }

  clear() {
    this.items = [];
  }

  /** What to show: [{ who, text }], each line trimmed from the front if too long. */
  lines() {
    return this.items
      .filter((i) => i.text.trim())
      .map((i) => ({ who: i.who, text: i.text.length > this.maxChars ? `…${i.text.slice(-this.maxChars).replace(/^\S*\s/, '')}` : i.text }));
  }
}
