// T88 (owner rule 2026-11-29): every companion has her own account connections, so a second
// companion can act on her own. The main companion keeps the server's accounts as hers (nothing
// moves); any other companion gets her own set, kept in her own folder:
//
//   data/companions/<id>/accounts/   her own vault (sealed with the server's key, like a household
//                                    member's mailboxes): her Gmail and Google sign-ins, Outlook
//                                    tokens, app passwords, CalDAV, calendars added by link, Spotify;
//                                    mail-view.json and calendar-links.json next to it.
//
// The apps these sign-ins go through (the owner's Google, Microsoft and Spotify app registrations)
// are the server's: her vault reads those three entries from the server's vault and never deletes
// them. Her tokens never reach anyone else's vault and every value is hidden in logs (main.ts adds
// her vault to the redactor).
//
// What is truly the person's (the main companion's accounts, e.g. his own calendar) can be shared
// with her explicitly, per account ("Share with", src/companion-access.ts; default: not shared).
// Her tools, Today, watchers and briefing then see one list: her own accounts first, then what is
// shared with her, with ids `shared:<id>` so the two never mix. The Settings pages manage only her
// own (`realOf` of each view is her own account).
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { gateGoogle, gateGoogles, gateMail, gateSpotify, markReal, view, type CompanionAccess } from './companion-access.ts';
import { GOOGLE_CLIENT_VAULT, GoogleAccount } from './google.ts';
import { GoogleAccounts } from './google-accounts.ts';
import { en, enf } from './i18n.ts';
import { MailAccounts } from './mail/accounts.ts';
import type { CalSource } from './mail/calendars.ts';
import { MicrosoftAuth, MS_CLIENT_VAULT, type MsOpts } from './mail/graph.ts';
import type { ImapOpts } from './mail/imap.ts';
import type { MailAccountInfo, MailProvider } from './mail/types.ts';
import { CalendarLinks } from './calendar-links.ts';
import { SPOTIFY_CLIENT_VAULT, SpotifyAccount } from './spotify.ts';
import { Vault } from './vault.ts';

export const OWN_ACCOUNTS_DIR = 'accounts';
/** The server's app registrations (not sign-ins): read from the server's vault, never deleted from hers. */
export const SERVER_APP_KEYS: ReadonlySet<string> = new Set([GOOGLE_CLIENT_VAULT, MS_CLIENT_VAULT, SPOTIFY_CLIENT_VAULT]);
export const SHARED_PREFIX = 'shared:';

/** Her own vault: everything is hers except the server's app registrations. */
export class CompanionVault extends Vault {
  readonly #server: Vault;
  constructor(dir: string, key: string | undefined, server: Vault) {
    super(dir, key);
    this.#server = server;
  }
  override get(name: string): string | undefined {
    return SERVER_APP_KEYS.has(name) ? this.#server.get(name) : super.get(name);
  }
  override has(name: string): boolean {
    return SERVER_APP_KEYS.has(name) ? this.#server.has(name) : super.has(name);
  }
  override set(name: string, value: string): void {
    // The app registration is the server's (one Google / Microsoft / Spotify app for every companion).
    if (SERVER_APP_KEYS.has(name)) this.#server.set(name, value);
    else super.set(name, value);
  }
  override delete(name: string): void {
    // Her "remove" never takes the owner's app away from the other companions.
    if (!SERVER_APP_KEYS.has(name)) super.delete(name);
  }
}

export interface OwnAccounts {
  vault: CompanionVault;
  mail: MailAccounts;
  /** Not for household members (Google and Spotify are the owner's apps). */
  google?: GoogleAccount;
  googles?: GoogleAccounts;
  spotify?: SpotifyAccount;
}

export interface OwnAccountsOpts {
  /** Her folder (data/companions/<id>). */
  dir: string;
  /** The key her vault is sealed with (the space's: the server's, or a hosted friend's). */
  key: string | undefined;
  /** The space's vault (the app registrations). */
  server: Vault;
  /** A household member's companion: mailboxes only (Outlook through the owner's app, IMAP). */
  member?: boolean;
  googleBase?: string;
  spotifyBase?: string;
  ms?: MsOpts;
  imap?: Omit<ImapOpts, 'onFingerprint'>;
  off?: () => boolean;
  /** Tests: fake Google and Spotify. */
  fetch?: typeof fetch;
}

/** Her own account set (made once at start-up; empty until she is connected). */
export function ownAccounts(o: OwnAccountsOpts): OwnAccounts {
  const dir = join(o.dir, OWN_ACCOUNTS_DIR);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const vault = new CompanionVault(dir, o.key, o.server);
  const gOpts = { ...(o.googleBase ? { apiBase: o.googleBase } : {}), ...(o.fetch ? { fetch: o.fetch } : {}) };
  const google = o.member ? undefined : new GoogleAccount(vault, gOpts);
  const googles = google ? new GoogleAccounts(vault, google, gOpts) : undefined;
  // A member's Outlook goes through the owner's Microsoft app, exactly as the member's own mailboxes do.
  const ms = new MicrosoftAuth(vault, { ...(o.ms ?? {}), ...(o.member ? { clientVault: o.server } : {}) });
  const mail = new MailAccounts(vault, google, ms, { ...(o.ms ? { ms: o.ms } : {}), ...(o.imap ? { imap: o.imap } : {}), ...(googles ? { googles } : {}), ...(o.off ? { off: o.off } : {}), viewFile: join(dir, 'mail-view.json') });
  mail.calendarLinks = new CalendarLinks(vault, join(dir, 'calendar-links.json'));
  if (googles) googles.onChange = () => mail.onChange?.();
  const spotify = o.member ? undefined : new SpotifyAccount(vault, { ...(o.spotifyBase ? { apiBase: o.spotifyBase } : {}), ...(o.fetch ? { fetch: o.fetch } : {}) });
  return { vault, mail, ...(google ? { google } : {}), ...(googles ? { googles } : {}), ...(spotify ? { spotify } : {}) };
}

// ---- one view: her own first, then what is shared with her -------------------------------------

const shareId = (id: string) => `${SHARED_PREFIX}${id}`;
const isShared = (id: string) => id.startsWith(SHARED_PREFIX);
const unshare = (id: string) => id.slice(SHARED_PREFIX.length);
const sharedInfo = (a: MailAccountInfo): MailAccountInfo & { shared: true } => ({ ...a, id: shareId(a.id), shared: true });

/** A shared Google account under its shared id (so it never stands in for her own 'google'). */
const sharedGoogles = new WeakMap<GoogleAccount, GoogleAccount>();
function sharedGoogle(g: GoogleAccount): GoogleAccount {
  let v = sharedGoogles.get(g);
  if (!v) sharedGoogles.set(g, (v = view(g, { id: shareId(g.id) })));
  return v;
}

/**
 * Her mailboxes and calendars: her own (unchanged ids) and the person's accounts shared with her
 * (`shared` is already gated by her share list, src/companion-access.ts gateMail). Everything not
 * named here (adding, removing, the view choices, the Microsoft sign-in) is her own.
 */
export function unionMail(own: MailAccounts, shared: MailAccounts | undefined): MailAccounts {
  if (!shared) return own;
  const list = (): MailAccountInfo[] => [...own.list(), ...shared.list().map(sharedInfo)];
  const def = (): MailAccountInfo | undefined => {
    const d = own.default();
    if (d) return d;
    const s = shared.default();
    return s ? sharedInfo(s) : undefined;
  };
  const links = own.calendarLinks;
  const sharedLinks = shared.calendarLinks;
  const calendarLinks = links
    ? view(links, {
        list: () => [...links.list(), ...(sharedLinks?.list() ?? []).map((l) => ({ ...l, id: shareId(l.id) }))],
        sources: (tz?: string): CalSource[] => [...links.sources(tz), ...(sharedLinks?.sources(tz) ?? []).map((s) => ({ ...s, id: shareId(s.id) }))],
      })
    : undefined;
  const v = view(own, {
    list,
    default: def,
    resolve(account?: string): MailAccountInfo {
      const all = list();
      if (!all.length) throw new Error(en('No mailbox is connected yet (Settings → Email and calendar).'));
      const want = account?.trim().toLowerCase();
      if (!want) return def()!;
      const hit = all.find((x) => x.id === want || x.address.toLowerCase() === want) ?? all.find((x) => x.provider === want || x.kind === want || (want === 'gmail' && x.kind === 'google') || (want === 'outlook' && x.kind === 'microsoft'));
      if (!hit) throw new Error(enf('There is no mailbox "{account}". Connected: {list}.', { account: account ?? '', list: all.map((x) => x.address).join(', ') }));
      return hit;
    },
    provider(id: string): MailProvider {
      return isShared(id) ? shared.provider(unshare(id)) : own.provider(id);
    },
    googleAccounts: () => [...own.googleAccounts(), ...shared.googleAccounts().map(sharedGoogle)],
    googleOf(id: string) {
      if (!isShared(id)) return own.googleOf(id);
      const g = shared.googleOf(unshare(id));
      return g ? sharedGoogle(g) : undefined;
    },
    combined: () => [...own.combined(), ...shared.combined().map(sharedInfo)],
    hasOthers: () => own.hasOthers() || shared.hasOthers(),
    chosenCalendars: (id: string) => (isShared(id) ? shared.chosenCalendars(unshare(id)) : own.chosenCalendars(id)),
    calDavCalendars: (id: string) => (isShared(id) ? shared.calDavCalendars(unshare(id)) : own.calDavCalendars(id)),
    calendarLinks,
  });
  return markReal(v, own);
}

/** Every Google sign-in she may use: her own, then the shared ones (ids `shared:google`…). */
export function unionGoogles(own: GoogleAccounts, shared: GoogleAccounts | undefined, primary: GoogleAccount): GoogleAccounts {
  if (!shared) return own;
  const all = () => [...own.all(), ...shared.all().map(sharedGoogle)];
  const v = view(own, {
    primary,
    all,
    list: () => all().map((g) => ({ ...g.status(), id: g.id })),
    get: (id: string) => {
      if (!isShared(id)) return own.get(id);
      const g = shared.get(unshare(id));
      return g ? sharedGoogle(g) : undefined;
    },
  });
  return markReal(v, own);
}

/** Sign-in and app management: always her own account, never the shared one. */
const MANAGE = new Set(['authUrl', 'finish', 'hasPending', 'setClient', 'setOptions', 'disconnect', 'forgetClient', 'takeTokens', 'putTokens', 'peekTokens']);

/**
 * Her first Google (or Spotify) account: her own once she has signed in, otherwise the person's
 * when it is shared with her (gated), otherwise her own (not connected: plain "connect her own").
 */
function firstOf<T extends { status(): { connected: boolean } }>(own: T, shared: T | undefined): T {
  if (!shared) return own;
  const pick = (): T => (own.status().connected || !shared.status().connected ? own : shared);
  const p = new Proxy(own, {
    get(_t, prop) {
      const target = typeof prop === 'string' && MANAGE.has(prop) ? own : pick();
      const val = Reflect.get(target, prop, target) as unknown;
      return typeof val === 'function' ? (val as (...a: unknown[]) => unknown).bind(target) : val;
    },
  });
  return markReal(p, own);
}

export const firstGoogle = (own: GoogleAccount, shared: GoogleAccount | undefined): GoogleAccount => firstOf<GoogleAccount>(own, shared);
export const firstSpotify = (own: SpotifyAccount, shared: SpotifyAccount | undefined): SpotifyAccount => firstOf<SpotifyAccount>(own, shared);

/** The accounts one companion's tools, Today, watchers and pages use. */
export interface AccountSet {
  google: GoogleAccount;
  googles: GoogleAccounts;
  spotify: SpotifyAccount;
  mail?: MailAccounts;
}

/**
 * T88: what a companion sees. The main companion (`access` undefined): the person's accounts, exactly as
 * before. Any other: her own first, then the person's accounts shared with her (`access`); without
 * an own set (the demo) only the shared ones, gated as in T62.
 */
export function companionAccounts(person: AccountSet, own: OwnAccounts | undefined, access: (() => CompanionAccess) | undefined): AccountSet {
  if (!access) return person;
  const sharedMail = person.mail ? gateMail(person.mail, access) : undefined;
  const sGoogle = gateGoogle(person.google, access);
  const google = own?.google ? firstGoogle(own.google, sGoogle) : sGoogle;
  const googles = own?.googles ? unionGoogles(own.googles, gateGoogles(person.googles, access), google) : gateGoogles(person.googles, access);
  const sSpotify = gateSpotify(person.spotify, access);
  const spotify = own?.spotify ? firstSpotify(own.spotify, sSpotify) : sSpotify;
  const mail = own ? unionMail(own.mail, sharedMail) : sharedMail;
  return { google, googles, spotify, ...(mail ? { mail } : {}) };
}

// ---- her own keys she acts with: GitHub, Home Assistant, the phone line -------------------------

/**
 * T88 (lead decision 2026-11-29): the server keys a companion acts *as*: her GitHub token
 * (src/tools/coding.ts GITHUB_VAULT), her Home Assistant token (src/tools/home.ts HOME_VAULT) and her
 * phone line's provider sign-in (src/phone-calls.ts PHONE_VAULT). For another companion these live in
 * her own vault; every other key (models, voices, pictures, backups…) stays the server's.
 */
export const OWN_SECRET_KEYS: ReadonlySet<string> = new Set(['git:github', 'home:token', 'bridge:phone']);

/**
 * Her `app.vault`: the server's vault with her own keys in front. Reading one of OWN_SECRET_KEYS
 * gives hers (or the person's when he shared it with her: `shared(name)`, e.g. his Home Assistant);
 * writing or removing one changes only hers. Everything else is the server's vault itself.
 */
export function secretsView(server: Vault, own: Vault, shared: (name: string) => boolean = () => false): Vault {
  const mine = (name: string) => OWN_SECRET_KEYS.has(name);
  const v = view(server, {
    get: (name: string) => (mine(name) ? (own.get(name) ?? (shared(name) ? server.get(name) : undefined)) : server.get(name)),
    has: (name: string) => (mine(name) ? own.has(name) || (shared(name) && server.has(name)) : server.has(name)),
    set: (name: string, value: string) => (mine(name) ? own.set(name, value) : server.set(name, value)),
    delete: (name: string) => (mine(name) ? own.delete(name) : server.delete(name)),
    reference: (name: string) => (mine(name) ? own.reference(name) : server.reference(name)),
    values: () => [...server.values(), ...own.values()],
  });
  return markReal(v, server);
}
