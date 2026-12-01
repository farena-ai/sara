// Phase 71: household mode. More than one person on one server, each with a space of their own
// (docs/HOUSEHOLD.md, docs/THREAT_MODEL.md → Household mode). The owner's space is the data folder
// itself (unchanged); each member's space is a complete data folder in members/<id>/ with its own
// sign-in (owner.json), settings, databases and files, built by the same code as the owner's
// companions. This module holds what is household-wide: the member list and invites
// (household.json, code hashes only), the member's view of shared settings and keys, the per-member
// policy (models, limits), the route allowlist for member spaces, and the small registries that
// sign-in needs before anyone is known (pairing codes, passkey challenges).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { writeFileAtomic } from './fs-util.ts';
import { assertDirNotHeld } from './legal-hold.ts';
import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';
import type { AppContext } from './chat.ts';
import { en } from './i18n.ts';
import { childRouteCheck, childSettings, cleanChild as cleanChildRaw, FamilyError, kidPause, type ChildProfile } from './family.ts';
import { SettingsStore, type Settings } from './settings.ts';
import { featureMemberRoutes, featureOwnerSettings } from './features/index.ts';
import type { Vault } from './vault.ts';

export const MEMBERS_DIR = 'members';
export const HOUSEHOLD_FILE = 'household.json';
/** Member tokens carry their member id, so a sign-in can be routed before it is checked. */
export const MEMBER_TOKEN_PREFIX = 'sara_m.';
/** A removed member can still download their data for this long, then the space is deleted. */
export const LEAVING_DAYS = 7;
/** How long an invite works (hours), as offered in the app. */
export const INVITE_HOURS = [1, 24, 72, 168] as const;
/** Pick-list values for the daily limits (0 = no limit). */
export const MESSAGE_LIMITS = [0, 20, 50, 100, 200, 500] as const;
export const COST_LIMITS = [0, 0.1, 0.25, 0.5, 1, 2, 5, 10] as const;
/** Up to this many members on one server (plus pending invites). */
export const MAX_MEMBERS = 20;
const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const INVITE_LEN = 16;
const MEMBER_ID_RE = /^[a-f0-9]{10}$/;

export interface ModelPick {
  providerId: string;
  model: string;
}

export interface MemberLimits {
  /** The owner's models this member may use (the first is their default). */
  models: ModelPick[];
  /** Their own messages a day, all companions together (0 = no limit). */
  messagesPerDay: number;
  /** Estimated dollars a day from the token meter (0 = no limit). */
  costPerDay: number;
  /** Voice notes, read-aloud and live calls (they cost the owner). */
  voice: boolean;
  /** Pictures from her and new looks (they cost the owner). */
  pictures: boolean;
  /** W0.7: may turn on Always allow everything for themselves (adults only; never kids). */
  alwaysAllow?: boolean;
}

export type MemberStatus = 'active' | 'suspended' | 'leaving';

export interface MemberRecord {
  id: string;
  name: string;
  createdAt: string;
  status: MemberStatus;
  /** For 'leaving': when the space is deleted. */
  deleteAfter?: string;
  ownerConfirmed18At: string;
  memberConfirmed18At: string;
  limits: MemberLimits;
  /** R8 (docs/FAMILY.md): kid-safe member mode. Set by the owner (a parent); enforced server-side. */
  child?: ChildProfile;
  /** W2.3 (docs/HOSTING_FRIENDS.md): a Sara the owner hosts for a friend: NOT a household member
   *  (no boards, Family, sign-in rules or member tools), their own models, keys and spend limit;
   *  the owner sees usage totals only (src/hosted.ts). */
  hosted?: true;
}

interface InviteRecord {
  id: string;
  hash: string;
  name: string;
  createdAt: string;
  expiresAt: string;
  ownerConfirmed18At: string;
  limits: MemberLimits;
  /** R8: an invite for a child (the owner confirmed being their parent or guardian instead of 18+). */
  child?: ChildProfile;
  guardianConfirmedAt?: string;
  /** W2.3: an invite for a hosted friend (their own Sara on this server). */
  hosted?: true;
}

interface HouseholdFile {
  members: MemberRecord[];
  invites: InviteRecord[];
}

export type InviteView = Omit<InviteRecord, 'hash'>;

export class HouseholdError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const normalizeInviteCode = (s: string) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function newInviteCode(): string {
  let s = '';
  while (s.length < INVITE_LEN) for (const b of randomBytes(INVITE_LEN)) if (b < 248 && s.length < INVITE_LEN) s += INVITE_ALPHABET[b % 31];
  return s.match(/.{4}/g)!.join('-');
}

/** R8: a kid-safe profile from a request, checked (its errors are household errors). */
function cleanChild(v: unknown, now: Date, base?: ChildProfile): ChildProfile {
  try {
    return cleanChildRaw(v, now, base);
  } catch (err) {
    if (err instanceof FamilyError) throw new HouseholdError(err.status, err.message);
    throw err;
  }
}

/** Limits from a request, checked (models must be among `available`). */
export function cleanLimits(v: unknown, available: ModelPick[], base?: MemberLimits): MemberLimits {
  const r = (v ?? {}) as Record<string, unknown>;
  const cur: MemberLimits = base ?? { models: [], messagesPerDay: 0, costPerDay: 0, voice: true, pictures: true };
  let models = cur.models;
  if (r.models !== undefined) {
    if (!Array.isArray(r.models)) throw new HouseholdError(400, en('Models must be a list.'));
    models = [];
    for (const m of r.models.slice(0, 40)) {
      const pick = { providerId: String((m as ModelPick)?.providerId ?? ''), model: String((m as ModelPick)?.model ?? '').trim().slice(0, 200) };
      if (!pick.providerId || !pick.model) continue;
      if (!available.some((a) => a.providerId === pick.providerId && a.model === pick.model)) throw new HouseholdError(400, en('That model is not set up on this server.'));
      if (!models.some((x) => x.providerId === pick.providerId && x.model === pick.model)) models.push(pick);
    }
  }
  const pick = (x: unknown, list: readonly number[], d: number) => {
    if (x === undefined) return d;
    const n = Number(x);
    if (!list.includes(n)) throw new HouseholdError(400, en('Pick one of the offered limits.'));
    return n;
  };
  return {
    models,
    messagesPerDay: pick(r.messagesPerDay, MESSAGE_LIMITS, cur.messagesPerDay),
    costPerDay: pick(r.costPerDay, COST_LIMITS, cur.costPerDay),
    voice: r.voice === undefined ? cur.voice : r.voice === true,
    pictures: r.pictures === undefined ? cur.pictures : r.pictures === true,
    ...((r.alwaysAllow === undefined ? cur.alwaysAllow : r.alwaysAllow === true) ? { alwaysAllow: true } : {}),
  };
}

/** household.json: the members and the pending invites (only the invite codes' hashes). */
export class HouseholdStore {
  readonly dataDir: string;
  readonly #path: string;
  readonly #now: () => Date;
  #file: HouseholdFile;

  constructor(dataDir: string, now: () => Date = () => new Date()) {
    this.dataDir = dataDir;
    this.#path = join(dataDir, HOUSEHOLD_FILE);
    this.#now = now;
    this.#file = existsSync(this.#path) ? (JSON.parse(readFileSync(this.#path, 'utf8')) as HouseholdFile) : { members: [], invites: [] };
    this.#file.members ??= [];
    this.#file.invites ??= [];
  }

  #save(): void {
    writeFileAtomic(this.#path, `${JSON.stringify(this.#file, null, 2)}\n`, 0o600);
  }

  /** Members' folder (validated id; never joined from a request without this check). */
  dirOf(id: string): string {
    if (!MEMBER_ID_RE.test(id)) throw new HouseholdError(400, en('No such member.'));
    return join(this.dataDir, MEMBERS_DIR, id);
  }

  /** Household members (W2.3: hosted friends are not; see hosted() and everyone()). */
  members(): MemberRecord[] {
    return this.everyone().filter((m) => !m.hosted);
  }

  /** W2.3: the friends this server hosts (their own Sara; not household members). */
  hosted(): MemberRecord[] {
    return this.everyone().filter((m) => m.hosted);
  }

  /** Every space besides the owner's: household members and hosted friends. */
  everyone(): MemberRecord[] {
    return structuredClone(this.#file.members);
  }

  get(id: string): MemberRecord | undefined {
    const m = this.#file.members.find((x) => x.id === id);
    return m ? structuredClone(m) : undefined;
  }

  invites(): InviteView[] {
    this.sweepInvites();
    return this.#file.invites.map(({ hash: _h, ...v }) => ({ ...v }));
  }

  /** Drops expired invites. */
  sweepInvites(): void {
    const now = this.#now().getTime();
    const before = this.#file.invites.length;
    this.#file.invites = this.#file.invites.filter((i) => Date.parse(i.expiresAt) > now);
    if (this.#file.invites.length !== before) this.#save();
  }

  /** A new invite (the code is returned once and only its hash kept). The owner confirms 18+. */
  invite(input: { name: unknown; hours: unknown; confirm18: unknown; limits: MemberLimits; child?: unknown; confirmGuardian?: unknown; hosted?: boolean }): { code: string; invite: InviteView } {
    // R8: a child's invite needs the owner's word that they are the child's parent or guardian (not 18+).
    // W2.3: a hosted friend is an adult with their own Sara (never a child's profile).
    const child = input.child && !input.hosted ? cleanChild(input.child, this.#now()) : undefined;
    if (child && input.confirmGuardian !== true) throw new HouseholdError(400, en('Confirm that you are this child’s parent or guardian.'));
    if (!child && input.confirm18 !== true) throw new HouseholdError(400, en('Confirm that this person is 18 or older.'));
    const name = String(input.name ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!name) throw new HouseholdError(400, en('Type their name (only you see it).'));
    const hours = Number(input.hours ?? 24);
    if (!(INVITE_HOURS as readonly number[]).includes(hours)) throw new HouseholdError(400, en('Pick how long the invite works.'));
    if (!input.hosted && !input.limits.models.length) throw new HouseholdError(400, en('Pick at least one model they may use.'));
    this.sweepInvites();
    if (this.#file.members.length + this.#file.invites.length >= MAX_MEMBERS) throw new HouseholdError(400, en('Up to {n} people besides you on one server.'));
    const code = newInviteCode();
    const now = this.#now();
    const rec: InviteRecord = { id: randomBytes(6).toString('hex'), hash: sha256(normalizeInviteCode(code)), name, createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + hours * 3600_000).toISOString(), ownerConfirmed18At: child ? '' : now.toISOString(), limits: child ? { ...input.limits, voice: false, pictures: false } : input.limits, ...(child ? { child, guardianConfirmedAt: now.toISOString() } : {}), ...(input.hosted ? { hosted: true as const } : {}) };
    this.#file.invites.push(rec);
    this.#save();
    const { hash: _h, ...invite } = rec;
    return { code, invite };
  }

  revokeInvite(id: string): boolean {
    const before = this.#file.invites.length;
    this.#file.invites = this.#file.invites.filter((i) => i.id !== id);
    if (this.#file.invites.length === before) return false;
    this.#save();
    return true;
  }

  #findInvite(code: string): InviteRecord | undefined {
    this.sweepInvites();
    const h = Buffer.from(sha256(normalizeInviteCode(code)));
    return this.#file.invites.find((i) => {
      const b = Buffer.from(i.hash);
      return b.length === h.length && timingSafeEqual(b, h);
    });
  }

  /** What the join page shows for a code (or undefined: wrong, used or expired). */
  checkInvite(code: string): { name: string; expiresAt: string; child?: boolean; hosted?: boolean } | undefined {
    const i = this.#findInvite(code);
    return i ? { name: i.name, expiresAt: i.expiresAt, ...(i.child ? { child: true } : {}), ...(i.hosted ? { hosted: true } : {}) } : undefined;
  }

  /**
   * Uses an invite (once): the member confirms 18+, a member record and an empty folder are made.
   * The caller creates the member's sign-in in that folder and builds the space.
   */
  redeem(code: string, confirm18: unknown): { member: MemberRecord; dir: string } {
    const inv = this.#findInvite(code);
    if (!inv) throw new HouseholdError(404, en('That invite is wrong, was already used, or has expired. Ask for a new one.'));
    // R8: a child's invite was vouched for by their parent; everyone else confirms 18+ themselves.
    if (!inv.child && confirm18 !== true) throw new HouseholdError(400, en('Confirm that you are 18 or older to join.'));
    let id = randomBytes(5).toString('hex');
    while (this.#file.members.some((m) => m.id === id)) id = randomBytes(5).toString('hex');
    const now = this.#now().toISOString();
    const member: MemberRecord = { id, name: inv.name, createdAt: now, status: 'active', ownerConfirmed18At: inv.ownerConfirmed18At, memberConfirmed18At: inv.child ? '' : now, limits: inv.limits, ...(inv.child ? { child: inv.child } : {}), ...(inv.hosted ? { hosted: true as const } : {}) };
    const dir = this.dirOf(id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.#file.invites = this.#file.invites.filter((i) => i !== inv);
    this.#file.members.push(member);
    this.#save();
    return { member: structuredClone(member), dir };
  }

  #mutate(id: string, fn: (m: MemberRecord) => void): MemberRecord {
    const m = this.#file.members.find((x) => x.id === id);
    if (!m) throw new HouseholdError(404, en('No such member.'));
    fn(m);
    this.#save();
    return structuredClone(m);
  }

  setLimits(id: string, limits: MemberLimits): MemberRecord {
    return this.#mutate(id, (m) => {
      m.limits = limits;
    });
  }

  /** R8: kid-safe member mode on (a checked profile) or off (null). Only the owner calls this. */
  setChild(id: string, child: unknown): MemberRecord {
    return this.#mutate(id, (m) => {
      if (child === null || child === false) delete m.child;
      else m.child = cleanChild(child, this.#now(), m.child);
    });
  }

  rename(id: string, name: unknown): MemberRecord {
    const n = String(name ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!n) throw new HouseholdError(400, en('Type their name (only you see it).'));
    return this.#mutate(id, (m) => {
      m.name = n;
    });
  }

  setStatus(id: string, status: 'active' | 'suspended'): MemberRecord {
    return this.#mutate(id, (m) => {
      if (m.status === 'leaving') throw new HouseholdError(409, en('This person is being removed.'));
      m.status = status;
    });
  }

  /** Removal step one: export-only access for LEAVING_DAYS, then deletion. */
  markLeaving(id: string): MemberRecord {
    return this.#mutate(id, (m) => {
      m.status = 'leaving';
      m.deleteAfter = new Date(this.#now().getTime() + LEAVING_DAYS * 86_400_000).toISOString();
    });
  }

  /** Members whose export window is over. */
  due(): MemberRecord[] {
    const now = this.#now().getTime();
    return this.everyone().filter((m) => m.status === 'leaving' && m.deleteAfter && Date.parse(m.deleteAfter) <= now);
  }

  /** Deletes a member's record and folder for good (the caller stopped their space first). */
  deleteMember(id: string): void {
    const dir = this.dirOf(id);
    if (!this.#file.members.some((m) => m.id === id)) throw new HouseholdError(404, en('No such member.'));
    // EC17: a legal hold on this person (or the whole server) keeps the space.
    assertDirNotHeld(dir);
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    this.#file.members = this.#file.members.filter((m) => m.id !== id);
    this.#save();
  }
}

/** The members' folders that exist and are listed (others are ignored). */
export function memberDirs(dataDir: string, h: HouseholdStore): { member: MemberRecord; dir: string }[] {
  const root = join(dataDir, MEMBERS_DIR);
  if (!existsSync(root)) return [];
  const names = new Set(readdirSync(root));
  return h.everyone().filter((m) => names.has(m.id)).map((m) => ({ member: m, dir: h.dirOf(m.id) }));
}

// ---------------------------------------------------------------------------------------------
// What a member sees of the owner's settings and keys
// ---------------------------------------------------------------------------------------------

/**
 * Settings only the owner has (server, accounts, bridges, tools, imports). A member's settings never
 * contain them, and a member's change never writes them.
 */
export const OWNER_SETTINGS: readonly (keyof Settings)[] = ['providers', 'prices', 'mcpServers', 'search', 'offsite', 'backup', 'discord', 'telegram', 'chats', 'home', 'githubWatch', 'helpers', 'teamLimits', 'jobBudget', 'turnBudgets', 'longRuns', 'sandboxGate', 'securityPass', 'threatModel', 'redteam', 'computerUse', 'evalSchedule', 'shellNetwork', 'isolation', 'egress', 'modelLists', 'modelAutoSwitch', 'safetyClassifier', 'claimJudge', 'toolPermissions', 'mcpPolicy', 'alexa', 'presence', 'libraryLimits', 'plugins', 'a2a', 'hooks', 'safetyCheck', 'lean', 'store', 'wakeServer', ...featureOwnerSettings()];

/**
 * A member's settings: their own file, with the owner's providers (for the server code that runs
 * their models; the routes show them filtered) and prices layered in, read-only. Model choices are
 * kept only when they are among the member's allowed models; otherwise the first allowed one.
 */
export class MemberSettings extends SettingsStore {
  readonly #owner: SettingsStore;
  readonly #limits: () => MemberLimits;
  readonly #child: () => ChildProfile | undefined;

  constructor(dir: string, owner: SettingsStore, limits: () => MemberLimits, child: () => ChildProfile | undefined = () => undefined) {
    super(dir);
    this.#owner = owner;
    this.#limits = limits;
    this.#child = child;
  }

  override get(): Settings {
    const own = super.get() as unknown as Record<string, unknown>;
    for (const k of OWNER_SETTINGS) delete own[k];
    const o = this.#owner.get();
    const allowed = this.#limits().models;
    const ok = (p?: { providerId: string; model: string }) => Boolean(p && allowed.some((a) => a.providerId === p.providerId && a.model === p.model));
    const out = { ...own, providers: o.providers, ...(o.prices ? { prices: o.prices } : {}), ...(o.libraryLimits ? { libraryLimits: o.libraryLimits } : {}), ...(o.wakeServer ? { wakeServer: o.wakeServer } : {}), toolPermissions: {}, otherApps: { ...((own.otherApps as Settings['otherApps']) ?? {}), tools: false, changes: false } } as Settings;
    const first = allowed[0];
    if (!ok(out.defaultProviderId && out.defaultModel ? { providerId: out.defaultProviderId, model: out.defaultModel } : undefined)) {
      out.defaultProviderId = first?.providerId;
      out.defaultModel = first?.model;
    }
    if (out.companionModel && !ok(out.companionModel)) delete out.companionModel;
    if (out.routes) for (const [k, r] of Object.entries(out.routes)) if (!ok(r ?? undefined)) delete (out.routes as Record<string, unknown>)[k];
    if (out.defaultFallbacks) out.defaultFallbacks = out.defaultFallbacks.filter(ok);
    // R8: a child never has adult mode or other apps' tools, whatever their file says.
    return this.#child() ? (childSettings(out as unknown as Record<string, unknown>) as unknown as Settings) : out;
  }

  override update(patch: Partial<Settings>): Settings {
    const mine: Record<string, unknown> = { ...patch };
    for (const k of OWNER_SETTINGS) delete mine[k];
    if (Object.keys(mine).length) super.update(mine as Partial<Settings>);
    return this.get();
  }
}

/**
 * The owner's vault as a member's companions see it: read-only, and only the keys their allowed
 * models need, plus the voice and picture keys while those are switched on for them.
 */
export function memberVault(vault: Vault, limits: () => MemberLimits): Vault {
  const allowedKey = (name: string): boolean => {
    const l = limits();
    if (name.startsWith('provider:')) {
      const id = name.slice('provider:'.length);
      return l.models.some((m) => m.providerId === id) || l.voice || l.pictures;
    }
    if (name.startsWith('voice:')) return l.voice;
    if (name === 'images:xai') return l.pictures;
    return false;
  };
  const refuse = () => {
    throw new HouseholdError(403, en('Only the owner of this server can change keys.'));
  };
  return new Proxy(vault, {
    get(target, prop) {
      if (prop === 'get') return (name: string) => (allowedKey(name) ? target.get(name) : undefined);
      if (prop === 'has') return (name: string) => allowedKey(name) && target.has(name);
      if (prop === 'values') return () => [];
      if (prop === 'set' || prop === 'delete' || prop === 'seal' || prop === 'unseal') return refuse;
      const v = Reflect.get(target, prop, target) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
}

// ---------------------------------------------------------------------------------------------
// The member's policy: models and limits, checked before every model call
// ---------------------------------------------------------------------------------------------

/** Midnight (server time) today, as an ISO string. */
export function dayStart(now: Date): string {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

export class MemberPolicy {
  readonly id: string;
  readonly #household: HouseholdStore;
  readonly #apps: () => AppContext[];
  readonly #now: () => Date;

  constructor(household: HouseholdStore, id: string, apps: () => AppContext[], now: () => Date = () => new Date()) {
    this.#household = household;
    this.id = id;
    this.#apps = apps;
    this.#now = now;
  }

  record(): MemberRecord | undefined {
    return this.#household.get(this.id);
  }

  limits(): MemberLimits {
    return this.record()?.limits ?? { models: [], messagesPerDay: 0, costPerDay: 0, voice: false, pictures: false };
  }

  /** R8: the kid-safe profile while this member is a child (else undefined). */
  child(): ChildProfile | undefined {
    return this.record()?.child;
  }

  /** Throws when this model isn't one the owner allowed for this member. */
  checkModel(providerId: string, model: string): void {
    // W2.3: a hosted friend uses their own models (their own providers and keys).
    if (this.record()?.hosted) return;
    if (!this.limits().models.some((m) => m.providerId === providerId && m.model === model)) throw new Error(`The owner of this server hasn't made ${model} available to you. Pick one of your models in Settings → Models & usage.`);
  }

  /** Their own messages today and the estimated cost today (all their companions). */
  today(): { messages: number; usd: number } {
    const since = dayStart(this.#now());
    let messages = 0;
    let usd = 0;
    const seen = new Set<unknown>();
    for (const app of this.#apps()) {
      if (seen.has(app.store.db)) continue;
      seen.add(app.store.db);
      // C25 (T191): someone else's line in a household group chat is not one of theirs (it never counts to their limit).
      messages += Number((app.store.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE role = 'user' AND created_at >= ? AND (meta IS NULL OR json_extract(meta, '$.guest') IS NULL)").get(since) as { n: number }).n);
      usd += app.usage?.summary(since).total.usd ?? 0;
    }
    return { messages, usd: Math.round(usd * 1e4) / 1e4 };
  }

  /** Throws when the member is paused or over a daily limit (before any model call). */
  checkBudget(): void {
    const r = this.record();
    if (!r || r.status !== 'active') throw new Error('Your account on this server is paused. Ask the owner.');
    // R8: bedtime and a child's daily time stop every model call (chat, bridges, background work).
    if (r.child) {
      const why = kidPause(r.id, r.child, this.#now());
      if (why) throw new Error(why);
    }
    const l = r.limits;
    if (!l.messagesPerDay && !l.costPerDay) return;
    const t = this.today();
    if (l.messagesPerDay && t.messages > l.messagesPerDay) throw new Error(`You've reached today's limit of ${l.messagesPerDay} messages on this server. It starts again at midnight.`);
    if (l.costPerDay && t.usd >= l.costPerDay) throw new Error(`You've reached today's spending limit on this server ($${l.costPerDay}). It starts again at midnight.`);
  }
}

/** The owner's view of one member's usage: messages a day and estimated cost by model (no content). */
export function memberUsage(apps: AppContext[], now: Date, days = 7): { days: { day: string; messages: number }[]; byModel: { model: string; provider: string; usd: number; tokens: number; calls: number }[]; usd: number; tokens: number } {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (days - 1));
  const counts = new Map<string, number>();
  const models = new Map<string, { model: string; provider: string; usd: number; tokens: number; calls: number }>();
  let usd = 0;
  let tokens = 0;
  const seen = new Set<unknown>();
  for (const app of apps) {
    if (seen.has(app.store.db)) continue;
    seen.add(app.store.db);
    const rows = app.store.db.prepare("SELECT created_at FROM messages WHERE role = 'user' AND created_at >= ?").all(start.toISOString()) as { created_at: string }[];
    for (const r of rows) {
      const d = new Date(r.created_at);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const s = app.usage?.summary(start.toISOString());
    if (!s) continue;
    usd += s.total.usd;
    tokens += s.total.tokens;
    for (const m of s.byModel) {
      const k = `${m.providerId}\u0000${m.model}`;
      const cur = models.get(k) ?? { model: m.model, provider: m.providerLabel, usd: 0, tokens: 0, calls: 0 };
      cur.usd += m.usd;
      cur.tokens += m.tokens;
      cur.calls += m.calls;
      models.set(k, cur);
    }
  }
  const out: { day: string; messages: number }[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    out.push({ day: key, messages: counts.get(key) ?? 0 });
  }
  return { days: out, byModel: [...models.values()].map((m) => ({ ...m, usd: Math.round(m.usd * 1e4) / 1e4 })).sort((a, b) => b.usd - a.usd || b.tokens - a.tokens), usd: Math.round(usd * 1e4) / 1e4, tokens };
}

// ---------------------------------------------------------------------------------------------
// Routes a member's space answers (everything else: 403 ownerOnly)
// ---------------------------------------------------------------------------------------------

/** Route families (first part after /api/) a member may use in their own space. */
export const MEMBER_ROUTES: ReadonlySet<string> = new Set([
  'session', 'logout', 'disclosure', 'household',
  // their own sign-in, devices and apps
  'security', 'passkey', 'two-step', 'owner-token', 'devices', 'device', 'pair',
  // T70: their own recovery codes and "This wasn't me" (email and chat recovery are the owner's)
  'recovery',
  // their own Sara apps' versions and Update it (src/routes/app-updates.ts; a member's app list is their own)
  'app-updates',
  // R5: car mode's spoken "approve" for their own cards (src/routes/phone-calls.ts)
  'car',
  // U4.24: Talk with Sara's spoken yes/no for their own cards (same route file)
  'talk',
  // R2: their own guided setup, sample space and starter pack (src/routes/get-started.ts)
  'get-started',
  // U5.32: their own What's new after an update (members' subset; src/routes/whats-new.ts)
  'whats-new',
  // V5.1: their own action timeline and Revert (src/routes/timeline.ts; a member's own sara.db)
  'timeline',
  // W1.3: their own continue-on-another-device spots (src/routes/continue-here.ts; a member's own data folder)
  'continue-here',
  // talking
  // R4: their own iPhone Shortcuts tokens (src/routes/shortcuts.ts; the iCloud links are the owner's)
  'shortcuts',
  // U4.25: their own browser extension (src/routes/extension.ts; its token is their own device)
  'ext', 'extension',
  'conversations', 'live', 'events', 'approvals', 'uploads', 'video', 'calls', 'voice', 'wake', 'tags', 'find', 'reports',
  // EC11: share links of their own chats (the share routes refuse when the owner turned it off)
  'shares',
  // Phase 123: Undo on a tidy divider in their own chats
  'compactions',
  // Phase 128 (PL2b): the / menu's list (read-only; GET /api/chat-menu filters it for a member)
  'chat-menu',
  // Phase 78: the run view of their own turns (their space's own database)
  'runs',
  // her
  'persona', 'look', 'sara', 'character', 'gallery', 'companions', 'groups', 'adult', 'photos',
  // 2026-11-28: her romantic and sexual exclusivity, for their own companion (src/routes/exclusivity.ts)
  'exclusivity',
  // memory and life
  'memories', 'memory', 'memory-tidy', 'working-style', 'scrapbook', 'moments', 'story', 'together',
  // T76: their own work and sleep hours (src/routes/my-day.ts)
  'my-day',
  // Phase 101 (ST6): their own people cards (each person's space, per companion; nothing shared)
  'people', 'person-facts',
  // E5: their own saved decisions (I chose this, Save as document; src/routes/decisions.ts)
  'decisions',
  // Phase 103 (ST8): their own agenda (her plans in their space, per companion; the owner can't read it)
  'agenda',
  // planner and days
  'projects', 'tasks', 'notes', 'reminders', 'mentions', 'planner', 'places', 'today', 'briefing', 'review', 'leave-by', 'checklist', 'setup',
  // Phase 121: their own routines (briefing, review, reminders and leave-by in their own space; the rest answers 403)
  'routines',
  // N2: their own automations (src/routes/automations.ts; email/webhook triggers stay the owner's)
  'automations',
  // R3: their own errands (src/routes/errands.ts)
  'errands',
  // S3: their own long-running goals (src/routes/long-goals.ts)
  'goal-plans',
  // U4.23: their own study sets (src/routes/study.ts)
  'study',
  // S6: their own trips (src/routes/travel.ts)
  'trips',
  // U4.20: their own Money place (src/routes/money.ts)
  'money',
  // U4.22: their own health log (src/routes/health-log.ts)
  'health-log',
  // S7: their own templates, tracked changes and signing PDFs (src/routes/doc-studio.ts)
  'doc-studio',
  // R6: their own booking page and accounting export files (src/routes/booking.ts)
  'booking',
  'accounting',
  // N4: their own My details (src/routes/my-details.ts; their space's own store)
  'my-details',
  // S11: their own writing style and voice card (src/routes/writing.ts; their space's own store)
  'writing',
  // N6: their own What Sara knows (src/routes/facts.ts; their space's own store)
  'facts',
  // N3: their own inbox helper (suggestions from their own mailboxes; src/routes/inbox.ts)
  'inbox',
  // V1.2: their own Waiting on you list (src/routes/waiting.ts; their space's own stores)
  'waiting',
  // N7: their own timer and work tiles (src/routes/work.ts; their space's own store.db)
  'work',
  // U4.29: their own Business place (src/routes/bizpack.ts; their space's own store.db)
  'bizpack',
  // Phase 99 (ST4): their own boards, and shared boards they are a member of (src/routes/board.ts)
  'boards', 'columns',
  // library
  'library',
  // C25 (T191): bringing their own chat history (ChatGPT/Claude exports, other companion apps) into their own space only;
  // restoring a whole data file and looking for coding sessions on this computer stay the owner's (memberRouteCheck, src/routes/library.ts).
  'history-import', 'import',
  // Phase 96: their own skills (trusting a workspace's project skills and server folders stay the owner's)
  'skills',
  // their settings and data
  'settings', 'providers', 'usage', 'export', 'push', 'phone', 'safety', 'other-apps',
  // Phase 72: their own Alexa links (codes and unlinking in their space; the skill id stays the owner's)
  'alexa',
  // Phase 87: computer use on their OWN computers. The routes answer 403 ownerOnly unless the owner
  // switched on "Let household members use computer use" (src/routes/hands.ts checks it each time).
  'hands', 'computer',
  // Phase 113: Report a problem and My reports (their own tickets in their own space; the check-in settings answer ownerOnly)
  'hub',
  // EC5: what the owner's policy pins (read-only: Settings shows "Set by your admin")
  'policy',
  // R8: Family (chores, allowance, grocery lists; src/routes/family.ts checks who is a parent)
  'family',
  // M1: their own mailboxes (Outlook, IMAP) in their own vault; the Microsoft app stays the owner's
  // (src/routes/connections.ts answers its setup 403 ownerOnly), and the admin can pin it off.
  'mail',
  // D3: a feature's own families (src/features/<name>.ts memberRoutes).
  ...featureMemberRoutes(),
]);

/** Families a member may write to only partly: GET-only for members. */
const MEMBER_READ_ONLY: ReadonlySet<string> = new Set(['providers', 'setup', 'safety', 'usage', 'policy']);
/** Phase 83: the run routes that branch, compare or change something (owner-only inside the member family `runs`). */
export const BRANCH_ACTIONS: ReadonlySet<string> = new Set(['branch', 'diff', 'use', 'apply', 'discard', 'stop']);
/** W2.3: families a hosted friend may also change (their own models, keys and spend limit). */
const HOSTED_OWN_ROUTES: ReadonlySet<string> = new Set(['providers', 'usage', 'spend']);
/** W2.3: household-shared things and the owner's computers/skill links stay away from hosted friends. */
const HOSTED_REFUSED: ReadonlySet<string> = new Set(['family', 'boards', 'columns', 'hands', 'computer', 'alexa']);
/** While being removed: only what's needed to take their data and leave. */
const LEAVING_ROUTES: ReadonlySet<string> = new Set(['session', 'logout', 'household', 'export']);

/**
 * Whether a member's request may go on. Returns an error message (and ownerOnly) or undefined.
 * `parts` are the path parts after /api/.
 */
export function memberRouteCheck(rec: MemberRecord | undefined, method: string, parts: string[]): { status: number; message: string; ownerOnly?: boolean } | undefined {
  const [a, b] = parts;
  if (!rec) return { status: 401, message: en('Sign in first.') };
  if (rec.status === 'suspended' && a !== 'session' && a !== 'logout') return { status: 403, message: en('Your account on this server is paused. Ask the owner.') };
  if (rec.status === 'leaving' && !LEAVING_ROUTES.has(a)) return { status: 403, message: en('Your account is being removed: download your data in Settings → Your account.') };
  // W2.3: a hosted friend's own models and spend limit; nothing shared with a household, nothing of the server's.
  if (rec.hosted) {
    if (HOSTED_REFUSED.has(a)) return { status: 403, message: en('Only the owner of this server can use this.'), ownerOnly: true };
    if (HOSTED_OWN_ROUTES.has(a)) return undefined;
  }
  if (!MEMBER_ROUTES.has(a)) return { status: 403, message: en('Only the owner of this server can use this.'), ownerOnly: true };
  if (MEMBER_READ_ONLY.has(a) && method !== 'GET') return { status: 403, message: en('Only the owner of this server can use this.'), ownerOnly: true };
  // Household admin is the owner's; a member only has their own account (me…).
  if (a === 'household' && b !== 'me') return { status: 403, message: en('Only the owner of this server can use this.'), ownerOnly: true };
  // Phase 83: time-travel (branch, compare, use, apply, discard, stop) is the owner's; a member's run view stays read-only.
  if (a === 'runs' && ((parts[2] && BRANCH_ACTIONS.has(parts[2])) || parts[4] === 'branch')) return { status: 403, message: en('Only the owner of this server can use this.'), ownerOnly: true };
  // C25: a whole data file (POST /api/import) is the owner's restore; a member's imports are their chat history only.
  if (a === 'import' && !b && method !== 'GET') return { status: 403, message: en('Only the owner of this server can use this.'), ownerOnly: true };
  // Phase 96: trusting project skills is the owner's (members have no workspaces of their own).
  if (a === 'skills' && b === 'trust-project') return { status: 403, message: en('Only the owner of this server can use this.'), ownerOnly: true };
  // R8: kid-safe member mode (src/family.ts): what a child may not reach, bedtime and the daily limit.
  if (rec.child) {
    // C25: a child doesn't import chat histories (a parent sets their space up).
    if (a === 'history-import' || a === 'import') return { status: 403, message: en('A parent turned this off for you.') };
    const k = childRouteCheck(rec.id, rec.child, method, parts);
    if (k) return k;
  }
  const l = rec.limits;
  if (!l.voice && (a === 'live' || a === 'calls' || (a === 'voice' && method !== 'GET') || a === 'video' || (a === 'wake' && (method !== 'GET' || b !== undefined)))) return { status: 403, message: en('Voice is switched off for you on this server. Ask the owner.') };
  if (!l.pictures && ((a === 'look' && method !== 'GET') || a === 'photos')) return { status: 403, message: en('Pictures from her are switched off for you on this server. Ask the owner.') };
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Sign-in registries shared by every space (before anyone is known)
// ---------------------------------------------------------------------------------------------

const PAIR_MS = 10 * 60_000;
/** Pairing codes: one per space at a time; the front router finds the space by the code. */
export class PairRegistry {
  readonly #codes = new Map<string, { space: string; expires: number }>();
  #hash(code: string): string {
    return createHash('sha256').update(String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');
  }
  issue(space: string, code: string, now = Date.now()): number {
    for (const [k, v] of this.#codes) if (v.space === space || v.expires < now) this.#codes.delete(k);
    const expires = now + PAIR_MS;
    this.#codes.set(this.#hash(code), { space, expires });
    return expires;
  }
  /** Which space a code was made in (without using it). */
  spaceOf(code: string, now = Date.now()): string | undefined {
    const v = this.#codes.get(this.#hash(code));
    return v && v.expires > now ? v.space : undefined;
  }
  /** Uses the code, only in the space it was made in. */
  take(space: string, code: string, now = Date.now()): boolean {
    const h = this.#hash(code);
    const v = this.#codes.get(h);
    if (!v || v.space !== space || v.expires < now) return false;
    this.#codes.delete(h);
    return true;
  }
  clear(space: string): void {
    for (const [k, v] of this.#codes) if (v.space === space) this.#codes.delete(k);
  }
}

/**
 * Reads a small JSON body so the front router can see who it is for, then gives the same bytes to
 * the server that answers (its JSON reader iterates the request).
 */
export async function peekJson(req: IncomingMessage, max = 64 * 1024): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > max) break;
    chunks.push(chunk);
  }
  const buf = Buffer.concat(chunks);
  (req as unknown as { [Symbol.asyncIterator]: () => AsyncGenerator<Buffer> })[Symbol.asyncIterator] = async function* () {
    if (buf.length) yield buf;
  };
  try {
    const v = JSON.parse(buf.toString('utf8')) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** One cookie's value from a request (a garbled cookie is ignored). */
export function cookieValue(req: IncomingMessage, name: string): string | undefined {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0 || part.slice(0, i).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** The member id inside a member token (`sara_m.<id>.<secret>`), if it is one. */
export function memberOfToken(token: unknown): string | undefined {
  const s = String(token ?? '');
  if (!s.startsWith(MEMBER_TOKEN_PREFIX)) return undefined;
  const id = s.slice(MEMBER_TOKEN_PREFIX.length).split('.')[0];
  return MEMBER_ID_RE.test(id) ? id : undefined;
}
