// T212 K, P6 (docs/MY_TESTS.md): his own test sets for writing and pictures. Checks graded by code,
// blind answers (letters until he reveals), his stars weighing most, a judge that is never a model on
// this server's CPU, paid models only when he ticks them, pictures only from her picture engine (the
// gated GPU path), Stop keeping what finished, and the routes (owner only). Every model is a fake.
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { HttpError } from '../src/http.ts';
import { cleanChecks, gradeWriting, OwnTests, OWN_LINES, readJudge, type ModelRef, type OwnTestDeps } from '../src/own-tests.ts';
import type { ProviderConfig } from '../src/providers/types.ts';
import { NEXT, type RouteCtx } from '../src/routes/context.ts';
import { createPlatformPlusRoutes } from '../src/routes/platform-plus.ts';
import type { Settings } from '../src/settings.ts';
import { createPlatformPlusTools } from '../src/tools/platform-plus.ts';
import { listen, makeApp, PNG, tempDir, type TestApp } from './helpers.ts';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

test('P6: checks are graded by code (words in, words out, length); the judge’s number is read', () => {
  const c = cleanChecks({ mustInclude: ['Alex', ' ', 'Alex'], mustNot: ['delve'], minWords: 5, maxWords: 3, junk: 1 });
  assert.deepEqual(c, { mustInclude: ['Alex'], mustNot: ['delve'], minWords: 5, maxWords: 5 });
  assert.deepEqual(gradeWriting('Dear alex, thanks for the lovely dinner.', c), { passed: 3, total: 4, misses: [{ t: OWN_LINES.long, p: { n: 7, max: 5 } }] });
  const bad = gradeWriting('Let us delve.', c);
  assert.equal(bad.passed, 1, 'only the length limit holds');
  assert.deepEqual(bad.misses.map((m) => m.t), [OWN_LINES.missing, OWN_LINES.banned, OWN_LINES.short]);
  assert.deepEqual(readJudge('4/5 - clear and warm.'), { score: 0.75, note: '4/5 - clear and warm.' });
  assert.equal(readJudge('No idea.').score, null);
});

const A: ModelRef = { providerId: 'sub', model: 'writer-a' };
const B: ModelRef = { providerId: 'host', model: 'writer-b' };
const PAID: ModelRef = { providerId: 'paid', model: 'pricey-1' };
const CPU: ModelRef = { providerId: 'loc', model: 'llama3:8b' };

function setup(over: Partial<OwnTestDeps> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 't212k-own-'));
  const calls: { m: ModelRef; prompt: string }[] = [];
  const deps: OwnTestDeps = {
    db: new DatabaseSync(':memory:'),
    now: () => new Date('2026-12-04T10:00:00Z'),
    dir,
    billing: (m) => (m.providerId === 'paid' ? 'api' : m.providerId === 'sub' ? 'subscription' : m.providerId === 'none' ? undefined : 'local'),
    write: async (m, prompt) => {
      calls.push({ m, prompt });
      return m.model === 'writer-a' ? 'Dear Alex, thank you for dinner. It was lovely.' : 'We must delve into dinner.';
    },
    judge: async (_m, prompt) => (/delve/.test(prompt) ? '2 - stiff.' : '5 - warm.'),
    judgeProblem: (m) => (m.providerId === 'loc' ? 'cpu' : m.providerId === 'blind' ? 'blind' : undefined),
    random: (() => {
      let i = 0;
      return () => [0.9, 0.1, 0.2, 0.8][i++ % 4];
    })(),
    ...over,
  };
  return { t: new OwnTests(deps), deps, dir, calls, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('P6: a writing run: blind letters, a fresh order per prompt, checks and judge saved; reveal shows the models; stars weigh most', async (t) => {
  const k = setup();
  t.after(k.done);
  const set = k.t.createSet({ name: 'Thank-you notes', kind: 'writing' });
  assert.throws(() => k.t.start({ setId: set.id, models: [A] }), /at least one prompt/);
  k.t.addItem(set.id, { prompt: 'A thank-you note to Alex for dinner.', checks: { mustInclude: ['Alex'], mustNot: ['delve'] } });
  k.t.addItem(set.id, { prompt: 'Another note to Alex.', checks: { mustInclude: ['Alex'] } });
  const { run, done } = k.t.start({ setId: set.id, models: [A, B, A], judge: { providerId: 'cloud', model: 'judge-1' } });
  assert.equal(run.total, 4, 'duplicates dropped: 2 prompts × 2 models');
  assert.throws(() => k.t.start({ setId: set.id, models: [A] }), /already going/);
  await done;
  const r = k.t.run(run.id)!;
  assert.equal(r.status, 'done');
  const res = k.t.results(run.id);
  assert.equal(res.length, 4);
  assert.ok(res.every((x) => x.providerId === undefined && x.model === undefined), 'blind until revealed');
  assert.deepEqual([...new Set(res.map((x) => x.letter))].sort(), ['A', 'B']);
  // The shuffle differs per prompt: the same writer is not always A.
  assert.equal(res.filter((x) => x.itemId === res[0].itemId).length, 2, 'one answer per model per prompt');
  const revealed = (k.t.reveal(run.id), k.t.results(run.id));
  const letterOf = (item: number, m: string) => revealed.find((x) => x.itemId === item && x.model === m)!.letter;
  const items = [...new Set(revealed.map((x) => x.itemId))];
  assert.notEqual(letterOf(items[0], 'writer-a'), letterOf(items[1], 'writer-a'));
  const a1 = revealed.find((x) => x.model === 'writer-a' && x.itemId === items[0])!;
  const b1 = revealed.find((x) => x.model === 'writer-b' && x.itemId === items[0])!;
  assert.deepEqual([a1.checksPassed, a1.checksTotal, a1.judgeScore], [2, 2, 1]);
  assert.deepEqual([b1.checksPassed, b1.checksTotal, b1.judgeScore], [0, 2, 0.25]);
  // His stars outweigh the checks and the judge.
  for (const x of revealed) k.t.rate(x.id, x.model === 'writer-b' ? 5 : 1);
  assert.throws(() => k.t.rate(a1.id, 6), /1 to 5/);
  const scores = k.t.scores(set.id);
  assert.equal(scores[0].model, 'writer-b', 'his taste wins');
  assert.equal(scores[0].stars, 1);
  k.t.rate(a1.id, null);
  assert.equal(k.t.results(run.id).find((x) => x.id === a1.id)!.stars, null);
});

test('P6: paid models only when ticked; no judge on this server’s CPU; a judge that can’t see is refused for pictures', async (t) => {
  const k = setup();
  t.after(k.done);
  const set = k.t.createSet({ name: 'Notes', kind: 'writing' });
  k.t.addItem(set.id, { prompt: 'Hi.' });
  assert.throws(() => k.t.start({ setId: set.id, models: [PAID] }), /paid per use/);
  assert.throws(() => k.t.start({ setId: set.id, models: [A], judge: PAID }), /paid per use/);
  assert.throws(() => k.t.start({ setId: set.id, models: [{ providerId: 'none', model: 'x' }] }), /Pick at least one model/);
  assert.throws(() => k.t.start({ setId: set.id, models: [A], judge: CPU }), (e: Error) => e.message === OWN_LINES.judgeCpu);
  assert.equal(k.calls.length, 0, 'nothing was asked');
  const { done } = k.t.start({ setId: set.id, models: [PAID], includePaid: true });
  await done;
  assert.equal(k.calls.length, 1);
  const pic = k.t.createSet({ name: 'Portraits', kind: 'picture' });
  k.t.addItem(pic.id, { prompt: 'A cat at a window.', checks: { mustInclude: ['x'] } });
  assert.deepEqual(k.t.set(pic.id)!.items[0].checks, {}, 'pictures have no word checks');
});

test('P6: pictures come only from her picture engine; a run saves them, the judge sees each; not ready: refused', async (t) => {
  const made: string[] = [];
  const seen: (Buffer | undefined)[] = [];
  const png = Buffer.from(PNG, 'base64');
  const k = setup({
    painter: () => ({ label: 'ComfyUI', model: 'sdxl', ready: true, make: async (p) => (made.push(p), png) }),
    judge: async (_m, _p, _s, picture) => (seen.push(picture), '3 of 5'),
  });
  t.after(k.done);
  const set = k.t.createSet({ name: 'Portraits', kind: 'picture' });
  k.t.addItem(set.id, { prompt: 'A cat at a window.' });
  const { run, done } = k.t.start({ setId: set.id, copies: 9, judge: { providerId: 'cloud', model: 'see-1' } });
  assert.equal(run.total, 4, 'at most 4 copies');
  assert.deepEqual(run.models, [{ providerId: 'engine:ComfyUI', model: 'sdxl' }]);
  await done;
  assert.equal(made.length, 4);
  assert.equal(seen.length, 4);
  assert.ok(seen.every((b) => b?.equals(png)));
  const res = k.t.results(run.id);
  assert.deepEqual(res.map((x) => x.letter), ['A', 'B', 'C', 'D']);
  assert.ok(res.every((x) => x.picture && x.judgeScore === 0.5));
  assert.ok(k.t.picture(res[0].id)?.equals(png));
  assert.throws(() => k.t.start({ setId: set.id, judge: { providerId: 'blind', model: 'b' } }), (e: Error) => e.message === OWN_LINES.judgeBlind);
  const off = setup({ painter: () => ({ label: 'ComfyUI', model: '', ready: false, make: async () => png }) });
  t.after(off.done);
  const s2 = off.t.createSet({ name: 'P', kind: 'picture' });
  off.t.addItem(s2.id, { prompt: 'x' });
  assert.throws(() => off.t.start({ setId: s2.id }), (e: Error) => e.message === OWN_LINES.noPainter);
});

test('P6: Stop keeps what finished; a restart marks a running run stopped; errors are kept per answer', async (t) => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const k = setup({
    write: async (m, _p, signal) => {
      if (m.model === 'writer-b') throw new Error('model not found');
      await Promise.race([gate, new Promise((_r, rej) => signal.addEventListener('abort', () => rej(new Error('aborted'))))]);
      return 'ok Alex';
    },
    random: () => 0.5,
  });
  t.after(k.done);
  const set = k.t.createSet({ name: 'N', kind: 'writing' });
  k.t.addItem(set.id, { prompt: 'one' });
  k.t.addItem(set.id, { prompt: 'two' });
  const { run, done } = k.t.start({ setId: set.id, models: [B, A] });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(k.t.stop(run.id), true);
  await done;
  const r = k.t.run(run.id)!;
  assert.equal(r.status, 'stopped');
  assert.equal(r.note, OWN_LINES.stopped);
  const res = k.t.results(run.id);
  assert.equal(res.length, 1, 'the finished answer is kept');
  assert.equal(res[0].error, 'model not found');
  release();
  // A restart in the middle of a run.
  const db = new DatabaseSync(':memory:');
  const a = new OwnTests({ ...k.deps, db, write: () => new Promise(() => undefined) });
  const s = a.createSet({ name: 'R', kind: 'writing' });
  a.addItem(s.id, { prompt: 'x' });
  const started = a.start({ setId: s.id, models: [A] }).run;
  const b = new OwnTests({ ...k.deps, db });
  assert.equal(b.run(started.id)!.status, 'stopped');
  assert.equal(b.run(started.id)!.note, OWN_LINES.restart);
});

// ---------- routes and tool, on a real app (fake providers, no calls) ----------

const PROVIDERS: ProviderConfig[] = [
  { id: 'loc', label: 'This computer', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', defaultModel: 'llama3:8b', local: true },
  { id: 'host', label: 'Desk PC', kind: 'openai-compatible', baseUrl: 'http://192.168.1.5:11434/v1', defaultModel: 'gemma4:12b', local: true },
];

async function serve(t: { after: (fn: () => void) => void }, app: TestApp, opts: object = {}) {
  const ctx = { app, opts, active: new Map() } as unknown as RouteCtx;
  const handler = createPlatformPlusRoutes(ctx);
  const { server, url } = await listen(async (req: IncomingMessage, res: ServerResponse) => {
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
  return async (path: string, method = 'GET', body?: unknown) => {
    const r = await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, json: (await r.json().catch(() => null)) as Any };
  };
}

test('P6 routes: sets and prompts; a judge on this computer’s CPU is refused, one on the GPU host is not; members 403, demo 404; her tool asks first', async (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-04T10:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  app.settings.update({ ownerName: 'Alex', providers: PROVIDERS, defaultProviderId: 'host', defaultModel: 'gemma4:12b', gpu: { providerIds: ['host'] } } as unknown as Partial<Settings>);
  const call = await serve(t, app);
  assert.deepEqual((await call('/own-tests')).json, { sets: [], runs: [], scores: [], busy: null });
  assert.equal((await call('/own-tests/sets', 'POST', { name: '' })).status, 400);
  const set = (await call('/own-tests/sets', 'POST', { name: 'Notes', kind: 'writing' })).json.set;
  assert.equal((await call(`/own-tests/sets/${set.id}/items`, 'POST', { prompt: 'A note to Alex.', checks: { mustInclude: ['Alex'] } })).status, 200);
  const cpu = await call('/own-tests/runs', 'POST', { setId: set.id, models: [{ providerId: 'host', model: 'gemma4:12b' }], judge: { providerId: 'loc', model: 'llama3:8b' } });
  assert.equal(cpu.status, 400);
  assert.equal(cpu.json.error, OWN_LINES.judgeCpu);
  assert.equal((await call('/own-tests/runs/99')).status, 404);
  assert.equal((await call('/own-tests/results/99', 'POST', { stars: 3 })).status, 404);
  assert.equal((await call(`/own-tests/sets/${set.id}`, 'PATCH', { name: 'Thank-you notes' })).json.sets[0].name, 'Thank-you notes');
  assert.equal((await (await serve(t, app, { member: true }))('/own-tests')).status, 403);
  assert.equal((await (await serve(t, app, { demo: true }))('/own-tests')).status, 404);
  const tool = createPlatformPlusTools(() => app).find((x) => x.spec.name === 'my_tests')!;
  assert.equal(tool.asksFirst?.({ action: 'run' }), true);
  assert.equal(tool.asksFirst?.({ action: 'list' }), false);
  assert.equal((await call(`/own-tests/sets/${set.id}`, 'DELETE')).json.sets.length, 0);
});
