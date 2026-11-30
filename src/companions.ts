// Phase 31: more than one companion on one server. Each companion is a complete Sara of her own:
// her own folder (data/companions/<id>/) with her database (conversations, memories, feelings,
// days, scrapbook), character, look and voice. The server's own things are shared: the owner's
// sign-in and devices, keys and subscriptions, tools, backups and notifications. T62: her models,
// thinking and tool rules follow the main companion's until she is given her own (INHERIT_KEYS).
// The planner is her own unless the owner chooses one shared planner. The safety layer applies to every one.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from './chat.ts';
import type { Persona } from './persona.ts';
import { SettingsStore, type Settings } from './settings.ts';
import { ToolRegistry } from './tools/registry.ts';
import type { Permission, Tool } from './tools/types.ts';
import type { ProviderConfig } from './providers/types.ts';
import { featureCompanionKeys, featureDefaults, featureInheritKeys } from './features/index.ts';

export const COMPANIONS_DIR = 'companions';
export const MAIN_ID = 'main';

/**
 * Settings that belong to each companion; everything else is the server's and shared. The AI
 * notice is per companion (each is a different AI character), and so is adult mode (with its own
 * 18+ confirmation). T62: so are the companion side (on/off), her work profile and the synced app
 * look; a companion with no value of her own has the default (companion side on, no work profile).
 */
// D3: a feature's own keys are declared in its src/features/<name>.ts (companionKeys) and added here.
const BASE_COMPANION_KEYS = ['persona', 'voice', 'adultMode', 'memory', 'proactive', 'calls', 'briefing', 'weeklyReview', 'leaveBy', 'disclosureAcceptedAt', 'photos', 'wardrobe', 'faceLock', 'companionModel', 'story', 'moments', 'presence', 'skillLearning', 'plugins', 'agenda', 'usePath', 'companion', 'workProfile', 'appearance', 'exclusivity', 'aliveAuto', 'discord', 'telegram', 'chats', 'ownProviders', 'home', 'phoneCalls'] as const satisfies readonly (keyof Settings)[];
export const COMPANION_KEYS: readonly (keyof Settings)[] = [...BASE_COMPANION_KEYS, ...featureCompanionKeys()];
type CompanionKey = keyof Settings;
const isCompanionKey = (k: string): k is CompanionKey => (COMPANION_KEYS as readonly string[]).includes(k);

/**
 * T62: settings a companion follows from the main companion until she is given her own (models,
 * thinking, look-first, the edit checks and the tool rules). A non-main companion with no value of
 * her own reads the server's (the main companion's); a change made while she is open is hers alone.
 * Clearing hers (`clearOwn`) makes her follow the main companion again.
 */
// D3: a feature's keys (T53 lookFirst…) are declared in its src/features/<name>.ts (inheritKeys) and added here.
const BASE_INHERIT_KEYS = ['routes', 'defaultModel', 'defaultProviderId', 'defaultFallbacks', 'autoJobs', 'fallbackAfterSec', 'modelAutoSwitch', 'thinking', 'precise', 'toolPermissions', 'mcpPolicy'] as const satisfies readonly (keyof Settings)[];
export const INHERIT_KEYS: readonly (keyof Settings)[] = [...BASE_INHERIT_KEYS, ...featureInheritKeys()];
export type InheritKey = keyof Settings;
export const isInheritKey = (k: string): k is InheritKey => (INHERIT_KEYS as readonly string[]).includes(k);

/** The same value, whatever the order of an object's keys (arrays keep their order). */
const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => [k, canon((v as Record<string, unknown>)[k])])) : v);
const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
/** What a missing value means (as the settings pages show it), so saving the page unchanged is no choice. */
const INHERIT_DEFAULTS: Partial<Record<InheritKey, unknown>> = { routes: {}, defaultFallbacks: [], autoJobs: [], fallbackAfterSec: 60, modelAutoSwitch: true, thinking: 'balanced', toolPermissions: {}, mcpPolicy: {}, ...featureDefaults() };

/** A companion's settings: her own keys from her folder, the rest from the server's settings. */
export class CompanionSettings extends SettingsStore {
  readonly #base: SettingsStore;
  /** T88: her own keys she follows the person's on while he shares them with her ('home': his Home Assistant). */
  sharedFrom?: (key: string) => boolean;

  constructor(dir: string, base: SettingsStore) {
    super(dir);
    this.#base = base;
  }

  override get(): Settings {
    const own = super.get() as unknown as Record<string, unknown>;
    const out = this.#base.get() as unknown as Record<string, unknown>;
    for (const k of COMPANION_KEYS) {
      if (own[k] !== undefined) out[k] = own[k];
      else if (!this.sharedFrom?.(k)) delete out[k];
    }
    for (const k of INHERIT_KEYS) if (own[k] !== undefined) out[k] = own[k];
    // T88: her own providers (moved in with her) are listed for her only, after the server's.
    const mineP = (own.ownProviders as ProviderConfig[] | undefined) ?? [];
    if (mineP.length) {
      const ids = new Set(mineP.map((p) => p.id));
      out.providers = [...((out.providers as ProviderConfig[] | undefined) ?? []).filter((p) => !ids.has(p.id)), ...mineP];
    }
    return out as unknown as Settings;
  }

  /** T88: these providers are hers (a move-in into this companion): never added to the server's list. */
  claimProviders(list: readonly ProviderConfig[]): void {
    if (!list.length) return;
    const cur = (super.get().ownProviders ?? []).filter((p) => !list.some((x) => x.id === p.id));
    super.update({ ownProviders: [...cur, ...list] });
  }

  override update(patch: Partial<Settings>): Settings {
    const mine: Record<string, unknown> = {};
    const shared: Record<string, unknown> = {};
    const own = super.get() as unknown as Record<string, unknown>;
    const base = this.#base.get() as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'providers' && Array.isArray(v)) {
        // T88: a page saves the whole list: her own entries stay hers, the rest is the server's.
        const ownIds = new Set(((own.ownProviders as ProviderConfig[] | undefined) ?? []).map((p) => p.id));
        const list = v as ProviderConfig[];
        if (ownIds.size) mine.ownProviders = list.filter((p) => ownIds.has(p.id));
        const theirs = list.filter((p) => !ownIds.has(p.id));
        if (!sameValue(theirs, base.providers ?? [])) shared.providers = theirs;
        continue;
      }
      if (isInheritKey(k)) {
        // A page saves every field it shows: a value equal to the one she follows is not a choice of her own.
        if (own[k] === undefined && sameValue(v ?? INHERIT_DEFAULTS[k], base[k] ?? INHERIT_DEFAULTS[k])) continue;
        mine[k] = v;
      } else (isCompanionKey(k) ? mine : shared)[k] = v;
    }
    if (Object.keys(mine).length) super.update(mine as Partial<Settings>);
    if (Object.keys(shared).length) this.#base.update(shared as Partial<Settings>);
    return this.get();
  }

  /** T62: the inheriting settings she has her own value for. */
  ownKeys(): InheritKey[] {
    const own = super.get() as unknown as Record<string, unknown>;
    return INHERIT_KEYS.filter((k) => own[k] !== undefined);
  }

  /** T62: forgets her own values for these keys, so she follows the main companion's again. */
  clearOwn(keys: readonly string[]): InheritKey[] {
    const have = this.ownKeys();
    const drop = keys.filter((k): k is InheritKey => isInheritKey(k) && have.includes(k));
    if (drop.length) super.update(Object.fromEntries(drop.map((k) => [k, undefined])) as Partial<Settings>);
    return drop;
  }
}

/** T62: her own inheriting settings, when these are a non-main companion's settings. */
export const ownKeysOf = (s: SettingsStore): InheritKey[] => (s instanceof CompanionSettings ? s.ownKeys() : []);

/** A tool registry that also offers the main companion's add-on (MCP) tools, which run once. */
export class LinkedToolRegistry extends ToolRegistry {
  readonly #base: ToolRegistry;
  constructor(base: ToolRegistry) {
    super();
    this.#base = base;
  }
  #linked(): Tool[] {
    return this.#base.list().filter((t) => t.spec.name.startsWith('mcp_'));
  }
  override get(name: string): Tool | undefined {
    return super.get(name) ?? (name.startsWith('mcp_') ? this.#base.get(name) : undefined);
  }
  override list(): Tool[] {
    return [...super.list(), ...this.#linked().filter((t) => !super.get(t.spec.name))];
  }
  override get unsandboxed(): boolean {
    return this.#base.unsandboxed;
  }
  override set unsandboxed(v: boolean) {
    this.#base.unsandboxed = v;
  }
  override permission(name: string, overrides: Record<string, Permission> | undefined): Permission {
    return overrides?.[name] ?? this.policyFor?.(name) ?? this.defaultFor(this.get(name));
  }
  override enabled(overrides: Record<string, Permission> | undefined): Tool[] {
    return this.list().filter((t) => (t.isAvailable?.() ?? true) && this.permission(t.spec.name, overrides) !== 'never');
  }
}

export interface CompanionRecord {
  id: string;
  createdAt: string;
}

/** The extra companions' folders (the main companion is the data folder itself). */
export function companionDirs(dataDir: string): { id: string; dir: string; createdAt: string }[] {
  const root = join(dataDir, COMPANIONS_DIR);
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((n) => /^[a-z0-9-]{4,40}$/.test(n) && existsSync(join(root, n, 'companion.json')))
    .map((n) => {
      const rec = JSON.parse(readFileSync(join(root, n, 'companion.json'), 'utf8')) as CompanionRecord;
      return { id: n, dir: join(root, n), createdAt: rec.createdAt };
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Makes a new companion's folder. Her character starts from `persona` (a fresh character from
 * the default sheet with her name, or a copy of another companion's) and she has no look yet.
 */
export function createCompanionDir(dataDir: string, persona: Record<string, unknown>, now = new Date()): { id: string; dir: string } {
  const id = randomUUID().slice(0, 8);
  const dir = join(dataDir, COMPANIONS_DIR, id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'persona.json'), `${JSON.stringify(persona, null, 2)}\n`, { mode: 0o600 });
  writeFileSync(join(dir, 'companion.json'), `${JSON.stringify({ id, createdAt: now.toISOString() } satisfies CompanionRecord, null, 2)}\n`, { mode: 0o600 });
  return { id, dir };
}

/**
 * The character sheet for a new companion. Fresh: a short neutral sheet with the default's
 * personality and boundaries and no appearance yet (the owner shapes her in Settings →
 * Character and Look). A copy: the other companion's sheet with the new name.
 */
export function newCompanionPersona(base: Persona, name: string, pronouns: string, fresh: boolean): Record<string, unknown> {
  const swap = (s: string) => s.replace(new RegExp(`\\b${base.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), name);
  const p = pronouns === 'he' ? { obj: 'him', pos: 'his' } : pronouns === 'they' ? { obj: 'them', pos: 'their' } : { obj: 'her', pos: 'her' };
  if (fresh) {
    return {
      name,
      pronouns,
      age: base.age,
      summary: `${name} is the owner's companion and right hand: warm, sharp and playful, equally at home helping with work and talking about life. The owner is still getting to know ${p.obj}, and ${name} is finding ${p.pos} own way of being.`,
      background: [],
      personality: base.personality.map(swap),
      speech: base.speech.map(swap),
      boundaries: base.boundaries.map(swap),
    };
  }
  return {
    ...base,
    name,
    pronouns,
    summary: swap(base.summary),
    background: base.background.map(swap),
    personality: base.personality.map(swap),
    speech: base.speech.map(swap),
    boundaries: base.boundaries.map(swap),
  };
}

/** Puts a companion's folder aside (kept, recoverable by hand, left out of the list). */
export function retireCompanionDir(dataDir: string, id: string, now = new Date()): string {
  const from = join(dataDir, COMPANIONS_DIR, id);
  const to = join(dataDir, COMPANIONS_DIR, `.removed-${id}-${now.toISOString().replace(/[:.]/g, '-')}`);
  renameSync(from, to);
  return to;
}

/** One running companion. */
export interface Companion {
  id: string;
  app: AppContext;
  /** The request and upgrade handlers (an http.Server that never listens itself). */
  server: import('node:http').Server;
  start(): void;
  stop(): Promise<void>;
}

/** All running companions; the main one is always there. */
export class CompanionManager {
  readonly #list: Companion[] = [];
  readonly dataDir: string;
  /** Builds and starts a companion from her folder (set by main.ts). */
  build?: (id: string, dir: string) => Companion;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
  }

  add(c: Companion): void {
    this.#list.push(c);
  }

  all(): Companion[] {
    return [...this.#list];
  }

  get main(): Companion {
    return this.#list[0];
  }

  get(id: string | undefined): Companion | undefined {
    return this.#list.find((c) => c.id === id);
  }

  /** The companion a conversation belongs to. */
  byConversation(id: string): Companion | undefined {
    return this.#list.find((c) => c.app.store.getConversation(id));
  }

  /** The companion whose call is ringing (or just rang) with this id. */
  byRing(id: string): Companion | undefined {
    return this.#list.find((c) => c.app.calls?.current?.id === id);
  }

  /** The list for the app: name, face and whether she has her own look. */
  view(current: string): { id: string; name: string; current: boolean; main: boolean; ownLook: boolean; companionOff?: true }[] {
    // T125: a companion with companion mode off shows the orb in the lists, not her picture.
    return this.#list.map((c) => ({ id: c.id, name: c.app.persona.name, current: c.id === current, main: c.id === MAIN_ID, ownLook: c.id === MAIN_ID || Boolean(c.app.look?.custom), ...(c.app.settings.get().companion?.on === false ? { companionOff: true as const } : {}) }));
  }

  async remove(id: string): Promise<void> {
    if (id === MAIN_ID) throw new Error('The first companion can’t be removed.');
    const i = this.#list.findIndex((c) => c.id === id);
    if (i < 0) throw new Error('No such companion.');
    const [c] = this.#list.splice(i, 1);
    await c.stop();
    c.app.store.close();
    retireCompanionDir(this.dataDir, id);
  }
}

/** T88: providers a move-in brought into a non-main companion are hers (the main companion's go to the server, as before). */
export function claimProviders(s: SettingsStore, list: readonly ProviderConfig[]): void {
  if (s instanceof CompanionSettings) s.claimProviders(list);
}
