// T212 B (C14, C20): API docs made from the code (TypeDoc, rustdoc, DocFX or pydoc style by stack), with
// the tour and diagram made again after each merge to main; and the one-step import with a health
// report (install and tests only after the owner's OK, on a stand-in runner here: nothing installs,
// nothing runs). Household members get 403. Invented owner: Alex.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { HttpError } from '../src/http.ts';
import { apiDocsFor, apiMarkdown, docsTick, extractCSharp, extractPython, extractRust, extractTs, resetDocsTick } from '../src/platform/apidocs.ts';
import { platformDeps } from '../src/platform/common.ts';
import { installCommandFor, testCounts } from '../src/platform/health.ts';
import { createPlatformTools } from '../src/platform/tools.ts';
import { NEXT, type RouteCtx } from '../src/routes/context.ts';
import { createPlatformRoutes } from '../src/routes/platform.ts';
import { shipDeps } from '../src/shipping/common.ts';
import { listen, makeApp, tempDir, type TestApp } from './helpers.ts';

const G = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Alex', '-c', 'user.email=alex@example.com', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' }).toString().trim();

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-12-04T15:00:00Z') });
  const saved = { ...platformDeps };
  const ship = { run: shipDeps.run, has: shipDeps.has };
  t.after(() => {
    Object.assign(platformDeps, saved);
    shipDeps.run = ship.run;
    shipDeps.has = ship.has;
    resetDocsTick(app);
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Weather Desk')!;
  app.planner!.updateProject(pid, { workspace: 'weather-desk' });
  const ws = join(dir, 'workspaces', 'weather-desk');
  mkdirSync(join(ws, 'src'), { recursive: true });
  writeFileSync(join(ws, 'package.json'), JSON.stringify({ name: 'weather-desk', version: '1.2.0', scripts: { test: 'node --test' } }));
  writeFileSync(join(ws, 'src', 'forecast.ts'), '/** The forecast for a town. */\nexport function forecast(town: string): string {\n  return town;\n}\n\nexport interface Day { high: number }\n');
  writeFileSync(join(ws, 'src', 'forecast.test.ts'), 'export function notApi() {}\n');
  execFileSync('git', ['init', '-q', '-b', 'main', ws]);
  G(ws, 'add', '-A');
  G(ws, 'commit', '-qm', 'First');
  return { app, pid, ws, dir };
}

type Card = { conv: string; name: string; summary: string; args: Record<string, unknown>; run: () => Promise<string> };

async function serve(t: { after: (fn: () => void) => void }, app: TestApp, opts: { member?: boolean } = {}) {
  const cards: Card[] = [];
  const ctx = { app, opts, active: new Map(), requestApproval: (conv: string, name: string, summary: string, args: Record<string, unknown>, run: () => Promise<string>) => cards.push({ conv, name, summary, args, run }) } as unknown as RouteCtx;
  const handler = createPlatformRoutes(ctx);
  const { server, url } = await listen(async (req, res) => {
    try {
      const parts = new URL(req.url ?? '/', 'http://x').pathname.split('/').filter(Boolean).slice(1);
      if ((await handler(req, res, req.method ?? 'GET', parts)) === NEXT) throw new HttpError(404, 'next');
    } catch (err) {
      if (res.headersSent) return void res.end();
      res.writeHead(err instanceof HttpError ? err.status : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message }));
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
    return { status: r.status, json, text };
  };
  return { call, cards };
}

test('t212b API docs: each stack’s exported code with its comments', () => {
  const ts = extractTs('/**\n * Adds two numbers.\n * @param a first\n */\nexport function add(a: number, b: number): number {\nexport class Shop {\nconst hidden = 1;\nexport type Id = string;\n');
  assert.deepEqual(ts.map((i) => [i.kind, i.name, i.line]), [['function', 'add', 5], ['class', 'Shop', 6], ['type', 'Id', 8]]);
  assert.equal(ts[0].doc, 'Adds two numbers.');
  // A constant's value never goes into the docs (it can be a key); a function stays whole.
  assert.deepEqual(extractTs('export const key = "abcdefghij1234567890";\nexport const run = async (x: number) => {\nexport const limit: number = 20;\n').map((i) => i.signature), ['export const key', 'export const run = async (x: number) =>', 'export const limit: number']);
  assert.equal(extractRust('pub const TOKEN: &str = "abcdefghij";\n')[0].signature, 'pub const TOKEN: &str');
  const rs = extractRust('/// A town.\n#[derive(Debug)]\npub struct Town {\nfn private() {}\npub fn forecast(t: &Town) -> String {\n');
  assert.deepEqual(rs.map((i) => [i.kind, i.name, i.doc]), [['struct', 'Town', 'A town.'], ['function', 'forecast', '']]);
  const cs = extractCSharp('/// <summary>The shop.</summary>\npublic sealed class Shop\n{\n    /// <summary>Finds an order.</summary>\n    public async Task<Order> Find(int id)\n    private void Hidden() {}\n');
  assert.deepEqual(cs.map((i) => [i.kind, i.name, i.doc]), [['class', 'Shop', 'The shop.'], ['method', 'Find', 'Finds an order.']]);
  const py = extractPython('def forecast(town):\n    """The forecast for a town."""\n    return town\n\ndef _hidden():\n    pass\n\nclass Shop:\n    def open(self):\n        pass\n');
  assert.deepEqual(py.map((i) => [i.kind, i.name]), [['function', 'forecast'], ['class', 'Shop'], ['method', 'Shop.open']]);
  assert.equal(py[0].doc, 'The forecast for a town.');
});

test('t212b API docs: a folder’s docs skip tests; one Markdown page per project', (t) => {
  const { ws } = setup(t);
  const d = apiDocsFor(ws, new Date('2026-12-04T15:00:00Z'));
  assert.deepEqual(d.styles, ['typedoc']);
  assert.deepEqual(d.modules.map((m) => m.file), ['src/forecast.ts']);
  assert.equal(d.count, 2);
  const md = apiMarkdown(d, 'Weather Desk');
  assert.match(md, /^# Weather Desk: API/);
  assert.match(md, /TypeDoc style/);
  assert.match(md, /forecast/);
  assert.doesNotMatch(md, /notApi/);
});

test('t212b API docs routes: make, keep fresh after each merge, write docs/API.md; the tick remakes them when main moves', async (t) => {
  const { app, pid, ws } = setup(t);
  const { call } = await serve(t, app);
  const empty = await call(`/platform/${pid}/apidocs`);
  assert.equal(empty.status, 200);
  assert.equal(empty.json.docs, null);
  assert.equal(empty.json.auto.on, false);
  assert.equal((await call(`/platform/${pid}/apidocs/write`, 'POST', {})).status, 409, 'nothing to write before they are made');
  const made = await call(`/platform/${pid}/apidocs`, 'POST', {});
  assert.equal(made.status, 200);
  assert.equal(made.json.docs.count, 2);
  assert.ok(made.json.tour, 'the tour is made with them');
  assert.equal(made.json.auto.on, true, 'the first time turns "after each merge" on');
  assert.match(made.json.docs.head, /^[0-9a-f]{40}$/);
  const md = await call(`/platform/${pid}/apidocs/markdown`);
  assert.equal(md.status, 200);
  assert.match(md.text, /# Weather Desk: API/);
  assert.equal((await call(`/platform/${pid}/apidocs/write`, 'POST', {})).json.file, 'docs/API.md');
  assert.match(readFileSync(join(ws, 'docs', 'API.md'), 'utf8'), /forecast/);
  G(ws, 'add', '-A');
  G(ws, 'commit', '-qm', 'API docs');
  // A merge to main: the next look makes them again (and not again while main stays).
  writeFileSync(join(ws, 'src', 'alerts.ts'), '/** Storm alerts. */\nexport function alerts(): string[] {\n  return [];\n}\n');
  G(ws, 'add', '-A');
  G(ws, 'commit', '-qm', 'Alerts');
  resetDocsTick(app);
  assert.deepEqual(await docsTick(app, new Date('2026-12-04T16:00:00Z')), ['Weather Desk']);
  const after = await call(`/platform/${pid}/apidocs`);
  assert.equal(after.json.docs.count, 3);
  assert.equal(after.json.docs.head, G(ws, 'rev-parse', 'HEAD'));
  resetDocsTick(app);
  assert.deepEqual(await docsTick(app, new Date('2026-12-04T17:00:00Z')), [], 'main did not move');
  // Off: the tick leaves them.
  assert.equal((await call(`/platform/${pid}/apidocs`, 'PUT', { auto: false })).json.auto.on, false);
  writeFileSync(join(ws, 'src', 'more.ts'), 'export const more = 1;\n');
  G(ws, 'add', '-A');
  G(ws, 'commit', '-qm', 'More');
  resetDocsTick(app);
  assert.deepEqual(await docsTick(app, new Date('2026-12-04T18:00:00Z')), []);
});

test('t212b health: install and tests wait for the card; the report says what passed, capped and time-limited', async (t) => {
  const { app, pid, ws } = setup(t);
  writeFileSync(join(ws, 'README.md'), '# Weather Desk\n');
  writeFileSync(join(ws, 'LICENSE'), 'MIT\n');
  const { call, cards } = await serve(t, app);
  const ran: { command: string; network?: boolean; timeoutMs?: number }[] = [];
  let testOutput = { code: 0, output: '# tests 3\n# pass 3\n# fail 0\n' };
  shipDeps.has = () => false;
  shipDeps.run = async (_app, _dir, command, o = {}) => {
    ran.push({ command, ...(o.network !== undefined ? { network: o.network } : {}), ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}) });
    if (/^npm install/.test(command)) return { code: 0, output: 'added 3 packages\n' };
    if (/^npm test/.test(command)) return testOutput;
    return { code: 0, output: '{}' };
  };
  assert.equal((await call(`/platform/${pid}/health`)).json.health, null);
  const asked = await call(`/platform/${pid}/health`, 'POST', {});
  assert.equal(asked.status, 200);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].name, 'platform_health');
  assert.match(cards[0].summary, /Install what Weather Desk needs \(npm install\) and run its tests \(npm test\)/);
  assert.match(cards[0].summary, /15-minute limit on at most 2 cores/);
  assert.equal(ran.length, 0, 'nothing runs before the OK');
  assert.match(await cards[0].run(), /Health of Weather Desk: good/);
  const install = ran.find((r) => r.command.includes('npm install'))!;
  assert.equal(install.network, true);
  assert.equal(install.timeoutMs, 15 * 60_000);
  const testRun = ran.find((r) => r.command.includes('npm test'))!;
  assert.equal(testRun.network, false);
  const h = (await call(`/platform/${pid}/health`)).json.health;
  assert.equal(h.score, 'good');
  assert.deepEqual(h.stacks.length > 0, true);
  const line = (k: string) => h.lines.find((l: { key: string }) => l.key === k);
  assert.match(line('tests').text, /The tests pass \(3 passed, 0 failed\)/);
  assert.equal(line('install').state, 'ok');
  assert.equal(line('secrets').state, 'ok');
  assert.equal(line('readme').state, 'ok');
  assert.equal(line('ci').state, 'warn');
  // A failing run is a problem; the whole report is "poor".
  testOutput = { code: 1, output: '# pass 2\n# fail 1\n' };
  await call(`/platform/${pid}/health`, 'POST', {});
  await cards[1].run();
  const h2 = (await call(`/platform/${pid}/health`)).json.health;
  assert.equal(h2.score, 'poor');
  assert.match(h2.lines.find((l: { key: string }) => l.key === 'tests').text, /The tests fail \(2 passed, 1 failed\)/);
  // Her project view carries it.
  assert.equal((await call(`/platform/${pid}`)).json.health.score, 'poor');
});

test('t212b import: one step with check makes one health card; without it none', async (t) => {
  const { app } = setup(t);
  const { call, cards } = await serve(t, app);
  const outside = tempDir();
  t.after(outside.cleanup);
  const src = join(outside.dir, 'tide-clock');
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, 'Cargo.toml'), '[package]\nname = "tide-clock"\nversion = "0.1.0"\n');
  const plain = await call('/platform/import', 'POST', { source: src, mode: 'copy', name: 'Tide one' });
  assert.equal(plain.status, 200, plain.text);
  assert.equal(plain.json.health, null);
  assert.equal(cards.length, 0);
  const checked = await call('/platform/import', 'POST', { source: src, mode: 'copy', name: 'Tide two', check: true });
  assert.equal(checked.status, 200, checked.text);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].name, 'platform_health');
  assert.match(cards[0].summary, /cargo fetch/);
  assert.match(cards[0].summary, /cargo test/);
  assert.equal(checked.json.health.summary, cards[0].summary);
});

test('t212b platform: household members cannot read or make docs and health; her docs tool is automatic', async (t) => {
  const { app, pid } = setup(t);
  const { call, cards } = await serve(t, app, { member: true });
  for (const [path, method] of [[`/platform/${pid}/apidocs`, 'GET'], [`/platform/${pid}/apidocs`, 'POST'], [`/platform/${pid}/health`, 'GET'], [`/platform/${pid}/health`, 'POST']] as const) {
    assert.equal((await call(path, method, method === 'POST' ? {} : undefined)).status, 403, `${method} ${path}`);
  }
  assert.equal(cards.length, 0);
  const tools = createPlatformTools(() => app);
  const docs = tools.find((x) => x.spec.name === 'project_api_docs')!;
  assert.equal(docs.defaultPermission ?? 'auto', 'auto');
  assert.equal(tools.find((x) => x.spec.name === 'project_import')!.defaultPermission, 'ask');
});

test('t212b health: install commands and test counts by stack', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const at = (name: string, files: Record<string, string>) => {
    const d = join(dir, name);
    mkdirSync(d, { recursive: true });
    for (const [f, c] of Object.entries(files)) writeFileSync(join(d, f), c);
    return d;
  };
  assert.equal(installCommandFor(at('a', { 'package.json': '{}', 'package-lock.json': '{}' })), 'npm ci');
  assert.equal(installCommandFor(at('b', { 'package.json': '{}', 'pnpm-lock.yaml': '' })), 'pnpm install --frozen-lockfile');
  assert.match(installCommandFor(at('c', { 'requirements.txt': 'flask==3.0.0\n' }))!, /-m venv \.venv && .* -m pip install -r requirements\.txt/);
  assert.equal(installCommandFor(at('d', { 'Shop.csproj': '<Project/>' })), 'dotnet restore');
  assert.equal(installCommandFor(at('e', { 'go.mod': 'module x\n' })), 'go mod download');
  assert.equal(installCommandFor(at('f', { 'notes.txt': '' })), undefined);
  assert.ok(existsSync(join(dir, 'a')));
  assert.deepEqual(testCounts('# pass 12\n# fail 1\n'), { passed: 12, failed: 1 });
  assert.deepEqual(testCounts('Tests:       2 failed, 40 passed, 42 total'), { passed: 40, failed: 2 });
  assert.deepEqual(testCounts('test result: ok. 7 passed; 0 failed; 0 ignored'), { passed: 7, failed: 0 });
  assert.deepEqual(testCounts('Passed!  - Failed:     0, Passed:    31, Skipped: 0'), { passed: 31, failed: 0 });
  assert.deepEqual(testCounts('===== 5 passed in 0.1s ====='), { passed: 5, failed: 0 });
  assert.deepEqual(testCounts('nothing here'), { passed: null, failed: null });
});
