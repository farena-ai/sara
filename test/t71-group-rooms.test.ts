// C24 (T71): group chats on phones and bridges. Members added and removed later, photos and
// approvals in rooms, someone else's line in a linked room (theirs, no tools, never adult, never a
// fact about the owner), and Telegram groups and Discord channels linked to a room, against fake
// bridge clients. Scripted models, invented people, no network.
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { DISCORD_VAULT, DiscordBridge, type GatewaySocket } from '../src/bridges/discord.ts';
import { answerLinkedRoom, linkablePlaces, speakerLine } from '../src/bridges/group-room.ts';
import { noteRoom } from '../src/bridges/rooms.ts';
import { TELEGRAM_VAULT, TelegramBridge } from '../src/bridges/telegram.ts';
import { CompanionManager, CompanionSettings, LinkedToolRegistry, MAIN_ID, createCompanionDir, newCompanionPersona, type Companion } from '../src/companions.ts';
import { CompanionHub, EventHub } from '../src/events.ts';
import { GROUP_CHANNEL, groupRooms, type GroupRoom } from '../src/group.ts';
import { decideAnyCompanion, runGroupRound, type GroupEvent, type RoundMember } from '../src/group-round.ts';
import { summarizeConversation, transcriptLine } from '../src/memory-worker.ts';
import { loadPersona } from '../src/persona.ts';
import { ADULT_OFF_NOTE } from '../src/safety.ts';
import { createSaraServer, pickCompanion } from '../src/server.ts';
import { UsageStore } from '../src/usage.ts';
import { call as toolCall, listen, makeApp, readBody, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const PNG_BYTES = Buffer.from(PNG.split(',')[1], 'base64');

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-29T15:00:00Z') };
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
const front: Server = createServer((req, res) => void pickCompanion(companions, req).server.emit('request', req, res));
let base = '';
before(async () => {
  mainApp.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', disclosureAcceptedAt: clock.now.toISOString(), setupDone: true });
  // Each companion's AI notice is her own; web search points at a closed port (the tool is offered, nothing leaves).
  for (const c of [mia, zoe]) c.app.settings.update({ disclosureAcceptedAt: clock.now.toISOString() });
  mainApp.settings.update({ search: { provider: 'searxng', url: 'http://127.0.0.1:9' } } as never);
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
  mainApp.settings.update({ toolPermissions: {} });
});

const rooms = groupRooms(dir);
const api = (path: string, opts: { method?: string; body?: unknown; companion?: string } = {}) =>
  fetch(base + path, { method: opts.method ?? 'GET', headers: { authorization: `Bearer ${token}`, ...(opts.companion ? { 'x-sara-companion': opts.companion } : {}), ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
function makeRoom(ms: Companion[], title = 'Book club'): { room: GroupRoom; members: RoundMember[] } {
  const room = rooms.create({ title, members: ms.map((c) => c.id), turnStyle: 'everyone', banter: 0, private: false }, clock.now);
  const members = ms.map((c, i) => ({ id: c.id, app: c.app, convId: c.app.store.createConversation({ title, channel: GROUP_CHANNEL, channelKey: room.id }).id, speaker: { id: c.id, name: c.app.persona.name, color: i } }));
  return { room, members };
}
const systemOf = (i: number) => String(mainApp.requests[i].messages[0].content);
const lastUserOf = (i: number) => String(mainApp.requests[i].messages.at(-1)?.content);
const notices = (c: Companion, roomId: string) => c.app.store.messages(c.app.store.findChannelConversation(GROUP_CHANNEL, roomId)!.id).filter((m) => m.role === 'notice' && m.content.startsWith('group:')).map((m) => m.content.slice(6));

test('members can be added and removed later: a new copy from now on, the old one kept, a line in every copy', async () => {
  const made = (await (await api('/api/groups', { method: 'POST', body: { title: 'Duo', members: [sara.id, mia.id], turnStyle: 'everyone' } })).json()) as { room: { id: string }; conversationId: string };
  const id = made.room.id;
  assert.equal(zoe.app.store.findChannelConversation(GROUP_CHANNEL, id), undefined);
  let r = await api(`/api/groups/${id}`, { method: 'PATCH', body: { members: [sara.id, mia.id, zoe.id] } });
  assert.equal(r.status, 200);
  assert.deepEqual(((await r.json()) as { room: { members: { name: string }[] } }).room.members.map((m) => m.name), ['Sara', 'Mia', 'Zoë']);
  assert.ok(zoe.app.store.findChannelConversation(GROUP_CHANNEL, id), 'Zoë has her own copy now');
  for (const c of [sara, mia, zoe]) assert.deepEqual(notices(c, id), ['Zoë joined the group chat.']);
  // The line is shown in the app's language from its key.
  const line = sara.app.store.messages(made.conversationId).find((m) => m.role === 'notice')!;
  assert.equal(line.meta?.key, '{name} joined the group chat.');
  // Mia leaves: her copy stays (what she heard is hers), nobody answers there any more.
  r = await api(`/api/groups/${id}`, { method: 'PATCH', body: { members: [sara.id, zoe.id] } });
  assert.equal(r.status, 200);
  assert.deepEqual(notices(mia, id), ['Zoë joined the group chat.', 'Mia left the group chat.']);
  const miaCopy = mia.app.store.findChannelConversation(GROUP_CHANNEL, id)!;
  const send = await api(`/api/conversations/${miaCopy.id}/messages`, { method: 'POST', companion: mia.id, body: { content: 'still here?' } });
  assert.equal(send.status, 409);
  // A round now: only Sara and Zoë answer.
  mainApp.script.push(text('Hi from Sara.'), text('Hi from Zoë.'));
  const stream = await (await api(`/api/conversations/${made.conversationId}/messages`, { method: 'POST', body: { content: 'Hello you two' } })).text();
  assert.equal(stream.split('\n').filter((l) => l === 'event: speaker').length, 2);
  assert.equal(mia.app.store.messages(miaCopy.id).filter((m) => m.content === 'Hello you two').length, 0, 'Mia no longer hears the room');
  // Bounds: 2 to 4, real companions.
  assert.equal((await api(`/api/groups/${id}`, { method: 'PATCH', body: { members: [sara.id] } })).status, 400);
  assert.equal((await api(`/api/groups/${id}`, { method: 'PATCH', body: { members: [sara.id, 'nobody'] } })).status, 400);
});

test('photos in a group chat: each member keeps her own copy of the picture on the owner\'s line', async () => {
  const made = (await (await api('/api/groups', { method: 'POST', body: { title: 'Pics', members: [sara.id, mia.id], turnStyle: 'everyone' } })).json()) as { room: { id: string }; conversationId: string };
  mainApp.script.push(text('Nice view!'), text('Where is that?'));
  const res = await api(`/api/conversations/${made.conversationId}/messages`, { method: 'POST', body: { content: '', images: [PNG] } });
  assert.equal(res.status, 200);
  await res.text();
  for (const c of [sara, mia]) {
    const copy = c.app.store.findChannelConversation(GROUP_CHANNEL, made.room.id)!;
    const line = c.app.store.messages(copy.id).find((m) => m.role === 'user')!;
    assert.equal(line.content, '(photo)');
    const ids = line.meta?.images as string[];
    assert.equal(ids.length, 1);
    assert.ok(c.app.uploads!.load(ids[0]), `${c.app.persona.name}'s own uploads have it`);
  }
  // Documents are still refused in group chats.
  assert.equal((await api(`/api/conversations/${made.conversationId}/messages`, { method: 'POST', body: { content: 'x', docs: ['d1'] } })).status, 400);
});

test("someone else's line in a linked room: theirs, labelled, no tools, never adult, never a fact about the owner", async () => {
  const on = { on: true, confirmedAt: clock.now.toISOString() };
  sara.app.settings.update({ adultMode: on });
  mia.app.settings.update({ adultMode: on });
  try {
    const r = makeRoom([sara, mia]);
    mainApp.script.push(text('Welcome, Priya!'), text('Hi Priya.'));
    const evs: GroupEvent[] = [];
    for await (const ev of runGroupRound({ room: r.room, rooms, members: r.members, viewerId: sara.id, text: 'I have a brother called Ravi.', signal: new AbortController().signal, guest: { name: 'Priya', platform: 'telegram', id: '42' }, where: 'the Telegram group "Book club"', via: 'telegram' })) evs.push(ev);
    assert.equal(evs.filter((e) => e.type === 'speaker').length, 2);
    for (let i = 0; i < 2; i++) {
      assert.match(lastUserOf(i), /\[Priya, another person in this group, not Alex\]: I have a brother called Ravi\./);
      assert.match(systemOf(i), /in the Telegram group "Book club"/);
      assert.match(systemOf(i), /The newest line is from Priya, not from Alex/);
      assert.ok(systemOf(i).includes(ADULT_OFF_NOTE), 'never adult on someone else\'s line');
      assert.equal((mainApp.requests[i].tools ?? []).length, 0, 'no tools for someone else');
    }
    const copy = r.members[1];
    const line = mia.app.store.messages(copy.convId).find((m) => m.role === 'user')!;
    assert.deepEqual(line.meta?.guest, { name: 'Priya', platform: 'telegram', id: '42' });
    assert.equal(line.meta?.via, 'telegram');
    assert.match(transcriptLine(line, 'Alex', 'UTC', 'Mia')!, /Priya \(another person in this group chat, not Alex\)/);
    // The memory worker: her line is never a fact about Alex (and with no line from Alex, nothing is learned).
    mainApp.script.push(text(JSON.stringify({ summary: 'x', facts: [{ fact: 'Alex has a brother called Ravi.', message_id: line.id, quote: 'I have a brother called Ravi' }], sara: [], dates: [], decisions: [], promises: [], milestones: [], kept: [], outdated: [] })));
    const res = await summarizeConversation(mia.app, mia.app.memory!, copy.convId);
    assert.equal(res.factIds.length, 0);
    assert.ok(!mia.app.memory!.list({ limit: 50 }).some((m) => /Ravi/.test(m.content)));
    // The owner's own line in the same room: adult per the members (both on) and the room.
    mainApp.requests.length = 0;
    mainApp.script.push(text('a'), text('b'));
    for await (const _ of runGroupRound({ room: rooms.get(r.room.id)!, rooms, members: r.members, viewerId: sara.id, text: 'Hello all', signal: new AbortController().signal, adultRoom: false })) void _;
    assert.ok(systemOf(0).includes(ADULT_OFF_NOTE), 'a place that is not adult keeps it off');
  } finally {
    sara.app.settings.update({ adultMode: undefined });
    mia.app.settings.update({ adultMode: undefined });
  }
});

test('approvals in a room: a tool that asks is offered on the owner\'s own line only, and his answer reaches the member that asked', async () => {
  mainApp.settings.update({ toolPermissions: { web_search: 'ask' } });
  const r = makeRoom([sara, mia]);
  // Someone else's line: no tools at all.
  mainApp.script.push(text('a'), text('b'));
  for await (const _ of runGroupRound({ room: r.room, rooms, members: r.members, viewerId: sara.id, text: 'look it up', signal: new AbortController().signal, guest: { name: 'Priya', platform: 'discord', id: '7' } })) void _;
  assert.ok(mainApp.requests.every((q) => !(q.tools ?? []).some((t) => t.name === 'web_search')));
  // The owner's line: Sara asks to search; the owner allows it from Mia's side (the app he is looking at).
  mainApp.requests.length = 0;
  mainApp.script.push([toolCall('c1', 'web_search', { query: 'book club ideas' })], text('Found some ideas.'), text('Nice.'));
  const evs: GroupEvent[] = [];
  for await (const ev of runGroupRound({ room: rooms.get(r.room.id)!, rooms, members: r.members, viewerId: sara.id, text: 'Find us ideas', signal: new AbortController().signal })) {
    evs.push(ev);
    if (ev.type === 'approval') {
      assert.equal(mia.app.approvals.decide(ev.approvalId, false), false, "not Mia's own card");
      assert.equal(decideAnyCompanion(mia.app, ev.approvalId, true), true, 'it reaches Sara');
    }
  }
  assert.ok(mainApp.requests[0].tools?.some((t) => t.name === 'web_search'), 'offered on his own line');
  assert.equal(evs.filter((e) => e.type === 'approval').length, 1);
  assert.ok(evs.some((e) => e.type === 'tool_result' || e.type === 'tool_running'), 'the allowed tool ran');
});

// ------------------------------------------------------------------ Telegram, against a fake Bot API

const TG_TOKEN = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const OWNER_TG = 1001;
const GROUP = -500;
async function fakeTelegram() {
  const sent: { method: string; body: Record<string, unknown> }[] = [];
  const { server, url } = await listen(async (req, res) => {
    if ((req.url ?? '').startsWith('/file/bot')) return void res.writeHead(200, { 'content-type': 'image/png' }).end(PNG_BYTES);
    const method = (req.url ?? '').split('/').pop()!;
    const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
    sent.push({ method, body });
    const result = method === 'getMe' ? { id: 999, is_bot: true, username: 'sara_test_bot' } : method === 'getUpdates' ? await new Promise((r) => setTimeout(() => r([]), 50)) : method === 'sendMessage' ? { message_id: sent.length } : method === 'getFile' ? { file_path: 'photos/p.png' } : true;
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, result }));
  });
  return { sent, url, close: () => server.close(), texts: (chat: number) => sent.filter((s) => s.method === 'sendMessage' && s.body.chat_id === chat).map((s) => String(s.body.text)) };
}
let uid = 1;
const groupMsg = (txt: string, from: { id: number; first_name: string } = { id: OWNER_TG, first_name: 'Alex' }, extra: Record<string, unknown> = {}) => ({ update_id: uid++, message: { message_id: uid, chat: { id: GROUP, type: 'supergroup' as const, title: 'Book club' }, from, text: txt, ...extra } });

test('telegram: a group linked to a room: each companion speaks with her name, others need "Answer other people", joins and leaves, removal unlinks', async () => {
  const tg = await fakeTelegram();
  mainApp.settings.update({ telegram: { enabled: true, allowOthers: false, mirror: false, ownerChatId: OWNER_TG } });
  mainApp.vault.set(TELEGRAM_VAULT, TG_TOKEN);
  const bridge = new TelegramBridge(mainApp, { apiBase: tg.url });
  await bridge.restart();
  try {
    const made = (await (await api('/api/groups', { method: 'POST', body: { title: 'Book club', members: [sara.id, mia.id], turnStyle: 'everyone' } })).json()) as { room: { id: string } };
    // Not linked yet: the group is just her usual group chat; a line there makes it known to the app.
    noteRoom(mainApp, { bridge: 'telegram', key: String(GROUP), kind: 'room', title: 'Book club' });
    const places = (await (await api('/api/groups/places')).json()) as { places: { bridge: string; key: string; linkedTo: string | null }[] };
    assert.ok(places.places.some((p) => p.bridge === 'telegram' && p.key === String(GROUP) && p.linkedTo === null));
    assert.equal((await api(`/api/groups/${made.room.id}/links`, { method: 'POST', body: { bridge: 'telegram', key: '-777' } })).status, 400, 'only a chat she has been in');
    const linked = (await (await api(`/api/groups/${made.room.id}/links`, { method: 'POST', body: { bridge: 'telegram', key: String(GROUP) } })).json()) as { room: { links: { title: string }[] } };
    assert.deepEqual(linked.room.links.map((l) => l.title), ['Book club']);
    assert.equal(linkablePlaces(mainApp).find((p) => p.key === String(GROUP))?.linkedTo, made.room.id);

    // The owner names Mia: both answer (everyone style), each with her name in front.
    mainApp.script.push(text('Sara here: chapter 3!'), text('Mia here: agreed.'));
    await bridge.handle(groupMsg('Mia, which chapter next?'));
    const said = tg.texts(GROUP).filter((t) => !t.startsWith('ℹ️'));
    assert.deepEqual(said, ['Sara: Sara here: chapter 3!', 'Mia: Mia here: agreed.']);
    assert.ok(tg.texts(GROUP).some((t) => t.startsWith('ℹ️') && /AI/.test(t)), 'the AI notices show in the group');
    const miaCopy = mia.app.store.findChannelConversation(GROUP_CHANNEL, made.room.id)!;
    assert.ok(mia.app.store.messages(miaCopy.id).some((m) => m.role === 'user' && m.content === 'Mia, which chapter next?' && !m.meta?.guest && m.meta?.via === 'telegram'), "the owner's line is his");
    // A line that doesn't call on the room: nothing.
    const before = tg.texts(GROUP).length;
    await bridge.handle(groupMsg('just chatting'));
    assert.equal(tg.texts(GROUP).length, before);
    // Someone else: ignored while "Answer other people" is off.
    const priya = { id: 2002, first_name: 'Priya' };
    await bridge.handle(groupMsg('Sara, hi!', priya));
    assert.equal(tg.texts(GROUP).length, before);
    mainApp.settings.update({ telegram: { enabled: true, allowOthers: true, mirror: false, ownerChatId: OWNER_TG } });
    mainApp.script.push(text('Hi Priya!'), text('Hello Priya.'));
    await bridge.handle(groupMsg('Sara, hi!', priya));
    assert.ok(tg.texts(GROUP).includes('Sara: Hi Priya!'));
    assert.deepEqual(mia.app.store.messages(miaCopy.id).filter((m) => m.role === 'user').at(-1)!.meta?.guest, { name: 'Priya', platform: 'telegram', id: '2002' });
    // C26: /new in the group starts a new session of its own chat; the room stays linked.
    await bridge.handle(groupMsg('/new'));
    assert.equal(rooms.get(made.room.id)?.links?.length, 1);
    // People joining and leaving: a line in every member's copy.
    await bridge.handle({ update_id: uid++, message: { message_id: uid, chat: { id: GROUP, type: 'supergroup', title: 'Book club' }, from: { id: OWNER_TG, first_name: 'Alex' }, new_chat_members: [{ id: 3003, first_name: 'Sam' }] } } as never);
    await bridge.handle({ update_id: uid++, message: { message_id: uid, chat: { id: GROUP, type: 'supergroup', title: 'Book club' }, from: { id: 2002, first_name: 'Priya' }, left_chat_member: { id: 2002, first_name: 'Priya' } } } as never);
    for (const c of [sara, mia]) assert.deepEqual(notices(c, made.room.id), ['Sam joined the group on Telegram.', 'Priya left the group on Telegram.']);
    // An owner's photo in the group: every member keeps her own copy.
    mainApp.script.push(text('Lovely.'), text('So pretty.'));
    await bridge.handle(groupMsg('', { id: OWNER_TG, first_name: 'Alex' }, { text: undefined, caption: '@sara_test_bot our meeting place', photo: [{ file_id: 'f1', file_size: PNG_BYTES.length, width: 1, height: 1 }] }));
    const pic = mia.app.store.messages(miaCopy.id).filter((m) => m.role === 'user').at(-1)!;
    assert.equal(pic.content, 'our meeting place');
    assert.equal((pic.meta?.images as string[] | undefined)?.length, 1, 'the picture reached Mia');
    // Her bot is removed from the group: the link goes, the group chat stays.
    await bridge.handle({ update_id: uid++, my_chat_member: { chat: { id: GROUP, type: 'supergroup', title: 'Book club' }, new_chat_member: { status: 'kicked' } } } as never);
    assert.equal(rooms.get(made.room.id)?.links?.length, 0);
    assert.ok(rooms.get(made.room.id));
  } finally {
    bridge.stop();
    tg.close();
    mainApp.settings.update({ telegram: { enabled: false } as never });
  }
});

test('telegram: a card for the owner\'s OK from a linked group goes to his private chat, and his Allow reaches the member', async () => {
  const tg = await fakeTelegram();
  mainApp.settings.update({ telegram: { enabled: true, allowOthers: false, mirror: false, ownerChatId: OWNER_TG }, toolPermissions: { web_search: 'ask' } });
  mainApp.vault.set(TELEGRAM_VAULT, TG_TOKEN);
  const bridge = new TelegramBridge(mainApp, { apiBase: tg.url });
  await bridge.restart();
  try {
    const r = makeRoom([sara, mia], 'Search club');
    noteRoom(mainApp, { bridge: 'telegram', key: '-600', kind: 'room', title: 'Search club' });
    rooms.link(r.room.id, { bridge: 'telegram', key: '-600', title: 'Search club' }, clock.now);
    mainApp.script.push([toolCall('c9', 'web_search', { query: 'novels' })], text('Here are some.'), text('Mia agrees.'));
    const going = bridge.handle({ update_id: uid++, message: { message_id: uid, chat: { id: -600, type: 'supergroup', title: 'Search club' }, from: { id: OWNER_TG, first_name: 'Alex' }, text: 'Mia, search for novels' } });
    let card: Record<string, unknown> | undefined;
    for (let i = 0; i < 200 && !card; i++) {
      card = tg.sent.find((s) => s.method === 'sendMessage' && s.body.chat_id === OWNER_TG && s.body.reply_markup)?.body;
      if (!card) await new Promise((res) => setTimeout(res, 20));
    }
    assert.ok(card, 'the card went to his private chat');
    assert.match(String(card.text), /^Sara: /);
    assert.ok(!tg.texts(-600).some((t) => /wants to/.test(t)), 'never in the group');
    const data = (card.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard[0][0].callback_data;
    await bridge.handle({ update_id: uid++, callback_query: { id: 'q1', from: { id: OWNER_TG }, data, message: { message_id: 1, chat: { id: OWNER_TG, type: 'private' } } } } as never);
    await going;
    assert.ok(tg.texts(-600).includes('Sara: Here are some.'));
    assert.ok(tg.texts(-600).includes('Mia: Mia agrees.'));
  } finally {
    bridge.stop();
    tg.close();
    mainApp.settings.update({ telegram: { enabled: false } as never });
  }
});

// ------------------------------------------------------------------ Discord, against a fake REST API

const D_TOKEN = ['MTIzNDU2Nzg5MDEyMzQ1Njc4', 'GabcDE', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('.');
const D_OWNER = { id: '100', username: 'alex', global_name: 'Alex' };
test('discord: a channel linked to a room: bold name in front, bots never start a round, joins and leaves', async () => {
  const sent: { method: string; path: string; body: Record<string, unknown> }[] = [];
  const { server, url } = await listen(async (req, res) => {
    const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
    const path = req.url ?? '';
    sent.push({ method: req.method ?? '', path, body });
    let result: unknown = {};
    if (path === '/users/@me') result = { id: '900', username: 'Sara', bot: true };
    else if (/^\/channels\/\d+$/.test(path) && req.method === 'GET') result = { id: path.split('/')[2], name: 'books', guild_id: '55', nsfw: false };
    else if (path === '/guilds/55') result = { name: 'Readers' };
    else if (path.endsWith('/messages') && req.method === 'POST') result = { id: String(sent.length) };
    else if (path.endsWith('/typing')) return void res.writeHead(204).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  });
  mainApp.settings.update({ discord: { enabled: true, allowServers: false, mirror: false, ownerUserId: D_OWNER.id } });
  mainApp.vault.set(DISCORD_VAULT, D_TOKEN);
  const bridge = new DiscordBridge(mainApp, { api: url, connect: () => ({ send: () => undefined, close: () => undefined, onmessage: null, onclose: null }) as GatewaySocket });
  await bridge.restart();
  const posted = () => sent.filter((s) => s.method === 'POST' && s.path === '/channels/400/messages').map((s) => String(s.body.content));
  try {
    const r = makeRoom([sara, zoe], 'Readers');
    noteRoom(mainApp, { bridge: 'discord', key: '400', kind: 'room', title: 'books', parentTitle: 'Readers' });
    rooms.link(r.room.id, { bridge: 'discord', key: '400', title: '#books · Readers' }, clock.now);
    mainApp.script.push(text('Hello Alex.'), text('Hey!'));
    await bridge.handleMessage({ id: 'm1', channel_id: '400', guild_id: '55', author: D_OWNER, content: 'Zoë, what are you reading?' });
    const said = posted().filter((t) => !t.startsWith('ℹ️'));
    assert.deepEqual(said, ['**Sara:** Hello Alex.', '**Zoë:** Hey!']);
    assert.match(systemOf(0), /in the Discord channel #books · Readers/);
    // A bot in a linked channel never starts a round; someone else needs "Answer in servers".
    const n = posted().length;
    await bridge.handleMessage({ id: 'm2', channel_id: '400', guild_id: '55', author: { id: '777', username: 'otherbot', bot: true } as never, content: 'Zoë, hi' });
    await bridge.handleMessage({ id: 'm3', channel_id: '400', guild_id: '55', author: { id: '200', username: 'priya' }, content: 'Zoë, hi' });
    assert.equal(posted().length, n);
    // Someone joins the server (its welcome line in this channel) and leaves it.
    await bridge.handleMessage({ id: 'm4', channel_id: '400', guild_id: '55', author: { id: '300', username: 'sam', global_name: 'Sam' }, content: '', type: 7 } as never);
    await bridge.memberLeft({ guild_id: '55', user: { id: '300', username: 'sam', global_name: 'Sam' } as never });
    for (const c of [sara, zoe]) assert.deepEqual(notices(c, r.room.id), ['Sam joined the group on Discord.', 'Sam left the group on Discord.']);
  } finally {
    bridge.stop();
    server.close();
    mainApp.settings.update({ discord: { enabled: false } as never });
  }
});

test('the one-bot name prefix and a room with too few members', async () => {
  assert.equal(speakerLine('telegram', 'Mia', 'hi'), 'Mia: hi');
  assert.equal(speakerLine('discord', 'M*i_a', 'hi'), '**Mia:** hi', 'no markdown tricks in her name');
  const r = makeRoom([sara, mia], 'Tiny');
  rooms.update(r.room.id, { members: [sara.id, 'gone-companion'] });
  const lines: string[] = [];
  const n = await answerLinkedRoom(mainApp, rooms.get(r.room.id)!, { bridge: 'telegram', key: '-1', where: 'x', adult: false, author: { id: '1', name: 'Alex', owner: true }, text: 'hi' }, { post: async (t) => void lines.push(t), approval: async () => undefined });
  assert.equal(n, 0);
  assert.deepEqual(lines, ['This group chat needs at least two of its companions.']);
});
