// T209 A: developer tools for app projects (.NET SDK, Rust/Tauri). On a Linux server they come with
// the install and, once, in the background after an update (deploy/install-devtools.sh, run by root);
// the result lands in /var/lib/<name>-updater/devtools.json, which this module reads for the toolchain
// doctor ("installed with the update", or why not). "Install developer tools" (the doctor's button or
// her toolchain_install tool with program "devtools") always waits for the owner's OK on a card, then:
//   - helper: a Linux server with the root updater: the one-word request "devtools" in her data
//     folder; the updater runs the same step in the background (deploy/sara web-request);
//   - programs: Windows and macOS: the .NET SDK and Rust through the existing program installer
//     (winget / Homebrew; src/prereqs), one after the other;
//   - manual: Docker and a Linux run without the root helper: the exact lines for the owner.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from './chat.ts';
import { program } from './prereqs/catalog.ts';
import { instanceName } from './updates.ts';

export type DevToolState = 'present' | 'installed' | 'failed' | 'skipped';
export type DevToolsRunState = 'running' | 'ready' | 'installed' | 'partial' | 'failed' | 'skipped';
export interface DevToolResult {
  state: DevToolState;
  version?: string;
  note?: string;
  /** 3.80, Tauri: 'webkit40' (this Linux builds Tauri 1 apps only) or 'some-missing' (packages it doesn't have). */
  code?: 'webkit40' | 'some-missing';
}
/** What deploy/install-devtools.sh wrote last. */
export interface DevToolsRecord {
  state: DevToolsRunState;
  via: 'install' | 'update' | 'doctor' | 'manual';
  /** Why it was skipped: 'opted-out' (the owner's choice) or 'disk' (not enough free space); why it failed: 'stopped' (the 2-hour limit). */
  reason?: string;
  message: string;
  at: string;
  /** The Noetrel version that ran it. */
  version?: string;
  freeGb?: number;
  tools?: { dotnet?: DevToolResult; rust?: DevToolResult; tauri?: DevToolResult; node?: DevToolResult };
}
export type DevToolsHow = 'helper' | 'programs' | 'manual';
export interface DevToolsInfo {
  how: DevToolsHow;
  /** The owner's choice from the install (SARA_DEV_TOOLS): off only when he said no. */
  choice: 'on' | 'off';
  record: DevToolsRecord | null;
  /** A request is waiting for the root updater. */
  pending: boolean;
  /** One plain line (English; the page has its own words per state). */
  line: string;
  /** manual: the lines to run. */
  lines?: string[];
}

/** Where to look (tests point these at a scratch folder). */
export const devtoolsDeps = {
  platform: process.platform as NodeJS.Platform,
  unitDir: '/etc/systemd/system',
  statusDir: undefined as string | undefined,
  env: process.env as NodeJS.ProcessEnv,
  docker: () => existsSync('/.dockerenv'),
};

const REQUEST = 'update-request';
const STATUS = 'devtools.json';
/** A run that says "running" for longer than this died (power cut, reboot); the background run stops at 2 hours. */
const STUCK_MS = 2.5 * 60 * 60_000;
const STATES = new Set(['running', 'ready', 'installed', 'partial', 'failed', 'skipped']);

const rootOf = (app: Pick<AppContext, 'dataDir' | 'rootDir'>) => app.rootDir ?? app.dataDir;
export const devtoolsStatusFile = (): string => join(devtoolsDeps.statusDir ?? `/var/lib/${instanceName(devtoolsDeps.env)}-updater`, STATUS);

export function devtoolsHow(): DevToolsHow {
  const p = devtoolsDeps.platform;
  if (p === 'win32' || p === 'darwin') return 'programs';
  return existsSync(join(devtoolsDeps.unitDir, `${instanceName(devtoolsDeps.env)}-updater.path`)) ? 'helper' : 'manual';
}

/** The last record, cleaned (unknown fields dropped); null when there is none. */
export function readDevtoolsRecord(now = new Date()): DevToolsRecord | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(readFileSync(devtoolsStatusFile(), 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || !STATES.has(String(raw.state))) return null;
  const str = (v: unknown, n = 300) => (typeof v === 'string' ? v.slice(0, n) : '');
  const tool = (v: unknown): DevToolResult | undefined => {
    if (!v || typeof v !== 'object') return undefined;
    const o = v as Record<string, unknown>;
    if (!['present', 'installed', 'failed', 'skipped'].includes(String(o.state))) return undefined;
    const code = ['webkit40', 'some-missing'].includes(String(o.code)) ? (o.code as DevToolResult['code']) : undefined;
    return { state: o.state as DevToolState, ...(str(o.version, 40) ? { version: str(o.version, 40) } : {}), ...(str(o.note) ? { note: str(o.note) } : {}), ...(code ? { code } : {}) };
  };
  const t = raw.tools && typeof raw.tools === 'object' ? (raw.tools as Record<string, unknown>) : undefined;
  const rec: DevToolsRecord = {
    state: raw.state as DevToolsRunState,
    via: (['install', 'update', 'doctor', 'manual'].includes(String(raw.via)) ? raw.via : 'manual') as DevToolsRecord['via'],
    ...(str(raw.reason, 40) ? { reason: str(raw.reason, 40) } : {}),
    message: str(raw.message),
    at: str(raw.at, 40),
    ...(str(raw.version, 40) ? { version: str(raw.version, 40) } : {}),
    ...(typeof raw.freeGb === 'number' ? { freeGb: raw.freeGb } : {}),
  };
  if (t) {
    const tools: NonNullable<DevToolsRecord['tools']> = {};
    for (const k of ['dotnet', 'rust', 'tauri', 'node'] as const) {
      const r = tool(t[k]);
      if (r) tools[k] = r;
    }
    rec.tools = tools;
  }
  if (rec.state === 'running' && rec.at && now.getTime() - Date.parse(rec.at) > STUCK_MS) {
    rec.state = 'failed';
    rec.reason = 'stopped';
    rec.message = "The developer tools install didn't finish (the server restarted, or it ran past 2 hours?). Try again.";
  }
  return rec;
}

function pendingRequest(app: Pick<AppContext, 'dataDir' | 'rootDir'>): boolean {
  const f = join(rootOf(app), REQUEST);
  try {
    return existsSync(f) && readFileSync(f, 'utf8').trim() === 'devtools';
  } catch {
    return false;
  }
}

/** Her plain line for one record (and for none). */
export function devtoolsLine(rec: DevToolsRecord | null, how: DevToolsHow, choice: 'on' | 'off', pending = false): string {
  if (pending) return 'Developer tools: waiting for the server to start the install.';
  if (!rec) {
    if (how === 'programs') return 'Developer tools (.NET SDK, Rust): installed here with the program installer when you ask.';
    if (how === 'manual') return 'Developer tools: not set up by the installer here (Docker or a run without the root helper).';
    return choice === 'off' ? 'Developer tools: switched off when Noetrel was installed.' : 'Developer tools: not installed yet (they come with the next update, or install them now).';
  }
  const by = rec.via === 'update' ? 'with the update' : rec.via === 'install' ? 'with Noetrel' : 'when you asked';
  switch (rec.state) {
    case 'running':
      return 'Developer tools: installing in the background now.';
    case 'ready':
      return 'Developer tools: already there.';
    case 'installed':
      return `Developer tools: installed ${by}${rec.at ? ` (${rec.at.slice(0, 10)})` : ''}.`;
    case 'partial':
      return `Developer tools: some installed ${by}, some not (${failedNames(rec).join(', ') || 'see the list'}).`;
    case 'failed':
      return rec.reason === 'stopped' ? `Developer tools: the install ${by} was stopped before it finished. Try again.` : `Developer tools: the install ${by} didn't finish. ${rec.message}`.trim();
    default:
      return rec.reason === 'disk' ? `Developer tools: skipped ${by}, not enough free disk (about 3 GB needed${rec.freeGb !== undefined ? `, ${rec.freeGb} GB free` : ''}).` : rec.reason === 'opted-out' ? 'Developer tools: switched off when Noetrel was installed.' : `Developer tools: skipped. ${rec.message}`.trim();
  }
}
const NAMES = { dotnet: '.NET SDK', rust: 'Rust', tauri: 'Tauri packages', node: 'npm/npx' } as const;
function failedNames(rec: DevToolsRecord): string[] {
  return Object.entries(rec.tools ?? {}).filter(([, v]) => v?.state === 'failed').map(([k]) => NAMES[k as keyof typeof NAMES] ?? k);
}

/** The lines for an install without the root helper. */
export function manualDevtoolsLines(docker = devtoolsDeps.docker()): string[] {
  return docker
    ? ['SARA_DEV_TOOLS=1 docker compose build', 'docker compose up -d']
    : [`sudo deploy/install-devtools.sh --instance ${instanceName(devtoolsDeps.env)}`];
}

export function devtoolsInfo(app: Pick<AppContext, 'dataDir' | 'rootDir'>, now = new Date()): DevToolsInfo {
  const how = devtoolsHow();
  const choice = devtoolsDeps.env.SARA_DEV_TOOLS === '0' ? 'off' : 'on';
  const record = how === 'helper' ? readDevtoolsRecord(now) : null;
  const pending = how === 'helper' && pendingRequest(app);
  return { how, choice, record, pending, line: devtoolsLine(record, how, choice, pending), ...(how === 'manual' ? { lines: manualDevtoolsLines() } : {}) };
}

export class DevtoolsError extends Error {
  status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.status = status;
  }
}

/** Is there anything left to do (a running install or a waiting request: no). */
export function devtoolsBusy(app: Pick<AppContext, 'dataDir' | 'rootDir'>, now = new Date()): string | undefined {
  const info = devtoolsInfo(app, now);
  if (info.pending) return 'The developer tools install is already waiting for the server.';
  if (info.record?.state === 'running') return 'The developer tools are installing now.';
  return undefined;
}

/**
 * helper: hands "devtools" to the root updater (after the owner's OK; the caller asks). Refused when
 * another request (an update, a code change) is waiting, so nothing is overwritten.
 */
export function requestDevtools(app: Pick<AppContext, 'dataDir' | 'rootDir'>, now = new Date()): void {
  if (devtoolsHow() !== 'helper') throw new DevtoolsError('This server has no root updater for this.', 400);
  const busy = devtoolsBusy(app, now);
  if (busy) throw new DevtoolsError(busy);
  const f = join(rootOf(app), REQUEST);
  if (existsSync(f)) {
    // An updater that is not picking requests up must not leave this stuck either.
    const age = now.getTime() - statSync(f).mtimeMs;
    throw new DevtoolsError(age > 90_000 ? "The server's updater isn't picking up requests. On the server run: sudo noetrel devtools" : 'An update or a code change is being handled on this server. Try again in a minute.');
  }
  writeFileSync(f, 'devtools\n', { mode: 0o600 });
}

/** programs: what the program installer installs for "developer tools" on this computer. */
export const DEVTOOLS_PROGRAMS = ['dotnet', 'rust'] as const;

/**
 * Windows Setup (future): the same opt-out-able step as deploy/install-devtools.sh, with winget. The
 * Windows installer doesn't run it yet (docs/INSTALL.md, "Developer tools"); the toolchain doctor's
 * button installs the same programs through the program installer. The ids come from the program
 * catalog, so both stay the same. WebView2 ships with Windows 10/11 (Tauri apps use it).
 */
export function windowsDevtoolsCommands(): string[] {
  return DEVTOOLS_PROGRAMS.map((id) => `winget install --id ${program(id).winget} --exact --silent --accept-package-agreements --accept-source-agreements`);
}

// ---- T212 C17: language packs (Go, Java, Kotlin, PHP, Python) the same way --------------------------
// On a Linux server with the root updater the request word is "langs" and the packs are one line in
// devtools-langs next to it (the root side keeps only these words); deploy/install-devtools.sh --langs
// installs them in the background (capped, two hours at most) and writes langs.json next to
// devtools.json. Windows and macOS use the program installer; elsewhere the owner gets the lines.

export const LANG_PACK_IDS = ['go', 'java', 'kotlin', 'php', 'python'] as const;
export type LangPackId = (typeof LANG_PACK_IDS)[number];
export const isLangPack = (v: unknown): v is LangPackId => typeof v === 'string' && (LANG_PACK_IDS as readonly string[]).includes(v);
const LANGS_FILE = 'devtools-langs';
const LANGS_STATUS = 'langs.json';
export const langsStatusFile = (): string => join(devtoolsDeps.statusDir ?? `/var/lib/${instanceName(devtoolsDeps.env)}-updater`, LANGS_STATUS);

export interface LangPackResult {
  state: DevToolState;
  version?: string;
  note?: string;
}
export interface LangsRecord {
  state: DevToolsRunState;
  via: DevToolsRecord['via'];
  reason?: string;
  message: string;
  at: string;
  packs: Partial<Record<LangPackId, LangPackResult>>;
}

/** The last language pack run on this server (cleaned), or null. */
export function readLangsRecord(now = new Date()): LangsRecord | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(readFileSync(langsStatusFile(), 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || !STATES.has(String(raw.state))) return null;
  const str = (v: unknown, n = 300) => (typeof v === 'string' ? v.slice(0, n) : '');
  const packs: LangsRecord['packs'] = {};
  const src = raw.packs && typeof raw.packs === 'object' ? (raw.packs as Record<string, unknown>) : {};
  for (const id of LANG_PACK_IDS) {
    const o = src[id] as Record<string, unknown> | undefined;
    if (!o || typeof o !== 'object' || !['present', 'installed', 'failed', 'skipped'].includes(String(o.state))) continue;
    packs[id] = { state: o.state as DevToolState, ...(str(o.version, 40) ? { version: str(o.version, 40) } : {}), ...(str(o.note) ? { note: str(o.note) } : {}) };
  }
  const rec: LangsRecord = { state: raw.state as DevToolsRunState, via: (['install', 'update', 'doctor', 'manual'].includes(String(raw.via)) ? raw.via : 'manual') as LangsRecord['via'], ...(str(raw.reason, 40) ? { reason: str(raw.reason, 40) } : {}), message: str(raw.message), at: str(raw.at, 40), packs };
  if (rec.state === 'running' && rec.at && now.getTime() - Date.parse(rec.at) > STUCK_MS) {
    rec.state = 'failed';
    rec.reason = 'stopped';
    rec.message = "The language pack install didn't finish (the server restarted, or it ran past 2 hours?). Try again.";
  }
  return rec;
}

/** helper: hands "langs" and the packs to the root updater (after the owner's OK; the caller asks). */
export function requestLangPacks(app: Pick<AppContext, 'dataDir' | 'rootDir'>, packs: readonly LangPackId[], now = new Date()): void {
  if (devtoolsHow() !== 'helper') throw new DevtoolsError('This server has no root updater for this.', 400);
  const list = [...new Set(packs.filter(isLangPack))];
  if (!list.length) throw new DevtoolsError(`Pick a language pack: ${LANG_PACK_IDS.join(', ')}.`, 400);
  const busy = devtoolsBusy(app, now) ?? (readLangsRecord(now)?.state === 'running' ? 'The language packs are installing now.' : undefined);
  if (busy) throw new DevtoolsError(busy);
  const f = join(rootOf(app), REQUEST);
  if (existsSync(f)) {
    const age = now.getTime() - statSync(f).mtimeMs;
    throw new DevtoolsError(age > 90_000 ? "The server's updater isn't picking up requests. On the server run: sudo noetrel devtools" : 'An update or a code change is being handled on this server. Try again in a minute.');
  }
  // The packs first, then the request (the updater starts on the request file).
  writeFileSync(join(rootOf(app), LANGS_FILE), `${list.join(' ')}\n`, { mode: 0o600 });
  writeFileSync(f, 'langs\n', { mode: 0o600 });
}

/** The lines for installing language packs by hand (no root helper here). */
export function manualLangLines(packs: readonly LangPackId[], docker = devtoolsDeps.docker()): string[] {
  return docker ? [`SARA_LANG_PACKS="${packs.join(' ')}" docker compose build`, 'docker compose up -d'] : [`sudo deploy/install-devtools.sh --instance ${instanceName(devtoolsDeps.env)} --langs "${packs.join(' ')}"`];
}
