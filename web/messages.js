// S9a (docs/MESSAGES.md): the Messages page. Private chats between the owners of linked Sara servers,
// and communities. Sara is not involved: nothing here calls a model, and a message reaches her only
// when the owner presses "Ask Sara about this" (it opens a new chat with the text in the box, unsent).
import { t } from './naming.js';
import { emptyState } from './tidy.js';
import { enterSend } from './enter-send.js';
import { initSupport, loadSupport, supportRows, supportStrip } from './support.js';
import { addNotice, countText, desktopBadge, noticeCount, noticeTitle, parseShown, pendingNotices, remember, withCount } from './msg-notice.js';

/** @type {{ api: (path: string, o?: object) => Promise<any>, el: (tag: string, cls?: string, text?: string) => HTMLElement, notify?: (title: string, body: string) => void, askHer?: (text: string) => void, confirm?: (text: string) => Promise<boolean> } | null} */
let ctx = null;
let list = null;
let open = '';
let view = null;
let typingAt = 0;
let lastUnread = -1;
let reloadTimer = 0;
// T4: the last settings seen (popup, sound), so a notice needs no extra request for them.
let prefs = { popup: true, sound: false, communityNotify: 'mentions' };
// MSGPOP: the notices on the top card (newest first), the badge count, and the per-message memory.
let notices = [];
let badgeN = 0;
let sentBadge = -1; // U2.8: the count the Windows app shows on its taskbar button
let wantChime = false;
const SHOWN_KEY = 'sara.msgs.shown';

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => ctx.el(tag, cls, text);
const btn = (label, cls, onClick) => {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
};
const say = (msg) => {
  const s = $('#msgs-status');
  if (s) s.textContent = msg;
};
const time = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const day = (iso) => new Date(iso).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
const ask = async (text) => (ctx.confirm ? ctx.confirm(text) : window.confirm(text));
const KEEP = () => [
  ['', t('My default')],
  ['1', t('1 day')],
  ['7', t('7 days')],
  ['30', t('30 days')],
  ['90', t('90 days')],
  ['365', t('1 year')],
  ['0', t('Always')],
];

export function initMessages(c) {
  ctx = c;
  // S9b: the support link (help passes, looks, suggested fixes) lives in one-to-one chats.
  initSupport(c, { reload: () => loadMessages(), say, panel });
  $('#msgs-link')?.addEventListener('click', () => void linkCode());
  $('#msgs-join-open')?.addEventListener('click', () => joinForm());
  $('#msgs-new-group')?.addEventListener('click', () => groupForm());
  for (const id of ['#msgs-keep', '#msgs-receipts', '#msgs-typing', '#msgs-name', '#msgs-url', '#msgs-popup', '#msgs-sound', '#msgs-community', '#msgs-aware']) $(id)?.addEventListener('change', () => void saveSettings());
  $('#msgs')?.addEventListener('close', () => {
    open = '';
    view = null;
  });
  // MSGPOP: back in front (window restored, tab shown): unread messages not shown yet get the card.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refreshMessagesBadge();
  });
  // A dialog opened or closed: the card moves into the top one so it stays visible and clickable.
  if (typeof MutationObserver === 'function') {
    new MutationObserver(() => {
      if (notices.length) paintCard();
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  }
}

/** MSGPOP: the event stream (re)connected: anything that came in meanwhile gets the card. */
export function messagesReconnected() {
  void refreshMessagesBadge();
}

/** Opens the page (and a chat, when given). */
export async function openMessages(chatId = '') {
  const d = $('#msgs');
  if (!d) return;
  if (!d.open) d.showModal();
  open = chatId || open;
  await loadMessages();
}

export async function loadMessages() {
  if (!ctx) return;
  try {
    list = await ctx.api('/messages');
  } catch (err) {
    say(err.message);
    return;
  }
  await loadSupport();
  paintBadge(list.unread);
  paintSettings(list.settings);
  if (list.settings) prefs = list.settings;
  sweep(list);
  paintList();
  if (open) await loadChat(open);
  else paintChat();
}

/** The sidebar dot and the page count (also called on start and on each change). */
export async function refreshMessagesBadge() {
  if (!ctx || document.body.classList.contains('member')) return;
  try {
    const r = await ctx.api('/messages');
    // A desktop/browser notification for a new message while the page is not in front.
    if (r.settings) prefs = r.settings;
    if (lastUnread >= 0 && r.unread > lastUnread && (document.hidden || !$('#msgs')?.open)) {
      // T4: only what counts in the badge (one-to-one, mentions) notifies; plain community posts stay quiet.
      const c = r.chats.find((x) => (x.kind === 'community' ? x.mentions : x.unread) > 0 && !x.muted);
      if (c) ctx.notify?.(c.title, c.last || t('New message'));
    }
    lastUnread = r.unread;
    paintBadge(r.unread);
    sweep(r);
  } catch {
    /* not available (member, demo) */
  }
}
function paintBadge(n) {
  // MSGPOP: a count pill in the sidebar (was a dot), the page header count, the tab title and app badge.
  const dot = $('#msgs-dot');
  if (dot) {
    dot.hidden = !n;
    dot.textContent = n ? countText(n) : '';
    if (n) dot.setAttribute('aria-label', t('{n} unread', { n }));
    else dot.removeAttribute('aria-label');
  }
  const b = $('#msgs-unread');
  if (b) {
    b.hidden = !n;
    b.textContent = n ? t('{n} unread', { n }) : '';
  }
  const changed = n !== badgeN;
  badgeN = n;
  paintTitle();
  if (changed) ctx?.badge?.();
  // U2.8: the same count on the Windows taskbar button and the Mac app's Dock icon (0 when the popup is off).
  if (desktopBadge(n, prefs) !== sentBadge) {
    sentBadge = desktopBadge(n, prefs);
    window.SaraDesktop?.badge?.(sentBadge);
    window.SaraDesktop?.call?.('badge', { n: sentBadge })?.catch?.(() => {});
  }
}
// The tab title keeps its "(n) " prefix whoever sets the title next (activity, her name, help).
let titleWatch = null;
function paintTitle() {
  const fix = () => {
    const want = withCount(document.title, badgeN);
    if (document.title !== want) document.title = want;
  };
  fix();
  const node = document.querySelector('title');
  if (!titleWatch && node && typeof MutationObserver === 'function') {
    titleWatch = new MutationObserver(fix);
    titleWatch.observe(node, { childList: true, characterData: true, subtree: true });
  }
}

/** Server event: a chat changed (ids only); `notice` = a new one-to-one message or mention to show. */
export function messagesChanged(chatId, notice = false) {
  if (notice) wantChime = true;
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    if ($('#msgs')?.open) void loadMessages();
    else void refreshMessagesBadge();
  }, 250);
}

// ---- MSGPOP card: one notice at the top centre, stacked per sender, stays until Open / Later ---------
const shownKeys = () => {
  try {
    return parseShown(localStorage.getItem(SHOWN_KEY));
  } catch {
    return [];
  }
};
const markShown = (keys) => {
  try {
    if (keys.length) localStorage.setItem(SHOWN_KEY, JSON.stringify(remember(shownKeys(), keys)));
  } catch {
    /* private mode: the card may show again after a reload */
  }
};
/** Unread chats not shown yet join the card; chats read meanwhile leave it. */
function sweep(r) {
  if (!r?.chats || document.body.classList.contains('member')) return;
  const chime1 = wantChime;
  wantChime = false;
  const on = { ...prefs, openChat: !document.hidden && $('#msgs')?.open ? open : '' };
  const still = new Set(pendingNotices(r.chats, [], on).map((n) => n.chatId));
  const before = notices.map((n) => n.key).join();
  notices = notices.filter((n) => still.has(n.chatId));
  const fresh = pendingNotices(r.chats, shownKeys(), on).filter((n) => !notices.some((x) => x.key === n.key));
  for (const n of fresh.reverse()) notices = addNotice(notices, n);
  if (notices.map((n) => n.key).join() !== before || notices.length) paintCard();
  if (fresh.length && chime1 && prefs.sound) chime();
}
/** The chat is on screen now: its notice is done. */
function dropNotice(chatId) {
  const n = notices.find((x) => x.chatId === chatId);
  if (!n) return;
  markShown([n.key]);
  notices = notices.filter((x) => x !== n);
  paintCard();
}
function popHost() {
  let host = $('#msgs-pops');
  if (!host) {
    host = el('div', 'msgs-pops');
    host.id = 'msgs-pops';
    host.setAttribute('role', 'region');
    host.setAttribute('aria-label', t('New messages'));
    if (typeof host.showPopover === 'function') host.popover = 'manual';
    document.body.append(host);
  }
  // A modal dialog makes everything outside it inert: the card moves into the top one so it stays clickable.
  const modal = [...document.querySelectorAll('dialog[open]')].filter((d) => d.matches(':modal')).pop() ?? document.body;
  if (host.parentElement !== modal) {
    if (host.matches?.(':popover-open')) host.hidePopover();
    modal.append(host);
  }
  if (host.popover && !host.matches(':popover-open')) host.showPopover();
  return host;
}
function paintCard() {
  if (!notices.length) {
    const host = $('#msgs-pops');
    if (host) {
      host.replaceChildren();
      tidy(host);
    }
    return;
  }
  showPopup();
}
function showPopup() {
  const host = popHost();
  let card = host.querySelector('.msgs-note');
  if (!card) {
    card = el('div', 'msgs-note');
    // Read out politely; the card never moves keyboard focus.
    card.setAttribute('role', 'status');
    card.setAttribute('aria-live', 'polite');
    host.append(card);
  }
  const first = notices[0];
  const count = noticeCount(notices);
  const av = el('span', 'msgs-note-av', first.initial);
  av.setAttribute('aria-hidden', 'true');
  const text = el('div', 'msgs-note-text');
  const head = el('div', 'msgs-note-head');
  head.append(el('strong', 'msgs-note-title', noticeTitle(notices, t)));
  if (count > 1) {
    const pill = el('span', 'msgs-note-count', countText(count));
    pill.setAttribute('aria-label', t('{n} unread', { n: count }));
    head.append(pill);
  }
  text.append(head, el('span', 'msgs-note-body', first.body || t('New message')));
  const acts = el('div', 'msgs-note-acts');
  const later = btn(t('Later'), 'ghost msgs-note-later', () => {
    markShown(notices.map((n) => n.key));
    notices = [];
    paintCard();
  });
  const go = btn(t('Open'), 'primary msgs-note-open', () => {
    // One sender: that chat. Several: the Messages list, where every unread chat is marked.
    const one = notices.length === 1 ? notices[0].chatId : '';
    markShown(notices.map((n) => n.key));
    notices = [];
    paintCard();
    void openMessages(one);
  });
  acts.append(later, go);
  card.replaceChildren(av, text, acts);
}
function tidy(host) {
  if (!host.querySelector('.msgs-note') && host.popover && host.matches(':popover-open')) host.hidePopover();
}
/** A short, quiet two-note chime made in the page (no file; browsers allow it after the first click). */
function chime() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ac = new AC();
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, ac.currentTime);
    g.gain.exponentialRampToValueAtTime(0.05, ac.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.45);
    g.connect(ac.destination);
    for (const [f, at] of [[660, 0], [880, 0.12]]) {
      const o = ac.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      o.connect(g);
      o.start(ac.currentTime + at);
      o.stop(ac.currentTime + 0.45);
    }
    setTimeout(() => void ac.close().catch(() => undefined), 800);
  } catch {
    /* no sound: the card is enough */
  }
}
// end popup

function paintSettings(s) {
  if (!s) return;
  const set = (id, v) => {
    const n = $(id);
    if (n && document.activeElement !== n) n.type === 'checkbox' ? (n.checked = v) : (n.value = v);
  };
  set('#msgs-keep', String(s.retentionDays));
  set('#msgs-receipts', s.receipts);
  set('#msgs-typing', s.typing);
  set('#msgs-name', s.name);
  set('#msgs-url', s.url);
  set('#msgs-popup', s.popup !== false);
  set('#msgs-sound', Boolean(s.sound));
  set('#msgs-community', s.communityNotify || 'mentions');
  set('#msgs-aware', s.aware !== false);
}
async function saveSettings() {
  try {
    const r = await ctx.api('/messages/settings', { method: 'PUT', body: { retentionDays: Number($('#msgs-keep').value || 0), receipts: $('#msgs-receipts').checked, typing: $('#msgs-typing').checked, name: $('#msgs-name').value, url: $('#msgs-url').value, popup: $('#msgs-popup')?.checked ?? true, sound: $('#msgs-sound')?.checked ?? false, communityNotify: $('#msgs-community')?.value || 'mentions', aware: $('#msgs-aware')?.checked ?? true } });
    prefs = r.settings;
    paintSettings(r.settings);
    say(t('Saved.'));
  } catch (err) {
    say(err.message);
  }
}

// ---- the left column: chats, communities, requests -----------------------------------------------
function paintList() {
  const box = $('#msgs-list');
  if (!box) return;
  box.replaceChildren(...supportRows((id) => void showChat(id)));
  for (const r of list.requests ?? []) {
    const row = el('div', 'msgs-req');
    row.append(el('span', '', t('{name} wants to chat with you privately.', { name: r.fromName })));
    const acts = el('span', 'msgs-acts');
    acts.append(
      btn(t('Accept'), 'small', () => void answer(r.id, true)),
      btn(t('Ignore'), 'ghost small', () => void answer(r.id, false)),
    );
    row.append(acts);
    box.append(row);
  }
  if (!list.chats.length) {
    box.append(el('p', 'muted small msgs-empty', t('No chats yet. Link a server with a one-time code, or join a community with its code.')));
    return;
  }
  // T4: one-to-one chats first; communities under their own heading with a quiet count (not the accent badge).
  const direct = list.chats.filter((c) => c.kind !== 'community');
  const groups = list.chats.filter((c) => c.kind === 'community');
  for (const c of direct) box.append(chatItem(c));
  if (groups.length) {
    const head = el('div', 'msgs-group-head');
    head.append(el('span', '', t('Communities')));
    if (list.community) {
      const q = el('span', 'msgs-quiet', String(list.community));
      q.title = t('{n} new in communities', { n: list.community });
      q.setAttribute('aria-label', q.title);
      head.append(q);
    }
    box.append(head);
    for (const c of groups) box.append(chatItem(c));
  }
}
function chatItem(c) {
  const b = btn('', 'msgs-item', () => void showChat(c.id));
  b.setAttribute('aria-current', String(c.id === open));
  const top = el('span', 'msgs-item-top');
  top.append(el('strong', '', `${c.kind === 'community' ? '👥 ' : ''}${c.title}`));
  const quietLevel = c.kind === 'community' && (c.notify ?? prefs.communityNotify) !== 'all';
  if (c.mentions) {
    const at = el('span', 'msgs-badge', `@${c.mentions}`);
    at.title = t('Mentioned you');
    top.append(at);
  }
  if (c.unread && quietLevel) top.append(el('span', 'msgs-quiet', String(c.unread)));
  else if (c.unread) top.append(el('span', 'msgs-badge', String(c.unread)));
  if (c.muted) top.append(el('span', 'muted small', t('muted')));
  if (c.status === 'ended') top.append(el('span', 'muted small', t('ended')));
  b.append(top, el('span', 'muted small msgs-item-last', c.blocked ? t('Blocked') : c.last || ' '));
  return b;
}
async function answer(id, accept) {
  try {
    const r = await ctx.api(`/messages/requests/${id}`, { method: 'POST', body: { accept } });
    if (r.chat) open = r.chat.id;
    await loadMessages();
  } catch (err) {
    say(err.message);
  }
}

// ---- forms: link code, paste a code, new community ------------------------------------------------
function panel(...nodes) {
  const p = $('#msgs-panel');
  p.replaceChildren(...nodes, btn(t('Close'), 'ghost small', () => (p.hidden = true)));
  p.hidden = false;
}
async function linkCode() {
  try {
    const r = await ctx.api('/messages/invite', { method: 'POST', body: {} });
    const code = el('input', 'msgs-code');
    code.readOnly = true;
    code.value = r.code;
    code.setAttribute('aria-label', t('One-time code'));
    // T4: the code expires; the link it makes does not.
    panel(el('p', 'small', t('Send this code to the other owner. They paste it under Messages → Paste a code.')), el('p', 'small msgs-note', t('This code works once, for 30 minutes. Once you’re linked, you stay linked until either of you unlinks.')), code, btn(t('Copy'), 'small', () => void navigator.clipboard?.writeText(r.code).then(() => say(t('Copied.')))));
    code.select();
  } catch (err) {
    say(err.message);
  }
}
function joinForm() {
  const input = el('input', 'msgs-code');
  input.placeholder = 'sara-msg:…';
  input.setAttribute('aria-label', t('Code'));
  const go = btn(t('Link'), 'small', async () => {
    try {
      const r = await ctx.api('/messages/join', { method: 'POST', body: { code: input.value } });
      $('#msgs-panel').hidden = true;
      open = r.chat.id;
      say(r.chat.kind === 'community' ? t('You joined {name}.', { name: r.chat.title }) : t('Linked with {name}.', { name: r.chat.title }));
      await loadMessages();
    } catch (err) {
      say(err.message);
    }
  });
  panel(el('p', 'small', t('Paste a one-time code from another owner, or a community code.')), input, go);
  input.focus();
}
function groupForm() {
  const input = el('input', 'msgs-code');
  input.maxLength = 60;
  input.placeholder = t('Name of the community');
  input.setAttribute('aria-label', t('Name of the community'));
  const go = btn(t('Create'), 'small', async () => {
    try {
      const r = await ctx.api('/messages/communities', { method: 'POST', body: { name: input.value } });
      $('#msgs-panel').hidden = true;
      open = r.chat.id;
      await loadMessages();
    } catch (err) {
      say(err.message);
    }
  });
  panel(el('p', 'small', t('Your server hosts the community: anyone with its code can join, and you (and moderators you pick) can remove or ban people.')), input, go);
  input.focus();
}

// ---- one chat -----------------------------------------------------------------------------------
async function showChat(id) {
  open = id;
  await loadChat(id);
  paintList();
}
async function loadChat(id) {
  dropNotice(id);
  try {
    view = await ctx.api(`/messages/chats/${id}`);
  } catch {
    open = '';
    view = null;
    return paintChat();
  }
  paintChat();
  if (view.messages.some((m) => !m.mine)) {
    const c = list?.chats.find((x) => x.id === id);
    if (c?.unread) {
      await ctx.api(`/messages/chats/${id}/read`, { method: 'POST', body: {} }).catch(() => undefined);
      // T4: the quiet community count and the mention badge clear with it.
      if (c.kind === 'community' && list.community) list.community = Math.max(0, list.community - c.unread);
      c.unread = 0;
      c.mentions = 0;
      paintList();
      void refreshMessagesBadge();
    }
  }
}
function paintChat() {
  const box = $('#msgs-chat');
  if (!box) return;
  box.replaceChildren();
  $('#msgs')?.classList.toggle('msgs-in-chat', Boolean(view));
  if (!view) {
    // T209 F: with no chats at all, the big pane says how to start one (not "Pick a chat." beside an empty list).
    if (list && !list.chats?.length && !list.requests?.length) {
      box.append(emptyState({ icon: 'chat', text: t('Your chats show up here once you link a server or join a community.'), action: { label: t('Link a server'), run: () => $('#msgs-link')?.click() } }));
      return;
    }
    box.append(el('p', 'muted small msgs-empty', t('Pick a chat.')));
    return;
  }
  const { chat } = view;
  const head = el('div', 'msgs-head');
  head.append(btn(t('Back'), 'ghost small msgs-back', () => {
    open = '';
    view = null;
    paintChat();
    paintList();
  }));
  const title = el('div', 'msgs-title');
  title.append(el('strong', '', chat.title));
  const sub = chat.kind === 'community' ? (view.members.length === 1 ? t('1 member') : t('{n} members', { n: view.members.length })) + (chat.role === 'host' ? ` · ${t('you host it')}` : chat.role === 'mod' ? ` · ${t('moderator')}` : '') : chat.status === 'ended' ? t('This chat has ended.') : t('Linked since {date}', { date: day(chat.createdAt) });
  title.append(el('span', 'muted small', sub));
  head.append(title, chatMenu(chat));
  box.append(head, supportStrip(chat));
  const msgs = el('div', 'msgs-scroll');
  msgs.setAttribute('role', 'log');
  for (const m of view.messages) msgs.append(bubble(chat, m));
  if (view.typing.length) msgs.append(el('p', 'muted small msgs-typing', t('{name} is typing…', { name: view.typing.join(', ') })));
  if (!view.messages.length) msgs.append(el('p', 'muted small msgs-empty', t('No messages yet. Messages are kept for the days you chose, then removed.')));
  box.append(msgs);
  if (chat.status === 'active' && !chat.blocked) box.append(composer(chat));
  msgs.scrollTop = msgs.scrollHeight;
}
function chatMenu(chat) {
  const d = el('details', 'msgs-menu');
  const s = el('summary', 'ghost small', t('Options'));
  d.append(s);
  const body = el('div', 'msgs-menu-body');
  const patch = async (b) => {
    try {
      await ctx.api(`/messages/chats/${chat.id}`, { method: 'PATCH', body: b });
      await loadMessages();
    } catch (err) {
      say(err.message);
    }
  };
  if (chat.status === 'active') {
    body.append(btn(chat.muted ? t('Unmute') : t('Mute'), 'ghost small', () => void patch({ muted: !chat.muted })));
    if (chat.kind === 'direct') body.append(btn(chat.blocked ? t('Unblock') : t('Block'), 'ghost small', () => void patch({ blocked: !chat.blocked })));
  }
  // LINKAWARE: names update by themselves when the other side renames; this is the fallback.
  if (chat.kind === 'direct' && chat.status === 'active') {
    body.append(btn(t('Rename'), 'ghost small', () => {
      const n = prompt(t('Their name in your Messages (Sara knows them by it too):'), chat.title);
      if (n && n.trim()) void patch({ name: n.trim() });
    }));
  }
  const keep = el('label', 'msgs-keep');
  keep.append(el('span', 'small', t('Keep messages')));
  const sel = el('select');
  for (const [v, label] of KEEP()) sel.append(Object.assign(el('option', '', label), { value: v }));
  sel.value = chat.retentionDays === null ? '' : String(chat.retentionDays);
  sel.addEventListener('change', () => void patch({ retentionDays: sel.value === '' ? null : Number(sel.value) }));
  keep.append(sel);
  body.append(keep);
  // T4: a community's own "Notify me" (one-to-one chats always notify unless muted).
  if (chat.kind === 'community') {
    const lab = el('label', 'msgs-keep');
    lab.append(el('span', 'small', t('Notify me')));
    const pick = el('select');
    const def = { all: t('Everything'), mentions: t('When I’m mentioned'), none: t('Nothing') };
    pick.append(Object.assign(el('option', '', `${t('My default')} (${def[prefs.communityNotify] ?? def.mentions})`), { value: '' }));
    for (const v of ['all', 'mentions', 'none']) pick.append(Object.assign(el('option', '', def[v]), { value: v }));
    pick.value = chat.notify ?? '';
    pick.addEventListener('change', () => void patch({ notify: pick.value || null }));
    lab.append(pick);
    body.append(lab);
  }
  if (chat.kind === 'community') body.append(members(chat));
  if (view.code) {
    const code = el('input', 'msgs-code');
    code.readOnly = true;
    code.value = view.code;
    code.setAttribute('aria-label', t('Community code'));
    body.append(el('span', 'small', t('Community code (anyone with it can join):')), code);
  }
  if (chat.kind === 'community' && chat.status === 'active' && (chat.role === 'host' || chat.role === 'mod')) {
    body.append(btn(t('Make a new code'), 'ghost small', async () => {
      if (!(await ask(t('Make a new code? The old one stops working for newcomers.')))) return;
      const r = await ctx.api(`/messages/communities/${chat.id}/code`, { method: 'POST', body: {} }).catch((err) => (say(err.message), null));
      if (r?.pending) say(t('Asked the host for a new code.'));
      await loadChat(chat.id);
    }));
  }
  for (const r of view.reports ?? []) body.append(el('p', 'small msgs-report', t('Reported by {name}: {why}', { name: r.by, why: r.why || '—' }) + (r.text ? ` “${r.text}”` : '')));
  const endLabel = chat.status === 'ended' ? t('Remove this chat') : chat.kind === 'direct' ? t('Unlink') : chat.role === 'host' ? t('Close the community') : t('Leave');
  body.append(btn(endLabel, 'ghost small danger-text', async () => {
    if (!(await ask(chat.status === 'ended' ? t('Remove this chat and its history from this server?') : t('{what}? The keys for this link are deleted on both servers.', { what: endLabel })))) return;
    const keepIt = chat.status === 'ended' ? false : await ask(t('Keep the history on this server? (OK keeps it, Cancel removes it)'));
    try {
      await ctx.api(`/messages/chats/${chat.id}?history=${keepIt ? 'keep' : 'remove'}`, { method: 'DELETE' });
      if (!keepIt) open = '';
      await loadMessages();
    } catch (err) {
      say(err.message);
    }
  }));
  d.append(body);
  return d;
}
function members(chat) {
  const box = el('div', 'msgs-members');
  box.append(el('span', 'small', t('Members')));
  for (const m of view.members) {
    const row = el('div', 'msgs-member');
    row.append(el('span', '', m.name + (m.role === 'host' ? ` (${t('creator')})` : m.role === 'mod' ? ` (${t('moderator')})` : '')));
    const acts = el('span', 'msgs-acts');
    const mod = async (action) => {
      if ((action === 'kick' || action === 'ban') && !(await ask(action === 'ban' ? t('Ban {name}? Their server can’t join again with any code.', { name: m.name }) : t('Remove {name}? They can join again with the code.', { name: m.name })))) return;
      try {
        await ctx.api(`/messages/communities/${chat.id}/members/${m.id}`, { method: 'POST', body: { action } });
        await loadChat(chat.id);
      } catch (err) {
        say(err.message);
      }
    };
    const self = m.id === view.me;
    if (chat.status === 'active' && !self) {
      acts.append(btn(t('Message privately'), 'ghost small', async () => {
        try {
          await ctx.api(`/messages/communities/${chat.id}/intro`, { method: 'POST', body: { member: m.id } });
          say(t('Asked {name}. The chat starts when they accept.', { name: m.name }));
        } catch (err) {
          say(err.message);
        }
      }));
    }
    if (chat.role === 'host' && m.role !== 'host') acts.append(btn(m.role === 'mod' ? t('Not a moderator') : t('Make moderator'), 'ghost small', () => void mod(m.role === 'mod' ? 'unmod' : 'mod')));
    if ((chat.role === 'host' && m.role !== 'host') || (chat.role === 'mod' && m.role === 'member')) acts.append(btn(t('Remove'), 'ghost small', () => void mod('kick')), btn(t('Ban'), 'ghost small danger-text', () => void mod('ban')));
    row.append(acts);
    box.append(row);
  }
  return box;
}
function bubble(chat, m) {
  const b = el('div', `msgs-msg${m.mine ? ' mine' : ''}`);
  if (chat.kind === 'community' && !m.mine) b.append(el('span', 'msgs-author small', m.author));
  if (m.deleted) b.append(el('span', 'muted small', t('Message deleted')));
  else {
    if (m.text) b.append(el('p', 'msgs-text', m.text));
    if (m.file) {
      const url = `/api/messages/chats/${encodeURIComponent(chat.id)}/m/${encodeURIComponent(m.id)}/file`;
      if (m.file.type.startsWith('image/')) {
        const img = el('img', 'msgs-img');
        img.src = url;
        img.alt = m.file.name;
        img.loading = 'lazy';
        b.append(img);
      } else {
        const a = el('a', 'msgs-file', `📎 ${m.file.name}`);
        a.href = url;
        a.download = m.file.name;
        b.append(a);
      }
    }
  }
  const meta = el('span', 'msgs-meta muted small', time(m.at) + (m.editedAt ? ` · ${t('edited')}` : ''));
  if (m.mine && !m.deleted) meta.append(` · ${m.state === 'queued' ? t('waiting to send') : m.state === 'failed' ? t('not sent') : m.readAt ? t('read') : t('sent')}`);
  b.append(meta);
  if (!m.deleted && chat.status === 'active') {
    const acts = el('span', 'msgs-acts');
    if (m.mine) {
      acts.append(btn(t('Edit'), 'linkish small', () => void editMsg(chat, m)), btn(t('Delete'), 'linkish small', async () => {
        if (!(await ask(t('Delete this message for everyone?')))) return;
        await ctx.api(`/messages/chats/${encodeURIComponent(chat.id)}/m/${encodeURIComponent(m.id)}`, { method: 'DELETE' }).catch((err) => say(err.message));
        await loadChat(chat.id);
      }));
    } else if (chat.kind === 'community' && chat.role !== 'host') {
      acts.append(btn(t('Report'), 'linkish small', async () => {
        const why = window.prompt(t('Why are you reporting it? (the community’s creator sees this)')) ?? null;
        if (why === null) return;
        await ctx.api(`/messages/chats/${encodeURIComponent(chat.id)}/m/${encodeURIComponent(m.id)}/report`, { method: 'POST', body: { why } }).then(() => say(t('Reported to the creator.')), (err) => say(err.message));
      }));
    }
    // Forwarding to her is a choice: a new chat opens with the text in the box, not sent.
    if (m.text && ctx.askHer) acts.append(btn(t('Ask Sara about this'), 'linkish small', () => ctx.askHer(`“${m.text}” (${m.mine ? t('my message') : t('a message from {name}', { name: m.author })})\n\n`)));
    b.append(acts);
  }
  return b;
}
async function editMsg(chat, m) {
  const text = window.prompt(t('Edit your message'), m.text);
  if (text === null || !text.trim()) return;
  await ctx.api(`/messages/chats/${encodeURIComponent(chat.id)}/m/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: { text } }).catch((err) => say(err.message));
  await loadChat(chat.id);
}
function composer(chat) {
  const f = el('div', 'msgs-compose');
  const box = el('textarea', 'msgs-input');
  box.rows = 2;
  box.maxLength = 4000;
  box.placeholder = t('Write a message');
  box.setAttribute('aria-label', t('Write a message'));
  const file = el('input');
  file.type = 'file';
  file.hidden = true;
  file.accept = 'image/jpeg,image/png,image/webp,image/gif,application/pdf,.txt,.md,.csv';
  let picked = null;
  const chip = el('span', 'muted small msgs-chip');
  file.addEventListener('change', () => {
    picked = file.files?.[0] ?? null;
    chip.textContent = picked ? `📎 ${picked.name}` : '';
  });
  const send = async () => {
    const text = box.value.trim();
    if (!text && !picked) return;
    let body = { text };
    if (picked) {
      if (picked.size > (list?.limits?.fileMB ?? 5) * 1024 * 1024) return say(t('Files can be up to {n} MB.', { n: list?.limits?.fileMB ?? 5 }));
      const data = await new Promise((ok) => {
        const r = new FileReader();
        r.onload = () => ok(String(r.result).split(',')[1] ?? '');
        r.readAsDataURL(picked);
      });
      body = { text, file: { name: picked.name, data } };
    }
    try {
      await ctx.api(`/messages/chats/${chat.id}/send`, { method: 'POST', body });
      box.value = '';
      picked = null;
      file.value = '';
      chip.textContent = '';
      await loadChat(chat.id);
      $('#msgs-chat .msgs-input')?.focus();
    } catch (err) {
      say(err.message);
    }
  };
  enterSend(box, () => void send());
  box.addEventListener('input', () => {
    if (Date.now() - typingAt < 4000) return;
    typingAt = Date.now();
    void ctx.api(`/messages/chats/${chat.id}/typing`, { method: 'POST', body: {} }).catch(() => undefined);
  });
  const attach = btn(t('Attach'), 'ghost small', () => file.click());
  attach.setAttribute('aria-label', t('Attach a picture or file'));
  f.append(box, file, el('div', 'msgs-compose-row'));
  f.lastChild.append(attach, chip, btn(t('Send'), 'small', () => void send()));
  return f;
}
