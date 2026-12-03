// G15 (T122): a project's workspace on another machine.
//
// One seam under the existing file and command tools, not a second tool set: a workspace's folder
// on this computer stays where it always was (data/workspaces/<name>), and when the owner says the
// project "runs on" one of his SSH servers (src/ssh.ts, her own key, the approved host key) or a
// Docker container, every file operation inside that folder (src/tools/workspace-fs.ts) and every
// command run there (runCommand in src/tools/sandbox.ts: shell, start_job, git, tests) goes to that
// machine instead. Paths are checked the same way (resolveInside here, and again on the other side:
// nothing resolves outside the folder there, through links included); approvals, the safety layer
// and the timeline are unchanged. Undo: before a change she takes a snapshot there (file hashes, the
// contents kept on that machine in ~/.cache/sara-workspaces), listed here like any other snapshot.
//
// The other machine needs a POSIX shell with stat, readlink, find, xargs, sha256sum and tar
// (any Linux, Git Bash, BusyBox). Paid cloud sandboxes are not offered (no paid services).
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { writeFileAtomic } from './fs-util.ts';
import { privateLocalOn } from './net-guard.ts';
import type { SshManager } from './ssh.ts';
import type { RunOptions, RunResult } from './tools/sandbox.ts';
import { ToolError } from './tools/types.ts';
import { WORKSPACE_NAME_RE } from './tools/workspace.ts';

export type HostKind = 'ssh' | 'docker';
export interface HostConfig {
  kind: HostKind;
  /** ssh: the server's id in src/ssh.ts. */
  server?: string;
  /** docker: a running container's name or id. */
  container?: string;
  /** docker: the engine program (docker, default, or podman). */
  engine?: 'docker' | 'podman';
  /** The workspace folder there (absolute, or ~/…). */
  dir: string;
}

/** How one command line reaches the other machine: a program here that runs it there, stdin and all. */
export interface HostTransport {
  kind: HostKind;
  label: string;
  argv(cmdline: string): { file: string; args: string[]; env?: Record<string, string> };
  /**
   * T181: a program here that keeps a local port forward open to a port on that machine's
   * 127.0.0.1 (ssh -N -L) until it is ended. Absent: that machine can't forward (Docker).
   */
  forward?(localPort: number, remotePort: number): { file: string; args: string[]; env?: Record<string, string> };
}

/** Quotes one argument for a POSIX shell. */
export const shq = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

const FILE = 'workspace-hosts.json';
const CONTAINER_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
/** System folders a workspace may never be (or be inside): an Undo removes files that came later. */
const SYSTEM_DIR = /^\/(etc|boot|usr|bin|sbin|lib|lib32|lib64|proc|sys|dev|run|var\/lib|var\/run)(\/|$)/;

/** The folder as given, checked: absolute or ~/…, plain, never a system folder or a top folder. */
export function cleanHostDir(raw: unknown): string {
  const d = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!d || d.length > 500 || /[\0\r\n]/.test(d)) throw new ToolError('Give the folder there, for example /home/me/app or ~/app.');
  if (!d.startsWith('/') && !d.startsWith('~/')) throw new ToolError('The folder there must be a full path (/home/me/app) or start with ~/ (~/app).');
  const parts = d.split('/').filter(Boolean);
  if (parts.some((p) => p === '.' || p === '..')) throw new ToolError('The folder there may not contain . or .. parts.');
  if (SYSTEM_DIR.test(d) || (d.startsWith('/') && parts.length < 2) || (d.startsWith('~/') && parts.length < 2) || /^\/(home|root|srv|opt|var|tmp|mnt|media|Users)$/.test(`/${parts[0]}`) && parts.length < 2) {
    throw new ToolError('Pick a project folder there (for example /home/me/app or ~/app), not a system or top-level folder.');
  }
  return d;
}

/** A config from a request or the file, checked (throws ToolError). */
export function cleanHostConfig(raw: unknown, servers?: (id: string) => boolean): HostConfig {
  const r = (raw ?? {}) as Record<string, unknown>;
  const dir = cleanHostDir(r.dir);
  if (r.kind === 'ssh') {
    const server = String(r.server ?? '');
    if (!/^[a-z0-9-]{1,64}$/i.test(server) || (servers && !servers(server))) throw new ToolError('Pick one of your servers over SSH.');
    return { kind: 'ssh', server, dir };
  }
  if (r.kind === 'docker') {
    const container = String(r.container ?? '').trim();
    if (!CONTAINER_RE.test(container)) throw new ToolError('Give the name of a running container (letters, digits, - _ .).');
    return { kind: 'docker', container, ...(r.engine === 'podman' ? { engine: 'podman' as const } : {}), dir };
  }
  throw new ToolError('Unknown kind of workspace machine.');
}

/** Every workspace's machine in one space: { workspace name: config } (absent = this computer). */
export function readHosts(base: string): Record<string, HostConfig> {
  try {
    const raw = JSON.parse(readFileSync(join(base, FILE), 'utf8')) as { hosts?: Record<string, unknown> };
    const out: Record<string, HostConfig> = {};
    for (const [ws, c] of Object.entries(raw.hosts ?? {})) {
      if (!WORKSPACE_NAME_RE.test(ws)) continue;
      try {
        out[ws] = cleanHostConfig(c);
      } catch {
        /* a broken line is ignored: that workspace stays on this computer */
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** Sets (or with null clears) one workspace's machine. */
export function saveHost(base: string, ws: string, cfg: HostConfig | null): void {
  if (!WORKSPACE_NAME_RE.test(ws)) throw new ToolError(`Invalid workspace name: ${ws}`);
  const all = readHosts(base);
  if (cfg) all[ws] = cfg;
  else delete all[ws];
  mkdirSync(base, { recursive: true });
  writeFileAtomic(join(base, FILE), JSON.stringify({ hosts: all }, null, 2), 0o600);
  hosts.clear();
  configs.clear();
}

/** Her SSH key on one of the owner's servers (src/ssh.ts decides whether it may connect). */
export function sshTransport(ssh: SshManager, id: string): HostTransport {
  const s = ssh.get(id);
  return { kind: 'ssh', label: s.name, argv: (cmdline) => ssh.workspaceArgv(id, cmdline), forward: (localPort, remotePort) => ssh.workspaceForwardArgv(id, localPort, remotePort) };
}

const ENGINE_ENV = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'TEMP', 'TMP', 'TMPDIR', 'XDG_RUNTIME_DIR', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'DOCKER_CERT_PATH', 'DOCKER_TLS_VERIFY', 'CONTAINER_HOST', 'CONTAINER_CONNECTION'];

/** A running container on the Docker (or Podman) host this computer's engine talks to. */
export function dockerTransport(container: string, engine: 'docker' | 'podman' = 'docker'): HostTransport {
  const env: Record<string, string> = {};
  for (const k of ENGINE_ENV) if (process.env[k] !== undefined) env[k] = process.env[k] as string;
  return {
    kind: 'docker',
    label: container,
    argv: (cmdline) => {
      // Private local mode: only an engine on this computer (a DOCKER_HOST elsewhere is refused).
      const at = env.DOCKER_HOST ?? env.CONTAINER_HOST ?? '';
      if (privateLocalOn() && at && !/^(unix|npipe):|^(tcp|ssh|https?):\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(at)) throw new ToolError(`Blocked by private local mode: the container engine at ${at} is not on this computer.`);
      return { file: engine, args: ['exec', '-i', container, 'sh', '-c', cmdline], env };
    },
  };
}

// ---------- the registry: which local workspace folders live elsewhere ----------

interface Space {
  wsRoot: string;
  base: string;
  ssh?: () => SshManager | undefined;
  /** Tests: the transport for a config (default: ssh / docker as configured). */
  transport?: (cfg: HostConfig) => HostTransport;
}
const spaces = new Map<string, Space>();
const hosts = new Map<string, WorkspaceHost>();
const configs = new Map<string, { mtimeMs: number; at: number; hosts: Record<string, HostConfig> }>();

/** Called once per space that has coding workspaces (src/main.ts): `base` holds its workspaces/. */
export function registerWorkspaceHosts(base: string, deps: { ssh?: () => SshManager | undefined; transport?: (cfg: HostConfig) => HostTransport } = {}): void {
  const dir = join(base, 'workspaces');
  mkdirSync(dir, { recursive: true });
  const wsRoot = realpathSync(dir);
  spaces.set(wsRoot, { wsRoot, base, ...deps });
  hosts.clear();
}

/** Tests. */
export function unregisterWorkspaceHosts(base?: string): void {
  if (!base) spaces.clear();
  else for (const [k, s] of spaces) if (s.base === base) spaces.delete(k);
  hosts.clear();
  configs.clear();
}

function hostsOf(space: Space): Record<string, HostConfig> {
  const file = join(space.base, FILE);
  const now = Date.now();
  const c = configs.get(file);
  if (c && now - c.at < 1000) return c.hosts;
  let mtimeMs = -1;
  try {
    mtimeMs = statSync(file).mtimeMs;
  } catch {
    /* none: every workspace is on this computer */
  }
  if (c && c.mtimeMs === mtimeMs) {
    c.at = now;
    return c.hosts;
  }
  const h = mtimeMs < 0 ? {} : readHosts(space.base);
  configs.set(file, { mtimeMs, at: now, hosts: h });
  return h;
}

/** The workspace's config in the space that holds `base` (or undefined: this computer). */
export function hostConfigOf(base: string, ws: string): HostConfig | undefined {
  for (const s of spaces.values()) if (s.base === base) return hostsOf(s)[ws];
  return readHosts(base)[ws];
}

/**
 * The other machine a local path's workspace lives on, or undefined when it is on this computer
 * (the common case: no space registered, no file, or no line for that workspace).
 */
export function hostFor(localPath: string): WorkspaceHost | undefined {
  if (!spaces.size || !localPath) return undefined;
  for (const space of spaces.values()) {
    const rel = relative(space.wsRoot, localPath);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) continue;
    const name = rel.split(sep)[0];
    const cfg = hostsOf(space)[name];
    if (!cfg) return undefined;
    const key = `${space.wsRoot}|${name}|${JSON.stringify(cfg)}`;
    let h = hosts.get(key);
    if (!h) {
      h = new WorkspaceHost(transportFor(space, cfg), join(space.wsRoot, name), cfg.dir, name);
      hosts.set(key, h);
    }
    return h;
  }
  return undefined;
}

function transportFor(space: Space | undefined, cfg: HostConfig): HostTransport {
  if (space?.transport) return space.transport(cfg);
  if (cfg.kind === 'docker') return dockerTransport(cfg.container!, cfg.engine);
  const m = space?.ssh?.();
  if (!m) throw new ToolError('This workspace runs on a server over SSH, and servers over SSH are not available here.');
  try {
    return sshTransport(m, cfg.server!);
  } catch {
    throw new ToolError('This workspace runs on a server over SSH that is no longer in your list. Pick another in the project’s settings.');
  }
}

const spaceOf = (base: string): Space | undefined => [...spaces.values()].find((s) => s.base === base);

/** What the project dialog shows: each workspace's machine and the servers that can take one. */
export function workspaceHostsView(base: string, ssh?: SshManager): { hosts: Record<string, HostConfig & { label: string }>; servers: { id: string; name: string; ready: boolean }[] } {
  const space = spaceOf(base);
  const all = space ? hostsOf(space) : readHosts(base);
  const servers = ssh ? ssh.list().map((s) => ({ id: s.id, name: s.name, ready: ssh.view(s).ready && Boolean(s.key) })) : [];
  const out: Record<string, HostConfig & { label: string }> = {};
  for (const [ws, c] of Object.entries(all)) out[ws] = { ...c, label: c.kind === 'ssh' ? (servers.find((x) => x.id === c.server)?.name ?? c.server ?? '') : (c.container ?? '') };
  return { hosts: out, servers };
}

/**
 * Sets where a workspace runs (the project dialog). `kind: 'local'` puts it back on this computer.
 * Another machine is tried first: it must answer, the folder is made there when missing, and the
 * commands the tools need must exist; only then is it saved. Files are not moved either way.
 */
export async function setWorkspaceHost(base: string, ws: string, raw: Record<string, unknown>, ssh?: SshManager): Promise<{ host: (HostConfig & { label: string }) | null; root?: string; system?: string }> {
  if (!WORKSPACE_NAME_RE.test(ws)) throw new ToolError(`Invalid workspace name: ${ws}`);
  if (raw.kind === 'local' || raw.kind === null || raw.kind === undefined) {
    saveHost(base, ws, null);
    return { host: null };
  }
  const space = spaceOf(base);
  const cfg = cleanHostConfig(raw, (id) => Boolean(ssh?.list().some((s) => s.id === id)) || Boolean(space?.transport));
  if (cfg.kind === 'ssh' && ssh && !space?.transport) {
    const s = ssh.get(cfg.server!);
    if (!s.key) throw new ToolError(`${s.name} has no key of mine yet: connect it first in Settings → Projects & building → Servers over SSH.`);
  }
  const probe = new WorkspaceHost(transportFor(space, cfg), join(space?.wsRoot ?? join(base, 'workspaces'), ws), cfg.dir, ws);
  const c = await probe.check(AbortSignal.timeout(40_000));
  if (c.missing.length) throw new ToolError(`${probe.label} is missing commands the workspace needs: ${c.missing.join(', ')}.`);
  saveHost(base, ws, cfg);
  return { host: { ...cfg, label: probe.label }, root: c.root, system: c.system };
}

/** T181: does any workspace run on another machine? (delegate_task is offered for those.) */
export function remoteWorkspacesExist(): boolean {
  for (const s of spaces.values()) if (Object.keys(hostsOf(s)).length) return true;
  return false;
}

/** "runs on <host>" for a local workspace folder, or undefined on this computer (never throws). */
export function hostLabel(localPath: string): string | undefined {
  try {
    return hostFor(localPath)?.label;
  } catch {
    return undefined;
  }
}

// ---------- talking to the other machine ----------

export interface HostStats {
  size: number;
  mtimeMs: number;
  ctimeMs: number;
  mode: number;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}
export interface HostDirent {
  name: string;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

const notFound = (p: string) => Object.assign(new Error(`ENOENT: no such file or directory, '${p}'`), { code: 'ENOENT' });

function statsOf(type: string, size: number, mtime: number, mode: number): HostStats {
  const t = type === 'regular file' || type === 'regular empty file' ? 'f' : type === 'directory' ? 'd' : type === 'symbolic link' ? 'l' : 'o';
  return { size, mtimeMs: mtime * 1000, ctimeMs: mtime * 1000, mode, isFile: () => t === 'f', isDirectory: () => t === 'd', isSymbolicLink: () => t === 'l' };
}

/** One `%F|%s|%Y|%a|%n` line from stat. */
function parseStat(line: string): { name: string; st: HostStats } | undefined {
  const m = /^([^|]+)\|(\d+)\|([\d.]+)\|([0-7]+)(?:\|(.*))?$/.exec(line);
  if (!m) return undefined;
  return { name: m[5] ?? '', st: statsOf(m[1], Number(m[2]), Number(m[3]), parseInt(m[4], 8)) };
}

/** Folders a whole-tree listing does not go into (listed on their own when asked for). */
const PRUNE = ['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.next', '.cache', 'target', '.gradle'];
const findPrune = (names: string[]) => `\\( -type d \\( ${names.map((n) => `-name ${shq(n)}`).join(' -o ')} \\) -prune \\)`;

/**
 * Prepended to every operation: the workspace folder (argument 1, ~ expanded), its real path, and
 * `guard`, which refuses a path whose nearest existing part resolves outside it (links included).
 * T181: its own variables start with _g, so a script's counters (n, m, x in snapRestore) survive it.
 */
const HELPER = `R=$1; shift
case "$R" in "~/"*) R="$HOME/\${R#\\~/}";; esac
ROOT=$(readlink -f -- "$R" 2>/dev/null) && [ -d "$ROOT" ] || { echo "sara: the workspace folder is missing" >&2; exit 90; }
S='%F|%s|%.9Y|%a'; stat -c '%.9Y' "$ROOT" >/dev/null 2>&1 || S='%F|%s|%Y|%a'
at() { if [ -n "$1" ]; then P="$ROOT/$1"; else P="$ROOT"; fi; }
guard() { _gp=$1; while [ ! -e "$_gp" ] && [ ! -L "$_gp" ]; do _gn=$(dirname -- "$_gp"); [ "$_gn" = "$_gp" ] && break; _gp=$_gn; done; _gr=$(readlink -f -- "$_gp" 2>/dev/null) || _gr=$_gp; case "$_gr" in "$ROOT"|"$ROOT"/*) return 0;; esac; echo "sara: outside the workspace" >&2; return 1; }
`;

export const OPS = {
  stat: `at "$1"; guard "$P" || exit 91; if [ -e "$P" ]; then stat -L -c "$S" "$P"; elif [ -L "$P" ]; then stat -c "$S" "$P"; else echo N; fi`,
  lstat: `at "$1"; guard "$(dirname -- "$P")" || exit 91; if [ -e "$P" ] || [ -L "$P" ]; then stat -c "$S" "$P"; else echo N; fi`,
  read: `at "$1"; guard "$P" || exit 91; [ -f "$P" ] || { echo N; exit 0; }; stat -L -c "$S" "$P" && cat -- "$P"`,
  write: `at "$1"; guard "$P" || exit 91; [ -d "$P" ] && { echo "sara: that is a folder" >&2; exit 92; }; mkdir -p -- "$(dirname -- "$P")" && guard "$P" || exit 91; cat > "$P" && stat -L -c "$S" "$P"`,
  mkdir: `at "$1"; guard "$P" || exit 91; mkdir -p -- "$P" && guard "$P" || exit 91`,
  ls: `at "$1"; guard "$P" || exit 91; [ -d "$P" ] || exit 2; cd -- "$P" || exit 2; stat -c "$S|%n" -- * .[!.]* ..?* 2>/dev/null; exit 0`,
  tree: `at "$1"; guard "$P" || exit 91; [ -d "$P" ] || exit 2; cd -- "$P" || exit 2; find . -mindepth 1 ${findPrune(PRUNE)} -exec stat -c "$S|%n" {} + -o -exec stat -c "$S|%n" {} + 2>/dev/null | head -n 50001; exit 0`,
  tar: `at "$1"; guard "$P" || exit 91; cd -- "$P" || exit 2; find . ${findPrune([...PRUNE, 'dist', 'build'])} -o -type f -size -1000k -print 2>/dev/null | head -n 20000 | tar -cf - -T - 2>/dev/null | head -c 60000000; exit 0`,
  snapTake: `O=$1; case "$O" in "~/"*) O="$HOME/\${O#\\~/}";; esac
mkdir -p -- "$O/objects" || exit 93
cd -- "$ROOT" || exit 90
L="$O/list.$$"; H="$O/sha.$$"
find . ${findPrune(['.git', ...PRUNE.slice(1)])} -o -type f -size -51200k -print > "$L" 2>/dev/null
tr '\\n' '\\0' < "$L" | xargs -0 -r sha256sum > "$H" 2>/dev/null
echo "#sha"; cat "$H"
echo "#stat"; tr '\\n' '\\0' < "$L" | xargs -0 -r stat -c '%s|%a|%n' 2>/dev/null
while IFS= read -r line; do case "$line" in '\\'*) continue;; esac; h=\${line%% *}; f=\${line#* }; f=\${f#\\*}; f=\${f# }; if [ ! -f "$O/objects/$h" ]; then cp -- "$f" "$O/objects/$h.t" && mv -f -- "$O/objects/$h.t" "$O/objects/$h"; fi; done < "$H"
rm -f -- "$L" "$H"`,
  snapRestore: `O=$1; case "$O" in "~/"*) O="$HOME/\${O#\\~/}";; esac
cd -- "$ROOT" || exit 90
n=0; m=0; x=0
while IFS= read -r line; do
  op=\${line%% *}; rest=\${line#* }
  case "$op" in
    C) h=\${rest%% *}; rest=\${rest#* }; md=\${rest%% *}; f=\${rest#* }; at "$f"; guard "$P" || { x=$((x+1)); continue; }
       mkdir -p -- "$(dirname -- "$P")" && guard "$P" || { x=$((x+1)); continue; }
       [ -L "$P" ] && rm -f -- "$P"
       if cp -- "$O/objects/$h" "$P"; then chmod "$md" "$P" 2>/dev/null; n=$((n+1)); else x=$((x+1)); fi;;
    D) at "$rest"; guard "$(dirname -- "$P")" || { x=$((x+1)); continue; }; if [ -L "$P" ] || [ ! -e "$P" ]; then continue; fi; rm -f -- "$P" && m=$((m+1));;
  esac
done
echo "#done $n $m $x"`,
  snapPrune: `O=$1; case "$O" in "~/"*) O="$HOME/\${O#\\~/}";; esac
[ -d "$O/objects" ] || exit 0; cat > "$O/live.$$"; cd -- "$O/objects" || exit 0
for h in *; do case "$h" in *.t) rm -f -- "$h"; continue;; esac; grep -qx -- "$h" "$O/live.$$" || rm -f -- "$h"; done; rm -f -- "$O/live.$$"`,
};

export interface ExecOut {
  code: number | null;
  stdout: Buffer;
  stderr: string;
  timedOut: boolean;
}

interface SpawnOpts {
  input?: string | Uint8Array;
  timeoutMs: number;
  signal?: AbortSignal;
  maxBytes: number;
  onData?: (b: Buffer) => void;
  onSpawn?: (pid: number) => void;
  onStdin?: RunOptions['onStdin'];
  /** Stdout and stderr in one buffer, as they come (commands). */
  combined?: boolean;
  /** Called when the call is stopped (timeout or abort) before the local program is ended. */
  onKill?: () => void;
}

function spawnHost(t: HostTransport, cmdline: string, o: SpawnOpts): Promise<ExecOut & { truncated: boolean }> {
  return new Promise((resolve) => {
    let a: ReturnType<HostTransport['argv']>;
    try {
      a = t.argv(cmdline);
    } catch (err) {
      resolve({ code: null, stdout: Buffer.alloc(0), stderr: (err as Error).message, timedOut: false, truncated: false });
      return;
    }
    const keepIn = o.input !== undefined || Boolean(o.onStdin);
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(a.file, a.args, { shell: false, windowsHide: true, stdio: [keepIn ? 'pipe' : 'ignore', 'pipe', 'pipe'], ...(a.env ? { env: a.env } : {}) });
    } catch (err) {
      resolve({ code: null, stdout: Buffer.alloc(0), stderr: (err as Error).message, timedOut: false, truncated: false });
      return;
    }
    if (child.pid) o.onSpawn?.(child.pid);
    const out: Buffer[] = [];
    let size = 0;
    let truncated = false;
    let err = '';
    const take = (b: Buffer) => {
      o.onData?.(b);
      if (size >= o.maxBytes) {
        truncated = true;
        return;
      }
      out.push(b.subarray(0, o.maxBytes - size));
      size += b.length;
    };
    child.stdout!.on('data', take);
    child.stderr!.on('data', (b: Buffer) => {
      if (o.combined) take(b);
      else if (err.length < 100_000) err += b.toString('utf8');
    });
    if (child.stdin) {
      const input = child.stdin;
      input.on('error', () => {});
      if (o.onStdin)
        o.onStdin({
          write: (text) => {
            if (!input.writable || input.destroyed) return false;
            input.write(text);
            return true;
          },
          end: () => {
            if (!input.destroyed) input.end();
          },
        });
      else input.end(o.input);
    }
    let timedOut = false;
    let done = false;
    const kill = () => {
      try {
        o.onKill?.();
      } catch {
        /* best effort */
      }
      try {
        child.kill('SIGKILL');
      } catch {
        /* gone */
      }
    };
    const timer = o.timeoutMs > 0 && Number.isFinite(o.timeoutMs) ? setTimeout(() => {
      timedOut = true;
      kill();
    }, o.timeoutMs) : undefined;
    const onAbort = () => kill();
    o.signal?.addEventListener('abort', onAbort, { once: true });
    if (o.signal?.aborted) kill();
    const finish = (code: number | null, extra = '') => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', onAbort);
      resolve({ code, stdout: Buffer.concat(out), stderr: err + extra, timedOut, truncated });
    };
    child.on('error', (e) => finish(null, `Failed to start ${a.file}: ${e.message}`));
    child.on('close', (code) => finish(code));
    // The program here ended but something it started still holds the output open: stop waiting.
    child.on('exit', (code) => {
      const grace = setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        finish(code);
      }, 3000);
      grace.unref?.();
    });
  });
}

/** Turns a failed connection into words (ssh's 255, the engine's 125-127) or undefined. */
function reachProblem(t: HostTransport, r: ExecOut): string | undefined {
  const last = r.stderr.replace(/\r/g, '').trim().split('\n').filter(Boolean).at(-1)?.slice(0, 300) ?? '';
  if (r.code === null) return `Couldn't reach ${t.label}${last ? `: ${last}` : ''}.`;
  if (t.kind === 'ssh' && r.code === 255) return `Couldn't reach ${t.label} over SSH${last ? `: ${last}` : ''}.`;
  if (t.kind === 'docker' && (r.code === 125 || r.code === 126 || r.code === 127) && /container|daemon|docker|podman|not found|no such/i.test(r.stderr)) return `Couldn't use the container ${t.label}${last ? `: ${last}` : ''}.`;
  return undefined;
}

const TTL = 3000;

/** A remote snapshot's file list (src/snapshots.ts keeps it as a manifest here). */
export interface RemoteEntry {
  hash: string;
  size: number;
  mode: number;
}

export class WorkspaceHost {
  readonly transport: HostTransport;
  /** The workspace folder on this computer (data/workspaces/<name>). */
  readonly localRoot: string;
  /** The folder there, as configured. */
  readonly dir: string;
  readonly workspace: string;
  #stats = new Map<string, { st: HostStats | null; at: number }>();
  /** What a folder listing said of each entry (lstat: a link as a link). */
  #lstats = new Map<string, { st: HostStats | null; at: number }>();
  #dirs = new Map<string, { entries: HostDirent[]; at: number }>();
  #files = new Map<string, { buf: Buffer; at: number }>();

  constructor(transport: HostTransport, localRoot: string, dir: string, workspace: string) {
    this.transport = transport;
    this.localRoot = localRoot;
    this.dir = dir;
    this.workspace = workspace;
  }

  get kind(): HostKind {
    return this.transport.kind;
  }
  get label(): string {
    return this.transport.label;
  }

  /** The path inside the workspace ("/"-separated, "" for the folder itself); throws when outside. */
  rel(localPath: string): string {
    const r = relative(this.localRoot, localPath);
    if (r.startsWith('..') || isAbsolute(r)) throw new ToolError(`Path "${localPath}" is outside the workspace.`);
    return r.split(sep).join('/');
  }
  /** Where that path is on the other machine (for messages and git -C). */
  remotePath(localPath: string): string {
    const r = this.rel(localPath);
    return r ? `${this.dir}/${r}` : this.dir;
  }

  /** Forget what was read (a command ran there, or time passed). */
  invalidate(): void {
    this.#stats.clear();
    this.#lstats.clear();
    this.#dirs.clear();
    this.#files.clear();
  }

  /** Runs one operation there: the helper, then `script`, with the folder and `args`. */
  async op(script: string, args: string[], o: { input?: string | Uint8Array; timeoutMs?: number; signal?: AbortSignal; maxBytes?: number } = {}): Promise<ExecOut> {
    const cmdline = `sh -c ${shq(HELPER + script)} sara ${[this.dir, ...args].map(shq).join(' ')}`;
    const r = await spawnHost(this.transport, cmdline, { timeoutMs: o.timeoutMs ?? 60_000, maxBytes: o.maxBytes ?? 64_000_000, ...(o.input !== undefined ? { input: o.input } : {}), ...(o.signal ? { signal: o.signal } : {}) });
    const reach = reachProblem(this.transport, r);
    if (reach) throw new ToolError(reach);
    if (r.timedOut) throw new ToolError(`${this.label} took too long to answer.`);
    if (r.code === 90) throw new ToolError(`The workspace folder ${this.dir} is missing on ${this.label}.`);
    if (r.code === 91) throw new ToolError(`That path resolves outside the workspace on ${this.label}.`);
    return r;
  }

  #fresh<T extends { at: number }>(m: Map<string, T>, k: string): T | undefined {
    const v = m.get(k);
    if (v && Date.now() - v.at < TTL) return v;
    if (v) m.delete(k);
    return undefined;
  }

  async stat(localPath: string, follow = true): Promise<HostStats> {
    const rel = this.rel(localPath);
    const c = this.#fresh(follow ? this.#stats : this.#lstats, rel);
    if (c) {
      if (!c.st) throw notFound(localPath);
      return c.st;
    }
    const r = await this.op(follow ? OPS.stat : OPS.lstat, [rel], { timeoutMs: 30_000 });
    const line = r.stdout.toString('utf8').split('\n')[0]?.trim() ?? '';
    const p = parseStat(line);
    if (follow) this.#stats.set(rel, { st: p?.st ?? null, at: Date.now() });
    if (!p) throw notFound(localPath);
    return p.st;
  }

  async readFile(localPath: string, signal?: AbortSignal): Promise<Buffer> {
    const rel = this.rel(localPath);
    const c = this.#fresh(this.#files, rel);
    if (c) return c.buf;
    const r = await this.op(OPS.read, [rel], { timeoutMs: 120_000, ...(signal ? { signal } : {}) });
    const nl = r.stdout.indexOf(10);
    const head = r.stdout.subarray(0, nl < 0 ? r.stdout.length : nl).toString('utf8').trim();
    const p = parseStat(head);
    if (!p || !p.st.isFile()) {
      this.#stats.set(rel, { st: null, at: Date.now() });
      throw notFound(localPath);
    }
    const buf = Buffer.from(r.stdout.subarray(nl + 1));
    this.#stats.set(rel, { st: p.st, at: Date.now() });
    this.#files.set(rel, { buf, at: Date.now() });
    return buf;
  }

  async writeFile(localPath: string, data: string | Uint8Array): Promise<void> {
    const rel = this.rel(localPath);
    if (!rel) throw new ToolError('That is the workspace folder itself.');
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);
    this.#dirs.clear();
    this.#lstats.clear();
    this.#files.delete(rel);
    this.#stats.delete(rel);
    const r = await this.op(OPS.write, [rel], { input: buf, timeoutMs: 120_000 });
    if (r.code === 92) throw Object.assign(new Error(`EISDIR: illegal operation on a directory, '${localPath}'`), { code: 'EISDIR' });
    if (r.code !== 0) throw new ToolError(`Couldn't write ${rel} on ${this.label}: ${r.stderr.trim().split('\n').at(-1)?.slice(0, 200) || `exit code ${r.code}`}`);
    const p = parseStat(r.stdout.toString('utf8').trim().split('\n').at(-1) ?? '');
    if (p) this.#stats.set(rel, { st: p.st, at: Date.now() });
    this.#files.set(rel, { buf, at: Date.now() });
  }

  async mkdir(localPath: string): Promise<void> {
    const rel = this.rel(localPath);
    this.#dirs.clear();
    this.#lstats.clear();
    this.#stats.delete(rel);
    const r = await this.op(OPS.mkdir, [rel], { timeoutMs: 30_000 });
    if (r.code !== 0) throw new ToolError(`Couldn't make the folder ${rel || '.'} on ${this.label}.`);
  }

  /**
   * One folder's entries. The first look at a folder lists everything under it in one call (big
   * regenerable folders such as node_modules and .git are listed on their own when asked for), so
   * a walk (find_files, search) costs one round trip, not one per folder.
   */
  async readdir(localPath: string): Promise<HostDirent[]> {
    const rel = this.rel(localPath);
    const c = this.#fresh(this.#dirs, rel);
    if (c) return c.entries;
    const r = await this.op(OPS.tree, [rel], { timeoutMs: 120_000 });
    if (r.code === 2) throw Object.assign(new Error(`ENOTDIR: not a directory, '${localPath}'`), { code: 'ENOTDIR' });
    const lines = r.stdout.toString('utf8').split('\n').filter(Boolean);
    const now = Date.now();
    if (lines.length > 50_000) {
      // Too big to keep: this folder's own entries only.
      const one = await this.op(OPS.ls, [rel], { timeoutMs: 60_000 });
      const entries = one.stdout.toString('utf8').split('\n').map(parseStat).filter((x): x is { name: string; st: HostStats } => Boolean(x?.name)).map((x) => this.#dirent(rel, x.name, x.st, now));
      this.#dirs.set(rel, { entries, at: now });
      return entries;
    }
    const lists = new Map<string, HostDirent[]>([[rel, []]]);
    const pruned = new Set<string>();
    for (const l of lines) {
      const p = parseStat(l);
      if (!p || !p.name.startsWith('./')) continue;
      const sub = p.name.slice(2);
      const cut = sub.lastIndexOf('/');
      const parent = cut < 0 ? rel : rel ? `${rel}/${sub.slice(0, cut)}` : sub.slice(0, cut);
      const name = sub.slice(cut + 1);
      const full = rel ? `${rel}/${sub}` : sub;
      if (!lists.has(parent)) lists.set(parent, []);
      lists.get(parent)!.push(this.#dirent(parent, name, p.st, now));
      if (p.st.isDirectory()) {
        if (PRUNE.includes(name)) pruned.add(full);
        else if (!lists.has(full)) lists.set(full, []);
      }
    }
    for (const [d, entries] of lists) if (!pruned.has(d)) this.#dirs.set(d, { entries, at: now });
    return lists.get(rel)!;
  }

  #dirent(parent: string, name: string, st: HostStats, now: number): HostDirent {
    const key = parent ? `${parent}/${name}` : name;
    this.#lstats.set(key, { st, at: now });
    // A link's own entry is not what stat() (which follows it) would say: not kept for stat().
    if (!st.isSymbolicLink()) this.#stats.set(key, { st, at: now });
    return { name, isFile: () => st.isFile(), isDirectory: () => st.isDirectory(), isSymbolicLink: () => st.isSymbolicLink() };
  }

  /** search: every small file under a folder in one call (a tar stream), kept for a few seconds. */
  async prefetch(localPath: string, signal?: AbortSignal): Promise<void> {
    const rel = this.rel(localPath);
    const r = await this.op(OPS.tar, [rel], { timeoutMs: 180_000, maxBytes: 64_000_000, ...(signal ? { signal } : {}) });
    const now = Date.now();
    for (const f of untar(r.stdout)) {
      const name = f.name.replace(/^\.\//, '');
      if (!name) continue;
      this.#files.set(rel ? `${rel}/${name}` : name, { buf: f.data, at: now });
    }
  }

  /** The machine answers, the folder is there (made when missing), and the tools it needs exist. */
  async check(signal?: AbortSignal): Promise<{ root: string; system: string; missing: string[] }> {
    const script = `R=$1; case "$R" in "~/"*) R="$HOME/\${R#\\~/}";; esac
mkdir -p -- "$R" || exit 90
ROOT=$(readlink -f -- "$R") || exit 90
echo "$ROOT"; uname -sm 2>/dev/null || echo unknown
for c in stat readlink find xargs sha256sum tar dirname cat; do command -v "$c" >/dev/null 2>&1 || printf '%s ' "$c"; done; echo`;
    const r = await spawnHost(this.transport, `sh -c ${shq(script)} sara ${shq(this.dir)}`, { timeoutMs: 30_000, maxBytes: 100_000, ...(signal ? { signal } : {}) });
    const reach = reachProblem(this.transport, r);
    if (reach) throw new ToolError(reach);
    if (r.code !== 0) throw new ToolError(`Couldn't make or open ${this.dir} on ${this.label}.`);
    const [root = '', system = '', missing = ''] = r.stdout.toString('utf8').replace(/\r/g, '').split('\n');
    return { root: root.trim(), system: system.trim(), missing: missing.trim().split(/\s+/).filter(Boolean) };
  }

  /** Where this workspace's snapshot contents are kept there. */
  get snapshotStore(): string {
    const id = createHash('sha256').update(this.localRoot).digest('hex').slice(0, 10);
    return `~/.cache/sara-workspaces/${this.workspace}-${id}`;
  }

  /** Hashes every file there (not .git or regenerable folders) and keeps new contents there. */
  async snapshotScan(signal?: AbortSignal): Promise<{ entries: Record<string, RemoteEntry> }> {
    const r = await this.op(OPS.snapTake, [this.snapshotStore], { timeoutMs: 600_000, maxBytes: 64_000_000, ...(signal ? { signal } : {}) });
    if (r.code !== 0) throw new Error(`the snapshot on ${this.label} failed (exit code ${r.code}): ${r.stderr.trim().split('\n').at(-1)?.slice(0, 200) ?? ''}`);
    const text = r.stdout.toString('utf8').replace(/\r/g, '');
    const [, , shaPart = '', statPart = ''] = /^([\s\S]*?)#sha\n([\s\S]*?)#stat\n([\s\S]*)$/.exec(text) ?? [];
    const meta = new Map<string, { size: number; mode: number }>();
    for (const l of statPart.split('\n')) {
      const m = /^(\d+)\|([0-7]+)\|\.\/(.+)$/.exec(l);
      if (m) meta.set(m[3], { size: Number(m[1]), mode: parseInt(m[2], 8) });
    }
    const entries: Record<string, RemoteEntry> = {};
    for (const l of shaPart.split('\n')) {
      const m = /^([0-9a-f]{64}) [ *]\.\/(.+)$/.exec(l);
      if (!m || m[2].includes('\n')) continue;
      const md = meta.get(m[2]);
      entries[m[2]] = { hash: m[1], size: md?.size ?? 0, mode: md?.mode ?? 0o644 };
    }
    return { entries };
  }

  /** Puts files back from the contents kept there: `put` (hash, mode) and `remove` paths. */
  async snapshotRestore(put: { rel: string; hash: string; mode: number }[], remove: string[]): Promise<{ restored: number; removed: number; failed: number }> {
    this.invalidate();
    const ok = (rel: string) => !/[\r\n]/.test(rel) && !rel.split('/').some((p) => !p || p === '.' || p === '..');
    const lines = [...put.filter((p) => ok(p.rel) && /^[0-9a-f]{64}$/.test(p.hash)).map((p) => `C ${p.hash} ${(p.mode & 0o777).toString(8)} ${p.rel}`), ...remove.filter(ok).map((r) => `D ${r}`)];
    const r = await this.op(OPS.snapRestore, [this.snapshotStore], { input: `${lines.join('\n')}\n`, timeoutMs: 600_000 });
    this.invalidate();
    const m = /#done (\d+) (\d+) (\d+)/.exec(r.stdout.toString('utf8'));
    if (!m) throw new Error(`the restore on ${this.label} did not finish: ${r.stderr.trim().split('\n').at(-1)?.slice(0, 200) ?? ''}`);
    return { restored: Number(m[1]), removed: Number(m[2]), failed: Number(m[3]) };
  }

  /** Drops kept contents no snapshot uses any more. */
  async snapshotPrune(live: Set<string>): Promise<void> {
    await this.op(OPS.snapPrune, [this.snapshotStore], { input: `${[...live].join('\n')}\n`, timeoutMs: 300_000 }).catch(() => undefined);
  }
}

/** Reads a tar stream (ustar and GNU long names): plain files only. */
export function untar(buf: Buffer): { name: string; data: Buffer }[] {
  const out: { name: string; data: Buffer }[] = [];
  let off = 0;
  let longName: string | undefined;
  const str = (a: number, b: number) => {
    const s = buf.subarray(a, b);
    const z = s.indexOf(0);
    return s.subarray(0, z < 0 ? s.length : z).toString('utf8');
  };
  while (off + 512 <= buf.length) {
    if (buf[off] === 0) break;
    const size = parseInt(str(off + 124, off + 136).trim() || '0', 8) || 0;
    const type = String.fromCharCode(buf[off + 156] || 48);
    const prefix = buf.subarray(off + 257, off + 263).toString('latin1').startsWith('ustar') ? str(off + 345, off + 500) : '';
    const name = longName ?? (prefix ? `${prefix}/${str(off, off + 100)}` : str(off, off + 100));
    const start = off + 512;
    const end = start + size;
    if (end > buf.length) break;
    longName = undefined;
    if (type === 'L') longName = buf.subarray(start, end).toString('utf8').replace(/\0+$/, '');
    else if (type === '0' || type === '\0' || type === '7') out.push({ name, data: Buffer.from(buf.subarray(start, end)) });
    off = start + Math.ceil(size / 512) * 512;
  }
  return out;
}

/** T181: a command running there: where it is, and the file there naming its shell and process group. */
export interface RemoteRun {
  host: WorkspaceHost;
  /** /tmp/sara-run-…: "<shell pid> <process group>" there, while it runs. */
  mark: string;
}
const remoteRuns = new Map<number, RemoteRun>();
/** The command there that the program here with this pid runs (a background job's pid), if any. */
export function remoteRunOf(pid: number | undefined): RemoteRun | undefined {
  return pid === undefined ? undefined : remoteRuns.get(pid);
}

const PRIVATE_ENV: Record<string, string> = { HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', ALL_PROXY: 'http://127.0.0.1:9', http_proxy: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9', all_proxy: 'http://127.0.0.1:9', NO_PROXY: 'localhost,127.0.0.1,::1', no_proxy: 'localhost,127.0.0.1,::1', GIT_ALLOW_PROTOCOL: 'file', npm_config_offline: 'true', PIP_NO_INDEX: '1', SARA_PRIVATE_LOCAL: '1' };

/**
 * runCommand for a workspace on another machine (src/tools/sandbox.ts hands it over): the same
 * result, output stream, stdin, time limit and stop. The command runs in the workspace folder there
 * (or the subfolder asked for) in that machine's own shell; that machine is its own boundary, so
 * this computer's sandbox does not apply. Stop also ends what it started there.
 */
export async function runOnHost(host: WorkspaceHost, command: string, workspace: string, opts: RunOptions): Promise<RunResult> {
  const started = Date.now();
  let rel: string;
  try {
    rel = host.rel(workspace);
  } catch (err) {
    return { exitCode: null, output: (err as Error).message, timedOut: false, ms: 0 };
  }
  host.invalidate();
  const mark = `/tmp/sara-run-${randomUUID().slice(0, 12)}`;
  const env: Record<string, string> = { TERM: 'dumb', GIT_TERMINAL_PROMPT: '0', ...(opts.gitName ? { GIT_AUTHOR_NAME: opts.gitName, GIT_COMMITTER_NAME: opts.gitName } : {}), ...(opts.env ?? {}), ...(privateLocalOn() ? PRIVATE_ENV : {}) };
  const exports = Object.entries(env).filter(([k, v]) => /^[A-Za-z_]\w*$/.test(k) && !/[\0]/.test(v)).map(([k, v]) => `export ${k}=${shq(v)}`).join('; ');
  const script = `${HELPER}PG=$(ps -o pgid= -p $$ 2>/dev/null | tr -d ' '); echo "$$ $PG" > ${mark}; trap 'rm -f ${mark}' EXIT
at "$1"; guard "$P" || exit 91; cd -- "$P" || exit 1
${exports}
if command -v git >/dev/null 2>&1; then [ -n "$GIT_AUTHOR_NAME" ] || [ -n "$(git config user.name 2>/dev/null)" ] || export GIT_AUTHOR_NAME=Sara GIT_COMMITTER_NAME=Sara; [ -n "$(git config user.email 2>/dev/null)" ] || export GIT_AUTHOR_EMAIL=sara@localhost GIT_COMMITTER_EMAIL=sara@localhost; fi
ulimit -c 0 2>/dev/null
${command}`;
  const cmdline = `sh -c ${shq(script)} sara ${shq(host.dir)} ${shq(rel)}`;
  const stopThere = () => {
    const k = `[ -f ${mark} ] || exit 0; read p g < ${mark}; [ -n "$g" ] && [ "$g" != 0 ] && kill -TERM -- -"$g" 2>/dev/null; pkill -TERM -P "$p" 2>/dev/null; kill -TERM "$p" 2>/dev/null; sleep 1; [ -n "$g" ] && kill -KILL -- -"$g" 2>/dev/null; kill -KILL "$p" 2>/dev/null; rm -f ${mark}`;
    void spawnHost(host.transport, `sh -c ${shq(k)}`, { timeoutMs: 20_000, maxBytes: 10_000 });
  };
  const maxBytes = opts.maxBytes ?? 200_000;
  let spawned: number | undefined;
  const r = await spawnHost(host.transport, cmdline, {
    timeoutMs: opts.timeoutMs,
    signal: opts.signal,
    maxBytes,
    combined: true,
    onKill: stopThere,
    ...(opts.onOutput ? { onData: (b: Buffer) => opts.onOutput!(b.toString('utf8')) } : {}),
    onSpawn: (pid: number) => {
      spawned = pid;
      remoteRuns.set(pid, { host, mark });
      opts.onSpawn?.(pid);
    },
    ...(opts.onStdin ? { onStdin: opts.onStdin } : {}),
  });
  if (spawned !== undefined) remoteRuns.delete(spawned);
  host.invalidate();
  let output = r.stdout.toString('utf8') + (r.stderr ? r.stderr : '');
  const reach = reachProblem(host.transport, r);
  if (reach && !output.trim()) output = reach;
  else if (reach && r.code === null) output += `\n${reach}`;
  if (r.code === 90) output = `The workspace folder ${host.dir} is missing on ${host.label}.`;
  if (r.truncated) output += `\n[output truncated at ${maxBytes} bytes]`;
  return { exitCode: r.code, output, timedOut: r.timedOut, ms: Date.now() - started };
}
