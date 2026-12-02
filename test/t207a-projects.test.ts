// T207 group A (owner, 2026-12-02): the project home (item 1), the daily dev log (item 2), time per
// project recorded automatically (item 9) and starting from one of the owner's own projects (item 10).
// Behaviour tests over a temp data folder: git is a stand-in (one test uses the real git on a temp
// repository), the model is a fake. Invented owner: Alex.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { boardFor } from '../src/board.ts';
import { checksDb, closeChecks } from '../src/diagnostics.ts';
import { devLog, devLogText, devLogTick, devLogTile, lookBackDay } from '../src/dev-log.ts';
import { codingProjects, homeDb, nextStepOf, projectHome, projectHomePrefs, projectHomeText, readGit, saveProjectHomePrefs, setNextStep, statusText, type GitFacts, type GitReader } from '../src/project-home.ts';
import { copyFromProject, copyText, planCopy, renameCopy, templateWorkspaces } from '../src/project-copy.ts';
import { editProjectEntry, projectTimeTick, projectWeek, recordProjectTime, removeProjectEntry, sessionsOf, weekOf } from '../src/project-time.ts';
import { createProjectHomeTools, findProject } from '../src/tools/project-home.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { workspaceDir, workspacesBase } from '../src/tools/workspace.ts';
import { timeStoreOf } from '../src/work/time.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

const NOW = '2026-12-02T15:00:00Z'; // Wed Dec 2 2026, 9:00 AM in Chicago

function setup(t: { after: (fn: () => void) => void }, at = NOW) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date(at) };
  const app: TestApp = makeApp(dir, clock);
  app.settings.update({ timeZone: 'America/Chicago', ownerName: 'Alex' } as never);
  t.after(() => {
    closeChecks(app);
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Shop')!;
  app.planner!.updateProject(pid, { workspace: 'shop' });
  const ws = workspaceDir(workspacesBase(app), 'shop');
  return { app, clock, dir, pid, ws };
}

const fakeGit = (facts: Partial<GitFacts> = {}): { git: GitReader; calls: { dir: string; since?: string }[] } => {
  const calls: { dir: string; since?: string }[] = [];
  return {
    calls,
    git: async (dir, o) => {
      calls.push({ dir, ...(o?.since ? { since: o.since } : {}) });
      return { branch: 'main', branches: [{ name: 'main', at: NOW, current: true }, { name: 'feature/cart', at: NOW, current: false }], commits: [], dirty: 0, ...facts };
    },
  };
};

const ctxFor = (conversationId: string, dir: string): ToolContext => ({ workspaceDir: dir, signal: new AbortController().signal, sandbox: { mode: 'none', network: true, detail: 'tests' }, conversationId }) as ToolContext;

// ---------------------------------------------------------------- item 1: the home

test('T207a home: to-dos from the project board (Doing and Waiting first), checks, git, what runs, the status line', async (t) => {
  const { app, pid } = setup(t);
  const board = boardFor(app.planner!);
  const b = board.forProject(pid);
  const todo = board.addCard(b.id, { title: 'Write the cart tests' });
  const doing = board.addCard(b.id, { title: 'Checkout page' });
  board.moveToRole(doing.id, 'doing', 'sara');
  const wait = board.addCard(b.id, { title: 'Pick a payment provider' });
  board.moveToRole(wait.id, 'waiting', 'sara');
  const done = board.addCard(b.id, { title: 'Set up the repo' });
  board.moveToRole(done.id, 'done', 'me');
  // Another project's card never shows here.
  const other = app.planner!.projectId('Blog')!;
  board.addCard(board.forProject(other).id, { title: 'Blog post' });
  checksDb(app).addRun({ workspace: 'shop', project: '.', checker: 'tsc', engine: 'command', files: '*', startedAt: '2026-12-02T14:00:00Z', ms: 900, exitCode: 2, state: 'errors', errors: 3, warnings: 0, otherErrors: 0, note: null });
  checksDb(app).addRun({ workspace: 'shop', project: '.', checker: 'tsc', engine: 'command', files: '*', startedAt: '2026-12-01T14:00:00Z', ms: 900, exitCode: 0, state: 'ok', errors: 0, warnings: 0, otherErrors: 0, note: null });
  checksDb(app).addRun({ workspace: 'blog', project: '.', checker: 'eslint', engine: 'command', files: '*', startedAt: '2026-12-02T14:00:00Z', ms: 900, exitCode: 0, state: 'ok', errors: 0, warnings: 0, otherErrors: 0, note: null });
  const conv = app.store.createConversation({ title: 'Cart work', mode: 'coding', workspace: 'shop', projectId: pid });
  const { git } = fakeGit({ commits: [{ sha: 'abc1234', at: '2026-12-02T13:00:00Z', author: 'Alex', subject: 'Add the cart' }], dirty: 2 });
  const h = await projectHome(app, pid, { git, active: new Map([[conv.id, { startedAt: '2026-12-02T14:55:00Z' }]]) });
  assert.deepEqual(h.todos.map((c) => [c.title, c.role]), [['Checkout page', 'doing'], ['Pick a payment provider', 'waiting'], ['Write the cart tests', 'todo']]);
  assert.ok(!h.todos.some((c) => c.title === 'Set up the repo' || c.title === 'Blog post'));
  assert.deepEqual(h.checks.map((c) => [c.name, c.state]), [['tsc', 'errors']], 'the latest run per checker, this workspace only');
  assert.equal(h.git?.branch, 'main');
  assert.deepEqual(h.now.map((n) => [n.kind, n.label]), [['turn', 'Cart work']]);
  assert.equal(h.status.state, 'working');
  assert.equal(h.status.waiting, 1);
  assert.equal(h.status.failing, 1);
  assert.equal(h.status.dirty, 2);
  assert.equal(h.conversations[0]?.id, conv.id);
  assert.equal(todo.title, 'Write the cart tests');
  const line = statusText(h, app.now());
  assert.match(line, /working now \(1\) · 1 doing · 1 waiting on you · 3 open to-dos · 1 failing check · last commit 2 h ago, 2 uncommitted files/);
  const text = projectHomeText(h, app.now());
  assert.match(text, /Project "Shop" \(workspace shop\)/);
  assert.match(text, /No next step is set yet/);
  assert.match(text, /abc1234 "Add the cart"/);
  // Without anything running, a waiting card makes it "blocked".
  const quiet = await projectHome(app, pid, { git });
  assert.equal(quiet.status.state, 'blocked');
});

test('T207a home: the next step is hers or his, editable, cleared by an empty one; her checkpoint fills in until one is set', async (t) => {
  const { app, pid } = setup(t);
  assert.equal(nextStepOf(app, pid), undefined);
  // Her latest checkpoint of the workspace offers its first next step.
  app.store.db.exec(`CREATE TABLE IF NOT EXISTS project_checkpoints (id INTEGER PRIMARY KEY AUTOINCREMENT, workspace TEXT NOT NULL, path TEXT NOT NULL, logic TEXT NOT NULL, blockers TEXT NOT NULL, next_steps TEXT NOT NULL, created_at TEXT NOT NULL, source_conversation_id TEXT, source_through_message_id INTEGER)`);
  app.store.db.prepare("INSERT INTO project_checkpoints (workspace, path, logic, blockers, next_steps, created_at) VALUES ('shop', '.', 'x', '[]', ?, ?)").run(JSON.stringify(['Wire the payment form', 'Then tests']), '2026-12-01T10:00:00Z');
  assert.deepEqual(nextStepOf(app, pid), { text: 'Wire the payment form', by: 'checkpoint', at: '2026-12-01T10:00:00Z' });
  const hers = setNextStep(app, pid, '  Add   tax to the total ', 'sara');
  assert.deepEqual(hers, { text: 'Add tax to the total', by: 'sara', at: NOW.replace('Z', '.000Z') });
  const mine = setNextStep(app, pid, 'Ship the cart', 'me');
  assert.equal(nextStepOf(app, pid)?.by, 'me');
  assert.equal(mine?.text, 'Ship the cart');
  assert.throws(() => setNextStep(app, pid, 'x'.repeat(301), 'me'), /under 300/);
  assert.throws(() => setNextStep(app, 9999, 'x', 'me'), /No such project/);
  // Empty clears it (her checkpoint shows again).
  assert.equal(setNextStep(app, pid, '', 'me')?.by, 'checkpoint');
  const h = await projectHome(app, pid, fakeGit());
  assert.equal(h.next?.text, 'Wire the payment form');
});

test('T207a home: git is read only from the workspace\'s own repository (real git on a temp repo)', async (t) => {
  const { ws, dir } = setup(t);
  const g = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Alex', '-c', 'user.email=alex@example.com', '-c', 'commit.gpgsign=false', ...args], { windowsHide: true });
  assert.equal(await readGit(ws), undefined, 'not a repository: nothing');
  // A folder inside another checkout is not a repository of its own.
  g(dir, 'init', '-q', '-b', 'main');
  assert.equal(await readGit(ws), undefined, 'the parent repository is never read');
  g(ws, 'init', '-q', '-b', 'main');
  writeFileSync(join(ws, 'index.js'), 'console.log(1)\n');
  g(ws, 'add', '.');
  g(ws, 'commit', '-q', '-m', 'First commit');
  g(ws, 'branch', 'feature/cart');
  writeFileSync(join(ws, 'more.js'), 'x\n');
  const r = await readGit(ws);
  assert.equal(r?.branch, 'main');
  assert.deepEqual(r?.branches.map((b) => b.name).sort(), ['feature/cart', 'main']);
  assert.equal(r?.commits[0]?.subject, 'First commit');
  assert.equal(r?.dirty, 1);
  const none = await readGit(ws, { since: '2000-01-01T00:00:00Z', until: '2000-01-02T00:00:00Z' });
  assert.equal(none?.commits.length, 0, 'a range with no commits');
});

// ---------------------------------------------------------------- item 2: the dev log

function seedDay(app: TestApp, pid: number) {
  const board = boardFor(app.planner!);
  const b = board.forProject(pid);
  const fix = board.addCard(b.id, { title: 'Fix the cart total' });
  const doing = board.addCard(b.id, { title: 'Checkout page' });
  board.moveToRole(doing.id, 'doing', 'sara');
  const wait = board.addCard(b.id, { title: 'Pick a payment provider' });
  board.moveToRole(wait.id, 'waiting', 'sara');
  board.addCard(b.id, { title: 'Write docs' });
  board.moveToRole(fix.id, 'done', 'sara');
  // Yesterday (Dec 1, Chicago) for the moves; the card activity's own clock is the real one.
  app.store.db.prepare("UPDATE card_activity SET at = '2026-12-01T18:00:00.000Z'").run();
  app.store.db.prepare("INSERT INTO card_activity (task_id, at, who, what, detail) VALUES (?, '2026-11-29T18:00:00.000Z', 'me', 'done', '{}')").run(doing.id);
  app.store.db.exec(`CREATE TABLE IF NOT EXISTS jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id TEXT NOT NULL, workspace TEXT NOT NULL, label TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'command', status TEXT NOT NULL, exit_code INTEGER, started_at TEXT NOT NULL, ended_at TEXT, tail TEXT NOT NULL DEFAULT '')`);
  const ins = app.store.db.prepare('INSERT INTO jobs (conversation_id, workspace, label, status, exit_code, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  ins.run('c1', 'shop', 'npm test', 'done', 0, '2026-12-01T17:00:00Z', '2026-12-01T17:01:00Z');
  ins.run('c1', 'shop', 'npm run build', 'failed', 1, '2026-12-01T19:00:00Z', '2026-12-01T19:02:00Z');
  ins.run('c1', 'blog', 'hugo', 'done', 0, '2026-12-01T19:00:00Z', '2026-12-01T19:02:00Z');
  ins.run('c1', 'shop', 'npm test', 'done', 0, '2026-11-30T19:00:00Z', '2026-11-30T19:02:00Z');
  checksDb(app).addRun({ workspace: 'shop', project: '.', checker: 'tsc', engine: 'command', files: '*', startedAt: '2026-12-01T20:00:00Z', ms: 900, exitCode: 2, state: 'errors', errors: 1, warnings: 0, otherErrors: 0, note: null });
  checksDb(app).addRun({ workspace: 'shop', project: '.', checker: 'eslint', engine: 'command', files: '*', startedAt: '2026-12-01T20:01:00Z', ms: 900, exitCode: 0, state: 'ok', errors: 0, warnings: 0, otherErrors: 0, note: null });
}

test('T207a dev log: yesterday\'s commits, finished jobs, test runs and board moves; next today; blocked', async (t) => {
  const { app, pid } = setup(t);
  seedDay(app, pid);
  assert.equal(lookBackDay(app), '2026-12-01');
  const { git, calls } = fakeGit({ commits: [{ sha: 'aaa1111', at: '2026-12-01T16:00:00.000Z', author: 'Alex', subject: 'Cart total uses cents' }, { sha: 'bbb2222', at: '2026-11-30T16:00:00.000Z', author: 'Alex', subject: 'Older one' }] });
  const log = await devLog(app, { projectId: pid, git, words: false });
  assert.equal(log.day, '2026-12-01');
  assert.equal(calls[0]?.since, '2026-12-01T06:00:00.000Z', 'the local day in Chicago');
  const p = log.projects[0]!;
  assert.deepEqual(p.commits.map((c) => c.sha), ['aaa1111'], 'commits outside the day are left out');
  assert.deepEqual(p.jobs.map((j) => j.label), ['npm test', 'npm run build'], 'this workspace, that day');
  assert.deepEqual(p.tests.map((x) => [x.name, x.state]), [['tsc', 'errors'], ['eslint', 'ok']]);
  assert.ok(p.moves.some((m) => m.title === 'Fix the cart total' && m.what === 'done'));
  assert.ok(!p.moves.some((m) => m.at.startsWith('2026-11-29')));
  assert.deepEqual(p.next.map((n) => [n.title, n.why]), [['Checkout page', 'doing'], ['Write docs', 'todo']]);
  assert.deepEqual(p.blocked, [{ kind: 'waiting', title: 'Pick a payment provider' }, { kind: 'failing', title: 'tsc' }]);
  const text = devLogText(log);
  assert.match(text, /Dev log for 2026-12-01:/);
  assert.match(text, /Yesterday: 1 commit\n- aaa1111 "Cart total uses cents"/);
  assert.match(text, /Jobs finished: 2 \(1 ok, 1 not\)/);
  assert.match(text, /Checks and tests run: 2 \(1 passed, 1 failed\)/);
  assert.match(text, /Done: "Fix the cart total"/);
  assert.match(text, /Next today: "Checkout page" \(in progress\), "Write docs"/);
  assert.match(text, /Blocked: "Pick a payment provider" waits on you, "tsc" is failing/);
  const tile = devLogTile(log)!;
  assert.deepEqual(tile.projects[0], { id: pid, name: 'Shop', commits: 1, done: 1, tests: 2, failed: 1, next: 'Checkout page', blocked: 2 });
});

test('T207a dev log: the combined log leaves quiet projects out; her wording only when turned on, from the fake model; nothing at all says so', async (t) => {
  const { app, pid } = setup(t);
  const blog = app.planner!.projectId('Blog')!;
  app.planner!.updateProject(blog, { workspace: 'blog' });
  const quiet = app.planner!.projectId('Notes')!;
  app.planner!.updateProject(quiet, { workspace: 'notes' });
  assert.equal(devLogText(await devLog(app, { git: fakeGit().git, words: false })), 'Dev log for 2026-12-01: nothing happened in your coding projects, and nothing is waiting.');
  assert.equal(devLogTile(await devLog(app, { git: fakeGit().git, words: false })), undefined, 'no tile when nothing happened');
  seedDay(app, pid);
  const prompts: string[] = [];
  const complete = async (_a: unknown, prompt: string) => {
    prompts.push(prompt);
    return 'Yesterday you fixed the cart total. Today: the checkout page.';
  };
  const off = await devLog(app, { git: fakeGit().git, complete });
  assert.deepEqual(off.projects.map((p) => p.name), ['Blog', 'Shop'], 'Blog had a finished job; Notes had nothing');
  assert.equal(off.words, undefined, 'wording is off by default');
  assert.equal(prompts.length, 0);
  saveProjectHomePrefs(app, { devlogWords: true });
  const on = await devLog(app, { git: fakeGit().git, complete });
  assert.equal(on.words, 'Yesterday you fixed the cart total. Today: the checkout page.');
  assert.match(prompts[0]!, /"Fix the cart total"/, 'the model words the facts');
  // A failing model leaves the facts as they are.
  const bad = await devLog(app, { git: fakeGit().git, complete: async () => { throw new Error('down'); } });
  assert.equal(bad.words, undefined);
  assert.equal(bad.projects.length, 2);
});

test('T207a dev log each morning: off until turned on; once at his time; a slot found hours late is remembered, not sent', async (t) => {
  const { app, clock, pid } = setup(t, '2026-12-02T14:00:00Z'); // 8:00 in Chicago
  seedDay(app, pid);
  const deps = { git: fakeGit().git, complete: async () => '' };
  assert.equal(devLogTick(app, clock.now, deps), undefined, 'off by default');
  assert.deepEqual(projectHomePrefs(app), { devlogMorning: false, devlogTime: '08:30', devlogWords: false, autoTime: false });
  assert.throws(() => saveProjectHomePrefs(app, { devlogTime: '25:00' }), /HH:MM/);
  saveProjectHomePrefs(app, { devlogMorning: true });
  assert.equal(devLogTick(app, clock.now, deps), undefined, 'before 8:30');
  clock.now = new Date('2026-12-02T14:31:00Z');
  const sent = await devLogTick(app, clock.now, deps);
  assert.ok(sent, 'sent to a chat');
  const msg = app.store.messages(sent!).at(-1)!;
  assert.match(msg.content, /Dev log for 2026-12-01:/);
  assert.equal((msg.meta as { devLog?: { day: string } }).devLog?.day, '2026-12-01');
  assert.equal(devLogTick(app, new Date('2026-12-02T15:00:00Z'), deps), undefined, 'once a day');
  // The next day the server starts at noon: remembered, not sent.
  clock.now = new Date('2026-12-03T18:00:00Z');
  assert.equal(devLogTick(app, clock.now, deps), undefined);
  assert.equal(projectHomePrefs(app).slot, '2026-12-03');
  // Never for a household member's space or the demo.
  (app as { member?: unknown }).member = {};
  saveProjectHomePrefs(app, { devlogTime: '08:30' });
  assert.equal(devLogTick(app, new Date('2026-12-04T14:31:00Z'), deps), undefined);
});

// ---------------------------------------------------------------- item 9: project time

test('T207a project time: sessions split on 15-minute gaps; only sessions where the owner wrote count', () => {
  const m = (at: string, role = 'user', conversationId = 'a') => ({ at, role, conversationId });
  const s = sessionsOf([m('2026-12-01T15:00:00Z'), m('2026-12-01T15:10:00Z', 'assistant', 'b'), m('2026-12-01T15:20:00Z'), m('2026-12-01T16:00:00Z', 'assistant'), m('2026-12-01T17:00:00Z'), m('2026-12-01T17:05:00Z', 'assistant')]);
  assert.deepEqual(s, [
    { start: '2026-12-01T14:57:00.000Z', end: '2026-12-01T15:20:00.000Z', conversations: ['a', 'b'] },
    { start: '2026-12-01T16:57:00.000Z', end: '2026-12-01T17:05:00.000Z', conversations: ['a'] },
  ]);
  assert.deepEqual(weekOf(new Date('2026-12-02T15:00:00Z'), 'America/Chicago'), { from: '2026-11-30', to: '2026-12-06' });
});

test('T207a project time: off by default; on, settled sessions in the project\'s coding chats become automatic entries; overlaps skipped; edit and remove; removed never returns', (t) => {
  const { app, clock, pid } = setup(t, '2026-12-02T14:00:00Z');
  const conv = app.store.createConversation({ title: 'Cart work', mode: 'coding', workspace: 'shop', projectId: pid });
  const chat = app.store.createConversation({ title: 'Small talk', mode: 'chat', projectId: pid });
  const at = (iso: string, role: 'user' | 'assistant', id = conv.id) => app.store.db.prepare('INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?, ?, ?, ?)').run(id, role, 'x', iso);
  at('2026-12-02T13:50:00.000Z', 'user'); // before he turns it on: never counted
  assert.deepEqual(recordProjectTime(app, pid, new Date('2026-12-02T16:00:00Z')), [], 'off: nothing');
  saveProjectHomePrefs(app, { autoTime: true }); // counting starts now (14:00Z)
  assert.equal(projectHomePrefs(app).autoTimeSince, '2026-12-02T14:00:00.000Z');
  at('2026-12-02T14:30:00.000Z', 'user');
  at('2026-12-02T14:40:00.000Z', 'assistant');
  at('2026-12-02T15:05:00.000Z', 'user'); // still going (gap 25 min: a new session)
  at('2026-12-02T15:06:00.000Z', 'user', chat.id); // an everyday chat never counts
  assert.deepEqual(recordProjectTime(app, pid, new Date('2026-12-02T14:50:00Z')), [], 'not settled yet');
  const made = recordProjectTime(app, pid, new Date('2026-12-02T15:10:00Z'));
  assert.equal(made.length, 1, 'the first session only; the one going on waits');
  assert.equal(made[0]!.project, 'Shop');
  assert.equal(made[0]!.day, '2026-12-02');
  assert.match(made[0]!.note, /^automatic: Cart work/);
  assert.equal(made[0]!.hours, 0.2, '14:27 to 14:40 is 13 minutes, rounded to 0.2 h');
  assert.equal(recordProjectTime(app, pid, new Date('2026-12-02T15:11:00Z')).length, 0, 'never twice');
  // He logged 15:00-16:00 himself: her session over that time is skipped, never merged.
  timeStoreOf(app.store.db).add({ day: '2026-12-02', start: '9:00', end: '10:00', project: 'Shop', note: 'me' }, 'America/Chicago');
  assert.equal(recordProjectTime(app, pid, new Date('2026-12-02T16:00:00Z')).length, 0);
  assert.equal((homeDb(app).prepare("SELECT COUNT(*) AS n FROM project_time_auto WHERE state = 'skipped'").get() as { n: number }).n, 1);
  // This week, automatic ones marked.
  const week = projectWeek(app, pid, clock.now);
  assert.equal(week.entries.length, 2);
  assert.deepEqual(week.entries.map((e) => e.auto).sort(), [false, true]);
  assert.equal(week.hours, 1.2);
  // Change one (still marked automatic), then remove it: it doesn't come back.
  const auto = week.entries.find((e) => e.auto)!;
  const changed = editProjectEntry(app, pid, auto.id, { start: '8:00', end: '8:30' });
  assert.equal(changed.hours, 0.5);
  assert.equal(changed.auto, true);
  assert.throws(() => editProjectEntry(app, pid, changed.id, { start: '9:15', end: '9:45' }), /overlaps/);
  assert.equal(projectWeek(app, pid, clock.now).entries.find((e) => e.auto)?.hours, 0.5, 'a failed change keeps the entry');
  const kept = projectWeek(app, pid, clock.now).entries.find((e) => e.auto)!;
  assert.equal(removeProjectEntry(app, pid, kept.id), true);
  assert.equal(removeProjectEntry(app, pid, kept.id), false);
  assert.equal(recordProjectTime(app, pid, new Date('2026-12-02T18:00:00Z')).length, 0);
  assert.equal(projectWeek(app, pid, clock.now).entries.length, 1);
  // Another project's entries are not this one's.
  const blog = app.planner!.projectId('Blog')!;
  assert.equal(removeProjectEntry(app, blog, projectWeek(app, pid, clock.now).entries[0]!.id), false);
});

test('T207a project time tick: only when on, at most every 5 minutes, never for a member or the demo', (t) => {
  const { app, pid } = setup(t, '2026-12-02T14:00:00Z');
  const conv = app.store.createConversation({ title: 'Cart', mode: 'coding', workspace: 'shop', projectId: pid });
  assert.equal(projectTimeTick(app, new Date('2026-12-02T16:00:00Z')), 0);
  saveProjectHomePrefs(app, { autoTime: true });
  app.store.db.prepare('INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?, ?, ?, ?)').run(conv.id, 'user', 'x', '2026-12-02T14:10:00.000Z');
  assert.equal(projectTimeTick(app, new Date('2026-12-02T14:12:00Z')), 0, 'not settled');
  assert.equal(projectTimeTick(app, new Date('2026-12-02T14:15:00Z')), 0, 'within 5 minutes of the last look');
  assert.equal(projectTimeTick(app, new Date('2026-12-02T14:50:00Z')), 1);
  (app as { demo?: boolean }).demo = true;
  assert.equal(projectTimeTick(app, new Date('2026-12-02T18:00:00Z')), 0);
});

// ---------------------------------------------------------------- item 10: from my projects

function sampleProject(root: string) {
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, '.git', 'objects'), { recursive: true });
  mkdirSync(join(root, 'node_modules', 'left-pad'), { recursive: true });
  mkdirSync(join(root, 'dist'), { recursive: true });
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  writeFileSync(join(root, 'node_modules', 'left-pad', 'index.js'), 'x');
  writeFileSync(join(root, 'dist', 'app.js'), 'built');
  writeFileSync(join(root, 'src', 'index.ts'), 'export const shop = 1;\n');
  writeFileSync(join(root, '.env'), 'API_KEY=secret\n');
  writeFileSync(join(root, 'server.pem'), 'key');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'shop', version: '1.0.0', scripts: { test: 'node --test' } }, null, 2));
  writeFileSync(join(root, 'README.md'), '# Shop\n\nThe shop app.\n');
  writeFileSync(join(root, 'assets', 'logo.png'), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]), Buffer.alloc(1000)]));
  writeFileSync(join(root, 'assets', 'video.bin'), Buffer.concat([Buffer.from([0]), Buffer.alloc(600 * 1024)]));
}

test('T207a from my projects: copies without .git, dependencies, build output, secrets and big binaries; renames; makes a project and a coding chat', (t) => {
  const { app, ws } = setup(t);
  sampleProject(ws);
  const plan = planCopy(ws);
  assert.deepEqual(plan.files.map((f) => f.rel).sort(), ['README.md', 'assets/logo.png', 'package.json', 'src/index.ts']);
  assert.deepEqual(plan.skipped, { dirs: 3, secrets: 2, big: 1, links: 0 });
  assert.deepEqual(templateWorkspaces(app).map((x) => [x.workspace, x.projects]), [['shop', ['Shop']]]);
  const r = copyFromProject(app, { from: 'shop', to: 'shop-v2' });
  const dst = join(workspacesBase(app), 'workspaces', 'shop-v2');
  assert.equal(r.copied, 4);
  assert.ok(!existsSync(join(dst, '.env')) && !existsSync(join(dst, '.git')) && !existsSync(join(dst, 'node_modules')) && !existsSync(join(dst, 'dist')));
  assert.equal(JSON.parse(readFileSync(join(dst, 'package.json'), 'utf8')).name, 'shop-v2');
  assert.match(readFileSync(join(dst, 'README.md'), 'utf8'), /^# shop-v2\n\nThe shop app\./);
  assert.deepEqual(r.renamed, ['package.json', 'README.md']);
  const p = app.planner!.projects().find((x) => x.id === r.projectId)!;
  assert.equal(p.name, 'shop-v2');
  assert.equal(p.workspace, 'shop-v2');
  const conv = app.store.getConversation(r.conversationId!)!;
  assert.equal(conv.mode, 'coding');
  assert.equal(conv.projectId, r.projectId);
  assert.match(copyText(r, 'shop'), /Made "shop-v2" from your project "shop": 4 files copied; left out 3 folders \(git, dependencies, build output\), 2 secret files \(\.env, keys\), 1 big files\. Renamed in package\.json, README\.md\./);
  // The original is untouched; nothing is written over; bad names are refused.
  assert.equal(JSON.parse(readFileSync(join(ws, 'package.json'), 'utf8')).name, 'shop');
  assert.throws(() => copyFromProject(app, { from: 'shop', to: 'shop-v2' }), /already a workspace/);
  assert.throws(() => copyFromProject(app, { from: 'shop', to: '../evil' }), /letters, digits/);
  assert.throws(() => copyFromProject(app, { from: 'nope', to: 'x1' }), /no workspace called "nope"/);
  assert.throws(() => copyFromProject(app, { from: 'shop', to: 'other', name: 'Shop' }), /already a project called "Shop"/);
  assert.ok(!existsSync(join(workspacesBase(app), 'workspaces', 'other')), 'a refused copy writes nothing');
});

test('T207a from my projects: the README heading is renamed only when it names the old project', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  writeFileSync(join(dir, 'README.md'), '# My notes\n');
  writeFileSync(join(dir, 'pyproject.toml'), '[project]\nname = "shop"\nversion = "1"\n');
  assert.deepEqual(renameCopy(dir, 'shop', 'Shop Two'), ['pyproject.toml']);
  assert.match(readFileSync(join(dir, 'pyproject.toml'), 'utf8'), /name = "shop-two"/);
  assert.equal(readFileSync(join(dir, 'README.md'), 'utf8'), '# My notes\n');
});

// ---------------------------------------------------------------- her tools

test('T207a her tools: project_home show, set_next and list; dev_log; project_from_mine', async (t) => {
  const { app, pid, ws } = setup(t);
  const tools = createProjectHomeTools(() => app);
  const tool = (n: string) => tools.find((x) => x.spec.name === n)!;
  const conv = app.store.createConversation({ title: 'Cart', mode: 'coding', workspace: 'shop', projectId: pid });
  const plain = app.store.createConversation({ title: 'Hi' });
  assert.ok(tools.every((x) => x.isAvailable?.() !== false));
  assert.equal(findProject(app, '', conv.id).id, pid, 'this chat\'s project');
  assert.equal(findProject(app, 'shop').id, pid, 'by workspace name');
  assert.equal(findProject(app, `#${pid}`).id, pid);
  assert.throws(() => findProject(app, '', plain.id), /Which project\? Coding projects: Shop/);
  assert.match(String(await tool('project_home').run({ action: 'list' }, ctxFor(conv.id, ws))), /#\d+ "Shop" \(workspace shop\)/);
  assert.match(String(await tool('project_home').run({ action: 'set_next', next: 'Add the tax line' }, ctxFor(conv.id, ws))), /Saved the next step of Shop: "Add the tax line"/);
  assert.equal(nextStepOf(app, pid)?.by, 'sara');
  assert.match(String(await tool('project_home').run({}, ctxFor(conv.id, ws))), /Next step \(your suggestion\): "Add the tax line"/);
  assert.match(String(await tool('dev_log').run({ project: 'Shop', day: '2026-12-01' }, ctxFor(conv.id, ws))), /Dev log for 2026-12-01:\n\nShop \(shop\)\nYesterday: nothing recorded\./);
  writeFileSync(join(ws, 'package.json'), '{ "name": "shop" }');
  assert.match(String(await tool('project_from_mine').run({ from: 'Shop', name: 'shop-copy' }, ctxFor(conv.id, ws))), /Made "shop-copy" from your project "shop": 1 files copied/);
  await assert.rejects(Promise.resolve().then(() => tool('project_from_mine').run({ from: 'Shop', name: 'shop-copy' }, ctxFor(conv.id, ws))), /already a workspace/);
  assert.deepEqual(codingProjects(app).map((p) => p.name).sort(), ['Shop', 'shop-copy']);
});
