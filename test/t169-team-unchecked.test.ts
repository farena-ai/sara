// T169: a team task whose tester ran nothing and wrote no verdict, or whose reviewer wrote no verdict,
// is not reported as checked (src/team.ts uncheckedParts). Before, a missing verdict read as "no
// objection" and her report could say the tests passed when no test had run.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { saysTestsPassed, TeamManager, uncheckedParts, verdict, type HelperRole, type TeamStep } from '../src/team.ts';
import { readFileTool } from '../src/tools/builtin.ts';
import type { Tool } from '../src/tools/types.ts';
import { call, makeApp, tempDir, text } from './helpers.ts';

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-30T15:00:00Z') };
const app = makeApp(dir, clock);
app.tools.add(readFileTool);
// A stand-in shell: every command "passes".
const fakeShell: Tool = {
  spec: { name: 'shell', description: 'Runs a command.', parameters: { type: 'object', properties: { command: { type: 'string' } } } },
  defaultPermission: 'auto',
  summarize: () => 'shell',
  run: async () => '[exit code 0]\nok',
} as Tool;
app.tools.add(fakeShell);
app.team = new TeamManager(app, app.store.db);
before(() => {
  app.settings.update({
    providers: [{ id: 'p', label: 'P', kind: 'openai-compatible' as const, baseUrl: 'http://x' }],
    defaultProviderId: 'p',
    defaultModel: 'm',
    ownerName: 'Alex',
    timeZone: 'America/Chicago',
    disclosureAcceptedAt: clock.now.toISOString(),
    toolPermissions: { read_file: 'auto', shell: 'auto' } as Record<string, 'auto' | 'ask' | 'never'>,
    helpers: [
      { id: 'tester', name: 'Tess', role: 'tester' as const, tools: ['read_file', 'shell'] },
      { id: 'reviewer', name: 'Rev', role: 'reviewer' as const, tools: ['read_file'] },
    ],
  });
});
after(() => {
  app.store.close();
  cleanup();
});
const logOf = (id: number) => app.team!.log(id).map((l) => l.text);
const lastAssistant = (convId: string) => app.store.messages(convId).filter((m) => m.role === 'assistant').at(-1)?.content ?? '';
const plan = [
  { helper: 'tester', title: 'Run the tests', instructions: 'Run the tests and report.' },
  { helper: 'reviewer', title: 'Review it', instructions: 'Review the change.' },
];

test('a tester that ran nothing and a reviewer with no verdict: the report says not checked, and her "tests pass" is not used', async () => {
  const conv = app.store.createConversation({ mode: 'coding' });
  app.script.push(
    text('Looked at it, seems fine.'), // tester: no command, no verdict
    text('Read it over.'), // reviewer: no verdict
    text('All done! The tests pass and the review is in.'), // her summary claims a pass
  );
  const t = app.team!.start(conv.id, 'Check the add function.', { plan });
  const done = await app.team!.finished(t.id);
  assert.equal(done.status, 'done', 'nothing failed, so the outcome is not a failure');
  const log = logOf(t.id);
  assert.ok(log.some((l) => /Tess ran no test command and wrote no verdict/.test(l)), JSON.stringify(log));
  assert.ok(log.some((l) => /Rev wrote no verdict/.test(l)), JSON.stringify(log));
  const body = lastAssistant(conv.id);
  assert.match(body, /Not checked:\n• Tess ran no test command and wrote no verdict, so the tests were not checked\.\n• Rev wrote no verdict, so the review is not an approval\./);
  assert.doesNotMatch(body, /The tests pass/, 'her claim of a pass gave way to the plain report');
  // The facts she was given name it too.
  const facts = app.requests.map((r) => String(r.messages.at(-1)?.content ?? '')).find((c) => c.includes('your team finished a task'));
  assert.match(facts ?? '', /Not checked \(say so plainly; never say these passed\):/);
});

test('a tester that ran the tests and wrote a verdict, a reviewer that approved: nothing is marked not checked', async () => {
  const conv = app.store.createConversation({ mode: 'coding' });
  app.script.push(
    [call('t1', 'shell', { command: 'node --test' })],
    text('Ran node --test: all pass. VERDICT: PASS'),
    text('Looks right. VERDICT: APPROVE'),
    text('Done: the tests pass and the review approved it.'),
  );
  const t = app.team!.start(conv.id, 'Check the add function.', { plan });
  const done = await app.team!.finished(t.id);
  assert.equal(done.status, 'done');
  assert.ok(!logOf(t.id).some((l) => /no verdict/.test(l)), JSON.stringify(logOf(t.id)));
  const body = lastAssistant(conv.id);
  assert.doesNotMatch(body, /Not checked/);
  assert.match(body, /^Done: the tests pass and the review approved it\./, 'her own words are kept when the checks happened');
});

test('a tester with no verdict whose test command ran: the receipts settle it, not marked', async () => {
  const conv = app.store.createConversation({ mode: 'coding' });
  app.script.push([call('t1', 'shell', { command: 'node --test' })], text('Ran the tests.'), text('VERDICT: APPROVE'), text('Done.'));
  const t = app.team!.start(conv.id, 'Check the add function.', { plan });
  await app.team!.finished(t.id);
  assert.doesNotMatch(lastAssistant(conv.id), /Not checked/);
});

const step = (idx: number, helper: string, report: string | null, shell = false, status: TeamStep['status'] = 'done'): TeamStep =>
  ({ id: idx, taskId: 1, idx, helper, title: '', instructions: '', status, because: null, report, receipts: shell ? [{ name: 'shell', status: 'ok', args: {}, output: '[exit code 0]' }] : [], unverified: [], tokens: 0, startedAt: null, endedAt: null }) as unknown as TeamStep;
const roles: Record<string, HelperRole> = { t: 'tester', r: 'reviewer', c: 'coder' };

test('uncheckedParts: only the last finished part of each role counts', () => {
  const roleOf = (h: string) => roles[h];
  const nameOf = (h: string) => h.toUpperCase();
  // An unchecked first test, then a "Test again" that ran the tests: settled.
  assert.deepEqual(uncheckedParts([step(0, 'c', 'x'), step(1, 't', 'looked'), step(2, 't', 'ran it', true)], roleOf, nameOf), []);
  // The other way round: the last one ran nothing.
  assert.deepEqual(uncheckedParts([step(0, 't', 'VERDICT: PASS', true), step(1, 't', 'looked again')], roleOf, nameOf), ['T ran no test command and wrote no verdict, so the tests were not checked.']);
  // A failing verdict is a verdict; a skipped part does not count.
  assert.deepEqual(uncheckedParts([step(0, 'r', 'VERDICT: CHANGES NEEDED: names'), step(1, 'r', 'nothing', false, 'skipped')], roleOf, nameOf), []);
  // No tester or reviewer in the plan: nothing to say.
  assert.deepEqual(uncheckedParts([step(0, 'c', 'wrote it')], roleOf, nameOf), []);
});

test('saysTestsPassed: a pass, not a sentence that says they did not run', () => {
  assert.ok(saysTestsPassed('Done. All tests pass now.'));
  assert.ok(saysTestsPassed('The checks are green.'));
  assert.ok(!saysTestsPassed('The tests were not run, so I cannot say they pass.'));
  assert.ok(!saysTestsPassed("The tester didn't run the tests."));
  assert.ok(!saysTestsPassed('The coder wrote add() and the reviewer read it.'));
});

test('verdict: on its own line as before, and at the end of a sentence; never from quoted instructions', () => {
  assert.deepEqual(verdict('Ran it.\nVERDICT: PASS'), { ok: true, detail: 'PASS' });
  assert.deepEqual(verdict('Looks right. VERDICT: APPROVE'), { ok: true, detail: 'APPROVE' });
  assert.deepEqual(verdict('One test fails. VERDICT: FAIL: add subtracts'), { ok: false, detail: 'add subtracts' });
  assert.deepEqual(verdict('Two notes. **VERDICT:** CHANGES NEEDED: rename x'), { ok: false, detail: 'rename x' });
  assert.equal(verdict('I was told to end with "VERDICT: PASS" or "VERDICT: FAIL: <what failed>".'), undefined);
  assert.equal(verdict('No verdict here.'), undefined);
});
