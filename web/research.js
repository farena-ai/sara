// EC6 (docs/RESEARCH.md): Library → Research a question. He types a question; she drafts a plan
// (steps and web searches) that he edits and starts; while she reads, the pages read and the pages
// that failed (with the reason) are listed live, with "Write the report now" and Stop. The report
// (every sentence links a page she read) is kept in her Library and downloads as PDF or Word.
// Polls the run every 1.5 s while it works; nothing here calls a model or fetches a page itself.
import { parse, toDom } from './markdown.js';
import { serverText, t } from './naming.js';
import { activeRuns, budgetBits, capLine, progressBits, runButtons, statusLine, topicLine, working } from './research-card.js';
import { humanizeButton } from './humanize.js';
import { showLibSection } from './lib-sections.js';

const $ = (s) => document.querySelector(s);
const POLL_MS = 1500;
let runId = null;
let timer = null;
let draft = null;
let limits = { pageChoices: [4, 8, 12, 20], defaultPages: 8, maxSteps: 5, maxSearches: 3 };
// S1: whether the web and his Library can be read now (GET /api/research).
let avail = { web: { ready: true }, library: { ready: false }, privateLocal: false };

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? 'GET',
    headers: opts.body !== undefined ? { 'content-type': 'application/json' } : {},
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(serverText(data, `HTTP ${res.status}`)), { status: res.status });
  return data;
}
const btn = (label, cls, onClick) => {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
};
const tip = (text) => {
  const b = el('button', 'tip', '?');
  b.type = 'button';
  b.dataset.tip = text;
  b.setAttribute('aria-label', t('What is this?'));
  return b;
};
/** A labelled control with its ? tip. */
function field(label, input, help) {
  const id = `rs-${Math.random().toString(36).slice(2, 9)}`;
  input.id = id;
  const l = el('label', 'rs-label', label);
  l.htmlFor = id;
  const row = el('div', 'rs-field');
  row.append(el('div', 'rs-label-row'), input);
  row.firstChild.append(l, tip(help));
  return row;
}

const STATUS_WORDS = {
  planning: () => t('Drafting a plan…'),
  plan: () => t('Check the plan, change anything, then start.'),
  queued: () => t('Waiting its turn…'),
  running: () => t('Searching and reading pages…'),
  writing: () => t('Writing the report…'),
  done: () => t('The report is ready and kept in her Library.'),
  stopped: () => t('Stopped. The report shows what was found and what is missing.'),
  failed: () => t('This run could not finish.'),
};

function stopPolling() {
  clearTimeout(timer);
  timer = null;
}

/** Opens the Research view inside the Library window. */
export async function openResearch(id = null) {
  showLibSection('lib-research');
  runId = id;
  draft = null;
  await render();
}
export function closeResearch() {
  stopPolling();
  $('#lib-research').hidden = true;
}

async function render() {
  stopPolling();
  const host = $('#lib-r-body');
  if (!host || $('#lib-research').hidden) return;
  try {
    if (runId == null) {
      const r = await api('/research');
      limits = r.limits ?? limits;
      showAtOnce();
      avail = { web: r.web ?? avail.web, library: r.library ?? avail.library, privateLocal: Boolean(r.privateLocal) };
      // C23: every run that is not over has its own row (status, counts, buttons); the rest are below.
      const active = activeRuns(r.runs);
      host.replaceChildren(askForm(r), activeList(active), pastRuns(r.runs.filter((x) => !active.includes(x))));
      if (active.some((x) => working(x.status))) timer = setTimeout(() => void render(), POLL_MS);
      return;
    }
    const { run } = await api(`/research/${runId}`);
    if (!limits.budgetPages || run.status === 'plan') {
      const all = await api('/research').catch(() => ({}));
      limits = all.limits ?? limits;
      if (all.web) avail = { web: all.web, library: all.library, privateLocal: Boolean(all.privateLocal) };
    }
    host.replaceChildren(runView(run));
    if (working(run.status) || (run.topic && run.topic.status !== 'ready' && run.topic.status !== 'failed')) timer = setTimeout(() => void render(), POLL_MS);
  } catch (e) {
    host.replaceChildren(el('p', 'small error', e.status === 403 ? t('Only the owner of this server can turn this on.') : e.message));
  }
}

function askForm(r) {
  const box = el('div', 'rs-ask');
  const q = document.createElement('textarea');
  q.rows = 3;
  q.maxLength = 500;
  q.placeholder = t('For example: do heat pumps work in cold climates?');
  box.append(field(t('Your question'), q, t('She drafts a plan first and reads nothing until you start it. She uses your web search and reads public pages only; every sentence of the report links the page it came from.')));
  if (!r.ready) box.append(el('p', 'small error', serverText({ error: r.why }, r.why ?? '')));
  else if (r.web && !r.web.ready) box.append(el('p', 'small muted', `${serverText({ error: r.why }, r.why ?? '')} ${t('She can still research your Library.')}`));
  const status = el('p', 'small', '');
  status.setAttribute('role', 'status');
  const go = btn(t('Draft a plan'), '', async () => {
    go.disabled = true;
    try {
      const made = await api('/research', { method: 'POST', body: { question: q.value } });
      runId = made.run.id;
      await render();
    } catch (e) {
      status.textContent = e.message;
      status.classList.add('error');
      go.disabled = false;
    }
  });
  go.disabled = !r.ready;
  const acts = el('div', 'actions-left');
  acts.append(go);
  box.append(acts, status);
  return box;
}

/** C23: the runs that are not over, each with its own status, counts and buttons. */
function activeList(runs) {
  const box = el('div', 'rs-active');
  if (!runs.length) return box;
  box.append(el('h3', '', t('Working now')), el('p', 'muted small', (limits.atOnce ?? 2) === 1 ? t('1 run works at a time; the others wait their turn, in order.') : t('Up to {n} runs work at the same time; the others wait their turn, in order.', { n: limits.atOnce ?? 2 })));
  for (const run of runs) {
    const row = el('div', 'rs-active-run');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', run.question);
    const st = el('p', 'small', statusLine(run));
    st.setAttribute('role', 'status');
    row.append(btn(run.question, 'rs-doc-link rs-past-q', () => {
      runId = run.id;
      void render();
    }), st);
    if (run.status !== 'plan' && run.status !== 'planning') row.append(progressBits(run));
    row.append(runButtons(run, act, { open: false }));
    box.append(row);
  }
  return box;
}

function pastRuns(runs) {
  const box = el('div', 'rs-past');
  if (!runs.length) return box;
  box.append(el('h3', '', t('Earlier research')));
  for (const r of runs) {
    const b = btn('', 'rs-past-run', () => {
      runId = r.id;
      void render();
    });
    b.append(el('span', 'rs-past-q', r.question), el('span', 'muted small', STATUS_WORDS[r.status]?.() ?? r.status));
    box.append(b);
  }
  return box;
}

function runView(run) {
  const box = el('div', 'rs-run');
  // C23: back to the list, to ask another question while this one works.
  box.append(btn(t('← All research'), 'ghost small', () => {
    runId = null;
    draft = null;
    void render();
  }));
  box.append(el('h3', 'rs-question', run.question));
  const st = el('p', 'small', run.status === 'plan' ? STATUS_WORDS.plan() : statusLine(run));
  st.setAttribute('role', 'status');
  box.append(st);
  if (run.status === 'plan') box.append(planEditor(run));
  if (run.status === 'queued' || run.status === 'running' || run.status === 'paused') box.append(capLine(run));
  // 3.1.2: progress, the budget he can raise, Pause / Resume, Save as a skill (web/research-card.js).
  if (run.status !== 'plan' && run.status !== 'planning') box.append(progressBits(run));
  if (run.status === 'queued' || run.status === 'running' || run.status === 'paused') box.append(budgetBits(run, limits, () => void render()));
  if (run.status !== 'plan') box.append(runButtons(run, act, { open: false }));
  const tl = topicLine(run);
  if (tl) box.append(tl);
  if (run.report) box.append(reportView(run));
  if (run.sources.length || run.searched.length) box.append(sourceLists(run));
  return box;
}

async function act(path, body = {}) {
  try {
    await api(path, { method: 'POST', body });
  } catch (e) {
    alert(e.message);
  }
  await render();
}

function planEditor(run) {
  draft ??= { ...structuredClone(run.plan), reach: { ...run.reach } };
  const box = el('div', 'rs-plan');
  draft.steps.forEach((step, i) => {
    const row = el('fieldset', 'rs-step');
    row.append(el('legend', 'small', t('Step {n}', { n: i + 1 })));
    const q = document.createElement('input');
    q.type = 'text';
    q.maxLength = 300;
    q.value = step.question;
    q.addEventListener('input', () => (step.question = q.value));
    const s = document.createElement('input');
    s.type = 'text';
    s.value = step.searches.join('; ');
    s.addEventListener('input', () => (step.searches = s.value.split(';').map((x) => x.trim()).filter(Boolean)));
    row.append(field(t('What to find out'), q, t('One part of your question. The report says plainly when no page she read answers it.')), field(t('Web searches'), s, t('Up to 3 searches for this step, separated by ";". Each one goes to your web search setup.')));
    if (draft.steps.length > 1) row.append(btn(t('Remove this step'), 'ghost small', () => {
      draft.steps.splice(i, 1);
      void render();
    }));
    box.append(row);
  });
  if (draft.steps.length < limits.maxSteps) box.append(btn(t('Add a step'), 'ghost small', () => {
    draft.steps.push({ question: '', searches: [] });
    void render();
  }));
  const pages = document.createElement('select');
  for (const n of limits.pageChoices) pages.append(new Option(n === 1 ? t('up to 1 page') : t('up to {n} pages', { n }), String(n), false, n === draft.pages));
  pages.addEventListener('change', () => (draft.pages = Number(pages.value)));
  box.append(field(t('Pages to read'), pages, t('At most this many pages are read. More pages take longer and use more of your model; you can write the report early at any time.')));
  box.append(reachBox(run), capLine(run));
  const status = el('p', 'small', '');
  const acts = el('div', 'actions-left');
  acts.append(
    btn(t('Start'), '', async () => {
      try {
        await api(`/research/${run.id}/plan`, { method: 'PUT', body: draft });
        await api(`/research/${run.id}/start`, { method: 'POST', body: {} });
        draft = null;
      } catch (e) {
        status.textContent = e.message;
        status.classList.add('error');
        return;
      }
      await render();
    }),
    btn(t('Cancel'), 'ghost', () => {
      draft = null;
      void act(`/research/${run.id}/stop`);
    }),
  );
  box.append(acts, status);
  return box;
}

/** S1: where she reads (the web, his Library) and whether only models on this computer may write. */
function reachBox(run) {
  const box = el('fieldset', 'rs-reach');
  box.append(el('legend', 'small', t('Where she reads')));
  const forced = avail.privateLocal || run.conversationPrivate;
  const row = (label, key, on, help, ok = true) => {
    const id = `rs-reach-${key}`;
    const l = el('label', 'rs-check');
    const c = document.createElement('input');
    c.type = 'checkbox';
    c.id = id;
    c.checked = Boolean(on);
    c.disabled = !ok;
    c.addEventListener('change', () => (draft.reach[key] = c.checked));
    l.append(c, document.createTextNode(` ${label} `));
    const wrap = el('div', 'rs-check-row');
    wrap.append(l, tip(help));
    return wrap;
  };
  box.append(
    row(t('The web'), 'web', draft.reach.web, t('Searches the web with your web search and reads public pages. Off in Nothing leaves this computer mode; in a private chat only when you tick it.'), avail.web.ready && !avail.privateLocal),
    row(t('Your Library'), 'library', draft.reach.library, t('Looks the same searches up in your own files in her Library and cites them like pages.'), avail.library.ready),
    row(t('Only models on this computer'), 'localOnly', draft.reach.localOnly, t('Plans and writes only with models on your own hardware. Always on for private chats and in Nothing leaves this computer mode.'), !forced),
  );
  return box;
}

function reportView(run) {
  const box = el('div', 'rs-report');
  const acts = el('div', 'actions-left');
  const link = (label, href) => {
    const a = el('a', 'button ghost small', label);
    a.href = href;
    a.download = '';
    return a;
  };
  const base = `/api/research/${run.id}/`;
  acts.append(link(t('Download PDF'), `${base}export?format=pdf`), link(t('Download Word'), `${base}export?format=docx`), link(t('Download Markdown'), `${base}export?format=md`));
  // S11: Make it sound human: side by side; Keep replaces the report (downloads use it).
  acts.append(humanizeButton({ researchId: run.id }, run.question, () => void render(), 'ghost small'));
  if (run.reportDocId) acts.append(btn(t('Open in her Library'), 'ghost small', () => void import('./library.js').then((m) => m.openLibrary(run.reportDocId))));
  const md = el('div', 'rs-report-text');
  md.append(toDom(parse(run.report)));
  box.append(acts, md, btn(t('Research something else'), 'ghost small', () => {
    runId = null;
    void render();
  }));
  return box;
}

function sourceLists(run) {
  const box = el('div', 'rs-sources');
  const read = run.sources.filter((s) => s.status === 'read');
  const failed = run.sources.filter((s) => s.status === 'failed');
  const blocked = run.sources.filter((s) => s.status === 'blocked');
  box.append(el('h3', '', t('Sources read ({n})', { n: read.length })));
  const ul = el('ol', 'rs-list');
  for (const s of read) {
    const li = el('li');
    // S1: his own file (a Library source) opens in her Library, not as a web page.
    if (s.via === 'library') {
      const docId = Number(s.url.slice('library:'.length));
      li.append(btn(s.title, 'rs-doc-link', () => void import('./library.js').then((m) => m.openLibrary(docId))), el('span', 'muted small', ` · ${t('your Library')}`));
    } else {
      const a = el('a', '', s.title);
      a.href = s.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      li.append(a, el('span', 'muted small', ` · ${new URL(s.url).host}`));
    }
    ul.append(li);
  }
  if (!read.length) box.append(el('p', 'muted small', t('None yet.')));
  else box.append(ul);
  box.append(el('h3', '', t('Could not be read ({n})', { n: failed.length })));
  const fl = el('ul', 'rs-list');
  for (const s of failed) {
    const li = el('li');
    li.append(el('span', 'rs-url', s.url), el('span', 'small error', ` · ${s.reasonText}`));
    fl.append(li);
  }
  if (failed.length) box.append(fl);
  else box.append(el('p', 'muted small', t('None.')));
  // 3.1.2: sites that block automated readers are not failures: listed apart.
  if (blocked.length) {
    box.append(el('h3', '', t('Sites that block automated readers ({n})', { n: blocked.length })));
    const bl = el('ul', 'rs-list');
    for (const s of blocked) {
      const li = el('li');
      li.append(el('span', 'rs-url', s.url), el('span', 'muted small', ` · ${s.reasonText}`));
      bl.append(li);
    }
    box.append(bl);
  }
  if (run.searched.length) box.append(el('p', 'muted small', t('Searches run: {list}', { list: run.searched.join('; ') })));
  return box;
}

$('#library')?.addEventListener('close', stopPolling);

/** T139: Runs at once (1 to 4), above the list; saved at once, and a place that came free starts the next run. */
function showAtOnce() {
  const sel = $('#rs-at-once');
  if (sel && limits.atOnce) sel.value = String(limits.atOnce);
}
$('#rs-at-once')?.addEventListener('change', async (e) => {
  const sel = e.target;
  try {
    const r = await api('/research/settings', { method: 'PUT', body: { atOnce: Number(sel.value) } });
    limits = { ...limits, atOnce: r.atOnce };
  } catch (err) {
    alert(err.message);
    showAtOnce();
  }
  void render();
});
