// T55 (coding correctness): "done" needs the tests to have run after the last change.
//
// The claim check only caught the words "tests pass", and any shell command backed them. Measured on
// the owner's models with the repository benchmark (2026-11-27): a model finishes with files changed
// after its last test run, or with no test run at all, and says it is done. So, in a coding
// conversation, when her reply would end the turn and
//   - she changed files this turn, and
//   - the project has tests (a test command found in its files, or she ran tests earlier this turn), and
//   - no test run came after her last change (or the last one failed and her reply does not say so),
// the app gives her one more step with a plain note: run the tests now and report the real result.
// At most DONE_GATE.nudges a turn; never when the owner said not to run the tests, in a goal or loop
// round (those have their own check), or when she has no shell.
//
// T137: two more checks, one step each at most (src/repro-criteria.ts): in a bug-fix turn, the test that
// failed before the fix must have been run again; and a task list's acceptance criteria are checked
// before the turn ends. When the reproduction passes, the turn closes with one quiet line saying so.
import type { Receipt } from './receipts.ts';
import { lspWrites } from './lsp-writes.ts';
import type { PlanItem } from './work-plan.ts';
import { criteriaNote, isBugFix, reproAgainNote, reproNote, reproOf, reproPassedNotice } from './repro-criteria.ts';
import { scanProject } from './projectknow.ts';

export const DONE_GATE = { nudges: 2 };

/** A shell command that runs a test suite. */
export const TEST_RUN = /\b(jest|vitest|pytest|unittest|mocha|go test|cargo test|npm t\b|npm (run )?test|pnpm (run )?test|yarn (run )?test|bun test|node --test|make (check|test)|npm run check|phpunit|rspec|dotnet test|gradle\w* test|mvn test)\b/i;
const FILE_CHANGE = new Set(['write_file', 'edit_file']);
const NO_TESTS = /\b(?:do not|don'?t|no need to|without|skip(?:ping)?)\b[^.!?\n]{0,30}\b(?:tests?|testing|run(?:ning)? (?:it|them|anything))\b/i;
const SAYS_FAILING = /\b(fail(?:s|ed|ing|ure)?|still (?:red|broken|failing)|not (?:yet )?(?:passing|working|fixed|done)|doesn[’']?t pass|do(?:es)? not pass|could ?n[o’']t|unable to|error(?:s)? (?:remain|left)|broken)\b/i;

const exitOf = (output: string): number | null => {
  const m = output.match(/^\[exit code (\d+)/);
  return m ? Number(m[1]) : null;
};

export interface DoneGateInput {
  receipts: Receipt[];
  reply: string;
  /** The project's own test command, when its files name one (src/projectknow.ts scanProject). */
  testCommand?: string;
  ownerText: string;
  ownerName: string;
  canStep: boolean;
  goalOrLoop: boolean;
  hasShell: boolean;
  /** T137: the owner's message reads as a bug fix and "reproduce first" is on. */
  bugFix?: boolean;
  /** T137: the task list's acceptance criteria (when that check is on). */
  criteria?: PlanItem[];
}

export type DoneGateWhy = 'not-run' | 'stale' | 'failed';

/** What is wrong with ending the turn here, if anything (pure; the nudge count is the caller's). */
export function doneGateWhy(o: Pick<DoneGateInput, 'receipts' | 'reply' | 'testCommand' | 'ownerText'>): { why: DoneGateWhy; command?: string } | undefined {
  if (NO_TESTS.test(o.ownerText)) return undefined;
  const lastChange = o.receipts.findLastIndex((r) => (FILE_CHANGE.has(r.name) || lspWrites(r.name, r.args)) && r.status === 'ok');
  if (lastChange < 0) return undefined;
  const tests = o.receipts.map((r, i) => ({ r, i })).filter((x) => x.r.name === 'shell' && TEST_RUN.test(String(x.r.args.command ?? '')));
  const last = tests.at(-1);
  const command = o.testCommand ?? (last ? String(last.r.args.command) : undefined);
  if (!command) return undefined;
  if (!last) return { why: 'not-run', command };
  if (last.i < lastChange) return { why: 'stale', command };
  if (last.r.status !== 'denied' && exitOf(last.r.output) !== 0 && !SAYS_FAILING.test(o.reply)) return { why: 'failed', command };
  return undefined;
}

export class DoneGate {
  nudges = 0;
  #reproAsked = false;
  #criteriaAsked = false;
  #closed = false;

  /** The note for one more step, or undefined when the turn may end. */
  note(o: DoneGateInput): string | undefined {
    if (!o.canStep || o.goalOrLoop) return undefined;
    const g = o.hasShell && this.nudges < DONE_GATE.nudges ? doneGateWhy(o) : undefined;
    if (!g) return this.#more(o);
    this.nudges++;
    const head = `[Note from the app, not from ${o.ownerName}: `;
    if (g.why === 'failed') return `${head}your last test run failed, and your reply does not say so. Fix what fails and run the tests again, or say plainly which tests still fail and why. Do not call the work done while they fail.]`;
    const what = g.why === 'stale' ? 'you changed files after your last test run, so that run says nothing about the code as it is now' : 'you changed files and have not run the tests';
    return `${head}${what}. Run them now (${g.command}), read the result, and then answer: if they pass, say so with the real numbers; if something fails, fix it or say plainly what still fails.]`;
  }

  /** T137: the reproduction run again, then the acceptance criteria (one step each, at most). */
  #more(o: DoneGateInput): string | undefined {
    if (SAYS_FAILING.test(o.reply)) return undefined;
    if (o.bugFix && o.hasShell && !this.#reproAsked && !NO_TESTS.test(o.ownerText)) {
      const r = reproOf(o.receipts, TEST_RUN, o.testCommand);
      if (r && !r.passes && r.laterPass) {
        this.#reproAsked = true;
        return reproAgainNote(o.ownerName, r.command);
      }
    }
    const changed = o.receipts.some((r) => (FILE_CHANGE.has(r.name) || lspWrites(r.name, r.args)) && r.status === 'ok');
    if (changed && !this.#criteriaAsked && o.criteria?.some((c) => c.state !== 'done')) {
      this.#criteriaAsked = true;
      return criteriaNote(o.ownerName, o.criteria);
    }
    return undefined;
  }

  /** T137: once a turn, when it ends: the quiet line for a bug reproduced first that passes now. */
  closing(o: Pick<DoneGateInput, 'receipts' | 'testCommand' | 'bugFix'>): ReturnType<typeof reproPassedNotice> | undefined {
    if (this.#closed || !o.bugFix) return undefined;
    const r = reproOf(o.receipts, TEST_RUN, o.testCommand);
    if (!r?.passes) return undefined;
    this.#closed = true;
    return reproPassedNotice(r.command);
  }
}

/**
 * T137: the note each step of a bug-fix turn carries (reproduce first), or undefined: not a bug fix, the
 * owner said not to run tests, or the project has no test command (then nothing changes).
 */
export function turnReproNote(ownerText: string, wsDir: string, ownerName: string): string | undefined {
  if (!wsDir || !isBugFix(ownerText) || NO_TESTS.test(ownerText)) return undefined;
  let testCommand: string | undefined;
  try {
    testCommand = scanProject(wsDir, wsDir).commands.test;
  } catch {
    /* no facts: no note */
  }
  return testCommand ? reproNote(ownerName, testCommand) : undefined;
}
