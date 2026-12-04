// T212 K, P4 (docs/OVERNIGHT.md): overnight runs. Checkpoints (a resumed run never repeats a done
// step), the quiet hours, the CPU cap on every step, the CPU and cost stops, a restart pausing the
// run for his Resume, the morning report (once a day, only with something to say), the routes
// (owner yes, members 403, demo 404) and her tools (asks first). Every job is a fake: nothing runs.
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { HttpError } from '../src/http.ts';
import type { Job, JobSpec } from '../src/jobs.ts';
import { cleanSteps, Overnight, OVERNIGHT, reportText, type OvernightDeps } from '../src/overnight.ts';
import { NEXT, type RouteCtx } from '../src/routes/context.ts';
import { createPlatformPlusRoutes } from '../src/routes/platform-plus.ts';
import type { Settings } from '../src/settings.ts';
import { createPlatformPlusTools } from '../src/tools/platform-plus.ts';
import type { ToolContext } from '../src/tools/types.ts';
import type { UsageStore } from '../src/usage.ts';
import { listen, makeApp, tempDir, type TestApp } from './helpers.ts';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Fake jobs: each start is recorded and ends when the test says so. */
function fakeJobs() {
  let next = 1;
  const started: { spec: JobSpec; job: Job; end: (status: Job['status'], exitCode?: number) => void }[] = [];
  const stopped: number[] = [];
  const jobs = {
    start(spec: JobSpec) {
      const job = { id: next++, label: spec.label, status: 'running', exitCode: null, tail: '', startedAt: '', endedAt: null } as unknown as Job;
      let end!: (status: Job['status'], exitCode?: number) => void;
      const done = new Promise<Job>((res) => {
        end = (status, exitCode = status === 'ok' ? 0 : 1) => res({ ...job, status, exitCode, tail: `last lines of ${spec.label}`, endedAt: '2026-12-04T03:00:00.000Z' } as Job);
      });
      started.push({ spec, job, end });
      return { job, done };
    },
    stop(id: number) {
      stopped.push(id);
      started.find((s) => s.job.id === id)?.end('stopped');
      return true;
    },
    get: () => undefined,
  };
  return { jobs, started, stopped };
}

function setup(o: { quiet?: boolean; load?: number; spend?: { usd: number }; settings?: Partial<Settings>; db?: DatabaseSync } = {}) {
  const db = o.db ?? new DatabaseSync(':memory:');
  const clock = { now: new Date('2026-12-04T02:00:00Z') };
  const fj = fakeJobs();
  const notes: { title: string; text: string }[] = [];
  const state = { quiet: o.quiet ?? true, load: o.load ?? 10 };
  const spend = o.spend ?? { usd: 0 };
  const usage = { spentSince: () => ({ usd: spend.usd, toolUsd: 0, tokens: 0 }) } as unknown as UsageStore;
  const deps: OvernightDeps = {
    db,
    now: () => clock.now,
    settings: () => ({ timeZone: 'UTC', ...o.settings }) as Settings,
    jobs: fj.jobs,
    usage,
    newConversation: () => 'conv-1',
    quiet: () => state.quiet,
    notify: (title, text) => void notes.push({ title, text }),
    load: () => state.load,
    batches: () => [],
  };
  return { o: new Overnight(deps), deps, db, clock, ...fj, notes, state, spend };
}

test('P4: steps are checked (at least one, at most 12, a label from the command, minutes capped)', () => {
  assert.throws(() => cleanSteps([]), /at least one step/);
  assert.throws(() => cleanSteps(Array(OVERNIGHT.steps + 1).fill('npm test')), /Up to 12/);
  const [a, b] = cleanSteps(['npm   run build', { label: 'Tests', command: 'npm test', minutes: 999 }]);
  assert.deepEqual(a, { label: 'npm run build', command: 'npm   run build', minutes: 60 });
  assert.deepEqual(b, { label: 'Tests', command: 'npm test', minutes: 120 });
});

test('P4: a run waits for the quiet hours, runs one capped step at a time and saves a checkpoint after each', async () => {
  const k = setup({ quiet: false });
  const r = k.o.create({ title: 'Nightly', steps: ['npm run build', 'npm test'] });
  assert.equal(r.status, 'waiting');
  assert.equal(r.conversationId, 'conv-1');
  k.o.tick();
  assert.equal(k.started.length, 0, 'not in the quiet hours yet');
  k.state.quiet = true;
  k.o.tick();
  assert.equal(k.started.length, 1);
  const spec = k.started[0].spec;
  assert.match(spec.command, /sh -c 'npm run build'$/);
  assert.equal(spec.quiet, true);
  assert.equal(spec.timeoutMs, 60 * 60_000);
  assert.equal(spec.env?.OMP_NUM_THREADS, '2', 'the CPU cap (2 cores by default)');
  assert.equal(spec.env?.MAKEFLAGS, '-j2');
  k.o.tick();
  assert.equal(k.started.length, 1, 'one step at a time');
  k.started[0].end('ok');
  await k.o.idle();
  let cur = k.o.get(r.id)!;
  assert.equal(cur.next, 1);
  assert.deepEqual(cur.results.map((x) => x.status), ['ok']);
  assert.ok(cur.checkpointAt);
  k.o.tick();
  assert.match(k.started[1].spec.command, /npm test/);
  k.started[1].end('ok');
  await k.o.idle();
  cur = k.o.get(r.id)!;
  assert.equal(cur.status, 'done');
  assert.equal(cur.next, 2);
});

test('P4: a failed step stops the run; Resume carries on from the checkpoint and never repeats a done step', async () => {
  const k = setup();
  const r = k.o.create({ steps: ['a', 'b', 'c'], now: true });
  k.o.tick();
  k.started[0].end('ok');
  await k.o.idle();
  k.o.tick();
  k.started[1].end('failed');
  await k.o.idle();
  let cur = k.o.get(r.id)!;
  assert.equal(cur.status, 'failed');
  assert.equal(cur.why, 'failed-step');
  assert.equal(cur.next, 1, 'the failed step is next again');
  k.o.resume(r.id);
  k.o.tick();
  assert.match(k.started[2].spec.command, /'b'$/, 'resumes at b, not a');
  k.started[2].end('ok');
  await k.o.idle();
  k.o.tick();
  assert.match(k.started[3].spec.command, /'c'$/);
  k.started[3].end('ok');
  await k.o.idle();
  cur = k.o.get(r.id)!;
  assert.equal(cur.status, 'done');
  assert.equal(k.started.filter((s) => /'a'$/.test(s.spec.command)).length, 1, 'a ran once');
  assert.throws(() => k.o.resume(r.id), /Every step of this run is done/);
  // "Go on after a failure": the next step runs.
  const k2 = setup();
  const r2 = k2.o.create({ steps: ['x', 'y'], now: true, stopOnFail: false });
  k2.o.tick();
  k2.started[0].end('failed');
  await k2.o.idle();
  k2.o.tick();
  k2.started[1].end('ok');
  await k2.o.idle();
  assert.deepEqual(k2.o.get(r2.id)!.results.map((x) => x.status), ['failed', 'ok']);
  assert.equal(k2.o.get(r2.id)!.status, 'done');
});

test('P4: the server too busy three checks in a row pauses the run (the step stopped); the cost limit does too', async () => {
  const k = setup({ load: 99 });
  const r = k.o.create({ steps: ['long'], now: true });
  k.o.tick(); // starts
  k.o.tick(); // strike 1
  k.state.load = 10;
  k.o.tick(); // reset
  k.state.load = 99;
  k.o.tick();
  k.o.tick();
  assert.equal(k.o.get(r.id)!.status, 'running', 'two strikes are not enough');
  k.o.tick();
  await k.o.idle();
  let cur = k.o.get(r.id)!;
  assert.equal(cur.status, 'paused');
  assert.equal(cur.why, 'cpu');
  assert.deepEqual(k.stopped, [k.started[0].job.id]);
  assert.equal(cur.next, 0, 'the stopped step runs again on Resume');

  const c = setup({ spend: { usd: 10 } });
  const rc = c.o.create({ steps: ['paid step'], now: true, maxUsd: 1 });
  c.o.tick();
  c.spend.usd = 10.5;
  c.o.tick();
  assert.equal(c.o.get(rc.id)!.status, 'running', 'half a dollar is under the limit');
  c.spend.usd = 11.25;
  c.o.tick();
  await c.o.idle();
  cur = c.o.get(rc.id)!;
  assert.equal(cur.status, 'paused');
  assert.equal(cur.why, 'cost');
  assert.equal(cur.spentUsd, 1.25);
});

test('P4: Stop keeps the checkpoint; a restart pauses a running run for his Resume (it never resumes by itself)', async () => {
  const k = setup();
  const r = k.o.create({ steps: ['a', 'b'], now: true });
  k.o.tick();
  k.o.stop(r.id);
  await k.o.idle();
  assert.equal(k.o.get(r.id)!.status, 'stopped');
  assert.equal(k.o.get(r.id)!.next, 0);
  assert.throws(() => k.o.remove(k.o.create({ steps: ['z'] }).id), /Stop the run first/);

  const db = new DatabaseSync(':memory:');
  const a = setup({ db });
  const run = a.o.create({ steps: ['a', 'b'], now: true });
  a.o.tick();
  assert.equal(a.o.get(run.id)!.status, 'running');
  const b = setup({ db }); // the server started again
  const cur = b.o.get(run.id)!;
  assert.equal(cur.status, 'paused');
  assert.equal(cur.why, 'restart');
  b.o.tick();
  assert.equal(b.started.length, 0, 'waits for his Resume');
  b.o.resume(run.id, { now: true });
  b.o.tick();
  assert.equal(b.started.length, 1);
});

test('P4: the morning report: once a day after the report time, only with something to say, one notification', async () => {
  const k = setup({ settings: { overnight: { reportAt: '07:00' } } as Partial<Settings> });
  k.clock.now = new Date('2026-12-04T06:00:00Z');
  k.o.tick();
  assert.equal(k.o.reports().length, 0, 'nothing ran: no report');
  const r = k.o.create({ title: 'Nightly', steps: ['build', 'test'], now: true });
  k.o.tick();
  k.started[0].end('ok');
  await k.o.idle();
  k.o.tick();
  k.started[1].end('failed');
  await k.o.idle();
  k.o.tick();
  assert.equal(k.o.reports().length, 0, 'before 07:00');
  k.clock.now = new Date('2026-12-04T07:05:00Z');
  k.o.tick();
  const [rep] = k.o.reports();
  assert.equal(rep.day, '2026-12-04');
  assert.deepEqual(rep.lines[0], { kind: 'run', title: 'Nightly', status: 'failed', why: 'failed-step', done: 1, total: 2, usd: 0, next: 'test', failed: 'test' });
  assert.match(rep.text, /Nightly/);
  assert.equal(k.notes.length, 1);
  assert.equal(k.notes[0].title, 'Your morning report');
  k.o.tick();
  assert.equal(k.o.reports().length, 1, 'once a day');
  assert.equal(k.notes.length, 1);
  assert.equal(r.id, k.o.list()[0].id);
  assert.match(reportText([]), /./);
});

// ---------- routes and tools ----------

function appSetup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-04T02:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  app.settings.update({ ownerName: 'Alex' } as Partial<Settings>);
  return app;
}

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

test('P4 routes: the owner makes, stops, resumes and removes a run; limits have defaults; members 403, demo 404', async (t) => {
  const app = appSetup(t);
  const call = await serve(t, app);
  const empty = await call('/overnight');
  assert.deepEqual(empty.json.limits, { cores: 2, cpuStopPct: 90, maxUsd: 5, reportAt: '07:00' });
  assert.equal((await call('/overnight', 'POST', { steps: [] })).status, 400);
  const made = await call('/overnight', 'POST', { title: 'Build', workspace: 'main', steps: [{ command: 'npm run build' }] });
  assert.equal(made.status, 200);
  const id = made.json.run.id;
  assert.equal(made.json.run.maxUsd, 5);
  assert.ok(app.store.getConversation(made.json.run.conversationId), 'a chat for its job cards');
  assert.equal((await call(`/overnight/${id}`, 'DELETE')).status, 409, 'stop first');
  assert.equal((await call(`/overnight/${id}/stop`, 'POST', {})).json.runs[0].status, 'stopped');
  assert.equal((await call(`/overnight/${id}/resume`, 'POST', { now: false })).json.runs[0].status, 'waiting');
  await call(`/overnight/${id}/stop`, 'POST', {});
  assert.deepEqual((await call(`/overnight/${id}`, 'DELETE')).json.runs, []);
  assert.equal((await call('/overnight/99/stop', 'POST', {})).status, 404);
  assert.equal((await (await serve(t, app, { member: true }))('/overnight')).status, 403);
  assert.equal((await (await serve(t, app, { demo: true }))('/overnight')).status, 404);
});

test('P4 tools: overnight_run always asks first; overnight_runs lists, and its resume asks first', async (t) => {
  const app = appSetup(t);
  const tools = createPlatformPlusTools(() => app);
  const mk = tools.find((x) => x.spec.name === 'overnight_run')!;
  const list = tools.find((x) => x.spec.name === 'overnight_runs')!;
  assert.equal(mk.defaultPermission, 'ask');
  const conv = app.store.createConversation({ title: 'Code', mode: 'coding' } as never);
  const ctx = { conversationId: conv.id } as ToolContext;
  const said = String(await mk.run({ title: 'Tests', steps: [{ command: 'npm test' }] }, ctx));
  assert.match(said, /Tests/);
  assert.match(String(await list.run({ action: 'list' }, ctx)), /Tests/);
  assert.equal(list.asksFirst?.({ action: 'resume', id: 1 }), true);
  assert.equal(list.asksFirst?.({ action: 'list' }), false);
});
