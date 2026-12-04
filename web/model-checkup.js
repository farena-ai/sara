// T96 (F2): the model check-up on Settings → Models & usage → Which model does what. The person picks
// a model and presses Start; the server (/api/model-jobs/checkup, src/model-checkup-full.ts) asks it
// a short subset of the evals and keeps a plain-words report per model. Before Start the dialog says
// how many calls it makes and, for a model paid per call, that it is paid. Nothing runs by itself:
// the page only polls the server's own state while a run goes on and the dialog is open.
import { t } from './naming.js';

const $ = (s) => document.querySelector(s);
const POLL_MS = 1500;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

// ---------- small pure parts (test/t96-model-checkup-web.test.ts) ----------

/** What a check-up costs and takes, in plain words, before it starts. */
export function planWords(plan) {
  if (!plan) return { lines: [], paid: false };
  const calls = Number(plan.calls) || 0;
  const minutes = Math.max(1, Math.round(Number(plan.minutes) || 1));
  const lines = [minutes <= 1 ? t('About {n} short calls to this model, about a minute.', { n: calls }) : t('About {n} short calls to this model, about {m} minutes.', { n: calls, m: minutes })];
  const paid = plan.billing === 'api';
  if (paid) lines.push(calls === 1 ? t('This model is paid by use: the check-up makes about 1 call on your key.') : t('This model is paid by use: the check-up makes about {n} calls on your key.', { n: calls }));
  else if (plan.billing === 'subscription') lines.push(t('Counts toward your plan, not paid per call.'));
  else if (plan.billing === 'local') lines.push(t('On your own hardware: nothing to pay.'));
  return { lines, paid };
}

/** The live line while a run goes on. */
export function progressWords(run) {
  if (!run) return '';
  const what = { tools: t('tools'), crisis: t('a hard talk'), memory: t('her notes about you'), consistency: t('staying herself') }[run.area] ?? '';
  const total = Number(run.of) || 0;
  return total === 1 ? t('Checking {what}: {done} of 1 call.', { what, done: Number(run.done) || 0 }) : t('Checking {what}: {done} of {of} calls.', { what, done: Number(run.done) || 0, of: total });
}

/** The report's lines, translated: weak spots first, then notes, then what it does well. */
export function reportLines(result) {
  const lines = (result?.lines ?? []).map((l) => ({ good: Boolean(l.good), note: Boolean(l.note), text: t(l.key, l.params) }));
  return [...lines.filter((l) => !l.good && !l.note), ...lines.filter((l) => l.note), ...lines.filter((l) => l.good)];
}

/** One line for a kept result in the list. */
export function resultHead(r) {
  const when = r?.at ? new Date(r.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '';
  if (r?.error) return t('{model} · {when} · could not be finished', { model: r.model, when });
  const base = (r.of ?? 0) === 1 ? t('{model} · {when} · {n} of 1 check passed', { model: r.model, when, n: r.passed ?? 0 }) : t('{model} · {when} · {n} of {of} checks passed', { model: r.model, when, n: r.passed ?? 0, of: r.of ?? 0 });
  return r.weak ? `${base} · ${t('has weak spots')}` : base;
}

/**
 * T153 (C10): the words above her line for a model: the built-in line for its family (and whether it
 * is used), or that there is none. `view` is the server's /model-jobs/persona-line answer.
 */
export function lineWords(view) {
  if (!view) return { builtIn: '', showToggle: false };
  if (!view.builtIn) return { builtIn: t('No built-in line for this model. Add your own below if she sounds different on it.'), showToggle: false };
  return { builtIn: t('Built in for this kind of model: "{line}"', { line: view.builtIn.line }), showToggle: true };
}

// ---------- the dialog ----------

const ck = { ctx: null, pick: null, plan: null, results: [], running: null, poll: 0, planSeq: 0, shown: null, line: null, lineFor: '' };

/**
 * ctx: { api, modelPick(blank, cur), useModel(job, providerId, model) → Promise<boolean>, labelOf(providerId) → string,
 *        defaultModel() → { providerId, model } | null }
 */
export function initModelCheckup(ctx) {
  ck.ctx = ctx;
  $('#checkup-open')?.addEventListener('click', () => openCheckup());
  $('#checkup-start')?.addEventListener('click', () => void start());
  $('#checkup-stop')?.addEventListener('click', () => void stop());
  $('#checkup-line-save')?.addEventListener('click', () => void saveLine());
  $('#checkup-line-on')?.addEventListener('change', () => void saveLine());
  $('#checkup-dialog')?.addEventListener('close', () => {
    clearTimeout(ck.poll);
    ck.poll = 0;
  });
}

/** Opens the dialog, with a model already picked when given (the Talking row's Check-up…). */
export function openCheckup(picked = null) {
  const d = $('#checkup-dialog');
  if (!d || !ck.ctx) return;
  // Opened from the top of the page: the default talking model to start with.
  const model = picked ?? ck.ctx.defaultModel?.() ?? null;
  const box = $('#checkup-pick');
  ck.pick = ck.ctx.modelPick(t('Choose a provider'), model ?? undefined);
  ck.pick.sel.setAttribute('aria-label', t('Model check-up: provider'));
  ck.pick.chooser.el.querySelector('select')?.setAttribute('aria-label', t('Model check-up: model'));
  box.replaceChildren(ck.pick.sel, ck.pick.chooser.el);
  const changed = () => {
    ck.shown = null;
    void refresh();
  };
  ck.pick.sel.addEventListener('change', changed);
  ck.pick.chooser.el.addEventListener('change', changed);
  ck.shown = model ? { providerId: model.providerId, model: model.model } : null;
  $('#checkup-status').textContent = '';
  if (!d.open) d.showModal();
  void refresh();
}

const sameModel = (a, b) => Boolean(a && b && a.providerId === b.providerId && a.model === b.model);

async function refresh() {
  const seq = ++ck.planSeq;
  const v = ck.pick?.value() ?? ck.shown;
  try {
    const q = v ? `?providerId=${encodeURIComponent(v.providerId)}&model=${encodeURIComponent(v.model)}` : '';
    const res = await ck.ctx.api(`/model-jobs/checkup${q}`);
    if (seq !== ck.planSeq) return;
    ck.plan = res.plan ?? null;
    ck.results = res.results ?? [];
    ck.running = res.running ?? null;
    // T153: her line for this model (only fetched again when the model changed).
    if (v?.model && ck.lineFor !== v.model) {
      ck.line = await ck.ctx.api(`/model-jobs/persona-line?model=${encodeURIComponent(v.model)}`).catch(() => null);
      if (seq !== ck.planSeq) return;
      ck.lineFor = ck.line ? v.model : '';
      $('#checkup-line-status').textContent = '';
    } else if (!v?.model) {
      ck.line = null;
      ck.lineFor = '';
    }
  } catch (err) {
    if (seq !== ck.planSeq) return;
    ck.plan = null;
    $('#checkup-status').textContent = err.message;
  }
  paint();
  clearTimeout(ck.poll);
  if (ck.running && $('#checkup-dialog')?.open) ck.poll = setTimeout(() => void refresh(), POLL_MS);
}

function paint() {
  const v = ck.pick?.value() ?? ck.shown;
  const running = ck.running;
  const plan = $('#checkup-plan');
  const words = planWords(ck.plan);
  plan.replaceChildren(...(running ? [] : words.lines.map((l, i) => el('p', i === 1 && words.paid ? 'ck-paid' : '', l))));
  plan.hidden = running || !words.lines.length;
  const startBtn = $('#checkup-start');
  startBtn.hidden = Boolean(running);
  startBtn.disabled = !v || !ck.plan;
  startBtn.textContent = words.paid ? t('Start (paid by use)') : t('Start the check-up');
  $('#checkup-stop').hidden = !running;
  if (running) $('#checkup-status').textContent = `${running.model}: ${progressWords(running)}`;
  else if ($('#checkup-status').dataset.live) $('#checkup-status').textContent = '';
  $('#checkup-status').dataset.live = running ? '1' : '';
  // The report: the picked model's last check-up.
  const r = v ? ck.results.find((x) => sameModel(x, v)) : null;
  $('#checkup-report').replaceChildren(...(r ? report(r) : []));
  paintLine();
  // Earlier check-ups of other models.
  const others = ck.results.filter((x) => !sameModel(x, v));
  const list = $('#checkup-list');
  list.replaceChildren(
    ...others.map((x) => {
      const li = el('li');
      const b = el('button', 'linkish', resultHead(x));
      b.type = 'button';
      b.addEventListener('click', async () => {
        await ck.pick?.set(x.providerId, x.model);
        ck.shown = { providerId: x.providerId, model: x.model };
        void refresh();
      });
      li.append(b);
      return li;
    }),
  );
  $('#checkup-earlier').hidden = !others.length;
}

function report(r) {
  const out = [el('p', 'ck-head', resultHead(r))];
  if (r.error) out.push(el('p', 'small bad', t('The check-up could not be finished: {why}', { why: r.error })));
  const ul = el('ul', 'ck-lines');
  for (const l of reportLines(r)) {
    const li = el('li', l.note ? 'ck-note' : l.good ? 'ck-good' : 'ck-weak');
    li.append(el('span', 'ck-mark', l.note ? '·' : l.good ? '✓' : '!'), el('span', '', l.text));
    li.firstChild.setAttribute('aria-hidden', 'true');
    ul.append(li);
  }
  if (ul.children.length) out.push(ul);
  if (r.suggest) {
    const row = el('div', 'ck-suggest');
    const label = ck.ctx.labelOf?.(r.suggest.providerId);
    row.append(el('span', 'small', t('Another model to try for talking: {model}, {why}', { model: label ? `${label} · ${r.suggest.model}` : r.suggest.model, why: t(r.suggest.why) })));
    const use = el('button', 'ghost small', t('Use for talking'));
    use.type = 'button';
    use.addEventListener('click', async () => {
      const ok = await ck.ctx.useModel('chat', r.suggest.providerId, r.suggest.model);
      $('#checkup-status').textContent = ok ? t('Filled in on the Talking row; it saves by itself.') : '';
    });
    row.append(use);
    out.push(row);
  }
  if (!r.error) out.push(el('p', 'muted small', t('Made-up messages, checked by code the same way as the evals. One run is a short sample, not a verdict.')));
  return out;
}

function paintLine() {
  const box = $('#checkup-line');
  if (!box) return;
  const view = ck.line;
  box.hidden = !view;
  if (!view) return;
  const w = lineWords(view);
  $('#checkup-line-builtin').textContent = w.builtIn;
  $('#checkup-line-on-row').hidden = !w.showToggle;
  $('#checkup-line-on').checked = view.builtInOn !== false;
  const text = $('#checkup-line-text');
  if (document.activeElement !== text) text.value = view.text ?? '';
}

async function saveLine() {
  const view = ck.line;
  if (!view) return;
  const status = $('#checkup-line-status');
  try {
    ck.line = await ck.ctx.api('/model-jobs/persona-line', { method: 'PUT', body: { model: view.model, text: $('#checkup-line-text').value, builtIn: $('#checkup-line-on').checked } });
    status.textContent = t('Saved. She uses it from her next reply on this model.');
  } catch (err) {
    status.textContent = err.message;
  }
  paintLine();
}

async function start() {
  const v = ck.pick?.value();
  if (!v || !ck.plan) return;
  $('#checkup-start').disabled = true;
  try {
    const res = await ck.ctx.api('/model-jobs/checkup', { method: 'POST', body: { ...v, paid: ck.plan.billing === 'api' } });
    ck.running = res.running;
    ck.shown = v;
  } catch (err) {
    $('#checkup-status').textContent = err.message;
  }
  void refresh();
}

async function stop() {
  try {
    await ck.ctx.api('/model-jobs/checkup/stop', { method: 'POST', body: {} });
  } catch {
    /* the next refresh says how it is */
  }
  void refresh();
}
