// T62: Settings → Connections → Email and calendar / Gmail and Calendar: which of the person's
// accounts another companion may use. T88: every companion has her own accounts; while another
// companion is open these pages connect hers, and this block says so and lists the main
// companion's accounts shared with her. On the main companion's pages it is "Share with": per
// account, each other companion or all of them (default: not shared). Saved at once; the server
// enforces it (src/companion-access.ts, src/companion-accounts.ts). Text only (textContent), never HTML.
import { t } from './naming.js';
import { api, el, tip } from './setup-card.js';

const BOX = { 'ab-mail': '#cacc-mail', 'ab-google': '#cacc-google', 'ab-home': '#cacc-home', 'ab-github': '#cacc-github', 'co-phone': '#cacc-phone' };
// T88: pages with nothing of the person's to share (her own key or line only).
const OWN_ONLY = new Set(['ab-github', 'co-phone']);

function check(label, on, save, disabled = false) {
  const row = el('label', 'row cacc-row');
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = Boolean(on);
  cb.disabled = disabled;
  cb.dataset.nodirty = '';
  cb.addEventListener('change', () => void save(cb));
  row.append(cb, el('span', '', label));
  return row;
}

function status(msg) {
  const p = el('p', 'muted small cacc-msg', msg);
  p.setAttribute('role', 'status');
  return p;
}

function saver(box, page) {
  return async (cb, body) => {
    cb.disabled = true;
    try {
      render(box, page, await api('/companion-access', { method: 'PUT', body: body() }), t('Saved.'));
    } catch (err) {
      cb.checked = !cb.checked;
      cb.disabled = false;
      const p = box.querySelector('.cacc-msg');
      if (p) p.textContent = err.message;
    }
  };
}

/** The main companion's page: "Share with" each other companion, or all of them. */
function renderMain(box, page, v, msg) {
  const cs = v.companions ?? [];
  const items = OWN_ONLY.has(page) ? [] : page === 'ab-home' ? (v.home?.connected ? [{ kind: 'home', label: t('Home Assistant'), share: v.shares?.home }] : []) : page === 'ab-mail' ? v.mail.map((m) => ({ kind: 'mail', id: m.id, label: m.address, share: v.shares?.mail?.[m.id] })) : [
    ...(v.google.connected ? [{ kind: 'google', label: t('Google Calendar, Docs and Sheets, and calendars added by link'), share: v.shares?.google }] : []),
    ...(v.spotify.connected ? [{ kind: 'spotify', label: t('Spotify'), share: v.shares?.spotify }] : []),
  ];
  if (!cs.length || !items.length) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  box.hidden = false;
  const h = el('h3', '', t('Share with'));
  h.append(document.createTextNode(' '), tip(t("Each companion has her own accounts. Tick who else may use one of {name}'s accounts, for example your own calendar. Nothing is shared unless you tick it. Saved at once.", { name: v.name })));
  const kids = [h];
  const save = saver(box, page);
  for (const it of items) {
    const share = it.share ?? { with: [], all: false };
    const group = el('div', 'cacc-share');
    group.append(el('p', 'small cacc-what', it.label));
    const base = { kind: it.kind, ...(it.id ? { id: it.id } : {}) };
    for (const c of cs) {
      const on = share.with.includes(c.id);
      group.append(check(c.name, on || share.all, (cb) => save(cb, () => ({ share: { ...base, with: cb.checked ? [...new Set([...share.with, c.id])] : share.with.filter((x) => x !== c.id) } })), share.all));
    }
    group.append(check(t('All companions'), share.all, (cb) => save(cb, () => ({ share: { ...base, all: cb.checked } }))));
    kids.push(group);
  }
  if (page === 'ab-google') kids.push(el('p', 'muted small', t('Her Gmail is ticked per mailbox under Email and calendar.')));
  kids.push(status(msg));
  box.replaceChildren(...kids);
}

/** Another companion's page: these are her own accounts; the person's accounts shared with her. */
function renderOther(box, page, v, msg) {
  box.hidden = false;
  const own = v.own ?? { mail: 0, google: false, spotify: false };
  const none = page === 'ab-mail' ? !own.mail : page === 'ab-home' ? !own.home : page === 'ab-github' ? !own.github : page === 'co-phone' ? !own.phone : !own.google && !own.spotify;
  const kids = [
    el('p', 'small cacc-own', t("These are {name}'s own accounts. What you connect while {name} is open is hers alone, and her tools read and send only from her own accounts and the ones shared with her.", { name: v.name })),
  ];
  const NONE = {
    'ab-mail': () => t('{name} has no mailbox of her own yet. Connect her own mail with the buttons on this page.', { name: v.name }),
    'ab-google': () => t('{name} has no Google or Spotify account of her own yet. Connect her own with the buttons on this page.', { name: v.name }),
    'ab-home': () => t('{name} has no Home Assistant of her own yet. Connect her own on this page, or share yours below.', { name: v.name }),
    'ab-github': () => t('{name} has no GitHub token of her own yet. Add her own on this page.', { name: v.name }),
    'co-phone': () => t('{name} has no phone line of her own yet. Set up her own number below; two companions never share one number.', { name: v.name }),
  };
  if (none) kids.push(el('p', 'muted small', NONE[page]()));
  if (OWN_ONLY.has(page)) {
    kids.push(status(msg));
    box.replaceChildren(...kids);
    return;
  }
  const h = el('h3', '', t("{main}'s accounts shared with {name}", { main: v.mainName ?? '', name: v.name }));
  h.append(document.createTextNode(' '), tip(t('Accounts that are truly yours, like your own calendar, can be shared with her. Nothing is shared unless you tick it. Saved at once.')));
  kids.push(h);
  const save = saver(box, page);
  const all = v.all ?? { mail: [], google: false, spotify: false };
  if (page === 'ab-home') {
    const label = t('Home Assistant');
    if (!v.home?.connected && !v.access.home) kids.push(el('p', 'muted small', t('Not connected yet.')));
    else kids.push(check(all.home ? `${label} · ${t('Shared with all companions')}` : label, all.home || v.access.home, (cb) => save(cb, () => ({ home: cb.checked })), Boolean(all.home)));
  } else if (page === 'ab-mail') {
    if (!v.mail.length) kids.push(el('p', 'muted small', t('No mailbox is connected yet.')));
    for (const m of v.mail) {
      const forAll = all.mail.includes(m.id);
      kids.push(check(forAll ? `${m.address} · ${t('Shared with all companions')}` : m.address, forAll || v.access.mail.includes(m.id), (cb) => save(cb, () => ({ mail: cb.checked ? [...new Set([...v.access.mail, m.id])] : v.access.mail.filter((x) => x !== m.id) })), forAll));
    }
  } else {
    const g = t('Google Calendar, Docs and Sheets, and calendars added by link');
    kids.push(check(all.google ? `${g} · ${t('Shared with all companions')}` : g, all.google || v.access.google, (cb) => save(cb, () => ({ google: cb.checked })), all.google));
    kids.push(check(all.spotify ? `${t('Spotify')} · ${t('Shared with all companions')}` : t('Spotify'), all.spotify || v.access.spotify, (cb) => save(cb, () => ({ spotify: cb.checked })), all.spotify));
    kids.push(el('p', 'muted small', t('Her Gmail is ticked per mailbox under Email and calendar.')));
  }
  kids.push(status(msg));
  box.replaceChildren(...kids);
}

function render(box, page, v, msg = '') {
  if (v.main || !v.access) renderMain(box, page, v, msg);
  else renderOther(box, page, v, msg);
}

/** Fills the block on the mail or Google page. */
export async function loadCompanionAccess(page) {
  const box = document.querySelector(BOX[page] ?? '');
  if (!box) return;
  try {
    render(box, page, await api('/companion-access'));
  } catch {
    box.hidden = true;
  }
}
