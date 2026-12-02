// T207 (15): habits. Rhythms (daily, N a week), ticks (today and up to 6 days back, never ahead),
// streaks (days in a row; weeks that reached their number), a gentle check-in once a day at the chosen
// time only while something is open (held from the phone in quiet hours), kind words, the tools,
// /habit from Telegram/Discord, the routes (owner, a member's own space, the demo) and the Today tile.
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { parseCommand, runCommand, type BridgeAdapter } from '../src/bridges/commands.ts';
import { dayStreak, HabitBook, habitsFor, setHabitsFor, weekStart, weekStreak } from '../src/habits.ts';
import { familyOf } from '../src/lean.ts';
import { MEMBER_ROUTES } from '../src/household.ts';
import { buildToday } from '../src/today.ts';
import { TILES } from '../src/today-layout.ts';
import { createHabitTools } from '../src/tools/habits.ts';
import { makeApp, tempDir } from './helpers.ts';
import { routeServer } from './helpers/route.ts';

function rig(t: TestContext, now = '2026-12-02T15:00:00Z', quiet = false) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date(now) };
  const app = makeApp(dir, clock);
  app.settings.update({ ownerName: 'Alex', timeZone: 'UTC' });
  const pushed: { title: string; body: string }[] = [];
  const book = new HabitBook(app, app.store.db, { notify: async (title, body) => void pushed.push({ title, body }), quiet: () => quiet });
  setHabitsFor(app, book);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app, clock, book, pushed, at: (iso: string) => (clock.now = new Date(iso)) };
}

test('T207 habits: streak helpers count days in a row and weeks that reached their number', () => {
  assert.equal(weekStart('2026-12-02'), '2026-11-30', 'weeks start on Monday');
  assert.equal(weekStart('2026-12-06'), '2026-11-30', 'Sunday is the end of that week');
  const days = new Set(['2026-11-29', '2026-11-30', '2026-12-01']);
  assert.equal(dayStreak(days, '2026-12-02'), 3, 'today not ticked yet: the streak up to yesterday still counts');
  assert.equal(dayStreak(new Set([...days, '2026-12-02']), '2026-12-02'), 4);
  assert.equal(dayStreak(days, '2026-12-04'), 0, 'a gap ends it');
  const weekly = new Set(['2026-11-17', '2026-11-19', '2026-11-24', '2026-11-26', '2026-12-01']);
  assert.equal(weekStreak(weekly, '2026-12-02', 2), 2, 'this week (1 of 2) does not break the streak yet');
  assert.equal(weekStreak(new Set([...weekly, '2026-12-02']), '2026-12-02', 2), 3, 'reached this week too');
});

test('T207 habits: add, tick, untick, a week of ticks, never ahead, at most 6 days back', (t) => {
  const r = rig(t);
  const read = r.book.add({ name: 'Read 20 minutes' });
  const gym = r.book.add({ name: 'Gym', perWeek: 3 });
  assert.equal(read.daily, true);
  assert.equal(gym.perWeek, 3);
  assert.equal(r.book.add({ name: 'read 20 MINUTES' }).id, read.id, 'the same name again is the same habit');
  assert.throws(() => r.book.add({ name: '  ' }), /name/);
  assert.throws(() => r.book.add({ name: 'Swim', perWeek: 9 }), /1 to 7/);
  let s = r.book.check(read.id);
  assert.equal(s.doneToday, true);
  assert.equal(s.streak, 1);
  s = r.book.check(read.id, { day: '2026-12-01' });
  assert.equal(s.streak, 2);
  s = r.book.check(read.id, { day: '2026-12-09' });
  assert.equal(s.last7.filter(Boolean).length, 2, 'a day ahead counts as today (already ticked)');
  r.book.check(read.id, { day: '2026-11-20' });
  assert.equal(r.book.status(read.id)!.last7.filter(Boolean).length, 2, 'too far back: today instead');
  s = r.book.check(read.id, { done: false });
  assert.equal(s.doneToday, false);
  assert.equal(s.streak, 1, 'yesterday still counts while today is open');
  assert.equal(s.open, true);
  r.book.check(gym.id, { day: '2026-11-30' });
  r.book.check(gym.id, { day: '2026-12-01' });
  r.book.check(gym.id);
  const g = r.book.status(gym.id)!;
  assert.deepEqual([g.week, g.streak, g.open], [3, 1, false], 'three this week: reached, nothing open');
  assert.equal(r.book.find('#' + gym.id)?.id, gym.id);
  assert.equal(r.book.find('gym')?.id, gym.id);
  assert.equal(r.book.find('read')?.id, read.id, 'part of the name');
  assert.ok(r.book.remove(gym.id));
  assert.equal(r.book.list().length, 1);
});

test('T207 habits: the check-in comes once, at the chosen time, only while something is open, in kind words', async (t) => {
  const r = rig(t, '2026-12-02T19:00:00Z');
  const walk = r.book.add({ name: 'Walk' });
  assert.equal(r.book.due(), 0, 'off until turned on');
  r.book.setPrefs({ checkin: true, at: '20:00' });
  assert.equal(r.book.due(), 0, 'before the time');
  r.at('2026-12-02T20:05:00Z');
  assert.equal(r.book.due(), 1);
  assert.equal(r.book.due(), 0, 'once a day');
  await new Promise((res) => setImmediate(res));
  assert.equal(r.pushed.length, 1);
  assert.match(r.pushed[0].body, /Walk/);
  assert.match(r.pushed[0].body, /okay too/, 'kind: no guilt');
  assert.doesNotMatch(r.pushed[0].body, /missed|failed|broke/i);
  r.at('2026-12-03T20:30:00Z');
  r.book.check(walk.id);
  assert.equal(r.book.due(), 0, 'everything ticked: no check-in');
  assert.equal(r.pushed.length, 1);
});

test('T207 habits: quiet hours hold the phone push (the check-in is still posted)', async (t) => {
  const r = rig(t, '2026-12-02T21:00:00Z', true);
  r.book.add({ name: 'Stretch' });
  r.book.setPrefs({ checkin: true, at: '20:00' });
  assert.equal(r.book.due(), 1);
  await new Promise((res) => setImmediate(res));
  assert.equal(r.pushed.length, 0);
});

test('T207 habits: her tools list, tick off (by name), take back and start habits; the lean family', async (t) => {
  const r = rig(t);
  const tools = Object.fromEntries(createHabitTools(() => r.app).map((x) => [x.spec.name, x]));
  const ctx = {} as never;
  assert.match(String(await tools.habit_list.run({}, ctx)), /No habits yet/);
  assert.match(String(await tools.habit_add.run({ name: 'Meditate', per_week: 7 }, ctx)), /Habit #\d+ "Meditate" \(every day\)/);
  assert.match(String(await tools.habit_check.run({ habit: 'meditate' }, ctx)), /Ticked off: ✓ #\d+ Meditate \(every day, 1 day in a row\)/);
  assert.match(String(await tools.habit_check.run({ habit: 'Meditate', undo: true }, ctx)), /Took the tick back: ○/);
  await assert.rejects(async () => tools.habit_check.run({ habit: 'Swim' }, ctx), /Their habits: Meditate/);
  assert.equal(familyOf(tools.habit_check).id, 'habits');
});

test('T207 habits: /habit lists, ticks off and takes back from Telegram; others cannot', async (t) => {
  const r = rig(t);
  const read = r.book.add({ name: 'Read' });
  r.book.check(read.id, { day: '2026-12-01' });
  const conv = r.app.store.createConversation({ title: 'Telegram' });
  const adapter = { currentSession: () => conv, startSession: () => conv, stopTurn: () => false, clearQueue: () => 0 } as unknown as BridgeAdapter;
  const run = (line: string, who: 'owner' | 'person' = 'owner') => runCommand({ app: r.app, cmd: parseCommand(line, { herName: 'Sara', namePrefix: false })!, place: who === 'owner' ? 'owner-dm' : 'partner-dm', who, lang: 'en', bridge: 'telegram', adapter });
  assert.match((await run('/habit')).text, /Your habits today:\n○ #\d+ Read/);
  assert.match((await run('/habit read')).text, /Ticked off: Read\. That is 2 in a row, nice\./);
  assert.equal(r.book.status(read.id)!.doneToday, true);
  assert.match((await run('/habit undo read')).text, /Took the tick back: Read/);
  assert.match((await run('/habit swim')).text, /don’t see a habit/);
  const other = await run('/habit read', 'person');
  assert.equal(other.refused, true);
});

test('T207 habits: the routes in the owner’s space, a member’s own space and not on the demo', async (t) => {
  const s = await routeServer(t, { now: new Date('2026-12-02T12:00:00Z') });
  const made = await s.call('/habits', { method: 'POST', body: { name: 'Water', perWeek: 7 } });
  assert.equal(made.status, 201);
  const id = (made.json.habit as { id: number }).id;
  const ticked = await s.call(`/habits/${id}/check`, { method: 'POST', body: {} });
  assert.equal((ticked.json.habit as { doneToday: boolean }).doneToday, true);
  const prefs = await s.call('/habits/prefs', { method: 'PUT', body: { checkin: true, at: '21:30' } });
  assert.deepEqual(prefs.json.prefs, { checkin: true, at: '21:30' });
  const list = await s.call('/habits');
  assert.equal((list.json.habits as unknown[]).length, 1);
  assert.equal((await s.call(`/habits/${id}`, { method: 'PATCH', body: { perWeek: 0 } })).status, 400);
  assert.equal((await s.call(`/habits/${id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await s.call('/habits', { token: false })).status, 401, 'signed in only');
  assert.ok(MEMBER_ROUTES.has('habits'), 'a household member has their own habits');
  const m = await routeServer(t, { mode: 'member' });
  assert.equal((await m.call('/habits', { method: 'POST', body: { name: 'Piano' } })).status, 201);
  assert.equal(habitsFor(m.app).list()[0].name, 'Piano', 'in the member’s own space');
  const demo = await routeServer(t, { mode: 'demo' });
  assert.ok([403, 404].includes((await demo.call('/habits')).status), 'not on the demo');
});

test('T207 habits: the Today tile shows once a habit exists, in Your day', async (t) => {
  const r = rig(t);
  const def = TILES.find((x) => x.id === 'td-habits')!;
  assert.deepEqual([def.section, def.size], ['day', 'S']);
  let d = await buildToday(r.app, { parts: ['habits'] } as never);
  assert.equal(d.habits, undefined);
  const h = r.book.add({ name: 'Journal' });
  d = await buildToday(r.app, { parts: ['habits'] } as never);
  assert.equal(d.habits?.open, 1);
  assert.equal(d.habits?.habits[0].id, h.id);
});
