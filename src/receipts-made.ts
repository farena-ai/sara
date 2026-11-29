// T91 (B5): "I made / built / drew / rendered you a <thing>" is checked against the receipts of the
// tools that make that kind of thing. A web page from make_document backs "I built it as one HTML
// file"; a document does not back "I made you a video", and nothing backs it when no tool ran.
//
// Kinds: document (files, pages, PDFs, spreadsheets, slides), code (scripts, apps, shaders), picture,
// video and audio. Documents and code are backed by any tool that writes something (as the older
// write check was), except tools that only make pictures, video or sound; pictures, video and sound
// need a tool of their own kind (by name), a command that makes media, run_code, or an add-on tool.
// Title or file name: a thing made in an EARLIER turn backs a recap that names it ("the Event Horizon
// page I made"). Code shown in the reply itself backs "here's the script I wrote".
import { effectOf, toolChanges } from './tools/effects.ts';

export type ThingKind = 'document' | 'code' | 'picture' | 'video' | 'audio';

export interface MadeReceipt {
  name: string;
  status: 'ok' | 'error' | 'denied';
  args: Record<string, unknown>;
  output: string;
}

export interface MadeClaim {
  /** The kinds of thing the sentence says she made (a specific kind wins over a bare "file"). */
  kinds: ThingKind[];
  /** The words that named the first thing ("short video"), for the note to her. */
  thing: string;
}

/** First person, past or perfect: "I made", "I've just built", "I went ahead and rendered". */
export const MAKE_VERB =
  /\b(?:I(?:'ve| have)?|I just|I've just|I went ahead and)\s+(?:also\s+|already\s+|finally\s+|now\s+|quickly\s+)?(made(?!\s+(?:sure|up|a (?:mistake|point|guess|note|decision|choice|plan)|an? (?:effort|attempt)|progress|time|it clear))|built|created|wrote|written|generated|rendered|drew|drawn|painted|designed|put together|composed|recorded|produced|coded|exported|sketched|animated|filmed|shot|whipped up|mocked up|saved)\b/i;
/** "Your video is ready", "the page is saved in your Library", "the clip has been rendered". */
const READY =
  /\b(?:the|your|a|my|this|that)\s+(?:new\s+|little\s+|short\s+)?([\w-]+(?:\s[\w-]+)?)\s+(?:is|are|has been|have been)\s+(?:now\s+|all\s+)?(?:ready|done|finished|rendered|generated|saved|made|built|created|in (?:the|your) library)\b/i;

const NOUNS: [ThingKind, RegExp][] = [
  ['video', /\b(?:videos?|clips?|animations?|movies?|films?|reels?|timelapses?|mp4s?)\b/i],
  ['picture', /\b(?:pictures?|pics?|images?|photos?|drawings?|paintings?|illustrations?|portraits?|sketch(?:es)?|artworks?|renders?|wallpapers?|logos?|posters?|selfies?|comics?|icons?|pngs?|jpe?gs?)\b/i],
  ['audio', /\b(?:songs?|tracks?|tunes?|melod(?:y|ies)|beats?|audio|recordings?|podcasts?|voice (?:notes?|messages?|memos?)|jingles?|soundtracks?|mp3s?)\b/i],
  ['code', /\b(?:scripts?|code|apps?|programs?|functions?|components?|modules?|shaders?|snippets?|plugins?)\b/i],
  ['document', /\b(?:documents?|docs?|pdfs?|word (?:files?|docs?)|spreadsheets?|sheets?|workbooks?|slides?|slide ?decks?|presentations?|decks?|reports?|r[eé]sum[eé]s?|cvs?|invoices?|flyers?|brochures?|handouts?|web ?pages?|pages?|websites?|sites?|landing pages?|html|markdown|csv|live (?:views?|tables?|charts?|checklists?)|web pieces?|files?)\b/i],
];
/** Things she writes right in the chat: "I wrote you a poem" is the poem below, not a file. */
const CHAT_WRITING = /\b(?:poems?|stor(?:y|ies)|letters?|notes? to you|lyrics|haikus?|limericks?|verses?|toasts?|speech(?:es)?|messages?)\b/i;
/** "a web page, not a video", "instead of a picture": what she says she did NOT make. */
const NOT_THING = /\b(?:not|instead of|rather than|no|without)\s+(?:a|an|the|any)?\s*(?:[\w-]+\s+){0,2}?(?:videos?|clips?|animations?|movies?|pictures?|images?|photos?|drawings?|songs?|tracks?|audio|recordings?|scripts?|apps?|documents?|pdfs?|pages?|files?)\b/gi;
/** "If I made a video, ...": a condition in the same clause before the verb. */
const CONDITION = /^(?:if|once|when|whenever|unless|as soon as|after|before|in case)\b/i;

/** The made-thing claim in one sentence, or undefined. Questions, negations and earlier work are the caller's. */
export function madeClaim(sentence: string): MadeClaim | undefined {
  const s = sentence.replace(NOT_THING, ' ');
  const verb = MAKE_VERB.exec(s);
  let rest: string | undefined;
  if (verb) {
    // A condition before the verb in its own clause ("if I made a video, it would...") is not a claim.
    const before = s.slice(0, verb.index).split(/[,;:–—]/).at(-1)!.trim();
    if (CONDITION.test(before)) return undefined;
    rest = s.slice(verb.index + verb[0].length);
    // "I wrote you a poem" is chat writing (unless it went into a file or document).
    if (/^(?:wrote|written|composed)$/i.test(verb[1]) && CHAT_WRITING.test(rest) && !/\b(?:files?|documents?|docs?|pdfs?|pages?|saved)\b/i.test(rest)) return undefined;
    // T93: "I've painted a picture of my night", "I drew a line": figures of speech.
    if (/^(?:painted|drew|drawn|sketched)$/i.test(verb[1]) && /^\s+(?:(?:a|an|the|such a)\s+)?(?:[\w-]+\s+)?(?:picture|portrait|image)\s+of\s+(?:my|your|our|his|her|their|what|how|the way|us|me|you|him|them|it|life)\b|^\s+(?:a|the)\s+line\b/i.test(rest)) return undefined;
    // "saved" alone keeps the older checks (notes, records, documents by number).
    if (/^saved$/i.test(verb[1]) && !NOUNS.slice(0, 3).some(([, re]) => re.test(rest!))) return undefined;
  } else {
    const ready = READY.exec(s);
    if (!ready) return undefined;
    rest = ready[1];
    if (CONDITION.test(s.slice(0, ready.index).split(/[,;:–—]/).at(-1)!.trim())) return undefined;
  }
  // The thing after the verb ("I made you a video"), else before it ("here's the video I made").
  if (!NOUNS.some(([, re]) => re.test(rest!))) rest = s;
  const found: { kind: ThingKind; at: number; word: string }[] = [];
  for (const [kind, re] of NOUNS) {
    const m = re.exec(rest);
    if (m) found.push({ kind, at: m.index, word: m[0] });
  }
  if (!found.length) return undefined;
  const specific = found.filter((f) => !(f.kind === 'document' && /^files?$/i.test(f.word)));
  // "a video file" is a video; "an HTML file" is a document (and code). T93: the first thing she names is
  // what she made; later words describe it ("one HTML file with … film grain" is a page, not a film).
  const first = (specific.length ? specific : found).sort((a, b) => a.at - b.at)[0];
  return { kinds: [first.kind], thing: first.word.toLowerCase() };
}

/** Name words (at a word start: "start_job" is not "art") of tools that make pictures, video or sound. */
const MEDIA_NAME: [ThingKind, RegExp][] = [
  ['picture', /(?:^|_)(?:photo|picture|image|img|selfie|draw|paint|sketch|art|illustrat|comfy|flux|sdxl|diffusion)/i],
  ['video', /(?:^|_)(?:video|clip|anim|movie|comfy|wan|ltx)/i],
  ['audio', /(?:^|_)(?:music|song|audio|voice|speak|tts|sing|sound|comfy|ace_?step|yue)/i],
];
const MEDIA_CMD = /\b(?:ffmpeg|magick|convert|blender|sox|python3?|node|comfy\w*|curl)\b|\.(?:mp4|webm|mov|gif|png|jpe?g|webp|mp3|wav|ogg|flac)\b/i;
const CODE_RUNNERS = new Set(['code', 'run_code', 'shell', 'ssh_run']);

/** The kinds a successful receipt can back. */
export function madeKinds(r: MadeReceipt): Set<ThingKind> {
  const out = new Set<ThingKind>();
  if (r.status !== 'ok') return out;
  const name = r.name;
  // Add-on tools (as before: any add-on call backs an action claim) and code she ran.
  if (name.startsWith('mcp_') || name === 'code' || name === 'run_code') return new Set(['document', 'code', 'picture', 'video', 'audio']);
  if (name === 'shell' || name === 'ssh_run') {
    out.add('document').add('code');
    if (MEDIA_CMD.test(String(r.args.command ?? ''))) out.add('picture').add('video').add('audio');
    return out;
  }
  const media = MEDIA_NAME.filter(([, re]) => re.test(name)).map(([k]) => k);
  if (media.length && effectOf(name) !== 'reads') {
    for (const k of media) out.add(k);
    return out;
  }
  if (toolChanges(name)) out.add('document').add('code');
  // make_document's web page or Markdown is a document and code; its pictures live inside documents.
  return out;
}

/** Titles, names and file names a receipt made ("Event Horizon — A Slow Fall Toward the Light", "index.html"). */
function namesOf(r: MadeReceipt): string[] {
  const out: string[] = [];
  for (const k of ['title', 'name', 'path', 'file', 'filename']) if (typeof r.args[k] === 'string' && r.args[k]) out.push(String(r.args[k]));
  for (const m of String(r.output ?? '').matchAll(/[“"]([^”"\n]{3,120})[”"]/g)) out.push(m[1]);
  return out.map((x) => x.toLowerCase().trim()).filter((x) => x.length >= 4);
}
/** The name part a recap may use: the title before a dash or colon ("Event Horizon"), a file name without its path. */
function namePieces(full: string): string[] {
  const base = full.split(/[\\/]/).at(-1)!;
  return [...new Set([full, base, base.replace(/\.[a-z0-9]{1,5}$/i, ''), full.split(/\s+[—–:-]\s+/)[0]])].filter((x) => x.length >= 4 && /[a-z]/i.test(x));
}

export interface MadeContext {
  receipts: MadeReceipt[];
  prior: MadeReceipt[];
  /** The whole reply: code shown in it backs "here's the script I wrote". */
  reply: string;
}

/** Several lines of content (a list, table, heading or code) after the sentence in the reply. */
function inReplyAfter(reply: string, sentence: string): boolean {
  const flat = reply.replace(/[’ʼ]/g, "'");
  const at = flat.indexOf(sentence.slice(0, 40));
  const after = at >= 0 ? flat.slice(at + sentence.length) : '';
  return after.split('\n').filter((l) => l.trim()).length >= 3 || /^\s*(?:[-*•]|\d+[.)]|#|\|)/m.test(after) || /`{3,}/.test(after);
}

/** Does this turn (or an earlier one that names the same thing) back the made-thing claim? */
export function madeBacked(sentence: string, claim: MadeClaim, cx: MadeContext): boolean {
  const backs = new Set<ThingKind>();
  for (const r of cx.receipts) for (const k of madeKinds(r)) backs.add(k);
  // A script or function shown in the reply itself (not a file she says she saved).
  if (/(`{3,}|~{3,})[\s\S]*?\1/.test(cx.reply) && !/\b(?:files?|saved|[\w-]+\.[a-z]{1,4})\b/i.test(sentence)) backs.add('code');
  // "I made you a quick plan below:" with the list, table or text right after it in the reply.
  if (/(?::\s*$|\bbelow\b|\bhere(?:'s| it is| you go)\b)/i.test(sentence) && inReplyAfter(cx.reply, sentence)) backs.add('document').add('code');
  if (claim.kinds.every((k) => backs.has(k))) return true;
  // A recap of something made earlier, named by its title or file name.
  // Markdown, dashes and slashes around a title do not matter ("**Signal // The Wow Channel**").
  const said = ` ${plainName(sentence)} `;
  return cx.prior.some((r) => {
    const kinds = madeKinds(r);
    return claim.kinds.every((k) => kinds.has(k)) && namesOf(r).some((n) => namePieces(n).some((p) => plainName(p).length >= 4 && said.includes(` ${plainName(p)} `)));
  });
}

// ---------- T91b: things that really exist, looked up in her own stores ----------

/** A thing a sentence names: "Library #1", "document 2", "note #4", "reminder #3", a file name or a title. */
export interface ThingRef {
  kind: 'library' | 'document' | 'note' | 'reminder' | 'file' | 'title';
  id?: number;
  name?: string;
}
/**
 * Her own stores (this companion only), asked by chat.ts: the names of the thing when it exists (a title, a
 * file name), else undefined. Lets a claim about work from another chat or an earlier turn ("in our other
 * chat I built **Event Horizon** (Library #1)") be backed by the thing itself.
 */
export type ThingLookup = (ref: ThingRef) => string[] | undefined;

const NUMBERED = /\b(library|document|doc|note|reminder)\s*(?:#\s*|no\.\s*|number\s*|(?<=library|document|doc)\s)(\d{1,6})\b/gi;
/** **Bold**, __bold__, *italic*, `code`, “quoted”, "quoted", «quoted»: titles as she writes them. */
const TITLED = /\*\*([^*\n]{3,120})\*\*|__([^_\n]{3,120})__|(?<![*\w])\*([^*\n]{3,120})\*(?![*\w])|`([^`\n]{3,120})`|“([^”\n]{3,120})”|"([^"\n]{3,120})"|«([^»\n]{3,120})»/g;
const FILE_NAME = /(?<![\w/.-])[\w-][\w./-]*\.(?:html?|md|txt|pdf|docx?|xlsx?|pptx?|csv|json|js|ts|py|sh|css|png|jpe?g|webp|gif|mp4|webm|mp3|wav)\b/gi;

/** Lowercase words only: markdown, dashes and slashes don't change a title ("Signal // The Wow Channel"). */
export const plainName = (s: string): string => s.toLowerCase().replace(/[’ʼ]/g, "'").replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The things a sentence names (numbered ones, file names, titles). */
export function thingRefs(sentence: string): ThingRef[] {
  const out: ThingRef[] = [];
  for (const m of sentence.matchAll(NUMBERED)) {
    const k = m[1].toLowerCase();
    out.push({ kind: k === 'doc' ? 'document' : (k as ThingRef['kind']), id: Number(m[2]) });
  }
  for (const m of sentence.matchAll(TITLED)) {
    const t = m.slice(1).find((x) => typeof x === 'string')!.trim();
    if (plainName(t).length >= 4) out.push({ kind: 'title', name: t });
  }
  for (const m of sentence.matchAll(FILE_NAME)) out.push({ kind: 'file', name: m[0] });
  return out;
}

const sameName = (a: string, b: string) => {
  const x = plainName(a);
  const y = plainName(b);
  return x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x));
};

/**
 * True when the sentence names at least one thing and every thing it names really exists: each number is
 * found, and each title belongs to one of them (or is found by its title). "Library #3 Pulsar" with no #3,
 * or a title that isn't the numbered thing's, is not backed.
 */
export function namesRealThings(sentence: string, lookup: ThingLookup): boolean {
  const refs = thingRefs(sentence);
  if (!refs.length) return false;
  const known: string[] = [];
  for (const r of refs.filter((x) => x.kind !== 'title')) {
    const names = lookup(r);
    if (!names) return false;
    known.push(...names);
  }
  return refs.filter((x) => x.kind === 'title').every((t) => known.some((n) => sameName(n, t.name!)) || Boolean(lookup(t)?.length));
}

/**
 * T91b: the sentence names a numbered thing ("Library #3", "document 4", "note #2") that is not in her
 * stores, or a title that is none of the numbered things she names: a made-up receipt.
 */
export function namesMissingThing(sentence: string, lookup: ThingLookup): boolean {
  const refs = thingRefs(sentence);
  const numbered = refs.filter((r) => r.id !== undefined);
  if (!numbered.length) return false;
  const known: string[] = [];
  for (const r of numbered) {
    const names = lookup(r);
    if (!names) return true;
    known.push(...names);
  }
  return refs.filter((r) => r.kind === 'title').some((t) => !known.some((n) => sameName(n, t.name!)));
}
