// The Google calls the plugin makes (G14), over HTTP/1.1 on sockets Sara holds for it (http1.mjs, the
// broker). Two endpoints in the manifest, both `domain:` (port 443, TLS always):
//   token  oauth2.googleapis.com   her app's access token: a JWT signed with her service account's key
//   chat   chat.googleapis.com     send and edit her messages (bearer, scope chat.bot)
// Sara allows nothing outside those hosts (a key file's own token_uri is never followed). The token is
// cached until 5 minutes before it expires and fetched again once on a 401. The key's private part
// never leaves this process and never appears in an error.
import { createPrivateKey, sign } from 'node:crypto';
import { Http1 } from './http1.mjs';
import { retryAfterMs } from './pace.mjs';

export const TOKEN_HOST = 'oauth2.googleapis.com';
export const CHAT_HOST = 'chat.googleapis.com';
export const SCOPE = 'https://www.googleapis.com/auth/chat.bot';

export class GcError extends Error {
  constructor(what, status = 0, body = {}, headers = {}) {
    const e = body?.error;
    const desc = typeof e === 'object' && e ? String(e.message ?? '') : String(body?.error_description ?? e ?? '');
    super(`${what}: ${status ? `HTTP ${status}` : ''}${desc ? ` ${desc.replace(/-----BEGIN[^]*?-----END[^-]*-----/g, '[key]').slice(0, 160)}` : ''}`.trim().slice(0, 300));
    this.status = status;
    this.reason = typeof e === 'object' && e ? String(e.status ?? '') : String(e ?? '');
    this.retryMs = status === 429 ? retryAfterMs(headers, {}) : undefined;
  }
}

const b64u = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const json = (buf) => {
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    return {};
  }
};

/** The pasted key file → { email, key, kid }, or undefined when it isn't a service account key. */
export function keyOf(raw) {
  let k;
  try {
    k = JSON.parse(String(raw ?? ''));
  } catch {
    return undefined;
  }
  if (!k || k.type !== 'service_account' || typeof k.client_email !== 'string' || typeof k.private_key !== 'string') return undefined;
  try {
    return { email: k.client_email, key: createPrivateKey(k.private_key), kid: typeof k.private_key_id === 'string' ? k.private_key_id : undefined };
  } catch {
    return undefined;
  }
}

/** The signed assertion for the token endpoint (RFC 7523), valid for one hour. */
export function assertion(k, nowS = Math.floor(Date.now() / 1000)) {
  const head = b64u({ alg: 'RS256', typ: 'JWT', ...(k.kid ? { kid: k.kid } : {}) });
  const body = b64u({ iss: k.email, scope: SCOPE, aud: `https://${TOKEN_HOST}/token`, iat: nowS, exp: nowS + 3600 });
  return `${head}.${body}.${sign('sha256', Buffer.from(`${head}.${body}`), k.key).toString('base64url')}`;
}

export class Api {
  constructor(sara) {
    this.sara = sara;
    this.conns = new Map();
    this.token = '';
    this.until = 0;
  }

  get key() {
    return keyOf(this.sara.secrets.serviceAccount);
  }
  get ready() {
    return Boolean(this.key);
  }

  #conn(endpoint, host) {
    let c = this.conns.get(endpoint);
    if (!c) this.conns.set(endpoint, (c = new Http1(this.sara, `${endpoint}@${host}`, host, { ua: 'Sara-GoogleChat/1.0' })));
    return c;
  }

  /** Her access token (cached; `fresh` asks again). */
  async auth(fresh = false) {
    if (!fresh && this.token && Date.now() < this.until) return this.token;
    const k = this.key;
    if (!k) throw new GcError('token', 0, { error: 'not_set' });
    const form = `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${assertion(k)}`;
    const r = await this.#conn('token', TOKEN_HOST).request('POST', '/token', { 'content-type': 'application/x-www-form-urlencoded' }, form);
    const body = json(r.body);
    if (r.status !== 200 || typeof body.access_token !== 'string') throw new GcError('token', r.status, body, r.headers);
    this.token = body.access_token;
    this.until = Date.now() + Math.max(60, Number(body.expires_in ?? 3600) - 300) * 1000;
    return this.token;
  }

  /** One Chat API call (JSON both ways); a 401 fetches a new token once. */
  async call(method, path, body) {
    for (let i = 0; i < 2; i++) {
      const tok = await this.auth(i > 0);
      const r = await this.#conn('chat', CHAT_HOST).request(method, `/v1/${path}`, { authorization: `Bearer ${tok}`, ...(body !== undefined ? { 'content-type': 'application/json; charset=utf-8' } : {}) }, body !== undefined ? JSON.stringify(body) : undefined);
      if (r.status === 401 && i === 0) continue;
      const data = json(r.body);
      if (r.status >= 400) throw new GcError(path.split('/')[0] || 'chat', r.status, data, r.headers);
      return data;
    }
    throw new GcError('chat', 401, { error: { status: 'UNAUTHENTICATED' } });
  }

  /** A message in a space (in a thread when given); `viewer` makes it a private line for one person. */
  create(space, msg, o = {}) {
    const q = o.thread ? '?messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD' : '';
    return this.call('POST', `${space}/messages${q}`, { ...msg, ...(o.thread ? { thread: { name: o.thread } } : {}), ...(o.viewer ? { privateMessageViewer: { name: o.viewer } } : {}) });
  }

  /** Her own message, its text and cards replaced. */
  update(name, msg) {
    return this.call('PATCH', `${name}?updateMask=text,cardsV2`, { text: msg.text ?? '', cardsV2: msg.cardsV2 ?? [] });
  }

  async close() {
    for (const c of this.conns.values()) await c.close();
    this.conns.clear();
  }
}
