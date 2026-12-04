// T207 (17): "What happened this day" (#day-recall). One day put back together: conversations (with
// what the memory kept of them), calendar events, finished to-dos, code changes in her workspaces,
// moments and photos, and the journal (the person's own view only; she never reads it). Opened from
// the Calendar's day sheet, #view=day[:YYYY-MM-DD] and Ctrl K. src/day-recall.ts.
import { locale, t } from './naming.js';
import { $, addDays, api, btn, el, say } from './track-kit.js';

let ctx = { openConversation: null, openMoments: null };
let today = '';
let current = '';

const MOODS = () => ({ great: t('Great'), good: t('Good'), okay: t('Okay'), low: t('Low'), rough: t('Rough') });
const time = (iso) => {
  try {
    return new Date(iso).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
  } catch {
    return '';
  }
};

function section(title, items) {
  const box = el('section', 'dr-sec');
  box.append(el('h3', '', title));
  if (!items.length) {
    box.append(el('p', 'muted small', t('Nothing.')));
    return box;
  }
  const ul = el('ul', 'dr-list');
  for (const it of items) ul.append(it);
  box.append(ul);
  return box;
}
function line(main, sub, onOpen) {
  const li = el('li', 'dr-item');
  if (onOpen) {
    const b = btn(main, 'linkish', onOpen);
    li.append(b);
  } else li.append(el('span', 'dr-main', main));
  if (sub) li.append(el('span', 'muted small dr-sub', sub));
  return li;
}

function render(d) {
  const body = $('#dr-body');
  const blocks = [];
  blocks.push(
    section(t('Conversations'), d.conversations.map((c) => line(c.title, [c.summary, c.messages === 1 ? t('1 message') : t('{n} messages', { n: c.messages })].filter(Boolean).join(' · '), ctx.openConversation ? () => {
      $('#day-recall').close();
      ctx.openConversation(c.id);
    } : null))),
  );
  blocks.push(section(t('Calendar'), d.calendar.map((e) => line(e.title, [e.allDay ? t('All day') : time(e.start), e.location].filter(Boolean).join(' · ')))));
  blocks.push(section(t('Done'), d.done.map((x) => line(x.title, [time(x.at), x.project].filter(Boolean).join(' · ')))));
  if (d.commits.length) blocks.push(section(t('Code changes'), d.commits.map((c) => line(c.subject, `${c.workspace} · ${time(c.at)}`))));
  if (d.moments.length) blocks.push(section(t('Moments and photos'), d.moments.map((m) => line(m.caption || (m.kind === 'photo' ? t('A photo') : t('A moment')), time(m.at), ctx.openMoments ? () => {
    $('#day-recall').close();
    ctx.openMoments();
  } : null))));
  if (d.journal?.length) blocks.push(section(t('Journal (only you see this)'), d.journal.map((j) => line(j.text, [time(j.at), j.mood ? MOODS()[j.mood] : ''].filter(Boolean).join(' · ')))));
  if (d.missing?.length) blocks.push(el('p', 'muted small', t('The calendar could not be read just now.')));
  const nothing = !d.conversations.length && !d.calendar.length && !d.done.length && !d.commits.length && !d.moments.length && !d.journal?.length;
  body.replaceChildren(...(nothing ? [el('p', 'muted empty', t('Nothing kept for this day.'))] : blocks));
}

async function load(day) {
  say('#dr-day-status', t('Putting the day together…'));
  try {
    const d = await api(`/day-recall?day=${encodeURIComponent(day)}`);
    today = d.today ?? today;
    current = d.day;
    $('#dr-day').value = d.day;
    $('#dr-day').max = today;
    $('#dr-next').disabled = !today || d.day >= today;
    $('#dr-title').textContent = new Intl.DateTimeFormat(locale(), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d.day}T12:00:00Z`));
    render(d);
    say('#dr-day-status', '');
  } catch (err) {
    say('#dr-day-status', err.message);
  }
}

/** Opens one day (YYYY-MM-DD; today when none). */
export async function openDayRecall(day = '') {
  const d = $('#day-recall');
  if (!d) return;
  await load(day || 'today');
  if (!d.open) d.showModal();
}

export function initDayRecall(o = {}) {
  ctx = { ...ctx, ...o };
  $('#dr-prev')?.addEventListener('click', () => current && void load(addDays(current, -1)));
  $('#dr-next')?.addEventListener('click', () => current && current < today && void load(addDays(current, 1)));
  $('#dr-day')?.addEventListener('change', () => $('#dr-day').value && void load($('#dr-day').value));
}
