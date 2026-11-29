// T87: every companion has her own chat connections. Two companions with two fake Telegram bots and
// two fake Discord bots run side by side: each message lands in the right companion, statuses and
// health lines are each companion's own, a token another companion has is refused (on save, at
// start, and from the command line), the main companion keeps her existing bots, a linked room is
// carried by the bot of the companion that linked it, and `sara companion connect/connections`
// never prints a secret. Scripted models, invented people, no network.
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { DISCORD_VAULT, DiscordBridge, type GatewaySocket } from '../src/bridges/discord.ts';
import { noteRoom } from '../src/bridges/rooms.ts';
import { botVaultKey, chatPeers, connectionsOf, pluginSecretKey, setChatPeers, tokenUsedBy } from '../src/bridges/own-bots.ts';
import { TELEGRAM_VAULT, TelegramBridge } from '../src/bridges/telegram.ts';
import { runCompanionCli } from '../src/companion-cli.ts';
import { CompanionManager, CompanionSettings, LinkedToolRegistry, MAIN_ID, createCompanionDir, newCompanionPersona, type Companion } from '../src/companions.ts';
import { CompanionHub, EventHub } from '../src/events.ts';
import { groupRooms } from '../src/group.ts';
import { healthReport } from '../src/health.ts';
import { loadPersona } from '../src/persona.ts';
import { createSaraServer, pickCompanion } from '../src/server.ts';
import { UsageStore } from '../src/usage.ts';
import { listen, makeApp, readBody, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-29T15:00:00Z') };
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
const { id: miaId, dir: miaDir } = createCompanionDir(dir, newCompanionPersona(mainApp.persona, 'Mia', 'she', true), clock.now);
companions.add(build(miaId, miaDir));
const sara = companions.main;
const mia = companions.get(miaId)!;

// Invented tokens of the right shape, put together at runtime so secret scanners leave them alone.
const TG_SARA = `111111111:${'A'.repeat(35)}`;
const TG_MIA = `222222222:${'B'.repeat(35)}`;
const DC_SARA = ['MTExMTExMTExMTExMTExMTEx', 'GabcDE', 'a'.repeat(36)].join('.');
const DC_MIA = ['MjIyMjIyMjIyMjIyMjIyMjIy', 'GxyzUV', 'b'.repeat(36)].join('.');
const OWNER_TG = 1001;
const OWNER_DC = { id: '100', username: 'alex', global_name: 'Alex' };

/** One fake Bot API that answers only its own token (as Telegram does). */
async function fakeTelegram(token: string, username: string) {
  const sent: { method: string; body: Record<string, unknown> }[] = [];
  const { server, url } = await listen(async (req, res) => {
    const method = (req.url ?? '').split('/').pop()!;
    const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
    if (!req.url?.startsWith(`/bot${token}/`)) return void res.writeHead(401).end(JSON.stringify({ ok: false, description: 'Unauthorized' }));
    sent.push({ method, body });
    const result = method === 'getMe' ? { id: Number(token.split(':')[0]), is_bot: true, username } : method === 'getUpdates' ? await new Promise((r) => setTimeout(() => r([]), 50)) : method === 'sendMessage' ? { message_id: sent.length } : true;
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, result }));
  });
  return { sent, url, close: () => server.close(), texts: (chat: number) => sent.filter((s) => s.method === 'sendMessage' && s.body.chat_id === chat).map((s) => String(s.body.text)) };
}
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
const noGateway = () => ({ send: () => undefined, close: () => undefined, onmessage: null, onclose: null }) as GatewaySocket;

const front: Server = createServer((req, res) => void pickCompanion(companions, req).server.emit('request', req, res));
let base = '';
const api = (path: string, opts: { method?: string; body?: unknown; companion?: string } = {}) =>
  fetch(base + path, { method: opts.method ?? 'GET', headers: { authorization: `Bearer ${ownerToken}`, ...(opts.companion ? { 'x-sara-companion': opts.companion } : {}), ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });

let tgSara: Awaited<ReturnType<typeof fakeTelegram>>;
let tgMia: Awaited<ReturnType<typeof fakeTelegram>>;
let dcSara: Awaited<ReturnType<typeof fakeDiscord>>;
let dcMia: Awaited<ReturnType<typeof fakeDiscord>>;

before(async () => {
  // Before T87: the server's settings and the server's vault names (an existing install). They stay Sara's.
  mainApp.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', disclosureAcceptedAt: clock.now.toISOString(), setupDone: true, telegram: { enabled: true, allowOthers: false, mirror: false, ownerChatId: OWNER_TG }, discord: { enabled: true, allowServers: false, mirror: false, ownerUserId: OWNER_DC.id } });
  mainApp.vault.set(TELEGRAM_VAULT, TG_SARA);
  mainApp.vault.set(DISCORD_VAULT, DC_SARA);
  mia.app.settings.update({ disclosureAcceptedAt: clock.now.toISOString() });
  tgSara = await fakeTelegram(TG_SARA, 'sara_bot');
  tgMia = await fakeTelegram(TG_MIA, 'mia_bot');
  dcSara = await fakeDiscord(DC_SARA, { id: '901', username: 'Sara' });
  dcMia = await fakeDiscord(DC_MIA, { id: '902', username: 'Mia' });
  for (const [c, tg, dc] of [[sara, tgSara, dcSara], [mia, tgMia, dcMia]] as const) c.app.bridges = { telegram: new TelegramBridge(c.app, { apiBase: tg.url }), discord: new DiscordBridge(c.app, { api: dc.url, connect: noGateway }) };
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(front.address() as AddressInfo).port}`;
});
after(() => {
  for (const c of companions.all()) {
    c.app.bridges?.telegram?.stop();
    c.app.bridges?.discord?.stop();
  }
  for (const f of [tgSara, tgMia, dcSara, dcMia]) f?.close();
  front.close();
  for (const c of companions.all()) c.app.store.close();
  setChatPeers(undefined);
  cleanup();
});

test('migration: the main companion keeps the server\'s bot settings and tokens; another companion starts with none of her own', async () => {
  assert.equal(botVaultKey('telegram', MAIN_ID), TELEGRAM_VAULT);
  assert.equal(botVaultKey('discord'), DISCORD_VAULT);
  assert.equal(botVaultKey('discord', miaId), `companion:${miaId}:bridge:discord`);
  assert.equal(pluginSecretKey('matrix', 'token', MAIN_ID), 'plugin:matrix:token', 'the main companion keeps the old plugin secret name');
  assert.notEqual(pluginSecretKey('matrix', 'token', miaId), 'plugin:matrix:token');
  assert.deepEqual(connectionsOf(sara.app).map((c) => [c.kind, c.enabled, c.token, c.linked]), [['discord', true, true, true], ['telegram', true, true, true]]);
  assert.deepEqual(connectionsOf(mia.app).map((c) => [c.kind, c.enabled, c.token, c.linked]), [['discord', false, false, false], ['telegram', false, false, false]]);
  // Her settings page saves into her own folder; Sara's stay as they are.
  mia.app.settings.update({ telegram: { enabled: false, allowOthers: true } });
  assert.equal(sara.app.settings.get().telegram?.allowOthers, false);
  assert.equal(sara.app.settings.get().telegram?.ownerChatId, OWNER_TG);
  // Sara's existing bots start as before.
  await sara.app.bridges!.telegram!.restart();
  await sara.app.bridges!.discord!.restart();
  assert.equal(sara.app.bridges!.telegram!.status().bot, 'sara_bot');
  assert.equal(sara.app.bridges!.discord!.status().bot, 'Sara');
  assert.equal(mia.app.bridges!.telegram!.status().running, false, 'Mia has no bot yet, so nothing runs for her');
});

test('Telegram: a token another companion has is refused, naming her; her own token runs her own bot', async () => {
  const dup = await api('/api/bridges/telegram', { method: 'PUT', companion: miaId, body: { token: TG_SARA, enabled: true } });
  assert.equal(dup.status, 409);
  const body = (await dup.json()) as { error: string; errorKey: string; params: Record<string, string> };
  assert.match(body.error, /^Sara already uses this Telegram bot/);
  assert.equal(body.params.name, 'Sara');
  assert.ok(!JSON.stringify(body).includes(TG_SARA), 'the token is never sent back');
  assert.equal(mia.app.vault.get(botVaultKey('telegram', miaId)), undefined);
  const r = await api('/api/bridges/telegram', { method: 'PUT', companion: miaId, body: { token: TG_MIA, enabled: true } });
  assert.equal(r.status, 200);
  const view = (await r.json()) as { running: boolean; bot: string; hasToken: boolean; linked: boolean };
  assert.deepEqual([view.running, view.bot, view.hasToken, view.linked], [true, 'mia_bot', true, false]);
  assert.equal(mainApp.vault.get(TELEGRAM_VAULT), TG_SARA, "Sara's token is untouched");
  // Each page shows its own companion's bot.
  const saraView = (await (await api('/api/bridges/telegram')).json()) as { bot: string; linked: boolean };
  assert.deepEqual([saraView.bot, saraView.linked], ['sara_bot', true]);
});

test('Telegram: two bots side by side, each message lands in its own companion', async () => {
  // Mia links her own bot to the owner (her own owner link).
  const code = mia.app.bridges!.telegram!.newLinkCode();
  await mia.app.bridges!.telegram!.handle({ update_id: 1, message: { message_id: 1, chat: { id: OWNER_TG, type: 'private' }, from: { id: OWNER_TG, first_name: 'Alex' }, text: `/start ${code}` } });
  assert.equal(mia.app.settings.get().telegram?.ownerChatId, OWNER_TG);
  assert.match(tgMia.texts(OWNER_TG).at(-1)!, /It's me, Mia/);
  mainApp.script.push(text('Sara here.'));
  await sara.app.bridges!.telegram!.handle({ update_id: 2, message: { message_id: 2, chat: { id: OWNER_TG, type: 'private' }, from: { id: OWNER_TG, first_name: 'Alex' }, text: 'hi Sara' } });
  mainApp.script.push(text('Mia here.'));
  await mia.app.bridges!.telegram!.handle({ update_id: 3, message: { message_id: 3, chat: { id: OWNER_TG, type: 'private' }, from: { id: OWNER_TG, first_name: 'Alex' }, text: 'hi Mia' } });
  assert.equal(tgSara.texts(OWNER_TG).at(-1), 'Sara here.');
  assert.equal(tgMia.texts(OWNER_TG).at(-1), 'Mia here.');
  assert.ok(!tgSara.texts(OWNER_TG).includes('Mia here.') && !tgMia.texts(OWNER_TG).includes('Sara here.'));
  const said = (c: Companion) => c.app.store.messages(c.app.store.findChannelConversation('telegram', String(OWNER_TG))!.id).filter((m) => m.role === 'user').map((m) => m.content);
  assert.deepEqual(said(sara), ['hi Sara']);
  assert.deepEqual(said(mia), ['hi Mia']);
  // Each turn was her own: her own name in her own instructions.
  assert.match(String(mainApp.requests.at(-2)!.messages[0].content), /\bSara\b/);
  assert.match(String(mainApp.requests.at(-1)!.messages[0].content), /\bMia\b/);
});

test('Discord: two bots side by side with their own tokens, messages and statuses; a copied token stays off at start', async () => {
  const r = await api('/api/bridges/discord', { method: 'PUT', companion: miaId, body: { token: DC_MIA, enabled: true } });
  assert.equal(r.status, 200);
  assert.equal(((await r.json()) as { bot: string }).bot, 'Mia');
  mia.app.settings.update({ discord: { ...mia.app.settings.get().discord, ownerUserId: OWNER_DC.id } });
  mainApp.script.push(text('Sara on Discord.'));
  await sara.app.bridges!.discord!.handleMessage({ id: 'a1', channel_id: 'dm-sara', author: OWNER_DC, content: 'hey Sara' });
  mainApp.script.push(text('Mia on Discord.'));
  await mia.app.bridges!.discord!.handleMessage({ id: 'b1', channel_id: 'dm-mia', author: OWNER_DC, content: 'hey Mia' });
  assert.ok(dcSara.texts('dm-sara').includes('Sara on Discord.'));
  assert.ok(dcMia.texts('dm-mia').includes('Mia on Discord.'));
  assert.equal(dcSara.texts('dm-mia').length + dcMia.texts('dm-sara').length, 0, 'each bot speaks only in its own chats');
  assert.ok(sara.app.store.findChannelConversation('discord', 'dm-sara'));
  assert.equal(sara.app.store.findChannelConversation('discord', 'dm-mia'), undefined);
  assert.ok(mia.app.store.findChannelConversation('discord', 'dm-mia'));
  // Health lines are each companion's own.
  const info = { version: 'test', revision: null, startedAt: clock.now.toISOString() };
  const line = (c: Companion, name: string) => healthReport(c.app, info).checks.find((x) => x.name === name)!;
  assert.equal(line(sara, 'Discord').detail, 'Sara');
  assert.equal(line(mia, 'Discord').detail, 'Mia');
  assert.equal(line(sara, 'Telegram').detail, '@sara_bot');
  assert.equal(line(mia, 'Telegram').detail, '@mia_bot');
  // A token put into her vault by hand that Sara already runs: her bot stays off and says whose it is.
  mia.app.vault.set(botVaultKey('discord', miaId), DC_SARA);
  await mia.app.bridges!.discord!.restart();
  const st = mia.app.bridges!.discord!.status();
  assert.equal(st.running, false);
  assert.match(st.error ?? '', /Sara already uses this bot/);
  assert.ok(sara.app.bridges!.discord!.status().running, "Sara's bot keeps running");
  mia.app.vault.set(botVaultKey('discord', miaId), DC_MIA);
  await mia.app.bridges!.discord!.restart();
  assert.equal(mia.app.bridges!.discord!.status().running, true);
});

test('a linked Telegram group uses the bot of the companion that linked it; the other bot stays quiet there', async () => {
  const GROUP = -700;
  const made = (await (await api('/api/groups', { method: 'POST', body: { title: 'Duo', members: [sara.id, mia.id], turnStyle: 'everyone' } })).json()) as { room: { id: string } };
  // Only Mia's bot has been in this group.
  noteRoom(mia.app, { bridge: 'telegram', key: String(GROUP), kind: 'room', title: 'Duo' });
  const places = (await (await api('/api/groups/places')).json()) as { places: { key: string; via: string }[] };
  assert.equal(places.places.find((p) => p.key === String(GROUP))?.via, miaId);
  const linked = (await (await api(`/api/groups/${made.room.id}/links`, { method: 'POST', body: { bridge: 'telegram', key: String(GROUP) } })).json()) as { room: { links: { via: { id: string; name: string } }[] } };
  assert.deepEqual(linked.room.links[0].via, { id: miaId, name: 'Mia' });
  assert.equal(groupRooms(dir).byLink('telegram', String(GROUP))?.links?.[0].via, miaId);
  const groupMsg = (id: number) => ({ update_id: 100 + id, message: { message_id: 100 + id, chat: { id: GROUP, type: 'supergroup' as const, title: 'Duo' }, from: { id: OWNER_TG, first_name: 'Alex' }, text: 'Sara and Mia, hello!' } });
  // Sara's bot (in the group too) never answers there: the room is Mia's bot's.
  await sara.app.bridges!.telegram!.handle(groupMsg(1));
  assert.equal(tgSara.texts(GROUP).length, 0);
  mainApp.script.push(text('Hi from Sara.'), text('Hi from Mia.'));
  await mia.app.bridges!.telegram!.handle(groupMsg(2));
  const said = tgMia.texts(GROUP).filter((t) => !t.startsWith('ℹ️'));
  assert.deepEqual(said, ['Sara: Hi from Sara.', 'Mia: Hi from Mia.'], "both members speak through Mia's bot, each with her name");
});

test('sara companion connect / connections: the token from stdin, stored as hers, never printed; a copied token refused', async () => {
  const out: string[] = [];
  const err: string[] = [];
  const deps = (stdin: string) => ({ dataDir: dir, root: ROOT, settings: mainApp.settings, vault: mainApp.vault, defaultName: 'Sara', readStdin: async () => stdin, out: (l: string) => void out.push(l), err: (l: string) => void err.push(l) });
  const zoe = createCompanionDir(dir, newCompanionPersona(mainApp.persona, 'Zoë', 'she', true), clock.now);
  try {
    const TG_ZOE = `333333333:${'C'.repeat(35)}`;
    assert.equal(await runCompanionCli(['connect', 'zoë', 'telegram', '--token-stdin'], deps(`${TG_ZOE}\n`)), 0);
    assert.equal(mainApp.vault.get(botVaultKey('telegram', zoe.id)), TG_ZOE);
    assert.equal(new CompanionSettings(zoe.dir, mainApp.settings).get().telegram?.enabled, true);
    assert.equal(mainApp.settings.get().telegram?.ownerChatId, OWNER_TG, "Sara's settings are untouched");
    // Someone else's token: refused, naming her.
    assert.equal(await runCompanionCli(['connect', zoe.id, 'discord', '--token-stdin'], deps(DC_MIA)), 1);
    assert.match(err.at(-1)!, /^Mia already uses this Discord bot/);
    assert.equal(mainApp.vault.get(botVaultKey('discord', zoe.id)), undefined);
    // Not a token: refused before anything is stored.
    assert.equal(await runCompanionCli(['connect', 'Zoë', 'discord', '--token-stdin'], deps('nope')), 1);
    // A chat plugin's secret (Matrix's access token), hers only.
    assert.equal(await runCompanionCli(['connect', 'Zoë', 'matrix', '--token-stdin'], deps('syt_invented_matrix_token_123')), 0);
    assert.equal(mainApp.vault.get(pluginSecretKey('matrix', 'token', zoe.id)), 'syt_invented_matrix_token_123');
    assert.equal(mainApp.vault.get('plugin:matrix:token'), undefined, "the main companion's Matrix secret is not touched");
    assert.equal(await runCompanionCli(['connect', 'Zoë', 'signal', '--token-stdin'], deps('x')), 1, 'Signal has no secret to store');
    // The list: what is set, never a secret.
    assert.equal(await runCompanionCli(['connections', 'Zoë'], deps('')), 0);
    assert.ok(out.some((l) => /telegram: token set, on, not linked yet/.test(l)));
    assert.ok(out.some((l) => /discord: no token, off/.test(l)));
    assert.equal(await runCompanionCli(['connections', 'Sara'], deps('')), 0);
    assert.ok(out.some((l) => /telegram: token set, on, linked to the owner/.test(l)));
    assert.equal(await runCompanionCli(['connections', 'Nobody'], deps('')), 1);
    assert.equal(await runCompanionCli(['connect', 'Zoë', 'telegram'], deps(TG_ZOE)), 2, '--token-stdin is required');
    const all = [...out, ...err].join('\n');
    for (const secret of [TG_ZOE, TG_SARA, TG_MIA, DC_SARA, DC_MIA, 'syt_invented_matrix_token_123']) assert.ok(!all.includes(secret), 'no secret in the output');
  } finally {
    setChatPeers(undefined);
  }
});

test('tokens are compared across every companion on the server, never with herself', () => {
  setChatPeers(() => companions.all().map((c) => c.app));
  try {
    assert.equal(chatPeers(mia.app).length, 2);
    assert.equal(tokenUsedBy(mia.app, 'telegram', TG_MIA), undefined, 'her own token is hers');
    assert.equal(tokenUsedBy(mia.app, 'telegram', ` ${TG_SARA} `)?.persona.name, 'Sara');
    assert.equal(tokenUsedBy(sara.app, 'discord', DC_MIA)?.persona.name, 'Mia');
  } finally {
    setChatPeers(undefined);
  }
});

test('chat plugins: each companion keeps her own secrets, and may run the same plugin with an account of her own (the same account stays with one)', async (t) => {
  const { PluginManager } = await import('../src/plugins/manager.ts');
  const { readFileSync } = await import('node:fs');
  const version = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version;
  const { dir: pdir, cleanup: pclean } = tempDir();
  const one = makeApp(pdir, clock);
  one.companionId = MAIN_ID;
  const { dir: d2, cleanup: c2 } = tempDir();
  const two = makeApp(d2, clock);
  two.companionId = 'mia2';
  two.vault = one.vault;
  two.persona = { ...two.persona, name: 'Mia' };
  const pm = new PluginManager({ db: one.store.db, dataDir: pdir, vault: one.vault, sandbox: one.sandbox, events: one.events, scrub: (x) => x, fence: 'node-only', saraVersion: version });
  pm.attach(MAIN_ID, one);
  pm.attach('mia2', two);
  t.after(async () => {
    await pm.stopAll();
    one.store.close();
    two.store.close();
    pclean();
    c2();
  });
  // Matrix: her access token is hers (write-only; the page only says whether one is set).
  await pm.approve(pm.stageBuiltin('matrix').id, { trust: true });
  await pm.putSettings('matrix', MAIN_ID, { token: 'syt_main_invented' });
  assert.equal(one.vault.get('plugin:matrix:token'), 'syt_main_invented', 'the main companion keeps the old name');
  assert.equal(pm.settingsView('matrix', MAIN_ID).settings.find((s) => s.key === 'token')?.set, true);
  assert.equal(pm.settingsView('matrix', 'mia2').settings.find((s) => s.key === 'token')?.set, false, "Mia doesn't see Sara's token as hers");
  await pm.putSettings('matrix', 'mia2', { token: 'syt_mia_invented' });
  assert.equal(one.vault.get(pluginSecretKey('matrix', 'token', 'mia2')), 'syt_mia_invented');
  assert.equal(one.vault.get('plugin:matrix:token'), 'syt_main_invented');
  // Signal: one account each (on a signal-cli that isn't running here; nothing is sent).
  await pm.approve(pm.stageBuiltin('signal').id, { trust: true });
  await pm.putSettings('signal', MAIN_ID, { daemon: '127.0.0.1:9', account: '+15550000001' });
  await pm.setEnabled('signal', MAIN_ID, true);
  await pm.putSettings('signal', 'mia2', { daemon: '127.0.0.1:9', account: '+15550000001' });
  await assert.rejects(pm.setEnabled('signal', 'mia2', true), /already on for Sara with the same account/);
  await pm.putSettings('signal', 'mia2', { daemon: '127.0.0.1:9', account: '+15550000002' });
  await pm.setEnabled('signal', 'mia2', true);
  assert.equal(pm.enabledFor('signal', 'mia2'), true);
  assert.equal(pm.enabledFor('signal', MAIN_ID), true);
});
