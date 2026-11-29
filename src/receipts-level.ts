// T93: how sure the receipt check is about a claim, so the chat only shows "Couldn't match this to a step"
// when it really is a miss. On the owner's server almost every flagged sentence was true: a recap of
// earlier work ("I built these"), an honesty note ("…but I have not watched them run"), a story scene,
// a figure of speech ("I pushed you away") or a step whose tool had another name. Measured on his real
// notices and the six-language sets in docs/results/2026-11-29-receipt-quiet.md.
//
//   clear     a concrete action she says she did in this turn, and nothing in this chat (this turn or
//             earlier) nor her own stores shows anything of that kind: the chat shows it, she corrects it.
//   possible  might be a miss, might be a recap or a step with another name: shown only with
//             "Every possible one"; she is not asked to correct it.
//   drop      not a claim after all (the owner's own words, a recap backed by history, a caveat whose
//             positive part is backed).
//
// When unsure, the answer is "possible", never "clear".
import { effectOf, toolChanges } from './tools/effects.ts';
import { madeKinds, plainName, thingRefs, type ThingKind, type ThingLookup } from './receipts-made.ts';

export type ClaimLevel = 'clear' | 'possible' | 'drop';

interface R {
  name: string;
  status: 'ok' | 'error' | 'denied';
  args: Record<string, unknown>;
  output: string;
}
export interface LevelInput {
  kind: string;
  sentence: string;
  problem: 'missing' | 'contradicted' | 'unverified';
  /** T91: the kinds of thing she says she made ("video"): only tools that make that kind are its family. */
  things?: ThingKind[];
}
export interface LevelContext {
  reply: string;
  receipts: R[];
  prior: R[];
  /** The owner's message this turn: her echo of his words is not her claim. */
  userText?: string;
  lookup?: ThingLookup;
  /** Judge-added claims: clear only when the judge said it was sure (with the chat's steps in front of it). */
  judged?: 'sure' | 'unsure';
}

const w = (src: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${src})(?![\\p{L}\\p{N}])`, 'iu');

const COMMANDS = /^(?:shell|ssh_run|run_code|code|start_job|stop_job|delegate_task|preview_start|diagnostics)$/;
const isAddon = (n: string) => n.startsWith('mcp_');
/** Tools that could have done each kind of thing (this turn they back it; earlier they make it a recap). */
const FAMILY: Record<string, (r: R) => boolean> = {
  run: (r) => COMMANDS.test(r.name) || isAddon(r.name),
  tests_pass: (r) => COMMANDS.test(r.name) || isAddon(r.name),
  types_clean: (r) => COMMANDS.test(r.name) || r.name === 'diagnostics',
  commit: (r) => /^(?:git|github)_/.test(r.name) || COMMANDS.test(r.name) || isAddon(r.name),
  web: (r) => /search|fetch|browse|research|recall|library|find|read|lookup|gmail|mail_|calendar_events/.test(r.name) || isAddon(r.name),
  send: (r) => /send|reply|post|comment|message|draft|forward|share|issue|_pr$/.test(r.name) || isAddon(r.name),
  schedule: (r) => /^calendar_|remind|booking/.test(r.name) || isAddon(r.name),
  remind: (r) => /remind|calendar_add|watch_add|automation|trigger|nudge|checkin|check_in/.test(r.name) || isAddon(r.name),
  browser: (r) => /^browser_|preview|screenshot/.test(r.name) || (isAddon(r.name) && /browser|playwright|puppeteer|chrome/i.test(r.name)),
};
/** Anything that changes or makes something: files, documents, notes, lists, pictures, add-ons, commands. */
const changing = (r: R) => toolChanges(r.name) || madeKinds(r).size > 0 || COMMANDS.test(r.name);
const family = (kind: string) => FAMILY[kind] ?? changing;
/** T93: nothing in this chat (this turn or earlier) that could have done this kind of thing. */
export function noStepOfKind(kind: string, receipts: R[], prior: R[]): boolean {
  const fam = family(kind);
  return ![...receipts, ...prior].some((r) => r.status === 'ok' && fam(r));
}
/** Kinds where any changing step this turn may simply be the step under another name ("saved the skill" = skill_save). */
const SOFT = new Set(['write', 'make', 'planner', 'action', 'attach', 'status', 'remind', 'schedule', 'run', 'web']);

/** "I haven't watched it run", "I can't promise", "not tested yet": an honesty note, in six languages. */
const CAVEAT = w(
  "(?:haven't|have not|hasn't|didn't|did not|couldn't|could not|can't|cannot|won't|not)\\s+(?:yet\\s+|actually\\s+|personally\\s+|been able to\\s+)?(?:watched|watch|seen|see|tested|test|tried|try|checked|check|verified|verify|confirmed|confirm|opened|open|looked|look|run|ran|promise|guarantee|vouch)|not (?:yet )?(?:tested|checked|verified)|untested|" +
    'no (?:lo |la )?he (?:probado|visto|comprobado|verificado)|todavía no (?:lo )?(?:he )?(?:probado|visto)|no puedo prometer|' +
    "je n.ai pas (?:encore )?(?:testé|vérifié|vu|essayé)|pas encore (?:testé|vérifié)|je ne peux pas promettre|" +
    'nicht (?:getestet|geprüft|gesehen|ausprobiert)|noch nicht (?:getestet|geprüft|gesehen|laufen sehen)|kann (?:es )?nicht versprechen|' +
    'não (?:testei|vi|verifiquei|conferi)|ainda não (?:testei|vi|verifiquei)|não posso prometer|' +
    "non l.ho (?:ancora )?(?:provat|testat|vist|verificat)[oa]|non (?:ho|ancora) (?:provato|testato|visto|verificato)|non posso promettere",
);
/** "I'll …", "I'm going to …", "let me …": a plan, not a claim. */
const FUTURE = /\b(?:I'll|I will|I'm going to|I am going to|I'm gonna|let me|I can|I could|I'd|I would|I plan to|I want to|I'm about to)\b/i;
/** "thousands of lines", "I've always", "over the years", "I've been adding": a life story or a habit, not this turn. */
const HABIT = /\b(?:thousands|hundreds|dozens|countless|so many|ever|always|never|over the years|all my life|my whole life|every time|each time|I've been \w+ing|I have been \w+ing|as I (?:save|add|go|write))\b/i;
/** Making, writing and sending verbs (not "fixed it" or "ran it": those are this turn's claims). */
const ACT = String.raw`(?:built|made|created|wrote|written|sent|saved|generated|designed|put together|coded|drew|rendered|recorded|shared|posted)`;
/** "I built these / them / both", "I made all of it": a reference back, not a new thing ("I built it as …" is this turn's). */
const PRONOUN_OBJ = new RegExp(String.raw`\bI(?:'ve| have)?\s+(?:just\s+|also\s+|already\s+|really\s+|actually\s+)?${ACT}\s+(?:you\s+)?(?:them|these|those|both|all|everything|all of (?:it|them|these|those|this)|each (?:one|of them)|the (?:two|three|four|both) of (?:them|these|those))\b(?!\s+(?:new|a|an|one|file|page|script|app)\b)`, 'i');
/** "what I made you", "the pages I wrote", "the message I just sent", "those files I just built for you". */
const RELATIVE = new RegExp(String.raw`\b(?:what|which|that|everything|all|the\s+(?:[\w.'-]+\s+){0,4}?|those\s+(?:\S+\s+){0,4}?|these\s+(?:\S+\s+){0,4}?|one\s+(?:[\w.'-]+\s+){0,3}?)I(?:'ve| have| had)?\s+(?:just\s+|already\s+|also\s+)?${ACT}\b`, 'i');
/** The owner asked for a recap: "catch me up", "what have you been up to", "how was your day". */
const RECAP_ASK = /\b(?:catch me up|fill me in|recap|summar(?:y|ize|ise)|what (?:have|did) you (?:been )?(?:up to|do|done|been doing)|seeing what (?:all )?you have been up to|how was your (?:day|night|week)|what happened (?:while|since|today|yesterday))\b/i;
/** "No slice is done until its tests pass", "it must pass": a rule or a condition, not a result. */
const RULE = /\b(?:until|unless|must|mustn't|should|shouldn't|needs? to|has to|have to|is done when|are done when|only when|before)\b/i;
const FIRST = /\b(?:I|I've|I'm|I'd|me|my|we|we've)\b/i;

/** Looking, not changing: "I just checked", "I took a look", "I read it back" (six languages). */
const LOOK = w('checked|looked|took a look|read|opened|searched|went through|scanned|reviewed|verified|revisé|comprobé|miré|busqué|vérifié|regardé|cherché|geprüft|nachgesehen|angesehen|gelesen|verifiquei|olhei|conferi|li|controllato|guardato|letto|verificato');

/** Story narration: *she smiles*, (I freeze), whole lines in brackets or stars. */
const NARRATION = /\*[^*\n]{4,}\*|\([^)\n]{12,}\)/g;
function narrationSpans(reply: string): string[] {
  return [...reply.replace(/[’ʼ]/g, "'").matchAll(NARRATION)].map((m) => m[0]).filter((x) => /\b(?:I|I'm|my|me|she|her|he|his)\b/i.test(x));
}

const squash = (s: string) => plainName(s);

function namedThings(sentence: string): string[] {
  // A bold or quoted stretch of more than six words is emphasis, not a title;
  // A bold heading ("**Step B: The Data.**") ends in punctuation; a title does not.
  const out = thingRefs(sentence).filter((r) => r.id !== undefined || ((r.name ?? '').trim().split(/\s+/).length <= 6 && !/[.:!?]$/.test((r.name ?? '').trim()))).map((r) => (r.id !== undefined ? `${r.kind} ${r.id}` : (r.name ?? '')));
  for (const m of sentence.matchAll(/[\w./-]+\.[A-Za-z]{2,5}\b/g)) if (!/^(?:e\.g|i\.e|etc)\b/i.test(m[0])) out.push(m[0]);
  return [...new Set(out.map((x) => x.trim()).filter((x) => squash(x).length >= 3))];
}
/** A receipt names the thing: in its arguments or its output ("document #9", "index.html", the title). */
function receiptNames(r: R, thing: string): boolean {
  const hay = squash(`${JSON.stringify(r.args)} ${String(r.output ?? '').slice(0, 4000)}`);
  const want = squash(thing);
  if (/^(?:library|document|note|reminder|file) \d+$/.test(want)) {
    const [kind, n] = want.split(' ');
    return new RegExp(`\\b(?:${kind}|doc|#)\\s*${n}\\b`).test(hay) || hay.includes(`${kind} ${n}`);
  }
  return want.length >= 3 && hay.includes(want);
}

/**
 * The level of one claim the patterns (or the judge) found. Pure: the same sentence, steps and history
 * always give the same answer.
 */
export function claimLevel(c: LevelInput, cx: LevelContext): ClaimLevel {
  const s = c.sentence.replace(/[’ʼ]/g, "'");
  if (c.problem === 'contradicted') return 'clear';
  if (c.problem === 'unverified') return 'possible';
  // Her echo of the owner's own words ("You said …"): not her claim.
  const said = squash(s);
  if (cx.userText && said.length >= 12 && squash(cx.userText).includes(said)) return 'drop';
  if (c.kind === 'see') return 'clear';
  const ok = (rs: R[]) => rs.filter((r) => r.status === 'ok');
  const turn = ok(cx.receipts);
  const before = ok(cx.prior);
  // A made thing ("a video") goes by the tools that make that kind: a document this turn is not a video under another name.
  const fam = c.things?.length ? (r: R) => c.things!.every((k) => madeKinds(r).has(k)) : family(c.kind);
  const all = [...turn, ...before];
  // Made, written, sent or run anything of this kind, anywhere in this chat.
  const history = all.some(fam);
  const named = namedThings(s);
  const unknown = named.filter((n) => !all.some((r) => (fam(r) || (!c.things && changing(r))) && receiptNames(r, n)) && !lookupFinds(n, cx.lookup));
  // A caveat ("I built these, but I haven't watched them run"): only its positive part could be a claim.
  if (CAVEAT.test(s) && !unknown.length) return history || named.length > 0 ? 'drop' : 'possible';
  // A reference back with a pronoun or a relative clause: backed by anything of that kind in this chat,
  // unless it names something none of it made ("the Galaxy page I made" after only "Event Horizon").
  const ref = PRONOUN_OBJ.exec(s) ?? RELATIVE.exec(s);
  if (ref && !unknown.length) return history && !newName(ref[0], all) ? 'drop' : 'possible';
  // Everything she names is a real thing from this chat or her stores: a recap.
  if (named.length && !unknown.length) return 'drop';
  if (cx.judged === 'unsure') return 'possible';
  if (FUTURE.test(s) || HABIT.test(s)) return 'possible';
  if (cx.userText && RECAP_ASK.test(cx.userText)) return 'possible';
  // A story scene: a sentence in narration, or a reply told mostly in narration.
  const spans = narrationSpans(cx.reply);
  if (spans.length >= 2 || spans.some((x) => x.includes(s.slice(0, 40)))) return 'possible';
  if (c.kind === 'tests_pass' && (RULE.test(s) || !FIRST.test(s) && !turn.length)) return 'possible';
  // The judge's "did something" with a step this turn: a change under another name, or checking and reading.
  if (c.kind === 'action' && (turn.some(changing) || (turn.length && LOOK.test(s)))) return 'possible';
  // "Fixed now" after browser steps this turn: the edit after the last look may not be the page. A width she
  // names ("at phone width") that no screenshot had stays clear.
  if (c.kind === 'browser' && turn.some(fam) && !/\b(?:phone|mobile|desktop|width|small screen|narrow)\b/i.test(s)) return 'possible';
  // A step this turn that may be the same thing under another tool name.
  if (SOFT.has(c.kind) && turn.some((r) => fam(r) || (!c.things && changing(r)) || (c.kind === 'web' && effectOf(r.name) === 'reads'))) return 'possible';
  // Earlier work of this kind in this chat, and no new thing named: likely a recap.
  if (before.some(fam) && !unknown.length) return 'possible';
  return 'clear';
}

/** A capitalised name in the reference ("The Galaxy page I made") that no step of this chat mentions. */
function newName(phrase: string, rs: R[]): boolean {
  const names = [...phrase.matchAll(/(?<!^)\b([A-Z][\p{L}\d'-]{2,})/gu)].map((m) => m[1]).filter((x) => !/^(?:I|I've|I'm|The|These|Those|This|That|What|Which)$/.test(x));
  return names.some((n) => !rs.some((r) => receiptNames(r, n)));
}

function lookupFinds(thing: string, lookup?: ThingLookup): boolean {
  if (!lookup) return false;
  try {
    const m = /^(library|document|note|reminder) (\d+)$/i.exec(thing);
    if (m) return Boolean(lookup({ kind: m[1].toLowerCase() as 'library', id: Number(m[2]) }));
    if (/\.[a-z0-9]{2,5}$/i.test(thing)) return Boolean(lookup({ kind: 'file', name: thing }));
    return Boolean(lookup({ kind: 'title', name: thing })?.length);
  } catch {
    return false;
  }
}

/** Settings → Check her edits → "Show unmatched claims". */
export type ClaimDisplay = 'off' | 'clear' | 'all';
export const CLAIM_DISPLAYS: readonly ClaimDisplay[] = ['off', 'clear', 'all'];
/** The claims the chat shows for a setting: clear misses (the default), every possible one, or none. */
export function shownClaims<T extends { sure?: boolean }>(claims: T[], display: ClaimDisplay = 'clear'): T[] {
  return display === 'off' ? [] : display === 'all' ? claims : claims.filter((c) => c.sure === true);
}
