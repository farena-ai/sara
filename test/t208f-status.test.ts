// T208 F: the budget per project (50), what she is doing now (49), project health (53), simple or
// expert view (48) and the asks that wait on the owner (52), with the phone's Reply on a brief question.
// Behaviour with fakes; the invented owner is Alex.
import assert from 'node:assert/strict';
import test from 'node:test';
import { addBriefItem, updateBrief } from '../src/project-brief.ts';
import { answerAsk, answerBriefQuestion, listAsks } from '../src/project-asks.ts';
import { allowMore, budgetStatus, budgetWarn, easeDefaults, healthOf, healthText, projectBudgetHook, projectNextSource, projectNowStatus, saveEaseDefaults, setBudget, setView, updatesChat, viewOf } from '../src/project-ease.ts';
import { UsageStore } from '../src/usage.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

const NOW = '2026-12-03T15:00:00.000Z';

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date(NOW) });
  app.settings.update({ timeZone: 'America/Chicago', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-01T00:00:00Z' } as never);
  const pushes: { title: string; text: string; tag: string; act?: unknown }[] = [];
  (app as { push?: unknown }).push = { notifyOwner: async (title: string, text: string, _c: string, tag: string, act?: unknown) => void pushes.push({ title, text, tag, act }) };
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Garden site')!;
  const conv = app.store.createConversation({ title: 'Build the garden site', projectId: pid });
  new UsageStore(app.store.db, () => new Date(NOW));
  const spend = (tokens: number, usd: number | null = null) =>
    app.store.db.prepare("INSERT INTO usage (at, provider_id, provider_label, model, billing, purpose, conversation_id, input, output, usd) VALUES (?, 'p', 'P', 'm', 'api', 'chat', ?, ?, 0, ?)").run(NOW, conv.id, tokens, usd);
  return { app, pid, conv, pushes, spend };
}

test('T208F budget: limits are checked, spending is counted from the project chats, 80% warns once, 100% reached', (t) => {
  const { app, pid, pushes, spend } = setup(t);
  assert.equal(budgetStatus(app, pid).level, 'none');
  assert.throws(() => setBudget(app, pid, { hours: -1 }), /must be a number/);
  assert.throws(() => setBudget(app, pid, { tokens: 10, period: 'year' }), /Pick a week/);
  assert.throws(() => setBudget(app, pid, { tokens: 10, atLimit: 'maybe' }), /Pick ask or stop/);
  assert.equal(setBudget(app, pid, { hours: 0, usd: '', tokens: 0 }).budget, null, 'no limits is no budget');
  let st = setBudget(app, pid, { tokens: 1000, period: 'month' });
  assert.deepEqual([st.level, st.budget?.tokens, st.atLimit], ['ok', 1000, 'ask']);
  spend(850);
  st = budgetStatus(app, pid);
  assert.equal(st.level, 'warn');
  assert.equal(st.spent.tokens, 850);
  assert.equal(budgetWarn(app, pid, st), 'warn');
  assert.equal(budgetWarn(app, pid), undefined, 'warned once per period and level');
  const updates = updatesChat(app, app.planner!.projects().find((p) => p.id === pid)!);
  assert.match(app.store.messages(updates.id).map((m) => m.content).join('\n'), /used 85% of its budget/);
  spend(200);
  assert.equal(budgetStatus(app, pid).level, 'reached');
  assert.equal(budgetWarn(app, pid), 'reached');
  assert.ok(pushes.some((p) => p.tag === `budget-${pid}`), 'the phone hears about it');
  // Another month starts over.
  assert.equal(budgetStatus(app, pid, new Date('2027-01-05T15:00:00Z')).spent.tokens, 0);
});

test('T208F budget: at 100% her turn gets one tool-less note, then stops; "Go on" adds 25% (from the asks queue too)', (t) => {
  const { app, pid, conv, spend } = setup(t);
  assert.equal(projectBudgetHook(app, conv), undefined, 'no budget, no hook');
  setBudget(app, pid, { tokens: 1000 });
  spend(1000);
  const hook = projectBudgetHook(app, conv)!;
  const first = hook.beforeModelCall!({} as never) as { noTools?: boolean; notes?: string[] };
  assert.equal(first.noTools, true);
  assert.match(first.notes!.join(' '), /budget is used up/);
  assert.deepEqual(hook.beforeModelCall!({} as never), { stop: true });
  assert.equal(projectBudgetHook(app, { ...conv, partner: 'p1' }), undefined, 'never in partner chats');
  assert.equal(projectBudgetHook(app, conv, { replay: true }), undefined, 'never in replays');
  // Waiting on you: the budget row; Go on.
  const ask = listAsks(app).find((x) => x.source === 'budget')!;
  assert.deepEqual(ask.actions, ['approve', 'decline']);
  return answerAsk(app, 'budget', ask.id, { action: 'approve' }).then((done) => {
    assert.match(done, /25% more/);
    const st = budgetStatus(app, pid);
    assert.equal(st.extra, 25);
    assert.equal(st.level, 'warn', '1000 of 1250');
    assert.equal(listAsks(app).some((x) => x.source === 'budget'), false);
    assert.equal(projectBudgetHook(app, conv)!.beforeModelCall!({} as never), undefined, 'she goes on');
    assert.equal(allowMore(app, pid).extra, 50);
  });
});

test('T208F budget: set to stop, nothing waits on the owner; members and the demo get no hook', (t) => {
  const { app, pid, conv, spend } = setup(t);
  setBudget(app, pid, { tokens: 100, atLimit: 'stop' });
  spend(100);
  assert.equal(budgetStatus(app, pid).atLimit, 'stop');
  assert.equal(listAsks(app).some((x) => x.source === 'budget'), false);
  app.member = { id: 'm1' } as never;
  assert.equal(projectBudgetHook(app, conv), undefined);
});

test('T208F view: expert by default, a project picks its own, the default changes with Settings', (t) => {
  const { app, pid } = setup(t);
  assert.deepEqual(viewOf(app, pid), { view: 'expert', own: false });
  assert.deepEqual(setView(app, pid, 'simple'), { view: 'simple', own: true });
  assert.throws(() => setView(app, pid, 'fancy'), /Pick simple or expert/);
  saveEaseDefaults(app, { view: 'simple', atLimit: 'stop' });
  assert.deepEqual(easeDefaults(app), { view: 'simple', atLimit: 'stop', reportLang: 'en' });
  assert.deepEqual(setView(app, pid, null), { view: 'simple', own: false });
  assert.throws(() => saveEaseDefaults(app, { atLimit: 'never' }), /Pick ask or stop/);
});

test('T208F now: the step she is on with progress from her plan, a running card, and what waits on the owner', (t) => {
  const { app, pid, conv } = setup(t);
  const empty = projectNowStatus(app, pid);
  assert.deepEqual([empty.working, empty.steps.length, empty.waiting.length], [false, 0, 0]);
  const active = new Map([[conv.id, { startedAt: '2026-12-03T14:50:00.000Z', step: 'Writing the header', approvals: new Map([['a1', { approvalId: 'a1', summary: 'Run npm install', name: 'shell' }]]) }]]);
  addBriefItem(app, pid, 'questions', { text: 'Which colour for the header?', blocking: true }, 'her');
  const s = projectNowStatus(app, pid, active);
  assert.equal(s.working, true);
  assert.equal(s.current, 'Writing the header');
  assert.equal(s.steps[0]!.conversationId, conv.id);
  assert.deepEqual(s.waiting.map((w) => w.kind).sort(), ['approval', 'question']);
  // Chats of other projects are not this project's.
  const other = app.store.createConversation({ title: 'Elsewhere' });
  assert.equal(projectNowStatus(app, pid, new Map([[other.id, { startedAt: NOW }]])).working, false);
});

test('T208F health: new, then a blocking question blocks (with What’s next), then the goal and done-means make it good', (t) => {
  const { app, pid } = setup(t);
  assert.equal(healthOf(app, pid).level, 'new');
  updateBrief(app, pid, { goal: 'A small site for the garden club' }, 'owner');
  let h = healthOf(app, pid);
  assert.equal(h.level, 'good');
  assert.equal(h.next.key, 'Say what done means for this project');
  const q = addBriefItem(app, pid, 'questions', { text: 'Which colour for the header?', blocking: true }, 'her');
  h = healthOf(app, pid);
  assert.equal(h.level, 'blocked');
  assert.deepEqual(h.next, { key: 'Answer the open question: {text}', params: { text: 'Which colour for the header?' } });
  assert.match(healthText(h), /Garden site \[blocked\].*1 blocking/);
  const next = projectNextSource(app)!;
  assert.deepEqual(next.map((x) => [x.kind, x.title, x.start.view]), [['project', 'Garden site', 'waiting']]);
  // Answered from the phone's Reply (the queue's id is "<project>:<question>").
  assert.match(answerBriefQuestion(app, `${pid}:${q.id}`, 'Green'), /Answered/);
  assert.throws(() => answerBriefQuestion(app, `${pid}:${q.id}`, 'Again'), /no longer waiting/);
  addBriefItem(app, pid, 'doneMeans', { text: 'The page loads on a phone' }, 'owner');
  h = healthOf(app, pid);
  assert.equal(h.level, 'good');
  assert.equal(projectNextSource(app)!.length, 0);
});

test('T208F asks: a blocking question waits on the owner, is answered in words, and a new one reaches the phone with Reply', async (t) => {
  const { app, pid, pushes } = setup(t);
  addBriefItem(app, pid, 'questions', { text: 'Not blocking', blocking: false }, 'her');
  const q = addBriefItem(app, pid, 'questions', { text: 'Which colour for the header?', blocking: true }, 'her');
  await new Promise((r) => setImmediate(r));
  const note = pushes.find((p) => p.tag === `ask-${pid}-${q.id}`)!;
  assert.ok(note, 'a phone note for her blocking question');
  assert.deepEqual((note.act as { kind: string; id: string; acts: string[] }).kind, 'question');
  assert.deepEqual((note.act as { id: string }).id, `${pid}:${q.id}`);
  assert.equal(pushes.filter((p) => p.tag.startsWith('ask-')).length, 1, 'a question that does not block sends nothing');
  // The owner's own questions do not ping the owner.
  addBriefItem(app, pid, 'questions', { text: 'Ask Sam about hosting', blocking: true }, 'owner');
  await new Promise((r) => setImmediate(r));
  assert.equal(pushes.filter((p) => p.tag.startsWith('ask-')).length, 1);
  const items = listAsks(app).filter((x) => x.source === 'brief-question');
  assert.equal(items.length, 2);
  await assert.rejects(answerAsk(app, 'brief-question', `${pid}:${q.id}`, { action: 'answer', text: '  ' }), /Write an answer first/);
  await assert.rejects(answerAsk(app, 'brief-question', `${pid}:${q.id}`, { action: 'approve' }), /not offered/);
  await assert.rejects(answerAsk(app, 'nope', 'x', { action: 'answer' }), /no longer waiting/);
  await answerAsk(app, 'brief-question', `${pid}:${q.id}`, { action: 'answer', text: 'Green' });
  assert.equal(listAsks(app).filter((x) => x.source === 'brief-question').length, 1);
});
