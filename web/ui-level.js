// T209 D (docs/design/T209_MAIN.md): Simple or Expert, for the whole app. One switch (the sidebar's
// footer and Settings → You → Appearance). Simple shows the everyday places and hides the developer
// places (Team, Findings, Evals…) and advanced panels; Expert shows everything.
//
// How other parts use it:
//   - mark an expert-only element with the attribute `data-expert` (markExpert(el) does it); the
//     stylesheet (web/main-nav.css) hides it while the level is simple. Nothing else is needed.
//   - getLevel() → 'simple' | 'expert'; onLevel(fn) → fn(level) on every change (returns an "off" function);
//     isExpertOnly(el) → true when el or a parent is marked; shownAt(el, level) → would it show.
//
// The level is the owner's, kept on the server (GET/PUT /api/ui-level, src/ui-level.ts): new installs start
// Simple, existing installs with coding work start Expert. A household member's switch stays on their
// device (the server refuses a member's change). Until the server answers, the last level this device
// saw is used, and with none at all nothing is hidden (no flash of a missing place).
// Project pages follow it unless a project picked its own view (src/project-ease.ts).

export const LEVELS = /** @type {const} */ (['simple', 'expert']);
export const EXPERT_ATTR = 'data-expert';
const KEY = 'sara.uiLevel';
const DEVICE_KEY = 'sara.uiLevel.device';
const EVENT = 'sara-level';

const store = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};
const read = (k) => {
  try {
    return store()?.getItem(k) ?? null;
  } catch {
    return null;
  }
};
const write = (k, v) => {
  try {
    if (v === null) store()?.removeItem(k);
    else store()?.setItem(k, v);
  } catch {
    /* private window: the level still works for this visit */
  }
};

/** A level from any value: 'expert' or 'simple' (anything else is null). */
export const cleanLevel = (v) => (v === 'expert' || v === 'simple' ? v : null);

const root = () => globalThis.document?.documentElement;

/** The level now: what the page shows ('simple' or 'expert'). Before the first answer: this device's last one, else 'expert' (nothing hidden). */
export function getLevel() {
  return cleanLevel(root()?.dataset.level) ?? cleanLevel(read(DEVICE_KEY)) ?? cleanLevel(read(KEY)) ?? 'expert';
}

/** Expert shows everything. */
export const isExpert = (level = getLevel()) => level === 'expert';

/** Calls fn(level) after every change of the level. Returns a function that stops it. */
export function onLevel(fn) {
  const h = (e) => fn(e.detail?.level ?? getLevel());
  globalThis.addEventListener?.(EVENT, h);
  return () => globalThis.removeEventListener?.(EVENT, h);
}

/** True when the element (or one around it) is marked expert-only. */
export function isExpertOnly(el) {
  return Boolean(el && typeof el.closest === 'function' && el.closest(`[${EXPERT_ATTR}]`));
}

/** Would the element show at this level (expert-only things hide in Simple). */
export const shownAt = (el, level = getLevel()) => level === 'expert' || !isExpertOnly(el);

/** Marks an element expert-only (or clears it with on = false). Returns the element. */
export function markExpert(el, on = true) {
  if (el?.toggleAttribute) el.toggleAttribute(EXPERT_ATTR, on);
  return el;
}

/** Shows the level on the page (html[data-level]) and tells everyone who listens. Saves nothing. */
export function applyLevel(level) {
  const l = cleanLevel(level) ?? 'simple';
  const r = root();
  const was = r?.dataset.level;
  if (r) r.dataset.level = l;
  write(KEY, l);
  if (was !== l) globalThis.dispatchEvent?.(new CustomEvent(EVENT, { detail: { level: l } }));
  return l;
}

let api = null;
let member = () => false;

/**
 * Sets the level. The owner's choice is saved on the server (every device follows); a household member's
 * stays on this device. Resolves to { level, saved: 'server' | 'device' }; on a server error the page
 * keeps the new level for this visit and the error is passed on.
 */
export async function setLevel(level, o = {}) {
  const l = cleanLevel(level);
  if (!l) throw new Error('Pick simple or expert.');
  const call = o.api ?? api;
  applyLevel(l);
  if ((o.member ?? member)() || !call) {
    write(DEVICE_KEY, l);
    return { level: l, saved: 'device' };
  }
  try {
    await call('/ui-level', { method: 'PUT', body: { level: l } });
    write(DEVICE_KEY, null);
    return { level: l, saved: 'server' };
  } catch (err) {
    if (err?.status === 403) {
      write(DEVICE_KEY, l);
      return { level: l, saved: 'device' };
    }
    throw err;
  }
}

/** Reads the level from the server once and shows it. `o.api(path, opts)` is the app's api(); `o.member()` says a household member is signed in. */
export async function initLevel(o = {}) {
  api = o.api ?? api;
  member = o.member ?? member;
  const device = cleanLevel(read(DEVICE_KEY));
  if (device && member()) return applyLevel(device);
  try {
    const r = await api('/ui-level');
    return applyLevel(device && r?.canSave === false ? device : r?.level);
  } catch {
    return applyLevel(device ?? cleanLevel(read(KEY)) ?? 'simple');
  }
}
