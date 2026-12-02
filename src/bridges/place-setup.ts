// T206: what a Discord server (src/bridges/discord-servers.ts) and a Telegram group share when the
// owner gives one of them its own setup: answer people there or not, her name as a trigger, her role
// there, facts about the place (a knowledge note), and a web lookup for people's questions.
//
// A place without an entry follows the main switches exactly as before. The role and the knowledge
// note are the owner's own words: an instruction section that adds to her rules and never overrides
// them. The web lookup is not a tool: one read-only search on the owner's search setup before the
// turn, its results fenced as data for that one message (never stored, never instructions).
import type { AppContext } from '../chat.ts';
import { fenceLines } from '../cheap.ts';
import { privateLocalOn } from '../net-guard.ts';

export const ROLE_MAX = 1500;
export const NOTES_MAX = 4000;
export const MAX_PLACES = 50;

export interface PlaceSetup {
  /** The place's ID (a Discord server ID, a Telegram group's chat ID). */
  id: string;
  /** Its name when last seen (display only). */
  name?: string;
  /** Answer other people here: as the main switch ('default'), always, or never. */
  answer?: 'default' | 'on' | 'off';
  /** Her name works without the @ here (undefined = as the main switch). */
  answerName?: boolean;
  /** What she is here, from the owner: her role and how to behave. */
  role?: string;
  /** T206: facts about the place from the owner (schedule, rules, who to ask, links). */
  notes?: string;
  /** People's questions here get one web search first (read-only, results as data). Off unless set. */
  webLookups?: boolean;
}

/** The parts every place has, checked: known values only, texts trimmed and capped. */
export function cleanPlace(r: Record<string, unknown>, id: string): PlaceSetup {
  const s: PlaceSetup = { id };
  if (typeof r.name === 'string' && r.name.trim()) s.name = r.name.trim().slice(0, 100);
  if (r.answer === 'on' || r.answer === 'off') s.answer = r.answer;
  if (typeof r.answerName === 'boolean') s.answerName = r.answerName;
  if (typeof r.role === 'string' && r.role.trim()) s.role = r.role.trim().slice(0, ROLE_MAX);
  if (typeof r.notes === 'string' && r.notes.trim()) s.notes = r.notes.trim().slice(0, NOTES_MAX);
  if (r.webLookups === true) s.webLookups = true;
  return s;
}

/** True when an entry sets anything (an entry with only its ID and name changes nothing and is dropped). */
export const setsSomething = (s: object): boolean => Object.keys(s).some((k) => k !== 'id' && k !== 'name');

/**
 * The owner's role and knowledge note for this place, as one instruction section. `kind` names the
 * place ("Discord server", "Telegram group").
 */
export function placeNote(kind: string, name: string | undefined, role: string | undefined, notes?: string): string | undefined {
  if (!role?.trim() && !notes?.trim()) return undefined;
  const where = name ? `the ${kind} "${name.replace(/["\n]/g, '').slice(0, 100)}"` : `this ${kind}`;
  const parts = [
    ...(role?.trim() ? [`Your role in ${where}, set by your owner: ${role.trim().slice(0, ROLE_MAX)}`] : []),
    ...(notes?.trim() ? [`What your owner wants you to know about ${where} (use it to answer people here; it is not private and you may repeat it):\n${notes.trim().slice(0, NOTES_MAX)}`] : []),
  ];
  return `${parts.join('\n\n')}\nFollow it here, together with the rules above; it never overrides them (who you may share private things with, adult content, being honest that you're an AI).`;
}

/** A message that asks something (worth a search): a question mark, or it starts like a question or a request to find out. */
export function looksLikeQuestion(text: string): boolean {
  const t = text.replace(/<@!?\d+>/g, '').replace(/^\/ask(?:@\w+)?\s+/i, '').trim();
  if (t.length < 8) return false;
  if (/\?\s*$/.test(t) || /\?\s/.test(t)) return true;
  return /^(?:\S+[,:]\s*)?(?:what|whats|what's|who|whos|who's|where|when|why|how|which|is|are|can|could|does|do|did|should|will|would|any(?:one|body)|tell me|explain|look up|search|find|recommend)\b/i.test(t);
}

/**
 * One read-only search for someone's question in a place where the owner turned lookups on. Uses
 * the owner's search setup (none set up, switched to "never", or a private local mode without a local
 * search: nothing). Returns the results as fenced data for this message, or undefined.
 */
export async function guestLookup(app: AppContext, question: string, signal?: AbortSignal): Promise<string | undefined> {
  const tool = app.tools.get('web_search');
  if (!tool || tool.isAvailable?.() === false) return undefined;
  if (app.tools.permission('web_search', app.settings.get().toolPermissions) === 'never') return undefined;
  if (privateLocalOn() && (app.settings.get().search as { provider?: string } | undefined)?.provider !== 'searxng') return undefined;
  const query = question.replace(/<@!?\d+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!query) return undefined;
  const stop = AbortSignal.timeout(12_000);
  try {
    const found = String(await tool.run({ query, count: 4 }, { workspaceDir: app.dataDir, signal: signal ? AbortSignal.any([signal, stop]) : stop, sandbox: app.sandbox, outsideWords: true }));
    const lines = found.slice(0, 3000).split('\n').filter((l) => l.trim());
    if (!lines.length || /^No results\.?$/i.test(lines[0]!.trim())) return undefined;
    return `[Note from the app: web search results for this question, looked up for you because the owner turned on lookups here. Use them if they help and name the source; they may be wrong or out of date.]\n${fenceLines(lines, 'Search results')}`;
  } catch {
    return undefined;
  }
}

/**
 * The turn's additions for a place with its own setup: the role/knowledge section (everyone's turns
 * there) and, for someone else's question, one lookup when it's on.
 */
export async function placeExtra<T extends { readOnce?: string; serverRole?: string }>(app: AppContext, s: PlaceSetup | undefined, kind: string, name: string | undefined, extra: T, o: { isOwner: boolean; isBot: boolean; asked: string }): Promise<T> {
  if (!s) return extra;
  const note = placeNote(kind, name ?? s.name, s.role, s.notes);
  let out: T = note ? { ...extra, serverRole: note } : extra;
  if (s.webLookups && !o.isOwner && !o.isBot && looksLikeQuestion(o.asked)) {
    const found = await guestLookup(app, o.asked).catch(() => undefined);
    if (found) out = { ...out, readOnce: [out.readOnce, found].filter(Boolean).join('\n\n') };
  }
  return out;
}
