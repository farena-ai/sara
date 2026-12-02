// T205: Settings → Discord → Servers. Her bot can be in many servers; each one may get its own setup
// (answer people there or not, her name / @everyone, which channels, her role there, web lookups for
// people's questions). A server without its own setup follows the main switches. Saved with the page
// (saveDiscord sends collectServers()); the server checks every value again (cleanServers).
import { t } from './naming.js';

const $ = (sel) => document.querySelector(sel);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const ROLE_MAX = 1500;
/** id → { id, name, present, channels, setup } (setup = the saved entry, or null). */
let rows = new Map();

const TRI = () => [
  ['', t('Like the main switch')],
  ['on', t('Yes')],
  ['off', t('No')],
];

function triSelect(value) {
  const s = el('select');
  for (const [v, label] of TRI()) s.append(new Option(label, v));
  s.value = value === true || value === 'on' ? 'on' : value === false || value === 'off' ? 'off' : '';
  return s;
}

function labelled(text, control, tip) {
  const l = el('label', 'dcs-field');
  l.append(el('span', '', text));
  if (tip) {
    const b = el('button', 'tip', '?');
    b.type = 'button';
    b.dataset.tip = tip;
    l.append(' ', b);
  }
  l.append(control);
  return l;
}

const ownSetup = (s) => Boolean(s && (s.answer || s.answerName !== undefined || s.answerEveryone !== undefined || s.channelIds?.length || s.role || s.webLookups));

function chipText(r) {
  if (!r.present) return t("She's no longer in this server");
  return ownSetup(r.setup) ? t('Own setup') : t('Follows the main switches');
}

function renderRow(r) {
  const s = r.setup ?? {};
  const box = el('details', 'dcs-server');
  box.dataset.id = r.id;
  const sum = el('summary', 'room-row');
  const mid = el('span', 'room-row-mid');
  mid.append(el('span', 'room-name', r.name || t('Server {id}', { id: r.id.slice(-4) })));
  sum.append(mid);
  const chip = el('span', `room-chip${ownSetup(s) ? ' on' : ''}${r.present ? '' : ' left'}`, chipText(r));
  sum.append(chip);
  box.append(sum);

  const body = el('div', 'dcs-body room-settings');
  const answer = triSelect(s.answer);
  answer.dataset.k = 'answer';
  body.append(labelled(t('Answer people here'), answer, t('Yes: she answers people in this server even with the main switch off. No: she stays quiet here (you can still work with her if owners may use her tools in servers).')));
  const name = triSelect(s.answerName);
  name.dataset.k = 'answerName';
  body.append(labelled(t('Her name works without the @'), name));
  const every = triSelect(s.answerEveryone);
  every.dataset.k = 'answerEveryone';
  body.append(labelled(t('Answer @everyone and @here'), every));

  const role = el('textarea');
  role.dataset.k = 'role';
  role.rows = 4;
  role.maxLength = ROLE_MAX;
  role.placeholder = t('e.g. You are the guild helper here. Answer questions about the game, raids and guild events, keep it friendly and short, and point people to the officers for anything about ranks.');
  role.value = s.role ?? '';
  body.append(labelled(t('Her role here'), role, t('What she is in this server and how to act. It adds to her own rules and never replaces them: she still keeps your private things out and says she is an AI if asked.')));

  const chans = el('fieldset', 'dcs-channels');
  chans.append(el('legend', '', t('Channels')));
  const picked = new Set(s.channelIds ?? []);
  if (r.channels.length) {
    chans.append(el('p', 'muted small', t('None ticked: every channel she can see. Threads follow their channel.')));
    const list = el('div', 'dcs-chan-list');
    for (const c of r.channels) {
      const l = el('label', 'row');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.value = c.id;
      cb.checked = picked.has(c.id);
      l.append(cb, ` #${c.name || c.id}`);
      list.append(l);
      picked.delete(c.id);
    }
    // Saved channels that are gone (or not seen yet) stay picked, so saving doesn't drop them.
    for (const id of picked) {
      const l = el('label', 'row');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.value = id;
      cb.checked = true;
      l.append(cb, ` ${t('channel {id}', { id: id.slice(-4) })}`);
      list.append(l);
    }
    chans.append(list);
  } else {
    const ids = el('input');
    ids.dataset.k = 'channelIds';
    ids.spellcheck = false;
    ids.placeholder = t('e.g. 123456789012345678');
    ids.value = (s.channelIds ?? []).join(', ');
    chans.append(labelled(t('Only these channels (IDs, leave empty for all)'), ids));
  }
  body.append(chans);

  const look = el('label', 'row');
  const lookCb = el('input');
  lookCb.type = 'checkbox';
  lookCb.dataset.k = 'webLookups';
  lookCb.checked = Boolean(s.webLookups);
  const lookTip = el('button', 'tip', '?');
  lookTip.type = 'button';
  lookTip.dataset.tip = t('Off by default. When someone here asks a question, {brand} runs one web search with your search setup first and gives her the results to read. People still get no tools. Each search counts against your search plan.');
  look.append(lookCb, ` ${t('Look things up on the web for people’s questions')} `, lookTip);
  body.append(look);

  const acts = el('div', 'room-actions');
  const reset = el('button', 'ghost', t('Use the main switches'));
  reset.type = 'button';
  reset.addEventListener('click', () => {
    rows.set(r.id, { ...r, setup: null });
    box.replaceWith(renderRow(rows.get(r.id)));
    $('#dc-server-list')?.dispatchEvent(new Event('input', { bubbles: true }));
  });
  acts.append(reset);
  body.append(acts);
  box.append(body);
  // The chip follows what is on the form.
  body.addEventListener('input', () => {
    const now = readRow(box);
    chip.textContent = r.present ? (ownSetup(now) ? t('Own setup') : t('Follows the main switches')) : t("She's no longer in this server");
    chip.classList.toggle('on', ownSetup(now));
  });
  body.addEventListener('change', () => body.dispatchEvent(new Event('input')));
  return box;
}

function readRow(box) {
  const id = box.dataset.id;
  const r = rows.get(id);
  const v = (k) => box.querySelector(`[data-k="${k}"]`);
  const tri = (k) => (v(k).value === 'on' ? true : v(k).value === 'off' ? false : undefined);
  const ticked = [...box.querySelectorAll('.dcs-chan-list input[type=checkbox]:checked')].map((c) => c.value);
  const typed = v('channelIds') ? v('channelIds').value.split(/[\s,]+/).filter(Boolean) : [];
  return {
    id,
    ...(r?.name ? { name: r.name } : {}),
    ...(v('answer').value ? { answer: v('answer').value } : {}),
    ...(tri('answerName') !== undefined ? { answerName: tri('answerName') } : {}),
    ...(tri('answerEveryone') !== undefined ? { answerEveryone: tri('answerEveryone') } : {}),
    ...(ticked.length || typed.length ? { channelIds: [...ticked, ...typed] } : {}),
    ...(v('role').value.trim() ? { role: v('role').value.trim() } : {}),
    ...(v('webLookups').checked ? { webLookups: true } : {}),
  };
}

/** The list to save: servers with their own setup only (the server drops the rest too). */
export function collectServers() {
  const list = $('#dc-server-list');
  if (!list) return undefined;
  return [...list.querySelectorAll('details.dcs-server')].map(readRow).filter(ownSetup);
}

/** Fills the Servers card from GET /bridges/discord (guilds she is in, saved setups, the invite link). */
export function renderServers(dc) {
  const list = $('#dc-server-list');
  if (!list) return;
  const open = new Set([...list.querySelectorAll('details.dcs-server[open]')].map((d) => d.dataset.id));
  rows = new Map();
  for (const g of dc.guilds ?? []) rows.set(g.id, { id: g.id, name: g.name, present: true, channels: g.channels ?? [], setup: null });
  for (const s of dc.servers ?? []) {
    const r = rows.get(s.id);
    if (r) r.setup = s;
    else rows.set(s.id, { id: s.id, name: s.name ?? '', present: false, channels: [], setup: s });
  }
  list.replaceChildren();
  for (const r of rows.values()) {
    const row = renderRow(r);
    if (open.has(r.id)) row.open = true;
    list.append(row);
  }
  const empty = $('#dc-server-empty');
  if (empty) {
    empty.hidden = rows.size > 0;
    empty.textContent = dc.running ? t('Her bot isn’t in any server yet. Use the link above to add it to one.') : t('Connect the bot to see the servers it is in.');
  }
  const invite = $('#dc-invite');
  if (invite) {
    invite.hidden = !dc.invite;
    if (dc.invite) invite.href = dc.invite;
  }
  const none = $('#dc-invite-none');
  if (none) none.hidden = Boolean(dc.invite);
}
