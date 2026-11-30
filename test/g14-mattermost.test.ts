// G14 (docs/ROADMAP_AFTER_3.42.md Track G): Mattermost as a chat app. A stand-in Mattermost server
// (test/fixtures/mattermost/fake.mjs: the REST API v4 and the WebSocket on a test CA) is reached by the
// real plugin process from plugins/mattermost through Sara's socket broker and its test-only loopback
// override. No Mattermost server, no real network, a fake model. The bridge tests Slack passes, with
// the approval answered by his 👍 reaction.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, type TestContext } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { PluginManager } from '../src/plugins/manager.ts';
import { parseManifest, permissionLines, satisfies } from '../src/plugins/manifest.ts';
import { createSaraServer } from '../src/server.ts';
import { call, makeApp, PNG, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const PKG_VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const V = satisfies(PKG_VERSION, '>=3.59.0') ? PKG_VERSION : '3.59.0';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const F = await import(pathToFileURL(join(ROOT, 'test', 'fixtures', 'mattermost', 'fake.mjs')).href);
const { FakeMattermost, TOKEN, OWNER, COLLEAGUE, STRANGER, DM, DM_STRANGER, CHANNEL, OTHER_CHANNEL, BOT_USER } = F;
const { codeOf, diagnose } = await import(pathToFileURL(join(ROOT, 'plugins', 'mattermost', 'diagnose.mjs')).href);
const { hostOf } = await import(pathToFileURL(join(ROOT, 'plugins', 'mattermost', 'api.mjs')).href);

const until = async (f: () => boolean, ms = 20_000) => {
  const end = Date.now() + ms;
  while (!f() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  return f();
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function baseApp(dir: string): TestApp {
  const app = makeApp(dir, { now: new Date() });
  app.companionId = 'main';
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: new Date().toISOString() });
  app.runTracked = async (id, content, onEvent, opts) => {
    for await (const ev of runTurn(app, id, content, undefined, opts)) onEvent(ev as ChatEvent);
  };
  return app;
}

interface Rig {
  mm: Any;
  app: TestApp;
  pm: PluginManager;
  dir: string;
  api: (method: string, path: string, body?: unknown) => Promise<{ status: number; json: Record<string, Any> }>;
}

async function rig(t: TestContext, o: { link?: boolean; token?: string } = {}): Promise<Rig> {
  const mm = await new FakeMattermost().start();
  const { dir, cleanup } = tempDir();
  const app = baseApp(dir);
  const auth = new OwnerAuth(dir);
  const owner = auth.newToken!;
  const pm = new PluginManager({ db: app.store.db, dataDir: dir, vault: app.vault, sandbox: app.sandbox, events: app.events, scrub: (x) => app.redactor.redact(x), fence: 'node-only', saraVersion: V, netCa: mm.caPem, lookup: async (h) => (h === 'localhost' ? ['127.0.0.1'] : []), netTestLoopback: true });
  app.pluginManager = pm;
  pm.attach('main', app);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), info: { version: V, revision: null, startedAt: new Date().toISOString() } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    const { pendingFor } = await import('../src/pending.ts');
    const settle = async () => {
      await until(() => !app.store.listConversations().some((c) => pendingFor(app).busy(c.id)), 10_000);
      for (let seen = -1, i = 0; seen !== app.requests.length && i < 10; i++) {
        seen = app.requests.length;
        await pause(300);
      }
    };
    await settle();
    await pm.stopAll();
    await settle();
    server.closeAllConnections?.();
    await new Promise<void>((r) => server.close(() => r()));
    await mm.stop();
    app.store.close();
    cleanup();
  });
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${owner}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const txt = await res.text();
    let json: Record<string, Any> = {};
    try {
      json = JSON.parse(txt);
    } catch {
      json = { text: txt };
    }
    return { status: res.status, json };
  };
  const review = pm.stageBuiltin('mattermost');
  await pm.approve(review.id, { trust: true });
  // Her server is the stand-in on this computer (the test-only override connects to its port).
  await pm.putSettings('mattermost', 'main', { server: `localhost:${mm.port}`, token: o.token ?? TOKEN });
  await pm.setEnabled('mattermost', 'main', true);
  assert.ok(await until(() => pm.processOf('mattermost', 'main')?.state === 'ready'), 'the plugin started');
  const r: Rig = { mm, app, pm, dir, api };
  if (o.token === undefined) {
    assert.ok(await until(() => mm.hellos > 0 && Boolean(mm.live)), 'the WebSocket is up and her token was accepted');
    assert.ok(await until(() => pm.bridgeView('mattermost', 'main')?.state === 'ok'), 'the status chip says connected');
    if (o.link !== false) await link(r);
  }
  return r;
}

const texts = (r: Rig, ch: string) => r.mm.sentTo(ch).map((p: Any) => p.message);

async function link(r: Rig) {
  const e = await r.api('POST', '/api/plugins/mattermost/link', { companion: 'main' });
  assert.equal(e.status, 200, JSON.stringify(e.json));
  r.mm.say(`link ${e.json.code}`);
  assert.ok(await until(() => (r.pm.settingsView('mattermost', 'main').bridge?.ownerChats ?? []).includes(DM)), 'linked');
  assert.ok(await until(() => texts(r, DM).some((x: string) => /Linked/.test(x))), 'the link line went back');
}

// ------------------------------------------------------------------ pure pieces

test('Mattermost: the manifest and its review card, tips in six languages, the shared copies, codes in plain words', () => {
  const m = parseManifest(readFileSync(join(ROOT, 'plugins', 'mattermost', 'sara-plugin.json'), 'utf8'), { saraVersion: V });
  assert.deepEqual(m.permissions.connect.map((c) => `${c.id}:${c.host}:${c.where}:${c.tls}`), ['mm:setting:server:public:required', 'mm-local:setting:server:local:optional']);
  assert.equal(m.permissions.bridgeApprovals, true);
  assert.deepEqual(m.settings.filter((s) => s.type === 'secret').map((s) => s.key), ['token'], 'her token lives in the vault');
  for (const lang of ['es', 'fr', 'de', 'pt-BR', 'it']) {
    assert.ok(m.i18n[lang]?.[m.description], `${lang}: description`);
    for (const s of m.settings) assert.ok(m.i18n[lang]?.[s.label] && m.i18n[lang]?.[s.tip] && m.i18n[lang][s.tip].length <= 260, `${lang}: ${s.key}`);
  }
  assert.ok(permissionLines(m).some((l) => l.id === 'bridgeApprovals'));
  const read = (d: string, f: string) => readFileSync(join(ROOT, 'plugins', d, f), 'utf8');
  for (const f of ['sara-plugin.mjs', 'http1.mjs', 'pace.mjs']) assert.equal(read('mattermost', f), read('whatsapp', f), f);
  assert.equal(codeOf({ status: 401 }), 'TOKEN_WRONG');
  assert.equal(codeOf({ status: 429 }), 'RATE_LIMITED');
  assert.equal(codeOf({ status: 403, id: 'api.context.permissions.app_error' }), 'NO_PERMISSION');
  assert.equal(codeOf({ message: 'localhost couldn\'t be found' }), 'CANT_REACH');
  assert.doesNotMatch(JSON.stringify(diagnose('UNKNOWN', 'Authorization: Bearer abc123secret')), /abc123secret/);
  assert.equal(hostOf('https://Chat.Example.com/team/x'), 'chat.example.com');
  assert.equal(hostOf('192.168.1.20:8065'), '192.168.1.20:8065');
});

// ------------------------------------------------------------------ with the stand-in server

test('Mattermost: a wrong token says so in plain words and never loops', async (t) => {
  const r = await rig(t, { token: 'notthetoken000000000000000' });
  // T119: the chat apps not yet tried on the real service say so on their card; the others don't.
  const list = r.pm.builtinList();
  assert.deepEqual(list.filter((x) => x.untried).map((x) => x.id).sort(), ['googlechat', 'mattermost', 'slack', 'teams']);
  assert.equal(list.find((x) => x.id === 'signal')?.untried, undefined);
  assert.ok(await until(() => r.pm.bridgeView('mattermost', 'main')?.state === 'error'), 'error state');
  assert.match(String(r.pm.bridgeView('mattermost', 'main')?.detail), /did not accept her token/);
  const n = r.mm.requests.length;
  await pause(1200);
  assert.ok(r.mm.requests.length - n <= 1, 'no retry loop');
  assert.equal(r.mm.hellos, 0);
});

test('Mattermost: DM turn, a thread as its own session, a mention in a channel switched on only, a name-first command', async (t) => {
  const r = await rig(t);
  assert.ok(r.mm.requests.every((x: Any) => x.bearer || x.path === '/users/me'), 'every call carries her token');
  r.app.script.push(text('Hi Alex.'));
  r.mm.say('hello');
  assert.ok(await until(() => texts(r, DM).includes('Hi Alex.')), 'answered in the DM');
  const root = r.mm.sentTo(DM).find((p: Any) => p.message === 'Hi Alex.').id;
  r.app.script.push(text('In the thread.'));
  r.mm.say('about that', { root });
  assert.ok(await until(() => texts(r, DM).includes('In the thread.')));
  assert.equal(r.mm.sentTo(DM).find((p: Any) => p.message === 'In the thread.').root_id, root, 'answered in the thread');
  assert.equal(r.app.store.listConversations().filter((c) => c.channel === 'plugin-mattermost').length, 2, 'the thread is a session of its own');
  // A channel nobody switched on: silent.
  r.mm.mention('are you here?');
  await pause(600);
  assert.equal(r.mm.sentTo(CHANNEL).length, 0, 'not switched on: silent');
  // A channel post that doesn't mention her is never heard.
  const g = await r.api('POST', '/api/plugins/mattermost/group', { companion: 'main', chat: CHANNEL, on: true });
  assert.equal(g.status, 200, JSON.stringify(g.json));
  const calls = r.app.requests.length;
  r.mm.say('lunch anyone?', { channel: CHANNEL });
  await pause(500);
  assert.equal(r.app.requests.length, calls, 'an ordinary channel post never reaches her');
  r.app.script.push(text('Hello, channel.'));
  const mid = r.mm.mention('say hi');
  assert.ok(await until(() => texts(r, CHANNEL).includes('Hello, channel.')));
  assert.equal(r.mm.sentTo(CHANNEL).find((p: Any) => p.message === 'Hello, channel.').root_id, mid, 'answered in the mention\'s thread');
  assert.equal((r.app.requests.at(-1)!.tools ?? []).length, 0, 'a room turn has no tools');
  assert.doesNotMatch(r.app.requests.at(-1)!.messages.at(-1)!.content as string, /@sara/, 'her @name is taken out of his words');
  r.mm.mention('anyone?', { channel: OTHER_CHANNEL });
  await pause(400);
  assert.equal(r.mm.sentTo(OTHER_CHANNEL).length, 0, 'other channels stay off');
  // "Sara new" (Mattermost eats unknown /commands): a fresh session.
  const before = r.app.store.listConversations().filter((c) => c.channel === 'plugin-mattermost').length;
  r.mm.say('Sara new');
  assert.ok(await until(() => r.app.store.listConversations().filter((c) => c.channel === 'plugin-mattermost').length > before), 'Sara new started a session');
  // A stranger's DM never reaches the model.
  const n = r.app.requests.length;
  r.mm.say('hey there', { user: STRANGER, channel: DM_STRANGER });
  await pause(600);
  assert.equal(r.app.requests.length, n, 'a stranger never reaches her');
});

test('Mattermost: approvals as 👍 / 👎: someone else is refused, his 👍 lets the tool run; a late one says so', async (t) => {
  const r = await rig(t);
  await r.api('POST', '/api/plugins/mattermost/group', { companion: 'main', chat: CHANNEL, on: true });
  r.app.settings.update({ toolPermissions: { write_file: 'ask' } });
  r.app.script.push([call('w', 'write_file', { path: 'd.txt', content: 'x' })], text('Done, saved.'));
  r.mm.say('save a file');
  const card = () => r.mm.sentTo(DM).find((p: Any) => /She wants to/.test(p.message));
  assert.ok(await until(() => Boolean(card()) && r.mm.reactions.filter((x: Any) => x.post === card().id).length === 2), 'her request with 👍 and 👎 on it');
  const c = card();
  assert.match(c.message, /:\+1: Allow {2}· {2}:-1: Deny/);
  assert.deepEqual(r.mm.reactions.filter((x: Any) => x.post === c.id).map((x: Any) => `${x.user}:${x.emoji}`), [`${BOT_USER}:+1`, `${BOT_USER}:-1`]);
  // Someone else's 👍 changes nothing and is told so privately.
  r.mm.react(c.id, '+1', { user: COLLEAGUE });
  assert.ok(await until(() => r.mm.ephemeral.some((e: Any) => e.user === COLLEAGUE && /Only the owner/.test(e.message))), 'refused in plain words');
  const conv = r.app.store.listConversations().find((x) => x.channel === 'plugin-mattermost')!;
  assert.equal(r.app.approvals.pendingFor(conv.id).length, 1, 'still waiting');
  // His 👍: the post says Allowed., her reactions go, and the turn finishes.
  r.mm.react(c.id, '+1');
  assert.ok(await until(() => r.mm.patches.some((p: Any) => p.id === c.id && /Allowed\./.test(p.message))), 'the post says Allowed.');
  assert.ok(await until(() => texts(r, DM).includes('Done, saved.')), 'the tool ran and she answered');
  assert.ok(await until(() => r.mm.unreactions.filter((u: Any) => u.post === c.id).length === 2), 'her 👍 and 👎 are taken off');
  // A 👎 on a request that is no longer waiting changes nothing.
  r.mm.react(c.id, '-1');
  await pause(400);
  assert.equal(r.app.approvals.pendingFor(conv.id).length, 0);
});

test('Mattermost: his 👎 denies; files both ways; a stranger\'s file is never fetched', async (t) => {
  const r = await rig(t);
  r.app.settings.update({ toolPermissions: { write_file: 'ask' } });
  r.app.script.push([call('w', 'write_file', { path: 'e.txt', content: 'x' })], text('Okay, I left it.'));
  r.mm.say('save another');
  const card = () => r.mm.sentTo(DM).find((p: Any) => /She wants to/.test(p.message));
  assert.ok(await until(() => Boolean(card()) && r.mm.reactions.filter((x: Any) => x.post === card().id).length === 2));
  r.mm.react(card().id, 'thumbsdown');
  assert.ok(await until(() => r.mm.patches.some((p: Any) => p.id === card().id && /Denied\./.test(p.message))), 'the post says Denied.');
  assert.ok(await until(() => texts(r, DM).includes('Okay, I left it.')));
  // His picture: downloaded with her token and handed to the model.
  const png = Buffer.from(PNG, 'base64');
  const f = r.mm.addFile('pic.png', 'image/png', png);
  r.app.script.push(text('A tiny picture.'));
  r.mm.say('look', { files: [f] });
  assert.ok(await until(() => texts(r, DM).includes('A tiny picture.')), 'answered');
  assert.equal(r.mm.downloads.length, 1);
  assert.ok(r.app.requests.at(-1)!.messages.some((m: Any) => (m.images ?? []).length > 0), 'the model got the picture');
  const g = r.mm.addFile('x.png', 'image/png', png);
  r.mm.say('see this', { user: STRANGER, channel: DM_STRANGER, files: [g] });
  await pause(600);
  assert.equal(r.mm.downloads.length, 1, 'a stranger\'s file is never downloaded');
  // Her picture out: uploaded, then one post with it and her words.
  writeFileSync(join(r.dir, 'out.png'), png);
  const run = (r.pm as Any).processOf('mattermost', 'main');
  run.send({ v: 1, type: 'bridge.send', bridge: 'mattermost', chatId: DM, text: 'Here it is', files: [{ fileId: 'f1', name: 'out.png', mime: 'image/png', size: png.length }] });
  run.send({ v: 1, type: 'bridge.file', bridge: 'mattermost', chatId: DM, fileId: 'f1', seq: 0, last: true, data: png.toString('base64') });
  assert.ok(await until(() => r.mm.uploads.length === 1 && r.mm.sentTo(DM).some((p: Any) => p.message === 'Here it is')), 'uploaded and posted');
  const up = r.mm.uploads[0];
  assert.equal(up.channel, DM);
  assert.equal(Buffer.compare(up.bytes, png), 0, 'the same bytes');
  assert.deepEqual(r.mm.sentTo(DM).find((p: Any) => p.message === 'Here it is').file_ids, [up.id]);
});

test('Mattermost: the progress post with ⏹, edited in place; his ⏹ stops the turn; a dropped socket reconnects; her reminders go to his DM only when he asks', async (t) => {
  const r = await rig(t);
  let stopped = false;
  r.app.stopTurn = () => ((stopped = true), true);
  r.app.script.push(text('ok'));
  r.mm.say('start something');
  assert.ok(await until(() => texts(r, DM).includes('ok')));
  const run = (r.pm as Any).processOf('mattermost', 'main');
  run.send({ v: 1, type: 'bridge.send', bridge: 'mattermost', chatId: DM, ref: 'p-9', text: 'Working… step 1' });
  const prog = () => r.mm.sentTo(DM).find((p: Any) => /step 1/.test(p.message));
  assert.ok(await until(() => Boolean(prog()) && r.mm.reactions.some((x: Any) => x.post === prog().id && x.emoji === 'black_square_for_stop')), 'the progress post with ⏹ on it');
  run.send({ v: 1, type: 'bridge.edit', bridge: 'mattermost', chatId: DM, ref: 'p-9', text: 'Working… step 2' });
  assert.ok(await until(() => r.mm.patches.some((p: Any) => p.id === prog().id && /step 2/.test(p.message))), 'edited in place');
  r.mm.react(prog().id, 'black_square_for_stop');
  assert.ok(await until(() => stopped), '⏹ stopped the turn');
  run.send({ v: 1, type: 'bridge.edit', bridge: 'mattermost', chatId: DM, ref: 'p-9', text: '✅ Done: 2 steps' });
  assert.ok(await until(() => r.mm.unreactions.some((u: Any) => u.post === prog().id && u.emoji === 'black_square_for_stop')), 'the summary takes the ⏹ off');
  // A network blip: she connects again and still answers.
  const hellos = r.mm.hellos;
  r.mm.drop();
  assert.ok(await until(() => r.mm.hellos > hellos && Boolean(r.mm.live)), 'reconnected after a drop');
  r.app.script.push(text('Still here.'));
  r.mm.say('you there?');
  assert.ok(await until(() => texts(r, DM).includes('Still here.')));
  // Her own message (a reminder) reaches his DM only with the mirror switch on.
  const conv = r.app.store.createConversation({ title: 'Reminders' });
  const msg = r.app.store.addMessage(conv.id, 'assistant', 'Water the plants.');
  r.app.events!.publish({ type: 'message', conversationId: conv.id, message: msg, reason: 'reminder' });
  await pause(500);
  assert.ok(!texts(r, DM).some((x: string) => /Water the plants/.test(x)), 'off by default');
  await r.pm.putSettings('mattermost', 'main', { mirror: true });
  assert.ok(await until(() => r.pm.processOf('mattermost', 'main')?.state === 'ready' && Boolean(r.mm.live)));
  const msg2 = r.app.store.addMessage(conv.id, 'assistant', 'Water the roses.');
  r.app.events!.publish({ type: 'message', conversationId: conv.id, message: msg2, reason: 'reminder' });
  assert.ok(await until(() => texts(r, DM).some((x: string) => /⏰ Water the roses/.test(x))), 'mirrored to his DM');
  // Removing the plugin deletes her token from the vault.
  assert.ok(r.app.vault.get('plugin:mattermost:token'));
  await r.pm.remove('mattermost');
  assert.equal(r.app.vault.get('plugin:mattermost:token'), undefined);
});
