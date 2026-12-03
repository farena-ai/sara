// T208 group C items 18 and 30: "Build this card" (its own worktree, her turn with the card and its
// done means, the checks, the preview, Review, the owner's OK merges, a failure goes back with notes),
// the three roles on one card, the routes (owner allowed; household members and the demo refused) and
// her tools. Real git in a temp folder; her turns and the checks are stand-ins. Invented owner: Alex.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { againBuild, approveBuild, buildFinished, buildRun, buildRuns, cardDoneMeans, discardBuild, reviewColumn, startBuild, stopBuild, sweepBuilds } from '../src/build/card-loop.ts';
import { BuildError, buildMode, setBuildMode } from '../src/build/store.ts';
import { boardFor } from '../src/board.ts';
import { FEATURES, featureTools } from '../src/features/index.ts';
import { HttpError } from '../src/http.ts';
import { addBriefItem } from '../src/project-brief.ts';
import type { RouteCtx } from '../src/routes/context.ts';
import { NEXT } from '../src/routes/context.ts';
import { createBuildRoutes } from '../src/routes/build.ts';
import { BUILD_TOOLS, createBuildTools } from '../src/tools/build.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { listen, ROOT } from './helpers.ts';
import { buildRig, gitIn, toolRun, type BuildRig } from './t208c-rig.ts';

/** Her turn writes a file in the card's worktree (and says so). */
const writes = (r: BuildRig, file: string, text: string) => async (call: { conversationId: string }, emit: (ev: never) => void) => {
  const rec = r.app.worktrees!.active(call.conversationId)!;
  const dir = r.app.worktrees!.dirOf(rec, r.wsDir);
  writeFileSync(join(dir, file), text);
  toolRun(emit as never, `w${Math.random()}`, 'write_file', { path: file, content: text }, `Wrote ${file}`);
  (emit as (e: unknown) => void)({ type: 'token', text: `Added ${file}.` });
};

const columnOf = (r: BuildRig, taskId: number) => {
  const b = boardFor(r.app.planner!);
  return b.column(b.card(taskId)!.columnId)!;
};

test('T208c build: a card is built in its own worktree with its done means, checked, waits in Review, and the OK merges it and moves it to Done', async (t) => {
  const r = buildRig(t);
  const card = r.app.planner!.addTask({ title: 'Login page', notes: 'Email and password', project: 'Shop' });
  addBriefItem(r.app, r.shop, 'doneMeans', { feature: 'Login page', text: 'A wrong password shows an error' }, 'owner');
  addBriefItem(r.app, r.shop, 'doneMeans', { feature: 'Checkout', text: 'Pays with a card' }, 'owner');
  assert.deepEqual(cardDoneMeans(r.app, r.shop, 'Login page').map((d) => d.text), ['A wrong password shows an error'], 'only the items of this card');
  r.script.fn = writes(r, 'login.js', 'export const login = () => true;\n') as never;
  const run = await startBuild(r.app, r.shop, card.id);
  assert.equal(run.state, 'building');
  assert.match(run.branch ?? '', /^sara\/login-page/);
  assert.equal(columnOf(r, card.id).role, 'doing', 'Doing while she works');
  await buildFinished(run.id);
  const done = buildRun(r.app, run.id)!;
  assert.equal(done.state, 'review', done.notes);
  assert.equal(columnOf(r, card.id).name, 'Review', 'the Review column was made and the card is in it');
  assert.deepEqual(done.checks.map((c) => [c.kind, c.command, c.ok]), [['tests', 'npm test', true]]);
  assert.equal(r.turns.length, 1);
  assert.match(r.turns[0].content, /Card: Login page/);
  assert.match(r.turns[0].content, /\[dm1\] Login page: A wrong password shows an error/);
  assert.doesNotMatch(r.turns[0].content, /Pays with a card/);
  assert.match(r.turns[0].content, /Do not merge, push or deploy/);
  assert.equal(r.app.store.getConversation(done.conversationId)?.projectId, r.shop);
  assert.deepEqual(r.pushes, ['Ready for your OK: Login page']);
  assert.ok(!existsSync(join(r.wsDir, 'login.js')), 'nothing in the main checkout before the OK');
  // The OK: her uncommitted file is committed and the branch merged.
  const merged = await approveBuild(r.app, run.id);
  assert.equal(merged.state, 'merged');
  assert.equal(readFileSync(join(r.wsDir, 'login.js'), 'utf8').replace(/\r/g, ''), 'export const login = () => true;\n');
  assert.match(gitIn(r.wsDir, 'log', '--format=%s', '-3'), /Build: Login page/);
  assert.equal(columnOf(r, card.id).role, 'done');
  assert.equal(r.app.planner!.task(card.id)!.status, 'done');
  await assert.rejects(approveBuild(r.app, run.id), /not waiting for your OK/);
  // A second Review column is never made.
  const b = boardFor(r.app.planner!);
  const boardId = b.card(card.id)!.boardId;
  assert.equal(reviewColumn(b, boardId).name, 'Review');
  assert.equal(b.columns(boardId).filter((c) => c.name === 'Review').length, 1);
});

test('T208c build: failing checks send the card back to To do with notes; Try again and Send back go again in the same worktree', async (t) => {
  const r = buildRig(t);
  const card = r.app.planner!.addTask({ title: 'Cart total', project: 'Shop' });
  r.checks.push({ ok: false, exitCode: 1, quote: 'expected 3, got 2' });
  r.script.fn = writes(r, 'cart.js', 'export const total = () => 2;\n') as never;
  const run = await startBuild(r.app, r.shop, card.id);
  await buildFinished(run.id);
  const failed = buildRun(r.app, run.id)!;
  assert.equal(failed.state, 'failed');
  assert.match(failed.notes, /Checks failed: npm test: expected 3, got 2/);
  assert.equal(columnOf(r, card.id).role, 'todo');
  const notes = boardFor(r.app.planner!).activity(card.id).filter((a) => a.what === 'comment').map((a) => String(a.detail.text));
  assert.ok(notes.some((n) => /expected 3, got 2/.test(n)), 'the failure is a comment on the card');
  // Try again (no notes needed after a failure): same chat and worktree.
  const again = againBuild(r.app, run.id, '');
  assert.equal(again.round, 2);
  await buildFinished(run.id);
  assert.equal(buildRun(r.app, run.id)!.state, 'review');
  assert.equal(r.turns[1].conversationId, r.turns[0].conversationId);
  assert.match(r.turns[1].content, /sent this card back/);
  // Send back from Review needs notes; they reach her.
  assert.throws(() => againBuild(r.app, run.id, '  '), BuildError);
  againBuild(r.app, run.id, 'Round the total to cents');
  await buildFinished(run.id);
  assert.match(r.turns[2].content, /Round the total to cents/);
  assert.equal(buildRun(r.app, run.id)!.round, 3);
  // Discard deletes the worktree and its branch; the card stays.
  const gone = await discardBuild(r.app, run.id);
  assert.equal(gone.state, 'discarded');
  assert.equal(gone.branch, null);
  assert.doesNotMatch(gitIn(r.wsDir, 'branch', '--list'), /sara\//);
});

test('T208c build: three roles on one card (architect, builder, reviewer with one fix round), the per-project default, stop, restart and refusals', async (t) => {
  const r = buildRig(t);
  assert.equal(buildMode(r.app, r.shop), 'solo');
  assert.equal(setBuildMode(r.app, r.shop, 'roles'), 'roles');
  assert.throws(() => setBuildMode(r.app, r.shop, 'crowd'), BuildError);
  const card = r.app.planner!.addTask({ title: 'Search box', project: 'Shop' });
  let reviews = 0;
  const build = writes(r, 'search.js', 'export const search = () => [];\n');
  r.script.fn = (async (call: { conversationId: string; content: string }, emit: (ev: unknown) => void) => {
    if (/ARCHITECT/.test(call.content)) return emit({ type: 'token', text: 'Plan: add search.js with a search function.' });
    if (/REVIEWER/.test(call.content)) return emit({ type: 'token', text: reviews++ === 0 ? 'Missing a test.\nVERDICT: FIX: add a test for empty input' : 'Looks right.\nVERDICT: OK' });
    return build(call, emit as never);
  }) as never;
  const run = await startBuild(r.app, r.shop, card.id);
  assert.equal(run.mode, 'roles');
  await buildFinished(run.id);
  const done = buildRun(r.app, run.id)!;
  assert.equal(done.state, 'review');
  assert.deepEqual(done.roles.map((x) => x.role), ['architect', 'builder', 'reviewer', 'builder', 'reviewer']);
  assert.match(r.turns[1].content, /Plan: add search.js/, 'the builder gets the plan');
  assert.match(r.turns[3].content, /add a test for empty input/, 'the fix round gets what the reviewer found');
  assert.equal(done.phase, null);
  // Stop: the card goes back to To do; the restart sweep marks a running build failed.
  const other = r.app.planner!.addTask({ title: 'Footer', project: 'Shop' });
  let release!: () => void;
  r.script.fn = (() => new Promise<void>((res) => (release = res))) as never;
  const live = await startBuild(r.app, r.shop, other.id, { mode: 'solo' });
  await assert.rejects(startBuild(r.app, r.shop, other.id), /being built already/);
  const stopped = stopBuild(r.app, live.id);
  assert.equal(stopped.state, 'failed');
  assert.equal(columnOf(r, other.id).role, 'todo');
  release();
  await buildFinished(live.id);
  assert.equal(buildRun(r.app, live.id)!.state, 'failed', 'the ending turn changes nothing after a stop');
  assert.throws(() => stopBuild(r.app, live.id), /not running/);
  r.script.fn = (() => new Promise<void>(() => undefined)) as never;
  const third = await startBuild(r.app, r.shop, r.app.planner!.addTask({ title: 'Header', project: 'Shop' }).id, { mode: 'solo' });
  assert.equal(sweepBuilds(r.app), 1);
  assert.equal(buildRun(r.app, third.id)!.notes, 'The server restarted while she was building this.');
  assert.equal(columnOf(r, third.taskId).name, 'To do', 'its card goes back to To do');
  // Refusals: a project without a workspace, a card of another project.
  const docCard = r.app.planner!.addTask({ title: 'Intro', project: 'Grant report' });
  await assert.rejects(startBuild(r.app, r.doc, docCard.id), (e: BuildError) => e.status === 409);
  await assert.rejects(startBuild(r.app, r.shop, docCard.id), (e: BuildError) => e.status === 404);
  await assert.rejects(startBuild(r.app, 9999, card.id), (e: BuildError) => e.status === 404);
});

/** The route file alone behind a tiny server (errors answered the way the real server does). */
async function serve(t: { after: (fn: () => void) => void }, r: BuildRig, opts: { member?: boolean; demo?: boolean } = {}) {
  const handler = createBuildRoutes({ app: r.app, opts, active: new Map() } as unknown as RouteCtx);
  const { server, url } = await listen(async (req, res) => {
    try {
      const parts = new URL(req.url ?? '/', 'http://x').pathname.split('/').filter(Boolean).slice(1);
      if ((await handler(req, res, req.method ?? 'GET', parts)) === NEXT) throw new HttpError(404, 'next');
    } catch (err) {
      res.writeHead(err instanceof HttpError ? err.status : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message, ...(err instanceof HttpError ? err.extra : {}) }));
    }
  });
  t.after(() => server.close());
  return async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
}

test('T208c build routes: the owner sees the panel, builds a card, approves and sends back; members and the demo are refused', async (t) => {
  const r = buildRig(t);
  const call = await serve(t, r);
  const card = r.app.planner!.addTask({ title: 'Profile page', project: 'Shop' });
  const first = await call(`/build/${r.shop}`);
  assert.equal(first.status, 200);
  assert.deepEqual([first.json.mode, first.json.code, first.json.runs.length], ['solo', true, 0]);
  assert.ok(first.json.cards.some((c: { id: number; column: string }) => c.id === card.id && c.column === 'To do'));
  assert.equal((await call(`/build/${r.shop}/prefs`, 'PUT', { mode: 'nope' })).status, 400);
  assert.equal((await call(`/build/${r.shop}/prefs`, 'PUT', { mode: 'solo' })).json.mode, 'solo');
  const started = await call(`/build/${r.shop}/cards/${card.id}`, 'POST', {});
  assert.equal(started.status, 201);
  await buildFinished(started.json.run.id);
  assert.equal((await call(`/build/${r.shop}/runs/${started.json.run.id}/again`, 'POST', { notes: '' })).status, 400);
  const ok = await call(`/build/${r.shop}/runs/${started.json.run.id}/approve`, 'POST', {});
  assert.equal(ok.json.run.state, 'merged');
  assert.equal((await call(`/build/${r.shop}/runs/999/approve`, 'POST', {})).status, 404);
  assert.equal((await call('/build/9999')).status, 404);
  assert.equal((await call('/build/x1')).status, 400);
  assert.equal((await call(`/build/${r.doc}`)).json.code, false, 'a document project has the panel without code parts');
  assert.equal((await call(`/build/${r.doc}/cards/${card.id}`, 'POST', {})).status, 409);
  assert.equal((await call(`/build/${r.shop}/nothing`)).status, 404);
  for (const o of [{ member: true }, { demo: true }]) {
    const other = await serve(t, r, o);
    for (const [path, method] of [[`/build/${r.shop}`, 'GET'], [`/build/${r.shop}/cards/${card.id}`, 'POST'], [`/build/${r.shop}/coverage`, 'GET'], [`/build/${r.shop}/changes/undo`, 'POST'], [`/build/${r.shop}/quality`, 'POST']] as const) {
      const res = await other(path, method, method === 'POST' ? {} : undefined);
      assert.equal(res.status, 403, `${JSON.stringify(o)} ${method} ${path}`);
      assert.equal(res.json.ownerOnly, true);
    }
  }
  assert.equal(buildRuns(r.app, r.shop).length, 1, 'nothing started by them');
});

test('T208c build tools and wiring: five owner-only tools (start and write ask first), the feature, main.ts and the planner drop', async (t) => {
  const r = buildRig(t);
  const tools = createBuildTools(() => r.app);
  assert.deepEqual(tools.map((x) => x.spec.name), [...BUILD_TOOLS]);
  const feature = FEATURES.find((f) => f.id === 'build-loop')!;
  assert.deepEqual(feature.tools, [...BUILD_TOOLS]);
  assert.ok(BUILD_TOOLS.every((n) => featureTools().includes(n)));
  assert.deepEqual(feature.routes?.families, ['build']);
  const card = tools.find((x) => x.spec.name === 'build_card')!;
  assert.equal(card.asksFirst?.({ action: 'start' }), true);
  assert.equal(card.asksFirst?.({ action: 'list' }), false);
  assert.equal(tools.find((x) => x.spec.name === 'done_means_tests')!.asksFirst?.({ action: 'write' }), true);
  const conv = r.app.store.createConversation({ title: 'Shop chat', projectId: r.shop, workspace: 'shop', mode: 'coding' });
  const ctx = { workspaceDir: r.wsDir, signal: new AbortController().signal, sandbox: { mode: 'none', network: true, detail: 'tests' }, conversationId: conv.id } as ToolContext;
  assert.match(await card.run({ action: 'list' }, ctx), /No builds in Shop yet/);
  r.app.planner!.addTask({ title: 'Dark mode', project: 'Shop' });
  const out = await card.run({ action: 'start', card: 'dark mode' }, ctx);
  assert.match(out, /Build #\d+ "Dark mode": building/);
  await buildFinished(buildRuns(r.app, r.shop)[0].id);
  assert.match(await card.run({ action: 'list' }, ctx), /waiting for your OK/);
  await assert.rejects(card.run({ action: 'start', card: 'Nope' }, ctx), /No card "Nope" in Shop/);
  const main = readFileSync(join(ROOT, 'src', 'main.ts'), 'utf8');
  assert.match(main, /if \(!isMember && !isDemo\) \{\r?\n\s+for \(const t of createBuildTools\(\(\) => app\)\) tools\.add\(t\);\r?\n\s+sweepBuilds\(app\);/);
  assert.match(readFileSync(join(ROOT, 'src', 'routes', 'planner.ts'), 'utf8'), /dropBuild\(app, id\);/);
});
