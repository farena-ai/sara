// T89: Tailscale on this computer, for Settings → Connections → Apps and services → Tailscale.
// Is it installed (and which version), is a newer one out (Tailscale's own version feed), and the
// easiest first install, only from Tailscale's own downloads and only after the person pressed the
// button that showed the size:
//   Windows  the signed .msi from pkgs.tailscale.com, checked to be signed by Tailscale Inc., then
//            Windows Installer (Windows asks the person to allow it)
//   macOS    the signed .pkg from pkgs.tailscale.com, checked with pkgutil, then the macOS Installer
//   Linux    Tailscale's official install script; it needs root, so without root the exact command
//            is shown to run in a terminal
// Upkeep: "Update Tailscale" runs Tailscale's own `tailscale update`, and "Let Tailscale update
// itself" its `tailscale set --auto-update`. Nothing paid, no Tailscale API key.
// Every outside touch (commands, downloads) is a seam (`setSetupDeps`): tests use a fake CLI.
import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from 'node:fs';
import { arch as osArch } from 'node:os';
import { join } from 'node:path';
import { isPrivateLocalError, netFetch } from './net-guard.ts';
import { findTailscale, onPath } from './tailscale.ts';

/** Tailscale's own places (a free app from another company). */
export const TS_FEED = 'https://pkgs.tailscale.com/stable/?mode=json';
export const TS_PKGS = 'https://pkgs.tailscale.com/stable/';
export const TS_INSTALL_SH = 'https://tailscale.com/install.sh';
export const LINUX_INSTALL_COMMAND = 'curl -fsSL https://tailscale.com/install.sh | sh';
/** macOS: the open-source tailscaled (needed for a companion's own device), as Tailscale documents it. */
export const MAC_DAEMON_COMMAND = 'brew install tailscale';
export const ADMIN_LINKS = {
  dns: 'https://login.tailscale.com/admin/dns',
  machines: 'https://login.tailscale.com/admin/machines',
  changelog: 'https://tailscale.com/changelog',
  macVariants: 'https://tailscale.com/kb/1065/macos-variants',
} as const;

/** True for an address Tailscale's own download may come from (https; pkgs.tailscale.com/stable or the install script). */
export function officialTailscaleUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  const h = u.hostname.toLowerCase();
  if (h === 'pkgs.tailscale.com') return u.pathname.startsWith('/stable/');
  if (h === 'tailscale.com') return u.pathname === '/install.sh';
  return false;
}

/** "1.104.5" from `tailscale version`'s first line (or a long version like 1.104.5-t7883…). */
export function parseVersion(s: string | null | undefined): string | null {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(s ?? '').split('\n')[0] ?? '');
  return m ? `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}` : null;
}

/** a is newer than b (both x.y.z). */
export function newerVersion(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
}

export type System = 'windows' | 'mac' | 'linux';
export const systemOf = (p: string): System => (p === 'win32' ? 'windows' : p === 'darwin' ? 'mac' : 'linux');

/** What Tailscale's feed says for this computer. */
export interface Feed {
  version: string | null;
  /** The installer file for this system (Windows .msi, Mac .pkg), when there is one. */
  file: string | null;
  url: string | null;
}

/** Reads Tailscale's version feed (pkgs.tailscale.com/stable/?mode=json) for this system and processor. */
export function parseFeed(json: string, platform: string, cpu: string): Feed {
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(json) as Record<string, unknown>;
  } catch {
    return { version: null, file: null, url: null };
  }
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  const version = parseVersion(str(j.Version) ?? str(j.TarballsVersion) ?? str(j.MSIsVersion));
  let file: string | null = null;
  if (platform === 'win32') {
    const msis = (j.MSIs ?? {}) as Record<string, unknown>;
    file = str(msis[cpu === 'arm64' ? 'arm64' : cpu === 'ia32' ? 'x86' : 'amd64']);
  } else if (platform === 'darwin') {
    file = str(((j.MacZips ?? {}) as Record<string, unknown>)['universal-package']);
  }
  // Only a plain file name from the feed (never a path or another host).
  if (file && !/^[\w.-]+\.(msi|pkg)$/.test(file)) file = null;
  return { version, file, url: file ? `${TS_PKGS}${file}` : null };
}

// ---------------------------------------------------------------- the seams

export interface RunOut {
  code: number;
  out: string;
}
export interface SetupDeps {
  platform: string;
  arch: string;
  env: NodeJS.ProcessEnv;
  fetch: typeof fetch;
  /** Runs a program and waits (stdout + stderr in `out`). */
  run: (file: string, args: string[], o?: { env?: NodeJS.ProcessEnv; timeoutMs?: number }) => Promise<RunOut>;
  /** The tailscale command (null: not installed). */
  cli: () => string | null;
  /** tailscaled, the program a companion's own device runs (null: not on this computer). */
  daemon: () => string | null;
  /** Sara runs as root / administrator (Linux: the install script may run). */
  isRoot: () => boolean;
  now: () => number;
}

export const runProgram: SetupDeps['run'] = (file, args, o = {}) =>
  new Promise((resolve) => {
    let out = '';
    let p: ReturnType<typeof spawn>;
    try {
      p = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: o.env ?? process.env });
    } catch (err) {
      return resolve({ code: -1, out: (err as Error).message });
    }
    // Up to 4 MB: `tailscale status --json` on a big tailnet is long (the end is kept).
    const take = (d: Buffer) => (out = (out + d.toString('utf8')).slice(-4 * 1024 * 1024));
    p.stdout?.on('data', take);
    p.stderr?.on('data', take);
    const timer = setTimeout(() => p.kill(), o.timeoutMs ?? 60_000);
    p.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: -1, out: `${out}\n${err.message}` });
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, out });
    });
  });

/** Where tailscaled is: next to tailscale on Windows, the usual places on Linux and macOS (Homebrew), then the PATH. */
export function findTailscaled(o: { platform?: string; env?: NodeJS.ProcessEnv; exists?: (p: string) => boolean } = {}): string | null {
  const platform = (o.platform ?? process.platform) as NodeJS.Platform;
  const env = o.env ?? process.env;
  const exists = o.exists ?? existsSync;
  const known =
    platform === 'win32'
      ? [`${env.ProgramFiles ?? 'C:\\Program Files'}\\Tailscale\\tailscaled.exe`, 'C:\\Program Files\\Tailscale\\tailscaled.exe']
      : platform === 'darwin'
        ? ['/opt/homebrew/bin/tailscaled', '/usr/local/bin/tailscaled']
        : ['/usr/sbin/tailscaled', '/usr/bin/tailscaled', '/usr/local/sbin/tailscaled', '/usr/local/bin/tailscaled'];
  for (const k of known) if (exists(k)) return k;
  return onPath('tailscaled', { platform, env, exists });
}

export function defaultSetupDeps(): SetupDeps {
  return {
    platform: process.platform,
    arch: osArch(),
    env: process.env,
    fetch: netFetch,
    run: runProgram,
    cli: () => findTailscale(),
    daemon: () => findTailscaled(),
    isRoot: () => typeof process.getuid === 'function' && process.getuid() === 0,
    now: Date.now,
  };
}

let deps: SetupDeps = defaultSetupDeps();
let feedCache: { at: number; feed: Feed; sizeMb: number | null } | undefined;
/** Tests: fake the commands, downloads and system. Pass {} to go back to the real ones. */
export function setSetupDeps(d: Partial<SetupDeps>): void {
  deps = { ...defaultSetupDeps(), ...d };
  feedCache = undefined;
}
export const setupDeps = (): SetupDeps => deps;

// ---------------------------------------------------------------- what is on this computer

export interface Installed {
  installed: boolean;
  cli: string | null;
  /** tailscaled is here too (a companion's own device needs it). */
  daemon: boolean;
  version: string | null;
  system: System;
}

/** Is Tailscale installed, and which version (reads only: `tailscale version`). */
export async function detectTailscale(): Promise<Installed> {
  const cli = deps.cli();
  const system = systemOf(deps.platform);
  const daemon = Boolean(deps.daemon());
  if (!cli) return { installed: false, cli: null, daemon, version: null, system };
  const v = await deps.run(cli, ['version'], { timeoutMs: 8000 }).catch(() => ({ code: -1, out: '' }));
  return { installed: true, cli, daemon, version: v.code === 0 ? parseVersion(v.out) : null, system };
}

/** The newest version from Tailscale's feed (and this system's installer size), cached six hours. */
export async function latestTailscale(o: { fresh?: boolean } = {}): Promise<{ feed: Feed; sizeMb: number | null } | null> {
  if (!o.fresh && feedCache && deps.now() - feedCache.at < 6 * 3_600_000) return feedCache;
  try {
    const r = await deps.fetch(TS_FEED, { signal: AbortSignal.timeout(6000), headers: { accept: 'application/json' } });
    if (!r.ok) return feedCache ?? null;
    const feed = parseFeed(await r.text(), deps.platform, deps.arch);
    let sizeMb: number | null = null;
    if (feed.url) {
      const h = await deps.fetch(feed.url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(5000) }).catch(() => null);
      const n = Number(h?.headers.get('content-length'));
      if (h?.ok && n > 0 && officialTailscaleUrl(h.url || feed.url)) sizeMb = Math.max(1, Math.round(n / 1024 / 1024));
    }
    feedCache = { at: deps.now(), feed, sizeMb };
    return feedCache;
  } catch {
    return feedCache ?? null;
  }
}

/** Tailscale updates itself (its own setting), or null when it can't be read. Reads only. */
export async function autoUpdateOn(cli: string | null): Promise<boolean | null> {
  if (!cli) return null;
  const r = await deps.run(cli, ['debug', 'prefs'], { timeoutMs: 8000 }).catch(() => ({ code: -1, out: '' }));
  try {
    const j = JSON.parse(r.out.slice(r.out.indexOf('{'))) as { AutoUpdate?: { Apply?: unknown } };
    return typeof j.AutoUpdate?.Apply === 'boolean' ? j.AutoUpdate.Apply : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- the first install

export interface InstallPlan {
  system: System;
  /** 'auto': Sara downloads and opens the official installer; 'command': the person runs the shown command; 'none': not possible here. */
  how: 'auto' | 'command' | 'none';
  source: string | null;
  sizeMb: number | null;
  /** Linux: the exact command (with sudo when Sara isn't root). */
  command: string | null;
  /** Linux without root: Sara can't run it herself. */
  needsRoot: boolean;
}

export async function installPlan(): Promise<InstallPlan> {
  const system = systemOf(deps.platform);
  if (system === 'linux') {
    const root = deps.isRoot();
    return { system, how: root ? 'auto' : 'command', source: TS_INSTALL_SH, sizeMb: null, command: root ? LINUX_INSTALL_COMMAND : 'curl -fsSL https://tailscale.com/install.sh | sudo sh', needsRoot: !root };
  }
  const l = await latestTailscale();
  if (!l?.feed.url) return { system, how: 'none', source: null, sizeMb: null, command: null, needsRoot: false };
  return { system, how: 'auto', source: l.feed.url, sizeMb: l.sizeMb, command: null, needsRoot: false };
}

/** Why an install or update stopped, one code each (web/tailscale.js says it in plain words). */
export type InstallFail = 'offline' | 'source' | 'signature' | 'install' | 'root' | 'private' | 'admin' | 'unsupported' | 'busy' | 'unknown';

export interface InstallJob {
  state: 'idle' | 'running' | 'done' | 'failed';
  step: 'download' | 'check' | 'install' | null;
  percent: number | null;
  failure?: { code: InstallFail; detail: string };
  /** Mac: the macOS Installer was opened; the person finishes there. */
  opened?: boolean;
  at?: string;
}

class SetupError extends Error {
  readonly code: InstallFail;
  constructor(code: InstallFail, message: string) {
    super(message);
    this.code = code;
  }
}
const failOf = (err: unknown): InstallFail => {
  if (err instanceof SetupError) return err.code;
  if (isPrivateLocalError(err)) return 'private';
  const e = err as { code?: unknown; message?: unknown; cause?: { code?: unknown } } | undefined;
  const code = String(e?.code ?? e?.cause?.code ?? '');
  if (/^(ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT)$/.test(code) || /fetch failed|network|timed? ?out/i.test(String(e?.message ?? ''))) return 'offline';
  return 'unknown';
};

let job: InstallJob = { state: 'idle', step: null, percent: null };
let running: Promise<void> | undefined;
export const installJob = (): InstallJob => ({ ...job });
/** Tests: wait for the running install. */
export const installSettled = (): Promise<void> => running ?? Promise.resolve();
export const resetInstallJob = (): void => {
  if (job.state !== 'running') job = { state: 'idle', step: null, percent: null };
};

/** Starts the install. Only the route calls this, after the person pressed the button (`confirm: true`). */
export function startInstall(dir: string): InstallJob {
  if (job.state === 'running') return installJob();
  job = { state: 'running', step: 'download', percent: null, at: new Date(deps.now()).toISOString() };
  running = (async () => {
    try {
      await doInstall(dir);
      job = { ...job, state: 'done', step: null, percent: 100 };
    } catch (err) {
      job = { ...job, state: 'failed', percent: null, failure: { code: failOf(err), detail: String((err as Error)?.message ?? err).slice(0, 300) } };
    }
  })();
  return installJob();
}

async function download(url: string, dest: string): Promise<void> {
  if (!officialTailscaleUrl(url)) throw new SetupError('source', 'Not a Tailscale download address.');
  const res = await deps.fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15 * 60_000) });
  if (!officialTailscaleUrl(res.url || url)) {
    await res.body?.cancel().catch(() => undefined);
    throw new SetupError('source', `The download did not come from Tailscale (${new URL(res.url || url).hostname}).`);
  }
  if (!res.ok || !res.body) throw new Error(`Tailscale's download answered HTTP ${res.status}.`);
  const total = Number(res.headers.get('content-length')) || 0;
  const part = `${dest}.part`;
  const fd = openSync(part, 'w');
  let got = 0;
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      writeSync(fd, value);
      got += value.byteLength;
      job.percent = total ? Math.min(99, Math.floor((got / total) * 100)) : null;
    }
  } finally {
    closeSync(fd);
  }
  if (total && got < total) throw new SetupError('offline', 'The download stopped before it was finished.');
  renameSync(part, dest);
}

async function doInstall(dir: string): Promise<void> {
  const plan = await installPlan();
  if (plan.how === 'none' || !plan.source) throw new SetupError('source', 'No installer from Tailscale for this computer.');
  if (plan.how === 'command') throw new SetupError('root', 'Installing Tailscale on Linux needs root.');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, plan.system === 'linux' ? 'tailscale-install.sh' : (plan.source.split('/').pop() ?? 'tailscale-setup'));
  rmSync(file, { force: true });
  await download(plan.source, file);
  job.step = 'check';
  job.percent = null;
  try {
    if (plan.system === 'windows') {
      const ps = await deps.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '$s = Get-AuthenticodeSignature -LiteralPath $env:SARA_CHECK_FILE; Write-Output ($s.Status.ToString() + "|" + $s.SignerCertificate.Subject)'], { env: { ...deps.env, SARA_CHECK_FILE: file }, timeoutMs: 60_000 });
      if (!/^Valid\|.*\bO="?Tailscale Inc\./m.test(ps.out.trim())) throw new SetupError('signature', 'The installer is not signed by Tailscale, so it was not opened.');
      job.step = 'install';
      // Windows Installer asks the person to allow it (the computer's own prompt).
      const r = await deps.run('msiexec.exe', ['/i', file, '/passive', '/norestart'], { timeoutMs: 20 * 60_000 });
      if (r.code === 1602) throw new SetupError('admin', 'The install was not allowed.');
      if (r.code !== 0 && r.code !== 3010) throw new SetupError('install', `The Tailscale installer stopped (code ${r.code}).`);
    } else if (plan.system === 'mac') {
      const chk = await deps.run('pkgutil', ['--check-signature', file], { timeoutMs: 60_000 });
      if (chk.code !== 0 || !/Developer ID Installer: Tailscale Inc\./.test(chk.out) || !/signed by a (developer )?certificate issued by Apple|signed Apple Software/i.test(chk.out)) throw new SetupError('signature', 'macOS could not confirm the installer is from Tailscale, so it was not opened.');
      job.step = 'install';
      // The macOS Installer opens; the person finishes there (it asks for their password).
      const r = await deps.run('open', [file], { timeoutMs: 30_000 });
      if (r.code !== 0) throw new SetupError('install', 'The macOS Installer did not open.');
      job.opened = true;
      return;
    } else {
      job.step = 'install';
      const r = await deps.run('sh', [file], { timeoutMs: 20 * 60_000 });
      if (r.code !== 0) throw new SetupError('install', `Tailscale's install script stopped (code ${r.code}): ${r.out.trim().split('\n').slice(-2).join(' ').slice(0, 200)}`);
    }
  } catch (err) {
    rmSync(file, { force: true });
    throw err;
  }
  rmSync(file, { force: true });
}

// ---------------------------------------------------------------- upkeep

export interface UpdateResult {
  ok: boolean;
  /** current (nothing to do), admin, unsupported, offline, busy, unknown */
  code?: InstallFail | 'current';
  output?: string;
  version?: string | null;
}

/** Classifies what `tailscale update` said. */
export function updateOutcome(code: number, out: string): Pick<UpdateResult, 'ok' | 'code'> {
  const o = out.toLowerCase();
  if (/already (running|up[- ]to[- ]date|on the latest)|no update (is )?(needed|available)|you are already/.test(o)) return { ok: true, code: 'current' };
  if (code === 0) return { ok: true };
  if (/administrator|elevat|run as root|must be root|permission denied|access is denied|requires root|sudo/.test(o)) return { ok: false, code: 'admin' };
  if (/app store|not supported|unsupported|cannot update|can't update|not available for|package manager/.test(o)) return { ok: false, code: 'unsupported' };
  if (/no such host|timeout|timed out|connection refused|network/.test(o)) return { ok: false, code: 'offline' };
  return { ok: false, code: 'unknown' };
}

let updating = false;
/** Tailscale's own update (`tailscale update --yes`). Only after the person pressed the button. */
export async function updateTailscale(): Promise<UpdateResult> {
  const cli = deps.cli();
  if (!cli) return { ok: false, code: 'unsupported' };
  if (updating) return { ok: false, code: 'busy' };
  updating = true;
  try {
    const r = await deps.run(cli, ['update', '--yes'], { timeoutMs: 20 * 60_000 });
    const res = updateOutcome(r.code, r.out);
    const v = await deps.run(cli, ['version'], { timeoutMs: 8000 }).catch(() => ({ code: -1, out: '' }));
    return { ...res, output: r.out.trim().slice(-1200), version: parseVersion(v.out) };
  } finally {
    updating = false;
  }
}

/** Tailscale's own "update by itself" setting (`tailscale set --auto-update`). Only after the person's OK. */
export async function setAutoUpdate(on: boolean): Promise<UpdateResult> {
  const cli = deps.cli();
  if (!cli) return { ok: false, code: 'unsupported' };
  const r = await deps.run(cli, ['set', `--auto-update=${on}`], { timeoutMs: 20_000 });
  if (r.code === 0) return { ok: true };
  return { ...updateOutcome(r.code, r.out), ok: false, output: r.out.trim().slice(-600) };
}
