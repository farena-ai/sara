// T207 (owner, 2026-12-02): the project home (item 1) as the project page's Home tab, the daily dev
// log (item 2) on it, this week's project time (item 9) with edit and remove, the dev log and time
// switches on Settings → Coding projects, and "From my projects" (item 10) in the starter window.
// The facts come from /api/project-home, /api/devlog and /api/project-templates (src/routes/project-home.ts).
// T207: the shipping panels (web/shipping.js) go in #phm-more (loadShipping).
// T208: every project of the owner has a home (code-only cards hide without a workspace) and a Brief tab
// (web/project-brief.js, loaded when the tab opens).
import { mountIntentPanels } from './intent.js';
import { locale, t } from './naming.js';
import { mountDocPanel } from './doc-project.js';
import { blMountBuildLoop } from './build-loop.js';
import { mountPlanning } from './project-plan.js';
import { renderPlatformPanels } from './platform.js';

const $ = (s) => document.querySelector(s);
const ctx = { api: null, el: null, project: () => null, openConversation: null, openBoard: null, close: null };

/** Words for "how long ago" in the app's language. */
export function agoWords(iso, now = Date.now()) {
  if (!iso) return '';
  const ms = Math.max(0, now - Date.parse(iso));
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  if (ms < 3600_000) return rtf.format(-Math.max(1, Math.floor(ms / 60_000)), 'minute');
  if (ms < 86_400_000) return rtf.format(-Math.floor(ms / 3600_000), 'hour');
  return rtf.format(-Math.floor(ms / 86_400_000), 'day');
}

/** The status line from the server's facts ({ state, open, doing, waiting, failing, running, lastCommitAt, dirty }). */
export function statusWords(s, hasGit) {
  if (!s) return '';
  const lead = { working: t('Working now'), blocked: t('Waiting on you'), failing: t('A check is failing'), quiet: t('Nothing running'), idle: t('All quiet') }[s.state] ?? '';
  const parts = [lead];
  if (s.doing) parts.push(t('{n} in progress', { n: s.doing }));
  if (s.waiting) parts.push(t('{n} waiting on you', { n: s.waiting }));
  parts.push(t('{n} open to-dos', { n: s.open }));
  if (s.failing) parts.push(t('{n} failing checks', { n: s.failing }));
  if (hasGit) parts.push(s.lastCommitAt ? t('last commit {when}', { when: agoWords(s.lastCommitAt) }) : t('no commits yet'));
  if (s.dirty) parts.push(t('{n} files not committed', { n: s.dirty }));
  return parts.filter(Boolean).join(' · ');
}

const STATE_WORDS = () => ({ ok: t('passed'), errors: t('failed'), broken: t('broke'), timeout: t('timed out'), stopped: t('stopped'), refused: t('not run') });
const ROLE_WORDS = () => ({ doing: t('Doing'), waiting: t('Waiting on you'), todo: t('To do'), other: t('Other') });

function node(tag, cls, text) {
  return ctx.el(tag, cls, text);
}
function button(label, cls, fn) {
  const b = node('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', fn);
  return b;
}
const empty = (text) => node('p', 'muted small', text);
/** The owner's own words (titles, commit subjects): never translated. */
const raw = (n) => {
  n.dataset.raw = '';
  return n;
};

let loading = 0;

/** Loads and draws the Home tab of the open project. */
export async function loadProjectHome() {
  const p = ctx.project();
  const box = $('#pp-home');
  if (!p || !box) return;
  const seq = ++loading;
  $('#phm-status').textContent = t('Loading…');
  let h;
  try {
    h = await ctx.api(`/project-home/${p.id}`);
  } catch (err) {
    $('#phm-status').textContent = err.message;
    return;
  }
  if (seq !== loading || ctx.project()?.id !== p.id) return;
  // T208: every project has a home; the code-only cards (checks, git) hide without a workspace.
  for (const c of box.querySelectorAll('.phm-code')) c.hidden = !p.workspace;
  $('#phm-status').textContent = statusWords(h.status, Boolean(h.git));
  $('#phm-status').dataset.state = h.status.state;
  renderNext(h.next);
  renderTodos(h.todos);
  renderChecks(h.checks);
  renderGit(h.git);
  renderNow(h.now);
  void loadDevlog(p.id, seq);
  void loadTime(p.id, seq);
  void loadShipping(p, seq);
  void mountIntentPanels(box, p); // T208 A: Shape it, check-in, assumptions, questions (web/intent.js)
  void mountPlanning(box, p);
  mountDocPanel(box, p);
  void blMountBuildLoop(p, ctx);
  void renderPlatformPanels($('#phm-platform'), p);
  void import('./project-ease.js').then((m) => m.mountProjectEase(p)).catch(() => {}); // T208 F: web/project-ease.js
}

/**
 * T207: the shipping panels of this project's workspace (web/shipping.js: CI, packages, release, deploy,
 * uptime), loaded when the page opens. A project without a workspace, or a household member (the routes
 * answer 403), shows none.
 */
async function loadShipping(p, seq) {
  const more = $('#phm-more');
  if (!more) return;
  more.replaceChildren();
  if (!p.workspace) return;
  let mod;
  try {
    mod = await import('./shipping.js');
  } catch {
    return;
  }
  if (seq !== loading || ctx.project()?.id !== p.id) return;
  const head = document.createElement('h3');
  head.className = 'phm-ship-h';
  head.textContent = t('Shipping code');
  more.append(head);
  for (const fn of [mod.renderCiPanel, mod.renderPackagesPanel, mod.renderReleasePanel, mod.renderDeployPanel, mod.renderUptimePanel]) {
    const box = document.createElement('section');
    box.className = 'phm-card phm-ship';
    more.append(box);
    try {
      await fn(box, p.workspace);
    } catch {
      box.remove();
    }
  }
}

/** T208: the Brief tab of the open project (web/project-brief.js). */
async function loadBrief() {
  const p = ctx.project();
  const box = $('#pp-brief');
  if (!p || !box) return;
  try {
    const { renderBriefPanel } = await import('./project-brief.js');
    if (ctx.project()?.id === p.id) await renderBriefPanel(box, p.id);
  } catch (err) {
    box.replaceChildren(empty(err.message));
  }
}

function renderNext(next) {
  const line = $('#phm-next');
  line.replaceChildren();
  if (next) {
    line.append(raw(node('span', 'phm-next-text', next.text)), node('small', 'muted', ` · ${next.by === 'me' ? t('yours') : next.by === 'checkpoint' ? t('from her checkpoint') : t('her suggestion')}`));
    $('#phm-next-input').value = next.text;
  } else {
    line.append(empty(t('No next step yet. Write one, or ask her to suggest one.')));
    $('#phm-next-input').value = '';
  }
}

function renderTodos(list) {
  const box = $('#phm-todos');
  if (!list.length) return void box.replaceChildren(empty(t('No open to-dos.')));
  const roles = ROLE_WORDS();
  box.replaceChildren(
    ...list.map((c) => {
      const row = node('div', `pp-item phm-todo phm-${c.role}`);
      row.append(raw(node('span', '', c.title)), node('small', 'muted', ` · ${roles[c.role] ?? c.column}`));
      if (c.ask) row.append(raw(node('small', 'muted phm-ask', ` · ${c.ask}`)));
      if (c.dueAt) row.append(node('small', 'muted', ` · ${t('due {date}', { date: new Date(c.dueAt).toLocaleDateString(locale()) })}`));
      return row;
    }),
  );
}

function renderChecks(list) {
  const box = $('#phm-checks');
  if (!list.length) return void box.replaceChildren(empty(t('No checks or tests have run here yet.')));
  const words = STATE_WORDS();
  box.replaceChildren(
    ...list.map((c) => {
      const bad = ['errors', 'broken', 'timeout'].includes(c.state);
      const row = node('div', `pp-item phm-check${bad ? ' bad' : ''}`);
      row.append(raw(node('span', '', c.name)), node('small', bad ? 'phm-bad' : 'muted', ` · ${words[c.state] ?? c.state}${c.errors ? ` (${t('{n} errors', { n: c.errors })})` : ''} · ${agoWords(c.at)}`));
      return row;
    }),
  );
}

function renderGit(g) {
  const box = $('#phm-git');
  if (!g) return void box.replaceChildren(empty(t('Not a git repository yet.')));
  const out = [];
  const head = node('p', 'small');
  head.append(node('span', 'muted', `${t('Branch')}: `), raw(node('strong', '', g.branch ?? t('(no branch)'))));
  out.push(head);
  const others = g.branches.filter((b) => !b.current);
  if (others.length) {
    const chips = node('p', 'small phm-branches');
    chips.append(node('span', 'muted', `${t('Other branches')}: `));
    for (const b of others) chips.append(raw(node('span', 'chip phm-branch', b.name)), ' ');
    out.push(chips);
  }
  if (g.commits.length) {
    const ul = node('ul', 'phm-commits');
    for (const c of g.commits) {
      const li = node('li', 'small');
      li.append(raw(node('code', '', c.sha)), ' ', raw(node('span', '', c.subject)), node('span', 'muted', ` · ${agoWords(c.at)}`));
      ul.append(li);
    }
    out.push(ul);
  } else out.push(empty(t('No commits yet.')));
  box.replaceChildren(...out);
}

function renderNow(list) {
  const box = $('#phm-now');
  if (!list.length) return void box.replaceChildren(empty(t('She is not working on this project right now.')));
  const kinds = { job: t('Job'), run: t('Working'), turn: t('Replying'), card: t('Board card') };
  box.replaceChildren(
    ...list.map((n) => {
      const row = node('div', 'pp-item phm-now-row');
      row.append(node('small', 'muted', `${kinds[n.kind] ?? n.kind}: `), raw(node('span', '', n.label || t('Untitled'))));
      if (n.since) row.append(node('small', 'muted', ` · ${agoWords(n.since)}`));
      if (n.conversationId) row.append(' ', button(t('Open'), 'ghost small', () => { ctx.close(); void ctx.openConversation(n.conversationId); }));
      return row;
    }),
  );
}

/** One project's dev log (or the combined one) as cards: yesterday, next today, blocked. */
export function devlogNodes(log, { names = false } = {}) {
  const out = [];
  const words = STATE_WORDS();
  for (const p of log.projects) {
    const sec = node('div', 'phm-log');
    if (names) sec.append(raw(node('h4', '', p.name)));
    const did = [];
    if (p.commits.length) did.push(t('{n} commits', { n: p.commits.length }));
    const done = p.moves.filter((m) => m.what === 'done');
    if (done.length) did.push(t('{n} to-dos done', { n: done.length }));
    if (p.jobs.length) did.push(t('{n} jobs finished', { n: p.jobs.length }));
    if (p.tests.length) {
      const bad = p.tests.filter((x) => ['errors', 'broken', 'timeout'].includes(x.state)).length;
      did.push(bad ? t('{n} test runs, {bad} failed', { n: p.tests.length, bad }) : t('{n} test runs, all passed', { n: p.tests.length }));
    }
    sec.append(node('p', 'small', `${t('Yesterday')}: ${did.join(' · ') || t('nothing recorded')}`));
    if (p.commits.length) {
      const ul = node('ul', 'phm-commits');
      for (const c of p.commits.slice(0, 5)) {
        const li = node('li', 'small');
        li.append(raw(node('code', '', c.sha)), ' ', raw(node('span', '', c.subject)));
        ul.append(li);
      }
      sec.append(ul);
    }
    if (p.next.length) {
      const why = { doing: t('in progress'), due: t('due'), todo: '' };
      const line = node('p', 'small');
      line.append(node('span', 'muted', `${t('Next today')}: `));
      p.next.forEach((n, i) => line.append(raw(node('span', '', n.title)), node('span', 'muted', `${why[n.why] ? ` (${why[n.why]})` : ''}${i < p.next.length - 1 ? ', ' : ''}`)));
      sec.append(line);
    }
    if (p.blocked.length) {
      const line = node('p', 'small phm-bad');
      line.append(node('span', '', `${t('Blocked')}: `));
      p.blocked.forEach((b, i) => line.append(raw(node('span', '', b.title)), node('span', '', ` (${b.kind === 'waiting' ? t('waits on you') : words.errors})${i < p.blocked.length - 1 ? ', ' : ''}`)));
      sec.append(line);
    }
    out.push(sec);
  }
  return out;
}

async function loadDevlog(id, seq) {
  const box = $('#phm-devlog');
  try {
    const log = await ctx.api(`/project-home/${id}/devlog`);
    if (seq !== loading) return;
    box.replaceChildren(...devlogNodes(log));
  } catch (err) {
    box.replaceChildren(empty(err.message));
  }
}

const hours = (h) => t('{h} h', { h: new Intl.NumberFormat(locale(), { maximumFractionDigits: 2 }).format(h) });
const clock = (iso) => new Date(iso).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });

async function loadTime(id, seq) {
  const box = $('#phm-time');
  let w;
  try {
    w = await ctx.api(`/project-home/${id}/time`);
  } catch (err) {
    return void box.replaceChildren(empty(err.message));
  }
  if (seq !== loading) return;
  const out = [node('p', 'small', `${t('This week')}: ${hours(w.hours)}`)];
  if (!w.auto) out.push(node('p', 'muted small', t('Automatic time is off. Turn it on in Settings → Coding projects.')));
  const ul = node('ul', 'phm-time-list');
  for (const e of w.entries) {
    const li = node('li', 'small phm-entry');
    const when = e.start && e.end ? `${clock(e.start)}–${clock(e.end)}` : '';
    li.append(node('span', '', `${new Date(`${e.day}T12:00:00`).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric' })} ${when} · ${hours(e.hours ?? 0)}`));
    if (e.auto) li.append(' ', node('span', 'chip phm-auto', t('automatic')));
    if (e.note) li.append(raw(node('span', 'muted', ` ${e.note}`)));
    if (e.invoiceId === null) {
      li.append(' ', button(t('Change'), 'ghost small', () => void editEntry(id, e)), button(t('Remove'), 'ghost small', () => void removeEntry(id, e)));
    }
    ul.append(li);
  }
  if (w.entries.length) out.push(ul);
  else out.push(empty(t('No time on this project this week.')));
  box.replaceChildren(...out);
}

async function editEntry(id, e) {
  const was = e.start && e.end ? `${clock(e.start)}-${clock(e.end)}` : String(e.hours ?? '');
  const v = prompt(t('New start and end (like 9:00-10:30), or hours (like 1.5)'), was)?.trim();
  if (!v || v === was) return;
  const m = /^(\d{1,2}(?::\d{2})?)\s*[-–]\s*(\d{1,2}(?::\d{2})?)$/.exec(v);
  const body = m ? { start: m[1], end: m[2] } : { hours: Number(v.replace(',', '.')) };
  try {
    await ctx.api(`/project-home/${id}/time/${e.id}`, { method: 'PATCH', body });
  } catch (err) {
    alert(err.message);
  }
  void loadTime(id, loading);
}

async function removeEntry(id, e) {
  if (!confirm(t('Remove this time entry? It will not come back.'))) return;
  try {
    await ctx.api(`/project-home/${id}/time/${e.id}`, { method: 'DELETE' });
  } catch (err) {
    alert(err.message);
  }
  void loadTime(id, loading);
}

async function saveNext() {
  const p = ctx.project();
  if (!p) return;
  try {
    const r = await ctx.api(`/project-home/${p.id}/next`, { method: 'PUT', body: { text: $('#phm-next-input').value } });
    renderNext(r.next);
  } catch (err) {
    $('#phm-status').textContent = err.message;
  }
}

// ---------------------------------------------------------------- Settings → Coding projects

/** Settings → Coding projects opened: the switches as saved. */
export async function loadProjectHomeSettings() {
  try {
    const s = await ctx.api('/project-home/settings');
    $('#phm-devlog-morning').checked = s.devlogMorning;
    $('#phm-devlog-time').value = s.devlogTime;
    $('#phm-devlog-words').checked = s.devlogWords;
    $('#phm-auto-time').checked = s.autoTime;
    $('#phm-devlog-time').disabled = !s.devlogMorning;
  } catch {
    /* the page stays as it is (a household member never sees it) */
  }
}

async function saveSettings(patch) {
  const say = $('#phm-settings-status');
  try {
    const s = await ctx.api('/project-home/settings', { method: 'PUT', body: patch });
    $('#phm-devlog-time').disabled = !s.devlogMorning;
    say.textContent = t('Saved.');
  } catch (err) {
    say.textContent = err.message;
    void loadProjectHomeSettings();
  }
}

// ---------------------------------------------------------------- From my projects (the starter window)

/** Fills "From my projects" in the starter window; the radio's value is `mine:<workspace>`. */
export async function fillFromMine(current) {
  const box = $('#starter-mine');
  if (!box) return;
  let r;
  try {
    r = await ctx.api('/project-templates');
  } catch {
    r = { templates: [] };
  }
  const list = (r.templates ?? []).filter((x) => x.workspace !== current);
  $('#starter-mine-box').hidden = !list.length;
  box.replaceChildren(
    ...list.map((x) => {
      const l = node('label', 'starter-choice');
      const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'starter', value: `mine:${x.workspace}` });
      l.append(input, raw(node('strong', '', x.projects[0] ?? x.workspace)), node('span', 'muted small', ` · ${t('workspace {name}', { name: x.workspace })}`));
      return l;
    }),
  );
}

/** Copies one of his projects (the starter window's Make it, for a `mine:` choice). Returns the new chat's id. */
export async function makeFromMine(workspace, name) {
  const r = await ctx.api('/project-templates', { method: 'POST', body: { from: workspace, name } });
  return r.conversationId;
}

export function initProjectHome(o) {
  Object.assign(ctx, o);
  document.addEventListener('pp-tab', (e) => {
    if (e.detail === 'home') void loadProjectHome();
    if (e.detail === 'brief') void loadBrief();
  });
  $('#phm-next-save')?.addEventListener('click', () => void saveNext());
  $('#phm-next-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void saveNext();
    }
  });
  $('#phm-board')?.addEventListener('click', () => {
    ctx.close();
    ctx.openBoard();
  });
  $('#phm-refresh')?.addEventListener('click', () => void loadProjectHome());
  if ($('#phm-settings')) {
    $('#phm-devlog-morning').addEventListener('change', (e) => void saveSettings({ devlogMorning: e.target.checked }));
    $('#phm-devlog-time').addEventListener('change', (e) => void saveSettings({ devlogTime: e.target.value }));
    $('#phm-devlog-words').addEventListener('change', (e) => void saveSettings({ devlogWords: e.target.checked }));
    $('#phm-auto-time').addEventListener('change', (e) => void saveSettings({ autoTime: e.target.checked }));
    $('#phm-devlog-send').addEventListener('click', async () => {
      try {
        await ctx.api('/devlog/send', { method: 'POST', body: {} });
        $('#phm-settings-status').textContent = t('Sent.');
      } catch (err) {
        $('#phm-settings-status').textContent = err.message;
      }
    });
  }
}
