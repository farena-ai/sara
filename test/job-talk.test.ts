// G4: jobs she can talk to: job_input to a running job's stdin, job_status `since` (only new lines),
// start_job `keep` (no 60-minute end; stopped by stop_job, a deleted chat or Sara stopping), and the
// status strip's jobs chip. Real child processes (node scripts), so it runs on Windows and Linux.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mock, test } from 'node:test';
import { JobLines, killOnExit } from '../src/job-talk.ts';
import { JobManager, type Job } from '../src/jobs.ts';
import { createCodingTools } from '../src/tools/coding.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { workspaceDir } from '../src/tools/workspace.ts';
import { makeApp, tempDir } from './helpers.ts';
import { registerHooks } from 'node:module';

// web/naming.js imports /identity.js, which the server builds from src/identity.ts: the same here.
registerHooks({
  resolve: (spec, context, next) => (spec === './identity.js' && String(context.parentURL).endsWith('/web/naming.js') ? next(pathToFileURL(join(ROOT, 'src', 'identity.ts')).href, context) : next(spec, context)),
});

const node = JSON.stringify(process.execPath);
const ROOT = join(import.meta.dirname, '..');

// Polls with setImmediate (not setTimeout), so it also works while setTimeout is mocked.
async function until(what: string, ok: () => boolean, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setImmediate(r));
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function setup(t: { after: (fn: () => Promise<void> | void) => void }) {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date() });
  app.now = () => new Date();
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:9' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: new Date().toISOString() });
  app.jobs = new JobManager(app, app.store.db);
  const done: Promise<Job>[] = [];
  const start = app.jobs.start.bind(app.jobs);
  app.jobs.start = (spec) => {
    const r = start(spec);
    done.push(r.done);
    return r;
  };
  const conv = app.store.createConversation({ mode: 'coding' });
  const ws = workspaceDir(dir, conv.workspace);
  mkdirSync(ws, { recursive: true });
  const ctxFor = (conversationId: string): ToolContext => ({ workspaceDir: ws, signal: new AbortController().signal, sandbox: { mode: 'none', network: false, detail: '' }, conversationId });
  const ctx = ctxFor(conv.id);
  const tools = Object.fromEntries(createCodingTools(app).map((x) => [x.spec.name, x]));
  const script = (name: string, body: string) => {
    writeFileSync(join(ws, name), body);
    return `${node} ${name}`;
  };
  t.after(async () => {
    mock.timers.reset();
    await app.jobs!.stopAll();
    await Promise.allSettled(done);
    app.store.close();
    cleanup();
  });
  return { app, conv, ws, ctx, ctxFor, tools, script, done };
}

const tail = (app: ReturnType<typeof makeApp>, id: number) => app.jobs!.get(id)!.tail;
const idOf = (out: string) => Number(/#(\d+)/.exec(out)![1]);

// Reads lines; echoes each; exits 0 after two.
const TWO_LINES = `const rl = require('readline').createInterface({ input: process.stdin });
const got = [];
console.log('ready');
rl.on('line', (l) => { got.push(l); console.log('got ' + l); if (got.length === 2) { console.log('both: ' + got.join(',')); process.exit(0); } });
rl.on('close', () => { console.log('closed with ' + got.length); process.exit(got.length === 2 ? 0 : 3); });
`;
// Prints a1 a2; each line in prints "echo <line>"; runs until stopped.
const ECHO = `console.log('a1'); console.log('a2');
require('readline').createInterface({ input: process.stdin }).on('line', (l) => console.log('echo ' + l));
setInterval(() => {}, 1000);
`;

test('job_input: a job reading stdin gets two lines and exits 0; no new approval', async (t) => {
  const { app, ctx, tools, script, done } = setup(t);
  assert.equal(tools.start_job.defaultPermission, 'ask', 'starting a job still asks');
  assert.equal(tools.job_input.defaultPermission, 'auto', 'typing into an approved job asks nothing new');
  const id = idOf(await tools.start_job.run({ command: script('two.js', TWO_LINES), label: 'reader' }, ctx));
  await until('ready', () => /ready/.test(tail(app, id)));
  assert.match(await tools.job_input.run({ job: id, text: 'first' }, ctx), /^Sent\./);
  assert.match(await tools.job_input.run({ job: id, text: 'second' }, ctx), /^Sent\./);
  const job = await done[0];
  assert.equal(job.status, 'ok');
  assert.equal(job.exitCode, 0);
  assert.match(job.tail, /both: first,second/);
  assert.match(await tools.job_input.run({ job: id, text: 'late' }, ctx), /not running any more/);
});

test('job_input: close ends its input; a job of another chat is out of reach', async (t) => {
  const { app, ctx, ctxFor, tools, script, done } = setup(t);
  const id = idOf(await tools.start_job.run({ command: script('two.js', TWO_LINES), label: 'reader' }, ctx));
  await until('ready', () => /ready/.test(tail(app, id)));
  const other = app.store.createConversation({ mode: 'coding' });
  await assert.rejects(tools.job_input.run({ job: id, text: 'x' }, ctxFor(other.id)), /No such job in this conversation/);
  await assert.rejects(tools.job_input.run({ job: id }, ctx), /Nothing to send/);
  assert.match(await tools.job_input.run({ job: id, text: 'only', close: true }, ctx), /input is closed/);
  const job = await done[0];
  assert.equal(job.status, 'failed');
  assert.equal(job.exitCode, 3);
  assert.match(job.tail, /closed with 1/);
});

test('job_status since: only the new lines, then nothing new', async (t) => {
  const { app, ctx, tools, script } = setup(t);
  const id = idOf(await tools.start_job.run({ command: script('echo.js', ECHO), label: 'echo', keep: true }, ctx));
  await until('a2', () => /a2/.test(tail(app, id)));
  const first = await tools.job_status.run({ job: id }, ctx);
  assert.match(first, /running \(kept running\)/);
  assert.match(first, /a1\na2/);
  assert.match(first, /Next: since 2$/);
  assert.match(await tools.job_input.run({ job: id, text: 'b' }, ctx), /since 2/);
  await tools.job_input.run({ job: id, text: 'c' }, ctx);
  await until('echo c', () => /echo c/.test(tail(app, id)));
  const fresh = await tools.job_status.run({ job: id, since: 2 }, ctx);
  assert.match(fresh, /New output \(lines 3-4\):\necho b\necho c\nNext: since 4$/);
  assert.doesNotMatch(fresh, /a1|a2/);
  assert.match(await tools.job_status.run({ job: id, since: 4 }, ctx), /No new output since line 4\.\nNext: since 4$/);
  assert.match(await tools.stop_job.run({ job: id }, ctx), /Stopping/);
});

test('JobLines: numbered lines, a partial line waits for its end, old lines dropped are counted', () => {
  const l = new JobLines((s) => s.replace('secret', '***'));
  l.push('one\r\ntwo\nthr');
  assert.deepEqual(l.after(), { lines: ['one', 'two'], from: 1, next: 2, missed: 0 });
  l.push('ee secret\n');
  assert.deepEqual(l.after(2), { lines: ['three ***'], from: 3, next: 3, missed: 0 });
  l.push('last');
  l.end();
  assert.deepEqual(l.after(3).lines, ['last']);
  for (let i = 0; i < 2500; i++) l.push(`n${i}\n`);
  const r = l.after(3);
  assert.equal(r.next, 2504);
  assert.equal(r.lines.length, 2000);
  assert.equal(r.missed, 501, 'lines 4 to 504 are gone');
  assert.equal(r.lines[0], 'n500');
});

test('keep: a kept job survives 61 minutes (fake clock) while a normal job times out; it stops with the chat', { timeout: 60_000 }, async (t) => {
  const { app, conv, ctx, tools, script, done } = setup(t);
  // The fake clock: every setTimeout made from here on (the jobs' time limits) runs on mock time.
  mock.timers.enable({ apis: ['setTimeout'] });
  const cmd = script('echo.js', ECHO);
  const keepOut = await tools.start_job.run({ command: cmd, label: 'dev server', keep: true }, ctx);
  assert.match(keepOut, /keeps running until stop_job or this chat is deleted/);
  assert.match(tools.start_job.summarize({ command: cmd, keep: true }), /^background \(keeps running\)/);
  const kept = idOf(keepOut);
  const normal = idOf(await tools.start_job.run({ command: cmd, label: 'plain', timeout_minutes: 60 }, ctx));
  await until('both up', () => /a2/.test(tail(app, kept)) && /a2/.test(tail(app, normal)));
  mock.timers.tick(61 * 60_000);
  mock.timers.reset();
  const plain = await done[1];
  assert.equal(plain.status, 'failed');
  assert.match(plain.tail, /took longer than 60 minutes/);
  assert.equal(app.jobs!.get(kept)!.status, 'running', 'the kept job is still running after 61 minutes');
  assert.equal(app.jobs!.get(kept)!.keep, true);
  const pid = app.jobs!.pidOf(kept)!;
  assert.ok(pid > 0 && alive(pid));
  await tools.job_input.run({ job: kept, text: 'still here' }, ctx);
  await until('echo', () => /echo still here/.test(tail(app, kept)));
  // Deleting the chat stops it (and its process).
  assert.equal(app.store.deleteConversation(conv.id), true);
  const end = await done[0];
  assert.equal(end.status, 'stopped');
  await until('process gone', () => !alive(pid));
});

test('keep: Sara stopping ends kept jobs (stopAll, and the exit hook for a process that is going away)', { timeout: 60_000 }, async (t) => {
  const { app, ctx, tools, script, done } = setup(t);
  const cmd = script('echo.js', ECHO);
  const a = idOf(await tools.start_job.run({ command: cmd, label: 'watcher', keep: true }, ctx));
  await until('up', () => /a2/.test(tail(app, a)));
  const pidA = app.jobs!.pidOf(a)!;
  assert.ok(killOnExit.has(pidA), 'a running job is ended if Sara exits');
  await app.jobs!.stopAll();
  assert.equal((await done[0]).status, 'stopped');
  assert.equal(killOnExit.has(pidA), false, 'an ended job is no longer tracked');
  await until('A gone', () => !alive(pidA));
  // The exit hook itself (what process 'exit' runs), on a second kept job.
  const b = idOf(await tools.start_job.run({ command: cmd, label: 'watcher 2', keep: true }, ctx));
  await until('up', () => /a2/.test(tail(app, b)));
  const pidB = app.jobs!.pidOf(b)!;
  killOnExit.killAll();
  const ended = await done[1];
  assert.notEqual(ended.status, 'running');
  await until('B gone', () => !alive(pidB));
});

test('status strip: running jobs get one chip (kept ones say so) and are not counted again as runs', async () => {
  const { stripChips } = await import(pathToFileURL(join(ROOT, 'web', 'v4.js')).href);
  const jobs = [
    { id: 4, label: 'npm run dev', status: 'running', keep: true, conversationId: 'c1' },
    { id: 3, label: 'tests', status: 'running', conversationId: 'c1' },
    { id: 2, label: 'old', status: 'ok', conversationId: 'c1' },
  ];
  const runs = { runs: [{ id: 9, status: 'running', kind: 'job', title: 'npm run dev' }, { id: 8, status: 'running', kind: 'team', title: 'Team run' }] };
  const chips = stripChips({ jobs, runs });
  assert.deepEqual(chips.map((c: { key: string }) => c.key), ['jobs', 'runs']);
  const chip = chips[0];
  assert.equal(chip.text, '2 background jobs');
  assert.equal(chip.go, 'job');
  assert.equal(chip.conversationId, 'c1');
  assert.match(chip.title, /#4 npm run dev \(keeps running\) · #3 tests/);
  assert.equal(chips[1].n, 1, 'the job is not a second run chip');
  assert.equal(stripChips({ jobs: [jobs[2]] }).length, 0, 'no running job: no chip');
  assert.equal(stripChips({ jobs: [jobs[1]] })[0].text, 'One background job');
});
