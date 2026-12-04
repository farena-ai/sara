// T212 group A item C1 (owner, 2026-12-04): "A test-first loop: write the failing test from the card's
// done means, then code until it passes, with the red-to-green shown on the card."
// Built on the T208 build loop (src/build/card-loop.ts) and its checks (src/build/checks.ts):
// - Test first (a per-project switch on the Build cards card): before any code, her turn writes the
//   tests for the card's done means in the project's own framework (marked "done-means: dmN" as the
//   T208 tests-from-done-means do) and runs them: that is the red step.
// - Then she builds the card as before (alone, three roles or the crew), the checks run, and while they
//   fail she gets the failing lines back for up to N fix rounds (Settings → Projects & building →
//   Debugging and profiling), each checked again.
// - Every check run of every build is kept (build_redgreen), test first or not, so each card shows its
//   history: red, the rounds, green.
import type { AppContext } from '../chat.ts';
import type { Project } from '../planner.ts';
import type { WorktreeRecord } from '../worktrees.ts';
import { failedLines, runChecks, type CheckLine } from '../build/checks.ts';
import { herTurn, ownerName, type TurnResult } from '../build/common.ts';
import { testFramework } from '../build/done-tests.ts';
import type { BriefItem } from '../project-brief.ts';
import { clip, devDb, devLimits, type Row } from './store.ts';

/** red: the tests written before any code; check: after a build turn; fix: after a fix round. */
export type RedGreenStep = 'red' | 'check' | 'fix';
export interface RedGreenRow {
  round: number;
  step: RedGreenStep;
  ok: boolean;
  passed: number | null;
  failed: number | null;
  quote: string;
  at: string;
}

/** One check run of a build, summed up (passed and failed from the test line, the first failing quote). */
export function recordChecks(app: AppContext, run: { id: number; projectId: number; round: number }, step: RedGreenStep, checks: CheckLine[]): RedGreenRow {
  const tests = checks.filter((c) => c.kind === 'tests');
  const sum = (k: 'passed' | 'failed') => (tests.some((c) => c[k] !== undefined) ? tests.reduce((n, c) => n + (c[k] ?? 0), 0) : null);
  const passed = sum('passed');
  const failed = sum('failed');
  const ok = checks.every((c) => c.ok);
  const quote = clip(checks.find((c) => !c.ok)?.quote ?? (checks.length ? '' : 'The project has no checks to run.'), 300);
  const at = app.now().toISOString();
  devDb(app).prepare('INSERT INTO build_redgreen (run_id, project_id, round, step, ok, passed, failed, quote, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(run.id, run.projectId, run.round, step, ok ? 1 : 0, passed, failed, quote, at);
  return { round: run.round, step, ok, passed, failed, quote, at };
}

/** A build's red-to-green history, oldest first. */
export function redGreen(app: Pick<AppContext, 'store'>, runId: number): RedGreenRow[] {
  return (devDb(app).prepare('SELECT * FROM build_redgreen WHERE run_id = ? ORDER BY id').all(runId) as Row[]).map((r) => ({
    round: Number(r.round),
    step: String(r.step) as RedGreenStep,
    ok: Number(r.ok) === 1,
    passed: r.passed === null ? null : Number(r.passed),
    failed: r.failed === null ? null : Number(r.failed),
    quote: String(r.quote ?? ''),
    at: String(r.at),
  }));
}

/** For her tool and the card: "red (2 failing) → fix 1: red (1 failing) → fix 2: green (6 passed)". */
export function redGreenLine(rows: RedGreenRow[]): string {
  if (!rows.length) return '';
  return rows
    .map((r, i) => {
      const what = r.ok ? `green${r.passed !== null ? ` (${r.passed} passed)` : ''}` : `red${r.failed !== null ? ` (${r.failed} failing)` : ''}`;
      const n = rows.slice(0, i + 1).filter((x) => x.step === 'fix').length;
      return `${r.step === 'red' ? 'tests first' : r.step === 'fix' ? `fix ${n}` : `round ${r.round}`}: ${what}`;
    })
    .join(' → ');
}

/** The red step's prompt: the failing tests from the card's done means, no feature code yet. */
export function redPrompt(app: AppContext, p: Project, cardTitle: string, done: BriefItem<'doneMeans'>[], dir: string, rec: WorktreeRecord | undefined): string {
  const fw = testFramework(dir);
  const owner = ownerName(app);
  return [
    `Test first, for the card "${cardTitle}" of ${p.name}. Before you change any code, write the tests for what this card must do, in the project's own test framework${fw ? ` (${fw.name}, run with: ${fw.command}; put them ${fw.hint})` : ''}.`,
    ...(done.length ? ['One test (or a small group) per item, marked with its id exactly like "done-means: dm3" in the test name or a comment right above it:', ...done.map((d) => `- ${d.id}: ${d.feature ? `${d.feature}: ` : ''}${d.text}`)] : ['The card has no done-means items, so write the tests from the card itself.']),
    'Test the behaviour from the outside. Run them: they should FAIL now, because the feature is not there yet. Do not write the feature in this step. Commit the tests.',
    ...(rec ? [`You work in this card's own worktree (branch ${rec.branch}).`] : []),
    `${owner} sees the red-to-green history on the card.`,
  ].join('\n');
}

/** The fix prompt of a test-first round: the failing lines, and "make them pass without weakening them". */
export function fixPrompt(bad: string[], round: number, of: number): string {
  return [`The checks still fail (fix round ${round} of ${of}). Make them pass by fixing the code, not by weakening or deleting the tests.`, 'What failed:', ...bad.slice(0, 8).map((b) => `- ${clip(b, 400)}`), 'Run the tests again when you are done and commit in the worktree.'].join('\n');
}

export interface GreenHooks {
  /** Is the build still going (not stopped)? */
  on: () => boolean;
  /** The build is working again / checking again. */
  state: (s: 'building' | 'checking') => void;
}

/**
 * The red step: her turn writes the tests, then the checks run and the result is kept as "red"
 * (it may already be green when the feature was there). Returns her turn (an error stops the build).
 */
export async function redStep(app: AppContext, run: { id: number; projectId: number; round: number; conversationId: string }, prompt: string, where: () => string): Promise<{ turn: TurnResult; row?: RedGreenRow }> {
  const turn = await herTurn(app, run.conversationId, prompt);
  if (turn.error) return { turn };
  const checks = await runChecks(app, where());
  return { turn, row: recordChecks(app, run, 'red', checks) };
}

/**
 * After the build turn: the checks are kept as one step; in a test-first build, while they fail, she
 * gets up to N fix rounds (each kept). Returns the last checks.
 */
export async function untilGreen(app: AppContext, run: { id: number; projectId: number; round: number; conversationId: string }, first: CheckLine[], where: () => string, o: { testFirst: boolean; hooks: GreenHooks }): Promise<{ checks: CheckLine[]; error?: string }> {
  recordChecks(app, run, 'check', first);
  let checks = first;
  if (!o.testFirst) return { checks };
  const rounds = devLimits(app.settings.get()).testFirstRounds;
  for (let i = 1; i <= rounds && failedLines(checks).length && o.hooks.on(); i++) {
    o.hooks.state('building');
    const turn = await herTurn(app, run.conversationId, fixPrompt(failedLines(checks), i, rounds));
    if (!o.hooks.on()) return { checks };
    if (turn.error) return { checks, error: turn.error };
    o.hooks.state('checking');
    checks = await runChecks(app, where());
    recordChecks(app, run, 'fix', checks);
  }
  return { checks };
}
