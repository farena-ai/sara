// T151: the T76 leftovers. With Your day set, the defaults that still went by the clock follow it: the
// planner's "tonight" / "this morning", her own follow-up slots, kids' bedtime defaults, the family
// screen's night dimming and the weekly review / her weekly check-in times. Only defaults move: a time
// the person picked stays exactly as picked, and without a day everything is as before.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Agenda } from '../src/agenda.ts';
import { OwnerAuth } from '../src/auth.ts';
import { bandDefaults, BAND_DEFAULTS, cleanChild, setFamilyRuntime } from '../src/family.ts';
import { DEFAULT_PREFS, FamilyScreens, inDim } from '../src/family-screen.ts';
import { herWeekPrefs, herWeekTick, saveHerWeekPrefs } from '../src/her-week.ts';
import { dayWordTimes, followUpMinute, kidBedtimeFor, presetWeek, screenDimFor, weeklyTimeFor, type DayPlan, type MyDay } from '../src/my-day.ts';
import { parseWhen } from '../src/planner.ts';
import { reviewSettings, reviewTime } from '../src/review.ts';
import { createSaraServer } from '../src/server.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';

const TZ = 'America/Chicago';
// Tuesday 2026-12-01, CST (UTC-6).
const at = (hm: string, day = '01') => new Date(`2026-12-${day}T${hm}:00-06:00`);
const local = (d: Date | null) => (d ? new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(d) : null);
const day = (preset: 'day' | 'evening' | 'night'): MyDay => ({ preset, week: presetWeek(preset), quietFollowsSleep: true, learn: true, source: 'settings', updatedAt: '2026-11-29T00:00:00Z' });
/** Up at 5, in bed at 9 pm, every day. */
const early = (): MyDay => ({ ...day('day'), preset: 'custom', week: Array.from({ length: 7 }, (_, i): DayPlan => ({ work: i % 6 ? { from: '06:00', to: '14:00' } : null, sleep: { from: '21:00', to: '05:00' } })) });
const S = (myDay?: MyDay) => ({ timeZone: TZ, ...(myDay ? { myDay } : {}) });

function rig(t: TestContext, now = at('12:00')) {
  const { dir, cleanup } = tempDir();
  const clock = { now };
  const app = makeApp(dir, clock);
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Frank', timeZone: TZ });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app, clock, dir };
}

test('T151 planner words: "tonight" and "this morning" follow their day; the clock without one', () => {
  const when = (s: ReturnType<typeof S>, words: string, now: Date) => local(parseWhen(words, now, TZ, { dateOnlyHour: 9, dayWords: dayWordTimes(s, now) }));
  // No day: the old clock hours.
  assert.equal(dayWordTimes(S(), at('12:00')), null);
  assert.equal(when(S(), 'tonight', at('12:00')), 'Tue 20:00');
  assert.equal(when(S(), 'this morning', at('06:00')), 'Tue 09:00');
  assert.equal(when(S(), 'this afternoon', at('06:00')), 'Tue 15:00', '"afternoon" is not "noon"');
  assert.equal(when(S(), 'today noon', at('06:00')), 'Tue 12:00');
  // An ordinary day gives the same words as the clock.
  assert.deepEqual([when(S(day('day')), 'this morning', at('08:00')), when(S(day('day')), 'this afternoon', at('08:00')), when(S(day('day')), 'tonight', at('08:00'))], ['Tue 09:00', 'Tue 15:00', 'Tue 20:00']);
  // Up at 5, in bed at 9 pm: "tonight" is 6 pm, "this morning" 7 am.
  assert.equal(when(S(early()), 'tonight', at('12:00')), 'Tue 18:00');
  assert.equal(when(S(early()), 'this morning', at('05:30')), 'Tue 07:00');
  // A night worker at 3 am (up since 4 pm Monday, bed at 8 am): "tonight" is before bed, not 8 pm Tuesday.
  assert.equal(when(S(day('night')), 'tonight', at('03:10')), 'Tue 05:00');
  // Asleep at 11 am: the words are about the waking stretch that starts at 4 pm.
  assert.equal(when(S(day('night')), 'this morning', at('11:00')), 'Tue 18:00');
  assert.equal(when(S(day('night')), 'this evening', at('11:00')), 'Wed 05:00');
  // A time they say is theirs.
  assert.equal(when(S(day('night')), 'tonight 9', at('03:10')), 'Tue 21:00');
  assert.equal(when(S(day('night')), 'tomorrow', at('03:10')), 'Wed 09:00');
});

test('T151 her follow-ups: reminder and "how did it go" slots follow their day (10:00 and 19:00 without one)', async (t) => {
  const { app, clock } = rig(t, new Date('2026-11-01T12:00:00Z'));
  app.settings.update({ proactive: { maxPerDay: 2, minGapHours: 1, quietStart: 23, quietEnd: 7 } });
  const agenda = new Agenda(app, app.store.db);
  app.agenda = agenda;
  agenda.update({ enabled: true });
  const conv = app.store.createConversation({ channelKey: 'home' });
  const plan = (content: string) => {
    const m = app.store.addMessage(conv.id, 'user', content);
    app.store.markDirectOwnerMessage(m.id);
    return agenda.planFromMessage(app.store.getConversation(conv.id)!, m).items[0];
  };
  const clock0 = clock.now;
  const a = plan('My interview at Acme is November 5');
  assert.ok(a, 'planned');
  assert.equal(local(new Date(a.dueAt)), 'Thu 19:00', 'no day: the clock slot');
  // Up at 5, in bed at 9 pm: four hours before bed.
  app.settings.update({ myDay: early() });
  clock.now = new Date(clock0.getTime() + 1000);
  const b = plan('My dentist appointment is November 12');
  assert.ok(b, 'planned');
  assert.equal(local(new Date(b.dueAt)), 'Thu 17:00');
  // Minutes from midnight, run into the next date for a night worker (bed at 8 am the next day).
  assert.equal(followUpMinute(S(), 4, 'ask'), null);
  assert.equal(followUpMinute(S(day('day')), 4, 'ask'), 19 * 60);
  assert.equal(followUpMinute(S(day('day')), 4, 'remind'), 10 * 60);
  assert.equal(followUpMinute(S(day('night')), 4, 'remind'), 19 * 60);
  assert.equal(followUpMinute(S(day('night')), 4, 'ask'), 28 * 60);
});

test('T151 weekly review: left at 18:00 it follows their day; a picked time stays exactly as picked', async (t) => {
  const { app, clock, dir } = rig(t);
  // No day: 18:00 as always.
  assert.equal(reviewTime(app), '18:00');
  // Evenings (up at 9, bed at 1 am): Sunday's review five hours before bed.
  app.settings.update({ myDay: day('evening') });
  assert.equal(reviewTime(app), '20:00');
  // A night worker's bedtime is the next morning: two hours after getting up instead.
  app.settings.update({ myDay: day('night') });
  assert.equal(weeklyTimeFor(app.settings.get(), '18:00', '18:00', 0, 300), '18:00');
  assert.equal(weeklyTimeFor(S(early()), '18:00', '18:00', 0, 300), '16:00');
  // Picked: kept, whatever the day says (a different time, or 18:00 chosen on purpose).
  assert.equal(weeklyTimeFor(S(day('evening')), '07:30', '18:00', 0, 300), '07:30');
  assert.equal(weeklyTimeFor(S(day('evening')), '18:00', '18:00', 0, 300, true), '18:00');

  // Through Settings: the shown time comes back with every save and is not taken as a pick.
  app.settings.update({ myDay: day('evening') });
  const auth = new OwnerAuth(dir, () => clock.now);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') } as never);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, body?: unknown) => (await fetch(`${base}/api/review`, { method, headers: { authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json();
  let r = await call('GET');
  assert.deepEqual([r.time, r.timeFollowsDay], ['20:00', true]);
  r = await call('PUT', { enabled: true, day: 0, time: '20:00' });
  assert.deepEqual([r.enabled, r.time, r.timeFollowsDay], [true, '20:00', true]);
  assert.equal(app.settings.get().weeklyReview?.time, '18:00', 'the default is not written over');
  assert.equal(app.settings.get().weeklyReview?.timeSet, undefined);
  r = await call('PUT', { enabled: true, day: 0, time: '21:15' });
  assert.deepEqual([r.time, r.timeFollowsDay], ['21:15', false]);
  // A new day later never moves the picked time.
  app.settings.update({ myDay: early() });
  assert.equal(reviewTime(app), '21:15');
  assert.equal(reviewSettings(app).timeSet, true);
  r = await call('GET');
  assert.deepEqual([r.time, r.timeFollowsDay], ['21:15', false]);
});

test('T151 her weekly check-in: 17:00 follows their day until a time is picked; the tick goes at it', (t) => {
  const { app, clock } = rig(t);
  assert.deepEqual([herWeekPrefs(app).time, herWeekPrefs(app).timeFollowsDay], ['17:00', false]);
  app.settings.update({ myDay: day('evening') });
  assert.deepEqual([herWeekPrefs(app).time, herWeekPrefs(app).timeFollowsDay], ['19:00', true]);
  // Saving the shown time (with another change) keeps it following.
  saveHerWeekPrefs(app, { on: true, day: 0, time: '19:00' });
  assert.equal(herWeekPrefs(app).timeFollowsDay, true);
  // The weekly slot is at the moved time: 18:30 on Sunday is still before it, 19:05 sends.
  clock.now = new Date('2026-11-28T18:00:00Z'); // Saturday: a fresh look never sends
  assert.equal(herWeekTick(app, clock.now), undefined);
  clock.now = new Date('2026-11-30T00:30:00Z'); // Sunday 18:30 CST
  assert.equal(herWeekTick(app, clock.now), undefined, 'not yet at 18:30');
  clock.now = new Date('2026-11-30T01:05:00Z'); // Sunday 19:05 CST
  assert.ok(herWeekTick(app, clock.now), 'sent at their 19:00');
  // Picked: kept.
  saveHerWeekPrefs(app, { time: '10:00' });
  app.settings.update({ myDay: day('night') });
  assert.deepEqual([herWeekPrefs(app).time, herWeekPrefs(app).timeFollowsDay], ['10:00', false]);
});

test('T151 kids: band bedtimes move with the parent\'s wake time (at most an hour); saved bedtimes never move', (t) => {
  t.after(() => setFamilyRuntime({ day: undefined }));
  const now = at('12:00');
  // No day, an ordinary day, or a night worker: the band defaults as they were.
  assert.deepEqual(kidBedtimeFor(S(), BAND_DEFAULTS['under-8'].bedtime), { from: '19:30', to: '07:00' });
  assert.deepEqual(kidBedtimeFor(S(day('day')), BAND_DEFAULTS['under-8'].bedtime), { from: '19:30', to: '07:00' });
  assert.deepEqual(kidBedtimeFor(S(day('night')), BAND_DEFAULTS['8-12'].bedtime), { from: '20:30', to: '07:00' });
  // Up at 5: an hour earlier (capped).
  let owner = S(early());
  setFamilyRuntime({ day: () => owner });
  assert.deepEqual(bandDefaults()['under-8'].bedtime, { from: '18:30', to: '06:00' });
  assert.deepEqual(bandDefaults()['13-17'].bedtime, { from: '21:30', to: '05:30' });
  assert.equal(bandDefaults()['8-12'].minutesPerDay, BAND_DEFAULTS['8-12'].minutesPerDay, 'only the bedtime moves');
  // A new profile starts from the moved default; a bedtime the parent gives is kept as given.
  const fresh = cleanChild({ band: 'under-8' }, now);
  assert.deepEqual(fresh.bedtime, { from: '18:30', to: '06:00' });
  const given = cleanChild({ band: 'under-8', bedtime: { from: '19:30', to: '07:00' } }, now);
  assert.deepEqual(given.bedtime, { from: '19:30', to: '07:00' });
  // A saved profile keeps its bedtime when the parent's day changes later (an edit of something else too).
  owner = S(day('day'));
  assert.deepEqual(cleanChild({ minutesPerDay: 30 }, now, fresh).bedtime, { from: '18:30', to: '06:00' });
  assert.deepEqual(cleanChild({ minutesPerDay: 30 }, now, given).bedtime, { from: '19:30', to: '07:00' });
  // Off stays off.
  assert.equal(cleanChild({ band: 'under-8', bedtime: null }, now).bedtime, null);
});

test('T151 family screen: default dim hours follow the parent\'s night; picked hours stay', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  let owner = S(early());
  const now = at('19:30');
  const screens = new FamilyScreens(join(dir, 'family-screens.json'), () => now, () => screenDimFor(owner));
  const { code } = screens.code('Kitchen');
  const { screen } = screens.pair(code, '127.0.0.1')!;
  assert.deepEqual(DEFAULT_PREFS.dimFrom + '-' + DEFAULT_PREFS.dimTo, '21:00-06:30');
  // Bed at 9 pm, up at 5: dims from 7 pm to 4:30.
  assert.deepEqual([screen.prefs.dimFrom, screen.prefs.dimTo, screen.prefs.dimFollowsDay], ['19:00', '04:30', true]);
  assert.equal(inDim(screens.list()[0].prefs, now, TZ), true, 'dim at 7:30 pm');
  // An ordinary day gives the old default; a day sleeper keeps it (the house is up then); no day: the default.
  assert.deepEqual(screenDimFor(S(day('day'))), { from: '21:00', to: '06:30' });
  assert.equal(screenDimFor(S(day('night'))), null);
  assert.equal(screenDimFor(S()), null);
  // Saving the shown hours with another change keeps them following.
  screens.update(screen.id, { dimFrom: '19:00', dimTo: '04:30', talk: false });
  owner = S(day('evening'));
  let v = screens.list()[0];
  assert.deepEqual([v.prefs.dimFrom, v.prefs.dimTo, v.prefs.talk, v.prefs.dimFollowsDay], ['23:00', '08:30', false, true]);
  // Picking one end keeps both as shown then, for good.
  screens.update(screen.id, { dimFrom: '22:00', dimTo: '08:30' });
  owner = S(early());
  v = screens.list()[0];
  assert.deepEqual([v.prefs.dimFrom, v.prefs.dimTo, v.prefs.dimSet, v.prefs.dimFollowsDay], ['22:00', '08:30', true, undefined]);
  // Never dims (both empty) stays never.
  screens.update(screen.id, { dimFrom: '', dimTo: '' });
  assert.deepEqual([screens.list()[0].prefs.dimFrom, screens.list()[0].prefs.dimTo], ['', '']);
});
