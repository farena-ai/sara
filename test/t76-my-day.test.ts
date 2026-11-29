// T76: the person's own day. A night worker who told her so gets no "you're up late" from the time line
// to the model, greetings follow their wake time, quiet hours follow their sleep, a stated schedule is
// learned (and only a plain statement of their own), and every companion of the person goes by it.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { callRules } from '../src/calls.ts';
import { runTurn } from '../src/chat.ts';
import { CompanionSettings } from '../src/companions.ts';
import { proactiveSettings, quietNow } from '../src/life.ts';
import { briefingTimeFor, cleanMyDay, dayNote, dayStartHour, dayView, greetingKeyFor, hearDay, presetWeek, type MyDay } from '../src/my-day.ts';
import { parseWhen } from '../src/planner.ts';
import { WorkingStyle } from '../src/working-style.ts';
import { makeApp, tempDir, text } from './helpers.ts';

const TZ = 'America/Chicago';
// Tuesday 2026-12-01, CST (UTC-6).
const at = (hm: string, day = '01') => new Date(`2026-12-${day}T${hm}:00-06:00`);
const night = (): MyDay => ({ preset: 'night', week: presetWeek('night'), quietFollowsSleep: true, learn: true, source: 'settings', updatedAt: '2026-11-29T00:00:00Z' });

function rig(t: TestContext, now = at('03:10')) {
  const { dir, cleanup } = tempDir();
  const clock = { now };
  const app = makeApp(dir, clock);
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Frank', timeZone: TZ, disclosureAcceptedAt: clock.now.toISOString() });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const say = async (conv: { id: string }, line: string) => {
    app.script.push(text('ok'));
    for await (const _ of runTurn(app, conv.id, line, new AbortController().signal, {} as never)) void _;
    return app.requests.at(-1)!.messages.filter((m) => m.role === 'system').map((m) => String(m.content)).join('\n');
  };
  return { app, clock, say, dir };
}

test('T76 time line: a night worker at 3:10 am is in the middle of his workday, never "late"', async (t) => {
  const { app, say } = rig(t);
  app.settings.update({ myDay: night() });
  const conv = app.store.createConversation();
  const sys = await say(conv, 'quick question about the inventory sheet');
  assert.match(sys, /\[Now: Tue, Dec 1, 2026, 3:10 AM CST \(America\/Chicago\)\. It is 3:10 AM; Frank works nights, so this is the middle of Frank's workday\. Go by Frank's day, not the clock/);
  assert.doesNotMatch(sys, /middle of the night|very sleepy|up late|late for Frank|late evening/i, 'nothing implies he should be asleep');
  assert.match(sys, /You keep Frank's hours, so it feels like/, 'her own day moves with his');
});

test('T76 time line: inside his own sleep hours it is late for him; a day person at 3 am gets the clock caution only when unknown', (t) => {
  const { app } = rig(t);
  const s = () => app.settings.get();
  app.settings.update({ myDay: night() });
  assert.match(dayNote(s(), at('11:00'))!, /inside Frank's usual sleep hours \(8:00 AM to 4:00 PM\), so it is late for Frank/);
  assert.match(dayNote(s(), at('17:30'))!, /Frank got up around 4:00 PM, so this is Frank's morning/);
  app.settings.update({ myDay: undefined });
  assert.match(dayNote(s(), at('03:10'))!, /work and sleep hours are not known: do not assume this hour is late/);
  assert.equal(dayNote(s(), at('14:00')), undefined, 'daytime without a day: nothing extra');
});

test('T76 greetings: "morning" when a night worker gets up at 4 pm; the clock without a day', (t) => {
  const { app } = rig(t);
  const s = () => app.settings.get();
  assert.equal(greetingKeyFor(s(), at('16:30')), 'afternoon', 'no day set: the clock');
  assert.equal(greetingKeyFor(s(), at('03:10')), 'late');
  app.settings.update({ myDay: night() });
  assert.equal(greetingKeyFor(s(), at('16:30')), 'morning');
  assert.equal(greetingKeyFor(s(), at('23:00')), 'afternoon');
  assert.equal(greetingKeyFor(s(), at('03:10')), 'evening', 'deep into his waking day');
  assert.equal(greetingKeyFor(s(), at('10:00')), 'late', 'awake in his own sleep hours');
  assert.equal(dayView(s(), at('03:10'))!.atWork, true);
  // The briefing left at its default time comes after he wakes; one he chose stays.
  assert.equal(briefingTimeFor(s(), '07:30', '07:30', at('12:00')), '16:30');
  assert.equal(briefingTimeFor(s(), '06:00', '07:30', at('12:00')), '06:00');
  // A reminder with only a date: an hour after he gets up.
  assert.equal(dayStartHour(s(), at('12:00')), 17);
  assert.equal(parseWhen('2026-12-03', at('12:00'), TZ, { dateOnlyHour: dayStartHour(s(), at('12:00')) })!.toISOString(), '2026-12-03T23:00:00.000Z');
});

test('T76 quiet hours follow his sleep: messages and calls wait in the daytime, not at night', (t) => {
  const { app, clock } = rig(t, at('23:00'));
  assert.equal(quietNow(app), true, 'default quiet hours 22 to 9 without a day');
  app.settings.update({ myDay: night(), calls: { enabled: true } });
  assert.equal(quietNow(app), false, 'his workday: she may write');
  const p = proactiveSettings(app);
  assert.deepEqual([p.quietStart, p.quietEnd], [8, 16]);
  assert.deepEqual([proactiveSettings(app, { saved: true }).quietStart, proactiveSettings(app, { saved: true }).quietEnd], [22, 9], 'the saved values stay for Settings');
  clock.now = at('11:00');
  assert.equal(quietNow(app), true, 'his sleep: she waits');
  assert.deepEqual([callRules(app).quietStart, callRules(app).quietEnd], ['08:00', '16:00']);
  assert.equal(callRules(app, { saved: true }).quietStart, '22:00');
  app.settings.update({ myDay: { ...night(), quietFollowsSleep: false } });
  assert.equal(quietNow(app), false, 'switched off: her own quiet hours (22 to 9) again');
});

test('T76 hearing a schedule: plain statements only', () => {
  assert.equal(hearDay('I work nights, so I sleep during the day.')?.preset, 'night');
  assert.equal(hearDay("I'm a night shift nurse")?.preset, 'night');
  assert.equal(hearDay("I'm on the night shift this month")?.preset, 'night');
  assert.deepEqual(hearDay('My shift is 11pm to 7am')?.work, { from: '23:00', to: '07:00' });
  assert.deepEqual(hearDay('I work from 22:00 to 06:00')?.work, { from: '22:00', to: '06:00' });
  assert.deepEqual(hearDay('I usually go to bed at 8am')?.sleep, { from: '08:00' });
  for (const no of ['Do you work nights?', 'My brother works nights.', 'I worked late last night.', "I don't work nights anymore.", 'If I work nights next week, remind me.', 'The weather is nice today.']) assert.equal(hearDay(no), null, no);
});

test('T76 learning: "I work nights" from his own chat is saved as his day and acknowledged once', async (t) => {
  const { app, say } = rig(t, at('03:10'));
  app.workingStyle = new WorkingStyle(app, app.store.db);
  const priv = app.store.createConversation({ private: true });
  app.workingStyle.learnFrom(priv, app.store.addMessage(priv.id, 'user', 'I work nights.'), {});
  assert.equal(app.settings.get().myDay, undefined, 'a private chat teaches nothing');
  const conv = app.store.createConversation();
  const sys = await say(conv, 'I work nights, so I sleep during the day.');
  const d = app.settings.get().myDay!;
  assert.equal(d.preset, 'night');
  assert.equal(d.source, 'said');
  assert.equal(d.said!.what.startsWith('works nights'), true);
  assert.doesNotMatch(JSON.stringify(d), /sleep during the day/, 'the message text itself is not copied');
  assert.match(sys, /Just learned from Frank's own words: Frank works nights/);
  assert.match(sys, /middle of Frank's workday/, 'the same turn already goes by it');
  const next = await say(conv, 'ok thanks');
  assert.doesNotMatch(next, /Just learned/, 'said once');
  // Turned off in Settings: nothing more is learned.
  app.settings.update({ myDay: { ...app.settings.get().myDay!, learn: false } });
  await say(conv, 'I work days now, 9 to 5.');
  assert.equal(app.settings.get().myDay!.preset, 'night');
});

test('T76 shared: a second companion of the same person goes by the same day', (t) => {
  const { app, dir } = rig(t);
  const other = new CompanionSettings(join(dir, 'companions', 'mira'), app.settings);
  other.update({ myDay: night() } as never);
  assert.equal(app.settings.get().myDay?.preset, 'night', 'saved on the person, not on the companion');
  assert.equal(greetingKeyFor(other.get(), at('16:30')), 'morning');
});

test('T76 settings: presets, own hours for each weekday, and plain errors', () => {
  const now = at('12:00');
  const d = cleanMyDay({ preset: 'night' }, undefined, now);
  assert.equal(d.week.length, 7);
  assert.equal(d.week[5].work, null, 'Friday night off');
  const week = presetWeek('day');
  week[6] = { work: { from: '20:00', to: '04:00' }, sleep: { from: '05:00', to: '13:00' } };
  const c = cleanMyDay({ preset: 'custom', week }, d, now);
  assert.deepEqual(c.week[6].work, { from: '20:00', to: '04:00' });
  assert.throws(() => cleanMyDay({ preset: 'custom', week: week.slice(0, 3) }, d, now), /seven days/);
  assert.throws(() => cleanMyDay({ preset: 'custom', week: week.map((x) => ({ ...x, work: { from: '9', to: '17:00' } })) }, d, now), /times like 22:00/);
  assert.throws(() => cleanMyDay({ preset: 'weekends' }, d, now), /Unknown day/);
  assert.equal(cleanMyDay({ preset: 'none' }, d, now).preset, 'none');
});

test('T76 route: GET and PUT /api/my-day for the owner and a member in their own space; never the demo', async (t) => {
  const { OwnerAuth } = await import('../src/auth.ts');
  const { createSaraServer } = await import('../src/server.ts');
  const { ROOT } = await import('./helpers.ts');
  for (const mode of ['owner', 'member', 'demo', 'child'] as const) {
    const { app, dir } = rig(t, at('16:30'));
    if (mode === 'child') (app as { member?: unknown }).member = { child: () => true };
    const auth = new OwnerAuth(dir);
    const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), ...(mode === 'demo' ? { demo: true } : {}), ...(mode === 'member' ? { spaceId: 'm1', member: { record: () => ({ id: 'm1', name: 'Frank', status: 'active', limits: { voice: true, pictures: true } }), apps: () => [app], deleteSelf: async () => {} } } : {}) } as never);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    t.after(async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    const api = async (method: string, body?: unknown) => {
      const res = await fetch(`${base}/api/my-day`, { method, headers: { Origin: base, authorization: `Bearer ${auth.newToken}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
    };
    if (mode === 'demo') {
      assert.equal((await api('PUT', { preset: 'night' })).status, 403);
      continue;
    }
    if (mode === 'child') {
      assert.equal((await api('GET')).status, 200, 'a child reads its day');
      assert.equal((await api('PUT', { preset: 'night' })).status, 403, 'a child cannot change it');
      continue;
    }
    const before = await api('GET');
    assert.equal(before.status, 200, mode);
    assert.equal(before.body.day, null);
    assert.equal(before.body.greetingKey, 'afternoon');
    const put = await api('PUT', { preset: 'night' });
    assert.equal(put.status, 200, mode);
    assert.equal(put.body.day.preset, 'night');
    assert.equal(put.body.greetingKey, 'morning', 'he just got up');
    assert.equal((await api('PUT', { preset: 'custom', week: [1, 2] })).status, 400);
  }
});
