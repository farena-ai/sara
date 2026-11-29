// T81: Your day in more languages and in more places. A schedule is learned from plain statements in
// Spanish, French, German, Brazilian Portuguese and Italian (with the same exclusions as English), the
// Home Assistant morning window follows the wake time, the Working style "hours" item is told in their own
// day, and the remaining clock-only places (her day, package and trim notes, "every morning" automations,
// Get started routines) go by it too.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { draftFromWords, automationsFor } from '../src/automations.ts';
import { runTurn } from '../src/chat.ts';
import { applyPack } from '../src/get-started.ts';
import { awakeNow, dayClockWords, hearDay, hoursPart, morningWindowFor, presetWeek, wakeToday, type MyDay } from '../src/my-day.ts';
import { cleanPresence, DEFAULT_PRESENCE, morningTodayView, morningWindow, PresenceWorker } from '../src/presence.ts';
import { HOME_VAULT } from '../src/tools/home.ts';
import { WorkingStyle } from '../src/working-style.ts';
import { makeApp, ROOT, tempDir, text } from './helpers.ts';

const TZ = 'America/Chicago';
// Tuesday 2026-12-01, CST (UTC-6).
const at = (hm: string, day = '01') => new Date(`2026-12-${day}T${hm}:00-06:00`);
const dayOf = (p: 'night' | 'day'): MyDay => ({ preset: p, week: presetWeek(p), quietFollowsSleep: true, learn: true, source: 'settings', updatedAt: '2026-11-29T00:00:00Z' });

function rig(t: TestContext, now = at('03:10')) {
  const { dir, cleanup } = tempDir();
  const clock = { now };
  const app = makeApp(dir, clock);
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1/v1' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Frank', timeZone: TZ, disclosureAcceptedAt: clock.now.toISOString() });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app, clock, dir };
}

test('T81 hearing: Spanish', () => {
  assert.equal(hearDay('Trabajo de noche, así que duermo de día.')?.preset, 'night');
  assert.equal(hearDay('Hago el turno de noche en el hospital.')?.preset, 'night');
  assert.equal(hearDay('Soy enfermera de noche.')?.preset, 'night');
  assert.deepEqual(hearDay('Mi turno es de 23 a 7.')?.work, { from: '23:00', to: '07:00' });
  assert.deepEqual(hearDay('Trabajo de 11 de la noche a 7 de la mañana.')?.work, { from: '23:00', to: '07:00' });
  assert.deepEqual(hearDay('Trabajo de 10 pm a 6 am.')?.work, { from: '22:00', to: '06:00' });
  assert.deepEqual(hearDay('Entro a las 22 y salgo a las 6.')?.work, { from: '22:00', to: '06:00' });
  assert.deepEqual(hearDay('Me levanto a las 4 de la tarde.')?.sleep, { to: '16:00' });
  assert.deepEqual(hearDay('Trabajo de noche de domingo a jueves.')?.days, [0, 1, 2, 3, 4]);
  assert.equal(hearDay('Trabajo por las tardes.')?.preset, 'evening');
  for (const no of ['¿Trabajas de noche?', 'Mi hermano trabaja de noche.', 'No trabajo de noche.', 'Mi trabajo de noche es duro.', 'Antes trabajaba de noche.', 'Mañana trabajo de noche.', 'Esta noche trabajo de 22 a 6.', 'Quizás trabajo de noche el mes que viene.', 'Mi madre dice que trabajo de noche.', 'Si trabajo de noche, avísame.', 'Trabajo en un proyecto de 2 a 3 semanas.']) assert.equal(hearDay(no), null, no);
});

test('T81 hearing: French', () => {
  assert.equal(hearDay('Je travaille de nuit.')?.preset, 'night');
  assert.equal(hearDay('Je fais les nuits à l’usine.')?.preset, 'night');
  assert.deepEqual(hearDay('Je travaille de 22h à 6h.')?.work, { from: '22:00', to: '06:00' });
  assert.deepEqual(hearDay('Mon service est de 23h30 à 7h30.')?.work, { from: '23:30', to: '07:30' });
  assert.deepEqual(hearDay('Je me couche à 8h du matin.')?.sleep, { from: '08:00' });
  assert.deepEqual(hearDay('Je me lève à 16h.')?.sleep, { to: '16:00' });
  for (const no of ['Tu travailles de nuit ?', 'Mon frère travaille de nuit.', 'Je ne travaille plus de nuit.', "Je n'ai jamais travaillé de nuit.", 'Avant, je travaillais de nuit.', 'Peut-être que je travaille de nuit la semaine prochaine.', 'Ce soir je travaille de 22h à 6h.', 'Il dit que je travaille de nuit.']) assert.equal(hearDay(no), null, no);
});

test('T81 hearing: German', () => {
  assert.equal(hearDay('Ich arbeite nachts.')?.preset, 'night');
  assert.equal(hearDay('Ich habe Nachtschicht.')?.preset, 'night');
  assert.equal(hearDay('Ich bin Nachtschwester.')?.preset, 'night');
  assert.deepEqual(hearDay('Ich arbeite am Wochenende nachts.')?.days, [0, 6]);
  assert.deepEqual(hearDay('Ich arbeite von 23 bis 7 Uhr.')?.work, { from: '23:00', to: '07:00' });
  assert.deepEqual(hearDay('Meine Schicht geht von 22 Uhr abends bis 6 Uhr morgens.')?.work, { from: '22:00', to: '06:00' });
  assert.deepEqual(hearDay('Ich stehe um 16 Uhr auf.')?.sleep, { to: '16:00' });
  assert.equal(hearDay('Ich habe Spätschicht.')?.preset, 'evening');
  for (const no of ['Arbeitest du nachts?', 'Mein Bruder arbeitet nachts.', 'Ich arbeite nicht nachts.', 'Ich arbeite nie nachts.', 'Früher habe ich nachts gearbeitet.', 'Vielleicht arbeite ich nachts.', 'Ich arbeite heute nachts.', 'Nächste Woche arbeite ich von 22 bis 6 Uhr.', 'Er sagt, ich arbeite nachts.', 'Wenn ich nachts arbeite, sag Bescheid.']) assert.equal(hearDay(no), null, no);
});

test('T81 hearing: Brazilian Portuguese', () => {
  assert.equal(hearDay('Trabalho à noite.')?.preset, 'night');
  assert.equal(hearDay('Eu trabalho no turno da noite.')?.preset, 'night');
  assert.equal(hearDay('Faço plantão noturno no hospital.')?.preset, 'night');
  assert.deepEqual(hearDay('Meu turno é das 22h às 6h.')?.work, { from: '22:00', to: '06:00' });
  assert.deepEqual(hearDay('Trabalho das 11 da noite às 7 da manhã.')?.work, { from: '23:00', to: '07:00' });
  assert.deepEqual(hearDay('Acordo às 16h.')?.sleep, { to: '16:00' });
  assert.deepEqual(hearDay('Vou dormir às 8h da manhã.')?.sleep, { from: '08:00' });
  for (const no of ['Você trabalha à noite?', 'Meu irmão trabalha à noite.', 'Não trabalho à noite.', 'Meu trabalho à noite é cansativo.', 'Eu trabalhava à noite.', 'Amanhã trabalho à noite.', 'Talvez eu trabalhe à noite.', 'Minha mãe diz que eu trabalho à noite.', 'Se eu trabalhar à noite, me avise.', 'Vou trabalhar das 22h às 6h.']) assert.equal(hearDay(no), null, no);
});

test('T81 hearing: Italian', () => {
  assert.equal(hearDay('Lavoro di notte.')?.preset, 'night');
  assert.equal(hearDay('Faccio il turno di notte.')?.preset, 'night');
  assert.deepEqual(hearDay('Il mio turno è dalle 23 alle 7.')?.work, { from: '23:00', to: '07:00' });
  assert.deepEqual(hearDay('Lavoro dalle 10 di sera alle 6 del mattino.')?.work, { from: '22:00', to: '06:00' });
  assert.deepEqual(hearDay('Mi sveglio alle 16.')?.sleep, { to: '16:00' });
  assert.deepEqual(hearDay('Vado a letto alle 8 di mattina.')?.sleep, { from: '08:00' });
  for (const no of ['Lavori di notte?', 'Mio fratello lavora di notte.', 'Non lavoro di notte.', 'Il mio lavoro di notte è duro.', 'Lavoravo di notte.', 'Domani lavoro di notte.', 'Forse lavoro di notte.', 'Stasera lavoro dalle 22 alle 6.', 'Se lavoro di notte, avvisami.', 'Dice che lavoro di notte.']) assert.equal(hearDay(no), null, no);
});

test('T81 learning: only her own chats, in any of the languages; never private, partner or imported chats', (t) => {
  const { app } = rig(t);
  app.workingStyle = new WorkingStyle(app, app.store.db);
  const ws = app.workingStyle;
  const priv = app.store.createConversation({ private: true });
  ws.learnFrom(priv, app.store.addMessage(priv.id, 'user', 'Trabajo de noche.'), {});
  const partner = app.store.createConversation({ partner: 'mira' });
  ws.learnFrom(partner, app.store.addMessage(partner.id, 'user', 'Ich arbeite nachts.'), {});
  const mine = app.store.createConversation();
  ws.learnFrom(mine, app.store.addMessage(mine.id, 'user', 'Je travaille de nuit.', { importedFrom: 'chatgpt' }), {});
  ws.learnFrom(mine, app.store.addMessage(mine.id, 'user', 'Mio fratello lavora di notte.'), {});
  assert.equal(app.settings.get().myDay, undefined, 'nothing learned from those');
  ws.learnFrom(mine, app.store.addMessage(mine.id, 'user', 'Meu turno é das 22h às 6h.'), {});
  const d = app.settings.get().myDay!;
  assert.equal(d.source, 'said');
  assert.deepEqual(d.week[1].work, { from: '22:00', to: '06:00' });
  assert.doesNotMatch(JSON.stringify(d), /turno/, 'the message text itself is not copied');
});

test('T81 learning: a German statement is acknowledged in the same turn', async (t) => {
  const { app } = rig(t);
  app.workingStyle = new WorkingStyle(app, app.store.db);
  const conv = app.store.createConversation();
  app.script.push(text('ok'));
  for await (const _ of runTurn(app, conv.id, 'Ich arbeite nachts.', new AbortController().signal, {} as never)) void _;
  const sys = app.requests.at(-1)!.messages.filter((m) => m.role === 'system').map((m) => String(m.content)).join('\n');
  assert.equal(app.settings.get().myDay?.preset, 'night');
  assert.match(sys, /Just learned from Frank's own words: Frank works nights/);
  assert.match(sys, /middle of Frank's workday/);
});

test('T81 Home Assistant: the morning window left at its default follows the wake time; one he chose stays', async (t) => {
  const { app, clock } = rig(t, at('07:00'));
  const s = () => app.settings.get();
  const dflt = DEFAULT_PRESENCE.morning;
  assert.deepEqual(morningWindowFor(s(), { from: '05:00', to: '11:00' }, dflt, at('07:00')), { from: '05:00', to: '11:00' }, 'no day: the default');
  app.settings.update({ myDay: dayOf('night') });
  assert.equal(wakeToday(s(), at('07:00')), '16:00');
  assert.deepEqual(morningWindowFor(s(), { from: '05:00', to: '11:00' }, dflt, at('07:00')), { from: '14:00', to: '20:00' });
  assert.deepEqual(morningWindowFor(s(), { from: '06:00', to: '09:00' }, dflt, at('07:00')), { from: '06:00', to: '09:00' }, 'his own choice stays');

  // A fake Home Assistant: the bedroom light goes on at 7 am (his work, not his morning), then at 5 pm.
  const states: Record<string, string> = { 'light.bedroom': 'off' };
  const ha = createServer((req, res) => {
    const m = /^\/api\/states\/(.+)$/.exec(req.url ?? '');
    if (m) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ entity_id: m[1], state: states[m[1]] ?? 'unknown' }));
    else res.writeHead(404).end();
  });
  await new Promise<void>((r) => ha.listen(0, '127.0.0.1', r));
  t.after(() => ha.close());
  app.settings.update({ home: { url: `http://127.0.0.1:${(ha.address() as { port: number }).port}` } });
  app.vault.set(HOME_VAULT, 'ha-token-for-tests-0123456789');
  app.store.createConversation({ title: 'Us' });
  app.settings.update({ presence: cleanPresence({ enabled: true, arrive: false, morning: { on: true, light: 'light.bedroom', from: '05:00', to: '11:00' } }, DEFAULT_PRESENCE) });
  assert.deepEqual(morningWindow(app), { from: '14:00', to: '20:00' });
  assert.deepEqual(morningTodayView(app), { morningToday: { from: '14:00', to: '20:00' } }, 'Settings shows today’s window');
  const w = new PresenceWorker(app, { write: async (kind) => `Line for ${kind}.` });
  await w.tick();
  states['light.bedroom'] = 'on';
  assert.deepEqual(await w.tick(), [], '7 am is not his morning');
  states['light.bedroom'] = 'off';
  clock.now = at('17:00');
  await w.tick();
  states['light.bedroom'] = 'on';
  assert.deepEqual((await w.tick()).map((x) => [x.kind, x.fired]), [['morning', true]], 'an hour after he got up');
  app.settings.update({ myDay: undefined });
  assert.deepEqual(morningTodayView(app), {}, 'no day: nothing extra in Settings');
});

test('T81 Working style: the "hours" she noticed are told in his own day', async (t) => {
  const { app, dir } = rig(t, at('12:00'));
  const s = () => app.settings.get();
  assert.equal(hoursPart(s(), 'night'), null, 'no day: the clock words');
  app.settings.update({ myDay: dayOf('night') });
  assert.equal(hoursPart(s(), 'night'), 'work', 'a night worker writing at 2 am is at work, not up late');
  assert.equal(hoursPart(s(), 'morning'), 'sleep');
  assert.equal(hoursPart(s(), 'evening'), 'morning', 'at 8 pm he got up four hours ago');
  app.settings.update({ myDay: dayOf('day') });
  assert.equal(hoursPart(s(), 'night'), 'sleep');
  assert.equal(hoursPart(s(), 'morning'), 'morning');
  assert.equal(hoursPart(s(), 'afternoon'), 'work');

  // The page gets it with each hours belief.
  app.settings.update({ myDay: dayOf('night') });
  app.workingStyle = new WorkingStyle(app, app.store.db);
  const conv = app.store.createConversation();
  const msg = app.store.addMessage(conv.id, 'user', 'hi');
  app.workingStyle.record({ trait: 'hours', value: 'night', domain: '', stated: false }, { messageId: msg.id, conversationId: conv.id, side: 'personal', scope: 'everywhere', scopeKey: '' });
  const { OwnerAuth } = await import('../src/auth.ts');
  const { createSaraServer } = await import('../src/server.ts');
  const auth = new OwnerAuth(dir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') } as never);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const res = await fetch(`${base}/api/working-style`, { headers: { Origin: base, authorization: `Bearer ${auth.newToken}` } });
  const body = (await res.json()) as { beliefs: { trait: string; value: string; dayPart?: string }[] };
  assert.equal(res.status, 200);
  assert.equal(body.beliefs.find((b) => b.trait === 'hours')?.dayPart, 'work');
});

test('T81 elsewhere: "every morning" automations, Get started routines and the wake-time gates follow his day', (t) => {
  const { app } = rig(t, at('12:00'));
  const s = () => app.settings.get();
  assert.equal(draftFromWords('every morning check my mail').trigger.kind === 'schedule' && (draftFromWords('every morning check my mail').trigger as { time: string }).time, '08:00', 'no day: 8 am');
  assert.equal(awakeNow(s(), at('12:00')), undefined, 'no day: the clock rule applies');
  app.settings.update({ myDay: dayOf('night') });
  const day = dayClockWords(s(), at('12:00'));
  assert.deepEqual(day, { morning: '17:00', evening: '03:00' });
  assert.equal((draftFromWords('every morning check my mail', day).trigger as { time: string }).time, '17:00');
  assert.equal((draftFromWords('every day at 6pm water the plants', day).trigger as { time: string }).time, '18:00', 'a time he said stays');
  assert.equal(awakeNow(s(), at('11:00')), false, 'asleep at 11 am');
  assert.equal(awakeNow(s(), at('03:10')), true, 'at work at 3 am');
  app.settings.update({ myDay: dayOf('day') });
  assert.equal(dayClockWords(s(), at('12:00'))!.evening, '18:00', 'a day worker: the old 6 pm');
  app.settings.update({ myDay: dayOf('night') });
  applyPack(app, 'household');
  const bills = automationsFor(app).list().find((a) => a.name === 'Bills due this week')!;
  assert.equal((bills.trigger as { time: string }).time, '17:00', 'the morning routine comes after he gets up');
  const weekend = automationsFor(app).list().find((a) => a.name === 'Weekend plan')!;
  assert.equal((weekend.trigger as { time: string }).time, '17:00', 'other routines keep their time');
});
