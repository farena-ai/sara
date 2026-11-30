// T172 item 15 (BACKLOG "debt, team helpers" (5)): her own calls in a team task (the plan call, her
// pull-request part and her report) are under the task clock's mid-call stop, as the helpers' are.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { TeamManager, teamTiming } from '../src/team.ts';
import type { Tool } from '../src/tools/types.ts';
import { makeApp, tempDir, text } from './helpers.ts';

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-30T15:00:00Z') };
const app = makeApp(dir, clock);
// A git_commit that never ends by itself (a push to a server that hangs), and stops when told to.
const commit = { runs: 0, stopped: 0 };
const slowCommit: Tool = {
  spec: { name: 'git_commit', description: 'Commits.', parameters: { type: 'object', properties: {} } },
  defaultPermission: 'auto',
  summarize: () => 'commit',
  run: (_args, ctx) =>
    new Promise<string>((_resolve, reject) => {
      commit.runs++;
      ctx.signal.addEventListener('abort', () => {
        commit.stopped++;
        reject(new Error('stopped'));
      }, { once: true });
    }),
} as Tool;
app.tools.add(slowCommit);
app.team = new TeamManager(app, app.store.db);
const HELPERS = [{ id: 'writer', name: 'Writer', role: 'writer' as const, tools: [] as string[] }];
before(() => {
  app.settings.update({
    providers: [{ id: 'p', label: 'P', kind: 'openai-compatible' as const, baseUrl: 'http://x' }],
    defaultProviderId: 'p',
    defaultModel: 'm',
    ownerName: 'Alex',
    timeZone: 'America/Chicago',
    disclosureAcceptedAt: clock.now.toISOString(),
    toolPermissions: { git_commit: 'auto' },
    helpers: HELPERS,
  } as never);
});
after(() => {
  teamTiming.minuteMs = 60_000;
  app.store.close();
  cleanup();
});
const plan = [{ helper: 'writer', title: 'One part', instructions: 'Do the part.' }];
const logOf = (id: number) => app.team!.log(id).map((l) => l.text);

/** Model calls whose first or last message matches `hang` wait until they are stopped; the rest answer `reply`. */
function hangOn(hang: RegExp, reply = 'Report.') {
  const orig = app.providerFactory!;
  const hung: string[] = [];
  app.providerFactory = (config) => ({
    config,
    listModels: async () => [],
    stream: (req) =>
      (async function* () {
        const words = req.messages.map((m) => String(m.content)).join('\n');
        if (hang.test(words)) {
          hung.push(words.slice(0, 40));
          await new Promise((_, rej) => req.signal?.addEventListener('abort', () => rej(req.signal!.reason), { once: true }));
        }
        yield { type: 'text' as const, text: reply };
      })(),
  });
  return { hung, restore: () => (app.providerFactory = orig) };
}

test('the plan call that never answers ends at the time limit (it no longer waits for the model)', async () => {
  teamTiming.minuteMs = 150; // 2 minutes last 300 ms
  const conv = app.store.createConversation({ mode: 'coding' });
  const m = hangOn(/You lead a small team/);
  const t0 = Date.now();
  const t = app.team!.start(conv.id, 'Plan something that hangs.', { limits: { minutes: 2 } });
  const done = await app.team!.finished(t.id);
  m.restore();
  teamTiming.minuteMs = 60_000;
  assert.equal(m.hung.length, 1, 'the plan call was made');
  assert.equal(done.status, 'limit', JSON.stringify(logOf(t.id)));
  assert.ok(Date.now() - t0 < 5000, 'it did not wait for the model');
  assert.ok(logOf(t.id).some((l) => /Stopped at the time limit \(2 minutes\)/.test(l)));
  assert.ok(!logOf(t.id).some((l) => /using the standard plan/.test(l)), 'a cut plan call is not a failed one');
});

test('her report after a time limit gets a short call, then the plain report', async () => {
  teamTiming.minuteMs = 150;
  const conv = app.store.createConversation({ mode: 'coding' });
  // The helper's call and her report call both hang.
  const m = hangOn(/You are Writer|your team finished a task you led/);
  const t0 = Date.now();
  const t = app.team!.start(conv.id, 'Something where everything hangs.', { limits: { minutes: 2 }, plan });
  const done = await app.team!.finished(t.id);
  m.restore();
  teamTiming.minuteMs = 60_000;
  assert.equal(done.status, 'limit');
  assert.equal(m.hung.length, 2, "the helper's call and her report call");
  assert.ok(Date.now() - t0 < 5000, 'the report did not wait for the model');
  assert.match(done.report ?? '', /^Team task stopped at the time limit \(2 minutes\): Something where everything hangs\./);
});

test('her pull-request part ends at the time limit mid-call, as a limit (not a failed pull request)', async () => {
  teamTiming.minuteMs = 150;
  commit.runs = 0;
  commit.stopped = 0;
  const conv = app.store.createConversation({ mode: 'coding' });
  app.script.push(text('Wrote it.'), text('Done.'));
  const t0 = Date.now();
  const t = app.team!.start(conv.id, 'Write a note and open a pull request.', { limits: { minutes: 2 }, plan, workflow: { checkpoints: false, pr: true } });
  const done = await app.team!.finished(t.id);
  teamTiming.minuteMs = 60_000;
  app.script.length = 0;
  assert.equal(commit.runs, 1, JSON.stringify(logOf(t.id)));
  assert.equal(commit.stopped, 1, 'the commit was told to stop');
  assert.ok(Date.now() - t0 < 5000, 'it did not wait for the commit');
  assert.equal(done.status, 'limit', JSON.stringify(logOf(t.id)));
  const lead = done.steps.find((s) => s.helper === 'lead')!;
  assert.equal(lead.status, 'failed');
  assert.match(lead.report ?? '', /the time limit \(2 minutes\)/);
});
