// T209 E (owner, 2026-12-03): the project page in tabs (docs/PROJECT_PAGE.md). The rules (which tabs a
// project shows, links, the next card or section) are in web/project-tabs-core.js; this module draws:
//   the tab bar     Overview, Plan, Build or Write, Ship, People, Chats and files, Map, Workspace. A
//                   document project shows Write instead of Build and Ship. The tab is remembered per
//                   project on this device; #project/<id>/<tab> (or #view=project:<id>:<tab>) opens one.
//   the header      the project's kind, its health dot, the main action (Build next card / Write next
//                   section) and Share (the People tab).
//   two cards       The brief in short (Overview) and Waiting on you for this project (People).
// web/project-home.js draws a tab's cards the first time it shows ('pp-tab' event). Cards marked
// data-expert hide in the Simple view: the app-wide level is read from <html data-level> (web/ui-level.js
// sets it; until it is there the page counts as Expert) and the project's own Simple view (web/project-ease.js).
import { serverText, t } from './naming.js';
import { KIND_WORDS } from './project-brief.js';
import { isHomeTab, mainAction, nextCard, nextSection, pickTab, projectKind, rememberKey, tabsFor } from './project-tabs-core.js';

const $ = (s) => document.querySelector(s);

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
function node(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function button(label, cls, fn) {
  const b = node('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', fn);
  return b;
}
const raw = (n) => {
  n.dataset.raw = '';
  return n;
};
const empty = (text) => node('p', 'muted small', text);

function remembered(id) {
  try {
    return localStorage.getItem(rememberKey(id)) ?? '';
  } catch {
    return '';
  }
}
function remember(id, tab) {
  try {
    localStorage.setItem(rememberKey(id), tab);
  } catch {
    /* a private window: the page opens on Overview next time */
  }
}

// ------------------------------------------------------------------ state

const page = { gen: 0, id: 0, tab: 'chats', kind: 'code', owner: false, workspace: false, shown: ['chats'] };
const kinds = new Map(); // project id -> brief kind, so a page opened again shows its tabs at once
let hooks = { openConversation: null, close: null, openWriting: null };

/** How many times the page was opened; web/project-home.js draws each tab again after a new opening. */
export const pageGeneration = () => page.gen;
/** The tab in front. */
export const currentTab = () => page.tab;
/** 'doc' or 'code' for the open project. */
export const pageKind = () => page.kind;

export function initProjectTabs(o = {}) {
  hooks = { ...hooks, ...o };
  for (const b of document.querySelectorAll('[data-pp-tab]')) b.addEventListener('click', () => selectTab(b.dataset.ppTab));
  // Arrow keys move along the tab bar (the usual tablist keys).
  $('.pp-tabs')?.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const list = [...document.querySelectorAll('[data-pp-tab]')].filter((b) => !b.hidden && b.offsetParent !== null);
    const at = list.indexOf(document.activeElement);
    if (at < 0) return;
    e.preventDefault();
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : (at + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length;
    list[next].focus();
    selectTab(list[next].dataset.ppTab);
  });
  $('#pp-main')?.addEventListener('click', () => void mainClick());
  $('#pp-share')?.addEventListener('click', () => void showProjectCard('.pe-share', 'people'));
  document.addEventListener('pe-health', (e) => {
    if (e.detail?.id === page.id) paintHealth(e.detail);
  });
  // The app-wide Simple or Expert switch (web/ui-level.js sets <html data-level>): the expert tabs follow.
  new MutationObserver(() => {
    if (!page.id && !page.shown.length) return;
    applyTabs();
    if (!page.shown.includes(page.tab)) selectTab(page.shown[0] ?? 'chats', { keep: true });
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-level'] });
}

/**
 * The page opened (again) on project `p` (web/app.js openProjectPage through web/codemap.js). `o.builtin`:
 * a chat app's project; `o.tab`: a tab asked for by a link. Picks the tabs for its kind and opens the
 * asked tab, else the one remembered for this project, else Overview.
 */
export function resetProjectTabs(p, o = {}) {
  page.gen++;
  const body = document.body.classList;
  const member = body.contains('member');
  page.owner = Boolean(p) && !o.builtin && !member && !body.contains('demo');
  page.id = p?.id ?? 0;
  page.workspace = Boolean(p?.workspace);
  page.member = member;
  page.kind = projectKind(kinds.get(page.id) ?? '', page.workspace);
  applyTabs();
  const want = o.tab ?? '';
  selectTab(pickTab(page.shown, want, page.owner ? remembered(page.id) : '', 'overview'), { keep: !want });
  drawHeader();
  $('#pp-main-status').textContent = '';
  if (page.owner && p) void learnKind(p, page.gen, want);
}

/** Shows the tabs of this project and hides the rest (with their panels' code-only or document-only parts). */
function applyTabs() {
  const simple = document.documentElement.dataset.level === 'simple';
  const expertTab = (name) => Boolean(document.querySelector(`[data-pp-tab="${name}"][data-expert]`));
  page.shown = tabsFor({ kind: page.kind, owner: page.owner, workspace: page.workspace, member: page.member }).filter((name) => !(simple && expertTab(name)));
  for (const b of document.querySelectorAll('[data-pp-tab]')) b.hidden = !page.shown.includes(b.dataset.ppTab);
  const home = $('#pp-home');
  if (home) home.dataset.kind = page.kind;
}

/** The brief's kind decides Build and Ship or Write; the page is drawn first with a guess. */
async function learnKind(p, gen, want) {
  let r;
  try {
    r = await briefOf(p.id);
  } catch {
    return;
  }
  if (gen !== page.gen) return;
  const kind = r.brief?.kind ?? '';
  kinds.set(p.id, kind);
  const next = projectKind(kind, page.workspace);
  drawKindBadge(kind);
  if (next === page.kind) return;
  page.kind = next;
  applyTabs();
  drawHeader();
  if (!page.shown.includes(page.tab)) selectTab(pickTab(page.shown, want, remembered(page.id), 'overview'), { keep: true });
}

/**
 * Opens a tab. Home tabs show their panel inside #pp-home; the others are the page's own sections.
 * `keep`: do not store it as this project's choice (the page picked it, not the owner).
 */
export function selectTab(name, o = {}) {
  if (!page.shown.includes(name)) name = page.shown[0] ?? 'chats';
  page.tab = name;
  for (const b of document.querySelectorAll('[data-pp-tab]')) {
    const on = b.dataset.ppTab === name;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  }
  const show = (sel, on) => {
    const el = $(sel);
    if (el) el.hidden = !on;
  };
  show('#pp-overview', name === 'chats');
  show('#pp-home', isHomeTab(name));
  show('#pp-map', name === 'map');
  show('#pp-work', name === 'workspace');
  for (const panel of document.querySelectorAll('#pp-home [data-phm-tab]')) panel.hidden = panel.dataset.phmTab !== name;
  if (page.owner && page.id && !o.keep) remember(page.id, name);
  document.dispatchEvent(new CustomEvent('pp-tab', { detail: name }));
}

/**
 * Opens the tab that holds `selector` (or `tab` when it is not drawn yet), waits for the card, opens it
 * when it folds and scrolls to it. Used by links between cards (the build loop's Open the toolchain, Share).
 */
export async function showProjectCard(selector, tab = '') {
  const find = () => document.querySelector(`#pp-home ${selector}`) ?? document.querySelector(selector);
  let el = find();
  const where = el?.closest('[data-phm-tab]')?.dataset.phmTab || tab;
  if (where && where !== page.tab) selectTab(where);
  for (let i = 0; !el && i < 20; i++) {
    await new Promise((r) => setTimeout(r, 150));
    el = find();
  }
  if (!el) return false;
  if (el.tagName === 'DETAILS') el.open = true;
  el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  return true;
}

// ------------------------------------------------------------------ the header

function drawKindBadge(kind) {
  const badge = $('#pp-kind');
  if (!badge) return;
  const words = KIND_WORDS();
  badge.textContent = kind ? (words[kind] ?? kind) : page.kind === 'doc' ? words.document : '';
  badge.hidden = !page.owner || !badge.textContent;
}

function drawHeader() {
  drawKindBadge(kinds.get(page.id) ?? '');
  const main = $('#pp-main');
  if (main) {
    main.hidden = !page.owner;
    main.textContent = mainAction(page.kind).key === 'write-next' ? t('Write next section') : t('Build next card');
    main.disabled = false;
  }
  const share = $('#pp-share');
  if (share) share.hidden = !page.owner;
  const dot = $('#pp-health');
  if (dot) dot.hidden = true;
  if (page.owner) void loadHealth(page.id, page.gen);
}

const LEVEL_WORDS = () => ({ good: t('Healthy'), attention: t('Needs a look'), blocked: t('Waiting on you'), new: t('Just started') });

async function loadHealth(id, gen) {
  try {
    const r = await api('/project-ease/health');
    if (gen !== page.gen) return;
    const h = r.projects?.find((x) => x.projectId === id);
    if (h) {
      const { healthLine } = await import('./project-ease.js');
      paintHealth({ id, level: h.level, line: healthLine(h) });
    }
  } catch {
    /* no dot (a household member, the demo) */
  }
}

function paintHealth({ level, line }) {
  const dot = $('#pp-health');
  if (!dot || !level) return;
  dot.className = `pe-dot pp-health pe-${level}`;
  const words = [LEVEL_WORDS()[level] ?? '', line].filter(Boolean).join(': ');
  dot.title = words;
  dot.setAttribute('aria-label', words);
  dot.hidden = false;
}

/** Build next card (code) or Write next section (documents): the main action of the project. */
async function mainClick() {
  const say = $('#pp-main-status');
  const main = $('#pp-main');
  const id = page.id;
  const act = mainAction(page.kind);
  main.disabled = true;
  try {
    if (act.key === 'build-next') {
      const data = await api(`/build/${id}`);
      const card = nextCard(data);
      if (!card) {
        say.textContent = t('No open cards to build. Make a plan, or add cards on the board.');
        selectTab('plan');
        return;
      }
      if (!data.worktrees) {
        say.textContent = t('Task worktrees are not available here.');
        return;
      }
      await api(`/build/${id}/cards/${card.id}`, { method: 'POST', body: {} });
      say.textContent = t('Building "{title}" in its own copy of the code. It waits for your OK before anything is merged.', { title: card.title });
      document.dispatchEvent(new CustomEvent('pp-refresh', { detail: 'build' }));
      selectTab('build');
    } else {
      const r = await api(`/doc-projects/project/${id}`);
      if (!r.doc) {
        say.textContent = t('Start the document first: pick an outline on the Write tab.');
        selectTab('write');
        return;
      }
      const s = nextSection(r.doc);
      if (!s) {
        say.textContent = t('Every section is final. Open it in Writing to read it through.');
        selectTab('write');
        return;
      }
      say.textContent = t('Writing a draft…');
      await api(`/doc-projects/sections/${s.id}/draft`, { method: 'POST', body: {} });
      say.textContent = t('The draft of "{title}" is waiting as suggested changes. Open it in Writing to accept or reject them.', { title: s.title });
      document.dispatchEvent(new CustomEvent('pp-refresh', { detail: 'write' }));
      selectTab('write');
    }
  } catch (err) {
    say.textContent = err.message;
  } finally {
    if (id === page.id) main.disabled = false;
  }
}

// ------------------------------------------------------------------ The brief in short (Overview)

let briefLoad = { id: 0, promise: null };
/** The brief of a project; the header and The brief in short share one request when they ask together. */
function briefOf(id) {
  if (briefLoad.id === id && briefLoad.promise) return briefLoad.promise;
  const promise = api(`/projects/${id}/brief`);
  briefLoad = { id, promise };
  const done = () => setTimeout(() => briefLoad.promise === promise && (briefLoad = { id: 0, promise: null }), 1000);
  promise.then(done, done);
  return promise;
}

/** The brief in short: kind, goal, who it is for, how much is filled in, open questions; Plan opens the rest. */
export async function loadBriefSummary(p) {
  const box = $('#phm-brief-sum');
  if (!box || !p) return;
  const gen = page.gen;
  let d;
  box.replaceChildren(empty(t('Loading…')));
  try {
    d = await briefOf(p.id);
  } catch (err) {
    box.closest('section')?.toggleAttribute('hidden', err.status === 403);
    box.replaceChildren(empty(err.message));
    return;
  }
  if (gen !== page.gen || p.id !== page.id) return;
  const b = d.brief;
  const s = d.stats ?? { filled: 0, fields: 0, openQuestions: 0, unconfirmedAssumptions: 0 };
  const out = [];
  if (!b.version) {
    out.push(empty(t('Nothing in the brief yet. Shape it asks a few short questions and fills it in with you.')));
  } else {
    if (b.goal) out.push(raw(node('p', 'phm-brief-goal', b.goal)));
    if (b.audience) {
      const line = node('p', 'small');
      line.append(node('span', 'muted', `${t('For')}: `), raw(node('span', '', b.audience)));
      out.push(line);
    }
    if (b.mustHave?.length) {
      const line = node('p', 'small');
      line.append(node('span', 'muted', `${t('Must have')}: `), raw(node('span', '', b.mustHave.slice(0, 4).join(', '))));
      out.push(line);
    }
  }
  const bits = [s.fields === 1 ? t('{n} of 1 part filled in', { n: s.filled }) : t('{n} of {all} parts filled in', { n: s.filled, all: s.fields })];
  if (s.openQuestions) bits.push(s.openQuestions === 1 ? t('1 open question') : t('{n} open questions', { n: s.openQuestions }));
  if (s.unconfirmedAssumptions) bits.push(s.unconfirmedAssumptions === 1 ? t('1 assumption to confirm') : t('{n} assumptions to confirm', { n: s.unconfirmedAssumptions }));
  out.push(node('p', 'muted small', bits.join(' · ')));
  const acts = node('div', 'pe-acts');
  acts.append(button(b.version ? t('Open the plan') : t('Shape it'), 'ghost small', () => void showProjectCard(b.version ? '#pp-brief' : '#phm-intent', 'plan')));
  out.push(acts);
  box.replaceChildren(...out);
}

// ------------------------------------------------------------------ Waiting on you (People)

/** What a project's ask is, in words (the same words as Waiting on you, web/waiting.js). */
const ASK_WORDS = () => ({ question: t('A question for you'), approved: t('Signed off'), changes: t('Changes asked for'), budget: t('Budget used up'), plan: t('A plan to OK'), suggestion: t('A suggestion for the brief'), word: t('A new word for the glossary') });

/** T208 F (52) on the project: its asks (GET /api/asks), answered on the row. Hidden when nothing waits. */
export async function loadAsks(p) {
  const card = $('#phm-asks');
  const list = $('#phm-asks-list');
  if (!card || !list || !p) return;
  let items;
  try {
    items = ((await api('/asks')).items ?? []).filter((x) => x.projectId === p.id);
  } catch {
    card.hidden = true;
    return;
  }
  if (p.id !== page.id) return;
  card.hidden = !items.length;
  list.replaceChildren(...items.map((x) => askRow(p, x)));
}

function askRow(p, x) {
  const row = node('div', 'pp-item phm-ask-row');
  const head = node('p', 'small');
  head.append(node('span', 'muted', `${ASK_WORDS()[x.kind] ?? t('Project')}: `), raw(node('strong', '', x.title)));
  row.append(head);
  if (x.detail) row.append(raw(node('p', 'muted small', x.detail)));
  const say = node('p', 'muted small');
  say.setAttribute('role', 'status');
  const answer = async (action, body = {}) => {
    try {
      await api(`/asks/${encodeURIComponent(x.source)}/${encodeURIComponent(x.id)}`, { method: 'POST', body: { action, ...body } });
      await loadAsks(p);
    } catch (err) {
      say.textContent = err.message;
    }
  };
  const acts = node('div', 'pe-acts');
  if (x.actions.includes('answer')) {
    const input = node('input');
    input.maxLength = 2000;
    input.placeholder = t('Your answer');
    input.setAttribute('aria-label', t('Your answer'));
    const go = () => {
      const v = input.value.trim();
      if (v) void answer('answer', { text: v });
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        go();
      }
    });
    const line = node('div', 'add-row');
    line.append(input, button(t('Answer'), 'small', go));
    row.append(line);
  }
  if (x.actions.includes('approve')) acts.append(button(x.kind === 'budget' ? t('Go on') : t('Yes'), 'small', () => void answer('approve')));
  if (x.actions.includes('decline')) acts.append(button(t('Not now'), 'ghost small', () => void answer('decline')));
  if (x.actions.includes('seen')) acts.append(button(t('Seen'), 'small', () => void answer('seen')));
  if (x.actions.includes('close')) acts.append(button(t('Close'), 'ghost small', () => void answer('close')));
  if (x.url) {
    const a = node('a', 'small', t('Look'));
    a.href = x.url;
    a.target = '_blank';
    a.rel = 'noopener';
    acts.append(a);
  }
  if (x.conversationId && hooks.openConversation) acts.append(button(t('Open'), 'ghost small', () => (hooks.close?.(), void hooks.openConversation(x.conversationId))));
  if (acts.childElementCount) row.append(acts);
  row.append(say);
  return row;
}

