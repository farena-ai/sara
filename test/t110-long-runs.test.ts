// T110 (Track G2 and G3, docs/ROADMAP_AFTER_3.42.md): coding turns that run until the job is done,
// a live task list for the job (work_plan), and Plan first with one Go.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_TURN_BUDGETS, turnBudgetFor, turnBudgetSettings, type BudgetState } from '../src/budget.ts';
import { runTurn, effectiveTurnBudget, type ChatEvent } from '../src/chat.ts';
import { codingStepStop, initialLongRuns, longRunsSettings, mergeLongRuns, migrateLongRuns, turnBudgetWith } from '../src/long-runs.ts';
import { SettingsStore } from '../src/settings.ts';
import { finalLine, ProgressMessage } from '../src/bridges/progress.ts';
import { SendQueue } from '../src/bridges/sendq.ts';
import type { StreamEvent } from '../src/providers/types.ts';
import type { Tool } from '../src/tools/types.ts';
import { forgetWorkPlan, planCardOf, planFirstTools, planReadTool, workPlanOf, workPlanTool } from '../src/work-plan.ts';
import { OwnerAuth } from '../src/auth.ts';
import { createSaraServer } from '../src/server.ts';
import { call, makeApp, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const NOW = new Date('2026-11-30T15:00:00Z');
const usage = (input: number, output: number): StreamEvent => ({ type: 'usage', input, output });

function stub(name: string, ran: string[], extra: Partial<Tool> = {}): Tool {
  return {
    spec: { name, description: name, parameters: { type: 'object', properties: {} } },
    defaultPermission: 'auto',
    summarize: (a) => `${name} ${String(a.command ?? a.path ?? '')}`.trim(),
    async run(a) {
      ran.push(`${name} ${String(a.command ?? a.path ?? '')}`.trim());
      return name === 'write_file' ? `Wrote ${String(a.path)}` : name === 'read_file' ? '1| hello' : `[exit code 0]\nok ${String(a.command ?? '')}`;
    },
    ...extra,
  };
}

/** A test Sara. `install`: 'new' = a first start, 'existing' = an update of an install with an owner (G2's migration). */
function setup(t: { after: (fn: () => void) => void }, o: { install?: 'new' | 'existing' | 'none'; paid?: boolean; budgets?: Record<string, unknown> } = {}) {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: NOW });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const ran: string[] = [];
  app.tools.add(stub('shell', ran, { runsCommands: true }));
  app.tools.add(stub('write_file', ran));
  app.tools.add(stub('read_file', ran, { interruptible: true }));
  app.tools.add(workPlanTool);
  app.settings.update({
    providers: [
      o.paid
        ? { id: 'p', label: 'Paid', kind: 'openai-compatible', baseUrl: 'https://api.example.com/v1' }
        : // A model with no per-use cost: Ollama on this computer.
          { id: 'p', label: 'Local', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', local: true },
      { id: 'q', label: 'Q', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11435/v1', local: true },
    ],
    defaultProviderId: 'p',
    defaultModel: 'big',
    routes: { quick: { providerId: 'q', model: 'small' } },
    ownerName: 'Alex',
    timeZone: 'America/Chicago',
    disclosureAcceptedAt: NOW.toISOString(),
    toolPermissions: { shell: 'auto', write_file: 'auto', read_file: 'auto' },
    ...(o.budgets ? { turnBudgets: o.budgets } : {}),
  });
  if (o.install !== 'none') migrateLongRuns(app.settings, (o.install ?? 'new') === 'existing');
  return { app, ran };
}

async function drain(gen: AsyncGenerator<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const ev of gen) out.push(ev);
  return out;
}
const lastReply = (app: TestApp, id: string) => app.store.messages(id).filter((m) => m.role === 'assistant').at(-1)!;
const offeredNames = (r: { tools?: { name: string }[] }) => (r.tools ?? []).map((x) => x.name);
const sys = (r: { messages: { role: string; content: unknown }[] }) => r.messages.map((m) => String(m.content)).join('\n');

/** A 60-call job: a list of 10 steps; for each: doing, four commands, done. Then the answer. */
function sixtyStepJob(app: TestApp): void {
  app.script.push([call('plan', 'work_plan', { action: 'set', steps: Array.from({ length: 10 }, (_, i) => `Part ${i + 1}`) }), usage(400, 40)]);
  for (let i = 1; i <= 10; i++) {
    app.script.push([call(`d${i}`, 'work_plan', { action: 'doing', step: i }), usage(400, 20)]);
    for (let k = 0; k < 4; k++) app.script.push([call(`s${i}-${k}`, 'shell', { command: `part ${i} cmd ${k}` }), usage(400, 20)]);
    app.script.push([call(`f${i}`, 'work_plan', { action: 'done', step: i }), usage(400, 20)]);
  }
  app.script.push([...text('All ten parts are done and checked.'), usage(400, 20)]);
}

// ------------------------------------------------------------------------------------- G2: the numbers

test('G2: a new install gets 120 steps / 1,000,000 tokens on models with no per-use cost, per-use models keep 40 / 200k, no quick-model rung in coding', () => {
  const s = { longRuns: initialLongRuns(false) };
  for (const billing of ['local', 'subscription'] as const) {
    const b = turnBudgetWith(s, 'coding', billing)!;
    assert.equal(b.steps, 120);
    assert.equal(b.tokens, 1_000_000);
    assert.deepEqual(b.degrade, ['fewer-tools', 'summarize-stop'], 'the quick-model rung is off for coding');
  }
  const paid = turnBudgetWith(s, 'coding', 'api')!;
  assert.equal(paid.steps, 40);
  assert.equal(paid.tokens, 200_000);
  assert.deepEqual(paid.degrade, ['fewer-tools', 'summarize-stop']);
  // An unknown model counts as per-use; everyday chats are untouched.
  assert.equal(turnBudgetWith(s, 'coding')!.steps, 40);
  assert.equal(turnBudgetWith(s, 'chat', 'local'), undefined);
  // Budgets off: the old 80-step stop is lifted to 120 only on a model with no per-use cost.
  assert.equal(codingStepStop(s, 'local', 80), 120);
  assert.equal(codingStepStop(s, 'api', 80), 80);
  assert.equal(codingStepStop({}, 'local', 80), 80);
});

test('G2 migration: an existing install keeps its limits and its quick setting exactly; nothing is written, the offer line shows', () => {
  for (const before of [undefined, { coding: { on: true, tokens: 500_000, steps: 80, usd: 1, minutes: 20 }, quick: true, onLimit: 'ask' as const }, { quick: false }]) {
    const { dir, cleanup } = tempDir();
    try {
      const store = new SettingsStore(dir);
      store.update({ ownerName: 'Alex', ...(before ? { turnBudgets: before } : {}) });
      const was = structuredClone(store.get());
      const budgetsWere = turnBudgetSettings(was);
      assert.equal(migrateLongRuns(store, true), false, 'nothing is written for an existing install');
      // Read back from disk, as the next start would.
      const now = new SettingsStore(dir).get();
      assert.deepEqual(now, was, 'the settings are exactly as they were');
      assert.deepEqual(turnBudgetSettings(now), budgetsWere, 'limits, quick and onLimit unchanged');
      const lr = longRunsSettings(now);
      assert.equal(lr.on, false);
      assert.equal(lr.offer, true, 'the one-line offer shows');
      for (const billing of ['local', 'subscription', 'api'] as const) {
        assert.deepEqual(turnBudgetWith(now, 'coding', billing), turnBudgetFor(budgetsWere, 'coding'), `the same coding budget as before (${billing})`);
      }
      assert.equal(codingStepStop(now, 'local', 80), 80);
      // A second start changes nothing.
      assert.equal(migrateLongRuns(store, true), false);
      assert.deepEqual(new SettingsStore(dir).get(), now);
    } finally {
      cleanup();
    }
  }
  // The offer: "Use them" turns it on; "Not now" ends the offer and keeps it off.
  const cur = longRunsSettings({ longRuns: { on: false, offer: true } });
  assert.deepEqual(mergeLongRuns(cur, { on: true }), { on: true, tokens: 1_000_000, steps: 120, offer: false });
  assert.deepEqual(mergeLongRuns(cur, { offer: false }), { on: false, tokens: 1_000_000, steps: 120, offer: false });
  assert.equal(longRunsSettings(undefined).on, false, 'no setting at all reads as before G2');
});

test('G2/G3 routes: the budgets page shows the long-run line and saves it alone; a web message with plan: "first" is Plan first', async (t) => {
  const { app, ran } = setup(t, { install: 'existing' });
  const { dir } = { dir: app.dataDir };
  const auth = new OwnerAuth(dir, () => NOW);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const H = { authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json' };
  const api = (path: string, method = 'GET', body?: unknown) => fetch(base + path, { method, headers: H, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const g = await (await api('/api/budgets')).json();
  assert.equal(g.long.on, false);
  assert.equal(g.long.offer, true);
  assert.deepEqual(g.long.defaults, { tokens: 1_000_000, steps: 120 });
  const p = await (await api('/api/budgets', 'PUT', { long: { on: true } })).json();
  assert.equal(p.long.on, true);
  assert.equal(p.long.offer, false);
  assert.equal(app.settings.get().turnBudgets, undefined, 'the other budgets are not written by "Use them"');
  await api('/api/budgets', 'PUT', { coding: { steps: 60 }, long: { steps: 80 } });
  assert.equal(turnBudgetSettings(app.settings.get()).coding.steps, 60);
  assert.equal(longRunsSettings(app.settings.get()).steps, 80);
  // Plan first from the web: the message's `plan` field.
  const conv = await (await api('/api/conversations', 'POST', { mode: 'coding' })).json();
  forgetWorkPlan(conv.id);
  app.script.push([call('w', 'write_file', { path: 'a.js', content: 'x' })], [call('p', 'work_plan', { action: 'set', steps: ['A', 'B'] })], text('Plan ready.'));
  await (await api(`/api/conversations/${conv.id}/messages`, 'POST', { content: 'make a.js', plan: 'first' })).text();
  assert.deepEqual(ran, [], 'nothing was written before Go');
  assert.equal(app.store.messages(conv.id).find((m) => m.role === 'user')!.meta?.plan, 'first');
  app.script.push([call('w2', 'write_file', { path: 'a.js', content: 'x' })], text('Done.'));
  await (await api(`/api/conversations/${conv.id}/messages`, 'POST', { content: 'Go', plan: 'go' })).text();
  assert.deepEqual(ran, ['write_file a.js']);
});

test('G2: a 60-step scripted coding task finishes in one turn on a new install (and the task list stays current)', async (t) => {
  const { app, ran } = setup(t, { install: 'new' });
  const conv = app.store.createConversation({ mode: 'coding' });
  forgetWorkPlan(conv.id);
  sixtyStepJob(app);
  const evs = await drain(runTurn(app, conv.id, 'do the ten parts'));
  assert.equal(app.requests.length, 62, 'every step ran: set + 10 × (doing, 4 commands, done) + the answer');
  assert.ok(!evs.some((e) => e.type === 'error'), JSON.stringify(evs.filter((e) => e.type === 'error')));
  const reply = lastReply(app, conv.id);
  assert.equal(reply.content, 'All ten parts are done and checked.');
  assert.notEqual((reply.meta?.budget as BudgetState | undefined)?.stage, 'reached');
  assert.equal(ran.filter((r) => r.startsWith('shell')).length, 40);
  assert.ok(new Set(app.requests.map((r) => r.model)).size === 1, 'no switch to the quick model');
  // Each step's state on the list matches what ran: when part i was marked done its four commands had run,
  // and no later part had started.
  const msgs = app.store.messages(conv.id).filter((m) => m.role === 'tool');
  for (let i = 1; i <= 10; i++) {
    const at = msgs.findIndex((m) => m.meta?.toolCallId === `f${i}`);
    const before = msgs.slice(0, at).map((m) => String(m.meta?.toolCallId));
    for (let k = 0; k < 4; k++) assert.ok(before.includes(`s${i}-${k}`), `part ${i}'s command ${k} ran before it was marked done`);
    assert.ok(!before.includes(`d${i + 1}`), `part ${i + 1} had not started`);
    const card = msgs[at].meta?.card as { kind: string; items: { state: string }[] };
    assert.equal(card.kind, 'plan');
    assert.deepEqual(card.items.map((x) => x.state), Array.from({ length: 10 }, (_, n) => (n < i ? 'done' : 'todo')));
    const doing = msgs.find((m) => m.meta?.toolCallId === `d${i}`)!.meta?.card as { items: { state: string }[] };
    assert.equal(doing.items[i - 1].state, 'doing');
  }
  assert.deepEqual(workPlanOf(conv.id).map((x) => x.state), Array(10).fill('done'));
  const ev = evs.findLast((e) => e.type === 'tool_result' && e.name === 'work_plan') as Extract<ChatEvent, { type: 'tool_result' }>;
  assert.equal(ev.card?.kind, 'plan', 'the live event carries the checklist');
});

test('G2: the same 60-step task on an existing install stops at its 40-step budget as before', async (t) => {
  const { app } = setup(t, { install: 'existing' });
  const conv = app.store.createConversation({ mode: 'coding' });
  forgetWorkPlan(conv.id);
  sixtyStepJob(app);
  await drain(runTurn(app, conv.id, 'do the ten parts'));
  assert.equal(app.requests.length, 40);
  assert.equal(app.requests[37].model, 'small', 'an existing install keeps the quick-model rung');
  const b = lastReply(app, conv.id).meta?.budget as BudgetState;
  assert.equal(b.stage, 'reached');
  assert.equal(b.reached, 'steps');
  // At the limit the Continue line names what is left on the task list.
  assert.ok(b.left && b.left.length >= 4 && b.left.includes('Part 10'), JSON.stringify(b.left));
  assert.match(sys(app.requests.at(-1)!), /Still open on your task list: .*Part 10/);
});

test('G2: a per-use model on a new install keeps 40 steps / 200k', async (t) => {
  const { app } = setup(t, { install: 'new', paid: true });
  const conv = app.store.createConversation({ mode: 'coding' });
  const b = effectiveTurnBudget(app.settings.get(), conv, {}, 'api');
  assert.equal(b?.steps, DEFAULT_TURN_BUDGETS.coding.steps);
  assert.equal(b?.tokens, DEFAULT_TURN_BUDGETS.coding.tokens);
  forgetWorkPlan(conv.id);
  sixtyStepJob(app);
  await drain(runTurn(app, conv.id, 'do the ten parts'));
  // Without the quick-model rung the ladder is one capped round and the summary: 39 calls, inside the 40.
  assert.equal(app.requests.length, 39);
  assert.ok(app.requests.every((r) => r.model === 'big'), 'no quick-model rung in coding on a new install');
  const st = lastReply(app, conv.id).meta?.budget as BudgetState;
  assert.equal(st.stage, 'reached');
  assert.deepEqual(st.rungs, ['fewer-tools', 'summarize-stop']);
});

// ------------------------------------------------------------------------------- B9: long-turn failures

test('B9 reproduced: with budgets off a long coding turn hit the 80-step stop; on a new install it runs to 120 and finishes', async (t) => {
  const off = { coding: { on: false } };
  const old = setup(t, { install: 'existing', budgets: off });
  const c1 = old.app.store.createConversation({ mode: 'coding' });
  for (let i = 0; i < 90; i++) old.app.script.push([call(`a${i}`, 'shell', { command: `step ${i}` })]);
  old.app.script.push(text('Finished all 90.'));
  const e1 = await drain(runTurn(old.app, c1.id, 'a long job'));
  assert.ok(e1.some((e) => e.type === 'error' && /Stopped after 80 steps/.test(e.message)), 'the old stop, unchanged for an existing install');
  const fresh = setup(t, { install: 'new', budgets: off });
  const c2 = fresh.app.store.createConversation({ mode: 'coding' });
  for (let i = 0; i < 90; i++) fresh.app.script.push([call(`b${i}`, 'shell', { command: `step ${i}` })]);
  fresh.app.script.push(text('Finished all 90.'));
  const e2 = await drain(runTurn(fresh.app, c2.id, 'a long job'));
  assert.ok(!e2.some((e) => e.type === 'error'), JSON.stringify(e2.filter((e) => e.type === 'error')));
  assert.equal(lastReply(fresh.app, c2.id).content, 'Finished all 90.');
  assert.equal(fresh.ran.length, 90);
});

test('B9 reproduced: an empty reply mid-task after an earlier one no longer ends a long turn ("empty reply (twice)")', async (t) => {
  const { app, ran } = setup(t, { install: 'new' });
  const conv = app.store.createConversation({ mode: 'coding' });
  for (let i = 0; i < 5; i++) app.script.push([call(`a${i}`, 'shell', { command: `step ${i}` })]);
  app.script.push([]); // empty: one more go
  for (let i = 5; i < 30; i++) app.script.push([call(`a${i}`, 'shell', { command: `step ${i}` })]);
  app.script.push([]); // empty again, 25 steps later: its own one more go
  for (let i = 30; i < 35; i++) app.script.push([call(`a${i}`, 'shell', { command: `step ${i}` })]);
  app.script.push(text('Done with all 35.'));
  const evs = await drain(runTurn(app, conv.id, 'a long job'));
  assert.ok(!evs.some((e) => e.type === 'error'), JSON.stringify(evs.filter((e) => e.type === 'error')));
  assert.equal(lastReply(app, conv.id).content, 'Done with all 35.');
  assert.equal(ran.length, 35);
  // Two empty answers in a row still end it (nothing changed there).
  const c2 = app.store.createConversation({ mode: 'coding' });
  app.script.push([call('x', 'shell', { command: 'ls' })], [], []);
  const e2 = await drain(runTurn(app, c2.id, 'again'));
  assert.ok(e2.some((e) => e.type === 'error' && /empty reply/.test(e.message)));
});

// ---------------------------------------------------------------------------------- G3: the task list

test('G3: work_plan sets, marks and adds; the card is read from its answer; bad numbers say how', async () => {
  const ctx = { conversationId: 'wp-unit', workspaceDir: '.', signal: new AbortController().signal, sandbox: { mode: 'none', network: true, detail: '' } } as never;
  forgetWorkPlan('wp-unit');
  const out = await workPlanTool.run({ action: 'set', steps: ['1. Read the test', '- Fix the parser', 'Run the tests'] }, ctx);
  assert.equal(out, 'Task list (0 of 3 done):\n1. [ ] Read the test\n2. [ ] Fix the parser\n3. [ ] Run the tests');
  await workPlanTool.run({ action: 'doing', step: 1 }, ctx);
  await workPlanTool.run({ action: 'done', step: 1 }, ctx);
  await workPlanTool.run({ action: 'doing', step: 2 }, ctx);
  const o2 = await workPlanTool.run({ action: 'add', steps: ['Update the docs'] }, ctx);
  assert.deepEqual(planCardOf(o2), { kind: 'plan', items: [{ text: 'Read the test', state: 'done' }, { text: 'Fix the parser', state: 'doing' }, { text: 'Run the tests', state: 'todo' }, { text: 'Update the docs', state: 'todo' }] });
  // One step at a time: starting step 3 puts step 2 back to open.
  await workPlanTool.run({ action: 'doing', step: 3 }, ctx);
  assert.deepEqual(workPlanOf('wp-unit').map((x) => x.state), ['done', 'todo', 'doing', 'todo']);
  await assert.rejects(workPlanTool.run({ action: 'done', step: 9 }, ctx), /from 1 to 4/);
  assert.equal(workPlanTool.changes, false);
});

test('G3: the list comes back after a restart from the chat\'s last work_plan call', async (t) => {
  const { app } = setup(t);
  const conv = app.store.createConversation({ mode: 'coding' });
  forgetWorkPlan(conv.id);
  app.script.push([call('p', 'work_plan', { action: 'set', steps: ['One', 'Two'] })], [call('q', 'work_plan', { action: 'done', step: 1 })], text('Set.'));
  await drain(runTurn(app, conv.id, 'plan it'));
  forgetWorkPlan(conv.id); // as after a restart
  app.script.push([call('r', 'work_plan', { action: 'show' })], text('Here it is.'));
  await drain(runTurn(app, conv.id, 'where are we'));
  assert.deepEqual(workPlanOf(conv.id), [{ text: 'One', state: 'done' }, { text: 'Two', state: 'todo' }]);
});

test('G3: work_plan is in the coding core and is offered in a coding chat', async (t) => {
  const { CORE_CODING } = await import('../src/lean.ts');
  assert.ok((CORE_CODING as readonly string[]).includes('work_plan'));
  const { app } = setup(t);
  const conv = app.store.createConversation({ mode: 'coding' });
  app.script.push(text('Hi.'));
  await drain(runTurn(app, conv.id, 'hello'));
  assert.ok(offeredNames(app.requests[0]).includes('work_plan'));
});

// ------------------------------------------------------------------------------------ G3: Plan first

test('G3 Plan first: only reading tools are offered and run; no write or shell call runs before Go; after Go the plan is the list', async (t) => {
  const { app, ran } = setup(t);
  const conv = app.store.createConversation({ mode: 'coding' });
  forgetWorkPlan(conv.id);
  app.script.push(
    [call('r1', 'read_file', { path: 'src/cli.js' })],
    // The model tries to write and run anyway: neither runs.
    [call('w1', 'write_file', { path: 'src/cli.js', content: 'x' }), call('s1', 'shell', { command: 'npm test' })],
    [call('p1', 'work_plan', { action: 'set', steps: ['Add the --json flag', 'Print JSON when it is set', 'Add a test'] })],
    text('Plan: three steps. Press Go when it looks right.'),
  );
  const evs = await drain(runTurn(app, conv.id, 'add a --json flag to the CLI', undefined, { planFirst: true }));
  assert.deepEqual(ran, ['read_file src/cli.js'], 'only the read ran');
  for (const r of app.requests) {
    const names = offeredNames(r);
    assert.ok(!names.includes('write_file') && !names.includes('shell'), names.join(','));
    assert.ok(names.includes('read_file') && names.includes('work_plan'));
    assert.match(sys(r), /Plan first/);
  }
  const denied = app.store.messages(conv.id).filter((m) => m.role === 'tool' && (m.meta?.toolCallId === 'w1' || m.meta?.toolCallId === 's1'));
  assert.deepEqual(denied.map((m) => m.meta?.status), ['denied', 'denied']);
  assert.ok(!evs.some((e) => e.type === 'approval'), 'no new approval card');
  const user = app.store.messages(conv.id).find((m) => m.role === 'user')!;
  assert.equal(user.meta?.plan, 'first');
  const planned = workPlanOf(conv.id).map((x) => x.text);
  // Go: an ordinary turn (the usual tools and approvals) told to run the list.
  const before = app.requests.length;
  app.script.push(
    [call('g1', 'work_plan', { action: 'doing', step: 1 })],
    [call('g2', 'write_file', { path: 'src/cli.js', content: 'flag' })],
    [call('g3', 'work_plan', { action: 'done', step: 1 })],
    text('Step 1 is done.'),
  );
  await drain(runTurn(app, conv.id, 'Go', undefined, { planGo: true }));
  const first = app.requests[before];
  assert.ok(offeredNames(first).includes('write_file') && offeredNames(first).includes('shell'));
  assert.match(sys(first), /pressed Go on the plan/);
  assert.doesNotMatch(sys(first), /Plan first\./);
  assert.ok(ran.includes('write_file src/cli.js'));
  assert.deepEqual(workPlanOf(conv.id).map((x) => x.text), planned, "the plan's steps are the list");
  assert.deepEqual(workPlanOf(conv.id).map((x) => x.state), ['done', 'todo', 'todo']);
  assert.equal(app.store.messages(conv.id).filter((m) => m.role === 'user').at(-1)!.meta?.plan, 'go');
});

test('G3 Plan first: only in coding chats; the read-only rule follows what each tool says about itself', async (t) => {
  const { app } = setup(t);
  const chat = app.store.createConversation({});
  app.script.push(text('Sure.'));
  await drain(runTurn(app, chat.id, 'plan my week', undefined, { planFirst: true }));
  assert.equal(app.store.messages(chat.id).find((m) => m.role === 'user')!.meta?.plan, undefined, 'an everyday chat ignores it');
  const tools = app.tools.list();
  const kept = planFirstTools('first', tools).map((x) => x.spec.name);
  assert.ok(kept.includes('read_file') && kept.includes('work_plan') && kept.includes('web_search'));
  assert.ok(!kept.includes('shell') && !kept.includes('write_file') && !kept.includes('todo') && !kept.includes('remind'));
  assert.equal(planReadTool({ spec: { name: 'mcp_x_read', description: '', parameters: {} }, defaultPermission: 'auto', changes: false } as Tool), false, 'add-on tools wait for Go');
  assert.equal(planFirstTools(undefined, tools).length, tools.length);
});

// ------------------------------------------------------------------------- G3: chat apps' progress message

test('G3: the chat apps\' progress message shows the list as one checklist (steps for the owner only) and the Continue line counts what is left', () => {
  const card = { kind: 'plan', items: [{ text: 'Read the test', state: 'done' }, { text: 'Fix the parser', state: 'doing' }, { text: 'Run the tests', state: 'todo' }] };
  const make = (owner: boolean) => {
    const pm = new ProgressMessage({ port: { create: async () => 'r', edit: async () => {} }, queue: new SendQueue({}), key: 'k', afterMs: 1e9, intervalMs: 1000, final: 'summary', lang: 'en', owner, scrub: (x) => x });
    pm.event({ type: 'tool_call', id: 'a', name: 'work_plan', args: {} } as ChatEvent);
    pm.event({ type: 'tool_result', id: 'a', name: 'work_plan', status: 'ok', output: '', ms: 1, card } as unknown as ChatEvent);
    for (let i = 0; i < 6; i++) {
      pm.event({ type: 'tool_call', id: `r${i}`, name: 'read_file', args: {} } as ChatEvent);
      pm.event({ type: 'tool_result', id: `r${i}`, name: i % 2 ? 'read_file' : 'shell', status: i === 5 ? 'error' : 'ok' } as unknown as ChatEvent);
    }
    return pm.render().split('\n');
  };
  const mine = make(true);
  assert.equal(mine[1], '📋 Task list: 1 of 3 done');
  assert.deepEqual(mine.slice(2, 5), ['☑ Read the test', '▸ Fix the parser', '☐ Run the tests']);
  assert.ok(mine.length <= 1 + 4 + 3, 'fewer step lines with a list');
  const theirs = make(false);
  assert.equal(theirs[1], '📋 Task list: 1 of 3 done');
  assert.ok(!theirs.some((l) => /Fix the parser/.test(l)), 'no model text for others');
  assert.equal(finalLine({ kind: 'budget' }, 40, 60_000, 'en', true, 0, 2), '💰 Budget reached after 40 steps · 2 steps left on the list');
  assert.equal(finalLine({ kind: 'budget' }, 40, 60_000, 'en', true), '💰 Budget reached after 40 steps');
});
