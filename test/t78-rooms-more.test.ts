// T78: what C24's group rooms left open. Discord: each companion posts under her own name through
// one webhook per linked channel (kept in the vault, never logged), the name prefix when her bot may
// not make one, the Server Members intent only while a channel is linked (joins and leaves; plain
// words when Discord refuses it). Documents and voice notes in linked rooms on both bridges, and
// Telegram's privacy-mode hint in the room settings. Fake Bot API, Discord REST and gateway only;
// scripted models, invented people, no network.
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { DISCORD_MEMBERS_INTENT, DISCORD_VAULT, DiscordBridge, discordHookVault, HOOK_NO_PERMISSION_NOTE, HOOK_ON_NOTE, hookName, MEMBERS_OFF_NOTE, type GatewaySocket } from '../src/bridges/discord.ts';
import { DOCS_OWNER_ONLY_LINE, TG_PRIVACY_NOTE } from '../src/bridges/group-room.ts';
import { noteRoom } from '../src/bridges/rooms.ts';
import { TELEGRAM_VAULT, TelegramBridge } from '../src/bridges/telegram.ts';
import { CompanionManager, CompanionSettings, LinkedToolRegistry, MAIN_ID, createCompanionDir, newCompanionPersona, type Companion } from '../src/companions.ts';
import { CompanionHub, EventHub } from '../src/events.ts';
import { GROUP_CHANNEL, groupRooms, type GroupRoom } from '../src/group.ts';
import { LibraryStore } from '../src/library/store.ts';
import { loadPersona } from '../src/persona.ts';
import { createSaraServer, pickCompanion } from '../src/server.ts';
import { Speech } from '../src/speech.ts';
import { carriedTaint } from '../src/taint.ts';
import { UsageStore } from '../src/usage.ts';
import { listen, makeApp, readBody, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-29T15:00:00Z') };
const auth = new OwnerAuth(dir, () => clock.now);
const token = auth.newToken!;
const hub = new EventHub();
const companions = new CompanionManager(dir);
const mainApp = makeApp(dir, clock);

class FakeSpeech extends Speech {
  heard = 0;
  says = 'Mia, what did you think of the ending?';
  canHearNotes() {
    return true;
  }
  async transcribe() {
    this.heard++;
    return this.says;
  }
}
const speech = new FakeSpeech(mainApp);
mainApp.speech = speech;

/** Each companion's own library; reading is instant here (the worker isn't running). */
function giveLibrary(app: TestApp, cdir: string): void {
  const lib = new LibraryStore(app.store.db, cdir, () => clock.now);
  app.library = lib;
  app.libraryNudge = () => {
    for (const d of lib.waiting(50)) lib.setStatus(d.id, 'ready');
  };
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
  giveLibrary(app, cdir);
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
  for (const c of [mia, zoe]) c.app.settings.update({ disclosureAcceptedAt: clock.now.toISOString() });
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
  mainApp.bridges = undefined;
  // No room of an earlier test is still linked.
  for (const r of rooms.list()) for (const l of r.links ?? []) rooms.unlink(l.bridge, l.key);
});

const rooms = groupRooms(dir);
const api = (path: string, opts: { method?: string; body?: unknown } = {}) =>
  fetch(base + path, { method: opts.method ?? 'GET', headers: { authorization: `Bearer ${token}`, ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
async function makeRoom(ms: Companion[], title: string): Promise<GroupRoom> {
  const made = (await (await api('/api/groups', { method: 'POST', body: { title, members: ms.map((c) => c.id), turnStyle: 'everyone' } })).json()) as { room: { id: string } };
  return rooms.get(made.room.id)!;
}
const copyOf = (c: Companion, roomId: string) => c.app.store.findChannelConversation(GROUP_CHANNEL, roomId)!;
const userLines = (c: Companion, roomId: string) => c.app.store.messages(copyOf(c, roomId).id).filter((m) => m.role === 'user');
const notices = (c: Companion, roomId: string) => c.app.store.messages(copyOf(c, roomId).id).filter((m) => m.role === 'notice' && m.content.startsWith('group:')).map((m) => m.content.slice(6));
const linkNotesOf = async (roomId: string) => (((await (await api('/api/groups')).json()) as { rooms: { id: string; links: { key: string; notes: string[] }[] }[] }).rooms.find((r) => r.id === roomId)?.links ?? []).map((l) => l.notes);
/** Every console line while `fn` runs (to check a secret never reaches the log). */
async function logged(fn: () => Promise<void>): Promise<string> {
  const lines: string[] = [];
  const keep = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  for (const k of Object.keys(keep) as (keyof typeof keep)[]) console[k] = (...a: unknown[]) => void lines.push(a.map(String).join(' '));
  try {
    await fn();
  } finally {
    Object.assign(console, keep);
  }
  return lines.join('\n');
}

// ------------------------------------------------------------------ Discord, against a fake REST API and gateway

const D_TOKEN = ['MTIzNDU2Nzg5MDEyMzQ1Njc4', 'GabcDE', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('.');
const D_OWNER = { id: '100', username: 'alex', global_name: 'Alex' };
const HOOK_TOKEN = 'hook-token-not-for-logs';

interface FakeSock extends GatewaySocket {
  sent: { op: number; d: { intents?: number } }[];
  closed: boolean;
}
async function fakeDiscord(o: { webhooks?: 'ok' | 'forbidden' } = {}) {
  const sent: { method: string; path: string; body: Record<string, unknown> }[] = [];
  const files: Record<string, { type: string; body: Buffer }> = {};
  const { server, url } = await listen(async (req, res) => {
    const path = req.url ?? '';
    if (path.startsWith('/att/')) {
      const f = files[path];
      return void res.writeHead(f ? 200 : 404, { 'content-type': f?.type ?? 'text/plain' }).end(f?.body ?? '');
    }
    const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
    sent.push({ method: req.method ?? '', path, body });
    let status = 200;
    let result: unknown = {};
    if (path === '/users/@me') result = { id: '900', username: 'Sara', bot: true };
    else if (/^\/channels\/\d+$/.test(path) && req.method === 'GET') result = { id: path.split('/')[2], name: 'books', guild_id: '55', nsfw: false };
    else if (path === '/guilds/55') result = { name: 'Readers' };
    else if (/^\/channels\/\d+\/webhooks$/.test(path)) {
      if (o.webhooks === 'forbidden') [status, result] = [403, { message: 'Missing Permissions', code: 50013 }];
      else result = req.method === 'GET' ? [] : { id: '7001', token: HOOK_TOKEN, type: 1, application_id: null, user: { id: '900' } };
    } else if (path.startsWith('/webhooks/7001/') && req.method === 'POST') result = { id: String(8000 + sent.length) };
    else if (path.startsWith('/webhooks/') && req.method === 'DELETE') return void res.writeHead(204).end();
    else if (path.endsWith('/messages') && req.method === 'POST') result = { id: String(sent.length) };
    else if (path.endsWith('/typing')) return void res.writeHead(204).end();
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  });
  const socks: FakeSock[] = [];
  const connect = () => {
    const s: FakeSock = { sent: [], closed: false, send: (d) => void s.sent.push(JSON.parse(d)), close: () => void (s.closed = true), onmessage: null, onclose: null };
    socks.push(s);
    return s;
  };
  mainApp.settings.update({ discord: { enabled: true, allowServers: true, mirror: false, ownerUserId: D_OWNER.id } });
  mainApp.vault.set(DISCORD_VAULT, D_TOKEN);
  const bridge = new DiscordBridge(mainApp, { api: url, connect });
  await bridge.restart();
  mainApp.bridges = { discord: bridge };
  return {
    bridge, sent, socks, url, files,
    posted: (ch: string) => sent.filter((s) => s.method === 'POST' && s.path === `/channels/${ch}/messages`).map((s) => String(s.body.content)),
    hooked: () => sent.filter((s) => s.method === 'POST' && s.path.startsWith('/webhooks/7001/')).map((s) => s.body),
    close: () => {
      bridge.stop();
      server.close();
      mainApp.settings.update({ discord: { enabled: false } as never });
    },
  };
}
/** One gateway event (the bridge handles it on its own; a moment for its REST calls). */
const gateway = async (s: FakeSock, t: string | null, d: unknown, op = 0) => {
  s.onmessage?.(JSON.stringify({ op, d, s: null, t }));
  await new Promise((r) => setTimeout(r, 60));
};

test('discord: each companion posts under her own name through the channel\'s webhook (kept in the vault, never logged); unlinking removes it', async () => {
  const dc = await fakeDiscord();
  const keep = { access: process.env.SARA_ACCESS, url: process.env.SARA_PUBLIC_URL };
  process.env.SARA_ACCESS = 'domain';
  process.env.SARA_PUBLIC_URL = 'https://sara.example.test';
  try {
    const room = await makeRoom([sara, zoe], 'Readers');
    noteRoom(mainApp, { bridge: 'discord', key: '400', kind: 'room', title: 'books', parentTitle: 'Readers' });
    const log = await logged(async () => {
      const r = await api(`/api/groups/${room.id}/links`, { method: 'POST', body: { bridge: 'discord', key: '400' } });
      assert.equal(r.status, 200);
      assert.deepEqual(((await r.json()) as { room: { links: { notes: string[] }[] } }).room.links[0].notes, [HOOK_ON_NOTE], 'the settings say how they post');
      mainApp.script.push(text('Hello Alex.'), text('Hey!'));
      await dc.bridge.handleMessage({ id: 'm1', channel_id: '400', guild_id: '55', author: D_OWNER, content: 'Zoë, what are you reading?' });
    });
    // One webhook, made once, its token only in the vault.
    assert.equal(dc.sent.filter((s) => s.method === 'POST' && s.path === '/channels/400/webhooks').length, 1);
    assert.match(String(mainApp.vault.get(discordHookVault('400'))), new RegExp(HOOK_TOKEN));
    assert.ok(!log.includes(HOOK_TOKEN), 'the webhook token is never logged');
    assert.ok(!JSON.stringify(mainApp.settings.get()).includes(HOOK_TOKEN), 'nor kept in the settings');
    // Each reply under her own name, the bare text; the public built-in face for Sara, none for Zoë.
    const hooked = dc.hooked();
    assert.deepEqual(hooked.map((b) => [b.username, b.content]), [['Sara', 'Hello Alex.'], ['Zoë', 'Hey!']]);
    assert.equal(hooked[0].avatar_url, 'https://sara.example.test/app-icon.png?s=256');
    assert.equal(hooked[1].avatar_url, undefined, 'a companion without a public picture gets none');
    assert.deepEqual(hooked[0].allowed_mentions, { parse: [] });
    assert.ok(!dc.posted('400').some((t) => t.startsWith('**')), 'no name-prefixed lines from the bot');
    // Her own webhook posts coming back through the gateway start nothing.
    const n = mainApp.requests.length;
    await dc.bridge.handleMessage({ id: 'm2', channel_id: '400', guild_id: '55', author: { id: '7001', username: 'Zoë', bot: true }, webhook_id: '7001', content: 'Sara, what about you?' });
    assert.equal(mainApp.requests.length, n);
    // A reply to one of their posts calls on the room (no name needed).
    mainApp.script.push(text('It was good.'), text('Agreed.'));
    await dc.bridge.handleMessage({ id: 'm3', channel_id: '400', guild_id: '55', author: D_OWNER, content: 'and the ending?', referenced_message: { id: 'x', author: { id: '7001', username: 'Zoë' }, webhook_id: '7001' } as never });
    assert.deepEqual(dc.hooked().slice(2).map((b) => b.content), ['It was good.', 'Agreed.']);
    // Unlinked: the webhook is deleted in Discord and forgotten here.
    assert.equal((await api(`/api/groups/${room.id}/links`, { method: 'DELETE', body: { bridge: 'discord', key: '400' } })).status, 200);
    assert.equal(mainApp.vault.get(discordHookVault('400')), undefined);
    assert.ok(dc.sent.some((s) => s.method === 'DELETE' && s.path === `/webhooks/7001/${HOOK_TOKEN}`));
  } finally {
    process.env.SARA_ACCESS = keep.access;
    process.env.SARA_PUBLIC_URL = keep.url;
    if (keep.access === undefined) delete process.env.SARA_ACCESS;
    if (keep.url === undefined) delete process.env.SARA_PUBLIC_URL;
    dc.close();
  }
});

test('discord: without Manage Webhooks the name goes in front, and the settings say why', async () => {
  const dc = await fakeDiscord({ webhooks: 'forbidden' });
  try {
    const room = await makeRoom([sara, zoe], 'No hooks');
    noteRoom(mainApp, { bridge: 'discord', key: '401', kind: 'room', title: 'books', parentTitle: 'Readers' });
    const r = await api(`/api/groups/${room.id}/links`, { method: 'POST', body: { bridge: 'discord', key: '401' } });
    assert.deepEqual(((await r.json()) as { room: { links: { notes: string[] }[] } }).room.links[0].notes, [HOOK_NO_PERMISSION_NOTE]);
    mainApp.script.push(text('Hello Alex.'), text('Hey!'));
    await dc.bridge.handleMessage({ id: 'm1', channel_id: '401', guild_id: '55', author: D_OWNER, content: 'Zoë, hi' });
    assert.deepEqual(dc.posted('401').filter((t) => !t.startsWith('ℹ️')), ['**Sara:** Hello Alex.', '**Zoë:** Hey!']);
    assert.equal(dc.hooked().length, 0);
    // It isn't asked again for every reply (a few minutes later, or when the chat is linked again).
    assert.equal(dc.sent.filter((s) => s.path === '/channels/401/webhooks').length, 1);
    assert.equal(mainApp.vault.get(discordHookVault('401')), undefined);
  } finally {
    dc.close();
  }
});

test('discord: the Server Members intent only while a channel is linked: joins and leaves, and plain words when Discord refuses it', async () => {
  const dc = await fakeDiscord();
  try {
    const hello = async (s: FakeSock) => {
      await gateway(s, null, { heartbeat_interval: 3_600_000 }, 10);
      return s.sent.find((x) => x.op === 2)!.d.intents!;
    };
    // Nothing linked: not asked for.
    assert.equal((await hello(dc.socks[0])) & DISCORD_MEMBERS_INTENT, 0);
    const room = await makeRoom([sara, zoe], 'Members');
    noteRoom(mainApp, { bridge: 'discord', key: '402', kind: 'room', title: 'books', parentTitle: 'Readers' });
    // Linking changes the intents: the gateway connects again.
    assert.equal((await api(`/api/groups/${room.id}/links`, { method: 'POST', body: { bridge: 'discord', key: '402' } })).status, 200);
    assert.equal(dc.socks[0].closed, true);
    // A fresh connection (restart instead of waiting for the reconnect timer) asks for it.
    await dc.bridge.restart();
    const s1 = dc.socks.at(-1)!;
    assert.notEqual((await hello(s1)) & DISCORD_MEMBERS_INTENT, 0);
    await gateway(s1, 'READY', { user: { id: '900', username: 'Sara', bot: true }, application: { id: '990' } });
    // Joins and leaves of the channel's server (its server is asked for once).
    await gateway(s1, 'GUILD_MEMBER_ADD', { guild_id: '55', user: { id: '301', username: 'kim', global_name: 'Kim' } });
    // The welcome line would say it twice: not used while the intent is on.
    await dc.bridge.handleMessage({ id: 'w1', channel_id: '402', guild_id: '55', author: { id: '301', username: 'kim', global_name: 'Kim' }, content: '', type: 7 } as never);
    await gateway(s1, 'GUILD_MEMBER_REMOVE', { guild_id: '55', user: { id: '301', username: 'kim', global_name: 'Kim' } });
    // Another server's people and bots: nothing.
    await gateway(s1, 'GUILD_MEMBER_ADD', { guild_id: '56', user: { id: '302', username: 'lee' } });
    await gateway(s1, 'GUILD_MEMBER_ADD', { guild_id: '55', user: { id: '303', username: 'robot', bot: true } });
    for (const c of [sara, zoe]) assert.deepEqual(notices(c, room.id), ['Kim joined the group on Discord.', 'Kim left the group on Discord.']);
    assert.ok(!(await linkNotesOf(room.id))[0].includes(MEMBERS_OFF_NOTE));
    // Discord refuses it (off in the developer portal): on again without it, and the settings say so.
    await dc.bridge.restart();
    const s2 = dc.socks.at(-1)!;
    assert.notEqual((await hello(s2)) & DISCORD_MEMBERS_INTENT, 0);
    s2.onclose?.(4014);
    for (let i = 0; i < 100 && dc.socks.at(-1) === s2; i++) await new Promise((r) => setTimeout(r, 30));
    const s3 = dc.socks.at(-1)!;
    assert.notEqual(s3, s2, 'connected again');
    assert.equal((await hello(s3)) & DISCORD_MEMBERS_INTENT, 0);
    assert.equal(dc.bridge.status().error, null, 'Discord itself keeps working');
    assert.ok((await linkNotesOf(room.id))[0].includes(MEMBERS_OFF_NOTE));
    // Without the intent the welcome line is how a join shows.
    await dc.bridge.handleMessage({ id: 'w2', channel_id: '402', guild_id: '55', author: { id: '304', username: 'sam', global_name: 'Sam' }, content: '', type: 7 } as never);
    assert.equal(notices(sara, room.id).at(-1), 'Sam joined the group on Discord.');
  } finally {
    dc.close();
  }
});

test('discord: documents and voice messages in a linked channel: the owner\'s document in each member\'s own library, his voice heard, someone else\'s document refused', async () => {
  const dc = await fakeDiscord({ webhooks: 'forbidden' });
  try {
    const room = await makeRoom([sara, zoe], 'Docs');
    noteRoom(mainApp, { bridge: 'discord', key: '403', kind: 'room', title: 'books', parentTitle: 'Readers' });
    rooms.link(room.id, { bridge: 'discord', key: '403', title: '#books · Readers' }, clock.now);
    dc.files['/att/notes.txt'] = { type: 'text/plain', body: Buffer.from('Chapter notes: the lighthouse keeper leaves in chapter nine.') };
    dc.files['/att/voice.ogg'] = { type: 'audio/ogg', body: Buffer.alloc(2000) };
    mainApp.script.push(text('Got it.'), text('Thanks!'));
    await dc.bridge.handleMessage({ id: 'd1', channel_id: '403', guild_id: '55', author: D_OWNER, content: '<@900> notes for you both', mentions: [{ id: '900', username: 'Sara' }], attachments: [{ id: 'a1', url: `${dc.url}/att/notes.txt`, filename: 'notes.txt', content_type: 'text/plain', size: 60 }] });
    const ids = new Set<number>();
    for (const c of [sara, zoe]) {
      const line = userLines(c, room.id).at(-1)!;
      const docs = line.meta?.docs as { id: number; name: string; keep: boolean }[];
      assert.equal(docs.length, 1);
      assert.equal(docs[0].name, 'notes.txt');
      assert.equal(c.app.library!.get(docs[0].id)?.name, 'notes.txt', `${c.app.persona.name}'s own library has it`);
      assert.equal(line.meta?.outside, true, 'a document is outside words in every copy');
      ids.add(docs[0].id);
    }
    assert.ok(mainApp.requests.every((q) => /the owner shared a document with this message: "notes\.txt"/.test(String(q.messages.at(-1)?.content))));
    // His voice message: heard by the same transcription as in his DMs, a line of his own in every copy.
    speech.says = 'Zoë, what did you think of the ending?';
    mainApp.script.push(text('Sad.'), text('Lovely.'));
    await dc.bridge.handleMessage({ id: 'v1', channel_id: '403', guild_id: '55', author: D_OWNER, content: '', flags: 8192, attachments: [{ id: 'a2', url: `${dc.url}/att/voice.ogg`, filename: 'voice-message.ogg', content_type: 'audio/ogg', size: 2000 }] });
    for (const c of [sara, zoe]) assert.equal(userLines(c, room.id).at(-1)!.content, '🎤 Zoë, what did you think of the ending?');
    // Someone else's voice message that doesn't reply to them: not even transcribed.
    const heard = speech.heard;
    await dc.bridge.handleMessage({ id: 'v2', channel_id: '403', guild_id: '55', author: { id: '200', username: 'priya' }, content: '', flags: 8192, attachments: [{ id: 'a3', url: `${dc.url}/att/voice.ogg`, content_type: 'audio/ogg', size: 2000 }] });
    assert.equal(speech.heard, heard);
    // T199: someone else's document is read once for the round (fenced as theirs), never kept; their words reach the room.
    const libBefore = sara.app.library!.list().length;
    mainApp.script.push(text('Hi Priya.'), text('Hello.'));
    await dc.bridge.handleMessage({ id: 'd2', channel_id: '403', guild_id: '55', author: { id: '200', username: 'priya', global_name: 'Priya' }, content: 'Zoë, read this', attachments: [{ id: 'a4', url: `${dc.url}/att/notes.txt`, filename: 'notes.txt', content_type: 'text/plain', size: 60 }] });
    assert.ok(!dc.posted('403').includes(DOCS_OWNER_ONLY_LINE));
    assert.equal(sara.app.library!.list().length, libBefore);
    const last = userLines(zoe, room.id).at(-1)!;
    assert.equal(last.content, 'Zoë, read this\n📄 notes.txt');
    assert.equal(last.meta?.docs, undefined);
    assert.ok(!last.content.includes('lighthouse keeper'), 'the text is never stored');
    assert.match(String(mainApp.requests.at(-1)?.messages.at(-1)?.content), /\| Chapter notes: the lighthouse keeper leaves in chapter nine\./);
  } finally {
    dc.close();
  }
});

test('the webhook name Discord accepts', () => {
  assert.equal(hookName('Mia'), 'Mia');
  assert.equal(hookName('Discord Clyde'), '?');
  assert.equal(hookName('@Zoë: #1'), 'Zoë 1');
  assert.equal(hookName('x'.repeat(90)).length, 80);
});

test('a document in a group chat holds outside words for that turn and the owner\'s next two messages', () => {
  const doc = { role: 'user', content: '📄 notes.txt', meta: { outside: true } };
  const reply = { role: 'assistant', content: 'ok' };
  const mine = (n: number) => Array.from({ length: n }, () => [reply, { role: 'user', content: 'and?' }]).flat();
  const turns = 3; // as runTurn asks (its own message is already stored)
  assert.equal(carriedTaint([doc], turns), true);
  assert.equal(carriedTaint([doc, ...mine(2)], turns), true);
  assert.equal(carriedTaint([doc, ...mine(3)], turns), false);
  assert.equal(carriedTaint([{ role: 'user', content: 'hi' }], turns), false);
});

// ------------------------------------------------------------------ Telegram, against a fake Bot API

const TG_TOKEN = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const OWNER_TG = 1001;
async function fakeTelegram(me: Record<string, unknown> = {}) {
  const sent: { method: string; body: Record<string, unknown> }[] = [];
  const files: Record<string, Buffer> = { doc1: Buffer.from('Reading list: The Lighthouse, then Winter Rooms.'), voice1: Buffer.alloc(3000) };
  const { server, url } = await listen(async (req, res) => {
    const path = req.url ?? '';
    if (path.startsWith('/file/bot')) return void res.writeHead(200).end(files[path.split('/').pop()!] ?? Buffer.alloc(0));
    const method = path.split('/').pop()!;
    const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
    sent.push({ method, body });
    const result = method === 'getMe' ? { id: 999, is_bot: true, username: 'sara_test_bot', ...me } : method === 'getUpdates' ? await new Promise((r) => setTimeout(() => r([]), 50)) : method === 'sendMessage' ? { message_id: sent.length } : method === 'getFile' ? { file_path: `files/${String(body.file_id)}` } : true;
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, result }));
  });
  mainApp.settings.update({ telegram: { enabled: true, allowOthers: true, mirror: false, ownerChatId: OWNER_TG } });
  mainApp.vault.set(TELEGRAM_VAULT, TG_TOKEN);
  const bridge = new TelegramBridge(mainApp, { apiBase: url });
  await bridge.restart();
  mainApp.bridges = { telegram: bridge };
  return {
    bridge, sent,
    texts: (chat: number) => sent.filter((s) => s.method === 'sendMessage' && s.body.chat_id === chat).map((s) => String(s.body.text)),
    close: () => {
      bridge.stop();
      server.close();
      mainApp.settings.update({ telegram: { enabled: false } as never });
    },
  };
}
let uid = 1;
const GROUP = -510;
const groupMsg = (fields: Record<string, unknown>, from: { id: number; first_name: string } = { id: OWNER_TG, first_name: 'Alex' }) => ({ update_id: uid++, message: { message_id: uid, chat: { id: GROUP, type: 'supergroup' as const, title: 'Book club' }, from, ...fields } });

test('telegram: the privacy-mode hint in the room settings, only while her bot\'s privacy mode is on', async () => {
  let tg = await fakeTelegram();
  try {
    const room = await makeRoom([sara, mia], 'Hint');
    noteRoom(mainApp, { bridge: 'telegram', key: '-520', kind: 'room', title: 'Hint' });
    const r = await api(`/api/groups/${room.id}/links`, { method: 'POST', body: { bridge: 'telegram', key: '-520' } });
    const notes = ((await r.json()) as { room: { links: { notes: string[] }[] } }).room.links[0].notes;
    assert.deepEqual(notes, [TG_PRIVACY_NOTE]);
    assert.match(notes[0], /@BotFather.*\/setprivacy.*Disable/);
    tg.close();
    tg = await fakeTelegram({ can_read_all_group_messages: true });
    assert.deepEqual(await linkNotesOf(room.id), [[]]);
  } finally {
    tg.close();
  }
});

test('telegram: documents and voice notes in a linked group: each member\'s own copy, his voice heard, someone else\'s document refused', async () => {
  const tg = await fakeTelegram();
  try {
    const room = await makeRoom([sara, mia], 'Book club');
    noteRoom(mainApp, { bridge: 'telegram', key: String(GROUP), kind: 'room', title: 'Book club' });
    rooms.link(room.id, { bridge: 'telegram', key: String(GROUP), title: 'Book club' }, clock.now);
    // His document with a caption that calls on the room.
    mainApp.script.push(text('Noted.'), text('Lovely list.'));
    await tg.bridge.handle(groupMsg({ caption: 'Mia, our list', document: { file_id: 'doc1', file_name: 'list.txt', mime_type: 'text/plain', file_size: 50 } }));
    const docIds: number[] = [];
    for (const c of [sara, mia]) {
      const line = userLines(c, room.id).at(-1)!;
      assert.equal(line.content, 'Mia, our list');
      const docs = line.meta?.docs as { id: number; name: string }[];
      assert.equal(docs?.[0]?.name, 'list.txt');
      assert.ok(c.app.library!.get(docs[0].id), `${c.app.persona.name}'s own library`);
      assert.equal(line.meta?.outside, true);
      docIds.push(docs[0].id);
    }
    assert.ok(tg.texts(GROUP).includes('Sara: Noted.'));
    // A document alone (no caption) from him, replying to her bot: named in the line.
    mainApp.script.push(text('Got it.'), text('Me too.'));
    await tg.bridge.handle(groupMsg({ reply_to_message: { message_id: 1, from: { id: 999, is_bot: true, first_name: 'Sara' }, chat: { id: GROUP, type: 'supergroup' } }, document: { file_id: 'doc1', file_name: 'list.txt', mime_type: 'text/plain', file_size: 50 } }));
    assert.equal(userLines(mia, room.id).at(-1)!.content, '📄 list.txt');
    // His voice note naming Mia: heard, his own line in every copy.
    speech.says = 'Mia, what did you think of the ending?';
    mainApp.script.push(text('Sad.'), text('Hopeful.'));
    await tg.bridge.handle(groupMsg({ voice: { file_id: 'voice1', duration: 2, file_size: 3000 } }));
    for (const c of [sara, mia]) {
      const line = userLines(c, room.id).at(-1)!;
      assert.equal(line.content, '🎤 Mia, what did you think of the ending?');
      assert.equal(line.meta?.guest, undefined, 'his line is his');
    }
    // His voice note that names nobody: heard, nothing answered.
    speech.says = 'just thinking out loud';
    const before = tg.texts(GROUP).length;
    await tg.bridge.handle(groupMsg({ voice: { file_id: 'voice1', duration: 2, file_size: 3000 } }));
    assert.equal(tg.texts(GROUP).length, before);
    // Someone else's voice note that doesn't reply to her: not transcribed.
    const priya = { id: 2002, first_name: 'Priya' };
    const heard = speech.heard;
    await tg.bridge.handle(groupMsg({ voice: { file_id: 'voice1', duration: 2, file_size: 3000 } }, priya));
    assert.equal(speech.heard, heard);
    // T199: someone else's document is read once for the round, never kept; their caption reaches the room as theirs.
    const libBefore = mia.app.library!.list().length;
    mainApp.script.push(text('Hi Priya.'), text('Hello.'));
    await tg.bridge.handle(groupMsg({ caption: 'Mia, look', document: { file_id: 'doc1', file_name: 'mine.txt', mime_type: 'text/plain', file_size: 50 } }, priya));
    assert.ok(!tg.texts(GROUP).includes(DOCS_OWNER_ONLY_LINE));
    assert.equal(mia.app.library!.list().length, libBefore);
    const last = userLines(mia, room.id).at(-1)!;
    assert.equal(last.content, 'Mia, look\n📄 mine.txt');
    assert.match(String(mainApp.requests.at(-1)?.messages.at(-1)?.content), /\| Reading list: The Lighthouse, then Winter Rooms\./);
    assert.deepEqual(last.meta?.guest, { name: 'Priya', platform: 'telegram', id: '2002' });
  } finally {
    tg.close();
  }
});
