// T207 (19): one "what's next". The order (a focus block other features register, an approval, an
// event within 30 minutes, overdue, Doing, due today, a goal step soon, the next event, the most
// important to-do), why in one line, Start moving a to-do to Doing, the route with this server's
// waiting approvals, her tool, a member's own space and nothing on the demo.
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { boardFor } from '../src/board.ts';
import { familyOf } from '../src/lean.ts';
import { LongGoals } from '../src/long-goals.ts';
import { createWhatsNextTools } from '../src/tools/whats-next.ts';
import { addNextSource, startTask, whatsNext } from '../src/whats-next.ts';
import { makeApp, tempDir } from './helpers.ts';
import { routeServer } from './helpers/route.ts';

function rig(t: TestContext) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-12-02T14:00:00Z') };
  const app = makeApp(dir, clock);
  app.settings.update({ ownerName: 'Alex', timeZone: 'UTC' });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app, clock };
}
const none = { events: async () => [] };

test('T207 what’s next: nothing at all says so kindly', async (t) => {
  const { app } = rig(t);
  const a = await whatsNext(app, none);
  assert.equal(a.next, null);
  assert.match(String(a.empty), /Enjoy the space/);
});

test('T207 what’s next: the order, with why in one line', async (t) => {
  const { app } = rig(t);
  const p = app.planner!;
  const plain = p.addTask({ title: 'Tidy the shed' });
  const important = p.addTask({ title: 'Call the bank', priority: 'high' });
  let a = await whatsNext(app, none);
  assert.equal(a.next?.title, 'Call the bank', 'the most important open to-do');
  assert.equal(a.next?.why.key, 'Your most important open to-do');
  assert.deepEqual(a.next?.start, { action: 'doing', taskId: important.id });
  const today = p.addTask({ title: 'Send the invoice', dueAt: '2026-12-02T17:00:00Z' });
  a = await whatsNext(app, none);
  assert.equal(a.next?.title, 'Send the invoice');
  assert.deepEqual(a.next?.why, { key: 'Due at {time}', params: { time: '17:00' } });
  const doing = p.addTask({ title: 'Write the report' });
  const board = boardFor(p);
  board.moveToRole(doing.id, 'doing', 'me');
  a = await whatsNext(app, none);
  assert.equal(a.next?.title, 'Write the report');
  assert.equal(a.next?.why.key, 'In Doing on your board');
  const late = p.addTask({ title: 'Renew the passport', dueAt: '2026-11-30T17:00:00Z' });
  a = await whatsNext(app, none);
  assert.equal(a.next?.title, 'Renew the passport');
  assert.deepEqual(a.next?.why, { key: 'Was due {when}', params: { when: '2026-11-30' } });
  assert.deepEqual(a.after.map((x) => x.title), ['Write the report', 'Send the invoice', 'Call the bank'], 'then up to three more, in order');
  a = await whatsNext(app, { events: async () => [{ title: 'Standup', start: '2026-12-02T14:20:00Z', allDay: false }, { title: 'Dinner', start: '2026-12-02T19:00:00Z', allDay: false }] });
  assert.equal(a.next?.title, 'Standup');
  assert.deepEqual(a.next?.why, { key: 'Starts in {n} min', params: { n: 20 } });
  a = await whatsNext(app, { ...none, approvals: () => [{ approvalId: 'a1', conversationId: 'c1', name: 'gmail_send', summary: 'Send the email to Sam', since: '2026-12-02T13:59:00Z' }] });
  assert.equal(a.next?.title, 'Send the email to Sam');
  assert.deepEqual(a.next?.start, { action: 'chat', conversationId: 'c1' });
  const off = addNextSource(() => [{ kind: 'focus', title: 'Writing chapter 2', why: { key: 'Focus until {time}', params: { time: '15:00' } }, start: { action: 'open', view: 'today' } }]);
  try {
    a = await whatsNext(app, { ...none, approvals: () => [{ approvalId: 'a1', conversationId: 'c1', name: 'x', summary: 'y', since: '' }] });
    assert.equal(a.next?.kind, 'focus', 'a running focus block comes first');
  } finally {
    off();
  }
  void plain;
  void today;
  void late;
});

test('T207 what’s next: a goal step due soon and the next event later today', async (t) => {
  const { app } = rig(t);
  app.longGoals = new LongGoals(app, app.store.db);
  const g = app.longGoals.create({ title: 'Sell the house', due: '2026-12-20', milestones: [{ text: 'Call the agent', due: '2026-12-03' }] } as never, { by: 'page' });
  let a = await whatsNext(app, { events: async () => [{ title: 'Dinner', start: '2026-12-02T19:00:00Z', allDay: false }] });
  assert.equal(a.next?.title, 'Call the agent');
  assert.deepEqual(a.next?.why, { key: 'A step of your goal “{goal}”, due {when}', params: { goal: 'Sell the house', when: '2026-12-03' } });
  assert.deepEqual(a.next?.start, { action: 'open', view: 'goals', goalId: g.id });
  assert.equal(a.after[0]?.title, 'Dinner');
  assert.deepEqual(a.after[0]?.why, { key: 'Next on your calendar today, at {time}', params: { time: '19:00' } });
  a = await whatsNext(app, { events: async () => { throw new Error('calendar down'); } });
  assert.equal(a.next?.title, 'Call the agent', 'a calendar that fails is left out');
});

test('T207 what’s next: Start moves the to-do’s card to Doing; a done one is refused', async (t) => {
  const { app } = rig(t);
  const x = app.planner!.addTask({ title: 'Fix the gate' });
  const out = startTask(app, x.id);
  const b = boardFor(app.planner!);
  assert.equal(b.column(b.card(x.id)!.columnId)?.role, 'doing');
  assert.equal(out.taskId, x.id);
  app.planner!.updateTask(x.id, { status: 'done' });
  assert.throws(() => startTask(app, x.id), /not found/);
});

test('T207 what’s next: her tool answers in words; the lean family', async (t) => {
  const { app } = rig(t);
  app.planner!.addTask({ title: 'Pay rent', dueAt: '2026-12-01T17:00:00Z' });
  const [tool] = createWhatsNextTools(() => app);
  assert.match(String(await tool.run({}, {} as never)), /^Next: Pay rent \(Was due 2026-12-01\)/);
  assert.equal(familyOf(tool).id, 'days');
});

test('T207 what’s next: the routes (owner, a member’s own, not the demo)', async (t) => {
  const s = await routeServer(t, { now: new Date('2026-12-02T12:00:00Z') });
  assert.equal(((await s.call('/next')).json.next), null);
  const x = s.app.planner!.addTask({ title: 'Water the plants' });
  const r = await s.call('/next');
  assert.equal((r.json.next as { title: string }).title, 'Water the plants');
  const st = await s.call('/next/start', { method: 'POST', body: { taskId: x.id } });
  assert.equal(st.status, 200);
  assert.equal((await s.call('/next/start', { method: 'POST', body: { taskId: 9999 } })).status, 404);
  assert.equal((await s.call('/next/start', { method: 'POST', body: {} })).status, 400);
  const m = await routeServer(t, { mode: 'member' });
  assert.equal((await m.call('/next')).status, 200);
  const demo = await routeServer(t, { mode: 'demo' });
  assert.ok([403, 404].includes((await demo.call('/next')).status));
});
