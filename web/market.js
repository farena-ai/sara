// U4.27 (docs/MARKETPLACE.md): Settings → Skills & tools → Get more → "Shared by friends". Browse a
// community's shelf (or a linked friend's), review exactly what an item does and this server's own
// checks, install only what was reviewed; share skills, templates, automations, team recipes and Store
// add-on links; rate, comment, report; the community's owner removes listings. Owner only.
import { serverText, t } from './naming.js';

const $ = (s) => document.querySelector(s);
const state = { places: [], installs: [], reports: [], items: null, place: '', held: [] };

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function btn(label, cls, onClick) {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}
async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? 'GET',
    headers: opts.body !== undefined ? { 'content-type': 'application/json' } : {},
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(serverText(j, res.statusText));
  return j;
}
const KIND = { skill: 'Skill', template: 'Template', automation: 'Automation', team: 'Team recipe', addon: 'Store add-on', worker: 'Worker' };
const kindLabel = (k) => t(KIND[k] ?? k);
const say = (sel, text) => {
  const s = $(sel);
  if (s) s.textContent = text;
};
const line = (l) => t(l.t, l.p);

/** Settings → Get more opened: places, installed items and reports. */
export async function loadMarket() {
  if (!$('#mk-list')) return;
  try {
    Object.assign(state, await api('/market'));
  } catch {
    state.places = [];
  }
  const sel = $('#mk-place');
  const keep = state.place || sel.value;
  sel.replaceChildren();
  for (const p of state.places) {
    const o = el('option', '', `${p.kind === 'community' ? t('Community') : t('Friend')}: ${p.title}`);
    o.value = p.id;
    sel.append(o);
  }
  $('#mk-empty').hidden = state.places.length > 0;
  $('#mk-browse').hidden = !state.places.length;
  $('#mk-share-box').hidden = !state.places.length;
  if (state.places.some((p) => p.id === keep)) sel.value = keep;
  state.place = sel.value;
  renderInstalled();
  renderReports();
  await renderHeld();
  if (state.place) await browse();
  await fillItems();
}

async function browse() {
  const list = $('#mk-list');
  $('#mk-review').hidden = true;
  list.replaceChildren(el('p', 'muted small sk-line', t('Loading…')));
  try {
    const { listings } = await api(`/market/places/${encodeURIComponent(state.place)}`);
    list.replaceChildren();
    if (!listings.length) list.append(el('p', 'muted small', t('Nothing shared here yet.')));
    for (const l of listings) list.append(card(l));
  } catch (err) {
    list.replaceChildren(el('p', 'muted small', err.message));
  }
}

function stars(r) {
  return r.n ? `★ ${r.avg} (${r.n})` : t('No ratings yet');
}
function card(l) {
  const c = el('article', 'mk-card');
  const head = el('div', 'mk-head');
  head.append(el('strong', '', l.title), el('span', 'mk-kind', kindLabel(l.kind)));
  c.append(head);
  c.append(el('p', 'muted small', t('Version {version} · by {author} · {stars}', { version: l.version, author: l.author, stars: stars(l.rating) })));
  if (l.description) c.append(el('p', 'small', l.description));
  const perms = [...(l.permissions?.tools ?? [])];
  if (perms.length) c.append(el('p', 'muted small', t('Tools: {tools}', { tools: perms.join(', ') })));
  for (const cm of l.comments ?? []) c.append(el('p', 'mk-comment small', `“${cm.text}” — ${cm.who} ${'★'.repeat(cm.stars)}`));
  const row = el('div', 'mk-actions');
  row.append(btn(l.kind === 'addon' ? t('Review the link') : l.kind === 'worker' ? t('Review and hire') : t('Review and install'), '', () => review(l)));
  row.append(btn(t('Rate'), 'ghost', () => rate(l)));
  const host = state.places.find((p) => p.id === state.place)?.host || state.place.startsWith('f:');
  if (l.mine || host) row.append(btn(l.mine ? t('Withdraw') : t('Remove'), 'ghost', () => remove(l)));
  if (!l.mine) row.append(btn(t('Report'), 'ghost', () => report(l)));
  c.append(row);
  return c;
}

async function review(l) {
  const box = $('#mk-review');
  box.hidden = false;
  box.replaceChildren(el('p', 'muted small', t('Checking it on this server…')));
  try {
    const { listing, check, safety } = await api('/market/review', { method: 'POST', body: { place: state.place, listing: l.id } });
    box.replaceChildren();
    box.append(el('strong', '', listing.kind === 'worker' ? t('What hiring “{title}” does', { title: listing.title }) : t('What installing “{title}” does', { title: listing.title })));
    const does = el('ul', 'mk-does');
    for (const d of check.doesLines) does.append(el('li', '', line(d)));
    box.append(does);
    if (!check.ok) {
      box.append(el('p', 'mk-bad small', t('This server’s checks found problems, so it can’t be installed:')));
      const ul = el('ul', 'mk-problems');
      for (const p of check.problemLines) ul.append(el('li', '', line(p)));
      box.append(ul);
    } else box.append(el('p', 'mk-ok small', t('Checked here: no secrets, no hard-limit tools, no protected settings, size within limits, tools present.')));
    // T212 P3: the safety review (what a bad item would try); blocked never installs, a caution needs the tick.
    const ack = safetyPanel(box, safety);
    box.append(el('p', 'muted small mk-hash', t('Content hash: {hash}', { hash: String(listing.hash).slice(0, 16) })));
    const row = el('div', 'mk-actions');
    if (check.ok && safety?.verdict !== 'blocked') {
      const go = btn(listing.kind === 'addon' ? t('Open in Get more') : listing.kind === 'worker' ? t('Hire') : t('Install'), '', () => install(listing, ack?.checked === true));
      if (ack) {
        go.disabled = true;
        ack.addEventListener('change', () => (go.disabled = !ack.checked));
      }
      row.append(go);
    }
    row.append(btn(t('Cancel'), 'ghost', () => (box.hidden = true)));
    box.append(row);
    box.scrollIntoView?.({ block: 'nearest' });
  } catch (err) {
    box.replaceChildren(el('p', 'mk-bad small', err.message));
  }
}

/** T212 P3: the safety review's verdict and findings; returns the "I read it" tick for a caution. */
function safetyPanel(box, safety) {
  if (!safety) return null;
  const wrap = el('div', `mk-safety mk-safety-${safety.verdict}`);
  const head = { ok: t('Safety review: nothing worrying found.'), caution: t('Safety review: read this before you install it.'), blocked: t('Safety review: blocked. It can’t be installed.') }[safety.verdict];
  wrap.append(el('strong', '', head));
  if (safety.findings.length) {
    const ul = el('ul', 'mk-findings');
    const sev = { high: t('Serious'), medium: t('Check'), low: t('Note') };
    for (const f of safety.findings) {
      const li = el('li', `mk-finding mk-sev-${f.severity}`);
      li.append(el('span', 'mk-sev', sev[f.severity] ?? f.severity), document.createTextNode(` ${line(f)}`));
      ul.append(li);
    }
    wrap.append(ul);
  }
  box.append(wrap);
  if (safety.verdict !== 'caution') return null;
  const lab = el('label', 'row mk-ack');
  const cb = el('input');
  cb.type = 'checkbox';
  lab.append(cb, el('span', '', t('I read the safety review and still want it')));
  box.append(lab);
  return cb;
}

async function install(listing, ack = false) {
  try {
    const r = await api('/market/install', { method: 'POST', body: { place: state.place, listing: listing.id, hash: listing.hash, ...(ack ? { ack: true } : {}) } });
    if (r.open) {
      const q = $('#sto-q');
      if (q) {
        q.value = r.open;
        q.dispatchEvent(new Event('input', { bubbles: true }));
        q.scrollIntoView?.({ block: 'center' });
      }
      $('#mk-review').hidden = true;
      return;
    }
    if (r.installed.kind === 'worker') {
      // V3.3: hired paused; one tap to Team → Workers that stay to look it over and turn it on.
      const box = $('#mk-review');
      box.replaceChildren(el('p', 'mk-ok small', t('Hired, paused. Look it over and turn it on in Team → Workers that stay.')), btn(t('Open Workers'), '', () => {
        document.querySelector('#settings')?.close?.();
        location.hash = '#view=team';
      }));
      await loadMarket();
      $('#mk-review').hidden = false;
      return;
    }
    say('#mk-review', r.installed.kind === 'automation' ? t('Installed, paused. Turn it on in Automations when you are ready.') : t('Installed. It starts on trial; you can switch it off in Skills.'));
    await loadMarket();
  } catch (err) {
    say('#mk-review', err.message);
  }
}

/** T212 P3: rate with five star buttons and an optional comment (in the review box, not a prompt). */
function rate(l, place = state.place) {
  const box = $('#mk-review');
  box.hidden = false;
  box.replaceChildren(el('strong', '', t('Rate “{title}”', { title: l.title })));
  let n = 0;
  const row = el('div', 'mk-stars');
  row.setAttribute('role', 'radiogroup');
  row.setAttribute('aria-label', t('Stars'));
  const marks = [];
  const paint = () => marks.forEach((b, i) => {
    b.textContent = i < n ? '★' : '☆';
    b.setAttribute('aria-checked', String(i + 1 === n));
  });
  for (let i = 1; i <= 5; i++) {
    const b = btn('☆', 'ghost mk-star', () => {
      n = i;
      paint();
      send.disabled = false;
    });
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', t('{n} of 5 stars', { n: i }));
    marks.push(b);
    row.append(b);
  }
  const comment = el('input', 'mk-comment-in');
  comment.maxLength = 300;
  comment.placeholder = t('A short comment (optional)');
  comment.setAttribute('aria-label', t('A short comment (optional)'));
  const send = btn(t('Send rating'), '', async () => {
    try {
      await api('/market/rate', { method: 'POST', body: { place, listing: l.id ?? l.listing, stars: n, comment: comment.value.trim() } });
      box.replaceChildren(el('p', 'mk-ok small', t('Thanks. Your rating is on the shelf.')));
      if (place === state.place) await browse();
    } catch (err) {
      say('#mk-status', err.message);
    }
  });
  send.disabled = true;
  box.append(row, comment, el('div', 'mk-actions'));
  box.lastChild.append(send, btn(t('Cancel'), 'ghost', () => (box.hidden = true)));
  paint();
  box.scrollIntoView?.({ block: 'nearest' });
}

/** T212 P3: listings held for his safety review (a member's item that was not clean, or reported twice). */
async function renderHeld() {
  const box = $('#mk-held');
  if (!box) return;
  try {
    state.held = (await api('/market/held')).held ?? [];
  } catch {
    state.held = [];
  }
  box.replaceChildren();
  box.hidden = !state.held.length;
  if (!state.held.length) return;
  box.append(el('strong', '', t('Waiting for your safety review')));
  for (const h of state.held) {
    const row = el('div', 'mk-inst mk-held-row');
    row.append(el('span', '', `${h.listing.title} · ${kindLabel(h.listing.kind)} · ${h.listing.author}`));
    const ul = el('ul', 'mk-findings');
    for (const f of h.safety.findings) ul.append(el('li', `mk-finding mk-sev-${f.severity}`, line(f)));
    for (const r of h.reports) ul.append(el('li', 'mk-finding mk-sev-low', t('{who} reported it: {why}', { who: r.who, why: r.why })));
    const acts = el('div', 'mk-actions');
    acts.append(
      btn(t('Put it back on the shelf'), 'ghost', async () => {
        await api(`/market/held/${encodeURIComponent(h.listing.id)}`, { method: 'POST', body: { ok: true } }).catch((e) => say('#mk-status', e.message));
        await loadMarket();
      }),
      btn(t('Remove'), 'ghost danger', async () => {
        await api(`/market/held/${encodeURIComponent(h.listing.id)}`, { method: 'POST', body: { ok: false } }).catch((e) => say('#mk-status', e.message));
        await loadMarket();
      }),
    );
    row.append(ul, acts);
    box.append(row);
  }
}
async function report(l) {
  const why = prompt(t('What is wrong with it? The community’s owner sees this.'), '');
  if (!why) return;
  try {
    await api('/market/report', { method: 'POST', body: { place: state.place, listing: l.id, why } });
    say('#mk-status', t('Reported. Thank you.'));
  } catch (err) {
    say('#mk-status', err.message);
  }
}
async function remove(l) {
  if (!confirm(t('Remove “{title}” from this shelf?', { title: l.title }))) return;
  try {
    await api('/market/remove', { method: 'POST', body: { place: state.place, listing: l.id } });
    await loadMarket();
  } catch (err) {
    say('#mk-status', err.message);
  }
}

function renderInstalled() {
  const box = $('#mk-installed');
  box.replaceChildren();
  if (!state.installs.length) box.append(el('p', 'muted small', t('Nothing installed from friends yet.')));
  for (const i of state.installs) {
    const r = el('div', 'mk-inst');
    r.append(el('span', '', `${i.title} · ${kindLabel(i.kind)} · ${i.version} · ${i.author}`));
    // T212 P3: rate what he installed, from here.
    if (i.listing && i.place) r.append(btn(t('Rate'), 'ghost small', () => rate({ id: i.listing, title: i.title }, i.place)));
    if (i.update) {
      r.append(el('span', 'mk-update', t('Version {version} is out', { version: i.update })));
      r.append(
        btn(t('Review the update'), 'ghost', async () => {
          state.place = i.place;
          $('#mk-place').value = i.place;
          await browse();
          await review({ id: i.listing });
        }),
      );
    }
    box.append(r);
  }
}
function renderReports() {
  const box = $('#mk-reports');
  box.replaceChildren();
  box.hidden = !state.reports.length;
  if (state.reports.length) box.append(el('strong', '', t('Reports to you')));
  for (const r of state.reports) {
    const row = el('div', 'mk-inst');
    row.append(el('span', '', t('{who} reported “{title}”: {why}', { who: r.who, title: r.title, why: r.why })));
    row.append(
      btn(t('Remove'), 'ghost', async () => {
        await api('/market/remove', { method: 'POST', body: { place: r.place, listing: r.listing } }).catch((e) => say('#mk-status', e.message));
        await loadMarket();
      }),
      btn(t('Keep it'), 'ghost', async () => {
        await api(`/market/reports/${encodeURIComponent(r.id)}`, { method: 'DELETE' }).catch(() => {});
        await loadMarket();
      }),
    );
    box.append(row);
  }
}

async function fillItems() {
  const kind = $('#mk-kind').value;
  const sel = $('#mk-item');
  const typed = kind === 'template' || kind === 'addon';
  $('#mk-item-row').hidden = typed;
  $('#mk-title-row').hidden = !typed;
  $('#mk-text-row').hidden = kind !== 'template';
  if (typed) return;
  if (!state.items) state.items = await api('/market/items').catch(() => ({ skill: [], automation: [], team: [] }));
  sel.replaceChildren();
  for (const it of state.items[kind] ?? []) {
    const o = el('option', '', it.title);
    o.value = it.ref;
    sel.append(o);
  }
  if (!sel.options.length) sel.append(Object.assign(el('option', '', t('Nothing to share yet')), { value: '' }));
}

async function share() {
  const kind = $('#mk-kind').value;
  const body = {
    place: state.place,
    kind,
    ref: kind === 'addon' ? $('#mk-title').value.trim() : $('#mk-item').value,
    title: $('#mk-title').value.trim(),
    text: $('#mk-text').value,
    version: $('#mk-version').value.trim() || '1.0.0',
    description: $('#mk-desc').value.trim(),
    tools: $('#mk-tools').value.split(/[,\s]+/).filter(Boolean),
  };
  say('#mk-status', t('Checking and sharing…'));
  try {
    await api('/market/publish', { method: 'POST', body });
    say('#mk-status', t('Shared.'));
    await browse();
  } catch (err) {
    say('#mk-status', err.message);
  }
}

export function initMarket() {
  $('#mk-place')?.addEventListener('change', (e) => {
    state.place = e.target.value;
    void browse();
  });
  $('#mk-kind')?.addEventListener('change', () => void fillItems());
  $('#mk-share')?.addEventListener('click', () => void share());
}
