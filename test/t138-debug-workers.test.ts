// T138 (D8): Debug lines for the background workers: the memory worker's rounds, the library's
// reading / learning / indexing, and the tick jobs (slow, failing then ok again, skipped rounds).
// Counts, ids and times only (never what was said or what a document says), and nothing at all
// when the Debug level is off.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { runTurn } from '../src/chat.ts';
import { LibraryStore } from '../src/library/store.ts';
import { LibraryWorker } from '../src/library/worker.ts';
import { Log, logOptions } from '../src/log.ts';
import { MemoryWorker } from '../src/memory-worker.ts';
import { everyJob, resetTickJobs, setTickJobLog, tickJob } from '../src/tick-jobs.ts';
import { makeApp, tempDir, text } from './helpers.ts';

const SECRET = 'zebrafish-walrus';

/** Captures console.debug for the test (the lines debugLine prints). */
function captureDebug(t: TestContext): string[] {
  const got: string[] = [];
  const real = console.debug;
  console.debug = (...a: unknown[]) => void got.push(a.map(String).join(' '));
  t.after(() => (console.debug = real));
  return got;
}

function world(t: TestContext, level: 'debug' | 'info') {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-11-30T15:00:00Z') };
  const app = makeApp(dir, clock);
  t.after(() => (app.store.close(), cleanup()));
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'UTC' });
  app.log = new Log(dir, undefined, () => clock.now, logOptions({ SARA_LOG_LEVEL: level }));
  return { app, clock };
}

async function memoryRound(t: TestContext, level: 'debug' | 'info') {
  const { app, clock } = world(t, level);
  const lines = captureDebug(t);
  const conv = app.store.createConversation();
  app.script.push(text('Got it.'));
  for await (const ev of runTurn(app, conv.id, `My dog is called ${SECRET}.`)) void ev;
  const userId = app.store.messages(conv.id).find((m) => m.role === 'user')!.id;
  lines.length = 0;
  const worker = new MemoryWorker(app, app.memory!);
  assert.equal(await worker.tick(), 0, 'not quiet yet');
  clock.now = new Date(clock.now.getTime() + 31 * 60_000);
  app.script.push(text(JSON.stringify({ summary: `Alex talked about ${SECRET}.`, facts: [{ fact: `Alex's dog is ${SECRET}.`, message_id: userId, quote: `My dog is called ${SECRET}` }] })));
  assert.equal(await worker.tick(), 1);
  return lines;
}

test('memory worker: a round with work says how many conversations and facts, and how long; idle rounds and the default level say nothing', async (t) => {
  const lines = await memoryRound(t, 'debug');
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /^memory: round summarized 1 of 1 conversations \(1 facts kept\) in \d+ ms$/);
  assert.ok(!lines.join('\n').includes(SECRET));
});

test('memory worker at the default level: no line', async (t) => {
  assert.deepEqual(await memoryRound(t, 'info'), []);
});

test('library worker: reading and learning each write one line with ids, counts and times', async (t) => {
  const { app } = world(t, 'debug');
  const lines = captureDebug(t);
  const lib = new LibraryStore(app.store.db, app.dataDir, () => new Date());
  app.library = lib;
  const doc = lib.add({ name: 'notes.txt', bytes: Buffer.from(`The garden plan: tomatoes along the fence, and the code word is ${SECRET} for the shed.`), keep: true, learn: true });
  app.script.push(text(JSON.stringify({ about: 'A garden plan.', notes: [{ note: 'Tomatoes go along the fence.', quote: 'tomatoes along the fence' }] })));
  const worker = new LibraryWorker(app, () => lib);
  t.after(() => worker.stop());
  await worker.tick();
  const all = lines.join('\n');
  assert.match(all, new RegExp(`library: document ${doc.id} read in \\d+ ms, now ready`));
  assert.match(all, new RegExp(`library: document ${doc.id} learned, 1 key points in \\d+ ms`));
  assert.ok(!all.includes(SECRET) && !all.includes('notes.txt'), 'no document text or name');
});

test('library worker at the default level: no line', async (t) => {
  const { app } = world(t, 'info');
  const lines = captureDebug(t);
  const lib = new LibraryStore(app.store.db, app.dataDir, () => new Date());
  app.library = lib;
  lib.add({ name: 'a.txt', bytes: Buffer.from('Some words to read here.'), keep: true, learn: false });
  const worker = new LibraryWorker(app, () => lib);
  t.after(() => worker.stop());
  await worker.tick();
  assert.deepEqual(lines, []);
});

test('tick jobs: a slow run, ok again after failures, and a skipped period round; quick runs and the default level say nothing', async (t) => {
  resetTickJobs();
  const lines = captureDebug(t);
  t.after(() => (setTickJobLog(), resetTickJobs()));
  let now = 0;
  const clock = () => now;
  const run = (name: string, ms: number, fail = false) =>
    tickJob(name, () => {
      now += ms;
      if (fail) throw new Error('locked');
    }, clock);
  const realWarn = console.warn;
  console.warn = () => {};
  t.after(() => (console.warn = realWarn));
  // Off: nothing, whatever happens.
  setTickJobLog({ wants: () => false });
  run('reminders', 5_000);
  run('reminders', 1, true);
  run('reminders', 1);
  assert.deepEqual(lines, []);
  // Debug on.
  setTickJobLog({ wants: (l) => l === 'debug' });
  run('reminders', 2);
  run('reminders', 1_500);
  run('cleanup', 1, true);
  run('cleanup', 1, true);
  run('cleanup', 1);
  run('cleanup', 1);
  assert.deepEqual(lines, ['tick job reminders: took 1500 ms', 'tick job cleanup: ok again after 2 failures in a row']);
  // A period job whose round is still running when the next is due.
  lines.length = 0;
  let release!: () => void;
  const job = everyJob('slowjob', 10, () => new Promise<void>((r) => (release = r)));
  t.after(() => job.stop());
  await new Promise((r) => setTimeout(r, 60));
  release();
  job.stop();
  assert.ok(lines.some((l) => /^job slowjob: round skipped, the last one is still running \(\d+ skipped so far\)$/.test(l)), lines.join('\n'));
});
