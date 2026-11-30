// G14: a stand-in Mattermost server, written from Mattermost's public API v4 docs: no Mattermost
// server, no real network. One HTTPS server on a test CA valid for localhost, reached by the real
// plugin through Sara's socket broker and its test-only loopback override (the plugin's `server`
// setting is localhost:<port>). It answers the REST API (users/me, users/:id, channels/:id, posts,
// posts/:id/patch, posts/ephemeral, reactions, files) with the bearer token checked, and the
// WebSocket at /api/v4/websocket (RFC 6455; the authentication challenge, then hello; `posted` and
// `reaction_added` events as the real server sends them, with the post and reaction as JSON strings).
import { createServer as httpsServer } from 'node:https';
import { createHash } from 'node:crypto';
import { makeCert } from '../../x509-test.ts';
import { frame, readFrame } from '../slack/fake.mjs';

export const TOKEN = 'faketokenforsara0000000001';
export const BOT_USER = 'botsara00000000000000000aa';
export const OWNER = 'useralex0000000000000000aa';
export const COLLEAGUE = 'usermia00000000000000000aa';
export const STRANGER = 'userspam0000000000000000aa';
export const DM = 'dmalex000000000000000000aa';
export const DM_STRANGER = 'dmspam000000000000000000aa';
export const CHANNEL = 'chtownsquare000000000000aa';
export const OTHER_CHANNEL = 'choff00000000000000000000a';
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export class FakeMattermost {
  constructor() {
    const now = Date.now();
    this.ca = makeCert({ cn: 'Sara test Mattermost CA', ca: true, notBefore: new Date(now - 86_400_000), notAfter: new Date(now + 7 * 86_400_000) });
    this.leaf = makeCert({ cn: 'localhost', dns: ['localhost'], issuer: this.ca, notBefore: new Date(now - 86_400_000), notAfter: new Date(now + 7 * 86_400_000) });
    this.token = TOKEN;
    this.requests = [];
    this.posts = [];
    this.patches = [];
    this.ephemeral = [];
    this.reactions = [];
    this.unreactions = [];
    this.uploads = [];
    this.downloads = [];
    this.files = new Map();
    this.errors = [];
    this.conns = [];
    this.hellos = 0;
    this.seq = 1000;
    this.users = new Map([[OWNER, 'alex'], [COLLEAGUE, 'mia'], [STRANGER, 'spam'], [BOT_USER, 'sara']]);
    this.channels = new Map([[DM, { id: DM, type: 'D', name: `${BOT_USER}__${OWNER}`, display_name: '' }], [DM_STRANGER, { id: DM_STRANGER, type: 'D', name: `${BOT_USER}__${STRANGER}`, display_name: '' }], [CHANNEL, { id: CHANNEL, type: 'O', name: 'town-square', display_name: 'Town Square' }], [OTHER_CHANNEL, { id: OTHER_CHANNEL, type: 'O', name: 'off-topic', display_name: 'Off-Topic' }]]);
    this.port = 0;
  }

  get caPem() {
    return this.ca.pem;
  }

  async start() {
    this.server = httpsServer({ key: this.leaf.key.export({ type: 'pkcs8', format: 'pem' }), cert: this.leaf.pem }, (req, res) => void this.#serve(req, res));
    this.server.on('upgrade', (req, socket) => this.#upgrade(req, socket));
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
    for (const c of this.conns) c.socket.destroy();
    for (const s of this.sockets) s.destroy();
    await new Promise((r) => this.server.close(() => r()));
  }

  id() {
    return `post${String(++this.seq).padStart(22, '0')}`;
  }

  #error(path) {
    const i = this.errors.findIndex((e) => path.startsWith(e.path));
    if (i < 0) return undefined;
    const e = this.errors[i];
    if (e.once) this.errors.splice(i, 1);
    return e;
  }

  async #serve(req, res) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const url = new URL(req.url, 'https://localhost');
    const path = url.pathname.replace(/^\/api\/v4/, '');
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    this.requests.push({ method: req.method, path, bearer: bearer === this.token, host: req.headers.host });
    if (bearer !== this.token) return send(401, { id: 'api.context.session_expired.app_error', message: 'Invalid or expired session, please login again.', status_code: 401 });
    const e = this.#error(path);
    if (e) return send(e.status, { id: e.id ?? 'fake.error', message: e.message ?? 'no', status_code: e.status }, e.retryAfter !== undefined ? { 'retry-after': String(e.retryAfter) } : {});
    const body = /json/.test(String(req.headers['content-type'] ?? '')) && raw.length ? JSON.parse(raw.toString('utf8')) : {};
    let m;
    if (req.method === 'GET' && path === '/users/me') return send(200, { id: BOT_USER, username: 'sara', is_bot: true });
    if (req.method === 'GET' && (m = /^\/users\/([^/]+)$/.exec(path))) {
      const name = this.users.get(m[1]);
      return name ? send(200, { id: m[1], username: name, nickname: '', first_name: name[0].toUpperCase() + name.slice(1) }) : send(404, { id: 'app.user.missing', message: 'no user' });
    }
    if (req.method === 'GET' && (m = /^\/channels\/([^/]+)$/.exec(path))) {
      const c = this.channels.get(m[1]);
      return c ? send(200, c) : send(404, { id: 'app.channel.get.existing.app_error', message: 'no channel' });
    }
    if (req.method === 'POST' && path === '/posts') {
      if (!this.channels.has(body.channel_id)) return send(403, { id: 'api.context.permissions.app_error', message: 'You do not have the appropriate permissions.' });
      const p = { id: this.id(), channel_id: body.channel_id, message: String(body.message ?? ''), root_id: body.root_id ?? '', file_ids: body.file_ids ?? [], user_id: BOT_USER, create_at: Date.now() };
      this.posts.push(p);
      return send(201, p);
    }
    if (req.method === 'PUT' && (m = /^\/posts\/([^/]+)\/patch$/.exec(path))) {
      this.patches.push({ id: m[1], message: String(body.message ?? '') });
      return send(200, { id: m[1], message: body.message });
    }
    if (req.method === 'POST' && path === '/posts/ephemeral') {
      this.ephemeral.push({ user: body.user_id, channel: body.post?.channel_id, message: String(body.post?.message ?? '') });
      return send(201, { id: this.id() });
    }
    if (req.method === 'POST' && path === '/reactions') {
      this.reactions.push({ user: body.user_id, post: body.post_id, emoji: body.emoji_name });
      return send(201, { user_id: body.user_id, post_id: body.post_id, emoji_name: body.emoji_name });
    }
    if (req.method === 'DELETE' && (m = /^\/users\/([^/]+)\/posts\/([^/]+)\/reactions\/([^/]+)$/.exec(path))) {
      this.unreactions.push({ user: m[1], post: m[2], emoji: decodeURIComponent(m[3]) });
      return send(200, { status: 'OK' });
    }
    if (req.method === 'POST' && path === '/files') {
      const id = `file${String(++this.seq).padStart(22, '0')}`;
      this.uploads.push({ id, channel: url.searchParams.get('channel_id'), name: url.searchParams.get('filename'), type: req.headers['content-type'], bytes: raw });
      return send(201, { file_infos: [{ id, name: url.searchParams.get('filename'), size: raw.length }] });
    }
    if (req.method === 'GET' && (m = /^\/files\/([^/]+)$/.exec(path))) {
      this.downloads.push({ id: m[1] });
      const f = this.files.get(m[1]);
      if (!f) return send(404, { id: 'app.file.missing', message: 'gone' });
      res.writeHead(200, { 'content-type': f.mime, 'content-length': f.bytes.length });
      return res.end(f.bytes);
    }
    return send(404, { id: 'api.no_route', message: `no ${req.method} ${path}` });
  }

  /** A file he shares: its metadata as a post carries it. */
  addFile(name, mime, bytes) {
    const id = `file${String(++this.seq).padStart(22, '0')}`;
    this.files.set(id, { name, mime, bytes });
    return { id, name, mime_type: mime, size: bytes.length };
  }

  sentTo(channel) {
    return this.posts.filter((p) => p.channel_id === channel);
  }

  // ------------------------------------------------------------------ the WebSocket

  #upgrade(req, socket) {
    const url = new URL(req.url, 'https://localhost');
    const key = req.headers['sec-websocket-key'];
    if (url.pathname !== '/api/v4/websocket' || !key || req.headers.upgrade?.toLowerCase() !== 'websocket') {
      socket.end('HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    const accept = createHash('sha1').update(`${key}${GUID}`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const conn = { socket, buf: Buffer.alloc(0), open: true, authed: false, texts: [] };
    this.conns.push(conn);
    socket.on('data', (b) => {
      conn.buf = Buffer.concat([conn.buf, b]);
      for (;;) {
        const f = readFrame(conn.buf);
        if (!f) break;
        conn.buf = conn.buf.subarray(f.size);
        if (!f.masked) conn.unmasked = true;
        if (f.op === 1) {
          const text = f.payload.toString('utf8');
          conn.texts.push(text);
          let msg = {};
          try {
            msg = JSON.parse(text);
          } catch {
            /* not JSON */
          }
          if (msg.action === 'authentication_challenge') {
            if (msg.data?.token !== this.token) {
              this.#push(conn, { status: 'FAIL', seq_reply: msg.seq, error: { id: 'api.web_socket_router.bad_auth', message: 'bad token' } });
              continue;
            }
            conn.authed = true;
            this.#push(conn, { status: 'OK', seq_reply: msg.seq });
            this.hellos++;
            this.#push(conn, { event: 'hello', data: { server_version: '10.0.0.fake' }, broadcast: { user_id: BOT_USER }, seq: 0 });
          }
        } else if (f.op === 9) socket.write(frame(10, f.payload));
        else if (f.op === 8) {
          conn.open = false;
          socket.end(frame(8, Buffer.alloc(0)));
        }
      }
    });
    socket.on('close', () => (conn.open = false));
    socket.on('error', () => undefined);
  }

  #push(conn, obj) {
    if (conn?.open) conn.socket.write(frame(1, Buffer.from(JSON.stringify(obj))));
  }

  get live() {
    return this.conns.filter((c) => c.open && c.authed).at(-1);
  }

  /** A post by someone (a DM to her by default). `o`: user, channel, root, files, mention. */
  say(message, o = {}) {
    const channel = o.channel ?? DM;
    const c = this.channels.get(channel);
    const user = o.user ?? OWNER;
    const post = { id: this.id(), create_at: Date.now(), user_id: user, channel_id: channel, root_id: o.root ?? '', message, type: '', props: {}, file_ids: (o.files ?? []).map((f) => f.id), metadata: o.files ? { files: o.files } : {} };
    const data = { channel_type: c?.type ?? 'O', channel_display_name: c?.display_name ?? '', channel_name: c?.name ?? '', sender_name: `@${this.users.get(user) ?? 'someone'}`, post: JSON.stringify(post), ...(o.mention ? { mentions: JSON.stringify([BOT_USER]) } : {}) };
    this.#push(this.live, { event: 'posted', data, broadcast: { channel_id: channel }, seq: ++this.seq });
    return post.id;
  }

  /** A mention of her in a channel: "@sara <text>". */
  mention(message, o = {}) {
    return this.say(`@sara ${message}`, { channel: CHANNEL, ...o, mention: true });
  }

  /** Someone's reaction on a post. */
  react(post, emoji, o = {}) {
    this.#push(this.live, { event: 'reaction_added', data: { reaction: JSON.stringify({ user_id: o.user ?? OWNER, post_id: post, emoji_name: emoji, create_at: Date.now() }) }, broadcast: { channel_id: o.channel ?? DM }, seq: ++this.seq });
  }

  /** The connection drops with no close frame (a network blip). */
  drop() {
    for (const c of this.conns) {
      c.open = false;
      c.socket.destroy();
    }
  }
}

