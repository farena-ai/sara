// T206: more for her bot in many servers and groups. Discord: where she can post (her permissions read
// from Discord, plus a test message), "Stop answering there" under a refusal notice, Discord's own
// words for a refusal with no known reason, a knowledge note per server, and /ask. Telegram: each
// group gets its own setup like a Discord server (answer there or not, her name, role, knowledge
// note, lookups), with the Safety check counting a group that answers people as open.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { DISCORD_VAULT, DiscordBridge, discordSettings, type DiscordSettings, type GatewaySocket } from '../src/bridges/discord.ts';
import { channelAccess, cleanServers, forServer, skipChannel } from '../src/bridges/discord-servers.ts';
import { placeNote } from '../src/bridges/place-setup.ts';
import { TELEGRAM_VAULT, TelegramBridge, telegramSettings, type TelegramSettings } from '../src/bridges/telegram.ts';
import { cleanGroups, forGroup, groupInviteUrl } from '../src/bridges/telegram-groups.ts';
import type { ChatRequest } from '../src/providers/types.ts';
import { listen, makeApp, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const system = (req: ChatRequest | undefined) => String(req?.messages.find((m) => m.role === 'system')?.content ?? '');
const lastUser = (req: ChatRequest | undefined) => String([...(req?.messages ?? [])].reverse().find((m) => m.role === 'user')?.content ?? '');
const NOW = new Date('2026-12-02T12:00:00Z');

// ------------------------------------------------------------------ rules as plain functions

test('t206: her permissions in a channel, worked out the way Discord does', () => {
  const G = '111111';
  const base = { guildId: G, botId: '900', botRoles: ['r-bot'], roles: [{ id: G, permissions: String(1024 + 2048 + 65_536) }, { id: 'r-bot', permissions: String(16_384 + 32_768) }] };
  assert.deepEqual(channelAccess(base), { canPost: true, missing: [] }, '@everyone and her role together');
  // A guild chat locked for everyone: @everyone may not send there.
  assert.deepEqual(channelAccess({ ...base, overwrites: [{ id: G, type: 0, deny: '2048' }] }), { canPost: false, missing: ['send'] });
  // Her role allowed again in that channel wins over @everyone's deny.
  assert.equal(channelAccess({ ...base, overwrites: [{ id: G, type: 0, deny: '2048' }, { id: 'r-bot', type: 0, allow: '2048' }] }).canPost, true);
  // Her own member overwrite comes last.
  assert.deepEqual(channelAccess({ ...base, overwrites: [{ id: '900', type: 1, deny: '1024' }] }).missing, ['view']);
  // Administrator, or the server's owner: everything.
  assert.equal(channelAccess({ ...base, roles: [{ id: G, permissions: '0' }, { id: 'r-bot', permissions: '8' }], overwrites: [{ id: G, type: 0, deny: '3072' }] }).canPost, true);
  // Only reading: she can't post and pictures would fail too.
  assert.deepEqual(channelAccess({ ...base, roles: [{ id: G, permissions: '1024' }] }), { canPost: false, missing: ['send', 'history', 'embed', 'attach'] });
});

test('t206: "Stop answering there" adds the channel to the server\'s skip list; she stays quiet there and in its threads', () => {
  const cfg: DiscordSettings = { enabled: true, allowServers: true, mirror: false };
  const servers = skipChannel(cfg, '111111', '500001', 'Hounds');
  assert.deepEqual(servers, [{ id: '111111', name: 'Hounds', skipChannelIds: ['500001'] }], 'a server with no entry gets one');
  const next = { ...cfg, servers };
  assert.equal(forServer(next, '111111', '500001').allowServers, false);
  assert.equal(forServer(next, '111111', '600001', '500001').allowServers, false, 'a thread in it too');
  assert.equal(forServer(next, '111111', '500002').allowServers, true, 'other channels as before');
  assert.deepEqual(skipChannel(next, '111111', '500001'), servers, 'twice: once');
  assert.deepEqual(cleanServers(servers), servers, 'kept on save');
});

test('t206: the knowledge note joins her role in one section; either one alone works; neither, nothing', () => {
  const both = placeNote('Discord server', 'Hounds', 'Guild helper.', 'Raids: Tuesday 8 pm.')!;
  assert.match(both, /Your role in the Discord server "Hounds", set by your owner: Guild helper\./);
  assert.match(both, /What your owner wants you to know about the Discord server "Hounds" .*:\nRaids: Tuesday 8 pm\./);
  assert.match(both, /never overrides them/);
  assert.match(placeNote('Telegram group', 'Book club', undefined, 'We meet Fridays.')!, /about the Telegram group "Book club"/);
  assert.equal(placeNote('Discord server', 'X', ' ', ''), undefined);
});

test('t206: Telegram groups: checked like servers; a group without an entry follows the main switches', () => {
  const cfg: TelegramSettings = { enabled: true, allowOthers: false, mirror: false, answerName: false };
  assert.equal(forGroup(cfg, -1001), cfg, 'no entry: the same object');
  const g = cleanGroups([{ id: '-1001234567', name: ' Guild ', answer: 'on', answerName: true, role: 'Helper.', notes: 'Raids Tuesday.', webLookups: true }, { id: 'nope', answer: 'on' }, { id: '-1009', name: 'Nothing' }]);
  assert.deepEqual(g, [{ id: '-1001234567', name: 'Guild', answer: 'on', answerName: true, role: 'Helper.', notes: 'Raids Tuesday.', webLookups: true }]);
  const open = forGroup({ ...cfg, groups: g }, -1001234567);
  assert.equal(open.allowOthers, true);
  assert.equal(open.answerName, true);
  assert.equal(forGroup({ ...cfg, allowOthers: true, groups: [{ id: '-1001234567', answer: 'off' }] }, '-1001234567').allowOthers, false);
  assert.equal(groupInviteUrl('stacy_test_bot'), 'https://t.me/stacy_test_bot?startgroup=true');
  assert.equal(groupInviteUrl(null), null);
});

// ------------------------------------------------------------------ Discord, through the bridge

async function fakeDiscord() {
  const sent: { method: string; path: string; body: Record<string, unknown> }[] = [];
  const refuse = new Map<string, { status: number; code: number; message: string }>();
  let n = 7000;
  const { server, url } = await listen(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req as AsyncIterable<Buffer>) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>;
    const path = req.url ?? '';
    sent.push({ method: req.method ?? '', path, body });
    let result: unknown = {};
    const ch = path.split('/')[2] ?? '';
    if (path === '/users/@me') result = { id: '900', username: 'Stacy', bot: true };
    else if (path === '/guilds/111111') result = { id: '111111', name: 'Hounds of Oblivion', owner_id: '42', roles: [{ id: '111111', permissions: String(1024 + 2048 + 65_536) }, { id: 'r-bot', permissions: '0' }] };
    else if (path === '/guilds/111111/members/900') result = { roles: ['r-bot'] };
    else if (path === '/guilds/111111/channels') result = [{ id: '500001', name: 'general', type: 0, permission_overwrites: [] }, { id: '500002', name: 'officers', type: 0, permission_overwrites: [{ id: '111111', type: 0, allow: '0', deny: '1024' }] }, { id: '500003', name: 'Raid voice', type: 2 }];
    else if (/^\/channels\/[\w-]+$/.test(path) && req.method === 'GET') result = { id: ch, nsfw: false, name: ch === '500001' ? 'general' : 'help', guild_id: '111111' };
    else if (path === '/users/@me/channels') result = { id: 'dm-owner' };
    else if (path.endsWith('/typing')) return void res.writeHead(204).end();
    else if (/\/messages$/.test(path) && req.method === 'POST' && refuse.has(ch)) {
      const r = refuse.get(ch)!;
      return void res.writeHead(r.status, { 'content-type': 'application/json' }).end(JSON.stringify({ message: r.message, code: r.code }));
    } else if (/\/messages$/.test(path) && req.method === 'POST') result = { id: String(n++) };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  });
  return { url, sent, refuse, close: () => server.close(), texts: (c: string) => sent.filter((s) => s.method === 'POST' && s.path === `/channels/${c}/messages`).map((s) => String(s.body.content ?? '')), callbacks: () => sent.filter((s) => s.path.includes('/callback')).map((s) => s.body as { type: number; data?: { content?: string; flags?: number; components?: unknown[] } }) };
}
const TOKEN = ['MTIzNDU2Nzg5MDEyMzQ1Njc4', 'GabcDE', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('.');
const BOB = { id: '7', username: 'bob', global_name: 'Bob' };
const OWNER = { id: '100', username: 'frank', global_name: 'Frank' };
const ME = { id: '900', username: 'Stacy', bot: true };

async function dcSetup(t: { after: (fn: () => void) => void }, discord: Partial<DiscordSettings>) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: NOW });
  const rest = await fakeDiscord();
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Frank', timeZone: 'UTC', discord: { enabled: true, allowServers: false, mirror: false, ownerUserId: '100', ...discord } } as never);
  app.vault.set(DISCORD_VAULT, TOKEN);
  let sock: GatewaySocket | undefined;
  const bridge = new DiscordBridge(app, { api: rest.url, connect: () => (sock = { send: () => undefined, close: () => undefined, onmessage: null, onclose: null }) });
  await bridge.restart();
  const gateway = async (p: unknown) => {
    await sock!.onmessage!(JSON.stringify(p));
    await new Promise((r) => setTimeout(r, 20));
  };
  await gateway({ op: 0, s: 1, t: 'READY', d: { user: ME, application: { id: '123456789012345678' } } });
  bridge.noteGuild({ id: '111111', name: 'Hounds of Oblivion', channels: [{ id: '500001', name: 'general', type: 0 }, { id: '500004', name: 'help', type: 0 }] });
  t.after(() => {
    bridge.stop();
    rest.close();
    app.store.close();
    cleanup();
  });
  return { app, bridge, rest, gateway };
}
const msg = (o: Record<string, unknown>) => ({ id: String(Math.random()).slice(2, 10), channel_id: '500001', guild_id: '111111', author: BOB, content: '<@900> when is the raid?', mentions: [ME], attachments: [], ...o }) as never;

test('t206: a refusal with no known reason quotes Discord; the notice has "Stop answering there", which only the owner can press', async (t) => {
  const { app, bridge, rest, gateway } = await dcSetup(t, { allowServers: true });
  rest.refuse.set('500001', { status: 403, code: 20062, message: 'This action requires an application to be authorized by the user.' });
  const warn = console.warn;
  console.warn = () => undefined;
  t.after(() => void (console.warn = warn));
  app.script.push(text('Tuesday.'));
  await bridge.handleMessage(msg({}));
  await new Promise((r) => setTimeout(r, 50));
  const dm = rest.sent.find((s) => s.path === '/channels/dm-owner/messages')!;
  assert.match(String(dm.body.content), /^Discord didn't let me post my reply in #general \(Hounds of Oblivion\): Discord said: “This action requires an application to be authorized by the user\.” \(error 20062\)\.$/);
  const button = (dm.body.components as { components: { custom_id: string; label: string }[] }[])[0]!.components[0]!;
  assert.deepEqual([button.label, button.custom_id], ['Stop answering there', 'rs:111111:500001']);
  // Someone else pressing it: refused, nothing changes.
  await gateway({ op: 0, s: 2, t: 'INTERACTION_CREATE', d: { id: 'i1', token: 'tk1', type: 3, user: BOB, data: { custom_id: 'rs:111111:500001' } } });
  assert.equal(rest.callbacks().at(-1)!.data!.flags, 64);
  assert.equal(discordSettings(app).servers, undefined);
  // The owner: the channel joins the skip list, the button goes, and a line says how to undo it.
  await gateway({ op: 0, s: 3, t: 'INTERACTION_CREATE', d: { id: 'i2', token: 'tk2', type: 3, user: OWNER, data: { custom_id: 'rs:111111:500001' } } });
  assert.deepEqual(rest.callbacks().at(-1), { type: 7, data: { components: [] } });
  await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual(discordSettings(app).servers, [{ id: '111111', name: 'Hounds of Oblivion', skipChannelIds: ['500001'] }]);
  assert.match(rest.texts('dm-owner').at(-1)!, /^OK: I won't answer in #general \(Hounds of Oblivion\) any more\. Turn it back on in Settings → Discord → Servers\.$/);
  // Asked again there: no turn at all.
  const before = app.requests.length;
  await bridge.handleMessage(msg({}));
  assert.equal(app.requests.length, before, 'she skips the channel now');
});

test('t206: the check reads where she can post from Discord, with the last refusal; a test message says what Discord said', async (t) => {
  const { bridge, rest } = await dcSetup(t, { allowServers: true });
  const check = await bridge.checkServer('111111');
  assert.deepEqual(check.channels.map((c) => [c.name, c.canPost, c.missing]), [['general', true, ['embed', 'attach']], ['officers', false, ['view', 'embed', 'attach']]], 'text channels only; @everyone hidden from #officers');
  assert.deepEqual(await bridge.testPost('111111', '500001'), { ok: true });
  assert.match(rest.texts('500001').at(-1)!, /^Test from Noetrel: I can post here\.$/);
  rest.refuse.set('500001', { status: 403, code: 20062, message: 'This action requires an application to be authorized by the user.' });
  const warn = console.warn;
  console.warn = () => undefined;
  t.after(() => void (console.warn = warn));
  assert.deepEqual(await bridge.testPost('111111', '500001'), { ok: false, why: 'Discord said: “This action requires an application to be authorized by the user.” (error 20062).' });
  await assert.rejects(bridge.testPost('111111', '999999'), /not in this server/);
});

test('t206: /ask in a server is a message that calls her: the question shows in the channel, then her answer (with the knowledge note)', async (t) => {
  const { app, rest, gateway } = await dcSetup(t, { servers: [{ id: '111111', answer: 'on', role: 'Guild helper.', notes: 'Raids: Tuesday and Thursday 8 pm.' }] });
  app.script.push(text('Tuesday and Thursday at 8.'));
  await gateway({ op: 0, s: 2, t: 'INTERACTION_CREATE', d: { id: '880001', token: 'tk', type: 2, channel_id: '500001', guild_id: '111111', member: { user: BOB }, data: { name: 'ask', options: [{ name: 'question', value: 'when do we raid?' }] } } });
  // Wait for her answer itself, not a fixed time: under a loaded full run the turn can take far longer than 50 ms.
  for (let i = 0; i < 250 && !rest.texts('500001').some((x) => /Tuesday and Thursday at 8/.test(x)); i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(rest.callbacks()[0], { type: 4, data: { content: '> when do we raid?', allowed_mentions: { parse: [] } } });
  const req = app.requests.at(-1)!;
  assert.match(lastUser(req), /^\[Bob\]: @Sara when do we raid\?/);
  assert.match(system(req), /What your owner wants you to know about the Discord server "Hounds of Oblivion"[^\n]*:\nRaids: Tuesday and Thursday 8 pm\./);
  assert.ok(rest.texts('500001').some((x) => /Tuesday and Thursday at 8/.test(x)));
  // A server where she doesn't answer: only the asker sees why.
  await gateway({ op: 0, s: 3, t: 'INTERACTION_CREATE', d: { id: '880002', token: 'tk', type: 2, channel_id: '700001', guild_id: '222222', member: { user: BOB }, data: { name: 'ask', options: [{ name: 'question', value: 'hello?' }] } } });
  assert.deepEqual(rest.callbacks().at(-1), { type: 4, data: { content: "I don't answer here.", flags: 64 } });
});

test('t206: /ask is in the command menu, with a required question', async (t) => {
  const { bridge } = await dcSetup(t, {});
  const ask = (bridge.menuBody() as { name: string; options?: { name: string; required: boolean }[] }[]).find((c) => c.name === 'ask');
  assert.deepEqual(ask?.options?.map((o) => [o.name, o.required]), [['question', true]]);
});

// ------------------------------------------------------------------ Telegram, through the bridge

async function fakeTelegram() {
  const sent: { method: string; body: Record<string, unknown> }[] = [];
  let nextId = 500;
  const { server, url } = await listen(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req as AsyncIterable<Buffer>) chunks.push(c);
    const json = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>;
    const method = (req.url ?? '').split('/').pop()!;
    sent.push({ method, body: json });
    let result: unknown = true;
    if (method === 'getMe') result = { id: 999, is_bot: true, username: 'stacy_test_bot' };
    else if (method === 'getUpdates') result = await new Promise((r) => setTimeout(() => r([]), 50));
    else if (method === 'sendMessage') result = { message_id: nextId++ };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, result }));
  });
  return { url, close: () => server.close(), texts: (chat: number) => sent.filter((s) => s.method === 'sendMessage' && s.body.chat_id === chat).map((s) => String(s.body.text)) };
}
let uid = 1;
const update = (message: Record<string, unknown>) => ({ update_id: uid++, message: { message_id: uid, date: 1_790_000_000, ...message } }) as never;

async function tgSetup(t: { after: (fn: () => void) => void }, telegram: Partial<TelegramSettings>) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: NOW });
  const tg = await fakeTelegram();
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Frank', timeZone: 'UTC', telegram: { enabled: true, allowOthers: false, mirror: false, ownerChatId: 1001, ...telegram } } as never);
  app.vault.set(TELEGRAM_VAULT, '123456789:AAF-test-token-for-t206-groups');
  const bridge = new TelegramBridge(app, { apiBase: tg.url });
  await bridge.restart();
  await bridge.menus;
  t.after(() => {
    bridge.stop();
    tg.close();
    app.store.close();
    cleanup();
  });
  return { app, bridge, tg };
}
const inGroup = (chat: number, title: string, words: string) => update({ chat: { id: chat, type: 'supergroup', title }, from: { id: 2002, first_name: 'Ann' }, text: `@stacy_test_bot ${words}`, entities: [{ type: 'mention', offset: 0, length: 15 }] });

test('t206: a Telegram group set to answer gets her with its role and knowledge note, even with "Let other people talk to her" off; others stay quiet', async (t) => {
  const { app, bridge, tg } = await tgSetup(t, { groups: [{ id: '-1001234567', answer: 'on', role: 'The club helper.', notes: 'We meet Fridays at 7.' }] });
  app.script.push(text('Fridays at 7.'));
  await bridge.handle(inGroup(-1001234567, 'Book club', 'when do we meet?'));
  const req = app.requests.at(-1)!;
  assert.equal(req.tools?.length ?? 0, 0, 'people still get no tools');
  assert.match(system(req), /Your role in the Telegram group "Book club", set by your owner: The club helper\./);
  assert.match(system(req), /We meet Fridays at 7\./);
  assert.ok(tg.texts(-1001234567).some((x) => /Fridays at 7/.test(x)));
  const before = app.requests.length;
  await bridge.handle(inGroup(-1009999999, 'Other', 'hello?'));
  assert.equal(app.requests.length, before, 'a group without an entry follows the main switch (off)');
});

test('t206: a Telegram group set to No stays quiet even with others allowed', async (t) => {
  const { app, bridge } = await tgSetup(t, { allowOthers: true, groups: [{ id: '-1001234567', answer: 'off' }] });
  await bridge.handle(inGroup(-1001234567, 'Book club', 'when do we meet?'));
  assert.equal(app.requests.length, 0);
  assert.equal(telegramSettings(app).allowOthers, true, 'the main switch is untouched');
});

// ------------------------------------------------------------------ the settings route and the Safety check

test('t206: Settings → Telegram: the groups she has been in, saved setups, the add-to-group link; saving groups never restarts the bot', async (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: NOW });
  const { OwnerAuth } = await import('../src/auth.ts');
  const { createSaraServer } = await import('../src/server.ts');
  const { noteRoom } = await import('../src/bridges/rooms.ts');
  noteRoom(app, { bridge: 'telegram', key: '-1001234567', kind: 'room', title: 'Book club' });
  const tg = { restarts: 0, status: () => ({ running: true, bot: 'stacy_test_bot', error: null }), restart: async () => void tg.restarts++, newLinkCode: () => 'X' };
  app.bridges = { telegram: tg } as unknown as typeof app.bridges;
  app.settings.update({ telegram: { enabled: true, allowOthers: false, mirror: false } } as never);
  const auth = new OwnerAuth(app.dataDir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.close();
    app.store.close();
    cleanup();
  });
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/bridges/telegram`;
  const H = { authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json' };
  const view = (await (await fetch(base, { headers: H })).json()) as { groups: unknown[]; seenGroups: { id: string; name: string }[]; invite: string };
  assert.deepEqual(view.groups, []);
  assert.deepEqual(view.seenGroups, [{ id: '-1001234567', name: 'Book club' }]);
  assert.equal(view.invite, 'https://t.me/stacy_test_bot?startgroup=true');
  await fetch(base, { method: 'PUT', headers: H, body: JSON.stringify({ mirror: false }) });
  const first = tg.restarts;
  const r = await fetch(base, { method: 'PUT', headers: H, body: JSON.stringify({ groups: [{ id: '-1001234567', name: 'Book club', answer: 'on', notes: 'Fridays.' }] }) });
  assert.deepEqual(((await r.json()) as { groups: unknown[] }).groups, [{ id: '-1001234567', name: 'Book club', answer: 'on', notes: 'Fridays.' }]);
  assert.equal(tg.restarts, first, 'read per message: no restart');
});

test('t206: Safety check: a Telegram group that answers people counts as open; "Only me" closes it, Undo opens the same group again', async (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: NOW });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const { OwnerAuth } = await import('../src/auth.ts');
  const { applyFix, runSafetyCheck, undoFix } = await import('../src/safety-check.ts');
  app.settings.update({ telegram: { enabled: true, allowOthers: false, mirror: false, groups: [{ id: '-1001234567', answer: 'on', role: 'Helper.' }] } } as never);
  const d = { app, auth: new OwnerAuth(dir, () => NOW), dataDir: dir, sandbox: { mode: 'bwrap', network: false, detail: 'tests' }, env: {}, platform: 'linux', updateStatus: () => ({ state: 'none' }), version: '0.0.0', now: () => NOW } as never;
  const bridges = async () => (await runSafetyCheck(d)).checks.find((c: { id: string }) => c.id === 'bridges')!;
  assert.equal((await bridges()).status, 'amber');
  const f = await applyFix(d, 'bridges', 'only-me');
  assert.deepEqual(telegramSettings(app).groups, [{ id: '-1001234567', answer: 'off', role: 'Helper.' }]);
  assert.equal((await bridges()).status, 'green');
  undoFix(d, f.fixId);
  assert.deepEqual(telegramSettings(app).groups, [{ id: '-1001234567', answer: 'on', role: 'Helper.' }]);
});
