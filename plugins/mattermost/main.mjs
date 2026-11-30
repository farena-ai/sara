// The Mattermost plugin (comes with Sara; G14, docs/CHATS.md "Mattermost"). Her own bot account on a
// Mattermost server talks with him in its direct messages and, when mentioned, in the channels he
// switched on. Sara's socket broker holds an outbound WebSocket to the server (/api/v4/websocket,
// her token in the authentication challenge), so nothing on the internet has to reach Sara; messages
// go out with the REST API. Sara decides who the owner is (linking with a code), what anyone may do
// and every turn. Her requests for his OK come as one post with 👍 and 👎 already on it: his
// reaction answers it (Sara checks it is him, not the plugin). A ⏹ reaction on her progress post
// stops her.
import { plugin } from './sara-plugin.mjs';
import { Api, MmError } from './api.mjs';
import { WebSocketClient } from './ws.mjs';
import { codeOf, diagnose } from './diagnose.mjs';
import { pacing } from './pace.mjs';
const { Pacer, CapError } = pacing('mattermost');

const BRIDGE = 'mattermost';
const TEXT_MAX = 16_000;
const OWNER_FILE_MAX = 20 * 1024 * 1024;
const SEEN_MAX = 2_000;
const PING_MS = 30_000;
const WATCHDOG_MS = 90_000;
const BACKOFF_MAX_MS = 60_000;
const ALLOW = new Set(['+1', 'thumbsup', 'white_check_mark', 'heavy_check_mark']);
const DENY = new Set(['-1', 'thumbsdown', 'x', 'no_entry_sign']);
const STOP = new Set(['black_square_for_stop', 'stop_button', 'octagonal_sign', 'stop_sign']);
const EMOJI = { '👀': 'eyes', '✅': 'white_check_mark', '👍': '+1', '❤️': 'heart', '🙂': 'slightly_smiling_face' };

let sara;
let api;
let ws;
let running = false;
let helloSeen = false;
let connectedSince = 0;
let tokenWrong = false;
let seq = 1;
const me = { id: '', username: '' };
const pacer = new Pacer();
const seen = new Set();
const users = new Map();
const chans = new Map();
const threadOf = new Map();
const refs = new Map();
const posting = new Map();
const asks = new Map();
const outFiles = new Map();
let capNoticeDay = '';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms).unref?.());
const remember = (map, k, v, max = 500) => {
  map.set(k, v);
  if (map.size > max) map.delete(map.keys().next().value);
};
const json = (v) => {
  if (typeof v !== 'string') return v ?? undefined;
  try {
    return JSON.parse(v);
  } catch {
    return undefined;
  }
};
const isoOf = (ms) => (Number.isFinite(Number(ms)) && Number(ms) > 0 ? new Date(Math.min(Number(ms), Date.now())).toISOString() : undefined);

// ------------------------------------------------------------------ connecting

async function start() {
  if (!api.host || !api.token) return sara.status('error', diagnose('NOT_SET').title);
  try {
    await whoami();
  } catch (err) {
    return fail(err);
  }
  running = true;
  sara.status('connecting', api.host);
  void loop();
}

async function whoami() {
  const u = await api.me();
  Object.assign(me, { id: String(u.id ?? ''), username: String(u.username ?? '') });
  return u;
}

function fail(err) {
  const code = codeOf(err);
  if (code === 'TOKEN_WRONG') return wrong();
  if (code === 'PRIVATE_LOCAL') return sara.status('paused', diagnose('PRIVATE_LOCAL').title);
  sara.status('error', diagnose(code, err?.message).title);
}

/** Her token stopped working: the loop stops and he is told once (never a reconnect loop). */
function wrong() {
  running = false;
  tokenWrong = true;
  sara.status('error', diagnose('TOKEN_WRONG').title);
  void ws?.close();
  void (async () => {
    const tail = api.token.slice(-6);
    if ((await sara.kv.get('tokenWrongTold').catch(() => null)) === tail) return;
    await sara.kv.set('tokenWrongTold', tail).catch(() => {});
    await sara.notify('Mattermost: the server did not accept her token. Paste a new one in her Mattermost settings.').catch(() => {});
  })();
}

async function loop() {
  let attempt = 0;
  while (running) {
    try {
      await session();
      attempt = helloSeen ? 0 : attempt + 1;
    } catch (err) {
      if (!running) return;
      const code = codeOf(err);
      if (code === 'TOKEN_WRONG') return wrong();
      if (code === 'PRIVATE_LOCAL') sara.status('paused', diagnose('PRIVATE_LOCAL').title);
      else sara.status('error', diagnose(code, err?.message).title);
      attempt++;
    }
    if (!running) return;
    const wait = Math.round(Math.min(BACKOFF_MAX_MS, 1000 * 2 ** Math.max(0, attempt - 1)) * (0.8 + Math.random() * 0.4));
    await sleep(wait);
  }
}

/** One WebSocket: resolves when it closes (a drop, a restart of the server, a silent link). */
async function session() {
  helloSeen = false;
  const c = new WebSocketClient(sara, api.endpoint);
  ws = c;
  const closed = new Promise((resolve) => c.onClose(resolve));
  c.onMessage((t) => void onFrame(c, t).catch((err) => sara.log(`an event failed: ${err?.message ?? err}`, 'warn')));
  const { port, tls } = api.where;
  await c.connect(`${tls === false ? 'ws' : 'wss'}://${api.host}/api/v4/websocket`, { port, ...(typeof tls === 'boolean' ? { tls } : {}) });
  await c.send(JSON.stringify({ seq: seq++, action: 'authentication_challenge', data: { token: api.token } }));
  const timer = setInterval(() => {
    if (Date.now() - c.lastFrameAt > WATCHDOG_MS) void c.close(1001);
    else void c.ping();
  }, PING_MS);
  timer.unref?.();
  const why = await closed;
  clearInterval(timer);
  if (running && helloSeen) {
    sara.status('connecting', api.host);
    sara.log(`the WebSocket closed (${why}); connecting again`);
  }
}

async function onFrame(c, raw) {
  const m = json(raw);
  if (!m || typeof m !== 'object') return;
  if (m.seq_reply !== undefined && m.status === 'FAIL') {
    // The challenge was refused: the token is checked once more before giving up.
    try {
      await whoami();
    } catch (err) {
      if (codeOf(err) === 'TOKEN_WRONG') return wrong();
    }
    return void c.close(1000);
  }
  if (m.event === 'hello') {
    helloSeen = true;
    connectedSince = Date.now();
    tokenWrong = false;
    sara.status('ok', api.host);
    return;
  }
  if (m.event === 'posted') return onPosted(m.data ?? {}, m.broadcast ?? {});
  if (m.event === 'reaction_added') return onReaction(json(m.data?.reaction) ?? {});
}

// ------------------------------------------------------------------ who and where

async function userName(id) {
  if (users.has(id)) return users.get(id);
  let name = id;
  try {
    const u = await api.user(id);
    name = String(u.nickname || [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || id).slice(0, 60);
  } catch {
    /* the id is enough */
  }
  remember(users, id, name);
  return name;
}

/** A channel's type (D direct, G group message, O public, P private) and name, asked once. */
async function chanOf(id, known = {}) {
  const have = chans.get(id);
  if (have?.type && (have.name || have.type === 'D')) return have;
  let c = { type: String(known.type ?? ''), name: String(known.name ?? '') };
  if (!c.type) {
    try {
      const r = await api.channel(id);
      c = { type: String(r.type ?? ''), name: String(r.display_name || r.name || '') };
    } catch {
      /* unknown: treated as a channel */
    }
  }
  remember(chans, id, c);
  return c;
}

async function baseOf(channel, user, post) {
  const c = await chanOf(channel);
  const dm = c.type === 'D';
  return {
    bridge: BRIDGE,
    chatId: channel,
    fromId: String(user).toLowerCase(),
    from: await userName(user),
    ...(post?.id ? { messageId: String(post.id), at: isoOf(post.create_at) } : {}),
    chat: dm ? { kind: 'dm' } : { kind: 'group', title: c.name ? `~${c.name}` : channel, ownerIn: false },
  };
}

/** Her @name taken out of his words (in a channel it is how he calls her). */
const clean = (text) => String(text ?? '').replace(me.username ? new RegExp(`(^|\\s)@${me.username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b[\\s,:]*`, 'gi') : /$^/, '$1').trim();

// ------------------------------------------------------------------ messages in

async function onPosted(data, broadcast) {
  const post = json(data.post);
  if (!post || typeof post !== 'object') return;
  if (!post.user_id || post.user_id === me.id || (post.type && post.type !== '') || post.props?.from_bot === 'true' || post.props?.from_webhook === 'true') return;
  if (seen.has(post.id)) return;
  seen.add(post.id);
  if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value);
  const channel = String(post.channel_id ?? broadcast.channel_id ?? '');
  const type = String(data.channel_type ?? '');
  await chanOf(channel, { type, name: data.channel_display_name ?? data.channel_name });
  const dm = type === 'D' || chans.get(channel)?.type === 'D';
  const mentions = json(data.mentions) ?? [];
  const named = me.username && new RegExp(`(^|\\s)@${me.username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(String(post.message ?? ''));
  // In a channel she only hears what mentions her; every direct message may be answered (Sara decides the rest).
  if (!dm && !(Array.isArray(mentions) && mentions.includes(me.id)) && !named) return;
  remember(threadOf, String(post.id), String(post.root_id || post.id));
  const base = await baseOf(channel, post.user_id, post);
  if (dm && post.root_id) base.thread = { id: String(post.root_id) };
  if (!dm) base.addressed = true;
  const text = dm ? String(post.message ?? '').trim() : clean(post.message);
  const files = Array.isArray(post.metadata?.files) ? post.metadata.files : (post.file_ids ?? []).map((id) => ({ id }));
  if (files.length) return onFiles(files, base, text);
  if (!text) return;
  return sara.bridgeInbound({ ...base, text });
}

async function onFiles(files, base, text) {
  const who = (await sara.bridgeWho({ bridge: BRIDGE, chatId: base.chatId, fromId: base.fromId }).catch(() => ({ who: 'none' }))).who;
  const pics = files.filter((f) => /^image\//.test(f.mime_type ?? ''));
  const mark = pics.length === files.length ? '[photo]' : '[file]';
  // Strangers' files are never downloaded; partners' only pictures (the Matrix rule).
  const take = who === 'owner' ? files : who === 'partner' ? pics : [];
  if (!take.length) return sara.bridgeInbound({ ...base, text: text || mark });
  const got = [];
  for (const f of take.slice(0, 5)) {
    if (Number(f.size) > OWNER_FILE_MAX) {
      sara.failed({ bridge: BRIDGE, chatId: base.chatId, code: 'FILE_TOO_BIG', title: diagnose('FILE_TOO_BIG').title, reply: false });
      continue;
    }
    try {
      const r = await api.download(String(f.id));
      if (r.bytes.length > OWNER_FILE_MAX) continue;
      got.push({ name: String(f.name ?? 'file').slice(0, 120), mime: f.mime_type || r.type, data: r.bytes });
    } catch (err) {
      sara.log(`a file couldn't be downloaded: ${err?.message ?? err}`, 'warn');
    }
  }
  if (!got.length) return sara.bridgeInbound({ ...base, text: text || mark });
  return sara.sendFile({ ...base, text, files: got });
}

/** A reaction: 👍 / 👎 on her request for his OK (Sara decides), or ⏹ on her progress post. */
async function onReaction(r) {
  const user = String(r.user_id ?? '');
  const postId = String(r.post_id ?? '');
  const emoji = String(r.emoji_name ?? '');
  if (!user || user === me.id || !postId) return;
  const ask = asks.get(postId);
  if (ask && (ALLOW.has(emoji) || DENY.has(emoji))) {
    const base = await baseOf(ask.channel, user);
    const d = await sara.bridgeInbound({ ...base, text: '', action: 'decide', approval: ask.approval, allow: ALLOW.has(emoji) }).catch((err) => ({ decided: 'refused', line: String(err?.message ?? '') }));
    const line = String(d.line ?? '');
    if (d.decided === 'allowed' || d.decided === 'denied') {
      asks.delete(postId);
      await pace(ask.channel, () => api.patch(postId, `${ask.text}\n\n${line}`)).catch((err) => sara.log(`an update failed: ${err?.message ?? err}`, 'warn'));
      for (const e of ['+1', '-1']) await api.unreact(me.id, postId, e).catch(() => undefined);
    } else if (line) await api.ephemeral(user, ask.channel, line).catch(() => undefined);
    return;
  }
  if (STOP.has(emoji)) {
    for (const [ref, t] of refs) {
      if (t.post !== postId) continue;
      const base = await baseOf(t.channel, user);
      return sara.bridgeInbound({ ...base, text: '', action: 'stop', ref });
    }
  }
}

// ------------------------------------------------------------------ sending

const retryOf = (err) => (err instanceof MmError ? err.retryMs : undefined);
const pace = (channel, fn) => pacer.send(channel, fn, retryOf);

/** Long text in parts at line ends where it can. */
function split(text, max = TEXT_MAX) {
  const out = [];
  let rest = String(text ?? '');
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max);
    if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, '');
  }
  if (rest) out.push(rest);
  return out;
}

function refused(chatId, err, started) {
  if (err instanceof CapError) {
    const day = new Date().toISOString().slice(0, 10);
    if (capNoticeDay !== day) {
      capNoticeDay = day;
      void sara.notify(`Mattermost: she reached the ${err.cap} cap of messages, so the rest stays in the app.`).catch(() => {});
    }
    return;
  }
  const code = codeOf(err);
  sara.log(`a send was refused: ${err?.message ?? err}`, 'warn');
  if (code === 'TOKEN_WRONG') wrong();
  sara.failed({ bridge: BRIDGE, chatId, code, title: diagnose(code).title, reply: !started });
}

function threadFor(m) {
  if (m.thread && typeof m.thread === 'object' && m.thread.id) return String(m.thread.id);
  if (typeof m.thread === 'string' && m.thread) return m.thread;
  if (m.replyTo && chans.get(String(m.chatId))?.type !== 'D') return threadOf.get(String(m.replyTo)) ?? String(m.replyTo);
  return undefined;
}

async function onSend(m) {
  const channel = String(m.chatId);
  const started = m.started === true;
  const root = threadFor(m);
  try {
    if (m.files?.length) {
      outFiles.set(m.files.map((f) => f.fileId).join(','), { channel, root, text: String(m.text ?? ''), files: m.files.map((f) => ({ ...f, parts: [], done: false })), started });
      return;
    }
    let text = String(m.text ?? '');
    if (!text.trim()) return;
    const approval = (m.buttons ?? []).map((b) => /^ap:([\w-]{1,80}):([01])$/.exec(String(b.id))).find(Boolean);
    if (approval) {
      const labels = Object.fromEntries((m.buttons ?? []).map((b) => [String(b.id).slice(-1), String(b.label ?? '')]));
      text = `${text}\n\n:+1: ${labels['1'] || 'Allow'}  ·  :-1: ${labels['0'] || 'Deny'}`;
    } else if (m.buttons?.length) text = `${text}\n\n${m.buttons.slice(0, 5).map((b) => `· ${String(b.label ?? b.id).slice(0, 75)}`).join('\n')}`;
    if (m.ref) text = `${text}\n\n:black_square_for_stop:`;
    let first = '';
    for (const [i, part] of split(text).entries()) {
      const r = await pace(channel, () => api.post(channel, part, { root }));
      if (i === 0) first = String(r.id ?? '');
    }
    if (first && approval) {
      remember(asks, first, { approval: approval[1], channel, text: String(m.text ?? '') }, 200);
      for (const e of ['+1', '-1']) await api.react(me.id, first, e).catch((err) => sara.log(`a reaction failed: ${err?.message ?? err}`, 'warn'));
    }
    if (m.ref && first) {
      remember(refs, m.ref, { channel, post: first }, 200);
      await api.react(me.id, first, 'black_square_for_stop').catch(() => undefined);
    }
    if (first) sara.bridgeSent({ bridge: BRIDGE, ...(m.ref ? { ref: m.ref } : {}), messageId: first });
  } catch (err) {
    refused(channel, err, started);
  }
}

/** The progress post: edited in place, its ⏹ kept until the ✅ summary. */
async function onEdit(m) {
  if (!refs.has(m.ref)) await posting.get(m.ref);
  const target = refs.get(m.ref);
  if (!target) return;
  const text = String(m.text ?? '');
  const done = /^✅/.test(text.trim());
  await pace(target.channel, () => api.patch(target.post, done ? text : `${text}\n\n:black_square_for_stop:`)).catch((err) => sara.log(`an edit failed: ${err?.message ?? err}`, 'warn'));
  if (done) await api.unreact(me.id, target.post, 'black_square_for_stop').catch(() => undefined);
}

/** Her pictures and files: each uploaded (20 MB at most), then one post with them and her words. */
async function onFile(m) {
  for (const [key, out] of outFiles) {
    const f = out.files.find((x) => x.fileId === m.fileId);
    if (!f) continue;
    f.parts.push(Buffer.from(String(m.data ?? ''), 'base64'));
    if (m.last) f.done = true;
    if (!out.files.every((x) => x.done)) return;
    outFiles.delete(key);
    try {
      const ids = [];
      for (const x of out.files) {
        const data = Buffer.concat(x.parts);
        if (data.length > OWNER_FILE_MAX) {
          sara.failed({ bridge: BRIDGE, chatId: out.channel, code: 'FILE_TOO_BIG', title: diagnose('FILE_TOO_BIG').title, reply: !out.started });
          continue;
        }
        ids.push(await pace(out.channel, () => api.upload(out.channel, { name: x.name, mime: x.mime, data })));
      }
      if (ids.length || out.text) await pace(out.channel, () => api.post(out.channel, out.text, { root: out.root, files: ids.slice(0, 10) }));
    } catch (err) {
      refused(out.channel, err, out.started);
    }
    return;
  }
}

async function onReact(m) {
  await api.react(me.id, String(m.messageId), EMOJI[m.emoji] ?? 'eyes').catch(() => undefined);
}

function onLeave(m) {
  chans.delete(String(m.chatId));
}

// ------------------------------------------------------------------ checks and the Test button

async function onCheck(m) {
  const step = String(m.step ?? '');
  if (step === 'status') return { ok: true, connected: Boolean(ws?.open && helloSeen), since: connectedSince ? new Date(connectedSince).toISOString() : null, server: api.host, me: me.username, ended: tokenWrong ? 'TOKEN_WRONG' : '', running };
  if (step === 'auth') {
    if (!api.host || !api.token) return { ok: false, diagnosis: diagnose('NOT_SET') };
    try {
      const u = await whoami();
      return { ok: true, username: String(u.username ?? ''), bot: u.is_bot === true };
    } catch (err) {
      return { ok: false, diagnosis: diagnose(codeOf(err), err?.message) };
    }
  }
  return { ok: false, diagnosis: diagnose('UNKNOWN', `no check called ${step.slice(0, 40)}`) };
}

/** Read-only calls, sends nothing to anyone. */
async function onTest() {
  const steps = [];
  const add = (label, ok, fix) => steps.push({ label, ok, ...(ok ? {} : { fix }) });
  add('Her server and token are set', Boolean(api.host && api.token), 'Type her server and paste her bot token.');
  if (!api.host || !api.token) return { steps };
  let u;
  try {
    u = await api.me();
  } catch (err) {
    u = { error: err };
  }
  add(u.error ? 'The server accepts her token' : `The server accepts her token (@${u.username})`, !u.error, diagnose(codeOf(u.error)).title);
  if (!u.error) add('It is a bot account of her own', u.is_bot === true, 'Make a bot account for her (System Console → Integrations → Bot Accounts), not your own account.');
  add('Connected to Mattermost now', Boolean(ws?.open && helloSeen), 'Wait a moment, or check the server address.');
  return { steps };
}

sara = plugin({
  bridge: { files: true, edit: true, places: true, react: true, threads: true, link: true, editEveryMs: 3000, textMax: TEXT_MAX, ack: 'react', buttons: 2, maxBytes: OWNER_FILE_MAX },
  bridges: {
    [BRIDGE]: {
      send: (m) => {
        const p = onSend(m);
        if (m.ref) {
          posting.set(m.ref, p);
          p.finally(() => posting.get(m.ref) === p && posting.delete(m.ref));
        }
        return p;
      },
      edit: (m) => onEdit(m),
      file: (m) => onFile(m),
      react: (m) => onReact(m),
      leave: (m) => onLeave(m),
      check: (m) => onCheck(m),
      test: () => onTest(),
    },
  },
  tools: [],
  init: async (api0) => {
    sara = api0;
    api = new Api(sara);
    setTimeout(() => void start(), 0);
  },
});

process.on('SIGTERM', () => {
  running = false;
  void ws?.close();
  void api?.close();
});
