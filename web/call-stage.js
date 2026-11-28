// 3.52 "Alive look" (P4): the video call's picture. A thin adapter between the call screen
// (web/video-call.js) and the face broker (web/her-face.js, `faceBroker.callStage(el)`), which owns
// her loops (fetching, preloading, the two stacked <video> crossfade, the decode budget). Without the
// broker, or without loops for this look, every state shows today's A1 presence (the rig), so the
// call is exactly the 3.51 one.
//
// The broker contract assumed here (feature-detected, every part optional except callStage/play):
//   const c = faceBroker.callStage(el, { role: 'call', preload: ['idle', 'listen', 'greet'], solo, crossfadeMs: 250 })
//   c.loops            ids this look has (['idle', 'listen', 'greet', 'laugh', 'idle-happy', ...]), or
//   c.has(id)          per id; neither: the four base loops are assumed and the broker falls back itself
//   c.ready            a promise (resolves when the manifest is known; loops/has are read again then)
//   c.play(state, o)   state idle | listen | greet | laugh | speak; o = { rate, mood, clip, poster }.
//                      'speak' fades the loop out (≤ 250 ms) and shows the rig underneath. For greet and
//                      laugh it may return a promise that settles when the one-shot ended.
//   c.pause() / c.resume() / c.destroy()
//   faceBroker.pauseOthers?.(el) → release fn: on phones only the call stage decodes video.
// `el` is an empty layer over the rig (inside the presence root); its videos use object-fit: cover
// and object-position: var(--vc-face-x) var(--vc-face-y) (web/v4.css) so a loop and the rig match.
import { applyPhase, CallStageMachine, CROSSFADE_MS, facePosition, laughIn, ONE_SHOT_MS, PRELOAD, sameShot } from './call-stage-logic.js';

/** The face broker, if this build has one (P3). */
export function pickBroker(g = globalThis) {
  const b = g.faceBroker;
  return typeof b?.callStage === 'function' ? b : null;
}

/** The clips a broker controller says it has. */
export function loopsOf(c) {
  if (!c) return [];
  if (Array.isArray(c.loops) || c.loops instanceof Set) return [...c.loops];
  const ids = ['idle', 'listen', 'greet', 'laugh', 'idle-happy', 'idle-caring', 'idle-sleepy', 'idle-hurt', 'idle-playful'];
  if (typeof c.has === 'function') return ids.filter((id) => c.has(id));
  return ['idle', 'listen', 'greet', 'laugh'];
}

/** A shot → the broker's play(state, options). */
export function brokerCall(shot) {
  if (shot.clip === 'rig') return ['speak', {}];
  if (shot.clip === 'poster') return ['speak', { poster: true }];
  if (shot.clip.startsWith('idle-')) return ['idle', { mood: shot.clip.slice(5), clip: shot.clip, rate: shot.rate }];
  return [shot.clip, { rate: shot.rate, clip: shot.clip }];
}

/** The AI companion label stays on the call screen, whatever happens to the page (it is put back). */
export function ensureAiLabel(root, doc = globalThis.document, text = 'AI companion', title = '') {
  if (!root || !doc) return null;
  let el = root.querySelector('.vc-ai');
  if (!el) {
    el = doc.createElement('span');
    el.className = 'vc-ai';
    el.textContent = text;
    if (title) el.title = title;
    const top = root.querySelector('.vc-top');
    if (top) top.prepend(el);
    else root.prepend(el);
  }
  el.hidden = false;
  el.removeAttribute?.('aria-hidden');
  if (!el.textContent?.trim()) el.textContent = text;
  return el;
}

export class CallStage {
  /**
   * @param {{ host: HTMLElement, root: HTMLElement, allowed?: () => boolean, reduced?: () => boolean,
   *   phone?: () => boolean, regions?: () => object|null, broker?: object|null, doc?: Document,
   *   timer?: (fn: () => void, ms: number) => unknown, clear?: (id: unknown) => void, now?: () => number }} o
   */
  constructor(o) {
    this.o = o;
    this.broker = o.broker === undefined ? pickBroker() : o.broker;
    this.doc = o.doc ?? globalThis.document;
    this.timer = o.timer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clear = o.clear ?? ((id) => clearTimeout(id));
    this.now = o.now ?? (() => Date.now());
    this.m = new CallStageMachine();
    this.ctrl = null;
    this.el = null;
    this.cur = null;
    this.log = []; // [{ at, state, o }] what went to the player (tests, the browser check)
  }

  /** True when loops show on this call (layout: the blurred fill, the face-centred crop on phones). */
  get alive() {
    return Boolean(this.ctrl) && this.m.alive;
  }

  /** The call screen opened (ringing / connecting). `again`: back from "Voice only" in the same call. */
  open({ again = false } = {}) {
    const reduced = Boolean(this.o.reduced?.());
    const allowed = this.o.allowed?.() ?? true;
    if (this.broker && allowed && !reduced) {
      if (!this.el) {
        this.el = this.doc.createElement('div');
        this.el.className = 'vc-alive';
        this.el.setAttribute('aria-hidden', 'true');
      }
      this.o.host.append(this.el);
      if (!this.ctrl) {
        try {
          this.ctrl = this.broker.callStage(this.el, { role: 'call', preload: PRELOAD, solo: Boolean(this.o.phone?.()), crossfadeMs: CROSSFADE_MS }) ?? null;
        } catch {
          this.ctrl = null;
        }
        Promise.resolve(this.ctrl?.ready)
          .then(() => this.#apply(this.m.setLoops(loopsOf(this.ctrl))))
          .catch(() => {});
      } else this.ctrl.resume?.();
      if (this.o.phone?.()) this.#soloOn();
    }
    this.m.setReduced(reduced);
    this.m.setLoops(this.ctrl ? loopsOf(this.ctrl) : []);
    if (!again) this.m.ring();
    this.place();
    this.cur = null;
    this.#apply(this.m.shot());
  }

  /** A call event (see applyPhase). */
  phase(p, src) {
    this.#apply(applyPhase(this.m, p, src));
  }

  /** Her words (a piece, with the live voice's tags still in): a laugh plays the laugh one-shot. */
  words(text) {
    return laughIn(text) ? this.laugh() : false;
  }

  /** A laugh she just did: the laugh one-shot (at most every LAUGH_GAP_MS), then the rig or idle. */
  laugh() {
    const s = this.m.laugh(this.now());
    if (s) this.#apply(s);
    return Boolean(s);
  }

  mood(m) {
    this.#apply(this.m.setMood(m));
  }

  /** Reduced motion turned on or off during the call. */
  reduce(on) {
    this.#apply(this.m.setReduced(on));
  }

  /** The loop's crop follows her face like the rig's (phones: the box is taller than the square). */
  place() {
    if (!this.el) return;
    const w = this.o.host.offsetWidth || 1;
    const h = this.o.host.offsetHeight || 1;
    const p = facePosition(this.o.regions?.() ?? null, w / h);
    this.el.style.setProperty('--vc-face-x', `${p.x}%`);
    this.el.style.setProperty('--vc-face-y', `${p.y}%`);
  }

  /** The call screen closed. `keep`: voice only, the call goes on (the loops pause, kept for later). */
  close({ keep = false } = {}) {
    this.clear(this.endTimer);
    this.endTimer = null;
    this.#soloOff();
    this.#fill(false);
    this.o.root.classList.remove('alive-on', 'vc-thinking');
    delete this.o.root.dataset.alive;
    if (keep) {
      this.ctrl?.pause?.();
      this.el?.remove();
      return;
    }
    try {
      this.ctrl?.destroy?.();
    } catch {
      /* the broker is gone already */
    }
    this.ctrl = null;
    this.el?.remove();
    this.el = null;
    this.m = new CallStageMachine();
    this.cur = null;
  }

  #apply(shot) {
    if (!shot || sameShot(shot, this.cur)) return;
    this.cur = shot;
    const root = this.o.root;
    const alive = this.alive;
    root.classList.toggle('alive-on', alive);
    root.classList.toggle('vc-thinking', alive && shot.ring);
    if (alive) root.dataset.alive = shot.clip;
    else delete root.dataset.alive;
    this.#fill(alive);
    if (!this.ctrl) return; // today's call: the rig for every state
    const [state, opts] = brokerCall(shot);
    this.log.push({ at: this.now(), state, o: opts });
    let r;
    try {
      r = this.ctrl.play(state, opts);
    } catch {
      r = null;
    }
    this.clear(this.endTimer);
    this.endTimer = null;
    if (!shot.once) return;
    const token = shot.token;
    const done = () => this.#apply(this.m.ended(token));
    if (r && typeof r.then === 'function') r.then(done, done);
    else this.endTimer = this.timer(done, ONE_SHOT_MS);
  }

  // The blurred fill behind the square: the same picture, drawn small from the playing loop (no second decoder).
  #fill(on) {
    const root = this.o.root;
    if (!on || !this.doc?.createElement || typeof globalThis.requestAnimationFrame !== 'function') {
      if (this.fillTimer) clearInterval(this.fillTimer);
      this.fillTimer = null;
      root.querySelector?.('.vc-fill')?.setAttribute('hidden', '');
      return;
    }
    let c = root.querySelector('.vc-fill');
    if (!c) {
      c = this.doc.createElement('canvas');
      c.className = 'vc-fill';
      c.width = 48;
      c.height = 48;
      c.setAttribute('aria-hidden', 'true');
      root.querySelector('.vc-backdrop')?.after(c);
    }
    c.removeAttribute('hidden');
    if (this.fillTimer) return;
    const g = c.getContext('2d');
    this.fillTimer = setInterval(() => {
      const v = [...(this.el?.querySelectorAll('video') ?? [])].find((x) => !x.paused && x.readyState >= 2);
      if (!v || !g) return; // while the rig shows, the last loop frame stays (her look, nearly the portrait)
      try {
        g.drawImage(v, 0, 0, c.width, c.height);
      } catch {
        /* not drawable yet */
      }
    }, 200);
  }

  // Phones: only the call stage decodes video during a call.
  #soloOn() {
    if (this.release) return;
    const viaBroker = this.broker?.pauseOthers?.(this.el);
    if (typeof viaBroker === 'function') {
      this.release = viaBroker;
      return;
    }
    const paused = [...(this.doc?.querySelectorAll?.('video') ?? [])].filter((v) => !this.o.root.contains(v) && !v.paused);
    for (const v of paused) v.pause();
    this.release = () => {
      for (const v of paused) if (v.isConnected) void v.play?.()?.catch?.(() => {});
    };
  }

  #soloOff() {
    const r = this.release;
    this.release = null;
    try {
      r?.();
    } catch {
      /* nothing to resume */
    }
  }
}
