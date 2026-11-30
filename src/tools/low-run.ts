// C30 (docs/ROADMAP_AFTER_3.42.md): commands on Windows run at LOW INTEGRITY, without any helper
// program of our own and without administrator rights.
//
// Windows gives every process and every file an integrity level. A process started from a program
// file labelled Low runs at Low itself, and so does everything it starts. A Low process:
//   - can't change anything labelled Medium (the default for every file of the owner), so it can
//     write only the workspace (labelled Low here) and its own temporary folder;
//   - can't read anything labelled Medium with "no read up", which Sara puts on her data folder
//     once (her vault key master.key, database, settings, other workspaces). Sara herself runs at
//     Medium and reads them as before.
//   - can still READ the owner's other files (Windows has no read barrier by default). The words in
//     Settings say so.
//
// Git Bash (MSYS) shares a kernel object folder between all its processes, and a Low process can't
// open the one a normal Git Bash made. So Low runs use a private copy of Git Bash's program folder
// (about 90 MB, made once per Git version, outside the data folder and not writable from Low): a
// copy gets its own object folder. Native programs (node, git, python, npm) need nothing.
//
// Nothing here is a hard requirement: when a step fails (no NTFS, an old Windows, a policy), the
// level stays the guard only and Settings says so.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, win32 } from 'node:path';
import { BRAND } from '../identity.ts';

export interface LowRun {
  /** Folder with the Low launchers (outside Sara's data folder; not writable from Low). */
  root: string;
  /** A copy of cmd.exe labelled Low (the launcher when the shell is cmd, and for probes). */
  cmd: string;
  /** Git Bash's private copy: bash.exe labelled Low, its program folder, and the original's hash. */
  bash?: { file: string; bin: string; sourceBin: string; sha: string };
  /** The data folder carries "no read up" and a Low probe really could not read a file in it. */
  dataHidden: boolean;
}

export interface MandatoryLabel {
  level: 'untrusted' | 'low' | 'medium' | 'high' | 'system' | 'none';
  noReadUp: boolean;
  inherited: boolean;
  /** Inherits to files and folders below (OI)(CI). */
  container: boolean;
}

/** The mandatory label in `icacls <path>` output (the first one shown is the one Windows uses). */
export function parseLabel(icaclsOut: string): MandatoryLabel {
  const m = /Mandatory Label\\(Untrusted|Low|Medium|High|System) Mandatory Level:((?:\([A-Z,]+\))*)/i.exec(icaclsOut);
  if (!m) return { level: 'none', noReadUp: false, inherited: false, container: false };
  const flags = m[2].toUpperCase();
  return { level: m[1].toLowerCase() as MandatoryLabel['level'], noReadUp: /\bNR\b/.test(flags.replace(/[(),]/g, ' ')), inherited: flags.includes('(I)'), container: flags.includes('(OI)') && flags.includes('(CI)') };
}

const sys32 = (env: NodeJS.ProcessEnv) => win32.join(env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows', 'System32');

function icacls(env: NodeJS.ProcessEnv, args: string[]): { ok: boolean; out: string } {
  const r = spawnSync(win32.join(sys32(env), 'icacls.exe'), args, { windowsHide: true, encoding: 'utf8', timeout: 120_000 });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

/** The label Windows uses for `path`. */
export function labelOf(path: string, env: NodeJS.ProcessEnv = process.env): MandatoryLabel {
  return parseLabel(icacls(env, [path]).out);
}

/** Labels a folder (and everything in it, now and later) or a file Low: Low processes may change it. */
export function labelLow(path: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const dir = statSync(path).isDirectory();
  return icacls(env, [path, '/setintegritylevel', dir ? '(OI)(CI)L' : 'L', '/q']).ok;
}

/** An explicit plain Medium label: Low processes may read it but not change it (it undoes an inherited "no read up"). */
export function labelReadable(path: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const dir = statSync(path).isDirectory();
  return icacls(env, [path, '/setintegritylevel', dir ? '(OI)(CI)M' : 'M', '/q']).ok;
}

// icacls can't set "no read up", so the system call is made through Windows PowerShell (in every
// Windows), once per data folder. The path comes in through the environment, never the script text.
const HIDE_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SaraLowLabel {
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string s, uint rev, out IntPtr sd, out uint size);
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool GetSecurityDescriptorSacl(IntPtr sd, out bool present, out IntPtr sacl, out bool defaulted);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]
  static extern uint SetNamedSecurityInfoW(string name, int type, uint info, IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl);
  [DllImport("kernel32.dll")]
  static extern IntPtr LocalFree(IntPtr p);
  public static uint Set(string path, string sddl) {
    IntPtr sd; uint size;
    if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out sd, out size)) return (uint)Marshal.GetLastWin32Error();
    try {
      bool present, defaulted; IntPtr sacl;
      if (!GetSecurityDescriptorSacl(sd, out present, out sacl, out defaulted)) return (uint)Marshal.GetLastWin32Error();
      return SetNamedSecurityInfoW(path, 1, 0x10, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, sacl);
    } finally { LocalFree(sd); }
  }
}
'@
[Console]::Out.Write([SaraLowLabel]::Set($env:SARA_LABEL_PATH, 'S:(ML;OICI;NRNW;;;ME)'))
`;

/**
 * Puts Medium + "no read up" + "no write up" on a folder, inherited by everything in it (existing
 * files too). Medium processes (Sara, the owner's programs) are not affected.
 */
export function hideFromLow(dir: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const ps = win32.join(sys32(env), 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(HIDE_SCRIPT, 'utf16le').toString('base64')], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, encoding: 'utf8', timeout: 180_000, env: { ...env, SARA_LABEL_PATH: dir } });
  return r.status === 0 && String(r.stdout).trim() === '0';
}

const sha256File = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');

/** Copies `src` to `dest` unless an identical copy is there, then labels it Low. */
function lowCopy(src: string, dest: string, env: NodeJS.ProcessEnv): boolean {
  if (!existsSync(dest) || sha256File(dest) !== sha256File(src)) {
    rmSync(dest, { force: true });
    copyFileSync(src, dest);
  }
  return labelLow(dest, env);
}

/** Git for Windows' root (the folder with bin, usr, etc) from its bin\bash.exe. */
export function gitRootOf(bashFile: string): string {
  return win32.dirname(win32.dirname(bashFile));
}

/**
 * The private Git Bash copy: usr\bin copied (programs and the MSYS runtime, so the copy gets its own
 * object folder), the rest of Git (usr\share, etc, mingw64) reached through junctions.
 */
function prepareBash(root: string, bashFile: string, env: NodeJS.ProcessEnv): LowRun['bash'] {
  const git = gitRootOf(bashFile);
  const sourceBin = win32.join(git, 'usr', 'bin');
  const dll = win32.join(sourceBin, 'msys-2.0.dll');
  if (!existsSync(dll)) throw new Error('Git Bash has no MSYS runtime where expected.');
  const st = statSync(dll);
  const key = createHash('sha256').update(`${git}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 12);
  const base = win32.join(root, `msys-${key}`);
  const bin = win32.join(base, 'usr', 'bin');
  const done = win32.join(base, '.done');
  if (!existsSync(done)) {
    rmSync(base, { recursive: true, force: true });
    mkdirSync(bin, { recursive: true });
    for (const n of readdirSync(sourceBin)) {
      const from = win32.join(sourceBin, n);
      try {
        if (statSync(from).isFile()) copyFileSync(from, win32.join(bin, n));
      } catch {
        /* a file that can't be read is left out */
      }
    }
    for (const n of readdirSync(win32.join(git, 'usr'))) {
      const from = win32.join(git, 'usr', n);
      if (n.toLowerCase() !== 'bin' && statSync(from).isDirectory()) symlinkSync(from, win32.join(base, 'usr', n), 'junction');
    }
    for (const n of ['etc', 'mingw64', 'clangarm64', 'share']) {
      const from = win32.join(git, n);
      if (existsSync(from) && statSync(from).isDirectory()) symlinkSync(from, win32.join(base, n), 'junction');
    }
    writeFileSync(done, `${git}\n`);
    // Copies for older Git versions go.
    for (const n of readdirSync(root)) if (/^msys-[0-9a-f]{12}$/.test(n) && n !== `msys-${key}`) rmSync(win32.join(root, n), { recursive: true, force: true });
  }
  const file = win32.join(bin, 'bash.exe');
  const sha = sha256File(win32.join(sourceBin, 'bash.exe'));
  if (!existsSync(file) || sha256File(file) !== sha) copyFileSync(win32.join(sourceBin, 'bash.exe'), file);
  if (!labelLow(file, env)) throw new Error('The Git Bash copy could not be labelled Low.');
  return { file, bin, sourceBin, sha };
}

/** Where the launchers live: the owner's local app folder, never inside Sara's data folder. */
export function lowRunRoot(dataDir: string, env: NodeJS.ProcessEnv = process.env): string {
  const inside = (p: string) => resolve(p).toLowerCase().startsWith(`${resolve(dataDir).toLowerCase()}\\`) || resolve(p).toLowerCase() === resolve(dataDir).toLowerCase();
  const pick = env.LOCALAPPDATA && !inside(env.LOCALAPPDATA) ? env.LOCALAPPDATA : tmpdir();
  return win32.join(pick, 'sara-low-run');
}

/** Folders in the data folder that programs started at Low must still read (the managed testing browser). */
export const LOW_READABLE = [['cache', 'browsers']] as const;

export interface PrepareResult {
  low?: LowRun;
  /** Why the Low level is not active (plain words). */
  why?: string;
}

/**
 * Sets up Low runs for this data folder and proves them: a Low process must start, and must fail to
 * read a fresh file in the data folder. Windows only; nothing is installed.
 */
export function prepareLowRun(o: { dataDir: string; shell: { file: string; sh: boolean }; env?: NodeJS.ProcessEnv }): PrepareResult {
  const env = o.env ?? process.env;
  try {
    const root = lowRunRoot(o.dataDir, env);
    mkdirSync(root, { recursive: true });
    const cmd = win32.join(root, 'cmd.exe');
    if (!lowCopy(win32.join(sys32(env), 'cmd.exe'), cmd, env)) return { why: 'the Low launcher could not be labelled (is this drive NTFS?)' };
    const bash = o.shell.sh ? prepareBash(root, o.shell.file, env) : undefined;
    // The data folder: "no read up" once (inherited by everything in it, now and later).
    if (!labelOf(o.dataDir, env).noReadUp && !hideFromLow(o.dataDir, env)) return { why: `${BRAND}'s data folder could not be labelled (is this drive NTFS?)` };
    for (const parts of LOW_READABLE) {
      const p = join(o.dataDir, ...parts);
      mkdirSync(p, { recursive: true });
      const l = labelOf(p, env);
      if (l.inherited || l.noReadUp) labelReadable(p, env);
    }
    // The proof: Low starts, and can't read a fresh file in the data folder.
    const marker = `sara-low-${randomUUID()}`;
    const probe = join(o.dataDir, `.sara-low-probe-${randomUUID().slice(0, 8)}`);
    writeFileSync(probe, `${marker}-secret`);
    let r;
    try {
      r = spawnSync(cmd, ['/d', '/s', '/c', `echo ${marker}-start& type "${probe}"`], { windowsHide: true, encoding: 'utf8', timeout: 20_000, cwd: root, env: { SystemRoot: env.SystemRoot ?? 'C:\\Windows', PATH: sys32(env) } });
    } finally {
      rmSync(probe, { force: true });
    }
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    if (!out.includes(`${marker}-start`)) return { why: 'a Low process could not be started' };
    const dataHidden = !out.includes(`${marker}-secret`);
    if (!dataHidden) return { why: 'a Low process could still read the data folder' };
    if (bash) {
      const b = spawnSync(bash.file, ['-c', `echo ${marker}-bash`], { windowsHide: true, encoding: 'utf8', timeout: 30_000, cwd: root, env: { SystemRoot: env.SystemRoot ?? 'C:\\Windows', PATH: `${bash.bin};${sys32(env)}` } });
      if (!String(b.stdout).includes(`${marker}-bash`)) return { why: `Git Bash did not start at Low (${String(b.stderr ?? '').trim().slice(0, 160) || `exit ${b.status}`})` };
    }
    return { low: { root, cmd, ...(bash ? { bash } : {}), dataHidden } };
  } catch (err) {
    return { why: (err as Error).message };
  }
}

/** Before each run: the Low bash.exe is still the original program (a Low command could have replaced it). */
export function checkLauncher(low: LowRun, env: NodeJS.ProcessEnv = process.env): void {
  if (low.bash) {
    const src = win32.join(low.bash.sourceBin, 'bash.exe');
    if (sha256File(low.bash.file) !== low.bash.sha || (existsSync(src) && sha256File(src) !== low.bash.sha)) {
      const sha = sha256File(src);
      rmSync(low.bash.file, { force: true });
      copyFileSync(src, low.bash.file);
      labelLow(low.bash.file, env);
      low.bash.sha = sha;
    }
  }
  if (!existsSync(low.cmd)) lowCopy(win32.join(sys32(env), 'cmd.exe'), low.cmd, env);
}

const labelled = new Set<string>();

/** The workspace (or a copy, or a temp folder) writable at Low: labelled once per process. */
export function ensureLow(dir: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const key = resolve(dir).toLowerCase();
  if (labelled.has(key)) return true;
  try {
    if (!lstatSync(dir).isDirectory() && !lstatSync(dir).isFile()) return false;
  } catch {
    return false;
  }
  const l = labelOf(dir, env);
  const ok = (l.level === 'low' && !l.inherited && (l.container || !statSync(dir).isDirectory())) || labelLow(dir, env);
  if (ok) labelled.add(key);
  return ok;
}

/** A folder Low may read but not change (a skill's own folder inside the data folder). */
export function ensureReadable(dir: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const l = labelOf(dir, env);
  if (!l.noReadUp) return true;
  return labelReadable(dir, env);
}

/**
 * The environment of a Low run: the private Git Bash programs first (never the original ones, which
 * can't start at Low), and npm's and pip's caches in the workspace (their usual places are Medium).
 */
export function lowRunEnv(env: Record<string, string>, low: LowRun, workspace: string): Record<string, string> {
  const out = { ...env };
  const pathKey = Object.keys(out).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  const parts = (out[pathKey] ?? '').split(';').filter(Boolean);
  const src = low.bash?.sourceBin.toLowerCase().replace(/\\+$/, '');
  const kept = parts.filter((p) => !src || p.toLowerCase().replace(/\\+$/, '') !== src);
  out[pathKey] = [...(low.bash ? [low.bash.bin] : []), ...kept].join(';');
  out.npm_config_cache ??= win32.join(workspace, '.npm');
  out.PIP_CACHE_DIR ??= win32.join(workspace, '.cache', 'pip');
  return out;
}
