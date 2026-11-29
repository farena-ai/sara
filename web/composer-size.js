// T77 (owner, 2026-11-29): "her 'Message Sara' sometimes pushes the cursor over past it and it gets
// weird." Found: the message box only measured its height when a key was typed. When its WIDTH
// changed and nothing was typed, the old height stayed, and the box hides what doesn't fit
// (overflow-y: hidden until 200 px), so the line with the cursor slid out of sight:
//   - on a phone, while she works, Stop and the split Send squeeze the box from about 224 to 127 px
//     (three lines of text in a box sized for two), and widen it again when she is done;
//   - turning the phone, a narrower window, the side panel or the preview opening;
//   - text put in by code without an input event (Plan my day, a goal card clearing the box).
// Now the box measures again whenever its width changes (ResizeObserver) and whenever its value is set
// from code, so the cursor's line is always in the box.

export const MAX_H = 200;

/** Fits the box's height to its text (up to `max`; a scroll bar only past that). */
export function fitHeight(el, max = MAX_H) {
  if (!el) return;
  el.style.height = 'auto';
  const h = el.scrollHeight;
  el.style.height = `${Math.min(h, max)}px`;
  el.classList.toggle('scrolls', h > max);
}

/** The native `value` accessor of the box's class (textarea or input), found up the prototype chain. */
function nativeValue(el) {
  for (let p = Object.getPrototypeOf(el); p; p = Object.getPrototypeOf(p)) {
    const d = Object.getOwnPropertyDescriptor(p, 'value');
    if (d?.get && d?.set) return d;
  }
  return undefined;
}

/**
 * Keeps the box fitted: on typing, on any change of its width, and when code sets its value.
 * Returns the fit function (call it after anything else that changes the box). `o.RO` / `o.later`: tests.
 */
export function keepFitted(el, o = {}) {
  if (!el) return () => {};
  const max = o.max ?? MAX_H;
  const fit = () => fitHeight(el, max);
  el.addEventListener('input', fit);
  // Width only: fitting changes the height, which must not start another round.
  const RO = o.RO ?? globalThis.ResizeObserver;
  if (RO) {
    let width = -1;
    new RO(() => {
      const w = el.clientWidth;
      if (w === width) return;
      width = w;
      fit();
    }).observe(el);
  }
  // A value set by code (no input event) is fitted once the current task is done (several sets, one fit).
  const d = nativeValue(el);
  if (d) {
    const later = o.later ?? ((f) => queueMicrotask(f));
    let queued = false;
    Object.defineProperty(el, 'value', {
      configurable: true,
      enumerable: true,
      get() {
        return d.get.call(this);
      },
      set(v) {
        d.set.call(this, v);
        if (queued) return;
        queued = true;
        later(() => {
          queued = false;
          fit();
        });
      },
    });
  }
  return fit;
}
