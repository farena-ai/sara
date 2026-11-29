// T70 (ROADMAP_AFTER_3.42 F11): getting back in without a shell on the server. The owner (or a
// household member, in their own space only) proves who they are in one of these ways and gets a new
// owner token, shown once:
//   - a recovery code: ten one-time codes made from Setup, Today or Devices and sign-in, shown once,
//     only their hashes kept (like the token itself);
//   - a link by email to a recovery address confirmed once, sent through the owner's own mailbox;
//   - a one-time code sent to the Telegram or Discord chat her bot is linked to.
// (A passkey already signs in without the token; Settings then makes a new token with it.)
// The email and chat ways ask for the authenticator code too while two-step sign-in is on. Every
// way: limited tries per address (the routes' LoginLimiter), single use (checked and spent in one
// synchronous step, so two requests can never both use one), compared in constant time, never in a
// URL path or a log line. Devices stay signed in and are told; "This wasn't me" signs everything out.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { OwnerAuth } from './auth.ts';

export type RecoveryWay = 'code' | 'email' | 'chat';

interface Pending {
  kind: 'email' | 'chat' | 'confirm';
  hash: string;
  expires: number;
  tries: number;
}

/** What is kept in owner.json (hashes only, never a code or a link). */
export interface RecoveryData {
  /** Hashes of the recovery codes not used yet. */
  codes?: string[];
  /** When the current set of codes was made. */
  codesAt?: string;
  /** The owner said the codes are saved (Setup and Today stop asking). */
  savedAt?: string;
  /** The recovery address, the address of this server it was set from (the link goes there), and when it was confirmed. */
  email?: { address: string; origin: string; confirmedAt?: string };
  /** One-time email links, chat codes and the address confirmation code that are still waiting. */
  pending?: Pending[];
  /** The last reset from the sign-in page: devices signed in before it are told and may say "This wasn't me". */
  lastReset?: { at: string; ip: string; via: RecoveryWay; sessionId?: string; seen?: string[] };
}

export const CODE_COUNT = 10;
/** Email links and chat codes last 15 minutes; a wrong authenticator code five times spends them. */
export const LINK_MS = 15 * 60_000;
const MAX_TRIES = 5;
/** At most this many emails or chat messages of each kind per hour, from every address together. */
const SENDS_PER_HOUR = 5;
/** How long devices are told about a reset (and "This wasn't me" works). */
export const NOTICE_MS = 7 * 24 * 3600_000;
/** No look-alikes (0/O, 1/I/L, 5/S, 2/Z, 8/B), as in device-approval codes. */
const ALPHABET = '34679ACDEFGHJKMNPQRTUVWXY';

const hashOf = (kind: string, secret: string) => createHash('sha256').update(`sara-recovery:${kind}:${secret}`).digest('hex');

/** Codes are typed forgivingly: any case, spaces and dashes; the space's prefix (members) is kept as is. */
export function normCode(raw: unknown, prefix = ''): string {
  let s = String(raw ?? '').trim();
  if (prefix && s.startsWith(prefix)) s = s.slice(prefix.length);
  return s.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 64);
}

function randomCode(n: number): string {
  let s = '';
  while (s.length < n) for (const b of randomBytes(n * 2)) if (b < 250 && s.length < n) s += ALPHABET[b % ALPHABET.length];
  return s;
}
const grouped = (s: string) => s.match(/.{1,4}/g)!.join('-');

/** Compares a hash with every stored one (no early exit), so timing says nothing about which or whether. */
function findHash(list: readonly string[], h: string): number {
  const want = Buffer.from(h, 'hex');
  let at = -1;
  for (let i = 0; i < list.length; i++) {
    const got = Buffer.from(list[i], 'hex');
    if (got.length === want.length && timingSafeEqual(got, want) && at < 0) at = i;
  }
  return at;
}

/** "f•••@e•••.com": enough for the owner to know which address, not enough to learn it. */
export function maskAddress(a: string): string {
  const [user = '', domain = ''] = a.split('@');
  const dot = domain.lastIndexOf('.');
  const host = dot > 0 ? domain.slice(0, dot) : domain;
  const tld = dot > 0 ? domain.slice(dot) : '';
  return `${user.slice(0, 1)}•••@${host.slice(0, 1)}•••${tld}`;
}

export const EMAIL_RE = /^[^\s@<>()",;:]{1,64}@[^\s@<>()",;:]{1,190}\.[a-z]{2,24}$/i;

export type FinishResult = { ok: true; token: string } | { ok: false; reason: 'wrong' | 'two-step' | 'two-step-wrong' };

export class TokenRecovery {
  readonly #auth: OwnerAuth;
  readonly #now: () => number;
  readonly #prefix: string;
  readonly #sent = new Map<string, number[]>();

  constructor(auth: OwnerAuth, o: { now?: () => number; prefix?: string } = {}) {
    this.#auth = auth;
    this.#now = o.now ?? Date.now;
    this.#prefix = o.prefix ?? '';
  }

  get #d(): RecoveryData {
    return this.#auth.recovery;
  }
  #save(): void {
    this.#auth.saveRecovery();
  }
  #sweep(): void {
    const now = this.#now();
    const d = this.#d;
    if (d.pending?.some((p) => p.expires <= now)) d.pending = d.pending.filter((p) => p.expires > now);
  }

  /** For Settings (never a code or a hash). */
  status(): { codesLeft: number; codesAt: string | null; saved: boolean; email: { address: string; confirmed: boolean } | null } {
    const d = this.#d;
    return {
      codesLeft: d.codes?.length ?? 0,
      codesAt: d.codesAt ?? null,
      saved: Boolean(d.savedAt && d.codes?.length),
      email: d.email ? { address: d.email.address, confirmed: Boolean(d.email.confirmedAt) } : null,
    };
  }

  /** Ten new codes (the old ones stop working). Returned once; only their hashes are kept. */
  makeCodes(): string[] {
    const codes = Array.from({ length: CODE_COUNT }, () => randomCode(16));
    const d = this.#d;
    d.codes = codes.map((c) => hashOf('code', c));
    d.codesAt = new Date(this.#now()).toISOString();
    delete d.savedAt;
    this.#save();
    return codes.map((c) => `${this.#prefix}${grouped(c)}`);
  }

  markSaved(): void {
    if (!this.#d.codes?.length) return;
    this.#d.savedAt = new Date(this.#now()).toISOString();
    this.#save();
  }

  /** Spends a recovery code: true once for each code, then never again. */
  useCode(raw: unknown): boolean {
    const c = normCode(raw, this.#prefix);
    const list = this.#d.codes ?? [];
    if (c.length !== 16 || !list.length) {
      findHash(list.length ? list : [hashOf('code', '')], hashOf('code', c)); // the same work either way
      return false;
    }
    const at = findHash(list, hashOf('code', c));
    if (at < 0) return false;
    this.#d.codes = list.filter((_, i) => i !== at);
    this.#save();
    return true;
  }

  /** May one more email (or chat message) of this kind go out this hour? Counts it when it may. */
  maySend(kind: 'email' | 'chat' | 'confirm'): boolean {
    const now = this.#now();
    const list = (this.#sent.get(kind) ?? []).filter((t) => now - t < 3600_000);
    if (list.length >= SENDS_PER_HOUR) return false;
    list.push(now);
    this.#sent.set(kind, list);
    return true;
  }

  /** A new one-time secret of this kind (a new one replaces any older one of the same kind). */
  issue(kind: 'email' | 'chat' | 'confirm'): string {
    this.#sweep();
    const secret = kind === 'email' ? randomBytes(32).toString('base64url') : randomCode(8);
    const d = this.#d;
    d.pending = [...(d.pending ?? []).filter((p) => p.kind !== kind), { kind, hash: hashOf(kind, secret), expires: this.#now() + LINK_MS, tries: 0 }];
    this.#save();
    return kind === 'email' ? secret : grouped(secret);
  }

  #find(kind: Pending['kind'], raw: unknown): Pending | undefined {
    this.#sweep();
    const secret = kind === 'email' ? String(raw ?? '').trim().slice(0, 128) : normCode(raw);
    const list = (this.#d.pending ?? []).filter((p) => p.kind === kind);
    const at = findHash(list.length ? list.map((p) => p.hash) : [hashOf(kind, '')], hashOf(kind, secret));
    return at >= 0 && list.length ? list[at] : undefined;
  }
  #spend(p: Pending): void {
    this.#d.pending = (this.#d.pending ?? []).filter((x) => x !== p);
    this.#save();
  }

  /**
   * Finishes the email or chat way: the secret must be waiting and fresh; with two-step sign-in on,
   * the current authenticator code too (a wrong one counts, and five spend the secret). The secret is
   * spent in the same step that makes the new token, so it works once.
   */
  finish(kind: 'email' | 'chat', raw: unknown, totp: unknown, record: { ip: string }): FinishResult {
    const p = this.#find(kind, raw);
    if (!p) return { ok: false, reason: 'wrong' };
    if (this.#auth.twoStepOn) {
      if (!totp) return { ok: false, reason: 'two-step' };
      if (!this.#auth.checkTwoStep(String(totp))) {
        if (++p.tries >= MAX_TRIES) this.#spend(p);
        else this.#save();
        return { ok: false, reason: 'two-step-wrong' };
      }
    }
    this.#spend(p);
    return { ok: true, token: this.reset(kind, record.ip) };
  }

  /** Settings: a new recovery address waits for the code sent to it. Returns the code to send. */
  setEmail(address: string, origin: string): string {
    const a = address.trim().slice(0, 254);
    if (!EMAIL_RE.test(a)) throw new Error('That does not look like an email address.');
    this.#d.email = { address: a, origin };
    return this.issue('confirm');
  }

  confirmEmail(raw: unknown): boolean {
    const e = this.#d.email;
    const p = e && !e.confirmedAt ? this.#find('confirm', raw) : undefined;
    if (!e || !p) {
      const w = (this.#d.pending ?? []).find((x) => x.kind === 'confirm');
      if (w && ++w.tries >= MAX_TRIES) this.#spend(w);
      return false;
    }
    e.confirmedAt = new Date(this.#now()).toISOString();
    this.#spend(p);
    return true;
  }

  removeEmail(): void {
    delete this.#d.email;
    this.#d.pending = (this.#d.pending ?? []).filter((p) => p.kind !== 'email' && p.kind !== 'confirm');
    this.#save();
  }

  /** The confirmed recovery address and where its link points, or undefined. */
  emailTarget(): { address: string; origin: string } | undefined {
    const e = this.#d.email;
    return e?.confirmedAt ? { address: e.address, origin: e.origin } : undefined;
  }

  get hasCodes(): boolean {
    return Boolean(this.#d.codes?.length);
  }

  /** The new owner token: devices stay signed in (they are told), passkeys and two-step stay as they were. */
  reset(via: RecoveryWay, ip: string): string {
    const token = this.#auth.recoverToken();
    this.#d.lastReset = { at: new Date(this.#now()).toISOString(), ip: ip.slice(0, 64), via };
    this.#save();
    return token;
  }

  /** The device that just got back in (it is not asked "was this you?"). */
  noteSession(id: string): void {
    if (!this.#d.lastReset) return;
    this.#d.lastReset.sessionId = id;
    this.#save();
  }

  /** The reset that this device should hear about, if any (signed in before it, not seen yet, under 7 days). */
  noticeFor(sessionId: string | undefined, createdAt: string | undefined): { at: string; ip: string; via: RecoveryWay } | undefined {
    const r = this.#d.lastReset;
    if (!r || !sessionId || !createdAt || this.#now() - Date.parse(r.at) > NOTICE_MS) return undefined;
    if (r.sessionId === sessionId || r.seen?.includes(sessionId) || Date.parse(createdAt) >= Date.parse(r.at)) return undefined;
    return { at: r.at, ip: r.ip, via: r.via };
  }

  /** "It was me": this device stops showing the notice. */
  seen(sessionId: string): void {
    const r = this.#d.lastReset;
    if (!r) return;
    r.seen = [...new Set([...(r.seen ?? []), sessionId])].slice(-60);
    this.#save();
  }

  /** A reset in the last 7 days ("This wasn't me" is only for those). */
  recent(): { at: string; ip: string; via: RecoveryWay } | undefined {
    const r = this.#d.lastReset;
    return r && this.#now() - Date.parse(r.at) <= NOTICE_MS ? { at: r.at, ip: r.ip, via: r.via } : undefined;
  }

  /**
   * "This wasn't me": the way that was used is closed (codes all spent, the address must be confirmed
   * again), waiting links and codes are dropped, and a new token replaces the one that was made. The
   * caller signs every other device out.
   */
  notMe(): { token: string; via: RecoveryWay } | undefined {
    const r = this.recent();
    if (!r) return undefined;
    const d = this.#d;
    if (r.via === 'code') {
      d.codes = [];
      delete d.savedAt;
    }
    if (r.via === 'email' && d.email) delete d.email.confirmedAt;
    d.pending = [];
    const token = this.#auth.recoverToken();
    delete d.lastReset;
    this.#save();
    return { token, via: r.via };
  }
}

/** "not me", "this wasn't me" (any case, with or without the apostrophe and a full stop). */
export function saysNotMe(text: string): boolean {
  return /^\s*(not me|(this|that|it) (was ?n[’']?t|was not) me)[.!]*\s*$/i.test(text);
}

/** The chat bridges answer "not me" through this (set by the owner's server; nothing for members or the demo). */
const chatHooks = new WeakMap<object, (text: string) => Promise<string | undefined>>();
export function onChatNotMe(app: object, fn: (text: string) => Promise<string | undefined>): void {
  chatHooks.set(app, fn);
}
/** From the verified owner's private chat: a reply when it was "not me" after a recent reset, else undefined (an ordinary message). */
export async function notMeFromChat(app: object, text: string): Promise<string | undefined> {
  if (!saysNotMe(text)) return undefined;
  return chatHooks.get(app)?.(text);
}
