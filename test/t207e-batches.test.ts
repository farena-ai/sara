// T207 item 22 (docs/CREATING.md "Overnight"): "make 20 variations by morning". A count and a limit, the
// owner's OK first, one picture per reminder tick in the quiet hours, a morning pick feeding Everything
// she made.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setMakers } from '../src/creating/again.ts';
import { batchesFor, batchTick } from '../src/creating/batches.ts';
import { creationsFor } from '../src/creating/creations.ts';
import { createCreatingTools } from '../src/creating/tools.ts';
import { makeApp, PNG, tempDir, type TestApp } from './helpers.ts';
import { routeServer } from './helpers/route.ts';

const PIC = Buffer.from(PNG, 'base64');
const NIGHT = new Date('2026-12-02T03:00:00Z'); // quiet hours (22-9, UTC)
const DAY = new Date('2026-12-02T14:00:00Z');

function withApp(t: { after: (fn: () => void) => void }, clock = { now: NIGHT }): TestApp {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, clock);
  app.settings.update({ timeZone: 'UTC' } as never);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return app;
}

function fakePictures(app: object, o: { usd?: number; gpu?: boolean; fail?: boolean } = {}) {
  const asked: string[] = [];
  setMakers(app, {
    picture: {
      info: () => ({ engine: o.gpu ? 'comfyui' : 'openai', label: o.gpu ? 'ComfyUI' : 'OpenAI images', model: 'm', usd: o.usd ?? 0.06, gpu: Boolean(o.gpu), ready: true }),
      problem: () => undefined,
      make: async (prompt) => {
        asked.push(prompt);
        if (o.fail) throw new Error('the engine is down');
        return { bytes: Buffer.concat([PIC, Buffer.from(`#${asked.length}`)]) };
      },
    },
  });
  return asked;
}

async function nights(app: TestApp, n: number, now = NIGHT): Promise<void> {
  const b = batchesFor(app);
  for (let i = 0; i < n; i++) {
    batchTick(app, now);
    await b.settle();
  }
}

test('T207e overnight: a plan checks the count and fills in the limit; the card line says what it will do', (t) => {
  const app = withApp(t);
  fakePictures(app, { usd: 0.06 });
  const b = batchesFor(app);
  assert.throws(() => b.plan({ prompt: 'x', count: 0 }), /1 to 50/);
  assert.throws(() => b.plan({ prompt: 'x', count: 51 }), /1 to 50/);
  assert.throws(() => b.plan({ count: 5 }), /Say what to make/);
  const p = b.plan({ prompt: 'a lighthouse in fog', count: 20 });
  assert.equal(p.draft.maxUsd, 1.2, 'the count times the price');
  assert.match(p.summary, /Make 20 variations of “a lighthouse in fog” \(openai\), up to \$1\.20, in your quiet hours/);
  assert.throws(() => b.plan({ prompt: 'x', count: 3, maxUsd: 0.01 }), /less than one picture costs/);
  fakePictures(app, { usd: 0, gpu: true });
  assert.match(b.plan({ prompt: 'x', count: 3, now: true }).summary, /up to 120 minutes of GPU time, starting now/);
});

test('T207e overnight: nothing runs before the OK or outside the quiet hours; then one a tick up to the count; the morning pick', async (t) => {
  const clock = { now: DAY };
  const app = withApp(t, clock);
  const asked = fakePictures(app, { usd: 0.06 });
  const b = batchesFor(app);
  const made = b.create({ prompt: 'a fox in snow', count: 3 }, { approved: false });
  assert.equal(made.status, 'asking');
  await nights(app, 2, NIGHT);
  assert.equal(asked.length, 0, 'not before the OK');
  b.decide(made.id, true);
  await nights(app, 2, DAY);
  assert.equal(asked.length, 0, 'not in the day');
  await nights(app, 5, NIGHT);
  assert.equal(asked.length, 3, 'one a tick, up to the count');
  const done = b.get(made.id)!;
  assert.deepEqual([done.status, done.made, done.note, done.spentUsd], ['done', 3, 'count', 0.18]);
  const pick = b.toPick();
  assert.equal(pick[0].items.length, 3, 'the results wait to be picked');
  assert.equal(creationsFor(app).list().total, 0, 'not in Everything she made until picked');
  creationsFor(app).setState(pick[0].items[0].id, 'favourite');
  assert.equal(creationsFor(app).list().total, 1);
});

test('T207e overnight: the dollar limit, three failures in a row, Stop, and "start now"', async (t) => {
  const app = withApp(t);
  fakePictures(app, { usd: 0.06 });
  const b = batchesFor(app);
  const capped = b.create({ prompt: 'a', count: 10, maxUsd: 0.13 }, { approved: true });
  await nights(app, 6);
  assert.deepEqual([b.get(capped.id)!.made, b.get(capped.id)!.status, b.get(capped.id)!.note], [2, 'done', 'limit'], 'stops before going over');
  fakePictures(app, { fail: true });
  const failing = b.create({ prompt: 'b', count: 10 }, { approved: true });
  await nights(app, 5);
  assert.deepEqual([b.get(failing.id)!.failed, b.get(failing.id)!.note], [3, 'failures']);
  const asked = fakePictures(app, { usd: 0.06 });
  const stopped = b.create({ prompt: 'c', count: 5 }, { approved: true });
  b.stop(stopped.id);
  await nights(app, 2);
  assert.equal(asked.length, 0, 'a stopped batch makes nothing');
  const now = b.create({ prompt: 'd', count: 1, now: true }, { approved: true });
  await nights(app, 1, DAY);
  assert.equal(b.get(now.id)!.made, 1, 'start now runs in the day too');
});

test('T207e overnight (routes): a batch asks in the Creating chat; Allow sets it, Deny declines it; keep or discard the rest', async (t) => {
  const srv = await routeServer(t, { now: NIGHT });
  const { app, call } = srv;
  fakePictures(app, { usd: 0.06 });
  const plan = await call('/batches/plan', { method: 'POST', body: { prompt: 'a red kite', count: 4 } });
  assert.equal(plan.json.maxUsd, 0.24);
  const r = await call('/batches', { method: 'POST', body: { prompt: 'a red kite', count: 2 } });
  assert.equal(r.status, 200);
  const id = (r.json.batch as { id: number }).id;
  assert.equal((r.json.batch as { status: string }).status, 'asking');
  const conv = String(r.json.conversationId);
  app.approvals.decide(app.approvals.pendingFor(conv)[0], true);
  for (let i = 0; i < 50 && batchesFor(app).get(id)!.status === 'asking'; i++) await new Promise((res) => setTimeout(res, 10));
  assert.equal(batchesFor(app).get(id)!.status, 'waiting');
  await nights(app, 3);
  const list = await call('/batches');
  const pick = list.json.pick as { items: unknown[] }[];
  assert.equal(pick[0].items.length, 2);
  await call(`/batches/${id}/rest`, { method: 'POST', body: { state: 'kept' } });
  assert.equal(creationsFor(app).list({ batchId: id }).total, 2, 'kept: in Everything she made');
  const r2 = await call('/batches', { method: 'POST', body: { prompt: 'no thanks', count: 2 } });
  const id2 = (r2.json.batch as { id: number }).id;
  app.approvals.decide(app.approvals.pendingFor(String(r2.json.conversationId))[0], false);
  for (let i = 0; i < 50 && batchesFor(app).get(id2)!.status === 'asking'; i++) await new Promise((res) => setTimeout(res, 10));
  assert.equal(batchesFor(app).get(id2)!.status, 'declined');
});

test('T207e overnight (tool): overnight_batch asks first; once allowed the batch waits for the night', async (t) => {
  const app = withApp(t);
  fakePictures(app, { usd: 0.06 });
  const tool = createCreatingTools(() => app).find((x) => x.spec.name === 'overnight_batch')!;
  assert.equal(tool.defaultPermission, 'ask');
  assert.match(tool.summarize({ prompt: 'a castle', count: 5 }), /Make 5 variations/);
  const out = await tool.run({ prompt: 'a castle', count: 5 }, { workspaceDir: '', signal: new AbortController().signal, conversationId: 'c1' } as never);
  assert.match(out, /Batch #\d+ set: 5 variations in the quiet hours, up to \$0\.30/);
  assert.equal(batchesFor(app).list()[0].status, 'waiting');
});
