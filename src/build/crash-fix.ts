// T208 group C item 24 (owner, 2026-12-03): crash to fix. A crash, stack trace or wrong behaviour,
// pasted, taken from a preview's console errors (the latest quality pass) or from the shipping log
// watch (src/shipping/uptime.ts problem lines), goes to her in a new coding chat of the project. She
// reproduces it first (src/repro-criteria.ts: a failing test, then the fix, then the same test again)
// and fixes it; the result shows before (the failing run) and after (the passing run).
import type { AppContext } from '../chat.ts';
import { TEST_RUN } from '../done-gate.ts';
import { en } from '../i18n.ts';
import { reproOf } from '../repro-criteria.ts';
import { shipStore } from '../shipping/store.ts';
import { buildProject, codeDir, herTurn, ownerName, projectChat } from './common.ts';
import { projectChecks } from './checks.ts';
import { latestPass } from './quality-pass.ts';
import { BuildError, buildDb, clip, json, type Row } from './store.ts';

export type CrashSource = 'paste' | 'preview' | 'log';
export interface Frame {
  file: string;
  line: number;
  fn?: string;
}
export interface CrashInfo {
  /** The error line ("TypeError: x is undefined"). */
  headline: string;
  /** js, python, java, dotnet, rust, go, or text (no stack trace). */
  lang: string;
  frames: Frame[];
}

/** Reads a pasted crash: its error line and the stack frames (file and line) in the common formats. */
export function parseCrash(text: string): CrashInfo {
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.trimEnd());
  const frames: Frame[] = [];
  let lang = 'text';
  const push = (file: string, line: number, fn?: string) => {
    if (frames.length < 20 && file && line > 0 && !/node:internal|<anonymous>|^internal\//.test(file)) frames.push({ file: file.replace(/^file:\/\//, ''), line, ...(fn ? { fn } : {}) });
  };
  for (const l of lines) {
    let m: RegExpExecArray | null;
    if ((m = /^\s*at (?:(.+?) \()?(.+?):(\d+)(?::\d+)?\)?$/.exec(l)) && !/\.(java|kt|scala)\)?$/.test(l) && !/\(\w+\.(java|kt):\d+\)$/.test(l)) {
      lang = 'js';
      push(m[2], Number(m[3]), m[1]);
    } else if ((m = /^\s*File "(.+?)", line (\d+)(?:, in (.+))?$/.exec(l))) {
      lang = 'python';
      push(m[1], Number(m[2]), m[3]);
    } else if ((m = /^\s*at ([\w.$<>]+)\(([\w$]+\.(?:java|kt|scala)):(\d+)\)$/.exec(l))) {
      lang = 'java';
      push(m[2], Number(m[3]), m[1]);
    } else if ((m = /^\s*at (.+?) in (.+?):line (\d+)$/.exec(l))) {
      lang = 'dotnet';
      push(m[2], Number(m[3]), m[1]);
    } else if ((m = /^\s*(?:at |-->\s*)?((?:\.{0,2}\/|src\/|[\w-]+\/)[\w./-]+\.rs):(\d+)(?::\d+)?$/.exec(l))) {
      lang = 'rust';
      push(m[1], Number(m[2]));
    } else if ((m = /^\s+(\/?[\w./-]+\.go):(\d+)(?: \+0x[\da-f]+)?$/.exec(l))) {
      lang = 'go';
      push(m[1], Number(m[2]));
    }
  }
  const headline =
    lines.find((l) => /^(\w+\.)*\w*(Error|Exception)\b|^Traceback|^panic:|^thread '.+' panicked|^Unhandled exception|^fatal error/i.test(l.trim()) && !/^Traceback/.test(l.trim())) ??
    lines.find((l) => /(error|exception|panic|failed|crash)/i.test(l)) ??
    lines.find((l) => l.trim()) ??
    '';
  return { headline: clip(headline.trim(), 200), lang, frames };
}

export type CrashState = 'fixing' | 'fixed' | 'unproven' | 'failed';
export interface Crash {
  id: number;
  projectId: number;
  source: CrashSource;
  text: string;
  headline: string;
  frames: Frame[];
  conversationId: string | null;
  state: CrashState;
  /** The run that showed the bug (command and the end of its output). */
  before: { command: string; output: string } | null;
  /** The same run after the fix. */
  after: { command: string; output: string } | null;
  createdAt: string;
  endedAt: string | null;
}

const crashOf = (r: Row): Crash => ({ id: Number(r.id), projectId: Number(r.project_id), source: String(r.source) as CrashSource, text: String(r.text), headline: String(r.headline), frames: json<Frame[]>(r.frames, []), conversationId: r.conversation_id === null ? null : String(r.conversation_id), state: String(r.state) as CrashState, before: json(r.before, null), after: json(r.after, null), createdAt: String(r.created_at), endedAt: r.ended_at === null ? null : String(r.ended_at) });

export function crashes(app: AppContext, projectId: number, limit = 10): Crash[] {
  return (buildDb(app).prepare('SELECT * FROM build_crashes WHERE project_id = ? ORDER BY id DESC LIMIT ?').all(projectId, limit) as Row[]).map(crashOf);
}

/** Where a crash can come from now: the newest problem lines of the log watch and the preview's errors. */
export function crashSources(app: AppContext, projectId: number): { log: { runId: number; title: string; text: string; at: string }[]; preview: string[] } {
  const p = buildProject(app, projectId);
  const log = p.workspace
    ? shipStore(app)
        .runs(p.workspace, ['log', 'uptime'], 10)
        .filter((r) => r.status !== 'ok' && r.output.trim())
        .slice(0, 5)
        .map((r) => ({ runId: r.id, title: r.title, text: clip(r.output, 4000), at: r.startedAt }))
    : [];
  return { log, preview: latestPass(app, p.id)?.pass.errors ?? [] };
}

const done = new Map<number, Promise<void>>();
/** Tests: resolves when her work on a crash ends. */
export async function crashFinished(id: number): Promise<void> {
  await done.get(id);
}

const lastLines = (s: string, n = 15) => clip(s.split('\n').slice(-n).join('\n'), 1500);

/** Starts the fix: a new coding chat of the project with the crash; she reproduces it first, then fixes it. */
export function startCrashFix(app: AppContext, projectId: number, body: { source?: unknown; text?: unknown; runId?: unknown }): Crash {
  const p = buildProject(app, projectId);
  const dir = codeDir(app, p);
  const source: CrashSource = body.source === 'log' || body.source === 'preview' ? body.source : 'paste';
  let text = String(body.text ?? '').replace(/\r/g, '').trim();
  if (source === 'log' && !text && body.runId !== undefined) {
    const run = shipStore(app).run(Number(body.runId));
    if (run && run.workspace === p.workspace) text = run.output.trim();
  }
  if (source === 'preview' && !text) text = (latestPass(app, p.id)?.pass.errors ?? []).join('\n');
  text = text.slice(0, 20_000);
  if (!text) throw new BuildError(en('Paste the crash, the stack trace or what went wrong.'));
  const info = parseCrash(text);
  const test = projectChecks(dir).find((c) => c.kind === 'tests')?.command;
  const conversationId = projectChat(app, p, `Fix: ${info.headline || clip(text.split('\n')[0], 60)}`);
  const now = app.now().toISOString();
  const id = Number(buildDb(app).prepare("INSERT INTO build_crashes (project_id, source, text, headline, frames, conversation_id, state, created_at) VALUES (?, ?, ?, ?, ?, ?, 'fixing', ?)").run(p.id, source, text, info.headline || clip(text.split('\n')[0], 200), JSON.stringify(info.frames), conversationId, now).lastInsertRowid);
  const from = { paste: `${ownerName(app)} pasted this`, preview: "The app's preview showed these errors", log: "The server log watch caught these lines" }[source];
  const prompt = [
    `${from}. Find the cause and fix it.`,
    '```',
    clip(text, 8000),
    '```',
    ...(info.frames.length ? [`Where it points: ${info.frames.slice(0, 6).map((f) => `${f.file}:${f.line}${f.fn ? ` (${f.fn})` : ''}`).join(', ')}`] : []),
    test
      ? `Reproduce it first: write or run a test that shows the bug and see it FAIL (run ${test} or just that test). Then fix the code and run the same test again until it passes.`
      : 'This project has no test command. Show the problem first (run what shows it), then fix it and show that it is gone.',
    'End with a short report: what was wrong, what you changed, and the test that shows it is fixed.',
  ].join('\n');
  const work = herTurn(app, conversationId, prompt).then((r) => {
    const repro = reproOf(r.receipts, TEST_RUN, test);
    const runs = r.receipts.filter((x) => x.name === 'shell' && TEST_RUN.test(String(x.args.command ?? '')));
    const failed = repro ? runs.find((x) => String(x.args.command ?? '').replace(/\s+/g, ' ').trim() === repro.command && /^\[exit code [1-9]/.test(x.output)) : undefined;
    const passed = repro ? [...runs].reverse().find((x) => /^\[exit code 0/.test(x.output)) : undefined;
    const state: CrashState = r.error ? 'failed' : repro?.passes || (repro?.laterPass && passed) ? 'fixed' : 'unproven';
    buildDb(app)
      .prepare('UPDATE build_crashes SET state = ?, before = ?, after = ?, ended_at = ? WHERE id = ?')
      .run(state, failed ? JSON.stringify({ command: String(failed.args.command), output: lastLines(failed.output) }) : null, passed && state === 'fixed' ? JSON.stringify({ command: String(passed.args.command), output: lastLines(passed.output) }) : null, app.now().toISOString(), id);
  });
  done.set(id, work.finally(() => done.delete(id)));
  return crashOf(buildDb(app).prepare('SELECT * FROM build_crashes WHERE id = ?').get(id) as Row);
}
