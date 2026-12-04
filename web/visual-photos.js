// T212 H I7 (docs/VISUAL.md): Our moments → Your photo folder → Tidy up, from /api/visual/photos
// (src/routes/visual.ts). Doubles (the same photo twice, the best one marked), blurry shots, and fixed
// copies (light, crop, straighten, denoise on this computer, or an AI touch-up on the GPU host, with the
// shared Connect a GPU card when none is ready). The photos themselves are never changed: fixed copies
// go to the Library. The page only sees photo ids, never paths.
import { serverText, t } from './naming.js';
import { renderGpuConnect } from './gpu-connect.js';

const $ = (s) => document.querySelector(s);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = text;
  return e;
}
async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, { method: opts.method ?? 'GET', headers: opts.body !== undefined ? { 'content-type': 'application/json' } : {}, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(serverText(data, `HTTP ${res.status}`)), { status: res.status, data });
  return data;
}
const photoSrc = (id) => `/api/moments/folder/photo/${id}`;
const picked = new Set();
let found = () => [];
let wired = false;
const polls = new Map();

function say(text, bad = false) {
  const p = $('#mo-tidy-state');
  if (!p) return;
  p.textContent = text;
  p.classList.toggle('error', bad);
}
function pickedLine() {
  const n = picked.size;
  $('#mo-tidy-picked').textContent = n ? (n === 1 ? t('One photo picked.') : t('{n} photos picked.', { n })) : t('No photos picked yet.');
}
function tile(p, extra) {
  const fig = el('figure', 'mo-tidy-item');
  const pick = el('button', 'mo-tidy-pick');
  pick.type = 'button';
  pick.setAttribute('aria-pressed', String(picked.has(p.id)));
  pick.setAttribute('aria-label', t('Pick {name} to fix', { name: p.name }));
  const img = el('img');
  img.src = photoSrc(p.id);
  img.alt = p.name;
  img.loading = 'lazy';
  pick.append(img);
  pick.addEventListener('click', () => {
    if (picked.has(p.id)) picked.delete(p.id);
    else picked.add(p.id);
    pick.setAttribute('aria-pressed', String(picked.has(p.id)));
    pickedLine();
  });
  const cap = el('figcaption', 'small');
  const name = el('span', '', `${p.folder ? `${p.folder}/` : ''}${p.name}`);
  name.dataset.raw = '';
  cap.append(name, el('span', 'muted', ` ${p.w}×${p.h}`));
  if (extra) cap.append(' ', extra);
  fig.append(pick, cap);
  return fig;
}

/** Draws Tidy up (when the section is open). `ids` gives the photos the search above found. */
export async function drawTidy(ids) {
  const box = $('#mo-tidy');
  if (!box) return;
  if (ids) found = ids;
  if (!wired) wire(box);
  if (box.open) await refresh();
}

function wire(box) {
  wired = true;
  box.addEventListener('toggle', () => void (box.open && refresh()));
  $('#mo-tidy-found').addEventListener('click', () => {
    for (const id of found().slice(0, 50)) picked.add(id);
    pickedLine();
    void refresh();
  });
  $('#mo-tidy-go').addEventListener('click', (e) => void fix(e.currentTarget));
  $('#mo-tidy-engine').addEventListener('change', () => void showGpu());
  $('#mo-tidy-line').addEventListener('change', async () => {
    try {
      await api('/visual/prefs', { method: 'PUT', body: { blurLine: Number($('#mo-tidy-line').value) } });
      await refresh();
    } catch (err) {
      say(err.message, true);
    }
  });
}

async function showGpu() {
  const box = $('#mo-tidy-gpu');
  if ($('#mo-tidy-engine').value !== 'gpu') {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  await renderGpuConnect(box, 'image', { onReady: () => void showGpu() });
}

async function refresh() {
  let s;
  try {
    s = await api('/visual/photos');
  } catch (err) {
    if (err.status === 403) $('#mo-tidy').hidden = true;
    return say(err.message, true);
  }
  const st = s.status;
  say(
    st.total
      ? `${st.total === 1 ? t('{looked} of 1 photo looked at.', { looked: st.looked }) : t('{looked} of {total} photos looked at.', { looked: st.looked, total: st.total })} ${s.doubles === 1 ? t('One group of doubles.') : t('{n} groups of doubles.', { n: s.doubles })} ${s.blurry === 1 ? t('One blurry photo.') : t('{n} blurry photos.', { n: s.blurry })}${st.looking ? ` ${t('Still looking…')}` : ''}`
      : t('No photos in the index yet.'),
  );
  const prefs = await api('/visual').catch(() => null);
  if (prefs) $('#mo-tidy-line').value = String(prefs.prefs.blurLine);
  pickedLine();
  await Promise.all([drawDoubles(), drawBlurry()]);
  drawFixed(s.fixed);
  if (prefs) drawJobs(prefs.jobs.filter((j) => j.kind === 'photo-fix'));
}

async function drawDoubles() {
  const box = $('#mo-tidy-doubles');
  const { groups } = await api('/visual/photos/doubles').catch(() => ({ groups: [] }));
  box.replaceChildren();
  if (!groups.length) return void box.append(el('p', 'muted small', t('No doubles found.')));
  for (const g of groups.slice(0, 40)) {
    const row = el('div', 'mo-tidy-group');
    row.append(el('p', 'small', g.kind === 'same' ? t('The same file') : t('The same photo')));
    const pics = el('div', 'mo-tidy-row');
    for (const p of g.photos) pics.append(tile(p, p.id === g.best ? el('span', 'mo-tidy-best', t('Best')) : null));
    const no = el('button', 'ghost small', t('Not doubles'));
    no.type = 'button';
    no.addEventListener('click', async () => {
      no.disabled = true;
      try {
        await api('/visual/photos/not-doubles', { method: 'POST', body: { ids: g.photos.map((p) => p.id) } });
        row.remove();
      } catch (err) {
        say(err.message, true);
        no.disabled = false;
      }
    });
    row.append(pics, no);
    box.append(row);
  }
}

async function drawBlurry() {
  const box = $('#mo-tidy-blurry');
  const { photos } = await api('/visual/photos/blurry').catch(() => ({ photos: [] }));
  box.replaceChildren();
  if (!photos.length) return void box.append(el('p', 'muted small', t('No blurry photos found.')));
  const row = el('div', 'mo-tidy-row');
  for (const p of photos.slice(0, 60)) {
    const keep = el('button', 'ghost small', t('Meant to be soft'));
    keep.type = 'button';
    const fig = tile(p, keep);
    keep.addEventListener('click', async () => {
      keep.disabled = true;
      try {
        await api('/visual/photos/keep-soft', { method: 'POST', body: { id: p.id } });
        fig.remove();
      } catch (err) {
        say(err.message, true);
        keep.disabled = false;
      }
    });
    row.append(fig);
  }
  box.append(row);
}

function drawFixed(list) {
  const box = $('#mo-tidy-fixed');
  box.replaceChildren();
  if (!list.length) return void box.append(el('p', 'muted small', t('No fixed copies yet.')));
  const ul = el('ul', 'mo-tidy-jobs');
  for (const f of list.slice(0, 20)) {
    const li = el('li', 'small');
    const a = el('a', '', t('Library item {id}', { id: f.libraryId }));
    a.href = `/api/library/${f.libraryId}/file`;
    a.target = '_blank';
    a.rel = 'noopener';
    const did = el('span', 'muted', ` ${f.did.join(', ')}`);
    did.dataset.raw = '';
    li.append(a, did);
    ul.append(li);
  }
  box.append(ul);
}

async function fix(button) {
  if (!picked.size) return say(t('Pick the photos to fix first: tap them in Doubles or Blurry, or pick the photos found above.'), true);
  const engine = $('#mo-tidy-engine').value;
  const fixes = ['light', 'straighten', 'crop', 'denoise'].filter((f) => $(`#mo-tidy-${f}`).checked);
  if (engine === 'cpu' && !fixes.length) return say(t('Pick at least one fix.'), true);
  const body = { ids: [...picked].slice(0, 50), fixes, engine };
  if ($('#mo-tidy-aspect').value) body.aspect = $('#mo-tidy-aspect').value;
  button.disabled = true;
  try {
    const r = await api('/visual/photos/fix', { method: 'POST', body });
    if (r.gpu) {
      say(t('Connect a GPU host first.'), true);
      return void (await showGpu());
    }
    picked.clear();
    pickedLine();
    say(t('Making the fixed copies. They go to the Library.'));
    drawJobs([r.job]);
  } catch (err) {
    say(err.message, true);
  } finally {
    button.disabled = false;
  }
}

const JOB_STATE = () => ({ running: t('Working'), done: t('Done'), failed: t('Did not work'), cancelled: t('Stopped') });
const jobs = new Map();
function drawJobs(list = []) {
  for (const j of list) jobs.set(j.id, j);
  const ul = $('#mo-tidy-jobs');
  ul.replaceChildren();
  for (const j of [...jobs.values()].reverse().slice(0, 5)) {
    const li = el('li', 'small');
    const label = el('span', '', j.label);
    label.dataset.raw = '';
    li.append(label, ' · ', el('span', 'muted', JOB_STATE()[j.status] ?? j.status));
    if (j.status === 'running' && j.step) {
      const step = el('span', 'muted', ` ${j.step}`);
      step.dataset.raw = '';
      li.append(step);
    }
    if (j.note && j.status !== 'running') {
      const note = el('span', 'muted', ` ${j.note}`);
      note.dataset.raw = '';
      li.append(note);
    }
    if (j.error) {
      const e = el('span', 'error', ` ${j.error}`);
      e.dataset.raw = '';
      li.append(e);
    }
    ul.append(li);
    if (j.status === 'running' && !polls.has(j.id)) follow(j.id);
  }
}
function follow(id) {
  const tick = async () => {
    try {
      const { job } = await api(`/visual/jobs/${id}`);
      if (job.status === 'running' && $('#mo-tidy')?.open) polls.set(id, setTimeout(tick, 3000));
      else polls.delete(id);
      drawJobs([job]);
      if (job.status !== 'running') void refresh();
    } catch {
      polls.delete(id);
    }
  };
  polls.set(id, setTimeout(tick, 3000));
}
