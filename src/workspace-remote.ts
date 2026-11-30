// T181 (G15 left): the parts of coding work that need more than files and commands on a workspace
// that runs on another machine (src/workspace-host.ts):
// - App previews: which program there listens on a port (checked there, like src/ports.ts checks it
//   here), and a local port forward (ssh -N -L 127.0.0.1:<here>:127.0.0.1:<there>) that the preview
//   proxy (src/preview.ts, its WebSocket and event streams too) talks to instead of a port here.
// Git there for task worktrees is in src/worktrees.ts (gitRunner).
// The rules stay those of the local versions: only her own job's process may be previewed, only on
// 127.0.0.1 there, never anything she names; the forward listens on 127.0.0.1 here only.
import { spawn, type ChildProcess } from 'node:child_process';
import { connect, createServer } from 'node:net';
import { ToolError } from './tools/types.ts';
import type { RemoteRun, WorkspaceHost } from './workspace-host.ts';

// ---------- who listens on a port there ----------

/**
 * Answers one word for a port there: own (a process of the job listens on it), other (something
 * else does), free (nothing listens), gone (the job's command has ended) or unknown (that machine
 * has neither /proc nor lsof to tell). The job's processes are its shell and everything below it or
 * in its process group (src/workspace-host.ts runOnHost writes both to the mark file).
 */
const OWNER_SCRIPT = `M=$1; PORT=$2
[ -f "$M" ] || { echo gone; exit 0; }
read JP JG < "$M"
mine() {
  x=$1; i=0
  while [ -n "$x" ] && [ "$x" -gt 1 ] 2>/dev/null && [ $i -lt 64 ]; do
    [ "$x" = "$JP" ] && return 0
    if [ -r "/proc/$x/stat" ]; then read -r s < "/proc/$x/stat" || return 1; s=\${s##*) }; set -- $s; pp=$2; pg=$3
    else pp=$(ps -o ppid= -p "$x" 2>/dev/null | tr -d ' '); pg=$(ps -o pgid= -p "$x" 2>/dev/null | tr -d ' '); fi
    [ -n "$JG" ] && [ "$JG" != 0 ] && [ "$pg" = "$JG" ] && return 0
    x=$pp; i=$((i+1))
  done
  return 1
}
if [ -r /proc/net/tcp ]; then
  H=$(printf ':%04X' "$PORT")
  INO=$(cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | awk -v h="$H" '$4 == "0A" && substr($2, length($2) - 4) == h { print $10 }')
  [ -n "$INO" ] || { echo free; exit 0; }
  for d in /proc/[0-9]*; do
    p=\${d#/proc/}
    mine "$p" || continue
    for f in "$d"/fd/*; do
      l=$(readlink "$f" 2>/dev/null) || continue
      case "$l" in "socket:["*"]") n=\${l#socket:[}; n=\${n%]}; for w in $INO; do [ "$w" = "$n" ] && { echo own; exit 0; }; done;; esac
    done
  done
  echo other; exit 0
fi
if command -v lsof >/dev/null 2>&1; then
  L=$(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t 2>/dev/null)
  [ -n "$L" ] || { echo free; exit 0; }
  for x in $L; do mine "$x" && { echo own; exit 0; }; done
  echo other; exit 0
fi
echo unknown`;

export type ListenerAnswer = 'own' | 'other' | 'free' | 'gone' | 'unknown';

/** Who listens on `port` on the machine a background job's command runs on (see OWNER_SCRIPT). */
export async function remoteListener(run: RemoteRun, port: number, signal?: AbortSignal): Promise<ListenerAnswer> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return 'free';
  const r = await run.host.op(OWNER_SCRIPT, [run.mark, String(port)], { timeoutMs: 30_000, maxBytes: 10_000, ...(signal ? { signal } : {}) });
  const word = r.stdout.toString('utf8').trim().split('\n').at(-1)?.trim();
  return word === 'own' || word === 'other' || word === 'free' || word === 'gone' || word === 'unknown' ? word : 'unknown';
}

// ---------- local port forwards ----------

interface Forward {
  key: string;
  localPort: number;
  child: ChildProcess;
  users: number;
  ready: Promise<void>;
}
const forwards = new Map<string, Forward>();
const children = new Set<ChildProcess>();
let exitHook = false;

/** A port that is free on 127.0.0.1 right now. */
function freeLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

const knocks = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const c = connect({ host: '127.0.0.1', port });
    const done = (ok: boolean) => {
      c.destroy();
      resolve(ok);
    };
    c.once('connect', () => done(true));
    c.once('error', () => done(false));
    c.setTimeout(1000, () => done(false));
  });

/** How long a new forward may take to open (ssh signs in first). */
const FORWARD_READY_MS = 20_000;

/**
 * A local port on 127.0.0.1 that reaches 127.0.0.1:`remotePort` on the workspace's machine. Shared
 * by every preview of that port; ended when the last one lets go (`release`).
 */
export async function openForward(host: WorkspaceHost, remotePort: number): Promise<{ localPort: number; release: () => void }> {
  if (!host.transport.forward) throw new ToolError(`Previews of an app on ${host.label} aren't possible: only a workspace on a server over SSH can forward a port. Publish the port to this computer instead (docker run -p 127.0.0.1:${remotePort}:${remotePort}) and run the app here, or move the project to a server.`);
  const key = `${host.localRoot}|${host.label}|${host.dir}|${remotePort}`;
  let f = forwards.get(key);
  if (!f || f.child.exitCode !== null || f.child.signalCode !== null) {
    if (f) forwards.delete(key);
    const localPort = await freeLocalPort();
    const a = host.transport.forward(localPort, remotePort);
    const child = spawn(a.file, a.args, { shell: false, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], ...(a.env ? { env: a.env } : {}) });
    children.add(child);
    if (!exitHook) {
      exitHook = true;
      process.once('exit', () => {
        for (const c of children) c.kill();
      });
    }
    let err = '';
    child.stderr?.on('data', (b: Buffer) => {
      if (err.length < 4000) err += b.toString('utf8');
    });
    child.on('error', (e) => (err += e.message));
    child.once('exit', () => {
      children.delete(child);
      if (forwards.get(key)?.child === child) forwards.delete(key);
    });
    const ready = (async () => {
      const until = Date.now() + FORWARD_READY_MS;
      while (Date.now() < until) {
        if (child.exitCode !== null || child.signalCode !== null) break;
        if (await knocks(localPort)) return;
        await new Promise((res) => setTimeout(res, 150));
      }
      child.kill();
      const last = err.replace(/\r/g, '').trim().split('\n').filter(Boolean).at(-1)?.slice(0, 300);
      throw new ToolError(`Couldn't open a port forward to ${host.label}${last ? `: ${last}` : ' (it did not answer in time)'}.`);
    })();
    f = { key, localPort, child, users: 0, ready };
    forwards.set(key, f);
  }
  const mine = f;
  try {
    await mine.ready;
  } catch (err) {
    if (forwards.get(key) === mine) forwards.delete(key);
    throw err;
  }
  mine.users++;
  let released = false;
  return {
    localPort: mine.localPort,
    release: () => {
      if (released) return;
      released = true;
      mine.users--;
      if (mine.users <= 0) {
        if (forwards.get(key) === mine) forwards.delete(key);
        mine.child.kill();
      }
    },
  };
}

/** Tests: the forwards open right now. */
export function openForwards(): { remotePort: number; localPort: number; users: number }[] {
  return [...forwards.values()].map((f) => ({ remotePort: Number(f.key.split('|').at(-1)), localPort: f.localPort, users: f.users }));
}
