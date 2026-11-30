// The Google Chat plugin (comes with Sara; G14, docs/CHATS.md "Google Chat"). A Google Chat app in his own
// Google Cloud project talks with him in its direct messages and, when mentioned, in the spaces he
// switched on. Google Chat calls Sara: every event reaches her bridge hook, where Sara checks Google's
// signed token for his project number before handing the body here (`webhook`). Messages go out with
// the Chat API as the app (her service account, scope chat.bot). Sara decides who the owner is
// (linking with a code), what anyone may do and every turn; her requests for his OK come as a card
// with Allow / Deny that only he can answer (Sara checks it, not the plugin). Pictures and files stay
// in the app (Google lets an app upload only with a person's own sign-in).
import { plugin } from './sara-plugin.mjs';
import { Api, GcError, keyOf } from './api.mjs';
import { codeOf, diagnose } from './diagnose.mjs';
import { pacing } from './pace.mjs';
const { Pacer, CapError } = pacing('googlechat');

const BRIDGE = 'googlechat';
const TEXT_MAX = 4_000;
const SEEN_MAX = 2_000;
const BACKOFF_MAX_MS = 60_000;

let sara;
let api;
let keyWrong = false;
let lastCallAt = 0;
let retryTimer;
const pacer = new Pacer();
const seen = new Set();
const spaces = new Map();
const threadOf = new Map();
const refs = new Map();
const posting = new Map();
const asks = new Map();
let capNoticeDay = '';

const remember = (map, k, v, max = 500) => {
  map.set(k, v);
  if (map.size > max) map.delete(map.keys().next().value);
};

// ------------------------------------------------------------------ ready (a webhook app has no connection)

async function start(attempt = 0) {
  clearTimeout(retryTimer);
  if (!String(sara.secrets.serviceAccount ?? '').trim()) return sara.status('error', diagnose('NOT_SET').title);
  if (!keyOf(sara.secrets.serviceAccount)) return sara.status('error', diagnose('KEY_SHAPE').title);
  try {
    await api.auth(true);
    keyWrong = false;
    sara.status('ok', 'Google Chat');
  } catch (err) {
    const code = codeOf(err);
    if (code === 'KEY_WRONG') return wrong();
    if (code === 'PRIVATE_LOCAL') return sara.status('paused', diagnose('PRIVATE_LOCAL').title);
    sara.status('error', diagnose(code, err?.message).title);
    // A network trouble: tried again 1, 2, 4 … 60 s later (a refused key never loops).
    retryTimer = setTimeout(() => void start(attempt + 1), Math.min(BACKOFF_MAX_MS, 1000 * 2 ** attempt));
    retryTimer.unref?.();
  }
}

function wrong() {
  keyWrong = true;
  sara.status('error', diagnose('KEY_WRONG').title);
  void (async () => {
    const tail = String(keyOf(sara.secrets.serviceAccount)?.kid ?? '').slice(-6);
    if ((await sara.kv.get('keyWrongTold').catch(() => null)) === tail) return;
    await sara.kv.set('keyWrongTold', tail).catch(() => {});
    await sara.notify('Google Chat: Google did not accept her service account key. Paste a new key file in her Google Chat settings.').catch(() => {});
  })();
}

// ------------------------------------------------------------------ events in (Sara checked the token)

function onWebhook({ body }) {
  let ev;
  try {
    ev = JSON.parse(String(body ?? ''));
  } catch {
    sara.log('a call that is not JSON was dropped', 'warn');
    return { ok: true };
  }
  lastCallAt = Date.now();
  // Accepted at once (Sara answers Google 200 with no message); the turn runs after.
  void onEvent(ev).catch((err) => sara.log(`an event failed: ${err?.message ?? err}`, 'warn'));
  return { ok: true };
}

const isDm = (space) => space?.type === 'DM' || space?.spaceType === 'DIRECT_MESSAGE' || space?.singleUserBotDm === true;

function baseOf(ev, messageName) {
  const space = ev.space ?? {};
  const name = String(space.name ?? '');
  const dm = isDm(space);
  remember(spaces, name, { dm, title: String(space.displayName ?? '') });
  const user = ev.user ?? ev.message?.sender ?? {};
  return {
    bridge: BRIDGE,
    chatId: name,
    fromId: String(user.name ?? '').toLowerCase(),
    from: String(user.displayName ?? user.name ?? '').slice(0, 60),
    ...(messageName ? { messageId: messageName, ...(ev.message?.createTime ? { at: String(ev.message.createTime) } : {}) } : {}),
    chat: dm ? { kind: 'dm' } : { kind: 'group', title: String(space.displayName || name), ownerIn: false },
  };
}

async function onEvent(ev) {
  if (!ev || typeof ev !== 'object') return;
  if (ev.type === 'CARD_CLICKED') return onClick(ev);
  if (ev.type !== 'MESSAGE') return;
  const msg = ev.message ?? {};
  const name = String(msg.name ?? '');
  if (!name || !/^spaces\/[^/]+$/.test(String(ev.space?.name ?? ''))) return;
  if ((msg.sender?.type ?? ev.user?.type) === 'BOT') return;
  if (seen.has(name)) return;
  seen.add(name);
  if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value);
  const base = baseOf(ev, name);
  const dm = base.chat.kind === 'dm';
  const thread = String(msg.thread?.name ?? '');
  if (thread) remember(threadOf, name, thread);
  // A reply in a thread of her DM is its own session; in a space she is only told what mentions her.
  if (dm && thread && msg.threadReply === true) base.thread = { id: thread };
  if (!dm) base.addressed = true;
  let text = String((dm ? msg.text : (msg.argumentText ?? msg.text)) ?? '').trim();
  if (!text && Array.isArray(msg.attachment) && msg.attachment.length) text = msg.attachment.every((a) => /^image\//.test(a.contentType ?? '')) ? '[photo]' : '[file]';
  if (!text) return;
  return sara.bridgeInbound({ ...base, text });
}

/** A button on one of her cards: Allow / Deny (Sara decides), or ⏹ on the progress message. */
async function onClick(ev) {
  const fn = String(ev.common?.invokedFunction ?? ev.action?.actionMethodName ?? '');
  const message = String(ev.message?.name ?? '');
  const base = baseOf(ev);
  if (!base.chatId || !base.fromId) return;
  const ap = /^ap:([\w-]{1,80}):([01])$/.exec(fn);
  if (ap) {
    const r = await sara.bridgeInbound({ ...base, text: '', action: 'decide', approval: ap[1], allow: ap[2] === '1' }).catch((err) => ({ decided: 'refused', line: String(err?.message ?? '') }));
    const line = String(r.line ?? '');
    if (r.decided === 'allowed' || r.decided === 'denied') {
      const was = asks.get(message) ?? '';
      asks.delete(message);
      await pace(base.chatId, () => api.update(message, { text: was ? `${was}\n${line}` : line })).catch((err) => sara.log(`an update failed: ${err?.message ?? err}`, 'warn'));
    } else if (line) await api.create(base.chatId, { text: line }, { viewer: ev.user?.name, thread: threadOf.get(message) }).catch(() => undefined);
    return;
  }
  if (fn.startsWith('st:')) return sara.bridgeInbound({ ...base, text: '', action: 'stop', ref: fn.slice(3) });
}

// ------------------------------------------------------------------ sending

const retryOf = (err) => (err instanceof GcError ? err.retryMs : undefined);
const pace = (space, fn) => pacer.send(space, fn, retryOf);

/** Google Chat's own marks: *bold*, _italic_, ~strike~, `code` (Markdown's ** and __ become single). */
const toChat = (s) => String(s ?? '').replace(/\*\*([^*\n]+)\*\*/g, '*$1*').replace(/__([^_\n]+)__/g, '_$1_').replace(/~~([^~\n]+)~~/g, '~$1~');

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

const buttons = (list) => [{ cardId: 'sara-buttons', card: { sections: [{ widgets: [{ buttonList: { buttons: list.map((b) => ({ text: String(b.label ?? b.id).slice(0, 40), onClick: { action: { function: String(b.id).slice(0, 255) } } })) } }] }] } }];

function refused(space, err, started) {
  if (err instanceof CapError) {
    const day = new Date().toISOString().slice(0, 10);
    if (capNoticeDay !== day) {
      capNoticeDay = day;
      void sara.notify(`Google Chat: she reached the ${err.cap} cap of messages, so the rest stays in the app.`).catch(() => {});
    }
    return;
  }
  const code = codeOf(err);
  sara.log(`a send was refused: ${err?.message ?? err}`, 'warn');
  if (code === 'KEY_WRONG') wrong();
  sara.failed({ bridge: BRIDGE, chatId: space, code, title: diagnose(code).title, reply: !started });
}

function threadFor(m) {
  if (m.thread && typeof m.thread === 'object' && m.thread.id) return String(m.thread.id);
  if (typeof m.thread === 'string' && m.thread) return m.thread;
  if (m.replyTo && spaces.get(String(m.chatId))?.dm !== true) return threadOf.get(String(m.replyTo));
  return undefined;
}

async function onSend(m) {
  const space = String(m.chatId);
  const started = m.started === true;
  const thread = threadFor(m);
  try {
    const text = toChat(String(m.text ?? ''));
    if (!text.trim()) return;
    const list = m.ref ? [{ id: `st:${m.ref}`, label: '⏹' }] : (m.buttons ?? []).slice(0, 5);
    let first = '';
    for (const [i, part] of split(text).entries()) {
      const last = i === split(text).length - 1;
      const r = await pace(space, () => api.create(space, { text: part, ...(last && list.length ? { cardsV2: buttons(list) } : {}) }, { thread }));
      if (i === 0) first = String(r.name ?? '');
      if (last && r.name && list.length) first = String(r.name);
    }
    if (first && (m.buttons ?? []).some((b) => String(b.id).startsWith('ap:'))) remember(asks, first, text, 200);
    if (m.ref && first) remember(refs, m.ref, { space, name: first }, 200);
    if (first) sara.bridgeSent({ bridge: BRIDGE, ...(m.ref ? { ref: m.ref } : {}), messageId: first });
  } catch (err) {
    refused(space, err, started);
  }
}

/** The progress message: edited in place, keeping its ⏹ until the ✅ summary. */
async function onEdit(m) {
  if (!refs.has(m.ref)) await posting.get(m.ref);
  const target = refs.get(m.ref);
  if (!target) return;
  const text = toChat(String(m.text ?? ''));
  const done = /^✅/.test(text.trim());
  await pace(target.space, () => api.update(target.name, { text, cardsV2: done ? [] : buttons([{ id: `st:${m.ref}`, label: '⏹' }]) })).catch((err) => sara.log(`an edit failed: ${err?.message ?? err}`, 'warn'));
}

function onLeave(m) {
  spaces.delete(String(m.chatId));
}

// ------------------------------------------------------------------ checks and the Test button

async function onCheck(m) {
  const step = String(m.step ?? '');
  if (step === 'status') return { ok: true, lastCall: lastCallAt ? new Date(lastCallAt).toISOString() : null, ended: keyWrong ? 'KEY_WRONG' : '' };
  if (step === 'auth') {
    if (!api.ready) return { ok: false, diagnosis: diagnose(String(sara.secrets.serviceAccount ?? '').trim() ? 'KEY_SHAPE' : 'NOT_SET') };
    try {
      await api.auth(true);
      return { ok: true, email: api.key.email };
    } catch (err) {
      return { ok: false, diagnosis: diagnose(codeOf(err), err?.message) };
    }
  }
  return { ok: false, diagnosis: diagnose('UNKNOWN', `no check called ${step.slice(0, 40)}`) };
}

/** Read-only: the key and a token; sends nothing to anyone. */
async function onTest() {
  const steps = [];
  const add = (label, ok, fix) => steps.push({ label, ok, ...(ok ? {} : { fix }) });
  const k = api.key;
  add('Her service account key is set', Boolean(k), String(sara.secrets.serviceAccount ?? '').trim() ? diagnose('KEY_SHAPE').title : 'Paste her key file.');
  add('Her Google Cloud project number is set', /^\d{6,20}$/.test(String(sara.settings.projectNumber ?? '').trim()), 'Type the project number (the project’s Dashboard shows it).');
  if (!k) return { steps };
  let err;
  try {
    await api.auth(true);
  } catch (e) {
    err = e;
  }
  add(err ? 'Google accepts her key' : `Google accepts her key (${k.email})`, !err, diagnose(codeOf(err)).title);
  add('Google Chat has called her', Boolean(lastCallAt), 'Send her a message in Google Chat after the app is set up.');
  return { steps };
}

sara = plugin({
  bridge: { files: false, edit: true, places: true, react: false, threads: true, link: true, editEveryMs: 3000, textMax: TEXT_MAX, buttons: 3 },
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
      leave: (m) => onLeave(m),
      webhook: (m) => onWebhook(m),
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
  clearTimeout(retryTimer);
  void api?.close();
});
