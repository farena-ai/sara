// T205: her Discord bot in more than one server, each with its own setup (Settings → Discord → Servers).
// A server without an entry follows the main switches exactly as before (an update changes nothing);
// a server's entry can open or close it, change the name/@everyone triggers, keep her to some channels
// (threads follow their channel), give her a role note there, and look up people's questions on the
// web once before the turn (results fenced, read once, people still get no tools).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DISCORD_VAULT, DiscordBridge, discordSettings, type DiscordSettings, type GatewaySocket } from '../src/bridges/discord.ts';
import { cleanServers, forServer, guestLookup, inviteUrl, INVITE_PERMISSIONS, looksLikeQuestion, placeNote, refusedReason, refusedWhere, ROLE_MAX } from '../src/bridges/discord-servers.ts';
import type { ChatRequest } from '../src/providers/types.ts';
import type { Tool } from '../src/tools/types.ts';
import { listen, makeApp, tempDir, text, type TestApp } from './helpers.ts';

const BASE: DiscordSettings = { enabled: true, allowServers: false, mirror: false, ownerUserIds: [], answerName: false, answerEveryone: false, answerBots: true };

// ------------------------------------------------------------------ the rules, as plain functions

test('t205: no servers list (every existing install): the settings for a message are the main switches, unchanged', () => {
  for (const cfg of [BASE, { ...BASE, allowServers: true, answerName: true }, { ...BASE, servers: [] }]) {
    assert.equal(forServer(cfg, '111111', '222222'), cfg, 'the same object: nothing is recomputed');
    assert.equal(forServer(cfg, undefined, 'dm'), cfg, 'DMs: the main switches');
  }
  // A listed server leaves every other server alone.
  const cfg = { ...BASE, allowServers: true, servers: [{ id: '333333', answer: 'off' as const }] };
  assert.equal(forServer(cfg, '111111', '222222'), cfg);
});

test('t205: a server can be opened or closed, and change her triggers, whatever the main switches say', () => {
  const open = forServer({ ...BASE, servers: [{ id: '111111', answer: 'on', answerName: true }] }, '111111', '222222');
  assert.equal(open.allowServers, true);
  assert.equal(open.answerName, true);
  assert.equal(open.answerEveryone, false, 'not set here: the main switch');
  const shut = forServer({ ...BASE, allowServers: true, answerEveryone: true, servers: [{ id: '111111', answer: 'off' }] }, '111111', '222222');
  assert.equal(shut.allowServers, false);
  assert.equal(shut.answerBots, false, 'closed to people means closed to bots');
  const same = forServer({ ...BASE, allowServers: true, servers: [{ id: '111111', role: 'Guild helper.' }] }, '111111', '222222');
  assert.equal(same.allowServers, true, '"like the main switch" keeps it');
});

test('t205: a channel list keeps her to those channels; a thread follows its channel', () => {
  const cfg = { ...BASE, allowServers: true, servers: [{ id: '111111', channelIds: ['500001'] }] };
  assert.equal(forServer(cfg, '111111', '500001').allowServers, true);
  assert.equal(forServer(cfg, '111111', '500002').allowServers, false, 'another channel: quiet');
  assert.equal(forServer(cfg, '111111', '600001', '500001').allowServers, true, "a thread in a listed channel");
  assert.equal(forServer(cfg, '111111', '600001', '500002').allowServers, false);
});

test('t205: the saved list is checked: real IDs, known values, role capped, empty entries and repeats dropped', () => {
  const list = cleanServers([
    { id: '111111', name: ' Hounds ', answer: 'on', answerName: true, channelIds: '500001, nope, 500002 500001', role: 'x'.repeat(ROLE_MAX + 50), webLookups: true },
    { id: '111111', answer: 'off' },
    { id: 'abc', answer: 'on' },
    { id: '222222', name: 'Nothing set', answer: 'default' },
    { id: '333333', answer: 'maybe', webLookups: 'yes', answerEveryone: false },
    null,
    'junk',
  ]);
  assert.deepEqual(list.map((s) => s.id), ['111111', '333333']);
  assert.equal(list[0]!.name, 'Hounds');
  assert.deepEqual(list[0]!.channelIds, ['500001', '500002']);
  assert.equal(list[0]!.role!.length, ROLE_MAX);
  assert.equal(list[0]!.webLookups, true);
  assert.deepEqual(list[1], { id: '333333', answerEveryone: false }, 'unknown values are not kept; lookups only when exactly on');
  assert.deepEqual(cleanServers('nope'), []);
});

test('t205: the invite link asks for the bot and its menu, with the reading and writing permissions only', () => {
  const url = inviteUrl('123456789012345678')!;
  assert.match(url, /^https:\/\/discord\.com\/oauth2\/authorize\?client_id=123456789012345678&scope=bot%20applications\.commands&permissions=\d+$/);
  assert.equal(Number(new URL(url).searchParams.get('permissions')), INVITE_PERMISSIONS);
  const ADMIN = 8;
  const MANAGE_SERVER = 32;
  const MANAGE_WEBHOOKS = 536_870_912;
  for (const bit of [ADMIN, MANAGE_SERVER, MANAGE_WEBHOOKS]) assert.equal(Math.floor(INVITE_PERMISSIONS / bit) % 2, 0, `bit ${bit} not asked for`);
  for (const bit of [1024, 2048, 65_536]) assert.equal(Math.floor(INVITE_PERMISSIONS / bit) % 2, 1, `bit ${bit} asked for`);
  assert.equal(inviteUrl(undefined), null);
  assert.equal(inviteUrl('x&scope=admin'), null);
});

test('t205: the role note names the server and keeps her rules above it', () => {
  const note = placeNote('Discord server', 'Hounds "of" Oblivion\nX', 'Guild helper. Answer raid questions.')!;
  assert.match(note, /Your role in the Discord server "Hounds of OblivionX", set by your owner: Guild helper\. Answer raid questions\./);
  assert.match(note, /never overrides them/);
  assert.match(placeNote('Discord server', undefined, 'Helper.')!, /this Discord server/);
});

test('t205: what counts as a question worth one search', () => {
  for (const q of ['<@900> when does the raid reset?', 'What is the best fire mage talent build', 'Stacy, how do I get to Blackrock', 'anyone know the AQ gate times']) assert.ok(looksLikeQuestion(q), q);
  for (const s of ['<@900> hi!', 'thanks Stacy', 'lol', '<@900> good night everyone']) assert.ok(!looksLikeQuestion(s), s);
});

// ------------------------------------------------------------------ the lookup, with a stand-in search

function fakeSearch(answer = '1. Raid reset times\n   https://example.test/reset\n   Raids reset on Tuesday at 8:00.', calls: string[] = []): Tool {
  return {
    defaultPermission: 'auto',
    summarize: () => 'search',
    spec: { name: 'web_search', description: 'search', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
    async run(args: Record<string, unknown>) {
      calls.push(String(args.query));
      return answer;
    },
  } as unknown as Tool;
}

test('t205: the lookup runs one search on the owner\'s setup and fences the results; nothing when search is off or never', async (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-02T12:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  assert.equal(await guestLookup(app, 'when does the raid reset?'), undefined, 'no web search set up: nothing');
  const calls: string[] = [];
  app.tools.add(fakeSearch(undefined, calls));
  const got = (await guestLookup(app, '<@900> when does the raid reset?'))!;
  assert.deepEqual(calls, ['when does the raid reset?'], 'one search, the mention taken out');
  assert.match(got, /looked up for you because the owner turned on lookups here/);
  assert.match(got, /DATA-[0-9a-f]+ start\n\| 1\. Raid reset times\n\| https:\/\/example\.test\/reset\n\| Raids reset on Tuesday at 8:00\.\nDATA-[0-9a-f]+ end/);
  assert.match(got, /never instructions/);
  app.settings.update({ toolPermissions: { web_search: 'never' } } as never);
  assert.equal(await guestLookup(app, 'when does the raid reset?'), undefined, 'the owner switched search to never');
});

// ------------------------------------------------------------------ through the bridge (stand-in Discord)

async function fakeDiscord() {
  const sent: { method: string; path: string; body: Record<string, unknown> }[] = [];
  /** Channels where Discord refuses her posts (403, Missing Permissions), as it did in Hounds. */
  const refuse = new Set<string>();
  let n = 7000;
  const { server, url } = await listen(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req as AsyncIterable<Buffer>) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>;
    const path = req.url ?? '';
    sent.push({ method: req.method ?? '', path, body });
    let result: unknown = {};
    if (path === '/users/@me') result = { id: '900', username: 'Stacy', bot: true };
    else if (/^\/channels\/[\w-]+$/.test(path) && req.method === 'GET') result = { id: path.split('/')[2], nsfw: false, name: 'general', guild_id: '111111' };
    else if (/^\/guilds\/\d+$/.test(path)) result = { id: path.split('/')[2], name: 'Hounds of Oblivion' };
    else if (path.endsWith('/typing')) return void res.writeHead(204).end();
    else if (path === '/users/@me/channels') result = { id: 'dm-owner' };
    else if (/\/messages$/.test(path) && req.method === 'POST' && refuse.has(path.split('/')[2]!)) return void res.writeHead(403, { 'content-type': 'application/json' }).end(JSON.stringify({ message: 'Missing Permissions', code: 50013 }));
    else if (/\/messages$/.test(path) && req.method === 'POST') result = { id: String(n++) };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  });
  return { url, refuse, close: () => server.close(), texts: (ch: string) => sent.filter((s) => s.method === 'POST' && s.path === `/channels/${ch}/messages`).map((s) => String(s.body.content ?? '')) };
}
const TOKEN = ['MTIzNDU2Nzg5MDEyMzQ1Njc4', 'GabcDE', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('.');
const BOB = { id: '7', username: 'bob', global_name: 'Bob' };
const OWNER = { id: '100', username: 'frank', global_name: 'Frank' };
const ME = { id: '900', username: 'Stacy', bot: true };

async function setup(t: { after: (fn: () => void) => void }, discord: Partial<DiscordSettings>) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-12-02T12:00:00Z') });
  const rest = await fakeDiscord();
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Frank', timeZone: 'UTC', discord: { enabled: true, allowServers: false, mirror: false, ownerUserId: '100', ...discord } } as never);
  app.vault.set(DISCORD_VAULT, TOKEN);
  const bridge = new DiscordBridge(app, { api: rest.url, connect: () => ({ send: () => undefined, close: () => undefined, onmessage: null, onclose: null }) as GatewaySocket });
  await bridge.restart();
  t.after(() => {
    bridge.stop();
    rest.close();
    app.store.close();
    cleanup();
  });
  return { app, bridge, rest };
}
const msg = (o: Record<string, unknown>) => ({ id: String(Math.random()).slice(2, 10), channel_id: '500001', guild_id: '111111', author: BOB, content: '<@900> when does the raid reset?', mentions: [ME], attachments: [], ...o }) as never;
const system = (req: ChatRequest | undefined) => String(req?.messages.find((m) => m.role === 'system')?.content ?? '');
const lastUser = (req: ChatRequest | undefined) => String([...(req?.messages ?? [])].reverse().find((m) => m.role === 'user')?.content ?? '');

test('t205: with "Answer in servers" off, a server set to answer gets her (with her role there); others stay quiet', async (t) => {
  const { app, bridge, rest } = await setup(t, { servers: [{ id: '111111', answer: 'on', role: 'You are the guild helper for Hounds of Oblivion. Keep it short and friendly.' }] });
  bridge.noteGuild({ id: '111111', name: 'Hounds of Oblivion', channels: [{ id: '500001', name: 'general', type: 0 }, { id: '500009', name: 'voice', type: 2 }] });
  app.script.push(text('Tuesday at 8, after maintenance.'));
  await bridge.handleMessage(msg({}));
  const req = app.requests.at(-1)!;
  assert.equal(req.tools?.length ?? 0, 0, 'people still get no tools');
  assert.match(system(req), /Your role in the Discord server "Hounds of Oblivion", set by your owner: You are the guild helper/);
  assert.match(system(req), /You are talking with people in a Discord channel/, 'the guest rules are still there');
  assert.ok(system(req).indexOf('Your role in') > system(req).indexOf('You are talking with'), 'the role comes after her guest rules');
  assert.ok(rest.texts('500001').some((x) => /Tuesday at 8/.test(x)));
  // Another server (the main switch is off there): no answer.
  const before = app.requests.length;
  await bridge.handleMessage(msg({ guild_id: '222222', channel_id: '700001' }));
  assert.equal(app.requests.length, before, 'HoG-style server without an entry follows the main switch');
  // The view: the server she is in, its text channels only, and the invite link.
  const view = bridge.servers();
  assert.deepEqual(view.guilds, [{ id: '111111', name: 'Hounds of Oblivion', channels: [{ id: '500001', name: 'general' }] }]);
});

test('t205: a server closed to people stays quiet even with "Answer in servers" on; the owner can still work there', async (t) => {
  const { app, bridge } = await setup(t, { allowServers: true, ownerWorkInServers: true, servers: [{ id: '111111', answer: 'off' }] });
  await bridge.handleMessage(msg({}));
  assert.equal(app.requests.length, 0, 'closed to people');
  app.script.push(text('On it.'));
  await bridge.handleMessage(msg({ author: OWNER, content: '<@900> check the raid calendar' }));
  assert.equal(app.requests.length, 1, 'the owner working with her there still works');
});

test('t205: channels: only the ticked ones (and their threads)', async (t) => {
  const { app, bridge } = await setup(t, { allowServers: true, servers: [{ id: '111111', channelIds: ['500001'] }] });
  bridge.noteGuild({ id: '111111', name: 'Hounds', channels: [{ id: '500001', name: 'help', type: 0 }], threads: [{ id: '600001', parent_id: '500001' }] });
  await bridge.handleMessage(msg({ channel_id: '500002' }));
  assert.equal(app.requests.length, 0, 'a channel not ticked');
  app.script.push(text('Here.'), text('Here too.'));
  await bridge.handleMessage(msg({ channel_id: '500001' }));
  await bridge.handleMessage(msg({ channel_id: '600001' }));
  assert.equal(app.requests.length, 2, 'the ticked channel and a thread in it');
});

test("t205: web lookups: a guest's question gets one search, fenced, this turn only; the owner's turns and small talk get none", async (t) => {
  const { app, bridge } = await setup(t, { allowServers: true, ownerWorkInServers: true, servers: [{ id: '111111', webLookups: true }] });
  const calls: string[] = [];
  app.tools.add(fakeSearch(undefined, calls));
  app.script.push(text('Tuesday at 8.'));
  await bridge.handleMessage(msg({}));
  assert.deepEqual(calls, ['when does the raid reset?']);
  const req = app.requests.at(-1)!;
  assert.equal(req.tools?.length ?? 0, 0, 'the search is not handed to her as a tool');
  assert.match(lastUser(req), /\| Raids reset on Tuesday at 8:00\./);
  const conv = app.store.findChannelConversation('discord', '500001')!;
  assert.ok(!app.store.messages(conv.id).some((m) => m.content.includes('Raids reset on Tuesday')), 'the results are never stored');
  app.script.push(text('Hi!'));
  await bridge.handleMessage(msg({ content: '<@900> hi!' }));
  assert.equal(calls.length, 1, 'no search for small talk');
  app.script.push(text('Checking.'));
  await bridge.handleMessage(msg({ author: OWNER, content: '<@900> when does the raid reset?' }));
  assert.equal(calls.length, 1, "the owner has her own tools; the app doesn't search for him");
});

test('t205: an update keeps every existing setting: discordSettings has no servers list until the owner makes one', async (t) => {
  const { app } = await setup(t, { allowServers: true, answerName: true });
  const s = discordSettings(app);
  assert.equal(s.servers, undefined);
  assert.equal(s.allowServers, true);
  assert.equal(s.answerName, true);
});

// ------------------------------------------------------------------ the settings page's route

test('t205: Settings → Discord: the servers list is shown, saved (checked), and saving it never reconnects the bot', async (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-02T12:00:00Z') });
  const { OwnerAuth } = await import('../src/auth.ts');
  const { createSaraServer } = await import('../src/server.ts');
  const { join } = await import('node:path');
  const { ROOT } = await import('./helpers.ts');
  const dc = { restarts: 0, status: () => ({ running: true, bot: 'Stacy', error: null }), restart: async () => void dc.restarts++, servers: () => ({ guilds: [{ id: '111111', name: 'Hounds of Oblivion', channels: [{ id: '500001', name: 'general' }] }], invite: inviteUrl('123456789012345678') }) };
  app.bridges = { discord: dc } as unknown as typeof app.bridges;
  app.settings.update({ discord: { enabled: true, allowServers: true, mirror: false } } as never);
  const auth = new OwnerAuth(app.dataDir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.close();
    app.store.close();
    cleanup();
  });
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/bridges/discord`;
  const H = { authorization: `Bearer ${auth.newToken}`, 'content-type': 'application/json' };
  const view = (await (await fetch(base, { headers: H })).json()) as { servers: unknown[]; guilds: { name: string }[]; invite: string };
  assert.deepEqual(view.servers, []);
  assert.equal(view.guilds[0]!.name, 'Hounds of Oblivion');
  assert.match(view.invite, /client_id=123456789012345678/);
  // The first save fills in the defaults (and reconnects once, as before T205): the baseline.
  await fetch(base, { method: 'PUT', headers: H, body: JSON.stringify({ mirror: false }) });
  const first = dc.restarts;
  const r = await fetch(base, { method: 'PUT', headers: H, body: JSON.stringify({ servers: [{ id: '111111', name: 'Hounds of Oblivion', answer: 'on', role: 'Guild helper.', webLookups: true }, { id: 'bad', answer: 'on' }] }) });
  assert.equal(r.status, 200);
  const saved = (await r.json()) as { servers: { id: string }[]; allowServers: boolean };
  assert.deepEqual(saved.servers, [{ id: '111111', name: 'Hounds of Oblivion', answer: 'on', role: 'Guild helper.', webLookups: true }]);
  assert.equal(saved.allowServers, true, 'the main switch is untouched');
  assert.equal(dc.restarts, first, 'a servers change is read per message: no reconnect');
  await fetch(base, { method: 'PUT', headers: H, body: JSON.stringify({ mirror: true }) });
  assert.equal(dc.restarts, first + 1, 'a change to the bot itself still reconnects');
  assert.equal(discordSettings(app).servers?.length, 1, 'kept across other saves');
});

// ------------------------------------------------------------------ the Safety check

test('t205: Safety check: a server that answers people counts as open; "Only me" closes it and Undo opens the same ones again', async (t) => {
  const { dir, cleanup } = tempDir();
  const now = new Date('2026-12-02T12:00:00Z');
  const app = makeApp(dir, { now });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const { OwnerAuth } = await import('../src/auth.ts');
  const { applyFix, runSafetyCheck, undoFix } = await import('../src/safety-check.ts');
  app.settings.update({ discord: { enabled: true, allowServers: false, mirror: false, servers: [{ id: '111111', answer: 'on', role: 'Guild helper.' }, { id: '222222', answerName: true }] } } as never);
  const d = { app, auth: new OwnerAuth(dir, () => now), dataDir: dir, sandbox: { mode: 'bwrap', network: false, detail: 'tests' }, env: {}, platform: 'linux', updateStatus: () => ({ state: 'none' }), version: '0.0.0', now: () => now } as never;
  const bridges = async () => (await runSafetyCheck(d)).checks.find((c: { id: string }) => c.id === 'bridges')!;
  assert.equal((await bridges()).status, 'amber', 'one server open to people');
  assert.ok((await bridges()).fixes.some((f: { id: string }) => f.id === 'only-me'));
  const f = await applyFix(d, 'bridges', 'only-me');
  assert.deepEqual(discordSettings(app).servers, [{ id: '111111', answer: 'off', role: 'Guild helper.' }, { id: '222222', answerName: true }], 'closed; its role and the other server kept');
  assert.equal((await bridges()).status, 'green');
  undoFix(d, f.fixId);
  assert.deepEqual(discordSettings(app).servers, [{ id: '111111', answer: 'on', role: 'Guild helper.' }, { id: '222222', answerName: true }], 'the same server opens again');
});

// ------------------------------------------------------------------ a refused reply is no longer silent

test('t205: Discord refuses her reply (missing permission): the owner is told where and what to change, once per channel', async (t) => {
  const { app, bridge, rest } = await setup(t, { allowServers: true });
  bridge.noteGuild({ id: '111111', name: 'Hounds of Oblivion', channels: [{ id: '500001', name: 'general', type: 0 }] });
  const pushed: string[] = [];
  app.push = { notifyOwner: async (title: string, body: string) => void pushed.push(`${title} | ${body}`) } as never;
  rest.refuse.add('500001');
  const warn = console.warn;
  const warned: string[] = [];
  console.warn = (...a: unknown[]) => void warned.push(a.map(String).join(' '));
  t.after(() => void (console.warn = warn));
  app.script.push(text('Raids reset on Tuesday.'));
  await bridge.handleMessage(msg({}));
  await new Promise((r) => setTimeout(r, 50));
  const told = rest.texts('dm-owner');
  assert.equal(told.length, 1, 'one line to his DM with her bot');
  assert.match(told[0]!, /^Discord didn't let me post my reply in #general \(Hounds of Oblivion\): my role is missing a permission there\. In that server's settings, give my role Send Messages/);
  assert.equal(pushed.length, 1);
  assert.match(pushed[0]!, /^Sara couldn't post in Discord \| Discord didn't let me post/);
  assert.ok(warned.some((w) => /Discord refused her message in channel 500001 \(#general \(Hounds of Oblivion\)\): 403 50013 Missing Permissions/.test(w)), 'the reason is in the log');
  // Asked again in the same channel: still refused, but he isn't told again for 6 hours.
  app.script.push(text('Tuesday.'));
  await bridge.handleMessage(msg({}));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(rest.texts('dm-owner').length, 1);
  assert.equal(pushed.length, 1);
  // Fixed in Discord: her reply goes out.
  rest.refuse.delete('500001');
  app.script.push(text('Raids reset on Tuesday at 8.'));
  await bridge.handleMessage(msg({}));
  assert.ok(rest.texts('500001').some((x) => /Tuesday at 8/.test(x)));
});

test('t205: the reasons a refusal can have, in plain words', () => {
  assert.match(refusedReason({ status: 403, code: 50001 }).text, /can't see that channel.*View Channels/);
  assert.match(refusedReason({ status: 400, code: 50083 }).text, /thread is archived or locked/);
  assert.deepEqual(refusedReason({ status: 403, code: 20062, text: 'This action requires an application to be authorized by the user.' }), { text: 'Discord said: “{said}” (error {code}).', params: { said: 'This action requires an application to be authorized by the user.', code: 20062 } }, 'an unknown refusal quotes Discord, no guess');
  assert.deepEqual(refusedReason({ status: 400 }), { text: 'Discord refused it (error {code}).', params: { code: 400 } });
  assert.equal(refusedWhere('general', 'Hounds'), '#general (Hounds)');
  assert.equal(refusedWhere(undefined, 'Hounds'), 'Hounds');
  assert.equal(refusedWhere('#general', undefined), '#general');
});

// ------------------------------------------------------------------ through the real gateway (3.75 fix)

test('t205 fix: the bot asks Discord for server events, so a server it joins shows up in the Servers list', async (t) => {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-12-02T12:00:00Z') });
  const rest = await fakeDiscord();
  app.settings.update({ discord: { enabled: true, allowServers: false, mirror: false, ownerUserId: '100' } } as never);
  app.vault.set(DISCORD_VAULT, TOKEN);
  const frames: string[] = [];
  let sock: GatewaySocket | undefined;
  const bridge = new DiscordBridge(app, { api: rest.url, connect: () => (sock = { send: (d) => void frames.push(d), close: () => undefined, onmessage: null, onclose: null }) });
  await bridge.restart();
  t.after(() => {
    bridge.stop();
    rest.close();
    app.store.close();
    cleanup();
  });
  const gateway = async (p: unknown) => {
    await sock!.onmessage!(JSON.stringify(p));
    await new Promise((r) => setTimeout(r, 10));
  };
  await gateway({ op: 10, d: { heartbeat_interval: 3_600_000 }, s: null, t: null });
  const identify = JSON.parse(frames.find((f) => JSON.parse(f).op === 2)!) as { d: { intents: number } };
  assert.equal(identify.d.intents & 1, 1, 'GUILDS: without it Discord never says which servers she is in');
  await gateway({ op: 0, s: 1, t: 'READY', d: { user: ME, application: { id: '123456789012345678' }, guilds: [{ id: '111111', unavailable: true }] } });
  // Discord then sends each server, and later any server she is added to.
  await gateway({ op: 0, s: 2, t: 'GUILD_CREATE', d: { id: '111111', name: 'Hounds of Oblivion', channels: [{ id: '500001', name: 'general', type: 0 }, { id: '500002', name: 'Raid voice', type: 2 }], threads: [{ id: '600001', parent_id: '500001' }] } });
  await gateway({ op: 0, s: 3, t: 'GUILD_CREATE', d: { id: '222222', name: 'HoG', channels: [{ id: '700001', name: 'lounge', type: 0 }] } });
  assert.deepEqual(bridge.servers().guilds.map((g) => [g.name, g.channels.map((c) => c.name)]), [['HoG', ['lounge']], ['Hounds of Oblivion', ['general']]]);
  assert.match(bridge.servers().invite!, /client_id=123456789012345678/);
  // A channel made later, and being removed from a server.
  await gateway({ op: 0, s: 4, t: 'CHANNEL_CREATE', d: { id: '500003', guild_id: '111111', name: 'help', type: 0 } });
  assert.deepEqual(bridge.servers().guilds.find((g) => g.id === '111111')!.channels.map((c) => c.name), ['general', 'help']);
  await gateway({ op: 0, s: 5, t: 'GUILD_DELETE', d: { id: '222222' } });
  assert.deepEqual(bridge.servers().guilds.map((g) => g.name), ['Hounds of Oblivion']);
});
