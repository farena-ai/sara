// T76: Settings → You → About you → Your day (src/routes/my-day.ts). Work and sleep hours for each
// weekday, from a preset (days, evenings, night shift) or her own hours; whether quiet hours follow sleep;
// whether she learns them from what the person says. Every companion of the person goes by it.
import { t } from './naming.js';

/** @type {{ api: (path: string, o?: object) => Promise<any> } | null} */
let ctx = null;
const $ = (s) => document.querySelector(s);
let presets = {};
let week = [];

const dayName = (i) => {
  // 2026-11-29 is a Sunday: day i of the week in this browser's language.
  try {
    return new Intl.DateTimeFormat(document.documentElement.lang || undefined, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 10, 29 + i)));
  } catch {
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i];
  }
};

function timeInput(value, label) {
  const i = document.createElement('input');
  i.type = 'time';
  i.value = value ?? '';
  i.setAttribute('aria-label', label);
  return i;
}

function drawWeek() {
  const body = $('#md-week');
  if (!body) return;
  body.replaceChildren(
    ...week.map((d, i) => {
      const tr = document.createElement('tr');
      const name = document.createElement('td');
      name.textContent = dayName(i);
      const work = document.createElement('td');
      const wf = timeInput(d.work?.from, t('Work starts'));
      const wt = timeInput(d.work?.to, t('Work ends'));
      work.append(wf, ' – ', wt);
      const off = document.createElement('td');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !d.work;
      cb.setAttribute('aria-label', t('Day off'));
      wf.disabled = wt.disabled = cb.checked;
      cb.addEventListener('change', () => {
        wf.disabled = wt.disabled = cb.checked;
        if (!cb.checked && !wf.value) [wf.value, wt.value] = ['09:00', '17:00'];
        $('#md-preset').value = 'custom';
      });
      off.append(cb);
      const sleep = document.createElement('td');
      const sf = timeInput(d.sleep?.from, t('Sleep starts'));
      const st = timeInput(d.sleep?.to, t('Sleep ends'));
      sleep.append(sf, ' – ', st);
      for (const x of [wf, wt, sf, st]) x.addEventListener('change', () => ($('#md-preset').value = 'custom'));
      tr.dataset.day = String(i);
      tr.append(name, work, off, sleep);
      return tr;
    }),
  );
}

function readWeek() {
  return [...document.querySelectorAll('#md-week tr')].map((tr) => {
    const [wf, wt, off, sf, st] = tr.querySelectorAll('input');
    return { work: off.checked || !wf.value || !wt.value ? null : { from: wf.value, to: wt.value }, sleep: sf.value && st.value ? { from: sf.value, to: st.value } : null };
  });
}

function show(preset) {
  const wrap = $('#md-week-wrap');
  if (wrap) wrap.hidden = preset === 'none';
}

export function initMyDay(c) {
  ctx = c;
  $('#md-preset')?.addEventListener('change', () => {
    const p = $('#md-preset').value;
    if (presets[p]) {
      week = presets[p];
      drawWeek();
    } else if (p === 'custom' && !week.length) {
      week = presets.day ?? [];
      drawWeek();
    }
    show(p);
  });
  $('#md-save')?.addEventListener('click', () => void save());
}

async function save() {
  const preset = $('#md-preset').value;
  const body = { preset, quietFollowsSleep: $('#md-quiet').checked, learn: $('#md-learn').checked, ...(preset === 'none' ? {} : { week: readWeek() }) };
  try {
    fill(await ctx.api('/my-day', { method: 'PUT', body }));
    $('#myday-status').textContent = t('Saved.');
  } catch (e) {
    $('#myday-status').textContent = e.message;
  }
}

function fill(d) {
  presets = d.presets ?? {};
  const preset = d.day?.preset ?? 'none';
  $('#md-preset').value = preset;
  week = d.day?.week ?? [];
  drawWeek();
  show(preset);
  $('#md-quiet').checked = d.quietFollowsSleep !== false;
  $('#md-learn').checked = d.learn !== false;
  $('#myday-status').textContent = d.day?.source === 'said' && d.day.said ? t('Learned from what you told her on {date}.', { date: new Date(d.day.said.at).toLocaleDateString() }) : '';
}

/** Settings → You → About you opened (or reloaded). */
export async function loadMyDay() {
  if (!ctx || !$('#md-preset')) return;
  try {
    fill(await ctx.api('/my-day'));
  } catch (e) {
    $('#myday-status').textContent = e.message;
  }
}

/** The greeting for the person's own day ('morning' when a night worker gets up at 4 pm), or undefined. */
export async function myDayGreeting() {
  if (!ctx) return undefined;
  try {
    return (await ctx.api('/my-day')).greetingKey;
  } catch {
    return undefined;
  }
}
