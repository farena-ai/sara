// G14 (docs/ROADMAP_AFTER_3.42.md Track G): Google Chat as a chat app. A stand-in Google
// (test/fixtures/googlechat/fake.mjs: the token endpoint and the Chat API on a test CA, and Google
// Chat calling Sara's hook with signed tokens) is reached by the real plugin process from
// plugins/googlechat through Sara's socket broker and its test-only loopback override; Sara's own
// check of Google's token runs against a loopback key list. No Google account, no real network, a
// fake model. The bridge tests Slack and Teams pass, with an approval card.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, type TestContext } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { GoogleChatAuth } from '../src/plugins/google-chat-auth.ts';
import { PluginManager } from '../src/plugins/manager.ts';
import { parseManifest, permissionLines, satisfies } from '../src/plugins/manifest.ts';
import { createSaraServer } from '../src/server.ts';
import { HookManager } from '../src/webhooks.ts';
import { call, makeApp, ROOT, tempDir, text, type TestApp } from './helpers.ts';

const PKG_VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const V = satisfies(PKG_VERSION, '>=3.59.0') ? PKG_VERSION : '3.59.0';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const F = await import(pathToFileURL(join(ROOT, 'test', 'fixtures', 'googlechat', 'fake.mjs')).href);
const { ChatSigner, FakeGoogle, serviceAccount, PROJECT, COLLEAGUE, STRANGER, DM, DM_STRANGER, SPACE, OTHER_SPACE } = F;
const { codeOf, diagnose } = await import(pathToFileURL(join(ROOT, 'plugins', 'googlechat', 'diagnose.mjs')).href);
const { keyOf, assertion } = await import(pathToFileURL(join(ROOT, 'plugins', 'googlechat', 'api.mjs')).href);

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
  g: Any;
  signer: Any;
  app: TestApp;
  pm: PluginManager;
  dir: string;
  base: string;
  api: (method: string, path: string, body?: unknown) => Promise<{ status: number; json: Record<string, Any> }>;
}

const G_HOSTS = (h: string) => h === 'oauth2.googleapis.com' || h === 'chat.googleapis.com';

async function rig(t: TestContext, o: { link?: boolean; key?: string } = {}): Promise<Rig> {
  const signer = await new ChatSigner().start();
  const account = serviceAccount();
  const g = await new FakeGoogle(signer, account).start();
  const { dir, cleanup } = tempDir();
  const app = baseApp(dir);
  const auth = new OwnerAuth(dir);
  const owner = auth.newToken!;
  const pm = new PluginManager({ db: app.store.db, dataDir: dir, vault: app.vault, sandbox: app.sandbox, events: app.events, scrub: (x) => app.redactor.redact(x), fence: 'node-only', saraVersion: V, netCa: g.caPem, lookup: async (h) => (G_HOSTS(h) ? ['127.0.0.1'] : []), netTestLoopback: true, netTestPort: g.port });
  app.pluginManager = pm;
  pm.attach('main', app);
  const hm = new HookManager({ db: app.store.db, vault: app.vault, scrub: (s) => app.redactor.redact(s), googleChat: new GoogleChatAuth({ jwksUrl: signer.jwksUrl }) });
  app.hooks = hm;
  hm.attach('main', app);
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
    await g.stop();
    await signer.stop();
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
  const review = pm.stageBuiltin('googlechat');
  await pm.approve(review.id, { trust: true });
  await pm.setEnabled('googlechat', 'main', true);
  assert.ok(await until(() => pm.processOf('googlechat', 'main')?.state === 'ready'), 'the plugin started');
  // Saving the settings with a project number makes her address (the hook) at once.
  const put = await api('PUT', '/api/plugins/googlechat/settings', { companion: 'main', values: { projectNumber: PROJECT, serviceAccount: o.key ?? account.file } });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  const setup = await api('GET', '/api/plugins/googlechat/setup?companion=main');
  assert.equal(setup.status, 200, JSON.stringify(setup.json));
  assert.ok(setup.json.hookPath, 'her hook was made');
  assert.equal(setup.json.projectNumber, PROJECT);
  assert.equal(setup.json.keySet, true);
  g.hookUrl = `${base}${setup.json.hookPath}`;
  const r: Rig = { g, signer, app, pm, dir, base, api };
  if (o.key === undefined) {
    assert.ok(await until(() => r.pm.bridgeView('googlechat', 'main')?.state === 'ok'), 'the status chip says ready');
    if (o.link !== false) await link(r);
  }
  return r;
}

const texts = (r: Rig, space: string) => r.g.sentTo(space).map((m: Any) => m.text);

async function link(r: Rig) {
  const e = await r.api('POST', '/api/plugins/googlechat/link', { companion: 'main' });
  assert.equal(e.status, 200, JSON.stringify(e.json));
  const sent = r.g.dm(`link ${e.json.code}`);
  assert.equal((await sent.sent).status, 200);
  assert.ok(await until(() => (r.pm.settingsView('googlechat', 'main').bridge?.ownerChats ?? []).includes(DM)), 'linked');
  assert.ok(await until(() => texts(r, DM).some((x: string) => /Linked/.test(x))), 'the link line went back');
}

// ------------------------------------------------------------------ pure pieces

test('Google Chat: the manifest and its review card, tips in six languages, the shared copies, the key and codes', () => {
  const m = parseManifest(readFileSync(join(ROOT, 'plugins', 'googlechat', 'sara-plugin.json'), 'utf8'), { saraVersion: V });
  assert.deepEqual(m.permissions.connect.map((c) => `${c.id}:${c.host}`), ['token:domain:oauth2.googleapis.com', 'chat:domain:chat.googleapis.com']);
  assert.deepEqual(m.permissions.webhookKinds, ['google']);
  assert.equal(m.permissions.bridgeFiles, false, 'no files: Google lets an app upload only with a person\'s own sign-in');
  assert.deepEqual(m.settings.filter((s) => s.type === 'secret').map((s) => s.key), ['serviceAccount']);
  const lines = permissionLines(m);
  assert.ok(lines.some((l) => l.id === 'webhooks:google' && /Google Chat/.test(l.key)));
  assert.ok(lines.some((l) => l.id === 'bridgeApprovals'));
  for (const lang of ['es', 'fr', 'de', 'pt-BR', 'it']) {
    assert.ok(m.i18n[lang]?.[m.description], `${lang}: description`);
    for (const s of m.settings) assert.ok(m.i18n[lang]?.[s.label] && m.i18n[lang]?.[s.tip] && m.i18n[lang][s.tip].length <= 260, `${lang}: ${s.key}`);
  }
  const read = (d: string, f: string) => readFileSync(join(ROOT, 'plugins', d, f), 'utf8');
  for (const f of ['sara-plugin.mjs', 'http1.mjs', 'pace.mjs']) assert.equal(read('googlechat', f), read('whatsapp', f), f);
  const acc = serviceAccount();
  const k = keyOf(acc.file);
  assert.equal(k.email, acc.email);
  assert.equal(keyOf('{"type":"authorized_user"}'), undefined, 'only a service account key');
  const [h, b] = assertion(k, 1_700_000_000).split('.');
  assert.equal(JSON.parse(Buffer.from(h, 'base64url').toString()).alg, 'RS256');
  assert.deepEqual(JSON.parse(Buffer.from(b, 'base64url').toString()), { iss: acc.email, scope: 'https://www.googleapis.com/auth/chat.bot', aud: 'https://oauth2.googleapis.com/token', iat: 1_700_000_000, exp: 1_700_003_600 });
  assert.equal(codeOf({ reason: 'invalid_grant', status: 400 }), 'KEY_WRONG');
  assert.equal(codeOf({ status: 403, reason: 'PERMISSION_DENIED', message: 'Google Chat API has not been used' }), 'CHAT_API_OFF');
  assert.equal(codeOf({ status: 429 }), 'RATE_LIMITED');
  assert.doesNotMatch(JSON.stringify(diagnose('UNKNOWN', '-----BEGIN PRIVATE KEY-----abc-----END PRIVATE KEY-----')), /abc/);
});

test('Google Chat: Sara\'s check of Google\'s token: issuer, audience, signature, algorithm, time; a new key is fetched once', async () => {
  const signer = await new ChatSigner().start();
  try {
    const auth = new GoogleChatAuth({ jwksUrl: signer.jwksUrl });
    const ok = await auth.check(`Bearer ${signer.token()}`, PROJECT);
    assert.deepEqual(ok, { ok: true });
    const why = async (tok: string, project = PROJECT) => ((await auth.check(tok, project)) as { why?: string }).why;
    assert.match(String(await why(`Bearer ${signer.token({ iss: 'someone@else.iam.gserviceaccount.com' })}`)), /issuer/);
    assert.match(String(await why(`Bearer ${signer.token({ aud: '999999999999' })}`)), /audience/);
    assert.match(String(await why(`Bearer ${signer.token({}, { forge: true })}`)), /signature/);
    assert.match(String(await why(`Bearer ${signer.token({}, { alg: 'HS256' })}`)), /RS256/);
    assert.match(String(await why(`Bearer ${signer.token({ exp: Math.floor(Date.now() / 1000) - 3600 })}`)), /expired/);
    assert.match(String(await why('')), /Bearer/);
    assert.match(String(await why(`Bearer ${signer.token()}`, '')), /project number/);
    const fetches = signer.fetches;
    assert.match(String(await why(`Bearer ${signer.token({}, { kid: 'unknown' })}`)), /unknown key/);
    assert.equal(signer.fetches, fetches + 1, 'an unseen kid refetches once');
    await why(`Bearer ${signer.token({}, { kid: 'unknown2' })}`);
    assert.equal(signer.fetches, fetches + 1, 'and not again within 30 s');
  } finally {
    await signer.stop();
  }
});

// ------------------------------------------------------------------ with the stand-in Google

test('Google Chat: an unsigned or forged call is refused before the plugin sees it; a good one gets an empty answer', async (t) => {
  const r = await rig(t, { link: false });
  const n = r.app.requests.length;
  const forged = r.g.dm('hello', { sign: { forge: true } });
  assert.equal((await forged.sent).status, 401);
  const none = r.g.dm('hello', { auth: '' });
  assert.equal((await none.sent).status, 401);
  const other = r.g.dm('hello', { claims: { aud: '999999999999' } });
  assert.equal((await other.sent).status, 401);
  await pause(400);
  assert.equal(r.app.requests.length, n, 'nothing reached her');
  r.app.script.push(text('unused'));
  const good = r.g.dm('hello');
  const res = await good.sent;
  assert.equal(res.status, 200);
  assert.equal(res.body, '{}', 'Google Chat gets no message in the answer (hers comes through the API)');
  // The same event again (Google retries): one delivery.
  const again = await r.g.call({ type: 'MESSAGE', space: { name: DM, type: 'DM' }, user: { name: 'users/1001' }, message: { name: good.name, text: 'hello', sender: { name: 'users/1001', type: 'HUMAN' } } });
  assert.equal(again.status, 200);
  // The plugin's token came from the fixed Google host, never the key file's own token_uri.
  assert.ok(r.g.assertions.length >= 1 && r.g.assertions.every((a: Any) => a.ok));
  assert.ok(r.g.requests.every((x: Any) => x.host === 'oauth2.googleapis.com' || x.host === 'chat.googleapis.com'));
});

test('Google Chat: a key Google refuses says so in plain words and never loops', async (t) => {
  const r = await rig(t, { key: serviceAccount().file });
  assert.ok(await until(() => r.pm.bridgeView('googlechat', 'main')?.state === 'error'), 'error state');
  assert.match(String(r.pm.bridgeView('googlechat', 'main')?.detail), /did not accept her service account key/);
  const n = r.g.requests.length;
  await pause(1500);
  assert.equal(r.g.requests.length, n, 'no retry loop');
});

test('Google Chat: DM turn, a thread reply as its own session, a mention in a space switched on only, strangers never reach her', async (t) => {
  const r = await rig(t);
  r.app.script.push(text('Hi **Alex**.'));
  await r.g.dm('hello').sent;
  assert.ok(await until(() => texts(r, DM).includes('Hi *Alex*.')), 'answered in the DM, in Google Chat\'s own bold');
  const thread = r.g.sentTo(DM).find((m: Any) => m.text === 'Hi *Alex*.').thread;
  r.app.script.push(text('In the thread.'));
  await r.g.dm('about that', { thread }).sent;
  assert.ok(await until(() => texts(r, DM).includes('In the thread.')));
  assert.equal(r.g.sentTo(DM).find((m: Any) => m.text === 'In the thread.').thread, thread, 'answered in that thread');
  assert.equal(r.app.store.listConversations().filter((c) => c.channel === 'plugin-googlechat').length, 2, 'the thread is a session of its own');
  // A space nobody switched on: silent.
  await r.g.mention('are you here?').sent;
  await pause(600);
  assert.equal(r.g.sentTo(SPACE).length, 0, 'not switched on: silent');
  const sw = await r.api('POST', '/api/plugins/googlechat/group', { companion: 'main', chat: SPACE, on: true });
  assert.equal(sw.status, 200, JSON.stringify(sw.json));
  r.app.script.push(text('Hello, room.'));
  const m = r.g.mention('say hi');
  await m.sent;
  assert.ok(await until(() => texts(r, SPACE).includes('Hello, room.')));
  const sent = r.g.sentTo(SPACE).find((x: Any) => x.text === 'Hello, room.');
  assert.equal(sent.thread, m.thread, 'answered in the mention\'s thread');
  assert.equal(sent.replyOption, 'REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD');
  assert.equal((r.app.requests.at(-1)!.tools ?? []).length, 0, 'a room turn has no tools');
  assert.doesNotMatch(r.app.requests.at(-1)!.messages.at(-1)!.content as string, /@Sara/, 'the mention is not her words');
  await r.g.mention('anyone?', { space: OTHER_SPACE }).sent;
  await pause(400);
  assert.equal(r.g.sentTo(OTHER_SPACE).length, 0, 'other spaces stay off');
  const n = r.app.requests.length;
  await r.g.dm('hey there', { user: STRANGER, space: DM_STRANGER }).sent;
  await pause(600);
  assert.equal(r.app.requests.length, n, 'a stranger never reaches her');
});

test('Google Chat: approvals as a card: someone else is refused privately, his Allow lets the tool run and the card says so; a late tap says so', async (t) => {
  const r = await rig(t);
  await r.api('POST', '/api/plugins/googlechat/group', { companion: 'main', chat: SPACE, on: true });
  r.app.settings.update({ toolPermissions: { write_file: 'ask' } });
  r.app.script.push([call('w', 'write_file', { path: 'd.txt', content: 'x' })], text('Done, saved.'));
  await r.g.dm('save a file').sent;
  const card = () => r.g.sentTo(DM).find((m: Any) => (m.cardsV2 ?? []).length && /She wants to/.test(m.text));
  assert.ok(await until(() => Boolean(card())), 'her request with Allow / Deny');
  const c = card();
  const [allow, deny] = c.cardsV2[0].card.sections[0].widgets[0].buttonList.buttons;
  assert.deepEqual([allow.text, deny.text], ['Allow', 'Deny']);
  assert.match(allow.onClick.action.function, /^ap:[\w-]+:1$/);
  // Someone else's tap changes nothing; the refusal is a private line for that person only.
  assert.equal((await r.g.click(allow.onClick.action.function, c.name, { user: COLLEAGUE })).status, 200);
  assert.ok(await until(() => r.g.created.some((m: Any) => m.privateMessageViewer === COLLEAGUE && /Only the owner/.test(m.text))), 'refused privately');
  const conv = r.app.store.listConversations().find((x) => x.channel === 'plugin-googlechat')!;
  assert.equal(r.app.approvals.pendingFor(conv.id).length, 1, 'still waiting');
  // His Allow: the card becomes "Allowed." with no buttons, and the turn finishes.
  await r.g.click(allow.onClick.action.function, c.name).sent;
  assert.ok(await until(() => r.g.patches.some((p: Any) => p.name === c.name && /Allowed\./.test(p.text) && p.cardsV2.length === 0 && p.mask === 'text,cardsV2')), 'buttons replaced by Allowed.');
  assert.ok(await until(() => texts(r, DM).includes('Done, saved.')), 'the tool ran and she answered');
  // The same button again: no longer waiting (said privately).
  await r.g.click(allow.onClick.action.function, c.name);
  assert.ok(await until(() => r.g.created.some((m: Any) => m.privateMessageViewer === 'users/1001' && /no longer waiting/.test(m.text))));
});

test('Google Chat: the progress message with ⏹, edited in place; his ⏹ stops the turn; the ✅ summary drops the button', async (t) => {
  const r = await rig(t);
  let stopped = false;
  r.app.stopTurn = () => ((stopped = true), true);
  r.app.script.push(text('ok'));
  await r.g.dm('start something').sent;
  assert.ok(await until(() => texts(r, DM).includes('ok')));
  const run = (r.pm as Any).processOf('googlechat', 'main');
  run.send({ v: 1, type: 'bridge.send', bridge: 'googlechat', chatId: DM, ref: 'p-9', text: 'Working… step 1' });
  const prog = () => r.g.sentTo(DM).find((m: Any) => /step 1/.test(m.text));
  assert.ok(await until(() => Boolean(prog())));
  assert.equal(prog().cardsV2[0].card.sections[0].widgets[0].buttonList.buttons[0].onClick.action.function, 'st:p-9');
  run.send({ v: 1, type: 'bridge.edit', bridge: 'googlechat', chatId: DM, ref: 'p-9', text: 'Working… step 2' });
  assert.ok(await until(() => r.g.patches.some((p: Any) => p.name === prog().name && /step 2/.test(p.text) && p.cardsV2.length === 1)), 'edited in place, ⏹ kept');
  await r.g.click('st:p-9', prog().name);
  assert.ok(await until(() => stopped), '⏹ stopped the turn');
  run.send({ v: 1, type: 'bridge.edit', bridge: 'googlechat', chatId: DM, ref: 'p-9', text: '✅ Done: 2 steps' });
  assert.ok(await until(() => r.g.patches.some((p: Any) => /Done/.test(p.text) && p.cardsV2.length === 0)), 'the summary has no button');
  // Removing the plugin deletes her key from the vault.
  assert.ok(r.app.vault.get('plugin:googlechat:serviceAccount'));
  await r.pm.remove('googlechat');
  assert.equal(r.app.vault.get('plugin:googlechat:serviceAccount'), undefined);
});
