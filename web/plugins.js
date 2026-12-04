// Phase 98 (ST3): Settings → Skills & tools → Plugins (docs/design/STAPLES.md §6.11, docs/PLUGINS.md).
// A card per plugin: name, version, which companions it is on for, the fence chip, the last thing it
// did, and a ⋯ menu (settings, log, check for updates, roll back, remove). Add a plugin: a .zip, a
// git address or a folder on the server, then the review card (the shared proposal card): every
// permission in plain words, riskiest first, the scan, the files and the hash, and where the server
// can't fence plugins in, the "I trust this plugin's author" tick. In the chat: plugin notes and
// cards, labelled with the plugin's name. Nothing a plugin sends is ever used as markup or script.
import { serverText, t } from './naming.js';
import { icon } from './icons.js';
import { overflowMenu, emptyState } from './tidy.js';
import { proposalCard } from './proposal-card.js';
import { reviewNotices } from './plugin-notice.js';
import { loadNativeDiscovery } from './addons-discovery.js';

const $ = (sel) => document.querySelector(sel);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function btn(label, cls, onClick) {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', () => void onClick(b));
  return b;
}
async function api(path, opts = {}) {
  const raw = opts.raw !== undefined;
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? 'GET',
    headers: raw ? { 'content-type': 'application/zip' } : opts.body !== undefined ? { 'content-type': 'application/json' } : {},
    body: raw ? opts.raw : opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(serverText(data, `HTTP ${res.status}`)), { status: res.status });
  return data;
}
const enc = encodeURIComponent;
const lang = () => document.documentElement.lang || 'en';

// The review card's lines (src/plugins/manifest.ts permissionLines), in the app's language.
const PERM = {
  'Can reach {host}': (p) => t('Can reach {host}', p),
  'Can ask her to use {tool} (asks you first)': (p) => t('Can ask her to use {tool} (asks you first)', p),
  'Can use her model up to {n} times a day (billed to you)': (p) => (p.n === 1 ? t('Can use her model once a day (billed to you)', p) : t('Can use her model up to {n} times a day (billed to you)', p)),
  'Can read your main workspace (read only)': () => t('Can read your main workspace (read only)'),
  'Can read the notes about you that other apps may see (read only)': () => t('Can read the notes about you that other apps may see (read only)'),
  'Carries chats with her for {bridge}': (p) => t('Carries chats with her for {bridge}', p),
  'Can send and receive pictures and files in its chats': () => t('Can send and receive pictures and files in its chats'),
  "Sees what you write before each reply (it can add a note for her, it can't change her rules)": () => t("Sees what you write before each reply (it can add a note for her, it can't change her rules)"),
  'Sees each step before it runs (it can stop it or make it ask you, never let it through)': () => t('Sees each step before it runs (it can stop it or make it ask you, never let it through)'),
  "Sees each step's result (it can add a card under it)": () => t("Sees each step's result (it can add a card under it)"),
  "Sees each reply after it's sent (it can add a card or a note of its own)": () => t("Sees each reply after it's sent (it can add a card or a note of its own)"),
  'Is told when your to-dos, reminders or notes change (what changed, not what they say)': () => t('Is told when your to-dos, reminders or notes change (what changed, not what they say)'),
  'Is told when a background job starts or ends': () => t('Is told when a background job starts or ends'),
  'Gets the webhooks you send to it': () => t('Gets the webhooks you send to it'),
  'Is told when a card on a board moves': () => t('Is told when a card on a board moves'),
  'Runs every day at {at}': (p) => t('Runs every day at {at}', p),
  'Runs every {n} days at {at}': (p) => (p.n === 1 ? t('Runs every day at {at}', p) : t('Runs every {n} days at {at}', p)),
  'Runs every hour': () => t('Runs every hour'),
  'Runs every {n} hours': (p) => (p.n === 1 ? t('Runs every hour', p) : t('Runs every {n} hours', p)),
  'Runs every {n} minutes': (p) => (p.n === 1 ? t('Runs every minute', p) : t('Runs every {n} minutes', p)),
  'Adds a tool: {tool} (asks you first)': (p) => t('Adds a tool: {tool} (asks you first)', p),
  'Can show cards (text, a picture and buttons, never its own code)': () => t('Can show cards (text, a picture and buttons, never its own code)'),
  'Has its own settings: {names}': (p) => t('Has its own settings: {names}', p),
  'Keeps its own files in its own folder': () => t('Keeps its own files in its own folder'),
  // Phase 117 (BRIDGES3 P1): sockets Sara holds for it.
  'Connects to a program on this computer at the address and port you give it in {setting}': (p) => t('Connects to a program on this computer at the address and port you give it in {setting}', p),
  'Connects to a program on this computer at the address you give it in {setting} (ports {ports})': (p) => t('Connects to a program on this computer at the address you give it in {setting} (ports {ports})', p),
  'Connects to the server you give it in {setting} (ports {ports}, always encrypted)': (p) => t('Connects to the server you give it in {setting} (ports {ports}, always encrypted)', p),
  // Phase 122 (WHATSAPP §4.13): a bridge hook Sara checks and hands over.
  'Receives messages from Meta at a public web address Sara gives it': () => t('Receives messages from Meta at a public web address {brand} gives it'),
  'Receives messages from Microsoft Teams at a public web address Sara gives it (Sara checks Microsoft’s signature first)': () => t('Receives messages from Microsoft Teams at a public web address {brand} gives it ({brand} checks Microsoft’s signature first)'),
  // G14: Google Chat's hook (Sara checks Google's token for his project number).
  'Receives messages from Google Chat at a public web address Sara gives it (Sara checks Google’s signature first)': () => t('Receives messages from Google Chat at a public web address {brand} gives it ({brand} checks Google’s signature first)'),
  'Is woken by its app on your network; checks every message with that app before reading it': () => t('Is woken by its app on your network; checks every message with that app before reading it'),
  // EC1: a named public domain (Slack) and her approvals as buttons in its chats.
  'Connects to {domain} and its subdomains (ports {ports}, always encrypted)': (p) => t('Connects to {domain} and its subdomains (ports {ports}, always encrypted)', p),
  'Shows her requests for your OK in its chats, with Allow and Deny (only you can answer)': () => t('Shows her requests for your OK in its chats, with Allow and Deny (only you can answer)'),
};
export const permText = (l) => (PERM[l.key] ? PERM[l.key](l.params ?? {}) : l.key);
const lines = (ls) => (ls ?? []).map((l) => ({ id: l.id, text: permText(l), risk: l.risk }));

/** A plugin's own words in the app's language (its manifest's i18n, English fallback). */
const own = (i18n, text) => i18n?.[lang()]?.[text] ?? text;

const FENCE = {
  bwrap: () => t('Fenced in (bubblewrap)'),
  seatbelt: () => t('Fenced in (macOS sandbox)'),
  'node-only': () => t('Not fenced in'),
};
const STATE = {
  ready: () => t('Running'),
  starting: () => t('Starting'),
  waiting: () => t('Restarting after a crash'),
  crashed: () => t('Stopped: it kept crashing'),
  stopped: () => t('Off'),
};

let state = { plugins: [], companions: [], waiting: [], jobs: [], fence: 'node-only' };
let pending = null;
let editing = null;
let focusPlugin = null;

function focusInstalled() {
  if (!focusPlugin) return;
  const card = document.querySelector(`[data-installed-plugin="${CSS.escape(focusPlugin)}"]`);
  if (!card) return;
  card.scrollIntoView({ block: 'center' });
  card.focus();
  focusPlugin = null;
}

function status(text) {
  const s = $('#plg-status');
  if (s) s.textContent = text ?? '';
}

export async function loadPlugins() {
  const box = $('#plg-list');
  if (!box) return;
  try {
    state = await api('/plugins');
  } catch (err) {
    $('#plg-off').hidden = false;
    $('#plg-off').textContent = err.status === 403 || err.status === 404 ? t('Plugins are off on this server.') : err.message;
    $('#plg-add').hidden = true;
    $('#plg-discovery')?.replaceChildren();
    box.replaceChildren();
    return;
  }
  $('#plg-off').hidden = true;
  $('#plg-add').hidden = false;
  // PL2c (N14): the page no longer opens on the amber box; each review card says it (N13). The note
  // stays for plugins added from outside Sara (a .zip, git or a folder), which no one at Sara checked.
  $('#plg-fence-note').hidden = state.fence !== 'node-only' || !(state.plugins ?? []).some((p) => p.origin && p.origin !== 'builtin' && p.origin !== 'store');
  renderWaiting();
  renderList();
  focusInstalled();
  await renderBuiltin();
  await loadNativeDiscovery(addCandidate);
}

// ---------- Phase 117 (P3): plugins that come with Sara ----------

const CHAT_APP_PAGE = { email: 'co-email', signal: 'co-signal', whatsapp: 'co-whatsapp', matrix: 'co-matrix', imessage: 'co-imessage', slack: 'co-slack', teams: 'co-teams' };
async function renderBuiltin() {
  const box = $('#plg-builtin');
  if (!box) return;
  let list = [];
  try {
    ({ builtin: list } = await api('/plugins/builtin'));
  } catch {
    list = [];
  }
  $('#plg-builtin-head').hidden = !list.length;
  box.replaceChildren(
    ...list.map((b) => {
      const card = el('article', 'skl-card plg-card');
      const head = el('div', 'plg-head');
      const title = el('div', 'plg-title');
      title.append(el('strong', '', `${b.name} ${b.version}`), el('span', 'skl-desc', b.description));
      // T119: tested with stand-in servers, not yet in one real chat on that service (src/plugins/untried.ts).
      if (b.untried) title.append(el('span', 'muted small', t('Not yet tried for real')));
      head.append(title);
      const row = el('div', 'add-row');
      // PL2c (N14): a chat app that comes with Sara is set up on its own page, not here (one door).
      if (CHAT_APP_PAGE[b.id] && !b.updateAvailable) {
        const go = btn(t('Set up in Apps and services → {name}', { name: b.name }), 'ghost', () => {
          location.hash = `#view=settings:${CHAT_APP_PAGE[b.id]}`;
        });
        if (b.installed) row.append(el('span', 'muted small', t('Added ({version})', { version: b.installedVersion })), ' ');
        row.append(go);
      } else if (!b.installed) row.append(btn(t('Add {name}', { name: b.name }), '', () => addBuiltin(b.id)));
      else if (b.updateAvailable) row.append(btn(t('Update available: {version}', { version: b.version }), '', () => addBuiltin(b.id)));
      else row.append(el('span', 'muted small', t('Added ({version})', { version: b.installedVersion })));
      card.append(head, row);
      return card;
    }),
  );
}

/** Stages a plugin that comes with Sara and shows the normal review card (nothing is installed by this). */
export async function addBuiltin(id) {
  openAdd();
  // It comes with Sara: no source to pick, straight to its card.
  for (const sel of ['#pla-sources', '#pla-zip-row', '#pla-look-row']) if ($(sel)) $(sel).hidden = true;
  $('#pla-status').textContent = t('Reading it…');
  try {
    pending = await api('/plugins/install', { method: 'POST', body: { builtin: id } });
    $('#pla-status').textContent = '';
    renderReview();
  } catch (err) {
    $('#pla-status').textContent = err.message;
  }
}

/** Local candidates keep the ordinary untrusted stage/review/approval flow. */
export async function addCandidate(id) {
  openAdd();
  for (const sel of ['#pla-sources', '#pla-zip-row', '#pla-look-row']) if ($(sel)) $(sel).hidden = true;
  $('#pla-status').textContent = t('Reading it…');
  try {
    pending = await api('/plugins/install', { method: 'POST', body: { candidate: id } });
    $('#pla-status').textContent = '';
    renderReview();
  } catch (err) {
    $('#pla-status').textContent = err.message;
  }
}

function renderWaiting() {
  const box = $('#plg-waiting');
  box.replaceChildren(
    ...state.waiting.map((w) =>
      proposalCard({
        title: t('{plugin} asks her to: {what}', { plugin: w.name, what: w.summary }),
        source: t('From a plugin'),
        why: [t('A plugin asked for this on its own. Nothing runs until you say yes; it waits 10 minutes.')],
        body: [el('pre', 'prop-args small', JSON.stringify(w.args, null, 2))],
        buttons: [
          { label: t('Allow once'), onClick: (b) => void decideCall(w, true, b) },
          { label: t("Don't"), cls: 'ghost', onClick: (b) => void decideCall(w, false, b) },
        ],
      }),
    ),
  );
  // H_EXEC: jobs running now, each with Stop.
  for (const j of state.jobs ?? []) {
    box.append(
      proposalCard({
        title: t('{plugin} is running: {what}', { plugin: j.name, what: j.command }),
        source: t('From a plugin'),
        why: [t('It runs in a disposable copy and is deleted afterwards; nothing is written to your workspace.')],
        buttons: [{ label: t('Stop'), cls: 'ghost', onClick: (b) => void stopJob(j, b) }],
      }),
    );
  }
  $('#plg-waiting-head').hidden = !state.waiting.length && !(state.jobs ?? []).length;
}

async function stopJob(j, b) {
  b.disabled = true;
  try {
    await api(`/plugins/${enc(j.plugin)}/jobs/${enc(j.id)}`, { method: 'POST', body: {} });
  } catch (err) {
    status(err.message);
  }
  await loadPlugins();
}

async function decideCall(w, approved, b) {
  b.disabled = true;
  try {
    await api(`/plugins/${enc(w.plugin)}/calls/${enc(w.id)}`, { method: 'POST', body: { approved } });
  } catch (err) {
    status(err.message);
  }
  await loadPlugins();
}

function chip(text, cls = '') {
  return el('span', `skl-chip${cls ? ` ${cls}` : ''}`, text);
}

function lastLine(p) {
  const a = p.lastActivity;
  if (!a) return t('Nothing yet');
  const when = new Date(a.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return t('Last: {what} · {when}', { what: a.detail.slice(0, 120), when });
}

function renderList() {
  const box = $('#plg-list');
  // Empty: the empty state carries the one Add a plugin button, so the top one hides (no second copy).
  const top = document.querySelector('#plg-add')?.closest('.add-row');
  if (top) top.hidden = !state.plugins.length;
  if (!state.plugins.length) {
    box.replaceChildren(emptyState({ icon: 'puzzle', text: t('No plugins yet. Add one to give her a new ability without changing {brand} itself.'), action: { label: t('Add a plugin'), run: () => document.querySelector('#plg-add')?.click() }, howto: true }));
    return;
  }
  box.replaceChildren(...state.plugins.map(pluginCard));
}

function pluginCard(p) {
  const card = el('article', `skl-card plg-card${p.status !== 'installed' ? ' off' : ''}`);
  card.dataset.installedPlugin = p.id;
  card.tabIndex = -1;
  const head = el('div', 'plg-head');
  const ic = el('span', 'skl-icon');
  ic.append(icon('tool'));
  const title = el('div', 'plg-title');
  title.append(el('strong', '', `${p.name} ${p.version}`), el('span', 'skl-desc', own(p.i18n, p.description)));
  const more = el('button', 'ghost skl-more', '⋯');
  more.type = 'button';
  more.dataset.moreId = `plg-${p.id}`;
  more.setAttribute('aria-label', t('More for {name}', { name: p.name }));
  const menu = el('div', 'tidy-items');
  menu.hidden = true;
  menu.append(
    btn(t('Settings and log'), 'ghost', () => openSettings(p)),
    btn(t('Check for updates'), 'ghost', () => updateCheck(p)),
    ...(p.canRollback ? [btn(t('Go back to {version}', { version: p.prevVersion }), 'ghost', () => rollback(p))] : []),
    btn(t('Remove'), 'ghost danger-text', () => remove(p)),
  );
  overflowMenu(more, menu);
  head.append(ic, title, more, menu);
  card.append(head);
  const chips = el('div', 'skl-chips');
  chips.append(chip(FENCE[p.fenced]?.() ?? p.fenced, p.fenced === 'node-only' ? 'warn' : ''));
  if (p.status === 'crashed') chips.append(chip(t('Switched off: it kept crashing'), 'bad'));
  if (p.status === 'disabled' && p.statusNote === 'changed') chips.append(chip(t('Switched off: its files changed'), 'bad'));
  // Phase 124: the Sara Store pulled it (the store's reason, shown as plain text).
  if (p.status === 'disabled' && STORE_PULLED.test(String(p.statusNote ?? ''))) chips.append(chip(t('Pulled from the {brand} Store: {reason}', { reason: p.statusNote.replace(STORE_PULLED, '') }), 'bad'));
  if (p.origin === 'builtin') chips.append(chip(t('Comes with {brand}'), 'muted'));
  else if (p.origin === 'candidate') chips.append(chip(t('Local workflow candidate'), 'warn'));
  else if (p.author) chips.append(chip(t('By {who}', { who: p.author }), 'muted'));
  card.append(chips);
  const on = el('div', 'plg-companions');
  for (const c of p.companions) {
    const row = el('label', 'plg-on');
    const sw = el('span', 'skl-switch');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = c.on;
    input.disabled = p.status === 'disabled' && p.statusNote === 'changed';
    input.setAttribute('aria-label', t('On for {name}', { name: c.name }));
    input.addEventListener('change', () => void setOn(p, c.id, input.checked, input));
    sw.append(input, el('span', 'skl-knob'));
    row.append(sw, el('span', '', c.on ? t('On for {name}', { name: c.name }) : t('Off for {name}', { name: c.name })), el('span', 'muted small', c.on ? (STATE[c.state]?.() ?? c.state) : ''));
    on.append(row);
  }
  card.append(on, el('p', 'muted small plg-last', lastLine(p)));
  return card;
}

async function setOn(p, companion, on, input) {
  input.disabled = true;
  try {
    await api(`/plugins/${enc(p.id)}/enable`, { method: 'POST', body: { companion, on } });
    status(on ? t('{name} is on. It starts in a moment.', { name: p.name }) : t('{name} is off.', { name: p.name }));
  } catch (err) {
    status(err.message);
  }
  await loadPlugins();
}

async function updateCheck(p) {
  status(t('Looking for a new version…'));
  try {
    const r = await api(`/plugins/${enc(p.id)}/update-check`, { method: 'POST', body: {} });
    if (r.upToDate) return status(t('{name} {version} is up to date.', { name: p.name, version: r.version }));
    status('');
    openAdd();
    pending = r;
    renderReview();
  } catch (err) {
    status(err.message);
  }
}

async function rollback(p) {
  if (!confirm(t('Go back to {name} {version}?', { name: p.name, version: p.prevVersion }))) return;
  try {
    await api(`/plugins/${enc(p.id)}/rollback`, { method: 'POST', body: {} });
    status(t('Went back to {version}.', { version: p.prevVersion }));
  } catch (err) {
    status(err.message);
  }
  await loadPlugins();
}

async function remove(p) {
  if (!confirm(t('Remove {name}? Its files, its own data and its saved keys are deleted.', { name: p.name }))) return;
  try {
    await api(`/plugins/${enc(p.id)}`, { method: 'DELETE' });
    status(t('{name} was removed.', { name: p.name }));
  } catch (err) {
    status(err.message);
  }
  await loadPlugins();
}

// ---------- Add a plugin and the review card ----------

export function openAdd() {
  pending = null;
  $('#pla-url').value = '';
  $('#pla-path').value = '';
  $('#pla-file').value = '';
  $('#pla-review').replaceChildren();
  $('#pla-status').textContent = '';
  $('#pla-cancel').hidden = false;
  for (const sel of ['#pla-sources', '#pla-look-row']) if ($(sel)) $(sel).hidden = false;
  pickSource('zip');
  $('#plugin-add').showModal();
}

function pickSource(kind) {
  for (const b of document.querySelectorAll('#pla-sources .pick-card')) b.setAttribute('aria-checked', String(b.dataset.kind === kind));
  $('#pla-zip-row').hidden = kind !== 'zip';
  $('#pla-url-row').hidden = kind !== 'git';
  $('#pla-folder-row').hidden = kind !== 'folder';
  $('#pla-sources').dataset.kind = kind;
}

async function lookAtIt(b) {
  const kind = $('#pla-sources').dataset.kind;
  const st = $('#pla-status');
  st.textContent = t('Reading it…');
  b.disabled = true;
  try {
    if (kind === 'zip') {
      const f = $('#pla-file').files?.[0];
      if (!f) throw new Error(t('Choose a .zip file first.'));
      pending = await api(`/plugins/install?name=${enc(f.name)}`, { method: 'POST', raw: await f.arrayBuffer() });
    } else if (kind === 'git') pending = await api('/plugins/install', { method: 'POST', body: { url: $('#pla-url').value.trim() } });
    else pending = await api('/plugins/install', { method: 'POST', body: { path: $('#pla-path').value.trim() } });
    st.textContent = '';
    renderReview();
  } catch (err) {
    st.textContent = err.message;
  } finally {
    b.disabled = false;
  }
}

function kb(n) {
  return n < 1024 ? (n === 1 ? t('1 byte') : t('{n} bytes', { n })) : t('{n} KB', { n: Math.round(n / 102.4) / 10 });
}

/** Phase 124: the store strip on a review card, by trust level. */
const STORE_STRIP = {
  'first-party': () => t('From the {brand} Store · Made by the {brand} team'),
  reviewed: () => t('From the {brand} Store · Reviewed by the {brand} team'),
  community: () => t('From the {brand} Store · Not reviewed by people yet'),
};
/** Phase 124: how a plugin's note starts when the store switched it off (src/store/client.ts PULLED_NOTE). */
// Any product name: notes saved before the rename say "The Sara Store" (T126).
const STORE_PULLED = /^The \S+ Store pulled this: /;

/** The review card for the staged plugin (install, or an update: short when nothing new is asked). */
export function reviewCard(r, opts = {}) {
  const m = r.manifest;
  const i18n = m.i18n;
  const title = r.kind === 'update' ? (r.short ? t('{name} {version}: same permissions', { name: m.name, version: m.version }) : t('{name} {version} asks for more', { name: m.name, version: m.version })) : t('Add {name} {version}?', { name: m.name, version: m.version });
  // PL2c (N13): Sara's own plugins get one calm line instead of the amber boxes (plugin-notice.js).
  const notes = reviewNotices(r);
  const chips = [{ text: notes.calm ? t('No sandbox here') : FENCE[r.fence]?.() ?? r.fence, cls: notes.amberChip ? 'warn' : '' }, ...(m.license ? [{ text: m.license }] : []), ...(r.current ? [{ text: t('Now: {version}', { version: r.current.version }) }] : [])];
  const why = [own(i18n, m.description)];
  // Phase 124 (SARA_STORE.md §6.1): the files match a version in the verified Sara Store list.
  if (r.origin?.kind === 'candidate') {
    why.unshift(t('Local workflow candidate · not a signed store release'));
    if (r.store) why.push(t('These exact files also match a verified store entry; this installation remains a local candidate.'));
  } else if (r.store) why.push(STORE_STRIP[r.store.trust]?.() ?? STORE_STRIP.community());
  if (r.builtin) why.push(t('Comes with {brand} · made by the {brand} team'));
  else if (m.author) why.push(t('By {who}', { who: m.author }));
  const warn = notes.warn;
  const body = [];
  if (notes.calm) body.push(el('p', 'muted small plg-calm', notes.calm));
  if (!r.short) {
    const files = el('details', 'skl-body-box');
    files.append(el('summary', '', r.files.length === 1 ? t('1 file, {size}', { size: kb(r.size) }) : t('{n} files, {size}', { n: r.files.length, size: kb(r.size) })));
    const ul = el('ul', 'skl-files');
    for (const f of r.files) {
      const li = el('li', 'skl-file');
      li.append(el('code', '', f.path), el('span', 'muted small', kb(f.size)));
      ul.append(li);
    }
    files.append(ul, el('p', 'muted small plg-sha', t('Fingerprint (sha256): {sha}', { sha: r.sha })));
    body.push(files);
    if (m.homepage) {
      const a = el('a', 'small', t('Its home page'));
      a.href = m.homepage;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      body.push(a);
    }
  }
  if (r.needsTrust) {
    const row = el('label', 'row plg-trust');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.id = 'pla-trust';
    row.append(box, el('span', '', t("I trust this plugin's author")));
    body.push(row);
  }
  return proposalCard({
    title,
    source: t('A plugin'),
    chips,
    why,
    can: lines(r.short ? [] : r.lines),
    added: r.added,
    warn,
    body,
    buttons: opts.buttons ?? [],
  });
}

function renderReview() {
  const box = $('#pla-review');
  // The card has its own Cancel; the window's one is for before a card is shown.
  $('#pla-cancel').hidden = Boolean(pending);
  if (!pending) return box.replaceChildren();
  box.replaceChildren(
    reviewCard(pending, {
      buttons: [
        { label: pending.kind === 'update' ? t('Update') : t('Install'), onClick: (b) => void approve(b) },
        { label: t('Cancel'), cls: 'ghost', onClick: () => void cancelAdd() },
      ],
    }),
  );
}

async function approve(b) {
  if (!pending) return;
  const trust = $('#pla-trust')?.checked === true;
  if (pending.needsTrust && !trust) {
    $('#pla-status').textContent = t("Tick \"I trust this plugin's author\" first.");
    return;
  }
  b.disabled = true;
  try {
    await api(`/plugins/${enc(pending.manifest.id)}/approve`, { method: 'POST', body: { review: pending.id, trust } });
    status(pending.kind === 'update' ? t('{name} was updated.', { name: pending.manifest.name }) : t('{name} was added. It is off until you switch it on for a companion.', { name: pending.manifest.name }));
    pending = null;
    $('#plugin-add').close();
  } catch (err) {
    $('#pla-status').textContent = err.message;
  } finally {
    b.disabled = false;
  }
  await loadPlugins();
}

async function cancelAdd() {
  if (pending) await api(`/plugins/install/${enc(pending.id)}`, { method: 'DELETE' }).catch(() => {});
  pending = null;
  $('#plugin-add').close();
}

// ---------- A plugin's settings and log ----------

async function openSettings(p) {
  editing = p;
  $('#pls-heading').textContent = p.name;
  const pick = $('#pls-companion');
  pick.replaceChildren(...state.companions.map((c) => Object.assign(el('option', '', c.name), { value: c.id })));
  $('#pls-status').textContent = '';
  $('#plugin-settings').showModal();
  await renderSettings();
  await renderLog();
}

function tipButton(text) {
  const b = el('button', 'tip', '?');
  b.type = 'button';
  b.dataset.tip = text;
  b.setAttribute('aria-label', text);
  return b;
}

async function renderSettings() {
  const p = editing;
  const box = $('#pls-fields');
  let v;
  try {
    v = await api(`/plugins/${enc(p.id)}/settings?companion=${enc($('#pls-companion').value)}`);
  } catch (err) {
    box.replaceChildren(el('p', 'muted small', err.message));
    return;
  }
  const rows = v.settings.map((s) => {
    const label = el('label', s.type === 'switch' ? 'row plg-field' : 'plg-field');
    const name = el('span', '', own(p.i18n, s.label));
    let input;
    if (s.type === 'choice') {
      input = document.createElement('select');
      for (const c of s.choices) input.append(Object.assign(el('option', '', own(p.i18n, c)), { value: c }));
      input.value = String(s.value ?? '');
    } else {
      input = document.createElement('input');
      input.type = s.type === 'switch' ? 'checkbox' : s.type === 'number' ? 'number' : s.type === 'secret' ? 'password' : 'text';
      if (s.type === 'switch') input.checked = s.value === true;
      else if (s.type === 'secret') {
        input.placeholder = s.set ? t('Saved (type to replace)') : t('Not set');
        input.autocomplete = 'off';
      } else input.value = s.value ?? '';
      if (s.type === 'number') {
        if (s.min !== undefined) input.min = String(s.min);
        if (s.max !== undefined) input.max = String(s.max);
      }
    }
    input.dataset.key = s.key;
    input.dataset.type = s.type;
    input.dataset.nodirty = '';
    if (s.type === 'switch') label.append(input, name, tipButton(own(p.i18n, s.tip)));
    else {
      const head = el('span', 'plg-field-name');
      head.append(name, tipButton(own(p.i18n, s.tip)));
      label.append(head, input);
    }
    return label;
  });
  // Phase 122: settings marked `advanced` fold under *Advanced* (any plugin may use it).
  const adv = v.settings.map((s, i) => (s.advanced ? rows[i] : null)).filter(Boolean);
  if (adv.length) {
    const det = el('details', 'plg-advanced');
    det.append(el('summary', '', t('Advanced')), ...adv);
    for (const a of adv) rows.splice(rows.indexOf(a), 1);
    rows.push(det);
  }
  if (v.bridge) {
    const chats = el('label', 'plg-field');
    const ci = document.createElement('input');
    ci.id = 'pls-bridge-chats';
    ci.value = v.bridge.ownerChats.join(', ');
    ci.dataset.nodirty = '';
    const chatsHead = el('span', 'plg-field-name');
    chatsHead.append(el('span', '', t('Your own chat ids')), tipButton(t('Chats listed here are you: she answers as she does in the app. Find the id in the chat service; separate several with commas.')));
    chats.append(chatsHead, ci);
    const others = el('label', 'row plg-field');
    const oi = document.createElement('input');
    oi.type = 'checkbox';
    oi.id = 'pls-bridge-others';
    oi.checked = v.bridge.others;
    const mailish = v.bridge.threads === true;
    if (mailish) others.append(oi, el('span', '', t('Let other people email her')), tipButton(t('Off by default. When on, people you allow get her as an AI: no tools, nothing private, nothing sexual, the AI notice first. Everyone else is ignored.')));
    else others.append(oi, el('span', '', t('Let other people talk to her there')), tipButton(t('Off: chats that are not yours are ignored. On: other people get her partner chat: no tools, no memory, the AI notice first.')));
    rows.push(chats, others);
    // Phase 117 part B: who "other people" means (the allow-list; part A had it in the API only).
    if (v.bridge.link || v.bridge.places) {
      const al = el('label', 'plg-field');
      const ta = document.createElement('textarea');
      ta.id = 'pls-bridge-allow';
      ta.rows = 3;
      ta.value = (v.bridge.allow ?? []).join('\n');
      ta.dataset.nodirty = '';
      ta.spellcheck = false;
      ta.placeholder = mailish ? t('kim@example.com or @example.com, one per line') : t('One id per line');
      const ah = el('span', 'plg-field-name');
      if (mailish) ah.append(el('span', '', t('People who may email her')), tipButton(t('One address or @domain per line. Their email must pass their provider\'s sender check. Mail from anyone else is never answered and never reaches her.')));
      else ah.append(el('span', '', t('People who may talk to her')), tipButton(t('One id per line. Empty: anyone who writes to her gets her partner chat (when Let other people talk to her is on).')));
      al.append(ah, ta);
      rows.push(al);
    }
    // Phase 117 (contract v1.2): groups as rooms.
    if (v.bridge.places) {
      rows.push(switchRow('pls-bridge-work', v.bridge.workInGroups, t('Owners can use her tools in groups'), t('When you call her in a Signal group, she can use her tools there. Others in the group still only get chat. Files she shares there ask you first.')));
      rows.push(switchRow('pls-bridge-names', v.bridge.nameCalls, t('Answer when her name is said in a group'), t("She answers when her name is said in a group, not only when she's mentioned or replied to.")));
    }
  }
  if (!rows.length) rows.push(el('p', 'muted small', t('This plugin has no settings.')));
  box.replaceChildren(...rows);
  $('#pls-save').hidden = !v.settings.length && !v.bridge;
  const more = $('#pls-bridge');
  if (more) {
    more.replaceChildren();
    if (v.bridge && (v.bridge.link || v.bridge.places)) await renderBridgePanel(more, p, v);
  }
}

function switchRow(id, on, label, tip) {
  const row = el('label', 'row plg-field');
  const i = document.createElement('input');
  i.type = 'checkbox';
  i.id = id;
  i.checked = on === true;
  i.dataset.nodirty = '';
  row.append(i, el('span', '', label), tipButton(tip));
  return row;
}

// ---------- Phase 117: linking, the status chip, Test, a changed safety number, groups ----------

const BRIDGE_STATE = {
  ok: () => t('Connected'),
  connecting: () => t('Connecting'),
  paused: () => t('Paused (Nothing leaves this computer)'),
  error: () => t('Needs a look'),
  off: () => t('Off'),
  stopped: () => t('Off'),
};

/** The ✕ icon button (no "Close" text buttons). */
function xButton(label, onClick) {
  const b = el('button', 'ghost icon-x', '✕');
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.title = label;
  b.addEventListener('click', () => void onClick(b));
  return b;
}

/** G14: her address for Google Chat (the app's HTTP endpoint URL), made when her project number is saved. */
async function renderGoogleChatAddress(box, companion) {
  const s = await api(`/plugins/googlechat/setup?companion=${enc(companion)}`).catch(() => null);
  if (!s) return;
  const h = el('div', 'plg-field-name');
  h.append(el('h3', '', t('Her address for Google Chat')), tipButton(t('In the Google Cloud console: Google Chat API → Configuration → Connection settings → HTTP endpoint URL, and Authentication audience: Project number.')));
  box.append(h);
  if (s.endpoint) {
    const row = el('p', 'small');
    const code = el('code', 'plg-sha', s.endpoint);
    row.append(code, ' ', btn(t('Copy'), 'ghost', () => void navigator.clipboard?.writeText(s.endpoint).catch(() => undefined)));
    box.append(row);
  } else box.append(el('p', 'muted small', s.hookPath ? t('Google Chat must reach her at a public https address: give this server one first (your own domain, or Tailscale Funnel).') : t('Save her Google Cloud project number first; her address appears here.')));
  if (s.lastCall) box.append(el('p', 'muted small', t('Google Chat last called her: {when}', { when: new Date(s.lastCall).toLocaleString() })));
}

async function renderBridgePanel(box, p, v) {
  const companion = $('#pls-companion').value;
  let view;
  try {
    view = await api(`/plugins/${enc(p.id)}/bridge?companion=${enc(companion)}`);
  } catch (err) {
    box.replaceChildren(el('p', 'muted small', err.message));
    return;
  }
  const head = el('div', 'card-head');
  const chipEl = el('span', 'status-chip', BRIDGE_STATE[view.state]?.() ?? view.state);
  chipEl.dataset.state = view.state === 'ok' ? 'ok' : view.state === 'error' || view.state === 'paused' ? 'warn' : '';
  chipEl.setAttribute('role', 'status');
  const h = el('h3', '', t('Connection'));
  head.append(h, chipEl);
  box.append(head);
  if (view.detail) box.append(el('p', 'muted small', view.detail));
  const today = view.today ?? { in: 0, out: 0, skipped: {} };
  const ignored = Object.values(today.skipped ?? {}).reduce((n, x) => n + x, 0);
  box.append(el('p', 'muted small', t('Today: {in} received, {out} sent, {ignored} ignored', { in: today.in, out: today.out, ignored })));
  // A changed safety number: his owner powers there are paused until he says it's him.
  for (const c of view.identityChanged ?? []) {
    const warn = el('div', 'skl-warn small plg-identity');
    warn.append(el('p', '', t('Your safety number changed. Until you confirm it, she treats messages from this chat like anyone else\'s: no tools, no memory.')), el('p', 'plg-sha', t('Before: {old}', { old: c.old })), el('p', 'plg-sha', t('Now: {new}', { new: c.new ?? '' })));
    const row = el('div', 'add-row');
    row.append(
      btn(t("It's me"), '', async () => {
        await api(`/plugins/${enc(p.id)}/identity`, { method: 'POST', body: { companion, chat: c.chat, action: 'confirm' } }).catch((err) => status(err.message));
        await renderSettings();
      }),
      btn(t('Unlink'), 'ghost', async () => {
        await api(`/plugins/${enc(p.id)}/identity`, { method: 'POST', body: { companion, chat: c.chat, action: 'unlink' } }).catch((err) => status(err.message));
        await renderSettings();
      }),
    );
    warn.append(row);
    box.append(warn);
  }
  if (v.bridge.link) {
    const lh = el('div', 'plg-field-name');
    lh.append(el('h3', '', t('Your own chat')), tipButton(t("Gives a code for 10 minutes. Send it to her from your own Signal (or as the subject of an email from your own address). That's how she knows which chat is you.")));
    box.append(lh);
    const linked = el('ul', 'plg-linked');
    for (const id of view.linked ?? []) {
      const li = el('li', 'plg-linked-row');
      li.append(el('code', 'plg-sha', id), xButton(t('Unlink {who}', { who: id }), async () => {
        await api(`/plugins/${enc(p.id)}/link/${enc(id)}?companion=${enc(companion)}`, { method: 'DELETE' }).catch((err) => status(err.message));
        await renderSettings();
      }));
      linked.append(li);
    }
    if (!(view.linked ?? []).length) linked.append(el('li', 'muted small', t('Not linked yet')));
    const codeLine = el('p', 'plg-code', '');
    codeLine.setAttribute('role', 'status');
    const row = el('div', 'add-row');
    row.append(
      btn(t('Link my {app}', { app: p.name }), '', async (b) => {
        b.disabled = true;
        try {
          const r = await api(`/plugins/${enc(p.id)}/link`, { method: 'POST', body: { companion } });
          codeLine.textContent = v.bridge.threads ? t('Send her an email from your own address with the subject Link {code}. The code works for 10 minutes.', { code: r.code }) : t('Send /link {code} to her from your own {app}. The code works for 10 minutes.', { code: r.code, app: p.name });
        } catch (err) {
          codeLine.textContent = err.message;
        } finally {
          b.disabled = false;
        }
      }),
      btn(t('Test'), 'ghost', async (b) => {
        b.disabled = true;
        steps.replaceChildren(el('li', 'muted small', t('Checking…')));
        try {
          const r = await api(`/plugins/${enc(p.id)}/test`, { method: 'POST', body: { companion } });
          steps.replaceChildren(...r.steps.map((x) => el('li', x.ok ? 'plg-step ok' : 'plg-step bad', `${x.ok ? '✓' : '✗'} ${x.label}${x.fix ? ` · ${x.fix}` : ''}`)));
        } catch (err) {
          steps.replaceChildren(el('li', 'muted small', err.message));
        } finally {
          b.disabled = false;
        }
      }),
    );
    const steps = el('ul', 'plg-steps');
    box.append(linked, row, codeLine, steps);
  }
  if (v.bridge.threads) renderSenderCheck(box, p, view, companion);
  if (p.id === 'googlechat') await renderGoogleChatAddress(box, companion);
  if (v.bridge.places && v.bridge.groups?.length) {
    const gh = el('div', 'plg-field-name');
    gh.append(el('h3', '', t('Groups')), tipButton(t("She answers in this group when she's called. Groups you're not in start off, so nobody can add her to a group and use her.")));
    box.append(gh);
    for (const g of v.bridge.groups) {
      const row = el('div', 'plg-on');
      const sw = el('span', 'skl-switch');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = g.on;
      input.setAttribute('aria-label', t('Answer here: {group}', { group: g.title }));
      input.addEventListener('change', () => void api(`/plugins/${enc(p.id)}/group`, { method: 'POST', body: { companion, chat: g.key, on: input.checked } }).catch((err) => status(err.message)));
      sw.append(input, el('span', 'skl-knob'));
      row.append(sw, el('span', '', g.title), btn(t('Leave this group'), 'ghost small', async () => {
        if (!confirm(t('Leave {group}? She stops reading and answering there.', { group: g.title }))) return;
        await api(`/plugins/${enc(p.id)}/leave`, { method: 'POST', body: { companion, chat: g.key } }).catch((err) => status(err.message));
        await renderSettings();
      }));
      box.append(row);
    }
  }
}

// ---------- Phase 117 part B: the email sender check ----------

function renderSenderCheck(box, p, view, companion) {
  if (view.ownerUnaligned) box.append(el('p', 'skl-warn small', t("Today an email from your address didn't pass your mail provider's sender check, so she didn't act on it. If it was you, press Check my sender.")));
  const head = el('div', 'plg-field-name');
  head.append(el('h3', '', t('Check my sender')), tipButton(t('Send her any email from your own address. Sara learns how your provider signs its checks, so a forged email from "you" can\'t use her tools.')));
  box.append(head);
  box.append(el('p', 'muted small', view.authserv ? t('Your mail provider signs its checks as {id} ✓', { id: view.authserv }) : t('Not learned yet: link your address first, or press Check my sender.')));
  const out = el('div', 'plg-steps');
  out.setAttribute('role', 'status');
  const row = el('div', 'add-row');
  row.append(btn(t('Check my sender'), 'ghost', async (b) => {
    b.disabled = true;
    out.replaceChildren(el('p', 'muted small', t('Send her any email from your own address now. Waiting up to 10 minutes…')));
    try {
      const r = await api(`/plugins/${enc(p.id)}/check-sender`, { method: 'POST', body: { companion } });
      if (!r.got) out.replaceChildren(el('p', 'muted small', t('No email from your address arrived in 10 minutes.')));
      else if (!r.headers.length) out.replaceChildren(el('p', 'skl-warn small', t("Your provider doesn't record sender checks, so emails from you can't be trusted for tools.")));
      else
        out.replaceChildren(
          ...r.headers.map((h) => {
            const line = el('div', 'add-row');
            line.append(el('span', 'small', `${h.authserv}: ${h.result === 'aligned' ? t('passed') : t('did not pass')}`));
            if (h.authserv && h.result === 'aligned')
              line.append(btn(t('Use this'), '', async () => {
                await api(`/plugins/${enc(p.id)}/check-sender`, { method: 'POST', body: { companion, use: h.authserv } }).catch((err) => status(err.message));
                await renderSettings();
              }));
            return line;
          }),
        );
    } catch (err) {
      out.replaceChildren(el('p', 'muted small', err.message));
    } finally {
      b.disabled = false;
    }
  }));
  box.append(row, out);
}

// Phase 117 / PL2a: Settings → Connections → Apps and services → Signal and Email are guided setup cards now (web/signal.js,
// web/email.js); their settings button opens the same window as here.
/** The plugin's settings and log window, for the Signal and Email pages. */
export async function openPluginSettings(p) {
  if (!state.companions.length) state = await api('/plugins').catch(() => state);
  await openSettings(p);
}

async function saveSettings(b) {
  const p = editing;
  const extraBridge = $('#pls-bridge-work') ? { workInGroups: $('#pls-bridge-work').checked, nameCalls: $('#pls-bridge-names').checked } : {};
  const values = {};
  for (const i of document.querySelectorAll('#pls-fields [data-key]')) {
    const type = i.dataset.type;
    if (type === 'secret' && !i.value) continue;
    values[i.dataset.key] = type === 'switch' ? i.checked : type === 'number' ? Number(i.value) : i.value;
  }
  const allow = $('#pls-bridge-allow') ? { allow: $('#pls-bridge-allow').value.split(/[\s,]+/).filter(Boolean) } : {};
  const bridge = $('#pls-bridge-chats') ? { ownerChats: $('#pls-bridge-chats').value, others: $('#pls-bridge-others').checked, ...extraBridge, ...allow } : undefined;
  b.disabled = true;
  try {
    await api(`/plugins/${enc(p.id)}/settings`, { method: 'PUT', body: { companion: $('#pls-companion').value, values, ...(bridge ? { bridge } : {}) } });
    $('#pls-status').textContent = t('Saved. The plugin restarts with them.');
    await renderSettings();
  } catch (err) {
    $('#pls-status').textContent = err.message;
  } finally {
    b.disabled = false;
  }
}

const LOG_KIND = {
  hook: () => t('Hook'),
  tool: () => t('Tool'),
  call: () => t('Asked Sara'),
  denied: () => t('Refused'),
  crash: () => t('Crash'),
  timeout: () => t('Too slow'),
  log: () => t('Note'),
};

async function renderLog() {
  const box = $('#pls-log');
  try {
    const { log } = await api(`/plugins/${enc(editing.id)}/log`);
    if (!log.length) return box.replaceChildren(el('li', 'muted small', t('Nothing yet')));
    box.replaceChildren(
      ...log.slice(0, 100).map((r) => {
        const li = el('li', `plg-log-row ${r.kind}`);
        li.append(el('span', 'muted small', new Date(r.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })), el('span', `skl-chip${r.kind === 'denied' || r.kind === 'crash' ? ' bad' : r.kind === 'timeout' ? ' warn' : ' muted'}`, LOG_KIND[r.kind]?.() ?? r.kind), el('span', 'plg-log-text', r.detail));
        return li;
      }),
    );
  } catch (err) {
    box.replaceChildren(el('li', 'muted small', err.message));
  }
}

// ---------- In the chat ----------

/** A plugin's card (data only: title, lines, a picture from its own folder, a link, buttons). */
export function pluginResultCard(c, opts = {}) {
  const card = el('div', 'result-card plg-result');
  const head = el('div', 'plg-result-head');
  head.append(el('span', 'plg-from small', t('From {plugin}', { plugin: c.name })));
  if (c.title) head.append(el('strong', 'plg-result-title', c.title));
  card.append(head);
  if (c.image) {
    const img = document.createElement('img');
    img.className = 'plg-result-img';
    img.alt = '';
    img.loading = 'lazy';
    img.src = `/api/plugins/${enc(c.plugin)}/file?path=${enc(c.image)}`;
    card.append(img);
  }
  for (const l of c.lines ?? []) card.append(el('p', 'plg-result-line small', l));
  if (c.link) {
    const a = el('a', 'small', t('Open the link'));
    a.href = c.link;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    card.append(a);
  }
  if (c.buttons?.length) {
    const row = el('div', 'plg-result-buttons');
    for (const b of c.buttons) {
      row.append(
        btn(b.label, 'ghost', async (me) => {
          me.disabled = true;
          try {
            const r = await api(`/plugins/${enc(c.plugin)}/action`, { method: 'POST', body: { tool: b.tool, args: b.args ?? {}, companion: opts.companion } });
            card.after(r.card ? pluginResultCard(r.card, opts) : el('p', 'muted small plg-result-line', r.content));
          } catch (err) {
            card.after(el('p', 'muted small', err.message));
          } finally {
            me.disabled = false;
          }
        }),
      );
    }
    card.append(row);
  }
  return card;
}

/** A plugin's note or card posted after her reply (or from its schedule): labelled, never as her. */
export function pluginNotice(m) {
  const p = m.meta?.plugin ?? {};
  if (p.card) return pluginResultCard(p.card);
  const box = el('div', 'msg notice plg-note');
  box.append(el('span', 'plg-from small', t('From {plugin}', { plugin: p.name ?? t('a plugin') })), el('p', 'plg-note-text', p.note ?? m.content.replace(/^plugin:/, '')));
  return box;
}

/** The step line's words for what a plugin did ("Weather alerts added a note"). */
export function pluginStepWords(ev) {
  const p = { plugin: ev.name };
  if (ev.what === 'note') return t('{plugin} added a note', p);
  if (ev.what === 'asked') return t('{plugin} asked to check this step with you', p);
  if (ev.what === 'denied') return t('{plugin} stopped a step: {why}', { ...p, why: ev.text ?? '' });
  if (ev.what === 'card') return t('{plugin} added a card', p);
  if (ev.what === 'followup') return t('{plugin} added a note after her reply', p);
  if (ev.what === 'skipped') return t("{plugin} didn't answer in time (skipped)", p);
  if (ev.what === 'dropped') return t('{plugin} answered with something a plugin may not do (ignored)', p);
  return ev.name;
}

/** The plugin line on an approval card that a plugin asked for. */
export function pluginAskLine(plugin) {
  return el('p', 'plg-ask small', t('{plugin} asked to check this step with you: {why}', { plugin: plugin.name, why: plugin.reason }));
}

export function initPlugins() {
  if (!$('#plg-list')) return;
  document.addEventListener('sara:focus-plugin', (event) => {
    if (typeof event.detail !== 'string') return;
    focusPlugin = event.detail;
    // Navigation re-renders installed cards; focus follows that render as well.
    if (document.querySelector('.settings-page[data-page="ab-plugins"]:not([hidden])')) focusInstalled();
  });
  $('#plg-add').addEventListener('click', openAdd);
  for (const b of document.querySelectorAll('#pla-sources .pick-card')) b.addEventListener('click', () => pickSource(b.dataset.kind));
  $('#pla-look').addEventListener('click', (e) => void lookAtIt(e.currentTarget));
  $('#pla-cancel').addEventListener('click', () => void cancelAdd());
  $('#pls-companion').addEventListener('change', () => void renderSettings());
  $('#pls-save').addEventListener('click', (e) => void saveSettings(e.currentTarget));
  $('#pls-refresh').addEventListener('click', () => void renderLog());
}
