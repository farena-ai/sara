// G14: a stand-in Google for the Google Chat plugin, written from Google's public docs: no Google
// account, no real network. Two parts:
//   ChatSigner   signs Chat-event tokens as chat@system.gserviceaccount.com (RS256, audience = the
//                project number) and serves its key list (JWKS) on loopback for Sara's check.
//   FakeGoogle   HTTPS on a test CA valid for oauth2.googleapis.com and chat.googleapis.com, reached by
//                the real plugin through Sara's socket broker and its test-only loopback override: the
//                token endpoint (the service account's signed assertion checked against its public
//                key) and the Chat API (messages create / patch, bearer checked). `dm()`, `mention()`
//                and `click()` sign an event and POST it to Sara's hook (resolving to Sara's answer).
import { createServer as httpServer } from 'node:http';
import { createServer as httpsServer } from 'node:https';
import { createSign, createVerify, generateKeyPairSync, randomBytes } from 'node:crypto';
import { makeCert } from '../../x509-test.ts';

export const PROJECT = '123456789012';
export const OWNER = 'users/1001';
export const COLLEAGUE = 'users/1002';
export const STRANGER = 'users/1003';
export const DM = 'spaces/DMALEX';
export const DM_STRANGER = 'spaces/DMSPAM';
export const SPACE = 'spaces/TEAMROOM';
export const OTHER_SPACE = 'spaces/OFFTOPIC';
const NAMES = { [OWNER]: 'Alex', [COLLEAGUE]: 'Mia', [STRANGER]: 'Spam' };
const b64u = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');

/** Her service account and its key file, as Google's console downloads it. */
export function serviceAccount() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const email = 'sara-chat@sara-test-project.iam.gserviceaccount.com';
  const file = JSON.stringify({ type: 'service_account', project_id: 'sara-test-project', private_key_id: randomBytes(20).toString('hex'), private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), client_email: email, client_id: '1000000000000000000001', token_uri: 'https://evil.example/token' });
  return { file, email, publicKey };
}

export class ChatSigner {
  constructor() {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    this.priv = privateKey;
    this.kid = `k${randomBytes(4).toString('hex')}`;
    this.keys = [{ ...publicKey.export({ format: 'jwk' }), kid: this.kid, use: 'sig', alg: 'RS256' }];
    this.otherPriv = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    this.fetches = 0;
  }

  token(claims = {}, o = {}) {
    const now = Math.floor(Date.now() / 1000);
    const data = `${b64u({ alg: o.alg ?? 'RS256', typ: 'JWT', kid: o.kid ?? this.kid })}.${b64u({ iss: 'chat@system.gserviceaccount.com', aud: PROJECT, iat: now - 5, exp: now + 3600, ...claims })}`;
    return `${data}.${createSign('RSA-SHA256').update(data).sign(o.forge ? this.otherPriv : this.priv).toString('base64url')}`;
  }

  async start() {
    this.server = httpServer((req, res) => {
      if (req.url?.startsWith('/service_accounts/v1/jwk/')) {
        this.fetches++;
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'max-age=3600' });
        return res.end(JSON.stringify({ keys: this.keys }));
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise((r) => this.server.listen(0, '127.0.0.1', r));
    this.jwksUrl = `http://127.0.0.1:${this.server.address().port}/service_accounts/v1/jwk/chat@system.gserviceaccount.com`;
    return this;
  }

  async stop() {
    this.server?.closeAllConnections?.();
    await new Promise((r) => (this.server ? this.server.close(() => r()) : r()));
  }
}

export class FakeGoogle {
  constructor(signer, account) {
    const now = Date.now();
    this.signer = signer;
    this.account = account;
    this.ca = makeCert({ cn: 'Sara test Google CA', ca: true, notBefore: new Date(now - 86_400_000), notAfter: new Date(now + 7 * 86_400_000) });
    this.leaf = makeCert({ cn: 'googleapis.com', dns: ['oauth2.googleapis.com', 'chat.googleapis.com', 'localhost'], issuer: this.ca, notBefore: new Date(now - 86_400_000), notAfter: new Date(now + 7 * 86_400_000) });
    this.tokens = new Set();
    this.assertions = [];
    this.requests = [];
    this.created = [];
    this.patches = [];
    this.errors = [];
    this.seq = 100;
    this.hookUrl = '';
    this.port = 0;
  }

  get caPem() {
    return this.ca.pem;
  }

  async start() {
    this.server = httpsServer({ key: this.leaf.key.export({ type: 'pkcs8', format: 'pem' }), cert: this.leaf.pem }, (req, res) => void this.#serve(req, res));
    this.sockets = new Set();
    this.server.on('secureConnection', (s) => {
      this.sockets.add(s);
      s.on('close', () => this.sockets.delete(s));
    });
    await new Promise((r) => this.server.listen(0, '127.0.0.1', r));
    this.port = this.server.address().port;
    return this;
  }

  async stop() {
    for (const s of this.sockets) s.destroy();
    await new Promise((r) => this.server.close(() => r()));
  }

  #error(path) {
    const i = this.errors.findIndex((e) => path.startsWith(e.path));
    if (i < 0) return undefined;
    const e = this.errors[i];
    if (e.once) this.errors.splice(i, 1);
    return e;
  }

  /** The assertion is the service account's: signed by its key, for the token endpoint, scope chat.bot. */
  #grant(form) {
    const p = new URLSearchParams(form);
    if (p.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:jwt-bearer') return undefined;
    const [h, b, s] = String(p.get('assertion') ?? '').split('.');
    if (!s) return undefined;
    const ok = createVerify('RSA-SHA256').update(`${h}.${b}`).verify(this.account.publicKey, Buffer.from(s, 'base64url'));
    const claims = JSON.parse(Buffer.from(b, 'base64url').toString('utf8'));
    this.assertions.push({ ok, claims });
    if (!ok || claims.iss !== this.account.email || claims.aud !== 'https://oauth2.googleapis.com/token' || claims.scope !== 'https://www.googleapis.com/auth/chat.bot') return undefined;
    const tok = `ya29.fake${randomBytes(8).toString('hex')}`;
    this.tokens.add(tok);
    return tok;
  }

  async #serve(req, res) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    const host = String(req.headers.host ?? '').replace(/:\d+$/, '');
    const url = new URL(req.url, `https://${host}`);
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    this.requests.push({ host, method: req.method, path: url.pathname, bearer: /^Bearer /.test(req.headers.authorization ?? '') });
    if (host === 'oauth2.googleapis.com' && url.pathname === '/token' && req.method === 'POST') {
      const e = this.#error('/token');
      if (e) return send(e.status, { error: e.error ?? 'invalid_grant', error_description: 'Invalid JWT Signature.' });
      const tok = this.#grant(raw);
      return tok ? send(200, { access_token: tok, expires_in: 3599, token_type: 'Bearer' }) : send(400, { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' });
    }
    if (host !== 'chat.googleapis.com') return send(404, { error: { code: 404, message: `no host ${host}`, status: 'NOT_FOUND' } });
    const tok = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    if (!this.tokens.has(tok)) return send(401, { error: { code: 401, message: 'Request had invalid authentication credentials.', status: 'UNAUTHENTICATED' } });
    const e = this.#error(url.pathname);
    if (e) return send(e.status, { error: { code: e.status, message: e.message ?? 'no', status: e.reason ?? 'PERMISSION_DENIED' } });
    const body = raw ? JSON.parse(raw) : {};
    let m;
    if (req.method === 'POST' && (m = /^\/v1\/(spaces\/[^/]+)\/messages$/.exec(url.pathname))) {
      const name = `${m[1]}/messages/m${++this.seq}`;
      const thread = body.thread?.name ?? `${m[1]}/threads/t${this.seq}`;
      const msg = { name, space: m[1], text: String(body.text ?? ''), cardsV2: body.cardsV2 ?? [], thread, privateMessageViewer: body.privateMessageViewer?.name, replyOption: url.searchParams.get('messageReplyOption') };
      this.created.push(msg);
      return send(200, { name, text: msg.text, thread: { name: thread } });
    }
    if (req.method === 'PATCH' && (m = /^\/v1\/(spaces\/[^/]+\/messages\/[^/]+)$/.exec(url.pathname))) {
      this.patches.push({ name: m[1], mask: url.searchParams.get('updateMask'), text: String(body.text ?? ''), cardsV2: body.cardsV2 ?? [] });
      return send(200, { name: m[1], text: body.text });
    }
    return send(404, { error: { code: 404, message: `no ${req.method} ${url.pathname}`, status: 'NOT_FOUND' } });
  }

  sentTo(space) {
    return this.created.filter((x) => x.space === space && !x.privateMessageViewer);
  }

  // ------------------------------------------------------------------ Google Chat calling Sara

  /** POSTs one event to Sara's hook with a signed token (or the one in `o.auth`); → { status, body }. */
  async call(event, o = {}) {
    const res = await fetch(this.hookUrl, { method: 'POST', headers: { 'content-type': 'application/json', authorization: o.auth ?? `Bearer ${this.signer.token(o.claims ?? {}, o.sign ?? {})}` }, body: JSON.stringify(event) });
    return { status: res.status, body: await res.text() };
  }

  #user(name) {
    return { name, displayName: NAMES[name] ?? 'Someone', type: 'HUMAN' };
  }

  #space(name) {
    return name === SPACE || name === OTHER_SPACE ? { name, type: 'ROOM', spaceType: 'SPACE', displayName: name === SPACE ? 'Team room' : 'Off-topic' } : { name, type: 'DM', spaceType: 'DIRECT_MESSAGE', singleUserBotDm: true };
  }

  /** A message to her in a DM. `o`: user, space, thread (a reply in that thread). */
  dm(text, o = {}) {
    const space = o.space ?? DM;
    const user = this.#user(o.user ?? OWNER);
    const name = `${space}/messages/in${++this.seq}`;
    const message = { name, sender: user, createTime: new Date().toISOString(), text, argumentText: text, thread: { name: o.thread ?? `${space}/threads/in${this.seq}` }, ...(o.thread ? { threadReply: true } : {}), space: this.#space(space), ...(o.attachment ? { attachment: o.attachment } : {}) };
    return { name, sent: this.call({ type: 'MESSAGE', eventTime: new Date().toISOString(), space: this.#space(space), user, message }, o) };
  }

  /** An @-mention of her in a space (Google sends only these from spaces). */
  mention(text, o = {}) {
    const space = o.space ?? SPACE;
    const user = this.#user(o.user ?? OWNER);
    const name = `${space}/messages/in${++this.seq}`;
    const thread = `${space}/threads/in${this.seq}`;
    const message = { name, sender: user, createTime: new Date().toISOString(), text: `@Sara ${text}`, argumentText: ` ${text}`, annotations: [{ type: 'USER_MENTION' }], thread: { name: thread }, space: this.#space(space) };
    return { name, thread, sent: this.call({ type: 'MESSAGE', eventTime: new Date().toISOString(), space: this.#space(space), user, message }, o) };
  }

  /** A button on one of her cards. */
  click(fn, message, o = {}) {
    const space = o.space ?? DM;
    return this.call({ type: 'CARD_CLICKED', eventTime: new Date().toISOString(), space: this.#space(space), user: this.#user(o.user ?? OWNER), message: { name: message, space: this.#space(space) }, action: { actionMethodName: fn, parameters: [] }, common: { invokedFunction: fn } }, o);
  }
}
