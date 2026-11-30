// G3 (docs/ROADMAP_AFTER_3.42.md, Track G): the job's task list and Plan first in a coding chat.
//
// - The list (work_plan's `plan` card, src/work-plan.ts) is one quiet checklist inside the run (the
//   step line under her reply, web/run-timeline.js): done, doing, open; "2 of 5 done" on its head so a
//   folded run still says where she is. Each call carries the whole list, so the newest one wins.
// - `/plan <what to do>` (or + → Plan first…) sends the message as Plan first: she reads and searches
//   only and writes the plan. Under that reply, one Go runs it with the usual approvals.
// - T137: the job's acceptance criteria (card.criteria) follow as a second small checklist, "Done when".
import { t } from './naming.js';

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

const STATE_WORDS = () => ({ done: t('Done'), doing: t('Doing now'), todo: t('Not started') });

/** The checklist for a list of { text, state } (exported for tests and the demo). */
export function planList(items, label) {
  const ol = el('ol', 'wp-list');
  ol.setAttribute('aria-label', label ?? t('Task list'));
  const words = STATE_WORDS();
  for (const it of items ?? []) {
    const state = it.state === 'done' || it.state === 'doing' ? it.state : 'todo';
    const li = el('li', `wp-item wp-${state}`);
    const mark = el('span', 'wp-mark');
    mark.setAttribute('aria-hidden', 'true');
    li.append(mark, el('span', 'wp-text', String(it.text ?? '')));
    // The state in words for screen readers (the mark is only a shape).
    const sr = el('span', 'sr-only', ` (${words[state]})`);
    li.append(sr);
    ol.append(li);
  }
  return ol;
}

/** "2 of 5 done". */
export function planCount(items) {
  const n = (items ?? []).length;
  const done = (items ?? []).filter((i) => i.state === 'done').length;
  return t('{done} of {n} done', { done, n });
}

/** Puts (or replaces) the task list inside a run's step line; the newest call's list wins. */
export function runPlan(box, card) {
  if (!box || card?.kind !== 'plan') return;
  const items = Array.isArray(card.items) ? card.items : [];
  let wrap = box.querySelector(':scope > .wp-run');
  if (!items.length) {
    wrap?.remove();
    box.querySelector('.wp-count')?.remove();
    return;
  }
  if (!wrap) {
    wrap = el('div', 'wp-run');
    const sum = box.querySelector(':scope > .steps-sum');
    if (sum) sum.after(wrap);
    else box.prepend(wrap);
  }
  const criteria = Array.isArray(card.criteria) ? card.criteria : [];
  if (criteria.length) {
    const critHead = el('div', 'wp-crit-head muted small', t('Done when'));
    const list = planList(criteria, t('Done when'));
    list.classList.add('wp-crit');
    wrap.replaceChildren(planList(items), critHead, list);
  } else wrap.replaceChildren(planList(items));
  // The head says how far it is, also while the run is folded.
  const head = box.querySelector('.v4-run-head') ?? box.querySelector('.steps-sum');
  if (head) {
    let c = head.querySelector('.wp-count');
    if (!c) {
      c = el('span', 'wp-count muted small num');
      const count = head.querySelector('.v4-run-count');
      if (count) count.after(c);
      else head.append(c);
    }
    c.textContent = planCount(items);
  }
}

/** `/plan <what to do>` → { task } ('' when nothing follows); anything else → null. */
export function planCommand(text) {
  const m = /^\/plan(?:\s+([\s\S]*))?$/i.exec(String(text ?? '').trim());
  return m ? { task: (m[1] ?? '').trim() } : null;
}

/** The / menu's line for /plan (coding chats only; the server's menu has the rest). */
export const planSlash = () => ({ name: 'plan', line: t('Plan first: she reads and plans, then waits for your Go'), args: true, own: true });

/** Under her Plan first reply: one Go (her usual approvals still ask). */
export function planGoRow({ onGo }) {
  const row = el('div', 'wp-go row');
  const b = el('button', 'small wp-go-btn', t('Go'));
  b.type = 'button';
  b.addEventListener('click', () => {
    b.disabled = true;
    onGo(b);
  });
  row.append(b, el('span', 'muted small', t('She works through the plan. Changes still ask as usual.')));
  return row;
}
