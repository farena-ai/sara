// T207 (18): the Read later page (#later), its Today tile and the share sheet's "Save to Read later".
// Links come from a chat ("save this for later"), this page, the phone's share button, the browser
// extension and /later in Telegram or Discord. Her summary is made from someone else's page: shown as
// text only. src/read-later.ts, src/routes/read-later.ts.
import { t } from './naming.js';
import { $, api, btn, el, say } from './track-kit.js';

let status = 'new';
let onChange = () => {};
let poll = 0;

/** Opens a saved link in a new tab (never this one), without telling the site where it came from. */
function linkTo(url, text, cls = '') {
  const a = el('a', cls, text);
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

function card(x) {
  const row = el('div', `lt-card is-${x.status}`);
  row.dataset.later = String(x.id);
  const head = el('div', 'lt-head');
  head.append(linkTo(x.url, x.title || x.site, 'lt-title'), el('span', 'muted small lt-site', x.site));
  row.append(head);
  if (x.fetch === 'pending') row.append(el('p', 'muted small', t('She is reading it…')));
  else if (x.fetch === 'failed') row.append(el('p', 'muted small lt-failed', t('She could not read this page. You can still open it.')));
  if (x.summary) row.append(el('p', 'small lt-summary', x.summary));
  if (x.note) row.append(el('p', 'muted small lt-note', x.note));
  const acts = el('div', 'hb-acts lt-acts');
  const mark = (to, label) => btn(label, 'ghost small', () => act(() => api(`/later/${x.id}`, { method: 'PATCH', body: { status: to } })));
  if (x.status === 'new') acts.append(mark('read', t('Mark read')), mark('archived', t('Archive')));
  else acts.append(mark('new', t('Back to new')));
  if (x.status === 'read') acts.append(mark('archived', t('Archive')));
  if (x.fetch === 'failed') acts.append(btn(t('Read again'), 'ghost small', () => act(() => api(`/later/${x.id}/retry`, { method: 'POST', body: {} }))));
  acts.append(btn(t('Remove'), 'ghost small danger', () => act(() => api(`/later/${x.id}`, { method: 'DELETE' }))));
  row.append(acts);
  return row;
}

async function act(fn) {
  try {
    await fn();
    await load();
    onChange();
  } catch (err) {
    say('#lt-status', err.message);
  }
}

async function load() {
  let r;
  try {
    r = await api(`/later?status=${status}`);
  } catch (err) {
    return say('#lt-status', err.message);
  }
  say('#lt-status', '');
  for (const b of document.querySelectorAll('.lt-tab')) {
    b.setAttribute('aria-pressed', String(b.dataset.lt === status));
    const n = r.counts?.[b.dataset.lt] ?? 0;
    b.textContent = `${{ new: t('New'), read: t('Read'), archived: t('Archived') }[b.dataset.lt]}${n ? ` (${n})` : ''}`;
  }
  const list = $('#lt-list');
  if (!r.items.length) list.replaceChildren(el('p', 'muted empty', status === 'new' ? t('Nothing waiting. Save a link above, or say “save this for later” in a chat.') : t('Nothing here yet.')));
  else list.replaceChildren(...r.items.map(card));
  // While a page is still being read, look again in a few seconds (only while the page is open).
  clearTimeout(poll);
  if (r.items.some((x) => x.fetch === 'pending') && $('#later')?.open) poll = setTimeout(() => void load(), 4000);
}

export async function openLater() {
  status = 'new';
  await load();
  const d = $('#later');
  if (d && !d.open) d.showModal();
}

/** Saves a link from anywhere in the app (the share sheet's offer, a chat). */
export async function saveForLater(url, via = 'app') {
  const r = await api('/later', { method: 'POST', body: { url, via } });
  onChange();
  return r.item;
}

/** Today tile: the newest unread links with her summary. */
export function renderLaterTile(p, tileHead) {
  const tile = $('#td-later');
  if (!tile) return;
  tile.hidden = !p;
  if (!p) return;
  tileHead?.(tile, t('Read later'));
  const ul = el('ul', 'td-biz lt-tile');
  for (const x of p.items) {
    const li = el('li', 'small lt-tile-item');
    li.append(linkTo(x.url, x.title || x.site, 'lt-tile-title'));
    if (x.summary) li.append(el('span', 'muted lt-tile-sum', x.summary));
    ul.append(li);
  }
  tile.querySelector('.td-body').replaceChildren(ul, btn(p.count > p.items.length ? t('All {n} links', { n: p.count }) : t('Open Read later'), 'ghost small', () => void openLater()));
}

/**
 * The share sheet opened a chat with a link in it: offer to keep the link in Read later instead of
 * (or as well as) asking her about it now. One small note under the message box; nothing is saved
 * until the person presses Save.
 */
export function offerFromShare(draft) {
  const url = /https?:\/\/[^\s<>"')\]]+/i.exec(String(draft ?? ''))?.[0]?.replace(/[.,;:!?]+$/, '');
  document.querySelector('.later-offer')?.remove();
  if (!url) return false;
  const box = el('div', 'later-offer');
  box.setAttribute('role', 'status');
  const words = el('span', 'small', t('Read it later instead?'));
  const keep = btn(t('Save to Read later'), 'small', async () => {
    keep.disabled = true;
    try {
      await saveForLater(url, 'share');
      words.textContent = t('Saved to Read later. She will sum it up.');
      keep.remove();
      setTimeout(() => box.remove(), 4000);
    } catch (err) {
      words.textContent = err.message;
      keep.disabled = false;
    }
  });
  box.append(words, keep, btn(t('No thanks'), 'ghost small', () => box.remove()));
  const host = $('#composer');
  if (host) host.before(box);
  else document.body.append(box);
  return true;
}

export function initReadLater(o = {}) {
  onChange = o.onChange ?? onChange;
  $('#open-later')?.addEventListener('click', () => {
    o.closeSidebar?.();
    void openLater();
  });
  $('#lt-add')?.addEventListener('click', async () => {
    const url = $('#lt-url').value.trim();
    if (!url) return say('#lt-status', t('Paste a link first.'));
    await act(() => saveForLater(url));
    $('#lt-url').value = '';
  });
  $('#lt-url')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('#lt-add').click();
    }
  });
  for (const b of document.querySelectorAll('.lt-tab')) {
    b.addEventListener('click', () => {
      status = b.dataset.lt;
      void load();
    });
  }
  $('#later')?.addEventListener('close', () => clearTimeout(poll));
}
