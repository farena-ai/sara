// T207 (15): the Habits page (#habits), its Today tile and the gentle check-in setting. Tick a habit
// off for today, see the last seven days and the streak; kind words only (a gap is a fresh start).
// Each person's own habits (their own space). src/habits.ts, src/routes/habits.ts.
import { t } from './naming.js';
import { $, api, btn, el, say } from './track-kit.js';

let data = null;
let onChange = () => {};

const rhythm = (h) => (h.daily ? t('Every day') : h.perWeek === 1 ? t('Once a week') : t('{n} times a week', { n: h.perWeek }));
function streakWords(h) {
  if (!h.streak) return h.best ? t('A fresh start. Your best: {n}', { n: h.best }) : t('Just starting');
  if (h.daily) return h.streak === 1 ? t('1 day in a row') : t('{n} days in a row', { n: h.streak });
  return h.streak === 1 ? t('1 week in a row') : t('{n} weeks in a row', { n: h.streak });
}
function weekWords(h) {
  return h.daily ? '' : t('{done} of {want} this week', { done: h.week, want: h.perWeek });
}

/** The tick button: on = done today. */
function tick(h, after) {
  const b = btn('', `hb-tick${h.doneToday ? ' is-done' : ''}`, async () => {
    b.disabled = true;
    try {
      const r = await api(`/habits/${h.id}/check`, { method: 'POST', body: { done: !h.doneToday } });
      Object.assign(h, r.habit);
      after?.(h);
      onChange();
    } catch (err) {
      say('#hb-status', err.message);
    } finally {
      b.disabled = false;
    }
  });
  b.setAttribute('aria-pressed', String(h.doneToday));
  b.setAttribute('aria-label', h.doneToday ? t('Done today: {name}. Press to take the tick back.', { name: h.name }) : t('Tick off {name} for today', { name: h.name }));
  b.textContent = h.doneToday ? '✓' : '';
  return b;
}
function week7(h) {
  const box = el('span', 'hb-week');
  box.setAttribute('role', 'img');
  box.setAttribute('aria-label', t('{n} of the last 7 days', { n: h.last7.filter(Boolean).length }));
  for (const on of h.last7) box.append(el('i', on ? 'hb-dot is-on' : 'hb-dot'));
  return box;
}

function card(h) {
  const row = el('div', 'hb-card');
  row.dataset.habit = String(h.id);
  const main = el('div', 'hb-main');
  main.append(el('strong', 'hb-name', h.name), el('span', 'muted small', [rhythm(h), weekWords(h)].filter(Boolean).join(' · ')));
  const side = el('div', 'hb-side');
  side.append(week7(h), el('span', 'hb-streak small', streakWords(h)));
  const acts = el('div', 'hb-acts');
  const rename = btn(t('Rename'), 'ghost small', async () => {
    const name = window.prompt(t('New name'), h.name);
    if (!name?.trim()) return;
    await act(() => api(`/habits/${h.id}`, { method: 'PATCH', body: { name } }));
  });
  const remove = btn(t('Remove'), 'ghost small danger', async () => {
    if (!window.confirm(t('Remove “{name}” and its ticks?', { name: h.name }))) return;
    await act(() => api(`/habits/${h.id}`, { method: 'DELETE' }));
  });
  acts.append(rename, remove);
  row.append(tick(h, () => render()), main, side, acts);
  return row;
}

async function act(fn) {
  try {
    await fn();
    await load();
    onChange();
  } catch (err) {
    say('#hb-status', err.message);
  }
}

function render() {
  const list = $('#hb-list');
  if (!list || !data) return;
  if (!data.habits.length) {
    list.replaceChildren(el('p', 'muted empty', t('No habits yet. Add one above, or tell her in a chat (“I want to read every day”).')));
    return;
  }
  list.replaceChildren(...data.habits.map(card));
  $('#hb-checkin').checked = data.prefs.checkin;
  $('#hb-at').value = data.prefs.at;
}

async function load() {
  try {
    data = await api('/habits');
    say('#hb-status', '');
    render();
  } catch (err) {
    say('#hb-status', err.message);
  }
}

export async function openHabits() {
  await load();
  const d = $('#habits');
  if (d && !d.open) d.showModal();
}

/** Today tile: each habit with its tick, this week and the streak. */
export function renderHabitsTile(p, tileHead) {
  const tile = $('#td-habits');
  if (!tile) return;
  tile.hidden = !p;
  if (!p) return;
  tileHead?.(tile, t('Habits'));
  const ul = el('ul', 'td-biz hb-tile');
  for (const h of p.habits.slice(0, 6)) {
    const li = el('li', 'small hb-tile-item');
    const words = el('span', 'hb-tile-words');
    words.append(el('span', 'hb-tile-name', h.name), el('span', 'muted', [weekWords(h), h.streak ? streakWords(h) : ''].filter(Boolean).join(' · ')));
    li.append(tick(h, () => renderHabitsTile(p, tileHead)), words);
    ul.append(li);
  }
  const open = p.habits.filter((h) => !h.doneToday && (h.daily || h.week < h.perWeek)).length;
  const foot = el('p', 'muted small', open ? t('{n} still open today', { n: open }) : t('All done for today. Nice.'));
  tile.querySelector('.td-body').replaceChildren(ul, foot, btn(t('Open Habits'), 'ghost small', () => void openHabits()));
}

export function initHabits(o = {}) {
  onChange = o.onChange ?? onChange;
  $('#open-habits')?.addEventListener('click', () => {
    o.closeSidebar?.();
    void openHabits();
  });
  $('#hb-add')?.addEventListener('click', async () => {
    const name = $('#hb-name').value.trim();
    if (!name) return say('#hb-status', t('Give the habit a name.'));
    await act(() => api('/habits', { method: 'POST', body: { name, perWeek: Number($('#hb-rhythm').value) } }));
    $('#hb-name').value = '';
  });
  $('#hb-name')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('#hb-add').click();
    }
  });
  const savePrefs = () => act(() => api('/habits/prefs', { method: 'PUT', body: { checkin: $('#hb-checkin').checked, at: $('#hb-at').value || '20:00' } }));
  $('#hb-checkin')?.addEventListener('change', savePrefs);
  $('#hb-at')?.addEventListener('change', savePrefs);
}
