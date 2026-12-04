// T212 group A (owner rule "no runaway processes", 2026-12-02): every debug adapter and profile run of
// the dev loop runs with a time limit and a CPU cap and can be stopped.
// - Linux: the command is pinned to the first N cores with `taskset` (when it is there) and runs at
//   a lower priority (`nice -n 10`).
// - Every OS: the spawned process gets the lowest normal priority (os.setPriority) and the thread
//   counts of the common runtimes are capped (Rust builds, .NET, libuv, OpenMP).
// - The time limit kills the whole process group (Linux and macOS) or tree (Windows taskkill /T).
import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { setPriority } from 'node:os';
import { findOnPath } from '../lsp.ts';

/** Thread caps for the runtimes a debug or profile run may use. */
export function capEnv(cores: number): Record<string, string> {
  const n = String(Math.max(1, Math.floor(cores)));
  return { CARGO_BUILD_JOBS: n, DOTNET_PROCESSOR_COUNT: n, UV_THREADPOOL_SIZE: n, OMP_NUM_THREADS: n, MAKEFLAGS: `-j${n}` };
}

let tasksetCache: boolean | undefined;
const hasTaskset = (): boolean => (tasksetCache ??= process.platform === 'linux' && Boolean(findOnPath('taskset')));

/** Tests: pretend taskset is (not) there. */
export function setTasksetForTests(on: boolean | undefined): void {
  tasksetCache = on;
}

/** The shell prefix that caps a command line (Linux: taskset and nice; elsewhere nothing). */
export function capPrefix(cores: number, platform: string = process.platform, taskset = platform === 'linux' && hasTaskset()): string {
  if (platform !== 'linux') return '';
  const n = Math.max(1, Math.floor(cores));
  return `${taskset ? `taskset -c 0-${n - 1} ` : ''}nice -n 10 `;
}

/** The argv that caps a program (Linux: taskset and nice in front). */
export function cappedArgv(cmd: string, args: string[], cores: number, platform: string = process.platform, taskset = platform === 'linux' && hasTaskset()): { cmd: string; args: string[] } {
  if (platform !== 'linux') return { cmd, args };
  const n = Math.max(1, Math.floor(cores));
  const nice = ['nice', '-n', '10', cmd, ...args];
  return taskset ? { cmd: 'taskset', args: ['-c', `0-${n - 1}`, ...nice] } : { cmd: nice[0], args: nice.slice(1) };
}

/** Kills a process and everything it started. */
export function killTree(child: ChildProcess): void {
  if (child.exitCode !== null || child.pid === undefined) return;
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* gone already */
    }
  }
}

export interface CappedChild {
  child: ChildProcess;
  /** Stops it now (the whole tree). */
  stop: () => void;
  /** Resolves with the exit code (null: killed) when it ends. */
  exited: Promise<number | null>;
  /** Why it was stopped ('time' when the limit hit, 'stop' when stopped), or undefined. */
  stoppedBy: () => 'time' | 'stop' | undefined;
}

/** Spawns a program capped (cores, priority, thread env) with a time limit; `signal` stops it too. */
export function spawnCapped(cmd: string, args: string[], o: { cwd: string; env?: Record<string, string>; cores: number; timeoutMs: number; signal?: AbortSignal; stdio?: SpawnOptions['stdio'] }): CappedChild {
  const c = cappedArgv(cmd, args, o.cores);
  const child = spawn(c.cmd, c.args, { cwd: o.cwd, env: { ...(o.env ?? process.env), ...capEnv(o.cores) }, stdio: o.stdio ?? ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
  if (child.pid !== undefined) {
    try {
      setPriority(child.pid, 10);
    } catch {
      /* not allowed here: the cap of cores and threads still holds */
    }
  }
  let why: 'time' | 'stop' | undefined;
  const stop = (reason: 'time' | 'stop' = 'stop') => {
    why ??= reason;
    killTree(child);
  };
  const timer = setTimeout(() => stop('time'), Math.max(1000, o.timeoutMs));
  timer.unref?.();
  const onAbort = () => stop('stop');
  o.signal?.addEventListener('abort', onAbort, { once: true });
  const exited = new Promise<number | null>((resolve) => {
    let done = false;
    const end = (code: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', onAbort);
      resolve(code);
    };
    child.once('exit', (code) => end(code));
    child.once('error', () => end(null));
  });
  return { child, stop: () => stop('stop'), exited, stoppedBy: () => why };
}
