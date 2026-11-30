// T142 (C29): file copies to servers whose shell is not sh. OpenSSH on Windows runs a command with
// cmd.exe or PowerShell (whichever the server's DefaultShell says); Linux, macOS and BSD run it with
// the user's POSIX shell. She asks once per server which one answers (SHELL_PROBE), keeps it on the
// server record, and builds the few commands a copy needs (does the path exist, is it a file or a
// folder, how big, make the parent folder) in that shell's own words, with the path quoted for it.
// The file bytes themselves go through the system `scp` (SFTP protocol on OpenSSH 8.7 and newer),
// which streams to and from disk: nothing is held in memory here.
import { en } from './i18n.ts';
import { SshError } from './ssh.ts';

export type RemoteShell = 'posix' | 'cmd' | 'powershell';

/**
 * One line every shell can run, answered differently by each:
 * sh:  `sara-probe %OS% .PSEdition` ($PSVersionTable is empty)
 * cmd: `sara-probe Windows_NT $PSVersionTable.PSEdition` (%OS% expands, $ means nothing)
 * PowerShell: three lines, `sara-probe`, `%OS%`, `Desktop` or `Core`.
 */
export const SHELL_PROBE = 'echo sara-probe %OS% $PSVersionTable.PSEdition';

/** The probe's output → the shell (undefined when nothing came back). */
export function parseShellProbe(stdout: string): RemoteShell | undefined {
  if (!/sara-probe/.test(stdout)) return undefined;
  if (/sara-probe[^\r\n]*\bWindows_NT\b/.test(stdout)) return 'cmd';
  if (/^sara-probe[ \t]*\r?\n%OS%[ \t]*(\r?\n|$)/m.test(stdout)) return 'powershell';
  return 'posix';
}

/** A Windows path with a drive letter (C:/… after cleaning). */
export const isDrivePath = (p: string): boolean => /^[A-Za-z]:\//.test(p);

/** Characters that never need quoting anywhere (the old T46 rule): such a path goes to scp as it is. */
const PLAIN = /^[A-Za-z0-9._/@+,=:-]+$/;

/**
 * A path on the server for a copy: any name (spaces, accents, other scripts), as long as it has no
 * control characters and no wildcards. Returns it cleaned: forward slashes, a leading ~/ dropped
 * (scp and every shell start in the home folder, so a relative path is the same thing), no
 * trailing slash, a Windows drive path as C:/…
 */
export function cleanRemotePath(input: unknown): string {
  let p = String(input ?? '').trim();
  if (!p || p.length > 1000) throw new SshError(en('Give the path on the server (up to 1,000 characters).'), 'BAD_PATH');
  if (/\p{Cc}/u.test(p)) throw new SshError(en('That server path has a line break or another control character in it.'), 'BAD_PATH');
  if (/[*?]/.test(p)) throw new SshError(en('Give one exact path on the server, without * or ? (copy several files as a folder, or one at a time).'), 'BAD_PATH');
  p = p.replace(/\\/g, '/');
  if (/^\/[A-Za-z]:(\/|$)/.test(p)) p = p.slice(1); // /C:/Users/… → C:/Users/…
  if (p === '~') p = '';
  else if (p.startsWith('~/')) p = p.slice(2);
  else if (p.startsWith('~')) throw new SshError(en('Another user’s home folder (~name) is not supported: give the full path.'), 'BAD_PATH');
  p = p.replace(/\/{2,}/g, '/');
  while (p.length > 1 && p.endsWith('/') && !/^[A-Za-z]:\/$/.test(p)) p = p.slice(0, -1);
  if (!p || p === '/' || p === '.' || /^[A-Za-z]:\/?$/.test(p) || /(^|\/)\.\.?$/.test(p)) {
    throw new SshError(en('Give the full path of the file or folder on the server, with its name (not the top or home folder itself).'), 'BAD_PATH');
  }
  if (p.startsWith('-')) throw new SshError(en('A server path cannot start with "-": put ./ in front of it.'), 'BAD_PATH');
  return p;
}

/** The folder a path is in ('' for a name in the home folder, or for a top folder like /srv). */
export function remoteParent(p: string): string {
  const i = p.lastIndexOf('/');
  if (i <= 0) return '';
  const parent = p.slice(0, i);
  return /^[A-Za-z]:$/.test(parent) ? '' : parent;
}

export const remoteBase = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** cmd.exe: inside double quotes everything is literal except % (and " itself, which Windows names never have). */
function cmdq(p: string): string {
  if (/["%]/.test(p)) throw new SshError(en('On a Windows server with cmd.exe, a path with % or " in it cannot be used: rename it, or use ssh_run.'), 'BAD_PATH');
  return `"${p.replace(/\//g, '\\')}"`;
}

/**
 * PowerShell: the path as Base64 text decoded on the server. powershell.exe -c rebuilds its command
 * line from parsed arguments (double quotes vanish, runs of spaces become one), so no quoting of the
 * name itself would survive every case; Base64 has only letters, digits and + / =.
 */
const psq = (p: string) => `[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(p, 'utf8').toString('base64')}'))`;

/**
 * The command that says what is at a path (a file and its size, a folder and the size of everything
 * in it, or nothing), making the parent folder first when `mkParent` is set.
 */
export function statCommand(shell: RemoteShell, path: string, mkParent = false): string {
  const parent = mkParent ? remoteParent(path) : '';
  if (shell === 'cmd') {
    const q = cmdq(path);
    const mk = parent ? `(if not exist ${cmdq(`${parent}/`)} mkdir ${cmdq(parent)}) 2>nul & ` : '';
    // %~aF is the attributes (d… for a folder, empty when nothing is there), %~zF the size.
    return `${mk}for %F in (${q}) do @echo sara-attr:%~aF:%~zF& for /r ${q} %G in (*) do @echo sara-f:%~zG`;
  }
  if (shell === 'powershell') {
    const mk = parent ? `$null=[IO.Directory]::CreateDirectory(${psq(parent)});` : '';
    return `$ErrorActionPreference='SilentlyContinue';${mk}$p=${psq(path)};$i=Get-Item -LiteralPath $p -Force;if(-not $i){'sara-none'}elseif($i.PSIsContainer){'sara-dir:'+[long](Get-ChildItem -LiteralPath $p -Recurse -File -Force|Measure-Object -Property Length -Sum).Sum}else{'sara-file:'+$i.Length}`;
  }
  const mk = parent ? `mkdir -p -- ${sh(parent)} 2>/dev/null; ` : '';
  return `${mk}p=${sh(path)}; if [ -d "$p" ]; then echo "sara-dir:$(du -sk -- "$p" 2>/dev/null | cut -f1)k"; elif [ -f "$p" ]; then echo "sara-file:$(wc -c < "$p" | tr -d ' ')"; elif [ -e "$p" ]; then echo sara-other; else echo sara-none; fi`;
}

export interface RemoteStat {
  kind: 'file' | 'dir' | 'none' | 'other';
  bytes: number;
}

/** statCommand's output → what is there (undefined when the answer is not one of ours). */
export function parseStat(shell: RemoteShell, stdout: string): RemoteStat | undefined {
  if (shell === 'cmd') {
    const a = /sara-attr:([^:\r\n]*):(\d*)/.exec(stdout);
    if (!a) return undefined;
    if (!a[1].trim()) return { kind: 'none', bytes: 0 };
    if (a[1].startsWith('d')) return { kind: 'dir', bytes: [...stdout.matchAll(/sara-f:(\d+)/g)].reduce((n, m) => n + Number(m[1]), 0) };
    return { kind: 'file', bytes: Number(a[2] || 0) };
  }
  if (/sara-none/.test(stdout)) return { kind: 'none', bytes: 0 };
  if (/sara-other/.test(stdout)) return { kind: 'other', bytes: 0 };
  const d = /sara-dir:(\d*)(k?)/.exec(stdout);
  if (d) return { kind: 'dir', bytes: Number(d[1] || 0) * (d[2] ? 1024 : 1) };
  const f = /sara-file:\s*(\d+)/.exec(stdout);
  if (f) return { kind: 'file', bytes: Number(f[1]) };
  return undefined;
}

/** How the local scp talks to the server: SFTP (8.7+, default from 9.0) or the old scp protocol. */
export type ScpProtocol = 'sftp' | 'scp';

/** `ssh -V` → the protocol scp will use (undefined when the version can't be read). */
export function scpProtocolOf(versionText: string): { protocol: ScpProtocol; flag?: string } | undefined {
  const m = /OpenSSH_(?:for_Windows_)?(\d+)\.(\d+)/.exec(versionText);
  if (!m) return undefined;
  const v = Number(m[1]) * 100 + Number(m[2]);
  if (v >= 807) return { protocol: 'sftp', flag: '-s' };
  return { protocol: 'scp' };
}

/**
 * The server side of an scp argument (what follows user@host:).
 * - SFTP: no shell sees the path. A Windows drive path is written /C:/… (the SFTP form), and a
 *   download's source is a pattern scp expands, so [ and ] are escaped.
 * - The old scp protocol: the server's shell reads the path, so it is quoted for that shell
 *   (Windows OpenSSH starts scp.exe with the C runtime's rules: double quotes).
 * A path of plain characters goes as it is either way.
 */
export function scpRemoteArg(shell: RemoteShell, protocol: ScpProtocol | undefined, path: string, source: boolean): string {
  const p = shell !== 'posix' && isDrivePath(path) ? `/${path}` : path;
  if (PLAIN.test(p)) return p;
  if (protocol === 'sftp') return source ? p.replace(/[[\]\\]/g, (c) => `\\${c}`) : p;
  if (protocol === 'scp') {
    if (shell === 'posix') return sh(p);
    if (p.includes('"')) throw new SshError(en('That server path has a " in it, which Windows cannot copy.'), 'BAD_PATH');
    return `"${p}"`;
  }
  throw new SshError(en('This computer’s scp is too old to copy names with spaces or other special characters (OpenSSH 8.7 or newer can). Use a plain name, or ssh_run.'), 'BAD_PATH');
}
