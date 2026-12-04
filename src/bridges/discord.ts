import { sendDelivery, formReview, DeliveryRejected, DeliveryUncertain } from './delivery.ts';
import { answerFromChat, fill as fillSaid } from '../device-approval.ts';
import { notMeFromChat } from '../recovery.ts';
import { PRIO_EDIT, type Priority } from './sendq.ts';
// Phase 6: Discord bridge. Gateway WebSocket (Node's built-in client) for incoming messages, REST
// for replies. The owner links their account with a one-time code in a DM; owner DMs go to one
// owner conversation with everything (tool approvals as buttons). In servers she answers when
// called, as a partner conversation per channel: no tools, no memory, nothing private; adult
// content only in adult channels (Discord's age-restricted ones or those the owner lists).
// Phase 43: more owners by user ID; owners can work with her (tools) in servers when allowed; she
// can also answer to her name without the @ and to @everyone / @here.
// Phase 47: other bots (off by default, optionally only named ones). A bot is a partner like anyone
// (no tools, nothing private, the full safety layer), its lines are tagged "(bot)", and a loop guard
// per channel keeps two bots from talking forever: after botTurnLimit bot-triggered replies she
// waits for a person to write there, and botHourlyCap caps bot-triggered replies per hour.
import { accessInfo } from '../platform.ts';
import { copyOwnerTurnToRoom, roomConversation, roomNote } from './room.ts';
import { netFetch, openWebSocket, privateLocalOn } from '../net-guard.ts';
import { randomInt } from 'node:crypto';
import { appLanguage, en, errorText, reasonText, tr } from '../i18n.ts';
import { passBridgeFilesToCall } from '../live-files.ts';
import { debugLine } from '../log.ts';
import type { AppContext, ChatEvent } from '../chat.ts';
import type { HubEvent } from '../events.ts';
import { disclosureText, MINOR_BLOCK_REPLY } from '../safety.ts';
import { asksAboutFile, EARLIER_MAX_AGE_MS, EARLIER_MESSAGES, isPaste, isVideo, pickEarlier, RecentFiles, takeSharedFiles, withShared, type ChatFile, type EarlierCandidate, type Shared } from './chat-files.ts';
import { speechOf } from '../speech.ts';
import { isSafetyText, paceLikeTyping, typedParts, typingPaced } from './pace.ts';
import { identityOf } from '../persona.ts';
import type { Conversation } from '../store.ts';
import { takeChatDocument, type SharedDoc } from '../library/intake.ts';
import { MAX_DOC_BYTES } from '../library/store.ts';
import { closeProgress, deliverOutgoing, DISCORD_FILE_OUT, isOwnPicture, FIRST_4_LINE, MAX_PHOTO_IN_BYTES, MAX_PHOTOS_IN, openProgress, othersPhotosOn, Outgoing, PHOTO_SIZE_LINE, PHOTOS_OFF_LINE, photoQuotaHit, progressOn, progressSettings, QUOTA_LINE, takeIncoming, takeLeftoverProgress, type IncomingFile, type MediaPort } from './media.ts';
import { finalLine, ProgressMessage } from './progress.ts';
import { PRIO_FILE, PRIO_REPLY, RateLimited, realClock, SendQueue, type Clock } from './sendq.ts';
import type { TurnExtra } from './telegram.ts';
import { exclusivityOf, partnerAllowed } from '../exclusivity.ts';
import { PENDING_LINES, pendingFor, snippet, whileBusySettings, type PendingItem } from '../pending.ts';
import { adultModeOn } from '../settings.ts';
import { readFileSync } from 'node:fs';
import { nameCalled } from './rules.ts';
import { choiceButton } from '../choices.ts';
import { afterTurnExtras, askerLanguage, BUSY_COMMANDS, chatButton, chatsSettings, OWNER_ONLY_COMMANDS, commandAllowed, DESCRIPTIONS, DISCORD_LOCALES, DISCORD_NAMES, isCommandName, MENU_COMMANDS, menuHash, modelChoices, nearlyFullOffer, nextSession, OTHER_LANGS, ownerLanguage, parseCommand, planGoTarget, runCommand, say, setSessionModel, type Asker, type BridgeAdapter, type CommandReply, type ModelPick, type ParsedCommand, type Place } from './commands.ts';
import { channelProjectId, discordRoomName, noteRoom, roomOf, roomStale } from './rooms.ts';
import { deleteLine, editLine, keepRoomByKey, leftRoom, logLine, maybeSummarize, noteHerLine, reading, setSeesAll, type KeepRoom, type Who } from './keepup.ts';
import { roomTurn } from './now.ts';
import { answerLinkedRoom, linkedChatGone, linkedElsewhere, linkedPersonChanged, linkedRoom, roomCalled, serverRooms, speakerLine } from './group-room.ts';
import { botVaultKey, botVaultOf, TOKEN_TAKEN_START, tokenTakenBefore } from './own-bots.ts';
import { firstDelivery } from './inbound-once.ts';
import { turnTimer, type TurnTimer, type TurnTimings } from './turn-timing.ts';
import { decideAnyCompanion } from '../group-round.ts';
import type { GroupRoom } from '../group.ts';
import { channelAccess, forServer, inviteUrl, refusedReason, refusedWhere, REFUSED_QUIET_MS, serverOf, skipChannel, type DiscordServer, type Overwrite, type PermName } from './discord-servers.ts';
import { placeExtra } from './place-setup.ts';

export interface DiscordSettings {
  enabled: boolean;
  ownerUserId?: string;
  /** Answer in servers when mentioned (as a labelled AI). */
  allowServers: boolean;
  /** Also send reminders and messages she starts herself to the owner's DMs. */
  mirror: boolean;
  /** Phase 43: more owners (Discord user IDs) besides the linked one. */
  ownerUserIds?: string[];
  /** Owners get her tools in server channels too (everyone else still gets the partner chat). */
  ownerWorkInServers?: boolean;
  /** Channels she treats as adult (with Adult mode on), besides Discord's age-restricted ones. */
  nsfwChannelIds?: string[];
  /** Answer when her name is said in a server, without the @. */
  answerName?: boolean;
  /** Answer @everyone and @here. */
  answerEveryone?: boolean;
  /** Phase 47: answer other bots (same triggers as people) in server channels. */
  answerBots?: boolean;
  /** Bot user IDs or names she may answer; empty = any bot (when answerBots is on). */
  botAllowList?: string[];
  /** Replies to bots in a channel before a person must write there (1..10). */
  botTurnLimit?: number;
  /** At most this many bot-triggered replies per channel in any 60 minutes. */
  botHourlyCap?: number;
  /** T205: servers with their own setup (src/bridges/discord-servers.ts); a server not listed follows the switches above. */
  servers?: DiscordServer[];
  /** T205: servers the Safety check's "Only me" closed (its Undo opens them again). */
  closedServers?: string[];
}

/** T205: what GUILD_CREATE says about a server (the parts the Servers list uses). */
export interface GuildInfo {
  id: string;
  name?: string;
  unavailable?: boolean;
  channels?: { id?: string; name?: string; type?: number }[];
  threads?: { id?: string; parent_id?: string | null }[];
}

/** Text, announcement and forum channels (where people write to her). */
const TEXT_CHANNEL_TYPES: ReadonlySet<number> = new Set([0, 5, 15]);

/** T206: the /ask command's description (localised like the others). */
const ASK_DESCRIPTION = en('Ask her something here');

export const DEFAULT_DISCORD: DiscordSettings = { enabled: false, allowServers: false, mirror: false, ownerUserIds: [], ownerWorkInServers: false, nsfwChannelIds: [], answerName: false, answerEveryone: false, answerBots: false, botAllowList: [], botTurnLimit: 2, botHourlyCap: 20 };

export const BOT_TURN_LIMIT_MAX = 10;
export const BOT_HOURLY_CAP_MAX = 120;
/** Said once when the loop guard stops her, until a person writes in that channel again. */
export const BOT_WAIT_LINE = "I'll wait for a person to jump in before I keep going.";
const HOUR_MS = 3600_000;

const clampInt = (v: unknown, lo: number, hi: number, dflt: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
export const botTurnLimitOf = (cfg: DiscordSettings): number => clampInt(cfg.botTurnLimit, 1, BOT_TURN_LIMIT_MAX, 2);
export const botHourlyCapOf = (cfg: DiscordSettings): number => clampInt(cfg.botHourlyCap, 1, BOT_HOURLY_CAP_MAX, 20);

/** Bot IDs or names the owner typed (commas or new lines), trimmed and de-duplicated. */
export function cleanBotList(v: unknown): string[] {
  const parts = Array.isArray(v) ? v.map(String) : String(v ?? '').split(/[,;\n]+/);
  const out: string[] = [];
  for (const raw of parts) {
    const t = raw.trim().replace(/^@/, '').slice(0, 64);
    if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out.slice(0, 50);
}

/** The linked owner and any owner IDs saved with her. */
export function isDiscordOwner(cfg: DiscordSettings, userId: string | undefined): boolean {
  return Boolean(userId) && (userId === cfg.ownerUserId || (cfg.ownerUserIds ?? []).includes(userId!));
}
export const DISCORD_VAULT = 'bridge:discord';
const MAX_LEN = 1900;
// GUILDS | GUILD_MESSAGES | DIRECT_MESSAGES | MESSAGE_CONTENT (privileged: enable it in the developer portal).
// T205 fix: GUILDS (not privileged) brings GUILD_CREATE / GUILD_DELETE and channel and thread events: without it
// the bot never learned which servers it is in (Settings → Discord → Servers stayed empty).
export const DISCORD_INTENTS = (1 << 0) | (1 << 9) | (1 << 12) | (1 << 15);
/** T78: GUILD_MEMBERS (privileged: "Server Members Intent"), asked for only while a channel is linked to a group chat. */
export const DISCORD_MEMBERS_INTENT = 1 << 1;
/** T78: a linked channel's webhook (its id and token: a secret, like the bot token), in the vault. */
export const discordHookVault = (channelId: string, companionId?: string): string => `${botVaultKey('discord', companionId)}:hook:${channelId}`;
/** T78: after a webhook could not be made, the next try waits this long (or until the chat is linked again). */
const HOOK_RETRY_MS = 10 * 60_000;
/** T78: what the room settings say about a linked channel (English; the app shows them in its language). */
export const HOOK_ON_NOTE = en('Each companion posts here under her own name, through a webhook her bot made for this channel.');
export const HOOK_NO_PERMISSION_NOTE = en("Each companion posts with her name in front, because her bot may not manage webhooks in this channel. To let each post under her own name, give the bot the Manage Webhooks permission (Server Settings → Roles, or the channel's Permissions), then link the channel again.");
export const HOOK_FAILED_NOTE = en("Each companion posts with her name in front: Discord didn't let her bot make a webhook here just now. It tries again in a few minutes.");
export const HOOK_UNKNOWN_NOTE = en('Each companion posts under her own name once her bot is connected and may manage webhooks in this channel; until then her name goes in front.');
export const MEMBERS_OFF_NOTE = en('People leaving this server are not shown: the Server Members Intent is off for her bot. Turn it on in the Discord Developer Portal (your app → Bot → Privileged Gateway Intents → Server Members Intent), then turn Discord off and on in Settings.');

/** T78: a name Discord takes for a webhook post (1 to 80 characters, never "discord" or "clyde"). */
export function hookName(name: string): string {
  const t = name.replace(/discord|clyde/gi, '').replace(/[@#:`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return t || '?';
}

interface DWebhook {
  id?: string;
  token?: string;
  type?: number;
  application_id?: string | null;
  user?: { id?: string };
}

export function discordSettings(app: AppContext): DiscordSettings {
  return { ...DEFAULT_DISCORD, ...app.settings.get().discord };
}

export interface GatewaySocket {
  send(data: string): void;
  close(): void;
  onmessage: ((data: string) => void) | null;
  onclose: ((code: number) => void) | null;
}

export type GatewayConnect = (url: string) => GatewaySocket;

const nodeConnect: GatewayConnect = (url) => {
  const ws = openWebSocket(url);
  const sock: GatewaySocket = {
    send: (d) => ws.send(d),
    close: () => ws.close(),
    onmessage: null,
    onclose: null,
  };
  ws.addEventListener('message', (e) => sock.onmessage?.(String(e.data)));
  ws.addEventListener('close', (e) => sock.onclose?.(e.code));
  return sock;
};

interface DUser {
  id: string;
  username: string;
  global_name?: string | null;
  bot?: boolean;
}
/** Phase 107: an INTERACTION_CREATE (2 = slash command, 3 = button or select, 4 = autocomplete). */
interface DInteraction {
  id: string;
  token: string;
  type?: number;
  application_id?: string;
  guild_id?: string;
  channel_id?: string;
  channel?: { id: string };
  locale?: string;
  data?: { custom_id?: string; name?: string; values?: string[]; options?: { name: string; value?: unknown; focused?: boolean }[] };
  user?: DUser;
  member?: { user: DUser };
  /** The message a button sits on. */
  message?: { id: string };
}
/** S10: pick-an-answer buttons, five to a row (the first, her recommended one, is the primary button). */
const choiceRows = (buttons: { label: string; data: string }[]) => Array.from({ length: Math.ceil(buttons.length / 5) }, (_, r) => ({ type: 1, components: buttons.slice(r * 5, r * 5 + 5).map((b, n) => ({ type: 2, style: r === 0 && n === 0 ? 1 : 2, label: b.label.slice(0, 80), custom_id: b.data })) }));
/** Discord's own status line on the menu (others see less than the owner; checked on every use). */
const DISCORD_STATUS = en('How full this chat is (the owner sees more)');
type DAttachment = { id?: string; url: string; filename?: string; content_type?: string; size?: number; duration_secs?: number; description?: string };
interface DMessage {
  id: string;
  channel_id: string;
  guild_id?: string;
  author: DUser;
  content: string;
  mentions?: DUser[];
  mention_everyone?: boolean;
  /** Set when a webhook posted it (treated as a bot). */
  webhook_id?: string;
  attachments?: DAttachment[];
  /** 8192 = voice message */
  flags?: number;
  /** Phase 110: when it was sent (ISO), and the message it replies to. */
  timestamp?: string;
  message_reference?: { message_id?: string } | null;
  referenced_message?: { id?: string; author?: DUser; attachments?: DAttachment[] } | null;
  /** C24: 7 = someone joined the server (the welcome line in its system channel). */
  type?: number;
}
const MAX_NOTE_BYTES = 20 * 1024 * 1024;

export function splitDiscord(text: string, max = MAX_LEN): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max);
    if (cut < max / 2) cut = rest.lastIndexOf(' ', max);
    if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

export class DiscordBridge {
  readonly #app: AppContext;
  readonly #api: string;
  readonly #gateway: string;
  readonly #connect: GatewayConnect;
  #sock: GatewaySocket | undefined;
  #heartbeat: NodeJS.Timeout | undefined;
  #seq: number | null = null;
  #me: DUser | undefined;
  #error: string | undefined;
  #stopped = true;
  /** T92: bumped by every stop(): a restart that a later stop or restart overtook opens nothing. */
  #run = 0;
  #link: { code: string; expires: number; misses: number } | undefined;
  #unsubscribe: (() => void) | undefined;
  readonly #nsfw = new Map<string, boolean>();
  /** T199: a person's files from their last message in a channel, for the message that then calls her. */
  readonly #recent = new RecentFiles<DAttachment>();
  /** T178: the language other people use, for her few fixed lines to them: their own (seen on a / command or button), else the server's. */
  readonly #userLocale = new Map<string, string>();
  readonly #guildLocale = new Map<string, string>();
  /** Phase 108 (B3): channel names and servers from GET /channels (refreshed at most daily) and server names. */
  readonly #chanInfo = new Map<string, { name?: string; guildId?: string }>();
  readonly #guildNames = new Map<string, { name?: string; at: number }>();
  readonly #dmChannel = new Map<string, string>();
  /** T205: the servers her bot is in (from GUILD_CREATE), with their text channels, for Settings → Discord → Servers. */
  readonly #guilds = new Map<string, { name: string; channels: { id: string; name: string }[] }>();
  /** T205: a thread's channel, so a server's channel list covers its threads. */
  readonly #threadParent = new Map<string, string>();
  /** T205: when the owner was last told Discord refused her message in a channel (one notice per channel in 6 hours). */
  readonly #refusedAt = new Map<string, number>();
  /** T206: the last refusal Discord gave in each channel (shown by the settings page's check). */
  readonly #refusedWhy = new Map<string, { at: string; status: number; code?: number; text?: string }>();
  /** Phase 47 loop guard per channel (in memory; kept across reconnects, reset on restart of Sara). */
  readonly #botGuard = new Map<string, { replies: number; told: boolean; times: number[] }>();
  /** Phase 107: the application id from READY (the command menu and interaction edits need it). */
  #appId: string | undefined;
  readonly #aborts = new Map<string, AbortController>();
  readonly #picks = new Map<string, ModelPick[]>();
  /** Phase 107: the command menu registration that is running (tests await it). */
  menus: Promise<unknown> = Promise.resolve();
  /** T92: where the time of the last turn went (also a debug line per turn). */
  lastTimings: TurnTimings | undefined;
  /** T78: linked channels where no webhook could be made (and when it was last tried). */
  readonly #hookState = new Map<string, { kind: 'no-permission' | 'failed'; at: number }>();
  /** T78: the intents of the last IDENTIFY. */
  #intentsSent: number | undefined;
  /** T78: the Server Members intent: granted (READY came with it) or refused by Discord (close code 4014). */
  #members: 'on' | 'refused' | undefined;

  /** Phase 115 (BR1 B2): the send pacer (her reply first, then files, then progress edits; 429 and buckets). */
  readonly sendq: SendQueue;
  readonly #clock: Clock;

  /** T92: the wait before connecting again after the gateway closed (tests make it short). */
  readonly #reconnectMs: number;

  constructor(app: AppContext, opts: { api?: string; gateway?: string; connect?: GatewayConnect; clock?: Clock; reconnectMs?: number } = {}) {
    this.#app = app;
    this.#api = opts.api ?? 'https://discord.com/api/v10';
    this.#gateway = opts.gateway ?? 'wss://gateway.discord.gg/?v=10&encoding=json';
    this.#connect = opts.connect ?? nodeConnect;
    this.#clock = opts.clock ?? realClock;
    this.#reconnectMs = opts.reconnectMs ?? 5000;
    this.sendq = new SendQueue({ clock: this.#clock });
  }

  get #token(): string | undefined {
    // T87: her own bot (the main companion keeps the server's old vault name).
    return this.#app.vault.get(botVaultOf(this.#app, 'discord'));
  }

  status(): { running: boolean; bot: string | null; linked: boolean; error: string | null; menu: { at: string | null; error: string | null } | null } {
    const m = this.#app.store.bridgeMenu('discord');
    return { running: Boolean(this.#me) && !this.#stopped, bot: this.#me?.username ?? null, linked: Boolean(discordSettings(this.#app).ownerUserId), error: this.#error ?? null, menu: m ? { at: m.at, error: m.error } : null };
  }

  /**
   * Phase 107 (CH1, §4.5): the global command list for one bulk overwrite: the 7 commands with
   * localised names and descriptions, in servers and her DMs (contexts 0, 1), shown to everyone
   * (default_member_permissions null: the server refuses, so he sees them where he isn't an admin).
   * Switched off: an empty list (removes them).
   */
  menuBody(): unknown[] {
    const app = this.#app;
    if (!chatsSettings(app).native) return [];
    const loc = (text: string) => Object.fromEntries(OTHER_LANGS.map((l) => [DISCORD_LOCALES[l], say(app, l, text).slice(0, 100)]));
    const opt = (name: string, description: string, type: number, more: Record<string, unknown> = {}) => ({ type, name, description: say(app, 'en', description), description_localizations: loc(description), ...more });
    const choice = (name: string, value: string) => ({ name: say(app, 'en', name), name_localizations: loc(name), value });
    return MENU_COMMANDS.map((n) => {
      const description = n === 'status' ? DISCORD_STATUS : DESCRIPTIONS[n];
      const options =
        n === 'new'
          ? [opt('for', en('Who gets the fresh start'), 3, { required: false, choices: [choice(en('me'), 'me'), choice(en('the whole room'), 'room')] })]
          : n === 'model'
            ? [opt('name', en('Model name (leave empty for the list)'), 3, { required: false, autocomplete: true })]
            : n === 'remember'
              ? [opt('text', en('What to remember'), 3, { required: true, max_length: 400 })]
              : n === 'continue'
                ? [opt('which', en('Which chat: telegram, app, a number, or off'), 3, { required: false, max_length: 20 })]
                : [];
      return { type: 1, name: n, name_localizations: DISCORD_NAMES[n], description: say(app, 'en', description).slice(0, 100), description_localizations: loc(description), contexts: [0, 1], default_member_permissions: null, ...(options.length ? { options } : {}) };
    }).concat(
      // Phase 116 (BR2 §5.7): /steer, /queue and /btw, each with a required text.
      BUSY_COMMANDS.map((n) => ({ type: 1, name: n, name_localizations: {}, description: say(app, 'en', DESCRIPTIONS[n]).slice(0, 100), description_localizations: loc(DESCRIPTIONS[n]), contexts: [0, 1], default_member_permissions: null, options: [opt('text', n === 'btw' ? en('Your side question') : en('What to tell her'), 3, { required: true, max_length: 2000 })] })) as never[],
      // T178 (G3): /plan <what to do>, or /plan go (owner only like /steer; checked again when used).
      [{ type: 1, name: 'plan', name_localizations: {}, description: say(app, 'en', DESCRIPTIONS.plan).slice(0, 100), description_localizations: loc(DESCRIPTIONS.plan), contexts: [0, 1], default_member_permissions: null, options: [opt('text', en('What to plan, or go to run the plan'), 3, { required: true, max_length: 2000 })] }] as never[],
      // T206: /ask <question>: the same as @mentioning her with it (no @ to type in a busy server).
      [{ type: 1, name: 'ask', name_localizations: {}, description: say(app, 'en', ASK_DESCRIPTION).slice(0, 100), description_localizations: loc(ASK_DESCRIPTION), contexts: [0, 1], default_member_permissions: null, options: [opt('question', en('Your question'), 3, { required: true, max_length: 1800 })] }] as never[],
    );
  }

  /** One bulk overwrite of the global commands, skipped when the list hasn't changed; `force` = "Register menus now". */
  async registerMenus(force = false): Promise<{ ok: boolean; skipped?: boolean; calls?: number; error?: string }> {
    const store = this.#app.store;
    if (!this.#appId) return { ok: false, error: en('Not connected to Discord yet.') };
    const body = this.menuBody();
    const hash = menuHash({ app: this.#appId, body });
    const prev = store.bridgeMenu('discord');
    if (!force && prev?.hash === hash && !prev.error) return { ok: true, skipped: true, calls: 0 };
    try {
      await this.#rest('PUT', `/applications/${this.#appId}/commands`, body);
      store.setBridgeMenu('discord', { hash, at: this.#app.now().toISOString(), error: null });
      return { ok: true, calls: 1 };
    } catch (err) {
      const error = (err as Error).message.slice(0, 300);
      store.setBridgeMenu('discord', { hash: null, at: prev?.at ?? null, error });
      return { ok: false, error };
    }
  }

  async #rest<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await netFetch(`${this.#api}${path}`, {
      method,
      headers: { authorization: `Bot ${this.#token}`, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
    return this.#answer<T>(method, path, res);
  }

  /** Phase 115: a REST answer. A 429 becomes RateLimited (`retry_after`, seconds); an empty bucket pauses that channel. */
  async #answer<T>(method: string, path: string, res: Response): Promise<T> {
    const lane = /^\/channels\/(\d+)/.exec(path)?.[1];
    if (lane && res.headers.get('x-ratelimit-remaining') === '0') this.sendq.pause(`dc:${lane}`, Math.ceil(Number(res.headers.get('x-ratelimit-reset-after') ?? 1) * 1000));
    if (res.status === 204) return undefined as T;
    const j = (await res.json().catch(() => ({}))) as T & { message?: string; retry_after?: number; code?: number };
    if (res.status === 429) throw new RateLimited(Math.ceil(Number(j.retry_after ?? res.headers.get('retry-after') ?? 1) * 1000), `Discord ${method}: too many requests`);
    if (!res.ok) {
      if (method !== 'POST' || !/^\/channels\/[^/]+\/messages$/.test(path)) throw new Error(`Discord ${method} ${path.split('/').slice(0, 3).join('/')}: ${j.message ?? res.status}`);
      if (res.status >= 400 && res.status < 500) throw new DeliveryRejected({ status: res.status, ...(typeof j.code === 'number' ? { code: j.code } : {}), ...(j.message ? { text: String(j.message).slice(0, 200) } : {}) });
      throw new DeliveryUncertain();
    }
    return j;
  }

  /** Phase 115: a multipart message (files[n] + payload_json), like sendVoice. */
  async #multipart<T>(path: string, form: FormData): Promise<T> {
    const res = await netFetch(`${this.#api}${path}`, { method: 'POST', headers: { authorization: `Bot ${this.#token}` }, body: form, signal: AbortSignal.timeout(120_000) });
    return this.#answer<T>('POST', path, res);
  }

  #sendNative<T>(channelId: string, body: Record<string, unknown>, priority: Priority = PRIO_REPLY): Promise<T | undefined> {
    return sendDelivery(this.#app, this.sendq, `dc:${channelId}`, priority,
      { bridge: 'discord', operation: 'message', destination: channelId, review: { text: String(body.content ?? '') } },
      nonce => this.#rest<T>('POST', `/channels/${channelId}/messages`, { ...body, nonce, enforce_nonce: true })).catch((err: unknown) => this.#refused(channelId, err));
  }

  #sendUpload<T>(channelId: string, form: FormData): Promise<T | undefined> {
    const payload = JSON.parse(String(form.get('payload_json') ?? '{}')) as Record<string, unknown>;
    return sendDelivery(this.#app, this.sendq, `dc:${channelId}`, PRIO_FILE,
      { bridge: 'discord', operation: 'message', destination: channelId, review: formReview(form, String(payload.content ?? '')) },
      nonce => { form.set('payload_json', JSON.stringify({ ...payload, nonce, enforce_nonce: true })); return this.#multipart<T>(`/channels/${channelId}/messages`, form); }).catch((err: unknown) => this.#refused(channelId, err));
  }

  /**
   * T205: Discord refused one of her messages in a server channel (a missing permission, a channel she
   * can't see, a locked thread). Before, she believed she had answered and nobody knew. Now the reason
   * is logged, and the owner hears it once per channel in 6 hours (his DM with the bot and a phone
   * notice), with what to change. The error still goes up, as before.
   */
  #refused(channelId: string, err: unknown): never {
    const why = err instanceof DeliveryRejected ? err.why : undefined;
    if (why) {
      const info = this.#chanInfo.get(channelId);
      const guildId = info?.guildId;
      const where = refusedWhere(info?.name, (guildId && (this.#guilds.get(guildId)?.name || this.#guildNames.get(guildId)?.name)) || undefined);
      console.warn(`discord: Discord refused her message in channel ${channelId}${where ? ` (${where})` : ''}: ${why.status}${why.code ? ` ${why.code}` : ''} ${why.text ?? ''}`.trim());
      const cfg = discordSettings(this.#app);
      const ownerDm = cfg.ownerUserId ? this.#dmChannel.get(cfg.ownerUserId) : undefined;
      const now = this.#clock.now();
      const last = this.#refusedAt.get(channelId) ?? 0;
      this.#refusedWhy.set(channelId, { at: new Date(now).toISOString(), status: why.status, ...(why.code ? { code: why.code } : {}), ...(why.text ? { text: why.text } : {}) });
      if (guildId && channelId !== ownerDm && now - last > REFUSED_QUIET_MS) {
        this.#refusedAt.set(channelId, now);
        const reason = refusedReason(why);
        const line = this.#tr(en("Discord didn't let me post my reply in {where}: {why}"), { where: where || this.#tr(en('a server channel')), why: this.#tr(reason.text, reason.params) });
        // T206: one tap and she stops trying there (the channel joins the server's skip list).
        void this.#tellOwner(line, [{ type: 1, components: [{ type: 2, style: 2, label: this.#tr(en('Stop answering there')), custom_id: `rs:${guildId}:${channelId}` }] }]).catch(() => undefined);
        void this.#app.push?.notifyOwner(this.#tr(en("{name} couldn't post in Discord"), { name: this.#app.persona.name }), line, '', `discord-refused-${channelId}`).catch(() => undefined);
      }
    }
    throw err;
  }

  /** T205: a line to the owner's DM with her bot (straight to Discord: a refusal here is not reported again). */
  async #tellOwner(text: string, components?: unknown[]): Promise<void> {
    const owner = discordSettings(this.#app).ownerUserId;
    if (!owner) return;
    const dm = this.#dmChannel.get(owner) ?? (await this.#rest<{ id?: string }>('POST', '/users/@me/channels', { recipient_id: owner }))?.id;
    if (dm) await this.#rest('POST', `/channels/${dm}/messages`, { content: text.slice(0, MAX_LEN), allowed_mentions: { parse: [] }, ...(components ? { components } : {}) });
  }

  /**
   * T206: /ask <question> is the same as @mentioning her with it. The question is shown in the channel
   * (the interaction's answer), then it runs through handleMessage like any message that calls her,
   * with every rule of that place (servers she doesn't answer in, channels she skips, bots).
   */
  async #onAsk(i: DInteraction, who: DUser, channelId: string): Promise<void> {
    const cb = (body: Record<string, unknown>) => this.#rest('POST', `/interactions/${i.id}/${i.token}/callback`, body);
    const question = String(i.data?.options?.find((o) => o.name === 'question')?.value ?? '').trim();
    const at = this.#placeOf(who.id, i.guild_id, channelId);
    const lang = at.fromOwner ? ownerLanguage(this.#app) : askerLanguage(i.locale);
    if (!at.reachable || who.bot) return void (await cb({ type: 4, data: { content: say(this.#app, lang, en("I don't answer here.")), flags: 64 } }));
    if (!question) return void (await cb({ type: 4, data: { content: say(this.#app, lang, en('Add your question after /ask.')), flags: 64 } }));
    await cb({ type: 4, data: { content: `> ${question.replace(/\s*\n\s*/g, ' ').slice(0, 1800)}`, allowed_mentions: { parse: [] } } });
    const me = this.#me;
    const content = me && i.guild_id ? `<@${me.id}> ${question}` : question;
    await this.handleMessage({ id: i.id, channel_id: channelId, ...(i.guild_id ? { guild_id: i.guild_id } : {}), author: who, content, ...(me && i.guild_id ? { mentions: [me] } : {}) } as DMessage);
  }

  /** T206: the owner's "Stop answering there" under a refusal notice (owner only): she skips that channel from now on. */
  async #onSkipButton(i: DInteraction, guildId: string, channelId: string): Promise<void> {
    const who = i.user ?? i.member?.user;
    const cb = (body: Record<string, unknown>) => this.#rest('POST', `/interactions/${i.id}/${i.token}/callback`, body);
    if (!who || !isDiscordOwner(discordSettings(this.#app), who.id)) return void (await cb({ type: 4, data: { content: say(this.#app, askerLanguage(i.locale), en('Only the owner can answer that.')), flags: 64 } }));
    const cfg = discordSettings(this.#app);
    const guild = this.#guilds.get(guildId);
    this.#app.settings.update({ discord: { ...cfg, servers: skipChannel(cfg, guildId, channelId, guild?.name || undefined) } });
    const where = refusedWhere(this.#chanInfo.get(channelId)?.name ?? guild?.channels.find((c) => c.id === channelId)?.name, guild?.name);
    const done = this.#tr(en("OK: I won't answer in {where} any more. Turn it back on in Settings → Discord → Servers."), { where: where || this.#tr(en('that channel')) });
    // The notice stays, without its button (pressed once); the answer follows it.
    await cb({ type: 7, data: { components: [] } });
    await this.#tellOwner(done).catch(() => undefined);
  }

  /**
   * T206: where she can post in a server, read from Discord now (her roles, the server's roles, each
   * channel's overwrites), with the last refusal Discord gave in each channel. For the settings page.
   */
  async checkServer(guildId: string): Promise<{ channels: { id: string; name: string; canPost: boolean; missing: PermName[]; refused?: { at: string; status: number; code?: number; text?: string } }[] }> {
    const me = this.#me?.id;
    if (!me) throw new Error(en('Discord is not connected.'));
    const [guild, member, chans] = await Promise.all([
      this.#rest<{ owner_id?: string; roles?: { id: string; permissions: string }[] }>('GET', `/guilds/${guildId}`),
      this.#rest<{ roles?: string[] }>('GET', `/guilds/${guildId}/members/${me}`),
      this.#rest<{ id: string; name?: string; type?: number; permission_overwrites?: Overwrite[] }[]>('GET', `/guilds/${guildId}/channels`),
    ]);
    const channels = (Array.isArray(chans) ? chans : [])
      .filter((c) => TEXT_CHANNEL_TYPES.has(c.type ?? -1))
      .map((c) => {
        const a = channelAccess({ guildId, ...(guild?.owner_id ? { ownerId: guild.owner_id } : {}), botId: me, botRoles: member?.roles ?? [], roles: guild?.roles ?? [], overwrites: c.permission_overwrites ?? [] });
        const refused = this.#refusedWhy.get(c.id);
        return { id: c.id, name: String(c.name ?? ''), ...a, ...(refused ? { refused } : {}) };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    return { channels };
  }

  /** T206: a short test message in one channel (the owner's button): what Discord said, in plain words. */
  async testPost(guildId: string, channelId: string): Promise<{ ok: boolean; why?: string }> {
    const g = this.#guilds.get(guildId);
    if (g && !g.channels.some((c) => c.id === channelId)) throw new Error(en('That channel is not in this server.'));
    try {
      await this.#rest('POST', `/channels/${channelId}/messages`, { content: this.#tr(en('Test from {brand}: I can post here.')), allowed_mentions: { parse: [] } });
      this.#refusedWhy.delete(channelId);
      return { ok: true };
    } catch (err) {
      const why = err instanceof DeliveryRejected ? err.why : undefined;
      const reason = why ? refusedReason(why) : { text: en('Discord did not answer.') };
      return { ok: false, why: this.#tr(reason.text, reason.params) };
    }
  }

  async restart(): Promise<void> {
    this.stop();
    // T92: this restart's turn; a stop() or another restart while it waits for Discord ends it.
    const run = this.#run;
    // T78: turned off and on: the Server Members intent and webhooks are tried again.
    this.#members = undefined;
    this.#hookState.clear();
    if (!discordSettings(this.#app).enabled || !this.#token) return;
    // T87: two companions never run the same bot (the one before her in the list keeps it).
    const taken = tokenTakenBefore(this.#app, 'discord', this.#token);
    if (taken) {
      this.#error = TOKEN_TAKEN_START.replace('{name}', taken.persona.name);
      return;
    }
    // Phase 67: Discord is on the internet: paused while nothing may leave this computer.
    if (privateLocalOn()) {
      this.#error = 'Paused in private local mode.';
      return;
    }
    try {
      const me = await this.#rest<DUser>('GET', '/users/@me');
      if (run !== this.#run) return;
      this.#me = me;
      this.#error = undefined;
    } catch (err) {
      if (run === this.#run) this.#error = (err as Error).message;
      return;
    }
    // T92: two saves at once (or a save and the start-up) each restarted the bot: both opened a
    // gateway connection, and every message was answered twice. Only the latest restart opens one.
    if (run !== this.#run) return;
    this.#stopped = false;
    this.#unsubscribe = this.#app.events?.subscribe((ev) => void this.#mirror(ev));
    this.#open();
  }

  /** Phase 115: the start-up pass over progress messages a restart left open (tests await it). */
  leftovers: Promise<void> = Promise.resolve();
  async #closeLeftovers(): Promise<void> {
    let rows: ReturnType<typeof takeLeftoverProgress> = [];
    try {
      rows = takeLeftoverProgress(this.#app, 'discord');
    } catch {
      return;
    }
    for (const r of rows) await this.#rest('PATCH', `/channels/${r.chatId}/messages/${r.messageId}`, { content: finalLine({ kind: 'restart' }, 0, 0, ownerLanguage(this.#app), true), components: [] }).catch(() => undefined);
    // Phase 116 (BR2 §5.3): messages that waited when Sara restarted don't run by themselves; the owner hears once.
    try {
      const pend = pendingFor(this.#app);
      for (const it of pend.untold('discord')) {
        pend.markTold(it.id);
        const chatId = String(it.meta.where?.chatId ?? '');
        if (it.sender === 'person' || !chatId) continue;
        await this.send(chatId, say(this.#app, ownerLanguage(this.#app), PENDING_LINES.restarted, { text: snippet(it.content) })).catch(() => undefined);
      }
    } catch (err) {
      console.warn(`discord: ${(err as Error).message}`);
    }
  }

  stop(): void {
    this.#stopped = true;
    this.#run++;
    clearInterval(this.#heartbeat);
    this.#sock?.close();
    this.#sock = undefined;
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }

  newLinkCode(): string {
    const code = String(randomInt(100000, 1000000));
    this.#link = { code, expires: Date.now() + 10 * 60_000, misses: 0 };
    return code;
  }

  #open(): void {
    const sock = this.#connect(this.#gateway);
    const run = this.#run;
    this.#sock = sock;
    // T92: only the current connection counts. A closed one's close came late (after a restart had
    // already opened the next): it cleared the new connection's heartbeat and opened yet another,
    // so two connections ran side by side and each message came in twice. Now an old connection's
    // messages and close are ignored, and a reconnect happens only from the connection that is current.
    const mine = () => this.#sock === sock && run === this.#run && !this.#stopped;
    const again = (ms: number) => void setTimeout(() => mine() && this.#open(), ms).unref();
    sock.onmessage = (data) => {
      if (mine()) void this.#onGateway(data).catch((err: Error) => console.warn(`discord: ${err.message}`));
    };
    sock.onclose = (code) => {
      if (!mine()) return;
      clearInterval(this.#heartbeat);
      // T78: 4014 while asking for the Server Members intent: it is off in the developer portal; on without it.
      if (code === 4014 && this.#intentsSent !== undefined && (this.#intentsSent & DISCORD_MEMBERS_INTENT) !== 0) {
        this.#members = 'refused';
        again(Math.min(1000, this.#reconnectMs));
        return;
      }
      // 4004 = bad token, 4014 = privileged intent (Message Content) not enabled.
      if (code === 4004 || code === 4014) {
        this.#error = code === 4014 ? 'Turn on "Message Content Intent" for the bot in the Discord developer portal.' : 'The bot token was rejected.';
        this.#stopped = true;
        return;
      }
      again(this.#reconnectMs);
    };
  }

  async #onGateway(data: string): Promise<void> {
    const p = JSON.parse(data) as { op: number; d: unknown; s: number | null; t: string | null };
    if (p.s !== null && p.s !== undefined) this.#seq = p.s;
    if (p.op === 10) {
      const interval = (p.d as { heartbeat_interval: number }).heartbeat_interval;
      clearInterval(this.#heartbeat);
      this.#heartbeat = setInterval(() => this.#sock?.send(JSON.stringify({ op: 1, d: this.#seq })), interval);
      this.#heartbeat.unref();
      const intents = this.#intents();
      this.#intentsSent = intents;
      this.#sock?.send(JSON.stringify({ op: 2, d: { token: this.#token, intents, properties: { os: 'linux', browser: 'sara', device: 'sara' } } }));
    } else if (p.op === 1) this.#sock?.send(JSON.stringify({ op: 1, d: this.#seq }));
    else if (p.op === 7 || p.op === 9) this.#sock?.close();
    else if (p.op === 0 && p.t === 'READY') {
      const d = p.d as { user: DUser; application?: { id?: string } };
      this.#me = d.user;
      if (this.#intentsSent !== undefined && (this.#intentsSent & DISCORD_MEMBERS_INTENT) !== 0) this.#members = 'on';
      // Phase 107: keep the application id and set the / menu (skipped when unchanged).
      if (d.application?.id) this.#appId = d.application.id;
      this.menus = this.registerMenus().catch((err: Error) => console.warn(`discord menus: ${err.message}`));
      // Phase 115 (BR1 §4.8): progress messages a restart left open get their final line (once).
      this.leftovers = this.#closeLeftovers();
    } else if (p.op === 0 && p.t === 'MESSAGE_CREATE') {
      // T92: each message once (a copy from the gateway, or after a restart of Sara, starts nothing).
      const m = p.d as DMessage;
      if (m?.id && !firstDelivery(this.#app, 'discord', `m:${m.id}`)) return void debugLine(this.#app.log, () => `discord: message ${m.id} came in again; handled once`);
      await this.handleMessage(m, { receivedAt: Date.now() });
    }
    // Phase 110 (CH4, §7.3): edits and deletes in a room she keeps up with (covered by GUILD_MESSAGES).
    else if (p.op === 0 && p.t === 'MESSAGE_UPDATE') this.handleUpdate(p.d as Partial<DMessage> & { id: string; channel_id: string });
    else if (p.op === 0 && p.t === 'MESSAGE_DELETE') this.handleDelete(p.d as { id: string; channel_id: string });
    else if (p.op === 0 && p.t === 'GUILD_CREATE') {
      this.#noteLocale(undefined, (p.d as { id?: string }).id, (p.d as { preferred_locale?: string }).preferred_locale);
      this.noteGuild(p.d as GuildInfo);
    } else if (p.op === 0 && p.t === 'GUILD_DELETE') this.#leftGuild((p.d as { id: string; unavailable?: boolean }));
    else if (p.op === 0 && (p.t === 'THREAD_CREATE' || p.t === 'THREAD_UPDATE')) this.#noteThread(p.d as { id?: string; parent_id?: string | null });
    else if (p.op === 0 && (p.t === 'CHANNEL_CREATE' || p.t === 'CHANNEL_UPDATE')) this.#noteChannel(p.d as { id?: string; guild_id?: string; name?: string; type?: number });
    // C24 / T78: someone joined or left a server with a channel linked to a group chat (sent with the Server Members intent, asked for while a channel is linked).
    else if (p.op === 0 && p.t === 'GUILD_MEMBER_REMOVE') await this.memberLeft(p.d as { guild_id: string; user: DUser });
    else if (p.op === 0 && p.t === 'GUILD_MEMBER_ADD') await this.memberJoined(p.d as { guild_id: string; user: DUser });
    else if (p.op === 0 && p.t === 'INTERACTION_CREATE') {
      const i = p.d as DInteraction;
      if (i?.id && !firstDelivery(this.#app, 'discord', `i:${i.id}`)) return;
      await this.#onInteraction(i);
    }
  }

  /** Phase 107: interactions by type first: commands, autocomplete, then buttons and selects. */
  async #onInteraction(i: DInteraction): Promise<void> {
    this.#noteLocale((i.user ?? i.member?.user)?.id, undefined, i.locale);
    if (i.type === 2) return this.#onCommand(i);
    if (i.type === 4) return this.#onAutocomplete(i);
    if (i.data?.custom_id?.startsWith('md:')) return this.#onModelPick(i);
    const rs = i.data?.custom_id?.match(/^rs:(\d{5,25}):(\d{5,25})$/);
    if (rs) return this.#onSkipButton(i, rs[1]!, rs[2]!);
    const who = i.user ?? i.member?.user;
    // Phase 115 (BR1): the progress message's Stop (the same as /stop; owner only, checked here).
    const st = i.data?.custom_id?.match(/^st:([\w-]+)$/);
    if (st) {
      const owner = Boolean(who && isDiscordOwner(discordSettings(this.#app), who.id));
      const content = !owner ? say(this.#app, askerLanguage(i.locale), en('Only the person who runs me can stop this.')) : this.#tr(this.#stopTurn(st[1]) ? en('Stopping.') : en('Nothing to stop.'));
      return void (await this.#rest('POST', `/interactions/${i.id}/${i.token}/callback`, { type: 4, data: { content, flags: 64 } }));
    }
    // S10 (docs/CHOICES.md): a pick-an-answer button (owner only); a pick runs her turn as his own message.
    if (i.data?.custom_id?.startsWith('ch:')) {
      const cb = (body: Record<string, unknown>) => this.#rest('POST', `/interactions/${i.id}/${i.token}/callback`, body);
      if (!who || !isDiscordOwner(discordSettings(this.#app), who.id)) return void (await cb({ type: 4, data: { content: say(this.#app, askerLanguage(i.locale), en('Only the owner can answer that.')), flags: 64 } }));
      const r = choiceButton(this.#app, i.data.custom_id, (t) => this.#tr(t));
      if (r?.buttons) await cb({ type: 7, data: { components: choiceRows(r.buttons) } });
      else if (r?.edit) await cb({ type: 7, data: { content: r.edit, components: [] } });
      else await cb({ type: 4, data: { content: r?.text ?? '', flags: 64 } });
      const channelId = i.channel_id ?? i.channel?.id;
      if (r?.send && channelId) return this.handleMessage({ id: i.message?.id ?? i.id, channel_id: channelId, ...(i.guild_id ? { guild_id: i.guild_id } : {}), author: who, content: r.send });
      return;
    }
    // Phase 119: the ⏰ buttons and the pickup offer (owner only, checked here); the row is updated in place.
    if (i.data?.custom_id && /^(wm|pk|cu):/.test(i.data.custom_id)) {
      if (!who || !isDiscordOwner(discordSettings(this.#app), who.id)) return void (await this.#rest('POST', `/interactions/${i.id}/${i.token}/callback`, { type: 4, data: { content: say(this.#app, askerLanguage(i.locale), en('Only the owner can answer that.')), flags: 64 } }));
      const r = chatButton(this.#app, i.data.custom_id);
      return void (await this.#rest('POST', `/interactions/${i.id}/${i.token}/callback`, { type: 7, data: { ...(r?.edit ? { content: r.edit } : {}), components: [] } }));
    }
    // T178 (G3): Go under her /plan answer, the same as /plan go (owner only, checked here; that plan must still be waiting in this channel).
    if (i.data?.custom_id?.startsWith('pg:')) {
      const cb = (body: Record<string, unknown>) => this.#rest('POST', `/interactions/${i.id}/${i.token}/callback`, body);
      if (!who || !isDiscordOwner(discordSettings(this.#app), who.id)) return void (await cb({ type: 4, data: { content: say(this.#app, askerLanguage(i.locale), en('Only the owner can answer that.')), flags: 64 } }));
      const channelId = i.channel_id ?? i.channel?.id ?? '';
      const at = this.#placeOf(who.id, i.guild_id, channelId);
      const conv = planGoTarget(this.#app, i.data.custom_id);
      const ok = Boolean(channelId && (at.place === 'owner-dm' || at.place === 'work-room') && conv && conv.channelKey === channelId);
      if (!ok) return void (await cb({ type: 7, data: { content: this.#tr(en('No longer waiting')), components: [] } }));
      // Type 7: the row stays, without its button (pressed once).
      await cb({ type: 7, data: { components: [] } });
      return this.#typedCommand({ id: i.message?.id ?? i.id, channel_id: channelId, ...(i.guild_id ? { guild_id: i.guild_id } : {}), author: who, content: '/plan go' }, { name: 'plan', args: 'go', form: 'typed' }, at.place, true, Boolean(i.guild_id) && (await this.#isNsfw(channelId)));
    }
    const m = i.data?.custom_id?.match(/^ap:([\w-]+):([01])$/);
    let reply = 'Only the owner can answer that.';
    if (m && who && isDiscordOwner(discordSettings(this.#app), who.id)) reply = decideAnyCompanion(this.#app, m[1], m[2] === '1') ? this.#tr(m[2] === '1' ? en('Allowed.') : en('Denied.')) : this.#tr('That request is no longer waiting.');
    // Type 4 = reply with a message (ephemeral flag 64).
    await this.#rest('POST', `/interactions/${i.id}/${i.token}/callback`, { type: 4, data: { content: reply, flags: 64 } });
  }

  /** T178: keeps a person's (or a server's) Discord locale, a few hundred at most. */
  #noteLocale(userId: string | undefined, guildId: string | undefined, locale: string | undefined): void {
    const map = userId ? this.#userLocale : this.#guildLocale;
    const key = userId ?? guildId;
    if (!key || !locale) return;
    map.delete(key);
    map.set(key, locale);
    if (map.size > 500) map.delete(map.keys().next().value!);
  }

  /** T178: the language for someone other than the owner: theirs, else the server's, else English. */
  #otherLang(userId: string, guildId: string | undefined): string {
    return askerLanguage(this.#userLocale.get(userId) ?? (guildId ? this.#guildLocale.get(guildId) : undefined));
  }

  /** Phase 107: where a command was used and by whom (the server decides; menus are only a display). */
  #placeOf(userId: string, guildId: string | undefined, channelId?: string): { place: Place; fromOwner: boolean; ownerWork: boolean; reachable: boolean } {
    const cfg = forServer(discordSettings(this.#app), guildId, channelId ?? '', channelId ? this.#threadParent.get(channelId) : undefined);
    const fromOwner = isDiscordOwner(cfg, userId);
    const isDm = !guildId;
    const ownerWork = !isDm && fromOwner && cfg.ownerWorkInServers === true;
    const place: Place = isDm ? (fromOwner ? 'owner-dm' : 'partner-dm') : ownerWork ? 'work-room' : 'room';
    // DMs from others are ignored (as before); servers only when she answers there.
    return { place, fromOwner, ownerWork, reachable: isDm ? fromOwner : cfg.allowServers || ownerWork };
  }

  #adapter(channelId: string, place: Place, nsfw: boolean, asker?: { userId: string; name?: string; msgId?: string }): BridgeAdapter {
    const app = this.#app;
    const ownerSide = place === 'owner-dm' || place === 'work-room';
    const channel = place === 'work-room' ? (nsfw ? 'discord-work-nsfw' : 'discord-work') : nsfw ? 'discord-nsfw' : 'discord';
    return {
      // Phase 116: /steer and /queue with their text (the turn's reply goes to the channel as usual).
      ...(asker
        ? {
            take: (kind: 'steer' | 'queue' | 'interrupt', text: string) => {
              const conv = app.store.currentChannelConversation(channel, channelId, ownerSide ? 'owner' : 'partner') ?? this.#newConversation(channel, channelId, place === 'owner-dm', place === 'work-room');
              const content = place === 'owner-dm' ? text : `[${(asker.name ?? 'someone').replace(/[[\]]/g, '')}]: ${text}`;
              return this.#enqueue(conv, channelId, content, ownerSide, false, [], { place, lang: ownerSide ? ownerLanguage(app) : 'en', userId: asker.userId, ...(asker.name ? { name: asker.name } : {}), ...(asker.msgId ? { msgId: asker.msgId } : {}) }, {}, kind, false);
            },
            // T172 (G3): /plan and /plan go, only on his side (his DM or a room he works in).
            ...(ownerSide
              ? {
                  plan: (mode: 'first' | 'go', text: string) => {
                    const conv = app.store.currentChannelConversation(channel, channelId, 'owner') ?? this.#newConversation(channel, channelId, place === 'owner-dm', place === 'work-room');
                    const content = place === 'owner-dm' ? text : `[${(asker.name ?? 'someone').replace(/[[\]]/g, '')}]: ${text}`;
                    return this.#enqueue(conv, channelId, content, true, false, [], { place, lang: ownerLanguage(app), userId: asker.userId, ...(asker.name ? { name: asker.name } : {}), ...(asker.msgId ? { msgId: asker.msgId } : {}) }, { planChat: true, ...(mode === 'first' ? { planFirst: true } : { planGo: true }) }, 'queue', false);
                  },
                }
              : {}),
          }
        : {}),
      currentSession: () => app.store.currentChannelConversation(channel, channelId, ownerSide ? 'owner' : 'partner'),
      startSession: (prev) => (prev ? nextSession(app, prev) : this.#newConversation(channel, channelId, place === 'owner-dm', place === 'work-room')),
      ...(place === 'work-room' ? { roomSession: () => roomConversation(app, 'discord', channelId) } : {}),
      stopTurn: (id) => this.#stopTurn(id),
      clearQueue: (id) => this.#clearQueue(id),
      resetGuard: () => void this.#botGuard.delete(channelId),
      progressKey: { bridge: 'discord', key: channelId },
      // Phase 113: /bug and /idea link to the report sheet when the server knows its address.
      ...(accessInfo().url ? { appLink: accessInfo().url! } : {}),
    };
  }

  /** Phase 107: a slash command. Answered inside Discord's 3 seconds: at once, or "thinking…" first and the edit after. */
  async #onCommand(i: DInteraction): Promise<void> {
    const app = this.#app;
    const who = i.member?.user ?? i.user;
    const channelId = i.channel_id ?? i.channel?.id ?? '';
    const name = String(i.data?.name ?? '');
    const callback = (body: unknown) => this.#rest('POST', `/interactions/${i.id}/${i.token}/callback`, body);
    if (name === 'ask' && who && channelId) return this.#onAsk(i, who, channelId);
    if (!who || !channelId || !isCommandName(name)) return void (await callback({ type: 4, data: { content: say(app, askerLanguage(i.locale), en('I don\'t know that command.')), flags: 64 } }));
    const at = this.#placeOf(who.id, i.guild_id, channelId);
    const lang = at.fromOwner ? ownerLanguage(app) : askerLanguage(i.locale);
    const asker: Asker = who.bot ? 'bot' : at.fromOwner ? 'owner' : 'person';
    const opt = (n: string) => String(i.data?.options?.find((o) => o.name === n)?.value ?? '');
    const cmd: ParsedCommand = { name, args: name === 'new' ? (opt('for') === 'room' ? 'room' : '') : name === 'model' ? opt('name') : name === 'remember' || name === 'steer' || name === 'queue' || name === 'btw' || name === 'plan' ? opt('text') : name === 'continue' ? opt('which') : '', form: 'native' };
    if (!at.reachable || !commandAllowed(at.place, asker, name)) {
      const r = at.reachable ? await runCommand({ app, bridge: 'discord', place: at.place, who: asker, lang, cmd, adapter: this.#adapter(channelId, at.place, false) }) : { text: say(app, lang, en('Only the person who runs me can use that here.')) };
      return void (await callback({ type: 4, data: { content: r.text || '…', flags: 64, allowed_mentions: { parse: [] } } }));
    }
    // Private results (status, model, remember, help) only for the person who asked.
    // Phase 116: /btw answers only the asker (deferred: the side call takes a moment); /steer and /queue say "Got it" to him alone.
    const ephemeral = name === 'status' || name === 'model' || name === 'remember' || name === 'help' || name === 'settings' || name === 'btw' || name === 'steer' || name === 'queue';
    const deferred = name === 'status' || name === 'model' || name === 'new' || name === 'remember' || name === 'btw';
    if (deferred) await callback({ type: 5, data: { flags: ephemeral ? 64 : 0 } });
    let r: CommandReply;
    try {
      const nsfw = Boolean(i.guild_id) && (await this.#isNsfw(channelId));
      r = await runCommand({ app, bridge: 'discord', place: at.place, who: asker, lang, cmd, adapter: this.#adapter(channelId, at.place, nsfw, { userId: who.id, name: who.global_name || who.username }) });
      if ((name === 'steer' || name === 'queue') && !r.text) r = { ...r, text: say(app, lang, en('Got it.')) };
    } catch (err) {
      r = { text: say(app, lang, en('(Something went wrong: {error})'), { error: (err as Error).message }) };
    }
    const data: Record<string, unknown> = { content: r.text || say(app, lang, en('Nothing to stop.')), allowed_mentions: { parse: [] }, ...this.#components(r, lang) };
    if (r.approval) void r.approval.done.then((t) => this.#rest('POST', `/webhooks/${this.#appId ?? i.application_id}/${i.token}`, { content: t, flags: 64 })).catch(() => undefined);
    if (deferred) await this.#rest('PATCH', `/webhooks/${this.#appId ?? i.application_id}/${i.token}/messages/@original`, data);
    else await callback({ type: 4, data: { ...data, ...(ephemeral || r.ownerOnly || r.refused ? { flags: 64 } : {}) } });
  }

  /** Phase 107: the select for /model picks, or Allow / Deny for a /remember that asks first. */
  #components(r: CommandReply, lang: string): Record<string, unknown> {
    if (r.choices?.length && r.conversationId) {
      this.#picks.set(r.conversationId, r.choices);
      return { components: [{ type: 1, components: [{ type: 3, custom_id: `md:${r.conversationId}`, placeholder: say(this.#app, lang, en('Pick a model')), options: r.choices.slice(0, 25).map((m, n) => ({ label: m.model.slice(0, 100), description: m.provider.slice(0, 100), value: String(n) })) }] }] };
    }
    if (r.approval) return { components: [{ type: 1, components: [{ type: 2, style: 3, label: say(this.#app, lang, en('Allow')), custom_id: `ap:${r.approval.id}:1` }, { type: 2, style: 4, label: say(this.#app, lang, en('Deny')), custom_id: `ap:${r.approval.id}:0` }] }] };
    // Phase 123: Undo under a /compact reply.
    if (r.buttons?.length) return { components: [{ type: 1, components: r.buttons.slice(0, 5).map((b) => ({ type: 2, style: 2, label: b.label.slice(0, 80), custom_id: b.data })) }] };
    return {};
  }

  /** Phase 107: /model name suggestions (the owner only; others get none). */
  async #onAutocomplete(i: DInteraction): Promise<void> {
    const who = i.member?.user ?? i.user;
    const typed = String(i.data?.options?.find((o) => o.focused)?.value ?? '').toLowerCase();
    const list = who && isDiscordOwner(discordSettings(this.#app), who.id) ? (await modelChoices(this.#app)).filter((m) => m.model.toLowerCase().includes(typed)).slice(0, 25) : [];
    await this.#rest('POST', `/interactions/${i.id}/${i.token}/callback`, { type: 8, data: { choices: list.map((m) => ({ name: `${m.model} · ${m.provider}`.slice(0, 100), value: m.model.slice(0, 100) })) } });
  }

  /** Phase 107: a /model pick from the select (owner only, checked again). */
  async #onModelPick(i: DInteraction): Promise<void> {
    const app = this.#app;
    const who = i.member?.user ?? i.user;
    const convId = i.data!.custom_id!.slice(3);
    const callback = (body: unknown) => this.#rest('POST', `/interactions/${i.id}/${i.token}/callback`, body);
    if (!who || !isDiscordOwner(discordSettings(app), who.id)) return void (await callback({ type: 4, data: { content: say(app, askerLanguage(i.locale), en('Only the person who runs me can change that.')), flags: 64 } }));
    const lang = ownerLanguage(app);
    const conv = app.store.getConversation(convId);
    const pick = this.#picks.get(convId)?.[Number(i.data?.values?.[0])];
    if (!conv || !pick) return void (await callback({ type: 4, data: { content: say(app, lang, en('That list is out of date. Send /model again.')), flags: 64 } }));
    // Type 7 = update the message the select was on.
    await callback({ type: 7, data: { content: setSessionModel(app, conv, pick, lang), components: [] } });
  }

  /** Phase 107: a typed command (/new, !new, "Sara new") in a message that reached her. */
  async #typedCommand(msg: DMessage, cmd: ParsedCommand, place: Place, fromOwner: boolean, nsfw: boolean): Promise<void> {
    const app = this.#app;
    const lang = fromOwner ? ownerLanguage(app) : this.#otherLang(msg.author.id, msg.guild_id);
    const r = await runCommand({ app, bridge: 'discord', place, who: fromOwner ? 'owner' : 'person', lang, cmd, adapter: this.#adapter(msg.channel_id, place, nsfw, { userId: msg.author.id, name: msg.author.global_name || msg.author.username, msgId: msg.id }) });
    if (!r.text && !r.choices?.length) return;
    const extra = this.#components(r, lang);
    const room = place === 'room' || place === 'work-room';
    if (r.ownerOnly && room && !r.refused) {
      // Owner-only details from a server channel go to his DMs; the channel only hears that.
      const dm = await this.#rest<{ id: string }>('POST', '/users/@me/channels', { recipient_id: msg.author.id }).catch(() => undefined);
      if (dm?.id) {
        await this.send(dm.id, r.text, extra);
        if (r.approval) void r.approval.done.then((t) => this.send(dm.id, t)).catch(() => undefined);
        return void (await this.send(msg.channel_id, say(app, lang, en('I sent you the details in a direct message.'))));
      }
      return void (await this.send(msg.channel_id, say(app, lang, en('Send me a private message first, then try again.'))));
    }
    await this.send(msg.channel_id, r.text, extra);
    if (r.approval) void r.approval.done.then((t) => this.send(msg.channel_id, t)).catch(() => undefined);
  }

  #stopTurn(conversationId: string): boolean {
    if (this.#app.stopTurn?.(conversationId)) return true;
    const a = this.#aborts.get(conversationId);
    if (!a || a.signal.aborted) return false;
    a.abort(new Error('stopped'));
    return true;
  }

  #clearQueue(conversationId: string): number {
    return pendingFor(this.#app).clear(conversationId);
  }

  /** Phase 61: her app lines to the owner in the owner's app language (partners get the English ones). */
  #tr(text: string, params?: Record<string, unknown>): string {
    return tr(text, appLanguage(this.#app.settings.get()), params, identityOf(this.#app.persona));
  }

  async send(channelId: string, text: string, extra: Record<string, unknown> = {}): Promise<void> {
    for (const part of splitDiscord(text)) {
      // Phase 115 (B2): through the pacer, ahead of files and progress edits; a 429 waits and retries.
      const m = await this.#sendNative<{ id?: string }>(channelId, { ...extra, content: part, allowed_mentions: { parse: [] } });
      // Phase 110: her own lines in a room she keeps up with are logged too (with Discord's id).
      this.#herLine(channelId, m?.id, part);
    }
  }

  // ------------------------------------------------------------------ Phase 110 (CH4): keeping up

  #keeping(channelId: string): KeepRoom | undefined {
    try {
      const r = keepRoomByKey(this.#app, 'discord', channelId);
      return reading(r) ? r : undefined;
    } catch {
      return undefined;
    }
  }

  #herLine(channelId: string, id: string | undefined, text: string): void {
    const room = this.#keeping(channelId);
    if (!room || !this.#me) return;
    const line = logLine(this.#app, room, { platformId: id ?? null, authorId: this.#me.id, author: this.#app.persona.name, who: 'her', text });
    if (line) noteHerLine(this.#app, room, line.id);
  }

  /**
   * T199: the files a message that calls her brings: its own, else (when it asks something) those of
   * the message it replies to or of the same person's message just before it (15 minutes), so
   * "here's my PDF" then "@her review it" works. Only the same person's files are taken this way.
   */
  #filesFor(msg: DMessage, asks: boolean): DAttachment[] {
    const own = msg.attachments ?? [];
    if (!msg.guild_id || own.some((a) => !(a.content_type ?? '').startsWith('audio/'))) {
      if (msg.guild_id) this.#recent.clear(msg.channel_id, msg.author.id);
      return own;
    }
    if (!asks) return own;
    const ref = msg.referenced_message;
    const back = ref?.author?.id === msg.author.id && ref.attachments?.length ? ref.attachments : this.#recent.take(msg.channel_id, msg.author.id);
    if (back === ref?.attachments) this.#recent.clear(msg.channel_id, msg.author.id);
    return [...own, ...back.filter((a) => !(a.content_type ?? '').startsWith('audio/'))];
  }

  /**
   * T200: "read the PDF Scott posted": the files of an earlier message in this channel that a
   * question means (someone else's message it replies to, else the last messages of the channel,
   * fetched again so the signed links are fresh). Never her own posts or bots'. Read once, as theirs.
   */
  async #earlierFiles(msg: DMessage, question: string): Promise<{ author: DUser; files: DAttachment[] } | undefined> {
    const usable = (a: DAttachment) => !(a.content_type ?? '').startsWith('audio/') && !(a.content_type ?? '').startsWith('image/');
    const ref = msg.referenced_message;
    if (ref?.id && ref.author && ref.author.id !== this.#me?.id && !ref.author.bot && ref.attachments?.some(usable)) {
      // The referenced copy in the event can carry an old link: fetch the message again.
      const fresh = await this.#rest<DMessage>('GET', `/channels/${msg.channel_id}/messages/${ref.id}`).catch(() => undefined);
      return { author: ref.author, files: (fresh?.attachments ?? ref.attachments).filter(usable) };
    }
    const list = await this.#rest<DMessage[]>('GET', `/channels/${msg.channel_id}/messages?limit=${EARLIER_MESSAGES}&before=${msg.id}`).catch(() => undefined);
    if (!Array.isArray(list)) return undefined;
    const cands: EarlierCandidate<{ author: DUser; att: DAttachment }>[] = list
      .filter((m) => m?.author && m.author.id !== this.#me?.id && !m.author.bot && !m.webhook_id && m.attachments?.some(usable))
      .map((m) => ({ authorId: m.author.id, authorName: m.author.global_name || m.author.username, at: Date.parse(m.timestamp ?? '') || 0, files: m.attachments!.filter(usable).map((a) => ({ name: a.filename ?? 'file', item: { author: m.author, att: a } })) }));
    const pick = pickEarlier(question, cands, this.#app.now().getTime());
    if (!pick) return undefined;
    return { author: pick.files[0].item.author, files: pick.files.map((f) => f.item.att) };
  }

  /** T199: an attachment, downloaded when it is used (the CDN link is signed and expires). */
  #chatFile(a: DAttachment): ChatFile {
    return {
      name: (a.filename ?? decodeURIComponent(new URL(a.url).pathname.split('/').pop() ?? 'file')).slice(0, 120) || 'file',
      ...(a.content_type ? { mime: a.content_type } : {}),
      ...(a.size !== undefined ? { size: a.size } : {}),
      get: async () => {
        const res = await netFetch(a.url, { signal: AbortSignal.timeout(120_000) });
        if (!res.ok) throw new Error(`download failed (${res.status})`);
        return Buffer.from(await res.arrayBuffer());
      },
    };
  }

  /** A message's text as the log keeps it: mentions by name, attachments as [photo] [file: x.pdf] [voice message]. */
  #logText(msg: Partial<DMessage>): string {
    let t = String(msg.content ?? '');
    for (const u of msg.mentions ?? []) t = t.replace(new RegExp(`<@!?${u.id}>`, 'g'), `@${u.id === this.#me?.id ? this.#app.persona.name : u.global_name || u.username}`);
    const marks = (msg.attachments ?? []).map((a) => {
      const ct = a.content_type ?? '';
      if ((msg.flags ?? 0) & 8192 || ct.startsWith('audio/')) return '[voice message]';
      if (ct.startsWith('image/')) return '[photo]';
      if (ct.startsWith('video/')) return '[video]';
      return `[file: ${(a.filename ?? 'file').slice(0, 80)}]`;
    });
    return [t.trim(), ...marks].filter(Boolean).join(' ');
  }

  /**
   * §7.3 capture: runs first in handleMessage, before the bot guard and the called check, only for
   * rooms with keep-up on. It stores the line and nothing else (no turn, tool, hook or plugin event).
   */
  #passive(msg: DMessage): void {
    if (!msg.guild_id) return;
    const room = this.#keeping(msg.channel_id);
    if (!room) return;
    const isBot = Boolean(msg.author.bot || msg.webhook_id);
    const who: Who = isBot ? 'bot' : isDiscordOwner(discordSettings(this.#app), msg.author.id) ? 'owner' : 'person';
    const text = this.#logText(msg);
    if (!text) return;
    const at = msg.timestamp && !Number.isNaN(Date.parse(msg.timestamp)) ? new Date(Math.min(Date.parse(msg.timestamp), this.#app.now().getTime())).toISOString() : undefined;
    logLine(this.#app, room, { platformId: msg.id, authorId: msg.author.id, author: msg.author.global_name || msg.author.username, who, text, replyTo: msg.message_reference?.message_id ?? msg.referenced_message?.id ?? null, ...(at ? { at } : {}) });
    void maybeSummarize(this.#app, room);
  }

  /** MESSAGE_UPDATE (public for tests): the logged line takes the new text. */
  handleUpdate(d: Partial<DMessage> & { id: string; channel_id: string }): void {
    const room = this.#keeping(d.channel_id);
    if (!room || d.content === undefined) return;
    editLine(this.#app, room, d.id, this.#logText(d));
  }

  /** MESSAGE_DELETE (public for tests): a deleted message is removed from the log. */
  handleDelete(d: { id: string; channel_id: string }): void {
    const room = this.#keeping(d.channel_id);
    if (room) deleteLine(this.#app, room, d.id);
  }

  /** GUILD_DELETE without `unavailable`: she was removed from the server; keep-up stops in its channels. */
  #leftGuild(d: { id: string; unavailable?: boolean }): void {
    if (d.unavailable) return;
    this.#guilds.delete(d.id);
    for (const [ch, info] of this.#chanInfo) {
      if (info.guildId !== d.id) continue;
      const r = keepRoomByKey(this.#app, 'discord', ch);
      if (r) leftRoom(this.#app, r.id);
      // C24: off the server: a channel linked to a group chat is unlinked (T78: its webhook is forgotten).
      if (linkedChatGone(this.#app, 'discord', ch)) {
        void this.#forgetHook(ch);
        this.linksChanged();
      }
    }
  }

  /**
   * §7.2 the platform check: Sara already requires MESSAGE_CONTENT (4014 otherwise), so she sees
   * every message once connected; *Read Message History* is checked with one tiny read (the
   * opt-in backfill needs it).
   */
  async checkRoom(channelId: string): Promise<{ seesAll: string; history: boolean; reason?: string }> {
    const r = keepRoomByKey(this.#app, 'discord', channelId);
    if (!this.#me || this.#stopped) return { seesAll: r?.seesAll ?? 'no:not connected', history: false, reason: 'not connected' };
    let history = true;
    let reason: string | undefined;
    try {
      await this.#rest('GET', `/channels/${channelId}/messages?limit=1`);
    } catch (err) {
      history = false;
      reason = /Missing Access|Missing Permissions|403|50001|50013/i.test((err as Error).message) ? 'Read Message History is off for her in this channel' : (err as Error).message.slice(0, 160);
    }
    if (r) setSeesAll(this.#app, r.id, 'yes');
    return { seesAll: 'yes', history, ...(reason ? { reason } : {}) };
  }

  /** §7.3 start of the log: at opt-in, up to the last 100 messages from the past day (needs Read Message History). */
  async backfill(channelId: string): Promise<{ read: number; skipped?: string }> {
    const room = this.#keeping(channelId);
    if (!room) return { read: 0, skipped: 'keep-up is off' };
    let list: DMessage[];
    try {
      list = await this.#rest<DMessage[]>('GET', `/channels/${channelId}/messages?limit=100`);
    } catch (err) {
      return { read: 0, skipped: /Missing Access|Missing Permissions|403|50001|50013/i.test((err as Error).message) ? 'Read Message History is off for her in this channel' : (err as Error).message.slice(0, 160) };
    }
    const since = this.#app.now().getTime() - 24 * 3600_000;
    const day = (Array.isArray(list) ? list : []).filter((m) => m && m.id && m.author && Date.parse(m.timestamp ?? '') >= since).slice(0, 100).reverse();
    let read = 0;
    for (const m of day) {
      const who: Who = m.author.id === this.#me?.id ? 'her' : m.author.bot || m.webhook_id ? 'bot' : isDiscordOwner(discordSettings(this.#app), m.author.id) ? 'owner' : 'person';
      const text = this.#logText(m);
      if (!text) continue;
      const line = logLine(this.#app, room, { platformId: m.id, authorId: m.author.id, author: who === 'her' ? this.#app.persona.name : m.author.global_name || m.author.username, who, text, replyTo: m.message_reference?.message_id ?? null, at: new Date(Date.parse(m.timestamp!)).toISOString() });
      if (!line) continue;
      read++;
      // Her own lines from the last day are her "last line" (the topic then is what the room said up to it).
      if (who === 'her') noteHerLine(this.#app, room, line.id);
    }
    if (read) void maybeSummarize(this.#app, room);
    return { read };
  }

  async #isNsfw(channelId: string): Promise<boolean> {
    if ((discordSettings(this.#app).nsfwChannelIds ?? []).includes(channelId)) return true;
    if (!this.#nsfw.has(channelId)) {
      const ch = await this.#rest<{ nsfw?: boolean; name?: string; guild_id?: string }>('GET', `/channels/${channelId}`).catch(() => ({ nsfw: false }) as { nsfw?: boolean; name?: string; guild_id?: string });
      this.#nsfw.set(channelId, Boolean(ch.nsfw));
      this.#chanInfo.set(channelId, { ...(typeof ch.name === 'string' ? { name: ch.name } : {}), ...(typeof ch.guild_id === 'string' ? { guildId: ch.guild_id } : {}) });
    }
    return this.#nsfw.get(channelId)!;
  }

  /**
   * Phase 108 (B3): the room's real name ("#general · My Server", or the person in a DM) for the
   * app's row chips and session titles. The server's name is asked once a day at most; a failure
   * keeps the old name (or none), never the message.
   */
  async #noteRoom(msg: DMessage, nsfw: boolean): Promise<void> {
    const app = this.#app;
    if (!msg.guild_id) {
      noteRoom(app, { bridge: 'discord', key: msg.channel_id, kind: 'dm', title: msg.author.global_name || msg.author.username || 'DM' });
      return;
    }
    const cur = roomOf(app, 'discord', msg.channel_id);
    if (!roomStale(cur, app.now())) return;
    // New, or a day old: ask Discord (the nsfw flag comes along).
    let info = cur ? undefined : this.#chanInfo.get(msg.channel_id);
    if (!info?.name) {
      const ch = await this.#rest<{ nsfw?: boolean; name?: string; guild_id?: string }>('GET', `/channels/${msg.channel_id}`).catch(() => ({}) as { nsfw?: boolean; name?: string; guild_id?: string });
      info = { ...(typeof ch.name === 'string' ? { name: ch.name } : {}), ...(typeof ch.guild_id === 'string' ? { guildId: ch.guild_id } : {}) };
      this.#chanInfo.set(msg.channel_id, info);
      if (typeof ch.nsfw === 'boolean') this.#nsfw.set(msg.channel_id, ch.nsfw);
    }
    if (!info.name) return;
    const gid = info.guildId ?? msg.guild_id;
    let g = this.#guildNames.get(gid);
    if (!g || Date.now() - g.at > 24 * 3600_000) {
      const r = await this.#rest<{ name?: string }>('GET', `/guilds/${gid}`).catch(() => ({}) as { name?: string });
      g = { ...(typeof r.name === 'string' ? { name: r.name } : g?.name ? { name: g.name } : {}), at: Date.now() };
      this.#guildNames.set(gid, g);
    }
    const room = noteRoom(app, { bridge: 'discord', key: msg.channel_id, kind: 'room', title: info.name, parentTitle: g.name ?? null, adult: nsfw });
    // Sessions still called by the placeholder ("Discord channel 1234") get the real name; his own titles stay.
    const name = discordRoomName(room);
    const tail = msg.channel_id.slice(-4);
    if (name) for (const c of app.store.sessionsByKey(msg.channel_id, ['discord', 'discord-nsfw', 'discord-work', 'discord-work-nsfw'])) {
      if (c.title === `Discord channel ${tail}`) app.store.renameQuietly(c.id, `Discord: ${name}`);
      else if (c.title === `Discord work: channel ${tail}`) app.store.renameQuietly(c.id, `Discord work: ${name}`);
    }
  }

  /** C24: someone left a server (public for tests): a line in each group chat a channel of that server is linked to. */
  memberLeft(d: { guild_id: string; user: DUser }): Promise<void> {
    return this.#memberChanged(d, false);
  }

  /** T78: someone joined a server (GUILD_MEMBER_ADD; public for tests). */
  memberJoined(d: { guild_id: string; user: DUser }): Promise<void> {
    return this.#memberChanged(d, true);
  }

  async #memberChanged(d: { guild_id: string; user: DUser }, joined: boolean): Promise<void> {
    if (!d?.user || d.user.bot || !d.guild_id) return;
    const name = d.user.global_name || d.user.username;
    for (const ch of this.#linkedChannels()) {
      let gid = this.#chanInfo.get(ch)?.guildId;
      if (!gid) {
        // After a restart the channel's server isn't known yet: ask once.
        const c = await this.#rest<{ name?: string; guild_id?: string }>('GET', `/channels/${ch}`).catch(() => ({}) as { name?: string; guild_id?: string });
        if (typeof c.guild_id === 'string') this.#chanInfo.set(ch, { ...this.#chanInfo.get(ch), ...(typeof c.name === 'string' ? { name: c.name } : {}), guildId: c.guild_id });
        gid = c.guild_id;
      }
      if (gid === d.guild_id) linkedPersonChanged(this.#app, 'discord', ch, name, joined);
    }
  }

  /** T78: the Discord channels linked to a group chat. */
  #linkedChannels(): string[] {
    try {
      return serverRooms(this.#app).list().flatMap((r) => (r.links ?? []).filter((l) => l.bridge === 'discord').map((l) => l.key));
    } catch {
      return [];
    }
  }

  /** T78: the intents to ask for: the Server Members intent only while a channel is linked (and Discord hasn't refused it). */
  #intents(): number {
    return DISCORD_INTENTS | (this.#members !== 'refused' && !this.#app.member && this.#linkedChannels().length ? DISCORD_MEMBERS_INTENT : 0);
  }

  /** T78: a channel was linked or unlinked: when the intents change, the gateway connects again with the new ones. */
  linksChanged(): void {
    if (this.#stopped || !this.#sock || this.#intentsSent === undefined) return;
    if (this.#intents() !== this.#intentsSent) this.#sock.close();
  }

  /** T78: what the room settings say about a linked channel (how her companions post there, joins and leaves). */
  roomNotes(channelId: string): string[] {
    const st = this.#hookState.get(channelId);
    const out: string[] = [this.#hookOf(channelId) ? HOOK_ON_NOTE : st?.kind === 'no-permission' ? HOOK_NO_PERMISSION_NOTE : st?.kind === 'failed' ? HOOK_FAILED_NOTE : HOOK_UNKNOWN_NOTE];
    if (this.#members === 'refused') out.push(MEMBERS_OFF_NOTE);
    return out;
  }

  /** T78: a channel was just linked: its webhook is made (or found) now, so the settings can say how it went. */
  async prepareRoom(channelId: string): Promise<string[]> {
    await this.#roomHook(channelId, true);
    this.linksChanged();
    return this.roomNotes(channelId);
  }

  /** T78: a channel was unlinked: its webhook is removed (in Discord and the vault). */
  async roomUnlinked(channelId: string): Promise<void> {
    await this.#forgetHook(channelId);
    this.linksChanged();
  }

  /** The channel's saved webhook (never logged). */
  #hookOf(channelId: string): { id: string; token: string } | undefined {
    let raw: string | undefined;
    try {
      raw = this.#app.vault.get(discordHookVault(channelId, this.#app.companionId));
    } catch {
      return undefined;
    }
    if (!raw) return undefined;
    try {
      const h = JSON.parse(raw) as { id?: unknown; token?: unknown };
      return typeof h.id === 'string' && typeof h.token === 'string' ? { id: h.id, token: h.token } : undefined;
    } catch {
      return undefined;
    }
  }

  async #forgetHook(channelId: string): Promise<void> {
    const h = this.#hookOf(channelId);
    this.#hookState.delete(channelId);
    if (!h) return;
    try {
      this.#app.vault.delete(discordHookVault(channelId, this.#app.companionId));
    } catch {
      /* a vault that can't be written keeps it; it is still never logged */
    }
    // Deleting a webhook with its token needs no bot permission.
    await netFetch(`${this.#api}/webhooks/${h.id}/${h.token}`, { method: 'DELETE', signal: AbortSignal.timeout(15_000) }).catch(() => undefined);
  }

  /**
   * T78: the linked channel's webhook: the saved one, one her bot made before, or a new one. Needs
   * the Manage Webhooks permission; without it (or when Discord refuses) undefined, and the next try
   * waits HOOK_RETRY_MS unless `force`.
   */
  async #roomHook(channelId: string, force = false): Promise<{ id: string; token: string } | undefined> {
    const saved = this.#hookOf(channelId);
    if (saved) return saved;
    if (!this.#me || this.#stopped) return undefined;
    const st = this.#hookState.get(channelId);
    if (st && !force && Date.now() - st.at < HOOK_RETRY_MS) return undefined;
    try {
      const list = await this.#rest<DWebhook[]>('GET', `/channels/${channelId}/webhooks`);
      const mine = (Array.isArray(list) ? list : []).find((w) => w.type === 1 && w.id && w.token && ((this.#appId && w.application_id === this.#appId) || w.user?.id === this.#me?.id));
      const made = mine ?? (await this.#rest<DWebhook>('POST', `/channels/${channelId}/webhooks`, { name: hookName(`${this.#app.persona.name} group chat`) }));
      if (!made?.id || !made.token) throw new Error('no webhook');
      this.#app.vault.set(discordHookVault(channelId, this.#app.companionId), JSON.stringify({ id: made.id, token: made.token }));
      this.#hookState.delete(channelId);
      return { id: made.id, token: made.token };
    } catch (err) {
      const noPermission = /Missing (Permissions|Access)|: 40[13]$/.test((err as Error).message);
      this.#hookState.set(channelId, { kind: noPermission ? 'no-permission' : 'failed', at: Date.now() });
      return undefined;
    }
  }

  /** T78: one post through the channel's webhook, under her name (through the pacer and the delivery ledger). */
  async #hookPost(channelId: string, hook: { id: string; token: string }, name: string, content: string, avatar?: string): Promise<void> {
    await sendDelivery(this.#app, this.sendq, `dc:${channelId}`, PRIO_REPLY, { bridge: 'discord', operation: 'webhook', destination: channelId, review: { text: content } }, async () => {
      let res: Response;
      try {
        res = await netFetch(`${this.#api}/webhooks/${hook.id}/${hook.token}?wait=true`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content, username: hookName(name), allowed_mentions: { parse: [] }, ...(avatar ? { avatar_url: avatar } : {}) }), signal: AbortSignal.timeout(30_000) });
      } catch {
        // Never the error itself: it could carry the webhook's address.
        throw new Error('Discord webhook: no answer');
      }
      const j = (await res.json().catch(() => ({}))) as { id?: string; retry_after?: number };
      if (res.status === 429) throw new RateLimited(Math.ceil(Number(j.retry_after ?? 1) * 1000), 'Discord webhook: too many requests');
      if (res.status === 404 || res.status === 401) {
        // Deleted in Discord: forgotten here; the next reply makes a new one.
        try {
          this.#app.vault.delete(discordHookVault(channelId, this.#app.companionId));
        } catch {
          /* kept, never logged */
        }
      }
      if (res.status >= 400 && res.status < 500) throw new DeliveryRejected();
      if (!res.ok) throw new DeliveryUncertain();
      return j;
    });
  }

  /**
   * T78: one companion's reply in a linked channel: through the channel's webhook under her own
   * name (and public picture), else by the bot with her name in front. A refused webhook post falls
   * back to the bot; an unknown outcome does not (no reply twice).
   */
  async #postAs(channelId: string, line: string, as: { name: string; said: string; avatar?: string }): Promise<void> {
    const hook = await this.#roomHook(channelId);
    const parts = splitDiscord(as.said);
    let i = 0;
    if (hook) {
      try {
        for (; i < parts.length; i++) await this.#hookPost(channelId, hook, as.name, parts[i], as.avatar);
        return;
      } catch (err) {
        if (!(err instanceof DeliveryRejected)) throw err;
      }
    }
    if (i === 0) return this.send(channelId, line);
    for (; i < parts.length; i++) await this.send(channelId, speakerLine('discord', as.name, parts[i]));
  }

  /**
   * C24: a message in a channel linked to a group chat. Answered when it calls on the room (her bot
   * mentioned or replied to, a member named, @all); other people only with "Answer in servers" on.
   * Each companion's reply is posted through the channel's webhook under her own name (T78), or
   * with her name in front when there is none; a card for the owner's OK goes to his DM with the bot.
   */
  async #linkedRoom(msg: DMessage, room: GroupRoom, text: string, fromOwner: boolean, cfg: DiscordSettings): Promise<void> {
    const app = this.#app;
    if (!fromOwner && !cfg.allowServers) return;
    const lang = fromOwner ? ownerLanguage(app) : this.#otherLang(msg.author.id, msg.guild_id);
    // T78: a reply to one of the companions' webhook posts calls on the room too.
    const ref = msg.referenced_message as { webhook_id?: string } | null | undefined;
    const calledHere = this.#called(msg, cfg) || Boolean(ref?.webhook_id && ref.webhook_id === this.#hookOf(msg.channel_id)?.id);
    // T78: a voice message is heard like one in her DMs (the owner's always; someone else's only when it replies to her).
    let heard = '';
    const note = (msg.attachments ?? []).find((a) => (a.content_type ?? '').startsWith('audio/'));
    if (note && !text && (fromOwner || calledHere)) {
      try {
        if ((note.size ?? 0) > MAX_NOTE_BYTES) throw new Error(en('that voice message is too long for me.'));
        heard = await speechOf(app).hearNote(note.url, {}, MAX_NOTE_BYTES);
      } catch (err) {
        if (calledHere) await this.send(msg.channel_id, fromOwner ? this.#tr("I couldn't listen to that: {error}", { error: reasonText((err as Error).message, appLanguage(this.#app.settings.get())) }) : say(app, lang, en("Sorry, I can't listen to voice messages right now.")));
        return;
      }
      if (!heard) {
        if (calledHere) await this.send(msg.channel_id, say(app, lang, en("I couldn't make out any words in that one. Try again?")));
        return;
      }
    }
    if (!calledHere && !roomCalled(app, room, heard || text)) return;
    // T199: the files of the same person's message just before, when this one only asks.
    msg = { ...msg, attachments: this.#filesFor(msg, Boolean(text || heard)) };
    const nsfw = await this.#isNsfw(msg.channel_id);
    await this.#noteRoom(msg, nsfw).catch((err: Error) => console.warn(`discord room name: ${err.message}`));
    const pictures = (msg.attachments ?? []).filter((a) => /^image\/(jpeg|png|webp|gif)$/i.test(a.content_type ?? ''));
    const photos: IncomingFile[] = [];
    if (pictures.length) {
      if (photoQuotaHit(app, 'discord', msg.channel_id, fromOwner ? 'owner' : 'person', 'room')) return void (await this.send(msg.channel_id, say(app, lang, QUOTA_LINE)));
      for (const a of pictures.slice(0, MAX_PHOTOS_IN)) {
        if ((a.size ?? 0) > MAX_PHOTO_IN_BYTES) {
          await this.send(msg.channel_id, say(app, lang, PHOTO_SIZE_LINE));
          continue;
        }
        try {
          const res = await netFetch(a.url, { signal: AbortSignal.timeout(60_000) });
          if (!res.ok) throw new Error(`download failed (${res.status})`);
          photos.push({ bytes: Buffer.from(await res.arrayBuffer()), ref: a.id ?? a.url, ...(a.filename ? { name: a.filename } : {}), ...(a.content_type ? { mime: a.content_type } : {}) });
        } catch {
          await this.send(msg.channel_id, say(app, lang, en("I couldn't look at that picture right now.")));
        }
      }
      if (!photos.length && !text) return;
    }
    // T78: documents: the owner's go to each member's own library. T199: pastes and videos (anyone's) and
    // someone else's documents are read for this round only (src/bridges/chat-files.ts).
    const all = (msg.attachments ?? []).filter((a) => a !== note && !/^(audio|image)\//.test(a.content_type ?? ''));
    const files = fromOwner ? all.filter((a) => !isPaste(a.filename, a.content_type) && !isVideo(a.content_type, a.filename)) : [];
    const shared = all.filter((a) => !files.includes(a)).map((a) => this.#chatFile(a));
    const docs: { name: string; bytes: Buffer }[] = [];
    for (const f of files.slice(0, 5)) {
      try {
        if ((f.size ?? 0) > MAX_DOC_BYTES) throw new Error(`it's over ${MAX_DOC_BYTES / 1024 / 1024} MB`);
        const res = await netFetch(f.url, { signal: AbortSignal.timeout(120_000) });
        if (!res.ok) throw new Error(`download failed (${res.status})`);
        docs.push({ name: f.filename ?? decodeURIComponent(new URL(f.url).pathname.split('/').pop() ?? 'document'), bytes: Buffer.from(await res.arrayBuffer()) });
      } catch (err) {
        await this.send(msg.channel_id, this.#tr("I couldn't get that file: {error}", { error: (err as Error).message }));
      }
    }
    const said = heard ? `🎤 ${heard}` : (this.#me?.id ? text.replace(new RegExp(`<@!?${this.#me.id}>`, 'g'), '') : text).trim();
    if (!said && !photos.length && !docs.length && !shared.length) return;
    const name = (msg.author.global_name || msg.author.username).replace(/[[\]]/g, '') || msg.author.username;
    const place = discordRoomName(roomOf(app, 'discord', msg.channel_id)) ?? 'a channel';
    await answerLinkedRoom(app, room, { bridge: 'discord', key: msg.channel_id, where: `the Discord channel ${place}`, adult: nsfw, author: { id: msg.author.id, name, owner: fromOwner }, text: said, photos, ...(docs.length ? { docs } : {}), ...(shared.length ? { shared } : {}) }, {
      // T78: a companion's reply goes through the channel's webhook under her own name when it can.
      post: (line, speaker, as) => (speaker && as ? this.#postAs(msg.channel_id, line, { name: speaker.name, ...as }) : this.send(msg.channel_id, speaker ? line : say(app, lang, line))),
      approval: async (ev) => {
        // Never in the channel: the owner's DM with the bot, or no.
        const dm = cfg.ownerUserId ? await this.#rest<{ id: string }>('POST', '/users/@me/channels', { recipient_id: cfg.ownerUserId }).catch(() => undefined) : undefined;
        if (!dm) return void decideAnyCompanion(app, ev.approvalId, false);
        await this.send(dm.id, `${ev.speaker ? `${ev.speaker.name}: ` : ''}${this.#tr('She wants to: {what}', { what: ev.summary })}`, { components: [{ type: 1, components: [{ type: 2, style: 3, label: this.#tr('Allow'), custom_id: `ap:${ev.approvalId}:1` }, { type: 2, style: 4, label: this.#tr('Deny'), custom_id: `ap:${ev.approvalId}:0` }] }] });
      },
    }).catch((err: Error) => void console.warn(`discord group room: ${err.message}`));
  }

  /** Handles one MESSAGE_CREATE (public for tests). */
  async handleMessage(msg: DMessage, o: { receivedAt?: number } = {}): Promise<void> {
    if (msg.author.id === this.#me?.id) return; // her own messages (and her own webhooks; send() logs them)
    // T78: the companions' own posts through a linked channel's webhook.
    if (msg.webhook_id && msg.webhook_id === this.#hookOf(msg.channel_id)?.id) return;
    // T87: a channel linked to a group chat through another companion's bot is that bot's: hers stays quiet there.
    if (msg.guild_id && linkedElsewhere(this.#app, 'discord', msg.channel_id)) return;
    // Phase 110 (CH4): in a room she keeps up with, every line is logged first (before the bot guard and the called check).
    this.#passive(msg);
    // T205: a server with its own setup (answer there or not, triggers, channels) on top of the main switches.
    const cfg = forServer(discordSettings(this.#app), msg.guild_id, msg.channel_id, this.#threadParent.get(msg.channel_id));
    const isDm = !msg.guild_id;
    const isBot = Boolean(msg.author.bot || msg.webhook_id);
    // T199: a person's files, kept (links only) for the next message of theirs that calls her.
    if (!isBot && !isDm && msg.attachments?.some((a) => !(a.content_type ?? '').startsWith('audio/'))) this.#recent.note(msg.channel_id, msg.author.id, msg.attachments.filter((a) => !(a.content_type ?? '').startsWith('audio/')));
    if (isBot) {
      if (!this.#botMayCall(msg, cfg)) return;
    } else if (!isDm) this.#personSpoke(msg.channel_id);
    const text = msg.content.trim();
    // C24: a channel linked to a group chat: someone joined the server (its welcome line), and bots never start a round there.
    // T78: with the Server Members intent the join comes as GUILD_MEMBER_ADD (the welcome line would say it twice).
    if (!isDm && msg.type === 7) return void (this.#members !== 'on' && linkedPersonChanged(this.#app, 'discord', msg.channel_id, msg.author.global_name || msg.author.username, true));
    if (!isDm && isBot && linkedRoom(this.#app, 'discord', msg.channel_id)) return;
    // C15: "approve K7Q2M" / "deny K7Q2M" from the verified owner, in a DM only.
    const guildId = msg.guild_id;
    const approvalSaid = !isBot && !guildId && isDiscordOwner(cfg, msg.author.id) ? answerFromChat(this.#app.deviceApprovals, text, 'discord') : undefined;
    if (approvalSaid) return void (await this.send(msg.channel_id, fillSaid(approvalSaid, (t) => this.#tr(t))));
    // T70: "not me" after the owner token was reset from the sign-in page signs everything out.
    const notMe = !isBot && !guildId && isDiscordOwner(cfg, msg.author.id) ? await notMeFromChat(this.#app, text) : undefined;
    if (notMe) return void (await this.send(msg.channel_id, notMe));
    const link = text.match(/^[/!]link\s+(\d{6})$/);
    if (isDm && link) {
      // T92: a copy of this message (a second gateway connection) used to find the code used up and say "wrong"; copies are now dropped before this (firstDelivery).
      if (this.#link && this.#link.code === link[1] && Date.now() < this.#link.expires) {
        this.#link = undefined;
        this.#app.settings.update({ discord: { ...cfg, ownerUserId: msg.author.id } });
        this.#dmChannel.set(msg.author.id, msg.channel_id);
        await this.send(msg.channel_id, `${this.#tr("Linked. It's me, {name}.", { name: this.#app.persona.name })} (${disclosureText(this.#app.persona.name, appLanguage(this.#app.settings.get()))})`);
      } else {
        // Five wrong tries and the code is gone (no guessing it in the 10 minutes it lasts).
        if (this.#link && ++this.#link.misses >= 5) this.#link = undefined;
        await this.send(msg.channel_id, this.#tr('That code is wrong or expired. Get a new one in Settings → Discord.'));
      }
      return;
    }
    const fromOwner = !isBot && isDiscordOwner(cfg, msg.author.id);
    const isOwnerDm = isDm && fromOwner;
    if (isOwnerDm) this.#dmChannel.set(msg.author.id, msg.channel_id);
    // Phase 43: an owner working with her in a server channel (tools, her memory).
    const ownerWork = !isDm && fromOwner && cfg.ownerWorkInServers === true;
    // Phase 107: a typed command reaches her in a DM, with an @mention, or as "Sara new" (the name
    // form names her). Bots run no commands. It runs before the queue, so /stop works mid-reply.
    if (!isBot && text && (isOwnerDm || (!isDm && (cfg.allowServers || ownerWork)))) {
      const me = this.#me?.id ? new RegExp(`^<@!?${this.#me.id}>[\\s,:]*`) : undefined;
      const bare = me ? text.replace(me, '') : text;
      const mentioned = bare !== text;
      const cmd = parseCommand(bare, { herName: this.#app.persona.name, namePrefix: chatsSettings(this.#app).namePrefix, addressed: mentioned });
      // Phase 119: /when and /continue don't exist for anyone else (their line stays a message).
      if (cmd && (isDm || mentioned || cmd.form === 'name') && !(OWNER_ONLY_COMMANDS.has(cmd.name) && !fromOwner)) {
        const place: Place = isOwnerDm ? 'owner-dm' : ownerWork ? 'work-room' : 'room';
        return this.#typedCommand(msg, cmd, place, fromOwner, !isDm && (await this.#isNsfw(msg.channel_id)));
      }
    }
    // C24: a channel linked to one of the app's group chats: the room's companions answer there.
    const linked = isDm ? undefined : linkedRoom(this.#app, 'discord', msg.channel_id);
    if (linked) return this.#linkedRoom(msg, linked, text, fromOwner, cfg);
    // T212 W6: a support desk's channel: people's questions are answered from the project's docs only
    // (src/work/support.ts; no tools, no memory), or handed over to the owner. Not his own lines, not bots.
    if (!isDm && !isBot && !fromOwner && text) {
      const { supportChannelReply } = await import('../work/support-discord.ts');
      const reply = await supportChannelReply(this.#app, msg.channel_id, msg.author.global_name || msg.author.username, text);
      if (reply !== false) {
        if (reply) await this.send(msg.channel_id, reply, { message_reference: { message_id: msg.id, fail_if_not_exists: false } });
        return;
      }
    }
    if (!isOwnerDm) {
      if (isDm) return; // DMs from others: ignored (servers only, when allowed)
      if (isBot) {
        /* already checked in #botMayCall (servers on, or a channel an owner works in) */
      } else if (!cfg.allowServers && !ownerWork) return;
      else if (!this.#called(msg, cfg)) return;
    }
    // Phase 11: voice messages (and audio clips) are transcribed.
    let heard = '';
    const note = msg.attachments?.find((a) => (a.content_type ?? '').startsWith('audio/'));
    if (!text && note && !isBot) {
      try {
        if ((note.size ?? 0) > MAX_NOTE_BYTES) throw new Error(en('that voice message is too long for me.'));
        heard = await speechOf(this.#app).hearNote(note.url, {}, MAX_NOTE_BYTES);
      } catch (err) {
        // T178: someone else's voice message gets this in their language (theirs, else the server's).
        await this.send(msg.channel_id, isOwnerDm ? this.#tr("I couldn't listen to that: {error}", { error: reasonText((err as Error).message, appLanguage(this.#app.settings.get())) }) : say(this.#app, this.#otherLang(msg.author.id, msg.guild_id), en("Sorry, I can't listen to voice messages right now.")));
        return;
      }
      if (!heard) return void (await this.send(msg.channel_id, isOwnerDm ? this.#tr("I couldn't make out any words in that one. Try again?") : say(this.#app, this.#otherLang(msg.author.id, msg.guild_id), en("I couldn't make out any words in that one. Try again?"))));
    }
    const isOwner = isOwnerDm || ownerWork;
    // T199: this message's files, or (none, but words) the files of the same person's message just before.
    const attachments = isBot ? [] : this.#filesFor(msg, Boolean(text || heard));
    // Phase 115 (BR1 §4.2): pictures are seen like a photo from the app (2.47 filtered them out and
    // ignored a message with only a picture). Bots' pictures and files are never looked at.
    const pictures = attachments.filter((a) => /^image\/(jpeg|png|webp|gif)$/i.test(a.content_type ?? ''));
    // Phase 44: documents from an owner go to her library (or are read once, if the message says so).
    // T199: pastes and videos (anyone's) and someone else's documents are read for this turn only.
    const docs: SharedDoc[] = [];
    const all = attachments.filter((a) => !(a.content_type ?? '').startsWith('audio/') && !(a.content_type ?? '').startsWith('image/'));
    const files = isOwner ? all.filter((a) => !isPaste(a.filename, a.content_type) && !isVideo(a.content_type, a.filename)) : [];
    const sharing = all.filter((a) => !files.includes(a));
    if (!text && !heard && !all.length && !pictures.length) return;
    const nsfw = !isDm && (await this.#isNsfw(msg.channel_id));
    await this.#noteRoom(msg, nsfw).catch((err: Error) => console.warn(`discord room name: ${err.message}`));
    const conv = this.#conversation(msg, isOwnerDm, nsfw, ownerWork);
    const place: Place = isOwnerDm ? 'owner-dm' : ownerWork ? 'work-room' : 'room';
    let extra: TurnExtra = {};
    let pictureText = '';
    let shared: Shared | undefined;
    if (sharing.length) {
      const lang = isOwner ? ownerLanguage(this.#app) : this.#otherLang(msg.author.id, msg.guild_id);
      const shown = (msg.author.global_name || msg.author.username).replace(/[[\]]/g, '') || 'someone';
      shared = await takeSharedFiles(this.#app, { who: isOwner ? 'owner' : 'person', name: shown, othersPhotos: isOwner || othersPhotosOn(this.#app, 'discord', msg.channel_id) }, sharing.map((a) => this.#chatFile(a)));
      if (shared.blocked) return void (await this.send(msg.channel_id, MINOR_BLOCK_REPLY));
      for (const l of shared.lines) await this.send(msg.channel_id, say(this.#app, lang, l));
      if (shared.readOnce) extra = { ...extra, readOnce: shared.readOnce };
    }
    // T200: no file here, but the message asks about one ("read the PDF Scott posted"): an earlier one in this channel.
    if (!isBot && !isDm && !all.length && !pictures.length && asksAboutFile(heard || text)) {
      const found = await this.#earlierFiles(msg, heard || text).catch(() => undefined);
      if (!found?.files.length) {
        const none = `[Note from the app: if this message asks about a file shared in this chat, none was found in the channel's last ${EARLIER_MESSAGES} messages from the last ${EARLIER_MAX_AGE_MS / 86_400_000} days. You have no tool that opens a chat app's attachment, so don't say you tried or will try; say you can't find it and ask them to post it again.]`;
        extra = { ...extra, readOnce: [extra.readOnce, none].filter(Boolean).join('\n\n') };
      }
      if (found?.files.length) {
        const theirs = found.author.id !== msg.author.id;
        const ownerFile = theirs ? isDiscordOwner(cfg, found.author.id) : isOwner;
        const poster = (found.author.global_name || found.author.username).replace(/[[\]]/g, '') || 'someone';
        const lang = isOwner ? ownerLanguage(this.#app) : this.#otherLang(msg.author.id, msg.guild_id);
        const earlier = await takeSharedFiles(this.#app, { who: ownerFile ? 'owner' : 'person', name: poster, othersPhotos: ownerFile || othersPhotosOn(this.#app, 'discord', msg.channel_id) }, found.files.map((a) => this.#chatFile(a)));
        if (earlier.blocked) return void (await this.send(msg.channel_id, MINOR_BLOCK_REPLY));
        for (const l of earlier.lines) await this.send(msg.channel_id, say(this.#app, lang, l));
        // Their file's words are theirs even when the owner asks: always read once, fenced, never stored as his message.
        const own = !theirs && ownerFile ? earlier.said : '';
        const note = `[Note from the app: ${theirs ? `this message asks about a file ${poster} posted earlier in this channel` : 'this message asks about a file they posted earlier in this channel'}: ${found.files.map((a) => `"${a.filename ?? 'file'}"`).join(', ')}. What could be read of it follows.]`;
        const once = [note, earlier.readOnce, theirs && ownerFile ? earlier.said : ''].filter(Boolean).join('\n\n');
        extra = { ...extra, readOnce: [extra.readOnce, once].filter(Boolean).join('\n\n') };
        // Pictures from the file (video frames, scanned pages) only when the poster is trusted like the one asking
        // (someone else's pictures must go through the describe-first path of their own message).
        shared = { said: [shared?.said, own].filter(Boolean).join('\n'), readOnce: extra.readOnce ?? '', frames: [...(shared?.frames ?? []), ...(ownerFile === isOwner ? earlier.frames : [])], lines: [] };
      }
    }
    if (pictures.length || shared?.frames.length) {
      const lang = isOwner ? ownerLanguage(this.#app) : this.#otherLang(msg.author.id, msg.guild_id);
      const line = (t: string) => this.send(msg.channel_id, say(this.#app, lang, t));
      const who = isOwner ? 'owner' : 'person';
      if (!isOwner && !othersPhotosOn(this.#app, 'discord', msg.channel_id)) await line(PHOTOS_OFF_LINE);
      else if (photoQuotaHit(this.#app, 'discord', msg.channel_id, who, place)) await line(QUOTA_LINE);
      else {
        const fit = pictures.filter((a) => (a.size ?? 0) <= MAX_PHOTO_IN_BYTES);
        if (fit.length < pictures.length) await line(PHOTO_SIZE_LINE);
        const got: IncomingFile[] = [];
        // Signed CDN links expire: downloaded at once.
        for (const a of fit.slice(0, MAX_PHOTOS_IN)) {
          try {
            const res = await netFetch(a.url, { signal: AbortSignal.timeout(120_000) });
            if (!res.ok) throw new Error(`download failed (${res.status})`);
            got.push({ bytes: Buffer.from(await res.arrayBuffer()), ...(a.filename ? { name: a.filename } : {}), ...(a.content_type ? { mime: a.content_type } : {}), ...(a.description ? { alt: a.description } : {}), ...(a.id ? { ref: a.id } : {}) });
          } catch (err) {
            await this.send(msg.channel_id, isOwner ? this.#tr("I couldn't get that file: {error}", { error: (err as Error).message }) : say(this.#app, lang, en("I couldn't look at that picture right now.")));
          }
        }
        // T199: pictures taken from a video (or a scanned page) come after the message's own pictures.
        got.push(...(shared?.frames ?? []));
        if (got.length) {
          const shown = (msg.author.global_name || msg.author.username).replace(/[[\]]/g, '') || 'someone';
          const adult = adultModeOn(this.#app.settings.get()) && nsfw && (isOwner || fromOwner || partnerAllowed(exclusivityOf(this.#app.settings.get()), { platform: 'discord', id: msg.author.id }));
          const taken = await takeIncoming(this.#app, conv, { bridge: 'discord', chatKey: msg.channel_id, who, name: shown, place, adult }, got);
          if (taken.blocked) return void (await this.send(msg.channel_id, taken.blocked.why === 'minor' ? taken.blocked.reply : say(this.#app, lang, taken.blocked.reply)));
          for (const r of taken.refused) await line(r);
          if (fit.length > MAX_PHOTOS_IN && (taken.images.length || taken.othersPhotos.length)) await line(FIRST_4_LINE);
          extra = { ...extra, ...(taken.images.length ? { images: taken.images } : {}), ...(taken.othersPhotos.length ? { othersPhotos: taken.othersPhotos } : {}), via: 'discord' };
          // The sender's alt text is part of their message (others' only reaches her inside the fence).
          const alts = isOwner ? got.filter((g) => g.alt).map((g) => ` [image description: ${g.alt!.replace(/\s+/g, ' ').slice(0, 300)}]`).join('') : '';
          pictureText = `${alts}${taken.described}`;
        }
      }
      if (!text && !heard && !files.length && !shared?.said && !extra.images && !extra.othersPhotos) return;
    }
    if (files.length && isOwner) {
      for (const f of files.slice(0, 5)) {
        try {
          if ((f.size ?? 0) > MAX_DOC_BYTES) throw new Error(`it's over ${MAX_DOC_BYTES / 1024 / 1024} MB`);
          const res = await netFetch(f.url, { signal: AbortSignal.timeout(120_000) });
          if (!res.ok) throw new Error(`download failed (${res.status})`);
          const r = await takeChatDocument(this.#app, conv, { name: f.filename ?? decodeURIComponent(new URL(f.url).pathname.split('/').pop() ?? 'document'), bytes: Buffer.from(await res.arrayBuffer()) }, text);
          if (r.problem) await this.send(msg.channel_id, r.problem);
          else docs.push(r.doc!);
        } catch (err) {
          await this.send(msg.channel_id, this.#tr("I couldn't get that file: {error}", { error: (err as Error).message }));
        }
      }
    }
    if (!text && !heard && !docs.length && !shared?.said && !extra.images && !extra.othersPhotos) return;
    const said = (withShared(heard ? `🎤 ${heard}` : text, { said: shared?.said ?? '' }) || (docs.length ? `📄 ${docs.map((d) => d.name).join(', ')}` : extra.images || extra.othersPhotos ? '(photo)' : '')) + pictureText;
    // Bots are tagged as bots; a person can't pass as one by naming themselves "… (bot)".
    const shown = (msg.author.global_name || msg.author.username).replace(/\s*\(bot\)\s*$/i, '').replace(/[[\]]/g, '') || msg.author.username;
    const name = isBot ? `${shown} (bot)` : shown;
    const content = isDm ? said : `[${name}]: ${said.replace(new RegExp(`<@!?${this.#me?.id}>`, 'g'), `@${this.#app.persona.name}`)}`;
    const voice = speechOf(this.#app).replyWithVoice(Boolean(heard));
    if (isBot && !(await this.#takeBotTurn(msg.channel_id, cfg))) return;
    if (!isDm) extra = await this.#serverExtra(msg, cfg, extra, { isOwner, isBot, asked: heard || text });
    const where = { place: (isOwnerDm ? 'owner-dm' : ownerWork ? 'work-room' : 'room') as Place, lang: isOwner ? ownerLanguage(this.#app) : this.#otherLang(msg.author.id, msg.guild_id), userId: msg.author.id, name, msgId: msg.id, replyTo: msg.message_reference?.message_id ?? msg.referenced_message?.id ?? null, timer: turnTimer(o.receivedAt) };
    const line = await this.#enqueue(conv, msg.channel_id, content, isOwner, voice, docs, where, extra, isBot ? 'queue' : undefined);
    if (line) await this.send(msg.channel_id, line);
  }

  /**
   * Phase 116 (BR2 B5): one turn per conversation at a time, through the server's one queue. While
   * she works the owner's plain message is a steer or waits (`chats.whileBusy`, /steer, /queue);
   * everyone else's (and bots') always waits. Returns the line to say ('' = nothing).
   */
  async #enqueue(conv: Conversation, channelId: string, content: string, isOwner: boolean, voice: boolean, docs: SharedDoc[], where: { place: Place; lang: string; userId: string; name?: string; msgId?: string; replyTo?: string | null; timer?: TurnTimer }, extra: TurnExtra, explicit?: 'steer' | 'queue' | 'interrupt', wait = true): Promise<string> {
    const app = this.#app;
    where.timer?.queued();
    // 2026-11-28: who wrote it, for her exclusivity (src/exclusivity.ts); decided per message author.
    if (!isOwner && where.userId) extra = { ...extra, partnerAuthor: { platform: 'discord', id: where.userId, ...(where.name ? { name: where.name } : {}), ...(isDiscordOwner(discordSettings(app), where.userId) ? { owner: true } : {}) } };
    // T178: the owner's photos and documents also reach a live call running now (src/live-files.ts).
    if (extra.images?.length || docs.length) void passBridgeFilesToCall(app, conv, { fromOwner: isDiscordOwner(discordSettings(app), where.userId), place: where.place, ...(extra.images ? { imageIds: extra.images } : {}), docIds: docs.map((d) => d.id), content });
    const pend = pendingFor(app);
    const runner = async (item?: PendingItem) => {
      if (item?.kind === 'steer') await this.send(channelId, say(app, where.lang, PENDING_LINES.moved)).catch(() => undefined);
      await this.#turn(conv, channelId, content, isOwner, voice, docs, where, { ...extra, ...(item ? { pendingId: item.id } : {}) }).catch((err: Error) => console.warn(`discord turn: ${err.message}`));
    };
    if (!pend.busy(conv.id)) {
      const next = pend.run(conv.id, () => runner());
      if (wait) await next;
      return '';
    }
    const cfg = whileBusySettings(app);
    const sender = isOwner ? 'owner' : 'person';
    const kind = sender === 'person' ? 'queue' : (explicit ?? cfg.whileBusy);
    const r = pend.add(conv.id, { kind, content, sender, meta: { source: 'discord', ...(extra.images?.length ? { images: extra.images } : {}), ...(docs.length ? { docs } : {}), where: { chatId: channelId, msgId: where.msgId ?? null, place: where.place, lang: where.lang } } }, (item) => runner(item), { queueMax: cfg.queueMax });
    const line = (t: string, p?: Record<string, unknown>) => say(app, where.lang, t, p);
    if (!r.ok) return line(r.reason === 'steers' ? PENDING_LINES.steers : PENDING_LINES.full, { max: cfg.queueMax });
    if (r.item.kind === 'steer' && r.item.state === 'waiting') {
      const said = r.item.meta.now ? PENDING_LINES.interrupting : PENDING_LINES.steered;
      if (!where.msgId) return line(said);
      const ok = await this.#rest('PUT', `/channels/${channelId}/messages/${where.msgId}/reactions/${encodeURIComponent('👀')}/@me`).then(() => true, () => false);
      return ok ? '' : line(said);
    }
    if (r.item.kind === 'steer') return '';
    return line(PENDING_LINES.queued, { n: r.waiting });
  }

  /** Phase 47: a bot's message reaches her only when bots are on, it's allowed, in a server channel she's in, and she's called. */
  #botMayCall(msg: DMessage, cfg: DiscordSettings): boolean {
    if (!msg.guild_id || !cfg.answerBots) return false; // DMs from bots: always ignored
    const list = (cfg.botAllowList ?? []).map((x) => x.trim()).filter(Boolean);
    if (list.length) {
      // Security review (L5): IDs only (the bot's user ID, or a webhook's ID). Names aren't unique
      // and a webhook can post under any name. A list of names only (from before) lets no bot in.
      const ids = list.filter((x) => /^\d{1,25}$/.test(x));
      const who = [msg.author.id, ...(msg.webhook_id ? [msg.webhook_id] : [])].filter(Boolean);
      if (!ids.some((x) => who.includes(x))) return false;
    }
    // A server channel she's in: servers allowed, or a channel where an owner works with her.
    const workChannel = cfg.ownerWorkInServers === true && Boolean(this.#app.store.findChannelConversation('discord-work', msg.channel_id) || this.#app.store.findChannelConversation('discord-work-nsfw', msg.channel_id));
    if (!cfg.allowServers && !workChannel) return false;
    return this.#called(msg, cfg);
  }

  /** A person wrote in the channel: the bot count starts again. */
  #personSpoke(channelId: string): void {
    const g = this.#botGuard.get(channelId);
    if (g) {
      g.replies = 0;
      g.told = false;
    }
  }

  /** Loop guard: true (and counted) when she may answer this bot now. Synchronous up to the decision. */
  async #takeBotTurn(channelId: string, cfg: DiscordSettings): Promise<boolean> {
    const now = this.#app.now().getTime();
    const g = this.#botGuard.get(channelId) ?? { replies: 0, told: false, times: [] };
    this.#botGuard.set(channelId, g);
    g.times = g.times.filter((t) => now - t < HOUR_MS);
    if (g.times.length >= botHourlyCapOf(cfg)) return false; // silent until the hour frees up
    if (g.replies >= botTurnLimitOf(cfg)) {
      if (!g.told) {
        g.told = true;
        await this.send(channelId, BOT_WAIT_LINE).catch((err: Error) => console.warn(`discord: ${err.message}`));
      }
      return false;
    }
    g.replies++;
    g.times.push(now);
    return true;
  }

  /**
   * T205: this server's own setup for the turn: the owner's role note (everyone's turns here), and for
   * someone else's question, one read-only web lookup when the owner turned it on for this server.
   */
  async #serverExtra(msg: DMessage, cfg: DiscordSettings, extra: TurnExtra, o: { isOwner: boolean; isBot: boolean; asked: string }): Promise<TurnExtra> {
    const name = (msg.guild_id && this.#guilds.get(msg.guild_id)?.name) || undefined;
    return placeExtra(this.#app, serverOf(cfg, msg.guild_id), 'Discord server', name, extra, o);
  }


  /** T205: a server her bot is in (GUILD_CREATE): its name, text channels and threads. Public for tests. */
  noteGuild(d: GuildInfo): void {
    if (!d?.id || d.unavailable) return;
    const channels = (d.channels ?? []).filter((c) => c.id && TEXT_CHANNEL_TYPES.has(c.type ?? -1)).map((c) => ({ id: c.id!, name: String(c.name ?? '') }));
    this.#guilds.set(d.id, { name: String(d.name ?? ''), channels });
    for (const t of d.threads ?? []) this.#noteThread(t);
  }

  #noteThread(d: { id?: string; parent_id?: string | null }): void {
    if (!d?.id || !d.parent_id) return;
    this.#threadParent.set(d.id, d.parent_id);
    if (this.#threadParent.size > 5000) this.#threadParent.delete(this.#threadParent.keys().next().value!);
  }

  #noteChannel(d: { id?: string; guild_id?: string; name?: string; type?: number }): void {
    const g = d?.guild_id ? this.#guilds.get(d.guild_id) : undefined;
    if (!g || !d.id || !TEXT_CHANNEL_TYPES.has(d.type ?? -1)) return;
    const i = g.channels.findIndex((c) => c.id === d.id);
    const row = { id: d.id, name: String(d.name ?? '') };
    if (i >= 0) g.channels[i] = row;
    else g.channels.push(row);
  }

  /** T205: the servers her bot is in now (names and text channels) and the link that adds it to another. */
  servers(): { guilds: { id: string; name: string; channels: { id: string; name: string }[] }[]; invite: string | null } {
    const guilds = [...this.#guilds].map(([id, g]) => ({ id, name: g.name, channels: [...g.channels].sort((a, b) => a.name.localeCompare(b.name)) })).sort((a, b) => a.name.localeCompare(b.name));
    return { guilds, invite: inviteUrl(this.#appId) };
  }

  /** In a server: @mention, a reply to her, and (when switched on) her name or @everyone / @here. */
  #called(msg: DMessage, cfg: DiscordSettings): boolean {
    if (msg.mentions?.some((u) => u.id === this.#me?.id) || msg.referenced_message?.author?.id === this.#me?.id) return true;
    if (cfg.answerName && nameCalled(msg.content, this.#app.persona.name)) return true;
    return Boolean(cfg.answerEveryone && msg.mention_everyone);
  }

  #conversation(msg: DMessage, isOwnerDm: boolean, nsfw: boolean, ownerWork = false): Conversation {
    // Owner work in a server channel is its own conversation ("-work"): tools and memory, but the
    // channel is shared, so it stays non-sexual unless the channel is an adult one.
    const channel = ownerWork ? (nsfw ? 'discord-work-nsfw' : 'discord-work') : nsfw ? 'discord-nsfw' : 'discord';
    // Phase 107: the chat's current session (the newest one /new hasn't closed).
    const existing = this.#app.store.currentChannelConversation(channel, msg.channel_id, isOwnerDm || ownerWork ? 'owner' : 'partner');
    return existing ?? this.#newConversation(channel, msg.channel_id, isOwnerDm, ownerWork);
  }

  #newConversation(channel: string, channelId: string, isOwnerDm: boolean, ownerWork: boolean): Conversation {
    const who = isOwnerDm || ownerWork ? 'owner' : 'partner';
    // Every session of the chat was closed from the app: the next one continues the chain.
    const last = this.#app.store.latestChannelConversation(channel, channelId, who);
    if (last) return nextSession(this.#app, last);
    const partner = isOwnerDm || ownerWork ? null : `people in a Discord channel`;
    // Phase 108: the room's real name when it is known (B3), else the placeholder that is renamed once it is.
    const name = discordRoomName(roomOf(this.#app, 'discord', channelId));
    const title = isOwnerDm ? 'Discord' : ownerWork ? `Discord work: ${name ?? `channel ${channelId.slice(-4)}`}` : name ? `Discord: ${name}` : `Discord channel ${channelId.slice(-4)}`;
    // Phase 108 (CH2): a chat's first session goes into the Discord project (later ones follow the last one's project).
    return this.#app.store.createConversation({ title, titleSource: 'placeholder', channel, channelKey: channelId, partner, projectId: channelProjectId(this.#app, channel) });
  }

  /** Sends her reply as an audio clip (MP3) with the text alongside. */
  async sendVoice(channelId: string, text: string): Promise<boolean> {
    const speech = speechOf(this.#app);
    if (!speech.canSendNotes()) return false;
    let dispatching = false;
    try {
      // T196: a voice note carries the feeling of her words when Settings → Voice says so.
      const audio = await speech.speak(text, undefined, { reply: true });
      const form = new FormData();
      form.append('payload_json', JSON.stringify({ content: text.slice(0, MAX_LEN), allowed_mentions: { parse: [] }, attachments: [{ id: 0, filename: 'voice.mp3' }] }));
      form.append('files[0]', new Blob([new Uint8Array(audio.data)], { type: audio.type }), 'voice.mp3');
      dispatching = true;
      await this.#sendUpload(channelId, form);
      return true;
    } catch (err) {
      if (dispatching && !(err instanceof DeliveryRejected)) throw err;
      console.warn(`discord voice: ${(err as Error).message}`);
      return false;
    }
  }

  async #turn(conv: Conversation, channelId: string, content: string, isOwner: boolean, voice = false, docs: SharedDoc[] = [], where?: { place: Place; lang: string; userId: string; msgId?: string; replyTo?: string | null; timer?: TurnTimer }, extra: TurnExtra = {}): Promise<void> {
    const app = this.#app;
    // T92: where the time goes (queue, room, context, model, tools, posting).
    const timer = where?.timer ?? turnTimer();
    timer.started();
    let fill: { used: number; budget: number; dropped: number } | undefined;
    const started = Date.now();
    // Phase 115 (BR1): her pictures and files (sent after the turn) and the live progress message.
    const out = new Outgoing();
    const progress = where && isOwner && progressOn(app, 'discord', channelId, where.place) ? this.#progress(conv, channelId) : undefined;
    let pictureError = false;
    // Phase 115: app lines (errors) never become a picture's caption.
    const errorLines = new Set<string>();
    void this.#rest('POST', `/channels/${channelId}/typing`).catch(() => undefined);
    const typing = setInterval(() => void this.#rest('POST', `/channels/${channelId}/typing`).catch(() => undefined), 8000);
    let reply = '';
    const outgoing: string[] = [];
    const sends: Promise<unknown>[] = [];
    const flush = () => {
      if (reply.trim()) outgoing.push(reply.trim());
      reply = '';
    };
    const onEvent = (ev: ChatEvent) => {
      timer.event(ev);
      progress?.event(ev);
      // Fixes 2.47: her pictures and screenshots were made and never arrived.
      if (isOwner) out.onEvent(ev);
      if (ev.type === 'token') reply += ev.text;
      else if (ev.type === 'replace') reply = ev.text;
      else if (ev.type === 'context') fill = { used: ev.used, budget: ev.budget, dropped: ev.dropped };
      else if (ev.type === 'tool_call') flush();
      else if (ev.type === 'claim_check') ev.correcting ? (reply = '') : flush();
      else if (ev.type === 'notice') sends.push(this.send(channelId, `ℹ️ ${isOwner && ev.key ? this.#tr(ev.key, ev.params) : ev.text}`));
      else if (ev.type === 'approval' && isOwner) {
        sends.push(
          this.send(channelId, `${this.#tr('She wants to: {what}', { what: ev.summary })}${ev.contradiction ? `
⚠️ ${this.#tr('This goes against something you decided: “{note}”', { note: ev.contradiction.note })}` : ''}${ev.sandbox ? `
🧪 ${this.#tr('Ran in a sandbox copy first: {files}. Allow applies only these file changes; Deny discards them.', { files: `+${ev.sandbox.counts.added} ~${ev.sandbox.counts.changed} −${ev.sandbox.counts.removed}` })}${ev.sandbox.verdict === 'flagged' ? ` ⚠️ ${ev.sandbox.findings.filter((x) => x.severity === 'high' || x.severity === 'medium').map((x) => x.title).join('; ')}` : ''}` : ''}${ev.advisory ? `\n🛡️ ${this.#tr('Known vulnerability: {packages}. Allow installs it anyway (recorded as your override).', { packages: ev.advisory.packages.map((p) => `${p.name} ${p.version} (${p.vulns.map((v) => v.id).slice(0, 2).join(', ')})`).join('; ') })}` : ''}`, {
            components: [{ type: 1, components: [{ type: 2, style: 3, label: this.#tr('Allow'), custom_id: `ap:${ev.approvalId}:1` }, { type: 2, style: 4, label: this.#tr('Deny'), custom_id: `ap:${ev.approvalId}:0` }] }],
          }),
        );
      } else if (ev.type === 'error') {
        flush();
        if (extra.images?.length && /image|vision|picture|multimodal/i.test(ev.message) && !pictureError) {
          pictureError = true;
          outgoing.push(isOwner ? this.#tr("I can't see pictures with the model I'm using. Set a picture model in Settings → Which model does what.") : "Sorry, I can't answer right now.");
        } else if (ev.message !== 'Stopped.') {
          const line = isOwner ? this.#tr('(Something went wrong: {error})', { error: errorText(ev, appLanguage(this.#app.settings.get())) }) : "Sorry, I can't answer right now.";
          errorLines.add(line);
          outgoing.push(line);
        }
      }
    };
    try {
      // 2.35.1: in a shared channel the owner's side sees the room, and the room hears him (src/bridges/room.ts).
      const room = conv.channel.startsWith('discord-work') ? roomConversation(app, 'discord', channelId) : undefined;
      // Phase 110 (CH4, §7.5): with keep-up on, "the room right now" (fed from the room log) instead of the raw lines.
      const now = where && where.place !== 'owner-dm' ? await roomTurn(app, 'discord', channelId, { replyTo: where.replyTo ?? null, callerId: where.msgId ?? null, conversationId: conv.id }).catch(() => ({}) as Awaited<ReturnType<typeof roomTurn>>) : {};
      const note = now.roomNow ? undefined : roomNote(app, room);
      timer.roomReady();
      const opts = { ...extra, ...(docs.length ? { docs } : {}), ...(note ? { roomNote: note } : {}), ...(now.roomNow ? { roomNow: now.roomNow } : {}), ...(now.roomId !== undefined ? { roomId: now.roomId } : {}), ...(now.roomCrisis ? { roomCrisis: true } : {}) };
      if (app.runTracked) await app.runTracked(conv.id, content, onEvent, opts);
      else {
        const { runTurn } = await import('../chat.ts');
        const stop = new AbortController();
        this.#aborts.set(conv.id, stop);
        try {
          for await (const ev of runTurn(app, conv.id, content, stop.signal, opts)) onEvent(ev);
        } finally {
          if (this.#aborts.get(conv.id) === stop) this.#aborts.delete(conv.id);
        }
      }
      flush();
      copyOwnerTurnToRoom(app, room, content, outgoing.join('\n\n'));
    } finally {
      clearInterval(typing);
      timer.modelDone();
    }
    const closing = progress?.finish().catch(() => undefined);
    await Promise.allSettled(sends);
    // Pictures first (her reply as the message text when it fits), then files, then her text.
    if (out.items.length && where) {
      const sent = await deliverOutgoing(app, app.store.getConversation(conv.id) ?? conv, { bridge: 'discord', chatKey: channelId, place: where.place, lang: ownerLanguage(app) }, this.#mediaPort(channelId), out.items, outgoing.length === 1 && !errorLines.has(outgoing[0]) ? outgoing[0] : '').catch((err: Error) => {
        if (err instanceof DeliveryUncertain) throw err;
        return { captionUsed: false, lines: [this.#tr("I couldn't send the picture here ({reason}). It's in the app.", { reason: err.message.slice(0, 120) })] };
      });
      if (sent.captionUsed) outgoing.splice(0, 1);
      outgoing.push(...sent.lines);
    }
    // Phase 119: the auto pickup's marker first; the ⏰ buttons and the pickup offer after her reply.
    const extras = where && isOwner ? afterTurnExtras(app, conv.id, where.place) : undefined;
    if (extras?.before) outgoing.unshift(extras.before);
    let since = started;
    // C6: errors, safety replies and coding chats go at once and whole.
    const paced = typingPaced(app, conv);
    for (const t of outgoing) {
      // S10: her pick-an-answer card goes as buttons (below), not as its numbered list.
      if (extras?.drop && t === extras.drop) continue;
      if (voice && t.length <= 1200 && !t.includes('```') && (await this.sendVoice(channelId, t))) continue;
      const human = paced && !errorLines.has(t) && !isSafetyText(t) && t !== extras?.before;
      for (const part of human ? typedParts(t) : [t]) {
        if (human) {
          const w0 = Date.now();
          await paceLikeTyping(app, part, since, () => void this.#rest('POST', `/channels/${channelId}/typing`).catch(() => undefined));
          timer.paced(Date.now() - w0);
        }
        await this.send(channelId, part);
        since = Date.now();
      }
    }
    timer.posted();
    this.lastTimings = timer.timings();
    debugLine(app.log, () => timer.line('discord', conv.id));
    await closing?.catch(() => undefined);
    for (const row of extras?.rows ?? []) await this.send(channelId, row.text, row.buttons.length ? { components: row.buttons[0].data.startsWith('ch:') ? choiceRows(row.buttons) : [{ type: 1, components: row.buttons.map((b, n) => ({ type: 2, style: n === 0 ? 1 : 2, label: b.label.slice(0, 80), custom_id: b.data })) }] } : {}).catch(() => undefined);
    // Phase 107 (§4.7): nearly full: she offers /new once (in a channel he works in, in his DMs).
    if (where) {
      const line = nearlyFullOffer(app, app.store.getConversation(conv.id) ?? conv, fill, where.lang, where.place);
      if (line) {
        const to = where.place === 'work-room' ? await this.#rest<{ id: string }>('POST', '/users/@me/channels', { recipient_id: where.userId }).then((d) => d.id).catch(() => undefined) : channelId;
        if (to) await this.send(to, `ℹ️ ${line}`).catch(() => undefined);
      }
    }
  }

  /** Phase 115 (BR1 §4.8): the progress message of one turn (POST, then PATCH in place). */
  #progress(conv: Conversation, channelId: string): ProgressMessage {
    const app = this.#app;
    const ps = progressSettings(app);
    const lang = ownerLanguage(app);
    const components = (stop: boolean) => (stop ? [{ type: 1, components: [{ type: 2, style: 2, label: `⏹ ${say(app, lang, en('Stop'))}`, custom_id: `st:${conv.id}` }] }] : []);
    return new ProgressMessage({
      port: {
        createQueued: true,
        create: async (text, stop) => (await this.#sendNative<{ id?: string }>(channelId, { content: text, allowed_mentions: { parse: [] }, components: components(stop) }, PRIO_EDIT))?.id,
        edit: (ref, text, stop) => this.#rest('PATCH', `/channels/${channelId}/messages/${ref}`, { content: text, components: components(stop) }).then(() => undefined),
        remove: (ref) => this.#rest('DELETE', `/channels/${channelId}/messages/${ref}`).then(() => undefined),
      },
      queue: this.sendq,
      key: `dc:${channelId}`,
      clock: this.#clock,
      afterMs: ps.afterSeconds * 1000,
      intervalMs: 2500,
      final: ps.final,
      lang,
      owner: true,
      scrub: (t) => app.redactor.redact(t),
      onOpen: (ref) => openProgress(app, conv.id, 'discord', channelId, ref),
      onClose: () => closeProgress(app, conv.id),
    }).start();
  }

  /** Phase 115 (BR1 §4.3): pictures and files as one multipart message each (files[n], payload_json). */
  #mediaPort(channelId: string): MediaPort {
    const post = (files: { path: string; mime: string; name: string }[], content: string | undefined, alt: string) => {
      const form = new FormData();
      form.append('payload_json', JSON.stringify({ ...(content ? { content } : {}), allowed_mentions: { parse: [] }, attachments: files.map((f, n) => ({ id: n, filename: f.name, ...(alt ? { description: alt } : {}) })) }));
      files.forEach((f, n) => form.append(`files[${n}]`, new Blob([new Uint8Array(readFileSync(f.path))], { type: f.mime }), f.name));
      return this.#sendUpload<{ id?: string; attachments?: { id: string }[] }>(channelId, form);
    };
    const ext = (mime: string) => (mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : mime === 'image/gif' ? 'gif' : 'jpg');
    return {
      maxPhotoBytes: DISCORD_FILE_OUT,
      maxFileBytes: DISCORD_FILE_OUT,
      captionMax: 1900,
      sendPhotos: async (files, caption) => {
        const m = await post(files.map((f, n) => ({ ...f, name: `photo-${n + 1}.${ext(f.mime)}` })), caption, say(this.#app, ownerLanguage(this.#app), en('A photo from Sara')));
        return (m?.attachments ?? []).map((a) => a.id);
      },
      sendFile: async (f, caption) => (await post([f], caption, ''))?.attachments?.[0]?.id,
    };
  }

  /** Phase 115: a small test picture to the owner's DMs (Settings → Discord → Send me a test picture). */
  async testPicture(png: Buffer): Promise<void> {
    const dm = await this.#ownerDm();
    if (!dm) throw new Error(en('Link your Discord first.'));
    const form = new FormData();
    form.append('payload_json', JSON.stringify({ content: this.#tr('A test picture from {brand}. Pictures and files reach you here.'), attachments: [{ id: 0, filename: 'test.png', description: 'A test picture' }] }));
    form.append('files[0]', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'test.png');
    await this.#sendUpload(dm, form);
  }

  /** E4: linked to the owner (his user id) and connected; notes go to his DMs, never a server channel. */
  ownerLinked(): boolean {
    return Boolean(this.#me) && !this.#stopped && Boolean(discordSettings(this.#app).ownerUserId);
  }

  /** E4: a short note to the owner's own DMs only (watch alerts he turned on). */
  async toOwner(text: string): Promise<boolean> {
    if (!this.ownerLinked()) return false;
    try {
      const dm = await this.#ownerDm();
      if (!dm) return false;
      await this.send(dm, text);
      return true;
    } catch (err) {
      this.#error = (err as Error).message;
      return false;
    }
  }

  /**
   * Pictures from her: one of her own pictures straight to the owner's DM with her. Returns her
   * Discord conversation with him (where the app keeps it when Discord is the only destination).
   */
  async sendOwnPicture(files: { path: string; mime: string; name: string }[], caption: string): Promise<Conversation> {
    if (!this.#me || this.#stopped) throw new Error("Discord isn't connected.");
    const dm = await this.#ownerDm();
    if (!dm) throw new Error('Link your Discord first.');
    await this.#mediaPort(dm).sendPhotos(files.slice(0, MAX_PHOTOS_IN), caption.length <= 1900 ? caption : undefined);
    return this.#app.store.currentChannelConversation('discord', dm, 'owner') ?? this.#newConversation('discord', dm, true, false);
  }

  /**
   * T212 W5/W6: a post the owner approved (social posts, support answers) in a server channel, with an
   * optional picture. Returns the message's link when Discord gives its id.
   */
  async postToChannel(channelId: string, text: string, image?: { name: string; bytes: Buffer; type: string }): Promise<{ url?: string }> {
    if (!this.#me || this.#stopped) throw new Error("Discord isn't connected.");
    if (!image) {
      const m = await this.#sendNative<{ id?: string; guild_id?: string }>(channelId, { content: text.slice(0, 2000), allowed_mentions: { parse: [] } });
      return m?.id ? { url: `https://discord.com/channels/${this.#chanInfo.get(channelId)?.guildId ?? '@me'}/${channelId}/${m.id}` } : {};
    }
    const form = new FormData();
    form.set('payload_json', JSON.stringify({ content: text.slice(0, 2000), allowed_mentions: { parse: [] } }));
    form.set('files[0]', new Blob([new Uint8Array(image.bytes)], { type: image.type }), image.name);
    const m = await this.#sendUpload<{ id?: string }>(channelId, form);
    return m?.id ? { url: `https://discord.com/channels/${this.#chanInfo.get(channelId)?.guildId ?? '@me'}/${channelId}/${m.id}` } : {};
  }

  /** ALERTDEST: an alert straight to the owner's DM with her (a chosen destination, src/destinations.ts). */
  async sendOwnText(text: string): Promise<void> {
    if (!this.#me || this.#stopped) throw new Error("Discord isn't connected.");
    const dm = await this.#ownerDm();
    if (!dm) throw new Error('Link your Discord first.');
    await this.send(dm, text);
  }

  async #ownerDm(): Promise<string | undefined> {
    const owner = discordSettings(this.#app).ownerUserId;
    if (!owner) return undefined;
    if (!this.#dmChannel.has(owner)) {
      const ch = await this.#rest<{ id: string }>('POST', '/users/@me/channels', { recipient_id: owner });
      this.#dmChannel.set(owner, ch.id);
    }
    return this.#dmChannel.get(owner);
  }

  async #mirror(ev: HubEvent): Promise<void> {
    if (ev.type !== 'message' || ev.message.role === 'notice') return;
    const cfg = discordSettings(this.#app);
    if (!cfg.ownerUserId) return;
    const conv = this.#app.store.getConversation(ev.conversationId);
    if (conv?.partner) return;
    // Her DMs with an owner and owner work channels get their own reminders back where they were set.
    const isOwnerConv = conv?.channel === 'discord' || Boolean(conv?.channel.startsWith('discord-work'));
    // Her pictures on her own reach Discord only as a chosen destination (sendOwnPicture), never mirrored.
    if (isOwnPicture(ev.message)) return;
    if (!isOwnerConv && !cfg.mirror) return;
    const ch = isOwnerConv ? conv!.channelKey! : await this.#ownerDm().catch(() => undefined);
    if (ch) await this.send(ch, ev.reason === 'reminder' ? `⏰ ${ev.message.content}` : ev.message.content).catch((err: Error) => (this.#error = err.message));
  }
}
