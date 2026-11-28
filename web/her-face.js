// 3.52 "Alive look" (the Alive look design 3.3-3.5): the face broker. Every
// place her picture appears registers here with a role, and the broker decides what it shows (the
// table in web/alive-logic.js):
//   tiny  (30-38 px: the sidebar brand, the chat header, the bottom-left face): the A1 rig's tiny tier, never video;
//   card  (96-220 px: her panel, her page, Today's hero): her idle loop (small copy) when allowed, else the
//         A1 rig (web/avatar.js draws it underneath), else the still, else the orb;
//   call  (the video call, web/video-call.js): faceBroker.callStage(el) → play(state), 250 ms crossfades, preloading;
//   still (message avatars, the sign-in portrait): the picture with ?v=<tag>.
// "Allowed": her moving portrait + Moving video (sara.alive, per companion on this device: On / Wi-Fi
// only / Off) + Background motion on + no reduced motion + the tab visible + the mount on screen. At most
// 2 videos decode at once (1 during a call on a phone); the others show the rig. No manifest, no loops,
// a failed video: exactly today's picture. The manifest comes from GET /api/look/assets.
import './companion-keys.js';
import { ALIVE_KEY, FADE_MS, SWAP_MS, aliveSetting, cardState, chooseAsset, clipForState, decodeBudget, handoverStyles, iconHref, isPhone, loopSrc, maxDecoders, pictureModeFrom, roleForSize, seamAt, seamDelayMs, shouldSeam, usableManifest, videoAllowed } from './alive-logic.js';

const doc = globalThis.document;
const root = doc?.documentElement;
const keys = globalThis.saraKeys;
const reduceQuery = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
const coarseQuery = globalThis.matchMedia?.('(pointer: coarse)');
const connection = () => globalThis.navigator?.connection ?? null;
const phoneNow = () => isPhone({ coarse: Boolean(coarseQuery?.matches), short: Math.min(globalThis.screen?.width ?? Infinity, globalThis.screen?.height ?? Infinity) });
const reduced = () => Boolean(reduceQuery?.matches) || Boolean(root?.classList.contains('reduce-motion'));

let manifest = null;
let manifestRaw = null;
let loading = null;
let started = false;
let io = null;
let order = 0;
let scheduled = false;
let solo = null; // faceBroker.pauseOthers(el): only this stage decodes
// web/avatar.js: how her picture moves now, and the rig's hooks (cover: stop drawing under a video).
let avatar = { motion: null, expression: 'default' };
let hooks = { cover: () => undefined, webgl: () => true };
const entries = new Map();

// ---------- the stage: stacked <video> over (or instead of) the rig ----------
let zTop = 1;
/** A fade of `ms` on the next opacity change. */
const fadeOver = (el, ms) => {
  el.style.transition = '';
  el.style.transitionDuration = ms;
};
/** Ends any running fade at its end value (a changed duration alone would let it run on). */
const settleFade = (el) => {
  el.style.transition = 'none';
};
class Stage {
  constructor(host, { over = null, role = 'card' } = {}) {
    this.host = host;
    this.over = over;
    this.role = role;
    this.el = doc.createElement('div');
    this.el.className = `alive-stage alive-${role}`;
    this.el.setAttribute('aria-hidden', 'true');
    this.el.hidden = true;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    host.append(this.el);
    this.vids = new Map(); // `${src}#${twin}` → <video>
    this.front = null;
    this.plan = null;
    this.timer = 0;
    this.gen = 0;
    this.baseFade = FADE_MS;
    this.fadeMs = FADE_MS;
    this.stale = new Set();
    this.broken = new Set();
    this.maxDecoders = 2;
    this.onEnd = null;
  }

  /** Over the picture it replaces (the canvas's box in web/avatar.js), or the whole host. */
  place() {
    const o = this.over;
    if (!o) return;
    Object.assign(this.el.style, { left: `${o.offsetLeft}px`, top: `${o.offsetTop}px`, width: `${o.offsetWidth}px`, height: `${o.offsetHeight}px` });
  }

  video(src, twin = 0) {
    const key = `${src}#${twin}`;
    let v = this.vids.get(key);
    if (v) return v;
    v = doc.createElement('video');
    v.muted = true;
    v.defaultMuted = true;
    v.playsInline = true;
    v.setAttribute('muted', '');
    v.setAttribute('playsinline', '');
    v.disablePictureInPicture = true;
    v.disableRemotePlayback = true;
    v.preload = 'auto';
    v.className = 'alive-vid';
    v.dataset.src = src;
    v.dataset.twin = String(twin);
    v.src = src;
    v.addEventListener('error', () => v.getAttribute('src') && this.fail(src));
    this.vids.set(key, v);
    this.el.append(v);
    return v;
  }

  /** Ringing: the clips a call will need, loaded and waiting (paused: no decoding). */
  preload(srcs) {
    for (const s of srcs) if (s && !this.broken.has(s)) this.video(s, 0);
  }

  /** Shows `plan` ({src, poster, dur, loop, oneShot, rate}): over the rig it fades in; over a video the old one fades out on top of it (handoverStyles). */
  async show(plan, fadeMs = this.fadeMs) {
    const gen = ++this.gen;
    clearTimeout(this.timer);
    this.plan = plan;
    const cur = this.front;
    const native = plan.loop && (this.maxDecoders < 2 || seamAt(plan.dur) === null);
    // A rate change on the same clip: no new video.
    if (cur && cur.dataset.src === plan.src && !cur.paused && (plan.sameClip || (native && plan.loop))) {
      cur.playbackRate = plan.rate || 1;
      if (plan.loop && !native) this.armSeam(plan, gen);
      return;
    }
    const twin = cur && cur.dataset.src === plan.src ? 1 - Number(cur.dataset.twin) : 0;
    const v = this.video(plan.src, twin);
    if (plan.poster) v.poster = plan.poster;
    v.loop = Boolean(native);
    v.playbackRate = plan.rate || 1;
    v.onended = null;
    try {
      v.currentTime = 0;
    } catch {
      /* not loaded yet: it starts at 0 */
    }
    this.el.hidden = false;
    this.place();
    try {
      await v.play();
    } catch {
      if (gen === this.gen) this.fail(plan.src);
      return;
    }
    if (gen !== this.gen) {
      if (v !== this.front) v.pause();
      return;
    }
    const handover = handoverStyles({ fromVideo: Boolean(cur && cur !== v && cur.classList.contains('on')), fadeMs });
    // From another video (a seam, a new clip): the new one goes in fully visible at once UNDER the old
    // one, which fades out on top. Nothing waits on the CSS transition to show her: when frames are late
    // (a busy or background window) the old one simply stays a little longer, never both at 0.
    // From the rig: the new one fades in over it.
    fadeOver(v, handover.inMs);
    v.style.zIndex = String(++zTop);
    if (handover.outMs !== null) cur.style.zIndex = String(++zTop);
    void v.offsetWidth;
    v.classList.add('on');
    if (handover.outMs !== null) {
      fadeOver(cur, handover.outMs);
      void cur.offsetWidth;
      cur.classList.remove('on');
    }
    this.front = v;
    this.host.classList.add('alive-on');
    setTimeout(() => {
      if (gen !== this.gen) return;
      // The fade is over: settle both at their end values even if no frame ran the transition.
      settleFade(v);
      if (cur && cur !== v) {
        settleFade(cur);
        cur.classList.remove('on');
        cur.pause();
        // Ready for the next seam: back at 0, paused (no seek when it starts).
        if (cur.dataset.src === v.dataset.src) {
          try {
            cur.currentTime = 0;
          } catch {
            /* not seekable yet */
          }
        }
      }
      hooks.cover(this.host, true);
      this.dropStale();
    }, fadeMs);
    // A loop's twin, loaded ahead and waiting at 0.
    if (plan.loop && !native) this.video(plan.src, 1 - twin);
    if (plan.oneShot) v.onended = () => gen === this.gen && this.onEnd?.(plan);
    else if (plan.loop && !native) {
      v.onended = () => gen === this.gen && v === this.front && void this.show(plan, FADE_MS); // a late seam
      this.armSeam(plan, gen);
    }
  }

  /** The seam: `fadeMs` before the end, its twin starts at 0 and fades in. */
  armSeam(plan, gen) {
    const v = this.front;
    const check = () => {
      if (gen !== this.gen || v !== this.front) return;
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : plan.dur;
      const d = seamDelayMs(v.currentTime, dur, { rate: v.playbackRate, fadeMs: FADE_MS });
      if (d === null) return void (v.loop = true);
      if (d <= 8) return void this.show(plan, FADE_MS);
      this.timer = setTimeout(check, Math.min(d, 1000));
    };
    clearTimeout(this.timer);
    check();
    // Frame-exact where the browser can (timers drift and are slowed in the background): each shown frame checks the seam.
    if (typeof v.requestVideoFrameCallback === 'function') {
      const frame = (_now, meta) => {
        if (gen !== this.gen || v !== this.front) return;
        const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : plan.dur;
        const t = meta?.mediaTime ?? v.currentTime;
        if (shouldSeam(t, dur, FADE_MS)) return void this.show(plan, FADE_MS);
        v.requestVideoFrameCallback(frame);
      };
      v.requestVideoFrameCallback(frame);
    }
  }

  /** Back to the rig (she speaks, the budget, off screen): the rig draws again first, then the video fades out. */
  hide(fadeMs = this.fadeMs) {
    const gen = ++this.gen;
    clearTimeout(this.timer);
    this.plan = null;
    hooks.cover(this.host, false);
    const cur = this.front;
    this.front = null;
    this.host.classList.remove('alive-on');
    if (!cur) return;
    fadeOver(cur, `${fadeMs}ms`);
    cur.classList.remove('on');
    setTimeout(() => {
      if (gen !== this.gen) return;
      for (const v of this.vids.values()) {
        if (v.classList.contains('on')) continue;
        settleFade(v);
        v.pause();
      }
      this.dropStale();
    }, fadeMs);
  }

  fail(src) {
    if (this.broken.has(src)) return;
    this.broken.add(src);
    if (this.front?.dataset.src === src || this.plan?.src === src) this.hide();
    schedule();
  }

  /** A new look: the old videos go once the new one has faded in (400 ms). */
  renew() {
    for (const v of this.vids.values()) this.stale.add(v);
    this.broken.clear();
    this.fadeMs = SWAP_MS;
    if (!this.front) this.dropStale();
  }

  dropStale() {
    for (const v of this.stale) {
      if (v === this.front) continue;
      v.pause();
      v.removeAttribute('src');
      v.load();
      v.remove();
      this.vids.delete(`${v.dataset.src}#${v.dataset.twin}`);
      this.stale.delete(v);
    }
    if (!this.stale.size) this.fadeMs = this.baseFade;
  }

  /** The call's pause: the picture holds where it is, nothing decodes. */
  freeze() {
    this.gen++;
    clearTimeout(this.timer);
    for (const v of this.vids.values()) v.pause();
  }

  thaw() {
    const v = this.front;
    if (!v || !this.plan) return;
    const plan = this.plan;
    const gen = ++this.gen;
    void v.play().then(() => {
      if (gen !== this.gen) return;
      if (plan.oneShot) v.onended = () => gen === this.gen && this.onEnd?.(plan);
      else if (plan.loop && !v.loop) {
        v.onended = () => gen === this.gen && v === this.front && void this.show(plan, FADE_MS);
        this.armSeam(plan, gen);
      }
    }, () => this.fail(plan.src));
  }

  /** A still over the rig (the call's poster while she speaks), or null to remove it. */
  poster(src) {
    if (!src) {
      if (this.img) this.img.classList.remove('on');
      return;
    }
    if (!this.img) {
      this.img = doc.createElement('img');
      this.img.className = 'alive-vid alive-poster';
      this.img.alt = '';
      this.el.append(this.img);
    }
    if (this.img.getAttribute('src') !== src) this.img.src = src;
    this.el.hidden = false;
    this.img.style.zIndex = String(++zTop);
    fadeOver(this.img, `${this.baseFade}ms`);
    void this.img.offsetWidth;
    this.img.classList.add('on');
  }

  destroy() {
    this.hide(0);
    this.img?.remove();
    for (const v of this.vids.values()) this.stale.add(v);
    this.front = null;
    this.dropStale();
    this.el.remove();
    this.host.classList.remove('alive-on');
  }
}

// ---------- the broker ----------
const currentSetting = () => aliveSetting(keys?.get(ALIVE_KEY) ?? null, { phone: phoneNow(), connection: connection() });

function shown(host) {
  return host.isConnected && (host.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true);
}

const samePlan = (a, b) => Boolean(a && b) && a.src === b.src && a.loop === b.loop && a.oneShot === b.oneShot;

function schedule() {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    update();
  });
}

/** Decides every mount: what it shows, and who may decode. */
function update() {
  if (!started) return;
  const mode = pictureModeFrom(avatar.motion, keys?.get('sara.herPicture') ?? null);
  const setting = currentSetting();
  const phone = phoneNow();
  const herState = root?.dataset.herState || 'idle';
  const list = [];
  for (const e of [...entries.values()]) {
    if (!e.stage) continue;
    if (!e.host.isConnected) {
      unregister(e.host);
      continue;
    }
    // A window open on top (html.modal-open, docs/PERFORMANCE.md): the cards under it rest; a call keeps playing.
    const covered = e.role === 'card' && Boolean(root?.classList.contains('modal-open')) && !e.host.closest('dialog');
    const allow = videoAllowed({ mode, setting, connection: connection(), motion: root?.dataset.motion ?? 'on', reduce: reduced(), hidden: Boolean(doc.hidden), onScreen: e.onScreen && !covered && shown(e.host) });
    e.why = allow.why;
    let plan = null;
    if (e.role === 'card') {
      const a = chooseAsset({ role: 'card', mode, allowed: allow.ok, manifest, webgl: hooks.webgl(), mood: avatar.expression, phone });
      e.asset = a.kind === 'loop' && cardState(herState) === 'speak' ? 'rig' : a.kind;
      if (a.kind === 'loop' && cardState(herState) !== 'speak') plan = { src: a.src, poster: a.poster, dur: a.dur, loop: true, rate: 1 };
    } else if (allow.ok) {
      let c = clipForState(e.callState, manifest, { mood: e.mood || avatar.expression, rate: e.rate });
      const forced = e.clip && manifest?.loops?.[e.clip]?.src ? { key: e.clip, ...manifest.loops[e.clip] } : null;
      if (forced && !c.rig) c = { ...c, clip: e.clip, entry: forced };
      if (!c.rig) plan = { src: loopSrc(c.entry, { role: 'call', phone }), poster: c.entry.poster || null, dur: Number(c.entry.dur) || 0, loop: c.loop, oneShot: c.oneShot, then: c.then, rate: c.rate, clip: c.clip, seq: e.seq };
      e.asset = c.rig ? 'rig' : 'loop';
    } else e.asset = hooks.webgl() ? 'rig' : 'still';
    if (plan && e.stage.broken.has(plan.src)) plan = null;
    if (solo && e.host !== solo) plan = null; // a call on a phone: only the call decodes
    if (e.role === 'call') {
      const still = e.posterOn ? clipForState('idle', manifest, { mood: e.mood || avatar.expression }).entry?.poster || manifestRaw?.portrait || null : null;
      e.stage.poster(still);
      if (still) plan = null;
    }
    if (e.paused) continue;
    e.plan = plan;
    list.push({ id: e, role: e.role, px: e.px(), wants: Boolean(plan), onScreen: true, order: e.order });
  }
  const callActive = list.some((x) => x.role === 'call');
  const max = maxDecoders({ callActive, phone });
  const granted = decodeBudget(list, max);
  for (const { id: e } of list) {
    e.stage.maxDecoders = max;
    const plan = granted.has(e) ? e.plan : null;
    if (!plan) {
      if (e.stage.front || e.stage.plan) e.stage.hide();
      continue;
    }
    const cur = e.stage.plan;
    if (!e.stage.front || !samePlan(cur, plan) || (plan.oneShot && cur.seq !== plan.seq)) void e.stage.show(plan);
    else if (cur.rate !== plan.rate) void e.stage.show({ ...plan, sameClip: true });
  }
  for (const e of entries.values()) e.host.dataset.alive = e.stage ? (e.stage.plan ? 'loop' : e.asset || 'rig') : e.role;
}

function unregister(el) {
  const e = entries.get(el);
  if (!e) return;
  e.stage?.destroy();
  io?.unobserve(el);
  entries.delete(el);
  delete el.dataset.alive;
  schedule();
}

/** Still pictures: the portrait (or avatar) with ?v=<tag>, swapped once the new one has loaded. */
function stillSrc(e) {
  const base = e.still === 'portrait' ? '/sara-portrait.jpg' : '/sara-avatar.jpg';
  const tag = manifestRaw?.iconTag ?? manifestRaw?.version;
  return tag !== undefined && tag !== null ? `${base}?v=${encodeURIComponent(String(tag))}` : null;
}
function swapStill(e) {
  const img = e.host;
  const src = stillSrc(e);
  if (!src || !(img instanceof HTMLImageElement) || img.getAttribute('src') === src) return;
  const pre = new Image();
  pre.onload = () => {
    img.classList.add('alive-swap');
    img.src = src;
    setTimeout(() => img.classList.remove('alive-swap'), SWAP_MS);
  };
  pre.src = src;
}

async function loadManifest() {
  try {
    const r = await fetch('/api/look/assets', { cache: 'no-store', credentials: 'same-origin' });
    manifestRaw = r.ok ? await r.json() : null;
  } catch {
    manifestRaw = null;
  }
  manifest = usableManifest(manifestRaw);
  return manifestRaw;
}

/** The loop ids this look has (with a file). */
const loopIds = () => new Set(Object.keys(manifest?.loops ?? {}).filter((k) => manifest.loops[k]?.src));

/** The call stage's controller (web/video-call.js, P4). See faceBroker.callStage. */
function callController(el, opts = {}) {
  register(el, { role: 'call', size: opts.size, over: opts.over ?? null });
  const e = entries.get(el);
  e.callState = 'idle';
  e.seq = 0;
  e.stage.baseFade = Number(opts.crossfadeMs) > 0 ? Number(opts.crossfadeMs) : FADE_MS;
  e.stage.fadeMs = e.stage.baseFade;
  const release = opts.solo ? faceBroker.pauseOthers(el) : null;
  let ending = null; // { seq, resolve } of the one-shot playing now
  const settle = (v) => {
    const r = ending;
    ending = null;
    r?.resolve(v);
  };
  const ready = (loading ?? (loading = loadManifest())).then(() => {
    schedule();
    return manifestRaw;
  });
  const ctl = {
    /**
     * Plays a state: 'idle' | 'listen' | 'greet' | 'laugh' | 'speak' ('thinking': listen at 0.8×).
     * o.rate: playbackRate; o.mood: idle-<mood> when made; o.clip: a loop id to play instead;
     * o.poster (with 'speak'): her poster instead of the rig. greet / laugh shown as a video return a
     * promise that resolves when the one-shot ends (true) or another state replaces it (false); anything
     * else returns true when a video shows it, false when the rig (or the still) does.
     */
    play(state, { rate = 1, mood, clip, poster = false } = {}) {
      if (!entries.has(el)) return false;
      settle(false);
      e.callState = state;
      e.mood = mood;
      e.rate = rate;
      e.clip = clip;
      e.posterOn = Boolean(poster) && (state === 'speak' || state === 'speaking');
      e.seq++;
      update();
      const video = Boolean(e.plan);
      if (video && e.plan.oneShot) return new Promise((resolve) => (ending = { seq: e.seq, resolve }));
      return video;
    },
    /** Loads clips ahead (ringing: idle, listen, greet), paused. */
    preload(states = ['idle', 'listen', 'greet']) {
      const phone = phoneNow();
      const srcs = [];
      for (const s of states) {
        const c = clipForState(s, manifest, { mood: e.mood || avatar.expression });
        if (c.rig) continue;
        const src = loopSrc(c.entry, { role: 'call', phone });
        srcs.push(src);
        if (c.loop && maxDecoders({ callActive: true, phone }) > 1) e.stage.video(src, 1);
      }
      e.stage.preload(srcs);
      return srcs;
    },
    /** The loop ids this look has (idle, listen, greet, laugh, idle-<mood>…). */
    get loops() {
      return loopIds();
    },
    has: (id) => loopIds().has(id),
    /** Settles once the manifest is known (resolves to it, or null). */
    ready,
    /** The idle poster (or the mood's), or null. */
    poster: () => clipForState('idle', manifest, { mood: e.mood || avatar.expression }).entry?.poster ?? null,
    get state() {
      return e.callState;
    },
    /** True while a video is on screen (else the rig underneath shows her). */
    get video() {
      return Boolean(e.stage?.front);
    },
    get hasLoops() {
      return Boolean(manifest);
    },
    /** Why there is no video now ('' when there is; 'mode', 'off', 'network', 'motion', 'reduce', 'hidden', 'offscreen'). */
    get why() {
      return e.why ?? '';
    },
    /** Holds the picture where it is (the video stops decoding). */
    pause() {
      e.paused = true;
      e.stage.freeze();
    },
    resume() {
      e.paused = false;
      e.stage.thaw();
      update();
    },
    destroy() {
      settle(false);
      release?.();
      unregister(el);
    },
    /** Set by the caller: (clip) => void, after a one-shot ended; the stage goes back to idle itself. */
    onEnd: null,
    stage: e.stage.el,
  };
  ctl.stop = ctl.destroy;
  e.stage.onEnd = (plan) => {
    if (e.callState === plan.clip) e.callState = plan.then || 'idle';
    e.clip = undefined;
    if (ending && ending.seq === plan.seq) settle(true);
    update();
    ctl.onEnd?.(plan.clip);
  };
  if (Array.isArray(opts.preload) && opts.preload.length) void ready.then(() => entries.has(el) && ctl.preload(opts.preload));
  return ctl;
}

/**
 * Registers a place her picture appears. role: 'tiny' | 'card' | 'call' | 'still' (none: from the size).
 * `over`: the picture a card's video covers (else the whole host). `still`: 'portrait' | 'avatar' for a still <img>.
 * Returns { unregister }.
 */
function register(el, { size, role, over = null, still = 'avatar' } = {}) {
  if (!el) return null;
  let e = entries.get(el);
  if (!e) {
    const r = role || roleForSize(size ?? el.offsetWidth);
    e = { host: el, role: r, size, over, still, order: order++, onScreen: !io, stage: null };
    e.px = () => e.size ?? (e.over ?? e.host).offsetWidth;
    if ((r === 'card' || r === 'call') && doc) {
      e.stage = new Stage(el, { over, role: r });
      io?.observe(el);
    }
    entries.set(el, e);
    if (r === 'still') swapStill(e);
  } else if (size !== undefined) e.size = size;
  schedule();
  return { unregister: () => unregister(el) };
}

export const faceBroker = {
  register,
  unregister,
  /**
   * The video call's stage (P4): `el` hosts the videos (full-bleed, object-fit cover), over the rig.
   * @returns {{ play(state: 'idle'|'listen'|'greet'|'laugh'|'speak'|'thinking', o?: {mood?: string, rate?: number}): boolean,
   *   preload(states?: string[]): string[], poster(): string|null, readonly state: string, readonly video: boolean,
   *   readonly hasLoops: boolean, readonly why: string, ready: Promise<object|null>, onEnd: ((clip: string) => void)|null,
   *   stage: HTMLElement, stop(): void }}
   */
  callStage: (el, opts = {}) => callController(el, opts),
  /** During a call on a phone: only `el`'s stage decodes video (the cards show the rig). Returns the release. */
  pauseOthers(el) {
    solo = el;
    schedule();
    return () => {
      if (solo === el) solo = null;
      schedule();
    };
  },
  /** lookChanged(): re-fetch the manifest, every mount swaps with a 400 ms crossfade. Resolves to the manifest (or null). */
  async refresh() {
    const before = manifestRaw ? JSON.stringify(manifestRaw) : '';
    loading = loadManifest();
    const m = await loading;
    const changed = (m ? JSON.stringify(m) : '') !== before;
    for (const e of entries.values()) {
      if (changed) e.stage?.renew();
      if (e.role === 'still') swapStill(e);
    }
    update();
    return m;
  },
  /** web/avatar.js: how her picture moves now (configureAvatar). */
  configure(next) {
    avatar = { ...avatar, ...next };
    faceBroker.syncSetting?.();
    schedule();
  },
  /** web/avatar.js: the rig's hooks. cover(host, on): a video covers that mount (it stops drawing) or not. */
  connect(h) {
    hooks = { ...hooks, ...h };
  },
  /** The manifest now (null: no loops, today's pictures). */
  manifest: () => manifestRaw,
  /** Moving video now: 'on' | 'wifi' | 'off' (this companion, this device). */
  setting: currentSetting,
  setSetting(v) {
    keys?.set(ALIVE_KEY, v);
    schedule();
  },
  /** What each mount shows (the dev check and the tests). */
  mounts: () => [...entries.values()].map((e) => ({ el: e.host, role: e.role, asset: e.stage?.plan ? 'loop' : e.asset ?? null, why: e.why ?? '' })),
  update: schedule,
  init,
};
globalThis.faceBroker = faceBroker;

/** The tab icon and the home-screen icon follow a new look: ?v=<iconTag>. */
export function setIconTag(tag) {
  if (!doc || tag === undefined || tag === null || tag === '') return;
  for (const link of doc.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]')) link.setAttribute('href', iconHref(link.getAttribute('href') || '', tag));
}

// ---------- start ----------
/** web/avatar.js initAvatar(): watches the page, loads the manifest, wires Settings → Appearance → Moving video. */
function init() {
  if (started || !doc) return;
  started = true;
  if ('IntersectionObserver' in globalThis) {
    io = new IntersectionObserver((list) => {
      for (const x of list) {
        const e = entries.get(x.target);
        if (e) e.onScreen = x.isIntersecting;
      }
      schedule();
    });
    for (const e of entries.values()) {
      if (!e.stage) continue;
      e.onScreen = false;
      io.observe(e.host);
    }
  }
  doc.addEventListener('visibilitychange', schedule);
  // A page opening on top (Today covers the chat with visibility: hidden) tells no observer: look again now and then.
  setInterval(() => !doc.hidden && [...entries.values()].some((e) => e.stage) && schedule(), 1500);
  new MutationObserver(schedule).observe(root, { attributes: true, attributeFilter: ['data-her-state', 'data-motion', 'class'] });
  reduceQuery?.addEventListener?.('change', schedule);
  connection()?.addEventListener?.('change', schedule);
  addEventListener('resize', () => {
    for (const e of entries.values()) e.stage?.place();
  });
  for (const img of doc.querySelectorAll('img.login-portrait')) register(img, { role: 'still' });
  initSetting();
  loading = loadManifest().then((m) => (schedule(), m));
}

/** Settings → Appearance → Her picture → Moving video (shown with her moving portrait). */
function initSetting() {
  const sel = doc.querySelector('#ap-alive');
  if (!sel) return;
  const pic = doc.querySelector('#ap-herpic');
  const row = doc.querySelector('#ap-alive-row');
  const sync = () => {
    sel.value = currentSetting();
    if (row) row.hidden = Boolean(pic) && pic.value !== 'portrait';
  };
  sel.addEventListener('change', () => faceBroker.setSetting(sel.value));
  pic?.addEventListener('change', sync);
  sync();
  faceBroker.syncSetting = sync;
}
