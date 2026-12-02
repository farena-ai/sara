// T207 (D, keeping track): the small DOM and fetch helpers the habits, Read later, any day, what's
// next and next week's top three modules share. Every server value is set as text (nothing becomes markup).
import { serverText, t } from './naming.js';

export const $ = (s) => document.querySelector(s);
export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = text;
  return e;
}
export function btn(label, cls, onClick, title) {
  const b = el('button', cls, label);
  b.type = 'button';
  if (title) {
    b.title = title;
    b.setAttribute('aria-label', title);
  }
  if (onClick) b.addEventListener('click', onClick);
  return b;
}
export async function api(path, opts = {}) {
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
export function say(sel, msg) {
  const s = $(sel);
  if (s) s.textContent = msg ?? '';
}
/** A local day (YYYY-MM-DD) as the person's words ("Tuesday, December 1"). */
export function dayWords(day, locale, o = { weekday: 'long', month: 'long', day: 'numeric' }) {
  try {
    return new Intl.DateTimeFormat(locale, { ...o, timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
  } catch {
    return day;
  }
}
export const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
