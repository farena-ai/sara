// T207 C (owner, 2026-12-02): Your day. Quick capture, focus blocks, do not disturb everywhere, plan my
// day and the evening wrap-up, called as code (fakes for the model and the calendar; no network).
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCommand, runCommand, OWNER_ONLY_COMMANDS, type BridgeAdapter } from '../src/bridges/commands.ts';
import { buildCalendar } from '../src/calendar-view.ts';
import { addCapture, dropCapture, fileAllSorted, fileCapture, guessByWords, listCaptures, readGuess, sortCapture, type CaptureSorter } from '../src/day-flow/capture.ts';
import { dndNow, dndOn, heldNotices, pushHold, setDnd } from '../src/day-flow/dnd.ts';
import { currentFocus, finishFocus, focusDue, focusShortNow, startFocus, stopFocus, waitingFocus } from '../src/day-flow/focus.ts';
import { acceptPlan, freeGaps, guessEstimate, moveBlock, planDay, planView, setEstimate, workWindow } from '../src/day-flow/plan.ts';
import { DEFAULT_DAY_FLOW, normDayFlow } from '../src/day-flow/settings.ts';
import { DayStore, personDir } from '../src/day-flow/store.ts';
import { busyNow, dayTick, dndSync, refreshCalendarBusy } from '../src/day-flow/tick.ts';
import { createDayTools } from '../src/day-flow/tools.ts';
import { chooseWrap, wrapCommand, wrapDue, wrapLine, wrapUp } from '../src/day-flow/wrap.ts';
import { FEATURES, featureMemberRoutes, featureTools } from '../src/features/index.ts';
import { ownChat } from '../src/home-chat.ts';
import { journalFor } from '../src/journal.ts';
import { quietNow } from '../src/life.ts';
import { buildSystemPrompt } from '../src/persona.ts';
import { PushService } from '../src/push.ts';
import { shareInto } from '../src/routes/phone.ts';
import { timeStoreOf } from '../src/work/time.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

function setup(t: { after: (fn: () => void) => void }, at = '2026-12-02T09:00:00Z') {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date(at) };
  const app: TestApp = makeApp(dir, clock);
  app.settings.update({ timeZone: 'UTC', ownerName: 'Alex' });
  // Her own chat (where she posts what she starts herself).
  const home = app.store.createConversation({ title: 'Chat' });
  app.store.addMessage(home.id, 'user', 'hi');
  t.after(() => {
    DayStore.closeFor(personDir(app));
    app.store.close();
    cleanup();
  });
  return { app, clock, home };
}
const fakeSorter = (g: Partial<{ kind: string; title: string; when: string }>): CaptureSorter => async () => ({ kind: (g.kind ?? 'todo') as 'todo', title: g.title ?? 'x', when: g.when ?? '', by: 'model' });
const adapter = (): BridgeAdapter => ({ currentSession: () => undefined, startSession: () => undefined as never, stopTurn: () => false, clearQueue: () => 0 }) as unknown as BridgeAdapter;

// ---------------------------------------------------------------- registry and settings

test('T207c registry: one feature with the day routes (members too), five tools and the Settings page', () => {
  const f = FEATURES.find((x) => x.id === 'your-day')!;
  assert.ok(f, 'registered');
  assert.deepEqual(f.routes?.families, ['day']);
  assert.ok(featureMemberRoutes().includes('day'));
  for (const n of ['capture', 'focus', 'do_not_disturb', 'plan_my_day', 'wrap_up']) assert.ok(featureTools().includes(n), n);
  assert.equal(f.pages?.[0].id, 'you-day');
});

test('T207c settings: defaults, bad values fall back, strict refuses bad times and an upside-down day', () => {
  assert.deepEqual(normDayFlow(undefined), DEFAULT_DAY_FLOW);
  assert.equal(DEFAULT_DAY_FLOW.wrap.on, false, 'the wrap-up is opt-in');
  assert.equal(DEFAULT_DAY_FLOW.dnd.followCalendar, false, 'following the calendar is opt-in');
  const n = normDayFlow({ capture: { sort: 'nope' }, focus: { minutes: 33 }, plan: { from: '25:00' } });
  assert.equal(n.capture.sort, 'confirm');
  assert.equal(n.focus.minutes, 25);
  assert.equal(n.plan.from, '09:00');
  assert.throws(() => normDayFlow({ plan: { from: '9am' } }, DEFAULT_DAY_FLOW, true), /Give a time like 09:00/);
  assert.throws(() => normDayFlow({ plan: { from: '17:00', to: '09:00' } }, DEFAULT_DAY_FLOW, true), /end after it starts/);
});

// ---------------------------------------------------------------- 11 quick capture

test('T207c capture: the word rule guesses to-dos, events with a time, ideas and notes', () => {
  const now = new Date('2026-12-02T09:00:00Z');
  assert.equal(guessByWords('buy milk', now, 'UTC').kind, 'todo');
  const ev = guessByWords('dentist appointment tomorrow at 3pm', now, 'UTC');
  assert.equal(ev.kind, 'event');
  assert.equal(ev.when, '2026-12-03 15:00');
  assert.equal(guessByWords('idea: a garden playlist for spring', now, 'UTC').kind, 'idea');
  assert.equal(guessByWords('The wifi password at the cabin is on the fridge.', now, 'UTC').kind, 'note');
  // A model answer is read safely: off-list kinds and broken JSON give way to the word rule.
  assert.equal(readGuess('{"kind":"poem","title":"x","when":""}', now, 'UTC'), undefined);
  assert.equal(readGuess('not json', now, 'UTC'), undefined);
  assert.equal(readGuess('{"kind":"event","title":"Lunch","when":""}', now, 'UTC')?.kind, 'todo', 'an event without a time is a to-do');
});

test('T207c capture: into the inbox, sorted by the (fake) model, filed with one tap into the Planner', async (t) => {
  const { app } = setup(t);
  assert.throws(() => addCapture(app, '   '), /Write something to capture/);
  const a = addCapture(app, 'buy milk', 'telegram');
  assert.equal(a.state, 'inbox');
  assert.equal(a.source, 'telegram');
  await sortCapture(app, a.id, fakeSorter({ kind: 'todo', title: 'Buy milk', when: '2026-12-02 17:00' }));
  const sorted = listCaptures(app)[0];
  assert.equal(sorted.guess?.kind, 'todo');
  assert.equal(sorted.guess?.by, 'model');
  assert.equal(sorted.state, 'inbox', 'confirm mode: it waits for the tap');
  const r = fileCapture(app, a.id, {});
  assert.match(r.made, /^todo:\d+$/);
  const task = app.planner!.task(Number(r.made.split(':')[1]))!;
  assert.equal(task.title, 'Buy milk');
  assert.equal(task.dueAt, '2026-12-02T17:00:00.000Z');
  assert.throws(() => fileCapture(app, a.id, {}), /already sorted/);
  // The person picks another kind: an idea joins the Ideas note; an event with a time is a reminder.
  const b = addCapture(app, 'a podcast about old maps');
  assert.match(fileCapture(app, b.id, { kind: 'idea' }).made, /^note:/);
  assert.equal(app.planner!.noteByTitle('Ideas')?.body.includes('a podcast about old maps'), true);
  const c = addCapture(app, 'team dinner');
  assert.match(fileCapture(app, c.id, { kind: 'event', when: 'friday 19:00' }).made, /^reminder:/);
  const d = addCapture(app, 'never mind');
  assert.equal(dropCapture(app, d.id).state, 'dropped');
  assert.equal(listCaptures(app).length, 0);
  assert.equal(listCaptures(app, { state: 'done' }).length, 4);
});

test('T207c capture: "automatically" files as soon as it is sorted; a failing model falls back to the words; File all', async (t) => {
  const { app } = setup(t);
  app.settings.update({ dayFlow: { ...DEFAULT_DAY_FLOW, capture: { sort: 'auto', shareTo: 'chat' } } } as never);
  const a = addCapture(app, 'call the plumber');
  const done = await sortCapture(app, a.id, async () => {
    throw new Error('model down');
  });
  assert.equal(done?.state, 'filed');
  assert.equal(done?.guess?.by, 'words');
  assert.ok(app.planner!.tasks().some((x) => x.title === 'call the plumber'));
  app.settings.update({ dayFlow: DEFAULT_DAY_FLOW } as never);
  const b = addCapture(app, 'renew passport');
  const c = addCapture(app, 'book flights');
  await sortCapture(app, b.id, fakeSorter({ title: 'Renew passport' }));
  await sortCapture(app, c.id, fakeSorter({ title: 'Book flights' }));
  assert.equal(fileAllSorted(app), 2);
  assert.equal(listCaptures(app).length, 0);
});

test('T207c capture: "+ " and /capture from a chat app are owner-only commands; the phone share can land in the inbox', async (t) => {
  const { app } = setup(t);
  assert.deepEqual(parseCommand('+ pick up the dry cleaning', { herName: 'Sara', namePrefix: true }), { name: 'capture', args: 'pick up the dry cleaning', form: 'typed' });
  assert.equal(parseCommand('+1', { herName: 'Sara', namePrefix: true }), undefined, '+1 stays a message');
  assert.equal(parseCommand('+ 42', { herName: 'Sara', namePrefix: true }), undefined, 'numbers only stay a message');
  assert.ok(OWNER_ONLY_COMMANDS.has('capture') && OWNER_ONLY_COMMANDS.has('wrap'));
  const cmd = parseCommand('/capture ask Sam about the lease', { herName: 'Sara', namePrefix: true })!;
  const owner = await runCommand({ app, bridge: 'telegram', place: 'owner-dm', who: 'owner', lang: 'en', cmd, adapter: adapter() });
  assert.match(owner.text, /Captured/);
  assert.equal(listCaptures(app)[0].source, 'telegram');
  const other = await runCommand({ app, bridge: 'telegram', place: 'partner-dm', who: 'person', lang: 'en', cmd, adapter: adapter() });
  assert.equal(other.refused, true, 'someone else cannot fill the inbox');
  // Phone share: a chat by default; the capture inbox when chosen (files still go to a chat).
  const chat = shareInto(app, { fields: { text: 'look at this' }, files: [] }, 'owner', 'owner', 'phone');
  assert.ok(chat.conversationId);
  app.settings.update({ dayFlow: { ...DEFAULT_DAY_FLOW, capture: { sort: 'confirm', shareTo: 'capture' } } } as never);
  const cap = shareInto(app, { fields: { title: 'Recipe', url: 'https://example.com/soup' }, files: [] }, 'owner', 'owner', 'phone');
  assert.equal(cap.url, '/#view=capture');
  assert.ok(cap.captured);
  assert.equal(listCaptures(app).find((c) => c.id === cap.captured)?.text, 'Recipe\nhttps://example.com/soup');
});

// ---------------------------------------------------------------- 26 do not disturb

test('T207c do not disturb: off until used (nothing made), lengths, quiet hours follow it, off ends it', async (t) => {
  const { app, clock } = setup(t);
  assert.equal(dndOn(app), false);
  assert.equal(DayStore.peek(personDir(app)), undefined, 'checking never makes the store');
  assert.equal(quietNow(app), false);
  const st = setDnd(app, 60);
  assert.equal(st.on, true);
  assert.equal(st.reason, 'manual');
  assert.equal(st.until, '2026-12-02T10:00:00.000Z');
  assert.equal(quietNow(app), true, 'her messages first, loops and nudges see quiet hours');
  clock.now = new Date('2026-12-02T10:01:00Z');
  assert.equal(dndOn(app), false, 'it ends by itself');
  setDnd(app, 'off');
  assert.equal(dndNow(app).until, null, 'until turned off');
  assert.equal(setDnd(app, false).on, false);
  assert.throws(() => setDnd(app, 2), /Pick how long/);
  // Until the morning: tomorrow at 08:00 (no Your day set).
  assert.equal(setDnd(app, 'morning').until, '2026-12-03T08:00:00.000Z');
});

test('T207c do not disturb: notifications are held, approvals go out silently, one summary when it ends', async (t) => {
  const { app, clock, home } = setup(t);
  const push = new PushService(app.store.db, app.vault, app.settings);
  const sent: { title: string; silent?: boolean }[] = [];
  push.sendAll = async (p) => {
    sent.push(p);
    return { sent: 1, failed: 0, removed: 0 };
  };
  push.hold = (n) => pushHold(app, n);
  app.push = push;
  await push.notifyOwner('Sara finished', 'The report is ready', home.id, `done-${home.id}`);
  assert.equal(sent.length, 1, 'off: sent as usual');
  setDnd(app, 30);
  dndSync(app);
  await push.notifyOwner('Sara finished', 'The tests pass', home.id, `done-${home.id}`);
  await push.onEvent({ type: 'message', conversationId: home.id, message: { id: 9, role: 'assistant', content: 'Thinking of you', createdAt: '' }, reason: 'proactive' }, 'Sara', () => false);
  assert.equal(sent.length, 1, 'held, not sent');
  await push.notifyOwner('Sara needs your OK', 'Send the email', home.id, 'ok-abc');
  assert.equal(sent.length, 2, 'an approval still goes out');
  assert.equal(sent[1].silent, true, 'without a sound');
  assert.equal(heldNotices(app).length, 2);
  clock.now = new Date('2026-12-02T09:31:00Z');
  const end = dndSync(app);
  assert.deepEqual(end, { ended: true, held: 2 });
  const last = app.store.messages(ownChat(app)!.id).at(-1)!;
  assert.match(last.content, /Do not disturb is off\. 2 things waited:/);
  assert.match(last.content, /The tests pass/);
  assert.equal(heldNotices(app).length, 0);
  await new Promise((r) => setImmediate(r));
  assert.ok(sent.some((p) => /Do not disturb is off/.test(p.title)), 'one notification says so');
});

test('T207c do not disturb follows the calendar when asked (and stays off when turned off during the event)', async (t) => {
  const { app, clock } = setup(t);
  app.settings.update({ dayFlow: { ...DEFAULT_DAY_FLOW, dnd: { followFocus: true, followCalendar: true } } } as never);
  const events = async () => [{ title: 'Board meeting', start: '2026-12-02T08:30:00Z', end: '2026-12-02T10:00:00Z', allDay: false }, { title: 'Holiday', start: '2026-12-02', allDay: true }];
  assert.deepEqual(busyNow(await events(), clock.now), { title: 'Board meeting', until: '2026-12-02T10:00:00.000Z' });
  await refreshCalendarBusy(app, clock.now, events, true);
  const st = dndNow(app);
  assert.equal(st.reason, 'calendar');
  assert.equal(st.what, 'Board meeting');
  setDnd(app, false);
  assert.equal(dndOn(app), false);
  await refreshCalendarBusy(app, new Date('2026-12-02T09:10:00Z'), events, true);
  clock.now = new Date('2026-12-02T09:10:00Z');
  assert.equal(dndOn(app), false, 'off means off for that event');
});

// ---------------------------------------------------------------- 12 focus blocks

test('T207c focus: a block turns do not disturb on and keeps her short; the tick ends it and she asks once', async (t) => {
  const { app, clock } = setup(t);
  const b = startFocus(app, { what: 'the quarterly report', minutes: 50, project: 'Acme' });
  assert.equal(b.minutes, 50);
  assert.equal(currentFocus(app)?.id, b.id);
  assert.equal(dndNow(app).reason, 'focus');
  assert.equal(focusShortNow(app), true);
  assert.throws(() => startFocus(app, { minutes: 1 }), /5 to 240 minutes/);
  const prompt = buildSystemPrompt(app.persona, { now: clock.now, timeZone: 'UTC', tools: [], focusBlock: { what: b.what, until: '09:50' } });
  assert.match(prompt, /## Focus block\nThey started a focus block on "the quarterly report" until 09:50\. Right now they are focused/);
  clock.now = new Date('2026-12-02T09:51:00Z');
  assert.equal(currentFocus(app), undefined);
  const ended = focusDue(app);
  assert.equal(ended.length, 1);
  assert.equal(focusDue(app).length, 0, 'asked once');
  const ask = app.store.messages(ownChat(app)!.id).at(-1)!;
  assert.match(ask.content, /focus block on “the quarterly report” is done\. What got done\?/);
  assert.equal(ask.meta?.focusEnd, b.id);
  assert.equal(dndOn(app), false, 'do not disturb ended with it');
  // What got done: a journal entry and the project's time.
  const fin = finishFocus(app, b.id, 'first draft of sections 1 and 2');
  assert.ok(fin.journalId);
  assert.match(journalFor(app).get(fin.journalId!)!.text, /^Focus, 50 min: the quarterly report\. Done: first draft of sections 1 and 2$/);
  const time = timeStoreOf(app.store.db).get(fin.timeId!)!;
  assert.equal(time.project, 'Acme');
  assert.equal(time.hours, 0.8);
  assert.throws(() => finishFocus(app, b.id, 'again'), /already written down/);
});

test('T207c focus: Stop ends early and waits for what got done; follow-focus off leaves do not disturb alone', async (t) => {
  const { app, clock } = setup(t);
  app.settings.update({ dayFlow: { ...DEFAULT_DAY_FLOW, dnd: { followFocus: false, followCalendar: false }, focus: { minutes: 25, short: false } } } as never);
  const b = startFocus(app, { what: 'inbox zero' });
  assert.equal(b.minutes, 25, 'the default length');
  assert.equal(dndOn(app), false);
  assert.equal(focusShortNow(app), false);
  clock.now = new Date('2026-12-02T09:10:00Z');
  const s = stopFocus(app)!;
  assert.equal(s.endedAt, '2026-12-02T09:10:00.000Z');
  assert.equal(waitingFocus(app)[0].id, b.id);
  const fin = finishFocus(app, b.id, '');
  assert.equal(fin.journalId, null, 'nothing said: no journal entry');
  assert.equal(fin.timeId, null, 'no project: no time');
});

// ---------------------------------------------------------------- 13 plan my day

test('T207c plan my day: to-dos laid around events inside working hours, drafts in the Calendar, drag, accept, re-plan', async (t) => {
  const { app, clock } = setup(t, '2026-12-02T08:00:00Z');
  const pl = app.planner!;
  const report = pl.addTask({ title: 'Write the report', dueAt: '2026-12-02T17:00:00Z' });
  const call = pl.addTask({ title: 'Call the bank', dueAt: '2026-12-01T12:00:00Z' });
  const ideas = pl.addTask({ title: 'Sketch logo ideas', priority: 'high' });
  pl.addTask({ title: 'Next week thing', dueAt: '2026-12-09T12:00:00Z' });
  setEstimate(app, ideas.id, 45);
  assert.throws(() => setEstimate(app, ideas.id, 1), /5 minutes to 8 hours/);
  assert.equal(guessEstimate({ title: 'Call the bank', notes: '', priority: 'normal' }, 30), 15);
  assert.equal(guessEstimate({ title: 'Write the report', notes: '', priority: 'normal' }, 30), 60);
  const w = workWindow(app, '2026-12-02');
  assert.equal(w.from.toISOString(), '2026-12-02T09:00:00.000Z');
  assert.equal(w.to.toISOString(), '2026-12-02T17:00:00.000Z');
  assert.deepEqual(freeGaps(0, 100 * 60_000, [{ start: 10 * 60_000, end: 20 * 60_000 }], 5 * 60_000), [{ start: 0, end: 10 * 60_000 }, { start: 20 * 60_000, end: 100 * 60_000 }]);
  const events = async () => [{ title: 'Stand-up', start: '2026-12-02T09:00:00Z', end: '2026-12-02T09:30:00Z', allDay: false }];
  const plan = await planDay(app, { events });
  const byTask = new Map(plan.blocks.map((b) => [b.taskId, b]));
  // Overdue first, then high priority, then by due time; nothing inside the stand-up.
  assert.equal(byTask.get(call.id)!.start, '2026-12-02T09:30:00.000Z');
  assert.equal(byTask.get(call.id)!.end, '2026-12-02T09:45:00.000Z');
  assert.equal(byTask.get(ideas.id)!.start, '2026-12-02T09:50:00.000Z');
  assert.equal(byTask.get(ideas.id)!.guessed, false);
  assert.equal(byTask.get(report.id)!.estMin, 60);
  assert.equal(byTask.get(report.id)!.guessed, true);
  assert.equal(plan.blocks.length, 3, 'next week stays out');
  assert.equal(plan.drafts, 3);
  // The Calendar shows them (kind block, movable).
  const cal = await buildCalendar(app, { from: '2026-12-02', to: '2026-12-02', demo: false });
  const blocks = cal.items.filter((x) => x.kind === 'block');
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].status, 'draft');
  assert.equal(blocks[0].can.move, true);
  // A drag: a new start keeps the length; a new length becomes the estimate.
  const moved = moveBlock(app, byTask.get(report.id)!.id, { start: '2026-12-02T14:00:00Z', end: '2026-12-02T15:30:00Z' });
  assert.equal(moved.end, '2026-12-02T15:30:00.000Z');
  assert.throws(() => moveBlock(app, moved.id, { start: '2026-12-02T14:00:00Z', end: '2026-12-02T13:00:00Z' }), /ends after it starts/);
  assert.equal(acceptPlan(app).every((b) => b.state === 'accepted'), true);
  // Something ran over: at 10:00 the bank call is still open. Re-plan places it again from now.
  clock.now = new Date('2026-12-02T10:00:00Z');
  const again = await planDay(app, { events });
  const calls = again.blocks.filter((b) => b.taskId === call.id);
  assert.equal(calls.length, 2, 'the past block stays, a new one is placed');
  assert.ok(calls.some((b) => b.start >= '2026-12-02T10:00:00.000Z'));
  assert.equal(again.blocks.filter((b) => b.taskId === report.id).length, 1);
  assert.equal(planView(app).day, '2026-12-02');
});

test('T207c plan my day: what does not fit is listed, and the window follows Your day work hours', async (t) => {
  const { app } = setup(t, '2026-12-02T16:30:00Z');
  app.planner!.addTask({ title: 'Prepare the presentation', dueAt: '2026-12-02T18:00:00Z' });
  const p = await planDay(app, { events: async () => [] });
  assert.equal(p.blocks.length, 0);
  assert.equal(p.unplaced[0].title, 'Prepare the presentation');
  assert.equal(planView(app).unplaced.length, 1, 'kept with the day');
  app.settings.update({ myDay: { preset: 'custom', week: Array.from({ length: 7 }, () => ({ work: { from: '12:00', to: '20:00' }, sleep: null })), quietFollowsSleep: true, learn: true, source: 'settings', updatedAt: '' } } as never);
  assert.equal(workWindow(app, '2026-12-02').to.toISOString(), '2026-12-02T20:00:00.000Z');
  const q = await planDay(app, { events: async () => [] });
  assert.equal(q.blocks.length, 1);
});

// ---------------------------------------------------------------- 14 evening wrap-up

test('T207c wrap-up: off by default; at its time it goes out once (not during do not disturb); Tomorrow, Later, Drop, Undo, a journal line', async (t) => {
  const { app, clock } = setup(t, '2026-12-02T19:00:00Z');
  const pl = app.planner!;
  const done = pl.addTask({ title: 'Pay rent', dueAt: '2026-12-02T10:00:00Z' });
  pl.updateTask(done.id, { status: 'done' });
  const a = pl.addTask({ title: 'Email Sam', dueAt: '2026-12-02T15:00:00Z' });
  const b = pl.addTask({ title: 'Fix the gate', dueAt: '2026-12-01T09:00:00.000Z' });
  const c = pl.addTask({ title: 'Old idea', dueAt: '2026-12-02T12:00:00.000Z' });
  assert.equal(wrapDue(app), false, 'opt-in');
  app.settings.update({ dayFlow: { ...DEFAULT_DAY_FLOW, wrap: { on: true, at: '20:00', apps: true } } } as never);
  assert.equal(wrapDue(app), false, 'before its time');
  clock.now = new Date('2026-12-02T20:05:00Z');
  setDnd(app, 30);
  assert.equal(wrapDue(app), false, 'do not disturb makes it wait');
  setDnd(app, false);
  assert.equal(wrapDue(app), true);
  assert.equal(wrapDue(app), false, 'once a day');
  const msg = app.store.messages(ownChat(app)!.id).at(-1)!;
  assert.match(msg.content, /evening wrap-up: 1 done today, 3 still open/);
  assert.equal(msg.meta?.wrapUp, '2026-12-02');
  const w = wrapUp(app);
  assert.deepEqual(w.done.map((x) => x.title), ['Pay rent']);
  assert.deepEqual(w.open.map((x) => x.title), ['Fix the gate', 'Old idea', 'Email Sam']);
  chooseWrap(app, a.id, 'tomorrow');
  assert.equal(pl.task(a.id)!.dueAt, '2026-12-03T15:00:00.000Z', 'tomorrow, same time');
  chooseWrap(app, b.id, 'later');
  assert.equal(pl.task(b.id)!.dueAt, null);
  chooseWrap(app, c.id, 'drop');
  assert.equal(pl.task(c.id), undefined);
  const back = chooseWrap(app, c.id, 'undo');
  const again = back.open.find((x) => x.title === 'Old idea')!;
  assert.equal(again.choice, null);
  assert.equal(pl.task(again.taskId)!.dueAt, '2026-12-02T12:00:00.000Z', 'made again as it was');
  chooseWrap(app, b.id, 'undo');
  assert.equal(pl.task(b.id)!.dueAt, '2026-12-01T09:00:00.000Z');
  assert.throws(() => wrapLine(app, '  '), /Write a line/);
  const lined = wrapLine(app, 'A calm day. The gate can wait.');
  assert.equal(journalFor(app).get(lined.journalId!)!.text, 'A calm day. The gate can wait.');
});

test('T207c wrap-up from a chat app: /wrap lists, takes "1 tomorrow 2 later" and "note …"', async (t) => {
  const { app } = setup(t, '2026-12-02T20:00:00Z');
  const pl = app.planner!;
  const a = pl.addTask({ title: 'Email Sam', dueAt: '2026-12-02T15:00:00Z' });
  const b = pl.addTask({ title: 'Fix the gate', dueAt: '2026-12-02T16:00:00Z' });
  const list = wrapCommand(app, '');
  assert.match(list, /Still open:\n1\. Email Sam\n2\. Fix the gate/);
  const r = wrapCommand(app, '1 tomorrow 2 later');
  assert.match(r, /1\. Email Sam: tomorrow\n2\. Fix the gate: later/);
  assert.equal(pl.task(b.id)!.dueAt, null);
  assert.ok(pl.task(a.id)!.dueAt!.startsWith('2026-12-03'));
  assert.match(wrapCommand(app, 'note good day'), /Saved in your journal/);
  assert.match(wrapCommand(app, 'gibberish'), /Send \/wrap 1 tomorrow/);
});

// ---------------------------------------------------------------- the tick and her tools

test('T207c the tick: only the main companion, focus end, the wrap-up', async (t) => {
  const { app, clock } = setup(t, '2026-12-02T20:00:00Z');
  app.settings.update({ dayFlow: { ...DEFAULT_DAY_FLOW, wrap: { on: true, at: '20:00', apps: false } } } as never);
  startFocus(app, { what: 'reading', minutes: 5 });
  clock.now = new Date('2026-12-02T20:06:00Z');
  app.companionId = 'c2';
  dayTick(app);
  assert.equal(waitingFocus(app).length, 0, 'another companion does nothing');
  assert.equal(wrapUp(app).sentAt, null);
  app.companionId = 'main';
  dayTick(app);
  assert.equal(waitingFocus(app).length, 1, 'the block ended and she asked');
  assert.ok(wrapUp(app).sentAt);
});

test('T207c her tools: capture, focus, do not disturb, plan my day and the wrap-up from chat', async (t) => {
  const { app } = setup(t);
  const tools = new Map(createDayTools(() => app).map((x) => [x.spec.name, x]));
  const ctx = { workspaceDir: app.dataDir, signal: AbortSignal.timeout(5000), sandbox: app.sandbox };
  assert.match(await tools.get('capture')!.run({ action: 'add', text: 'ask about the lease' }, ctx), /Captured #1/);
  assert.match(await tools.get('capture')!.run({ action: 'list' }, ctx), /#1 \(chat\) ask about the lease/);
  assert.match(await tools.get('focus')!.run({ action: 'start', what: 'taxes', minutes: 50 }, ctx), /started: "taxes" for 50 min/);
  assert.match(await tools.get('do_not_disturb')!.run({ action: 'status' }, ctx), /on \(focus: taxes\)/);
  assert.match(await tools.get('do_not_disturb')!.run({ action: 'on', until: 'morning' }, ctx), /on \(manual\)/);
  assert.match(await tools.get('do_not_disturb')!.run({ action: 'off' }, ctx), /off/);
  await assert.rejects(tools.get('focus')!.run({ action: 'start', minutes: 999 }, ctx), /5 to 240/);
  app.planner!.addTask({ title: 'Pay the invoice', priority: 'high' });
  assert.match(await tools.get('plan_my_day')!.run({ action: 'plan' }, ctx), /Pay the invoice/);
  assert.match(await tools.get('wrap_up')!.run({ action: 'show' }, ctx), /Evening wrap-up/);
});
