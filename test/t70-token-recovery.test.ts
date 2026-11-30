// T70 (ROADMAP_AFTER_3.42 F11): "Lost your token?" A locked-out test owner gets back in by each way
// (a recovery code, a link by email, a code in the linked chat, a passkey then a new token in
// Settings), and each way refuses a wrong code, an old link and a reused one. Devices stay signed in
// and are told; "This wasn't me" (from a device or the chat) signs everything out; members reset
// only their own space; nothing on the demo.
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { maskAddress, normCode, notMeFromChat, saysNotMe, TokenRecovery } from '../src/recovery.ts';
import { createSaraServer } from '../src/server.ts';
import { hotp, totpCounter } from '../src/totp.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';

// ---------- a software passkey (as in phase24.test.ts) ----------
type V = number | string | Buffer | V[] | Map<V, V>;
function cbor(v: V): Buffer {
  const head = (major: number, n: number) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]));
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cbor)]);
  return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest();
class SoftKey {
  readonly credId = randomBytes(16);
  readonly key: { privateKey: KeyObject; publicKey: KeyObject } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  counter = 0;
  #auth(rpId: string, flags: number, extra = Buffer.alloc(0)) {
    const c = Buffer.alloc(4);
    c.writeUInt32BE(this.counter);
    return Buffer.concat([sha(rpId), Buffer.from([flags]), c, extra]);
  }
  create(o: { challenge: string; rpId: string; origin: string }) {
    const j = this.key.publicKey.export({ format: 'jwk' }) as { x: string; y: string };
    const cose = new Map<V, V>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(j.x, 'base64url')], [-3, Buffer.from(j.y, 'base64url')]]);
    const len = Buffer.alloc(2);
    len.writeUInt16BE(this.credId.length);
    const authData = this.#auth(o.rpId, 0x45, Buffer.concat([Buffer.alloc(16), len, this.credId, cbor(cose)]));
    return { clientDataJSON: Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: o.challenge, origin: o.origin })).toString('base64url'), attestationObject: cbor(new Map<V, V>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]])).toString('base64url') };
  }
  get(o: { challenge: string; rpId: string; origin: string }) {
    this.counter++;
    const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: o.challenge, origin: o.origin }));
    const authData = this.#auth(o.rpId, 0x05);
    const signature = sign('sha256', Buffer.concat([authData, sha(clientData)]), this.key.privateKey);
    return { id: this.credId.toString('base64url'), clientDataJSON: clientData.toString('base64url'), authenticatorData: authData.toString('base64url'), signature: signature.toString('base64url') };
  }
}

// ---------- the rules, without a server ----------

test('codes: ten, shown once, only hashes kept; each works once; wrong, reused and old sets are refused', () => {
  const { dir, cleanup } = tempDir();
  try {
    const auth = new OwnerAuth(dir);
    const rec = new TokenRecovery(auth);
    const codes = rec.makeCodes();
    assert.equal(codes.length, 10);
    assert.equal(new Set(codes).size, 10);
    for (const c of codes) assert.match(c, /^[34679ACDEFGHJKMNPQRTUVWXY]{4}(-[34679ACDEFGHJKMNPQRTUVWXY]{4}){3}$/);
    const file = readFileSync(join(dir, 'owner.json'), 'utf8');
    for (const c of codes) assert.ok(!file.includes(c) && !file.includes(normCode(c)), 'no code in owner.json');
    assert.equal(rec.status().codesLeft, 10);
    assert.equal(rec.useCode('AAAA-AAAA-AAAA-AAAA'), false);
    assert.equal(rec.useCode(''), false);
    assert.equal(rec.useCode(codes[3].toLowerCase().replace(/-/g, ' ')), true, 'any case, spaces for dashes');
    assert.equal(rec.useCode(codes[3]), false, 'used once');
    assert.equal(rec.status().codesLeft, 9);
    const again = rec.makeCodes();
    assert.equal(rec.useCode(codes[0]), false, 'a new set ends the old one');
    assert.equal(rec.useCode(again[0]), true);
    // A new token (Settings, the claim, the server reset) keeps the codes.
    auth.resetToken({ clearSecurity: true });
    assert.equal(new TokenRecovery(auth).useCode(again[1]), true);
  } finally {
    cleanup();
  }
});

test('words: "not me" in any common form; masked addresses; member codes keep their prefix', () => {
  for (const s of ['not me', 'Not me.', "This wasn't me", 'this wasnt me', 'That wasn’t me!', 'it was not me']) assert.equal(saysNotMe(s), true, s);
  for (const s of ['not me, the other one', 'was it me?', 'me']) assert.equal(saysNotMe(s), false, s);
  assert.equal(maskAddress('frank@example.com'), 'f•••@e•••.com');
  const { dir, cleanup } = tempDir();
  try {
    const rec = new TokenRecovery(new OwnerAuth(dir, undefined, { tokenPrefix: 'sara_m.abc.' }), { prefix: 'sara_m.abc.' });
    const [code] = rec.makeCodes();
    assert.ok(code.startsWith('sara_m.abc.'));
    assert.equal(rec.useCode(code), true);
  } finally {
    cleanup();
  }
});

// ---------- through the server ----------

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-29T12:00:00Z') };
const app = makeApp(dir, clock);
const auth = new OwnerAuth(dir, () => clock.now);
let token = auth.newToken!;
const mails: { to: string; subject: string; body: string }[] = [];
const told: string[] = [];
const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), trustProxy: true, recoveryMail: async (m: { to: string; subject: string; body: string }) => void mails.push(m) } as never);
let base = '';
before(async () => {
  app.settings.update({ ownerName: 'Alex', disclosureAcceptedAt: clock.now.toISOString(), telegram: { ownerChatId: 42 } } as never);
  app.bridges = { telegram: { toOwner: async (t: string) => (told.push(t), true) } } as never;
  await new Promise<void>((r) => server.listen(0, 'localhost', r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  app.store.close();
  cleanup();
});
const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/130' };
let ipN = 10;
/** Each test signs in from its own address, so the per-address limit of one test never blocks the next. */
const freshIp = () => `198.51.100.${ipN++}`;
async function call(path: string, o: { method?: string; body?: unknown; cookie?: string; ip?: string; headers?: Record<string, string> } = {}) {
  const r = await fetch(base + path, {
    method: o.method ?? (o.body === undefined ? 'GET' : 'POST'),
    headers: { ...UA, origin: base, ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.ip ? { 'x-forwarded-for': o.ip } : {}), ...(o.headers ?? {}) },
    body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
  });
  const set = r.headers.get('set-cookie');
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, any>, cookie: set ? set.split(';')[0] : undefined };
}
const signedIn = async (cookie: string | undefined) => Boolean(cookie) && (await call('/api/session', { cookie })).json.authenticated === true;
const tick = (ms: number) => (clock.now = new Date(clock.now.getTime() + ms));
async function loginWithToken(t: string, ip = freshIp(), code?: string) {
  return call('/api/login', { body: { token: t, ...(code ? { code } : {}) }, ip });
}

let phone = ''; // a device that stays signed in all along
test('setup: a fresh sign-in makes the codes without asking again; later it asks for proof', async () => {
  const r = await loginWithToken(token);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  phone = r.cookie!;
  const made = await call('/api/recovery/codes', { body: {}, cookie: phone });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  assert.equal(made.json.codes.length, 10);
  assert.equal(made.json.saved, false, 'Setup and Today nudge until saved');
  assert.equal((await call('/api/recovery/codes/saved', { body: {}, cookie: phone })).json.saved, true);
  tick(20 * 60_000);
  assert.equal((await call('/api/recovery/codes', { body: {}, cookie: phone })).status, 403, 'an older sign-in needs proof');
  assert.equal((await call('/api/recovery/codes', { body: { token: 'wrong' }, cookie: phone })).status, 403);
  const again = await call('/api/recovery/codes', { body: { token }, cookie: phone });
  assert.equal(again.status, 200);
  codes = again.json.codes;
  assert.equal((await call('/api/recovery', { cookie: phone })).json.codesLeft, 10);
  // Not before sign-in, and not for an app signed in with a device code.
  assert.equal((await call('/api/recovery')).status, 401);
});
let codes: string[] = [];

test('way 1, a recovery code: back in with a new token shown once; devices stay signed in and are told', async () => {
  told.length = 0;
  const ip = freshIp();
  assert.equal((await call('/api/recovery/code', { body: { code: 'WRONG-CODE' }, ip })).status, 401);
  const r = await call('/api/recovery/code', { body: { code: codes[0] }, ip });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.token && r.json.token !== token);
  assert.equal(await signedIn(r.cookie), true, 'this device is signed in');
  assert.equal((await loginWithToken(token)).status, 401, 'the lost token no longer works');
  assert.equal((await loginWithToken(r.json.token)).status, 200, 'the new one does');
  token = r.json.token;
  assert.equal((await call('/api/recovery/code', { body: { code: codes[0] }, ip: freshIp() })).status, 401, 'a used code is refused');
  assert.equal(await signedIn(phone), true, 'the phone stays signed in');
  await new Promise((res) => setTimeout(res, 20));
  assert.ok(told.some((t) => /owner token was reset from the sign-in page, at .+, from 198\.51\.100\.\d+, with a recovery code/.test(t) && /not me/.test(t)), told.join('\n'));
  // The phone hears about it; the device that got back in does not.
  const seen = await call('/api/recovery', { cookie: phone });
  assert.equal(seen.json.notice?.via, 'code');
  assert.equal((await call('/api/recovery', { cookie: r.cookie })).json.notice, undefined);
  assert.equal((await call('/api/recovery/not-me', { body: {}, cookie: r.cookie })).status, 409, 'the new device cannot "undo" itself');
  await call('/api/recovery/notice-ok', { body: {}, cookie: phone });
  assert.equal((await call('/api/recovery', { cookie: phone })).json.notice, undefined, '"It was me" hides it');
});

test('a few tries per hour from one address: wrong codes then a 429, even with a right code, still after 30 minutes', async () => {
  const ip = freshIp();
  for (let i = 0; i < 6; i++) assert.equal((await call('/api/recovery/code', { body: { code: `BAD${i}` }, ip })).status, 401);
  assert.equal((await call('/api/recovery/code', { body: { code: codes[1] }, ip })).status, 429);
  tick(30 * 60_000);
  assert.equal((await call('/api/recovery/code', { body: { code: codes[1] }, ip })).status, 429, 'an hour, not 15 minutes');
  const ok = await call('/api/recovery/code', { body: { code: codes[1] }, ip: freshIp() });
  assert.equal(ok.status, 200, 'the code was not spent by the refused tries');
  token = ok.json.token;
});

test('"This wasn\'t me" from a device that was signed in before: every other device out, a new token, the codes closed', async () => {
  const ip = freshIp();
  const r = await call('/api/recovery/code', { body: { code: codes[2] }, ip });
  assert.equal(r.status, 200);
  const intruder = r.cookie!;
  const undo = await call('/api/recovery/not-me', { body: {}, cookie: phone });
  assert.equal(undo.status, 200, JSON.stringify(undo.json));
  assert.ok(undo.json.token);
  assert.equal(await signedIn(intruder), false, 'the device that reset is signed out');
  assert.equal(await signedIn(phone), true, 'the one that pressed it stays');
  assert.equal((await loginWithToken(r.json.token)).status, 401, 'the token made from the sign-in page stops working');
  assert.equal((await call('/api/recovery/code', { body: { code: codes[3] }, ip: freshIp() })).status, 401, 'the other codes were closed too');
  assert.equal(undo.json.codesLeft, 0);
  token = undo.json.token;
});

test('way 2, a link by email: confirmed address first; the link works once, 15 minutes, never twice; two-step asks the code too', async () => {
  tick(20 * 60_000);
  // Setting the address needs proof (this sign-in is older than 15 minutes).
  assert.equal((await call('/api/recovery/email', { method: 'PUT', body: { address: 'alex@example.com' }, cookie: phone })).status, 403);
  const set = await call('/api/recovery/email', { method: 'PUT', body: { address: 'alex@example.com', token }, cookie: phone });
  assert.equal(set.status, 200, JSON.stringify(set.json));
  assert.deepEqual(set.json.email, { address: 'alex@example.com', confirmed: false });
  const code = /Your code: ([\w-]+)/.exec(mails.at(-1)!.body)![1];
  assert.equal((await call('/api/recovery/start', { body: {}, ip: freshIp() })).json.email, null, 'not offered before it is confirmed');
  assert.equal((await call('/api/recovery/email/confirm', { body: { code: 'XXXX-XXXX' }, cookie: phone })).status, 400);
  assert.equal((await call('/api/recovery/email/confirm', { body: { code }, cookie: phone })).json.email.confirmed, true);
  const start = await call('/api/recovery/start', { body: {}, ip: freshIp() });
  assert.equal(start.json.email, 'a•••@e•••.com');
  assert.deepEqual(start.json.chat, ['telegram']);

  const linkOf = () => /#recover=([\w-]+)/.exec(mails.at(-1)!.body)![1];
  assert.equal((await call('/api/recovery/email/send', { body: {}, ip: freshIp() })).status, 200);
  assert.equal(mails.at(-1)!.to, 'alex@example.com');
  assert.match(mails.at(-1)!.body, new RegExp(`${base.replace(/[.:/]/g, '\\$&')}/#recover=`), 'the link goes to the address the owner set it up from, after #');
  const old = linkOf();
  tick(16 * 60_000);
  assert.equal((await call('/api/recovery/email/finish', { body: { secret: old }, ip: freshIp() })).status, 401, 'an old link is refused');
  await call('/api/recovery/email/send', { body: {}, ip: freshIp() });
  const secret = linkOf();
  assert.equal((await call('/api/recovery/email/finish', { body: { secret: `${secret}x` }, ip: freshIp() })).status, 401, 'a wrong link is refused');
  const r = await call('/api/recovery/email/finish', { body: { secret }, ip: freshIp() });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(await signedIn(r.cookie), true);
  assert.equal((await loginWithToken(r.json.token)).status, 200);
  token = r.json.token;
  assert.equal((await call('/api/recovery/email/finish', { body: { secret }, ip: freshIp() })).status, 401, 'a used link is refused');
});

let totpSecret = '';
test('with two-step sign-in on, email and chat also need the authenticator code (a wrong one is refused)', async () => {
  const st = await call('/api/two-step/start', { body: { token }, cookie: phone });
  assert.equal(st.status, 200, JSON.stringify(st.json));
  totpSecret = st.json.secret;
  assert.equal((await call('/api/two-step/confirm', { body: { code: hotp(totpSecret, totpCounter(clock.now.getTime())) }, cookie: phone })).status, 200);
  assert.equal(await signedIn(phone), true, 'the device that turned it on stays signed in');
  await call('/api/recovery/email/send', { body: {}, ip: freshIp() });
  const secret = /#recover=([\w-]+)/.exec(mails.at(-1)!.body)![1];
  const ip = freshIp();
  const ask = await call('/api/recovery/email/finish', { body: { secret }, ip });
  assert.equal(ask.status, 401);
  assert.equal(ask.json.twoStep, true);
  assert.equal((await call('/api/recovery/email/finish', { body: { secret, totp: '000000' }, ip })).status, 401);
  tick(30_000);
  const r = await call('/api/recovery/email/finish', { body: { secret, totp: hotp(totpSecret, totpCounter(clock.now.getTime())) }, ip });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  token = r.json.token;
  assert.equal((await call('/api/security', { cookie: r.cookie })).json.twoStep, true, 'two-step stays on');
});

test('way 3, a code in the linked chat: once, 15 minutes; wrong, old and reused codes refused', async () => {
  told.length = 0;
  assert.equal((await call('/api/recovery/chat/send', { body: {}, ip: freshIp() })).status, 200);
  const codeOf = () => /Noetrel: ([\w-]+)\./.exec(told.at(-1)!)![1];
  const old = codeOf();
  tick(16 * 60_000);
  const totp = () => hotp(totpSecret, totpCounter(tick(30_000).getTime()));
  assert.equal((await call('/api/recovery/chat/finish', { body: { code: old, totp: totp() }, ip: freshIp() })).status, 401, 'an old code is refused');
  await call('/api/recovery/chat/send', { body: {}, ip: freshIp() });
  const code = codeOf();
  assert.equal((await call('/api/recovery/chat/finish', { body: { code: 'AAAA-AAAA', totp: totp() }, ip: freshIp() })).status, 401, 'a wrong code is refused');
  const r = await call('/api/recovery/chat/finish', { body: { code: code.toLowerCase(), totp: totp() }, ip: freshIp() });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(await signedIn(r.cookie), true);
  token = r.json.token;
  assert.equal((await call('/api/recovery/chat/finish', { body: { code, totp: totp() }, ip: freshIp() })).status, 401, 'a used code is refused');
});

test('"not me" in the chat signs everything out and ends the new token; an ordinary "not me" later is just a message', async () => {
  const before = auth.devices().length;
  assert.ok(before > 0);
  const reply = await notMeFromChat(app, 'This wasn’t me');
  assert.match(reply ?? '', /every device and app is signed out/);
  assert.equal(auth.devices().length, 0);
  assert.equal(await signedIn(phone), false);
  assert.equal(auth.verifyToken(token), false);
  assert.equal(await notMeFromChat(app, 'not me'), undefined, 'no reset lately: not a command');
});

test('way 4, a passkey: signed in with it, the owner makes a new token in Settings without the old one', async () => {
  // Back in with the chat way first (two-step is on), then add a passkey as the owner would.
  told.length = 0;
  await call('/api/recovery/chat/send', { body: {}, ip: freshIp() });
  const code = /Noetrel: ([\w-]+)\./.exec(told.at(-1)!)![1];
  const back = await call('/api/recovery/chat/finish', { body: { code, totp: hotp(totpSecret, totpCounter(tick(30_000).getTime())) }, ip: freshIp() });
  assert.equal(back.status, 200, JSON.stringify(back.json));
  const site = { rpId: 'localhost', origin: base };
  const key = new SoftKey();
  const o = await call('/api/passkey/register-options', { body: { code: hotp(totpSecret, totpCounter(tick(30_000).getTime())) }, cookie: back.cookie });
  assert.equal(o.status, 200, JSON.stringify(o.json));
  assert.equal((await call('/api/passkey/register', { body: { label: 'Test key', ...key.create({ challenge: o.json.challenge, ...site }) }, cookie: back.cookie })).status, 200);
  // Lost the token again: sign in with the passkey, then a new token confirmed with the passkey.
  const so = await call('/api/passkey/signin-options', { body: {}, ip: freshIp() });
  const pk = await call('/api/passkey/signin', { body: key.get({ challenge: so.json.challenge, ...site }), ip: freshIp() });
  assert.equal(pk.status, 200, JSON.stringify(pk.json));
  assert.equal((await call('/api/owner-token/rotate', { body: {}, cookie: pk.cookie })).status, 400, 'no proof, no token');
  const co = await call('/api/passkey/confirm-options', { body: {}, cookie: pk.cookie });
  const rot = await call('/api/owner-token/rotate', { body: { passkey: key.get({ challenge: co.json.challenge, ...site }) }, cookie: pk.cookie });
  assert.equal(rot.status, 200, JSON.stringify(rot.json));
  assert.equal(auth.verifyToken(rot.json.token), true);
  assert.equal(auth.passkeys().length, 1, 'the passkey that proved it stays');
  assert.equal((await call('/api/owner-token/rotate', { body: { passkey: key.get({ challenge: co.json.challenge, ...site }) }, cookie: rot.cookie })).status, 403, 'a used passkey request is refused');
});

test('cross-site, non-JSON and the demo are refused', async () => {
  assert.equal((await call('/api/recovery/code', { body: { code: 'X' }, headers: { origin: 'https://evil.example' } })).status, 403);
  const r = await fetch(`${base}/api/recovery/code`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"code":"x"}' });
  assert.equal(r.status, 415);
  const d = tempDir();
  const dApp = makeApp(d.dir, clock);
  const dAuth = new OwnerAuth(d.dir, () => clock.now);
  new TokenRecovery(dAuth).makeCodes();
  const demo = createSaraServer({ app: dApp, auth: dAuth, webDir: join(ROOT, 'web'), demo: true } as never);
  await new Promise<void>((res) => demo.listen(0, 'localhost', res));
  try {
    const url = `http://localhost:${(demo.address() as AddressInfo).port}`;
    for (const p of ['start', 'code', 'email/send', 'chat/send']) {
      const res = await fetch(`${url}/api/recovery/${p}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: '{}' });
      assert.notEqual(res.status, 200, p);
    }
  } finally {
    demo.close();
    dApp.store.close();
    d.cleanup();
  }
});

test('a household member: codes reset only their own space (email and chat are the owner’s)', async () => {
  const d = tempDir();
  const mApp = makeApp(d.dir, clock);
  const prefix = 'sara_m.m1.';
  const mAuth = new OwnerAuth(d.dir, () => clock.now, { tokenPrefix: prefix });
  const record = { id: 'm1', name: 'Sam', status: 'active', limits: { models: [], messagesPerDay: 0, costPerDay: 0, voice: true, pictures: true } };
  const ms = createSaraServer({ app: mApp, auth: mAuth, webDir: join(ROOT, 'web'), spaceId: 'm1', member: { record: () => record } } as never);
  await new Promise<void>((res) => ms.listen(0, 'localhost', res));
  try {
    const url = `http://localhost:${(ms.address() as AddressInfo).port}`;
    const post = (p: string, body: unknown) => fetch(`${url}/api/recovery/${p}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify(body) });
    const [code] = new TokenRecovery(mAuth, { prefix }).makeCodes();
    assert.ok(code.startsWith(prefix));
    const ownerHash = JSON.parse(readFileSync(join(dir, 'owner.json'), 'utf8')).tokenHash;
    const r = await post('code', { code });
    assert.equal(r.status, 200);
    const j = (await r.json()) as { token: string };
    assert.ok(j.token.startsWith(prefix), 'a member token');
    assert.equal(mAuth.verifyToken(j.token), true);
    assert.equal(JSON.parse(readFileSync(join(dir, 'owner.json'), 'utf8')).tokenHash, ownerHash, "the owner's token is untouched");
    assert.equal((await post('email/send', {})).status, 404);
    assert.equal((await post('chat/send', {})).status, 404);
  } finally {
    ms.close();
    mApp.store.close();
    d.cleanup();
  }
});
