// T207 (16): next week's top three (#week-plan), the step after the weekly look back. Pick up to three
// from goals' next steps, board cards and to-dos; give each a day (and a time if you like); tick "On my
// calendar" to add an event too (through the same calendar tool the Calendar page uses: this click is
// the OK). Opened from the weekly review's card in the chat and Planner → Plan next week.
// src/week-plan.ts, src/routes/week-plan.ts.
import { locale, t } from './naming.js';
import { $, api, btn, el, say } from './track-kit.js';

const TOP = 3;
let data = null;
let picked = new Map(); // key → {day, time, calendar}

const WHY = () => ({ Overdue: t('Overdue'), 'Due next week': t('Due next week'), 'In Doing': t('In Doing'), 'High priority': t('High priority'), 'Next step of a goal': t('Next step of a goal'), Open: t('Open') });
const dayName = (day, o = { weekday: 'long', month: 'short', day: 'numeric' }) => new Intl.DateTimeFormat(locale(), { ...o, timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));

function pickRow(c) {
  const p = picked.get(c.key);
  const row = el('div', 'wp-when');
  const day = el('select');
  day.setAttribute('aria-label', t('Day for {what}', { what: c.title }));
  for (const d of data.days) {
    const o = el('option', '', dayName(d));
    o.value = d;
    day.append(o);
  }
  day.value = p.day;
  day.addEventListener('change', () => (p.day = day.value));
  const time = el('input');
  time.type = 'time';
  time.value = p.time ?? '';
  time.setAttribute('aria-label', t('Time (optional)'));
  time.addEventListener('change', () => (p.time = time.value || undefined));
  row.append(day, time);
  if (data.calendars.length) {
    const cal = el('select');
    cal.setAttribute('aria-label', t('Put it on a calendar'));
    const none = el('option', '', t('Not on my calendar'));
    none.value = '';
    cal.append(none);
    for (const x of data.calendars) {
      const o = el('option', '', t('On {calendar}', { calendar: x.address || x.id }));
      o.value = x.id;
      cal.append(o);
    }
    cal.value = p.calendar ?? '';
    cal.addEventListener('change', () => (p.calendar = cal.value || undefined));
    row.append(cal);
  }
  return row;
}

function render() {
  const list = $('#wp-list');
  if (!data.candidates.length) {
    list.replaceChildren(el('p', 'muted empty', t('Nothing open to pick from yet. Add to-dos or a goal first, or ask her to help you find the three.')));
    return;
  }
  const full = picked.size >= TOP;
  list.replaceChildren(
    ...data.candidates.map((c) => {
      const row = el('div', `wp-cand${picked.has(c.key) ? ' is-picked' : ''}`);
      const label = el('label', 'wp-pick');
      const box = el('input');
      box.type = 'checkbox';
      box.checked = picked.has(c.key);
      box.disabled = !box.checked && full;
      box.addEventListener('change', () => {
        if (box.checked) picked.set(c.key, { day: data.days[0], time: undefined, calendar: undefined });
        else picked.delete(c.key);
        render();
      });
      const words = el('span', 'wp-words');
      words.append(el('strong', '', c.title), el('span', 'muted small', [c.from, WHY()[c.why] ?? c.why, c.due ? t('now {day}', { day: dayName(c.due, { month: 'short', day: 'numeric' }) }) : ''].filter(Boolean).join(' · ')));
      label.append(box, words);
      row.append(label);
      if (picked.has(c.key)) row.append(pickRow(c));
      return row;
    }),
  );
  say('#wp-status', t('{n} of 3 picked', { n: picked.size }));
}

export async function openWeekPlan() {
  const d = $('#week-plan');
  if (!d) return;
  try {
    data = await api('/week-plan');
  } catch (err) {
    say('#wp-status', err.message);
    if (!d.open) d.showModal();
    return;
  }
  picked = new Map(data.picks.filter((p) => data.candidates.some((c) => c.key === p.key)).map((p) => [p.key, { day: p.day, time: p.time, calendar: p.calendar }]));
  $('#wp-week').textContent = t('Next week: {from} to {to}', { from: dayName(data.days[0], { month: 'long', day: 'numeric' }), to: dayName(data.days[6], { month: 'long', day: 'numeric' }) });
  render();
  if (!d.open) d.showModal();
}

/** The card under the weekly review in the chat: one button to the step. */
export function weekPlanCard() {
  const box = el('div', 'wp-card');
  box.append(el('span', 'small', t('One more step: pick next week’s top three.')), btn(t('Plan next week'), 'small', () => void openWeekPlan()));
  return box;
}

export function initWeekPlan() {
  $('#week-plan-open')?.addEventListener('click', () => void openWeekPlan());
  $('#wp-save')?.addEventListener('click', async () => {
    if (!picked.size) return say('#wp-status', t('Pick up to three.'));
    $('#wp-save').disabled = true;
    try {
      const r = await api('/week-plan', { method: 'POST', body: { picks: [...picked.entries()].map(([key, p]) => ({ key, day: p.day, ...(p.time ? { time: p.time } : {}), ...(p.calendar ? { calendar: p.calendar } : {}) })) } });
      const bad = r.results.filter((x) => !x.ok);
      if (bad.length) say('#wp-status', t('Kept. Some could not be put on the calendar: {why}', { why: bad.map((x) => x.text).join('; ') }));
      else {
        say('#wp-status', t('Kept. Your three for next week are set.'));
        setTimeout(() => $('#week-plan').open && $('#week-plan').close(), 1200);
      }
    } catch (err) {
      say('#wp-status', err.message);
    } finally {
      $('#wp-save').disabled = false;
    }
  });
}
