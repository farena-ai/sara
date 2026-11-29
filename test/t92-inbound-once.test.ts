// T92 (3.56.1): a second companion (Stacy) runs her own Discord and Telegram bots beside Sara's.
// Fake Discord gateways (one per bot, closing like a real WebSocket: the close comes a moment after
// close()) and fake Bot APIs. Restarts close together leave one connection (one poll loop); the
// same message delivered twice, or again after a restart of Sara, starts one turn; the link code
// shown on Stacy's page links Stacy's bot and not Sara's; and a turn's timings say where time went.
// Scripted models, invented people, no network.
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { DISCORD_VAULT, DiscordBridge, type GatewayConnect, type GatewaySocket } from '../src/bridges/discord.ts';
import { firstDelivery } from '../src/bridges/inbound-once.ts';
import { botVaultKey } from '../src/bridges/own-bots.ts';
import { TELEGRAM_VAULT, TelegramBridge } from '../src/bridges/telegram.ts';
import { TurnTimer } from '../src/bridges/turn-timing.ts';
import { CompanionManager, CompanionSettings, LinkedToolRegistry, MAIN_ID, createCompanionDir, newCompanionPersona, type Companion } from '../src/companions.ts';
import { CompanionHub, EventHub } from '../src/events.ts';
import { loadPersona } from '../src/persona.ts';
import type { StreamEvent } from '../src/providers/types.ts';
import { createSaraServer, pickCompanion } from '../src/server.ts';
import { UsageStore } from '../src/usage.ts';
import { FakeProvider, listen, makeApp, readBody, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-29T17:20:00Z') };
const auth = new OwnerAuth(dir, () => clock.now);
const ownerToken = auth.newToken!;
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
const made = createCompanionDir(dir, newCompanionPersona(mainApp.persona, 'Stacy', 'she', true), clock.now);
companions.add(build(made.id, made.dir));
const sara = companions.main;
const stacy = companions.get(made.id)!;

// Invented tokens of the right shape, put together at runtime so secret scanners leave them alone.
const TG_SARA = `111111111:${'A'.repeat(35)}`;
const TG_STACY = `444444444:${'D'.repeat(35)}`;
const DC_SARA = ['MTExMTExMTExMTExMTExMTEx', 'GabcDE', 'a'.repeat(36)].join('.');
const DC_STACY = ['NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0', 'GstuVW', 'd'.repeat(36)].join('.');
const OWNER = { id: '100', username: 'alex', global_name: 'Alex' };
const OWNER_TG = 1001;
const BOT_SARA = { id: '901', username: 'Sara' };
const BOT_STACY = { id: '904', username: 'Stacy' };

/** One fake Discord REST API that answers only its own bot token. */
async function fakeDiscord(token: string, bot: { id: string; username: string }) {
  const sent: { method: string; path: string; body: Record<string, unknown> }[] = [];
  const { server, url } = await listen(async (req, res) => {
    const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
    const path = req.url ?? '';
    if (req.headers.authorization !== `Bot ${token}`) return void res.writeHead(401).end('{"message":"401: Unauthorized"}');
    sent.push({ method: req.method ?? '', path, body });
    let result: unknown = {};
    if (path === '/users/@me') result = { ...bot, bot: true };
    else if (/^\/channels\/\d+$/.test(path) && req.method === 'GET') result = { id: path.split('/')[2], name: 'general', guild_id: '55', nsfw: false };
    else if (path === '/guilds/55') result = { name: 'Home' };
    else if (path === '/users/@me/channels') result = { id: 'dm-owner' };
    else if (path.endsWith('/messages') && req.method === 'POST') result = { id: String(sent.length) };
    else if (path.endsWith('/typing')) return void res.writeHead(204).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  });
  return { sent, url, close: () => server.close(), texts: (ch: string) => sent.filter((s) => s.method === 'POST' && s.path === `/channels/${ch}/messages`).map((s) => String(s.body.content)) };
}

type FakeSock = GatewaySocket & { open: boolean };
/**
 * One fake Discord gateway for one bot. Like the real one: HELLO, READY after IDENTIFY, every
 * live session gets each event, and close() finishes a moment later (`closeMs`).
 */
function fakeGateway(bot: { id: string; username: string }, closeMs = 120) {
  const socks: FakeSock[] = [];
  let seq = 0;
  const frame = (t: string, d: unknown) => JSON.stringify({ op: 0, t, s: ++seq, d });
  const connect: GatewayConnect = () => {
    const s: FakeSock = {
      open: true,
      onmessage: null,
      onclose: null,
      send(data: string) {
        const p = JSON.parse(data) as { op: number };
        if (p.op === 2) setImmediate(() => s.open && s.onmessage?.(frame('READY', { user: { ...bot, bot: true }, application: { id: `app${bot.id}` } })));
      },
      close() {
        if (!s.open) return;
        s.open = false;
        setTimeout(() => s.onclose?.(1000), closeMs);
      },
    };
    socks.push(s);
    setImmediate(() => s.open && s.onmessage?.(JSON.stringify({ op: 10, d: { heartbeat_interval: 45_000 }, s: null, t: null })));
    return s;
  };
  const live = () => socks.filter((s) => s.open);
  return { connect, socks, live, deliver: (t: string, d: unknown) => live().forEach((s) => s.onmessage?.(frame(t, d))) };
}

/** One fake Bot API: answers its own token, hands out updates from `offset` on (as Telegram does), counts polls at once. */
async function fakeTelegram(token: string, username: string) {
  const sent: { method: string; body: Record<string, unknown> }[] = [];
  const updates: Record<string, unknown>[] = [];
  let polling = 0;
  let mostAtOnce = 0;
  const { server, url } = await listen(async (req, res) => {
    const method = (req.url ?? '').split('/').pop()!;
    const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
    if (!req.url?.startsWith(`/bot${token}/`)) return void res.writeHead(401).end(JSON.stringify({ ok: false, description: 'Unauthorized' }));
    sent.push({ method, body });
    let result: unknown = true;
    if (method === 'getMe') result = { id: Number(token.split(':')[0]), is_bot: true, username };
    else if (method === 'getUpdates') {
      polling++;
      mostAtOnce = Math.max(mostAtOnce, polling);
      const from = Number(body.offset ?? 0);
      const ready = () => updates.filter((u) => Number(u.update_id) >= from);
      for (let i = 0; i < 4 && !ready().length; i++) await new Promise((r) => setTimeout(r, 25));
      polling--;
      result = ready();
    } else if (method === 'sendMessage') result = { message_id: sent.length };
    if (!res.destroyed) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, result }));
  });
  return { sent, updates, url, close: () => server.close(), mostAtOnce: () => mostAtOnce, resetCount: () => void (mostAtOnce = polling), texts: (chat: number) => sent.filter((s) => s.method === 'sendMessage' && s.body.chat_id === chat).map((s) => String(s.body.text)) };
}

const front: Server = createServer((req, res) => void pickCompanion(companions, req).server.emit('request', req, res));
let base = '';
const api = (path: string, opts: { method?: string; body?: unknown; companion?: string } = {}) =>
  fetch(base + path, { method: opts.method ?? 'GET', headers: { authorization: `Bearer ${ownerToken}`, ...(opts.companion ? { 'x-sara-companion': opts.companion } : {}), ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out');
    await wait(10);
  }
}

let dcSara: Awaited<ReturnType<typeof fakeDiscord>>;
let dcStacy: Awaited<ReturnType<typeof fakeDiscord>>;
let tgSara: Awaited<ReturnType<typeof fakeTelegram>>;
let tgStacy: Awaited<ReturnType<typeof fakeTelegram>>;
const gwSara = fakeGateway(BOT_SARA);
const gwStacy = fakeGateway(BOT_STACY);
const discordOf = (c: Companion, gw: ReturnType<typeof fakeGateway>, rest: { url: string }) => new DiscordBridge(c.app, { api: rest.url, connect: gw.connect, reconnectMs: 30 });

/** Stacy's Discord conversation with the owner: what he said, as stored. */
const saidToStacy = () => {
  const conv = stacy.app.store.findChannelConversation('discord', 'dm-stacy');
  return conv ? stacy.app.store.messages(conv.id).filter((m) => m.role === 'user').map((m) => m.content) : [];
};
const dm = (id: string, content: string, channel = 'dm-stacy') => ({ id, channel_id: channel, author: OWNER, content, timestamp: clock.now.toISOString() });

before(async () => {
  mainApp.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', disclosureAcceptedAt: clock.now.toISOString(), setupDone: true, telegram: { enabled: true, allowOthers: false, mirror: false, ownerChatId: OWNER_TG }, discord: { enabled: true, allowServers: false, mirror: false, ownerUserId: OWNER.id } });
  mainApp.vault.set(TELEGRAM_VAULT, TG_SARA);
  mainApp.vault.set(DISCORD_VAULT, DC_SARA);
  stacy.app.settings.update({ disclosureAcceptedAt: clock.now.toISOString(), discord: { enabled: true, allowServers: false, mirror: false }, telegram: { enabled: true, allowOthers: false, mirror: false } });
  mainApp.vault.set(botVaultKey('discord', stacy.id), DC_STACY);
  mainApp.vault.set(botVaultKey('telegram', stacy.id), TG_STACY);
  dcSara = await fakeDiscord(DC_SARA, BOT_SARA);
  dcStacy = await fakeDiscord(DC_STACY, BOT_STACY);
  tgSara = await fakeTelegram(TG_SARA, 'sara_bot');
  tgStacy = await fakeTelegram(TG_STACY, 'StacyKCbot');
  sara.app.bridges = { telegram: new TelegramBridge(sara.app, { apiBase: tgSara.url }), discord: discordOf(sara, gwSara, dcSara) };
  stacy.app.bridges = { telegram: new TelegramBridge(stacy.app, { apiBase: tgStacy.url }), discord: discordOf(stacy, gwStacy, dcStacy) };
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(front.address() as AddressInfo).port}`;
});
after(() => {
  for (const c of companions.all()) {
    c.app.bridges?.telegram?.stop();
    c.app.bridges?.discord?.stop();
  }
  for (const f of [dcSara, dcStacy, tgSara, tgStacy]) f?.close();
  front.close();
  for (const c of companions.all()) c.app.store.close();
  cleanup();
});

test('Discord: restarts close together (a save while she starts, two saves at once) leave her one gateway connection', async () => {
  const dc = stacy.app.bridges!.discord!;
  await dc.restart();
  await until(() => dc.status().running && gwStacy.live().length === 1);
  // A settings save restarts her bot. The old connection's close comes after the new one opened:
  // it used to clear the new heartbeat and connect once more, so two ran side by side.
  await dc.restart();
  await wait(400);
  assert.equal(gwStacy.live().length, 1, 'one connection after a restart');
  // Two saves at once (two restarts racing).
  await Promise.all([dc.restart(), dc.restart(), dc.restart()]);
  await wait(400);
  assert.equal(gwStacy.live().length, 1, 'one connection after restarts at the same time');
  assert.ok(dc.status().running);
  // A stop while a restart still waits for Discord: nothing opens afterwards.
  const pending = dc.restart();
  dc.stop();
  await pending;
  await wait(300);
  assert.equal(gwStacy.live().length, 0, 'a stopped bot opens nothing');
  // A dropped connection (not closed by her) is followed by exactly one new one.
  await dc.restart();
  await until(() => gwStacy.live().length === 1);
  const [only] = gwStacy.live();
  only.open = false;
  only.onclose?.(1006);
  await until(() => gwStacy.live().length === 1);
  await wait(300);
  assert.equal(gwStacy.live().length, 1);
  // Sara's bot is her own and runs its own one connection.
  await sara.app.bridges!.discord!.restart();
  await until(() => gwSara.live().length === 1);
  assert.equal(gwStacy.live().length, 1);
});

test("Discord: the link code from Stacy's page links Stacy's bot; Sara's bot refuses it", async () => {
  const r = await api('/api/bridges/discord/link', { method: 'POST', companion: stacy.id, body: {} });
  assert.equal(r.status, 200);
  const { code, bot } = (await r.json()) as { code: string; bot: string };
  assert.equal(bot, 'Stacy');
  // Typed to Sara's bot: refused there, and Sara's link is not changed.
  gwSara.deliver('MESSAGE_CREATE', dm('5001', `!link ${code}`, 'dm-sara'));
  await until(() => dcSara.texts('dm-sara').length > 0);
  assert.match(dcSara.texts('dm-sara').at(-1)!, /wrong or expired/);
  // To Stacy's bot, delivered twice (a copy): linked once, and no "wrong code" line after it.
  gwStacy.deliver('MESSAGE_CREATE', dm('5002', `!link ${code}`));
  gwStacy.deliver('MESSAGE_CREATE', dm('5002', `!link ${code}`));
  await until(() => dcStacy.texts('dm-stacy').length > 0);
  await wait(150);
  assert.equal(stacy.app.settings.get().discord?.ownerUserId, OWNER.id);
  assert.deepEqual(dcStacy.texts('dm-stacy').map((t) => /It's me, Stacy/.test(t)), [true], 'one "Linked" line and nothing else');
  // The code is single use: typed once more (a new message, not a copy), it is refused.
  gwStacy.deliver('MESSAGE_CREATE', dm('5003', `!link ${code}`));
  await until(() => dcStacy.texts('dm-stacy').length === 2);
  assert.match(dcStacy.texts('dm-stacy').at(-1)!, /wrong or expired/);
  // Sara keeps her own link; Stacy's page shows her bot as linked.
  assert.equal(sara.app.settings.get().discord?.ownerUserId, OWNER.id);
  const view = (await (await api('/api/bridges/discord', { companion: stacy.id })).json()) as { linked: boolean; bot: string };
  assert.deepEqual([view.linked, view.bot], [true, 'Stacy']);
});

test('Discord: the same message delivered twice starts one turn and one reply', async () => {
  const before = dcStacy.texts('dm-stacy').length;
  mainApp.script.push(text('Hi Alex, Stacy here.'), text('A second reply that must not happen.'));
  gwStacy.deliver('MESSAGE_CREATE', dm('7761', 'Stacy maybe just wanted to see you talk'));
  // The copy comes while her first reply is still being made (it used to wait in the queue, then run).
  gwStacy.deliver('MESSAGE_CREATE', dm('7761', 'Stacy maybe just wanted to see you talk'));
  await until(() => dcStacy.texts('dm-stacy').length > before);
  await wait(300);
  assert.deepEqual(saidToStacy(), ['Stacy maybe just wanted to see you talk'], 'stored once');
  assert.deepEqual(dcStacy.texts('dm-stacy').slice(before).filter((t) => !t.startsWith('ℹ️')), ['Hi Alex, Stacy here.'], 'answered once');
  mainApp.script.length = 0;
});

test('Discord: after a reconnect, and after Sara restarts, a message she already had is not taken in again', async () => {
  const old = stacy.app.bridges!.discord!;
  // Gateway reconnect (Discord asks with op 7).
  gwStacy.live()[0].onmessage?.(JSON.stringify({ op: 7, d: null, s: null, t: null }));
  await until(() => gwStacy.socks.at(-1)!.open && gwStacy.live().length === 1);
  gwStacy.deliver('MESSAGE_CREATE', dm('7761', 'Stacy maybe just wanted to see you talk'));
  await wait(200);
  assert.equal(saidToStacy().length, 1);
  // Sara restarts: a new bridge for the same companion (the ids are kept in her database).
  old.stop();
  const fresh = discordOf(stacy, gwStacy, dcStacy);
  stacy.app.bridges!.discord = fresh;
  await fresh.restart();
  await until(() => fresh.status().running && gwStacy.live().length === 1);
  gwStacy.deliver('MESSAGE_CREATE', dm('7761', 'Stacy maybe just wanted to see you talk'));
  await wait(200);
  assert.equal(saidToStacy().length, 1, 'no second turn');
  // A new message is a new turn.
  mainApp.script.push(text('Sure.'));
  gwStacy.deliver('MESSAGE_CREATE', dm('7769', 'one more'));
  await until(() => saidToStacy().length === 2);
  // The guard is per companion: the same id at Sara's is Sara's first.
  assert.equal(firstDelivery(sara.app, 'discord', 'm:7761'), true);
  assert.equal(firstDelivery(stacy.app, 'discord', 'm:7761'), false);
});

test("Telegram: two restarts at once run one poll loop; an update handed out again (Sara restarted) is one turn; the link code is Stacy's", async () => {
  const tg = stacy.app.bridges!.telegram!;
  await Promise.all([tg.restart(), tg.restart()]);
  await wait(150);
  tgStacy.resetCount();
  await wait(400);
  assert.equal(tgStacy.mostAtOnce(), 1, 'one getUpdates at a time');
  // Link: the code from Stacy's page on Sara's bot is refused; on Stacy's bot it links her.
  const { code } = (await (await api('/api/bridges/telegram/link', { method: 'POST', companion: stacy.id, body: {} })).json()) as { code: string };
  await sara.app.bridges!.telegram!.handle({ update_id: 40, message: { message_id: 40, chat: { id: OWNER_TG, type: 'private' }, from: { id: OWNER_TG, first_name: 'Alex' }, text: `/link ${code}` } });
  assert.match(tgSara.texts(OWNER_TG).at(-1)!, /wrong or expired/);
  tgStacy.updates.push({ update_id: 50, message: { message_id: 50, chat: { id: OWNER_TG, type: 'private' }, from: { id: OWNER_TG, first_name: 'Alex' }, text: `/start ${code}` } });
  await until(() => stacy.app.settings.get().telegram?.ownerChatId === OWNER_TG, 10_000);
  await until(() => tgStacy.texts(OWNER_TG).some((t) => /It's me, Stacy/.test(t)));
  // A message, then Sara restarts before Telegram heard the offset: the same update comes again.
  mainApp.script.push(text('Hi from Stacy on Telegram.'), text('A second reply that must not happen.'));
  tgStacy.updates.push({ update_id: 51, message: { message_id: 51, chat: { id: OWNER_TG, type: 'private' }, from: { id: OWNER_TG, first_name: 'Alex' }, text: 'hey Stacy' } });
  await until(() => tgStacy.texts(OWNER_TG).includes('Hi from Stacy on Telegram.'));
  tg.stop();
  const fresh = new TelegramBridge(stacy.app, { apiBase: tgStacy.url });
  stacy.app.bridges!.telegram = fresh;
  await fresh.restart();
  await wait(500);
  const conv = stacy.app.store.findChannelConversation('telegram', String(OWNER_TG))!;
  assert.deepEqual(stacy.app.store.messages(conv.id).filter((m) => m.role === 'user').map((m) => m.content), ['hey Stacy']);
  assert.equal(tgStacy.texts(OWNER_TG).filter((t) => t === 'Hi from Stacy on Telegram.').length, 1);
  assert.ok(!tgStacy.texts(OWNER_TG).some((t) => /must not happen|wrong or expired/.test(t)));
  assert.equal(sara.app.settings.get().telegram?.ownerChatId, OWNER_TG, "Sara's link is her own");
  mainApp.script.length = 0;
  fresh.stop();
});

test("a Discord turn's timings: the model's time is the turn; the bridge adds little", async () => {
  // A model that takes 400 ms to its first word, then a tool-free reply.
  const slow = (script: StreamEvent[]) => ({
    ...new FakeProvider({ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }, [script], []),
    config: { id: 'p', label: 'P', kind: 'openai-compatible' as const, baseUrl: 'http://x' },
    async listModels() {
      return ['m'];
    },
    async *stream() {
      await wait(400);
      yield* script;
    },
  });
  const was = stacy.app.providerFactory;
  stacy.app.providerFactory = () => slow(text('Took a moment, ', 'here I am.'));
  try {
    const dc = stacy.app.bridges!.discord!;
    gwStacy.deliver('MESSAGE_CREATE', dm('7800', 'how long does this take?'));
    await until(() => dcStacy.texts('dm-stacy').includes('Took a moment, here I am.'));
    const t = dc.lastTimings!;
    assert.ok(t, 'timings are kept');
    assert.ok(t.firstTextMs >= 350, `the model's wait is counted as model time (${t.firstTextMs} ms)`);
    assert.equal(t.steps, 1);
    assert.equal(t.queueMs < 200, true, `no queue wait for a free chat (${t.queueMs} ms)`);
    assert.equal(t.paceMs, 0, 'no typing pace unless she is set to type like a person');
    assert.ok(t.totalMs >= t.firstTextMs);
    const bridge = t.prepMs + t.queueMs + t.roomMs + t.postMs;
    assert.ok(bridge < t.totalMs, `the bridge's own part (${bridge} ms) is less than the turn (${t.totalMs} ms)`);
    assert.match(new TurnTimer(0, () => 0).line('discord', 'abcdef123456'), /^discord turn abcdef12: 0 ms in all; before the queue 0 ms, queue wait 0 ms/);
  } finally {
    stacy.app.providerFactory = was;
  }
});
