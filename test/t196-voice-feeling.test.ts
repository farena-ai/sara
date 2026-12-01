// T196 (C18, second pass): the mood reader on mixed replies, negation and quoted words in every cue
// language; how strongly the feeling shows (Subtle / Normal / Strong, per companion) per voice service,
// within each provider's documented ranges; and voice notes / read-aloud replies, which get the feeling
// only when the person turns it on (missing = off, an update changes nothing).
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { callMoodOf, elevenMoodSettings, elevenMoodText, LIVE_MOOD_LINE, liveMoodLine, MOOD_STRENGTHS, moodSpeedFactor, openaiMoodLine, OPENAI_MOOD_LINE, xaiMoodText, type CallMood } from '../src/call-mood.ts';
import { LiveCall } from '../src/live.ts';
import { createSaraServer } from '../src/server.ts';
import { Speech } from '../src/speech.ts';
import { VOICE_VAULT } from '../src/voice.ts';
import type { WsConnection } from '../src/ws.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';

test('mixed replies: a sad sentence with a joke at the end reads sad, in every cue language', () => {
  const cases: [string, CallMood | null][] = [
    ["I'm so sad she's gone. At least she left me her terrible jokes, haha.", 'sad'],
    ['Estoy triste por lo de tu perro. Bueno, al menos ya no muerde los zapatos, jaja.', 'sad'],
    ['Je suis triste pour toi. Enfin, au moins tu as gardé le chat, mdr.', 'sad'],
    ['Ich bin so traurig darüber. Na ja, wenigstens bleibt die Katze, haha.', 'sad'],
    ['Estou triste com isso. Pelo menos o gato ficou, kkkk', 'sad'],
    ['Sono triste per te. Almeno il gatto è rimasto, ahahah', 'sad'],
    // A light "oh no" next to a laugh is a laugh, not comfort.
    ["Oh no, hahaha, you didn't!", 'laughing'],
    ['Ay no, jajaja, ¡no puede ser!', 'laughing'],
    ['Oh nein, haha, das hast du nicht!', 'laughing'],
    // A real comfort line still wins over a laugh.
    ["Oh no, I'm so sorry. Haha, at least the cake was good.", 'warm'],
  ];
  for (const [text, mood] of cases) assert.equal(callMoodOf(text), mood, text);
});

test('negation turns a cue around ("not funny"), in every cue language; laughter itself is never negated', () => {
  const cases: [string, CallMood | null][] = [
    ["That's not funny.", null],
    ["That isn't funny at all.", null],
    ["I'm not kidding.", null],
    ['No es gracioso.', null],
    ['No es broma.', null],
    ['No es un secreto.', null],
    ['Ce n’est pas drôle.', null],
    ['Je ne plaisante pas, c’est pas drôle.', null],
    ['Das ist nicht lustig.', null],
    ['Das ist gar nicht witzig.', null],
    ['Não é engraçado.', null],
    ['Non è divertente.', null],
    ['Non sto scherzando.', null],
    ['I am not sleepy at all.', null],
    // Without the negation (and with punctuation between) the cue counts.
    ["That's so funny.", 'laughing'],
    ['Qué gracioso.', 'laughing'],
    ['C’est trop drôle.', 'laughing'],
    ['Das ist so lustig.', 'laughing'],
    ['Que engraçado!', 'laughing'],
    ['Che divertente!', 'laughing'],
    ["I'm not sure, haha.", 'laughing'],
    ['No hahaha, stop.', 'laughing'],
  ];
  for (const [text, mood] of cases) assert.equal(callMoodOf(text), mood, text);
});

test('quoted words are someone else’s: they do not set her feeling, in every quote style', () => {
  const cases: [string, CallMood | null][] = [
    ['He texted "haha so sad" and left.', null],
    ['She wrote “that’s amazing, congratulations” on the card.', null],
    ['Me dijo «qué triste» y se fue.', null],
    ['Il a dit « c’est génial » et il est parti.', null],
    ['Er schrieb „das ist so traurig“, aber mir geht es gut.', null],
    ['Ele disse "kkkkk" e saiu.', null],
    ['Lui ha scritto «sono triste» e basta.', null],
    ['> Hahaha, so funny.\nThat is what the email says.', null],
    // Her own words around the quote still count; apostrophes are not quotes.
    ['He said "fine", and honestly, I\'m so sad about it.', 'sad'],
    ["*laughs* \"You got me.\"", 'laughing'],
    ["That's amazing, congratulations!", 'excited'],
  ];
  for (const [text, mood] of cases) assert.equal(callMoodOf(text), mood, text);
});

test('strength: every provider value stays inside its documented range; normal is the T185 line', () => {
  const moods: CallMood[] = ['warm', 'excited', 'soft', 'sad', 'laughing', 'whisper', 'playful'];
  for (const strength of MOOD_STRENGTHS) {
    for (const mood of moods) {
      const e = elevenMoodSettings(mood, strength, 1);
      assert.ok(e.stability >= 0 && e.stability <= 1, `${mood} ${strength} stability`);
      assert.ok(e.style >= 0 && e.style <= 1, `${mood} ${strength} style`);
      assert.ok(e.speed >= 0.7 && e.speed <= 1.2, `${mood} ${strength} speed (ElevenLabs 0.7–1.2)`);
      assert.equal(e.similarity_boost, 0.75, 'documented default');
      const f = moodSpeedFactor(mood, strength);
      assert.ok(f >= 0.7 && f <= 1.5, 'Grok 0.7–1.5');
      assert.ok(openaiMoodLine(mood, strength).startsWith(OPENAI_MOOD_LINE[mood]));
    }
  }
  assert.equal(openaiMoodLine('sad'), OPENAI_MOOD_LINE.sad);
  assert.equal(liveMoodLine(), LIVE_MOOD_LINE);
  assert.ok(liveMoodLine('subtle').length > LIVE_MOOD_LINE.length && liveMoodLine('strong') !== liveMoodLine('subtle'));
  // Subtle: style stays at the documented 0 (no added latency); strong moves further than normal.
  assert.equal(elevenMoodSettings('excited', 'subtle').style, 0);
  assert.ok(elevenMoodSettings('excited', 'strong').stability < elevenMoodSettings('excited', 'normal').stability);
  assert.ok(elevenMoodSettings('excited', 'normal').stability < elevenMoodSettings('excited', 'subtle').stability);
  assert.equal(elevenMoodSettings('sad', 'normal', 1.5).speed, 1.2, 'her fast speed is kept inside 1.2');
  // v3 tags: warm and soft now have documented tags; subtle keeps only the clear sounds.
  assert.equal(elevenMoodText('Hi.', 'warm'), '[sympathetic] Hi.');
  assert.equal(elevenMoodText('Hi.', 'soft'), '[exhales] Hi.');
  assert.equal(elevenMoodText('Hi.', 'warm', 'subtle'), 'Hi.');
  assert.equal(elevenMoodText('Hi.', 'laughing', 'subtle'), '[laughs] Hi.');
  assert.equal(elevenMoodText('Hi.', 'laughing', 'strong'), '[laughs harder] Hi.');
  // Grok voice: subtle stays light, strong sighs and laughs fully.
  assert.equal(xaiMoodText('Hi.', 'sad', 'subtle'), '<soft>Hi.</soft>');
  assert.equal(xaiMoodText('Hi.', 'sad', 'strong'), '[sigh] <slow><soft>Hi.</soft></slow>');
  assert.equal(xaiMoodText('Hi.', 'warm', 'subtle'), 'Hi.');
  assert.equal(xaiMoodText('Hi.', 'laughing', 'strong'), '[laugh] Hi.');
  assert.equal(moodSpeedFactor('excited', 'subtle'), 1);
  assert.equal(moodSpeedFactor('excited', 'strong'), 1.075);
});

interface Hit { host: string; body: Record<string, unknown> }
async function fakeTts(t: { after: (fn: () => void | Promise<void>) => void }) {
  const hits: Hit[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      hits.push({ host: String(req.headers['x-real-host'] ?? 'openai'), body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {} });
      res.writeHead(200, { 'content-type': 'audio/mpeg' });
      res.end(Buffer.from('ID3fake'));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const saved = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const m = /^https:\/\/(api\.elevenlabs\.io|api\.x\.ai|api\.telegram\.org)(\/.*)$/.exec(href);
    if (!m) return saved(input, init);
    return saved(`${local}${m[2]}`, { ...init, headers: { ...(init?.headers as Record<string, string>), 'x-real-host': m[1] } });
  }) as typeof fetch;
  t.after(async () => {
    globalThis.fetch = saved;
    await new Promise<void>((r) => server.close(() => r()));
  });
  return { hits, local };
}

function world(t: { after: (fn: () => void | Promise<void>) => void }) {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-01T15:00:00Z') });
  app.settings.update({ ownerName: 'Alex', timeZone: 'UTC' } as never);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app, dir };
}

const SAD = 'Das ist so traurig.';

test('strength reaches each provider on a call (per companion voice settings)', async (t) => {
  const { hits, local } = await fakeTts(t);
  const { app } = world(t);
  app.vault.set(VOICE_VAULT.xai, 'test-key');
  app.vault.set(VOICE_VAULT.openai, 'test-key');
  app.settings.update({ expressiveCalls: true, voice: { tts: 'xai', followMood: false, moodStrength: 'strong' } } as never);
  const sp = new Speech(app as never);
  await sp.speak(SAD, undefined, { call: true });
  assert.equal(hits.at(-1)!.body.text, `[sigh] <slow><soft>${SAD}</soft></slow>`);
  app.settings.update({ voice: { tts: 'xai', followMood: false, moodStrength: 'subtle' } } as never);
  await sp.speak("That's amazing!", undefined, { call: true });
  assert.equal(hits.at(-1)!.body.speed, undefined, 'subtle: speed left alone');
  app.settings.update({ voice: { tts: 'openai', followMood: false, moodStrength: 'subtle', openai: { baseUrl: local, sttModel: 'whisper-1', ttsModel: 'gpt-4o-mini-tts', ttsVoice: 'nova' } } } as never);
  await sp.speak(SAD, undefined, { call: true });
  assert.equal(hits.at(-1)!.body.instructions, openaiMoodLine('sad', 'subtle'));
});

test('voice notes and read-aloud replies: plain unless turned on; on, the feeling comes through', async (t) => {
  const { hits } = await fakeTts(t);
  const { app } = world(t);
  app.vault.set(VOICE_VAULT.xai, 'test-key');
  app.settings.update({ expressiveCalls: true, voice: { tts: 'xai', followMood: false } } as never);
  const sp = new Speech(app as never);
  await sp.speak(SAD, undefined, { reply: true });
  assert.equal(hits.at(-1)!.body.text, SAD, 'missing: off for everyone, even with calls on');
  app.settings.update({ voice: { tts: 'xai', followMood: false, moodOutsideCalls: false } } as never);
  await sp.speak(SAD, undefined, { reply: true });
  assert.equal(hits.at(-1)!.body.text, SAD);
  app.settings.update({ expressiveCalls: false, voice: { tts: 'xai', followMood: false, moodOutsideCalls: true } } as never);
  await sp.speak(SAD, undefined, { reply: true });
  assert.equal(hits.at(-1)!.body.text, `<slow><soft>${SAD}</soft></slow>`, 'its own switch');
  await sp.speak(SAD);
  assert.equal(hits.at(-1)!.body.text, SAD, 'other speech (briefings, samples) stays plain');
  await sp.speak(SAD, undefined, { call: true });
  assert.equal(hits.at(-1)!.body.text, SAD, 'calls follow Expressive voice on calls (off here)');
  app.settings.update({ voice: { tts: 'xai', followMood: false, moodOutsideCalls: true, expressive: 'off' } } as never);
  await sp.speak(SAD, undefined, { reply: true });
  assert.equal(hits.at(-1)!.body.text, SAD, 'Expressive voice Off wins');
});

test('Settings → Voice saves strength and the outside-calls switch; saves without them keep them; bad values refused', async (t) => {
  const { hits } = await fakeTts(t);
  const { app, dir } = world(t);
  const auth = new OwnerAuth(dir);
  const token = auth.newToken!;
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (path: string, init: RequestInit = {}) => fetch(`${origin}/api${path}`, { ...init, headers: { authorization: `Bearer ${token}`, origin, 'content-type': 'application/json' } });
  let v = (await (await call('/voice')).json()) as { settings: { moodStrength?: string; moodOutsideCalls?: boolean } };
  assert.equal(v.settings.moodStrength, undefined, 'an existing install: nothing written by the update');
  assert.equal(v.settings.moodOutsideCalls, undefined);
  assert.equal((await call('/voice', { method: 'PUT', body: JSON.stringify({ moodStrength: 'strong', moodOutsideCalls: true }) })).status, 200);
  assert.equal(app.settings.get().voice?.moodStrength, 'strong');
  assert.equal(app.settings.get().voice?.moodOutsideCalls, true);
  assert.equal((await call('/voice', { method: 'PUT', body: JSON.stringify({ speed: 1.1 }) })).status, 200);
  v = (await (await call('/voice')).json()) as typeof v;
  assert.equal(v.settings.moodStrength, 'strong', 'kept');
  assert.equal(v.settings.moodOutsideCalls, true, 'kept');
  assert.equal((await call('/voice', { method: 'PUT', body: JSON.stringify({ moodStrength: 'loud' }) })).status, 400);
  // The speak route: `reply: true` gets the feeling with the switch on, a plain request does not.
  app.vault.set(VOICE_VAULT.xai, 'test-key');
  app.settings.update({ voice: { ...app.settings.get().voice, tts: 'xai', followMood: false, moodStrength: 'normal' } } as never);
  assert.equal((await call('/voice/speak', { method: 'POST', body: JSON.stringify({ text: SAD, reply: true }) })).status, 200);
  assert.equal(hits.at(-1)!.body.text, `<slow><soft>${SAD}</soft></slow>`);
  assert.equal((await call('/voice/speak', { method: 'POST', body: JSON.stringify({ text: SAD }) })).status, 200);
  assert.equal(hits.at(-1)!.body.text, SAD);
});

test('live calls carry the strength in their one line', (t) => {
  const { app } = world(t);
  const conv = app.store.createConversation();
  const client: WsConnection = { send() {}, close() {}, open: true } as never;
  app.settings.update({ expressiveCalls: true, voice: { moodStrength: 'subtle' } } as never);
  assert.ok(new LiveCall(app as never, conv.id, client, 'test-key', { engine: 'grok' }).instructions().includes(liveMoodLine('subtle')));
  app.settings.update({ voice: { moodStrength: 'strong' } } as never);
  assert.ok(new LiveCall(app as never, conv.id, client, 'test-key', { engine: 'openai' }).instructions().includes(liveMoodLine('strong')));
});
