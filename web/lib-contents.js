// T175 / T198: one row of a document's contents in the Library (a chapter or section, its page or
// section button and its summary). The button's name says where it goes and what is there ("Chapter 2:
// Spring, section 3"), so a list of "section 1, section 2…" makes sense read out on its own; a title in
// Arabic or Hebrew reads right to left.
import { t } from './naming.js';

let rows = 0;

/**
 * `sec` is a contents entry ({ title, level, page?, pageEnd?, pos?, summary? }), `n` its number (1…).
 * `go(sec, n)` opens it; a row without a page or a place in the text has no button.
 */
export function contentsItem(sec, n, go, doc = document) {
  const el = (tag, cls, text) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const id = `lib-sec-${++rows}`;
  const li = el('li', `lib-sec lib-sec-${Math.min(4, sec.level)}`);
  const head = el('div', 'lib-sec-head');
  const title = el('span', 'lib-sec-title', sec.title);
  title.id = `${id}-t`;
  title.setAttribute('dir', 'auto');
  head.append(title);
  const where = sec.page ? (sec.pageEnd > sec.page ? t('pages {a}–{b}', { a: sec.page, b: sec.pageEnd }) : t('page {n}', { n: sec.page })) : sec.pos !== null && sec.pos !== undefined ? t('section {n}', { n }) : '';
  if (where) {
    const b = el('button', 'ghost small lib-sec-page', where);
    b.type = 'button';
    b.id = `${id}-b`;
    b.setAttribute('aria-labelledby', `${title.id} ${b.id}`);
    b.addEventListener('click', () => go(sec, n));
    head.append(b);
  }
  li.append(head);
  if (sec.summary) {
    const s = el('p', 'muted small lib-sec-summary', sec.summary);
    s.setAttribute('dir', 'auto');
    li.append(s);
  }
  return li;
}
