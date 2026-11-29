// T94: the panel beside the chat (the document viewer, Read together) and the chat column's width.
// When the chat itself is wide enough, the panel sits on its side and the chat gives it room (a
// padding on #chat, so the message column, the composer and every strip centre in what is left);
// a divider between them can be dragged or moved with the arrow keys, and its width is kept on this
// device. Narrower than the chat's minimum plus the panel's minimum, the panel is the sheet at the
// top of the chat (as on a phone). The decision is made here from #chat's own width, so her panel
// and the sidebar count.
/** Pixels: the narrowest chat beside a panel, the narrowest panel, the gap between, the edge. */
export const SIDE = Object.freeze({ chatMin: 460, sideMin: 340, gap: 16, edge: 8, step: 24, bigStep: 96 });
const KEY = 'sara.sideWidth';

/** Wide enough for the panel beside the chat (else the sheet at the top). */
export function canSit(chatWidth) {
  return Number(chatWidth) >= SIDE.chatMin + SIDE.sideMin + SIDE.gap + SIDE.edge;
}

/** The widest the panel may be while the chat keeps its minimum. */
export function sideMax(chatWidth) {
  return Math.max(SIDE.sideMin, Math.floor(Number(chatWidth) - SIDE.chatMin - SIDE.gap - SIDE.edge));
}

/** The width it opens at with nothing kept: a document gets more room than Read together. */
export function defaultSide(chatWidth, kind = 'doc') {
  const w = Number(chatWidth);
  return kind === 'doc' ? Math.min(560, Math.round(w * 0.45)) : Math.min(440, Math.round(w * 0.42));
}

/** A wanted width held between the panel's minimum and what leaves the chat its minimum. */
export function clampSide(want, chatWidth) {
  const n = Number(want);
  const w = Number.isFinite(n) ? Math.round(n) : SIDE.sideMin;
  return Math.min(sideMax(chatWidth), Math.max(SIDE.sideMin, w));
}

/**
 * The layout for a chat this wide: { beside, width }. `kept` is the width kept on this device
 * (null: none yet), `kind` the panel that leads ('doc' when the viewer is open).
 */
export function sideLayout(chatWidth, kept, kind = 'doc') {
  if (!canSit(chatWidth)) return { beside: false, width: 0 };
  const want = kept == null ? defaultSide(chatWidth, kind) : kept;
  return { beside: true, width: clampSide(want, chatWidth) };
}

/**
 * The divider's keys: the arrow towards the panel makes it wider, the other narrower (Shift: a
 * bigger step); Home is the narrowest, End the widest. null: not a divider key. `rtl`: the panel
 * is on the left.
 */
export function keyWidth(key, width, chatWidth, { shift = false, rtl = false } = {}) {
  const step = shift ? SIDE.bigStep : SIDE.step;
  const wider = rtl ? 'ArrowRight' : 'ArrowLeft';
  const narrower = rtl ? 'ArrowLeft' : 'ArrowRight';
  if (key === wider) return clampSide(width + step, chatWidth);
  if (key === narrower) return clampSide(width - step, chatWidth);
  if (key === 'Home') return SIDE.sideMin;
  if (key === 'End') return sideMax(chatWidth);
  return null;
}

/** The width while dragging: the divider follows the pointer (to the left makes the panel wider). */
export function dragWidth(startWidth, startX, x, chatWidth, rtl = false) {
  const moved = rtl ? x - startX : startX - x;
  return clampSide(startWidth + moved, chatWidth);
}

/** The width kept on this device, or null. */
export function keptWidth(store = globalThis.localStorage) {
  try {
    const n = Number(store?.getItem(KEY));
    return Number.isFinite(n) && n >= SIDE.sideMin ? Math.round(n) : null;
  } catch {
    return null;
  }
}

export function keepWidth(width, store = globalThis.localStorage) {
  try {
    if (width == null) store?.removeItem(KEY);
    else store?.setItem(KEY, String(Math.round(width)));
  } catch {
    // Private window or storage off: the width lasts until the page closes.
  }
}

let chat = null;
let width = 0;
let session = null; // a width dragged this visit when storage is off

const isRtl = () => getComputedStyle(chat).direction === 'rtl';
const panelOpen = () => chat.classList.contains('dv-open') || chat.classList.contains('rt-open');
const openState = () => `${chat.classList.contains('dv-open')}|${chat.classList.contains('rt-open')}`;

/** Places the panel for #chat's width now (beside or the sheet) and draws the divider's values. */
export function layoutSide() {
  if (!chat) return;
  const w = chat.getBoundingClientRect().width;
  const kind = chat.classList.contains('dv-open') ? 'doc' : 'read';
  const want = chat.classList.contains('side-dragging') ? width : (keptWidth() ?? session);
  const { beside, width: next } = panelOpen() ? sideLayout(w, want, kind) : { beside: false, width: 0 };
  chat.classList.toggle('side-beside', beside);
  if (beside) {
    width = next;
    chat.style.setProperty('--side-w', `${next}px`);
  } else chat.style.removeProperty('--side-w');
  for (const d of document.querySelectorAll('.side-divider')) {
    d.setAttribute('aria-valuemin', String(SIDE.sideMin));
    d.setAttribute('aria-valuemax', String(sideMax(w)));
    d.setAttribute('aria-valuenow', String(beside ? next : 0));
  }
}

function setWidth(next, keep) {
  width = next;
  chat.style.setProperty('--side-w', `${next}px`);
  for (const d of document.querySelectorAll('.side-divider')) d.setAttribute('aria-valuenow', String(next));
  if (keep) {
    session = next;
    keepWidth(next);
  }
}

function wire(divider) {
  divider.addEventListener('keydown', (e) => {
    if (!chat.classList.contains('side-beside')) return;
    const next = keyWidth(e.key, width, chat.getBoundingClientRect().width, { shift: e.shiftKey, rtl: isRtl() });
    if (next == null) return;
    e.preventDefault();
    setWidth(next, true);
  });
  divider.addEventListener('pointerdown', (e) => {
    if (!chat.classList.contains('side-beside') || e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const start = width;
    const rtl = isRtl();
    divider.setPointerCapture?.(e.pointerId);
    chat.classList.add('side-dragging');
    const move = (m) => setWidth(dragWidth(start, startX, m.clientX, chat.getBoundingClientRect().width, rtl), false);
    const end = () => {
      divider.removeEventListener('pointermove', move);
      divider.removeEventListener('pointerup', end);
      divider.removeEventListener('pointercancel', end);
      chat.classList.remove('side-dragging');
      setWidth(width, true);
    };
    divider.addEventListener('pointermove', move);
    divider.addEventListener('pointerup', end);
    divider.addEventListener('pointercancel', end);
  });
  // A double click goes back to the width it opens at.
  divider.addEventListener('dblclick', () => {
    session = null;
    keepWidth(null);
    layoutSide();
  });
}

/** Watches #chat's width and its open panels; wires every .side-divider. */
export function initChatSide() {
  chat = document.querySelector('#chat');
  if (!chat) return;
  for (const d of document.querySelectorAll('.side-divider')) wire(d);
  // Only #chat's own width counts: the padding it gives the panel changes its content box, not this.
  let seen = -1;
  const resized = () => {
    const w = Math.round(chat.getBoundingClientRect().width);
    if (w === seen) return;
    seen = w;
    layoutSide();
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(resized).observe(chat, { box: 'border-box' });
  else addEventListener('resize', layoutSide);
  if (typeof MutationObserver === 'function') {
    let state = openState();
    new MutationObserver(() => {
      if (openState() === state) return;
      state = openState();
      layoutSide();
    }).observe(chat, { attributes: true, attributeFilter: ['class'] });
  }
  layoutSide();
}
