// T212 group A item C16 (owner, 2026-12-04): "Multi-agent build: a planner, a coder, a tester and a
// reviewer on one card, each with its own worktree, merged by the reviewer."
// A fourth way to build a card of the T208 build loop (src/build/card-loop.ts, mode 'crew'), built on
// what the team runs and "Fix this issue" already do: the role words of src/team.ts (coder → tester
// → reviewer, VERDICT lines read by src/team-runs.ts checkVerdict), C13 task worktrees
// (src/worktrees.ts) and her background turns (src/build/common.ts herTurn).
// - Planner: its own chat and worktree; reads the code and writes the plan (no edits).
// - Coder: its own chat and worktree (branch sara/<card>-coder); makes the change and commits.
// - Tester: its own chat and worktree; first takes the coder's branch in, then writes and runs the
//   tests for the card's done means and commits them; ends with VERDICT: PASS or FAIL.
// - Reviewer: the card's own chat and worktree. The coder's and the tester's branches are merged into
//   it (a conflict goes to the reviewer to resolve), then it reviews the diff against the done means
//   and ends with VERDICT: OK or FIX. One fix round: the coder fixes in its worktree, the tester and the
//   reviewer go again.
// The card then runs its checks and waits in Review for the owner's one OK, which merges the card's
// branch into the main checkout as for every build (nothing is pushed). The role worktrees are
// removed after that merge or when the build is thrown away; their commits are in the card's branch.
import type { AppContext } from '../chat.ts';
import type { Project } from '../planner.ts';
import { herTurn, projectChat, type TurnResult } from '../build/common.ts';
import { ROLES } from '../team.ts';
import { checkVerdict } from '../team-runs.ts';
import { gitRunner, type GitRun, type WorktreeRecord } from '../worktrees.ts';
import { clip, devDb, type Row } from './store.ts';

export type CrewRole = 'planner' | 'coder' | 'tester' | 'reviewer';
export const CREW_ROLES: readonly CrewRole[] = ['planner', 'coder', 'tester', 'reviewer'];
export type CrewState = 'waiting' | 'working' | 'done' | 'fix' | 'failed' | 'gone';
export interface CrewMember {
  role: CrewRole;
  conversationId: string;
  worktreeId: number | null;
  branch: string | null;
  state: CrewState;
  text: string;
  at: string;
}

/** The git the crew merges and commits with (tests swap it). */
export const crewDeps = { git: (): GitRun => gitRunner(), fixRounds: 1 };

export function crewOf(app: AppContext, runId: number): CrewMember[] {
  const rows = devDb(app).prepare('SELECT * FROM build_crew WHERE run_id = ?').all(runId) as Row[];
  return rows
    .map((r): CrewMember => {
      const wt = r.worktree_id === null ? undefined : app.worktrees?.get(Number(r.worktree_id));
      return { role: String(r.role) as CrewRole, conversationId: String(r.conversation_id), worktreeId: r.worktree_id === null ? null : Number(r.worktree_id), branch: wt && wt.state === 'active' ? wt.branch : null, state: String(r.state) as CrewState, text: String(r.text ?? ''), at: String(r.at) };
    })
    .sort((a, b) => CREW_ROLES.indexOf(a.role) - CREW_ROLES.indexOf(b.role));
}

function setMember(app: AppContext, runId: number, role: CrewRole, p: Partial<{ conversationId: string; worktreeId: number | null; state: CrewState; text: string }>): void {
  const db = devDb(app);
  const now = app.now().toISOString();
  const had = db.prepare('SELECT 1 FROM build_crew WHERE run_id = ? AND role = ?').get(runId, role);
  if (!had) {
    db.prepare('INSERT INTO build_crew (run_id, role, conversation_id, worktree_id, state, text, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(runId, role, p.conversationId ?? '', p.worktreeId ?? null, p.state ?? 'waiting', p.text ?? null, now);
    return;
  }
  const keys = Object.keys(p).map((k) => ({ conversationId: 'conversation_id', worktreeId: 'worktree_id', state: 'state', text: 'text' })[k as 'state']);
  const vals = Object.values(p).map((v) => (v === undefined ? null : (v as string | number | null)));
  db.prepare(`UPDATE build_crew SET ${keys.map((k) => `${k} = ?`).join(', ')}, at = ? WHERE run_id = ? AND role = ?`).run(...vals, now, runId, role);
}

export interface CrewRun {
  id: number;
  projectId: number;
  title: string;
  conversationId: string;
  round: number;
}

export interface CrewContext {
  app: AppContext;
  run: CrewRun;
  project: Project;
  /** The workspace folder (the main checkout). */
  dir: string;
  /** The card's own worktree (the reviewer's). */
  card: WorktreeRecord | undefined;
  /** The card block of the build prompts (card, done means, goal). */
  block: string;
  /** The owner's notes when the card was sent back. */
  notes?: string;
  /** Is the build still going? */
  on: () => boolean;
  /** A role spoke (shown on the card under "What each role said"). */
  said: (role: CrewRole, text: string) => void;
}

/** A role's own chat and worktree (made the first time it is needed; the reviewer's is the card's). */
async function member(c: CrewContext, role: CrewRole): Promise<{ conversationId: string; rec: WorktreeRecord | undefined; wt: string }> {
  const { app, run } = c;
  if (role === 'reviewer') {
    setMember(app, run.id, role, { conversationId: run.conversationId, worktreeId: c.card?.id ?? null });
    return { conversationId: run.conversationId, rec: c.card, wt: c.card ? app.worktrees!.dirOf(c.card, c.dir) : c.dir };
  }
  const had = crewOf(app, run.id).find((m) => m.role === role);
  const rec = had?.worktreeId != null ? app.worktrees?.get(had.worktreeId) : undefined;
  if (had && rec?.state === 'active') return { conversationId: had.conversationId, rec, wt: app.worktrees!.dirOf(rec, c.dir) };
  const conversationId = had?.conversationId || projectChat(app, c.project, `Build: ${run.title} (${role})`);
  const made = await app.worktrees!.start({ conversationId, workspace: c.project.workspace!, wsDir: c.dir, task: `${run.title} ${role}` });
  setMember(app, run.id, role, { conversationId, worktreeId: made.id, state: 'waiting' });
  return { conversationId, rec: made, wt: app.worktrees!.dirOf(made, c.dir) };
}

async function commitLeft(git: GitRun, wt: string, msg: string): Promise<void> {
  const st = await git(wt, ['status', '--porcelain', '--untracked-files=all']);
  if (st.code !== 0 || !st.out.trim()) return;
  await git(wt, ['add', '-A']);
  await git(wt, ['commit', '-q', '-m', clip(msg, 160)]);
}

/** Merges a branch into a worktree; on a conflict the merge is aborted and the output returned. */
async function mergeInto(git: GitRun, wt: string, branch: string, msg: string): Promise<{ ok: boolean; out: string }> {
  const m = await git(wt, ['merge', '--no-ff', '--no-edit', '-m', clip(msg, 160), branch]);
  if (m.code === 0) return { ok: true, out: m.out };
  await git(wt, ['merge', '--abort']);
  return { ok: false, out: m.out };
}

const PLAN = (block: string, notes?: string) => [`You are the PLANNER of a crew of four (planner, coder, tester, reviewer) building this card. Read the code you need and write a short plan for the coder and the tester: the files to change, the approach, the tests that prove each done-means item, the risks. Do not edit any file.`, ...(notes ? [`The owner sent the card back with notes: ${notes}`] : []), '', block].join('\n');
const CODE = (block: string, plan: string, fixes?: string) => [`You are the CODER of the crew, in your own worktree. ${ROLES.coder.instructions} Follow the planner's plan${fixes ? ' and fix what the tester and the reviewer found' : ''}. Commit your work in your worktree. Do not merge, push or deploy.`, 'The plan:', clip(plan, 4000), ...(fixes ? ['What to fix:', clip(fixes, 2000)] : []), '', block].join('\n');
const TEST = (block: string, plan: string, coderBranch: string) => [`You are the TESTER of the crew, in your own worktree. The coder's branch ${coderBranch} is merged into it. Write the tests that prove each done-means item (mark each with "done-means: dmN"), run the project's tests and commit the tests. Do not change the code under test. ${ROLES.tester.instructions}`, 'The plan:', clip(plan, 3000), '', block].join('\n');
const REVIEW = (block: string, base: string, merged: string[]) => [`You are the REVIEWER of the crew, in the card's own worktree. The app merged ${merged.join(' and ')} into it for you. Look at the diff against ${base} (git diff ${base}...HEAD), check it against the done means and the plan, and run the tests. Do not edit files except to resolve a merge. End with one line: "VERDICT: OK" or "VERDICT: FIX: <what to change>".`, '', block].join('\n');
const CONFLICT = (branch: string, out: string) => `Merging ${branch} into your worktree has conflicts, so the app stopped that merge. Merge it yourself (git merge ${branch}), resolve the conflicts so both the code and the tests keep working, and commit the merge. The output was:\n${clip(out, 1500)}`;

/**
 * The crew builds the card: planner → coder → tester → reviewer (merges and reviews), one fix round.
 * Returns the last turn (an error stops the build; the checks and Review follow in the card loop).
 */
export async function crewBuild(c: CrewContext): Promise<TurnResult> {
  const { app, run } = c;
  const git = crewDeps.git();
  const speak = async (role: CrewRole, conversationId: string, content: string): Promise<TurnResult> => {
    setMember(app, run.id, role, { state: 'working' });
    const r = await herTurn(app, conversationId, content);
    setMember(app, run.id, role, { state: r.error ? 'failed' : 'done', text: clip(r.reply || r.error || '', 3000) });
    c.said(role, r.reply || r.error || '');
    return r;
  };
  for (const role of CREW_ROLES) if (!crewOf(app, run.id).some((m) => m.role === role)) setMember(app, run.id, role, { conversationId: role === 'reviewer' ? run.conversationId : '', state: 'waiting' });

  const planner = await member(c, 'planner');
  const plan = await speak('planner', planner.conversationId, PLAN(c.block, c.notes));
  if (plan.error || !c.on()) return plan;

  let fixes: string | undefined;
  let last: TurnResult = plan;
  for (let round = 0; round <= crewDeps.fixRounds; round++) {
    const coder = await member(c, 'coder');
    const tester = await member(c, 'tester');
    if (round > 0 && tester.rec) await mergeInto(git, coder.wt, tester.rec.branch, `Take the tester's tests: ${run.title}`);
    const code = await speak('coder', coder.conversationId, CODE(c.block, plan.reply, fixes));
    if (code.error || !c.on()) return code;
    await commitLeft(git, coder.wt, `Coder: ${run.title}`);

    const took = coder.rec ? await mergeInto(git, tester.wt, coder.rec.branch, `Take the coder's change: ${run.title}`) : { ok: true, out: '' };
    if (!took.ok) {
      const res = await speak('tester', tester.conversationId, CONFLICT(coder.rec!.branch, took.out));
      if (res.error || !c.on()) return res;
    }
    const test = await speak('tester', tester.conversationId, TEST(c.block, plan.reply, coder.rec?.branch ?? 'the coder'));
    if (test.error || !c.on()) return test;
    await commitLeft(git, tester.wt, `Tester: tests for ${run.title}`);
    const tv = checkVerdict(test.reply);

    const reviewer = await member(c, 'reviewer');
    const merged: string[] = [];
    for (const m of [coder, tester]) {
      if (!m.rec) continue;
      await commitLeft(git, reviewer.wt, `Reviewer: ${run.title}`);
      const r = await mergeInto(git, reviewer.wt, m.rec.branch, `Merge ${m.rec.branch} (crew): ${run.title}`);
      if (!r.ok) {
        const res = await speak('reviewer', reviewer.conversationId, CONFLICT(m.rec.branch, r.out));
        if (res.error || !c.on()) return res;
      }
      merged.push(m.rec.branch);
    }
    const review = await speak('reviewer', reviewer.conversationId, REVIEW(c.block, c.card?.base ?? 'main', merged.length ? merged : ['the crew\'s branches']));
    last = review;
    if (review.error || !c.on()) return review;
    const rv = checkVerdict(review.reply);
    const bad = [tv && !tv.ok ? `Tester: ${tv.detail}` : '', rv && !rv.ok ? `Reviewer: ${rv.detail}` : ''].filter(Boolean);
    if (!bad.length) return review;
    fixes = bad.join('\n');
    setMember(app, run.id, 'coder', { state: 'fix' });
    if (round === crewDeps.fixRounds) return { ...review, reply: `${review.reply}\n\n${fixes}` };
  }
  return last;
}

/** After the owner's merge or a discard: the role worktrees go (their commits are in the card's branch). */
export async function endCrew(app: AppContext, runId: number, dir: string): Promise<void> {
  for (const m of crewOf(app, runId)) {
    if (m.role === 'reviewer' || m.worktreeId === null) continue;
    const rec = app.worktrees?.get(m.worktreeId);
    if (rec?.state === 'active') {
      try {
        await app.worktrees!.discard(rec, dir, { confirm: true });
      } catch {
        /* left for the Workspace page's worktree list */
      }
    }
    setMember(app, runId, m.role, { state: 'gone' });
  }
}

/** For her tool: "planner done, coder fix, tester done, reviewer working". */
export function crewLine(list: CrewMember[]): string {
  return list.map((m) => `${m.role} ${m.state}${m.branch ? ` (${m.branch})` : ''}`).join(', ');
}
