// T208 D: /api/platform. The owner reads and changes everything; household members, the demo and an
// off-the-record app get 403; a build on another computer waits for the approval card (a stand-in
// here) and a declined card leaves the build "declined"; the design preview is its own sandboxed page;
// secret values go in and never come back out. Also: the feature, her tools in main.ts, the turn
// wiring and the web markup. Invented owner: Alex.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { encodePngRgba } from '../src/app-icon.ts';
import { FEATURES, featureTools } from '../src/features/index.ts';
import { HttpError } from '../src/http.ts';
import { platformDeps } from '../src/platform/common.ts';
import { createPlatformTools, PLATFORM_TOOLS } from '../src/platform/tools.ts';
import { NEXT, type RouteCtx } from '../src/routes/context.ts';
import { createPlatformRoutes } from '../src/routes/platform.ts';
import { listen, makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

const MAC = { id: 'srv-mac', name: 'Alex Mac', fingerprint: 'SHA256:x' };

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-12-03T15:00:00Z') });
  (app as unknown as { ssh: unknown }).ssh = { find: (ref: string) => (ref === MAC.id || ref === MAC.name ? MAC : undefined), list: () => [MAC] };
  const saved = { ...platformDeps };
  t.after(() => {
    Object.assign(platformDeps, saved);
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Weather Desk')!;
  app.planner!.updateProject(pid, { workspace: 'weather-desk' });
  const ws = join(dir, 'workspaces', 'weather-desk');
  mkdirSync(ws, { recursive: true });
  writeFileSync(join(ws, 'package.json'), JSON.stringify({ name: 'weather-desk', devDependencies: { electron: '^33.0.0' } }));
  return { app, pid, ws };
}

type Card = { conv: string; name: string; summary: string; args: Record<string, unknown>; run: () => Promise<string>; onDone?: (r: { ok: boolean; status: string; text: string }) => void };

async function serve(t: { after: (fn: () => void) => void }, app: TestApp, opts: { member?: boolean; demo?: boolean } = {}) {
  const cards: Card[] = [];
  const ctx = { app, opts, active: new Map(), requestApproval: (conv: string, name: string, summary: string, args: Record<string, unknown>, run: () => Promise<string>, onDone?: Card['onDone']) => cards.push({ conv, name, summary, args, run, ...(onDone ? { onDone } : {}) }) } as unknown as RouteCtx;
  const handler = createPlatformRoutes(ctx);
  const { server, url } = await listen(async (req, res) => {
    try {
      const parts = new URL(req.url ?? '/', 'http://x').pathname.split('/').filter(Boolean).slice(1);
      if ((await handler(req, res, req.method ?? 'GET', parts)) === NEXT) throw new HttpError(404, 'next');
    } catch (err) {
      if (res.headersSent) return void res.end();
      res.writeHead(err instanceof HttpError ? err.status : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message, ...(err instanceof HttpError ? err.extra : {}) }));
    }
  });
  t.after(() => server.close());
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const r = await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await r.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: r.status, json, text, headers: r.headers };
  };
  return { call, cards };
}

test('t208d routes: the owner sees the whole project page data and changes design, data, API, secrets and listing', async (t) => {
  const { app, pid, ws } = setup(t);
  const { call } = await serve(t, app);
  const v = await call(`/platform/${pid}`);
  assert.equal(v.status, 200);
  for (const k of ['toolchain', 'recipes', 'templates', 'builds', 'design', 'data', 'api', 'secrets', 'store', 'tour', 'servers', 'sshServers']) assert.ok(k in v.json, k);
  assert.ok(v.json.templates.some((x: { key: string }) => x.key === 'electron-win'));
  assert.equal((await call('/platform/999')).status, 404);
  // Design.
  assert.equal((await call(`/platform/${pid}/design`, 'PUT', { colors: { primary: '#2e7d32' } })).json.design.colors.primary, '#2e7d32');
  assert.equal((await call(`/platform/${pid}/design`, 'PUT', { colors: { primary: 'green' } })).status, 400);
  assert.deepEqual((await call(`/platform/${pid}/design/write`, 'POST', {})).json.files.length, 4);
  const px = new Uint8Array(20 * 20 * 4).fill(255);
  for (let i = 0; i < 80; i++) px.set([200, 30, 40, 255], i * 4);
  const shot = `data:image/png;base64,${encodePngRgba({ w: 20, h: 20, px }).toString('base64')}`;
  const fromImage = await call(`/platform/${pid}/design/from-image`, 'POST', { picture: shot });
  assert.equal(fromImage.json.design.source, 'image');
  assert.equal((await call(`/platform/${pid}/design/from-image`, 'POST', { picture: 'data:text/html;base64,PGI+' })).status, 400);
  const preview = await call(`/platform/${pid}/design/preview`);
  assert.equal(preview.status, 200);
  assert.match(preview.headers.get('content-security-policy') ?? '', /default-src 'none'; style-src 'unsafe-inline'.*frame-ancestors 'self'; sandbox/);
  assert.equal(preview.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.ok(!/<script/i.test(preview.text));
  // Data and API.
  const data = await call(`/platform/${pid}/data`, 'PUT', { tables: [{ name: 'cities', columns: [{ name: 'id', type: 'id' }, { name: 'name', type: 'text', required: true }] }] });
  assert.match(data.json.data.mermaid, /erDiagram/);
  const mig = await call(`/platform/${pid}/data/migration`, 'POST', { name: 'cities' });
  assert.deepEqual(mig.json.files, ['db/migrations/0001_cities.sql']);
  assert.equal((await call(`/platform/${pid}/api-spec/from-model`, 'POST', {})).json.api.endpoints.length, 5);
  assert.equal((await call(`/platform/${pid}/api-spec/write`, 'POST', {})).json.files.length, 3);
  // Secrets: the value goes in, only names come out.
  const put = await call(`/platform/${pid}/secrets/OWM_KEY`, 'PUT', { value: 'owm-alex-123456', note: 'Weather API' });
  assert.equal(put.status, 200);
  assert.ok(!put.text.includes('owm-alex'));
  assert.ok(!(await call(`/platform/${pid}`)).text.includes('owm-alex'));
  assert.equal((await call(`/platform/${pid}/secrets/PATH`, 'PUT', { value: 'x' })).status, 400);
  assert.deepEqual((await call(`/platform/${pid}/secrets/env-example`, 'POST', {})).json.names, ['OWM_KEY']);
  assert.ok(!readFileSync(join(ws, '.env.example'), 'utf8').includes('owm-alex'));
  assert.equal((await call(`/platform/${pid}/secrets/OWM_KEY`, 'DELETE')).json.secrets.length, 0);
  assert.equal((await call(`/platform/${pid}/secrets/OWM_KEY`, 'DELETE')).status, 404);
  // The listing: a draft is saved; limits are checked; screenshots from a picture.
  const draft = await call(`/platform/${pid}/store/draft`, 'POST', {});
  assert.equal(draft.json.listing.playTitle, 'Weather Desk');
  assert.equal((await call(`/platform/${pid}/store`, 'PUT', { playShort: 'x'.repeat(81) })).status, 400);
  const shots = await call(`/platform/${pid}/store/screenshots`, 'POST', { pictures: [shot], sizes: ['play-phone'] });
  assert.deepEqual(shots.json.files, ['store/screenshots/play-phone/01.png']);
  // Settings: the Mac build server.
  assert.equal((await call('/platform/settings', 'PUT', { macServer: 'Alex Mac' })).json.servers.macServer, MAC.id);
});

test('t208d routes: a local build starts at once; one on the Mac waits for the card, and Deny leaves it declined', async (t) => {
  const { app, pid } = setup(t);
  const { call, cards } = await serve(t, app);
  platformDeps.run = async () => ({ code: 0, output: 'built' });
  const local = await call(`/platform/${pid}/recipes`, 'POST', { template: 'electron-win' });
  assert.equal(local.json.recipe.name, 'Windows app (Electron)');
  assert.ok(local.json.recipe.signing.length);
  const run = await call(`/platform/${pid}/recipes/${local.json.recipe.id}/run`, 'POST', {});
  assert.deepEqual([run.status, run.json.approvalId], [200, null]);
  assert.equal(cards.length, 0);
  // On the Mac: a card first, nothing runs until it is allowed.
  const remote: string[] = [];
  platformDeps.remote = async (_a, _s, cmd) => (remote.push(cmd), { code: 0, output: '' });
  platformDeps.copy = async () => {};
  const mac = await call(`/platform/${pid}/recipes`, 'POST', { recipe: { name: 'Mac app', target: 'mac', place: 'ssh', server: MAC.id, commands: ['npx electron-builder --mac'], artifacts: ['dist/*.dmg'] } });
  const asked = await call(`/platform/${pid}/recipes/${mac.json.recipe.id}/run`, 'POST', {});
  assert.equal(asked.json.build.status, 'waiting');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].name, 'platform_build');
  assert.match(cards[0].summary, /Build “Mac app” on Alex Mac in sara-builds\/weather-desk/);
  assert.deepEqual(remote, [], 'nothing ran before the OK');
  cards[0].onDone?.({ ok: false, status: 'stopped', text: 'denied' });
  assert.equal((await call(`/platform/${pid}/builds/${asked.json.build.id}`)).json.build.status, 'declined');
  // Allowed: it runs.
  const again = await call(`/platform/${pid}/recipes/${mac.json.recipe.id}/run`, 'POST', {});
  const said = await cards[1].run();
  assert.match(said, /Mac app: done/);
  assert.ok((remote as string[]).some((c) => c.includes('npx electron-builder --mac')));
  assert.equal((await call(`/platform/${pid}/builds/${again.json.build.id}`)).json.build.status, 'ok');
  assert.equal((await call(`/platform/${pid}/builds/${again.json.build.id}/files/..%2Fsara.db`)).status, 404);
  assert.equal((await call(`/platform/${pid}/recipes/${mac.json.recipe.id}`, 'DELETE')).json.ok, true);
});

test('t208d routes: household members, the demo and an off-the-record app are refused', async (t) => {
  const { app, pid } = setup(t);
  for (const opts of [{ member: true }, { demo: true }]) {
    const { call } = await serve(t, app, opts);
    for (const [path, method] of [[`/platform/${pid}`, 'GET'], [`/platform/${pid}/secrets/X_KEY`, 'PUT'], ['/platform/import', 'POST'], ['/platform/settings', 'GET'], [`/platform/${pid}/design/preview`, 'GET']] as const) {
      const r = await call(path, method, method === 'GET' ? undefined : { value: 'v', source: '/tmp' });
      assert.equal(r.status, 403, `${JSON.stringify(opts)} ${method} ${path}`);
      assert.equal(r.json.ownerOnly, true);
    }
  }
  const off = Object.assign(Object.create(app), { offRecord: true });
  const { call } = await serve(t, off);
  assert.equal((await call(`/platform/${pid}`)).status, 403);
});

test('t208d wiring: the feature, her owner-only tools, the turn section, deleting a project and the page markup', () => {
  const f = FEATURES.find((x) => x.id === 'platform')!;
  assert.equal(f.task, 'T208');
  assert.deepEqual([...f.tools!].sort(), [...PLATFORM_TOOLS].sort());
  for (const n of PLATFORM_TOOLS) assert.ok(featureTools().includes(n), n);
  const main = readFileSync(join(ROOT, 'src', 'main.ts'), 'utf8');
  assert.match(main, /if \(!isMember && !isDemo\) for \(const t of createPlatformTools\(\(\) => app\)\) tools\.add\(t\);/);
  assert.match(readFileSync(join(ROOT, 'src', 'turn-context.ts'), 'utf8'), /platform: platformSection\(app, conv, \{ othersLine, outside: Boolean\(opts\.outside\) \}\)/);
  assert.match(readFileSync(join(ROOT, 'src', 'persona.ts'), 'utf8'), /## Building this project/);
  assert.match(readFileSync(join(ROOT, 'src', 'routes', 'planner.ts'), 'utf8'), /dropBrief\(app, id\);(\n\s+drop\w+\(app, id\);)*\n\s+dropPlatform\(app, id\);/);
  const html = readFileSync(join(ROOT, 'web', 'index.html'), 'utf8');
  assert.match(html, /<div id="phm-platform" class="phm-more"><\/div>/);
  assert.match(html, /<link rel="stylesheet" href="\/platform\.css">/);
  const home = readFileSync(join(ROOT, 'web', 'project-home.js'), 'utf8');
  assert.match(home, /import \{ renderPlatformPanels \} from '\.\/platform\.js';/);
  // T209 E: builds and installers and the app stores go on the Ship tab.
  assert.match(home, /void renderPlatformPanels\(\$\('#phm-platform'\), p, \{ ship: \$\('#phm-platform-ship'\) \}\);/);
  assert.match(html, /<div id="phm-platform-ship" class="phm-more"><\/div>/);
  const js = readFileSync(join(ROOT, 'web', 'platform.js'), 'utf8');
  assert.ok(!/style=|\.style\./.test(js), 'no inline styles');
  assert.ok(!/innerHTML/.test(js), 'server text is set as text');
  assert.ok(!js.includes('—'), 'no em-dashes');
  // Her installs and builds ask first; the rest only read or write project files.
  const perms = Object.fromEntries(createPlatformTools(() => undefined as never).map((x) => [x.spec.name, x.defaultPermission]));
  assert.deepEqual(Object.keys(perms).filter((n) => perms[n] === 'ask').sort(), ['build_run', 'mock_api_run', 'project_import', 'toolchain_install']);
});
