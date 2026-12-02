// T205: her Discord bot in more than one server, each with its own setup (Settings → Discord → Servers).
//
// One bot (one per companion, T87) can sit in many servers. Before this, every server got the same
// rules. Now each server may have its own entry: whether she answers people there, the name/@everyone
// triggers, which channels, a role note from the owner ("the guild's helper: answer WoW questions"),
// and an optional web lookup for people's questions. A server without an entry follows the main
// switches exactly as before, so an update changes nothing for anyone (test/t205-discord-servers.test.ts).
//
// Guests still get no tools. The web lookup is not a tool: when it's on for a server and someone asks
// a question there, the app runs one read-only search on the owner's search setup before the turn and
// hands her the results as fenced data for that one message (never stored, never instructions).
import type { AppContext } from '../chat.ts';
import type { DiscordSettings } from './discord.ts';
import { fenceLines } from '../cheap.ts';
import { privateLocalOn } from '../net-guard.ts';
import { en } from '../i18n.ts';

export interface DiscordServer {
  /** The server (guild) ID. */
  id: string;
  /** Its name when last seen (display only). */
  name?: string;
  /** Answer other people here: as the main switch ('default'), always, or never. */
  answer?: 'default' | 'on' | 'off';
  /** Her name works without the @ here (undefined = as the main switch). */
  answerName?: boolean;
  /** @everyone / @here call her here (undefined = as the main switch). */
  answerEveryone?: boolean;
  /** Only these channels (empty = every channel she can see). Threads follow their channel. */
  channelIds?: string[];
  /** What she is here, from the owner: her role and how to behave in this server. */
  role?: string;
  /** People's questions here get one web search first (read-only, results as data). Off unless set. */
  webLookups?: boolean;
}

export const ROLE_MAX = 1500;
export const MAX_SERVERS = 50;
const ID = /^\d{5,25}$/;

/**
 * What the invite link asks for: View Channels, Send Messages, Send Messages in Threads, Embed Links,
 * Attach Files, Read Message History, Add Reactions. Linking a channel to a group chat (Manage
 * Webhooks) is asked for separately, only by someone who uses it.
 */
export const INVITE_PERMISSIONS = 1024 + 2048 + 274_877_906_944 + 16_384 + 32_768 + 65_536 + 64;

/** The link that adds her bot to another server (the owner picks the server on Discord's page). */
export function inviteUrl(appId: string | undefined): string | null {
  if (!appId || !ID.test(appId)) return null;
  return `https://discord.com/oauth2/authorize?client_id=${appId}&scope=bot%20applications.commands&permissions=${INVITE_PERMISSIONS}`;
}

const ids = (v: unknown): string[] =>
  [...new Set((Array.isArray(v) ? v : String(v ?? '').split(/[\s,]+/)).map((x) => String(x).trim()).filter((x) => ID.test(x)))].slice(0, 100);

/** The settings page's list, checked: real IDs, known values, the role note capped; entries that change nothing are dropped. */
export function cleanServers(v: unknown): DiscordServer[] {
  if (!Array.isArray(v)) return [];
  const out: DiscordServer[] = [];
  const seen = new Set<string>();
  for (const raw of v) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const id = String(r.id ?? '').trim();
    if (!ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    const s: DiscordServer = { id };
    if (typeof r.name === 'string' && r.name.trim()) s.name = r.name.trim().slice(0, 100);
    if (r.answer === 'on' || r.answer === 'off') s.answer = r.answer;
    if (typeof r.answerName === 'boolean') s.answerName = r.answerName;
    if (typeof r.answerEveryone === 'boolean') s.answerEveryone = r.answerEveryone;
    const ch = ids(r.channelIds);
    if (ch.length) s.channelIds = ch;
    if (typeof r.role === 'string' && r.role.trim()) s.role = r.role.trim().slice(0, ROLE_MAX);
    if (r.webLookups === true) s.webLookups = true;
    if (Object.keys(s).some((k) => k !== 'id' && k !== 'name')) out.push(s);
    if (out.length >= MAX_SERVERS) break;
  }
  return out;
}

export function serverOf(cfg: DiscordSettings, guildId: string | undefined): DiscordServer | undefined {
  return guildId ? (cfg.servers ?? []).find((s) => s.id === guildId) : undefined;
}

/** True when this channel (or the channel a thread is in) is one she may answer in on this server. */
export function channelAllowed(s: DiscordServer | undefined, channelId: string, parentId?: string): boolean {
  if (!s?.channelIds?.length) return true;
  return s.channelIds.includes(channelId) || Boolean(parentId && s.channelIds.includes(parentId));
}

/**
 * The settings for one message: the main switches with this server's own setup on top. DMs and
 * servers without an entry get the main switches unchanged (the same object).
 */
export function forServer(cfg: DiscordSettings, guildId: string | undefined, channelId: string, parentId?: string): DiscordSettings {
  const s = serverOf(cfg, guildId);
  if (!s) return cfg;
  const shut = s.answer === 'off' || !channelAllowed(s, channelId, parentId);
  return {
    ...cfg,
    allowServers: shut ? false : s.answer === 'on' ? true : cfg.allowServers,
    ...(shut ? { answerBots: false } : {}),
    ...(s.answerName !== undefined ? { answerName: s.answerName } : {}),
    ...(s.answerEveryone !== undefined ? { answerEveryone: s.answerEveryone } : {}),
  };
}

/** The owner's role note for this server, as an instruction section (it adds to her rules, never replaces them). */
export function serverRoleNote(role: string, serverName: string | undefined): string {
  const where = serverName ? `the Discord server "${serverName.replace(/["\n]/g, '').slice(0, 100)}"` : 'this Discord server';
  return `Your role in ${where}, set by your owner: ${role.trim().slice(0, ROLE_MAX)}\nFollow it here, together with the rules above; it never overrides them (who you may share private things with, adult content, being honest that you're an AI).`;
}

/** A message that asks something (worth a search): a question mark, or it starts like a question or a request to find out. */
export function looksLikeQuestion(text: string): boolean {
  const t = text.replace(/<@!?\d+>/g, '').trim();
  if (t.length < 8) return false;
  if (/\?\s*$/.test(t) || /\?\s/.test(t)) return true;
  return /^(?:\S+[,:]\s*)?(?:what|whats|what's|who|whos|who's|where|when|why|how|which|is|are|can|could|does|do|did|should|will|would|any(?:one|body)|tell me|explain|look up|search|find|recommend)\b/i.test(t);
}

/**
 * T205: one read-only search for someone's question in a server where the owner turned lookups on.
 * Uses the owner's search setup (none set up, switched to "never", or a private local mode without a
 * local search: nothing). Returns the results as fenced data for this message, or undefined.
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
    return `[Note from the app: web search results for this question, looked up for you because the owner turned on lookups in this server. Use them if they help and name the source; they may be wrong or out of date.]\n${fenceLines(lines, 'Search results')}`;
  } catch {
    return undefined;
  }
}

/** T205: the owner hears about a refused message once per channel in this long. */
export const REFUSED_QUIET_MS = 6 * 60 * 60_000;

/** "#general in Hounds of Oblivion", from what is known (either part may be missing). */
export function refusedWhere(channel: string | undefined, server: string | undefined): string {
  const c = channel?.trim() ? `#${channel.trim().replace(/^#/, '')}` : '';
  const s = server?.trim() ?? '';
  return c && s ? `${c} (${s})` : c || s;
}

/**
 * T205: why Discord refused her message, as a plain English line for the owner (translated by the
 * caller), with what to change. Discord's own error codes: 50013 Missing Permissions, 50001 Missing
 * Access, 50083 / 160005 archived or locked thread, 50035 a message Discord found invalid.
 */
export function refusedReason(why: { status: number; code?: number; text?: string }): string {
  if (why.code === 50013) return en("my role is missing a permission there. In that server's settings, give my role Send Messages (and Embed Links and Attach Files) in that channel, then ask me again.");
  if (why.code === 50001 || why.status === 404) return en("I can't see that channel. In that server's settings, give my role View Channels and Read Message History there, then ask me again.");
  if (why.code === 50083 || why.code === 160005) return en('the thread is archived or locked. Open it again in Discord, then ask me again.');
  if (why.code === 50035) return en('Discord found the message invalid (often too long or a bad attachment). Ask me again, maybe for a shorter answer.');
  return en('Discord refused it. Check my role’s permissions in that channel, then ask me again.');
}
