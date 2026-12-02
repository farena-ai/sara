// T205: her Discord bot in more than one server, each with its own setup (Settings → Discord → Servers).
//
// One bot (one per companion, T87) can sit in many servers. Before this, every server got the same
// rules. Now each server may have its own entry: whether she answers people there, the name/@everyone
// triggers, which channels, a role note from the owner ("the guild's helper: answer WoW questions"),
// and an optional web lookup for people's questions. A server without an entry follows the main
// switches exactly as before, so an update changes nothing for anyone (test/t205-discord-servers.test.ts).
//
// T206: a knowledge note per server, channels she skips (the owner's "Stop answering there"), a check
// of where she can post (her permissions, read from Discord) and Discord's own words when a refusal has
// no known reason. The parts a Telegram group shares live in src/bridges/place-setup.ts.
import type { DiscordSettings } from './discord.ts';
import { en } from '../i18n.ts';
import { cleanPlace, MAX_PLACES, setsSomething, type PlaceSetup } from './place-setup.ts';

export { guestLookup, looksLikeQuestion, NOTES_MAX, placeNote, ROLE_MAX } from './place-setup.ts';

export interface DiscordServer extends PlaceSetup {
  /** @everyone / @here call her here (undefined = as the main switch). */
  answerEveryone?: boolean;
  /** Only these channels (empty = every channel she can see). Threads follow their channel. */
  channelIds?: string[];
  /** T206: channels she never answers in (the owner's "Stop answering there"). Threads follow their channel. */
  skipChannelIds?: string[];
}

export const MAX_SERVERS = MAX_PLACES;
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

/** The settings page's list, checked: real IDs, known values, texts capped; entries that change nothing are dropped. */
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
    const s: DiscordServer = cleanPlace(r, id);
    if (typeof r.answerEveryone === 'boolean') s.answerEveryone = r.answerEveryone;
    const ch = ids(r.channelIds);
    if (ch.length) s.channelIds = ch;
    const skip = ids(r.skipChannelIds);
    if (skip.length) s.skipChannelIds = skip;
    if (setsSomething(s)) out.push(s);
    if (out.length >= MAX_SERVERS) break;
  }
  return out;
}

export function serverOf(cfg: DiscordSettings, guildId: string | undefined): DiscordServer | undefined {
  return guildId ? (cfg.servers ?? []).find((s) => s.id === guildId) : undefined;
}

/** True when this channel (or the channel a thread is in) is one she may answer in on this server. */
export function channelAllowed(s: DiscordServer | undefined, channelId: string, parentId?: string): boolean {
  const is = (list: string[] | undefined) => Boolean(list?.includes(channelId) || (parentId && list?.includes(parentId)));
  if (is(s?.skipChannelIds)) return false;
  if (!s?.channelIds?.length) return true;
  return is(s.channelIds);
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

/** T206: the owner's "Stop answering there": the channel joins the server's skip list (an entry is made when there is none). */
export function skipChannel(cfg: DiscordSettings, guildId: string, channelId: string, name?: string): DiscordServer[] {
  const list = [...(cfg.servers ?? [])];
  const i = list.findIndex((s) => s.id === guildId);
  const cur: DiscordServer = i >= 0 ? list[i]! : { id: guildId, ...(name ? { name } : {}) };
  const next = { ...cur, skipChannelIds: [...new Set([...(cur.skipChannelIds ?? []), channelId])] };
  if (i >= 0) list[i] = next;
  else list.push(next);
  return list;
}

/** T205: the owner hears about a refused message once per channel in this long. */
export const REFUSED_QUIET_MS = 6 * 60 * 60_000;

/** "#general (Hounds of Oblivion)", from what is known (either part may be missing). */
export function refusedWhere(channel: string | undefined, server: string | undefined): string {
  const c = channel?.trim() ? `#${channel.trim().replace(/^#/, '')}` : '';
  const s = server?.trim() ?? '';
  return c && s ? `${c} (${s})` : c || s;
}

/**
 * Why Discord refused her message, as a plain English line for the owner (translated by the caller
 * with its params), with what to change. Discord's own error codes: 50013 Missing Permissions, 50001
 * Missing Access, 50083 / 160005 archived or locked thread, 50035 a message Discord found invalid.
 * T206: any other refusal quotes Discord's own words instead of guessing at a cause.
 */
export function refusedReason(why: { status: number; code?: number; text?: string }): { text: string; params?: Record<string, unknown> } {
  if (why.code === 50013) return { text: en("my role is missing a permission there. In that server's settings, give my role Send Messages (and Embed Links and Attach Files) in that channel, then ask me again.") };
  if (why.code === 50001 || why.status === 404) return { text: en("I can't see that channel. In that server's settings, give my role View Channels and Read Message History there, then ask me again.") };
  if (why.code === 50083 || why.code === 160005) return { text: en('the thread is archived or locked. Open it again in Discord, then ask me again.') };
  if (why.code === 50035) return { text: en('Discord found the message invalid (often too long or a bad attachment). Ask me again, maybe for a shorter answer.') };
  const said = (why.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  return said ? { text: en('Discord said: “{said}” (error {code}).'), params: { said, code: why.code ?? why.status } } : { text: en('Discord refused it (error {code}).'), params: { code: why.code ?? why.status } };
}

// ------------------------------------------------------------------ T206: where she can post

/** The permissions that decide whether she can answer in a channel (Discord's bit values). */
export const PERMS = { admin: 8n, view: 1024n, send: 2048n, embed: 16_384n, attach: 32_768n, history: 65_536n } as const;
export type PermName = 'view' | 'send' | 'history' | 'embed' | 'attach';

export interface Overwrite {
  id: string;
  /** 0 = a role, 1 = a member. */
  type: number;
  allow?: string;
  deny?: string;
}

/**
 * Her permissions in one channel, the way Discord works them out: the @everyone role and her roles,
 * then the channel's overwrites (@everyone, her roles together, then her own). Returns what she lacks
 * of what answering needs (view, send, history) and of what files need (embed, attach).
 */
export function channelAccess(o: { guildId: string; ownerId?: string; botId: string; botRoles: string[]; roles: { id: string; permissions: string }[]; overwrites?: Overwrite[] }): { canPost: boolean; missing: PermName[] } {
  const all = (): { canPost: boolean; missing: PermName[] } => ({ canPost: true, missing: [] });
  if (o.ownerId && o.ownerId === o.botId) return all();
  const big = (v: string | undefined) => {
    try {
      return BigInt(v ?? '0');
    } catch {
      return 0n;
    }
  };
  let p = big(o.roles.find((r) => r.id === o.guildId)?.permissions);
  for (const r of o.roles) if (o.botRoles.includes(r.id)) p |= big(r.permissions);
  if (p & PERMS.admin) return all();
  const ow = o.overwrites ?? [];
  const everyone = ow.find((x) => x.id === o.guildId);
  if (everyone) p = (p & ~big(everyone.deny)) | big(everyone.allow);
  let allow = 0n;
  let deny = 0n;
  for (const x of ow) if (x.type === 0 && o.botRoles.includes(x.id)) {
    allow |= big(x.allow);
    deny |= big(x.deny);
  }
  p = (p & ~deny) | allow;
  const me = ow.find((x) => x.type === 1 && x.id === o.botId);
  if (me) p = (p & ~big(me.deny)) | big(me.allow);
  const missing = (['view', 'send', 'history', 'embed', 'attach'] as const).filter((k) => !(p & PERMS[k]));
  return { canPost: !missing.includes('view') && !missing.includes('send'), missing: [...missing] };
}
