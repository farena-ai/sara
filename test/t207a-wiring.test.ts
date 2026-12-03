// T207 group A: the routes (owner allowed, household member and demo refused), /standup, the Today
// tile, the feature registry and the web markup. Invented owner: Alex.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { APP_MENU, commandAllowed, DESCRIPTIONS, OWNER_ONLY_COMMANDS, runCommand, type BridgeAdapter } from '../src/bridges/commands.ts';
import { closeChecks } from '../src/diagnostics.ts';
import { FEATURES, featureTools } from '../src/features/index.ts';
import { createProjectHomeRoutes } from '../src/routes/project-home.ts';
import type { RouteCtx } from '../src/routes/context.ts';
import { HttpError } from '../src/http.ts';
import { createSaraServer } from '../src/server.ts';
import { buildToday, TODAY_PARTS } from '../src/today.ts';
import { todayLoaders } from '../src/today-parts.ts';
import { workspaceDir, workspacesBase } from '../src/tools/workspace.ts';
import { PROJECT_HOME_TOOLS } from '../src/tools/project-home.ts';
import { boardFor } from '../src/board.ts';
import { listen, makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

const NOW = '2026-12-02T15:00:00Z';

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date(NOW) });
  app.settings.update({ timeZone: 'America/Chicago', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-01T00:00:00Z' } as never);
  t.after(() => {
    closeChecks(app);
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Shop')!;
  app.planner!.updateProject(pid, { workspace: 'shop' });
  const ws = workspaceDir(workspacesBase(app), 'shop');
  return { app, dir, pid, ws };
}

/** The route file alone behind a tiny server (errors answered the way the real server does). */
async function serve(t: { after: (fn: () => void) => void }, app: TestApp, opts: { member?: boolean; demo?: boolean } = {}) {
  const handler = createProjectHomeRoutes({ app, opts, active: new Map() } as unknown as RouteCtx);
  const { server, url } = await listen(async (req, res) => {
    try {
      const parts = new URL(req.url ?? '/', 'http://x').pathname.split('/').filter(Boolean).slice(1);
      await handler(req, res, req.method ?? 'GET', parts);
    } catch (err) {
      res.writeHead(err instanceof HttpError ? err.status : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message }));
    }
  });
  t.after(() => server.close());
  return async (path: string, method = 'GET', body?: unknown) => {
    const r = await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, json: (await r.json().catch(() => null)) as any };
  };
}

test('T207a routes: the owner gets the home, sets the next step and the switches, sees the dev log and the week; members and the demo are refused', async (t) => {
  const { app, pid, ws } = setup(t);
  const call = await serve(t, app);
  const home = await call(`/project-home/${pid}`);
  assert.equal(home.status, 200);
  assert.equal(home.json.project.name, 'Shop');
  assert.equal(home.json.git, null, 'not a repository');
  assert.equal((await call('/project-home/999')).status, 404);
  assert.equal((await call('/project-home/x1')).status, 400);
  const next = await call(`/project-home/${pid}/next`, 'PUT', { text: 'Finish checkout' });
  assert.deepEqual([next.status, next.json.next.text, next.json.next.by], [200, 'Finish checkout', 'me']);
  assert.equal((await call(`/project-home/${pid}/next`, 'PUT', { text: 'x'.repeat(400) })).status, 400);
  const s = await call('/project-home/settings', 'PUT', { autoTime: true, devlogMorning: true, devlogTime: '07:45', junk: 1 });
  assert.deepEqual([s.json.autoTime, s.json.devlogMorning, s.json.devlogTime, 'junk' in s.json], [true, true, '07:45', false]);
  assert.equal((await call('/project-home/settings', 'PUT', { devlogTime: '7pm' })).status, 400);
  const log = await call(`/project-home/${pid}/devlog?day=2026-12-01`);
  assert.equal(log.json.day, '2026-12-01');
  assert.match(log.json.text, /Shop \(shop\)/);
  const all = await call('/devlog');
  assert.equal(all.json.day, '2026-12-01');
  const week = await call(`/project-home/${pid}/time`);
  assert.deepEqual([week.json.from, week.json.to, week.json.hours, week.json.auto], ['2026-11-30', '2026-12-06', 0, true]);
  assert.equal((await call(`/project-home/${pid}/time/77`, 'DELETE')).status, 404);
  // From my projects.
  writeFileSync(join(ws, 'package.json'), '{ "name": "shop" }');
  const tpl = await call('/project-templates');
  assert.deepEqual(tpl.json.templates, [{ workspace: 'shop', projects: ['Shop'] }]);
  const made = await call('/project-templates', 'POST', { from: 'shop', name: 'shop-two' });
  assert.equal(made.status, 201);
  assert.match(made.json.message, /Made "shop-two"/);
  assert.match(app.store.messages(made.json.conversationId).at(-1)!.content, /Made "shop-two"/, 'the new chat says what was made');
  assert.equal((await call('/project-templates', 'POST', { from: 'shop', name: 'shop-two' })).status, 400);
  // A household member's space and the demo: refused, every route.
  for (const o of [{ member: true }, { demo: true }]) {
    const other = await serve(t, app, o);
    for (const [path, method] of [[`/project-home/${pid}`, 'GET'], ['/project-home/settings', 'PUT'], ['/devlog', 'GET'], ['/devlog/send', 'POST'], ['/project-templates', 'GET'], ['/project-templates', 'POST']] as const) {
      assert.equal((await other(path, method, method === 'GET' ? undefined : {})).status, 403, `${JSON.stringify(o)} ${method} ${path}`);
    }
  }
});

test('T207a routes through the real server: the feature registry answers /api/project-home', async (t) => {
  const { app, dir, pid } = setup(t);
  const auth = new OwnerAuth(dir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), info: { version: '3.76.0', revision: null, startedAt: new Date().toISOString() } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const r = await fetch(`${base}/api/project-home/${pid}`, { headers: { authorization: `Bearer ${auth.newToken}` } });
  assert.equal(r.status, 200);
  assert.equal(((await r.json()) as { project: { name: string } }).project.name, 'Shop');
  const anon = await fetch(`${base}/api/project-home/${pid}`);
  assert.equal(anon.status, 401, 'signed out: refused');
});

test('T207a /standup: the owner gets the dev log in his own chats; others never', async (t) => {
  const { app } = setup(t);
  assert.ok(OWNER_ONLY_COMMANDS.has('standup'));
  assert.ok(APP_MENU.some((c) => c.name === 'standup' && c.own));
  assert.match(DESCRIPTIONS.standup, /dev log/);
  assert.equal(commandAllowed('owner-dm', 'person', 'standup'), false);
  assert.equal(commandAllowed('owner-dm', 'owner', 'standup'), true);
  const adapter = { currentSession: () => undefined } as unknown as BridgeAdapter;
  const run = (place: 'owner-dm' | 'partner-dm' | 'room' | 'work-room', who: 'owner' | 'person', args = '') => runCommand({ app, bridge: 'telegram', place, who, lang: 'en', cmd: { name: 'standup', args, form: 'typed' }, adapter } as never);
  assert.match((await run('owner-dm', 'owner')).text, /^Dev log for 2026-12-01:/);
  assert.match((await run('owner-dm', 'owner', 'Shop')).text, /Shop \(shop\)/);
  assert.match((await run('owner-dm', 'owner', 'Nope')).text, /No project called "Nope"/);
  assert.equal((await run('room', 'owner')).refused, true);
  assert.equal((await run('owner-dm', 'person')).refused, true);
  // The web app sends it to the server like the other commands.
  assert.match(readFileSync(join(ROOT, 'web', 'app.js'), 'utf8'), /const CHAT_COMMAND = \/\^\\\/\([^)]*\|standup[|)]/);
});

test('T207a Today: the Dev log tile for the owner only, from the projects\' facts', async (t) => {
  const { app, pid } = setup(t);
  assert.ok((TODAY_PARTS as readonly string[]).includes('devlog'));
  const git = async () => ({ branch: 'main', branches: [], commits: [{ sha: 'abc1234', at: '2026-12-01T16:00:00.000Z', author: 'Alex', subject: 'Cart' }], dirty: 0 });
  const board = boardFor(app.planner!);
  const c = board.addCard(board.forProject(pid).id, { title: 'Checkout page' });
  board.moveToRole(c.id, 'doing', 'sara');
  const d = await buildToday(app, { parts: ['devlog'], loaders: todayLoaders({ git }) });
  assert.deepEqual(d.devlog, { day: '2026-12-01', projects: [{ id: pid, name: 'Shop', commits: 1, done: 0, tests: 0, failed: 0, next: 'Checkout page', blocked: 0 }] });
  const demo = await buildToday(app, { parts: ['devlog'], loaders: todayLoaders({ git }), demo: true, fresh: true });
  assert.equal(demo.devlog, undefined, 'never on the demo');
  (app as { member?: unknown }).member = {};
  const member = await buildToday(app, { parts: ['devlog'], loaders: todayLoaders({ git }), fresh: true });
  assert.equal(member.devlog, undefined, 'never for a household member');
  delete (app as { member?: unknown }).member;
});

test('T207a wiring: the feature, its tools, the tick jobs, the web markup', () => {
  const f = FEATURES.find((x) => x.id === 'project-home')!;
  assert.deepEqual(f.routes?.families, ['project-home', 'devlog', 'project-templates']);
  for (const n of PROJECT_HOME_TOOLS) assert.ok(featureTools().includes(n), n);
  const src = (p: string) => readFileSync(join(ROOT, p), 'utf8');
  assert.match(src('src/main.ts'), /if \(!isMember && !isDemo\) for \(const t of createProjectHomeTools\(\(\) => app\)\) tools\.add\(t\);/);
  assert.match(src('src/reminders.ts'), /tickJob\('dev log', \(\) => devLogTick\(this\.#app, now\)\);/);
  assert.match(src('src/reminders.ts'), /tickJob\('project time', \(\) => projectTimeTick\(this\.#app, now\)\);/);
  const html = src('web/index.html');
  for (const id of ['pp-home-tab', 'pp-home', 'phm-status', 'phm-next-input', 'phm-todos', 'phm-checks', 'phm-git', 'phm-devlog', 'phm-time', 'phm-more', 'phm-settings', 'phm-devlog-morning', 'phm-devlog-time', 'phm-auto-time', 'starter-mine-box', 'td-devlog']) assert.match(html, new RegExp(`id="${id}"`), id);
  const home = html.slice(html.indexOf('id="pp-home"'), html.indexOf('<!-- C13: the Workspace view'));
  assert.doesNotMatch(home, /style=/, 'no inline style');
  assert.match(html, /<div id="phm-settings" data-nodirty data-noauto>/, 'the switches save themselves');
  const app = src('web/app.js');
  // T209 E: #view=project:<id>:<tab> opens one tab of the page.
  assert.match(app, /else if \(\/\^project\(:\\d\+\(:\[a-z\]\+\)\?\)\?\$\/\.test\(v\)\)/, '#view=project, #view=project:<id> and #view=project:<id>:<tab>');
  assert.match(app, /import \{ fillFromMine as fillStarterMine, initProjectHome, loadProjectHomeSettings, makeFromMine as makeStarterFromMine \} from '\.\/project-home\.js';/);
  // T209 E: the owner's project opens on the asked tab, else the one remembered for it, else Overview.
  assert.match(src('web/project-tabs.js'), /selectTab\(pickTab\(page\.shown, want, page\.owner \? remembered\(page\.id\) : '', 'overview'\), \{ keep: !want \}\);/, 'a project opens on its home');
  assert.match(src('web/today.js'), /\{ id: 'td-devlog', section: 'work', sizes: \['S', 'M'\], size: 'M', ownerOnly: true \}/);
  assert.match(src('src/today-layout.ts'), /\{ id: 'td-devlog', section: 'work', sizes: \['S', 'M'\], size: 'M', ownerOnly: true \}/);
});
