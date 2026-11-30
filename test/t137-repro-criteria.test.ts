// T137: reproduce a bug first (when the project has tests), and acceptance criteria up front on the
// task list; the done gate checks both and says so quietly. No new refusals, no extra model call.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { mergePrecise, preciseSettings } from '../src/diagnostics.ts';
import { DoneGate, TEST_RUN, turnReproNote } from '../src/done-gate.ts';
import type { ChatMessage, ChatRequest, Provider, ProviderConfig, StreamEvent } from '../src/providers/types.ts';
import type { Receipt } from '../src/receipts.ts';
import { isBugFix, migrateReproCriteria, reproOf } from '../src/repro-criteria.ts';
import { SettingsStore } from '../src/settings.ts';
import { resetEditGuard } from '../src/tools/edit-guard.ts';
import { workspaceDir } from '../src/tools/workspace.ts';
import { forgetWorkPlan, planCardOf, primeWorkPlan, workCriteriaOf, workPlanTool } from '../src/work-plan.ts';
import { call, makeApp, tempDir, text, type TestApp } from './helpers.ts';

const R = (name: string, args: Record<string, unknown>, output = 'ok', status: Receipt['status'] = 'ok'): Receipt => ({ name, args, output, status });
const writeTest = R('write_file', { path: 'sum.test.js' });
const edit = R('edit_file', { path: 'sum.js' });
const fail = (command = 'npm test') => R('shell', { command }, '[exit code 1, 0.4s]\n1 failing');
const pass = (command = 'npm test') => R('shell', { command }, '[exit code 0, 0.4s]\n3 passing');
const base = { reply: 'Fixed.', ownerText: 'Fix the sum bug', ownerName: 'Alex', canStep: true, goalOrLoop: false, hasShell: true, testCommand: 'npm test' };

test('T137: a bug-fix request is read broadly; a feature request is not', () => {
  for (const s of ['Fix the sum bug', 'the login page is broken', 'it crashes when the list is empty', "export doesn't work", 'npm test fails on CI']) assert.ok(isBugFix(s), s);
  for (const s of ['Add a dark mode toggle', 'Write a README for the project', 'Rename the config file']) assert.equal(isBugFix(s), false, s);
});

test('T137: the reproduction is a test run that failed before the last change; it passes when the same command (or the whole suite) passes after', () => {
  assert.deepEqual(reproOf([writeTest, fail(), edit, pass()], TEST_RUN, 'npm test'), { command: 'npm test', passes: true, laterPass: true });
  // A narrow repro, run again narrowly, or covered by the whole suite.
  const narrow = 'node --test sum.test.js';
  assert.equal(reproOf([fail(narrow), edit, pass(narrow)], TEST_RUN, 'npm test')?.passes, true);
  assert.equal(reproOf([fail(narrow), edit, pass('npm test')], TEST_RUN, 'npm test')?.passes, true);
  // Only some other run passed: not shown passing.
  assert.deepEqual(reproOf([fail('npm test'), edit, pass('node --test other.test.js')], TEST_RUN, 'npm test'), { command: 'npm test', passes: false, laterPass: true });
  // No failing run before the fix (no repro), or no change at all: nothing.
  assert.equal(reproOf([edit, pass()], TEST_RUN, 'npm test'), undefined);
  assert.equal(reproOf([fail()], TEST_RUN, 'npm test'), undefined);
  // A declined run is not a reproduction.
  assert.equal(reproOf([R('shell', { command: 'npm test' }, 'declined', 'denied'), edit, pass()], TEST_RUN), undefined);
});

test('T137: the done gate asks once to run the reproduction again, and closes with one quiet line when it passes', () => {
  const g = new DoneGate();
  const o = { ...base, bugFix: true, receipts: [fail(), edit, pass('node --test other.test.js')] };
  assert.match(g.note(o)!, /before the fix, npm test failed and showed the bug\. Run it again now/);
  assert.equal(g.note(o), undefined, 'once a turn');
  // Not a bug-fix turn (or reproduce-first off): never.
  assert.equal(new DoneGate().note({ ...o, bugFix: false }), undefined);
  // Her reply says it still fails: an honest stop, no nudge.
  assert.equal(new DoneGate().note({ ...o, reply: 'The fix is not working yet: npm test still fails.' }), undefined);
  // The closing line.
  const done = { receipts: [writeTest, fail(), edit, pass()], testCommand: 'npm test', bugFix: true };
  const g2 = new DoneGate();
  assert.equal(g2.note({ ...base, ...done }), undefined, 'nothing more to ask');
  const n = g2.closing(done)!;
  assert.equal(n.type, 'notice');
  assert.equal(n.key, 'Reproduced the bug first: {command} failed before the fix and passes now.');
  assert.equal(n.text, 'Reproduced the bug first: npm test failed before the fix and passes now.');
  assert.equal(g2.closing(done), undefined, 'once a turn');
  // No repro made (or no runner): no line, nothing alarming.
  assert.equal(new DoneGate().closing({ receipts: [edit, pass()], testCommand: 'npm test', bugFix: true }), undefined);
  assert.equal(new DoneGate().closing({ ...done, bugFix: false }), undefined);
});

test('T137: the reproduce-first note only for a bug fix in a project with a test command', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  assert.equal(turnReproNote('Fix the sum bug', dir, 'Alex'), undefined, 'no test runner: no note');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'p', scripts: { test: 'node --test' } }));
  assert.match(turnReproNote('Fix the sum bug', dir, 'Alex')!, /project has tests \(npm test\)\. If you can, reproduce it first: write or run a test that shows the bug and see it fail.*If no test can show it, fix it as usual/s);
  assert.equal(turnReproNote('Add a total function', dir, 'Alex'), undefined);
  assert.equal(turnReproNote("Fix the sum bug, don't run the tests", dir, 'Alex'), undefined);
});

test('T137: work_plan keeps acceptance criteria with the list; "met" marks one; the card and a restart keep them', async (t) => {
  const ctx = { conversationId: 'wp-137', workspaceDir: '.', signal: new AbortController().signal, sandbox: { mode: 'none', network: true, detail: '' } } as never;
  forgetWorkPlan('wp-137');
  const out = await workPlanTool.run({ action: 'set', steps: ['Write total()', 'Test it'], criteria: ['total([1, 2]) returns 3', 'npm test passes'] }, ctx);
  assert.equal(out, 'Task list (0 of 2 done):\n1. [ ] Write total()\n2. [ ] Test it\nDone when (0 of 2 checked):\nC1. [ ] total([1, 2]) returns 3\nC2. [ ] npm test passes');
  const o2 = await workPlanTool.run({ action: 'met', criterion: 2 }, ctx);
  assert.deepEqual(planCardOf(o2), { kind: 'plan', items: [{ text: 'Write total()', state: 'todo' }, { text: 'Test it', state: 'todo' }], criteria: [{ text: 'total([1, 2]) returns 3', state: 'todo' }, { text: 'npm test passes', state: 'done' }] });
  await assert.rejects(workPlanTool.run({ action: 'met', criterion: 5 }, ctx), /from 1 to 2/);
  await workPlanTool.run({ action: 'add', criteria: ['the README says how'] }, ctx);
  assert.equal(workCriteriaOf('wp-137').length, 3);
  // A list with no criteria is exactly as before (no criteria on the card).
  const plain = await workPlanTool.run({ action: 'set', steps: ['One'] }, ctx);
  assert.deepEqual(planCardOf(plain), { kind: 'plan', items: [{ text: 'One', state: 'todo' }] });
  assert.deepEqual(workCriteriaOf('wp-137'), [], 'a new list replaces the old criteria');
  await assert.rejects(workPlanTool.run({ action: 'met', criterion: 1 }, ctx), /no acceptance criteria/);
  // After a restart, from the chat's last call's card.
  forgetWorkPlan('c-restart');
  const card = planCardOf(o2)!;
  const store = { messages: () => [{ role: 'tool', content: o2, meta: { name: 'work_plan', status: 'ok', card } }] } as never;
  primeWorkPlan(store, 'c-restart');
  assert.deepEqual(workCriteriaOf('c-restart').map((c) => c.state), ['todo', 'done']);
  t.after(() => forgetWorkPlan('c-restart'));
});

test('T137: the done gate asks once to check open acceptance criteria after a change; not without a change, not when all are met', () => {
  const crit = [
    { text: 'total([1, 2]) returns 3', state: 'todo' as const },
    { text: 'npm test passes', state: 'done' as const },
  ];
  const o = { ...base, ownerText: 'Add a total function', reply: 'Done.', receipts: [edit, pass()], criteria: crit };
  const g = new DoneGate();
  const n = g.note(o)!;
  assert.match(n, /acceptance criteria you have not checked yet: C1 "total\(\[1, 2\]\) returns 3"\. Check each one now/);
  assert.doesNotMatch(n, /C2/);
  assert.equal(g.note(o), undefined, 'once a turn');
  assert.equal(new DoneGate().note({ ...o, receipts: [R('read_file', { path: 'a.js' })] }), undefined, 'nothing changed: no ask');
  assert.equal(new DoneGate().note({ ...o, criteria: crit.map((c) => ({ ...c, state: 'done' as const })) }), undefined);
  assert.equal(new DoneGate().note({ ...o, reply: 'C1 is not done yet: total() still fails on empty lists.' }), undefined, 'she says so');
  assert.equal(new DoneGate().note({ ...o, goalOrLoop: true }), undefined);
  // Works without a shell too (reading can check a criterion).
  assert.ok(new DoneGate().note({ ...o, hasShell: false }));
});

test('T137 settings: a first start writes both on; an existing install gets nothing written and reads them as off', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const fresh = join(dir, 'fresh');
  mkdirSync(fresh);
  const s1 = new SettingsStore(fresh);
  assert.equal(migrateReproCriteria(s1, false), true);
  const c1 = preciseSettings({ settings: s1 } as never).checks;
  assert.deepEqual([c1.reproFirst, c1.criteria], [true, true]);
  assert.equal(migrateReproCriteria(s1, false), false, 'written once');

  // Existing installs, three starting points: nothing written, byte for byte; missing reads as off.
  const starts = [{ providers: [] }, { providers: [], precise: { checks: { nudges: 3, strongReview: false } } }, { providers: [], precise: { checks: { doneGate: true, review: true }, refs: { urls: false } } }];
  for (const [i, start] of starts.entries()) {
    const d = join(dir, `old${i}`);
    mkdirSync(d);
    const file = join(d, 'settings.json');
    writeFileSync(file, JSON.stringify(start, null, 2) + '\n');
    const before = readFileSync(file);
    const s = new SettingsStore(d);
    assert.equal(migrateReproCriteria(s, true), false);
    assert.ok(readFileSync(file).equals(before), `settings file unchanged (${i})`);
    const c = preciseSettings({ settings: s } as never).checks;
    assert.deepEqual([c.reproFirst, c.criteria], [false, false], 'missing reads as off');
    assert.equal(c.strongReview, (start as { precise?: { checks?: { strongReview?: boolean } } }).precise?.checks?.strongReview ?? true, 'other choices as they were');
  }
  // A first start whose folder already has precise choices: they stay, the two are added.
  const pre = join(dir, 'pre');
  mkdirSync(pre);
  const s2 = new SettingsStore(pre);
  s2.update({ precise: { checks: { nudges: 1 }, refs: { urls: false } } } as never);
  migrateReproCriteria(s2, false);
  assert.deepEqual(s2.get().precise, { checks: { nudges: 1, reproFirst: true, criteria: true }, refs: { urls: false } });
  // A choice already saved is never overwritten, even on a first start.
  const s3dir = join(dir, 'chosen');
  mkdirSync(s3dir);
  const s3 = new SettingsStore(s3dir);
  s3.update({ precise: { checks: { criteria: false } } } as never);
  assert.equal(migrateReproCriteria(s3, false), false);
  assert.deepEqual(s3.get().precise, { checks: { criteria: false } });
});

test('T137 settings: an existing user turns them on in Check her edits; other choices stay; a later save keeps them', (t) => {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-11-30T12:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const saved = { on: true, nudges: 1, doneGate: true, review: true, strongReview: false, claims: 'all' };
  app.settings.update({ precise: { checks: saved } } as never);
  assert.deepEqual((app.settings.get() as { precise: { checks: unknown } }).precise.checks, saved, 'reading writes nothing');
  const m = mergePrecise(app, { checks: { reproFirst: true, criteria: true } });
  assert.deepEqual([m.checks.reproFirst, m.checks.criteria, m.checks.review, m.checks.nudges, m.checks.strongReview, m.checks.claims], [true, true, true, 1, false, 'all']);
  assert.equal(mergePrecise(app, { checks: { nudges: 2 } }).checks.criteria, true);
  assert.equal(mergePrecise(app, { checks: { criteria: false } }).checks.reproFirst, true, 'one off, the other stays');
  assert.equal(preciseSettings(app).checks.criteria, false);
});

// ------------------------------------------------------------------ whole turns, scripted model

function codingApp(t: { after: (fn: () => void) => void }, files: Record<string, string>, precise?: Record<string, unknown>) {
  resetEditGuard();
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-11-30T12:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-01T00:00:00Z', toolPermissions: { shell: 'auto' }, precise: { checks: { reproFirst: true, criteria: true, ...precise } } } as never);
  if (!app.tools.get('work_plan')) app.tools.add(workPlanTool);
  const conv = app.store.createConversation({ title: 'x', mode: 'coding', workspace: 'proj' });
  const w = workspaceDir(dir, 'proj');
  mkdirSync(w, { recursive: true });
  for (const [f, body] of Object.entries(files)) writeFileSync(join(w, f), body);
  forgetWorkPlan(conv.id);
  return { app, conv };
}

function scripted(app: TestApp, steps: StreamEvent[][]) {
  const seen: ChatMessage[][] = [];
  let n = 0;
  app.providerFactory = (config: ProviderConfig): Provider => ({
    config,
    listModels: async () => ['m'],
    async *stream(req: ChatRequest) {
      seen.push(req.messages);
      yield* steps[Math.min(n++, steps.length - 1)]!;
    },
  });
  return { seen, count: () => n };
}

const PKG = JSON.stringify({ name: 'proj', type: 'module', scripts: { test: 'node --test' } });
const BUGGY = 'export const sum = (a, b) => a - b;\n';
const SUM_TEST = "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { sum } from './sum.js';\ntest('sum', () => assert.equal(sum(1, 2), 3));\n";
const appNotes = (msgs: ChatMessage[]) => msgs.filter((m) => typeof m.content === 'string' && m.content.startsWith('[Note from the app')).map((m) => String(m.content));

test('T137 turn: a bug fix is reproduced with a failing test, fixed, and the turn closes with "Reproduced the bug first"', async (t) => {
  const { app, conv } = codingApp(t, { 'package.json': PKG, 'sum.js': BUGGY });
  const { seen, count } = scripted(app, [
    [call('c1', 'write_file', { path: 'sum.test.js', content: SUM_TEST })],
    [call('c2', 'shell', { command: 'npm test' })],
    [call('c3', 'edit_file', { path: 'sum.js', old_string: 'a - b', new_string: 'a + b' })],
    [call('c4', 'shell', { command: 'npm test' })],
    text('Fixed: the new sum test failed before the change and passes now (1 of 1).'),
  ]);
  const evs: ChatEvent[] = [];
  for await (const ev of runTurn(app, conv.id, 'Fix the sum bug: 1 + 2 gives -1')) evs.push(ev);
  assert.equal(count(), 5, 'no extra step and no extra model call');
  assert.ok(appNotes(seen[0]!).some((n) => /reproduce it first/.test(n)), 'the note is on the first step');
  assert.ok(appNotes(seen[3]!).some((n) => /reproduce it first/.test(n)), 'and on later steps');
  const shells = evs.filter((e) => e.type === 'tool_result' && (e as { name?: string }).name === 'shell') as unknown as { output?: string }[];
  assert.equal(shells.length, 2);
  const notice = evs.find((e) => e.type === 'notice' && (e as { key?: string }).key?.startsWith('Reproduced the bug first'));
  assert.ok(notice, 'the quiet line');
  assert.match((notice as { text: string }).text, /npm test failed before the fix and passes now/);
  assert.ok(!evs.some((e) => e.type === 'error'));
});

test('T137 turn: no test runner, or not a bug fix: no note, no line, the turn is as before', async (t) => {
  const { app, conv } = codingApp(t, { 'sum.js': BUGGY });
  const { seen } = scripted(app, [[call('c1', 'edit_file', { path: 'sum.js', old_string: 'a - b', new_string: 'a + b' })], text('Fixed the sign in sum().')]);
  const evs: ChatEvent[] = [];
  for await (const ev of runTurn(app, conv.id, 'Fix the sum bug')) evs.push(ev);
  assert.equal(seen.length, 2);
  assert.ok(!seen.some((m) => appNotes(m).length), 'no note from the app at all');
  assert.ok(!evs.some((e) => e.type === 'notice' && /Reproduced/.test((e as { text: string }).text)));

  const b = codingApp(t, { 'package.json': PKG, 'sum.js': BUGGY, 'sum.test.js': SUM_TEST });
  const s2 = scripted(b.app, [text('Here is how sum() works.')]);
  for await (const _ of runTurn(b.app, b.conv.id, 'Explain the sum module')) void _;
  assert.ok(!appNotes(s2.seen[0]!).some((n) => /reproduce/.test(n)));
});

test('T137 turn: reproduce-first switched off: no note', async (t) => {
  const { app, conv } = codingApp(t, { 'package.json': PKG, 'sum.js': BUGGY, 'sum.test.js': SUM_TEST }, { reproFirst: false });
  const { seen } = scripted(app, [text('Looking at it.')]);
  for await (const _ of runTurn(app, conv.id, 'Fix the sum bug')) void _;
  assert.ok(!appNotes(seen[0]!).some((n) => /reproduce/.test(n)));
});

test('T137 turn: criteria set up front are checked before "done"; she marks them met and the turn ends', async (t) => {
  const TOTAL_TEST = "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { total } from './total.js';\ntest('total', () => assert.equal(total([1, 2]), 3));\n";
  const { app, conv } = codingApp(t, { 'package.json': PKG, 'total.test.js': TOTAL_TEST });
  const { seen, count } = scripted(app, [
    [call('p1', 'work_plan', { action: 'set', steps: ['Write total()', 'Run the tests'], criteria: ['total([1, 2]) returns 3', 'npm test passes'] })],
    [call('w1', 'write_file', { path: 'total.js', content: 'export const total = (xs) => xs.reduce((a, b) => a + b, 0);\n' })],
    [call('s1', 'shell', { command: 'npm test' })],
    text('Done: total() is in.'),
    [call('m1', 'work_plan', { action: 'met', criterion: 1 }), call('m2', 'work_plan', { action: 'met', criterion: 2 })],
    text('Both criteria are met: total([1, 2]) is 3 and npm test passes (1 of 1).'),
  ]);
  const evs: ChatEvent[] = [];
  for await (const ev of runTurn(app, conv.id, 'Add a total function')) evs.push(ev);
  assert.equal(count(), 6);
  const asked = seen.flatMap(appNotes).filter((n) => /acceptance criteria you have not checked yet/.test(n));
  assert.equal(new Set(asked).size, 1, 'asked once');
  assert.match(asked[0]!, /C1 "total\(\[1, 2\]\) returns 3"; C2 "npm test passes"/);
  assert.deepEqual(workCriteriaOf(conv.id).map((c) => c.state), ['done', 'done']);
  const cards = evs.filter((e) => e.type === 'tool_result' && (e as { card?: { kind?: string } }).card?.kind === 'plan').map((e) => (e as unknown as { card: { criteria?: { state: string }[] } }).card);
  assert.deepEqual(cards.at(-1)!.criteria!.map((c) => c.state), ['done', 'done'], 'the quiet checklist on the turn');
});

test('T137 turn: criteria check switched off: "done" ends the turn as before', async (t) => {
  const TOTAL_TEST = "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { total } from './total.js';\ntest('total', () => assert.equal(total([1, 2]), 3));\n";
  const { app, conv } = codingApp(t, { 'package.json': PKG, 'total.test.js': TOTAL_TEST }, { criteria: false });
  const { count } = scripted(app, [
    [call('p1', 'work_plan', { action: 'set', steps: ['Write total()'], criteria: ['npm test passes'] })],
    [call('w1', 'write_file', { path: 'total.js', content: 'export const total = (xs) => xs.reduce((a, b) => a + b, 0);\n' })],
    [call('s1', 'shell', { command: 'npm test' })],
    text('Done: total() is in, 1 of 1 tests pass.'),
  ]);
  for await (const _ of runTurn(app, conv.id, 'Add a total function')) void _;
  assert.equal(count(), 4);
});
