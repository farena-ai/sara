// T208 group B: small helpers shared by the direction and planning panels on the project home
// (web/project-plan.js, web/project-direction.js, web/stack-advisor.js). Text only, no inline styles.
import { serverText, t } from './naming.js';

export async function planApi(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? 'GET',
    headers: opts.body !== undefined ? { 'content-type': 'application/json' } : {},
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(serverText(data, `HTTP ${res.status}`)), { status: res.status });
  return data;
}

export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
export function btn(label, cls, fn) {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', fn);
  return b;
}
export function tip(text) {
  const b = el('button', 'tip', '?');
  b.type = 'button';
  b.dataset.tip = text;
  b.setAttribute('aria-label', text);
  return b;
}
/** The owner's own words (or hers): never translated. */
export const own = (n) => {
  n.dataset.raw = '';
  return n;
};
export const muted = (text) => el('p', 'muted small', text);

/** A card on the project home: a heading with its tip, and a body. */
export function card(title, tipText, cls = '') {
  const box = el('section', `phm-card pl-card ${cls}`.trim());
  const h = el('h3', '', title);
  h.append(' ', tip(tipText));
  const body = el('div', 'pl-body');
  box.append(h, body);
  return { box, body, head: h };
}

/** A pick-list of [value, label] pairs. */
export function select(pairs, value, label) {
  const s = el('select');
  s.setAttribute('aria-label', label);
  for (const [v, l] of pairs) s.append(Object.assign(el('option', '', l), { value: v, selected: v === value }));
  return s;
}

export function input(label, placeholder = '', max = 300) {
  const i = el('input');
  i.setAttribute('aria-label', label);
  i.placeholder = placeholder;
  i.maxLength = max;
  return i;
}

/** Runs an action, saying what went wrong in `say` (a status line) instead of throwing. */
export async function act(say, fn) {
  say.textContent = t('Working…');
  try {
    const out = await fn();
    say.textContent = '';
    return out;
  } catch (err) {
    say.textContent = err.message;
    return undefined;
  }
}

export const sizeWords = () => ({ S: t('small'), M: t('medium'), L: t('large') });
