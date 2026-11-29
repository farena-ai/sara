// T77 (owner, 2026-11-29): Suggest my next message, like Codex and Claude Code. After she answers in a
// project, coding or task chat, the server may guess the person's likely next message
// (POST /api/conversations/:id/next-ask, src/next-ask.ts: only when the model is confident, else
// nothing). Here:
//   - computers (a real Tab key): the guess shows greyed in the empty message box, where the
//     placeholder is. Tab puts it in the box (the cursor at its end); Enter then sends it, as always.
//     Typing anything else hides it; Esc dismisses it.
//   - phones and tablets (no Tab key): a chip above the box; a tap puts it in the box. Never sent by the tap.
// The guess is never sent by itself: only the person's own Enter (or Send) sends what is in the box.
// It goes away when the chat changes, when a message is sent and when she starts working again.
import { t } from './naming.js';

/** A device whose keyboard has no Tab key in reach (touch first). */
export const touchFirst = (mm = globalThis.matchMedia) => Boolean(mm?.('(pointer: coarse)').matches) && !mm?.('(any-pointer: fine)').matches;

const states = new WeakMap();

/** The box's own placeholder ("Message Sara…"), also while a guess stands in its place. */
export function basePlaceholder(input) {
  const s = states.get(input);
  return s && s.placeholder !== null ? s.placeholder : input.placeholder;
}
/** Sets the box's own placeholder without wiping a guess that is showing (it comes back after). */
export function setBasePlaceholder(input, v) {
  const s = states.get(input);
  if (s && s.placeholder !== null) s.placeholder = v;
  else input.placeholder = v;
}

/**
 * o: { input, chip (host element above the box), ask(convId) → Promise<{ text }>, current() → conv id,
 *      busy() → she is working, touch() → touch-first device, doc (tests) }
 */
export function initNextAsk(o) {
  const { input, chip } = o;
  const doc = o.doc ?? globalThis.document;
  const s = { text: null, convId: null, round: 0, placeholder: null, accepting: false };
  states.set(input, s);

  const hideChip = () => {
    if (!chip) return;
    chip.hidden = true;
    chip.replaceChildren();
  };
  const restore = () => {
    if (s.placeholder !== null) {
      input.placeholder = s.placeholder;
      s.placeholder = null;
    }
    input.classList?.remove('next-ask-on');
    input.removeAttribute?.('data-raw');
    input.removeAttribute?.('aria-description');
  };
  /** Hides the guess (nothing else changes). */
  function clear() {
    s.round++;
    s.text = null;
    s.convId = null;
    restore();
    hideChip();
  }

  function show(text) {
    s.text = text;
    if (o.touch?.()) {
      if (!chip) return;
      const use = doc.createElement('button');
      use.type = 'button';
      use.className = 'next-ask-use';
      use.title = t('Put it in the message box');
      const words = doc.createElement('span');
      words.className = 'next-ask-text';
      words.dataset.raw = '';
      words.textContent = text;
      use.append(words);
      use.addEventListener('click', accept);
      const close = doc.createElement('button');
      close.type = 'button';
      close.className = 'ghost icon next-ask-close';
      close.setAttribute('aria-label', t('Dismiss the suggestion'));
      close.textContent = '×';
      close.addEventListener('click', () => {
        clear();
      });
      const label = doc.createElement('span');
      label.className = 'next-ask-label muted small';
      label.textContent = t('Suggested');
      chip.replaceChildren(label, use, close);
      chip.hidden = false;
      return;
    }
    // Greyed in the empty box, where the placeholder is (the browser lines it up with the cursor).
    // data-raw: the guess is the person's words to be, never renamed or translated (web/naming.js).
    s.placeholder = input.placeholder;
    input.setAttribute('data-raw', '');
    input.placeholder = `${text}   ⇥ Tab`;
    input.classList?.add('next-ask-on');
    input.setAttribute('aria-description', t('Suggested next message: {text}. Press Tab to put it in the box, Esc to dismiss it.', { text }));
  }

  /** Puts the guess in the box (never sends it). */
  function accept() {
    const text = s.text;
    if (!text) return false;
    clear();
    s.accepting = true;
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    s.accepting = false;
    input.focus?.();
    input.setSelectionRange?.(text.length, text.length);
    return true;
  }

  /** After her reply: asks for a guess and shows it if the box is still empty and nothing moved on. */
  async function offer(convId) {
    clear();
    if (!convId || input.value.trim()) return;
    const round = s.round;
    let r;
    try {
      r = await o.ask(convId);
    } catch {
      return;
    }
    const text = typeof r?.text === 'string' ? r.text.trim() : '';
    if (!text || round !== s.round || o.current() !== convId || o.busy?.() || input.value.trim()) return;
    s.convId = convId;
    show(text);
  }

  input.addEventListener('keydown', (e) => {
    if (!s.text || e.isComposing) return;
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !input.value) {
      e.preventDefault();
      accept();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation?.();
      clear();
    }
  });
  // Typing anything else (or pasting, or dictating) hides it.
  input.addEventListener('input', () => {
    if (s.text && !s.accepting) clear();
  });

  return { offer, clear, accept, state: s };
}
