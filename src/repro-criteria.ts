// T137 (coding correctness, docs/DECISIONS.md "Not built yet from the list"): reproduce first, and
// acceptance criteria up front. No model call of its own: a short note from the app, the task list's
// criteria (src/work-plan.ts), and two more checks in the done gate (src/done-gate.ts).
//
// Reproduce first: when the owner's message reads as a bug fix and the project has a test command,
// every step of the turn carries one short note: show the bug with a failing test first, then fix it,
// then run that test again. Nothing is refused or required: with no test runner, or a bug no test can
// show, she fixes it as usual and the app says nothing. At the end the done gate looks at what really
// ran: a test run that failed before her last change is the reproduction; if a later run of the same
// command (or the whole suite) passed, the turn gets one quiet line saying so; if only some other run
// passed, she gets one more step to run the reproduction again.
//
// Acceptance criteria: work_plan "set" takes a few short criteria with the steps. When a coding turn
// that changed files would end with criteria not marked met, she gets one more step to check them
// (or to say plainly which are not met). The list shows them under the steps as a quiet checklist.
import { en, fill } from './i18n.ts';
import type { Receipt } from './receipts.ts';
import type { PlanItem } from './work-plan.ts';
import { lspWrites } from './lsp-writes.ts';

/** The owner's message reads as a bug fix ("fix", "bug", "broken", "crashes", "doesn't work", …). */
const BUG_FIX = /\b(?:fix(?:es|ed|ing)?|bugs?|buggy|broken|crash(?:es|ed|ing)?|regression|reproduce|doesn[’']?t work|does not work|not working|stopped working|throws?|exception|fails?|failing)\b/i;
/** A broad reading on purpose: a request that only mentions a fix word gets a harmless note, nothing more. */
export function isBugFix(ownerText: string): boolean {
  return BUG_FIX.test(ownerText);
}

/** The note on each step of a bug-fix turn (only when the project has a test command). */
export function reproNote(ownerName: string, testCommand: string): string {
  return `[Note from the app, not from ${ownerName}: this reads as a bug fix, and the project has tests (${testCommand}). If you can, reproduce it first: write or run a test that shows the bug and see it fail, then fix the code and run that same test again. If no test can show it, fix it as usual.]`;
}

const exitOf = (output: string): number | null => {
  const m = output.match(/^\[exit code (\d+)/);
  return m ? Number(m[1]) : null;
};
const FILE_CHANGE = new Set(['write_file', 'edit_file']);
const norm = (c: unknown) => String(c ?? '').replace(/\s+/g, ' ').trim();

export interface Repro {
  /** The test command that failed before the fix. */
  command: string;
  /** A later run of that command (or the project's whole test command) passed after the last change. */
  passes: boolean;
  /** Some test run passed after the last change (maybe a narrower or other command). */
  laterPass: boolean;
}

/**
 * The reproduction in this turn's receipts, if there was one: a test run that failed (a real non-zero
 * exit) before her last file change.
 */
export function reproOf(receipts: Receipt[], testRun: RegExp, testCommand?: string): Repro | undefined {
  const lastChange = receipts.findLastIndex((r) => (FILE_CHANGE.has(r.name) || lspWrites(r.name, r.args)) && r.status === 'ok');
  if (lastChange < 0) return undefined;
  const runs = receipts.map((r, i) => ({ r, i, cmd: norm(r.args.command) })).filter((x) => x.r.name === 'shell' && x.r.status !== 'denied' && testRun.test(x.cmd));
  const failed = runs.find((x) => x.i < lastChange && (exitOf(x.r.output) ?? 0) > 0);
  if (!failed) return undefined;
  const after = runs.filter((x) => x.i > lastChange && exitOf(x.r.output) === 0);
  const whole = testCommand ? norm(testCommand) : undefined;
  return { command: failed.cmd, passes: after.some((x) => x.cmd === failed.cmd || x.cmd === whole), laterPass: after.length > 0 };
}

/** The one more step when the reproduction was not run again after the fix. */
export function reproAgainNote(ownerName: string, command: string): string {
  return `[Note from the app, not from ${ownerName}: before the fix, ${command} failed and showed the bug. Run it again now and say plainly whether it passes.]`;
}

/** The one more step when acceptance criteria on the task list are not checked yet. */
export function criteriaNote(ownerName: string, criteria: PlanItem[]): string {
  const open = criteria.map((c, i) => ({ c, n: i + 1 })).filter((x) => x.c.state !== 'done');
  const list = open.map((x) => `C${x.n} "${x.c.text}"`).join('; ');
  return `[Note from the app, not from ${ownerName}: your task list has acceptance criteria you have not checked yet: ${list}. Check each one now (run or read what shows it) and mark it met with work_plan (action "met", criterion: its number). If one is not met, fix it or say plainly which one and why.]`;
}

/** The quiet line at the end of a turn whose bug was reproduced first and passes now. */
export function reproPassedNotice(command: string): { type: 'notice'; kind: 'lookup'; text: string; key: string; params: Record<string, unknown> } {
  const key = en('Reproduced the bug first: {command} failed before the fix and passes now.');
  const params = { command };
  return { type: 'notice', kind: 'lookup', text: fill(key, params), key, params };
}

/**
 * Start-up (src/main.ts): a first start writes `precise.checks.reproFirst` and `.criteria` on. An
 * existing install gets nothing written: missing reads as off, as before the update, and its settings
 * file stays byte for byte (Settings → Projects & building → Check her edits turns them on). True when written.
 */
export function migrateReproCriteria(
  settings: { get(): { precise?: { checks?: Record<string, unknown> } & Record<string, unknown> }; update(patch: { precise: Record<string, unknown> }): unknown },
  existingInstall: boolean,
): boolean {
  const p = settings.get().precise;
  if (existingInstall || p?.checks?.reproFirst !== undefined || p?.checks?.criteria !== undefined) return false;
  settings.update({ precise: { ...p, checks: { ...p?.checks, reproFirst: true, criteria: true } } });
  return true;
}
