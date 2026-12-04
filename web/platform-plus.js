// T212 K in the app (the Runs and approvals place is web/runhub.js):
//   pickCostText(cost)   P1: what a model pick costs, in his language (from src/auto-route.ts PickCost).
//   initPlatformPlus()   P1: the "Subscriptions first" switch on Which model does what.
//   loadOfflinePage()    P8: Settings → Models & usage → When the internet drops (GPU host model only).
//   loadMyTestsPage()    P6: Settings → Models & usage → My tests (sets, prompts and checks, runs, blind
//                        rating with stars, reveal, scores).
// Every server value is set as text.
import { renderGpuConnect } from './gpu-connect.js';
import { t } from './naming.js';
import { $, api, btn, el, say } from './track-kit.js';

let ctx = { refreshRoutes: () => undefined };

/** P1: one pick's cost line. */
export function pickCostText(c) {
  if (!c) return '';
  if (c.billing === 'subscription') return t('part of your subscription');
  if (c.gpuHost) return t('no per-use cost, on your GPU host');
  if (c.billing === 'local') return t('free, on your own hardware');
  if (typeof c.usdPerM === 'number') return t('paid per use, about ${usd} per million tokens', { usd: c.usdPerM.toFixed(2) });
  return t('paid per use, price unknown');
}

export function initPlatformPlus(o = {}) {
  ctx = { ...ctx, ...o };
  $('#jobs-subs-first')?.addEventListener('change', async (e) => {
    try {
      await api('/settings', { method: 'PUT', body: { autoSubsFirst: e.target.checked } });
      say('#jobs-status', t('Saved.'));
      await ctx.refreshRoutes();
    } catch (err) {
      say('#jobs-status', err.message);
    }
  });
  $('#off-save')?.addEventListener('click', () => void saveOffline());
  $('#off-check')?.addEventListener('click', async () => {
    say('#off-status', t('Checking…'));
    try {
      renderOfflineLine(await api('/offline/check', { method: 'POST', body: {} }));
      say('#off-status', '');
    } catch (err) {
      say('#off-status', err.message);
    }
  });
  $('#ot-add')?.addEventListener('click', async () => {
    const name = $('#ot-name').value.trim();
    if (!name) return say('#ot-status', t('Give the set a name.'));
    try {
      tests = await api('/own-tests/sets', { method: 'POST', body: { name, kind: $('#ot-kind').value } });
      $('#ot-name').value = '';
      renderTests();
    } catch (err) {
      say('#ot-status', err.message);
    }
  });
}

// ---- P8: when the internet drops -------------------------------------------------------------------

let offline = null;
function renderOfflineLine(v) {
  offline = v;
  const host = v.model ? t('{model} on {provider}', { model: v.model.model, provider: v.model.label }) : '';
  let line;
  if (v.privateLocal) line = t('“Nothing leaves this computer” is on, so only models on this computer are used.');
  else if (v.internet === 'down') line = host ? t('The internet is down. She talks on {host}, your GPU host.', { host }) : t('The internet is down and no model on a GPU host is connected.');
  else if (!v.settings.on) line = t('Online. The switch is off: when the internet drops she can’t answer.');
  else line = host ? t('Online. If the internet drops, she switches to {host} on your GPU host.', { host }) : t('Online. To keep talking when the internet drops, connect a model on your GPU host.');
  say('#off-line', line);
  $('#off-line')?.classList.toggle('bad', v.internet === 'down' && !v.model);
}

export async function loadOfflinePage() {
  if (!$('#off-on')) return;
  try {
    const [v, gpu] = await Promise.all([api('/offline'), api('/gpu').catch(() => null)]);
    renderOfflineLine(v);
    $('#off-on').checked = v.settings.on;
    $('#off-private').checked = v.settings.private;
    const sel = $('#off-provider');
    const onHost = (gpu?.host?.providers ?? []).filter((p) => p.onHost);
    sel.replaceChildren(new Option(t('The first one on the GPU host'), ''), ...onHost.map((p) => new Option(p.label, p.id)));
    sel.value = v.settings.model?.providerId ?? '';
    $('#off-model').value = v.settings.model?.model ?? '';
    sel.disabled = !onHost.length;
    $('#off-model').disabled = !onHost.length;
    const box = $('#off-connect');
    if (v.needsHost) await renderGpuConnect(box, 'llm');
    else box.replaceChildren();
  } catch (err) {
    say('#off-status', err.message);
  }
}

async function saveOffline() {
  const pid = $('#off-provider').value;
  const model = $('#off-model').value.trim();
  try {
    await api('/settings', { method: 'PUT', body: { offlineFallback: { on: $('#off-on').checked, private: $('#off-private').checked, model: pid && model ? { providerId: pid, model } : null } } });
    say('#off-status', t('Saved.'));
    await loadOfflinePage();
  } catch (err) {
    say('#off-status', err.message);
  }
}

// ---- P6: my tests ----------------------------------------------------------------------------------

let tests = null;
let providers = [];
let openRun = null;
let poll = 0;
const pct = (x) => (x === null || x === undefined ? '–' : `${Math.round(x * 100)}`);

export async function loadMyTestsPage() {
  if (!$('#ot-sets')) return;
  try {
    const [d, s] = await Promise.all([api('/own-tests'), api('/settings')]);
    tests = d;
    providers = (s.providers ?? []).map((p) => ({ id: p.id, label: p.label || p.id, model: p.defaultModel ?? '' }));
    renderTests();
    if (tests.busy) watchRun(tests.busy);
  } catch (err) {
    say('#ot-status', err.message);
  }
}

function checksLine(c) {
  const bits = [];
  if (c.mustInclude?.length) bits.push(t('must use: {words}', { words: c.mustInclude.join(', ') }));
  if (c.mustNot?.length) bits.push(t('must not use: {words}', { words: c.mustNot.join(', ') }));
  if (c.minWords) bits.push(c.minWords === 1 ? t('at least 1 word') : t('at least {n} words', { n: c.minWords }));
  if (c.maxWords) bits.push(c.maxWords === 1 ? t('at most 1 word') : t('at most {n} words', { n: c.maxWords }));
  return bits.join(' · ');
}
const list = (v) => v.split(',').map((x) => x.trim()).filter(Boolean);

function field(ph, cls = '') {
  const i = el('input', cls);
  i.placeholder = ph;
  i.setAttribute('aria-label', ph);
  return i;
}

function setCard(s) {
  const card = el('details', 'ot-set');
  card.open = openSet === s.id;
  card.addEventListener('toggle', () => card.open && (openSet = s.id));
  const sum = el('summary', '');
  sum.append(el('strong', '', s.name), el('span', 'muted small', ` · ${s.kind === 'picture' ? t('Pictures') : t('Writing')} · ${s.items.length === 1 ? t('1 prompt') : t('{n} prompts', { n: s.items.length })}`));
  card.append(sum);
  const ul = el('ul', 'ot-items');
  for (const it of s.items) {
    const li = el('li', 'ot-item');
    li.append(el('span', 'ot-prompt', it.prompt));
    const c = checksLine(it.checks);
    if (c) li.append(el('span', 'muted small', c));
    li.append(btn(t('Remove'), 'ghost small', () => act(() => api(`/own-tests/items/${it.id}`, { method: 'DELETE' }))));
    ul.append(li);
  }
  card.append(ul);
  // A new prompt (with checks for writing).
  const add = el('div', 'ot-add');
  const prompt = document.createElement('textarea');
  prompt.rows = 2;
  prompt.maxLength = 2000;
  prompt.placeholder = s.kind === 'picture' ? t('A picture prompt (a red bicycle by a lake at dawn)') : t('A prompt you really send (write a short thank-you email to Alex)');
  prompt.setAttribute('aria-label', t('New prompt'));
  add.append(prompt);
  let inc;
  let not;
  let min;
  let max;
  if (s.kind === 'writing') {
    inc = field(t('Words it must use, with commas'));
    not = field(t('Words it must not use, with commas'));
    min = field(t('Fewest words'), 'ot-num');
    max = field(t('Most words'), 'ot-num');
    min.type = max.type = 'number';
    min.min = max.min = '1';
    add.append(inc, not, min, max);
  }
  add.append(
    btn(t('Add the prompt'), 'small', () => {
      if (!prompt.value.trim()) return say('#ot-status', t('Write the prompt first.'));
      const checks = s.kind === 'writing' ? { mustInclude: list(inc.value), mustNot: list(not.value), minWords: Number(min.value) || undefined, maxWords: Number(max.value) || undefined } : undefined;
      void act(() => api(`/own-tests/sets/${s.id}/items`, { method: 'POST', body: { prompt: prompt.value.trim(), ...(checks ? { checks } : {}) } }));
    }),
  );
  card.append(add);
  card.append(runForm(s));
  // Its runs.
  const runs = tests.runs.filter((r) => r.setId === s.id);
  if (runs.length) {
    const rl = el('ul', 'ot-runs');
    for (const r of runs.slice(0, 5)) {
      const li = el('li', 'small');
      li.append(el('span', '', `${new Date(r.startedAt).toLocaleString()} · ${runState(r)} · ${t('{done} of {total}', { done: r.done, total: r.total })}`), btn(t('Open'), 'ghost small', () => void showRun(r.id)));
      if (r.status !== 'running') li.append(btn(t('Remove'), 'ghost small', () => act(() => api(`/own-tests/runs/${r.id}`, { method: 'DELETE' }))));
      rl.append(li);
    }
    card.append(rl);
  }
  const foot = el('div', 'ot-foot');
  foot.append(
    btn(t('Rename'), 'ghost small', () => {
      const name = window.prompt(t('New name'), s.name);
      if (name?.trim()) void act(() => api(`/own-tests/sets/${s.id}`, { method: 'PATCH', body: { name } }));
    }),
    btn(t('Remove the set'), 'ghost small danger', () => {
      if (window.confirm(t('Remove “{name}” with its prompts and results?', { name: s.name }))) void act(() => api(`/own-tests/sets/${s.id}`, { method: 'DELETE' }));
    }),
  );
  card.append(foot);
  return card;
}
let openSet = null;

const runState = (r) => ({ running: t('Running'), done: t('Done'), stopped: t('Stopped'), failed: t('Failed') })[r.status] ?? r.status;

function modelRow(p) {
  const row = el('label', 'row ot-model');
  const cb = el('input');
  cb.type = 'checkbox';
  const m = field(t('Model name'), 'ot-model-name');
  m.value = p.model;
  row.append(cb, el('span', '', p.label), m);
  return { row, cb, m, p };
}

function runForm(s) {
  const box = el('div', 'ot-runform');
  if (!s.items.length) return box;
  box.append(el('strong', 'small', s.kind === 'picture' ? t('Run it on her picture engine') : t('Run it on these models')));
  let rows = [];
  if (s.kind === 'writing') {
    rows = providers.map(modelRow);
    for (const r of rows) box.append(r.row);
  }
  const paidL = el('label', 'row');
  const paid = el('input');
  paid.type = 'checkbox';
  paidL.append(paid, el('span', '', t('Include paid models (they cost a little per answer)')));
  const judgeL = el('label', 'row ot-judge');
  const jSel = document.createElement('select');
  jSel.setAttribute('aria-label', t('Judge'));
  jSel.append(new Option(t('No judge'), ''), ...providers.map((p) => new Option(p.label, p.id)));
  const jModel = field(t('Judge model'), 'ot-model-name');
  jSel.addEventListener('change', () => (jModel.value = providers.find((p) => p.id === jSel.value)?.model ?? ''));
  judgeL.append(el('span', '', s.kind === 'picture' ? t('A model that can see scores each picture:') : t('A model scores each answer too:')), jSel, jModel);
  box.append(paidL, judgeL);
  box.append(
    btn(t('Start the run'), 'small', async () => {
      const models = rows.filter((r) => r.cb.checked && r.m.value.trim()).map((r) => ({ providerId: r.p.id, model: r.m.value.trim() }));
      try {
        const r = await api('/own-tests/runs', { method: 'POST', body: { setId: s.id, models, includePaid: paid.checked, judge: jSel.value && jModel.value.trim() ? { providerId: jSel.value, model: jModel.value.trim() } : null } });
        tests = { ...tests, ...r };
        renderTests();
        watchRun(r.run.id);
      } catch (err) {
        say('#ot-status', err.message);
      }
    }),
  );
  return box;
}

function watchRun(id) {
  clearInterval(poll);
  poll = setInterval(async () => {
    if (!$('#ot-sets')?.isConnected || document.querySelector('[data-page="models-mytests"]')?.hidden) return clearInterval(poll);
    try {
      const d = await api(`/own-tests/runs/${id}`);
      say('#ot-status', t('Run: {done} of {total}', { done: d.run.done, total: d.run.total }));
      if (d.run.status !== 'running') {
        clearInterval(poll);
        say('#ot-status', '');
        await loadMyTestsPage();
        await showRun(id);
      }
    } catch {
      clearInterval(poll);
    }
  }, 3000);
}

async function act(fn) {
  try {
    const r = await fn();
    tests = r?.sets ? { ...tests, ...r } : await api('/own-tests');
    renderTests();
  } catch (err) {
    say('#ot-status', err.message);
  }
}

function renderTests() {
  const box = $('#ot-sets');
  if (!box || !tests) return;
  box.replaceChildren(...(tests.sets.length ? tests.sets.map(setCard) : [el('p', 'muted empty', t('No test sets yet. Make one above.'))]));
  const sc = $('#ot-scores');
  if (!tests.scores.length) sc.replaceChildren(el('p', 'muted small', t('No results yet.')));
  else {
    const tb = el('table', 'ot-score-table');
    const head = el('tr');
    for (const h of [t('Model'), t('Score'), t('Checks'), t('Your stars'), t('Judge'), t('Answers')]) head.append(el('th', '', h));
    tb.append(head);
    for (const m of tests.scores) {
      const tr = el('tr');
      for (const v of [`${m.model} · ${providers.find((p) => p.id === m.providerId)?.label ?? m.providerId}`, pct(m.score), pct(m.checks), pct(m.stars), pct(m.judge), String(m.answers)]) tr.append(el('td', '', v));
      tb.append(tr);
    }
    sc.replaceChildren(tb);
  }
}

/** One run: its answers by prompt, blind (A, B, C) until he reveals; stars per answer. */
async function showRun(id) {
  const box = $('#ot-run');
  if (!box) return;
  let d;
  try {
    d = await api(`/own-tests/runs/${id}`);
  } catch (err) {
    return say('#ot-status', err.message);
  }
  openRun = id;
  box.hidden = false;
  const out = [el('h3', '', t('Results: {name}', { name: d.set?.name ?? '' }))];
  if (d.run.note) out.push(el('p', 'muted small', t(d.run.note)));
  out.push(el('p', 'muted small', d.run.revealed ? t('The models are shown.') : t('Rate each answer, then reveal which model wrote it.')));
  for (const item of d.set?.items ?? []) {
    const sec = el('section', 'ot-prompt-sec');
    sec.append(el('p', 'ot-prompt', item.prompt));
    const grid = el('div', 'ot-grid');
    for (const r of d.results.filter((x) => x.itemId === item.id)) {
      const a = el('article', 'ot-answer');
      a.append(el('strong', '', d.run.revealed && r.model ? `${r.letter} · ${r.model}` : r.letter));
      if (r.error) a.append(el('p', 'bad small', r.error));
      else if (r.picture) {
        const img = el('img', 'ot-pic');
        img.src = `/api/own-tests/results/${r.id}/picture`;
        img.alt = t('Picture {letter}', { letter: r.letter });
        img.loading = 'lazy';
        a.append(img);
      } else a.append(el('p', 'ot-text', r.text));
      if (r.checksTotal) a.append(el('p', r.checksPassed === r.checksTotal ? 'small ot-pass' : 'small ot-miss', t('Checks: {n} of {total}', { n: r.checksPassed, total: r.checksTotal })));
      for (const m of r.misses) a.append(el('p', 'muted small', t(m.t, m.p)));
      if (r.judgeScore !== null) a.append(el('p', 'muted small', t('Judge: {n} of 100', { n: pct(r.judgeScore) })));
      a.append(starRow(r));
      grid.append(a);
    }
    sec.append(grid);
    out.push(sec);
  }
  const acts = el('div', 'ot-foot');
  if (d.run.status === 'running') acts.append(btn(t('Stop'), 'ghost small', () => void api(`/own-tests/runs/${id}/stop`, { method: 'POST', body: {} }).then(() => showRun(id))));
  if (!d.run.revealed && d.run.status !== 'running') acts.append(btn(t('Reveal the models'), 'small', async () => (await api(`/own-tests/runs/${id}/reveal`, { method: 'POST', body: {} }), showRun(id))));
  acts.append(btn(t('Close'), 'ghost small', () => ((box.hidden = true), (openRun = null))));
  out.push(acts);
  box.replaceChildren(...out);
  box.scrollIntoView?.({ block: 'nearest' });
}

function starRow(r) {
  const row = el('div', 'ot-stars');
  row.setAttribute('role', 'radiogroup');
  row.setAttribute('aria-label', t('Your stars for {letter}', { letter: r.letter }));
  for (let i = 1; i <= 5; i++) {
    const b = btn(i <= (r.stars ?? 0) ? '★' : '☆', 'ghost ot-star', async () => {
      try {
        await api(`/own-tests/results/${r.id}`, { method: 'POST', body: { stars: i } });
        r.stars = i;
        for (const [k, s] of [...row.children].entries()) s.textContent = k < i ? '★' : '☆';
        tests = await api('/own-tests');
        renderTests();
        if (openRun) $('#ot-run').hidden = false;
      } catch (err) {
        say('#ot-status', err.message);
      }
    });
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', t('{n} of 5 stars', { n: i }));
    row.append(b);
  }
  return row;
}
