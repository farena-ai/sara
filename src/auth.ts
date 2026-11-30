// Single-owner authentication. A random owner token is generated on first start and shown once
// in the server log; only its hash is stored. Browser sessions use an HMAC-signed cookie.
import type { McpScope } from './mcp-scopes.ts';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { adminHint } from './platform.ts';
import { writeFileAtomic } from './fs-util.ts';
import { StartupError } from './settings.ts';
import { newTotpSecret, otpauthUrl, verifyTotp } from './totp.ts';
import type { StoredPasskey } from './webauthn.ts';
import type { RecoveryData } from './recovery.ts';
import { BRAND } from './identity.ts';

const FILE = 'owner.json';
/** The last owner file that was saved whole: used if owner.json is ever found damaged. */
const BACKUP = 'owner.json.bak';
export const SESSION_COOKIE = 'sara_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** 3.49.1: a sign-in cookie in use is given a fresh 30 days at most once a day (renewSession). */
const SESSION_RENEW_MS = 24 * 60 * 60 * 1000;
/** 3.49.1: how long the browser keeps the sign-in cookie. Longer than the 30 days on purpose: the
 * server, not the browser, ends it (30 days unused), and can then say why (signedOutReason). */
const COOKIE_KEEP_S = 400 * 24 * 60 * 60;
/** Sara's hands: the token's own end; the app renews it while connected, so hands in use never reach it. */
export const DEVICE_TOKEN_MAX_MS = 90 * 24 * 60 * 60 * 1000;

interface DeviceSession {
  id: string;
  label: string;
  createdAt: string;
  lastSeen: string;
  /** Phase 52: an app signed in with the device code (terminal, VS Code): its token's hash. */
  tokenHash?: string;
  /**
   * Phase 57: 'api' = an API key the owner made for another app (SillyTavern, Open WebUI, Claude
   * Desktop…). It only works on /v1 (OpenAI-compatible) and /mcp, never on the app's own /api,
   * and lasts until the owner removes it under Devices.
   * Hardening M4: 'home-assistant' = the Home Assistant integration's device token: it may only talk
   * with her in the conversations it made itself (no other conversation, memory, file or setting).
   * Phase 87: 'hands' = Sara's hands on a computer (the desktop app's computer-use channel): it only
   * opens the /api/hands WebSocket, never the app's own API (docs/design/COMPUTER_USE.md §3.2).
   */
  kind?: 'api' | 'home-assistant' | 'hands' | 'a2a' | 'shortcut' | 'extension';
  /** R4: what an iPhone Shortcuts token (kind 'shortcut') may do. */
  scopes?: ShortcutScope[];
  /** W3.2: what an API key (kind 'api') may use on /mcp; missing = everything (keys made before scopes). */
  mcpScopes?: McpScope[];
  /** D2: 'watch' = a Shortcuts-kind token paired with a Wear OS watch (docs/WEAR.md). */
  device?: 'watch';
  /** Phase 100: an agent's key (kind 'a2a') stops working at this time (default 180 days). */
  expiresAt?: string;
  /** C15: a remote sign-in waiting for the owner's approval (its cookie opens nothing yet). */
  pending?: true;
  /** C15: where it signed in from, and whether that was remote (a tunnel, proxy or another computer). */
  ip?: string;
  remote?: boolean;
}

interface OwnerFile {
  tokenHash: string;
  sessionSecret: string;
  /** Signed-in devices; a session cookie only works while its device is listed. */
  sessions?: DeviceSession[];
  /** Upgraded from a version without the device list: earlier cookies are added as they show up. */
  legacy?: boolean;
  /** Phase 24: passkeys (WebAuthn) that can sign in. */
  passkeys?: StoredPasskey[];
  /** Phase 24: two-step sign-in (authenticator app). `pending` until the first code is confirmed. */
  totp?: { secret: string; enabledAt: string | null; lastCounter: number };
  /**
   * Phase 59: set on a brand-new server until the owner first signs in (or claims it in the
   * browser, src/claim.ts). Owner files from before Phase 59, and every token reset, don't have it,
   * so browser setup never reopens on a server that already has an owner.
   */
  setupPending?: true;
  /** Phase 121: when the owner token was made (set by every new token from 2.54 on; older files have none, and none is invented). */
  tokenAt?: string;
  /** T70 (F11): recovery codes, the recovery address and one-time links (hashes only; src/recovery.ts). */
  recovery?: RecoveryData;
}

export interface DeviceView {
  id: string;
  label: string;
  createdAt: string;
  lastSeen: string;
  /** Phase 52: 'app' = signed in with a device code and a token (terminal, VS Code). Phase 57: 'api' = an API key for another app. M4: 'home-assistant'. Phase 87: 'hands'. */
  kind: 'browser' | 'app' | 'api' | 'home-assistant' | 'hands' | 'a2a' | 'shortcut' | 'extension';
  /** R4: an iPhone Shortcuts token's scopes. */
  scopes?: ShortcutScope[];
  /** Phase 100: when an agent's key stops working. */
  expiresAt?: string;
  /** C15: waiting for approval; where it signed in from. */
  pending?: boolean;
  ip?: string;
  remote?: boolean;
}

/** Hardening L4: browser and app sign-ins kept at most (API keys are capped on their own, at 20). */
export const MAX_SESSIONS = 50;
/** Keeps every API key and the newest MAX_SESSIONS other sign-ins (a pile of old sign-ins never drops a key). */
function capSessions(list: DeviceSession[], maxDevices = 0): DeviceSession[] {
  const others = list.filter((d) => !lasting(d));
  const drop = new Set(others.slice(0, Math.max(0, others.length - MAX_SESSIONS)));
  // C15: the owner's "at most N devices": the least recently used browser and app sign-ins go
  // (waiting sign-ins, API keys, hands and Home Assistant are not counted).
  if (maxDevices > 0) {
    const devs = list.filter((d) => !d.kind && !d.pending && !drop.has(d)).sort((a, b) => a.lastSeen.localeCompare(b.lastSeen));
    for (const d of devs.slice(0, Math.max(0, devs.length - maxDevices))) drop.add(d);
  }
  return list.filter((d) => !drop.has(d));
}

/** Keys that last until removed or until their own expiry (never signed out for being unused). */
const lasting = (d: DeviceSession): boolean => d.kind === 'api' || d.kind === 'a2a' || d.kind === 'shortcut';

/** R4: an iPhone Shortcuts token: `sara_sc.<device id>.<secret>`; only /api/shortcuts/* takes it. */
export const SHORTCUT_TOKEN_PREFIX = 'sara_sc.';
export type ShortcutScope = 'share' | 'ask';
export const SHORTCUT_SCOPES: readonly ShortcutScope[] = ['share', 'ask'];
/** At most this many iPhone Shortcuts tokens per person. */
export const MAX_SHORTCUT_TOKENS = 10;

/** Phase 52: device tokens look like `sara_dev.<device id>.<secret>`. */
export const DEVICE_TOKEN_PREFIX = 'sara_dev.';
/** Phase 87: Sara's hands on a computer: `sara_hands.<device id>.<secret>` (only /api/hands takes it). */
export const HANDS_TOKEN_PREFIX = 'sara_hands.';

/** "Chrome on Windows", "Safari on iPhone"… from a User-Agent header. */
export function deviceLabel(ua = ''): string {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  const browser = /\bSaraPhone\/\d/.test(ua) ? `${BRAND} app` : /\bSaraDesktop\/\d/.test(ua) ? `${BRAND} app` : /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /curl|node|python/i.test(ua) ? 'Script' : 'Browser';
  return os ? `${browser} on ${os}` : browser;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export class OwnerAuth {
  readonly #path: string;
  #owner: OwnerFile;
  readonly #now: () => Date;
  /** Set only when a new token was generated during this process start. */
  readonly newToken: string | undefined;
  #fresh = false;
  /** Phase 71: a member's tokens start with `sara_m.<member id>.` (the owner's have no prefix). */
  readonly #prefix: string;

  /**
   * `resetIfDamaged`: only for the server-side token reset (`--reset-token`), which replaces the
   * sign-in anyway: a damaged owner file with no good copy then gets a new one instead of refusing.
   */
  constructor(dataDir: string, now: () => Date = () => new Date(), opts: { tokenPrefix?: string; resetIfDamaged?: boolean } = {}) {
    this.#path = join(dataDir, FILE);
    this.#now = now;
    this.#prefix = opts.tokenPrefix ?? '';
    const loaded = existsSync(this.#path) ? OwnerAuth.#load(this.#path, opts.resetIfDamaged === true) : undefined;
    if (loaded === null) {
      // Damaged with no good copy, during a token reset: a new owner file that is NOT a new server
      // (no browser setup opens); the reset that follows prints the new token.
      const { owner, token } = OwnerAuth.#generate(this.#prefix);
      this.#owner = { ...owner, tokenAt: this.#now().toISOString() };
      this.newToken = token;
      this.#save();
    } else if (loaded) {
      this.#owner = loaded;
      if (!this.#owner.sessions) {
        this.#owner.sessions = [];
        this.#owner.legacy = true;
        this.#save();
      }
    } else {
      const { owner, token } = OwnerAuth.#generate(this.#prefix);
      this.#owner = { ...owner, tokenAt: this.#now().toISOString() };
      this.newToken = token;
      this.#fresh = true;
      this.#save();
    }
  }

  /**
   * Reads owner.json. A damaged file (cut short by a crash or power loss, or edited by hand) must
   * never reset the sign-in silently: that would either lock the owner out or open the server to
   * whoever claims it first. So it falls back to owner.json.bak (the last copy saved whole) and
   * puts that back; with no good copy it refuses to start and names the file.
   */
  static #load(path: string, resetIfDamaged: boolean): OwnerFile | null {
    const read = (file: string): OwnerFile => {
      const o = JSON.parse(readFileSync(file, 'utf8')) as OwnerFile;
      if (!o || typeof o !== 'object' || typeof o.tokenHash !== 'string' || typeof o.sessionSecret !== 'string') throw new Error('the token or session secret is missing');
      return o;
    };
    try {
      return read(path);
    } catch (err) {
      const bak = join(dirname(path), BACKUP);
      let good: OwnerFile | undefined;
      try { if (existsSync(bak)) good = read(bak); } catch { /* the backup is damaged too */ }
      if (!good) {
        if (resetIfDamaged) return null;
        throw new StartupError(`The owner sign-in file ${path} is damaged (${(err as Error).message}) and there is no good copy in ${bak}. Restore a backup, or make a new owner token with: ${adminHint('reset-token')} (this also turns off passkeys and two-step sign-in).`);
      }
      console.warn(`[sara] ${path} was damaged (${(err as Error).message}); restored it from ${bak}.`);
      writeFileAtomic(path, JSON.stringify(good, null, 2) + '\n', 0o600);
      return good;
    }
  }

  /** Phase 121: when the owner token was made, or undefined when the owner file is older than 2.54 (never guessed). */
  get tokenAt(): string | undefined {
    return this.#owner.tokenAt;
  }

  /** Phase 59: a new server nobody has signed in to yet (browser setup may be open, src/claim.ts). */
  get setupPending(): boolean {
    return this.#owner.setupPending === true;
  }

  /** Phase 59: the owner signed in for the first time: browser setup closes for good. */
  markSignedIn(): void {
    if (!this.#owner.setupPending) return;
    delete this.#owner.setupPending;
    this.#save();
  }

  static #generate(prefix = ''): { owner: OwnerFile; token: string } {
    const token = `${prefix}${randomBytes(24).toString('base64url')}`;
    return { token, owner: { tokenHash: sha256(token), sessionSecret: randomBytes(32).toString('base64url'), sessions: [] } };
  }

  #save(): void {
    if (this.#fresh) {
      // Phase 59: only the very first owner file of a server waits for its owner (see setupPending).
      this.#owner.setupPending = true;
      this.#fresh = false;
    }
    const text = JSON.stringify(this.#owner, null, 2) + '\n';
    writeFileAtomic(this.#path, text, 0o600);
    // The last good copy, read only if owner.json is ever found damaged (#load).
    writeFileAtomic(join(dirname(this.#path), BACKUP), text, 0o600);
  }

  /**
   * Replaces the owner token (and invalidates all sessions). Returns the new token. Passkeys and
   * two-step sign-in stay, unless `clearSecurity` (the server-side recovery: `sara reset-token`).
   */
  resetToken(opts: { clearSecurity?: boolean } = {}): string {
    const { owner, token } = OwnerAuth.#generate(this.#prefix);
    owner.tokenAt = this.#now().toISOString();
    if (!opts.clearSecurity) {
      if (this.#owner.passkeys) owner.passkeys = this.#owner.passkeys;
      if (this.#owner.totp) owner.totp = this.#owner.totp;
    }
    // T70: recovery codes and the recovery address are the owner's way back in: a new token keeps them.
    if (this.#owner.recovery) owner.recovery = this.#owner.recovery;
    this.#owner = owner;
    this.#save();
    return token;
  }

  // ---------- T70 (F11): getting back in without the server (src/recovery.ts) ----------

  /** The recovery data in this owner file (changed in place, then saveRecovery). */
  get recovery(): RecoveryData {
    return (this.#owner.recovery ??= {});
  }

  saveRecovery(): void {
    this.#save();
  }

  /**
   * A new owner token from a recovery way on the sign-in page. Unlike resetToken, signed-in devices
   * stay signed in (they are told, and can sign everything out with "This wasn't me"); passkeys and
   * two-step sign-in stay as they were.
   */
  recoverToken(): string {
    const token = `${this.#prefix}${randomBytes(24).toString('base64url')}`;
    this.#owner.tokenHash = sha256(token);
    this.#owner.tokenAt = this.#now().toISOString();
    this.#save();
    return token;
  }

  /** When a signed-in device signed in (undefined when it is not signed in). */
  sessionCreatedAt(id: string | undefined): string | undefined {
    return id ? this.#owner.sessions?.find((x) => x.id === id && !x.pending)?.createdAt : undefined;
  }

  // ---------- Phase 24: passkeys ----------

  passkeys(): Omit<StoredPasskey, 'jwk'>[] {
    return (this.#owner.passkeys ?? []).map(({ jwk: _k, ...p }) => ({ ...p }));
  }

  passkey(id: string): StoredPasskey | undefined {
    return this.#owner.passkeys?.find((p) => p.id === id);
  }

  addPasskey(p: Omit<StoredPasskey, 'createdAt' | 'lastUsedAt'>): void {
    const list = (this.#owner.passkeys ??= []);
    if (list.some((x) => x.id === p.id)) throw new Error('That passkey is already added.');
    if (list.length >= 20) throw new Error('Up to 20 passkeys: remove one first.');
    list.push({ ...p, label: p.label.slice(0, 60) || 'Passkey', createdAt: this.#now().toISOString(), lastUsedAt: null });
    this.#save();
  }

  usedPasskey(id: string, signCount: number): void {
    const p = this.passkey(id);
    if (!p) return;
    p.signCount = signCount;
    p.lastUsedAt = this.#now().toISOString();
    this.#save();
  }

  removePasskey(id: string): boolean {
    const before = this.#owner.passkeys?.length ?? 0;
    this.#owner.passkeys = (this.#owner.passkeys ?? []).filter((p) => p.id !== id);
    this.#save();
    return this.#owner.passkeys.length < before;
  }

  // ---------- Phase 24: two-step sign-in ----------

  get twoStepOn(): boolean {
    return Boolean(this.#owner.totp?.enabledAt);
  }

  /** Starts setting up two-step sign-in: a new secret to add to an authenticator app. */
  startTwoStep(account: string): { secret: string; url: string } {
    if (this.twoStepOn) throw new Error('Two-step sign-in is already on.');
    const secret = newTotpSecret();
    this.#owner.totp = { secret, enabledAt: null, lastCounter: -1 };
    this.#save();
    return { secret, url: otpauthUrl(secret, account) };
  }

  /** Checks a code; when setting up, the first right code turns it on. */
  checkTwoStep(code: string): boolean {
    const t = this.#owner.totp;
    if (!t) return false;
    const k = verifyTotp(t.secret, code, this.#now().getTime(), t.lastCounter);
    if (k === undefined) return false;
    t.lastCounter = k; // each code works once
    t.enabledAt ??= this.#now().toISOString();
    this.#save();
    return true;
  }

  /** Turns two-step sign-in off (needs a current code when it's on). */
  stopTwoStep(code: string): void {
    if (this.twoStepOn && !this.checkTwoStep(code)) throw new Error('That code is wrong. Use the current code from your authenticator app.');
    delete this.#owner.totp;
    this.#save();
  }

  /** New owner token from the app: the current one must be given; all devices are signed out. */
  rotateToken(current: string, opts: { clearPasskeys?: boolean } = {}): string {
    if (!this.verifyToken(current)) throw new Error('That is not the current owner token.');
    return this.rotateTokenConfirmed(opts);
  }

  /** T70: the same after the caller checked it's the owner another way (a passkey or the two-step code). */
  rotateTokenConfirmed(opts: { clearPasskeys?: boolean } = {}): string {
    const passkeys = this.#owner.passkeys;
    const token = this.resetToken();
    // A new token is for "someone may have had access": passkeys go too unless asked to keep them.
    if (opts.clearPasskeys !== false) delete this.#owner.passkeys;
    else if (passkeys) this.#owner.passkeys = passkeys;
    this.#save();
    return token;
  }

  verifyToken(token: string): boolean {
    return typeof token === 'string' && token.length > 0 && safeEqual(sha256(token), this.#owner.tokenHash);
  }

  #sign(payload: string): string {
    return createHmac('sha256', this.#owner.sessionSecret).update(payload).digest('base64url');
  }

  /** C15: told with the ids of devices that were signed out (the server closes their open connections). */
  readonly signedOut = new Set<(ids: string[]) => void>();

  createSession(label = 'Browser', o: { pending?: boolean; ip?: string; remote?: boolean; maxDevices?: number } = {}): { value: string; maxAgeSeconds: number; id: string } {
    const now = this.#now();
    const expires = now.getTime() + SESSION_TTL_MS;
    const id = randomBytes(9).toString('base64url');
    const payload = `${expires}.${id}`;
    const sessions = (this.#owner.sessions ?? []).filter((d) => lasting(d) || Date.parse(d.lastSeen) > now.getTime() - SESSION_TTL_MS);
    sessions.push({ id, label: label.slice(0, 60), createdAt: now.toISOString(), lastSeen: now.toISOString(), ...(o.pending ? { pending: true as const } : {}), ...(o.ip ? { ip: o.ip.slice(0, 64) } : {}), ...(o.remote ? { remote: true } : {}) });
    this.#owner.sessions = capSessions(sessions, o.maxDevices);
    this.#save();
    return { value: `${payload}.${this.#sign(payload)}`, maxAgeSeconds: COOKIE_KEEP_S, id };
  }

  /** The device id of a valid session cookie, or undefined. */
  sessionId(value: string | undefined, label = 'Earlier sign-in'): string | undefined {
    if (!value) return undefined;
    const i = value.lastIndexOf('.');
    if (i < 0) return undefined;
    const payload = value.slice(0, i);
    if (!safeEqual(this.#sign(payload), value.slice(i + 1))) return undefined;
    const [exp, id] = payload.split('.');
    const expires = Number(exp);
    const now = this.#now();
    if (!Number.isFinite(expires) || expires <= now.getTime() || !id) return undefined;
    const sessions = (this.#owner.sessions ??= []);
    let d = sessions.find((x) => x.id === id);
    // C15: waiting for approval opens nothing; unused for 30 days is signed out.
    if (d?.pending) return undefined;
    if (d && !d.kind && Date.parse(d.lastSeen) < now.getTime() - SESSION_TTL_MS) {
      this.signOut(d.id);
      return undefined;
    }
    if (!d) {
      if (!this.#owner.legacy) return undefined; // signed out
      d = { id, label, createdAt: now.toISOString(), lastSeen: now.toISOString() };
      sessions.push(d);
      this.#save();
    } else if (now.getTime() - Date.parse(d.lastSeen) > 60 * 60 * 1000) {
      d.lastSeen = now.toISOString();
      this.#save();
    }
    return id;
  }

  /**
   * 3.49.1: a fresh cookie for a sign-in that is being used. The cookie used to carry a fixed end,
   * 30 days after the sign-in, while the server forgets a device only after 30 days unused (the
   * Devices list says so): every device the owner used daily was signed out on its 30th day
   * (found on the owner's server, 2026-11-27). Now a cookie older than a day comes back with a new
   * 30 days for the same device; nothing else about the device changes. Undefined when the cookie
   * is not a valid sign-in, or was made less than a day ago.
   */
  renewSession(value: string | undefined): { value: string; maxAgeSeconds: number } | undefined {
    const id = this.sessionId(value);
    if (!id || !value) return undefined;
    const expires = Number(value.slice(0, value.lastIndexOf('.')).split('.')[0]);
    const now = this.#now().getTime();
    if (expires - now > SESSION_TTL_MS - SESSION_RENEW_MS) return undefined;
    const d = this.#owner.sessions?.find((x) => x.id === id);
    if (!d || d.kind || d.pending) return undefined;
    const payload = `${now + SESSION_TTL_MS}.${id}`;
    return { value: `${payload}.${this.#sign(payload)}`, maxAgeSeconds: COOKIE_KEEP_S };
  }

  /**
   * 3.49.1 (owner, 2026-11-27: "provide a notice as to why it was logged out"): why a cookie with a
   * good signature no longer signs in. 'idle' = unused for 30 days; 'removed' = signed out under
   * Devices (or by a sign-out everywhere). Undefined for a cookie that still works, one waiting for
   * approval, or anything that is not a cookie of this server.
   */
  signedOutReason(value: string | undefined): 'idle' | 'removed' | undefined {
    if (!value) return undefined;
    const i = value.lastIndexOf('.');
    if (i < 0) return undefined;
    const payload = value.slice(0, i);
    if (!safeEqual(this.#sign(payload), value.slice(i + 1))) return undefined;
    const [exp, id] = payload.split('.');
    if (!id) return undefined;
    const now = this.#now().getTime();
    const d = this.#owner.sessions?.find((x) => x.id === id);
    if (d?.pending) return undefined;
    if (!(Number(exp) > now)) return 'idle';
    if (d) return !d.kind && Date.parse(d.lastSeen) < now - SESSION_TTL_MS ? 'idle' : undefined;
    return this.#owner.legacy ? undefined : 'removed';
  }

  /** 3.49.1: the same for an app's device token (terminal, VS Code): why it no longer works. */
  deviceTokenReason(token: string | undefined): 'idle' | 'removed' | undefined {
    if (!token?.startsWith(DEVICE_TOKEN_PREFIX)) return undefined;
    const [id, secret] = token.slice(DEVICE_TOKEN_PREFIX.length).split('.');
    if (!id || !secret) return undefined;
    const d = this.#owner.sessions?.find((x) => x.id === id);
    if (!d) return 'removed';
    if (!d.tokenHash || !safeEqual(sha256(secret), d.tokenHash)) return undefined;
    return d.kind !== 'api' && d.kind !== 'a2a' && Date.parse(d.lastSeen) < this.#now().getTime() - SESSION_TTL_MS ? 'idle' : undefined;
  }

  verifySession(value: string | undefined): boolean {
    return this.sessionId(value) !== undefined;
  }

  /** C15: the device id inside a session cookie with a good signature (signed out or not). */
  cookieId(value: string | undefined): string | undefined {
    if (!value) return undefined;
    const i = value.lastIndexOf('.');
    if (i < 0 || !safeEqual(this.#sign(value.slice(0, i)), value.slice(i + 1))) return undefined;
    const [exp, id] = value.slice(0, i).split('.');
    return Number(exp) > this.#now().getTime() && id ? id : undefined;
  }
  /** C15: the id of a session cookie that waits for approval, or undefined. */
  pendingId(value: string | undefined): string | undefined {
    const id = this.cookieId(value);
    return id ? this.#owner.sessions?.find((x) => x.id === id && x.pending)?.id : undefined;
  }

  /** C15: the owner approved a waiting sign-in (then the oldest sign-ins over the limit go). */
  approveSession(id: string, maxDevices?: number): boolean {
    const d = this.#owner.sessions?.find((x) => x.id === id && x.pending);
    if (!d) return false;
    delete d.pending;
    d.lastSeen = this.#now().toISOString();
    const before = new Set((this.#owner.sessions ?? []).map((x) => x.id));
    this.#owner.sessions = capSessions(this.#owner.sessions ?? [], maxDevices);
    this.#save();
    const gone = [...before].filter((x) => !this.#owner.sessions!.some((s) => s.id === x));
    if (gone.length) this.#told(gone);
    return true;
  }

  /** C15: where a device signed in from. */
  sessionInfo(id: string | undefined): { ip?: string; remote: boolean; label: string } | undefined {
    const d = id ? this.#owner.sessions?.find((x) => x.id === id) : undefined;
    return d ? { ...(d.ip ? { ip: d.ip } : {}), remote: d.remote === true, label: d.label } : undefined;
  }

  /** C15: signed-in browsers and apps that can approve another device (not waiting, not keys). */
  trustedCount(): number {
    return (this.#owner.sessions ?? []).filter((d) => !d.pending && (!d.kind || d.kind === undefined)).length;
  }

  /** C15: has any device signed in from this address before? */
  knownIp(ip: string): boolean {
    return (this.#owner.sessions ?? []).some((d) => d.ip === ip && !d.pending);
  }

  #told(ids: string[]): void {
    for (const fn of this.signedOut) {
      try {
        fn(ids);
      } catch {
        /* a listener's problem */
      }
    }
  }

  devices(): DeviceView[] {
    return [...(this.#owner.sessions ?? [])].sort((a, b) => b.lastSeen.localeCompare(a.lastSeen)).map(({ tokenHash, kind, ...d }) => ({ ...d, kind: kind === 'api' || kind === 'home-assistant' || kind === 'hands' || kind === 'a2a' || kind === 'shortcut' || kind === 'extension' ? kind : tokenHash ? 'app' : 'browser' }));
  }

  /**
   * Phase 52: a token for an app the owner approved with a device code. It is listed with the
   * other devices (and stops working when signed out there). Only its hash is kept.
   */
  createDeviceToken(label: string, kind?: 'api' | 'home-assistant' | 'extension'): { token: string; id: string } {
    const now = this.#now();
    const id = randomBytes(9).toString('base64url');
    const secret = randomBytes(32).toString('base64url');
    const sessions = (this.#owner.sessions ?? []).filter((d) => lasting(d) || Date.parse(d.lastSeen) > now.getTime() - SESSION_TTL_MS);
    if (kind === 'api' && sessions.filter((d) => d.kind === 'api').length >= 20) throw new Error('Up to 20 API keys: remove one you no longer use first (Devices and sign-in).');
    sessions.push({ id, label: label.slice(0, 60) || (kind === 'api' ? 'Another app' : 'App'), createdAt: now.toISOString(), lastSeen: now.toISOString(), tokenHash: sha256(secret), ...(kind ? { kind } : {}) });
    this.#owner.sessions = capSessions(sessions);
    this.#save();
    return { token: `${DEVICE_TOKEN_PREFIX}${id}.${secret}`, id };
  }

  /**
   * Phase 100 (STAPLES §8.2): a key for another agent (A2A). It only works on /a2a, never on /api,
   * /v1 or /mcp; shown once, only its hash kept, revocable, and it ends after `days` (default 180).
   */
  createAgentKey(label: string, days = 180): { token: string; id: string; expiresAt: string } {
    const now = this.#now();
    const sessions = this.#owner.sessions ?? [];
    if (sessions.filter((d) => d.kind === 'a2a').length >= 20) throw new Error('Up to 20 agent keys: remove one first.');
    const id = randomBytes(9).toString('base64url');
    const secret = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + Math.max(1, Math.min(365, Math.round(days))) * 24 * 3600_000).toISOString();
    sessions.push({ id, label: label.slice(0, 60) || 'Another agent', createdAt: now.toISOString(), lastSeen: now.toISOString(), tokenHash: sha256(secret), kind: 'a2a', expiresAt });
    this.#owner.sessions = capSessions(sessions);
    this.#save();
    return { token: `${DEVICE_TOKEN_PREFIX}${id}.${secret}`, id, expiresAt };
  }

  /** Phase 100: the device id of a valid agent key (any other token, a cookie or an expired key: undefined). */
  agentKeyId(token: string | undefined): string | undefined {
    const id = this.deviceTokenId(token);
    return id && this.deviceKind(id) === 'a2a' ? id : undefined;
  }

  /** Phase 100: when an agent's key ends. */
  expiresOf(id: string): string | undefined {
    return this.#owner.sessions?.find((x) => x.id === id)?.expiresAt;
  }

  /** Phase 57: an API key for another app (an OpenAI-compatible app or an MCP app). Shown once. */
  createApiKey(label: string, mcpScopes?: readonly McpScope[]): { token: string; id: string } {
    const k = this.createDeviceToken(label, 'api');
    // W3.2: a scoped key lists and runs only the /mcp tools in its scopes.
    if (mcpScopes?.length) {
      const d = this.#owner.sessions?.find((x) => x.id === k.id);
      if (d) {
        d.mcpScopes = [...mcpScopes];
        this.#save();
      }
    }
    return k;
  }

  /** W3.2: an API key's /mcp scopes (undefined = everything: a key made before scopes, or not an API key). */
  apiKeyScopes(id: string): McpScope[] | undefined {
    const d = this.#owner.sessions?.find((x) => x.id === id && x.kind === 'api');
    return d?.mcpScopes?.length ? [...d.mcpScopes] : undefined;
  }

  /** Phase 57: 'api' for an API key, 'app' for a device-code app, 'home-assistant' (M4), 'hands' (Phase 87), undefined for anything else. */
  deviceKind(id: string): 'api' | 'app' | 'home-assistant' | 'hands' | 'a2a' | 'extension' | undefined {
    const d = this.#owner.sessions?.find((x) => x.id === id);
    return !d?.tokenHash || d.kind === 'shortcut' ? undefined : d.kind === 'api' || d.kind === 'home-assistant' || d.kind === 'hands' || d.kind === 'a2a' || d.kind === 'extension' ? d.kind : 'app';
  }

  /**
   * Phase 87: Sara's hands on a computer (docs/design/COMPUTER_USE.md §3.2): made only through the
   * signed-in page after a fresh confirmation, shown once, hash-only here, listed under Devices as
   * "Sara's hands on <computer>", 90 days at most (the app renews it before then).
   */
  createHandsToken(label: string): { token: string; id: string; expiresAt: string } {
    const now = this.#now();
    const id = randomBytes(9).toString('base64url');
    const secret = randomBytes(32).toString('base64url');
    const sessions = (this.#owner.sessions ?? []).filter((d) => lasting(d) || Date.parse(d.lastSeen) > now.getTime() - SESSION_TTL_MS);
    // One computer, one set of hands: a new pairing with the same name replaces the old one.
    const same = sessions.filter((d) => d.kind === 'hands' && d.label === label.slice(0, 60)).map((d) => d.id);
    const kept = sessions.filter((d) => !same.includes(d.id));
    if (kept.filter((d) => d.kind === 'hands').length >= 10) throw new Error('Up to 10 computers can let Sara use them: remove one under Devices first.');
    kept.push({ id, label: label.slice(0, 60) || "Sara's hands", createdAt: now.toISOString(), lastSeen: now.toISOString(), tokenHash: sha256(secret), kind: 'hands' });
    this.#owner.sessions = capSessions(kept);
    this.#save();
    return { token: `${HANDS_TOKEN_PREFIX}${id}.${secret}`, id, expiresAt: new Date(now.getTime() + DEVICE_TOKEN_MAX_MS).toISOString() };
  }

  /** Phase 87: the device id of a valid hands token (other tokens and cookies never match). */
  handsTokenId(token: string | undefined): string | undefined {
    if (!token?.startsWith(HANDS_TOKEN_PREFIX)) return undefined;
    const [id, secret, extra] = token.slice(HANDS_TOKEN_PREFIX.length).split('.');
    if (!id || !secret || extra !== undefined) return undefined;
    const d = this.#owner.sessions?.find((x) => x.id === id);
    if (!d?.tokenHash || d.kind !== 'hands' || !safeEqual(sha256(secret), d.tokenHash)) return undefined;
    const now = this.#now().getTime();
    if (Date.parse(d.lastSeen) < now - SESSION_TTL_MS) return undefined;
    if (!(Date.parse(d.createdAt) > now - DEVICE_TOKEN_MAX_MS)) return undefined;
    if (now - Date.parse(d.lastSeen) > 60 * 60 * 1000) {
      d.lastSeen = new Date(now).toISOString();
      this.#save();
    }
    return id;
  }

  /** Phase 87: a fresh secret (and a fresh 90 days) for hands that still hold a valid token. */
  renewHandsToken(token: string): { token: string; id: string; expiresAt: string } | undefined {
    const id = this.handsTokenId(token);
    const d = id ? this.#owner.sessions?.find((x) => x.id === id) : undefined;
    if (!id || !d) return undefined;
    const now = this.#now();
    const secret = randomBytes(32).toString('base64url');
    d.tokenHash = sha256(secret);
    d.createdAt = now.toISOString();
    d.lastSeen = now.toISOString();
    this.#save();
    return { token: `${HANDS_TOKEN_PREFIX}${id}.${secret}`, id, expiresAt: new Date(now.getTime() + DEVICE_TOKEN_MAX_MS).toISOString() };
  }

  /** Phase 88: a fresh secret for a hands device that is connected with a valid token right now (the app renews over its own connection). */
  renewHandsId(id: string): { token: string; id: string; expiresAt: string } | undefined {
    const d = this.#owner.sessions?.find((x) => x.id === id && x.kind === 'hands');
    if (!d?.tokenHash) return undefined;
    const now = this.#now();
    const secret = randomBytes(32).toString('base64url');
    d.tokenHash = sha256(secret);
    d.createdAt = now.toISOString();
    d.lastSeen = now.toISOString();
    this.#save();
    return { token: `${HANDS_TOKEN_PREFIX}${id}.${secret}`, id, expiresAt: new Date(now.getTime() + DEVICE_TOKEN_MAX_MS).toISOString() };
  }

  /**
   * R4 (docs/IPHONE.md): a token for Apple Shortcuts on one iPhone ("Share to Sara", "Ask Sara",
   * the widget). Shown once, only its hash kept, listed under Devices too; it works only on
   * /api/shortcuts/* with its scopes, never on the app's own API, until it is removed.
   */
  createShortcutToken(label: string, scopes: readonly ShortcutScope[] = SHORTCUT_SCOPES, device?: 'watch'): { token: string; id: string; scopes: ShortcutScope[] } {
    const now = this.#now();
    const want = SHORTCUT_SCOPES.filter((x) => scopes.includes(x));
    if (!want.length) throw new Error('Pick at least one: Share or Ask.');
    const sessions = this.#owner.sessions ?? [];
    if (sessions.filter((d) => d.kind === 'shortcut').length >= MAX_SHORTCUT_TOKENS) throw new Error('Up to 10 iPhone Shortcuts tokens: remove one you no longer use first.');
    const id = randomBytes(9).toString('base64url');
    const secret = randomBytes(32).toString('base64url');
    sessions.push({ id, label: label.trim().slice(0, 60) || 'iPhone Shortcuts', createdAt: now.toISOString(), lastSeen: now.toISOString(), tokenHash: sha256(secret), kind: 'shortcut', scopes: want, ...(device ? { device } : {}) });
    this.#owner.sessions = capSessions(sessions);
    this.#save();
    return { token: `${SHORTCUT_TOKEN_PREFIX}${id}.${secret}`, id, scopes: want };
  }

  /** R4: the id, name and scopes of a valid Shortcuts token (any other token or a cookie: undefined). */
  shortcutToken(token: string | undefined): { id: string; label: string; scopes: ShortcutScope[]; device?: 'watch' } | undefined {
    if (!token?.startsWith(SHORTCUT_TOKEN_PREFIX)) return undefined;
    const [id, secret, extra] = token.slice(SHORTCUT_TOKEN_PREFIX.length).split('.');
    if (!id || !secret || extra !== undefined) return undefined;
    const d = this.#owner.sessions?.find((x) => x.id === id);
    if (!d?.tokenHash || d.kind !== 'shortcut' || !safeEqual(sha256(secret), d.tokenHash)) return undefined;
    const now = this.#now().getTime();
    if (now - Date.parse(d.lastSeen) > 60 * 60 * 1000) {
      d.lastSeen = new Date(now).toISOString();
      this.#save();
    }
    return { id, label: d.label, scopes: [...(d.scopes ?? [])], ...(d.device ? { device: d.device } : {}) };
  }

  /** R4: this person's Shortcuts tokens (never the hash). */
  shortcutTokens(): { id: string; label: string; scopes: ShortcutScope[]; createdAt: string; lastSeen: string; device?: 'watch' }[] {
    return (this.#owner.sessions ?? []).filter((d) => d.kind === 'shortcut').map((d) => ({ id: d.id, label: d.label, scopes: [...(d.scopes ?? [])], createdAt: d.createdAt, lastSeen: d.lastSeen, ...(d.device ? { device: d.device } : {}) }));
  }

  /** Phase 71: whether a device or app sign-in with this id is listed here (routing only; tokens are still checked). */
  hasDevice(id: string): boolean {
    return Boolean(this.#owner.sessions?.some((x) => x.id === id));
  }

  /** Phase 57: the label of a signed-in device or API key. */
  deviceLabelOf(id: string): string | undefined {
    return this.#owner.sessions?.find((x) => x.id === id)?.label;
  }

  /** The device id of a valid device token, or undefined. Unused for 30 days = signed out. */
  deviceTokenId(token: string | undefined): string | undefined {
    if (!token?.startsWith(DEVICE_TOKEN_PREFIX)) return undefined;
    const [id, secret] = token.slice(DEVICE_TOKEN_PREFIX.length).split('.');
    if (!id || !secret) return undefined;
    const d = this.#owner.sessions?.find((x) => x.id === id);
    if (!d?.tokenHash || !safeEqual(sha256(secret), d.tokenHash)) return undefined;
    // Phase 87: a hands token written with the other prefix is still only a hands token.
    if (d.kind === 'hands' || d.kind === 'shortcut') return undefined;
    const now = this.#now().getTime();
    // Phase 100: an agent's key works until its expiry (or until the owner removes it).
    if (d.kind === 'a2a' && !(Date.parse(d.expiresAt ?? '') > now)) return undefined;
    // Phase 57: an API key works until the owner removes it (it can only reach /v1 and /mcp).
    // 3.49.1 (owner, 2026-11-27): one rule for every sign-in, 30 days without use. The 90 days after
    // approval that used to end an app in daily use are gone.
    if (d.kind !== 'api' && d.kind !== 'a2a' && Date.parse(d.lastSeen) < now - SESSION_TTL_MS) return undefined;
    if (now - Date.parse(d.lastSeen) > 60 * 60 * 1000) {
      d.lastSeen = new Date(now).toISOString();
      this.#save();
    }
    return id;
  }

  /** Signs out one device (or every device except `keepId`). */
  signOut(id: string | 'others', keepId?: string): number {
    const all = this.#owner.sessions ?? [];
    const before = all.length;
    const gone = all.filter((d) => (id === 'others' ? d.id !== keepId : d.id === id)).map((d) => d.id);
    this.#owner.sessions = all.filter((d) => (id === 'others' ? d.id === keepId : d.id !== id));
    this.#owner.legacy = false; // after an explicit sign-out, unknown cookies no longer get in
    this.#save();
    // C15: a signed-out device's open connections (event stream, calls) are cut at once.
    if (gone.length) this.#told(gone);
    return before - this.#owner.sessions.length;
  }
}

/** Simple in-memory brute-force limiter for the login endpoint. */
export class LoginLimiter {
  readonly #failures = new Map<string, { at: number; w: number }[]>();
  readonly #max: number;
  readonly #windowMs: number;

  constructor(max = 10, windowMs = 15 * 60 * 1000) {
    this.#max = max;
    this.#windowMs = windowMs;
  }

  #sweptAt = 0;

  /** IPv6 addresses count per /64 (one home or one server usually has a whole /64). */
  static key(ip: string): string {
    if (!ip.includes(':') || /^::ffff:\d/.test(ip)) return ip.replace(/^::ffff:/, '');
    const [head, tail = ''] = ip.toLowerCase().split('::');
    const h = head ? head.split(':') : [];
    const t = ip.includes('::') ? (tail ? tail.split(':') : []) : [];
    return [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t].slice(0, 4).map((g) => (parseInt(g, 16) || 0).toString(16)).join(':') + '::/64';
  }

  #recent(ip: string, now: number): { at: number; w: number }[] {
    if (now - this.#sweptAt > this.#windowMs) {
      this.#sweptAt = now;
      for (const [k, v] of this.#failures) if (!v.some((f) => now - f.at < this.#windowMs)) this.#failures.delete(k);
    }
    return (this.#failures.get(LoginLimiter.key(ip)) ?? []).filter((f) => now - f.at < this.#windowMs);
  }

  blocked(ip: string, now = Date.now()): boolean {
    return this.#recent(ip, now).reduce((n, f) => n + f.w, 0) >= this.#max;
  }

  /** Counts a failure (weight 1; cheap requests like asking for a passkey challenge count less). */
  fail(ip: string, now = Date.now(), weight = 1): void {
    const list = this.#recent(ip, now);
    list.push({ at: now, w: weight });
    this.#failures.set(LoginLimiter.key(ip), list.slice(-200));
  }

  reset(ip: string): void {
    this.#failures.delete(LoginLimiter.key(ip));
  }
}
