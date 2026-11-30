// The Mattermost REST API v4 calls the plugin makes (G14), over HTTP/1.1 on sockets Sara holds for it
// (http1.mjs, the broker). Two endpoints in the manifest, the Matrix pattern: `mm` (a server on the
// internet, TLS always, port 443) and `mm-local` (a server at home or on his tailnet, with *Her
// Mattermost server runs on my network*; TLS on 443, plain otherwise, as Mattermost's own 8065). The
// host is always the owner's `server` setting. Her bot token goes as a bearer and never into an error.
import { Http1 } from './http1.mjs';
import { retryAfterMs } from './pace.mjs';

export class MmError extends Error {
  constructor(status, body = {}, headers = {}, what = '') {
    super(String(body?.message ?? `HTTP ${status}`).replace(/Bearer\s+\S+/gi, 'Bearer [token]').slice(0, 300));
    this.status = status;
    this.id = String(body?.id ?? '');
    this.what = what;
    this.retryMs = status === 429 ? retryAfterMs(headers, body) : undefined;
  }
}

/** `chat.example.com`, `https://chat.example.com/`, `192.168.1.20:8065` → `host[:port]` (no path). */
export const hostOf = (v) => String(v ?? '').trim().replace(/^(https?|wss?):\/\//i, '').replace(/\/.*$/, '').toLowerCase();

export class Api {
  constructor(sara) {
    this.sara = sara;
    this.conn = undefined;
  }

  get local() {
    return this.sara.settings.onOtherMachine === true;
  }
  get host() {
    return hostOf(this.sara.settings.server);
  }
  get token() {
    return String(this.sara.secrets.token ?? '').trim();
  }
  get endpoint() {
    return this.local ? 'mm-local' : 'mm';
  }
  /** The port and TLS of her server: 443 with TLS on the internet; at home the typed port, plain unless 443. */
  get where() {
    const port = Number(/:(\d+)$/.exec(this.host)?.[1] ?? 443);
    return this.local ? { port, tls: port === 443 } : { port: 443 };
  }

  #conn() {
    return (this.conn ??= new Http1(this.sara, this.endpoint, this.host.replace(/:\d+$/, ''), { ...this.where, ua: 'Sara-Mattermost/1.0' }));
  }

  /** One call: JSON in and out (or raw bytes), the bearer token always. */
  async call(method, path, body, o = {}) {
    if (!this.host || !this.token) throw new MmError(0, { id: 'sara.not_set', message: 'no server or token yet' });
    const headers = { Authorization: `Bearer ${this.token}`, 'X-Requested-With': 'XMLHttpRequest' };
    let payload;
    if (o.raw) {
      payload = o.raw;
      headers['Content-Type'] = o.type || 'application/octet-stream';
    } else if (body !== undefined) {
      payload = JSON.stringify(body);
      headers['Content-Type'] = 'application/json';
    }
    const r = await this.#conn().request(method, `/api/v4${path}`, headers, payload);
    if (o.bytes && r.status < 400) return { bytes: r.body, type: String(r.headers['content-type'] ?? 'application/octet-stream').split(';')[0] };
    let data = {};
    try {
      data = r.body.length ? JSON.parse(r.body.toString('utf8')) : {};
    } catch {
      data = {};
    }
    if (r.status >= 400) throw new MmError(r.status, data, r.headers, path.split('?')[0]);
    return data;
  }

  me() {
    return this.call('GET', '/users/me');
  }
  user(id) {
    return this.call('GET', `/users/${encodeURIComponent(id)}`);
  }
  channel(id) {
    return this.call('GET', `/channels/${encodeURIComponent(id)}`);
  }
  post(channel, message, o = {}) {
    return this.call('POST', '/posts', { channel_id: channel, message, ...(o.root ? { root_id: o.root } : {}), ...(o.files?.length ? { file_ids: o.files } : {}) });
  }
  patch(id, message) {
    return this.call('PUT', `/posts/${encodeURIComponent(id)}/patch`, { message });
  }
  /** A line only one person sees (refusals, "no longer waiting"); quietly nothing where the server won't. */
  ephemeral(user, channel, message) {
    return this.call('POST', '/posts/ephemeral', { user_id: user, post: { channel_id: channel, message } });
  }
  react(user, post, emoji) {
    return this.call('POST', '/reactions', { user_id: user, post_id: post, emoji_name: emoji });
  }
  unreact(user, post, emoji) {
    return this.call('DELETE', `/users/${encodeURIComponent(user)}/posts/${encodeURIComponent(post)}/reactions/${encodeURIComponent(emoji)}`);
  }
  download(id) {
    return this.call('GET', `/files/${encodeURIComponent(id)}`, undefined, { bytes: true });
  }
  /** Her file: the raw-body upload (channel and file name in the query), → the new file's id. */
  async upload(channel, file) {
    const q = `channel_id=${encodeURIComponent(channel)}&filename=${encodeURIComponent(String(file.name ?? 'file').slice(0, 120))}`;
    const r = await this.call('POST', `/files?${q}`, undefined, { raw: file.data, type: file.mime || 'application/octet-stream' });
    const id = String(r.file_infos?.[0]?.id ?? '');
    if (!id) throw new MmError(500, { id: 'sara.upload', message: 'the upload gave no file id' });
    return id;
  }

  async close() {
    await this.conn?.close();
    this.conn = undefined;
  }
}
