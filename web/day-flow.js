// T207 C (docs/YOUR_DAY.md): Your day in the web app. The header's quick capture (Alt+Q), focus timer
// and do-not-disturb switch; their windows (capture inbox, focus, do not disturb, Plan my day, the
// evening wrap-up); Today's "Focus and plan" tile; Settings → You → Your day. Everything comes from
// /api/day (src/routes/day.ts); the server's `day` events keep open pages current.
import { locale, serverText, t } from './naming.js';

const $ = (s) => document.querySelector(s);
let ctx = { openSettings: () => {}, openCalendar: () => {}, calendarChanged: () => {}, openJournal: () => {}, todayChanged: () => {} };
let state = null;
let tick = 0;
let loading = null;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function btn(label, cls, onClick, title) {
  const b = el('button', cls, label);
  b.type = 'button';
  if (title) b.title = title;
  b.addEventListener('click', onClick);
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
  if (!res.ok) throw new Error(serverText(data, t('Something went wrong.')));
  return data;
}
const say = (id, text) => {
  const n = $(`#${id}`);
  if (n) n.textContent = text;
};
const clock = (iso) => new Date(iso).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
const left = (iso) => {
  const s = Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const open = (id) => {
  const d = $(`#${id}`);
  if (d && !d.open) d.showModal();
  return d;
};

// ---------------------------------------------------------------- state

/** Reloads everything (at most one load at a time) and redraws what is on screen. */
export async function refreshDay() {
  if (loading) return loading;
  loading = api('/day')
    .then((d) => {
      state = d;
      draw();
    })
    .catch(() => {
      /* the demo or a signed-out page: the controls stay as they are */
    })
    .finally(() => (loading = null));
  return loading;
}

/** True while do not disturb is on (the page's own notifications wait too). */
export function dayFlowQuiet() {
  return Boolean(state?.dnd?.on);
}

/** A `day` event from the server: reload and redraw. */
export function dayFlowEvent(ev) {
  void refreshDay().then(() => {
    if (ev?.what === 'plan') ctx.calendarChanged();
    if (['focus', 'capture', 'dnd', 'plan', 'wrap'].includes(ev?.what)) ctx.todayChanged();
  });
}

function draw() {
  if (!state) return;
  drawHeader();
  if ($('#day-capture-dlg')?.open) drawCapture();
  if ($('#day-focus-dlg')?.open) drawFocus();
  if ($('#day-dnd-dlg')?.open) drawDnd();
  if ($('#day-plan-dlg')?.open) drawPlan(state.plan);
  if (tileWanted) renderDayTile(tileWanted);
}
let tileWanted = null;

function drawHeader() {
  const f = state.focus?.current;
  const chip = $('#day-focus-chip');
  if (chip) {
    chip.hidden = !f;
    $('#day-focus-btn').hidden = Boolean(f);
    if (f) {
      $('#day-focus-left').textContent = left(f.endsAt);
      chip.setAttribute('aria-label', t('Focus on {what}: {time} left', { what: f.what, time: left(f.endsAt) }));
    }
    chip.classList.toggle('is-waiting', !f && state.focus?.waiting?.length > 0);
  }
  const n = state.captures?.count ?? 0;
  const count = $('#day-capture-count');
  if (count) {
    count.hidden = !n;
    count.textContent = n > 9 ? '9+' : String(n);
    $('#day-capture-btn').setAttribute('aria-label', n ? t('Capture a thought ({n} waiting in the inbox)', { n }) : t('Capture a thought'));
  }
  const d = $('#day-dnd-btn');
  if (d) {
    const on = Boolean(state.dnd?.on);
    d.setAttribute('aria-pressed', String(on));
    d.classList.toggle('is-on', on);
    d.title = on ? dndLine(state.dnd) : t('Do not disturb');
  }
  clearInterval(tick);
  if (f) tick = setInterval(() => {
    if (!state?.focus?.current) return clearInterval(tick);
    if (Date.parse(state.focus.current.endsAt) <= Date.now()) {
      clearInterval(tick);
      void refreshDay();
      return;
    }
    $('#day-focus-left').textContent = left(state.focus.current.endsAt);
    const big = $('#day-focus-time');
    if (big && $('#day-focus-dlg')?.open) big.textContent = left(state.focus.current.endsAt);
    const tile = $('#td-dayflow .day-tile-time');
    if (tile) tile.textContent = left(state.focus.current.endsAt);
  }, 1000);
}

function dndLine(d) {
  if (!d?.on) return t('Do not disturb is off.');
  const until = d.until ? clock(d.until) : '';
  if (d.reason === 'focus') return t('On during your focus block, until {time}.', { time: until });
  if (d.reason === 'calendar') return t('On during “{what}”, until {time}.', { what: d.what ?? '', time: until });
  return until ? t('On until {time}.', { time: until }) : t('On until you turn it off.');
}

// ---------------------------------------------------------------- capture

export async function openCapture() {
  open('day-capture-dlg');
  await refreshDay();
  drawCapture();
  $('#day-cap-text').focus();
}
const KIND_WORD = { todo: () => t('To-do'), note: () => t('Note'), idea: () => t('Idea'), event: () => t('Event') };
function drawCapture() {
  const list = $('#day-cap-list');
  const items = state?.captures?.items ?? [];
  list.replaceChildren();
  if (!items.length) list.append(el('li', 'muted small', t('Nothing waiting. Captured thoughts land here until you file them.')));
  for (const c of items) {
    const li = el('li', 'day-item');
    const body = el('div', 'day-item-main');
    const text = el('p', 'day-item-text', c.text);
    text.dataset.raw = '';
    body.append(text);
    const meta = el('p', 'muted small', c.guess ? t('Looks like: {kind} “{title}”{when}', { kind: KIND_WORD[c.guess.kind]?.() ?? c.guess.kind, title: c.guess.title, when: c.guess.when ? ` · ${c.guess.when}` : '' }) : t('Sorting…'));
    body.append(meta);
    const acts = el('div', 'day-item-acts');
    if (c.guess) acts.append(btn(t('File it'), 'small', () => void act(() => api(`/day/captures/${c.id}/file`, { method: 'POST', body: {} }), 'day-cap-status', t('Filed.'))));
    const pick = el('select', 'day-kind');
    pick.setAttribute('aria-label', t('File as'));
    pick.append(new Option(t('File as…'), ''));
    for (const k of ['todo', 'note', 'idea', 'event']) pick.append(new Option(KIND_WORD[k](), k));
    pick.addEventListener('change', () => {
      if (!pick.value) return;
      const when = pick.value === 'event' && !c.guess?.when ? prompt(t('When? For example: friday 15:00'), '') : undefined;
      if (when === null) return void (pick.value = '');
      void act(() => api(`/day/captures/${c.id}/file`, { method: 'POST', body: { kind: pick.value, ...(when ? { when } : {}) } }), 'day-cap-status', t('Filed.'));
    });
    acts.append(pick, btn(t('Let go'), 'ghost small', () => void act(() => api(`/day/captures/${c.id}/drop`, { method: 'POST', body: {} }), 'day-cap-status', t('Let go.'))));
    li.append(body, acts);
    list.append(li);
  }
  $('#day-cap-all').hidden = items.filter((c) => c.guess).length < 2;
}
async function act(fn, statusId, done) {
  try {
    await fn();
    if (statusId) say(statusId, done ?? '');
  } catch (err) {
    if (statusId) say(statusId, err.message);
  }
  await refreshDay();
}
async function capture() {
  const box = $('#day-cap-text');
  const text = box.value.trim();
  if (!text) return;
  try {
    await api('/day/captures', { method: 'POST', body: { text, source: 'app' } });
    box.value = '';
    say('day-cap-status', t('Captured. She will sort it in a moment.'));
  } catch (err) {
    say('day-cap-status', err.message);
  }
  await refreshDay();
}

// ---------------------------------------------------------------- focus

export async function openFocus() {
  open('day-focus-dlg');
  await refreshDay();
  await fillProjects();
  drawFocus();
  if (!state?.focus?.current) $('#day-focus-input').focus();
}
async function fillProjects() {
  const sel = $('#day-focus-project');
  if (!sel || sel.dataset.filled) return;
  try {
    const list = await api('/projects');
    for (const p of list.filter((x) => x.status !== 'archived' && !x.builtin)) sel.append(new Option(p.name, p.name));
    sel.dataset.filled = '1';
  } catch {
    /* no planner here: none */
  }
}
function drawFocus() {
  const f = state?.focus?.current;
  $('#day-focus-run').hidden = !f;
  $('#day-focus-new').hidden = Boolean(f);
  if (f) {
    $('#day-focus-what').textContent = f.what;
    $('#day-focus-time').textContent = left(f.endsAt);
  } else {
    const len = $('#day-focus-len');
    if (len && !len.dataset.touched) len.value = String(state?.settings?.focus?.minutes ?? 25);
  }
  const wait = state?.focus?.waiting ?? [];
  $('#day-focus-wait').hidden = !wait.length;
  const list = $('#day-focus-wait-list');
  list.replaceChildren();
  for (const b of wait) {
    const li = el('li', 'day-item');
    const p = el('p', 'day-item-text', t('“{what}”, {n} min', { what: b.what, n: b.minutes }));
    const box = el('textarea', 'day-done-text');
    box.rows = 2;
    box.maxLength = 1000;
    box.setAttribute('aria-label', t('What got done?'));
    box.placeholder = t('What got done?');
    const acts = el('div', 'day-item-acts');
    acts.append(
      btn(t('Save in my journal'), 'small', () => void act(() => api(`/day/focus/${b.id}/done`, { method: 'POST', body: { outcome: box.value } }), 'day-focus-status', t('Saved in your journal.'))),
      btn(t('Skip'), 'ghost small', () => void act(() => api(`/day/focus/${b.id}/done`, { method: 'POST', body: { outcome: '' } }), 'day-focus-status', '')),
    );
    li.append(p, box, acts);
    list.append(li);
  }
}
async function startFocusFrom(minutes, what = '') {
  try {
    await api('/day/focus', { method: 'POST', body: { minutes, what, project: $('#day-focus-project')?.value || '' } });
    say('day-focus-status', '');
  } catch (err) {
    say('day-focus-status', err.message);
  }
  await refreshDay();
}

// ---------------------------------------------------------------- do not disturb

export async function openDnd() {
  open('day-dnd-dlg');
  await refreshDay();
  drawDnd();
}
function drawDnd() {
  const d = state?.dnd;
  $('#day-dnd-state').textContent = `${dndLine(d)}${d?.on && d.held ? ` ${t('{n} waiting.', { n: d.held })}` : ''}`;
  $('#day-dnd-offbtn').hidden = !d?.on;
}
async function setDnd(length) {
  await act(() => api('/day/dnd', { method: 'PUT', body: length === false ? { on: false } : { length } }), null);
  drawDnd();
}

// ---------------------------------------------------------------- plan my day

export async function openPlan() {
  open('day-plan-dlg');
  await refreshDay();
  drawPlan(state?.plan);
}
const EST = [15, 30, 45, 60, 90, 120];
function drawPlan(p) {
  if (!p) return;
  const list = $('#day-plan-list');
  list.replaceChildren();
  if (!p.blocks.length) list.append(el('li', 'muted small', p.todos ? (p.todos === 1 ? t('No blocks yet. Plan my day lays out your 1 to-do for today.') : t('No blocks yet. Plan my day lays out your {n} to-dos for today.', { n: p.todos })) : t('No to-dos for today. Add some with a date, or mark one high priority.')));
  for (const b of p.blocks) {
    const li = el('li', `day-item day-block${b.state === 'draft' ? ' is-draft' : ''}`);
    const when = el('span', 'day-block-when', `${clock(b.start)}–${clock(b.end)}`);
    const title = el('span', 'day-item-text', b.title);
    title.dataset.raw = '';
    li.append(when, title);
    if (b.taskId) {
      const est = el('select', 'day-est');
      est.setAttribute('aria-label', t('How long “{what}” takes', { what: b.title }));
      const mins = Math.round((Date.parse(b.end) - Date.parse(b.start)) / 60_000);
      for (const n of [...new Set([...EST, mins])].sort((a, c) => a - c)) est.append(new Option(`${b.guessed && n === mins ? '~' : ''}${t('{n} min', { n })}`, String(n)));
      est.value = String(mins);
      est.addEventListener('change', () => void act(async () => {
        await api('/day/plan/estimate', { method: 'PUT', body: { taskId: b.taskId, minutes: Number(est.value) } });
        await api('/day/plan', { method: 'POST', body: {} });
      }, 'day-plan-status', t('Planned again with the new estimate.')));
      li.append(est);
    }
    if (b.state === 'accepted') li.append(el('span', 'day-pill', b.googleId ? t('In Google Calendar') : t('Accepted')));
    li.append(btn('✕', 'ghost small day-x', () => void act(() => api(`/day/plan/blocks/${b.id}`, { method: 'DELETE' }), 'day-plan-status', t('Removed.')), t('Remove this block')));
    list.append(li);
  }
  const un = $('#day-plan-unplaced');
  un.hidden = !p.unplaced?.length;
  if (p.unplaced?.length) un.textContent = t('Didn’t fit today: {list}', { list: p.unplaced.map((u) => u.title).join(', ') });
  $('#day-plan-go').textContent = p.blocks.length ? t('Re-plan') : t('Plan my day');
  $('#day-plan-accept').hidden = !p.drafts;
  $('#day-plan-clear').hidden = !p.drafts;
  $('#day-plan-google-row').hidden = !p.google || !p.drafts;
}

// ---------------------------------------------------------------- the evening wrap-up

export async function openWrap() {
  open('day-wrap-dlg');
  await drawWrap();
}
async function drawWrap() {
  let w;
  try {
    w = (await api('/day/wrap')).wrap;
  } catch (err) {
    say('day-wrap-status', err.message);
    return;
  }
  const done = $('#day-wrap-done');
  done.replaceChildren();
  if (!w.done.length) done.append(el('li', 'muted small', t('Nothing ticked off today, and that is fine.')));
  for (const d of w.done) {
    const li = el('li', 'day-done-item', d.kind === 'focus' ? t('Focus: {what}', { what: d.title }) : d.title);
    li.dataset.raw = '';
    if (d.note) li.append(el('span', 'muted small', ` · ${d.note}`));
    done.append(li);
  }
  const openList = $('#day-wrap-open');
  openList.replaceChildren();
  if (!w.open.length) openList.append(el('li', 'muted small', t('Nothing left open.')));
  for (const x of w.open) {
    const li = el('li', `day-item${x.choice ? ' is-chosen' : ''}`);
    const title = el('span', 'day-item-text', x.title);
    title.dataset.raw = '';
    li.append(title);
    const acts = el('div', 'day-item-acts');
    acts.setAttribute('role', 'group');
    acts.setAttribute('aria-label', x.title);
    const choose = (choice) => () => void act(() => api('/day/wrap/choose', { method: 'POST', body: { taskId: x.taskId, choice } }), 'day-wrap-status', '').then(drawWrap);
    if (x.choice) {
      acts.append(el('span', 'day-pill', { tomorrow: t('Tomorrow'), later: t('Later'), drop: t('Dropped') }[x.choice]), btn(t('Undo'), 'ghost small', choose('undo')));
    } else acts.append(btn(t('Tomorrow'), 'small', choose('tomorrow')), btn(t('Later'), 'ghost small', choose('later')), btn(t('Drop'), 'ghost small', choose('drop')));
    li.append(acts);
    openList.append(li);
  }
  const line = $('#day-wrap-line');
  if (w.line && !line.value) line.placeholder = w.line;
  say('day-wrap-status', w.line ? t('Saved in your journal: “{line}”', { line: w.line }) : '');
}

// ---------------------------------------------------------------- Today's tile

/** Today's "Focus and plan" tile: the timer or Start, do not disturb, the inbox, the plan, the wrap-up. */
export function renderDayTile(tileHead) {
  const tile = $('#td-dayflow');
  if (!tile) return;
  tileWanted = tileHead ?? tileWanted ?? (() => {});
  tile.hidden = false;
  tileHead?.(tile, t('Focus and plan'));
  const box = tile.querySelector('.td-body');
  if (!state) {
    box.replaceChildren(el('p', 'muted small', t('Loading…')));
    void refreshDay();
    return;
  }
  const rows = [];
  const f = state.focus?.current;
  const focus = el('div', 'day-tile-row');
  if (f) {
    const what = el('span', 'day-item-text', f.what);
    what.dataset.raw = '';
    focus.append(el('span', 'day-tile-time', left(f.endsAt)), what, btn(t('Stop'), 'ghost small', () => void act(() => api('/day/focus/stop', { method: 'POST', body: {} }), null)));
  } else if (state.focus?.waiting?.length) {
    focus.append(el('span', '', t('What got done in your focus block?')), btn(t('Tell her'), 'small', () => void openFocus()));
  } else {
    focus.append(el('span', 'muted small', t('Focus block')));
    for (const n of state.choices?.focus ?? [25, 50, 90]) focus.append(btn(t('{n} min', { n }), 'ghost small', () => void startFocusFrom(n), t('Start a {n}-minute focus block', { n })));
    focus.append(btn(t('More…'), 'ghost small', () => void openFocus()));
  }
  rows.push(focus);
  const dnd = el('div', 'day-tile-row');
  const sw = el('label', 'row day-tile-switch');
  const cb = el('input');
  cb.type = 'checkbox';
  cb.checked = Boolean(state.dnd?.on);
  cb.addEventListener('change', () => void setDnd(cb.checked ? 60 : false));
  sw.append(cb, document.createTextNode(` ${t('Do not disturb')}`));
  dnd.append(sw, el('span', 'muted small', state.dnd?.on ? dndLine(state.dnd) : t('One hour when switched on here.')));
  rows.push(dnd);
  const inbox = el('div', 'day-tile-row');
  inbox.append(btn(state.captures?.count ? t('{n} in your capture inbox', { n: state.captures.count }) : t('Capture a thought'), 'ghost small', () => void openCapture()));
  rows.push(inbox);
  const plan = el('div', 'day-tile-row');
  const p = state.plan ?? {};
  plan.append(btn(p.blocks?.length ? (p.blocks.length === 1 ? t('Your plan: 1 block') : t('Your plan: {n} blocks', { n: p.blocks.length })) : t('Plan my day'), 'ghost small', () => void openPlan()));
  if (p.drafts) plan.append(el('span', 'day-pill', t('Draft')));
  rows.push(plan);
  const w = state.wrap ?? {};
  if (w.on || w.sentAt) {
    const wrap = el('div', 'day-tile-row');
    wrap.append(btn(w.doneAt ? t('Wrap-up done') : t('Evening wrap-up'), 'ghost small', () => void openWrap()));
    if (!w.doneAt && w.open) wrap.append(el('span', 'muted small', t('{n} open', { n: w.open })));
    rows.push(wrap);
  }
  box.replaceChildren(...rows);
}

// ---------------------------------------------------------------- Settings → You → Your day

export async function loadDayFlowSettings() {
  try {
    const { settings: s } = await api('/day/settings');
    $('#dy-cap-sort').value = s.capture.sort;
    $('#dy-cap-share').value = s.capture.shareTo;
    $('#dy-focus-min').value = String(s.focus.minutes);
    $('#dy-focus-short').checked = s.focus.short;
    $('#dy-dnd-focus').checked = s.dnd.followFocus;
    $('#dy-dnd-cal').checked = s.dnd.followCalendar;
    $('#dy-plan-from').value = s.plan.from;
    $('#dy-plan-to').value = s.plan.to;
    $('#dy-plan-est').value = String(s.plan.estimate);
    $('#dy-wrap-on').checked = s.wrap.on;
    $('#dy-wrap-at').value = s.wrap.at;
    $('#dy-wrap-apps').checked = s.wrap.apps;
  } catch (err) {
    say('dy-status', err.message);
  }
}
async function saveDayFlowSettings() {
  const body = {
    capture: { sort: $('#dy-cap-sort').value, shareTo: $('#dy-cap-share').value },
    focus: { minutes: Number($('#dy-focus-min').value), short: $('#dy-focus-short').checked },
    dnd: { followFocus: $('#dy-dnd-focus').checked, followCalendar: $('#dy-dnd-cal').checked },
    plan: { from: $('#dy-plan-from').value, to: $('#dy-plan-to').value, estimate: Number($('#dy-plan-est').value) },
    wrap: { on: $('#dy-wrap-on').checked, at: $('#dy-wrap-at').value, apps: $('#dy-wrap-apps').checked },
  };
  try {
    await api('/day/settings', { method: 'PUT', body });
    say('dy-status', t('Saved.'));
    void refreshDay();
  } catch (err) {
    say('dy-status', err.message);
  }
}

// ---------------------------------------------------------------- wiring

export function initDayFlow(c = {}) {
  ctx = { ...ctx, ...c };
  $('#day-capture-btn')?.addEventListener('click', () => void openCapture());
  $('#day-focus-btn')?.addEventListener('click', () => void openFocus());
  $('#day-focus-chip')?.addEventListener('click', () => void openFocus());
  $('#day-dnd-btn')?.addEventListener('click', () => void openDnd());
  $('#cal-plan-day')?.addEventListener('click', () => void openPlan());
  // Alt+Q anywhere (not while another window is open): the capture box.
  document.addEventListener('keydown', (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyQ') {
      if (document.querySelector('dialog[open]:not(#today):not(#day-capture-dlg)')) return;
      e.preventDefault();
      void openCapture();
    }
  });
  $('#day-cap-save')?.addEventListener('click', () => void capture());
  $('#day-cap-text')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void capture();
    }
  });
  $('#day-cap-all')?.addEventListener('click', () => void act(() => api('/day/captures/file-all', { method: 'POST', body: {} }), 'day-cap-status', t('Filed.')));
  $('#day-focus-len')?.addEventListener('change', (e) => {
    e.target.dataset.touched = '1';
    $('#day-focus-custom-row').hidden = e.target.value !== 'custom';
  });
  $('#day-focus-start')?.addEventListener('click', () => {
    const v = $('#day-focus-len').value;
    void startFocusFrom(v === 'custom' ? Number($('#day-focus-custom').value) : Number(v), $('#day-focus-input').value.trim());
  });
  $('#day-focus-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('#day-focus-start').click();
  });
  $('#day-focus-stop')?.addEventListener('click', () => void act(() => api('/day/focus/stop', { method: 'POST', body: {} }), 'day-focus-status', t('Stopped. What got done?')));
  $('#day-focus-more')?.addEventListener('click', () => void act(() => api('/day/focus/more', { method: 'POST', body: { minutes: 5 } }), 'day-focus-status', ''));
  for (const b of document.querySelectorAll('#day-dnd-picks [data-dnd]')) b.addEventListener('click', () => void setDnd(/^\d+$/.test(b.dataset.dnd) ? Number(b.dataset.dnd) : b.dataset.dnd));
  $('#day-dnd-offbtn')?.addEventListener('click', () => void setDnd(false));
  $('#day-dnd-settings')?.addEventListener('click', () => {
    $('#day-dnd-dlg').close();
    ctx.openSettings('you-day');
  });
  $('#day-plan-go')?.addEventListener('click', () => void act(() => api('/day/plan', { method: 'POST', body: {} }), 'day-plan-status', t('Planned. It shows as a draft in the Calendar’s day view.')).then(() => ctx.calendarChanged()));
  $('#day-plan-accept')?.addEventListener('click', () => void act(async () => {
    const r = await api('/day/plan/accept', { method: 'POST', body: { google: Boolean($('#day-plan-google')?.checked && !$('#day-plan-google-row').hidden) } });
    if (r.google?.asked) say('day-plan-status', t('Accepted. An approval card asks before anything goes to Google Calendar.'));
    else say('day-plan-status', t('Accepted. The blocks are in your Calendar.'));
  }, null).then(() => ctx.calendarChanged()));
  $('#day-plan-clear')?.addEventListener('click', () => void act(() => api('/day/plan', { method: 'DELETE' }), 'day-plan-status', t('The draft is cleared.')).then(() => ctx.calendarChanged()));
  $('#day-plan-cal')?.addEventListener('click', () => {
    $('#day-plan-dlg').close();
    void ctx.openCalendar({ view: 'day' });
  });
  $('#day-wrap-save')?.addEventListener('click', () => void act(() => api('/day/wrap/line', { method: 'POST', body: { text: $('#day-wrap-line').value } }), 'day-wrap-status', t('Saved in your journal.')).then(() => (($('#day-wrap-line').value = ''), drawWrap())));
  $('#day-wrap-finish')?.addEventListener('click', () => void act(() => api('/day/wrap/done', { method: 'POST', body: {} }), null).then(() => $('#day-wrap-dlg').close()));
  for (const id of ['dy-cap-sort', 'dy-cap-share', 'dy-focus-min', 'dy-focus-short', 'dy-dnd-focus', 'dy-dnd-cal', 'dy-plan-from', 'dy-plan-to', 'dy-plan-est', 'dy-wrap-on', 'dy-wrap-at', 'dy-wrap-apps']) $(`#${id}`)?.addEventListener('change', () => void saveDayFlowSettings());
  void refreshDay();
}
