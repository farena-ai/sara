// T212 group A items C1 and C16 on the build loop (test/t208c-rig.ts): test first with the red-to-green
// history on the card, and the crew of four (planner, coder, tester, reviewer) each in its own chat and
// worktree with the reviewer merging. Real git in a temp folder; her turns and the checks are stand-ins.
// Invented owner: Alex.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { approveBuild, buildFinished, buildRun, discardBuild, startBuild } from '../src/build/card-loop.ts';
import { buildMode, setBuildMode } from '../src/build/store.ts';
import { redGreenLine } from '../src/devloop/red-green.ts';
import { DEVLOOP_DEFAULTS, setTestFirst, testFirst } from '../src/devloop/store.ts';
import { HttpError } from '../src/http.ts';
import { addBriefItem } from '../src/project-brief.ts';
import type { RouteCtx } from '../src/routes/context.ts';
import { NEXT } from '../src/routes/context.ts';
import { createBuildRoutes } from '../src/routes/build.ts';
import { listen } from './helpers.ts';
import { buildRig, gitIn, toolRun, type BuildRig } from './t208c-rig.ts';

const wtOf = (r: BuildRig, conversationId: string) => {
  const rec = r.app.worktrees!.active(conversationId)!;
  return r.app.worktrees!.dirOf(rec, r.wsDir);
};

test('C1 test first: the failing tests come first (red), fix rounds run until green, and the card shows the history', async (t) => {
  const r = buildRig(t);
  assert.equal(testFirst(r.app, r.shop), false, 'off by default');
  assert.equal(setTestFirst(r.app, r.shop, true), true);
  const card = r.app.planner!.addTask({ title: 'Cart total', project: 'Shop' });
  addBriefItem(r.app, r.shop, 'doneMeans', { feature: 'Cart total', text: 'Two items of 1.50 total 3.00' }, 'owner');
  const said: string[] = [];
  r.script.fn = ((call: { conversationId: string; content: string }, emit: (ev: never) => void) => {
    said.push(call.content);
    const dir = wtOf(r, call.conversationId);
    if (/^Test first/.test(call.content)) {
      writeFileSync(join(dir, 'cart.test.js'), '// done-means: dm1\n');
      return toolRun(emit as never, 't1', 'write_file', { path: 'cart.test.js' }, 'Wrote cart.test.js');
    }
    writeFileSync(join(dir, 'cart.js'), `export const total = () => ${said.length};\n`);
    return toolRun(emit as never, `c${said.length}`, 'write_file', { path: 'cart.js' }, 'Wrote cart.js');
  }) as never;
  // red step, the build's check, fix 1 still red, fix 2 green.
  r.checks.push({ ok: false, exitCode: 1, quote: 'not ok 1 - dm1 total', tail: '# pass 0\n# fail 1' }, { ok: false, exitCode: 1, quote: 'expected 3.00, got 2', tail: '# pass 0\n# fail 1' }, { ok: false, exitCode: 1, quote: 'expected 3.00, got 2.99', tail: '# pass 0\n# fail 1' }, { ok: true, tail: '# pass 1\n# fail 0' });
  const run = await startBuild(r.app, r.shop, card.id);
  await buildFinished(run.id);
  const done = buildRun(r.app, run.id)!;
  assert.equal(done.state, 'review', done.notes);
  assert.match(said[0], /Test first, for the card "Cart total"/);
  assert.match(said[0], /dm1: Cart total: Two items of 1\.50 total 3\.00/);
  assert.match(said[0], /should FAIL now/);
  assert.match(said[2], /fix round 1 of 3/);
  assert.match(said[2], /expected 3\.00, got 2/);
  assert.match(said[3], /fix round 2 of 3/);
  assert.equal(said.length, 4, 'red, build, two fixes');
  assert.deepEqual(done.history.map((h) => [h.step, h.ok]), [['red', false], ['check', false], ['fix', false], ['fix', true]]);
  assert.match(redGreenLine(done.history), /^tests first: red .*→ fix 2: green/);
  assert.ok(existsSync(join(wtOf(r, done.conversationId), 'cart.test.js')));
  // The owner's OK merges as before; the history stays on the run.
  const merged = await approveBuild(r.app, run.id);
  assert.equal(merged.state, 'merged');
  assert.equal(merged.history.length, 4);
});

test('C1 test first: still red after the last fix round fails the card; without test first there are no fix rounds', async (t) => {
  const r = buildRig(t);
  setTestFirst(r.app, r.shop, true);
  r.app.settings.update({ devLoop: { ...DEVLOOP_DEFAULTS, testFirstRounds: 1 } } as never);
  const card = r.app.planner!.addTask({ title: 'Search', project: 'Shop' });
  for (let i = 0; i < 3; i++) r.checks.push({ ok: false, exitCode: 1, quote: 'still failing' });
  const run = await startBuild(r.app, r.shop, card.id);
  await buildFinished(run.id);
  const failed = buildRun(r.app, run.id)!;
  assert.equal(failed.state, 'failed');
  assert.deepEqual(failed.history.map((h) => h.step), ['red', 'check', 'fix']);
  assert.match(failed.notes, /still failing/);

  setTestFirst(r.app, r.shop, false);
  const other = r.app.planner!.addTask({ title: 'Wishlist', project: 'Shop' });
  r.checks.push({ ok: false, exitCode: 1, quote: 'nope' });
  const turnsBefore = r.turns.length;
  const run2 = await startBuild(r.app, r.shop, other.id);
  await buildFinished(run2.id);
  assert.equal(r.turns.length - turnsBefore, 1, 'one build turn, no red step and no fix rounds');
  assert.deepEqual(buildRun(r.app, run2.id)!.history.map((h) => h.step), ['check']);
});

test('C16 crew: planner, coder, tester and reviewer each in their own chat and worktree; the reviewer merges; the OK merges into main', async (t) => {
  const r = buildRig(t);
  assert.equal(setBuildMode(r.app, r.shop, 'crew'), 'crew');
  assert.equal(buildMode(r.app, r.shop), 'crew');
  const card = r.app.planner!.addTask({ title: 'Coupon codes', project: 'Shop' });
  const who: Record<string, string> = {};
  let reviews = 0;
  r.script.fn = ((call: { conversationId: string; content: string }, emit: (ev: unknown) => void) => {
    const role = /PLANNER/.test(call.content) ? 'planner' : /CODER/.test(call.content) ? 'coder' : /TESTER/.test(call.content) ? 'tester' : /REVIEWER/.test(call.content) ? 'reviewer' : 'other';
    who[role] = call.conversationId;
    if (role === 'planner') return emit({ type: 'token', text: 'Plan: coupon.js with apply(); tests in coupon.test.js.' });
    if (role === 'coder') {
      writeFileSync(join(wtOf(r, call.conversationId), 'coupon.js'), `export const apply = (p) => p * ${reviews ? '0.9' : '1'};\n`);
      return emit({ type: 'token', text: 'Wrote coupon.js.' });
    }
    if (role === 'tester') {
      assert.ok(existsSync(join(wtOf(r, call.conversationId), 'coupon.js')), "the coder's branch is merged into the tester's worktree");
      writeFileSync(join(wtOf(r, call.conversationId), 'coupon.test.js'), `// done-means: dm1 ${reviews}\n`);
      return emit({ type: 'token', text: 'Tests written.\nVERDICT: OK' });
    }
    if (role === 'reviewer') return emit({ type: 'token', text: reviews++ === 0 ? 'The discount is missing.\nVERDICT: FIX: apply 10% off' : 'Good.\nVERDICT: OK' });
    return emit({ type: 'token', text: 'ok' });
  }) as never;
  const run = await startBuild(r.app, r.shop, card.id);
  assert.equal(run.mode, 'crew');
  await buildFinished(run.id);
  const done = buildRun(r.app, run.id)!;
  assert.equal(done.state, 'review', done.notes);
  // Four roles, four chats; the reviewer is the card's own chat and worktree.
  assert.deepEqual(done.crew.map((m) => m.role), ['planner', 'coder', 'tester', 'reviewer']);
  assert.equal(new Set(Object.values(who)).size, 4);
  assert.equal(who.reviewer, done.conversationId);
  assert.ok(done.crew.filter((m) => m.role !== 'reviewer').every((m) => m.branch && m.branch !== done.branch), 'each role has its own branch');
  // The reviewer's worktree has both merges, after one fix round.
  const card1 = wtOf(r, done.conversationId);
  assert.equal(readFileSync(join(card1, 'coupon.js'), 'utf8').replace(/\r/g, ''), 'export const apply = (p) => p * 0.9;\n');
  assert.ok(existsSync(join(card1, 'coupon.test.js')));
  assert.match(gitIn(card1, 'log', '--format=%s', '-12'), /Merge .*\(crew\): Coupon codes/);
  assert.equal(reviews, 2, 'one fix round after the first review');
  assert.ok(done.roles.some((x) => x.role === 'planner') && done.roles.some((x) => x.role === 'tester'));
  // The OK: merged into main; the role worktrees are gone.
  const merged = await approveBuild(r.app, run.id);
  assert.equal(merged.state, 'merged');
  assert.ok(existsSync(join(r.wsDir, 'coupon.js')) && existsSync(join(r.wsDir, 'coupon.test.js')));
  assert.ok(merged.crew.filter((m) => m.role !== 'reviewer').every((m) => m.state === 'gone' && m.branch === null));
});

test('C16 crew: a discard removes the role worktrees too', async (t) => {
  const r = buildRig(t);
  setBuildMode(r.app, r.shop, 'crew');
  const card = r.app.planner!.addTask({ title: 'Gift cards', project: 'Shop' });
  r.script.fn = ((_c: unknown, emit: (ev: unknown) => void) => emit({ type: 'token', text: 'VERDICT: OK' })) as never;
  const run = await startBuild(r.app, r.shop, card.id);
  await buildFinished(run.id);
  const gone = await discardBuild(r.app, run.id);
  assert.equal(gone.state, 'discarded');
  assert.ok(gone.crew.filter((m) => m.role !== 'reviewer').every((m) => m.state === 'gone'));
  assert.doesNotMatch(gitIn(r.wsDir, 'branch', '--list'), /sara\//);
});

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

test('C1 and C16 routes: the owner turns test first on and picks the crew; members and the demo are refused', async (t) => {
  const r = buildRig(t);
  const call = await serve(t, r);
  assert.equal((await call(`/build/${r.shop}`)).json.testFirst, false);
  const on = await call(`/build/${r.shop}/prefs`, 'PUT', { testFirst: true });
  assert.deepEqual([on.status, on.json.testFirst, on.json.mode], [200, true, 'solo']);
  const crew = await call(`/build/${r.shop}/prefs`, 'PUT', { mode: 'crew' });
  assert.deepEqual([crew.json.mode, crew.json.testFirst], ['crew', true]);
  assert.equal((await call(`/build/${r.shop}`)).json.testFirst, true);
  for (const o of [{ member: true }, { demo: true }]) {
    const other = await serve(t, r, o);
    const res = await other(`/build/${r.shop}/prefs`, 'PUT', { testFirst: false });
    assert.equal(res.status, 403);
    assert.equal(res.json.ownerOnly, true);
  }
  assert.equal(testFirst(r.app, r.shop), true, 'unchanged by them');
});
