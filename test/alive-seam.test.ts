// 3.52 Alive look, the loop seam (regression, 2026-11-28): with a real 4.04 s loop the twin started at the
// seam but stayed at opacity 0 for ~2 s while the old one ended and was hidden: nothing showed her for
// half of every cycle. The handover waited on the incoming video's CSS fade-in; when animation frames
// are late or stalled (a busy or background window) that fade never ran, but the timer still hid the
// old one. Now the incoming video is fully visible at once underneath and the outgoing one fades out
// on top (handoverStyles), and a settled fade is ended with `transition: none`.
// This test drives the real broker (web/her-face.js) on a tiny fake DOM whose "renderer" never runs a
// transition (the worst case): an opacity change only lands when it needs no transition.
import assert from 'node:assert/strict';
import { test } from 'node:test';
// @ts-expect-error plain JS module shared with the browser
import { FADE_MS, handoverStyles } from '../web/alive-logic.js';

test('Alive seam: the handover styles (incoming instant underneath, outgoing fades on top)', () => {
  assert.deepEqual(handoverStyles({ fromVideo: true, fadeMs: 250 }), { inMs: '0ms', outMs: '250ms', incomingOnTop: false });
  assert.deepEqual(handoverStyles({ fromVideo: false, fadeMs: 250 }), { inMs: '250ms', outMs: null, incomingOnTop: true });
  assert.equal(handoverStyles({ fromVideo: true }).outMs, `${FADE_MS}ms`);
  assert.equal(handoverStyles({ fromVideo: true, fadeMs: 400 }).outMs, '400ms', 'a new look: 400 ms');
});

// ---------- a fake DOM with a stalled renderer ----------
type Fake = Record<string, any>;
function fakeStyle(el: Fake): Fake {
  const s: Fake = { zIndex: '', left: '', top: '', width: '', height: '', position: '' };
  let transition = '';
  let duration = '';
  Object.defineProperty(s, 'transition', {
    get: () => transition,
    set: (v: string) => {
      transition = v;
      if (v === 'none') el.shown = el.target; // a cancelled transition lands at once
    },
  });
  Object.defineProperty(s, 'transitionDuration', { get: () => duration, set: (v: string) => void (duration = v) });
  return s;
}
const instant = (el: Fake) => el.style.transition === 'none' || el.style.transitionDuration === '0ms' || el.style.transitionDuration === '';
function fakeEl(tag: string): Fake {
  const el: Fake = { tagName: tag.toUpperCase(), children: [] as Fake[], dataset: {}, attrs: {} as Record<string, string>, isConnected: true, offsetWidth: 102, offsetHeight: 102, offsetLeft: 0, offsetTop: 0, hidden: false, target: 0, shown: 0 };
  el.style = fakeStyle(el);
  const cls = new Set<string>();
  const retarget = () => {
    el.target = tag === 'video' || tag === 'img' ? (cls.has('on') ? 1 : 0) : 1;
    if (instant(el)) el.shown = el.target; // else: the renderer is stalled, the old value stays on screen
  };
  el.classList = { add: (c: string) => (cls.add(c), retarget()), remove: (c: string) => (cls.delete(c), retarget()), contains: (c: string) => cls.has(c), toggle: (c: string, on: boolean) => (on ? cls.add(c) : cls.delete(c), retarget()) };
  el.append = (...k: Fake[]) => void el.children.push(...k);
  el.remove = () => void (el.isConnected = false);
  el.setAttribute = (k: string, v: string) => void (el.attrs[k] = String(v));
  el.getAttribute = (k: string) => (k === 'src' ? (el._src ?? null) : (el.attrs[k] ?? null));
  el.removeAttribute = (k: string) => (k === 'src' ? void (el._src = null) : void delete el.attrs[k]);
  el.addEventListener = () => undefined;
  el.closest = () => null;
  if (tag === 'video') {
    el.duration = 1.0;
    el.playbackRate = 1;
    el.paused = true;
    el._t = 0;
    el._from = 0;
    Object.defineProperty(el, 'src', { get: () => el._src, set: (v: string) => void (el._src = v) });
    Object.defineProperty(el, 'currentTime', {
      get: () => (el.paused ? el._t : Math.min(el.duration, el._t + ((performance.now() - el._from) / 1000) * el.playbackRate)),
      set: (v: number) => {
        el._t = v;
        el._from = performance.now();
      },
    });
    el.play = async () => {
      if (!el.paused) return;
      el._from = performance.now();
      el.paused = false;
      await new Promise((r) => setTimeout(r, 15)); // a real play() resolves a little later
    };
    el.pause = () => {
      if (el.paused) return;
      el._t = el.currentTime;
      el.paused = true;
    };
    el.load = () => undefined;
  }
  return el;
}

test('Alive seam: through two seams of a looping clip, she is always on screen even when no fade frame runs', async () => {
  const g = globalThis as Fake;
  const root = fakeEl('html');
  const store = new Map<string, string>();
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  g.document = { documentElement: root, hidden: false, cookie: '', createElement: fakeEl, querySelector: () => null, querySelectorAll: () => [], addEventListener: () => undefined };
  g.getComputedStyle = () => ({ position: 'relative' });
  g.MutationObserver = class {
    observe() {}
  };
  g.addEventListener = () => undefined;
  g.fetch = async () => ({ ok: true, json: async () => ({ v: 1, version: 1, iconTag: 't', loops: { idle: { src: '/sara/alive/idle.mp4?v=1', small: '/sara/alive/idle-256.mp4?v=1', dur: 1.0, w: 720, h: 720, fps: 24 } } }) });
  const setIntervalWas = g.setInterval;
  g.setInterval = () => 0; // the broker's 1.5 s re-check would keep the test alive
  // @ts-expect-error plain JS module shared with the browser
  await import('../web/companion-keys.js');
  // @ts-expect-error plain JS module shared with the browser
  const { faceBroker } = await import('../web/her-face.js');
  const host = fakeEl('button');
  const over = fakeEl('img');
  faceBroker.configure({ motion: 'rig', expression: 'default' });
  faceBroker.register(host, { role: 'card', over });
  faceBroker.init();
  g.setInterval = setIntervalWas;
  try {
    const stage = host.children.find((c: Fake) => c.tagName === 'DIV');
    assert.ok(stage, 'the card got a stage');
    const videos = (): Fake[] => stage.children.filter((c: Fake) => c.tagName === 'VIDEO');
    // On screen: some video whose opacity has landed at 1 (the stalled renderer never runs a fade).
    const seen = () => videos().some((v) => v.shown === 1);
    const t0 = performance.now();
    let firstShown = -1;
    const blind: string[] = [];
    let seams = 0;
    let lastFront: Fake | null = null;
    while (performance.now() - t0 < 2700) {
      await new Promise((r) => setTimeout(r, 5));
      const playing = videos().filter((v) => !v.paused && v.classList.contains('on'));
      const front = playing.sort((a, b) => Number(b.style.zIndex) - Number(a.style.zIndex))[0] ?? null;
      if (front && lastFront && front !== lastFront) seams++;
      if (front) lastFront = front;
      if (firstShown < 0 && seen()) firstShown = performance.now() - t0;
      if (firstShown >= 0 && !seen()) blind.push(`${Math.round(performance.now() - t0)} ms: ${videos().map((v) => `${v.paused ? 'P' : '>'}${v.currentTime.toFixed(2)} on=${v.classList.contains('on')} shown=${v.shown} z=${v.style.zIndex}`).join(' | ')}`);
    }
    assert.ok(firstShown >= 0, 'her first loop shows (its fade-in over the rig lands when the fade settles)');
    assert.ok(seams >= 2, `two seams ran (${seams})`);
    assert.deepEqual(blind.slice(0, 3), [], 'never a moment with no video showing her after the first one');
    assert.equal(videos().length, 2, 'two twins, no more');
  } finally {
    faceBroker.unregister(host); // stops the seam timers even when an assertion failed
  }
});
