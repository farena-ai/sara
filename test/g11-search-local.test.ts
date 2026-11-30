// G11: web search on a fresh install. Docker isn't on the build PC, so the container path is proven
// with a fake `docker` (test/fixtures/fake-docker-T118.mjs) that starts a SearXNG stand-in on the
// published 127.0.0.1 port: the button's route pulls the pinned image, runs it, waits for a JSON
// answer and sets web search to it, and web_search then returns its results.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { searchConfig } from '../src/integrations.ts';
import { localSearchDeps, resetSetupJob, SEARXNG_IMAGE, searxngRunArgv, writeSearxngConfig } from '../src/search-local.ts';
import { createSaraServer } from '../src/server.ts';
import { createWebSearchTool, runSearch } from '../src/tools/search.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-30T12:00:00Z') };
const app = makeApp(dir, clock);
const auth = new OwnerAuth(dir, () => clock.now);
const token = auth.newToken!;
const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
let base = '';
const stateFile = join(dir, 'fake-docker-state.json');
const fakeDocker = join(ROOT, 'test', 'fixtures', 'fake-docker-T118.mjs');
const realDeps = { ...localSearchDeps };
let mode = '';
let haveDocker = true;

const call = (path: string, opts: { method?: string; body?: unknown } = {}) =>
  fetch(base + path, {
    method: opts.method ?? 'GET',
    headers: { authorization: `Bearer ${token}`, ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });

before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  // Podman is never there; `docker` is the fake (run with this Node), or missing.
  localSearchDeps.exec = (exe, args, timeoutMs) =>
    new Promise((resolve) => {
      if (exe !== 'docker' || !haveDocker) return resolve({ status: null, stdout: '', stderr: '' });
      execFile(process.execPath, [fakeDocker, ...args], { timeout: timeoutMs, env: { ...process.env, FAKE_DOCKER_STATE: stateFile, FAKE_DOCKER_MODE: mode } }, (err, stdout, stderr) =>
        resolve({ status: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr }));
    });
  localSearchDeps.sleep = (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 100)));
});
beforeEach(() => {
  resetSetupJob();
  mode = '';
  haveDocker = true;
});
after(async () => {
  haveDocker = true;
  await localSearchDeps.exec('docker', ['rm', '-f', 'sara-searxng'], 10_000);
  Object.assign(localSearchDeps, realDeps);
  server.close();
  app.store.close();
  cleanup();
});

const fakeState = () => (existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : { calls: [], images: [], container: null }) as { calls: string[][]; images: string[]; container: { port: number } | null };
const webSearch = () => createWebSearchTool(() => searchConfig(app.settings, app.vault));

async function untilDone(): Promise<{ step: string; failedAt?: string; detail?: string }> {
  for (let i = 0; i < 200; i++) {
    const j = (await (await call('/api/search/local')).json()).job;
    if (j && (j.step === 'done' || j.step === 'failed')) return j;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('setup never finished');
}

test('a fresh install has no search, and none runs until one is set', async () => {
  assert.equal(app.settings.get().search, undefined);
  assert.equal(searchConfig(app.settings, app.vault), undefined);
  assert.equal(webSearch().isAvailable?.(), false);
  const s = await (await call('/api/search')).json();
  assert.equal(s.provider, null);
  assert.equal(s.ready, false);
  assert.ok(s.providers.includes('exa'));
});

test('without Docker or Podman the page gets the reasons and the setup is refused (the key route is left)', async () => {
  haveDocker = false;
  const g = await (await call('/api/search/local')).json();
  assert.equal(g.engine, null);
  assert.deepEqual(g.tried.map((t: { why: string }) => t.why), ['missing', 'missing']);
  assert.equal((await call('/api/search/local', { method: 'POST', body: { confirm: true } })).status, 409);
  assert.equal(app.settings.get().search, undefined);
  // A Docker whose service is stopped says so.
  haveDocker = true;
  mode = 'stopped';
  const g2 = await (await call('/api/search/local')).json();
  assert.equal(g2.engine, null);
  assert.equal(g2.tried.find((t: { engine: string }) => t.engine === 'docker').why, 'stopped');
});

test('the button: one consent, then pull, run on 127.0.0.1 only, and web_search returns results', async () => {
  const g = await (await call('/api/search/local')).json();
  assert.equal(g.engine, 'docker');
  assert.equal(g.container, 'none');
  // The consent asks first and runs nothing.
  const consent = await (await call('/api/search/local', { method: 'POST', body: {} })).json();
  assert.equal(consent.consent.engine, 'Docker');
  assert.equal(consent.consent.image, SEARXNG_IMAGE);
  assert.match(consent.consent.address, /^127\.0\.0\.1:\d+$/);
  assert.equal(fakeState().calls.some((c) => c[0] === 'pull' || c[0] === 'run'), false);
  assert.equal(app.settings.get().search, undefined);

  const started = await call('/api/search/local', { method: 'POST', body: { confirm: true } });
  assert.equal(started.status, 202);
  const job = await untilDone();
  assert.equal(job.step, 'done', JSON.stringify(job));

  const st = fakeState();
  assert.ok(st.calls.some((c) => c[0] === 'pull' && c[1] === SEARXNG_IMAGE));
  const run = st.calls.find((c) => c[0] === 'run')!;
  assert.equal(run.at(-1), SEARXNG_IMAGE);
  assert.equal(run[run.indexOf('--publish') + 1], `127.0.0.1:${st.container!.port}:8080`);
  assert.ok(!run.some((a) => /^0\.0\.0\.0|^\d+:8080$/.test(a)), 'never published on every address');
  assert.ok(run.includes('no-new-privileges'));

  const s = await (await call('/api/search')).json();
  assert.equal(s.provider, 'searxng');
  assert.equal(s.local, true);
  assert.equal(s.ready, true);
  assert.equal(s.url, `http://127.0.0.1:${st.container!.port}/`);
  // The page saving itself again keeps it marked as the one on this computer.
  assert.equal((await call('/api/search', { method: 'PUT', body: { provider: 'searxng', url: s.url } })).status, 200);
  assert.equal(app.settings.get().search?.local, true);
  const g2 = await (await call('/api/search/local')).json();
  assert.equal(g2.container, 'running');
  assert.equal(g2.inUse, true);

  const tool = webSearch();
  assert.equal(tool.isAvailable?.(), true);
  const out = await tool.run({ query: 'sara docs' }, { signal: AbortSignal.timeout(10_000) } as never);
  assert.match(String(out), /Result for sara docs/);
  assert.match(String(out), /https:\/\/example\.org\/one/);

  // Remove: the container goes and web search turns off.
  assert.equal((await call('/api/search/local', { method: 'DELETE' })).status, 200);
  assert.equal(fakeState().container, null);
  assert.equal(app.settings.get().search, undefined);
});

test('a failed download is reported with the engine\'s words and changes no setting', async () => {
  app.settings.update({ search: { provider: 'brave' } });
  mode = 'nopull';
  assert.equal((await call('/api/search/local', { method: 'POST', body: { confirm: true } })).status, 202);
  const job = await untilDone();
  assert.equal(job.step, 'failed');
  assert.equal(job.failedAt, 'pull');
  assert.match(String(job.detail), /pull access denied/);
  assert.deepEqual(app.settings.get().search, { provider: 'brave' });
  // Removing a container that was not in use leaves his choice alone.
  await call('/api/search/local', { method: 'DELETE' });
  assert.deepEqual(app.settings.get().search, { provider: 'brave' });
  app.settings.update({ search: undefined });
});

test('the run command and the settings file: loopback only, pinned image, JSON on, the secret kept', () => {
  const argv = searxngRunArgv({ port: 8888, configDir: join(dir, 'searxng') });
  assert.equal(argv[argv.indexOf('--publish') + 1], '127.0.0.1:8888:8080');
  assert.doesNotMatch(SEARXNG_IMAGE, /:latest$/);
  assert.match(SEARXNG_IMAGE, /^docker\.io\/searxng\/searxng:\d{4}\.\d+\.\d+-[0-9a-f]+$/);
  assert.throws(() => searxngRunArgv({ port: 80, configDir: dir }));
  const d = writeSearxngConfig(dir);
  const first = readFileSync(join(d, 'settings.yml'), 'utf8');
  assert.match(first, /- json/);
  assert.match(first, /limiter: false/);
  const secret = /secret_key: "([a-f0-9]+)"/.exec(first)![1];
  writeSearxngConfig(dir);
  assert.match(readFileSync(join(d, 'settings.yml'), 'utf8'), new RegExp(secret!));
});

test('Exa: the key goes in x-api-key and results come back as title, address and text', async () => {
  const saved = globalThis.fetch;
  let seen: { url: string; headers: Record<string, string>; body: { query: string; numResults: number } } | undefined;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen = { url: String(url), headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) };
    return new Response(JSON.stringify({ results: [{ title: 'Exa one', url: 'https://example.com/a', text: 'Text of a.' }, { title: null, url: 'https://example.com/b' }] }), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    const r = await runSearch({ provider: 'exa', apiKey: 'exa-test-key' }, 'q1', 3, AbortSignal.timeout(5000));
    assert.equal(seen!.url, 'https://api.exa.ai/search');
    assert.equal(seen!.headers['x-api-key'], 'exa-test-key');
    assert.equal(seen!.body.numResults, 3);
    assert.deepEqual(r, [{ title: 'Exa one', url: 'https://example.com/a', snippet: 'Text of a.' }, { title: 'https://example.com/b', url: 'https://example.com/b', snippet: '' }]);
  } finally {
    globalThis.fetch = saved;
  }
  // Saved through the page like the other key services.
  assert.equal((await call('/api/search', { method: 'PUT', body: { provider: 'exa', apiKey: 'exa-test-key' } })).status, 200);
  assert.equal((await (await call('/api/search')).json()).ready, true);
  await call('/api/search', { method: 'PUT', body: { provider: null } });
});
