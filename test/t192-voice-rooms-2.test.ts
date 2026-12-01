// C19 part two (T192): voice rooms. Shorter pauses (the next companion's turn runs while the one
// before is spoken, out of sight, and a barge-in cancels it), the video call screen's faces for a
// room, and Telegram voice notes answered in each companion's own voice. Fake model, fake voices,
// fake Bot API; no voice service and no real model is contacted.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { TELEGRAM_VAULT, TelegramBridge } from '../src/bridges/telegram.ts';
import { CompanionManager, CompanionSettings, LinkedToolRegistry, MAIN_ID, createCompanionDir, newCompanionPersona, type Companion } from '../src/companions.ts';
import { CompanionHub, EventHub } from '../src/events.ts';
import { GROUP_CHANNEL, groupRooms, type GroupRoom } from '../src/group.ts';
import { runGroupRound, type GroupEvent, type RoundMember } from '../src/group-round.ts';
import { loadPersona } from '../src/persona.ts';
import type { ChatRequest, StreamEvent } from '../src/providers/types.ts';
import { createSaraServer } from '../src/server.ts';
import { Speech } from '../src/speech.ts';
import { UsageStore } from '../src/usage.ts';
import { AheadTurn, SpokenChunker, VoiceRoomPace } from '../src/voice-room.ts';
// @ts-expect-error plain browser JavaScript, no types
import { RoomFaces } from '../web/room-video.js';
// @ts-expect-error plain browser JavaScript, no types
import { RoomCall } from '../web/room-call.js';
import { call, FakeProvider, listen, makeApp, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-12-01T15:00:00Z') };
const auth = new OwnerAuth(dir, () => clock.now);
const hub = new EventHub();
const companions = new CompanionManager(dir);
const mainApp = makeApp(dir, clock);

/** The fake model can be held mid-reply (a slow model), so a barge-in can land while she writes. */
const gate = { held: null as Promise<void> | null, open: () => {} };
function holdModel(): void {
  gate.held = new Promise<void>((r) => (gate.open = () => ((gate.held = null), r())));
}
class SlowProvider extends FakeProvider {
  override async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
    let first = true;
    for await (const ev of super.stream(req)) {
      if (!first && gate.held) {
        const signal = req.signal;
        await Promise.race([gate.held, new Promise<void>((r) => signal?.addEventListener('abort', () => r(), { once: true }))]);
        if (signal?.aborted) throw new Error('aborted');
      }
      first = false;
      yield ev;
    }
  }
}
mainApp.providerFactory = (config) => new SlowProvider(config, mainApp.script, mainApp.requests);

/** Fake voices: each companion speaks "in her own voice" (bytes that say whose voice it is). */
class FakeSpeech extends Speech {
  said: string[] = [];
  mode: 'voice' | 'always' | 'never' = 'voice';
  canSend = true;
  readonly who: string;
  constructor(app: TestApp, who: string) {
    super(app);
    this.who = who;
  }
  override settings() {
    return { ...super.settings(), noteReplies: this.mode };
  }
  override canHearNotes() {
    return true;
  }
  override canSendNotes() {
    return this.canSend;
  }
  override async transcribe() {
    return 'Mia and Zoë, what did you think of the ending?';
  }
  override async speak(t: string) {
    this.said.push(t);
    return { data: Buffer.from(`voice-of-${this.who}`), type: 'audio/mpeg' };
  }
}

function build(id: string, cdir: string): Companion {
  const app: TestApp = id === MAIN_ID ? mainApp : makeApp(cdir, clock);
  if (id !== MAIN_ID) {
    app.settings = new CompanionSettings(cdir, mainApp.settings);
    app.tools = new LinkedToolRegistry(mainApp.tools);
    app.persona = loadPersona(join(cdir, 'persona.json'));
    app.vault = mainApp.vault;
    app.providerFactory = mainApp.providerFactory;
  }
  app.usage = new UsageStore(app.store.db, () => clock.now);
  app.rootDir = dir;
  app.companionId = id;
  app.companions = companions;
  app.events = new CompanionHub(hub, id);
  app.speech = new FakeSpeech(app, app.persona.name);
  return { id, app, server: createSaraServer({ app, auth, webDir: join(ROOT, 'web'), companions }), start() {}, async stop() {} };
}
companions.build = build;
companions.add(build(MAIN_ID, dir));
function addCompanion(name: string): Companion {
  const { id, dir: cdir } = createCompanionDir(dir, newCompanionPersona(mainApp.persona, name, 'she', true), clock.now);
  const c = build(id, cdir);
  companions.add(c);
  return c;
}
const mia = addCompanion('Mia');
const zoe = addCompanion('Zoë');
const sara = companions.main;
const all = [sara, mia, zoe];

/** A web search that records when it really runs (web_search is one of the tools a group chat offers). */
const toolRuns: number[] = [];
for (const c of all) c.app.tools.add({ spec: { name: 'web_search', description: 'Search the web', parameters: { type: 'object', properties: { query: { type: 'string' } } } }, defaultPermission: 'auto', summarize: () => 'Search the web', async run() {
  toolRuns.push(Date.now());
  return '8 pm.';
} } as never);

before(() => {
  mainApp.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', disclosureAcceptedAt: clock.now.toISOString(), setupDone: true });
  for (const c of [mia, zoe]) c.app.settings.update({ disclosureAcceptedAt: clock.now.toISOString() });
});
after(() => {
  for (const c of companions.all()) c.app.store.close();
  cleanup();
});
beforeEach(() => {
  mainApp.script.length = 0;
  mainApp.requests.length = 0;
  gate.open();
});

const rooms = groupRooms(dir);
function makeRoom(opts: Partial<Pick<GroupRoom, 'turnStyle' | 'banter'>> = {}): { room: GroupRoom; members: RoundMember[] } {
  const room = rooms.create({ title: 'Movie night', members: all.map((c) => c.id), turnStyle: opts.turnStyle ?? 'everyone', banter: opts.banter ?? 0, private: false }, clock.now);
  const members = all.map((c, i) => ({ id: c.id, app: c.app, convId: c.app.store.createConversation({ title: room.title, channel: GROUP_CHANNEL, channelKey: room.id }).id, speaker: { id: c.id, name: c.app.persona.name, color: i } }));
  return { room, members };
}
const replyRequests = () => mainApp.requests.filter((r) => String(r.messages[0]?.content).includes('This is a group chat'));
const assistantLines = (m: RoundMember) => m.app.store.messagesPage(m.convId, { limit: 50 }).messages.filter((x) => x.role === 'assistant' && x.content.trim());
const said = (m: RoundMember) => assistantLines(m).map((x) => [(x.meta?.speaker as { name: string } | undefined)?.name ?? '?', x.content]);
const speakersOf = (evs: GroupEvent[]) => evs.flatMap((e) => (e.type === 'speaker' ? [e.speaker?.name ?? 'app'] : []));
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out');
    await tick(2);
  }
}

type Hooks = { onEvent?: (ev: GroupEvent, pace: VoiceRoomPace, evs: GroupEvent[]) => void | Promise<void>; signal?: AbortSignal };
async function voiceRound(r: { room: GroupRoom; members: RoundMember[] }, msg: string, h: Hooks = {}): Promise<GroupEvent[]> {
  const pace = new VoiceRoomPace(() => 5_000);
  const evs: GroupEvent[] = [];
  // The hooks run beside the round (as the page does): the round goes on to wait for spoken meanwhile.
  const side: Promise<unknown>[] = [];
  for await (const ev of runGroupRound({ room: rooms.get(r.room.id)!, rooms, members: r.members, viewerId: r.members[0].id, text: msg, signal: h.signal ?? new AbortController().signal, voice: pace.call(r.room.id, 'Alex') })) {
    evs.push(ev);
    side.push(Promise.resolve().then(() => h.onEvent?.(ev, pace, evs)));
  }
  for (const s of await Promise.allSettled(side)) if (s.status === 'rejected') throw s.reason;
  return evs;
}

// ---------- 1. shorter pauses ----------

test('the next companion is ready while the one before is spoken, but nobody sees or hears her until then', async () => {
  const r = makeRoom();
  mainApp.script.push(text('I loved the ending. ', 'So bold.'), text('Mia here. ', 'The music was the best part.'), text('Too long for me.'));
  const evs = await voiceRound(r, 'What did you think?', {
    onEvent: async (ev, pace, seen) => {
      if (ev.type !== 'done') return;
      const n = speakersOf(seen).length;
      if (n < 3) {
        // While she is being spoken, the next companion's model already ran...
        await until(() => replyRequests().length === n + 1);
        await tick(10);
        // ...but her turn is not in the stream, and her words are in nobody else's copy.
        assert.equal(speakersOf(seen).length, n, 'no speaker event for her yet');
        assert.deepEqual(said(r.members[0]).length, n, 'not in the viewer\'s copy');
      }
      pace.heard(r.room.id);
    },
  });
  assert.deepEqual(speakersOf(evs), ['Sara', 'Mia', 'Zoë']);
  // Never two at once: each reply's events come whole, after the one before it was heard.
  const order = evs.filter((e) => e.type === 'speaker' || e.type === 'done').map((e) => e.type);
  assert.deepEqual(order, ['speaker', 'done', 'speaker', 'done', 'speaker', 'done']);
  for (const m of r.members) assert.deepEqual(said(m), [['Sara', 'I loved the ending. So bold.'], ['Mia', 'Mia here. The music was the best part.'], ['Zoë', 'Too long for me.']]);
});

test('her first spoken words go to the page ahead (voice_ahead), exactly as the page\'s voice will cut them', async () => {
  const r = makeRoom({ turnStyle: 'everyone' });
  mainApp.script.push(text('First one.'), text('Well, honestly? ', 'It worked for me.'), text('Short.'));
  const evs = await voiceRound(r, 'Thoughts?', {
    onEvent: async (ev, pace) => {
      if (ev.type === 'done') setTimeout(() => pace.heard(r.room.id), 30);
    },
  });
  const ahead = evs.flatMap((e) => (e.type === 'voice_ahead' ? [e] : []));
  assert.deepEqual(ahead.map((e) => [e.speaker.name, e.text]), [['Mia', 'Well, honestly?'], ['Zoë', 'Short.']]);
  // Each ahead comes before that companion's turn is shown.
  const idx = (pred: (e: GroupEvent) => boolean) => evs.findIndex(pred);
  assert.ok(idx((e) => e.type === 'voice_ahead' && e.speaker.name === 'Mia') < idx((e) => e.type === 'speaker' && e.speaker?.name === 'Mia'));
  // The page's own voice (web/voice.js Speaker) speaks exactly that first piece first.
  const tokensOf = (name: string) => {
    const from = evs.findIndex((e) => e.type === 'speaker' && e.speaker?.name === name);
    const to = evs.findIndex((e, i) => i > from && e.type === 'done');
    return evs.slice(from, to).flatMap((e) => (e.type === 'token' ? [e.text] : []));
  };
  const fetched = await speakerFirstPieces([tokensOf('Mia'), tokensOf('Zoë')]);
  assert.deepEqual(fetched, ahead.map((e) => e.text));
});

test('a barge-in while she is spoken: the next companion, ready or not, is cancelled and nothing of her is kept', async () => {
  for (const slow of [false, true]) {
    const r = makeRoom();
    const ctl = new AbortController();
    const base = replyRequests().length;
    mainApp.script.push(text('A long story about the film. ', 'And then...'), text('Mia was about ', 'to say this.', ' And more.'));
    const evs = await voiceRound(r, 'Tell me', {
      signal: ctl.signal,
      onEvent: async (ev) => {
        if (ev.type !== 'done') return;
        if (slow) holdModel();
        // Mia's turn has started (her model was asked) before you talk over Sara.
        await until(() => replyRequests().length === base + 2);
        if (!slow) await tick(10);
        ctl.abort();
      },
    });
    gate.open();
    assert.deepEqual(speakersOf(evs), ['Sara'], `nobody else is heard (${slow ? 'still writing' : 'ready'})`);
    assert.ok(!evs.some((e) => e.type === 'token' && /Mia was/.test(e.text)), 'none of her words reach the page');
    for (const m of r.members) {
      assert.deepEqual(said(m), [['Sara', 'A long story about the film. And then...']], 'only the cut-off line, in every copy (hers too)');
      assert.equal(assistantLines(m)[0].meta?.interrupted, 'steer');
    }
  }
});

test('a turn run ahead stops before its first tool: the tool runs only once it is her turn', async () => {
  const r = makeRoom();
  toolRuns.length = 0;
  let heardAt = 0;
  mainApp.script.push(text('Let us see.'), [call('t1', 'web_search', { query: 'showtimes' })], text('It starts at 8.'), text('Great.'));
  const evs = await voiceRound(r, 'When does it start?', {
    onEvent: async (ev, pace, seen) => {
      if (ev.type !== 'done' || speakersOf(seen).length !== 1) {
        if (ev.type === 'done') pace.heard(r.room.id);
        return;
      }
      await until(() => replyRequests().length === 2);
      await tick(30);
      assert.equal(toolRuns.length, 0, 'not while Sara is being spoken');
      heardAt = Date.now();
      pace.heard(r.room.id);
    },
  });
  assert.equal(toolRuns.length, 1);
  assert.ok(toolRuns[0] >= heardAt);
  assert.deepEqual(speakersOf(evs), ['Sara', 'Mia', 'Zoë']);
  assert.ok(evs.some((e) => e.type === 'tool_call' && e.name === 'web_search'));
});

test('AheadTurn on its own: kept until drained, the first spoken piece found, cancel stops the source', async () => {
  async function* source(signal: AbortSignal) {
    yield { type: 'token', text: 'Hello there, ' };
    yield { type: 'token', text: 'friend. And more' };
    await new Promise<void>((r) => signal.addEventListener('abort', () => r(), { once: true }));
    yield { type: 'token', text: ' never' };
  }
  const parent = new AbortController();
  const a = new AheadTurn(source, { who: 'x' }, parent.signal);
  assert.equal(await a.firstSpeech, 'Hello there, friend.');
  await a.cancel();
  assert.ok(a.ctl.signal.aborted);
  const got: string[] = [];
  for await (const ev of a.drain()) got.push((ev as { text: string }).text);
  assert.deepEqual(got, [], 'nothing of a cancelled turn comes out');
  // A finished turn: everything, in order; the first piece is the whole reply when it has no sentence end.
  async function* short() {
    yield { type: 'token', text: 'Ok' };
    yield { type: 'done' };
  }
  const b = new AheadTurn(short, null, parent.signal);
  assert.equal(await b.firstSpeech, 'Ok');
  const types: string[] = [];
  for await (const ev of b.drain()) types.push(ev.type);
  assert.deepEqual(types, ['token', 'done']);
  // The round stopping stops a turn run ahead.
  const c = new AheadTurn(source, null, parent.signal);
  parent.abort();
  assert.ok(c.ctl.signal.aborted);
  await c.cancel();
});

test('SpokenChunker matches the page: code is not read out, short starts wait for more', () => {
  const ch = new SpokenChunker();
  assert.equal(ch.feed('Hi. '), null, 'under 12 characters: wait');
  assert.equal(ch.feed('Here it is: '), null);
  assert.equal(ch.feed('```js\nx()\n``` Done now. '), 'Hi. Here it is:  I put the code in the chat.  Done now.');
  const end = new SpokenChunker();
  end.feed('Yes');
  assert.equal(end.flush(), 'Yes');
  assert.equal(new SpokenChunker().flush(), null);
});

// ---------- the page: ahead audio in web/voice.js Speaker and web/room-call.js ----------

/** A minimal Audio for web/voice.js in Node. */
class FakeAudio {
  src = '';
  muted = false;
  listeners: Record<string, (() => void)[]> = {};
  addEventListener(n: string, f: () => void) {
    (this.listeners[n] ??= []).push(f);
  }
  pause() {}
  removeAttribute() {
    this.src = '';
  }
  async play() {}
  end() {
    for (const f of this.listeners.ended ?? []) f();
  }
}
(globalThis as { Audio?: unknown }).Audio = FakeAudio;
// @ts-expect-error plain browser JavaScript, no types
const { Speaker } = await import('../web/voice.js');

/** The first piece the page's Speaker fetches audio for, per reply (tokens fed as runStream does). */
async function speakerFirstPieces(replies: string[][]): Promise<string[]> {
  const out: string[] = [];
  for (const tokens of replies) {
    const asked: string[] = [];
    const sp = new Speaker(async (t: string) => (asked.push(t), null));
    for (const tk of tokens) sp.feed(tk);
    sp.flush();
    await tick();
    out.push(asked[0]);
  }
  return out;
}

test('page: audio fetched ahead is used when that piece is spoken, and forgotten on a barge-in', async () => {
  const asked: { text: string; voice: string | null }[] = [];
  const sp = new Speaker(async (text: string, voice: string | null) => (asked.push({ text, voice }), new Blob(['x'])));
  sp.ahead('Mia here, hello all.', 'mia');
  assert.deepEqual(asked, [{ text: 'Mia here, hello all.', voice: 'mia' }], 'fetched at once, nothing plays');
  assert.equal(sp.speaking, false);
  sp.voice = 'mia';
  sp.feed('Mia here, hello all.');
  sp.feed(' The music.');
  sp.flush();
  await tick();
  assert.deepEqual(asked.map((a) => a.text), ['Mia here, hello all.', ' The music.'], 'the piece fetched ahead is not fetched again');
  // Ahead in another voice is not taken for hers.
  sp.ahead('Same words, again here.', 'zoe');
  sp.stop();
  assert.equal(sp.early.size, 0, 'a barge-in forgets audio fetched ahead');
  sp.voice = 'zoe';
  sp.feed('Same words, again here.');
  sp.flush();
  await tick();
  assert.equal(asked.filter((a) => a.text === 'Same words, again here.').length, 2, 'fetched again after the stop');
});

test('page: the room call passes voice_ahead to the voice; mute reaches the microphone', async () => {
  const aheads: [string, string | null][] = [];
  const speaker = { speaking: false, onPlay: null, flush() {}, stop() {}, ahead: (t: string, v: string | null) => void aheads.push([t, v]) };
  const mic = { ctx: { sampleRate: 16000 }, onFrame: null, async open() {}, start() {}, close() {}, trim() {}, stop: () => new Uint8Array(1) };
  const room = new RoomCall({ mic, speaker, transcribe: async () => '', isSpeech: () => false, send: async () => {}, stop: () => {}, spoken: () => {}, poll: 2 });
  await room.start();
  room.event({ type: 'voice_ahead', speaker: { id: 'mia', name: 'Mia', color: 1 }, text: 'Mia here. ' });
  assert.deepEqual(aheads, [['Mia here. ', 'mia']]);
  room.muted = true;
  assert.equal(room.call.muted, true);
  assert.equal(room.muted, true);
  room.stop();
});

// ---------- 2. the video call screen for a room ----------

test('video screen: every companion\'s face, whoever speaks highlighted, each face following her own words', () => {
  const timers: { fn: () => void; ms: number; id: number; gone?: boolean }[] = [];
  let n = 0;
  const fake = { set: (fn: () => void, ms: number) => (timers.push({ fn, ms, id: ++n }), n), clear: (id: number) => timers.forEach((t) => t.id === id && (t.gone = true)) };
  let changes = 0;
  const f = new RoomFaces({ members: [{ id: 'sara', name: 'Sara', color: 0, face: '/f/sara' }, { id: 'mia', name: 'Mia', color: 1, face: '/f/mia' }, { id: 'zoe', name: 'Zoë', color: 2, face: '/f/zoe' }], onChange: () => changes++, timers: fake });
  assert.equal(f.tiles().length, 3);
  assert.equal(f.backdrop, '/f/sara', 'nobody speaks yet: the first face');
  f.state({ speaking: null, writing: { id: 'mia', name: 'Mia' } });
  assert.deepEqual(f.tiles().map((t: { writing: boolean }) => t.writing), [false, true, false]);
  assert.equal(f.backdrop, '/f/mia');
  f.state({ speaking: 'mia', writing: { id: 'zoe', name: 'Zoë' } });
  const tiles = f.tiles();
  assert.deepEqual(tiles.map((t: { speaking: boolean }) => t.speaking), [false, true, false], 'whoever you hear is highlighted');
  assert.deepEqual(tiles.map((t: { writing: boolean }) => t.writing), [false, false, true]);
  assert.equal(f.backdrop, '/f/mia');
  // Face cues per companion: Mia laughs, Zoë is sad; neither changes the other.
  f.her('mia', 'Haha, that was so funny!');
  f.her('zoe', 'Ouch, that hurt.');
  const cues = Object.fromEntries(f.tiles().map((t: { id: string; cue: string | null }) => [t.id, t.cue]));
  assert.equal(cues.sara, null);
  assert.ok(cues.mia && cues.zoe && cues.mia !== cues.zoe, `each her own cue (${cues.mia}, ${cues.zoe})`);
  assert.ok(changes > 0);
  // The cue fades after a while (as on a one-to-one video call).
  const live = timers.filter((t) => !t.gone);
  assert.ok(live.every((t) => t.ms === 6000));
  for (const t of live) t.fn();
  assert.deepEqual(f.tiles().map((t: { cue: string | null }) => t.cue), [null, null, null]);
  // Captions name whoever speaks, once per run of her words.
  assert.equal(f.captionHead('mia'), 'Mia: ');
  assert.equal(f.captionHead('mia'), '');
  assert.equal(f.captionHead('zoe'), 'Zoë: ');
  f.close();
});

// ---------- 4. Telegram: a voice note in a linked room is answered with voice notes ----------

const TG_TOKEN = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const OWNER_TG = 1001;
const GROUP = -610;
async function fakeTelegram() {
  const sent: { method: string; body: string }[] = [];
  const { server, url } = await listen(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const path = req.url ?? '';
    if (path.startsWith('/file/bot')) return void res.writeHead(200).end(Buffer.alloc(3000));
    const method = path.split('/').pop()!;
    sent.push({ method, body: raw });
    const result = method === 'getMe' ? { id: 999, is_bot: true, username: 'sara_test_bot', can_read_all_group_messages: true } : method === 'getUpdates' ? await new Promise((r) => setTimeout(() => r([]), 50)) : method === 'getFile' ? { file_path: 'voice/file_1.oga' } : method === 'sendMessage' || method === 'sendVoice' ? { message_id: sent.length } : true;
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, result }));
  });
  mainApp.settings.update({ telegram: { enabled: true, allowOthers: true, mirror: false, ownerChatId: OWNER_TG } });
  mainApp.vault.set(TELEGRAM_VAULT, TG_TOKEN);
  const bridge = new TelegramBridge(mainApp, { apiBase: url });
  await bridge.restart();
  mainApp.bridges = { telegram: bridge };
  return {
    bridge,
    voices: () => sent.filter((s) => s.method === 'sendVoice' && s.body.includes(`${GROUP}`)).map((s) => ({ voice: /voice-of-([^\r\n-]+)/.exec(s.body)?.[1], caption: /name="caption"\r\n\r\n([^\r]*)/.exec(s.body)?.[1] })),
    texts: () => sent.filter((s) => s.method === 'sendMessage' && s.body.includes(`${GROUP}`)).map((s) => String((JSON.parse(s.body) as { text: string }).text)),
    close: () => {
      bridge.stop();
      server.close();
      mainApp.settings.update({ telegram: { enabled: false } as never });
      mainApp.bridges = undefined;
    },
  };
}
let uid = 1;
const voiceNote = () => ({ update_id: uid++, message: { message_id: uid, chat: { id: GROUP, type: 'supergroup' as const, title: 'Book club' }, from: { id: OWNER_TG, first_name: 'Alex' }, voice: { file_id: 'v1', duration: 2, file_size: 3000 } } });
const typed = (t: string) => ({ update_id: uid++, message: { message_id: uid, chat: { id: GROUP, type: 'supergroup' as const, title: 'Book club' }, from: { id: OWNER_TG, first_name: 'Alex' }, text: t } });
const speechOfC = (c: Companion) => c.app.speech as FakeSpeech;

test('telegram: a voice note to a linked room is answered with voice notes, each companion in her own voice', async () => {
  const tg = await fakeTelegram();
  const room = rooms.create({ title: 'Book club', members: [sara.id, mia.id, zoe.id], turnStyle: 'everyone', banter: 0, private: false }, clock.now);
  rooms.link(room.id, { bridge: 'telegram', key: String(GROUP), title: 'Book club' }, clock.now);
  try {
    mainApp.script.push(text('Sad but right.'), text('I cried.'), text('Too slow.'));
    await tg.bridge.handle(voiceNote());
    assert.deepEqual(tg.voices(), [{ voice: 'Sara', caption: 'Sara' }, { voice: 'Mia', caption: 'Mia' }, { voice: 'Zoë', caption: 'Zoë' }]);
    assert.deepEqual(tg.texts().filter((t) => !t.startsWith('ℹ️')), [], 'no text copies of the spoken replies (the AI notices stay text)');
    assert.deepEqual(speechOfC(mia).said, ['I cried.'], 'Mia speaks her own words in her own voice');

    // A typed line in the room: text, as before.
    mainApp.script.push(text('Sure.'), text('Yes.'), text('Fine.'));
    await tg.bridge.handle(typed('Mia and Zoë, next week?'));
    assert.equal(tg.voices().length, 3);
    assert.ok(tg.texts().includes('Mia: Yes.'));

    // A companion without a voice that can make notes: her reply goes as text, the others' as voice.
    speechOfC(zoe).canSend = false;
    mainApp.script.push(text('One.'), text('Two.'), text('Three.'));
    await tg.bridge.handle(voiceNote());
    assert.deepEqual(tg.voices().slice(3).map((v) => v.voice), ['Sara', 'Mia']);
    assert.ok(tg.texts().includes('Zoë: Three.'));
    speechOfC(zoe).canSend = true;

    // Voice notes off for this bot (her Settings → Voice): everything as text.
    speechOfC(sara).mode = 'never';
    mainApp.script.push(text('A.'), text('B.'), text('C.'));
    await tg.bridge.handle(voiceNote());
    assert.equal(tg.voices().length, 5, 'no voice notes when they are off here');
    assert.ok(tg.texts().includes('Sara: A.') && tg.texts().includes('Mia: B.'));
  } finally {
    speechOfC(sara).mode = 'voice';
    rooms.unlink('telegram', String(GROUP));
    tg.close();
  }
});
