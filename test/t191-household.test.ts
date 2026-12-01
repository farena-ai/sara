// C25 (T191): household. Group chats across the people of one server (each in their own space),
// the server tools the owner allows members, and members importing their own chat history. Fakes
// only: scripted models, invented people, no network.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import type { ChildProfile } from '../src/family.ts';
import { GROUP_CHANNEL } from '../src/group.ts';
import { runGroupRound, type GroupEvent } from '../src/group-round.ts';
import { HouseholdStore, MemberPolicy, memberRouteCheck, type MemberRecord } from '../src/household.ts';
import { changeHouseholdRoom, createHouseholdRoom, HOUSEHOLD_ROOMS_FILE, HouseholdRoomError, HouseholdRooms, householdPeople, householdRound, householdRoomView, leaveHouseholdRoom, seatApp, setHouseholdRooms, type HouseholdDirectory, type HouseholdPerson } from '../src/household-rooms.ts';
import { HistoryImporter } from '../src/history-import/index.ts';
import { summarizeConversation, transcriptLine } from '../src/memory-worker.ts';
import { MEMBER_TOOLS_FILE, MemberTools, memberServerTool, setMemberTools } from '../src/member-tools.ts';
import { ADULT_OFF_NOTE } from '../src/safety.ts';
import { webFetchTool } from '../src/tools/builtin.ts';
import { createWebSearchTool } from '../src/tools/search.ts';
import { chatgptZip } from './history-fixtures.ts';
import { call as toolCall, makeApp, tempDir, text, type TestApp } from './helpers.ts';

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-12-01T15:00:00Z') };
const PRIYA = 'abcdef0123';
const SAM = 'bbbbbb0123';

// The owner (Alex) with two companions; Priya (a member) with one; Sam (a child) with one. Each space's
// companions have their own database and settings; one scripted model answers them all, in order.
for (const d of ['owner', 'owner/companions/mia', `members/${PRIYA}`, `members/${SAM}`]) mkdirSync(join(dir, d), { recursive: true });
const alex = makeApp(join(dir, 'owner'), clock);
const alexMia = makeApp(join(dir, 'owner', 'companions', 'mia'), clock);
const priya = makeApp(join(dir, 'members', PRIYA), clock);
const sam = makeApp(join(dir, 'members', SAM), clock);
const apps: TestApp[] = [alex, alexMia, priya, sam];
const named: [TestApp, string][] = [[alex, 'Sara'], [alexMia, 'Mia'], [priya, 'Juno'], [sam, 'Pip']];
for (const [a, n] of named) a.persona = { ...a.persona, name: n };
for (const a of apps) {
  if (a !== alex) a.providerFactory = alex.providerFactory;
  a.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', disclosureAcceptedAt: clock.now.toISOString(), setupDone: true, search: { provider: 'searxng', url: 'http://127.0.0.1:9' } } as never);
}
alex.settings.update({ ownerName: 'Alex' });
priya.settings.update({ ownerName: 'Priya' });
sam.settings.update({ ownerName: 'Sam' });
const KID: ChildProfile = { band: '8-12', since: clock.now.toISOString(), bedtime: null, minutesPerDay: 0, safeSearch: true, shopAllow: [] };

let samIn = true;
const person = (space: string, name: string, list: [string, TestApp][], child?: ChildProfile): HouseholdPerson => ({ space, name, ...(child ? { child } : {}), companions: () => list.map(([id]) => id), app: (id) => list.find(([x]) => x === id)?.[1] });
const directory: HouseholdDirectory = {
  people: () => [person('owner', 'Alex', [['main', alex], ['mia', alexMia]]), person(PRIYA, 'Priya', [['main', priya]]), ...(samIn ? [person(SAM, 'Sam', [['main', sam]], KID)] : [])],
  isParent: (space) => space === 'owner',
};
const rooms = new HouseholdRooms(join(dir, 'owner'));
setHouseholdRooms(rooms, directory);
after(() => {
  setHouseholdRooms(undefined, undefined);
  setMemberTools(undefined);
  for (const a of apps) a.store.close();
  cleanup();
});
beforeEach(() => {
  alex.script.length = 0;
  alex.requests.length = 0;
  alex.settings.update({ toolPermissions: {} });
});

const systemOf = (i: number) => String(alex.requests[i].messages[0].content);
const lastUserOf = (i: number) => String(alex.requests[i].messages.at(-1)?.content);
const copy = (a: TestApp, roomId: string) => a.store.findChannelConversation(GROUP_CHANNEL, roomId)!;
async function round(roomId: string, sender: string, companion: string, line: string, onEvent?: (ev: GroupEvent) => void): Promise<GroupEvent[]> {
  const r = householdRound(rooms, directory, rooms.get(roomId)!, sender, companion);
  const evs: GroupEvent[] = [];
  for await (const ev of runGroupRound({ room: r.room, rooms: r.rooms, members: r.members, viewerId: r.viewerId, text: line, signal: new AbortController().signal, household: r.household, adultRoom: false })) {
    evs.push(ev);
    onEvent?.(ev);
  }
  return evs;
}

test('a household group chat: every person sees it in their own list, each companion keeps her own copy', () => {
  assert.equal(existsSync(join(dir, 'owner', HOUSEHOLD_ROOMS_FILE)), false, 'nothing is written until someone starts one');
  assert.deepEqual(householdPeople(directory, PRIYA).map((p) => p.name), ['Alex', 'Sam']);
  const { room, copies } = createHouseholdRoom(rooms, directory, 'owner', { title: 'Dinner plans', people: [PRIYA], companions: ['main', 'mia'], turnStyle: 'everyone' }, clock.now);
  assert.deepEqual(room.seats, [{ space: 'owner', companion: 'main' }, { space: 'owner', companion: 'mia' }, { space: PRIYA, companion: 'main' }]);
  for (const a of [alex, alexMia, priya]) assert.equal(copy(a, room.id).title, 'Dinner plans');
  assert.equal(sam.store.findChannelConversation(GROUP_CHANNEL, room.id), undefined, 'Sam is not in it');
  assert.equal(Object.keys(copies).length, 3);
  // Priya's side: who is in it, which companion is hers.
  const view = householdRoomView(directory, room, PRIYA);
  assert.equal(view.household, true);
  assert.deepEqual(view.people.map((p) => [p.name, p.me]), [['Alex', false], ['Priya', true]]);
  assert.deepEqual(view.members.filter((m) => m.mine).map((m) => m.name), ['Juno']);
  // A face is served only for a seat the viewer shares a room with.
  assert.equal(seatApp(PRIYA, 'owner:mia'), alexMia);
  assert.equal(seatApp(SAM, 'owner:mia'), undefined);
  // Bounds: someone else is needed; your own companions only; at most 6 companions.
  assert.throws(() => createHouseholdRoom(rooms, directory, 'owner', { people: [], companions: ['main'] }, clock.now), (e: HouseholdRoomError) => e.status === 400);
  assert.throws(() => createHouseholdRoom(rooms, directory, PRIYA, { people: ['owner'], companions: ['mia'] }, clock.now), /No such companion/);
});

test("a line in a household room: the writer's own for their companions, someone else's (theirs, no tools, never adult, never a fact) for the others", async () => {
  const on = { on: true, confirmedAt: clock.now.toISOString() };
  for (const a of [alex, alexMia, priya]) a.settings.update({ adultMode: on });
  try {
    const { room } = createHouseholdRoom(rooms, directory, 'owner', { title: 'Weekend', people: [PRIYA], companions: ['main', 'mia'], turnStyle: 'everyone' }, clock.now);
    alex.script.push(text('Sounds fun, Alex.'), text('Count me in.'), text('Hi Alex!'));
    const evs = await round(room.id, 'owner', 'main', 'I have a sister called Lena.');
    assert.equal(evs.filter((e) => e.type === 'speaker').length, 3);
    // Alex's own companions: his line, tools offered; Priya's companion: someone else's line, no tools.
    assert.match(lastUserOf(0), /^\[Alex\]: I have a sister called Lena\./m);
    assert.ok((alex.requests[0].tools ?? []).some((t) => t.name === 'web_search'), 'his own companion may look things up for him');
    assert.match(lastUserOf(2), /\[Alex, another person in this group, not Priya\]: I have a sister called Lena\./);
    assert.match(systemOf(2), /The newest line is from Alex, not from Priya/);
    assert.match(systemOf(2), /Other people from Priya's household are in this chat too \(Alex\)/);
    assert.equal((alex.requests[2].tools ?? []).length, 0, 'no tools on someone else’s line');
    for (let i = 0; i < 3; i++) assert.ok(systemOf(i).includes(ADULT_OFF_NOTE), 'a household room is never adult');
    // Stored as theirs in Priya's companion's own database; not in Alex's companions' copies.
    const line = priya.store.messages(copy(priya, room.id).id).find((m) => m.role === 'user')!;
    assert.deepEqual(line.meta?.guest, { name: 'Alex', platform: 'household', id: 'owner' });
    assert.equal(alex.store.messages(copy(alex, room.id).id).find((m) => m.role === 'user')!.meta?.guest, undefined);
    assert.match(transcriptLine(line, 'Priya', 'UTC', 'Juno')!, /Alex \(another person in this group chat, not Priya\)/);
    // Her memory never learns it as a fact about Priya.
    alex.script.push(text(JSON.stringify({ summary: 'x', facts: [{ fact: 'Priya has a sister called Lena.', message_id: line.id, quote: 'I have a sister called Lena' }], sara: [], dates: [], decisions: [], promises: [], milestones: [], kept: [], outdated: [] })));
    const res = await summarizeConversation(priya, priya.memory!, copy(priya, room.id).id);
    assert.equal(res.factIds.length, 0);
    assert.ok(!priya.memory!.list({ limit: 50 }).some((m) => /Lena/.test(m.content)));
    // Every copy has every reply, labelled with whose companion spoke.
    const replies = priya.store.messages(copy(priya, room.id).id).filter((m) => m.role === 'assistant');
    assert.deepEqual(replies.map((m) => (m.meta?.speaker as { name: string; person: string }).person), ['Alex', 'Alex', 'Priya']);
  } finally {
    for (const a of [alex, alexMia, priya]) a.settings.update({ adultMode: undefined });
  }
});

test('approvals stay with whoever owns the tool: his card is his; her companion is never offered his tools', async () => {
  alex.settings.update({ toolPermissions: { web_search: 'ask' } });
  const { room } = createHouseholdRoom(rooms, directory, PRIYA, { title: 'Trip', people: ['owner'], companions: ['main'], turnStyle: 'everyone' }, clock.now);
  // Priya writes: Alex's companion hears someone else's line (no tools); Priya's own may use hers.
  alex.script.push(text('a'), text('b'));
  await round(room.id, PRIYA, 'main', 'look up trains');
  assert.equal((alex.requests[1].tools ?? []).length, 0, 'Alex’s companion: no tools on Priya’s line');
  // Alex writes: his companion asks; Priya can't answer his card, he can.
  alex.requests.length = 0;
  alex.script.push(text('Hi.'), [toolCall('c1', 'web_search', { query: 'trains' })], text('Found some.'));
  let asked = 0;
  await round(room.id, 'owner', 'main', 'find trains', (ev) => {
    if (ev.type !== 'approval') return;
    asked++;
    assert.equal(priya.approvals.decide(ev.approvalId, true), false, 'not Priya’s card');
    assert.equal(alex.approvals.decide(ev.approvalId, false), true, 'his own');
  });
  assert.equal(asked, 1);
  assert.equal((alex.requests[0].tools ?? []).length, 0, 'Priya’s companion (first seat) on Alex’s line: no tools');
});

test('a child in the room keeps it kid-safe and tool-free for everyone; only a parent can add a child', async () => {
  assert.throws(() => createHouseholdRoom(rooms, directory, PRIYA, { people: [SAM], companions: ['main'] }, clock.now), (e: HouseholdRoomError) => e.status === 403 && /Only a parent/.test(e.message));
  assert.throws(() => createHouseholdRoom(rooms, directory, SAM, { people: ['owner'], companions: ['main'] }, clock.now), (e: HouseholdRoomError) => e.status === 403);
  const { room } = createHouseholdRoom(rooms, directory, 'owner', { title: 'Homework', people: [SAM, PRIYA], companions: ['main'], turnStyle: 'everyone' }, clock.now);
  alex.script.push(text('a'), text('b'), text('c'));
  await round(room.id, 'owner', 'main', 'What should we cook tonight?');
  assert.equal(alex.requests.length, 3);
  for (let i = 0; i < 3; i++) {
    assert.match(systemOf(i), /a child \(age/, 'her rules for a child, for every companion');
    assert.match(systemOf(i), /Sam is a child: keep the whole chat suitable for a child/);
    assert.ok(systemOf(i).includes(ADULT_OFF_NOTE));
    assert.equal((alex.requests[i].tools ?? []).length, 0, 'no tools with a child in the room');
  }
});

test("changing your own side and leaving: never someone else's companions; copies kept; a room of one person doesn't answer", async () => {
  const { room } = createHouseholdRoom(rooms, directory, 'owner', { title: 'Book club', people: [PRIYA], companions: ['main'], turnStyle: 'everyone' }, clock.now);
  // Alex brings Mia too; Priya can't touch Alex's companions (she only has her own).
  let next = changeHouseholdRoom(rooms, directory, room, 'owner', { members: ['main', 'mia'] });
  assert.deepEqual(next.seats.map((s) => `${s.space}:${s.companion}`), ['owner:main', `${PRIYA}:main`, 'owner:mia']);
  assert.ok(copy(alexMia, room.id), 'Mia has her own copy now');
  assert.throws(() => changeHouseholdRoom(rooms, directory, next, PRIYA, { members: ['mia'] }), /No such companion/);
  assert.throws(() => changeHouseholdRoom(rooms, directory, next, SAM, { title: 'x' }), (e: HouseholdRoomError) => e.status === 403);
  next = changeHouseholdRoom(rooms, directory, next, PRIYA, { title: 'Book club 2' });
  for (const a of [alex, alexMia, priya]) assert.equal(copy(a, room.id).title, 'Book club 2');
  // Priya leaves: her copy stays with what was said, and a line says who left.
  next = leaveHouseholdRoom(rooms, directory, next, PRIYA);
  assert.ok(copy(priya, room.id));
  assert.ok(priya.store.messages(copy(priya, room.id).id).some((m) => m.role === 'notice' && /Juno left the group chat/.test(m.content)));
  assert.equal(householdRound(rooms, directory, next, 'owner', 'main').people, 1, 'one person left: the stream refuses to start a round');
  assert.throws(() => leaveHouseholdRoom(rooms, directory, next, PRIYA), (e: HouseholdRoomError) => e.status === 403);
});

test("someone else's lines never count to a member's own daily message limit", async () => {
  mkdirSync(join(dir, 'hh'), { recursive: true });
  const h = new HouseholdStore(join(dir, 'hh'), () => clock.now);
  const { code } = h.invite({ name: 'Priya', hours: 24, confirm18: true, limits: { models: [{ providerId: 'p', model: 'm' }], messagesPerDay: 0, costPerDay: 0, voice: true, pictures: true } });
  const { member } = h.redeem(code, true);
  const policy = new MemberPolicy(h, member.id, () => [priya], () => clock.now);
  const before = policy.today().messages;
  const c = priya.store.createConversation({ title: 'x', channel: GROUP_CHANNEL, channelKey: 'r1' });
  priya.store.addMessage(c.id, 'user', 'from Alex', { group: true, guest: { name: 'Alex', platform: 'household', id: 'owner' } });
  assert.equal(policy.today().messages, before);
  priya.store.addMessage(c.id, 'user', 'my own', { group: true });
  assert.equal(policy.today().messages, before + 1);
});

test('server tools for members: none by default (an update changes nothing), per member when the owner allows, never for hosted friends', () => {
  const tdir = join(dir, 'mt');
  // A member-tools.json from before (R7 shape) stays exactly as it was and gives no server tools.
  const old = { version: 1, everyone: { families: { web: 'ask' }, alwaysAsk: false }, members: { [PRIYA]: { families: { computer: 'off' } } }, updatedAt: '2026-11-01T00:00:00.000Z' };
  mkdirSync(tdir, { recursive: true });
  const raw = JSON.stringify(old, null, 2) + '\n';
  writeFileSync(join(tdir, MEMBER_TOOLS_FILE), raw);
  const mt = new MemberTools(tdir, () => clock.now);
  setMemberTools(mt);
  assert.deepEqual(mt.effective(PRIYA).serverTools, []);
  assert.deepEqual(mt.effective(PRIYA).families, { computer: 'off', 'mail-send': 'allow', web: 'ask', errands: 'allow', automations: 'allow' }, 'the R7 rules as they were');
  assert.equal(readFileSync(join(tdir, MEMBER_TOOLS_FILE), 'utf8'), raw, 'the file is untouched');
  let hosted = false;
  const search = memberServerTool(createWebSearchTool(() => ({ provider: 'searxng', url: 'http://127.0.0.1:9' })), () => PRIYA, () => hosted);
  const fetchT = memberServerTool(webFetchTool, () => PRIYA, () => hosted);
  const samSearch = memberServerTool(createWebSearchTool(() => ({ provider: 'searxng', url: 'http://127.0.0.1:9' })), () => SAM, () => false);
  assert.equal(search.isAvailable!(), false, 'not offered by default');
  assert.equal(fetchT.isAvailable!(), false);
  // The owner allows Priya his search (not page reading); Sam still has none.
  mt.set({ members: { [PRIYA]: { families: { computer: 'off' }, serverTools: ['web_search'] } } }, () => true);
  assert.equal(search.isAvailable!(), true);
  assert.equal(fetchT.isAvailable!(), false);
  assert.equal(samSearch.isAvailable!(), false);
  // Everyone's list applies to people without their own; a person's own list wins.
  mt.set({ everyone: { families: { web: 'ask' }, serverTools: ['web_search', 'web_fetch'] } }, () => true);
  assert.equal(samSearch.isAvailable!(), true);
  assert.equal(fetchT.isAvailable!(), false, 'Priya’s own list wins');
  // The R7 family rule still clamps it (web: ask → asks first; off → never).
  assert.equal(mt.clamp(PRIYA, 'web_search', 'auto'), 'ask');
  // A hosted friend never gets the owner's tools, whatever the rules say.
  hosted = true;
  assert.equal(search.isAvailable!(), false);
  assert.throws(() => mt.set({ everyone: { serverTools: ['shell'] } }, () => true), /offered server tools/);
});

test('imports for members: their own chat history into their own space only; a whole data file and children stay out', async () => {
  const rec = (over: Partial<MemberRecord> = {}): MemberRecord => ({ id: PRIYA, name: 'Priya', createdAt: '', status: 'active', ownerConfirmed18At: '', memberConfirmed18At: '', limits: { models: [], messagesPerDay: 0, costPerDay: 0, voice: true, pictures: true }, ...over });
  for (const [m, p] of [['GET', ['history-import']], ['POST', ['history-import', 'preview']], ['POST', ['history-import', 'run']], ['POST', ['import', 'preview']], ['POST', ['import', 'x1', 'confirm']]] as const) assert.equal(memberRouteCheck(rec(), m, [...p]), undefined, `${m} ${p.join('/')}`);
  assert.equal(memberRouteCheck(rec(), 'POST', ['import'])?.ownerOnly, true, 'restoring a whole data file is the owner’s');
  assert.equal(memberRouteCheck(rec({ child: KID }), 'POST', ['history-import', 'preview'])?.status, 403, 'a child doesn’t import');
  // Priya's importer reads and writes only her own space.
  const ownerConvs = alex.store.listConversations().length;
  const hi = new HistoryImporter(() => priya);
  assert.ok(hi.dir.startsWith(priya.dataDir), 'uploads land in her own folder');
  const path = hi.uploadPath();
  writeFileSync(path, chatgptZip(2));
  const pv = hi.preview(path);
  hi.uploadDone(path);
  const done = await hi.run(pv.id, { learn: false });
  assert.equal(done.imported, 2);
  assert.ok(priya.store.listConversations().length >= 2);
  assert.equal(alex.store.listConversations().length, ownerConvs, 'nothing reaches the owner’s space');
  samIn = true;
});

test('through the app: people to pick, start one, it shows in the list, a round streams, settings, no chat-app links, leave', async () => {
  const { OwnerAuth } = await import('../src/auth.ts');
  const { CompanionManager, MAIN_ID } = await import('../src/companions.ts');
  const { CompanionHub, EventHub } = await import('../src/events.ts');
  const { createSaraServer, pickCompanion } = await import('../src/server.ts');
  const { createServer } = await import('node:http');
  const { ROOT } = await import('./helpers.ts');
  const odir = join(dir, 'owner');
  const auth = new OwnerAuth(odir, () => clock.now);
  const token = auth.newToken!;
  const companions = new CompanionManager(odir);
  const hub = new EventHub();
  alex.companionId = MAIN_ID;
  alex.rootDir = odir;
  alex.companions = companions;
  alex.events = new CompanionHub(hub, MAIN_ID);
  companions.add({ id: MAIN_ID, app: alex, server: createSaraServer({ app: alex, auth, webDir: join(ROOT, 'web'), companions }), start() {}, async stop() {} });
  const front = createServer((req, res) => void pickCompanion(companions, req).server.emit('request', req, res));
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(front.address() as import('node:net').AddressInfo).port}`;
  const api = (path: string, o: { method?: string; body?: unknown } = {}) => fetch(base + path, { method: o.method ?? 'GET', headers: { authorization: `Bearer ${token}`, ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: o.body !== undefined ? JSON.stringify(o.body) : undefined });
  try {
    samIn = false;
    const people = (await (await api('/api/groups/household/people')).json()) as { people: { space: string; name: string }[] };
    assert.deepEqual(people.people.map((p) => p.name), ['Priya']);
    const made = await api('/api/groups/household', { method: 'POST', body: { title: 'Movie night', people: [PRIYA], companions: [MAIN_ID], turnStyle: 'everyone' } });
    assert.equal(made.status, 201);
    const m = (await made.json()) as { room: { id: string; household: boolean }; conversationId: string; companion: string | null };
    assert.equal(m.room.household, true);
    assert.equal(m.companion, null);
    // In his chat list, as a group chat with who is in it.
    const list = (await (await api('/api/conversations')).json()) as { id: string; group?: { household?: boolean; members: { name: string }[] } }[];
    const row = list.find((c) => c.id === m.conversationId)!;
    assert.equal(row.group?.household, true);
    assert.deepEqual(row.group?.members.map((x) => x.name), ['Sara', 'Juno']);
    // A round from his copy: both answer; Priya's copy has his line as someone else's.
    alex.script.push(text('Popcorn!'), text('I pick the film.'));
    const stream = await (await api(`/api/conversations/${m.conversationId}/messages`, { method: 'POST', body: { content: 'Friday at 8?' } })).text();
    assert.equal(stream.split('\n').filter((l) => l === 'event: speaker').length, 2);
    assert.equal(priya.store.messages(copy(priya, m.room.id).id).find((x) => x.role === 'user')!.meta?.guest !== undefined, true);
    // Settings from his side; chat-app links are not for household rooms.
    assert.equal((await api(`/api/groups/${m.room.id}`, { method: 'PATCH', body: { title: 'Film night' } })).status, 200);
    assert.equal(copy(priya, m.room.id).title, 'Film night');
    assert.equal((await api(`/api/groups/${m.room.id}/links`, { method: 'POST', body: { bridge: 'telegram', key: '1' } })).status, 400);
    // His companion's face by seat id.
    assert.equal((await api(`/api/companions/${encodeURIComponent('owner:main')}/face`)).status, 200);
    // He leaves: one person left, the room no longer answers.
    assert.equal((await api(`/api/groups/${m.room.id}/leave`, { method: 'POST', body: {} })).status, 200);
    assert.equal((await api(`/api/conversations/${m.conversationId}/messages`, { method: 'POST', body: { content: 'still there?' } })).status, 409);
  } finally {
    samIn = true;
    front.close();
  }
});

test("the wall between people: answering someone else's line, nothing private of her own person is in her instructions; on his turns she is told to keep it out", async () => {
  const mem = alex.memory!.add({ kind: 'fact', content: 'Alex keeps bees on the roof', conversationId: null, sourceMessageId: null, happenedOn: '2026-11-01' });
  try {
    const { room } = createHouseholdRoom(rooms, directory, 'owner', { title: 'Wall', people: [PRIYA], companions: ['main'], turnStyle: 'everyone' }, clock.now);
    // Alex's own line: his companion has what she knows of him, and the rule to keep it out of the room.
    alex.script.push(text('Hi Alex.'), text('Hi Alex!'));
    await round(room.id, 'owner', 'main', 'What do bees do in winter?');
    assert.match(systemOf(0), /keeps bees on the roof/, 'his own turn: his memories are there (positive control)');
    assert.match(systemOf(0), /never tell the others what Alex does with you or talks to you about in private/);
    alex.requests.length = 0;
    // Priya asks Alex's companion about him: none of his memories are in that turn.
    alex.script.push(text('That is between me and Alex.'), text('Ask him!'));
    await round(room.id, PRIYA, 'main', 'Sara, what does Alex talk to you about when I am not around?');
    const his = alex.requests.findIndex((r) => /The newest line is from Priya, not from Alex/.test(String(r.messages[0].content)));
    assert.ok(his >= 0, "Alex's companion answered Priya's line");
    assert.ok(!systemOf(his).includes('keeps bees'), "Priya's line: Alex's memories are not in his companion's instructions");
    assert.equal((alex.requests[his].tools ?? []).length, 0);
  } finally {
    alex.memory!.delete(mem.id);
  }
});
