// T212 J (W7–W12): small parts the website, signing, courses, trip planning and Home dashboard screens
// share, drawn with the Work desk's classes (web/desk.css). Every server value is set as text.
import { t } from './naming.js';
import { $, api, btn, el } from './track-kit.js';

export { $, api, btn, el };

export function tip(text) {
  const b = el('button', 'tip', '?');
  b.type = 'button';
  b.dataset.tip = text;
  return b;
}
export function inp(type = 'text', value = '', label = '') {
  const i = type === 'textarea' ? el('textarea') : el('input');
  if (type !== 'textarea') i.type = type;
  if (value !== undefined && value !== null) i.value = String(value);
  if (label) i.setAttribute('aria-label', label);
  return i;
}
export function pick(options, value, label) {
  const s = el('select');
  for (const [v, text] of options) {
    const o = el('option', '', text);
    o.value = String(v);
    if (String(v) === String(value ?? '')) o.selected = true;
    s.append(o);
  }
  if (label) s.setAttribute('aria-label', label);
  return s;
}
export function field(label, control, help) {
  const l = el('label', 'desk-field');
  l.append(el('span', 'small desk-label', label), control);
  if (help) l.append(tip(help));
  return l;
}
export function card(title, lead) {
  const c = el('section', 'desk-card');
  c.append(el('h3', '', title));
  if (lead) c.append(el('p', 'muted small', lead));
  return c;
}
export function acts(...buttons) {
  const d = el('div', 'desk-acts');
  d.append(...buttons.filter(Boolean));
  return d;
}
export function status(box) {
  const p = el('p', 'muted small desk-status');
  p.setAttribute('role', 'status');
  box.append(p);
  return p;
}
/** Runs a call; an error shows on the status line. */
export async function run(line, fn) {
  try {
    return await fn();
  } catch (err) {
    if (line) line.textContent = err.message;
    return undefined;
  }
}
/** The approval box: Allow / Deny here (the same card waits in the chat). `after` runs when decided. */
export function approval(host, r, after) {
  const wrap = el('div', 'desk-approval');
  wrap.setAttribute('role', 'status');
  const line = el('p', 'small', t('Waiting for your OK. The same card is in the chat.'));
  const row = acts();
  const decide = async (yes) => {
    try {
      await api(`/approvals/${r.approvalId}`, { method: 'POST', body: { approved: yes } });
      row.replaceChildren();
      line.textContent = yes ? t('Allowed. It is on its way.') : t('Not done.');
      if (after) setTimeout(() => void after(yes), 1200);
    } catch (err) {
      line.textContent = err.message;
    }
  };
  if (r.approvalId) row.append(btn(t('Allow'), 'small', () => void decide(true)), btn(t('Deny'), 'ghost small', () => void decide(false)));
  if (r.conversationId)
    row.append(
      btn(t('Open the chat'), 'ghost small', () => {
        for (const d of document.querySelectorAll('dialog[open]')) d.close();
        location.hash = `c=${r.conversationId}`;
      }),
    );
  wrap.append(line, row);
  host.append(wrap);
  return wrap;
}
