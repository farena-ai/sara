// T212 H (docs/VISUAL.md): three more tabs of the Image studio (web/studio.js), from /api/visual
// (src/routes/visual.ts):
//   Charts  a chart or an infographic from pasted numbers or a Library table, in a project's brand kit (I9)
//   Print   posters, cards and label sheets as print-ready PDFs: bleed, crop marks, the DPI check (I12)
//   3D      Blender models, renders and product shots (where Blender is installed), and picture to 3D
//           on the GPU host (the shared Connect a GPU card when none is ready) (I11)
// Everything the server sends is set as text, never as markup; names from the Library are marked raw.
import { t } from './naming.js';
import { renderGpuConnect } from './gpu-connect.js';
import { el, picUrl } from './studio.js';

const $ = (s) => document.querySelector(s);
let api = null;
let wired = false;
/** Library items and projects for the choices (loaded once per opening). */
let lib = null;
let projects = null;
const polls = new Map();

function say(text, bad = false) {
  const s = $('#is-status');
  if (!s) return;
  s.textContent = text ?? '';
  s.classList.toggle('error', Boolean(bad));
}
function raw(n) {
  n.dataset.raw = '';
  return n;
}
async function guard(button, f) {
  if (button) button.disabled = true;
  try {
    await f();
  } catch (err) {
    say(err.message, true);
  } finally {
    if (button) button.disabled = false;
  }
}
function fill(sel, list) {
  const first = sel.options[0]?.value === '' ? sel.options[0] : null;
  const was = sel.value;
  sel.replaceChildren(...(first ? [first] : []));
  for (const [value, label] of list) {
    const o = raw(el('option', '', label));
    o.value = String(value);
    sel.append(o);
  }
  if ([...sel.options].some((o) => o.value === was)) sel.value = was;
}
const ext = (d) => (/\.([a-z0-9]+)$/i.exec(d.name ?? '')?.[1] ?? '').toLowerCase();
async function choices(fresh = false) {
  if (!lib || fresh) lib = ((await api('/library').catch(() => ({ docs: [] }))).docs ?? []).filter((d) => d.status !== 'failed');
  if (!projects || fresh) projects = ((await api('/projects').catch(() => [])) ?? []).filter((p) => !p.builtin);
  const proj = projects.map((p) => [p.id, p.name]);
  for (const id of ['#vs-c-project', '#vs-p-project', '#vs-3-project']) fill($(id), proj);
  const name = (d) => d.title || d.name;
  fill($('#vs-c-file'), lib.filter((d) => ['csv', 'tsv', 'xlsx', 'xls'].includes(ext(d))).map((d) => [d.id, name(d)]));
  const pics = lib.filter((d) => ['png', 'jpg', 'jpeg', 'webp'].includes(ext(d))).slice(0, 300).map((d) => [d.id, name(d)]);
  fill($('#vs-p-pic'), pics);
  fill($('#vs-3-pic'), pics);
  fill($('#vs-3-file'), lib.filter((d) => ['glb', 'gltf', 'obj', 'fbx', 'stl'].includes(ext(d))).map((d) => [d.id, name(d)]));
}
function libLink(id, label, inline = false) {
  const a = el('a', 'ghost small btn-link', label);
  a.href = `${picUrl(id)}${inline ? '?inline=1' : ''}`;
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
}

/** Called by web/studio.js when one of the three tabs opens. */
export async function showVisualTab(which, call) {
  api = call;
  if (!wired) wire();
  say('');
  await choices(true);
  if (which === 'print') return drawPrint();
  if (which === '3d') return draw3d();
}

function wire() {
  wired = true;
  $('#vs-c-go')?.addEventListener('click', (e) => void guard(e.currentTarget, makeChart));
  for (const id of ['#vs-p-preset', '#vs-p-pic', '#vs-p-place', '#vs-p-land']) $(id)?.addEventListener('change', () => void guard(null, checkPrint));
  $('#vs-p-go')?.addEventListener('click', (e) => void guard(e.currentTarget, makePrint));
  $('#vs-3-kind')?.addEventListener('change', kindChanged);
  $('#vs-3-go')?.addEventListener('click', (e) => void guard(e.currentTarget, blender));
  $('#vs-3-live')?.addEventListener('click', (e) => void guard(e.currentTarget, live));
  $('#vs-3-to3d')?.addEventListener('click', (e) => void guard(e.currentTarget, to3d));
  $('#vs-3-minutes')?.addEventListener('change', () => void api('/visual/prefs', { method: 'PUT', body: { blenderMinutes: Number($('#vs-3-minutes').value) } }).then(() => say(t('Saved.'))).catch((err) => say(err.message, true)));
  $('#images')?.addEventListener('close', () => {
    for (const x of polls.values()) clearTimeout(x);
    polls.clear();
  });
}

// ------------------------------------------------------------------ Charts (I9)

async function makeChart() {
  const title = $('#vs-c-title').value.trim();
  if (!title) return say(t('Give the chart a title.'), true);
  const body = { title, layout: $('#vs-c-layout').value, size: $('#vs-c-size').value };
  const opt = { subtitle: '#vs-c-sub', kind: '#vs-c-kind', unit: '#vs-c-unit', source: '#vs-c-source' };
  for (const [k, id] of Object.entries(opt)) if ($(id).value.trim()) body[k] = $(id).value.trim();
  const notes = $('#vs-c-notes').value.split('\n').map((x) => x.trim()).filter(Boolean);
  if (notes.length) body.notes = notes;
  if ($('#vs-c-project').value) body.projectId = Number($('#vs-c-project').value);
  if ($('#vs-c-file').value) body.libraryId = Number($('#vs-c-file').value);
  else if ($('#vs-c-data').value.trim()) body.data = $('#vs-c-data').value;
  else return say(t('Paste the numbers or pick a table from the Library.'), true);
  say(t('Making the chart…'));
  const r = await api('/visual/chart', { method: 'POST', body });
  const out = $('#vs-c-out');
  const img = el('img', 'vs-chart');
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(r.svg)}`;
  img.alt = title;
  const line = el('p', 'small', r.points === 1 ? t('In the Library: 1 value, {series} series.', { series: r.series }) : t('In the Library: {points} values, {series} series.', { points: r.points, series: r.series }));
  line.append(' ', libLink(r.libraryId, t('Download')));
  if (r.path) line.append(' ', raw(el('code', '', r.path)));
  out.replaceChildren(img, line);
  say(t('Done.'));
}

// ------------------------------------------------------------------ Print (I12)

let presets = null;
const KIND = () => ({ poster: t('Posters'), card: t('Cards'), label: t('Label sheets') });
async function drawPrint() {
  if (!presets) presets = (await api('/visual/print')).presets;
  const sel = $('#vs-p-preset');
  if (!sel.options.length) {
    for (const [kind, label] of Object.entries(KIND())) {
      const g = el('optgroup');
      g.label = label;
      for (const p of presets.filter((x) => x.kind === kind)) {
        const o = raw(el('option', '', p.name));
        o.value = p.id;
        g.append(o);
      }
      sel.append(g);
    }
  }
  await checkPrint();
}
function printBody() {
  const body = { preset: $('#vs-p-preset').value, placement: $('#vs-p-place').value, landscape: $('#vs-p-land').checked, cropMarks: $('#vs-p-marks').checked, textAt: $('#vs-p-at').value };
  if ($('#vs-p-pic').value) body.libraryId = Number($('#vs-p-pic').value);
  if ($('#vs-p-title').value.trim()) body.title = $('#vs-p-title').value.trim();
  const lines = $('#vs-p-lines').value.split('\n').map((x) => x.trim()).filter(Boolean);
  if (lines.length) body.lines = lines;
  if ($('#vs-p-project').value) body.projectId = Number($('#vs-p-project').value);
  if ($('#vs-p-count').value) body.count = Number($('#vs-p-count').value);
  return body;
}
const VERDICT = () => ({ print: t('Print quality'), fine: t('Fine from a distance'), low: t('Too low: it will look soft'), none: t('No picture') });
function checkLine(c) {
  const mm = (v) => Math.round(v * 10) / 10;
  const p = el('span', `vs-dpi vs-dpi-${c.verdict}`, c.dpi === null ? VERDICT().none : t('Sharpness: {dpi} DPI, {verdict}', { dpi: c.dpi, verdict: VERDICT()[c.verdict] }));
  const box = el('span');
  box.append(p, ' ', el('span', 'muted', t('{w} × {h} mm with the bleed; a sharp picture needs {pw} × {ph} pixels.', { w: mm(c.printW), h: mm(c.printH), pw: c.need.w, ph: c.need.h })));
  for (const w of c.warnings) box.append(' ', raw(el('span', 'muted', w)));
  return box;
}
async function checkPrint() {
  if (!$('#vs-p-preset').value) return;
  const b = printBody();
  const r = await api('/visual/print/check', { method: 'POST', body: { preset: b.preset, libraryId: b.libraryId, landscape: b.landscape, placement: b.placement } });
  $('#vs-p-check').replaceChildren(checkLine(r.check));
}
async function makePrint() {
  say(t('Making the PDF…'));
  const r = await api('/visual/print', { method: 'POST', body: printBody() });
  const line = el('p', 'small');
  line.append(t('The PDF is in the Library.'), ' ', libLink(r.libraryId, t('Open the PDF'), true));
  const out = $('#vs-p-out');
  out.replaceChildren(line, el('p', 'small', ''));
  out.lastChild.append(checkLine(r.check));
  if (r.cantShow?.length) out.append(el('p', 'small vs-warn', t('These letters cannot be set as text in the PDF: {letters}. Put them in the picture instead.', { letters: r.cantShow.join(' ') })));
  say(t('Done.'));
}

// ------------------------------------------------------------------ 3D (I11)

async function draw3d() {
  const [s, prefs, wfs] = await Promise.all([api('/visual/3d'), api('/visual'), api('/studio/workflows').catch(() => ({ workflows: [] }))]);
  const state = $('#vs-3-state');
  state.replaceChildren(
    el('span', '', s.blender.found ? t('Blender is installed.') : t('Blender is not installed on this server: install it in Settings → Programs to make models and renders.')),
    ' ',
    el('span', '', s.mcp ? t('A live Blender is connected.') : ''),
  );
  for (const id of ['#vs-3-go', '#vs-3-kind', '#vs-3-prop', '#vs-3-file', '#vs-3-angles', '#vs-3-size', '#vs-3-back', '#vs-3-clear']) $(id).disabled = !s.blender.found;
  $('#vs-3-live').hidden = !s.mcp;
  fill($('#vs-3-prop'), s.props.map((p) => [p.id, p.name]));
  $('#vs-3-minutes').value = String(prefs.prefs.blenderMinutes);
  fill($('#vs-3-wf'), (wfs.workflows ?? []).filter((w) => w.kind !== 'train').map((w) => [w.id, w.name]));
  kindChanged();
  drawJobs(prefs.jobs.filter((j) => j.kind === 'blender' || j.kind === 'to3d'));
  await showGpu();
}
async function showGpu() {
  const box = $('#vs-3-gpu');
  await renderGpuConnect(box, '3d', { onReady: () => void showGpu() });
}
function kindChanged() {
  const model = $('#vs-3-kind').value === 'model';
  $('#vs-3-prop').closest('label').hidden = !model;
  $('#vs-3-file').closest('label').hidden = model;
}
function blenderBody() {
  const kind = $('#vs-3-kind').value;
  const body = { kind, angles: Number($('#vs-3-angles').value) || 3, size: Number($('#vs-3-size').value) || 1024, transparent: $('#vs-3-clear').checked };
  if (kind === 'model') body.prop = $('#vs-3-prop').value;
  else body.libraryId = Number($('#vs-3-file').value);
  if ($('#vs-3-back').value && $('#vs-3-back').value !== '#e9ecef') body.backdrop = $('#vs-3-back').value;
  if ($('#vs-3-project').value) body.projectId = Number($('#vs-3-project').value);
  return body;
}
async function blender() {
  const body = blenderBody();
  if (body.kind !== 'model' && !body.libraryId) return say(t('Pick a 3D file from the Library.'), true);
  const r = await api('/visual/3d/blender', { method: 'POST', body });
  say(t('Blender is working on it.'));
  addJob(r.job);
}
async function live() {
  const r = await api('/visual/3d/live', { method: 'POST', body: { prop: $('#vs-3-prop').value } });
  say(t('Sent to Blender: {said}', { said: r.said || t('done') }));
}
async function to3d() {
  if (!$('#vs-3-pic').value) return say(t('Pick a picture of the object first.'), true);
  const body = { libraryId: Number($('#vs-3-pic').value) };
  if ($('#vs-3-wf').value) body.workflowId = Number($('#vs-3-wf').value);
  if ($('#vs-3-project').value) body.projectId = Number($('#vs-3-project').value);
  const r = await api('/visual/3d/from-picture', { method: 'POST', body });
  if (r.gpu) {
    say(t('Connect a GPU host first.'), true);
    return showGpu();
  }
  say(t('Waiting for the GPU host…'));
  addJob(r.job);
}

const JOB_STATE = () => ({ running: t('Working'), done: t('Done'), failed: t('Did not work'), cancelled: t('Stopped') });
const jobs = new Map();
function addJob(j) {
  jobs.set(j.id, j);
  drawJobs();
  follow(j.id);
}
function drawJobs(list) {
  if (list) for (const j of list) jobs.set(j.id, j);
  const ul = $('#vs-3-jobs');
  if (!ul) return;
  ul.replaceChildren();
  for (const j of [...jobs.values()].reverse().slice(0, 8)) {
    const li = el('li', `is-job vs-job-${j.status}`);
    li.append(raw(el('span', '', j.label)), ' · ', el('span', 'muted small', JOB_STATE()[j.status] ?? j.status));
    if (j.status === 'running' && j.step) li.append(' ', raw(el('span', 'muted small', j.step)));
    if (j.error) li.append(' ', raw(el('span', 'small vs-warn', j.error)));
    for (const id of j.made ?? []) li.append(' ', libLink(id, `#${id}`));
    if (j.status === 'running') {
      const stop = el('button', 'ghost small', t('Stop'));
      stop.type = 'button';
      stop.addEventListener('click', () => void guard(stop, async () => addJob((await api(`/visual/jobs/${j.id}/cancel`, { method: 'POST', body: {} })).job)));
      li.append(' ', stop);
    }
    ul.append(li);
  }
  for (const j of jobs.values()) if (j.status === 'running' && !polls.has(j.id)) follow(j.id);
}
function follow(id) {
  if (polls.has(id)) return;
  const tick = async () => {
    if (!$('#images')?.open) return void polls.delete(id);
    try {
      const { job } = await api(`/visual/jobs/${id}`);
      jobs.set(id, job);
      if (job.status === 'running') polls.set(id, setTimeout(tick, 2500));
      else polls.delete(id);
      drawJobs();
      if (job.status !== 'running' && job.made?.length) await choices(true);
    } catch {
      polls.delete(id);
    }
  };
  polls.set(id, setTimeout(tick, 2500));
}
