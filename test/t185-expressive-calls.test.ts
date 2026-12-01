// T185 (C18): expressive speech on calls. The feeling of her words (in every cue language) picks a
// mood without a model call; each voice service gets it in its documented form, checked here on a fake
// TTS server that captures the request bodies (OpenAI instructions, ElevenLabs v3 tags and
// voice_settings, Grok voice tags). Off the call, with the setting off or missing, and on voices that
// can't do it, the request is exactly what it was. An update keeps existing settings.
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { callMoodOf, LIVE_MOOD_LINE, migrateExpressiveCalls, OPENAI_MOOD_LINE } from '../src/call-mood.ts';
import { LiveCall } from '../src/live.ts';
import { createSaraServer } from '../src/server.ts';
import { SettingsStore } from '../src/settings.ts';
import { Speech } from '../src/speech.ts';
import { VOICE_VAULT } from '../src/voice.ts';
import type { WsConnection } from '../src/ws.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';

test('the mood comes from her words, in every cue language; plain words have none', () => {
  const cases: [string, string | null][] = [
    ["Oh no, I'm so sorry. I'm here for you.", 'warm'],
    ['Lo siento mucho, estoy aquí contigo.', 'warm'],
    ["That's amazing, congratulations!", 'excited'],
    ['Félicitations, c’est génial !', 'excited'],
    ['Ich bin so müde, es wird spät.', 'soft'],
    ['Das ist so traurig.', 'sad'],
    ['Que triste, sinto falta disso.', 'sad'],
    ['Hahaha, that is hilarious.', 'laughing'],
    ['Jajaja, qué gracioso.', 'laughing'],
    ['kkkkk que engraçado', 'laughing'],
    ['*laughs* You got me.', 'laughing'],
    ['Entre nous, ne le dis à personne.', 'whisper'],
    ['*whispers* I missed you.', 'whisper'],
    ['Non dirlo a nessuno, è un segreto.', 'whisper'],
    ['Sto scherzando, birichino!', 'playful'],
    ['The meeting is at three tomorrow.', null],
    ['', null],
  ];
  for (const [text, mood] of cases) assert.equal(callMoodOf(text), mood, text);
});

interface Hit { host: string; path: string; body: Record<string, unknown> }

/** A fake TTS server for OpenAI, ElevenLabs and Grok voice; the real hosts are sent to it. */
async function fakeTts(t: { after: (fn: () => void | Promise<void>) => void }) {
  const hits: Hit[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      hits.push({ host: String(req.headers['x-real-host'] ?? 'openai'), path: req.url ?? '', body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {} });
      res.writeHead(200, { 'content-type': 'audio/mpeg' });
      res.end(Buffer.from('ID3fake'));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const local = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const saved = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const m = /^https:\/\/(api\.elevenlabs\.io|api\.x\.ai)(\/.*)$/.exec(href);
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
  const app = makeApp(dir, { now: new Date('2026-11-30T15:00:00Z') });
  app.settings.update({ ownerName: 'Alex', timeZone: 'UTC' } as never);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app, dir };
}

const LAUGHING = 'Hahaha, that is hilarious.';
const SAD = 'Das ist so traurig.';

test('OpenAI speech: one delivery line per mood on a call; off the call, off or older models: as before', async (t) => {
  const { hits, local } = await fakeTts(t);
  const { app } = world(t);
  app.vault.set(VOICE_VAULT.openai, 'test-key');
  app.settings.update({ expressiveCalls: true, voice: { tts: 'openai', followMood: false, openai: { baseUrl: local, sttModel: 'whisper-1', ttsModel: 'gpt-4o-mini-tts', ttsVoice: 'nova' } } } as never);
  const sp = new Speech(app as never);
  await sp.speak(LAUGHING, undefined, { call: true });
  assert.equal(hits.at(-1)!.body.instructions, OPENAI_MOOD_LINE.laughing);
  assert.equal(hits.at(-1)!.body.input, LAUGHING, 'the words themselves are unchanged');
  await sp.speak(SAD, undefined, { call: true, phone: true });
  assert.equal(hits.at(-1)!.body.instructions, OPENAI_MOOD_LINE.sad);
  assert.equal(hits.at(-1)!.body.response_format, 'wav', 'a phone call still gets WAV');
  await sp.speak(LAUGHING);
  assert.equal(hits.at(-1)!.body.instructions, undefined, 'not a call: as before');
  await sp.speak('The meeting is at three.', undefined, { call: true });
  assert.equal(hits.at(-1)!.body.instructions, undefined, 'no feeling found: as before');
  app.settings.update({ voice: { ...app.settings.get().voice, tone: 'warm' } } as never);
  await sp.speak(LAUGHING, undefined, { call: true });
  assert.equal(hits.at(-1)!.body.instructions, `Speak warmly and gently. ${OPENAI_MOOD_LINE.laughing}`, 'added after the tone line');
  app.settings.update({ voice: { ...app.settings.get().voice, tone: 'natural', openai: { baseUrl: local, sttModel: 'whisper-1', ttsModel: 'tts-1', ttsVoice: 'nova' } } } as never);
  await sp.speak(LAUGHING, undefined, { call: true });
  assert.equal(hits.at(-1)!.body.instructions, undefined, 'tts-1 takes no instructions');
});

test('ElevenLabs: a v3 audio tag in front on a call; other models get voice_settings; off the call nothing changes', async (t) => {
  const { hits } = await fakeTts(t);
  const { app } = world(t);
  app.vault.set(VOICE_VAULT.elevenlabs, 'test-key');
  app.settings.update({ expressiveCalls: true, voice: { tts: 'elevenlabs', followMood: false, elevenlabs: { voiceId: 'v1', model: 'eleven_v3' } } } as never);
  const sp = new Speech(app as never);
  await sp.speak('That is amazing, congratulations!', undefined, { call: true });
  let h = hits.at(-1)!;
  assert.equal(h.host, 'api.elevenlabs.io');
  assert.equal(h.body.text, '[excited] That is amazing, congratulations!');
  assert.equal(h.body.voice_settings, undefined, 'v3: tags only');
  await sp.speak('Entre nous, ne le dis à personne.', undefined, { call: true });
  assert.equal(hits.at(-1)!.body.text, '[whispers] Entre nous, ne le dis à personne.');
  await sp.speak('*laughs* You got me.', undefined, { call: true });
  assert.equal(hits.at(-1)!.body.text, '[laughs] You got me.', 'one laugh tag, not two');
  await sp.speak('That is amazing, congratulations!');
  assert.equal(hits.at(-1)!.body.text, 'That is amazing, congratulations!', 'not a call: as before');

  app.settings.update({ voice: { ...app.settings.get().voice, elevenlabs: { voiceId: 'v1', model: 'eleven_multilingual_v2' } } } as never);
  await sp.speak(SAD, undefined, { call: true, phone: true });
  h = hits.at(-1)!;
  assert.equal(h.body.text, SAD, 'no tags on a model without them');
  // T196: moved from the documented defaults (stability 0.5, style 0, speed 1; src/call-mood.ts).
  assert.deepEqual(h.body.voice_settings, { stability: 0.4, similarity_boost: 0.75, style: 0.2, use_speaker_boost: true, speed: 0.92 });
  assert.match(h.path, /output_format=pcm_16000/);
  await sp.speak(SAD);
  assert.equal(hits.at(-1)!.body.voice_settings, undefined, 'not a call: the voice keeps its own settings');
  assert.deepEqual(Object.keys(hits.at(-1)!.body).sort(), ['model_id', 'text']);
});

test('Grok voice: whisper and soft wrap, sad slow and soft, a chuckle for laughter, a touch quicker when excited', async (t) => {
  const { hits } = await fakeTts(t);
  const { app } = world(t);
  app.vault.set(VOICE_VAULT.xai, 'test-key');
  app.settings.update({ expressiveCalls: true, voice: { tts: 'xai', followMood: false } } as never);
  const sp = new Speech(app as never);
  await sp.speak('Non dirlo a nessuno, è un segreto.', undefined, { call: true });
  assert.equal(hits.at(-1)!.host, 'api.x.ai');
  assert.equal(hits.at(-1)!.body.text, '<whisper>Non dirlo a nessuno, è un segreto.</whisper>');
  await sp.speak(SAD, undefined, { call: true });
  assert.equal(hits.at(-1)!.body.text, `<slow><soft>${SAD}</soft></slow>`, 'the docs’ own <slow><soft> pairing');
  assert.equal(hits.at(-1)!.body.speed, undefined, 'slower by the tag, not the speed');
  await sp.speak('kkkkk que engraçado', undefined, { call: true });
  assert.equal(hits.at(-1)!.body.text, '[chuckle] kkkkk que engraçado');
  await sp.speak('Hahaha, so funny.', undefined, { call: true });
  assert.equal(hits.at(-1)!.body.text, '[chuckle], so funny.', 'already a laugh tag: no second one');
  await sp.speak("That's amazing!", undefined, { call: true });
  assert.equal(hits.at(-1)!.body.speed, 1.05);
  await sp.speak(SAD);
  assert.equal(hits.at(-1)!.body.text, SAD, 'not a call: as before');
  assert.equal(hits.at(-1)!.body.speed, undefined);
});

test('setting missing or off, Expressive voice Off, another language, a local voice: read exactly as before', async (t) => {
  const { hits } = await fakeTts(t);
  const { app } = world(t);
  app.vault.set(VOICE_VAULT.xai, 'test-key');
  app.settings.update({ voice: { tts: 'xai', followMood: false } } as never);
  const sp = new Speech(app as never);
  const both = async (text: string, extra: Record<string, unknown> = {}) => {
    await sp.speak(text, undefined, { ...extra });
    const off = hits.at(-1)!.body;
    await sp.speak(text, undefined, { ...extra, call: true });
    assert.deepEqual(hits.at(-1)!.body, off, text);
  };
  assert.equal(app.settings.get().expressiveCalls, undefined);
  await both(SAD);
  app.settings.update({ expressiveCalls: false } as never);
  await both(SAD);
  app.settings.update({ expressiveCalls: true, voice: { tts: 'xai', followMood: false, expressive: 'off' } } as never);
  await both(SAD);
  app.settings.update({ voice: { tts: 'xai', followMood: false } } as never);
  await both(SAD, { lang: 'de' });
  // A voice on this computer: the same plain words and speed.
  const said: { text: string; speed?: number }[] = [];
  (app as unknown as { voice: unknown }).voice = { available: { tts: true, stt: false }, voices: () => [{ id: 'piper:test' }], speak: async (text: string, _id?: string, speed?: number) => (said.push({ text, speed }), { data: Buffer.from('RIFF'), type: 'audio/wav' }) };
  app.settings.update({ voice: { tts: 'local', localVoice: 'piper:test', followMood: false } } as never);
  await sp.speak('*whispers* Entre nous.');
  await sp.speak('*whispers* Entre nous.', undefined, { call: true });
  assert.deepEqual(said[1], said[0]);
  assert.ok(!/[<[]/.test(said[1].text), 'no tags read aloud');
});

test('an update keeps existing settings; a first start turns it on', () => {
  const fresh = tempDir();
  const existing = tempDir();
  try {
    const s1 = new SettingsStore(fresh.dir);
    assert.equal(migrateExpressiveCalls(s1, false), true);
    assert.equal(s1.get().expressiveCalls, true);
    assert.equal(migrateExpressiveCalls(s1, false), false, 'written once');
    const s2 = new SettingsStore(existing.dir);
    s2.update({ voice: { tts: 'xai', expressive: 'lively' } } as never);
    const before = JSON.stringify(s2.get());
    assert.equal(migrateExpressiveCalls(s2, true), false);
    assert.equal(s2.get().expressiveCalls, undefined, 'missing stays missing (reads as off)');
    assert.equal(JSON.stringify(s2.get()), before, 'nothing else changed');
    s2.update({ expressiveCalls: false } as never);
    assert.equal(migrateExpressiveCalls(s2, false), false, 'a choice already made is kept');
    assert.equal(s2.get().expressiveCalls, false);
  } finally {
    fresh.cleanup();
    existing.cleanup();
  }
});

test('Settings → Voice reads and saves it; a save without it keeps it; the speak route passes the call', async (t) => {
  const { hits } = await fakeTts(t);
  const { app, dir } = world(t);
  const auth = new OwnerAuth(dir);
  const token = auth.newToken!;
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (path: string, init: RequestInit = {}) => fetch(`${origin}/api${path}`, { ...init, headers: { authorization: `Bearer ${token}`, origin, 'content-type': 'application/json' } });
  let v = (await (await call('/voice')).json()) as { expressiveCalls: boolean };
  assert.equal(v.expressiveCalls, false, 'missing reads as off');
  assert.equal((await call('/voice', { method: 'PUT', body: JSON.stringify({ expressiveCalls: true }) })).status, 200);
  assert.equal(app.settings.get().expressiveCalls, true);
  assert.equal((await call('/voice', { method: 'PUT', body: JSON.stringify({ speed: 1.1 }) })).status, 200);
  assert.equal(app.settings.get().expressiveCalls, true, 'kept');
  v = (await (await call('/voice')).json()) as typeof v;
  assert.equal(v.expressiveCalls, true);

  app.vault.set(VOICE_VAULT.xai, 'test-key');
  app.settings.update({ voice: { ...app.settings.get().voice, tts: 'xai', followMood: false } } as never);
  assert.equal((await call('/voice/speak', { method: 'POST', body: JSON.stringify({ text: SAD, call: true }) })).status, 200);
  assert.equal(hits.at(-1)!.body.text, `<slow><soft>${SAD}</soft></slow>`);
  assert.equal((await call('/voice/speak', { method: 'POST', body: JSON.stringify({ text: SAD }) })).status, 200);
  assert.equal(hits.at(-1)!.body.text, SAD);
});

test('live calls (Grok and OpenAI realtime): one line in her instructions when on, none when off', (t) => {
  const { app } = world(t);
  const conv = app.store.createConversation();
  const client: WsConnection = { send() {}, close() {}, open: true } as never;
  for (const engine of ['grok', 'openai'] as const) {
    app.settings.update({ expressiveCalls: true } as never);
    assert.ok(new LiveCall(app as never, conv.id, client, 'test-key', { engine }).instructions().includes(LIVE_MOOD_LINE), engine);
    app.settings.update({ expressiveCalls: false } as never);
    assert.ok(!new LiveCall(app as never, conv.id, client, 'test-key', { engine }).instructions().includes(LIVE_MOOD_LINE), engine);
  }
});
