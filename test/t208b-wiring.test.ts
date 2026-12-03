// T208 group B: the /api/project-plan routes (owner allowed; household members and the demo refused),
// the same family through the real server, deleting a project drops its plan, option sets and board
// pictures, her tools, the feature, main.ts and the project home's one mount call, and the web modules
// (text only, no inline style). Models are off (rules only). Invented owner: Alex.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { FEATURES, featureTools } from '../src/features/index.ts';
import { HttpError } from '../src/http.ts';
import { getBrief, updateBrief } from '../src/project-brief.ts';
import { planDeps } from '../src/project-plan.ts';
import { NEXT, type RouteCtx } from '../src/routes/context.ts';
import { createProjectPlanRoutes } from '../src/routes/project-plan.ts';
import { createSaraServer } from '../src/server.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { createProjectPlanTools, PROJECT_PLAN_TOOLS } from '../src/tools/project-plan.ts';
import { listen, makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

const NOW = '2026-12-03T15:00:00.000Z';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date(NOW) });
  app.settings.update({ timeZone: 'America/Chicago', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-01T00:00:00Z' } as never);
  planDeps.model = null;
  t.after(() => {
    planDeps.model = undefined;
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Recipe app')!;
  updateBrief(app, pid, { kind: 'web', goal: 'Save and share recipes', mustHave: ['Save a recipe', 'Sign in'], niceToHave: ['Share by link'] }, 'owner');
  return { app, dir, pid };
}

async function serve(t: { after: (fn: () => void) => void }, app: TestApp, opts: { member?: boolean; demo?: boolean } = {}) {
  const handler = createProjectPlanRoutes({ app, opts, active: new Map() } as unknown as RouteCtx);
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
    const type = r.headers.get('content-type') ?? '';
    return { status: r.status, type, csp: r.headers.get('content-security-policy'), json: (type.includes('json') ? await r.json().catch(() => null) : await r.text()) as any };
  };
}

test('T208b routes: the owner drafts, OKs, cuts, checks, compares takes, adds references and picks a stack; bad input 400, unknown 404', async (t) => {
  const { app, pid } = setup(t);
  const call = await serve(t, app);
  const tables = await call('/project-plan/stacks');
  assert.equal(tables.status, 200);
  assert.ok(tables.json.stacks.length >= 20);
  assert.deepEqual((await call('/project-plan/doc-starters')).json.starters.map((s: { name: string }) => s.name), ['grant', 'policy', 'proposal', 'report', 'resume', 'slide-outline', 'sop', 'spreadsheet-model']);
  const first = await call(`/project-plan/${pid}`);
  assert.deepEqual([first.status, first.json.plan.draft, first.json.plan.cards.length], [200, null, 0]);
  const draft = await call(`/project-plan/${pid}/draft`, 'POST', {});
  assert.equal(draft.status, 200);
  assert.match(draft.json.text, /^Plan from brief version 1:/);
  assert.equal(app.planner!.tasks({ status: 'all', projectId: pid }).length, 0, 'a draft makes nothing');
  const applied = await call(`/project-plan/${pid}/apply`, 'POST', { briefVersion: 1 });
  assert.equal(applied.status, 200);
  assert.ok(applied.json.plan.cards.length >= 4);
  const card = applied.json.plan.cards[0];
  assert.equal((await call(`/project-plan/${pid}/cards/${card.taskId}`, 'PATCH', { size: 'L' })).json.card.size, 'L');
  assert.equal((await call(`/project-plan/${pid}/cards/${card.taskId}`, 'PATCH', { size: 'XL' })).status, 400);
  const ms = applied.json.plan.milestones[0];
  assert.equal((await call(`/project-plan/${pid}/milestones/${ms.id}`, 'PATCH', { target: '2026-12-20' })).json.milestone.target, '2026-12-20');
  assert.equal((await call(`/project-plan/${pid}/milestones/${ms.id}`, 'PATCH', { target: 'soon' })).status, 400);
  assert.equal((await call(`/project-plan/${pid}/progress`)).status, 200);
  // Scope.
  const cut = await call(`/project-plan/${pid}/scope/propose`, 'POST', {});
  assert.deepEqual([cut.status, cut.json.source], [200, 'rules']);
  const saved = await call(`/project-plan/${pid}/scope`, 'PUT', { first: ['Save a recipe'], later: ['Sign in', 'Share by link'] });
  assert.equal(saved.status, 200);
  assert.deepEqual(getBrief(app, pid).scope.later, ['Sign in', 'Share by link']);
  // Risks and done means.
  assert.equal((await call(`/project-plan/${pid}/risks/suggest`)).status, 200);
  assert.equal((await call(`/project-plan/${pid}/risks/r9/spike`, 'POST', {})).status, 400);
  const dm = await call(`/project-plan/${pid}/done-means/suggest`, 'POST', {});
  assert.equal(dm.status, 200);
  assert.ok(dm.json.items.length >= 1);
  const list = await call(`/project-plan/${pid}/done-means`);
  assert.deepEqual([list.status, list.json.testWriter], [200, false]);
  assert.equal((await call(`/project-plan/${pid}/done-means/dm9/check`, 'POST', { status: 'met', evidence: 'x' })).status, 400);
  // Options: a set of takes, the picture of one (locked down), a pick into the brief.
  const set = await call(`/project-plan/${pid}/options`, 'POST', { kind: 'screens', ask: 'the home screen' });
  assert.equal(set.status, 201);
  const sid = set.json.set.id;
  const pic = await call(`/project-plan/${pid}/options/${sid}/a.svg`);
  assert.equal(pic.status, 200);
  assert.match(pic.type, /^image\/svg\+xml/);
  assert.match(pic.csp ?? '', /default-src 'none'/);
  assert.equal((await call(`/project-plan/${pid}/options/${sid}/z.svg`)).status, 404);
  assert.equal((await call(`/project-plan/${pid}/options`, 'POST', { kind: 'poem', ask: 'x' })).status, 400);
  const pick = await call(`/project-plan/${pid}/options/${sid}/pick`, 'POST', { take: 'b' });
  assert.equal(pick.status, 200);
  assert.equal(getBrief(app, pid).references.at(-1)!.path, `options:${sid}/b`);
  // References: a dropped picture is kept and served back.
  const ref = await call(`/project-plan/${pid}/references`, 'POST', { name: 'Shot.png', data: PNG, note: 'Calm colours' });
  assert.equal(ref.status, 201);
  const file = ref.json.item.path.slice('refs:'.length);
  const got = await call(`/project-plan/${pid}/references/file/${file}`);
  assert.deepEqual([got.status, got.type], [200, 'image/png']);
  assert.equal((await call(`/project-plan/${pid}/references/file/..%2F..%2Fsecret.png`)).status, 404);
  assert.equal((await call(`/project-plan/${pid}/references`, 'POST', { name: 'run.exe', data: PNG })).status, 400);
  // Stack.
  const needs = await call(`/project-plan/${pid}/stack`);
  assert.deepEqual(needs.json.needs.platforms, ['web']);
  const rec = await call(`/project-plan/${pid}/stack`, 'POST', { needs: { platforms: ['web', 'ios', 'android'], offline: true, skills: ['js'] } });
  assert.equal(rec.json.picks[0].id, 'pwa');
  assert.equal((await call(`/project-plan/${pid}/stack`, 'PUT', { id: 'pwa', needs: rec.json.needs })).status, 200);
  assert.equal(getBrief(app, pid).stack.choice, 'Progressive web app (PWA)');
  assert.equal((await call(`/project-plan/${pid}/stack`, 'PUT', { id: 'cobol', needs: rec.json.needs })).status, 400);
  // Unknown project, bad id, other families.
  assert.equal((await call('/project-plan/9999')).status, 404);
  assert.equal((await call('/project-plan/x1')).status, 400);
  assert.equal((await call(`/projects/${pid}`)).json.error, 'next');
  // Discard a re-plan.
  assert.equal((await call(`/project-plan/${pid}/draft`, 'DELETE')).status, 200);
});

test('T208b routes: a household member and the demo are refused on every route; nothing changes', async (t) => {
  const { app, pid } = setup(t);
  const before = getBrief(app, pid).version;
  for (const o of [{ member: true }, { demo: true }]) {
    const other = await serve(t, app, o);
    for (const [path, method] of [
      ['/project-plan/stacks', 'GET'],
      [`/project-plan/${pid}`, 'GET'],
      [`/project-plan/${pid}/draft`, 'POST'],
      [`/project-plan/${pid}/apply`, 'POST'],
      [`/project-plan/${pid}/scope`, 'PUT'],
      [`/project-plan/${pid}/done-means/suggest`, 'POST'],
      [`/project-plan/${pid}/options`, 'POST'],
      [`/project-plan/${pid}/references`, 'POST'],
      [`/project-plan/${pid}/stack`, 'PUT'],
      [`/project-plan/${pid}/doc-starter`, 'POST'],
    ] as const) {
      const r = await other(path, method, method === 'GET' ? undefined : { kind: 'screens', ask: 'x', id: 'pwa', name: 'grant' });
      assert.equal(r.status, 403, `${JSON.stringify(o)} ${method} ${path}`);
      assert.equal(r.json.ownerOnly, true);
    }
  }
  assert.equal(getBrief(app, pid).version, before);
  assert.equal(app.planner!.tasks({ status: 'all', projectId: pid }).length, 0);
});

test('T208b through the real server: the family answers for the owner, signed out is refused; deleting the project drops plan, takes and pictures', async (t) => {
  const { app, dir, pid } = setup(t);
  const auth = new OwnerAuth(dir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), info: { version: '3.77.0', revision: null, startedAt: new Date().toISOString() } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const h = { authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json' };
  const post = (path: string, body: unknown) => fetch(`${base}/api${path}`, { method: 'POST', headers: h, body: JSON.stringify(body) });
  assert.equal((await post(`/project-plan/${pid}/draft`, {})).status, 200);
  assert.equal((await post(`/project-plan/${pid}/apply`, {})).status, 200);
  assert.equal((await post(`/project-plan/${pid}/options`, { kind: 'outline', ask: 'the about page' })).status, 201);
  const ref = (await (await post(`/project-plan/${pid}/references`, { name: 'shot.png', data: PNG })).json()) as { item: { path: string } };
  assert.equal((await fetch(`${base}/api/project-plan/${pid}`)).status, 401, 'signed out: refused');
  const pics = join(app.dataDir, 'project-refs', String(pid));
  assert.ok(existsSync(join(pics, ref.item.path.slice('refs:'.length))));
  const count = (table: string) => Number((app.store.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE project_id = ?`).get(pid) as { n: number }).n);
  assert.ok(count('project_plan_cards') > 0);
  assert.equal(count('project_option_sets'), 1);
  assert.equal((await fetch(`${base}/api/projects/${pid}`, { method: 'DELETE', headers: h })).status, 200);
  for (const table of ['project_plans', 'project_milestones', 'project_plan_cards', 'project_option_sets']) assert.equal(count(table), 0, table);
  assert.ok(!existsSync(pics), 'the board pictures went with the project');
});

test('T208b her tools: draft shows the plan for OK, apply makes it, options/references/done means/stack/document starter answer in words', async (t) => {
  const { app, pid } = setup(t);
  const tools = createProjectPlanTools(() => app);
  assert.deepEqual(tools.map((x) => x.spec.name), [...PROJECT_PLAN_TOOLS]);
  assert.ok(tools.every((x) => x.changes === true && x.defaultPermission === 'auto'));
  const tool = (n: string) => tools.find((x) => x.spec.name === n)!;
  const conv = app.store.createConversation({ title: 'Plan', projectId: pid });
  const ctx = { workspaceDir: '.', signal: new AbortController().signal, sandbox: { mode: 'none', network: true, detail: 'tests' }, conversationId: conv.id } as ToolContext;
  const run = async (n: string, args: Record<string, unknown>) => String(await tool(n).run(args, ctx));
  assert.match(await run('project_plan', { action: 'draft' }), /Make the cards \(apply\) only when the owner says OK\.$/);
  assert.match(await run('project_plan', { action: 'apply' }), /^Made the plan on the board of Recipe app: \d+ milestones, \d+ cards\.$/);
  assert.match(await run('project_plan', { action: 'progress' }), /^Done 0 of \d+ points; /);
  assert.match(await run('project_plan', { action: 'scope_propose' }), /^First version: /);
  assert.match(await run('project_plan', { action: 'stack', needs: { platforms: ['terminal'], skills: ['python'] } }), /1\. Python command-line tool/);
  assert.match(await run('project_plan', { action: 'stack', stack_id: 'python-cli', needs: { platforms: ['terminal'] } }), /^Saved the stack in the brief: Python command-line tool\.$/);
  assert.match(await run('project_options', { action: 'make', kind: 'paragraph', ask: 'the welcome text' }), /The owner sees them side by side on the project page\.$/);
  assert.match(await run('project_reference', { action: 'add', url: 'https://example.com/recipes', note: 'Big photos' }), /^Added ref\d+ to the reference board of Recipe app\. Use look to note what is liked\.$/);
  assert.match(await run('project_done_means', { action: 'suggest' }), /./);
  assert.match(await run('document_starter', { action: 'make', name: 'report' }), /it is in the Library and on the brief's references\.$/);
  await assert.rejects(tool('project_plan').run({ action: 'spike', risk: 'r9' }, ctx), /./);
});

test('T208b wiring: the feature and its family, tools in main.ts (owner only), the planner delete hook, the project home mount and the web modules', () => {
  const f = FEATURES.find((x) => x.id === 'project-plan')!;
  assert.equal(f.task, 'T208');
  assert.ok(f.routes, 'its own family');
  for (const n of PROJECT_PLAN_TOOLS) assert.ok(featureTools().includes(n), n);
  const src = (p: string) => readFileSync(join(ROOT, p), 'utf8');
  assert.match(src('src/main.ts'), /if \(!isMember && !isDemo\) for \(const t of createProjectPlanTools\(\(\) => app\)\) tools\.add\(t\);/);
  assert.match(src('src/routes/planner.ts'), /dropBrief\(app, id\);\n\s+dropProjectDirection\(app, id\);/);
  const home = src('web/project-home.js');
  assert.match(home, /^import \{ mountPlanning \} from '\.\/project-plan\.js';$/m);
  // T209 E: the home is in tabs; planning is drawn with the Plan tab (its slot #phm-plan is on that tab).
  const planTab = home.slice(home.indexOf("} else if (tab === 'plan') {"), home.indexOf("} else if (tab === 'build') {"));
  assert.match(planTab, /void mountPlanning\(box, p\);/);
  assert.match(src('web/index.html'), /<div id="phm-tab-plan"[^>]*>[\s\S]*?<section id="phm-plan" class="phm-plan"><\/section>\s*<\/div>/);
  assert.equal(home.match(/mountPlanning/g)!.length, 2, 'one import, one call');
  assert.match(src('web/project-plan.js'), /^export async function mountPlanning\(box, project\) \{$/m);
  for (const p of ['web/project-plan.js', 'web/project-direction.js', 'web/stack-advisor.js', 'web/plan-ui.js']) {
    const js = src(p);
    assert.doesNotMatch(js, /style="|setAttribute\('style'|\.style\.(?:display|color|width|height|margin|padding|cssText)/, `${p}: no inline style`);
    assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML/, `${p}: text only`);
    assert.doesNotMatch(js, /—/, `${p}: no em-dashes`);
  }
  assert.match(src('web/style.css'), /\.phm-plan/);
});
