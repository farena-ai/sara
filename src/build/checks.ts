// T208 group C: the project's own checks (tests, build, lint) in a folder, found from its files
// (src/projectknow.ts projectCommands, src/security/fix.ts detectTests) and run through the goal
// check runner (src/persist.ts runCommandCheck: the workspace sandbox, network off, a time limit,
// installs, deletes and system changes refused). Tests swap `checkDeps.run` for a stand-in.
import type { AppContext } from '../chat.ts';
import { runCommandCheck, type CheckKind, type CheckResult } from '../persist.ts';
import { projectCommands } from '../projectknow.ts';
import { detectTests } from '../security/fix.ts';
import { clip } from './store.ts';

export interface CheckLine {
  kind: CheckKind;
  command: string;
  ok: boolean;
  /** The failing line (or why it couldn't run); '' when green. */
  quote: string;
  passed?: number;
  failed?: number;
}

export const checkDeps = {
  run: (app: AppContext, dir: string, kind: CheckKind, command: string, signal: AbortSignal, timeoutMs: number): Promise<CheckResult> => runCommandCheck(app, dir, kind, command, signal, timeoutMs),
  timeoutMs: 5 * 60_000,
};

/** The commands a folder's project has: tests, then build, then lint (each at most once). */
export function projectChecks(dir: string): { kind: CheckKind; command: string }[] {
  let cmds: { test?: string; build?: string; lint?: string } = {};
  try {
    cmds = projectCommands(dir);
  } catch {
    /* not a project */
  }
  let test = cmds.test;
  if (!test) {
    try {
      test = detectTests(dir);
    } catch {
      /* unreadable */
    }
  }
  const out: { kind: CheckKind; command: string }[] = [];
  if (test) out.push({ kind: 'tests', command: test });
  if (cmds.build) out.push({ kind: 'build', command: cmds.build });
  if (cmds.lint) out.push({ kind: 'lint', command: cmds.lint });
  return out;
}

/** Runs every check of the folder's project, one after another. An empty list: the project has none. */
export async function runChecks(app: AppContext, dir: string, signal: AbortSignal = AbortSignal.timeout(20 * 60_000)): Promise<CheckLine[]> {
  const out: CheckLine[] = [];
  for (const c of projectChecks(dir)) {
    const r = await checkDeps.run(app, dir, c.kind, c.command, signal, checkDeps.timeoutMs);
    out.push({ kind: c.kind, command: c.command, ok: r.ok, quote: r.ok ? '' : clip(r.broken ?? r.quote ?? '', 300), ...(r.passed !== undefined ? { passed: r.passed } : {}), ...(r.failed !== undefined ? { failed: r.failed } : {}) });
  }
  return out;
}

/** "tests failed: expected 2, got 3" lines for notes and her prompt. */
export function failedLines(list: CheckLine[]): string[] {
  return list.filter((c) => !c.ok).map((c) => `${c.command}: ${c.quote || 'failed'}`);
}
