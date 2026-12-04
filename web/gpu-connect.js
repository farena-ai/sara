// T212 wave 0 (docs/GPU.md): the GPU host in the app.
//   renderGpuConnect(box, kind, opts)  the reusable "Connect a GPU (remote ComfyUI)" card: why it is not
//                                      ready, the address field, Test, the result and the steps behind a
//                                      "How" fold. Resolves { ok, host? }; with a GPU host ready it draws
//                                      nothing (or one short line with opts.showReady).
//   loadGpuSettings()                  Settings → Models & usage → GPU (remote ComfyUI): address, Test,
//                                      model endpoints on the GPU host, limits, the queue.
//   gpuStripRows()                     the GPU queue's running and waiting jobs as rows for the jobs strip.
//   gpuEvent(job)                      a 'gpu' server event (the queue changed).
// Every word on screen is translated here (the server's English lines are for her and the logs).
import { serverText, t } from './naming.js';

const $ = (s) => document.querySelector(s);
let ctx = { openSettings: (page) => (location.hash = `#view=settings:${page}`), onQueue: () => undefined };
/** The queue's live jobs (running, waiting), by id. */
const live = new Map();
const LIVE = new Set(['queued', 'waiting-host', 'running']);

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function btn(text, cls, fn) {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', fn);
  return b;
}
async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? 'GET',
    headers: opts.body !== undefined ? { 'content-type': 'application/json' } : {},
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(serverText(data, t('Something went wrong.'))), { status: res.status });
  return data;
}

// ---------- words ---------------------------------------------------------------------------------
const WHY = {
  none: () => t('This server has no graphics card. Pictures, video, music and voice run on a computer with one that you connect.'),
  'cpu-only': () => t('ComfyUI answered, but it reports only a processor, no graphics card. That is not a GPU, so nothing runs there.'),
  unreachable: () => t('The GPU host did not answer. Is that computer on, with ComfyUI running?'),
  'not-comfy': () => t('Something answered at that address, but it is not ComfyUI.'),
  'bad-url': () => t('That is not a usable address. Use http:// or https://, the host and the port.'),
  'no-llm': () => t('No model endpoint is marked as on the GPU host yet.'),
};
const STEPS = [
  () => t("On a computer with a graphics card (for example Alex's desktop PC), start ComfyUI with --listen so other computers can reach it. It uses port 8188."),
  () => t('Reach it over Tailscale or your own private network, never the open internet. For example http://alex-pc:8188 or http://100.64.0.12:8188.'),
  () => t('Paste that address here and press Test. It must report a graphics card, not only a processor.'),
  () => t('For local models: add the Ollama or OpenAI-compatible endpoint on that computer as a provider, then tick it under Model endpoints on the GPU host.'),
];
const KIND = { image: () => t('Pictures'), video: () => t('Video'), music: () => t('Music'), voice: () => t('Voice'), train: () => t('Training'), '3d': () => t('3D models') };
const STATE = {
  queued: () => t('Waiting for its turn'),
  'waiting-host': () => t('Waiting for the GPU host'),
  running: () => t('Running'),
  done: () => t('Done'),
  failed: () => t('Failed'),
  cancelled: () => t('Cancelled'),
  timeout: () => t('Stopped at the time limit'),
  refused: () => t('Not started: daily GPU minutes used up'),
  review: () => t('Waiting for you after a restart'),
  dismissed: () => t('Dismissed'),
};
const WAIT = { queue: () => t('ComfyUI is busy with other work'), vram: () => t('Too little free graphics memory'), unreachable: () => t('The GPU host did not answer') };

/** One line about a tested host: "A GPU answered: NVIDIA RTX 4090, 24 GB (20 GB free). 812 node types." */
function testLine(test) {
  if (!test) return '';
  if (test.code !== 'ok') return WHY[test.code]?.() ?? WHY.unreachable();
  const d = test.device;
  const mem = d?.vramTotalGb ? (d.vramFreeGb !== undefined ? t('{total} GB ({free} GB free)', { total: d.vramTotalGb, free: d.vramFreeGb }) : t('{total} GB graphics memory', { total: d.vramTotalGb })) : '';
  const parts = [t('A GPU answered: {name}.', { name: [d?.name ?? 'GPU', mem].filter(Boolean).join(', ') })];
  if (test.nodes) parts.push(test.nodes === 1 ? t('1 node type.') : t('{n} node types.', { n: test.nodes }));
  return parts.join(' ');
}
const when = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(+d) ? '' : d.toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
};

function howFold(stepsNote) {
  const box = el('details', 'gpu-how');
  box.append(el('summary', '', t('How')));
  const ol = el('ol', 'gpu-steps');
  for (const s of STEPS) ol.append(el('li', '', s()));
  box.append(ol);
  if (stepsNote) box.append(el('p', 'muted small', stepsNote));
  return box;
}

// ---------- the card -----------------------------------------------------------------------------
/**
 * The reusable "Connect a GPU (remote ComfyUI)" card. kind: image | video | music | voice | train | 3d | llm.
 * opts.showReady: with a GPU host ready, one short line instead of nothing. opts.onReady(host): after a
 * good Test from the card (the caller reloads its own view). Resolves { ok: true, host } or { ok: false }.
 */
export async function renderGpuConnect(box, kind = 'image', opts = {}) {
  if (!box) return { ok: false };
  let r;
  try {
    r = await api(`/gpu/ready?kind=${encodeURIComponent(kind)}`);
  } catch (err) {
    box.replaceChildren(el('p', 'muted small', err.status === 403 ? t('Only the owner can connect a GPU host. Ask them to set it up.') : err.message));
    box.hidden = false;
    return { ok: false };
  }
  if (r.ok) {
    box.replaceChildren();
    if (opts.showReady) box.append(el('p', 'muted small gpu-ready', `${t('GPU host')}: ${r.host.url}${r.host.device ? ` · ${r.host.device.name}` : ''}`));
    box.hidden = !opts.showReady;
    return { ok: true, host: r.host };
  }
  const st = r.state;
  const card = el('div', 'gpu-connect');
  card.dataset.kind = kind;
  card.append(el('h3', '', t('Connect a GPU (remote ComfyUI)')));
  card.append(el('p', 'small', WHY[st.why]?.() ?? WHY.none()));
  if (st.url && st.why !== 'none') {
    const u = el('p', 'muted small', `${t('Address')}: ${st.url}`);
    u.dataset.raw = '';
    card.append(u);
  }
  if (kind === 'llm') {
    card.append(btn(t('Open GPU settings'), 'ghost small', () => ctx.openSettings('models-gpu')));
  } else {
    const row = el('div', 'gpu-row');
    const input = el('input', 'gpu-url');
    input.type = 'url';
    input.placeholder = 'http://alex-pc:8188';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.dataset.nodirty = '';
    input.setAttribute('aria-label', t('GPU host address'));
    if (st.url) input.value = st.url;
    const result = el('p', 'small gpu-result');
    result.setAttribute('role', 'status');
    const test = btn(t('Test'), '', async () => {
      test.disabled = true;
      result.textContent = t('Testing…');
      try {
        await api('/gpu', { method: 'PUT', body: { comfyUrl: input.value.trim() } });
        const d = await api('/gpu/test', { method: 'POST', body: {} });
        result.textContent = testLine(d.test);
        result.classList.toggle('gpu-good', d.test.code === 'ok');
        if (d.test.code === 'ok') opts.onReady?.(d.test);
      } catch (err) {
        result.textContent = err.message;
      } finally {
        test.disabled = false;
      }
    });
    row.append(input, test);
    card.append(row, result);
  }
  card.append(howFold());
  if (kind !== 'llm') card.append(btn(t('Open GPU settings'), 'ghost small gpu-open', () => ctx.openSettings('models-gpu')));
  box.replaceChildren(card);
  box.hidden = false;
  return { ok: false };
}

// ---------- the queue ----------------------------------------------------------------------------
const minutes = (j) => {
  const from = Date.parse(j.startedAt ?? j.createdAt);
  const s = Math.max(0, Math.round((Date.now() - from) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
function jobState(j) {
  const s = STATE[j.state]?.() ?? j.state;
  if (j.state === 'waiting-host' && j.why) return `${s} (${WAIT[j.why]?.() ?? j.why})`;
  if (j.state === 'queued' && j.position) return `${s} (${t('number {n}', { n: j.position })})`;
  return s;
}
async function act(j, what) {
  try {
    const d = await api(`/gpu/queue/${j.id}/${what}`, { method: 'POST', body: {} });
    setJobs(d.jobs);
    renderQueue(d.jobs, d.status);
  } catch (err) {
    const st = $('#gpu-queue-sum');
    if (st) st.textContent = err.message;
  }
}
// The live rows' clocks move once a second (only while there are any).
let clock = 0;
function tickClocks() {
  for (const e of document.querySelectorAll('.gpu-time[data-from]')) e.textContent = minutes({ startedAt: e.dataset.from });
  if (!live.size) {
    clearInterval(clock);
    clock = 0;
  }
}
function setJobs(jobs) {
  live.clear();
  for (const j of jobs ?? []) if (LIVE.has(j.state)) live.set(j.id, j);
  ctx.onQueue();
  if (live.size && !clock) clock = setInterval(tickClocks, 1000);
}
function jobRow(j, tag = 'li') {
  const row = el(tag, `gpu-job gpu-${j.state}`);
  const label = el('span', 'gpu-job-label', `${KIND[j.kind]?.() ?? j.kind} · ${j.label}`);
  label.dataset.raw = '';
  row.append(label, el('span', 'muted small', jobState(j)));
  if (LIVE.has(j.state)) {
    const time = el('span', 'muted small gpu-time', minutes(j));
    time.dataset.from = j.startedAt ?? j.createdAt;
    row.append(time);
  }
  else if (j.minutes) row.append(el('span', 'muted small', t('{n} GPU minutes', { n: j.minutes })));
  if (j.error) {
    const e = el('span', 'muted small', j.error);
    e.dataset.raw = '';
    row.append(e);
  }
  if (LIVE.has(j.state)) row.append(btn(t('Cancel'), 'ghost small', () => void act(j, 'cancel')));
  if (j.state === 'review') {
    if (j.canRerun) row.append(btn(t('Run again'), 'small', () => void act(j, 'rerun')));
    row.append(btn(t('Dismiss'), 'ghost small', () => void act(j, 'dismiss')));
  }
  return row;
}
function renderQueue(jobs, status) {
  const ul = $('#gpu-queue');
  if (!ul) return;
  ul.replaceChildren(...(jobs ?? []).filter((j) => j.state !== 'dismissed').map((j) => jobRow(j)));
  if (!jobs?.length) ul.append(el('li', 'muted small', t('Nothing in the GPU queue.')));
  const sum = $('#gpu-queue-sum');
  if (sum && status) {
    const lim = status.limits;
    sum.textContent = [
      status.running ? t('One job running.') : t('Nothing running.'),
      t('{n} waiting.', { n: status.waiting }),
      status.reviews ? t('{n} waiting for you after a restart.', { n: status.reviews }) : '',
      lim.dailyMinutes ? t('{used} of {cap} GPU minutes used today.', { used: status.usedMinutesToday, cap: lim.dailyMinutes }) : t('{used} GPU minutes used today.', { used: status.usedMinutesToday }),
    ].filter(Boolean).join(' ');
  }
}

/** The GPU queue's running and waiting jobs as rows for the jobs strip (each with Cancel). */
export function gpuStripRows() {
  return [...live.values()].map((j) => {
    const row = jobRow(j, 'div');
    row.classList.add('job-row');
    return row;
  });
}

/** A 'gpu' event from the server: one job changed. */
export function gpuEvent(job) {
  if (!job) return;
  if (LIVE.has(job.state)) live.set(job.id, job);
  else live.delete(job.id);
  ctx.onQueue();
  if (live.size && !clock) clock = setInterval(tickClocks, 1000);
  if (document.querySelector('[data-page="models-gpu"]:not([hidden])')) void refreshQueue();
}
async function refreshQueue() {
  try {
    const d = await api('/gpu/queue');
    setJobs(d.jobs);
    renderQueue(d.jobs, d.status);
  } catch {
    /* members and the demo have no queue */
  }
}

// ---------- the Settings page --------------------------------------------------------------------
const LIMIT_IDS = ['maxQueued', 'maxMinutes', 'dailyMinutes', 'minFreeVramGb'];
const SOURCE = {
  'alive.comfyUrl': () => t('Taken from the ComfyUI address of her alive look. That keeps working too.'),
  COMFYUI_URL: () => t('Taken from the ComfyUI tool server. That keeps working too.'),
};

function paintHost(d) {
  const h = d.host;
  const input = $('#gpu-url');
  if (input && document.activeElement !== input) input.value = h.comfyUrl ?? '';
  const res = $('#gpu-result');
  if (res) {
    res.textContent = h.lastTest ? `${testLine(h.lastTest)} ${t('Tested {when}.', { when: when(h.lastTest.at) })}` : h.comfyUrl ? t('Not tested yet. Press Test.') : WHY.none();
    res.classList.toggle('gpu-good', h.lastTest?.code === 'ok');
  }
  const src = $('#gpu-source');
  if (src) {
    src.textContent = SOURCE[h.source]?.() ?? '';
    src.hidden = !src.textContent;
  }
  const prov = $('#gpu-providers');
  if (prov) {
    prov.replaceChildren();
    if (!h.providers.length) prov.append(el('p', 'muted small', t('No Ollama or OpenAI-compatible provider yet. Add one in Providers first.')));
    for (const p of h.providers) {
      const lab = el('label', 'row');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = p.onHost;
      cb.dataset.id = p.id;
      cb.dataset.nodirty = '';
      cb.addEventListener('change', () => void saveProviders());
      const name = el('span', '', p.label);
      name.dataset.raw = '';
      lab.append(cb, ' ', name);
      prov.append(lab);
    }
  }
  for (const k of LIMIT_IDS) {
    const i = $(`#gpu-${k}`);
    if (i && document.activeElement !== i) i.value = String(h.limits[k]);
  }
  const pause = $('#gpu-pauseWhenBusy');
  if (pause) pause.checked = h.limits.pauseWhenBusy !== false;
  setJobs(d.jobs);
  renderQueue(d.jobs, d.status);
}
async function saveProviders() {
  const ids = [...document.querySelectorAll('#gpu-providers input[type=checkbox]')].filter((c) => c.checked).map((c) => c.dataset.id);
  try {
    paintHost(await api('/gpu', { method: 'PUT', body: { providerIds: ids } }));
  } catch (err) {
    $('#gpu-limits-status').textContent = err.message;
  }
}
async function testNow(save) {
  const res = $('#gpu-result');
  res.textContent = t('Testing…');
  try {
    const url = $('#gpu-url').value.trim();
    if (save) await api('/gpu', { method: 'PUT', body: { comfyUrl: url } });
    const d = await api('/gpu/test', { method: 'POST', body: save ? {} : { url } });
    paintHost(d);
    res.textContent = testLine(d.test);
    res.classList.toggle('gpu-good', d.test.code === 'ok');
  } catch (err) {
    res.textContent = err.message;
    res.classList.remove('gpu-good');
  }
}
async function saveLimits() {
  const st = $('#gpu-limits-status');
  const body = { pauseWhenBusy: $('#gpu-pauseWhenBusy').checked };
  for (const k of LIMIT_IDS) body[k] = Number($(`#gpu-${k}`).value);
  try {
    paintHost(await api('/gpu', { method: 'PUT', body }));
    st.textContent = t('Saved.');
  } catch (err) {
    st.textContent = err.message;
  }
}

/** Settings → Models & usage → GPU (remote ComfyUI) opened. */
export async function loadGpuSettings() {
  try {
    paintHost(await api('/gpu'));
  } catch (err) {
    const res = $('#gpu-result');
    if (res) res.textContent = err.message;
  }
}

/** Once at start: ctx.openSettings(page), ctx.onQueue() (the jobs strip redraws). */
export function initGpuConnect(c = {}) {
  ctx = { ...ctx, ...c };
  const how = $('#gpu-how-page');
  if (how) how.replaceWith(Object.assign(howFold(), { id: 'gpu-how-page' }));
  $('#gpu-save-test')?.addEventListener('click', () => void testNow(true));
  $('#gpu-test')?.addEventListener('click', () => void testNow(false));
  $('#gpu-limits-save')?.addEventListener('click', () => void saveLimits());
  $('#gpu-queue-refresh')?.addEventListener('click', () => void refreshQueue());
  // The strip shows GPU jobs from the start (owner only; members get 403 and see none).
  void refreshQueue();
}
