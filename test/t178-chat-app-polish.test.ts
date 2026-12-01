// T178: chat-app leftovers. (1) Go under a /plan answer in Telegram (inline button) and Discord
// (component button), owner only, the same as /plan go; /plan in the owner's Telegram menu and in
// Discord's / menu. (2) Someone else's voice note gets her fixed lines in their language. (3) The
// owner's photos and documents from Telegram and Discord reach a live call like the web chat's (T173).
// Against a fake Telegram Bot API and a fake Discord REST, with scripted model replies.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planGoTarget } from '../src/bridges/commands.ts';
import { DISCORD_VAULT, DiscordBridge, type GatewaySocket } from '../src/bridges/discord.ts';
import { TELEGRAM_VAULT, TelegramBridge } from '../src/bridges/telegram.ts';
import { tr } from '../src/i18n.ts';
import { bridgeTyped, passBridgeFilesToCall, type CallPort, type FilesEvent } from '../src/live-files.ts';
import type { Tool } from '../src/tools/types.ts';
import { workPlanTool } from '../src/work-plan.ts';
import { call, listen, makeApp, PNG, readBody, tempDir, text, type TestApp } from './helpers.ts';

const OWNER = 1001;
const OTHER = 2002;
let uid = 1;

function stub(name: string, ran: string[], extra: Partial<Tool> = {}): Tool {
  return {
    spec: { name, description: name, parameters: { type: 'object', properties: {} } },
    defaultPermission: 'auto',
    summarize: (a) => `${name} ${String(a.path ?? '')}`.trim(),
    async run(a) {
      ran.push(`${name} ${String(a.path ?? '')}`.trim());
      return name === 'write_file' ? `Wrote ${String(a.path)}` : '1| hello';
    },
    ...extra,
  };
}

function base(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-11-30T15:00:00Z') });
  const ran: string[] = [];
  app.tools.add(stub('write_file', ran));
  app.tools.add(stub('read_file', ran, { interruptible: true }));
  app.tools.add(workPlanTool);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app, ran };
}
const settingsFor = (extra: Record<string, unknown>): never => ({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-30T15:00:00Z', toolPermissions: { write_file: 'auto', read_file: 'auto' }, ...extra }) as never;
const until = async <T>(fn: () => T | undefined, ms = 5000): Promise<T> => {
  for (let i = 0; i < ms / 20; i++) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out waiting for state');
};

/** A live call that records what reaches it (src/live-files.ts CallPort). */
function fakeCall(conversationId: string, sees = true) {
  const put: { note: string; image?: { data: Buffer; mime: string } }[] = [];
  const told: FilesEvent[] = [];
  const port = {
    conversationId,
    ended: false,
    takesFiles: true,
    seesImages: sees,
    takeRead: () => true,
    putFile: (note: string, image?: { data: Buffer; mime: string }) => (put.push({ note, ...(image ? { image } : {}) }), true),
    tellFiles: (ev: FilesEvent) => void told.push(ev),
  } as CallPort & { conversationId: string; ended: boolean };
  return { port, put, told };
}

async function telegram(t: { after: (fn: () => void) => void }, app: TestApp, extra: Record<string, unknown> = {}) {
  const sent: { method: string; body: Record<string, unknown> }[] = [];
  const { server, url } = await listen(async (req, res) => {
    const path = req.url ?? '';
    if (path.startsWith('/file/')) return void res.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from(PNG, 'base64'));
    const method = path.split('/').pop()!;
    const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
    sent.push({ method, body });
    const result = method === 'getMe' ? { id: 999, is_bot: true, username: 'sara_test_bot' } : method === 'getUpdates' ? await new Promise((r) => setTimeout(() => r([]), 50)) : method === 'sendMessage' ? { message_id: 500 + sent.length } : method === 'getFile' ? (String(body.file_id).startsWith('photo') ? { file_path: 'photos/a.png' } : {}) : true;
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, result }));
  });
  app.settings.update(settingsFor({ telegram: { enabled: true, allowOthers: true, mirror: false, ownerChatId: OWNER, ...extra } }));
  app.vault.set(TELEGRAM_VAULT, '123456789:***');
  const bridge = new TelegramBridge(app, { apiBase: url });
  await bridge.restart();
  await bridge.menus;
  t.after(() => {
    bridge.stop();
    server.close();
  });
  return { bridge, sent };
}

test('telegram: Go under her /plan answer runs the plan (owner only, once), and /plan is in his menu only', async (t) => {
  const { app, ran } = base(t);
  const { bridge, sent } = await telegram(t, app);
  const texts = () => sent.filter((s) => s.method === 'sendMessage' && s.body.chat_id === OWNER);
  const dm = (txt: string) => ({ update_id: uid++, message: { message_id: uid, chat: { id: OWNER, type: 'private' as const }, from: { id: OWNER, first_name: 'Alex' }, text: txt } });

  // The menus: his chat has /plan, other people's private chats and groups don't.
  const plan = bridge.menuPlan().filter((c) => c.method === 'setMyCommands' && !c.body.language_code);
  const names = (scope: string) => (plan.find((c) => (c.body.scope as { type: string }).type === scope)!.body.commands as { command: string }[]).map((c) => c.command);
  assert.ok(names('chat').includes('plan'), 'his chat');
  assert.ok(!names('all_private_chats').includes('plan') && !names('all_group_chats').includes('plan'));

  app.script.push([call('r1', 'read_file', { path: 'a.ts' })], [call('p1', 'work_plan', { action: 'set', steps: ['Change a.ts'] })], text('Plan: one step.'));
  await bridge.handle(dm('/plan tidy a.ts'));
  const row = await until(() => texts().find((s) => (s.body.reply_markup as { inline_keyboard?: { callback_data: string }[][] } | undefined)?.inline_keyboard?.[0]?.[0]?.callback_data?.startsWith('pg:')));
  assert.equal(row.body.text, 'When the plan looks right, press Go and I’ll work through it. Changes still ask as usual.');
  const button = (row.body.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] }).inline_keyboard[0][0];
  assert.equal(button.text, 'Go');
  const conv = app.store.currentChannelConversation('telegram', String(OWNER), 'owner')!;
  assert.equal(button.callback_data, `pg:${conv.id}`);
  assert.deepEqual(ran, ['read_file a.ts']);

  // Someone else pressing it: refused, nothing runs.
  const press = (from: number) => ({ update_id: uid++, callback_query: { id: `cb${uid}`, from: { id: from, first_name: 'X', language_code: 'en' }, data: button.callback_data, message: { message_id: 77, chat: { id: OWNER, type: 'private' as const } } } });
  await bridge.handle(press(OTHER) as never);
  assert.match(String(sent.findLast((s) => s.method === 'answerCallbackQuery')!.body.text), /Only the owner/);
  assert.ok(planGoTarget(app, button.callback_data), 'still waiting');

  // His press: the same as /plan go (the usual tools; the button goes).
  app.script.push([call('w1', 'write_file', { path: 'a.ts', content: 'x' })], text('Done with step 1.'));
  const before = app.requests.length;
  await bridge.handle(press(OWNER) as never);
  assert.ok(sent.some((s) => s.method === 'editMessageReplyMarkup' && s.body.message_id === 77));
  assert.ok(texts().some((s) => s.body.text === 'Going: I’m working through the plan now.'));
  await until(() => texts().some((s) => s.body.text === 'Done with step 1.'));
  assert.ok((app.requests[before].tools ?? []).some((x: { name: string }) => x.name === 'write_file'), 'Go has the usual tools');
  assert.ok(ran.includes('write_file a.ts'));
  assert.equal(app.store.messages(conv.id).filter((m) => m.role === 'user').at(-1)!.meta?.plan, 'go');
  assert.ok(!texts().slice(-2).some((s) => String((s.body.reply_markup as { inline_keyboard?: { callback_data: string }[][] } | undefined)?.inline_keyboard?.[0]?.[0]?.callback_data ?? '').startsWith('pg:')), 'no Go after a Go turn');

  // A second press: no longer waiting, nothing runs again.
  const n = app.requests.length;
  await bridge.handle(press(OWNER) as never);
  assert.equal(sent.findLast((s) => s.method === 'answerCallbackQuery')!.body.text, 'No longer waiting');
  assert.equal(app.requests.length, n);
});

test('telegram: someone else\'s voice note that can\'t be heard is answered in their language', async (t) => {
  const { app } = base(t);
  const { bridge, sent } = await telegram(t, app);
  await bridge.handle({ update_id: uid++, message: { message_id: uid, chat: { id: OTHER, type: 'private' }, from: { id: OTHER, first_name: 'Ana', language_code: 'de' }, voice: { file_id: 'v1', file_size: 1000 } } } as never);
  const said = String(sent.findLast((s) => s.method === 'sendMessage' && s.body.chat_id === OTHER)!.body.text);
  assert.equal(said, tr("Sorry, I can't listen to voice notes right now. Could you type it?", 'de'));
  assert.notEqual(said, "Sorry, I can't listen to voice notes right now. Could you type it?");
  // A document from someone else: since T199 (3.71) it is read for that answer, not refused.
  await bridge.handle({ update_id: uid++, message: { message_id: uid, chat: { id: OTHER, type: 'private' }, from: { id: OTHER, first_name: 'Ana', language_code: 'fr' }, document: { file_id: 'd1', file_name: 'a.pdf', mime_type: 'application/pdf' } } } as never);
  assert.notEqual(sent.findLast((s) => s.method === 'sendMessage' && s.body.chat_id === OTHER)!.body.text, tr('I only keep documents for the person who runs me.', 'fr'));
});

test('telegram: his photo during a live call reaches the call; someone else\'s and his after the call don\'t', async (t) => {
  const { app } = base(t);
  const { bridge } = await telegram(t, app);
  const web = app.store.createConversation({ title: 'Call' });
  const live = fakeCall(web.id);
  app.liveCallNow = () => (live.port.ended ? undefined : live.port);
  app.script.push(text('Nice picture.'), text('Another one.'));
  const photo = (from: number, caption?: string) => ({ update_id: uid++, message: { message_id: uid, chat: { id: from, type: 'private' as const }, from: { id: from, first_name: from === OWNER ? 'Alex' : 'Ana' }, photo: [{ file_id: `photo${uid}`, file_size: 70, width: 1, height: 1 }], ...(caption ? { caption } : {}) } });
  await bridge.handle(photo(OWNER, 'look at this receipt'));
  await until(() => live.told.length === 1 || undefined);
  assert.equal(live.put.length, 1);
  assert.match(live.put[0].note, /during your call, Alex sent a picture in the chat, writing: "look at this receipt"/);
  assert.equal(live.put[0].image?.mime, 'image/png');
  assert.deepEqual(live.told[0], { type: 'files', passed: 1, total: 1 });
  // Someone else's photo never goes into his call.
  await bridge.handle(photo(OTHER));
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(live.put.length, 1);
  // No call running: nothing.
  live.port.ended = true;
  await bridge.handle(photo(OWNER));
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(live.put.length, 1);
});

test('the bridge pass: owner side only, never a partner or private chat; the words around the file are not typed words', async (t) => {
  const { app } = base(t);
  const web = app.store.createConversation({ title: 'Call' });
  const live = fakeCall(web.id, false);
  app.liveCallNow = () => live.port;
  const chat = app.store.createConversation({ channel: 'discord', channelKey: 'dm1' });
  // A library with one short document (its text as the library reads it).
  (app as { library?: unknown }).library = { get: (id: number) => (id === 7 ? { id: 7, name: 'note.txt' } : undefined), text: () => 'Meeting moved to Friday 10:00.' };
  const docId = 7;
  assert.equal(await passBridgeFilesToCall(app, chat, { fromOwner: false, place: 'room', docIds: [docId], content: 'x' }), undefined);
  assert.equal(await passBridgeFilesToCall(app, chat, { fromOwner: true, place: 'room', docIds: [docId], content: 'x' }), undefined);
  const partner = app.store.createConversation({ channel: 'discord', channelKey: 'dm2', partner: 'Bob' });
  assert.equal(await passBridgeFilesToCall(app, partner, { fromOwner: true, place: 'owner-dm', docIds: [docId], content: 'x' }), undefined);
  const priv = app.store.createConversation({ channel: 'discord', channelKey: 'dm3', private: true });
  assert.equal(await passBridgeFilesToCall(app, priv, { fromOwner: true, place: 'owner-dm', docIds: [docId], content: 'x' }), undefined);
  assert.equal(live.put.length, 0);
  const ev = await passBridgeFilesToCall(app, chat, { fromOwner: true, place: 'work-room', docIds: [docId], content: '[Alex]: 📄 note.txt' });
  assert.deepEqual(ev, { type: 'files', passed: 1, total: 1 });
  assert.match(live.put[0].note, /sent the document "note.txt" in the chat\. Its text/);
  assert.doesNotMatch(live.put[0].note, /writing:/, '"📄 note.txt" is not something he typed');
  assert.match(live.put[0].note, /Meeting moved to Friday 10:00\./);
  assert.equal(bridgeTyped('[Alex]: (photo)'), '');
  assert.equal(bridgeTyped('[Alex]: what is this?'), 'what is this?');
  assert.equal(bridgeTyped('🎤 hello'), '');
});

async function discord(t: { after: (fn: () => void) => void }, app: TestApp, extra: Record<string, unknown> = {}) {
  const BOT = { id: '900', username: 'sara' };
  const sent: { method: string; path: string; body: unknown }[] = [];
  const { server, url } = await listen(async (req, res) => {
    const raw = await readBody(req);
    const path = req.url ?? '';
    sent.push({ method: req.method ?? '', path, body: raw ? JSON.parse(raw) : {} });
    let result: unknown = {};
    if (path === '/users/@me') result = BOT;
    else if (/^\/channels\/[^/]+\/messages$/.test(path) && req.method === 'POST') result = { id: String(sent.length) };
    else if (path.endsWith('/typing') || path.includes('/callback')) return void res.writeHead(204).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  });
  app.settings.update(settingsFor({ discord: { enabled: true, allowServers: true, mirror: false, ownerUserId: '100', ...extra } }));
  app.vault.set(DISCORD_VAULT, 'discord-test-token');
  let sock: GatewaySocket | undefined;
  const bridge = new DiscordBridge(app, { api: url, connect: () => (sock = { send: () => undefined, close: () => undefined, onmessage: null, onclose: null }) });
  await bridge.restart();
  const gw = (t2: string, d: unknown) => sock!.onmessage!(JSON.stringify({ op: 0, t: t2, s: uid++, d }));
  gw('READY', { user: BOT, application: { id: 'app1' } });
  await bridge.menus;
  t.after(() => {
    bridge.stop();
    server.close();
  });
  const texts = (ch: string) => sent.filter((s) => s.method === 'POST' && s.path === `/channels/${ch}/messages`).map((s) => s.body as { content?: string; components?: { components: { custom_id: string; label: string }[] }[] });
  return { bridge, sent, gw, texts, BOT };
}

test('discord: /plan in the / menu; the slash command plans; Go under her answer runs it (owner only, once)', async (t) => {
  const { app, ran } = base(t);
  const { bridge, sent, gw, texts } = await discord(t, app);
  const DOWNER = { id: '100', username: 'alex', global_name: 'Alex' };
  const menu = bridge.menuBody() as { name: string; options?: { name: string; required: boolean }[] }[];
  const planCmd = menu.find((c) => c.name === 'plan');
  assert.ok(planCmd, '/plan is in the menu');
  assert.deepEqual(planCmd!.options!.map((o) => [o.name, o.required]), [['text', true]]);

  app.script.push([call('r1', 'read_file', { path: 'b.ts' })], [call('p1', 'work_plan', { action: 'set', steps: ['Change b.ts'] })], text('The plan is set.'));
  gw('INTERACTION_CREATE', { id: 'i1', token: 'tok1', type: 2, channel_id: 'dm1', user: DOWNER, data: { name: 'plan', options: [{ name: 'text', value: 'tidy b.ts' }] } });
  const cbs = () => sent.filter((s) => s.path.includes('/callback')).map((s) => s.body as { type: number; data: { content?: string; components?: unknown[] } });
  await until(() => cbs().find((c) => /^Plan first:/.test(c.data.content ?? '')));
  const row = await until(() => texts('dm1').find((m) => m.components?.[0]?.components?.[0]?.custom_id?.startsWith('pg:')));
  assert.equal(row.content, 'When the plan looks right, press Go and I’ll work through it. Changes still ask as usual.');
  const btn = row.components![0].components[0];
  assert.equal(btn.label, 'Go');
  const conv = app.store.currentChannelConversation('discord', 'dm1', 'owner')!;
  assert.equal(btn.custom_id, `pg:${conv.id}`);
  assert.equal(app.store.messages(conv.id).find((m) => m.role === 'user')!.meta?.plan, 'first');
  assert.deepEqual(ran, ['read_file b.ts']);

  // Someone else: refused (only to them).
  gw('INTERACTION_CREATE', { id: 'i2', token: 'tok2', type: 3, channel_id: 'dm1', user: { id: '555', username: 'eve' }, locale: 'en-US', data: { custom_id: btn.custom_id }, message: { id: 'm9' } });
  await until(() => cbs().find((c) => /Only the owner/.test(c.data.content ?? '')));

  // His press: the button goes and the plan runs with the usual tools.
  app.script.push([call('w1', 'write_file', { path: 'b.ts', content: 'y' })], text('Step 1 done.'));
  gw('INTERACTION_CREATE', { id: 'i3', token: 'tok3', type: 3, channel_id: 'dm1', user: DOWNER, data: { custom_id: btn.custom_id }, message: { id: 'm9' } });
  await until(() => texts('dm1').some((m) => m.content === 'Step 1 done.'));
  assert.ok(cbs().some((c) => c.type === 7 && Array.isArray(c.data.components) && c.data.components.length === 0));
  assert.ok(ran.includes('write_file b.ts'));
  assert.equal(app.store.messages(conv.id).filter((m) => m.role === 'user').at(-1)!.meta?.plan, 'go');

  // Pressed again: no longer waiting.
  const n = app.requests.length;
  gw('INTERACTION_CREATE', { id: 'i4', token: 'tok4', type: 3, channel_id: 'dm1', user: DOWNER, data: { custom_id: btn.custom_id }, message: { id: 'm9' } });
  await until(() => cbs().find((c) => c.data.content === 'No longer waiting'));
  assert.equal(app.requests.length, n);
});

test('discord: someone else\'s voice message is answered in their language (their locale, else the server\'s)', async (t) => {
  const { app } = base(t);
  const { gw, texts, BOT } = await discord(t, app);
  gw('GUILD_CREATE', { id: 'g1', preferred_locale: 'fr' });
  const voice = (user: { id: string; username: string }) => ({ id: `${uid++}`, channel_id: 'c1', guild_id: 'g1', author: user, content: '', referenced_message: { id: 'x', author: BOT }, attachments: [{ url: 'http://127.0.0.1:1/v.ogg', content_type: 'audio/ogg', size: 99 * 1024 * 1024 }] });
  gw('MESSAGE_CREATE', voice({ id: '300', username: 'ana' }));
  await until(() => texts('c1').length === 1 || undefined);
  assert.equal(texts('c1')[0].content, tr("Sorry, I can't listen to voice messages right now.", 'fr'));
  // Someone whose own locale was seen on a button or / command: theirs.
  gw('INTERACTION_CREATE', { id: 'i9', token: 'tok9', type: 3, channel_id: 'c1', guild_id: 'g1', member: { user: { id: '301', username: 'ben' } }, locale: 'de', data: { custom_id: 'st:none' } });
  gw('MESSAGE_CREATE', voice({ id: '301', username: 'ben' }));
  await until(() => texts('c1').length === 2 || undefined);
  assert.equal(texts('c1')[1].content, tr("Sorry, I can't listen to voice messages right now.", 'de'));
});
