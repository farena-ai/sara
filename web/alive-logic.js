// 3.52 "Alive look" (the Alive look design, 3.3-3.5): the pure parts of her
// moving pictures, shared by the face broker (web/her-face.js) and the video call (web/video-call.js),
// tested in Node (test/alive-look-client.test.ts). Nothing here touches the page.
//  - the setting: Moving video On / Wi-Fi only / Off (sara.alive, per companion on this device);
//  - whether a video may play now (her portrait, the setting and the network, Background motion, reduced
//    motion, the tab and the mount on screen);
//  - which asset a mount shows (size × mode × allowed × manifest): a loop, the A1 rig, the still, the orb;
//  - the seamless loop: two stacked <video>, the other one starts at 0 and fades in 250 ms before the end;
//  - the decode budget: at most 2 videos decoding at once (1 during a call on a phone).

export const FADE_MS = 250; // a loop seam, and a switch between clips
export const SWAP_MS = 400; // a new look (lookChanged → faceBroker.refresh())
export const MAX_DECODERS = 2;
export const ALIVE_KEY = 'sara.alive';
export const ALIVE_VALUES = ['on', 'wifi', 'off'];
export const TINY_MAX = 40; // px: the sidebar, the chat header, the bottom-left face (never video)
export const CLIPS = ['idle', 'listen', 'greet', 'laugh'];
export const ONE_SHOTS = ['greet', 'laugh'];

/** A phone: a coarse pointer on a small screen (the device's short side under 768 px). */
export function isPhone({ coarse = false, short = Infinity } = {}) {
  return Boolean(coarse) && short < 768;
}

/** The default: On on a computer; Wi-Fi only on a phone that can tell its network (navigator.connection), else On. */
export function aliveDefault({ phone = false, connection = null } = {}) {
  return phone && connection ? 'wifi' : 'on';
}

/** The stored value, or the default for this device. */
export function aliveSetting(stored, env = {}) {
  return ALIVE_VALUES.includes(stored) ? stored : aliveDefault(env);
}

/**
 * What the network is, from navigator.connection: true (Wi-Fi or a cable), false (mobile data, no
 * network, Data Saver, or a 2G-slow link), null (it can't tell: most computers and iPhones).
 */
export function onWifi(connection) {
  if (!connection) return null;
  if (connection.saveData) return false;
  const type = connection.type;
  if (type === 'wifi' || type === 'ethernet' || type === 'wimax') return true;
  if (type === 'cellular' || type === 'bluetooth' || type === 'none') return false;
  if (connection.effectiveType === 'slow-2g' || connection.effectiveType === '2g') return false;
  return null;
}

/** Whether the setting lets a video play on this network. Wi-Fi only plays where the browser can't tell. */
export function networkAllows(setting, connection) {
  if (setting === 'off') return false;
  if (setting === 'wifi') return onWifi(connection) !== false;
  return true;
}

/** Her picture mode as the broker sees it: 'portrait' only for her moving portrait (not a .vrm waiting to load). */
export function pictureModeFrom(motion, stored) {
  if (motion === 'rig') return stored === 'vrm' ? 'vrm' : 'portrait';
  if (motion === 'warp' || motion === 'breathe') return 'own';
  if (motion === 'vrm') return 'vrm';
  return 'still'; // null: the still picture or the orb (the broker never plays then)
}

/**
 * Whether a video may play here now, and if not, why (for the dev log and the tests).
 * @returns {{ ok: boolean, why: string }}
 */
export function videoAllowed({ mode, setting, connection = null, motion = 'on', reduce = false, hidden = false, onScreen = true } = {}) {
  if (mode !== 'portrait') return { ok: false, why: 'mode' };
  if (setting === 'off') return { ok: false, why: 'off' };
  if (!networkAllows(setting, connection)) return { ok: false, why: 'network' };
  if (motion === 'off') return { ok: false, why: 'motion' };
  if (reduce) return { ok: false, why: 'reduce' };
  if (hidden) return { ok: false, why: 'hidden' };
  if (!onScreen) return { ok: false, why: 'offscreen' };
  return { ok: true, why: '' };
}

/** A manifest the client can use: version 1+, with loops. Anything else: no videos (today's behaviour). */
export function usableManifest(m) {
  if (!m || typeof m !== 'object' || !(Number(m.v) >= 1) || !m.loops || typeof m.loops !== 'object') return null;
  return Object.keys(m.loops).some((k) => m.loops[k]?.src) ? m : null;
}

/** The loop for a clip (idle in a mood: idle-<mood> when made), or null. */
export function pickLoop(manifest, clip, mood = 'default') {
  const loops = usableManifest(manifest)?.loops;
  if (!loops) return null;
  if (clip === 'idle' && mood && mood !== 'default' && loops[`idle-${mood}`]?.src) return { key: `idle-${mood}`, ...loops[`idle-${mood}`] };
  return loops[clip]?.src ? { key: clip, ...loops[clip] } : null;
}

/** Which file of a loop: a card or a phone's call takes the small copy when there is one. */
export function loopSrc(loop, { role = 'card', phone = false } = {}) {
  if (!loop) return null;
  if (role === 'card' || (role === 'call' && phone)) return loop.small || loop.src;
  return loop.src;
}

/** The role for a size when the caller gives none: tiny up to 40 px, else a card. */
export const roleForSize = (px) => (px > 0 && px <= TINY_MAX ? 'tiny' : 'card');

/**
 * The asset table: what a mount shows.
 *   role  tiny  : orb | still | rig (A1 tiny tier) — never video
 *   role  still : orb | still
 *   role  card / call : orb | still | rig (your picture, a 3D model, or not allowed) | loop (her portrait, allowed, a loop)
 * Without WebGL a rig is the still picture. `kind`: 'loop' | 'rig' | 'still' | 'orb'.
 */
export function chooseAsset({ role = 'card', mode = 'portrait', allowed = false, manifest = null, webgl = true, mood = 'default', phone = false } = {}) {
  if (mode === 'orb') return { kind: 'orb' };
  if (role === 'still' || mode === 'still') return { kind: 'still' };
  const rig = { kind: webgl ? 'rig' : 'still' };
  if (role === 'tiny' || mode !== 'portrait' || !allowed) return rig;
  const loop = pickLoop(manifest, 'idle', mood);
  if (!loop) return rig;
  return { kind: 'loop', clip: loop.key, src: loopSrc(loop, { role, phone }), poster: loop.poster || null, dur: Number(loop.dur) || 0 };
}

/**
 * The call's states → a clip (P4 drives these with faceBroker.callStage(el).play(state)):
 * idle → idle (idle-<mood>), listen → listen (else idle), greet / laugh → a one-shot then idle,
 * speak → the A1 rig (her proven lip-sync). A missing clip falls back to idle, no idle to the rig.
 */
export function clipForState(state, manifest, { mood = 'default', rate = 1 } = {}) {
  if (state === 'speak' || state === 'speaking') return { rig: true, clip: null, loop: false, rate: 1 };
  const want = state === 'thinking' ? 'listen' : state;
  const r = state === 'thinking' && rate === 1 ? 0.8 : rate;
  const own = CLIPS.includes(want) ? pickLoop(manifest, want, want === 'idle' ? mood : 'default') : null;
  const loop = own ?? pickLoop(manifest, 'idle', mood);
  if (!loop) return { rig: true, clip: null, loop: false, rate: 1 };
  const oneShot = Boolean(own) && ONE_SHOTS.includes(want);
  return { rig: false, clip: loop.key, loop: !oneShot, oneShot, then: oneShot ? 'idle' : null, rate: r, entry: loop };
}

/** The card's clip for her presence state: she speaks → the rig (lip-sync), anything else → idle. */
export const cardState = (herState) => (herState === 'speaking' ? 'speak' : 'idle');

// ---------- the seamless loop ----------
/** When the twin starts (seconds into the clip): `fadeMs` before the end (no crossfade on a clip shorter than two fades). */
export function seamAt(dur, fadeMs = FADE_MS) {
  const f = fadeMs / 1000;
  if (!(dur > 2 * f)) return null;
  return dur - f;
}

/** How long until the seam from `currentTime` at `rate`, in ms (0: now; null: no seam, use the native loop). */
export function seamDelayMs(currentTime, dur, { rate = 1, fadeMs = FADE_MS } = {}) {
  const at = seamAt(dur, fadeMs);
  if (at === null) return null;
  return Math.max(0, ((at - (currentTime || 0)) / (rate || 1)) * 1000);
}

/** Whether it is time to start the twin. */
export function shouldSeam(currentTime, dur, fadeMs = FADE_MS) {
  const at = seamAt(dur, fadeMs);
  return at !== null && currentTime >= at;
}

/** The two layers' opacity `ms` into a crossfade of `fadeMs`: [outgoing, incoming] (linear; CSS eases it). */
export function crossfade(ms, fadeMs = FADE_MS) {
  const p = fadeMs > 0 ? Math.max(0, Math.min(1, ms / fadeMs)) : 1;
  return [1 - p, p];
}

/**
 * How a handover is styled (CSS transition durations). From another video (a seam or a clip switch):
 * the incoming one is fully visible at once (0 ms) underneath and the outgoing one fades out on top
 * over `fadeMs`, so a late or skipped animation frame can never leave both at opacity 0. From the rig
 * (no video showing): the incoming one fades in over it.
 * @returns {{ inMs: string, outMs: string|null }}
 */
export function handoverStyles({ fromVideo = false, fadeMs = FADE_MS } = {}) {
  return fromVideo ? { inMs: '0ms', outMs: `${fadeMs}ms`, incomingOnTop: false } : { inMs: `${fadeMs}ms`, outMs: null, incomingOnTop: true };
}

// ---------- the decode budget ----------
/** How many videos may decode at once: 2; 1 during a call on a phone. */
export const maxDecoders = ({ callActive = false, phone = false } = {}) => (callActive && phone ? 1 : MAX_DECODERS);

/**
 * Who may decode: the wanting, on-screen mounts, a call first, then the biggest, then the first registered.
 * @param {{ id: any, role: string, px: number, wants: boolean, onScreen?: boolean, order?: number }[]} entries
 * @returns {Set<any>} the ids granted (the others show the poster and the rig)
 */
export function decodeBudget(entries, max = MAX_DECODERS) {
  const rank = (e) => (e.role === 'call' ? 0 : 1);
  const want = entries.filter((e) => e.wants && e.onScreen !== false);
  want.sort((a, b) => rank(a) - rank(b) || (b.px || 0) - (a.px || 0) || (a.order ?? 0) - (b.order ?? 0));
  return new Set(want.slice(0, Math.max(0, max)).map((e) => e.id));
}

// ---------- icons ----------
/** The icon's URL with `v=<tag>` (replacing an old one), so the tab and home-screen icon follow a new look. */
export function iconHref(href, tag) {
  if (tag === undefined || tag === null || tag === '') return href;
  const [path, query = ''] = String(href).split('?');
  const parts = query.split('&').filter((p) => p && !p.startsWith('v='));
  parts.push(`v=${encodeURIComponent(String(tag))}`);
  return `${path}?${parts.join('&')}`;
}
