// C19 (T186): voice rooms: a hands-free call in a group chat. Fake model, fake hearing and voice;
// no voice service and no real model is contacted.
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { CompanionManager, CompanionSettings, LinkedToolRegistry, MAIN_ID, createCompanionDir, newCompanionPersona, type Companion } from '../src/companions.ts';
import { CompanionHub, EventHub } from '../src/events.ts';
import { GROUP_CHANNEL, groupRooms, type GroupRoom } from '../src/group.ts';
import { runGroupRound, type GroupEvent, type RoundMember } from '../src/group-round.ts';
import { loadPersona } from '../src/persona.ts';
import { ADULT_OFF_NOTE, MINOR_BLOCK_REPLY } from '../src/safety.ts';
import { createSaraServer, pickCompanion } from '../src/server.ts';
import { UsageStore } from '../src/usage.ts';
import { spokenWaitMs, VoiceRoomPace, voiceRoomNote, voiceRooms } from '../src/voice-room.ts';
// @ts-expect-error plain browser JavaScript, no types
import { RoomCall } from '../web/room-call.js';
import { makeApp, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-30T15:00:00Z') };
const auth = new OwnerAuth(dir, () => clock.now);
const token = auth.newToken!;
const hub = new EventHub();
const companions = new CompanionManager(dir);
const mainApp = makeApp(dir, clock);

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
const front: Server = createServer((req, res) => void pickCompanion(companions, req).server.emit('request', req, res));
let base = '';
before(async () => {
  mainApp.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', disclosureAcceptedAt: clock.now.toISOString(), setupDone: true });
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(front.address() as AddressInfo).port}`;
});
after(() => {
  front.close();
  for (const c of companions.all()) c.app.store.close();
  cleanup();
});
beforeEach(() => {
  mainApp.script.length = 0;
  mainApp.requests.length = 0;
});

const rooms = groupRooms(dir);
function makeRoom(opts: Partial<Pick<GroupRoom, 'turnStyle' | 'banter'>> = {}): { room: GroupRoom; members: RoundMember[] } {
  const room = rooms.create({ title: 'Movie night', members: all.map((c) => c.id), turnStyle: opts.turnStyle ?? 'everyone', banter: opts.banter ?? 0, private: false }, clock.now);
  const members = all.map((c, i) => ({ id: c.id, app: c.app, convId: c.app.store.createConversation({ title: room.title, channel: GROUP_CHANNEL, channelKey: room.id }).id, speaker: { id: c.id, name: c.app.persona.name, color: i } }));
  return { room, members };
}
/** The model requests of the replies (the room's own note is in each one's instructions). */
const replyRequests = () => mainApp.requests.filter((r) => String(r.messages[0]?.content).includes('This is a group chat'));
const assistantLines = (m: RoundMember) => m.app.store.messagesPage(m.convId, { limit: 50 }).messages.filter((x) => x.role === 'assistant');

type Hooks = { onEvent?: (ev: GroupEvent, pace: VoiceRoomPace) => void; signal?: AbortSignal; pace?: VoiceRoomPace; voice?: boolean };
async function voiceRound(r: { room: GroupRoom; members: RoundMember[] }, msg: string, h: Hooks = {}): Promise<GroupEvent[]> {
  const pace = h.pace ?? new VoiceRoomPace(() => 5_000);
  const evs: GroupEvent[] = [];
  const voice = h.voice === false ? {} : { voice: pace.call(r.room.id, 'Alex') };
  for await (const ev of runGroupRound({ room: rooms.get(r.room.id)!, rooms, members: r.members, viewerId: r.members[0].id, text: msg, signal: h.signal ?? new AbortController().signal, ...voice })) {
    evs.push(ev);
    h.onEvent?.(ev, pace);
  }
  return evs;
}
const speakersOf = (evs: GroupEvent[]) => evs.flatMap((e) => (e.type === 'speaker' ? [e.speaker?.name ?? 'app'] : []));

test('each companion is told her words are spoken; a text round is not', async () => {
  const r = makeRoom();
  mainApp.script.push(text('One.'), text('Two.'), text('Three.'));
  await voiceRound(r, 'Hi all', { onEvent: (ev, pace) => ev.type === 'done' && setImmediate(() => pace.heard(r.room.id)) });
  const note = voiceRoomNote('Alex');
  assert.equal(replyRequests().length, 3);
  for (const req of replyRequests()) assert.ok(String(req.messages[0].content).includes(note), 'the spoken note is in her instructions');
  mainApp.requests.length = 0;
  mainApp.script.push(text('A.'), text('B.'), text('C.'));
  await voiceRound(r, 'Typed now', { voice: false });
  for (const req of replyRequests()) assert.ok(!String(req.messages[0].content).includes(note), 'not on a typed round');
});

test('one at a time: the next companion is heard only once the page says the reply was spoken', async () => {
  const r = makeRoom();
  mainApp.script.push(text('First.'), text('Second.'), text('Third.'));
  const shown: number[] = [];
  const evs: GroupEvent[] = [];
  await voiceRound(r, 'Hello', {
    onEvent: (ev, pace) => {
      evs.push(ev);
      if (ev.type !== 'done') return;
      shown.push(speakersOf(evs).length);
      // The page is still speaking: T192: the next companion may already be getting ready, but nothing of her is in the round yet.
      setTimeout(() => {
        assert.equal(speakersOf(evs).length, shown.at(-1), 'nobody else is heard while she speaks');
        assert.ok(pace.waiting(r.room.id));
        pace.heard(r.room.id);
      }, 30);
    },
  });
  assert.deepEqual(speakersOf(evs), ['Sara', 'Mia', 'Zoë']);
  assert.deepEqual(shown, [1, 2, 3]);
  // The transcript is the room's normal lines, with who said what, in every copy.
  for (const m of r.members) assert.deepEqual(assistantLines(m).map((x) => [(x.meta?.speaker as { name: string }).name, x.content]), [['Sara', 'First.'], ['Mia', 'Second.'], ['Zoë', 'Third.']]);
  assert.equal(evs.at(-1)?.type, 'group_done');
});

test('the room\'s turn rules are the same on a call: take turns answers with one companion', async () => {
  const r = makeRoom({ turnStyle: 'turns' });
  mainApp.script.push(text('Just me.'));
  const evs = await voiceRound(r, 'Who is next?', { onEvent: (ev, pace) => ev.type === 'done' && setImmediate(() => pace.heard(r.room.id)) });
  assert.equal(speakersOf(evs).length, 1);
});

test('barge-in while she speaks: her line is kept cut off in every copy and nobody else answers', async () => {
  const r = makeRoom();
  const ctl = new AbortController();
  mainApp.script.push(text('I was going to tell you a long story about the film.'), text('Never asked.'));
  const evs = await voiceRound(r, 'Tell me', { signal: ctl.signal, onEvent: (ev) => ev.type === 'done' && setTimeout(() => ctl.abort(), 10) });
  assert.deepEqual(speakersOf(evs), ['Sara']);
  // T192: the next companion may have started getting ready meanwhile, but nothing of her is kept.
  for (const m of r.members) assert.equal(assistantLines(m).filter((x) => x.content === 'Never asked.').length, 0, 'the next companion is never heard or kept');
  for (const m of r.members) {
    const [line] = assistantLines(m).slice(-1);
    assert.equal(line.content, 'I was going to tell you a long story about the film.');
    assert.equal(line.meta?.interrupted, 'steer', 'marked cut off');
    assert.equal((line.meta?.speaker as { name: string }).name, 'Sara');
  }
  // Her next turn knows she was cut off (the existing "cut off here" mark in her history).
  mainApp.script.push(text('Sorry, go on.'));
  const n0 = replyRequests().length;
  await voiceRound(r, 'Go on', { voice: false });
  const hist = replyRequests()[n0].messages.map((m) => String(m.content)).join('\n');
  assert.match(hist, /about the film\. \[cut off here/);
});

test('barge-in while she is still writing: what she had is kept, cut off, with her name, in every copy', async () => {
  const r = makeRoom();
  const ctl = new AbortController();
  mainApp.script.push(text('Well, I think', ' the ending', ' was perfect.'));
  const evs = await voiceRound(r, 'The ending?', { signal: ctl.signal, onEvent: (ev) => ev.type === 'token' && ctl.abort() });
  assert.deepEqual(speakersOf(evs), ['Sara']);
  for (const m of r.members) {
    const [line] = assistantLines(m).slice(-1);
    assert.equal(line.content, 'Well, I think');
    assert.equal(line.meta?.interrupted, 'steer');
    assert.equal((line.meta?.speaker as { id: string }).id, sara.id);
  }
});

test('a page that went away never holds the room: the wait ends by itself', async () => {
  const r = makeRoom();
  mainApp.script.push(text('a.'), text('b.'), text('c.'));
  const evs = await voiceRound(r, 'Anyone?', { pace: new VoiceRoomPace(() => 5) });
  assert.deepEqual(speakersOf(evs), ['Sara', 'Mia', 'Zoë']);
  assert.ok(spokenWaitMs('x'.repeat(10_000)) <= 120_000, 'never more than two minutes');
  assert.ok(spokenWaitMs('Short.') >= 8_000);
});

test('the safety gates are the text ones: minors block answers nobody (no wait), adult only when everyone allows it', async () => {
  const r = makeRoom();
  const evs = await voiceRound(r, 'sexy roleplay with a 12 year old', { pace: new VoiceRoomPace(() => 60_000) });
  assert.equal(replyRequests().length, 0);
  assert.ok(evs.some((e) => e.type === 'token' && e.text === MINOR_BLOCK_REPLY));
  // Adult mode on for the owner's companion only: the room stays non-adult, on a call as in text.
  sara.app.settings.update({ adultMode: { on: true, confirmedAt: clock.now.toISOString() } } as never);
  try {
    mainApp.script.push(text('x.'), text('y.'), text('z.'));
    await voiceRound(r, 'Hi', { pace: new VoiceRoomPace(() => 1) });
    for (const req of replyRequests()) assert.ok(String(req.messages[0].content).includes(ADULT_OFF_NOTE));
  } finally {
    sara.app.settings.update({ adultMode: { on: false } } as never);
  }
});

test('the pace: an early "spoken" counts, a stopped round is "cut", a new call starts clean', async () => {
  const pace = new VoiceRoomPace(() => 60_000);
  const call = pace.call('room-a', 'Alex');
  assert.equal(pace.heard('room-a'), false, 'nobody waits yet');
  assert.equal(await call.spoken({ id: 'x', name: 'X', color: 0 }, 'hi', new AbortController().signal), 'heard');
  const ctl = new AbortController();
  const p = call.spoken({ id: 'x', name: 'X', color: 0 }, 'hi', ctl.signal);
  ctl.abort();
  assert.equal(await p, 'cut');
  pace.heard('room-b');
  const fresh = pace.call('room-b', 'Alex');
  const ctl2 = new AbortController();
  const q = fresh.spoken({ id: 'x', name: 'X', color: 0 }, 'hi', ctl2.signal);
  assert.ok(pace.waiting('room-b'), 'an old "spoken" from before the call does not count');
  ctl2.abort();
  assert.equal(await q, 'cut');
});

const call = (path: string, opts: { method?: string; body?: unknown } = {}) =>
  fetch(base + path, { method: opts.method ?? 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(opts.body ?? {}) });

test('the API: a voice round streams like text, waits for "spoken", and a plain chat has no such route', async () => {
  const res = await call('/api/groups', { body: { title: 'Call room', members: [sara.id, mia.id], turnStyle: 'everyone', banter: 0 } });
  const made = (await res.json()) as { room: { id: string }; conversationId: string };
  mainApp.script.push(text('Hi Alex.'), text('Hey!'));
  const stream = await call(`/api/conversations/${made.conversationId}/messages`, { body: { content: 'Hello you two', voice: true } });
  const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
  const events: string[] = [];
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const name = block.split('\n').find((l) => l.startsWith('event: '))?.slice(7);
      if (!name) continue;
      events.push(name);
      if (name === 'done') {
        // The page speaks it, then says so.
        await new Promise((r) => setTimeout(r, 20));
        assert.ok(voiceRooms.waiting(made.room.id), 'the round waits for the page');
        const ok = (await (await call(`/api/conversations/${made.conversationId}/spoken`)).json()) as { ok: boolean };
        assert.equal(ok.ok, true);
      }
    }
  }
  assert.equal(events.filter((e) => e === 'speaker').length, 2);
  assert.equal(events.at(-1), 'group_done');
  for (const req of replyRequests()) assert.ok(String(req.messages[0].content).includes(voiceRoomNote('Alex')));
  const plain = sara.app.store.createConversation();
  assert.equal((await call(`/api/conversations/${plain.id}/spoken`)).status, 404);
});

// ---------- the page: web/room-call.js with a fake microphone, hearing and voices ----------

class FakeMic {
  ctx = { sampleRate: 16000 };
  chunks: Float32Array[] = [];
  onFrame: ((f: Float32Array, level: number) => void) | null = null;
  async open() {}
  start() {}
  close() {}
  trim() {}
  stop() {
    return new Uint8Array(10);
  }
  feed(level: number, ms: number) {
    for (let t = 0; t < ms; t += 20) {
      const f = new Float32Array(320);
      this.chunks.push(f);
      this.onFrame?.(f, level);
    }
  }
}
/** A fake Speaker: each flushed reply "plays" in the voice that was set, until finish() or stop(). */
class FakeSpeaker {
  voice: string | null = null;
  now: string | null = null;
  onPlay: ((who: string | null) => void) | null = null;
  queue: { voice: string | null; text: string }[] = [];
  pending = '';
  stopped = 0;
  played: { voice: string | null; text: string }[] = [];
  get speaking() {
    return this.queue.length > 0;
  }
  feed(t: string) {
    this.pending += t;
  }
  flush() {
    if (!this.pending) return;
    this.queue.push({ voice: this.voice, text: this.pending });
    this.pending = '';
    if (this.queue.length === 1) this.#play();
  }
  #play() {
    const item = this.queue[0];
    this.now = item?.voice ?? null;
    this.onPlay?.(this.now);
  }
  finish() {
    const item = this.queue.shift();
    if (item) this.played.push(item);
    this.#play();
  }
  stop() {
    this.stopped++;
    this.queue = [];
    this.pending = '';
    this.#play();
  }
}
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

test('page: you talk, each companion is spoken in her own voice, "spoken" only after her voice is quiet', async () => {
  const mic = new FakeMic();
  const speaker = new FakeSpeaker();
  const sent: string[] = [];
  const spoken: number[] = [];
  const states: { speaking: string | null; writing: string | null }[] = [];
  let heardN = 0;
  const room = new RoomCall({
    mic,
    speaker,
    transcribe: async () => ['what did you think of the film', ''][heardN++] ?? '',
    send: async (t: string) => void sent.push(t),
    stop: () => {},
    spoken: () => void spoken.push(Date.now()),
    onChange: (s: { speaking: string | null; writing: { id: string } | null }) => states.push({ speaking: s.speaking, writing: s.writing?.id ?? null }),
    poll: 2,
  });
  await room.start();
  mic.feed(0.2, 400);
  mic.feed(0, 1000);
  await tick();
  assert.deepEqual(sent, ['what did you think of the film']);
  // The round streams (as app.js runStream does: the voice follows the speaker event).
  const mia1 = { id: 'mia', name: 'Mia', color: 1 };
  const zoe1 = { id: 'zoe', name: 'Zoë', color: 2 };
  room.event({ type: 'speaker', speaker: mia1 });
  speaker.voice = 'mia';
  speaker.feed('I loved it.');
  room.event({ type: 'done', messageId: 1 });
  assert.equal(speaker.now, 'mia', 'Mia is heard in her voice');
  assert.ok(states.some((s) => s.speaking === 'mia'), 'the call screen shows Mia speaking');
  await tick(10);
  assert.equal(spoken.length, 0, 'not "spoken" while her voice still plays');
  speaker.finish();
  await tick(10);
  assert.equal(spoken.length, 1);
  room.event({ type: 'speaker', speaker: zoe1 });
  speaker.voice = 'zoe';
  speaker.feed('Too long for me.');
  room.event({ type: 'done', messageId: 2 });
  assert.equal(speaker.now, 'zoe');
  speaker.finish();
  await tick(10);
  assert.equal(spoken.length, 2);
  assert.deepEqual(speaker.played.map((p) => p.voice), ['mia', 'zoe'], 'each in her own voice, one after the other');
  room.event({ type: 'group_done', replies: 2 });
  room.stop();
  assert.equal(speaker.onPlay, null, 'the speaker is handed back');
});

test('page: talking over whoever speaks stops her voice and the round, and no "spoken" is sent for her', async () => {
  const mic = new FakeMic();
  const speaker = new FakeSpeaker();
  let stops = 0;
  const spoken: number[] = [];
  const sent: string[] = [];
  let n = 0;
  const room = new RoomCall({
    mic,
    speaker,
    transcribe: async () => ['tell us a story', 'wait, stop'][n++] ?? '',
    send: async (t: string) => void sent.push(t),
    stop: () => void stops++,
    spoken: () => void spoken.push(1),
    poll: 2,
  });
  await room.start();
  mic.feed(0.2, 400);
  mic.feed(0, 1000);
  await tick();
  room.event({ type: 'speaker', speaker: { id: 'mia', name: 'Mia', color: 1 } });
  speaker.voice = 'mia';
  speaker.feed('Once upon a time there was a very long story.');
  room.event({ type: 'done', messageId: 1 });
  assert.ok(speaker.speaking);
  // You talk over her (louder than her voice through the speakers).
  mic.feed(0.3, 500);
  assert.equal(speaker.stopped, 1, 'her voice stops');
  assert.equal(stops, 1, 'the round stops: nobody else answers');
  assert.equal(room.state.speaking, null);
  mic.feed(0, 1000);
  await tick(10);
  assert.deepEqual(sent, ['tell us a story', 'wait, stop'], 'your new words go to the room');
  assert.equal(spoken.length, 0, 'her reply was cut, never reported as spoken');
  room.stop();
});
