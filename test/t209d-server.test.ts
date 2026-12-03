// T209 D: Simple or Expert for the whole app on the server (src/ui-level.ts, src/routes/ui-level.ts, her
// tool app_level) and project pages following it (src/project-ease.ts). Behaviour with fakes; owner Alex.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FEATURES, featureMemberRoutes, featureTools } from '../src/features/index.ts';
import { HttpError } from '../src/http.ts';
import { easeDefaults, saveEaseDefaults, setView, viewFollowsApp, viewOf } from '../src/project-ease.ts';
import { updateBrief } from '../src/project-brief.ts';
import type { RouteCtx } from '../src/routes/context.ts';
import { NEXT } from '../src/routes/context.ts';
import { createUiLevelRoutes } from '../src/routes/ui-level.ts';
import { createUiLevelTool } from '../src/tools/ui-level.ts';
import { firstLevel, hasCodingWork, setUiLevel, uiLevelOf } from '../src/ui-level.ts';
import { listen, makeApp, tempDir, type TestApp } from './helpers.ts';

const NOW = '2026-12-03T15:00:00.000Z';

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date(NOW) });
  app.settings.update({ ownerName: 'Alex' } as never);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app };
}

async function serve(t: { after: (fn: () => void) => void }, app: TestApp, opts: { member?: boolean; demo?: boolean } = {}) {
  const handler = createUiLevelRoutes({ app, opts, active: new Map() } as unknown as RouteCtx);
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
    const r = await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, json: (await r.json().catch(() => null)) as any };
  };
}

test('T209D level: a new install starts Simple and the choice is saved once decided', (t) => {
  const { app } = setup(t);
  assert.equal(hasCodingWork(app), false);
  assert.deepEqual(uiLevelOf(app), { level: 'simple', decided: false }, 'reading alone saves nothing');
  assert.equal(app.settings.get().uiLevel, undefined);
  assert.deepEqual(uiLevelOf(app, { decide: true }), { level: 'simple', decided: true });
  assert.equal(app.settings.get().uiLevel, 'simple');
  // Coding later does not flip a level that was already decided.
  app.store.createConversation({ title: 'Fix the build', mode: 'coding' });
  assert.deepEqual(uiLevelOf(app, { decide: true }), { level: 'simple', decided: false });
  assert.equal(setUiLevel(app, 'expert'), 'expert');
  assert.throws(() => setUiLevel(app, 'wizard'), /Pick simple or expert/);
  assert.equal(uiLevelOf(app).level, 'expert');
});

test('T209D level: an existing install with coding work starts Expert (a coding chat, or a code-kind project brief)', (t) => {
  const a = setup(t).app;
  a.store.createConversation({ title: 'Refactor', mode: 'coding' });
  assert.equal(firstLevel(a), 'expert');
  assert.equal(uiLevelOf(a, { decide: true }).level, 'expert');
  const b = setup(t).app;
  const pid = b.planner!.projectId('Garden site')!;
  updateBrief(b, pid, { kind: 'document', goal: 'A handbook' }, 'owner');
  assert.equal(firstLevel(b), 'simple', 'a document project is not coding work');
  updateBrief(b, pid, { kind: 'web' }, 'owner');
  assert.equal(firstLevel(b), 'expert');
});

test('T209D routes: the owner reads (deciding) and sets; a member and the demo read but are refused a change', async (t) => {
  const { app } = setup(t);
  const owner = await serve(t, app);
  let r = await owner('/ui-level');
  assert.deepEqual([r.status, r.json], [200, { level: 'simple', canSave: true }]);
  assert.equal(app.settings.get().uiLevel, 'simple', "the owner's first read decides it");
  r = await owner('/ui-level', 'PUT', { level: 'expert' });
  assert.deepEqual([r.status, r.json.level], [200, 'expert']);
  r = await owner('/ui-level', 'PUT', { level: 'loud' });
  assert.equal(r.status, 400);
  assert.equal((await owner('/ui-level/x')).status, 404);
  assert.equal((await owner('/ui-level', 'DELETE')).status, 405);
  for (const opts of [{ member: true }, { demo: true }]) {
    const other = await serve(t, app, opts);
    r = await other('/ui-level');
    assert.deepEqual([r.status, r.json], [200, { level: 'expert', canSave: false }], "a member sees the owner's level");
    r = await other('/ui-level', 'PUT', { level: 'simple' });
    assert.equal(r.status, 403);
    assert.equal(r.json.ownerOnly, true);
  }
  assert.equal(app.settings.get().uiLevel, 'expert', 'unchanged by the refused calls');
  // A member's read never decides a missing level.
  const fresh = setup(t).app;
  const member = await serve(t, fresh, { member: true });
  assert.equal((await member('/ui-level')).json.level, 'simple');
  assert.equal(fresh.settings.get().uiLevel, undefined);
});

test('T209D projects follow the app-wide level unless the owner picked a view for every project or one project', (t) => {
  const { app } = setup(t);
  const pid = app.planner!.projectId('Garden site')!;
  assert.deepEqual(viewOf(app, pid), { view: 'expert', own: false }, 'before the level is decided: the old default');
  assert.equal(viewFollowsApp(app), true);
  setUiLevel(app, 'simple');
  assert.deepEqual(viewOf(app, pid), { view: 'simple', own: false }, 'follows the app');
  setUiLevel(app, 'expert');
  assert.deepEqual(viewOf(app, pid), { view: 'expert', own: false });
  // A view for every project (Settings → Coding projects) wins; 'app' goes back to following.
  saveEaseDefaults(app, { view: 'simple' });
  assert.equal(viewFollowsApp(app), false);
  assert.deepEqual(viewOf(app, pid), { view: 'simple', own: false });
  assert.deepEqual(saveEaseDefaults(app, { view: 'app', atLimit: 'stop' }), { view: 'expert', atLimit: 'stop', reportLang: 'en' });
  assert.equal(viewFollowsApp(app), true);
  assert.equal(easeDefaults(app).atLimit, 'stop', 'the other default is kept');
  // A project's own view wins over both.
  setView(app, pid, 'simple');
  assert.deepEqual(viewOf(app, pid), { view: 'simple', own: true });
});

test('T209D her tool app_level: shows and switches; the feature lists it and lets members read', async (t) => {
  const { app } = setup(t);
  const tool = createUiLevelTool(() => app);
  assert.equal(tool.spec.name, 'app_level');
  assert.match(String(await tool.run({ level: 'show' }, {} as never)), /simple/);
  assert.match(String(await tool.run({ level: 'expert' }, {} as never)), /Expert/);
  assert.equal(app.settings.get().uiLevel, 'expert');
  await assert.rejects(async () => tool.run({ level: 'giant' }, {} as never), /Pick simple or expert/);
  assert.ok(featureTools().includes('app_level'));
  assert.ok(featureMemberRoutes().includes('ui-level'));
  assert.ok(FEATURES.some((f) => f.id === 'ui-level' && f.routes?.families.includes('ui-level')));
});
