// T208 group C items 18 and 30 (owner, 2026-12-03): "Build this card". One card of a project's board
// is built in its own git worktree (src/worktrees.ts) by her coding turn with the card and its done
// means, then the project's own checks run there, then its preview (if she started one) is linked, and
// the card waits in Review for the owner's OK. OK merges the branch (the owner's click is the approval,
// as for Merge on the Workspace page; nothing is pushed). A failure or "Send back" returns the card with
// notes and she goes again in the same chat and worktree. The card moves by itself: Doing while she
// works, Review when it waits for the OK, Done after the merge, To do after a failure or a stop.
//
// Roles (item 30): a project can build its cards with three roles in turn, in the card's own chat and
// worktree: an architect plans (no edits), a builder makes it, a reviewer checks the diff against the
// done means and ends with VERDICT (src/team-runs.ts checkVerdict); one fix round, then the one final
// OK is the owner's, as above. A team run (src/team-runs.ts) is not used for this on purpose: it holds
// every file write back until its final approval, so a reviewer could not look at the code.
import type { AppContext } from '../chat.ts';
import { between, boardFor, type BoardStore, type Column } from '../board.ts';
import { en, trOwner } from '../i18n.ts';
import type { Project } from '../planner.ts';
import { briefItems, getBrief, type BriefItem } from '../project-brief.ts';
import { previewUrl } from '../preview.ts';
import { checkVerdict } from '../team-runs.ts';
import { gitRunner, WorktreeError, worktreeRel, type WorktreeRecord } from '../worktrees.ts';
import { buildProject, codeDir, herTurn, ownerName, projectChat, type TurnResult } from './common.ts';
import { failedLines, runChecks, type CheckLine } from './checks.ts';
import { BuildError, buildDb, buildMode, clip, json, type BuildMode, type Row } from './store.ts';
// T212 group A: test first with the red-to-green history (C1) and the crew of four (C16).
import { crewBuild, crewOf, endCrew, type CrewMember } from '../devloop/crew.ts';
import { redGreen, redGreenLine, redPrompt, redStep, untilGreen, type RedGreenRow } from '../devloop/red-green.ts';
import { testFirst } from '../devloop/store.ts';

export type BuildState = 'building' | 'checking' | 'review' | 'merged' | 'failed' | 'stopped' | 'discarded';
export type RoleName = 'architect' | 'builder' | 'reviewer' | 'planner' | 'coder' | 'tester';
export interface BuildRun {
  id: number;
  projectId: number;
  taskId: number;
  /** The card's title now ('' when the card is gone). */
  title: string;
  conversationId: string;
  worktreeId: number | null;
  /** The worktree's branch (while it exists). */
  branch: string | null;
  mode: BuildMode;
  state: BuildState;
  /** The role working now (roles mode). */
  phase: RoleName | null;
  round: number;
  checks: CheckLine[];
  preview: { url: string; port: number } | null;
  roles: { role: RoleName; text: string; round: number }[];
  /** T212 C1: every check run of this build, oldest first (red, rounds, green). */
  history: RedGreenRow[];
  /** T212 C16: the crew (mode crew): each role with its own chat and worktree. */
  crew: CrewMember[];
  notes: string;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  endedAt: string | null;
}

const LIVE: BuildState[] = ['building', 'checking'];
const ROLE_ROUNDS = 1;

/** Tests: resolves when the work on a build ends. */
const running = new Map<number, Promise<void>>();
export async function buildFinished(id: number): Promise<void> {
  while (running.has(id)) await running.get(id);
}

const board = (app: AppContext): BoardStore => app.board ?? boardFor(app.planner!);

function view(app: AppContext, r: Row): BuildRun {
  const wt = r.worktree_id === null ? undefined : app.worktrees?.get(Number(r.worktree_id));
  return {
    id: Number(r.id),
    projectId: Number(r.project_id),
    taskId: Number(r.task_id),
    title: app.planner?.task(Number(r.task_id))?.title ?? '',
    conversationId: String(r.conversation_id),
    worktreeId: r.worktree_id === null ? null : Number(r.worktree_id),
    branch: wt && wt.state === 'active' ? wt.branch : null,
    mode: r.mode === 'roles' ? 'roles' : r.mode === 'crew' ? 'crew' : 'solo',
    state: String(r.state) as BuildState,
    phase: r.phase ? (String(r.phase) as RoleName) : null,
    round: Number(r.round),
    checks: json<CheckLine[]>(r.checks, []),
    preview: json<BuildRun['preview']>(r.preview, null),
    roles: json<BuildRun['roles']>(r.roles, []),
    history: redGreen(app, Number(r.id)),
    crew: r.mode === 'crew' ? crewOf(app, Number(r.id)) : [],
    notes: r.notes === null ? '' : String(r.notes),
    error: r.error === null ? null : String(r.error),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    endedAt: r.ended_at === null ? null : String(r.ended_at),
  };
}

export function buildRun(app: AppContext, id: number): BuildRun | undefined {
  const r = buildDb(app).prepare('SELECT * FROM build_runs WHERE id = ?').get(id) as Row | undefined;
  return r ? view(app, r) : undefined;
}

export function buildRuns(app: AppContext, projectId: number, limit = 20): BuildRun[] {
  return (buildDb(app).prepare('SELECT * FROM build_runs WHERE project_id = ? ORDER BY id DESC LIMIT ?').all(projectId, limit) as Row[]).map((r) => view(app, r));
}

function patch(app: AppContext, id: number, p: Partial<Record<'state' | 'phase' | 'round' | 'checks' | 'preview' | 'roles' | 'notes' | 'error' | 'ended_at' | 'worktree_id', unknown>>): BuildRun {
  const keys = Object.keys(p);
  const vals = keys.map((k) => {
    const v = (p as Record<string, unknown>)[k];
    return v === undefined || v === null ? null : typeof v === 'object' ? JSON.stringify(v) : (v as string | number);
  });
  buildDb(app).prepare(`UPDATE build_runs SET ${keys.map((k) => `${k} = ?`).join(', ')}${keys.length ? ', ' : ''}updated_at = ? WHERE id = ?`).run(...vals, app.now().toISOString(), id);
  return buildRun(app, id)!;
}

/** The project board's Review column (made after Doing the first time a build needs it). */
export function reviewColumn(b: BoardStore, boardId: number): Column {
  const cols = b.columns(boardId);
  const had = cols.find((c) => /^review$/i.test(c.name));
  if (had) return had;
  const made = b.addColumn(boardId, 'Review', 'other');
  const now = b.columns(boardId);
  const doing = now.findIndex((c) => c.role === 'doing');
  if (doing >= 0) {
    const next = now.slice(doing + 1).find((c) => c.id !== made.id);
    const pos = between(now[doing].position, next?.position);
    if (pos !== undefined) return b.updateColumn(made.id, { position: pos }) ?? made;
  }
  return made;
}

/** The done-means items that belong to a card: the ones whose feature names it (else every open one). */
export function cardDoneMeans(app: AppContext, projectId: number, title: string): BriefItem<'doneMeans'>[] {
  const all = briefItems(app, projectId, 'doneMeans').filter((d) => d.status !== 'met');
  const t = title.toLowerCase();
  const mine = all.filter((d) => d.feature && (t.includes(d.feature.toLowerCase()) || d.feature.toLowerCase().includes(t)));
  return (mine.length ? mine : all).slice(0, 10);
}

function cardBlock(app: AppContext, p: Project, run: BuildRun, rec: WorktreeRecord | undefined): string {
  const card = app.planner?.task(run.taskId);
  const brief = getBrief(app, p.id);
  const done = cardDoneMeans(app, p.id, card?.title ?? '');
  return [
    `Card: ${card?.title ?? run.title}`,
    `Project: ${p.name}`,
    ...(card?.notes.trim() ? ['Notes:', clip(card.notes.trim(), 4000)] : []),
    ...(done.length ? ['Done means (each must be true when you finish):', ...done.map((d) => `- [${d.id}] ${d.feature ? `${d.feature}: ` : ''}${d.text}`)] : []),
    ...(brief.goal ? [`Project goal: ${brief.goal}`] : []),
    ...(brief.notDoing.length ? [`Not doing: ${brief.notDoing.slice(0, 5).join('; ')}`] : []),
    ...(rec ? [`You work in this card's own worktree: folder ${worktreeRel(rec)}, branch ${rec.branch} (from ${rec.base}). Your file and command tools already work there.`] : []),
  ].join('\n');
}

const BUILD_RULES = (owner: string) => `Rules: change only what this card needs. Run the project's tests when you are done. Commit your work in the worktree with a clear message. Do not merge, push or deploy: ${owner} looks at it and approves the merge. If the app has a preview, start it so ${owner} can look.`;

function soloPrompt(app: AppContext, p: Project, run: BuildRun, rec: WorktreeRecord | undefined, notes?: string): string {
  const owner = ownerName(app);
  if (notes !== undefined) return [`${owner} sent this card back to you${notes ? ' with notes' : ''}. Fix it in the same worktree.`, ...(notes ? ['Notes:', notes] : []), '', cardBlock(app, p, run, rec), '', BUILD_RULES(owner)].join('\n');
  return [`Build this card from my board, on your own, in the background. When it is done, reply with a short report of what you changed.`, '', cardBlock(app, p, run, rec), '', BUILD_RULES(owner)].join('\n');
}

function rolePrompt(app: AppContext, p: Project, run: BuildRun, rec: WorktreeRecord | undefined, role: RoleName, o: { plan?: string; fixes?: string; notes?: string }): string {
  const owner = ownerName(app);
  const block = cardBlock(app, p, run, rec);
  if (role === 'architect') return [`You are the ARCHITECT for this card. Read the code you need and write a short plan: the files to change, the approach, the tests to add, the risks. Do not edit any file in this step.`, ...(o.notes ? [`${owner} sent the card back with notes: ${o.notes}`] : []), '', block].join('\n');
  if (role === 'builder') return [`You are the BUILDER for this card. Follow the architect's plan${o.fixes ? ' and fix what the reviewer found' : ''}. Make the change, run the tests and commit in the worktree.`, ...(o.plan ? ['The plan:', clip(o.plan, 4000)] : []), ...(o.fixes ? ['The reviewer found:', clip(o.fixes, 2000)] : []), '', block, '', BUILD_RULES(owner)].join('\n');
  return [`You are the REVIEWER for this card. Look at the diff of the worktree against ${rec?.base ?? 'its base'} (git diff ${rec?.base ?? 'main'}...HEAD) and check it against the done means and the plan. Do not edit files. End with one line: "VERDICT: OK" or "VERDICT: FIX: <what to change>".`, '', block].join('\n');
}

/** Starts building a card (the owner's "Build this card", or her tool after his OK). */
export async function startBuild(app: AppContext, projectId: number, taskId: number, o: { mode?: BuildMode } = {}): Promise<BuildRun> {
  const p = buildProject(app, projectId);
  const dir = codeDir(app, p);
  const card = app.planner?.task(taskId);
  if (!card || card.projectId !== p.id) throw new BuildError(en('That card is not on this project.'), 404);
  const busy = buildDb(app).prepare(`SELECT id FROM build_runs WHERE task_id = ? AND state IN ('building', 'checking') LIMIT 1`).get(taskId) as Row | undefined;
  if (busy) throw new BuildError(en('This card is being built already.'), 409);
  if (!app.worktrees) throw new BuildError(en('Task worktrees are not available here.'), 409);
  if (!app.runTracked) throw new BuildError(en('Background work is not available on this server.'), 409);
  const conversationId = projectChat(app, p, `Build: ${card.title}`);
  let rec: WorktreeRecord;
  try {
    rec = await app.worktrees.start({ conversationId, workspace: p.workspace!, wsDir: dir, task: card.title });
  } catch (err) {
    app.store.deleteConversation(conversationId);
    throw new BuildError(err instanceof WorktreeError ? err.message : (err as Error).message, 409);
  }
  const now = app.now().toISOString();
  const mode = o.mode ?? buildMode(app, p.id);
  const id = Number(buildDb(app).prepare(`INSERT INTO build_runs (project_id, task_id, conversation_id, worktree_id, mode, state, round, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'building', 1, ?, ?)`).run(p.id, taskId, conversationId, rec.id, mode, now, now).lastInsertRowid);
  const b = board(app);
  b.moveToRole(taskId, 'doing', 'sara');
  b.log(taskId, 'sara', 'started', { build: id, branch: rec.branch, conversationId });
  drive(app, id);
  return buildRun(app, id)!;
}

function drive(app: AppContext, id: number, notes?: string): void {
  const work = (async () => {
    try {
      await work1(app, id, notes);
    } catch (err) {
      fail(app, id, (err as Error).message);
    }
  })().finally(() => running.delete(id));
  running.set(id, work);
}

const stillOn = (app: AppContext, id: number) => LIVE.includes(buildRun(app, id)?.state ?? 'stopped');

async function work1(app: AppContext, id: number, notes?: string): Promise<void> {
  let run = buildRun(app, id)!;
  const p = buildProject(app, run.projectId);
  const dir = codeDir(app, p);
  const rec = run.worktreeId === null ? undefined : app.worktrees?.get(run.worktreeId);
  const where = () => (rec && rec.state === 'active' ? app.worktrees!.dirOf(rec, dir) : dir);
  // T212 C1: test first: the failing tests from the card's done means before any code (the red step).
  const tf = testFirst(app, p.id);
  if (tf && notes === undefined && !run.history.length) {
    const red = await redStep(app, run, redPrompt(app, p, run.title, cardDoneMeans(app, p.id, run.title), where(), rec), where);
    if (!stillOn(app, id)) return;
    if (red.turn.error) return fail(app, id, red.turn.error);
  }
  let turn: TurnResult;
  if (run.mode === 'crew') {
    // T212 C16: planner, coder, tester and reviewer, each in its own chat and worktree; the reviewer merges.
    const roles = [...run.roles];
    turn = await crewBuild({
      app,
      run,
      project: p,
      dir,
      card: rec,
      block: cardBlock(app, p, run, rec),
      ...(notes ? { notes } : {}),
      on: () => stillOn(app, id),
      said: (role, text) => {
        roles.push({ role, text: clip(text, 3000), round: run.round });
        patch(app, id, { phase: role, roles: roles.slice(-12) });
      },
    });
    patch(app, id, { phase: null });
  } else if (run.mode === 'roles') {
    const roles = [...run.roles];
    const say = async (role: RoleName, content: string): Promise<TurnResult> => {
      patch(app, id, { phase: role });
      const r = await herTurn(app, run.conversationId, content);
      roles.push({ role, text: clip(r.reply, 3000), round: run.round });
      patch(app, id, { roles: roles.slice(-12) });
      return r;
    };
    const plan = await say('architect', rolePrompt(app, p, run, rec, 'architect', { ...(notes ? { notes } : {}) }));
    if (plan.error || !stillOn(app, id)) return void (plan.error && fail(app, id, plan.error));
    turn = await say('builder', rolePrompt(app, p, run, rec, 'builder', { plan: plan.reply }));
    for (let i = 0; i <= ROLE_ROUNDS && !turn.error && stillOn(app, id); i++) {
      const review = await say('reviewer', rolePrompt(app, p, run, rec, 'reviewer', {}));
      if (review.error) {
        turn = review;
        break;
      }
      const v = checkVerdict(review.reply);
      if (!v || v.ok || i === ROLE_ROUNDS) {
        if (v && !v.ok) patch(app, id, { notes: clip(`Reviewer: ${v.detail}`, 1000) });
        break;
      }
      turn = await say('builder', rolePrompt(app, p, run, rec, 'builder', { plan: plan.reply, fixes: v.detail }));
    }
    patch(app, id, { phase: null });
  } else {
    turn = await herTurn(app, run.conversationId, soloPrompt(app, p, run, rec, notes));
  }
  if (!stillOn(app, id)) return;
  if (turn.error) return fail(app, id, turn.error);
  run = patch(app, id, { state: 'checking' });
  const first = await runChecks(app, where());
  if (!stillOn(app, id)) return;
  // T212 C1: each check run is kept; a test-first build gets fix rounds until the checks pass.
  const green = await untilGreen(app, run, first, where, { testFirst: tf, hooks: { on: () => stillOn(app, id), state: (state) => void patch(app, id, { state }) } });
  if (!stillOn(app, id)) return;
  if (green.error) return fail(app, id, green.error);
  const checks = green.checks;
  const prev = app.previews?.list({ conversationId: run.conversationId })[0];
  patch(app, id, { checks, preview: prev ? { url: previewUrl(prev), port: prev.port } : null });
  const bad = failedLines(checks);
  if (bad.length) return fail(app, id, `Checks failed: ${bad.join(' · ')}`);
  // T212 H I10 (docs/VISUAL.md): the vision check looks at the preview in the background (Build tab).
  if (prev) void import('../visual/vision-check.ts').then((m) => m.visionAfterBuild(app, p.id, previewUrl(prev), id)).catch(() => undefined);
  toReview(app, id);
}

function toReview(app: AppContext, id: number): void {
  const run = patch(app, id, { state: 'review', error: null });
  const b = board(app);
  const card = b.card(run.taskId);
  if (card) {
    const col = reviewColumn(b, card.boardId);
    if (card.columnId !== col.id) b.move(run.taskId, col.id, { who: 'sara' });
    b.log(run.taskId, 'sara', 'asked', { build: id, review: true });
  }
  const s = app.settings.get();
  void app.push?.notifyOwner(trOwner('Ready for your OK: {title}', s, { title: clip(run.title, 60) }), trOwner('Look at it and approve the merge.', s), run.conversationId, `build-${id}`).catch(() => undefined);
}

function fail(app: AppContext, id: number, why: string): void {
  const run = buildRun(app, id);
  if (!run || !LIVE.includes(run.state)) return;
  const notes = clip(why, 1500);
  patch(app, id, { state: 'failed', phase: null, notes, error: notes });
  const b = board(app);
  if (b.card(run.taskId)) {
    b.moveToRole(run.taskId, 'todo', 'sara');
    b.comment(run.taskId, 'sara', `The build did not pass: ${notes}`);
    b.log(run.taskId, 'sara', 'failed', { build: id });
  }
}

/** The owner's OK: what is left uncommitted is committed, the branch is merged, the card is Done. */
export async function approveBuild(app: AppContext, id: number): Promise<BuildRun> {
  const run = buildRun(app, id);
  if (!run) throw new BuildError(en('No such build.'), 404);
  if (run.state !== 'review') throw new BuildError(en('This build is not waiting for your OK.'), 409);
  const p = buildProject(app, run.projectId);
  const dir = codeDir(app, p);
  const rec = run.worktreeId === null ? undefined : app.worktrees?.get(run.worktreeId);
  if (rec?.state === 'active' && app.worktrees) {
    try {
      const st = await app.worktrees.status(rec, dir);
      if (st.dirty.length) {
        const git = buildDeps.git();
        const wt = app.worktrees.dirOf(rec, dir);
        await git(wt, ['add', '-A']);
        const c = await git(wt, ['commit', '-m', `Build: ${clip(run.title || rec.task, 120)}`]);
        if (c.code !== 0) throw new WorktreeError('git', c.out || 'git commit failed');
      }
      await app.worktrees.merge(rec, dir);
    } catch (err) {
      throw new BuildError(err instanceof Error ? err.message : String(err), 409);
    }
  }
  if (run.mode === 'crew') await endCrew(app, id, dir);
  const done = patch(app, id, { state: 'merged', ended_at: app.now().toISOString() });
  const b = board(app);
  if (b.card(run.taskId)) {
    b.moveToRole(run.taskId, 'done', 'me');
    b.log(run.taskId, 'me', 'answered', { build: id, approved: true });
  }
  return done;
}

/** "Send back" with notes (from Review), or "Try again" (after a failure): she goes again in the same chat and worktree. */
export function againBuild(app: AppContext, id: number, notes: string): BuildRun {
  const run = buildRun(app, id);
  if (!run) throw new BuildError(en('No such build.'), 404);
  const text = notes.replace(/\r/g, '').trim().slice(0, 2000);
  if (run.state === 'review' && !text) throw new BuildError(en('Write what to change.'));
  if (run.state !== 'review' && run.state !== 'failed') throw new BuildError(en('This build is not waiting for your OK.'), 409);
  if (run.worktreeId !== null && app.worktrees?.get(run.worktreeId)?.state !== 'active') throw new BuildError(en('This build is not waiting for your OK.'), 409);
  const next = patch(app, id, { state: 'building', round: run.round + 1, error: null, notes: text || null, checks: null, ended_at: null });
  const b = board(app);
  if (b.card(run.taskId)) {
    b.moveToRole(run.taskId, 'doing', 'me');
    if (text) b.comment(run.taskId, 'me', text);
    b.log(run.taskId, 'me', 'answered', { build: id, sentBack: Boolean(text) });
  }
  drive(app, id, text);
  return next;
}

/** Stop: her turn stops, the card goes back to To do; the worktree stays for "Try again". */
export function stopBuild(app: AppContext, id: number): BuildRun {
  const run = buildRun(app, id);
  if (!run) throw new BuildError(en('No such build.'), 404);
  if (!LIVE.includes(run.state)) throw new BuildError(en('This build is not running.'), 409);
  const out = patch(app, id, { state: 'failed', phase: null, notes: 'Stopped.', error: 'Stopped.' });
  app.stopTurn?.(run.conversationId);
  const b = board(app);
  if (b.card(run.taskId)) {
    b.moveToRole(run.taskId, 'todo', 'me');
    b.log(run.taskId, 'me', 'failed', { build: id, stopped: true });
  }
  return out;
}

/** Throw the build away: the worktree and its branch are deleted (the owner confirmed). */
export async function discardBuild(app: AppContext, id: number): Promise<BuildRun> {
  const run = buildRun(app, id);
  if (!run) throw new BuildError(en('No such build.'), 404);
  if (LIVE.includes(run.state)) throw new BuildError(en('Stop the build first.'), 409);
  if (run.state === 'merged' || run.state === 'discarded') return run;
  const rec = run.worktreeId === null ? undefined : app.worktrees?.get(run.worktreeId);
  if (run.mode === 'crew') await endCrew(app, id, codeDir(app, buildProject(app, run.projectId)));
  if (rec?.state === 'active') {
    const p = buildProject(app, run.projectId);
    try {
      await app.worktrees!.discard(rec, codeDir(app, p), { confirm: true });
    } catch (err) {
      throw new BuildError((err as Error).message, 409);
    }
  }
  return patch(app, id, { state: 'discarded', ended_at: app.now().toISOString() });
}

/** After a restart: a build that was going waits as failed ("Try again" continues it). */
export function sweepBuilds(app: AppContext): number {
  const left = buildDb(app).prepare(`SELECT task_id FROM build_runs WHERE state IN ('building', 'checking')`).all() as Row[];
  const r = buildDb(app).prepare(`UPDATE build_runs SET state = 'failed', phase = NULL, notes = 'The server restarted while she was building this.', error = 'restart', updated_at = ? WHERE state IN ('building', 'checking')`).run(app.now().toISOString());
  // Their cards go back to To do (Try again picks them up).
  try {
    const b = app.planner ? board(app) : undefined;
    for (const x of left) if (b?.card(Number(x.task_id))) b.moveToRole(Number(x.task_id), 'todo', 'me');
  } catch {
    /* the board is not there yet: the cards stay where they are */
  }
  return Number(r.changes);
}

/** The git the OK commits leftovers with (tests swap it). */
export const buildDeps = { git: () => gitRunner() };

/** For her tool and the panel: one build in a line. */
export function buildLine(r: BuildRun): string {
  const what = { building: r.phase ? `building (${r.phase})` : 'building', checking: 'running the checks', review: 'waiting for your OK', merged: 'merged', failed: 'failed', stopped: 'stopped', discarded: 'thrown away' }[r.state];
  const rg = redGreenLine(r.history);
  return `Build #${r.id} "${r.title}": ${what}${r.state === 'failed' && r.notes ? ` (${clip(r.notes, 200)})` : ''}${r.preview ? `, preview ${r.preview.url}` : ''}${rg ? `. Checks: ${rg}` : ''}`;
}
