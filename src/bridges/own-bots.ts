// T87: every companion has her own chat connections. Each one runs her own Discord bot and her own
// Telegram bot (and her own plugin bridges: Signal, WhatsApp, Matrix, Slack, Teams, iMessage, email),
// with her own token, on/off switch, owner link, allow lists, linked rooms and pace. Without that a
// second companion can't act on her own.
//
// - Settings: `discord`, `telegram` and `chats` are companion keys (src/companions.ts), so each
//   companion's are in her own folder; the main companion keeps the server's settings as hers, so
//   nothing changes for an existing install.
// - Secrets: in the vault, under a name of her own (`botVaultKey`, `pluginSecretKey`). The main
//   companion keeps the old names (`bridge:discord`, `plugin:<id>:<key>`), so her bots stay hers.
//   Never in settings JSON and never logged (the redactor hides every vault value).
// - Two companions never run the same bot: a token another companion already has is refused, and
//   at start the later companion's bot stays off with a line naming the one that has it (token
//   hashes are compared, the tokens themselves never leave the vault).
import { createHash } from 'node:crypto';
import type { AppContext } from '../chat.ts';
import { en } from '../i18n.ts';

export type ChatKind = 'discord' | 'telegram';
export const CHAT_KINDS: readonly ChatKind[] = ['discord', 'telegram'];
const MAIN = 'main';

const idOf = (companionId: string | undefined): string => companionId || MAIN;
/** The main companion (or an app with no companion id: tests and the command line). */
export const isMainCompanion = (app: Pick<AppContext, 'companionId'>): boolean => idOf(app.companionId) === MAIN;

/** The vault name of a companion's bot token; the main companion keeps the server's old name. */
export function botVaultKey(kind: ChatKind, companionId?: string): string {
  const id = idOf(companionId);
  return id === MAIN ? `bridge:${kind}` : `companion:${id}:bridge:${kind}`;
}
export const botVaultOf = (app: Pick<AppContext, 'companionId'>, kind: ChatKind): string => botVaultKey(kind, app.companionId);

/** The vault name of a plugin's secret setting for one companion; the main companion keeps the old name. */
export function pluginSecretKey(plugin: string, key: string, companionId?: string): string {
  const id = idOf(companionId);
  return id === MAIN ? `plugin:${plugin}:${key}` : `plugin:${plugin}:companion:${id}:${key}`;
}

/** A token's fingerprint (only ever compared, never shown). */
export const tokenHash = (token: string): string => createHash('sha256').update(token.trim()).digest('hex');

let peerSource: (() => AppContext[]) | undefined;
/** main.ts: every companion on this server, in every space, in start order (the main companion first). */
export function setChatPeers(fn: (() => AppContext[]) | undefined): void {
  peerSource = fn;
}
/** The companions a token is compared with (this server's; her own space's when main.ts set nothing). */
export function chatPeers(app: AppContext): AppContext[] {
  const list = peerSource?.() ?? app.companions?.all().map((c) => c.app) ?? [];
  return list.includes(app) ? list : [app, ...list];
}
const same = (a: AppContext, b: AppContext): boolean => a === b || (a.dataDir !== undefined && a.dataDir === b.dataDir && a.companionId === b.companionId);

/** The other companion that already has this bot token, if any. */
export function tokenUsedBy(app: AppContext, kind: ChatKind, token: string): AppContext | undefined {
  const t = token.trim();
  if (!t) return undefined;
  const h = tokenHash(t);
  for (const other of chatPeers(app)) {
    if (same(other, app)) continue;
    const theirs = safeGet(other, botVaultOf(other, kind));
    if (theirs && tokenHash(theirs) === h) return other;
  }
  return undefined;
}

/** At start: a companion before her in the list that has the same token (that one keeps the bot). */
export function tokenTakenBefore(app: AppContext, kind: ChatKind, token: string): AppContext | undefined {
  const h = tokenHash(token);
  for (const other of chatPeers(app)) {
    if (same(other, app)) return undefined;
    const theirs = safeGet(other, botVaultOf(other, kind));
    if (theirs && tokenHash(theirs) === h) return other;
  }
  return undefined;
}

function safeGet(app: AppContext, key: string): string | undefined {
  try {
    return app.vault.get(key) ?? undefined;
  } catch {
    return undefined;
  }
}

export const APP_NAMES: Record<ChatKind, string> = { discord: 'Discord', telegram: 'Telegram' };
/** Refused when saving: the bot is someone else's. */
export const TOKEN_TAKEN = en('{name} already uses this {app} bot. Each companion needs a bot of her own: make a new bot for this companion and use its token.');
/** At start: the later companion's bot stays off. */
export const TOKEN_TAKEN_START = en('Not started: {name} already uses this bot. Give this companion a bot of her own.');

/** The companion whose bots carry the server's own messages (sign-in codes, security notices): the main one. */
export function serverBotsApp(app: AppContext): AppContext {
  return app.companions?.main?.app ?? app;
}

/** What is set for one companion, without any secret (for `sara companion connections` and the pages). */
export interface ConnectionView {
  kind: string;
  enabled: boolean;
  token: boolean;
  linked: boolean;
}
export function connectionsOf(app: AppContext): ConnectionView[] {
  const s = app.settings.get() as { discord?: { enabled?: boolean; ownerUserId?: string }; telegram?: { enabled?: boolean; ownerChatId?: number } };
  return [
    { kind: 'discord', enabled: s.discord?.enabled === true, token: Boolean(safeGet(app, botVaultOf(app, 'discord'))), linked: Boolean(s.discord?.ownerUserId) },
    { kind: 'telegram', enabled: s.telegram?.enabled === true, token: Boolean(safeGet(app, botVaultOf(app, 'telegram'))), linked: Boolean(s.telegram?.ownerChatId) },
  ];
}

export class ConnectError extends Error {}
const SHAPES: Record<ChatKind, RegExp> = { discord: /^[\w-]{20,}\.[\w-]{4,}\.[\w-]{20,}$/, telegram: /^\d{5,}:[\w-]{30,}$/ };
export const TOKEN_SHAPE_LINES: Record<ChatKind, string> = { discord: en('That does not look like a Discord bot token.'), telegram: en('That does not look like a bot token from @BotFather.') };
/** Whether a token has the platform's shape (checked before it is stored). */
export const tokenShapeOk = (kind: ChatKind, token: string): boolean => SHAPES[kind].test(token.trim());

/**
 * Sets one companion's bot token (into her own vault name) and switches that connection on.
 * Refuses a token of the wrong shape and one another companion already has. Never returns or logs it.
 */
export function connectBot(app: AppContext, kind: ChatKind, token: string): void {
  const t = token.trim();
  if (!tokenShapeOk(kind, t)) throw new ConnectError(TOKEN_SHAPE_LINES[kind]);
  const other = tokenUsedBy(app, kind, t);
  if (other) throw new ConnectError(TOKEN_TAKEN.replace('{name}', other.persona.name).replace('{app}', APP_NAMES[kind]));
  app.vault.set(botVaultOf(app, kind), t);
  const cur = ((app.settings.get() as unknown as Record<string, unknown>)[kind] ?? {}) as Record<string, unknown>;
  app.settings.update({ [kind]: { ...cur, enabled: true } } as never);
}

/** A removed companion's own bot tokens leave the vault (never the main companion's). */
export function forgetOwnBots(app: AppContext): void {
  if (isMainCompanion(app)) return;
  try {
    for (const kind of CHAT_KINDS) app.vault.delete(botVaultOf(app, kind));
  } catch {
    /* a vault that can't be written keeps them; they are never logged */
  }
}
