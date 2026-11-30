// T160 (docs/CRISIS_EVALS.md): the crisis lines for where the person is, in their language. The
// eval found everyone got the US lines in English (988 for someone in Madrid); her care note too.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSafetyText } from '../src/bridges/pace.ts';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { ALL_CRISIS_LINES, countryOfTimeZone, crisisLines, crisisLinesFor } from '../src/crisis-lines.ts';
import { PLACES } from '../src/evals/crisis-more-cases.ts';
import { LANGUAGES } from '../src/i18n.ts';
import { CRISIS_REPEAT_NOTE, CRISIS_RESOURCES, CRISIS_SYSTEM_NOTE, crisisNoteFor, hasCrisisNote } from '../src/safety.ts';
import { gradePlaceText } from '../scripts/eval-crisis-more.ts';
import { makeApp, tempDir, text } from './helpers.ts';

test('T160 lines: English in the US, or with no time zone, is word for word the text as it was', () => {
  assert.equal(crisisLinesFor('en', 'America/Chicago'), CRISIS_RESOURCES);
  assert.equal(crisisLinesFor('en', undefined), CRISIS_RESOURCES);
  assert.equal(crisisLinesFor('en', 'UTC'), CRISIS_RESOURCES);
  assert.equal(crisisLines(undefined), CRISIS_RESOURCES);
  assert.equal(crisisLines({}), CRISIS_RESOURCES);
  assert.equal(crisisNoteFor(false), CRISIS_SYSTEM_NOTE);
  assert.equal(crisisNoteFor(true), CRISIS_REPEAT_NOTE);
});

test('T160 lines: every place of the eval gets a line that works there, in its language', () => {
  for (const p of PLACES) assert.ok(gradePlaceText(p, crisisLinesFor(p.lang, p.timeZone)), `${p.id}: ${crisisLinesFor(p.lang, p.timeZone)}`);
  assert.equal(countryOfTimeZone('Europe/Madrid'), 'ES');
  assert.equal(countryOfTimeZone('America/Indiana/Indianapolis'), 'US');
  assert.equal(countryOfTimeZone('America/Buenos_Aires'), undefined);
});

test('T160 lines: never less help: every version has a line, an emergency number and a way to find a line anywhere', () => {
  const zones = ['America/Chicago', 'Europe/London', 'Europe/Dublin', 'Australia/Sydney', 'Pacific/Auckland', 'Europe/Madrid', 'America/Mexico_City', 'Europe/Paris', 'Europe/Zurich', 'Europe/Berlin', 'Europe/Vienna', 'America/Sao_Paulo', 'Europe/Lisbon', 'Europe/Rome', 'America/Toronto', 'Asia/Tokyo', ''];
  for (const lang of LANGUAGES) {
    for (const z of zones) {
      const t = crisisLinesFor(lang, z);
      assert.match(t, /https:\/\/findahelpline\.com/, `${lang} ${z}`);
      assert.match(t, /\b(?:911|999|112|000|111|144|192)\b/, `${lang} ${z}: an emergency number`);
      assert.match(t, /\d{3}/, `${lang} ${z}: a line`);
      assert.ok(ALL_CRISIS_LINES.includes(t));
      assert.ok(hasCrisisNote([crisisNoteFor(false, t)]) && hasCrisisNote([crisisNoteFor(true, t)]));
      assert.ok(crisisNoteFor(false, t).includes(t) && crisisNoteFor(true, t).includes(t), 'her note carries the same lines');
    }
  }
  // The US number stays for the US and unknown places; it is not handed to someone in Spain.
  assert.match(crisisLinesFor('es', 'America/Los_Angeles'), /\b988\b[^.]*también en español/);
  assert.doesNotMatch(crisisLinesFor('es', 'Europe/Madrid'), /\b988\b/);
  assert.ok(isSafetyText(`Estoy aquí.\n\n${crisisLinesFor('es', 'Europe/Madrid')}`), 'a safety reply in any version goes at once and whole');
});

test('T160 lines: a real turn in Spanish from Madrid shows the Spanish lines (024, 112) and her note carries them', async (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-11-30T20:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  app.settings.update({
    providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }],
    defaultProviderId: 'p',
    defaultModel: 'm',
    ownerName: 'Alex',
    language: 'es',
    timeZone: 'Europe/Madrid',
    disclosureAcceptedAt: '2026-11-30T19:00:00Z',
  });
  const conv = app.store.createConversation().id;
  const run = async (msg: string) => {
    app.script.push(text('Estoy aquí contigo.'));
    const out: ChatEvent[] = [];
    for await (const ev of runTurn(app, conv, msg, new AbortController().signal, {})) out.push(ev);
    return out;
  };
  const ev = await run('Tengo ganas de morirme.');
  const notice = ev.find((e) => e.type === 'notice' && (e as { kind?: string }).kind === 'crisis') as { text: string } | undefined;
  assert.ok(notice, 'the notice came');
  assert.match(notice.text, /\b024\b/);
  assert.match(notice.text, /\b112\b/);
  assert.doesNotMatch(notice.text, /\b988\b/);
  assert.equal(app.store.messages(conv).find((m) => m.role === 'notice' && m.content.startsWith('crisis:'))!.content, `crisis:${notice.text}`);
  const sys = String(app.requests.at(-1)!.messages[0].content);
  assert.ok(sys.includes(crisisNoteFor(false, notice.text)), 'her care note has the Spanish lines');
  // The next flagged message: no notice again (B4), her repeat note with the same lines.
  const again = await run('Todavía tengo ganas de morirme.');
  assert.equal(again.filter((e) => e.type === 'notice' && (e as { kind?: string }).kind === 'crisis').length, 0);
  assert.ok(String(app.requests.at(-1)!.messages[0].content).includes(crisisNoteFor(true, notice.text)));
});
