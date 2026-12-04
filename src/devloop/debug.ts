// T212 group A item C2 (owner, 2026-12-04): "Real debugging: breakpoints and stepping through the debug
// adapter protocol (node, dotnet, Rust, Python), and she reads variables instead of adding prints."
// One debug session per project at a time (two on the server at most), on a program inside the
// project's workspace. The program runs with its arguments as given (no shell), a clean environment
// (no Noetrel keys), a time limit (Settings → Projects & building → Debugging and profiling, 10 minutes
// by default) and a CPU cap (2 cores by default; src/devloop/capped.ts). It shows in the jobs strip,
// where Stop ends it. The owner's Start on the Build tab is his OK; her `debugger` tool asks first.
import { existsSync, statSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import type { AppContext } from '../chat.ts';
import { buildProject, codeDir, projectChat } from '../build/common.ts';
import { inside } from '../tools/workspace.ts';
import { cleanEnv } from '../worktrees.ts';
import { adapterCommand, adapterFor, ADAPTERS, adapterList, launchArgs, type AdapterId } from './adapters.ts';
import { spawnCapped, type CappedChild } from './capped.ts';
import { DapEngine, InspectorEngine, type DebugEngine, type DebugFrame, type DebugVar, type EngineEvents } from './engines.ts';
import { clip, DevError, devChat, devLimits } from './store.ts';

export type DebugState = 'starting' | 'running' | 'paused' | 'ended';
export type DebugAction = 'continue' | 'next' | 'stepIn' | 'stepOut' | 'pause' | 'variables' | 'evaluate' | 'breakpoints' | 'stop';
export const DEBUG_ACTIONS: readonly DebugAction[] = ['continue', 'next', 'stepIn', 'stepOut', 'pause', 'variables', 'evaluate', 'breakpoints', 'stop'];

export interface DebugView {
  id: number;
  projectId: number;
  adapter: AdapterId;
  /** The program, relative to the workspace. */
  program: string;
  args: string[];
  state: DebugState;
  /** Why it stopped (breakpoint, step, pause, exception…) while paused. */
  reason: string;
  /** Frames with paths relative to the workspace ('' for frames outside it). */
  frames: DebugFrame[];
  /** The frame the variables are of. */
  frame: number;
  variables: DebugVar[];
  breakpoints: { file: string; line: number; verified: boolean }[];
  output: string;
  /** Why it ended (when ended). */
  ended: string;
  startedAt: string;
  endsAt: string;
  conversationId: string;
  jobId: number | null;
  /** The last evaluated expression and its value. */
  evaluated: { expression: string; value: string } | null;
}

interface Session {
  view: DebugView;
  dir: string;
  engine: DebugEngine;
  proc: CappedChild;
  waiters: Set<() => void>;
}

const sessions = new Map<number, Session>();
let nextId = 1;
const MAX_LIVE = 2;
const OUTPUT = 8000;

/** Tests: how long an action waits for the program to stop again. */
export const debugTiming = { settleMs: 10_000, startMs: 20_000 };

const live = (s: Session) => s.view.state !== 'ended';
const rel = (dir: string, abs: string) => (abs && inside(dir, abs) ? relative(dir, abs).split(sep).join('/') : '');

function wake(s: Session): void {
  for (const w of [...s.waiters]) w();
  s.waiters.clear();
}

/** Waits until the session stops, ends, or the time passes. */
function settle(s: Session, ms: number): Promise<void> {
  if (s.view.state === 'paused' || s.view.state === 'ended') return Promise.resolve();
  return new Promise((done) => {
    const t = setTimeout(() => {
      s.waiters.delete(fin);
      done();
    }, ms);
    t.unref?.();
    const fin = () => {
      clearTimeout(t);
      done();
    };
    s.waiters.add(fin);
  });
}

function end(s: Session, why: string): void {
  if (s.view.state === 'ended') return;
  s.view.state = 'ended';
  s.view.ended = clip(why, 300);
  s.view.frames = [];
  s.view.variables = [];
  void s.engine.stop().catch(() => undefined);
  s.proc.stop();
  wake(s);
}

/** A file in the workspace (refused outside it). */
function inWorkspace(dir: string, path: string, what: string): string {
  const abs = resolve(dir, String(path ?? '').trim());
  if (!String(path ?? '').trim() || !inside(dir, abs)) throw new DevError(`The ${what} must be a file inside the project's workspace.`);
  return abs;
}

/** The project's live session or its last one (null: none yet). */
export function debugView(app: AppContext, projectId: number): DebugView | null {
  const mine = [...sessions.values()].filter((s) => s.view.projectId === projectId).sort((a, b) => b.view.id - a.view.id);
  return mine[0] ? structuredClone(mine[0].view) : null;
}

/** For the Debug card: the debuggers and the session. */
export function debugPanel(app: AppContext, projectId: number): { adapters: ReturnType<typeof adapterList>; session: DebugView | null; minutes: number; cores: number } {
  buildProject(app, projectId);
  const l = devLimits(app.settings.get());
  return { adapters: adapterList(), session: debugView(app, projectId), minutes: l.debugMinutes, cores: l.cores };
}

export interface StartDebug {
  program: string;
  args?: string[];
  adapter?: AdapterId;
  breakpoints?: { file: string; line: number }[];
  stopOnEntry?: boolean;
  /** Her chat when she starts it (else the project's debugging chat). */
  conversationId?: string;
}

export async function startDebug(app: AppContext, projectId: number, o: StartDebug): Promise<DebugView> {
  const p = buildProject(app, projectId);
  const dir = codeDir(app, p);
  const old = [...sessions.values()].find((s) => s.view.projectId === p.id && live(s));
  if (old) throw new DevError('A debug session is already running for this project. Stop it first.', 409);
  if ([...sessions.values()].filter(live).length >= MAX_LIVE) throw new DevError('Two debug sessions are running on this server already. Stop one first.', 409);
  const program = inWorkspace(dir, o.program, 'program');
  if (!existsSync(program) || !statSync(program).isFile()) throw new DevError(`There is no file ${rel(dir, program) || o.program} in the workspace. Build it first if it is a built program.`, 404);
  const adapter = o.adapter ?? adapterFor(program);
  if (!adapter || !ADAPTERS.includes(adapter)) throw new DevError('Say which debugger to use: node, dotnet, rust or python.');
  const args = (o.args ?? []).map((a) => String(a)).slice(0, 40);
  const bps = new Map<string, number[]>();
  for (const b of (o.breakpoints ?? []).slice(0, 50)) {
    const f = inWorkspace(dir, b.file, 'breakpoint file');
    const line = Math.floor(Number(b.line));
    if (!Number.isFinite(line) || line < 1) throw new DevError('A breakpoint needs a line number from 1.');
    bps.set(f, [...new Set([...(bps.get(f) ?? []), line])]);
  }
  const limits = devLimits(app.settings.get());
  const timeoutMs = limits.debugMinutes * 60_000;
  const env = cleanEnv({ NODE_OPTIONS: '' });
  const now = app.now();
  const conversationId = o.conversationId && app.store.getConversation(o.conversationId) ? o.conversationId : devChat(app, p.id, 'debug', () => projectChat(app, p, `Debugging: ${p.name}`));
  const view: DebugView = { id: nextId++, projectId: p.id, adapter, program: rel(dir, program), args, state: 'starting', reason: '', frames: [], frame: 0, variables: [], breakpoints: [], output: '', ended: '', startedAt: now.toISOString(), endsAt: new Date(now.getTime() + timeoutMs).toISOString(), conversationId, jobId: null, evaluated: null };
  let s: Session | undefined;
  const on: EngineEvents = {
    stopped: (st) => {
      if (!s || s.view.state === 'ended') return;
      s.view.state = 'paused';
      s.view.reason = st.reason;
      s.view.frames = st.frames.map((f) => ({ ...f, file: rel(dir, f.file) }));
      s.view.frame = 0;
      void s.engine
        .variables(0)
        .then((v) => {
          if (s) s.view.variables = v;
        })
        .catch(() => undefined)
        .finally(() => s && wake(s));
    },
    continued: () => {
      if (s && s.view.state !== 'ended') {
        s.view.state = 'running';
        s.view.frames = [];
        s.view.variables = [];
      }
    },
    output: (text) => {
      if (s) s.view.output = (s.view.output + text).slice(-OUTPUT);
    },
    ended: (why) => s && end(s, why),
  };
  let proc: CappedChild;
  let engine: DebugEngine;
  if (adapter === 'node') {
    proc = spawnCapped(process.execPath, ['--inspect-brk=127.0.0.1:0', program, ...args], { cwd: dir, env, cores: limits.cores, timeoutMs });
    const url = new Promise<string>((ok, bad) => {
      let err = '';
      const t = setTimeout(() => bad(new DevError('node did not start its inspector in time.')), 15_000);
      t.unref?.();
      let found = false;
      proc.child.stderr?.on('data', (b: Buffer) => {
        const text = b.toString('utf8');
        // The program ended: node waits for the debugger to let go, so the session ends here.
        if (found && /Waiting for the debugger to disconnect/.test(text)) return void (s && end(s, 'The program ended.'));
        const m = found ? null : /Debugger listening on (ws:\/\/\S+)/.exec(err + text);
        err = (err + text).slice(-4000);
        if (m) {
          found = true;
          clearTimeout(t);
          ok(m[1]);
        } else {
          const rest = text.replace(/^(Debugger (listening on|attached).*|For help, see.*)\r?\n?/gm, '');
          if (rest.trim()) on.output(rest);
        }
      });
      proc.exited.then(() => bad(new DevError(`The program ended before the debugger could start: ${clip(err.trim(), 300)}`)));
    });
    url.catch(() => undefined);
    proc.child.stdout?.on('data', (b: Buffer) => on.output(b.toString('utf8')));
    engine = new InspectorEngine(url, on);
  } else {
    const cmd = adapterCommand(adapter);
    if (!cmd) {
      const a = adapterList().find((x) => x.id === adapter)!;
      throw new DevError(`${a.name} is not installed on this server. The project's Toolchain card (Build tab) shows how to install it${a.install?.lines.length ? `: ${a.install.lines.join(' ; ')}` : '.'}`, 409);
    }
    proc = spawnCapped(cmd.cmd, cmd.args, { cwd: dir, env, cores: limits.cores, timeoutMs });
    proc.child.stderr?.on('data', (b: Buffer) => on.output(b.toString('utf8')));
    engine = new DapEngine(proc.child.stdout!, proc.child.stdin!, launchArgs(adapter, program, args, dir), on);
  }
  s = { view, dir, engine, proc, waiters: new Set() };
  sessions.set(view.id, s);
  for (const old of [...sessions.keys()].slice(0, -20)) if (!live(sessions.get(old)!)) sessions.delete(old);
  const session = s;
  void proc.exited.then(() => end(session, proc.stoppedBy() === 'time' ? `Stopped after the ${limits.debugMinutes}-minute limit.` : proc.stoppedBy() === 'stop' ? 'Stopped.' : 'The program ended.'));
  // The jobs strip shows it while it runs; Stop there ends it.
  if (app.jobs && p.workspace) {
    try {
      const j = app.jobs.startTask({
        conversationId,
        workspace: p.workspace,
        label: `Debug: ${view.program}`,
        run: (signal) =>
          new Promise((done) => {
            const fin = () => done({ ok: true, output: `Debug session of ${view.program} ended: ${session.view.ended || 'stopped'}` });
            if (session.view.state === 'ended') return fin();
            signal.addEventListener('abort', () => end(session, 'Stopped from the jobs strip.'), { once: true });
            const poll = setInterval(() => {
              if (session.view.state === 'ended') {
                clearInterval(poll);
                fin();
              }
            }, 500);
            poll.unref?.();
          }),
      });
      view.jobId = j.job.id;
    } catch {
      /* three jobs already run: the session still has its own time limit */
    }
  }
  try {
    await engine.start(bps, { stopOnEntry: o.stopOnEntry === true });
    if (view.state === 'starting') view.state = 'running';
    for (const [file, lines] of bps) view.breakpoints.push(...lines.map((line) => ({ file: rel(dir, file), line, verified: true })));
  } catch (err) {
    end(session, `The debugger could not start: ${(err as Error).message}`);
    return structuredClone(view);
  }
  await settle(session, debugTiming.startMs);
  return structuredClone(session.view);
}

/** One action on the project's live session; returns the session after it settles. */
export async function debugAct(app: AppContext, projectId: number, action: DebugAction, o: { frame?: number; expression?: string; file?: string; lines?: number[] } = {}): Promise<DebugView> {
  buildProject(app, projectId);
  if (!DEBUG_ACTIONS.includes(action)) throw new DevError(`The action must be one of: ${DEBUG_ACTIONS.join(', ')}.`);
  const s = [...sessions.values()].find((x) => x.view.projectId === projectId && live(x));
  if (!s) throw new DevError('No debug session is running for this project. Start one first.', 409);
  const paused = () => {
    if (s.view.state !== 'paused') throw new DevError('The program is not paused right now. Pause it or wait for a breakpoint.', 409);
  };
  if (action === 'stop') {
    end(s, 'Stopped.');
    return structuredClone(s.view);
  }
  if (action === 'breakpoints') {
    const file = inWorkspace(s.dir, String(o.file ?? ''), 'breakpoint file');
    const lines = [...new Set((o.lines ?? []).map((n) => Math.floor(Number(n))).filter((n) => Number.isFinite(n) && n >= 1))].slice(0, 50);
    const r = await s.engine.setBreakpoints(file, lines);
    const f = rel(s.dir, file);
    s.view.breakpoints = [...s.view.breakpoints.filter((b) => b.file !== f), ...r.map((b) => ({ file: f, ...b }))];
    return structuredClone(s.view);
  }
  if (action === 'variables') {
    paused();
    const frame = Math.max(0, Math.min(s.view.frames.length - 1, Math.floor(Number(o.frame ?? 0))));
    s.view.frame = frame;
    s.view.variables = await s.engine.variables(frame);
    return structuredClone(s.view);
  }
  if (action === 'evaluate') {
    paused();
    const expression = String(o.expression ?? '').trim().slice(0, 500);
    if (!expression) throw new DevError('Write what to evaluate.');
    s.view.evaluated = { expression, value: await s.engine.evaluate(expression, s.view.frame) };
    return structuredClone(s.view);
  }
  if (action === 'pause') {
    if (s.view.state !== 'running') throw new DevError('The program is not running right now.', 409);
    await s.engine.pause();
    await settle(s, debugTiming.settleMs);
    return structuredClone(s.view);
  }
  paused();
  s.view.state = 'running';
  s.view.frames = [];
  s.view.variables = [];
  s.view.evaluated = null;
  if (action === 'continue') await s.engine.resume();
  else if (action === 'next') await s.engine.next();
  else if (action === 'stepIn') await s.engine.stepIn();
  else await s.engine.stepOut();
  await settle(s, debugTiming.settleMs);
  return structuredClone(s.view);
}

/** For her tool: where it stopped, the stack and the variables, in plain lines. */
export function debugText(v: DebugView): string {
  const head = `Debug session #${v.id} of ${v.program}${v.args.length ? ` ${v.args.join(' ')}` : ''} (${v.adapter}): ${v.state}${v.state === 'paused' ? ` (${v.reason})` : v.state === 'ended' ? ` — ${v.ended}` : ''}.`;
  const lines = [head];
  if (v.frames.length) {
    lines.push('Stack:', ...v.frames.slice(0, 10).map((f) => `  #${f.index} ${f.name} ${f.file ? `${f.file}:${f.line}` : '(outside the workspace)'}`));
  }
  const vars = (list: DebugVar[], pad: string): string[] => list.slice(0, 40).flatMap((x) => [`${pad}${x.name} = ${x.value}${x.type ? ` (${x.type})` : ''}`, ...(x.children ? vars(x.children.slice(0, 10), `${pad}  `) : [])]);
  if (v.variables.length) lines.push(`Variables (frame #${v.frame}):`, ...vars(v.variables, '  '));
  if (v.evaluated) lines.push(`${v.evaluated.expression} = ${v.evaluated.value}`);
  if (v.breakpoints.length) lines.push(`Breakpoints: ${v.breakpoints.map((b) => `${b.file}:${b.line}${b.verified ? '' : ' (not set)'}`).join(', ')}`);
  if (v.output.trim()) lines.push('Program output (last lines):', clip(v.output.trim().split('\n').slice(-12).join('\n'), 1500));
  if (v.state !== 'ended') lines.push(`It stops by itself at ${v.endsAt.slice(11, 16)} UTC (the time limit).`);
  return lines.join('\n');
}

/** Tests and shutdown: ends every session (and forgets them). */
export function endAllDebug(): void {
  for (const s of sessions.values()) end(s, 'Stopped.');
  sessions.clear();
}
