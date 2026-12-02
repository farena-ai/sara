// T207 (16): next week's top three, the step after the weekly look back. What can be picked (a goal's
// next step, cards in Doing, overdue, due next week, high priority, the rest), at most three, each with
// a day in next week (to-do due dates, goal step dates), kept per week; a calendar event through
// calendar_add when ticked (the person's click is the OK, as on the Calendar; a stand-in tool here);
// her tool; the weekly review offering the step; the routes for the owner, a member and the demo.
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { boardFor } from '../src/board.ts';
import { familyOf } from '../src/lean.ts';
import { LongGoals } from '../src/long-goals.ts';
import { plainReview } from '../src/review.ts';
import { createWeekPlanTools } from '../src/tools/week-plan.ts';
import { eventTimes, nextWeekOf, WeekPlanner } from '../src/week-plan.ts';
import { makeApp, tempDir } from './helpers.ts';
import { routeServer } from './helpers/route.ts';

function rig(t: TestContext) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-12-06T18:00:00Z') }; // a Sunday evening, the weekly review
  const app = makeApp(dir, clock);
  app.settings.update({ ownerName: 'Alex', timeZone: 'UTC' });
  app.longGoals = new LongGoals(app, app.store.db);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app, clock, w: new WeekPlanner(app, app.store.db) };
}

test('T207 week plan: next week starts on the coming Monday; an event is an hour, all day without a time', () => {
  assert.equal(nextWeekOf('2026-12-06'), '2026-12-07', 'Sunday → tomorrow');
  assert.equal(nextWeekOf('2026-12-02'), '2026-12-07', 'Wednesday → the coming Monday');
  assert.equal(nextWeekOf('2026-12-07'), '2026-12-14', 'Monday → a week on');
  assert.deepEqual(eventTimes({ key: 'k', title: 'x', day: '2026-12-08', time: '09:30' }), { start: '2026-12-08T09:30', end: '2026-12-08T10:30' });
  assert.deepEqual(eventTimes({ key: 'k', title: 'x', day: '2026-12-08' }), { start: '2026-12-08' });
});

test('T207 week plan: what can be picked, in order: goal steps, overdue, Doing, due next week, high priority, the rest', (t) => {
  const { app, w } = rig(t);
  const p = app.planner!;
  const rest = p.addTask({ title: 'Clean the garage' });
  const high = p.addTask({ title: 'Book flights', priority: 'high' });
  const soon = p.addTask({ title: 'Dentist forms', dueAt: '2026-12-09T17:00:00Z' });
  const late = p.addTask({ title: 'Tax letter', dueAt: '2026-12-01T17:00:00Z' });
  const doing = p.addTask({ title: 'Website copy' });
  boardFor(p).moveToRole(doing.id, 'doing', 'me');
  const g = app.longGoals!.create({ title: 'Run a 10k', due: '2027-03-01', milestones: [{ text: 'Run 5k three times', due: '2026-12-20' }] } as never, { by: 'page' });
  const c = w.candidates();
  assert.deepEqual(c.map((x) => x.key), [`goal:${g.id}:0`, `task:${late.id}`, `task:${doing.id}`, `task:${soon.id}`, `task:${high.id}`, `task:${rest.id}`]);
  assert.deepEqual(c.map((x) => x.why), ['Next step of a goal', 'Overdue', 'In Doing', 'Due next week', 'High priority', 'Open']);
  assert.equal(c[0].from, 'Run a 10k');
  assert.equal(c[2].kind, 'card', 'a card in Doing is a card');
});

test('T207 week plan: three picks get their dates and are kept; four or a day outside next week are refused', async (t) => {
  const { app, w } = rig(t);
  const p = app.planner!;
  const a = p.addTask({ title: 'Book flights' });
  const b = p.addTask({ title: 'Dentist forms' });
  const g = app.longGoals!.create({ title: 'Run a 10k', due: '2027-03-01', milestones: [{ text: 'Run 5k three times', due: '2026-12-20' }] } as never, { by: 'page' });
  await assert.rejects(() => w.save([1, 2, 3, 4].map(() => ({ key: `task:${a.id}`, day: '2026-12-08' }))), /up to three/);
  await assert.rejects(() => w.save([{ key: `task:${a.id}`, day: '2026-12-20' }]), /day in next week/);
  await assert.rejects(() => w.save([{ key: 'task:999', day: '2026-12-08' }]), /not on the list/);
  const out = await w.save([
    { key: `task:${a.id}`, day: '2026-12-08', time: '09:00' },
    { key: `task:${b.id}`, day: '2026-12-10' },
    { key: `goal:${g.id}:0`, day: '2026-12-12' },
  ]);
  assert.equal(out.week, '2026-12-07');
  assert.ok(out.results.every((r) => r.ok));
  assert.equal(p.task(a.id)?.dueAt, '2026-12-08T09:00:00.000Z');
  assert.equal(p.task(b.id)?.dueAt, '2026-12-10T17:00:00.000Z', 'no time: 17:00, as the planner does for a day');
  assert.equal(app.longGoals!.get(g.id)?.milestones[0].due, '2026-12-12');
  assert.deepEqual(w.saved().map((x) => x.title), ['Book flights', 'Dentist forms', 'Run 5k three times']);
  // A week later (Monday Dec 7) the plan is "this week's".
  (app as { now: () => Date }).now = () => new Date('2026-12-08T08:00:00Z');
  assert.equal(w.thisWeek().week, '2026-12-07');
  assert.equal(w.thisWeek().picks.length, 3);
});

test('T207 week plan: a pick with a calendar becomes an event; a failure there is reported, the date is still kept', async (t) => {
  const { app, w } = rig(t);
  const a = app.planner!.addTask({ title: 'Book flights' });
  const added: unknown[] = [];
  const out = await w.save([{ key: `task:${a.id}`, day: '2026-12-08', time: '09:00', calendar: 'google' }], {
    addEvent: async (pk) => {
      added.push(pk);
      throw new Error('Calendar said no');
    },
  });
  assert.equal(added.length, 1);
  assert.deepEqual(out.results, [{ key: `task:${a.id}`, ok: false, text: 'Calendar said no' }]);
  assert.equal(app.planner!.task(a.id)?.dueAt, '2026-12-08T09:00:00.000Z');
});

test('T207 week plan: her tool lists and keeps; never a calendar event by itself; the lean family', async (t) => {
  const { app } = rig(t);
  const a = app.planner!.addTask({ title: 'Book flights', priority: 'high' });
  const [tool] = createWeekPlanTools(() => app);
  const list = String(await tool.run({}, {} as never));
  assert.match(list, /Next week starts 2026-12-07/);
  assert.match(list, new RegExp(`task:${a.id}: Book flights \\(high priority\\)`));
  const kept = String(await tool.run({ picks: [{ key: `task:${a.id}`, day: '2026-12-09', calendar: 'google' }] }, {} as never));
  assert.match(kept, /Book flights: 2026-12-09/);
  assert.equal(familyOf(tool).id, 'days');
});

test('T207 week plan: the weekly review offers the step (plain text too)', () => {
  const text = plainReview({ range: 'Nov 29 – Dec 6', done: [], added: 0, overdue: [], stalled: [], nextWeek: [], quietProjects: [] });
  assert.match(text, /top three/);
});

test('T207 week plan: the routes, with calendar_add for a ticked calendar (a stand-in tool); member; demo', async (t) => {
  const calls: Record<string, unknown>[] = [];
  const s = await routeServer(t, {
    now: new Date('2026-12-06T18:00:00Z'),
    setup: (app) => {
      app.tools.add({ defaultPermission: 'ask', summarize: () => 'add', spec: { name: 'calendar_add', description: 'x', parameters: { type: 'object', properties: {} } }, run: async (args) => (calls.push(args), `Added "${String(args.title)}" (event ev1)`) });
      (app as { mailAccounts?: unknown }).mailAccounts = { list: () => [{ id: 'ms_1', kind: 'microsoft', address: 'alex@example.com', calendar: true }], provider: () => ({}) };
    },
  });
  const a = s.app.planner!.addTask({ title: 'Book flights' });
  const got = await s.call('/week-plan');
  assert.equal(got.status, 200);
  assert.equal(got.json.week, '2026-12-07');
  assert.equal((got.json.days as string[]).length, 7);
  assert.deepEqual(got.json.calendars, [{ id: 'ms_1', address: 'alex@example.com' }]);
  const saved = await s.call('/week-plan', { method: 'POST', body: { picks: [{ key: `task:${a.id}`, day: '2026-12-08', time: '09:00', calendar: 'ms_1' }] } });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.deepEqual(calls, [{ account: 'ms_1', title: 'Book flights', start: '2026-12-08T09:00', end: '2026-12-08T10:00' }]);
  assert.equal((saved.json.results as { ok: boolean }[])[0].ok, true);
  assert.equal((await s.call('/week-plan', { method: 'POST', body: { picks: [{ key: 'task:9', day: 'x' }] } })).status, 409);
  const m = await routeServer(t, { mode: 'member' });
  assert.equal((await m.call('/week-plan')).status, 200);
  const demo = await routeServer(t, { mode: 'demo' });
  assert.ok([403, 404].includes((await demo.call('/week-plan')).status));
});
