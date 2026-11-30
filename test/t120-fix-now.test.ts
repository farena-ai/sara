// G16 (T120): learn from a fix right away. In a coding run that used a skill, a step that failed and
// a different one that worked change the skill at once (no card to answer, no model call): her own or
// the owner's skill in place with the old version kept, a Store or plugin skill on a copy. The chat
// shows the "Changed skill" line with Undo, and Undo puts the old one back. Outside coding it stays a
// proposal; 3 undone count like 3 dismissed (quiet for 30 days).
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { runTurn } from '../src/chat.ts';
import type { StreamEvent } from '../src/providers/types.ts';
import { RunStore, runSettings } from '../src/runs.ts';
import { createSaraServer } from '../src/server.ts';
import type { FixNow } from '../src/skill-fix-now.ts';
import { SkillLearner } from '../src/skill-learning.ts';
import { SkillStore } from '../src/skill-store.ts';
import { createSkillTools } from '../src/skill-tools.ts';
import type { Tool } from '../src/tools/types.ts';
import { call, makeApp, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const DAY1 = new Date('2026-10-20T12:00:00Z');
const day = (n: number) => new Date(DAY1.getTime() + (n - 1) * 86_400_000);

function shell(): Tool {
  return {
    defaultPermission: 'auto',
    spec: { name: 'shell', description: 'shell (test)', parameters: { type: 'object', properties: { command: { type: 'string' } }, additionalProperties: true } },
    summarize: (a) => `Run ${String(a.command)}`,
    // `npm test` fails (the test database is missing); anything else works.
    async run(a) {
      return /^npm test\b/.test(String(a.command)) ? '[exit code 1]\nError: connect ECONNREFUSED the test database is missing' : `[exit code 0]\nok ${String(a.command)}`;
    },
  };
}

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const clock = { now: DAY1 };
  const app: TestApp = makeApp(dir, clock);
  const skills = new SkillStore(app.store.db, { companionDir: join(dir, 'skills'), sharedDir: join(dir, 'skills-shared'), now: () => clock.now });
  app.skills = skills;
  const runs = new RunStore(app.store.db, () => clock.now);
  runs.settings = () => runSettings(app.settings.get());
  app.runs = runs;
  for (const tl of createSkillTools(() => app)) app.tools.add(tl);
  app.tools.add(shell());
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: DAY1.toISOString() });
  const learner = new SkillLearner(app);
  app.learning = learner;
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app, skills, learner, clock, dir };
}
type Ctx = ReturnType<typeof setup>;

const BODY = '# Tests\n\n1. Run `npm test`.\n2. Read the failures.\n';
const SKILL = { name: 'run-the-tests', description: 'Runs the project tests. Use when checking a change.', body: BODY };

/** A coding turn: she opens the skill, its `npm test` fails, `npm run test:unit` works. */
async function fixRun(c: Ctx, convId: string, n = 1): Promise<void> {
  const steps: StreamEvent[][] = [[call(`u${n}`, 'skill_use', { name: 'run-the-tests' })], [call(`a${n}`, 'shell', { command: 'npm test' })], [call(`b${n}`, 'shell', { command: 'npm run test:unit' })], text('All green.')];
  c.app.script.push(...steps);
  for await (const ev of runTurn(c.app, convId, 'run the tests for me')) if (ev.type === 'approval') c.app.approvals.decide(ev.approvalId, true);
  await c.learner.work;
  c.app.script.length = 0;
}
const notices = (c: Ctx) => c.app.store.db.prepare("SELECT id, content FROM messages WHERE role = 'notice' AND content LIKE 'skillfix:%' ORDER BY id").all() as { id: number; content: string }[];
const lastFix = (c: Ctx) => c.learner.fixView(Number(notices(c).at(-1)!.content.split(':')[1]))!;

test('a coding run: the failed step is replaced by the one that worked at once; Undo restores the old version', async (t) => {
  const c = setup(t);
  // A skill the owner wrote by hand.
  c.skills.save('companion', SKILL, { create: true });
  const conv = c.app.store.createConversation({ mode: 'coding' });
  await fixRun(c, conv.id);
  const v = c.skills.detail('companion', 'run-the-tests')!;
  assert.match(v.body, /1\. Run `npm run test:unit`\./, 'the new version holds the working step');
  assert.doesNotMatch(v.body, /Run `npm test`/);
  assert.equal(v.versions.length, 1, 'the old version is kept');
  assert.match(v.versions[0].why ?? '', /^fix: `npm test` failed; `npm run test:unit` worked/);
  // Shown in the chat once, as a change already made (nothing waits for an answer).
  assert.equal(notices(c).length, 1);
  const f = lastFix(c);
  assert.equal(f.status, 'applied');
  assert.deepEqual(f.evidence.now, { scope: 'companion', name: 'run-the-tests', version: v.versions[0].version } satisfies FixNow);
  assert.equal(c.learner.store.fixes({ status: 'proposed' }).length, 0);
  // Undo: the old one back.
  c.learner.undoFix(f.id);
  assert.match(c.skills.detail('companion', 'run-the-tests')!.body, /1\. Run `npm test`\./);
  assert.equal(c.learner.fixView(f.id)!.status, 'undone');
  assert.throws(() => c.learner.undoFix(f.id), /undone already/);
  // One change per skill per day.
  await fixRun(c, conv.id, 2);
  assert.equal(notices(c).length, 1);
  assert.match(c.skills.detail('companion', 'run-the-tests')!.body, /1\. Run `npm test`\./);
});

test('outside coding it stays a proposal; 3 undone → no changes for 30 days', async (t) => {
  const c = setup(t);
  c.skills.save('companion', SKILL, { create: true });
  const chat = c.app.store.createConversation();
  await fixRun(c, chat.id);
  assert.equal(lastFix(c).status, 'proposed');
  assert.match(c.skills.detail('companion', 'run-the-tests')!.body, /Run `npm test`/, 'not changed before Apply');
  c.learner.decideFix(lastFix(c).id, 'dismiss');
  const conv = c.app.store.createConversation({ mode: 'coding' });
  for (const d of [2, 3]) {
    c.clock.now = day(d);
    await fixRun(c, conv.id, d);
    c.learner.undoFix(lastFix(c).id);
  }
  c.clock.now = day(4);
  const before = notices(c).length;
  await fixRun(c, conv.id, 4);
  assert.equal(notices(c).length, before, 'one dismissed + two undone: quiet');
  assert.match(c.skills.detail('companion', 'run-the-tests')!.body, /Run `npm test`/);
  c.clock.now = day(40);
  await fixRun(c, conv.id, 5);
  assert.equal(lastFix(c).status, 'applied');
});

test('a Store skill is copied, never edited in place; Undo trashes the copy and switches the original back on', async (t) => {
  const c = setup(t);
  c.skills.save('companion', SKILL, { create: true, source: 'imported', origin: 'store:run-the-tests' });
  const sha = c.skills.get('companion', 'run-the-tests')!.sha;
  const conv = c.app.store.createConversation({ mode: 'coding' });
  await fixRun(c, conv.id);
  const orig = c.skills.detail('companion', 'run-the-tests')!;
  assert.equal(orig.sha, sha, 'the Store skill is left as it was');
  assert.equal(orig.versions.length, 0);
  assert.equal(orig.enabled, false, 'switched off while the copy stands in');
  const copy = c.skills.detail('companion', 'run-the-tests-2')!;
  assert.match(copy.body, /Run `npm run test:unit`/);
  assert.equal(copy.name, 'run-the-tests-2');
  assert.notEqual(copy.status, 'broken');
  const f = lastFix(c);
  assert.deepEqual(f.evidence.now, { scope: 'companion', name: 'run-the-tests-2', version: null, copiedFrom: { scope: 'companion', name: 'run-the-tests' }, switchedOff: { scope: 'companion', name: 'run-the-tests' } } satisfies FixNow);
  c.learner.undoFix(f.id);
  assert.equal(c.skills.get('companion', 'run-the-tests-2'), undefined, 'the copy is in the trash');
  assert.equal(c.skills.get('companion', 'run-the-tests')!.enabled, true);
  assert.equal(c.skills.get('companion', 'run-the-tests')!.sha, sha);
});

test('a shared Store skill: her copy under the same name stands in for it; the shared one is untouched', async (t) => {
  const c = setup(t);
  c.skills.save('shared', SKILL, { create: true, source: 'imported', origin: 'store:run-the-tests' });
  const sha = c.skills.get('shared', 'run-the-tests')!.sha;
  const conv = c.app.store.createConversation({ mode: 'coding' });
  await fixRun(c, conv.id);
  assert.equal(c.skills.get('shared', 'run-the-tests')!.sha, sha);
  assert.equal(c.skills.get('shared', 'run-the-tests')!.enabled, true);
  assert.match(c.skills.detail('companion', 'run-the-tests')!.body, /Run `npm run test:unit`/);
  assert.equal(c.skills.resolve('run-the-tests')?.scope, 'companion', 'her copy is the one she uses');
  c.learner.undoFix(lastFix(c).id);
  assert.equal(c.skills.get('companion', 'run-the-tests'), undefined);
  assert.equal(c.skills.resolve('run-the-tests')?.scope, 'shared');
});

test('API: Undo over the route, once', async (t) => {
  const c = setup(t);
  c.skills.save('companion', SKILL, { create: true });
  await fixRun(c, c.app.store.createConversation({ mode: 'coding' }).id);
  const id = lastFix(c).id;
  const auth = new OwnerAuth(c.dir, () => c.clock.now);
  const token = auth.newToken!;
  const server = createSaraServer({ app: c.app, auth, webDir: join(ROOT, 'web') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const post = async (body: unknown) => {
    const r = await fetch(`${base}/skills/learning/fixes/${id}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, json: (await r.json()) as Record<string, unknown> };
  };
  const out = await post({ action: 'undo' });
  assert.equal(out.status, 200);
  assert.equal(out.json.status, 'undone');
  assert.match(c.skills.detail('companion', 'run-the-tests')!.body, /Run `npm test`/);
  assert.equal((await post({ action: 'undo' })).status, 400);
  assert.equal((await post({ action: 'apply' })).status, 400, 'answered already');
});
