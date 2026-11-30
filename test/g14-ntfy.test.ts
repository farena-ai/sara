// T119 (G14): ntfy, a push-only channel for her notifications, proven against a local stand-in ntfy
// server (plain http on 127.0.0.1, the "server at home" case): what is sent (JSON publishing: topic,
// title, message, priority, tags, the bearer token only when set), what never is (her replies,
// partners' and private chats, the text unless he turns it on), each companion's own topic and token,
// private local mode, and the routes. No ntfy.sh, no phone.
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { COMPANION_KEYS } from '../src/companions.ts';
import { setPrivateLocal } from '../src/net-guard.ts';
import { newTopic, ntfyNote, ntfyOnEvent, ntfySend, ntfyVaultKey, ntfyView, serverUrl, NTFY_SERVER } from '../src/ntfy.ts';
import { PushService } from '../src/push.ts';
import { createSaraServer } from '../src/server.ts';
import { makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

interface Got {
  path: string;
  auth?: string;
  type?: string;
  body: Record<string, unknown>;
}

/** The stand-in: ntfy's JSON publishing endpoint (POST / with {topic, title, message, …}). */
async function fakeNtfy(t: TestContext, o: { status?: number } = {}) {
  const got: Got[] = [];
  const server = createServer(async (req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      body = {};
    }
    got.push({ path: req.url ?? '', auth: req.headers.authorization, type: req.headers['content-type'], body });
    res.writeHead(o.status ?? 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'x', event: 'message', topic: body.topic }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise<void>((r) => server.close(() => r())));
  return { got, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

function app0(t: TestContext, id = 'main'): TestApp {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date() });
  app.companionId = id;
  app.settings.update({ ownerName: 'Alex', timeZone: 'UTC' });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return app;
}

const reminder = (app: TestApp, text: string, reason: 'reminder' | 'proactive' | 'reply' = 'reminder', conv = app.store.createConversation({ title: 'Reminders' })) => {
  const message = app.store.addMessage(conv.id, 'assistant', text);
  return { type: 'message' as const, conversationId: conv.id, message, reason };
};

test('ntfy: the server address rules (https anywhere, plain http only at home, never link-local), a random private topic', () => {
  assert.equal(serverUrl(''), NTFY_SERVER);
  assert.equal(serverUrl('ntfy.example.com'), 'https://ntfy.example.com');
  assert.equal(serverUrl('https://ntfy.example.com/'), 'https://ntfy.example.com');
  assert.equal(serverUrl('http://192.168.1.5:8080'), 'http://192.168.1.5:8080');
  assert.equal(serverUrl('http://ntfy.local'), 'http://ntfy.local');
  assert.equal(serverUrl('http://ntfy.example.com'), '', 'plain http over the internet is refused');
  assert.equal(serverUrl('https://169.254.169.254'), '', 'never a metadata address');
  assert.equal(serverUrl('https://ntfy.sh/mytopic'), '', 'the topic is its own box, not part of the address');
  assert.equal(serverUrl('https://user:pw@ntfy.sh'), '');
  const a = newTopic();
  const b = newTopic();
  assert.match(a, /^sara-[a-z2-9]{20}$/);
  assert.notEqual(a, b);
});

test('ntfy: off on a new install and after an update; looking at it saves nothing; private by default', (t) => {
  const app = app0(t);
  const before = JSON.stringify(app.settings.get());
  const v = ntfyView(app);
  assert.equal(v.on, false);
  assert.equal(v.preview, false, 'the text of her messages stays out until he turns it on');
  assert.equal(v.server, NTFY_SERVER);
  assert.match(v.topic, /^sara-/, 'a private topic is offered');
  assert.equal(v.tokenSet, false);
  assert.equal(JSON.stringify(app.settings.get()), before, 'GET changes no setting');
  assert.ok((COMPANION_KEYS as readonly string[]).includes('ntfy'), 'each companion has her own');
  assert.notEqual(ntfyVaultKey('main'), ntfyVaultKey('mia'));
  assert.equal(ntfyVaultKey('main'), 'ntfy:token');
});

test('ntfy: her reminder arrives as JSON with her name and no text; with the text on, her words; never her replies, partners\' or private chats', async (t) => {
  const f = await fakeNtfy(t);
  const app = app0(t);
  app.settings.update({ ntfy: { on: true, server: f.url, topic: 'sara-testtopic' } });
  const r = await ntfyOnEvent(app, reminder(app, 'Water the plants.'), 'Sara');
  assert.deepEqual(r, { ok: true });
  assert.equal(f.got.length, 1);
  assert.equal(f.got[0].path, '/');
  assert.match(String(f.got[0].type), /application\/json/);
  assert.equal(f.got[0].auth, undefined, 'no token: no Authorization header');
  assert.deepEqual(f.got[0].body, { topic: 'sara-testtopic', title: '⏰ Sara', message: 'You have a reminder.', priority: 4, tags: ['alarm_clock'] });
  // A message she starts herself, with the text switched on (and a secret in it scrubbed).
  app.settings.update({ ntfy: { on: true, server: f.url, topic: 'sara-testtopic', preview: true } });
  await ntfyOnEvent(app, reminder(app, 'I found the café you asked about. ☕', 'proactive'), 'Sara', (s) => s.replace('café', '[x]'));
  assert.deepEqual(f.got[1].body, { topic: 'sara-testtopic', title: 'Sara', message: 'I found the [x] you asked about. ☕', priority: 3, tags: ['speech_balloon'] });
  // Never: her replies, a partner's chat, a private chat, a notice.
  assert.equal(await ntfyOnEvent(app, reminder(app, 'a reply', 'reply'), 'Sara'), undefined);
  assert.equal(await ntfyOnEvent(app, reminder(app, 'for a partner', 'proactive', app.store.createConversation({ title: 'P', partner: 'Mia' })), 'Sara'), undefined);
  assert.equal(await ntfyOnEvent(app, reminder(app, 'secret', 'proactive', app.store.createConversation({ title: 'X', private: true })), 'Sara'), undefined);
  assert.equal(f.got.length, 2, 'nothing else was sent');
  // Off: nothing.
  app.settings.update({ ntfy: { on: false, server: f.url, topic: 'sara-testtopic' } });
  assert.equal(await ntfyOnEvent(app, reminder(app, 'Later.'), 'Sara'), undefined);
  assert.equal(f.got.length, 2);
});

test('ntfy: her notes for him (the app\'s notifications) arrive too, through PushService.onNote; the token is a bearer', async (t) => {
  const f = await fakeNtfy(t);
  const app = app0(t);
  app.settings.update({ ntfy: { on: true, server: f.url, topic: 'sara-notes' } });
  app.vault.set(ntfyVaultKey('main'), 'tk_faketokenforthetest');
  const push = new PushService(app.store.db, app.vault, app.settings);
  push.onNote = (title, text) => void ntfyNote(app, title, text);
  await push.notifyOwner('Sara finished', 'The report is ready.', '', 'goal-1');
  const end = Date.now() + 5000;
  while (!f.got.length && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  assert.equal(f.got.length, 1);
  assert.equal(f.got[0].auth, 'Bearer tk_faketokenforthetest');
  assert.deepEqual(f.got[0].body, { topic: 'sara-notes', title: 'Sara finished', message: 'Open the app to see it.', priority: 3, tags: ['bell'] });
  // A refused publish (a wrong token) is a plain answer, never a throw.
  const g = await fakeNtfy(t, { status: 403 });
  app.settings.update({ ntfy: { on: true, server: g.url, topic: 'sara-notes' } });
  assert.deepEqual(await ntfySend(app, { title: 'x', message: 'y' }), { ok: false, why: 'refused', status: 403 });
});

test('ntfy: each companion her own topic and token; private local mode pauses a public server, not one at home', async (t) => {
  const f = await fakeNtfy(t);
  const main = app0(t, 'main');
  const mia = app0(t, 'mia');
  main.settings.update({ ntfy: { on: true, server: f.url, topic: 'sara-main' } });
  mia.settings.update({ ntfy: { on: true, server: f.url, topic: 'mira-own' } });
  main.vault.set(ntfyVaultKey('main'), 'tk_main');
  mia.vault.set(ntfyVaultKey('mia'), 'tk_mia');
  await ntfyNote(main, 'A', 'a');
  await ntfyNote(mia, 'B', 'b');
  assert.deepEqual(f.got.map((g) => `${g.body.topic}:${g.auth}`), ['sara-main:Bearer tk_main', 'mira-own:Bearer tk_mia']);
  setPrivateLocal(true);
  t.after(() => setPrivateLocal(false));
  assert.deepEqual(await ntfySend(main, { title: 'x', message: 'y' }), { ok: true }, 'a server at home still gets it');
  main.settings.update({ ntfy: { on: true, topic: 'sara-main' } });
  assert.deepEqual(await ntfySend(main, { title: 'x', message: 'y' }), { ok: false, why: 'paused' }, 'ntfy.sh waits while nothing leaves this computer');
  assert.equal(ntfyView(main).paused, true);
});

test('ntfy: the routes: GET offers a topic, PUT checks and saves hers (the token never comes back), Test sends one message', async (t) => {
  const f = await fakeNtfy(t);
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date() });
  app.companionId = 'main';
  app.settings.update({ ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: new Date().toISOString() });
  const auth = new OwnerAuth(dir);
  const owner = auth.newToken!;
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), info: { version: '3.59.0', revision: null, startedAt: new Date().toISOString() } });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((r) => server.close(() => r()));
    app.store.close();
    cleanup();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${owner}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const g = await api('GET', '/api/ntfy');
  assert.equal(g.status, 200);
  assert.equal(g.json.on, false);
  assert.match(String(g.json.topic), /^sara-/);
  assert.equal((await api('PUT', '/api/ntfy', { server: 'http://ntfy.example.com' })).status, 400, 'plain http over the internet is refused');
  assert.equal((await api('PUT', '/api/ntfy', { topic: 'has spaces' })).status, 400);
  assert.equal((await api('PUT', '/api/ntfy', { on: true })).status, 400, 'no topic yet');
  const p = await api('PUT', '/api/ntfy', { server: f.url, topic: g.json.topic, token: 'tk_routetoken', on: true });
  assert.equal(p.status, 200, JSON.stringify(p.json));
  assert.equal(p.json.on, true);
  assert.equal(p.json.tokenSet, true);
  assert.doesNotMatch(JSON.stringify(p.json), /tk_routetoken/, 'the token never comes back');
  assert.equal(p.json.subscribe, `${f.url}/${g.json.topic}`);
  const tst = await api('POST', '/api/ntfy/test', {});
  assert.deepEqual(tst.json, { ok: true });
  assert.equal(f.got.length, 1);
  assert.equal(f.got[0].body.topic, g.json.topic);
  assert.match(String(f.got[0].body.message), /A test from/);
  // Removing the token: '' takes it out of the vault.
  await api('PUT', '/api/ntfy', { token: '' });
  assert.equal(app.vault.get(ntfyVaultKey('main')), undefined);
});
