// Phase 98 (ST3, docs/design/STAPLES.md §6.2): the plugin manifest, `sara-plugin.json`.
// Install refuses a manifest with an unknown key or permission, a hook outside the list, a setting
// without a ? tip, a network entry that is an IP literal, a private name or a bare "*", bad semver,
// or a `sara` range this server doesn't satisfy. Everything here is pure (no files, no network), so
// the review card, the update diff and the tests share one reader.
import { isIP } from 'node:net';
import { en, enf } from '../i18n.ts';

export const MANIFEST_FILE = 'sara-plugin.json';

/** H_EXEC: the programs and sources a plugin job may use (src/plugins/exec-job.ts runs them). */
export type JobProgram = 'node' | 'npm';
export type JobSource = 'data' | 'workspace';
export const JOB_PROGRAMS: readonly JobProgram[] = ['node', 'npm'];
export const JOB_SOURCES: readonly JobSource[] = ['data', 'workspace'];
/** `permissions.run` of a manifest. */
export interface RunPermission {
  programs: JobProgram[];
  sources: JobSource[];
  network: boolean;
}
export const MANIFEST_VERSION = 1;

/** The hook points a plugin may ask for (§6.4). */
export const HOOKS = ['turn.before', 'tool.before', 'tool.after', 'reply.after', 'schedule', 'event:planner', 'event:job', 'event:webhook', 'event:board'] as const;
export type HookName = (typeof HOOKS)[number];
export const TURN_HOOKS = ['turn.before', 'tool.before', 'tool.after', 'reply.after'] as const;
export type TurnHookName = (typeof TURN_HOOKS)[number];

export const SETTING_TYPES = ['text', 'number', 'switch', 'choice', 'secret'] as const;
export type SettingType = (typeof SETTING_TYPES)[number];
export const PLUGIN_LANGS = ['es', 'fr', 'de', 'pt-BR', 'it'] as const;

export interface PluginSetting {
  key: string;
  type: SettingType;
  label: string;
  tip: string;
  default?: string | number | boolean;
  choices?: string[];
  min?: number;
  max?: number;
  /** Phase 122: folded under *Advanced* in the settings window (any plugin may use it). */
  advanced?: boolean;
}
export interface PluginSchedule {
  id: string;
  /** "15m", "6h", "1d" (at least 15 minutes). */
  every: string;
  /** "HH:MM" local time (day schedules). */
  at?: string;
}
export interface PluginPermissions {
  hooks: HookName[];
  tools: string[];
  callTools: string[];
  network: string[];
  files: { read: ('plugin-data' | 'workspace')[]; write: 'plugin-data'[] };
  settings: boolean;
  cards: boolean;
  bridges: string[];
  /** Phase 115 (BR1 §4.9): pictures and files both ways in its chats (opt-in; v1 plugins stay text only). */
  bridgeFiles: boolean;
  /** EC1: her requests for his OK go to its chats as Allow/Deny buttons (only the linked owner can answer). */
  bridgeApprovals: boolean;
  model: { callsPerDay: number; tokensPerDay: number };
  memory: 'none' | 'shared-notes';
  /** Phase 117 (BRIDGES3 P1): sockets Sara opens and relays for it (src/plugins/net.ts); up to 4. */
  connect: ConnectEndpoint[];
  /**
   * Phase 122 (WHATSAPP §3.1 W1): `'bridge'` = it may own one bridge hook per companion; Sara
   * checks the signature and hands it the raw body (`bridge.webhook`). It never sees the hook's secret.
   */
  webhooks: 'none' | 'bridge';
  /**
   * Phase 122 part 3 (BRIDGES4 §3.1 B1): the kinds its bridge hook may be (`"bridge"` alone = `['meta']`;
   * `{"bridge": ["url"], "doorbell": true}` for a platform that can't sign: BlueBubbles; EC7
   * `["botframework"]`: Teams, Sara checks the Bot Framework JWT; G14 `["google"]`: Google Chat, Sara
   * checks Google's JWT for the project number).
   */
  webhookKinds: ('meta' | 'url' | 'botframework' | 'google')[];
  /** B2: an unsigned (`url`) bridge hook only wakes the plugin with the event and ids, never the body. */
  doorbell: boolean;
  /**
   * H_EXEC (docs/ops/H_EXEC_DESIGN.md): jobs Sara runs for it in a disposable copy, each one
   * approved by the owner (`job.run`). Null = none.
   */
  run: RunPermission | null;
}

/**
 * Phase 117 (P1): one endpoint of `permissions.connect`. The host always comes from one of its own
 * text settings (`setting:<key>`), typed by the owner: the plugin can't pick another at run time.
 * `where: 'local'` = this computer (or, with its `onOtherMachine` switch on, the home network);
 * `'public'` = public addresses only. `tls: 'none'` only for local endpoints. `ports: 'setting'`
 * (local only) takes the port from the same setting (`127.0.0.1:7583`).
 */
export interface ConnectEndpoint {
  id: string;
  /** `setting:<key>` (the owner's address), or EC1 (B5) `domain:<name>` (that public domain and its subdomains). */
  host: string;
  ports: number[] | 'setting';
  where: 'local' | 'public';
  /** Phase 122 part 2 (BRIDGES4 B4): `optional` (local only) = plain unless the plugin asks for TLS at open. */
  tls: 'none' | 'required' | 'optional';
}
/** The switch a local endpoint reads to allow the home network (RFC 1918, a Docker network). */
export const OTHER_MACHINE_SETTING = 'onOtherMachine';
/** The ports on which Sara does STARTTLS itself before handing the socket over (IMAP, SMTP submission). */
export const STARTTLS_PORTS: Readonly<Record<number, 'imap' | 'smtp'>> = { 143: 'imap', 587: 'smtp' };
export interface PluginManifest {
  manifest: 1;
  id: string;
  name: string;
  version: string;
  description: string;
  author?: string;
  license?: string;
  homepage?: string;
  sara?: string;
  main: string;
  permissions: PluginPermissions;
  schedules: PluginSchedule[];
  settings: PluginSetting[];
  i18n: Record<string, Record<string, string>>;
  /** C8: what a call of one of its tools costs, US dollars (null = it costs money, amount unknown). */
  costs?: Record<string, number | null>;
}

export class ManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ManifestError';
  }
}

const TOP_KEYS = new Set(['manifest', 'id', 'name', 'version', 'description', 'author', 'license', 'homepage', 'sara', 'main', 'permissions', 'schedules', 'settings', 'i18n', 'costs', '$schema']);
const PERMISSION_KEYS = new Set(['hooks', 'tools', 'callTools', 'network', 'files', 'settings', 'cards', 'bridges', 'bridgeFiles', 'bridgeApprovals', 'model', 'memory', 'connect', 'webhooks', 'webhookKinds', 'doorbell', 'run']);

function parseRun(v: unknown): RunPermission | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) throw new ManifestError('permissions.run must be { programs, sources, network }.');
  const r = v as Record<string, unknown>;
  for (const k of Object.keys(r)) if (!['programs', 'sources', 'network'].includes(k)) throw new ManifestError(enf('Unknown permission "run.{k}".', { k }));
  const programs = [...new Set(list(r.programs, 'run.programs', JOB_PROGRAMS.length).map(String))];
  for (const p of programs) if (!(JOB_PROGRAMS as readonly string[]).includes(p)) throw new ManifestError(enf('run.programs may be {JOB_PROGRAMS} (not "{p}").', { JOB_PROGRAMS: JOB_PROGRAMS.join(' or '), p: p.slice(0, 30) }));
  if (!programs.length) throw new ManifestError(en('permissions.run needs at least one program.'));
  const sources = [...new Set(list(r.sources ?? ['data'], 'run.sources', JOB_SOURCES.length).map(String))];
  for (const s of sources) if (!(JOB_SOURCES as readonly string[]).includes(s)) throw new ManifestError(enf('run.sources may be data or workspace (not "{s}").', { s: s.slice(0, 30) }));
  if (!sources.length) throw new ManifestError(en('permissions.run needs at least one source.'));
  if (r.network !== undefined && typeof r.network !== 'boolean') throw new ManifestError(en('run.network must be true or false.'));
  return { programs: programs.sort() as JobProgram[], sources: sources.sort() as JobSource[], network: r.network === true };
}
export const ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const TOOL_RE = /^[a-z][a-z0-9_]{0,39}$/;
const BRIDGE_RE = /^[a-z][a-z0-9-]{0,23}$/;
const SETTING_KEY_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/;
const HOST_LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
/** Names that only mean something on a home network (never allowed as plugin hosts). */
const PRIVATE_NAMES = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|home\.arpa|in-addr\.arpa|ip6\.arpa|test|invalid|onion)$/i;

const str = (v: unknown, what: string, max: number, min = 1): string => {
  if (typeof v !== 'string') throw new ManifestError(enf('{what} must be text.', { what }));
  const s = v.trim();
  if (s.length < min) throw new ManifestError(enf('{what} is missing.', { what }));
  if (s.length > max) throw new ManifestError(enf('{what} is longer than {max} characters.', { what, max }));
  return s;
};
const list = (v: unknown, what: string, max: number): unknown[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new ManifestError(enf('{what} must be a list.', { what }));
  if (v.length > max) throw new ManifestError(enf('{what} has more than {max} entries.', { what, max }));
  return v;
};

// ---------------------------------------------------------------------------------------------
// semver and ranges (enough for ">=2.31.0", "^2.31.0", "~2.31.1", "2.31.0", ">=2.31 <3", "a || b")
// ---------------------------------------------------------------------------------------------

export function parseSemver(v: string): [number, number, number, string] | undefined {
  const m = SEMVER_RE.exec(String(v ?? '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ?? ''] : undefined;
}

export function compareSemver(a: string, b: string): number {
  const x = parseSemver(a);
  const y = parseSemver(b);
  if (!x || !y) throw new ManifestError(enf('Not a version: {value}', { value: !x ? a : b }));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] as number) - (y[i] as number);
  // A pre-release sorts before its release.
  if (x[3] === y[3]) return 0;
  if (!x[3]) return 1;
  if (!y[3]) return -1;
  return x[3] < y[3] ? -1 : 1;
}

/** Whether `version` satisfies `range`. Throws ManifestError on a range it can't read. */
export function satisfies(version: string, range: string): boolean {
  const r = String(range ?? '').trim();
  if (!r || r === '*') return true;
  if (r.length > 100) throw new ManifestError(en('The sara range is too long.'));
  return r.split('||').some((alt) => {
    const parts = alt.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) throw new ManifestError(enf('The sara range "{r}" can\'t be read.', { r }));
    return parts.every((p) => {
      const m = /^(>=|<=|>|<|=|\^|~)?v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(-[0-9A-Za-z.-]+)?$/.exec(p);
      if (!m) throw new ManifestError(enf('The sara range "{r}" can\'t be read.', { r }));
      const [, op = '=', maj, min, pat, pre = ''] = m;
      const base = `${maj}.${min ?? 0}.${pat ?? 0}${pre}`;
      const c = compareSemver(version, base);
      if (op === '>=') return c >= 0;
      if (op === '>') return c > 0;
      if (op === '<=') return c <= 0;
      if (op === '<') return c < 0;
      if (op === '^') return c >= 0 && parseSemver(version)![0] === Number(maj) && (Number(maj) > 0 || parseSemver(version)![1] === Number(min ?? 0));
      if (op === '~') return c >= 0 && parseSemver(version)![0] === Number(maj) && parseSemver(version)![1] === Number(min ?? 0);
      // "=" or bare: a partial version matches every patch ("2.31" = 2.31.x).
      if (pat === undefined) return parseSemver(version)![0] === Number(maj) && (min === undefined || parseSemver(version)![1] === Number(min));
      return c === 0;
    });
  });
}

/**
 * Checks Sara's own version against an add-on's or store item's `sara` range. Sara 3.0 changed the
 * look and Noetrel 4.0 added features; neither changed the add-on interface, so a range capped at
 * a major version boundary from 3 up to the running major ("<3.0.0", how 2.x add-ons were written,
 * or "<4") also accepts the running version. Floors and any other cap are kept as written.
 */
export function saraSatisfies(version: string, range: string): boolean {
  if (satisfies(version, range)) return true;
  const major = parseSemver(version)?.[0];
  if (major === undefined || major < 3) return false;
  const widened = String(range ?? '').replace(/<\s*v?(\d+)(?:\.0(?:\.0)?)?(?=\s|\||$)/g, (m, n: string) => (Number(n) >= 3 && Number(n) <= major ? `<${major + 1}.0.0` : m));
  return widened !== range && satisfies(version, widened);
}

// ---------------------------------------------------------------------------------------------
// hosts
// ---------------------------------------------------------------------------------------------

/** A network entry: an exact public host name, or "*.example.com" (one level). Returns it lower-cased. */
export function checkHost(raw: unknown): string {
  const h = str(raw, 'A network entry', 253).toLowerCase().replace(/\.$/, '');
  if (h === '*' || h.includes('**')) throw new ManifestError(en('A network entry can\'t be "*": list each host.'));
  if (/[:/@?#\s]/.test(h)) throw new ManifestError(enf('The network entry "{h}" must be a host name only (no scheme, port or path).', { h }));
  const bare = h.startsWith('*.') ? h.slice(2) : h;
  if (bare.includes('*')) throw new ManifestError(enf('The network entry "{h}" may only start with "*." (one level).', { h }));
  if (isIP(bare) || /^\d+(\.\d+){0,3}$/.test(bare) || /^0x[0-9a-f]+$/i.test(bare) || bare.startsWith('[')) throw new ManifestError(enf('The network entry "{h}" is an IP address; plugins may only name public hosts.', { h }));
  const labels = bare.split('.');
  if (labels.length < 2 || !labels.every((l) => HOST_LABEL.test(l)) || /^\d+$/.test(labels.at(-1)!)) throw new ManifestError(enf('"{h}" isn\'t a host name.', { h }));
  if (PRIVATE_NAMES.test(bare)) throw new ManifestError(enf('The network entry "{h}" is a private or local name.', { h }));
  if (h.startsWith('*.') && labels.length < 2) throw new ManifestError(enf('"{h}" is too wide.', { h }));
  return h;
}

/** Whether a host name is covered by the manifest's network list (exact, or "*.x" one level). */
export function hostAllowed(host: string, allowed: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return allowed.some((a) => (a.startsWith('*.') ? h.endsWith(a.slice(1)) && h.slice(0, -(a.length - 1)).split('.').length === 1 && h.length > a.length - 1 : h === a));
}

// ---------------------------------------------------------------------------------------------
// the manifest
// ---------------------------------------------------------------------------------------------

const EVERY_RE = /^(\d{1,4})(m|h|d)$/;
/** Minutes in a schedule's "every". */
export function everyMinutes(every: string): number {
  const m = EVERY_RE.exec(every);
  if (!m) return 0;
  return Number(m[1]) * (m[2] === 'm' ? 1 : m[2] === 'h' ? 60 : 1440);
}

function parsePermissions(v: unknown): PluginPermissions {
  if (v === undefined) v = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ManifestError(en('permissions must be an object.'));
  const p = v as Record<string, unknown>;
  for (const k of Object.keys(p)) if (!PERMISSION_KEYS.has(k)) throw new ManifestError(enf('Unknown permission "{k}".', { k }));
  const hooks = [...new Set(list(p.hooks, 'permissions.hooks', HOOKS.length).map((h) => {
    if (!(HOOKS as readonly string[]).includes(String(h))) throw new ManifestError(enf('Unknown hook "{h}". Hooks: {HOOKS}.', { h: String(h), HOOKS: HOOKS.join(', ') }));
    return h as HookName;
  }))];
  const tools = [...new Set(list(p.tools, 'permissions.tools', 20).map((t) => {
    if (typeof t !== 'string' || !TOOL_RE.test(t)) throw new ManifestError(enf('The tool name "{t}" must be lower-case letters, digits and _ (up to 40).', { t: String(t) }));
    return t;
  }))];
  const callTools = [...new Set(list(p.callTools, 'permissions.callTools', 20).map((t) => {
    if (typeof t !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(t)) throw new ManifestError(enf('"{t}" in callTools isn\'t a tool name.', { t: String(t) }));
    return t;
  }))];
  const network = [...new Set(list(p.network, 'permissions.network', 20).map(checkHost))];
  let files: PluginPermissions['files'] = { read: ['plugin-data'], write: ['plugin-data'] };
  if (p.files !== undefined) {
    if (p.files === 'none') files = { read: [], write: [] };
    else if (!p.files || typeof p.files !== 'object' || Array.isArray(p.files)) throw new ManifestError('permissions.files must be { read, write }.');
    else {
      const f = p.files as Record<string, unknown>;
      for (const k of Object.keys(f)) if (k !== 'read' && k !== 'write') throw new ManifestError(enf('Unknown permission "files.{k}".', { k }));
      const read = list(f.read, 'files.read', 2).map(String).filter((x) => x !== 'none');
      const write = list(f.write, 'files.write', 1).map(String).filter((x) => x !== 'none');
      for (const r of read) if (r !== 'plugin-data' && r !== 'workspace') throw new ManifestError(enf('files.read may be plugin-data, workspace or none (not "{r}").', { r }));
      for (const w of write) if (w !== 'plugin-data') throw new ManifestError(enf('files.write may only be plugin-data or none (not "{w}"); the workspace is read only.', { w }));
      files = { read: [...new Set(read)] as PluginPermissions['files']['read'], write: [...new Set(write)] as PluginPermissions['files']['write'] };
    }
  }
  const bool = (k: string) => {
    if (p[k] === undefined) return false;
    if (typeof p[k] !== 'boolean') throw new ManifestError(enf('permissions.{k} must be true or false.', { k }));
    return p[k] as boolean;
  };
  const bridges = [...new Set(list(p.bridges, 'permissions.bridges', 4).map((b) => {
    if (typeof b !== 'string' || !BRIDGE_RE.test(b)) throw new ManifestError(enf('The bridge name "{b}" must be lower-case letters, digits and hyphens.', { b: String(b) }));
    return b;
  }))];
  let model = { callsPerDay: 0, tokensPerDay: 0 };
  if (p.model !== undefined) {
    if (!p.model || typeof p.model !== 'object') throw new ManifestError('permissions.model must be { callsPerDay, tokensPerDay }.');
    const m = p.model as Record<string, unknown>;
    for (const k of Object.keys(m)) if (k !== 'callsPerDay' && k !== 'tokensPerDay') throw new ManifestError(enf('Unknown permission "model.{k}".', { k }));
    const n = (x: unknown, max: number, what: string) => {
      const v2 = Number(x ?? 0);
      if (!Number.isInteger(v2) || v2 < 0 || v2 > max) throw new ManifestError(enf('model.{what} must be a whole number from 0 to {max}.', { what, max }));
      return v2;
    };
    model = { callsPerDay: n(m.callsPerDay, 1000, 'callsPerDay'), tokensPerDay: n(m.tokensPerDay, 2_000_000, 'tokensPerDay') };
  }
  const memory = p.memory === undefined ? 'none' : p.memory;
  if (memory !== 'none' && memory !== 'shared-notes') throw new ManifestError(en('permissions.memory may be none or shared-notes.'));
  const bridgeFiles = bool('bridgeFiles');
  if (bridgeFiles && !bridges.length) throw new ManifestError(en('permissions.bridgeFiles needs a bridge in permissions.bridges.'));
  const bridgeApprovals = bool('bridgeApprovals');
  if (bridgeApprovals && !bridges.length) throw new ManifestError(en('permissions.bridgeApprovals needs a bridge in permissions.bridges.'));
  const connect = parseConnect(p.connect);
  // Phase 122 part 3 (B1): `{"bridge": ["url"], "doorbell": true}` names the kinds; an unsigned `url`
  // hook needs `doorbell` (the plugin is woken with ids only and fetches each message itself).
  let webhookKinds: ('meta' | 'url' | 'botframework' | 'google')[] = [];
  const KIND = (k: unknown) => k === 'meta' || k === 'url' || k === 'botframework' || k === 'google';
  let doorbell = false;
  let webhooks: unknown = p.webhooks === undefined || p.webhooks === 'none' ? 'none' : p.webhooks;
  if (webhooks && typeof webhooks === 'object' && !Array.isArray(webhooks)) {
    const w = webhooks as { bridge?: unknown; doorbell?: unknown };
    const kinds = Array.isArray(w.bridge) ? w.bridge : [];
    if (!kinds.length || kinds.some((k) => !KIND(k)) || Object.keys(w).some((k) => k !== 'bridge' && k !== 'doorbell')) throw new ManifestError(en('permissions.webhooks.bridge must list "meta", "url", "botframework" or "google".'));
    webhookKinds = [...new Set(kinds as ('meta' | 'url' | 'botframework' | 'google')[])];
    doorbell = w.doorbell === true;
    if (webhookKinds.includes('url') && !doorbell) throw new ManifestError(en('permissions.webhooks: an unsigned "url" bridge hook needs "doorbell": true.'));
    webhooks = 'bridge';
  } else if (webhooks === 'bridge') {
    // The parsed form read back (`webhooks: "bridge"` with its `webhookKinds` and `doorbell`) means the same.
    const back = Array.isArray(p.webhookKinds) ? (p.webhookKinds as unknown[]) : [];
    webhookKinds = back.length && back.every(KIND) ? [...new Set(back as ('meta' | 'url' | 'botframework' | 'google')[])] : ['meta'];
    doorbell = p.doorbell === true;
    if (webhookKinds.includes('url') && !doorbell) throw new ManifestError(en('permissions.webhooks: an unsigned "url" bridge hook needs "doorbell": true.'));
  }
  if (webhooks !== 'none' && webhooks !== 'bridge') throw new ManifestError(en('permissions.webhooks may be none or bridge.'));
  if (webhooks === 'bridge' && !bridges.length) throw new ManifestError(en('permissions.webhooks "bridge" needs a bridge in permissions.bridges.'));
  return { hooks, tools, callTools, network, files, settings: bool('settings'), cards: bool('cards'), bridges, bridgeFiles, bridgeApprovals, model, memory, connect, webhooks: webhooks as 'none' | 'bridge', webhookKinds, doorbell, run: parseRun(p.run) };
}

function parseConnect(v: unknown): ConnectEndpoint[] {
  const out: ConnectEndpoint[] = [];
  for (const raw of list(v, 'permissions.connect', 4)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ManifestError(en('Each connect entry must be an object.'));
    const e = raw as Record<string, unknown>;
    for (const k of Object.keys(e)) if (!['id', 'host', 'ports', 'where', 'tls'].includes(k)) throw new ManifestError(enf('Unknown field "connect.{k}".', { k }));
    const id = String(e.id ?? '');
    if (!/^[a-z][a-z0-9-]{0,23}$/.test(id)) throw new ManifestError(enf('The connect id "{id}" must be lower-case letters, digits and hyphens.', { id: id.slice(0, 30) }));
    if (out.some((x) => x.id === id)) throw new ManifestError(enf('The connect id "{id}" is listed twice.', { id }));
    const host = String(e.host ?? '');
    // EC1 (B5): `domain:<name>` = that public domain and its subdomains (the plugin names one at open).
    const domain = /^domain:((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})$/.test(host);
    if (!domain && !/^setting:[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(host)) throw new ManifestError(enf('connect "{id}": host must be "setting:<key>" (the owner types the address in its settings; a plugin can\'t name one itself) or "domain:<name>" (one public domain and its subdomains).', { id }));
    const where = e.where;
    if (where !== 'local' && where !== 'public') throw new ManifestError(enf('connect "{id}": where must be "local" or "public".', { id }));
    if (domain && where !== 'public') throw new ManifestError(enf('connect "{id}": a domain endpoint is always public (where: "public").', { id }));
    const tls = e.tls;
    if (tls !== 'none' && tls !== 'required' && tls !== 'optional') throw new ManifestError(enf('connect "{id}": tls must be "none", "required" or "optional".', { id }));
    if ((tls === 'none' || tls === 'optional') && where !== 'local') throw new ManifestError(enf('connect "{id}": an unencrypted connection is only allowed to a program on this computer (where: "local").', { id }));
    let ports: number[] | 'setting';
    if (e.ports === 'setting') {
      if (where !== 'local') throw new ManifestError(enf('connect "{id}": public endpoints must list their ports.', { id }));
      ports = 'setting';
    } else {
      const ps = list(e.ports, `connect "${id}" ports`, 6);
      if (!ps.length) throw new ManifestError(enf('connect "{id}" lists no ports.', { id }));
      ports = [...new Set(ps.map((x) => {
        if (!Number.isInteger(x) || (x as number) < 1 || (x as number) > 65535) throw new ManifestError(enf('connect "{id}": {x} isn\'t a port.', { id, x: String(x) }));
        return x as number;
      }))];
    }
    out.push({ id, host, ports, where, tls });
  }
  return out;
}

function parseSettings(v: unknown, allowed: boolean): PluginSetting[] {
  const out: PluginSetting[] = [];
  const seen = new Set<string>();
  for (const raw of list(v, 'settings', 20)) {
    if (!raw || typeof raw !== 'object') throw new ManifestError(en('Each setting must be an object.'));
    const s = raw as Record<string, unknown>;
    const key = String(s.key ?? '');
    if (!SETTING_KEY_RE.test(key)) throw new ManifestError(enf('The setting key "{key}" must be letters and digits (up to 32).', { key }));
    if (seen.has(key)) throw new ManifestError(enf('The setting "{key}" is listed twice.', { key }));
    seen.add(key);
    if (!(SETTING_TYPES as readonly string[]).includes(String(s.type))) throw new ManifestError(enf('The setting "{key}" has an unknown type "{type}" ({SETTING_TYPES}).', { key, type: String(s.type), SETTING_TYPES: SETTING_TYPES.join(', ') }));
    const type = s.type as SettingType;
    const label = str(s.label, `The label of setting "${key}"`, 60);
    if (typeof s.tip !== 'string' || s.tip.trim().length < 10) throw new ManifestError(enf('The setting "{key}" has no tip: every setting needs a ? tip that says what it does.', { key }));
    const tip = str(s.tip, `The tip of setting "${key}"`, 260);
    const one: PluginSetting = { key, type, label, tip };
    if (s.advanced !== undefined) {
      if (typeof s.advanced !== 'boolean') throw new ManifestError(enf('The setting "{key}" has advanced that isn\'t true or false.', { key }));
      if (s.advanced) one.advanced = true;
    }
    if (type === 'choice') {
      const choices = list(s.choices, `The choices of "${key}"`, 20).map((c) => str(c, `A choice of "${key}"`, 60));
      if (!choices.length) throw new ManifestError(enf('The choice setting "{key}" lists no choices.', { key }));
      one.choices = choices;
    }
    if (type === 'number') {
      if (s.min !== undefined) one.min = Number(s.min);
      if (s.max !== undefined) one.max = Number(s.max);
      if ((one.min !== undefined && !Number.isFinite(one.min)) || (one.max !== undefined && !Number.isFinite(one.max))) throw new ManifestError(enf('The number setting "{key}" has a bad min or max.', { key }));
    }
    if (s.default !== undefined) {
      if (type === 'secret') throw new ManifestError(enf('The secret setting "{key}" can\'t have a default.', { key }));
      const d = s.default;
      if (type === 'switch' ? typeof d !== 'boolean' : type === 'number' ? typeof d !== 'number' : typeof d !== 'string') throw new ManifestError(enf('The default of "{key}" doesn\'t fit its type.', { key }));
      if (type === 'choice' && !one.choices!.includes(d as string)) throw new ManifestError(enf('The default of "{key}" isn\'t one of its choices.', { key }));
      if (typeof d === 'string' && d.length > 500) throw new ManifestError(enf('The default of "{key}" is too long.', { key }));
      one.default = d as string | number | boolean;
    }
    out.push(one);
  }
  if (out.length && !allowed) throw new ManifestError(en('It declares settings, so permissions.settings must be true.'));
  return out;
}

function parseSchedules(v: unknown, hooks: readonly string[]): PluginSchedule[] {
  const out: PluginSchedule[] = [];
  for (const raw of list(v, 'schedules', 5)) {
    const s = (raw ?? {}) as Record<string, unknown>;
    const id = String(s.id ?? '');
    if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(id)) throw new ManifestError(enf('The schedule id "{id}" must be lower-case letters, digits and hyphens.', { id }));
    const every = String(s.every ?? '');
    const mins = everyMinutes(every);
    if (!mins) throw new ManifestError(enf('The schedule "{id}" needs every: like "15m", "6h" or "1d".', { id }));
    if (mins < 15) throw new ManifestError(enf('The schedule "{id}" runs more often than every 15 minutes.', { id }));
    const at = s.at === undefined ? undefined : String(s.at);
    if (at !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) throw new ManifestError(enf('The schedule "{id}" has a bad time "{at}" (HH:MM).', { id, at }));
    if (out.some((x) => x.id === id)) throw new ManifestError(enf('The schedule "{id}" is listed twice.', { id }));
    out.push({ id, every, ...(at ? { at } : {}) });
  }
  if (out.length && !hooks.includes('schedule')) throw new ManifestError(en('It has schedules, so permissions.hooks must include "schedule".'));
  return out;
}

function parseI18n(v: unknown): Record<string, Record<string, string>> {
  if (v === undefined) return {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ManifestError(en('i18n must be an object of languages.'));
  const out: Record<string, Record<string, string>> = {};
  for (const [lang, map] of Object.entries(v as Record<string, unknown>)) {
    if (!(PLUGIN_LANGS as readonly string[]).includes(lang)) throw new ManifestError(enf('i18n: unknown language "{lang}" ({PLUGIN_LANGS}).', { lang, PLUGIN_LANGS: PLUGIN_LANGS.join(', ') }));
    if (!map || typeof map !== 'object') throw new ManifestError(enf('i18n.{lang} must be an object.', { lang }));
    const m: Record<string, string> = {};
    for (const [k, t] of Object.entries(map as Record<string, unknown>).slice(0, 200)) {
      if (typeof t !== 'string' || k.length > 300 || t.length > 300) throw new ManifestError(enf('i18n.{lang} has an entry that is too long or not text.', { lang }));
      m[k] = t;
    }
    out[lang] = m;
  }
  return out;
}

/**
 * Reads and checks a manifest. `saraVersion` is this server's version (the `sara` range must
 * match); `files` (when given) are the package's paths (the main file must be one of them).
 */
export function parseManifest(raw: unknown, opts: { saraVersion: string; files?: readonly string[] }): PluginManifest {
  let v = raw;
  if (typeof raw === 'string' || Buffer.isBuffer(raw)) {
    try {
      v = JSON.parse(String(raw));
    } catch (err) {
      throw new ManifestError(enf("{MANIFEST_FILE} isn't valid JSON ({value}).", { MANIFEST_FILE, value: (err as Error).message.slice(0, 120) }));
    }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ManifestError(enf('{MANIFEST_FILE} must be a JSON object.', { MANIFEST_FILE }));
  const m = v as Record<string, unknown>;
  for (const k of Object.keys(m)) if (!TOP_KEYS.has(k)) throw new ManifestError(enf('Unknown field "{k}" in {MANIFEST_FILE}.', { k, MANIFEST_FILE }));
  if (m.manifest !== MANIFEST_VERSION) throw new ManifestError(enf('"manifest" must be {MANIFEST_VERSION}.', { MANIFEST_VERSION }));
  const id = String(m.id ?? '');
  if (!ID_RE.test(id)) throw new ManifestError(enf('The id "{id}" must be lower-case letters, digits and hyphens (up to 48).', { id: id.slice(0, 60) }));
  const name = str(m.name, 'The name', 60);
  const version = String(m.version ?? '');
  if (!parseSemver(version)) throw new ManifestError(enf('The version "{version}" isn\'t a semantic version like 1.2.0.', { version: version.slice(0, 40) }));
  const description = str(m.description, 'The description', 300);
  const opt = (k: string, max: number) => (m[k] === undefined ? undefined : str(m[k], k, max));
  const author = opt('author', 100);
  const license = opt('license', 60);
  const homepage = opt('homepage', 300);
  if (homepage && !/^https:\/\/[^\s]+$/.test(homepage)) throw new ManifestError(en('The homepage must be an https:// address.'));
  const sara = opt('sara', 100);
  if (sara && !saraSatisfies(opts.saraVersion, sara)) throw new ManifestError(enf('It needs {brand} {sara}; this server runs {saraVersion}.', { sara, saraVersion: opts.saraVersion }));
  const main = str(m.main, 'main', 120).replace(/\\/g, '/');
  if (!/\.(mjs|js)$/.test(main) || main.startsWith('/') || main.split('/').some((s) => s === '..' || s === '') || /^[A-Za-z]:/.test(main)) throw new ManifestError(en('main must be a .mjs or .js file inside the plugin folder.'));
  if (opts.files && !opts.files.includes(main)) throw new ManifestError(enf('main says {main}, but there is no such file in the plugin.', { main }));
  const permissions = parsePermissions(m.permissions);
  const settings = parseSettings(m.settings, permissions.settings);
  const schedules = parseSchedules(m.schedules, permissions.hooks);
  for (const c of permissions.connect) {
    if (c.host.startsWith('domain:')) continue;
    const key = c.host.slice('setting:'.length);
    const s = settings.find((x) => x.key === key);
    if (!s || s.type !== 'text') throw new ManifestError(enf('connect "{id}": its host setting "{key}" must be one of its text settings.', { id: c.id, key }));
    if (c.where === 'local') {
      const other = settings.find((x) => x.key === OTHER_MACHINE_SETTING);
      if (other && (other.type !== 'switch' || other.default === true)) throw new ManifestError(enf('The setting "{OTHER_MACHINE_SETTING}" must be a switch that starts off.', { OTHER_MACHINE_SETTING }));
    }
  }
  const i18n = parseI18n(m.i18n);
  const costs = parseCosts(m.costs, permissions.tools);
  return { ...(costs ? { costs } : {}), manifest: 1, id, name, version, description, ...(author ? { author } : {}), ...(license ? { license } : {}), ...(homepage ? { homepage } : {}), ...(sara ? { sara } : {}), main, permissions, schedules, settings, i18n };
}

/** C8: `costs` maps its own tools (permissions.tools) to dollars per call, or null for "costs money, unknown". */
function parseCosts(v: unknown, tools: string[]): Record<string, number | null> | undefined {
  if (v === undefined) return undefined;
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ManifestError(en('costs must map tool names to dollars per call (or null when unknown).'));
  const out: Record<string, number | null> = {};
  for (const [k, c] of Object.entries(v as Record<string, unknown>)) {
    if (!tools.includes(k)) throw new ManifestError(enf('costs names "{k}", which isn\'t one of its tools.', { k: k.slice(0, 40) }));
    if (c !== null && (typeof c !== 'number' || !Number.isFinite(c) || c < 0 || c > 1000)) throw new ManifestError(enf('costs.{k} must be dollars per call (0 to 1000) or null.', { k }));
    out[k] = c as number | null;
  }
  return Object.keys(out).length ? out : undefined;
}

/** The namespaced name a plugin tool is registered under: weather-alerts + check → weather_alerts__check. */
export const pluginToolName = (pluginId: string, tool: string): string => `${pluginId.replace(/-/g, '_')}__${tool}`;

// ---------------------------------------------------------------------------------------------
// the review: every permission in plain words, riskiest first (§6.3), and what an update adds
// ---------------------------------------------------------------------------------------------

/** One line of the review card: an English template (the web translates it) and its values. */
export interface PermissionLine {
  /** Stable id for diffs ("network:api.weather.example", "hook:turn.before", …). */
  id: string;
  key: string;
  params?: Record<string, string | number>;
  risk: 'high' | 'medium' | 'low';
}

const HOOK_WORDS: Record<string, string> = {
  'turn.before': "Sees what you write before each reply (it can add a note for her, it can't change her rules)",
  'tool.before': 'Sees each step before it runs (it can stop it or make it ask you, never let it through)',
  'tool.after': "Sees each step's result (it can add a card under it)",
  'reply.after': "Sees each reply after it's sent (it can add a card or a note of its own)",
  'event:planner': 'Is told when your to-dos, reminders or notes change (what changed, not what they say)',
  'event:job': 'Is told when a background job starts or ends',
  'event:webhook': 'Gets the webhooks you send to it',
  'event:board': 'Is told when a card on a board moves',
};

function scheduleWords(s: PluginSchedule): PermissionLine {
  const mins = everyMinutes(s.every);
  if (mins % 1440 === 0 && s.at) return { id: `schedule:${s.id}`, key: mins === 1440 ? 'Runs every day at {at}' : 'Runs every {n} days at {at}', params: { at: s.at, n: mins / 1440 }, risk: 'medium' };
  if (mins % 60 === 0) return { id: `schedule:${s.id}`, key: mins === 60 ? 'Runs every hour' : 'Runs every {n} hours', params: { n: mins / 60 }, risk: 'medium' };
  return { id: `schedule:${s.id}`, key: 'Runs every {n} minutes', params: { n: mins }, risk: 'medium' };
}

/** Every permission of a manifest as plain-words lines, riskiest first. */
export function permissionLines(m: PluginManifest, toolLabel: (name: string) => string = (n) => n): PermissionLine[] {
  const p = m.permissions;
  const out: PermissionLine[] = [];
  for (const h of p.network) out.push({ id: `network:${h}`, key: 'Can reach {host}', params: { host: h }, risk: 'high' });
  for (const c of p.connect) out.push(connectLine(m, c));
  for (const t of p.callTools) out.push({ id: `call:${t}`, key: 'Can ask her to use {tool} (asks you first)', params: { tool: toolLabel(t) }, risk: 'high' });
  for (const id of runIds(p.run)) {
    const [, programs, source] = id.split(':');
    if (source === 'network') out.push({ id, key: 'Its jobs may use the network (you approve each job)', risk: 'high' });
    else out.push({ id, key: source === 'workspace' ? 'Can run {programs} in a disposable copy of your main workspace (asks you first, every time)' : 'Can run {programs} in a disposable copy of its own files (asks you first, every time)', params: { programs: programs.split(',').join(', ') }, risk: 'high' });
  }
  if (p.model.callsPerDay > 0) out.push({ id: 'model', key: 'Can use her model up to {n} times a day (billed to you)', params: { n: p.model.callsPerDay, tokens: p.model.tokensPerDay }, risk: 'high' });
  if (p.files.read.includes('workspace')) out.push({ id: 'files:workspace', key: 'Can read your main workspace (read only)', risk: 'high' });
  if (p.memory === 'shared-notes') out.push({ id: 'memory', key: 'Can read the notes about you that other apps may see (read only)', risk: 'high' });
  for (const b of p.bridges) out.push({ id: `bridge:${b}`, key: 'Carries chats with her for {bridge}', params: { bridge: b }, risk: 'high' });
  if (p.bridgeFiles) out.push({ id: 'bridgeFiles', key: 'Can send and receive pictures and files in its chats', risk: 'high' });
  if (p.bridgeApprovals) out.push({ id: 'bridgeApprovals', key: 'Shows her requests for your OK in its chats, with Allow and Deny (only you can answer)', risk: 'high' });
  if (p.webhooks === 'bridge' && p.doorbell) out.push({ id: 'webhooks:doorbell', key: 'Is woken by its app on your network; checks every message with that app before reading it', risk: 'high' });
  else if (p.webhooks === 'bridge' && p.webhookKinds.includes('google')) out.push({ id: 'webhooks:google', key: 'Receives messages from Google Chat at a public web address Sara gives it (Sara checks Google’s signature first)', risk: 'high' });
  else if (p.webhooks === 'bridge' && p.webhookKinds.includes('botframework')) out.push({ id: 'webhooks:botframework', key: 'Receives messages from Microsoft Teams at a public web address Sara gives it (Sara checks Microsoft’s signature first)', risk: 'high' });
  else if (p.webhooks === 'bridge') out.push({ id: 'webhooks:bridge', key: 'Receives messages from Meta at a public web address Sara gives it', risk: 'high' });
  for (const h of p.hooks) if (HOOK_WORDS[h]) out.push({ id: `hook:${h}`, key: HOOK_WORDS[h], risk: h === 'turn.before' || h === 'reply.after' || h === 'tool.after' ? 'medium' : 'low' });
  for (const s of m.schedules) out.push(scheduleWords(s));
  for (const t of p.tools) out.push({ id: `tool:${t}`, key: 'Adds a tool: {tool} (asks you first)', params: { tool: t }, risk: 'low' });
  if (p.cards) out.push({ id: 'cards', key: 'Can show cards (text, a picture and buttons, never its own code)', risk: 'low' });
  if (m.settings.length) out.push({ id: `settings:${m.settings.map((s) => s.key).join(',')}`, key: 'Has its own settings: {names}', params: { names: m.settings.map((s) => s.label).join(', ') }, risk: 'low' });
  if (p.files.write.includes('plugin-data')) out.push({ id: 'files:data', key: 'Keeps its own files in its own folder', risk: 'low' });
  const order = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => order[a.risk] - order[b.risk]);
}

/** Phase 117: a connect endpoint's stable id (`connect:<id>:<where>:<ports>:<tls>`); a new port or endpoint is an addition. */
export const connectId = (c: ConnectEndpoint): string => `connect:${c.id}:${c.where}:${c.ports === 'setting' ? 'setting' : c.ports.join(',')}:${c.tls}${c.host.startsWith('domain:') ? `:${c.host}` : ''}`;

function connectLine(m: PluginManifest, c: ConnectEndpoint): PermissionLine {
  const label = m.settings.find((s) => `setting:${s.key}` === c.host)?.label ?? c.host;
  if (c.host.startsWith('domain:')) return { id: connectId(c), key: 'Connects to {domain} and its subdomains (ports {ports}, always encrypted)', params: { domain: c.host.slice('domain:'.length), ports: (c.ports as number[]).join(', ') }, risk: 'high' };
  if (c.where === 'local') {
    return c.ports === 'setting'
      ? { id: connectId(c), key: 'Connects to a program on this computer at the address and port you give it in {setting}', params: { setting: label }, risk: 'high' }
      : { id: connectId(c), key: 'Connects to a program on this computer at the address you give it in {setting} (ports {ports})', params: { setting: label, ports: c.ports.join(', ') }, risk: 'high' };
  }
  return { id: connectId(c), key: 'Connects to the server you give it in {setting} (ports {ports}, always encrypted)', params: { setting: label, ports: (c.ports as number[]).join(', ') }, risk: 'high' };
}

/** H_EXEC: `run:<programs>:<source>` per source, and `run:<programs>:network` (a new program, source or network is an addition). */
function runIds(r: RunPermission | null): string[] {
  if (!r) return [];
  const programs = r.programs.join(',');
  return [...r.sources.map((s) => `run:${programs}:${s}`), ...(r.network ? [`run:${programs}:network`] : [])];
}

/** The stable permission ids (what an update is compared by). */
export function permissionIds(m: PluginManifest): string[] {
  const p = m.permissions;
  const ids = [
    ...p.network.map((h) => `network:${h}`),
    ...p.connect.map(connectId),
    ...p.callTools.map((t) => `call:${t}`),
    ...runIds(p.run),
    ...(p.model.callsPerDay > 0 ? [`model:${p.model.callsPerDay}:${p.model.tokensPerDay}`] : []),
    ...p.files.read.map((f) => `read:${f}`),
    ...p.files.write.map((f) => `write:${f}`),
    ...(p.memory !== 'none' ? [`memory:${p.memory}`] : []),
    ...p.bridges.map((b) => `bridge:${b}`),
    ...(p.bridgeFiles ? ['bridgeFiles'] : []),
    ...(p.bridgeApprovals ? ['bridgeApprovals'] : []),
    ...(p.webhooks === 'bridge' ? [p.doorbell ? 'webhooks:doorbell' : p.webhookKinds.includes('google') ? 'webhooks:google' : p.webhookKinds.includes('botframework') ? 'webhooks:botframework' : 'webhooks:bridge'] : []),
    ...p.hooks.map((h) => `hook:${h}`),
    ...m.schedules.map((s) => `schedule:${s.id}:${s.every}:${s.at ?? ''}`),
    ...p.tools.map((t) => `tool:${t}`),
    ...(p.cards ? ['cards'] : []),
    ...m.settings.map((s) => `setting:${s.key}:${s.type}`),
  ];
  return [...new Set(ids)].sort();
}

/**
 * What an update adds. A higher model allowance counts as more; a schedule that runs more often
 * counts as more; settings that are only new labels don't.
 */
export function addedPermissions(before: PluginManifest | string[], after: PluginManifest): string[] {
  const old = new Set(Array.isArray(before) ? before : permissionIds(before));
  const added: string[] = [];
  for (const id of permissionIds(after)) {
    if (old.has(id)) continue;
    if (id.startsWith('model:')) {
      const prev = [...old].find((x) => x.startsWith('model:'));
      if (prev) {
        const [, c0, t0] = prev.split(':').map(Number);
        const [, c1, t1] = id.split(':').map(Number);
        if (c1 <= c0 && t1 <= t0) continue;
      }
    }
    if (id.startsWith('schedule:')) {
      const [, sid, every] = id.split(':');
      const prev = [...old].find((x) => x.startsWith(`schedule:${sid}:`));
      if (prev && everyMinutes(every) >= everyMinutes(prev.split(':')[2])) continue;
    }
    if (id.startsWith('setting:')) {
      // A new setting is a new thing it asks for only when it's a secret.
      if (!id.endsWith(':secret')) continue;
    }
    added.push(id);
  }
  return added;
}

/** The manifest's own text in a language (English fallback). */
export function localize(m: PluginManifest, lang: string, text: string): string {
  return m.i18n[lang]?.[text] ?? text;
}
