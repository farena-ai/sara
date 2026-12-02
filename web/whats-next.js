// T207 (19): one "what's next" button. In the header (#next-btn, a small card under it), on Today
// (#td-whatsnext) and on the phone's Now card (#td-now-next): the single most useful next thing, why
// in one line, and one tap to start it. Start on a to-do moves its card to Doing and opens the Board;
// an approval opens its chat; an event the Calendar; a goal step Goals. src/whats-next.ts.
import { t } from './naming.js';
import { $, api, btn, el } from './track-kit.js';

let ctx = { openConversation: null, openView: null, closeToday: null };
let last = null;

const START_WORDS = () => ({ approval: t('Open it'), event: t('Open the calendar'), goal: t('Open the goal'), focus: t('Open'), doing: t('Open the board') });

async function start(item) {
  hidePop();
  const s = item.start ?? {};
  try {
    if (s.action === 'doing' && s.taskId) {
      await api('/next/start', { method: 'POST', body: { taskId: s.taskId } });
      ctx.closeToday?.();
      ctx.openView?.('board');
      return;
    }
    if (s.action === 'chat' && s.conversationId) {
      ctx.closeToday?.();
      return void ctx.openConversation?.(s.conversationId);
    }
    if (s.view) ctx.openView?.(s.view);
    if (s.view !== 'today') ctx.closeToday?.();
  } catch (err) {
    for (const box of [$('#next-pop'), $('#td-whatsnext')]) box?.querySelector('.wn-why')?.replaceChildren(err.message);
  }
}

/** One item: what, why, and its one button. */
function itemNode(item, o = {}) {
  const box = el('div', `wn-item wn-${item.kind}`);
  box.append(el('p', 'wn-label muted small', o.label ?? t('What’s next')), el('p', 'wn-title', item.title), el('p', 'wn-why small', t(item.why.key, item.why.params ?? {})));
  const word = item.start?.action === 'doing' ? t('Start it') : (START_WORDS()[item.kind] ?? t('Open'));
  const b = btn(word, o.small ? 'small' : '', () => void start(item));
  box.append(b);
  return box;
}
function afterNode(list) {
  if (!list.length) return null;
  const ul = el('ul', 'wn-after');
  for (const x of list) {
    const li = el('li', 'small');
    li.append(btn(x.title, 'linkish', () => void start(x)), el('span', 'muted', ` · ${t(x.why.key, x.why.params ?? {})}`));
    ul.append(li);
  }
  const box = el('details', 'wn-more');
  box.append(el('summary', 'small', t('After that')), ul);
  return box;
}
function emptyNode(a) {
  const box = el('div', 'wn-item wn-empty');
  box.append(el('p', 'wn-label muted small', t('What’s next')), el('p', 'wn-title', t(a?.empty ?? 'Nothing needs you right now. Enjoy the space.')));
  return box;
}

async function fetchNext() {
  try {
    last = await api('/next');
  } catch {
    last = null;
  }
  return last;
}

function hidePop() {
  const pop = $('#next-pop');
  if (!pop || pop.hidden) return;
  pop.hidden = true;
  $('#next-btn')?.setAttribute('aria-expanded', 'false');
}
async function togglePop() {
  const pop = $('#next-pop');
  if (!pop) return;
  if (!pop.hidden) return hidePop();
  pop.replaceChildren(el('p', 'muted small', t('Looking…')));
  pop.hidden = false;
  $('#next-btn')?.setAttribute('aria-expanded', 'true');
  const a = await fetchNext();
  if (pop.hidden) return;
  pop.replaceChildren(...[a?.next ? itemNode(a.next) : emptyNode(a), a?.next ? afterNode(a.after) : null].filter(Boolean));
  pop.querySelector('button')?.focus();
}

/** Today and the phone's Now card (called when Today loads). */
export async function paintWhatsNext() {
  const a = await fetchNext();
  const card = $('#td-whatsnext');
  if (card) {
    card.hidden = !a;
    if (a) card.replaceChildren(...[a.next ? itemNode(a.next) : emptyNode(a), a.next ? afterNode(a.after) : null].filter(Boolean));
  }
  const now = $('#td-now-next');
  if (now) {
    now.hidden = !a?.next;
    if (a?.next) now.replaceChildren(itemNode(a.next, { small: true }));
  }
  return a;
}

export function initWhatsNext(o = {}) {
  ctx = { ...ctx, ...o };
  $('#next-btn')?.addEventListener('click', () => void togglePop());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hidePop();
  });
  document.addEventListener('click', (e) => {
    const pop = $('#next-pop');
    if (pop && !pop.hidden && !pop.contains(e.target) && !$('#next-btn')?.contains(e.target)) hidePop();
  });
}
