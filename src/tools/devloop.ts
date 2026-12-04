// T212 group A: her tools for the dev loop (src/devloop/). Owner only (main.ts leaves them out for
// household members and the demo). Each is about the chat's own project unless one is named.
// - debugger (C2): start a debug session (asks first: it runs the project's program), set breakpoints,
//   continue, step, read variables, evaluate, stop. She reads variables instead of adding prints.
// - code_impact (C3): where a name is defined and used, and what breaks if it changes (read only).
// - profile_code (C9): CPU and memory profiles (asks first), the hottest functions, before and after,
//   and "make this faster" (asks first: she changes the code).
import type { AppContext } from '../chat.ts';
import { BuildError } from '../build/store.ts';
import { adapterList, type AdapterId } from '../devloop/adapters.ts';
import { debugAct, debugText, debugView, startDebug, type DebugAction } from '../devloop/debug.ts';
import { impactOf, impactText } from '../devloop/impact.ts';
import { makeFaster, profile, profiles, profileText, runProfile, PROFILE_KINDS, type ProfileKind } from '../devloop/profile.ts';
import { DevError } from '../devloop/store.ts';
import { briefProject } from './project-brief.ts';
import { ToolError, type Tool } from './types.ts';

export const DEVLOOP_TOOLS = ['debugger', 'code_impact', 'profile_code'] as const;

const wrap = async <T>(fn: () => T | Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof DevError || err instanceof BuildError) throw new ToolError(err.message);
    throw err;
  }
};
const projectArg = { type: 'string', description: "Project name or id (default: this chat's project)" };
const STEP: Record<string, DebugAction> = { continue: 'continue', next: 'next', step_over: 'next', step_in: 'stepIn', step_out: 'stepOut', pause: 'pause', variables: 'variables', evaluate: 'evaluate', breakpoints: 'breakpoints', stop: 'stop' };

export function createDevLoopTools(getApp: () => AppContext): Tool[] {
  const debug: Tool = {
    defaultPermission: 'auto',
    changes: false,
    asksFirst: (a) => a.action === 'start',
    spec: {
      name: 'debugger',
      description:
        "Debug a program of the project with real breakpoints instead of adding prints (node with its inspector, .NET with netcoredbg, Rust with lldb-dap, Python with debugpy). Actions: adapters (which debuggers are installed), start (program: a file in the workspace, e.g. src/app.js or target/debug/app; args; breakpoints: [{file, line}]; it runs to the first breakpoint), status, continue, next (step over), step_in, step_out, pause, variables (frame: 0 = where it stopped), evaluate (expression), breakpoints (file, lines: sets that file's breakpoints), stop. A session has a time limit and a CPU cap.",
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['adapters', 'start', 'status', 'continue', 'next', 'step_in', 'step_out', 'pause', 'variables', 'evaluate', 'breakpoints', 'stop'] },
          program: { type: 'string' },
          args: { type: 'array', items: { type: 'string' } },
          adapter: { type: 'string', enum: ['node', 'dotnet', 'rust', 'python'] },
          breakpoints: { type: 'array', items: { type: 'object', properties: { file: { type: 'string' }, line: { type: 'number' } }, required: ['file', 'line'] } },
          file: { type: 'string' },
          lines: { type: 'array', items: { type: 'number' } },
          frame: { type: 'number' },
          expression: { type: 'string' },
          project: projectArg,
        },
        required: ['action'],
      },
    },
    summarize: (a) => (a.action === 'start' ? `Debug ${String(a.program ?? '')}` : `Debugger: ${String(a.action ?? '')}`),
    run: async (a, ctx) => {
      const app = getApp();
      const action = String(a.action ?? '');
      if (action === 'adapters') return adapterList().map((x) => `${x.id}: ${x.name}, ${x.found ? 'installed' : `not installed (${x.install?.lines.join(' ; ') ?? x.install?.url ?? ''})`}. Program: ${x.program}.`).join('\n');
      const p = briefProject(app, a.project, ctx.conversationId);
      if (action === 'status') {
        const v = debugView(app, p.id);
        return v ? debugText(v) : `No debug session in ${p.name} yet.`;
      }
      if (action === 'start') {
        const bps = Array.isArray(a.breakpoints) ? (a.breakpoints as { file?: unknown; line?: unknown }[]).map((b) => ({ file: String(b.file ?? ''), line: Number(b.line) })) : [];
        return debugText(await wrap(() => startDebug(app, p.id, { program: String(a.program ?? ''), ...(Array.isArray(a.args) ? { args: a.args.map(String) } : {}), ...(typeof a.adapter === 'string' ? { adapter: a.adapter as AdapterId } : {}), breakpoints: bps, ...(ctx.conversationId ? { conversationId: ctx.conversationId } : {}) })));
      }
      const step = STEP[action];
      if (!step) throw new ToolError('action must be adapters, start, status, continue, next, step_in, step_out, pause, variables, evaluate, breakpoints or stop.');
      const v = await wrap(() => debugAct(app, p.id, step, { ...(a.frame !== undefined ? { frame: Number(a.frame) } : {}), ...(typeof a.expression === 'string' ? { expression: a.expression } : {}), ...(typeof a.file === 'string' ? { file: a.file } : {}), lines: Array.isArray(a.lines) ? a.lines.map(Number) : [] }));
      return debugText(v);
    },
  };
  const impact: Tool = {
    defaultPermission: 'auto',
    changes: false,
    spec: {
      name: 'code_impact',
      description: "Before changing a function, class, method or variable: where it is defined, every place that uses it, the files that may break because they import those, and the tests to run after the change, with a plain risk. Uses the language server when one runs, else the code map checked by tree-sitter when it is installed. Read only.",
      parameters: { type: 'object', properties: { symbol: { type: 'string', description: 'The name, e.g. addToCart or Cart.total.' }, file: { type: 'string', description: 'Its file, when the name is defined in more than one place.' } }, required: ['symbol'] },
    },
    summarize: (a) => `What breaks if ${String(a.symbol ?? '').slice(0, 60)} changes`,
    run: async (a, ctx) => impactText(await wrap(() => impactOf(getApp(), ctx.workspaceDir, String(a.symbol ?? ''), typeof a.file === 'string' && a.file ? { file: a.file } : {}))),
  };
  const prof: Tool = {
    defaultPermission: 'auto',
    changes: true,
    asksFirst: (a) => a.action === 'run' || a.action === 'faster',
    spec: {
      name: 'profile_code',
      description: `CPU and memory profiles of the project's code, shown as flame graphs on the project's Build tab. Actions: run (kind: ${PROFILE_KINDS.join(', ')}; target: for node the file to run with its arguments, e.g. bench/sort.js; for .NET and perf the command, e.g. "dotnet run -c Release" or target/release/app), list, show (id), faster (id: change the code to make it faster, then the same profile runs again and before and after are compared). Runs have a time limit and a CPU cap.`,
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['run', 'list', 'show', 'faster'] }, kind: { type: 'string', enum: [...PROFILE_KINDS] }, target: { type: 'string' }, id: { type: 'number' }, project: projectArg }, required: ['action'] },
    },
    summarize: (a) => (a.action === 'run' ? `Profile ${String(a.target ?? '')}` : a.action === 'faster' ? `Make profile #${String(a.id ?? '')} faster` : `Profiles: ${String(a.action ?? '')}`),
    run: async (a, ctx) => {
      const app = getApp();
      const p = briefProject(app, a.project, ctx.conversationId);
      if (a.action === 'run') {
        const x = await wrap(() => runProfile(app, p.id, { kind: String(a.kind ?? 'node-cpu') as ProfileKind, target: String(a.target ?? ''), ...(ctx.conversationId ? { conversationId: ctx.conversationId } : {}) }));
        return `Started profile #${x.id} (${x.kind}) of ${x.label}. It shows in the jobs strip; ask for it with show id ${x.id} when it ends.`;
      }
      if (a.action === 'list') {
        const list = profiles(app, p.id, 10);
        return list.length ? list.map((x) => `#${x.id} ${x.kind} ${x.label}: ${x.state}${x.total !== null ? ` (${x.total} ${x.unit})` : ''}${x.compareTo ? ` after #${x.compareTo}` : ''}`).join('\n') : `No profiles in ${p.name} yet.`;
      }
      const x = profile(app, Number(a.id));
      if (!x || x.projectId !== p.id) throw new ToolError(`No profile #${String(a.id ?? '')} in ${p.name}.`);
      if (a.action === 'show') return profileText(x, x.compareTo ? profile(app, x.compareTo) : undefined);
      if (a.action !== 'faster') throw new ToolError('action must be run, list, show or faster.');
      const r = await wrap(() => makeFaster(app, p.id, x.id));
      r.done.catch(() => undefined);
      return `Started "make this faster" for profile #${x.id} in its own chat (${r.conversationId}). When the change is done the same profile runs again and the Build tab shows before and after.`;
    },
  };
  return [debug, impact, prof];
}
