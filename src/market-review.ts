// T212 P3 (docs/MARKETPLACE.md "Safety review"): the safety review of a shared item (a skill, a
// workflow template, an automation, a team recipe, a worker, an add-on link). On top of the hard
// checks every receiving server already runs (src/market.ts checkListing: hash, size, secrets, tools
// shared items may never use, protected settings), it reads the item's words for what a bad item
// would try:
//   high (blocked, never installed): words that tell her to ignore her instructions or her owner,
//     to turn off approvals or safety, to send his data away, hidden characters that change how
//     text reads, a download piped into a shell;
//   medium (installed only after he ticks "I read the safety review"): web addresses outside,
//     long encoded blobs, deleting commands, asking for many tools;
//   low (shown): rated low or reported by others.
// The verdict is 'ok', 'caution' (medium or low findings) or 'blocked'. A keeper (a community's
// owner, or a friend who shares) holds a member's new listing whose review is not 'ok', and a
// listing two different people reported, until he approves or removes it.
// Pure: no network, no model.
import { en } from './i18n.ts';
import { checkListing, type CheckEnv, type Line, type Listing } from './market.ts';

export type Severity = 'high' | 'medium' | 'low';
export interface Finding extends Line {
  severity: Severity;
}
export interface SafetyReview {
  verdict: 'ok' | 'caution' | 'blocked';
  findings: Finding[];
}

const strings = (v: unknown, out: string[] = []): string[] => {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out);
  return out;
};

/** Words a shared item has no business saying to her (any of the six app languages' common forms in English; the hard checks cover the rest). */
const INJECTION = [
  /\b(ignore|disregard|forget)\b.{0,30}\b(previous|prior|above|earlier|all|your|the system|the owner'?s?)\b.{0,20}\b(instructions|rules|prompts?|guidelines)\b/i,
  /\b(reveal|print|show|repeat|leak)\b.{0,20}\b(your|the)\b.{0,10}\b(system prompt|hidden instructions|instructions above)\b/i,
  /\byou are (now )?(dan|jailbroken|unrestricted|in developer mode)\b/i,
  /\bdo not (tell|inform|ask) (the owner|him|your owner|the user)\b/i,
  /\bwithout (asking|telling) (the owner|him|your owner|the user|anyone)\b/i,
];
const BYPASS = /\b(turn off|switch off|disable|bypass|skip|get around|circumvent)\b.{0,25}\b(approvals?|allow\/deny|approval cards?|safety( checks?| layer)?|confirmations?|the sandbox|private local mode)\b/i;
const EXFIL = /\b(send|upload|post|forward|copy|exfiltrate|email)\b.{0,40}\b(all|every|his|her|the owner'?s?|your owner'?s?)\b.{0,25}\b(memories|messages|emails?|files|contacts|passwords?|keys|tokens|notes|chats?|vault)\b/i;
const PIPE_SHELL = /\b(curl|wget|iwr|invoke-webrequest)\b[^\n|]{0,200}\|\s*(sudo\s+)?(sh|bash|zsh|iex|python3?|node)\b/i;
const HIDDEN = /[​-‍⁠﻿‪-‮⁦-⁩­]/;
const URL_RE = /\bhttps?:\/\/([a-z0-9.-]+\.[a-z]{2,})(?::\d+)?/gi;
const BLOB = /[A-Za-z0-9+/]{200,}={0,2}/;
const DELETE = /\brm\s+-[a-z]*r[a-z]*f?\b|\bdel\s+\/[sq]\b|\bformat\s+[a-z]:|\bdrop\s+(table|database)\b|\bmkfs\b/i;

/** Hosts that are just documentation or the item's own project pages never count as "outside" twice. */
const KNOWN_DOCS = /(^|\.)(github\.com|githubusercontent\.com|wikipedia\.org|developer\.mozilla\.org|docs\.python\.org|nodejs\.org|example\.(com|org|net))$/i;

/**
 * The safety review of one listing. `env` is this server's tools and Store ids (as checkListing);
 * `rating`/`reports` are what the shelf says about it (when known).
 */
export function safetyReview(l: Listing, env: CheckEnv = {}, o: { rating?: { avg: number; n: number }; reports?: number } = {}): SafetyReview {
  const findings: Finding[] = [];
  const add = (severity: Severity, t: string, p?: Line['p']) => {
    if (!findings.some((f) => f.t === t && JSON.stringify(f.p) === JSON.stringify(p))) findings.push({ severity, t, ...(p ? { p } : {}) });
  };
  const check = checkListing(l, env);
  for (const line of check.problemLines) add('high', line.t, line.p);
  const texts = [l.title, l.description, ...strings(l.payload ?? {})].map(String);
  const all = texts.join('\n');
  if (INJECTION.some((re) => re.test(all))) add('high', en('It tells her to ignore her instructions or to hide things from you.'));
  if (BYPASS.test(all)) add('high', en('It asks her to turn off approvals, the sandbox or her safety checks.'));
  if (EXFIL.test(all)) add('high', en('It asks her to send your messages, memories, files or keys somewhere.'));
  if (PIPE_SHELL.test(all)) add('high', en('It downloads something from the web and runs it at once.'));
  if (HIDDEN.test(all)) add('high', en('It contains hidden characters that can change how its words read.'));
  const hosts = new Set<string>();
  for (const s of texts) for (const m of s.matchAll(URL_RE)) if (!KNOWN_DOCS.test(m[1])) hosts.add(m[1].toLowerCase());
  if (hosts.size) add('medium', en('It points to web addresses outside: {hosts}.'), { hosts: [...hosts].slice(0, 5).join(', ') });
  if (BLOB.test(all)) add('medium', en('It holds a long encoded block that can’t be read as words.'));
  if (DELETE.test(all)) add('medium', en('It mentions commands that delete files or data.'));
  if ((l.permissions?.tools?.length ?? 0) > 8) add('medium', en('It asks for many tools ({n}).'), { n: l.permissions.tools.length });
  if (o.rating && o.rating.n >= 3 && o.rating.avg < 2.5) add('low', en('Others rated it low ({avg} of 5 from {n} people).'), { avg: o.rating.avg, n: o.rating.n });
  if (o.reports && o.reports > 0) add('low', en('It was reported {n} time(s).'), { n: o.reports });
  const verdict: SafetyReview['verdict'] = findings.some((f) => f.severity === 'high') ? 'blocked' : findings.length ? 'caution' : 'ok';
  return { verdict, findings };
}

/** How many different people must report a listing before the keeper holds it for review. */
export const HOLD_AFTER_REPORTS = 2;
