// T208 group C (owner, 2026-12-03): the build loop on the project's Home tab (docs/BUILD_LOOP.md),
// from /api/build/<project id> (src/routes/build.ts). Six cards: Build cards (item 18, roles item 30),
// Live preview (19), Tests from done means (21), Crash to fix (24), Quality check (29) and What changed
// (31). Point and say (20) is the button in the preview pane beside the chat. Everything the server
// sends is set as text, never as markup; her words, titles and code are marked raw (not translated).

/** T208 lead: a doctor hint gets a button that opens the project page's Toolchain card (web/platform.js). */
function doctorLine(text) {
  const p = el('p', 'small bl-doctor', text);
  const go = el('button', 'ghost small', t('Open the toolchain'));
  go.type = 'button';
  // T209 E: the toolchain is on the Build tab; showProjectCard opens its tab first.
  go.addEventListener('click', () => void showProjectCard('#phm-platform .plf-toolchain', 'build'));
  p.append(' ', go);
  return p;
}
import { serverText, t } from './naming.js';
import { showProjectCard } from './project-tabs.js';
// T212 group A: the debugger, "what breaks" and profiles cards (web/dev-loop.js).
import { devLoopCards as dlCards } from './dev-loop.js';
// T212 group G: the phone emulator, game checks and notebooks cards (web/langs.js).
import { langCards as lgCards } from './langs.js';
// T212 group H: the vision check and From a picture cards (web/visual-build.js).
import { visualBuildCards as vbCards } from './visual-build.js';

const $ = (s) => document.querySelector(s);
/** What the project home lends this module (project, openConversation, close). */
let host = null;
let seqN = 0;
const timers = new Set();

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = text;
  return e;
}
function btn(label, cls, onClick) {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', async (e) => {
    e.stopPropagation();
    b.disabled = true;
    try {
      await onClick(b, e);
    } finally {
      b.disabled = false;
    }
  });
  return b;
}
function tip(text) {
  const b = el('button', 'tip', '?');
  b.type = 'button';
  b.dataset.tip = text;
  b.setAttribute('aria-label', text);
  return b;
}
/** Her words, titles, code: never translated. */
function raw(n) {
  n.dataset.raw = '';
  return n;
}
function head(text, tipText) {
  const h = el('h3', 'bl-h', text);
  if (tipText) h.append(' ', tip(tipText));
  return h;
}
function link(label, href) {
  const a = el('a', 'ghost small btn-link', label);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}
async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, { method: opts.method ?? 'GET', headers: opts.body !== undefined ? { 'content-type': 'application/json' } : {}, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(serverText(data, `HTTP ${res.status}`)), { status: res.status, data });
  return data;
}
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
function openChat(id) {
  if (!id || !host?.openConversation) return;
  host.close?.();
  void host.openConversation(id);
}
function chatButton(id) {
  return btn(t('Open the chat'), 'ghost small', () => openChat(id));
}
/** A status line that says what happened (or the error) in the card. */
function say(box, text, bad = false) {
  let p = box.querySelector(':scope > .bl-say');
  if (!p) {
    p = el('p', 'bl-say muted small');
    p.setAttribute('role', 'status');
    box.append(p);
  }
  p.textContent = text;
  p.classList.toggle('bl-bad', bad);
}
async function act(box, fn, done) {
  try {
    const r = await fn();
    if (done) say(box, typeof done === 'function' ? done(r) : done);
    return r;
  } catch (err) {
    say(box, err.message, true);
    return undefined;
  }
}
function later(fn, ms) {
  const id = setTimeout(() => {
    timers.delete(id);
    fn();
  }, ms);
  timers.add(id);
}

/**
 * Draws the build loop cards under the project home's own cards. A project without a workspace gets
 * only Live preview (its documents). A household member or the demo (403) gets nothing.
 */
export async function blMountBuildLoop(p, h) {
  if (h) host = h;
  const home = $('#pp-home');
  if (!home || !p) return;
  for (const id of timers) clearTimeout(id);
  timers.clear();
  let root = $('#bl-root');
  if (!root) {
    root = el('div', 'bl-root');
    root.id = 'bl-root';
    home.append(root);
  }
  root.replaceChildren();
  const seq = ++seqN;
  const live = () => seq === seqN && (!host?.project || host.project()?.id === p.id) && !home.hidden;
  const grid = el('div', 'bl-grid');
  const panels = p.workspace ? [buildCard, previewCard, testsCard, crashCard, qualityCard, ...vbCards(), changesCard, ...dlCards(), ...lgCards()] : [previewCard];
  for (const fn of panels) {
    const box = el('section', 'phm-card bl-card');
    grid.append(box);
    try {
      await fn(box, p, live, openChat);
    } catch (err) {
      if (err.status === 403) return root.replaceChildren();
      box.replaceChildren(el('p', 'muted small', err.message));
    }
    if (seq !== seqN) return;
  }
  root.append(el('h3', 'phm-ship-h', t('Build and check')), grid);
}

// ---------------------------------------------------------------- build cards (18, 30)

const STATE = () => ({ building: t('Building'), checking: t('Running the checks'), review: t('Waiting for your OK'), merged: t('Merged'), failed: t('Did not pass'), stopped: t('Stopped'), discarded: t('Thrown away') });
const PHASE = () => ({ architect: t('Planning'), builder: t('Building'), reviewer: t('Reviewing'), planner: t('Planning'), coder: t('Building'), tester: t('Testing') });
const ROLE = () => ({ architect: t('Plan'), builder: t('Build'), reviewer: t('Review'), planner: t('Planner'), coder: t('Coder'), tester: t('Tester') });
// T212 C16: each crew member's state on the card.
const CREW_STATE = () => ({ waiting: t('waiting'), working: t('working'), done: t('done'), fix: t('fixing'), failed: t('failed'), gone: t('finished') });
// T212 C1: the steps of the red-to-green history.
const RG_STEP = () => ({ red: t('Tests first'), check: t('Checks'), fix: t('Fix round') });
const LIVE = new Set(['building', 'checking']);
const OPEN = new Set(['building', 'checking', 'review']);

async function buildCard(box, p, live) {
  const data = await api(`/build/${p.id}`);
  box.replaceChildren(head(t('Build cards'), t("She builds a card in its own copy of the code (a worktree), runs the project's checks and waits in Review for your OK. Merging needs your click. Nothing is pushed.")));
  if (!data.worktrees) {
    box.append(el('p', 'muted small', t('Task worktrees are not available here.')));
    return;
  }
  const mode = el('select');
  for (const [v, label] of [['solo', t('She builds it alone')], ['roles', t('Three roles: plan, build, review')], ['crew', t('A crew of four, each in its own worktree')]]) {
    const o = el('option', '', label);
    o.value = v;
    o.selected = data.mode === v;
    mode.append(o);
  }
  mode.setAttribute('aria-label', t('How cards are built'));
  mode.addEventListener('change', () => void act(box, () => api(`/build/${p.id}/prefs`, { method: 'PUT', body: { mode: mode.value } }), t('Saved.')));
  const row = el('label', 'bl-row');
  row.append(t('How cards are built'), ' ', mode, ' ', tip(t('Three roles: one turn plans, one builds and one reviews the change against the done means, with one fix round. It takes longer and uses more of her model. You still give the one final OK.')));
  box.append(row);
  // T212 C1: test first (the failing tests from the done means before any code, then fix rounds until green).
  const tf = el('input');
  tf.type = 'checkbox';
  tf.checked = data.testFirst === true;
  tf.addEventListener('change', () => void act(box, () => api(`/build/${p.id}/prefs`, { method: 'PUT', body: { testFirst: tf.checked } }), t('Saved.')));
  const tfRow = el('label', 'bl-check');
  tfRow.append(tf, ' ', t('Test first'), ' ', tip(t("Before any code she writes the tests for the card's done means and sees them fail (red). Then she builds it and gets a few fix rounds until the checks pass (green). The card shows each step.")));
  box.append(tfRow);
  if (data.mode === 'crew') box.append(el('p', 'muted small', t('The crew: a planner, a coder and a tester each work in their own worktree; the reviewer merges their branches into the card and reviews it. You give the one final OK.')));

  const busy = new Set(data.runs.filter((r) => OPEN.has(r.state)).map((r) => r.taskId));
  const cards = el('ul', 'bl-list');
  for (const c of data.cards) {
    const li = el('li', 'bl-item');
    li.append(raw(el('span', 'bl-title', c.title)));
    if (c.column) li.append(' ', raw(el('span', 'bl-chip', c.column)));
    if (!busy.has(c.id)) li.append(' ', btn(t('Build it'), 'small', async () => {
      const r = await act(box, () => api(`/build/${p.id}/cards/${c.id}`, { method: 'POST', body: {} }));
      if (r) await buildCard(box, p, live);
    }));
    cards.append(li);
  }
  box.append(el('h4', 'bl-sub', t('Cards')), data.cards.length ? cards : el('p', 'muted small', t('No open cards. Add some on the board.')));

  const runs = el('ul', 'bl-list');
  for (const r of data.runs) runs.append(runItem(box, p, live, r));
  box.append(el('h4', 'bl-sub', t('Builds')), data.runs.length ? runs : el('p', 'muted small', t('No builds yet.')));
  if (data.runs.some((r) => LIVE.has(r.state))) later(() => live() && void buildCard(box, p, live).catch(() => undefined), 4000);
}

function runItem(box, p, live, r) {
  const li = el('li', 'bl-item bl-run');
  const top = el('div', 'bl-run-top');
  top.append(raw(el('strong', 'bl-title', r.title || `#${r.taskId}`)), ' ', el('span', `bl-chip bl-${r.state}`, r.phase && LIVE.has(r.state) ? `${STATE()[r.state]} (${PHASE()[r.phase]})` : STATE()[r.state]));
  if (r.mode === 'roles') top.append(' ', el('span', 'bl-chip', t('Three roles')));
  if (r.mode === 'crew') top.append(' ', el('span', 'bl-chip', t('Crew of four')));
  top.append(' ', el('span', 'muted small', when(r.updatedAt)));
  li.append(top);
  if (r.checks.length) {
    const checks = el('p', 'small bl-checks');
    for (const c of r.checks) checks.append(el('span', `bl-chip ${c.ok ? 'bl-ok' : 'bl-failed'}`, `${c.kind}: ${c.ok ? t('passed') : t('failed')}`), ' ');
    li.append(checks);
  }
  // T212 C1: red to green, one chip per check run (tests first, checks, fix rounds).
  if (r.history?.length) {
    const rg = el('ol', 'bl-rg');
    rg.setAttribute('aria-label', t('Red to green'));
    let fix = 0;
    for (const h of r.history) {
      if (h.step === 'fix') fix++;
      const label = h.step === 'fix' ? `${RG_STEP().fix} ${fix}` : RG_STEP()[h.step] ?? h.step;
      const what = h.ok ? (h.passed !== null ? t('green, {n} passed', { n: h.passed }) : t('green')) : h.failed !== null ? t('red, {n} failing', { n: h.failed }) : t('red');
      const step = el('li', `bl-chip ${h.ok ? 'bl-ok' : 'bl-failed'}`, `${label}: ${what}`);
      if (h.quote) step.title = h.quote;
      rg.append(step);
    }
    li.append(rg);
  }
  if (r.crew?.length) {
    const crew = el('p', 'small bl-crew');
    for (const m of r.crew) crew.append(el('span', `bl-chip ${m.state === 'done' || m.state === 'gone' ? 'bl-ok' : m.state === 'failed' || m.state === 'fix' ? 'bl-failed' : ''}`, `${ROLE()[m.role] ?? m.role}: ${CREW_STATE()[m.state] ?? m.state}`), ' ');
    li.append(crew);
    const chats = el('div', 'bl-acts');
    for (const m of r.crew.filter((x) => x.role !== 'reviewer' && x.conversationId)) chats.append(btn(t('Open the {role} chat', { role: ROLE()[m.role] ?? m.role }), 'ghost small', () => openChat(m.conversationId)));
    if (chats.childElementCount) li.append(chats);
  }
  if (r.notes && (r.state === 'failed' || r.state === 'building')) li.append(raw(el('p', 'small bl-notes', r.notes)));
  if (r.roles.length) {
    const d = el('details', 'bl-roles');
    d.append(el('summary', '', t('What each role said')));
    for (const x of r.roles) {
      d.append(el('h5', '', ROLE()[x.role] ?? x.role), raw(el('pre', 'bl-pre', x.text)));
    }
    li.append(d);
  }
  const acts = el('div', 'bl-acts');
  acts.append(chatButton(r.conversationId));
  if (r.preview) acts.append(link(t('Preview'), r.preview.url));
  const again = async (label) => {
    const form = el('div', 'bl-form');
    const notes = el('textarea', 'bl-notes-in');
    notes.rows = 3;
    notes.maxLength = 2000;
    notes.placeholder = t('What should change? (optional)');
    notes.setAttribute('aria-label', t('What should change? (optional)'));
    form.append(notes, btn(label, 'small', async () => {
      const x = await act(box, () => api(`/build/${p.id}/runs/${r.id}/again`, { method: 'POST', body: { notes: notes.value } }));
      if (x) await buildCard(box, p, live);
    }));
    li.append(form);
    notes.focus();
  };
  const post = (what) => async () => {
    const x = await act(box, () => api(`/build/${p.id}/runs/${r.id}/${what}`, { method: 'POST', body: {} }));
    if (x) await buildCard(box, p, live);
  };
  if (r.state === 'review') {
    acts.append(btn(t('OK, merge it'), 'small', post('approve')), btn(t('Send back'), 'ghost small', () => again(t('Send back'))));
  }
  if (LIVE.has(r.state)) acts.append(btn(t('Stop'), 'ghost small', post('stop')));
  if (r.state === 'failed' || r.state === 'stopped') acts.append(btn(t('Try again'), 'small', () => again(t('Try again'))));
  if (r.branch && !LIVE.has(r.state) && r.state !== 'merged') {
    acts.append(btn(t('Throw it away'), 'ghost small', async () => {
      if (!confirm(t('Throw away this build? Its worktree and branch are deleted.'))) return;
      await post('discard')();
    }));
  }
  li.append(acts);
  return li;
}

// ---------------------------------------------------------------- live preview (19)

const KIND = () => ({ web: t('Web app'), expo: t('Phone app with Expo Go'), android: t('Android emulator or phone'), desktop: t('Desktop app'), document: t('Documents') });

async function previewCard(box, p) {
  const { options } = await api(`/build/${p.id}/preview`);
  box.replaceChildren(head(t('Live preview'), t('See what she built: the web app running here, a phone app in Expo Go, an Android screenshot, a desktop app screenshot or the documents she made.')));
  const ask = async (what) => {
    const r = await act(box, () => api(`/build/${p.id}/preview/ask`, { method: 'POST', body: { what } }));
    if (r) {
      say(box, t('She is on it in a new chat.'));
      box.append(chatButton(r.conversationId));
    }
  };
  for (const o of options) {
    const sec = el('div', 'bl-kind');
    sec.append(el('h4', 'bl-sub', KIND()[o.kind] ?? o.kind));
    if (o.message) sec.append(o.doctor ? doctorLine(serverText({ error: o.message })) : el('p', 'small muted', serverText({ error: o.message })));
    if (o.kind === 'web') {
      for (const x of o.previews ?? []) {
        const row = el('div', 'bl-acts');
        row.append(raw(el('code', '', x.url)), link(t('Open'), x.url));
        sec.append(row);
      }
      if (!o.ready) sec.append(btn(t('Ask her to start it'), 'small', () => ask('web')));
    } else if (o.kind === 'expo') {
      if (o.expo) {
        const img = el('img', 'bl-qr');
        img.alt = t('QR code for Expo Go');
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(o.expo.qr)}`;
        const steps = el('ol', 'small bl-steps');
        for (const s of [t('Install Expo Go on the phone from its app store.'), t('Ask her to start the app (npx expo start) in the project chat.'), t('Put the phone on the same home network as this computer.'), t("Scan the code with the phone's camera, or type the link in Expo Go.")]) steps.append(el('li', '', s));
        sec.append(img, raw(el('code', 'bl-url', o.expo.url)), steps, btn(t('Ask her to start it'), 'ghost small', () => ask('web')));
      }
    } else if (o.kind === 'android') {
      if (o.ready) {
        const shot = el('div', 'bl-shot');
        sec.append(btn(t('Take a screenshot'), 'small', async () => {
          const r = await act(box, () => api(`/build/${p.id}/preview/android`, { method: 'POST', body: {} }));
          if (!r) return;
          const img = el('img', 'bl-img');
          img.alt = t('Screenshot of {device}', { device: r.device });
          img.src = `/api/uploads/${r.uploadId}`;
          shot.replaceChildren(img);
        }), shot);
      }
    } else if (o.kind === 'desktop') {
      const row = el('div', 'bl-acts');
      row.append(btn(t('Screenshot on this computer'), 'small', () => ask('desktop')), btn(t('Screenshot on the Mac'), 'ghost small', () => ask('mac')), tip(t('She runs the app and takes the picture with her desktop tools or over SSH on the Mac. Those tools ask you first, as always.')));
      sec.append(row);
    } else if (o.kind === 'document') {
      const list = el('ul', 'bl-list');
      for (const d of o.docs ?? []) {
        const li = el('li', 'bl-item');
        li.append(raw(el('span', 'bl-title', d.title)), ' ', el('span', 'muted small', `${d.format} v${d.version}`), ' ', link(t('Open'), d.url));
        list.append(li);
      }
      if (o.docs?.length) sec.append(list);
    }
    box.append(sec);
  }
}

// ---------------------------------------------------------------- tests from done means (21)

const TEST_STATE = () => ({ passing: t('Passes'), failing: t('Fails'), unknown: t('Not run yet'), none: t('No test') });

async function testsCard(box, p, live) {
  const c = await api(`/build/${p.id}/coverage`);
  box.replaceChildren(head(t('Tests from done means'), t('She writes a test for each "done means" item of the brief in the project\'s own test framework, marks it with the item, and runs them. Here you see which items have a passing test.')));
  if (!c.total) {
    box.append(el('p', 'muted small', t('No done-means items yet. Add them on the Plan tab.')));
    return;
  }
  box.append(el('p', 'small', c.total === 1 ? t('{covered} of 1 item has a test, {passing} passes.', { covered: c.covered, passing: c.passing }) : t('{covered} of {total} items have a test, {passing} pass.', { covered: c.covered, total: c.total, passing: c.passing })));
  if (c.framework) box.append(el('p', 'muted small', t('Tests run with: {command}', { command: c.framework.command })));
  else box.append(doctorLine(t('No test framework found in this project. The toolchain doctor can help set one up.')));
  const list = el('ul', 'bl-list');
  for (const r of c.rows) {
    const li = el('li', 'bl-item');
    li.append(el('span', 'bl-chip', r.id), ' ', raw(el('span', '', r.feature ? `${r.feature}: ${r.text}` : r.text)), ' ', el('span', `bl-chip bl-t-${r.state}`, TEST_STATE()[r.state]));
    if (r.test) li.append(raw(el('code', 'bl-test', r.test)));
    list.append(li);
  }
  box.append(list);
  const acts = el('div', 'bl-acts');
  if (c.framework) {
    acts.append(
      btn(c.covered < c.total ? t('Write the missing tests') : t('Write tests again'), 'small', async () => {
        const ids = c.covered < c.total ? [] : c.rows.map((r) => r.id);
        const r = await act(box, () => api(`/build/${p.id}/tests`, { method: 'POST', body: { ids } }));
        if (!r) return;
        say(box, t('She is writing the tests in a new chat. They are linked and run when she is done.'));
        box.append(chatButton(r.conversationId));
        later(() => live() && void testsCard(box, p, live).catch(() => undefined), 20000);
      }),
      btn(t('Check now'), 'ghost small', async () => {
        const r = await act(box, () => api(`/build/${p.id}/coverage/check`, { method: 'POST', body: {} }));
        if (r) await testsCard(box, p, live);
      }),
    );
  }
  box.append(acts);
}

// ---------------------------------------------------------------- crash to fix (24)

const CRASH_STATE = () => ({ fixing: t('Working on it'), fixed: t('Fixed and shown'), unproven: t('Changed, not shown fixed'), failed: t('Did not finish') });

async function crashCard(box, p, live) {
  const data = await api(`/build/${p.id}/crashes`);
  box.replaceChildren(head(t('Crash to fix'), t('Paste a crash or stack trace, or pick one the preview or the server log caught. She reproduces it first (a test that fails), fixes it, and shows the same test passing.')));
  const text = el('textarea', 'bl-crash-in');
  text.rows = 4;
  text.maxLength = 20000;
  text.placeholder = t('Paste the crash, the stack trace or what went wrong.');
  text.setAttribute('aria-label', t('Paste the crash, the stack trace or what went wrong.'));
  const start = async (body) => {
    const r = await act(box, () => api(`/build/${p.id}/crashes`, { method: 'POST', body }));
    if (r) await crashCard(box, p, live);
  };
  box.append(text, el('div', 'bl-acts'));
  box.lastChild.append(btn(t('Fix it'), 'small', () => start({ source: 'paste', text: text.value })));
  if (data.sources.preview.length) {
    const row = el('div', 'bl-acts');
    row.append(el('span', 'small', data.sources.preview.length === 1 ? t('The preview showed 1 error.') : t('The preview showed {n} errors.', { n: data.sources.preview.length })), btn(t('Fix these'), 'ghost small', () => start({ source: 'preview' })));
    box.append(row);
  }
  for (const s of data.sources.log) {
    const row = el('div', 'bl-acts');
    row.append(raw(el('span', 'small', `${s.title} (${when(s.at)})`)), btn(t('Fix this'), 'ghost small', () => start({ source: 'log', runId: s.runId })));
    box.append(row);
  }
  const list = el('ul', 'bl-list');
  for (const c of data.crashes) {
    const li = el('li', 'bl-item');
    li.append(raw(el('strong', 'bl-title', c.headline)), ' ', el('span', `bl-chip bl-${c.state}`, CRASH_STATE()[c.state]), ' ', el('span', 'muted small', when(c.createdAt)));
    for (const [label, run] of [[t('Before the fix'), c.before], [t('After the fix'), c.after]]) {
      if (!run) continue;
      const d = el('details', 'bl-run-out');
      d.append(el('summary', '', label), raw(el('code', '', run.command)), raw(el('pre', 'bl-pre', run.output)));
      li.append(d);
    }
    if (c.conversationId) li.append(chatButton(c.conversationId));
    list.append(li);
  }
  if (data.crashes.length) box.append(list);
  if (data.crashes.some((c) => c.state === 'fixing')) later(() => live() && void crashCard(box, p, live).catch(() => undefined), 6000);
}

// ---------------------------------------------------------------- quality check (29)

const AREA = () => ({ a11y: t('Accessibility'), speed: t('Speed'), mobile: t('Phone layout') });

async function qualityCard(box, p, live) {
  const [q, prev] = await Promise.all([api(`/build/${p.id}/quality`), api(`/build/${p.id}/preview`)]);
  box.replaceChildren(head(t('Quality check'), t('Checks a preview on this computer: accessibility rules, speed (size, slow scripts, load time) and the layout at phone width. Nothing is sent anywhere.')));
  const urls = (prev.options.find((o) => o.kind === 'web')?.previews ?? []).map((x) => x.url);
  if (urls.length) {
    const pick = el('select');
    pick.setAttribute('aria-label', t('Which preview'));
    for (const u of urls) {
      const o = el('option', '', u);
      o.value = u;
      pick.append(raw(o));
    }
    const row = el('label', 'bl-row');
    row.append(t('Which preview'), ' ', pick, ' ', tip(t('The running preview of this project to check. Start one under Live preview if none is listed.')));
    box.append(row, btn(t('Run the checks'), 'small', async () => {
      say(box, t('Checking…'));
      const r = await act(box, () => api(`/build/${p.id}/quality`, { method: 'POST', body: { url: pick.value } }));
      if (r) await qualityCard(box, p, live);
    }));
  } else box.append(el('p', 'muted small', t('Start a preview first (Live preview).')));
  if (!q.pass) return;
  const sum = el('p', 'small bl-sum');
  for (const a of ['a11y', 'speed', 'mobile']) {
    const s = q.pass.summary[a];
    sum.append(el('span', `bl-chip ${s.bad ? 'bl-failed' : s.warn ? 'bl-warn' : 'bl-ok'}`, t('{area}: {bad} serious, {warn} to look at', { area: AREA()[a], bad: s.bad, warn: s.warn })), ' ');
  }
  box.append(el('h4', 'bl-sub', t('Last check {when}', { when: when(q.pass.createdAt) })), sum);
  const shots = el('div', 'bl-shots');
  for (const [k, label] of [['desktop', t('Desktop')], ['phone', t('Phone')]]) {
    if (!q.pass.shots[k]) continue;
    const img = el('img', `bl-img bl-img-${k}`);
    img.alt = label;
    img.src = `/api/uploads/${q.pass.shots[k]}`;
    shots.append(img);
  }
  if (shots.childElementCount) box.append(shots);
  const list = el('ul', 'bl-list');
  for (const f of q.findings.filter((x) => x.state !== 'dismissed')) {
    const li = el('li', `bl-item bl-sev-${f.severity}`);
    li.append(el('span', 'bl-chip', AREA()[f.area]), ' ', el('span', '', t(f.key, f.params)));
    if (f.selector) li.append(' ', raw(el('code', 'bl-sel', f.selector)));
    const acts = el('div', 'bl-acts');
    if (f.state === 'sent') acts.append(el('span', 'muted small', t('Sent to her')), chatButton(f.conversationId));
    else {
      acts.append(
        btn(t('Fix this'), 'small', async () => {
          const r = await act(box, () => api(`/build/${p.id}/findings/${f.id}/fix`, { method: 'POST', body: {} }));
          if (r) await qualityCard(box, p, live);
        }),
        btn(t('Dismiss'), 'ghost small', async () => {
          const r = await act(box, () => api(`/build/${p.id}/findings/${f.id}/dismiss`, { method: 'POST', body: {} }));
          if (r) li.remove();
        }),
      );
    }
    li.append(acts);
    list.append(li);
  }
  box.append(q.findings.length ? list : el('p', 'muted small', t('No problems found.')));
}

// ---------------------------------------------------------------- what changed (31)

async function changesCard(box, p) {
  const c = await api(`/build/${p.id}/changes`);
  box.replaceChildren(head(t('What changed'), t('Any commit, edit of hers or restore point, explained in plain words from the change and what she said. Undo reverts a commit with a new commit, or goes back to the restore point before an edit.')));
  const group = (label, items) => {
    if (!items.length) return;
    const list = el('ul', 'bl-list');
    for (const x of items.slice(0, 8)) list.append(changeItem(box, p, x));
    box.append(el('h4', 'bl-sub', label), list);
  };
  group(t('Commits'), c.commits);
  group(t('Her edits'), c.edits);
  group(t('Restore points'), c.checkpoints);
  if (!c.commits.length && !c.edits.length && !c.checkpoints.length) box.append(el('p', 'muted small', t('No changes yet.')));
}

function changeItem(box, p, x) {
  const li = el('li', 'bl-item');
  const out = el('div', 'bl-explain');
  li.append(raw(el('span', 'bl-title', x.title)), ' ', el('span', 'muted small', when(x.at)), ' ');
  li.append(btn(t('What and why?'), 'ghost small', async () => {
    out.replaceChildren(el('p', 'muted small', t('Reading the change…')));
    const e = await act(box, () => api(`/build/${p.id}/changes/explain`, { method: 'POST', body: { ref: x.ref } }));
    if (!e) return out.replaceChildren();
    out.replaceChildren(raw(el('p', 'bl-summary', e.summary)));
    const d = el('details', 'bl-run-out');
    d.append(el('summary', '', t('Details')));
    if (e.files.length) d.append(raw(el('p', 'small', e.files.join(', '))));
    if (e.reasoning) d.append(raw(el('pre', 'bl-pre', e.reasoning)));
    if (e.diff) d.append(raw(el('pre', 'bl-pre', e.diff)));
    out.append(d);
    if (e.undo) {
      out.append(btn(t('Undo it'), 'small', async () => {
        if (!confirm(e.undo.how === 'revert' ? t('Undo this commit with a new commit that takes it back?') : t('Go back to the restore point before this change? A safety point is taken first.'))) return;
        const u = await act(box, () => api(`/build/${p.id}/changes/undo`, { method: 'POST', body: { ref: x.ref } }));
        if (u) say(box, u.kind === 'revert' ? t('Undone with a new commit.') : t('Back to the restore point. A safety point was taken first, so this can be undone too.'));
      }));
    }
  }));
  li.append(out);
  return li;
}

// ---------------------------------------------------------------- point and say (20)

/** The preview pane's button: a screenshot of the app, a box or an arrow, a note, and it goes to her. */
async function pointAndSay() {
  const url = $('#preview-frame')?.getAttribute('src');
  const where = $('#preview-where');
  if (!url) return;
  const phone = Boolean($('#preview-stage')?.classList.contains('phone'));
  let mark;
  let pid;
  try {
    if (where) where.textContent = t('Taking a screenshot…');
    pid = (await api('/build/preview-project', { method: 'POST', body: { url } })).projectId;
    mark = (await api(`/build/${pid}/marks`, { method: 'POST', body: { url, phone } })).mark;
  } catch (err) {
    if (where) where.textContent = err.message;
    return;
  } finally {
    if (where && where.textContent === t('Taking a screenshot…')) where.textContent = url.replace(/^\/preview\/[0-9a-f]{32}/, '') || '/';
  }
  const dlg = el('dialog', 'bl-point');
  dlg.setAttribute('aria-label', t('Point and say'));
  const canvas = el('canvas', 'bl-canvas');
  canvas.width = mark.width;
  canvas.height = mark.height;
  const g = canvas.getContext('2d');
  const img = new Image();
  img.src = `/api/uploads/${mark.shot}`;
  let tool = 'box';
  let drawn = null;
  let from = null;
  const paint = () => {
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    if (!drawn) return;
    g.strokeStyle = '#e5484d';
    g.fillStyle = '#e5484d';
    g.lineWidth = Math.max(3, Math.round(canvas.width / 320));
    if (drawn.box) g.strokeRect(drawn.box.x, drawn.box.y, drawn.box.w, drawn.box.h);
    if (drawn.arrow) {
      const { x1, y1, x2, y2 } = drawn.arrow;
      g.beginPath();
      g.moveTo(x1, y1);
      g.lineTo(x2, y2);
      g.stroke();
      const a = Math.atan2(y2 - y1, x2 - x1);
      const s = g.lineWidth * 5;
      g.beginPath();
      g.moveTo(x2, y2);
      g.lineTo(x2 - s * Math.cos(a - 0.4), y2 - s * Math.sin(a - 0.4));
      g.lineTo(x2 - s * Math.cos(a + 0.4), y2 - s * Math.sin(a + 0.4));
      g.closePath();
      g.fill();
    }
  };
  img.addEventListener('load', paint);
  const at = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: Math.round(((e.clientX - r.left) * canvas.width) / r.width), y: Math.round(((e.clientY - r.top) * canvas.height) / r.height) };
  };
  const shape = (a, b) =>
    tool === 'box' ? { box: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) } } : { arrow: { x1: a.x, y1: a.y, x2: b.x, y2: b.y } };
  canvas.addEventListener('pointerdown', (e) => {
    from = at(e);
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!from) return;
    drawn = shape(from, at(e));
    paint();
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!from) return;
    drawn = shape(from, at(e));
    from = null;
    paint();
  });
  const boxBtn = btn(t('Box'), 'ghost small', () => pickTool('box'));
  const arrowBtn = btn(t('Arrow'), 'ghost small', () => pickTool('arrow'));
  const pickTool = (x) => {
    tool = x;
    boxBtn.setAttribute('aria-pressed', String(x === 'box'));
    arrowBtn.setAttribute('aria-pressed', String(x === 'arrow'));
  };
  pickTool('box');
  const note = el('textarea', 'bl-note');
  note.rows = 3;
  note.maxLength = 2000;
  note.placeholder = t('What should change here?');
  note.setAttribute('aria-label', t('What should change here?'));
  const status = el('p', 'muted small');
  status.setAttribute('role', 'status');
  const close = () => {
    dlg.close();
    dlg.remove();
  };
  const send = btn(t('Send to her'), '', async () => {
    if (!drawn) return void (status.textContent = t('Draw a box or an arrow on the screenshot first.'));
    try {
      const r = await api(`/build/${pid}/marks/${mark.id}`, { method: 'POST', body: { ...drawn, note: note.value, image: canvas.toDataURL('image/jpeg', 0.85) } });
      close();
      if (where) where.textContent = t('Sent. She is making the change.');
      openChat(r.conversationId);
    } catch (err) {
      status.textContent = err.message;
    }
  });
  const tools = el('div', 'bl-acts');
  tools.append(boxBtn, arrowBtn, tip(t('Draw a box around the part, or pick Arrow and drag toward it. She gets the picture, your note and the element under the mark, and changes the code.')));
  const acts = el('div', 'bl-acts');
  acts.append(send, btn(t('Cancel'), 'ghost', close));
  dlg.append(el('h3', '', t('Point and say')), tools, el('div', 'bl-canvas-wrap'), note, status, acts);
  dlg.querySelector('.bl-canvas-wrap').append(canvas);
  dlg.addEventListener('cancel', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

document.getElementById('preview-point')?.addEventListener('click', () => void pointAndSay());
