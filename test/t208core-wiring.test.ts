// T208 wave 0: the brief's routes (owner allowed; household members and the demo refused), the same
// routes through the real server (routes/planner.ts hands /api/projects/:id/brief over), deleting a
// project drops its brief, the feature, her tools in main.ts, the turn section and the web markup.
// Invented owner: Alex.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { FEATURES, featureTools } from '../src/features/index.ts';
import { HttpError } from '../src/http.ts';
import { addBriefItem, getBrief } from '../src/project-brief.ts';
import type { RouteCtx } from '../src/routes/context.ts';
import { createProjectBriefRoutes } from '../src/routes/project-brief.ts';
import { NEXT } from '../src/routes/context.ts';
import { createSaraServer } from '../src/server.ts';
import { PROJECT_BRIEF_TOOLS } from '../src/tools/project-brief.ts';
import { listen, makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

const NOW = '2026-12-03T15:00:00.000Z';

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date(NOW) });
  app.settings.update({ timeZone: 'America/Chicago', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-01T00:00:00Z' } as never);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Grant report')!;
  return { app, dir, pid };
}

/** The route file alone behind a tiny server (errors answered the way the real server does). */
async function serve(t: { after: (fn: () => void) => void }, app: TestApp, opts: { member?: boolean; demo?: boolean } = {}) {
  const handler = createProjectBriefRoutes({ app, opts, active: new Map() } as unknown as RouteCtx);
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

test('T208core routes: the owner reads and changes the brief and its lists, sees the history and the changes; bad values 400, stale saves 409, unknown 404', async (t) => {
  const { app, pid } = setup(t);
  const call = await serve(t, app);
  const first = await call(`/projects/${pid}/brief`);
  assert.equal(first.status, 200);
  assert.equal(first.json.brief.version, 0);
  assert.equal(first.json.stats.filled, 0);
  const put = await call(`/projects/${pid}/brief`, 'PUT', { version: 0, kind: 'document', goal: 'Win the grant', mustHave: ['Budget'] });
  assert.equal(put.status, 200);
  assert.deepEqual([put.json.brief.version, put.json.brief.updatedBy, put.json.stats.filled], [1, 'owner', 3]);
  assert.equal((await call(`/projects/${pid}/brief`, 'PUT', { version: 0, goal: 'Stale' })).status, 409, 'saved against an old version');
  assert.equal((await call(`/projects/${pid}/brief`, 'PUT', { kind: 'novel' })).status, 400);
  assert.equal((await call(`/projects/${pid}/brief`, 'PUT', { junk: 1 })).status, 400);
  assert.equal((await call(`/projects/${pid}/brief`, 'POST', {})).status, 405);
  // Lists by their route names.
  const q = await call(`/projects/${pid}/brief/questions`, 'POST', { text: 'Which funder?', blocking: true });
  assert.equal(q.status, 201);
  assert.equal(q.json.item.id, 'q1');
  const dm = await call(`/projects/${pid}/brief/done-means`, 'POST', { text: 'Under ten pages' });
  assert.equal(dm.json.item.id, 'dm2');
  assert.equal((await call(`/projects/${pid}/brief/questions`, 'POST', { why: 'no text' })).status, 400);
  const patched = await call(`/projects/${pid}/brief/questions/q1`, 'PATCH', { status: 'answered', answer: 'The city' });
  assert.deepEqual([patched.status, patched.json.item.status, patched.json.item.answeredAt], [200, 'answered', NOW]);
  assert.equal((await call(`/projects/${pid}/brief/questions/q9`, 'PATCH', { text: 'x' })).status, 404);
  assert.deepEqual((await call(`/projects/${pid}/brief/doneMeans`)).json.items.map((x: { text: string }) => x.text), ['Under ten pages']);
  assert.equal((await call(`/projects/${pid}/brief/wishes`)).status, 404);
  assert.equal((await call(`/projects/${pid}/brief/done-means/dm2`, 'DELETE')).status, 200);
  assert.equal((await call(`/projects/${pid}/brief/done-means/dm2`, 'DELETE')).status, 404);
  const hist = await call(`/projects/${pid}/brief/history?sinceVersion=1`);
  assert.equal(hist.json.version, 5);
  assert.deepEqual(hist.json.changes.map((c: { field: string }) => c.field), ['doneMeans.dm2', 'questions.q1', 'doneMeans.dm2', 'questions.q1']);
  assert.ok(hist.json.changes.every((c: { by: string }) => c.by === 'owner'));
  const ch = await call(`/projects/${pid}/brief/changes?sinceVersion=1`);
  assert.deepEqual([ch.json.from, ch.json.to, ch.json.changes.map((c: { field: string }) => c.field).sort()], [1, 5, ['questions.q1']], 'the removed item is no change');
  assert.equal((await call(`/projects/${pid}/brief/changes?since=not-a-date`)).status, 400);
  assert.equal((await call('/projects/9999/brief')).status, 404);
  assert.equal((await call('/projects/x1/brief')).status, 400);
  // Not this route file's paths.
  assert.equal((await call(`/projects/${pid}`)).json.error, 'next');
  // A household member's space and the demo: refused (ownerOnly), every route.
  for (const o of [{ member: true }, { demo: true }]) {
    const other = await serve(t, app, o);
    for (const [path, method] of [[`/projects/${pid}/brief`, 'GET'], [`/projects/${pid}/brief`, 'PUT'], [`/projects/${pid}/brief/history`, 'GET'], [`/projects/${pid}/brief/changes`, 'GET'], [`/projects/${pid}/brief/questions`, 'POST'], [`/projects/${pid}/brief/questions/q1`, 'PATCH'], [`/projects/${pid}/brief/questions/q1`, 'DELETE']] as const) {
      const r = await other(path, method, method === 'GET' || method === 'DELETE' ? undefined : { goal: 'x', text: 'x' });
      assert.equal(r.status, 403, `${JSON.stringify(o)} ${method} ${path}`);
      assert.equal(r.json.ownerOnly, true);
    }
  }
  assert.equal(getBrief(app, pid).goal, 'Win the grant', 'nothing changed by them');
});

test('T208core routes through the real server: /api/projects/:id/brief answers; signed out refused; deleting the project drops its brief', async (t) => {
  const { app, dir, pid } = setup(t);
  const auth = new OwnerAuth(dir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), info: { version: '3.77.0', revision: null, startedAt: new Date().toISOString() } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const h = { authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json' };
  const put = await fetch(`${base}/api/projects/${pid}/brief`, { method: 'PUT', headers: h, body: JSON.stringify({ goal: 'Win the grant' }) });
  assert.equal(put.status, 200);
  const got = await fetch(`${base}/api/projects/${pid}/brief`, { headers: h });
  assert.equal(((await got.json()) as { brief: { goal: string } }).brief.goal, 'Win the grant');
  assert.equal((await fetch(`${base}/api/projects/${pid}/brief`)).status, 401, 'signed out: refused');
  // The project page itself still answers (planner routes).
  assert.equal((await fetch(`${base}/api/projects/${pid}`, { headers: h })).status, 200);
  addBriefItem(app, pid, 'questions', { text: 'Which funder?' }, 'her');
  assert.equal((await fetch(`${base}/api/projects/${pid}`, { method: 'DELETE', headers: h })).status, 200);
  const row = app.store.db.prepare('SELECT COUNT(*) AS n FROM project_brief_items WHERE project_id = ?').get(pid) as { n: number };
  assert.equal(Number(row.n), 0, 'the brief went with the project');
  assert.equal(Number((app.store.db.prepare('SELECT COUNT(*) AS n FROM project_brief_history WHERE project_id = ?').get(pid) as { n: number }).n), 0);
});

test('T208core wiring: the feature, her tools (owner only), the turn section, the routes hand-over, the web markup and scripts', () => {
  const f = FEATURES.find((x) => x.id === 'project-brief')!;
  assert.equal(f.task, 'T208');
  assert.equal(f.routes, undefined, 'no family of its own: /api/projects belongs to the planner routes');
  for (const n of PROJECT_BRIEF_TOOLS) assert.ok(featureTools().includes(n), n);
  const src = (p: string) => readFileSync(join(ROOT, p), 'utf8');
  assert.match(src('src/main.ts'), /if \(!isMember && !isDemo\) for \(const t of createProjectBriefTools\(\(\) => app\)\) tools\.add\(t\);/);
  assert.match(src('src/routes/planner.ts'), /if \(a === 'projects' && b && c === 'brief'\) return \(briefRoutes \?\?= createProjectBriefRoutes\(ctx\)\)\(req, res, method, parts\);/);
  assert.match(src('src/routes/planner.ts'), /dropProjectHooks\(app, id\);\n\s+dropBrief\(app, id\);/);
  assert.match(src('src/turn-context.ts'), /brief: briefSection\(app, conv, \{ othersLine, outside: Boolean\(opts\.outside\) \}\),/);
  assert.match(src('src/persona.ts'), /if \(ctx\.brief\?\.trim\(\) && !ctx\.partner\) live\.push\(`## The project's brief\\n/);
  const html = src('web/index.html');
  // T209 E: the brief is at the top of the Plan tab (#pp-plan-tab, panel #phm-tab-plan).
  for (const id of ['pp-home-tab', 'pp-plan-tab', 'pp-brief']) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /<div id="phm-tab-plan"[^>]*>\s*<!--[^>]*-->\s*<section id="pp-brief" class="pb"><\/section>/);
  assert.match(html, /<section class="phm-card phm-code">\s*<h3>Checks and tests/);
  assert.match(html, /<section class="phm-card phm-code" data-expert>\s*<h3>Branches and commits/);
  const tabs = src('web/project-tabs.js');
  assert.match(tabs, /page\.owner = Boolean\(p\) && !o\.builtin && !member && !body\.contains\('demo'\);/);
  assert.match(src('web/project-tabs-core.js'), /if \(owner\) \{\n\s+out\.push\('overview', 'plan'\);/, 'every project of the owner has a home and a Plan tab, with or without a workspace');
  assert.match(src('web/app.js'), /resetProjectMap\(d\.project\.workspace, \{ builtin, project: d\.project, tab \}\);/);
  const home = src('web/project-home.js');
  assert.match(home, /for \(const c of box\.querySelectorAll\('\.phm-code'\)\) c\.hidden = !p\.workspace;/);
  assert.match(home, /\} else if \(tab === 'plan'\) \{\n\s+void loadBrief\(\);/);
  // The panel module says what it offers (web/naming.js needs the browser, so read as text).
  const js = src('web/project-brief.js');
  assert.match(js, /^export async function renderBriefPanel\(el, projectId\) \{$/m);
  assert.match(js, /^export const LIST_DEFS = \(\) => \[$/m);
  assert.deepEqual([...js.matchAll(/^    key: '(\w+)', slug: '([\w-]+)'/gm)].map((m) => [m[1], m[2]]), [['doneMeans', 'done-means'], ['assumptions', 'assumptions'], ['questions', 'questions'], ['decisions', 'decisions'], ['glossary', 'glossary'], ['risks', 'risks'], ['references', 'references']]);
  assert.deepEqual([...js.slice(js.indexOf('export const KIND_WORDS'), js.indexOf('const STATUS_WORDS')).matchAll(/^  (\w+): t\(/gm)].map((m) => m[1]), ['document', 'web', 'mobile', 'desktop', 'tool', 'api', 'extension', 'creative', 'other']);
  assert.match(js, /await api\(`\/projects\/\$\{projectId\}\/brief`, \{ method: 'PUT', body \}\)/);
  assert.doesNotMatch(js, /style="|setAttribute\('style'|\.style\.(?:display|color|width|height|margin|padding|cssText)/, 'no inline style');
  assert.doesNotMatch(js, /innerHTML/, 'text only');
});
