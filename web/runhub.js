// T212 K (P4 + P7, docs/OVERNIGHT.md and docs/PHONE.md "Runs and approvals"): one place, made for a
// phone too, for what waits for his OK, what is building, the overnight runs and the morning report.
//   GET /api/phone-hub, POST /api/phone-hub/approvals/:id; GET/POST /api/overnight, …/:id/stop|resume.
// A card with a choice to make, computer use, spending or a sandbox question is answered on the
// computer, in its chat (the same rule as the notification buttons). Every server value is set as text.
import { t } from './naming.js';
import { $, api, btn, el, say } from './track-kit.js';

let tab = 'wait';
let timer = 0;
let hub = null;
let night = null;
let ctx = { openChat: (id) => (location.hash = `#c=${id}`), openSettings: (page) => (location.hash = `#view=settings:${page}`) };

const when = (iso) => {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
};
const WHY = () => ({ 'failed-step': t('a step failed'), cpu: t('the server was too busy'), cost: t('it reached its cost limit'), restart: t('the server restarted'), stopped: t('you stopped it'), busy: t('the jobs list was full') });
const STATUS = () => ({ waiting: t('Waiting'), running: t('Running'), paused: t('Paused'), done: t('Done'), failed: t('Failed'), stopped: t('Stopped') });
const JOB = () => ({ running: t('Running'), ok: t('Done'), failed: t('Failed'), stopped: t('Stopped'), interrupted: t('Interrupted'), budget: t('Stopped') });

function showTab(name) {
  tab = name;
  for (const b of document.querySelectorAll('#runs .rh-tab')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  for (const p of document.querySelectorAll('#runs .rh-panel')) p.hidden = p.dataset.tab !== name;
}

function renderWait() {
  const box = $('#rh-wait');
  if (!box || !hub) return;
  box.replaceChildren();
  if (!hub.cards.length) {
    box.append(el('p', 'muted empty', t('Nothing waits for your OK.')));
    return;
  }
  for (const c of hub.cards) {
    const card = el('article', 'rh-card');
    card.append(el('strong', 'rh-card-title', c.summary || c.name));
    if (c.title) card.append(el('p', 'muted small', t('In “{chat}”', { chat: c.title })));
    const acts = el('div', 'rh-acts');
    if (c.phone) {
      const decide = (ok) => async () => {
        for (const b of acts.querySelectorAll('button')) b.disabled = true;
        try {
          await api(`/phone-hub/approvals/${encodeURIComponent(c.id)}`, { method: 'POST', body: { approved: ok } });
          say('#rh-status', ok ? t('Approved.') : t('Declined.'));
        } catch (err) {
          say('#rh-status', err.message);
        }
        await load();
      };
      acts.append(btn(t('Approve'), 'rh-ok', decide(true)), btn(t('Decline'), 'ghost', decide(false)));
    } else card.append(el('p', 'muted small', t('Answer this one in the chat on your computer.')));
    acts.append(btn(t('Open the chat'), 'ghost small', () => openChat(c.conversationId)));
    card.append(acts);
    box.append(card);
  }
}

function openChat(id) {
  $('#runs')?.close?.();
  ctx.openChat(id);
}

function renderBuilds() {
  const box = $('#rh-builds');
  if (!box || !hub) return;
  box.replaceChildren();
  const any = hub.jobs.length || hub.overnight.length || hub.gpu.length;
  if (!any) box.append(el('p', 'muted empty', t('Nothing is building.')));
  if (hub.jobs.length) {
    box.append(el('h3', '', t('Jobs')));
    for (const j of hub.jobs) {
      const row = el('div', `rh-row rh-${j.status}`);
      row.append(el('span', 'rh-pill', JOB()[j.status] ?? j.status), el('span', 'rh-label', j.label), el('span', 'muted small', when(j.endedAt ?? j.startedAt)));
      if (j.tail) {
        const d = document.createElement('details');
        d.append(el('summary', 'small', t('Last lines')), el('pre', 'rh-tail', j.tail));
        row.append(d);
      }
      row.append(btn(t('Open the chat'), 'ghost small', () => openChat(j.conversationId)));
      box.append(row);
    }
  }
  if (hub.overnight.length) {
    box.append(el('h3', '', t('Overnight runs')));
    for (const r of hub.overnight) box.append(el('div', `rh-row rh-${r.status}`, `${STATUS()[r.status] ?? r.status} · ${r.title} · ${r.total === 1 ? t('{done} of 1 step', { done: r.done }) : t('{done} of {total} steps', { done: r.done, total: r.total })}`));
  }
  if (hub.gpu.length) {
    box.append(el('h3', '', t('GPU jobs')));
    for (const g of hub.gpu) box.append(el('div', 'rh-row', `${g.state} · ${g.label}${g.minutes ? ` · ${t('{n} min', { n: g.minutes })}` : ''}`));
  }
}

function runCard(r) {
  const card = el('article', `rh-card rh-${r.status}`);
  const done = r.results.filter((x) => x.status === 'ok').length;
  card.append(el('strong', 'rh-card-title', r.title));
  const bits = [STATUS()[r.status] ?? r.status, r.steps.length === 1 ? t('{done} of 1 step', { done }) : t('{done} of {total} steps', { done, total: r.steps.length })];
  if (r.why) bits.push(WHY()[r.why] ?? r.why);
  if (r.spentUsd) bits.push(`$${r.spentUsd.toFixed(2)}`);
  card.append(el('p', 'small', bits.join(' · ')));
  const ol = el('ol', 'rh-steps');
  r.steps.forEach((s, i) => {
    const res = r.results.find((x) => x.i === i);
    const li = el('li', res ? `rh-step-${res.status}` : i === r.next && r.status === 'running' ? 'rh-step-now' : '', s.label);
    if (res?.tail && res.status !== 'ok') li.title = res.tail;
    ol.append(li);
  });
  card.append(ol);
  const acts = el('div', 'rh-acts');
  const act = (path, body) => async () => {
    try {
      night = await api(`/overnight/${r.id}/${path}`, { method: 'POST', body: body ?? {} });
      renderNight();
    } catch (err) {
      say('#rh-status', err.message);
    }
  };
  if (r.status === 'running' || r.status === 'waiting') acts.append(btn(t('Stop'), 'ghost small', act('stop')));
  else if (r.next < r.steps.length) acts.append(btn(t('Resume now'), 'small', act('resume', { now: true })), btn(t('Resume tonight'), 'ghost small', act('resume', { now: false })));
  if (r.status !== 'running' && r.status !== 'waiting')
    acts.append(
      btn(t('Remove'), 'ghost small danger', async () => {
        if (!window.confirm(t('Remove the run “{title}”?', { title: r.title }))) return;
        try {
          night = await api(`/overnight/${r.id}`, { method: 'DELETE' });
          renderNight();
        } catch (err) {
          say('#rh-status', err.message);
        }
      }),
    );
  acts.append(btn(t('Open the chat'), 'ghost small', () => openChat(r.conversationId)));
  card.append(acts);
  return card;
}

function renderNight() {
  const box = $('#rh-runs');
  if (!box || !night) return;
  box.replaceChildren(...(night.runs.length ? night.runs.map(runCard) : [el('p', 'muted empty', t('No overnight runs yet. Make one below, or ask her in a coding chat (“run the tests and the build tonight”).'))]));
  const l = night.limits;
  if ($('#rh-cores') && document.activeElement?.closest?.('.rh-limits') == null) {
    $('#rh-cores').value = l.cores;
    $('#rh-cpu').value = l.cpuStopPct;
    $('#rh-defusd').value = l.maxUsd;
    $('#rh-reportat').value = l.reportAt;
  }
  renderReport();
}

function renderReport() {
  const box = $('#rh-report');
  if (!box || !night) return;
  const r = night.reports[0];
  if (!r) {
    box.replaceChildren(el('p', 'muted empty', t('No morning report yet. After a night with runs or picture batches, it comes at the time under Overnight → Limits.')));
    return;
  }
  const out = [el('h3', '', t('Morning report, {day}', { day: r.day }))];
  const ul = el('ul', 'rh-report');
  for (const l of r.lines) {
    const li = el('li', `rh-${l.status}`);
    if (l.kind === 'batch') li.textContent = t('Pictures “{title}”: {done} of {total} made', { title: l.title, done: l.done, total: l.total });
    else {
      const bits = [`“${l.title}”`, STATUS()[l.status] ?? l.status, l.total === 1 ? t('{done} of 1 step', { done: l.done }) : t('{done} of {total} steps', { done: l.done, total: l.total })];
      if (l.why) bits.push(WHY()[l.why] ?? l.why);
      if (l.failed) bits.push(t('failed: {steps}', { steps: l.failed }));
      if (l.next && l.status !== 'done') bits.push(t('next: {step}', { step: l.next }));
      li.textContent = bits.join(' · ');
    }
    if (l.usd) li.append(el('span', 'muted', ` · $${Number(l.usd).toFixed(2)}`));
    ul.append(li);
  }
  out.push(ul);
  if (night.reports.length > 1) {
    const d = document.createElement('details');
    d.append(el('summary', 'small', t('Earlier reports')));
    for (const old of night.reports.slice(1)) d.append(el('p', 'small', `${old.day}: ${old.lines.length === 1 ? t('1 line') : t('{n} lines', { n: old.lines.length })}`));
    out.push(d);
  }
  box.replaceChildren(...out);
}

async function load() {
  try {
    [hub, night] = await Promise.all([api('/phone-hub'), api('/overnight')]);
    say('#rh-status', '');
  } catch (err) {
    say('#rh-status', err.message);
    return;
  }
  renderWait();
  renderBuilds();
  renderNight();
  const n = hub.cards.length;
  const b = document.querySelector('#runs .rh-tab[data-tab="wait"]');
  if (b) b.textContent = n ? t('Waiting for you ({n})', { n }) : t('Waiting for you');
}

export async function openRuns(which) {
  const d = $('#runs');
  if (!d) return;
  if (which) showTab(which);
  else showTab(tab);
  await load();
  if (!d.open) d.showModal();
  clearInterval(timer);
  // While it is open: fresh every 15 seconds (a phone left on this page sees new cards).
  timer = setInterval(() => (d.open ? void load() : clearInterval(timer)), 15_000);
}

/** A server event that may change what is shown (an approval, a job): refresh if it is open. */
export function runsEvent() {
  if ($('#runs')?.open) void load();
}

export function initRuns(o = {}) {
  ctx = { ...ctx, ...o };
  $('#open-runs')?.addEventListener('click', () => {
    o.closeSidebar?.();
    void openRuns();
  });
  for (const b of document.querySelectorAll('#runs .rh-tab')) b.addEventListener('click', () => showTab(b.dataset.tab));
  $('#rh-create')?.addEventListener('click', async () => {
    const steps = $('#rh-steps').value.split('\n').map((x) => x.trim()).filter(Boolean).map((command) => ({ command }));
    if (!steps.length) return say('#rh-status', t('Write at least one command.'));
    const usd = $('#rh-maxusd').value;
    try {
      night = await api('/overnight', { method: 'POST', body: { title: $('#rh-title').value.trim(), workspace: $('#rh-ws').value.trim() || 'main', steps, now: $('#rh-now').checked, stopOnFail: $('#rh-stopfail').checked, ...(usd !== '' ? { maxUsd: Number(usd) } : {}) } });
      $('#rh-title').value = '';
      $('#rh-steps').value = '';
      say('#rh-status', $('#rh-now').checked ? t('Made. It starts within a minute.') : t('Made. It starts in your quiet hours.'));
      renderNight();
    } catch (err) {
      say('#rh-status', err.message);
    }
  });
  $('#rh-limits-save')?.addEventListener('click', async () => {
    try {
      await api('/settings', { method: 'PUT', body: { overnight: { cores: Number($('#rh-cores').value), cpuStopPct: Number($('#rh-cpu').value), maxUsd: Number($('#rh-defusd').value), reportAt: $('#rh-reportat').value || '07:00' } } });
      say('#rh-status', t('Saved.'));
      await load();
    } catch (err) {
      say('#rh-status', err.message);
    }
  });
}
