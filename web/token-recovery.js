// T70 (ROADMAP_AFTER_3.42 F11): getting back in without the server (src/routes/recovery.ts).
// The sign-in page's "Lost your token?" (a recovery code, a link by email, a code in her chat, the
// passkey hint), the link from the email (#recover=… after the #, so it never reaches a server log;
// it is taken out of the address at once), the recovery codes (Settings, Setup's last step, a Today
// nudge until saved), the recovery address, and the notice on devices that were signed in when the
// token was reset, with "This wasn't me".
import { t } from './naming.js';

const $ = (sel) => document.querySelector(sel);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function button(label, cls, onClick) {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', () => void onClick(b));
  return b;
}

/** What app.js lends this module: api, copyText, boot, confirmProof, openSettings, show. */
let ctx = null;
const LATER_KEY = 'sara.recovery.later';

// ---------- the sign-in page ----------

/** The email link's secret, read from #recover=… and kept only in this page's memory. */
let linkSecret = '';
/** Which way waits for the authenticator code: 'email' or 'chat'. */
let waiting = '';

function say(text, error = false) {
  const s = $('#rec-status');
  if (!s) return;
  s.textContent = text;
  s.classList.toggle('error', error);
}

/** After any way worked: the new token, shown once, on the screen the browser setup uses. */
function showToken(token) {
  $('#rec-code').value = $('#rec-chat-code').value = $('#rec-totp').value = '';
  $('#claimed-title').textContent = t('You’re back in');
  $('#claimed-text').textContent = t('This is your new owner token. It is shown only now: save it in your password manager. The old one no longer works. Your other devices stay signed in and were told.');
  $('#claimed-token').textContent = token;
  $('#claimed-saved').checked = false;
  $('#claimed-done').disabled = true;
  ctx.show('claimed');
}

async function finish(path, body) {
  say('');
  try {
    const totp = $('#rec-totp-row').hidden ? '' : $('#rec-totp').value.trim();
    const r = await ctx.api(path, { method: 'POST', body: { ...body, ...(totp ? { totp } : {}) } });
    // C15: from elsewhere, with approval on, this device still waits for an OK (the token is already new).
    if (r.pendingApproval) say(t('Your new token is made. This device waits for your OK on a device you already use, or in Telegram or Discord.'));
    linkSecret = waiting = '';
    $('#rec-totp-row').hidden = true;
    showToken(r.token);
  } catch (err) {
    if (err.data?.twoStep) {
      waiting = path.includes('/email/') ? 'email' : 'chat';
      $('#rec-totp-row').hidden = false;
      $('#rec-totp').value = '';
      $('#rec-totp').focus();
    }
    say(err.message, true);
  }
}

async function openRecover() {
  $('#recover').hidden = false;
  $('#login-lost-open').setAttribute('aria-expanded', 'true');
  say('');
  let ways = { email: null, chat: [] };
  try {
    ways = await ctx.api('/recovery/start', { method: 'POST', body: {} });
  } catch (err) {
    say(err.message, true);
  }
  $('#rec-email-row').hidden = !ways.email;
  if (ways.email) $('#rec-email-send').textContent = t('Send a link to {address}', { address: ways.email });
  const chat = ways.chat ?? [];
  $('#rec-chat-row').hidden = !chat.length;
  if (chat.length) $('#rec-chat-send').textContent = chat.length > 1 ? t('Send a code to her Telegram and Discord chats') : chat[0] === 'telegram' ? t('Send a code to her Telegram chat') : t('Send a code to her Discord chat');
  $('#rec-code').focus();
}

/** 3.49.1's signed-out notice (#login-why) points at the way back in when it shows. */
export function paintLoginWhy(signedOut) {
  const why = $('#login-why');
  if (!why || !signedOut) return;
  why.append(' ', button(t('No token at hand? Lost your token?'), 'linkish small', () => openRecover()));
}

/** The page was opened from the email's link: take the secret out of the address and use it. */
export function recoverFromLink() {
  const m = /^#recover=([\w-]{20,128})$/.exec(location.hash);
  if (!m) return false;
  linkSecret = m[1];
  history.replaceState(null, '', location.pathname);
  void openRecover().then(() => {
    say(t('Opened from the email: making your new token…'));
    return finish('/recovery/email/finish', { secret: linkSecret });
  });
  return true;
}

function wireLogin() {
  $('#login-lost-open').addEventListener('click', () => ($('#recover').hidden ? openRecover() : ($('#recover').hidden = true, $('#login-lost-open').setAttribute('aria-expanded', 'false'))));
  $('#rec-code-go').addEventListener('click', () => {
    const code = $('#rec-code').value.trim();
    if (!code) return void (say(t('Type one of your recovery codes.'), true), $('#rec-code').focus());
    $('#rec-totp-row').hidden = true;
    return finish('/recovery/code', { code });
  });
  $('#rec-code').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    $('#rec-code-go').click();
  });
  $('#rec-email-send').addEventListener('click', async () => {
    say('');
    try {
      const r = await ctx.api('/recovery/email/send', { method: 'POST', body: {} });
      say(t('Sent. Open the link in the email within {n} minutes, on this device or another one.', { n: r.minutes }));
    } catch (err) {
      say(err.message, true);
    }
  });
  $('#rec-chat-send').addEventListener('click', async () => {
    say('');
    try {
      const r = await ctx.api('/recovery/chat/send', { method: 'POST', body: {} });
      $('#rec-chat-enter').hidden = false;
      $('#rec-chat-code').focus();
      say(t('Sent. Type the code from the chat within {n} minutes.', { n: r.minutes }));
    } catch (err) {
      say(err.message, true);
    }
  });
  $('#rec-chat-go').addEventListener('click', () => finish('/recovery/chat/finish', { code: $('#rec-chat-code').value.trim() }));
  $('#rec-totp-go').addEventListener('click', () => {
    if (waiting === 'email' && linkSecret) return finish('/recovery/email/finish', { secret: linkSecret });
    if (waiting === 'chat') return finish('/recovery/chat/finish', { code: $('#rec-chat-code').value.trim() });
    return finish('/recovery/code', { code: $('#rec-code').value.trim() });
  });
}

// ---------- recovery codes (Settings, Setup, Today) ----------

/** Asks without proof first (a sign-in from the last minutes is enough), then confirms it's you. */
async function withProof(path, body, method = 'POST') {
  try {
    return await ctx.api(path, { method, body });
  } catch (err) {
    if (err.status !== 403 || !err.data?.confirm) throw err;
    return ctx.api(path, { method, body: { ...body, ...(await ctx.confirmProof()) } });
  }
}

/** The ten codes, shown once, with Copy and "I saved them". */
function codesBox(codes, onSaved) {
  const box = el('div', 'rec-codes');
  box.append(el('p', 'small', t('Your recovery codes. They are shown only now: print them or keep them in your password manager. Each works once, on the sign-in page under “Lost your token?”.')));
  const list = el('ol', 'rec-codes-list');
  list.dataset.raw = '';
  for (const c of codes) list.append(el('li', '', c));
  const copy = button(t('Copy'), 'ghost small', (b) => ctx.copyText(codes.join('\n'), b));
  const done = button(t('I saved them'), 'small', async () => {
    await ctx.api('/recovery/codes/saved', { method: 'POST', body: {} }).catch(() => {});
    box.replaceChildren(el('p', 'small', t('✓ Saved. Make new ones any time in Settings → Devices and sign-in.')));
    onSaved?.();
  });
  const row = el('p', 'actions-left');
  row.append(copy, ' ', done);
  box.append(list, row);
  return box;
}

async function makeCodes(target, onSaved) {
  const r = await withProof('/recovery/codes', {});
  target.replaceChildren(codesBox(r.codes, onSaved));
  target.hidden = false;
  return r;
}

function paintSettings(s) {
  if (!$('#rec-box')) return;
  $('#rec-state').textContent = s.codesLeft
    ? `${t('Recovery codes left: {n}.', { n: s.codesLeft })}${s.saved ? '' : ` ${t('Not marked as saved yet.')}`}`
    : t('No recovery codes yet. Make them now: they get you back in if the token is lost.');
  $('#rec-make').textContent = s.codesLeft ? t('Make new recovery codes') : t('Make recovery codes');
  const e = s.email;
  $('#rec-email').value = e?.address ?? '';
  $('#rec-email-confirm').hidden = !e || e.confirmed;
  $('#rec-email-remove').hidden = !e;
  $('#rec-email-state').textContent = !e ? t('No recovery address yet.') : e.confirmed ? t('✓ Confirmed. The sign-in page can send a link there (sent from your own mailbox).') : t('Waiting for the code sent to that address.');
  $('#rec-chat-state').textContent = s.chat?.length ? t('Her chat is linked: the sign-in page can also send a one-time code there.') : t('Link her Telegram or Discord chat and the sign-in page can also send a one-time code there.');
}

export async function loadRecoverySettings() {
  if (!$('#rec-box')) return;
  const s = await ctx.api('/recovery').catch(() => null);
  if (s) paintSettings(s);
}

function setStatus(text) {
  $('#rec-set-status').textContent = text;
}

function wireSettings() {
  $('#rec-make').addEventListener('click', async () => {
    setStatus('');
    if ($('#rec-state').textContent && /\d/.test($('#rec-state').textContent) && !confirm(t('Make new recovery codes? The old ones stop working.'))) return;
    try {
      const r = await makeCodes($('#rec-codes'), () => void loadRecoverySettings());
      paintSettings(r);
    } catch (err) {
      setStatus(err.message);
    }
  });
  $('#rec-email-save').addEventListener('click', async () => {
    setStatus('');
    try {
      paintSettings(await withProof('/recovery/email', { address: $('#rec-email').value.trim() }, 'PUT'));
      setStatus(t('A code is on its way to that address. Type it below.'));
      $('#rec-email-code').focus();
    } catch (err) {
      setStatus(err.message);
    }
  });
  $('#rec-email-ok').addEventListener('click', async () => {
    try {
      paintSettings(await ctx.api('/recovery/email/confirm', { method: 'POST', body: { code: $('#rec-email-code').value.trim() } }));
      $('#rec-email-code').value = '';
      setStatus('');
    } catch (err) {
      setStatus(err.message);
    }
  });
  $('#rec-email-remove').addEventListener('click', async () => {
    if (!confirm(t('Remove the recovery address? The sign-in page then can’t send a link there.'))) return;
    paintSettings(await ctx.api('/recovery/email', { method: 'DELETE' }));
  });
}

/** Setup's last step: one button, the codes right there. */
export async function paintSetupNudge() {
  const box = $('#su-recovery');
  if (!box || !ctx) return;
  const s = await ctx.api('/recovery').catch(() => null);
  box.hidden = !s || s.saved;
  $('#su-recovery-go').hidden = false;
  $('#su-recovery-go').onclick = async () => {
    try {
      $('#su-recovery-go').hidden = true;
      await makeCodes($('#su-recovery-codes'));
    } catch (err) {
      $('#su-recovery-go').hidden = false;
      $('#su-recovery-codes').replaceChildren(el('p', 'error small', err.message));
      $('#su-recovery-codes').hidden = false;
    }
  };
}

/** Today: a nudge until the codes are saved ("Not now" waits a week on this device). */
export async function paintTodayNudge() {
  const box = $('#td-recovery');
  if (!box || !ctx) return;
  let later = 0;
  try {
    later = Number(localStorage.getItem(LATER_KEY) ?? 0);
  } catch {
    /* private mode */
  }
  if (Date.now() < later) return void (box.hidden = true);
  const s = await ctx.api('/recovery').catch(() => null);
  box.hidden = !s || s.saved;
}

function wireToday() {
  $('#td-recovery-go').addEventListener('click', async () => {
    try {
      await makeCodes($('#td-recovery-codes'), () => ($('#td-recovery').hidden = true));
      $('#td-recovery-go').hidden = $('#td-recovery-later').hidden = true;
    } catch (err) {
      $('#td-recovery-codes').replaceChildren(el('p', 'error small', err.message));
      $('#td-recovery-codes').hidden = false;
    }
  });
  $('#td-recovery-later').addEventListener('click', () => {
    try {
      localStorage.setItem(LATER_KEY, String(Date.now() + 7 * 24 * 3600_000));
    } catch {
      /* private mode */
    }
    $('#td-recovery').hidden = true;
  });
}

// ---------- the notice on devices that were signed in ----------

export async function checkRecoveryNotice() {
  const bar = $('#rec-notice');
  if (!bar || !ctx) return;
  const s = await ctx.api('/recovery').catch(() => null);
  const n = s?.notice;
  if (!n) return void (bar.hidden = !$('#rec-notice-token').textContent);
  const way = n.via === 'code' ? t('a recovery code') : n.via === 'email' ? t('a link sent by email') : t('a code sent to the chat');
  $('#rec-notice-text').textContent = t('The owner token was reset from the sign-in page, at {time}, from {ip}, with {way}.', { time: n.time, ip: n.ip, way });
  $('#rec-notice-ok').hidden = $('#rec-notice-no').hidden = false;
  bar.hidden = false;
}

function wireNotice() {
  $('#rec-notice-ok').addEventListener('click', async () => {
    await ctx.api('/recovery/notice-ok', { method: 'POST', body: {} }).catch(() => {});
    $('#rec-notice').hidden = true;
  });
  $('#rec-notice-no').addEventListener('click', async () => {
    if (!confirm(t('Sign out every other device and app, and make a new owner token? The token made from the sign-in page stops working.'))) return;
    try {
      const r = await ctx.api('/recovery/not-me', { method: 'POST', body: {} });
      $('#rec-notice-text').textContent = t('Done. Every other device and app is signed out. Your new owner token (shown only now; save it in your password manager):');
      $('#rec-notice-token').textContent = r.token;
      $('#rec-notice-token').hidden = $('#rec-notice-copy').hidden = $('#rec-notice-close').hidden = false;
      $('#rec-notice-ok').hidden = $('#rec-notice-no').hidden = true;
    } catch (err) {
      $('#rec-notice-text').textContent = err.message;
    }
  });
  $('#rec-notice-copy').addEventListener('click', () => ctx.copyText($('#rec-notice-token').textContent, $('#rec-notice-copy')));
  $('#rec-notice-close').addEventListener('click', () => {
    $('#rec-notice-token').textContent = '';
    $('#rec-notice-token').hidden = $('#rec-notice-copy').hidden = $('#rec-notice-close').hidden = true;
    $('#rec-notice').hidden = true;
  });
}

export function initRecovery(c) {
  ctx = c;
  wireLogin();
  wireSettings();
  wireToday();
  wireNotice();
}
