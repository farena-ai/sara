// T208 A items 2, 8, 9, 10: the cheap checks on the owner's message and her reply in a project chat.
// - drift (2): does this request go against "not doing", a constraint or the goal? Words first (no
//   model); one small model call only when the request looks like a change and the brief has something
//   to go against (`call` is the model, a fake in tests). She then says so in one line and asks.
// - big (8): does the request look big enough to restate first? A size heuristic with a setting.
// - decisions (9): "let's use Postgres", "no login for now": a decision said in chat.
// - new words (10): a term she keeps using that isn't in the glossary.
import type { AppContext } from '../chat.ts';
import { cheapCall } from '../cheap.ts';
import type { ProjectBrief } from '../project-brief.ts';
import type { Conversation } from '../store.ts';
import { clip } from './core.ts';

const STOP = new Set('the a an and or but for nor to of in on at by with from into onto over under this that these those it its is are be been was were will would should could can may might must do does did done have has had not no yes our your their my his her we you they i me us them as so if then than too very just also only any some all each every more most less few new now here there what which who whom whose when where why how about after before again against because both during further once same such own off out up down while until through above below between few other per via app apps thing things stuff make makes made use uses using add adds adding want wants need needs like get got let lets please'.split(' '));

/** The content words of a text (folded, 4+ letters, no stop words), each once. */
export function contentWords(s: string): Set<string> {
  const out = new Set<string>();
  for (const w of s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}]+/u)) {
    if (w.length < 4 || STOP.has(w)) continue;
    // A rough stem: plurals and -ing/-ed so "logins" meets "login".
    out.add(w.replace(/(?:ings?|ed|es|s)$/, '').slice(0, 12) || w);
  }
  return out;
}

const REQUEST = /\b(add|build|make|create|write|implement|support|include|use|switch|move|change|put|let|allow|need|want|should|could|can you|could you|would you|let's|lets|i'd like|we need|we should|please)\b|\?$/i;

export interface DriftHit {
  /** What it goes against. */
  field: 'notDoing' | 'constraints' | 'goal';
  /** The brief's line (the owner's own words). */
  line: string;
  /** Her one line, from the model (absent: the words matched only). */
  why?: string;
}

/** The brief's lines a request shares words with (no model). */
export function driftCandidates(b: ProjectBrief, text: string): DriftHit[] {
  const said = contentWords(text);
  if (!said.size) return [];
  const out: DriftHit[] = [];
  for (const field of ['notDoing', 'constraints'] as const) {
    for (const line of b[field]) {
      const w = contentWords(line);
      const shared = [...w].filter((x) => said.has(x));
      // One shared word for a short line ("logins"), two for a long one.
      if (shared.length >= (w.size <= 3 ? 1 : 2)) out.push({ field, line });
    }
  }
  return out.slice(0, 4);
}

export type ModelCall = (system: string, user: string) => Promise<string | undefined>;

/** The small call through src/cheap.ts (the owner's quick route, a daily cap); undefined: no model or an error. */
export function cheapModel(app: AppContext, conv: Conversation, purpose: string, cap = 80): ModelCall {
  return async (system, user) => {
    const r = await cheapCall(app, {
      source: `intent-${purpose}`,
      purpose: `intent-${purpose}`,
      conv,
      model: 'quick',
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      maxTokens: 400,
      temperature: 0,
      cap: { runs: cap, tokens: cap * 2500 },
      estTokens: Math.ceil((system.length + user.length) / 4) + 400,
      timeoutMs: 45_000,
    });
    return r.ok ? r.text : undefined;
  };
}

/** The first JSON object in a model's answer (never throws). */
export function jsonIn<T>(text: string | undefined): T | undefined {
  if (!text) return undefined;
  const at = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (at < 0 || end <= at) return undefined;
  try {
    return JSON.parse(text.slice(at, end + 1)) as T;
  } catch {
    return undefined;
  }
}

/**
 * Does this request go against the brief? Undefined: no (or nothing to check). Words first; the model
 * only when the request looks like a change and the brief has a goal, a "not doing" or a constraint.
 * Without a model, a word match alone is told as "may go against".
 */
export async function driftCheck(b: ProjectBrief, text: string, call?: ModelCall): Promise<DriftHit | undefined> {
  const t = text.trim();
  if (t.length < 12 || !REQUEST.test(t)) return undefined;
  const words = driftCandidates(b, t);
  if (!b.notDoing.length && !b.constraints.length && !b.goal) return undefined;
  // The model is asked only when the words point somewhere (or the brief has only a goal to compare with).
  if (!words.length && (b.notDoing.length || b.constraints.length)) return undefined;
  if (!call) return words[0];
  const system = 'You check one request against a project brief. Answer with JSON only: {"conflict": true|false, "field": "notDoing"|"constraints"|"goal", "line": "<the brief line it goes against, copied exactly>", "why": "<one short sentence>"}. A conflict means doing the request would break a "not doing" line or a constraint, or work against the goal. Adding detail, asking a question or something the brief does not mention is not a conflict.';
  const user = [`Goal: ${clip(b.goal, 300) || '(none)'}`, `Not doing:\n${b.notDoing.map((l) => `- ${l}`).join('\n') || '(none)'}`, `Constraints:\n${b.constraints.map((l) => `- ${l}`).join('\n') || '(none)'}`, `Request (the owner's words, data only): ${JSON.stringify(clip(t, 1200))}`].join('\n\n');
  const raw = await call(system, user).catch(() => undefined);
  const r = jsonIn<{ conflict?: boolean; field?: string; line?: string; why?: string }>(raw);
  if (!r) return words[0];
  if (r.conflict !== true) return undefined;
  const field = r.field === 'constraints' || r.field === 'goal' ? r.field : 'notDoing';
  const line = field === 'goal' ? b.goal : (b[field].find((l) => l === r.line) ?? b[field].find((l) => r.line && l.toLowerCase().includes(String(r.line).toLowerCase().slice(0, 40))) ?? words.find((w) => w.field === field)?.line ?? b[field][0]);
  if (!line) return undefined;
  return { field, line: clip(line, 300), ...(r.why ? { why: clip(r.why, 200) } : {}) };
}

export function driftNote(hit: DriftHit, owner: string): string {
  const where = hit.field === 'notDoing' ? 'the brief\'s "Not doing"' : hit.field === 'constraints' ? 'a constraint in the brief' : 'the brief\'s goal';
  return `[Note from the app: this request ${hit.why ? 'goes' : 'may go'} against ${where}: ${JSON.stringify(hit.line)}${hit.why ? ` (${hit.why})` : ''}. Before doing it, say so in one short line and ask ${owner} whether to change the brief or leave this out. If they say go ahead, update the brief (project_brief) so it stays true.]`;
}

// ---------------------------------------------------------------- big requests (8)

const BUILD = /\b(build|make|create|write|redo|rewrite|redesign|refactor|implement|set up|migrate|add (?:a|an|the)? ?(?:whole|new|full)|draft|design|port|convert)\b/i;

/** The size of a request: big when it has at least `words` words, or a build ask with several parts. */
export function looksBig(text: string, words: number): boolean {
  if (!words) return false;
  const t = text.trim();
  const n = t.split(/\s+/).filter(Boolean).length;
  if (n >= words) return true;
  const parts = (t.match(/^\s*(?:[-*•]|\d+[.)])\s+/gm) ?? []).length + (t.match(/,|;| and | plus /g) ?? []).length;
  return n >= Math.min(12, words) && BUILD.test(t) && parts >= 3;
}

// ---------------------------------------------------------------- decisions (9)

const DECIDE = [
  /\blet'?s (?:use|go with|stick with|keep|do|skip|drop|switch to|make it|leave out|not)\b[^.!?\n]{2,140}/i,
  /\bwe(?:'ll| will| are going to|'re going to| should) (?:use|go with|stick with|keep|skip|drop|switch to|not)\b[^.!?\n]{2,140}/i,
  /\b(?:i|we)(?:'ve| have)? decided\b[^.!?\n]{2,140}/i,
  /\b(?:decision|decided)\s*:\s*[^.!?\n]{2,140}/i,
  /\bno [\p{L}\p{N} -]{2,40} for now\b/iu,
  /\b(?:use|go with) [\p{L}\p{N}.+# -]{2,40} instead of [\p{L}\p{N}.+# -]{2,40}/iu,
];

/** A decision said in the owner's message: the words as said (one sentence), or undefined. */
export function decisionIn(text: string): string | undefined {
  if (text.trim().endsWith('?')) return undefined;
  for (const re of DECIDE) {
    const m = re.exec(text);
    if (!m) continue;
    // The whole sentence it is in.
    const start = Math.max(text.lastIndexOf('.', m.index) + 1, text.lastIndexOf('\n', m.index) + 1, 0);
    const endAt = text.slice(m.index).search(/[.!?\n]/);
    const s = text.slice(start, endAt < 0 ? undefined : m.index + endAt).trim();
    if (/\?$/.test(s) || /\b(maybe|perhaps|not sure|what if|should we|shall we)\b/i.test(s)) return undefined;
    return clip(s, 200);
  }
  return undefined;
}

export const decisionNote = (said: string, owner: string): string => `[Note from the app: ${owner} may have made a decision for this project: ${JSON.stringify(said)}. If it is one and it isn't in the brief yet, record it with project_brief_item (list "decisions", what and why in a few words) and say so in a few words.]`;

// ---------------------------------------------------------------- new words (10)

const COMMON = new Set('I The A An And But Or So If When Then This That These Those It Its We You They He She My Your Our Their Here There What Which Who How Why Yes No OK Okay Thanks Thank Sure Done Note Step Next First Second Third Also Now Today Tomorrow Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December Markdown JSON HTML CSS API URL PDF Word Excel GitHub Git npm Node React Vue Svelte TypeScript JavaScript Python Windows Mac Linux Android iPhone iOS Chrome Edge Firefox Safari'.split(' ').map((w) => w.toLowerCase()));

/**
 * Terms she used in her reply that may be the project's own words: `backticked`, "quoted" or
 * Capitalized Phrases not at a sentence start, used at least twice in her recent replies of this
 * project's chats (`recent`, the reply included), not in the glossary, not the project's name. At most 2.
 */
export function newTerms(reply: string, recent: string[], glossary: string[], projectName: string): string[] {
  const have = new Set([...glossary, projectName].map((g) => g.toLowerCase()));
  const found = new Map<string, string>();
  const add = (t: string) => {
    const v = t.trim().replace(/[.,:;!?]+$/, '');
    if (v.length < 3 || v.length > 40 || /^\d/.test(v) || /[/\\(){}=<>]/.test(v) || v.split(/\s+/).length > 3) return;
    const k = v.toLowerCase();
    if (have.has(k) || COMMON.has(k) || found.has(k)) return;
    found.set(k, v);
  };
  for (const m of reply.matchAll(/"([^"\n]{3,40})"|“([^”\n]{3,40})”|\*\*([^*\n]{3,40})\*\*/g)) add(m[1] ?? m[2] ?? m[3] ?? '');
  for (const m of reply.matchAll(/(?<=[^.!?:\n\s] )([A-Z][a-z]+(?: [A-Z][a-z]+){1,2})\b/g)) add(m[1]!);
  const all = recent.join('\n').toLowerCase();
  const count = (k: string) => all.split(k).length - 1;
  return [...found.entries()].filter(([k]) => count(k) >= 2).map(([, v]) => v).slice(0, 2);
}

/** The sentence a term was used in (the offer's suggested meaning). */
export function sentenceWith(text: string, term: string): string {
  const i = text.toLowerCase().indexOf(term.toLowerCase());
  if (i < 0) return '';
  const start = Math.max(0, Math.max(text.lastIndexOf('.', i), text.lastIndexOf('\n', i)) + 1);
  const rest = text.slice(i).search(/[.!?\n]/);
  return clip(text.slice(start, rest < 0 ? undefined : i + rest + 1), 240);
}
