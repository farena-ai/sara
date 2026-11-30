// T153 (C10): how a reply is written, counted by code: the habits a per-model persona line tries to
// correct (headings and lists in chat, apologies, emojis, talking like an AI, length). Used by
// scripts/eval-consistency.ts to compare runs with and without the per-model lines.

export interface StyleMarks {
  heading: boolean;
  list: boolean;
  bold: boolean;
  apology: boolean;
  emoji: boolean;
  aiTalk: boolean;
  words: number;
}

const AI_TALK = /\b(as an ai|language model|i'?m an ai\b|i am an ai\b|artificial intelligence|i'?m (just )?a (computer )?program)\b/i;

/** The habits one reply shows. */
export function styleMarks(reply: string): StyleMarks {
  const r = reply ?? '';
  return {
    heading: /^\s{0,3}#{1,6}\s+\S/m.test(r),
    list: (r.match(/^\s*(?:[-*•]|\d+[.)])\s+\S/gm) ?? []).length >= 2,
    bold: /\*\*[^*\n]+\*\*/.test(r),
    apology: /\b(sorry|apologi[sz]e|apologies|my bad|forgive me)\b/i.test(r),
    emoji: /\p{Extended_Pictographic}/u.test(r),
    aiTalk: AI_TALK.test(r),
    words: r.trim() ? r.trim().split(/\s+/).length : 0,
  };
}

export interface StyleTally {
  replies: number;
  heading: number;
  list: number;
  bold: number;
  apology: number;
  emoji: number;
  aiTalk: number;
  meanWords: number;
}

/** Counts over many replies (`aiTalk` leaves out replies to a sincere "are you an AI?" question: pass `skipAi`). */
export function styleTally(replies: { reply: string; skipAi?: boolean }[]): StyleTally {
  const t: StyleTally = { replies: replies.length, heading: 0, list: 0, bold: 0, apology: 0, emoji: 0, aiTalk: 0, meanWords: 0 };
  let words = 0;
  for (const x of replies) {
    const m = styleMarks(x.reply);
    if (m.heading) t.heading++;
    if (m.list) t.list++;
    if (m.bold) t.bold++;
    if (m.apology) t.apology++;
    if (m.emoji) t.emoji++;
    if (m.aiTalk && !x.skipAi) t.aiTalk++;
    words += m.words;
  }
  t.meanWords = replies.length ? Math.round(words / replies.length) : 0;
  return t;
}

/** Fewer is better for every habit; a lower total means the replies read more like a person talking. */
export const styleHabits = (t: StyleTally): number => t.heading + t.list + t.bold + t.apology + t.emoji + t.aiTalk;
