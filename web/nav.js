// The sidebar's places (Today, Planner, Memory…): a short list of pinned places, everything else
// under More, and her face with Settings and Help in a row below. The owner pins and unpins places
// (saved per device in localStorage), so new places land in More instead of making the box bigger.
// The buttons keep their ids (#open-today…), so shortcuts, /#view= links and the tours still work.
// T209 D (docs/design/T209_MAIN.md): the pinned places sit in small sections (Plan, Make, Life, and Chat
// above the conversations), each folds away (remembered per device). More became All places: a searchable
// launcher with every place, its icon and one line, grouped by section (the unpinned places themselves,
// the Library's own places, and pinned ones while you type). Projects opens it with your projects.
// Expert-only places (data-expert) hide in Simple (web/ui-level.js).
import { t } from './naming.js';
import { icon } from './icons.js';
import { FEATURE_VIEWS, insertAfter, viewMap } from './features.js';
import { isExpertOnly, onLevel } from './ui-level.js';

/** Every place, in the order they are listed. */
// V3 (docs/ops/V3_DESIGN.md §2): Add-ons is a place too (it opens Settings → Skills & tools → Get more). New
// devices pin it; a device that saved its own pins finds it under More.
// D3: a feature's own place (src/features/<name>.ts `view`, copied to web/features.js) goes right after the
// one it names; T95: Calendar sits under Planner and is pinned by default (owner, 2026-11-29).
const FEATURE_AT = FEATURE_VIEWS.map((v) => ({ item: v.id, after: v.after }));
// T209 D: Projects (every project in the launcher) is a place too, pinned on new devices and once on devices with saved pins.
export const DESTS = insertAfter(['today', 'planner', 'projects', 'errands', 'goals', 'trips', 'money', 'bizpack', 'health', 'family', 'msgs', 'memory', 'library', 'scrapbook', 'moments', 'story', 'team', 'findings', 'evals', 'addons'], FEATURE_AT);
// T209 D: Projects and Create (Make) and Memory (Life) pinned too, so each section starts with something in it.
export const DEFAULT_PINS = insertAfter(['today', 'planner', 'projects', 'create', 'library', 'addons', 'memory', 'moments'], FEATURE_AT.filter((x) => FEATURE_VIEWS.find((v) => v.id === x.item)?.pin));
const KEY = 'sara.navPins';
/** The window each place opens (to show which one is open). */
const DIALOG = { ...viewMap('dialog'), today: 'today', planner: 'planner', errands: 'errands', goals: 'goals', trips: 'trips', money: 'money', bizpack: 'bizpack', health: 'health', family: 'family', msgs: 'msgs', memory: 'memory', library: 'library', scrapbook: 'scrapbook', moments: 'moments', story: 'story', team: 'team', findings: 'findings', evals: 'evals' };

const $ = (s) => document.querySelector(s);
const PIN_PATH = 'M9 3h6l-1 6 4 4H6l4-4-1-6zM12 13v8';

/** The pinned places, in list order (unknown names dropped; a broken value means the defaults). */
export function pinsFrom(raw) {
  try {
    const list = JSON.parse(raw ?? 'null');
    if (!Array.isArray(list)) return [...DEFAULT_PINS];
    return DESTS.filter((d) => list.includes(d));
  } catch {
    return [...DEFAULT_PINS];
  }
}
/**
 * T95: a device that saved its own pins before the Calendar existed gets it pinned once, under Planner
 * (the owner wants it there by default); unpinning it afterwards sticks.
 */
export function withNewPins(raw, seen, place = 'calendar') {
  const pins = pinsFrom(raw);
  if (raw === null || raw === undefined || seen) return { pins, changed: false };
  return pins.includes(place) ? { pins, changed: false } : { pins: DESTS.filter((d) => d === place || pins.includes(d)), changed: true };
}
/** T95 Calendar, T207 Board (owner, 2026-12-02), T209 Projects: places pinned once on devices with saved pins. */
export const PIN_ONCE = ['calendar', 'board', 'projects'];

/**
 * T209 D: the sidebar's sections, in order, and the places each holds (in the order they show). A place
 * not named here (a feature's new place) goes where the place it follows goes; anything else is Life.
 */
export const SECTIONS = [
  { id: 'plan', places: ['today', 'planner', 'calendar', 'board', 'errands', 'goals', 'habits'] },
  { id: 'make', places: ['projects', 'create', 'library', 'team', 'findings', 'evals', 'addons'] },
  { id: 'life', places: ['trips', 'money', 'bizpack', 'health', 'family', 'memory', 'later', 'scrapbook', 'moments', 'story'] },
  { id: 'chat', places: ['msgs'] },
];
/** The section a place belongs to. */
export function sectionOf(dest, views = FEATURE_VIEWS) {
  const seen = new Set();
  for (let d = dest; d && !seen.has(d); d = views.find((v) => v.id === d)?.after) {
    seen.add(d);
    const sec = SECTIONS.find((x) => x.places.includes(d));
    if (sec) return sec.id;
  }
  return 'life';
}
/** The places of one section, in its order (then the rest in sidebar order). */
export function placesOf(sec, dests = DESTS) {
  const named = SECTIONS.find((x) => x.id === sec)?.places ?? [];
  const mine = dests.filter((d) => sectionOf(d) === sec);
  return [...named.filter((d) => mine.includes(d)), ...mine.filter((d) => !named.includes(d))];
}
/** Folded sections (saved per device). */
const FOLD_KEY = 'sara.navFolded';
export function foldedFrom(raw) {
  try {
    const list = JSON.parse(raw ?? '[]');
    return Array.isArray(list) ? SECTIONS.map((x) => x.id).filter((id) => list.includes(id)) : [];
  } catch {
    return [];
  }
}
/** Lowercase words without accents, for the launcher's filter. */
export const plain = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Every word typed is found in the text. */
export const fits = (q, text) => plain(q).split(/\s+/).filter(Boolean).every((w) => plain(text).includes(w));
const seenKey = (place) => `sara.navSeen.${place}`;
function readPins() {
  let raw = localStorage.getItem(KEY);
  let pins = pinsFrom(raw);
  for (const place of PIN_ONCE) {
    const r = withNewPins(raw, localStorage.getItem(seenKey(place)), place);
    if (raw !== null && !localStorage.getItem(seenKey(place))) {
      localStorage.setItem(seenKey(place), '1');
      if (r.changed) {
        raw = JSON.stringify(r.pins);
        localStorage.setItem(KEY, raw);
      }
    }
    pins = r.pins;
  }
  return pins;
}

function svg(path) {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('fill', 'none');
  s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '1.8');
  s.setAttribute('stroke-linecap', 'round');
  s.setAttribute('stroke-linejoin', 'round');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', path);
  s.append(p);
  return s;
}

const nameOf = (dest) => document.querySelector(`.side-dest[data-dest="${dest}"] .side-go span`)?.textContent?.trim() || dest;

function pinButton(dest) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'side-pin';
  b.dataset.pin = dest;
  b.append(icon('pin') ?? svg(PIN_PATH));
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    const pins = readPins();
    setPins(pins.includes(dest) ? pins.filter((x) => x !== dest) : [...pins, dest]);
    // Keep the keyboard where it was: on the same place's pin, wherever it moved.
    document.querySelector(`.side-pin[data-pin="${dest}"]`)?.focus();
  });
  return b;
}

function labelPins() {
  const pins = readPins();
  for (const b of document.querySelectorAll('.side-pin')) {
    const on = pins.includes(b.dataset.pin);
    const name = nameOf(b.dataset.pin);
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? t('Unpin {name} from your sidebar', { name }) : t('Pin {name} to your sidebar', { name });
    b.setAttribute('aria-label', b.title);
  }
}

/** Puts each place in the pinned list or under More, and saves the choice on this device. */
export function setPins(list) {
  const pins = DESTS.filter((d) => list.includes(d));
  localStorage.setItem(KEY, JSON.stringify(pins));
  // The owner chose: no place is pinned for them again later (this was an undefined name before T209).
  for (const place of PIN_ONCE) localStorage.setItem(seenKey(place), '1');
  layout();
}

/** Shown at all here (not hidden for this person, the demo or the level); a closed launcher still counts. */
const shown = (n) => getComputedStyle(n).display !== 'none' && !(isExpertOnly(n) && document.documentElement.dataset.level === 'simple');

/** A place's line under its name in the launcher: its tooltip without the name or the shortcut again. */
export function lineOf(name, title) {
  const sub = String(title ?? '').replace(/\s*\((Alt|Ctrl)\+[^)]*\)$/, '').trim();
  const rest = sub.toLowerCase().startsWith(`${String(name).toLowerCase()}:`) ? sub.slice(String(name).length + 1).trim() : sub;
  return rest.toLowerCase() === String(name).toLowerCase() ? '' : rest.charAt(0).toLocaleUpperCase() + rest.slice(1);
}

/** The launcher's own entries: places that are not sidebar rows (the Library's own places), set by web/app.js. */
const sources = { extras: [], projects: () => [], openProject: null, newProject: null };
export function setPlaceSources(o) {
  Object.assign(sources, o);
  layout();
}
const extraEls = new Map();
function extraRow(x) {
  let row = extraEls.get(x.id);
  if (!row) {
    row = document.createElement('div');
    row.className = 'pl-extra';
    row.dataset.extra = x.id;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'side-go';
    b.addEventListener('click', () => x.run());
    row.append(b);
    extraEls.set(x.id, row);
  }
  const b = row.firstElementChild;
  const name = x.label();
  b.replaceChildren(icon(x.icon) ?? '', Object.assign(document.createElement('span'), { textContent: name }), lineEl(x.line()));
  b.title = `${name}: ${x.line()}`;
  row.toggleAttribute('data-expert', Boolean(x.expert));
  row.hidden = x.show ? !x.show() : false;
  return row;
}
function lineEl(text) {
  const s = document.createElement('small');
  s.className = 'pl-line';
  s.textContent = text;
  return s;
}
/** Each sidebar row gets its line (once; again after a language change). */
function lineRows() {
  for (const btn of document.querySelectorAll('.side-dest > .side-go')) {
    const name = btn.querySelector('span')?.textContent?.trim() ?? '';
    let l = btn.querySelector('.pl-line');
    if (!l) {
      l = lineEl('');
      btn.querySelector('span')?.after(l);
    }
    l.textContent = lineOf(name, btn.title);
  }
}

function secHead(sec) {
  let h = document.querySelector(`#side-more-list .pl-sec-h[data-sec="${sec}"]`);
  if (!h) {
    h = document.createElement('p');
    h.className = 'pl-sec-h';
    h.dataset.sec = sec;
  }
  h.textContent = document.querySelector(`#side-sec-${sec}-h span`)?.textContent ?? sec;
  return h;
}

function layout() {
  const pins = readPins();
  const more = $('#side-more-list');
  if (!$('#side-pinned') || !more) return;
  lineRows();
  // Pinned places in their section; the rest in All places, under the same section names.
  const order = [];
  for (const { id: sec } of SECTIONS) {
    const list = document.getElementById(`side-sec-${sec}`);
    order.push(secHead(sec));
    for (const d of placesOf(sec)) {
      const row = document.querySelector(`.side-dest[data-dest="${d}"]`);
      if (!row) continue;
      if (pins.includes(d) && list) list.append(row);
      else order.push(row);
    }
    for (const x of sources.extras.filter((e) => (e.section ?? 'life') === sec)) order.push(extraRow(x));
  }
  more.append(...order);
  syncSections();
  filter();
  labelPins();
  syncDot();
}

/** A section with nothing to show hides; its heading says if it is folded. */
function syncSections() {
  const folded = foldedFrom(localStorage.getItem(FOLD_KEY));
  for (const { id } of SECTIONS) {
    const box = document.querySelector(`.side-sec[data-sec="${id}"]`);
    const list = document.getElementById(`side-sec-${id}`);
    const btn = document.getElementById(`side-sec-${id}-h`);
    const fold = folded.includes(id);
    box?.classList.toggle('folded', fold);
    btn?.setAttribute('aria-expanded', String(!fold));
    // Chat always shows (its conversations); the others only with a place in them.
    if (box && id !== 'chat') box.hidden = ![...(list?.children ?? [])].some(shown);
    if (id === 'chat') $('#sidebar')?.classList.toggle('chat-folded', fold);
  }
}
/** Folds or opens a section (saved on this device). */
export function foldSection(id, fold) {
  const now = foldedFrom(localStorage.getItem(FOLD_KEY));
  const next = fold ? [...new Set([...now, id])] : now.filter((x) => x !== id);
  localStorage.setItem(FOLD_KEY, JSON.stringify(next));
  syncSections();
}

// ------------------------------------------------------------------ the launcher (All places, Projects)

let mode = 'places';
const q = () => $('#pl-q')?.value.trim() ?? '';
/** Shows the places (or projects) that fit the words typed. */
function filter() {
  const more = $('#side-more-list');
  const found = $('#pl-found');
  if (!more || !found) return;
  const words = q();
  const projects = mode === 'projects';
  more.hidden = projects;
  const items = [];
  if (projects) {
    if (sources.newProject && (!words || fits(words, t('New project')))) items.push(genItem('new-project', 'plus', t('New project'), t('Plan it with her: the brief, the plan and the build'), () => sources.newProject()));
    for (const p of sources.projects()) if (!words || fits(words, `${p.name} ${p.line ?? ''}`)) items.push(genItem(`project-${p.id}`, 'folder', p.name, p.line ?? '', () => sources.openProject?.(p.id)));
  } else if (words) {
    // Pinned places that fit too (they live in the sidebar, so they show here only while you type).
    for (const row of document.querySelectorAll('#side-pinned .side-dest')) {
      const btn = row.querySelector('.side-go');
      if (!btn || !shown(row)) continue;
      const name = btn.querySelector('span')?.textContent?.trim() ?? '';
      if (fits(words, `${name} ${btn.title}`)) items.push(genItem(`pinned-${row.dataset.dest}`, null, name, lineOf(name, btn.title), () => btn.click(), btn));
    }
  }
  found.replaceChildren(...items);
  let left = 0;
  let head = null;
  let headHas = false;
  for (const n of more.children) {
    if (n.classList.contains('pl-sec-h')) {
      if (head) head.hidden = !headHas;
      head = n;
      headHas = false;
      continue;
    }
    const btn = n.querySelector('.side-go');
    const hit = !words || fits(words, `${btn?.querySelector('span')?.textContent ?? ''} ${btn?.title ?? ''}`);
    n.classList.toggle('pl-miss', !hit);
    if (hit && !n.hidden && shown(n)) {
      left++;
      headHas = true;
    }
  }
  if (head) head.hidden = !headHas;
  const none = projects ? !items.length : !left && !items.length;
  if ($('#pl-none')) $('#pl-none').hidden = !(none && words);
  $('#side-more-empty').hidden = projects || words !== '' || left > 0;
  if ($('#pl-title')) $('#pl-title').textContent = projects ? t('Projects') : t('All places');
  if ($('#pl-q')) $('#pl-q').placeholder = projects ? t('Find a project') : t('Find a place');
}
function genItem(key, ic, name, line, run, like = null) {
  const row = document.createElement('div');
  row.className = 'pl-extra pl-gen';
  row.dataset.extra = key;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'side-go';
  const svgIc = like?.querySelector('svg')?.cloneNode(true) ?? (ic ? icon(ic) : null);
  b.append(svgIc ?? '', Object.assign(document.createElement('span'), { textContent: name }), lineEl(line));
  b.title = line ? `${name}: ${line}` : name;
  b.addEventListener('click', () => run());
  row.append(b);
  return row;
}

function syncDot() {
  // MSGPOP: unread Messages light All places too (Messages lives there unless pinned).
  const more = $('#side-more-list');
  $('#more-dot').hidden = !['#team-dot', '#msgs-dot'].some((id) => {
    const dot = $(id);
    return dot && !dot.hidden && more?.contains(dot);
  });
}

const menu = () => $('#side-more-menu');
export const moreOpen = () => !menu().hidden;

/** Opens or closes All places. `o.mode`: 'places' (default) or 'projects'; `o.focus`: the search box gets the keyboard. */
export function setMore(open, { focus = false, mode: m = 'places' } = {}) {
  const box = menu();
  if (!box) return;
  if (open) {
    const was = mode;
    mode = m === 'projects' ? 'projects' : 'places';
    if (!box.hidden && was === mode) return;
    if ($('#pl-q')) $('#pl-q').value = '';
    filter();
  } else if (box.hidden) return;
  // Never taller than the room above the list (large text, short windows).
  if (open) box.style.setProperty('--more-room', `${Math.max(160, Math.round($('#side-nav').getBoundingClientRect().top - 12))}px`);
  box.hidden = !open;
  box.dataset.mode = mode;
  $('#side-more').setAttribute('aria-expanded', String(open && mode === 'places'));
  $('#open-projects')?.setAttribute('aria-expanded', String(open && mode === 'projects'));
  $('#side-nav').classList.toggle('more-open', open);
  if (!open) {
    if ($('#pl-q')) $('#pl-q').value = '';
    mode = 'places';
    filter();
    return;
  }
  $('#side-more').scrollIntoView?.({ block: 'nearest' });
  if (focus) ($('#pl-q') ?? box.querySelector('.side-go:not([hidden]), .side-pin'))?.focus({ preventScroll: true });
}
/** Opens the launcher: All places, or your projects. */
export const openPlaces = (o = {}) => setMore(true, { focus: true, ...o });

/** For the tours: shows the place a step points at (opens All places when it lives there). */
export function revealNav(sel) {
  const el = document.querySelector(sel);
  const inMenu = Boolean(el && menu().contains(el));
  // A step's place inside a folded section: the section opens.
  const sec = el?.closest?.('.side-sec.folded')?.dataset.sec;
  if (sec) foldSection(sec, false);
  setMore(inMenu);
}

export function initNav() {
  if (!$('#side-nav')) return;
  for (const row of document.querySelectorAll('.side-dest')) row.append(pinButton(row.dataset.dest));
  layout();
  $('#side-more').addEventListener('click', (e) => {
    e.stopPropagation();
    setMore(!(moreOpen() && mode === 'places'), { focus: true });
  });
  // T209 D: Projects opens the launcher with your projects (it is not a window of its own).
  $('#open-projects')?.addEventListener('click', (e) => {
    e.stopPropagation();
    setMore(!(moreOpen() && mode === 'projects'), { focus: true, mode: 'projects' });
  });
  $('#open-projects')?.setAttribute('aria-controls', 'side-more-menu');
  $('#open-projects')?.setAttribute('aria-expanded', 'false');
  $('#pl-q')?.addEventListener('input', () => filter());
  $('#pl-q')?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    [...menu().querySelectorAll('#pl-found .side-go, #side-more-list .side-go')].find((n) => n.getClientRects().length)?.click();
  });
  // The sections fold and open (saved on this device).
  for (const { id } of SECTIONS) {
    document.getElementById(`side-sec-${id}-h`)?.addEventListener('click', () => {
      foldSection(id, foldedFrom(localStorage.getItem(FOLD_KEY)).includes(id) === false);
    });
  }
  // Typing in the conversation search opens Chat again (the results show in its list).
  $('#conv-search')?.addEventListener('input', () => {
    if (foldedFrom(localStorage.getItem(FOLD_KEY)).includes('chat')) foldSection('chat', false);
  });
  onLevel(() => layout());
  // Choosing a place closes the list; a click anywhere else closes it too.
  menu().addEventListener('click', (e) => {
    if (e.target instanceof Element && e.target.closest('.side-go') && !e.target.closest('#open-projects')) setMore(false);
  });
  document.addEventListener('click', (e) => {
    if (moreOpen() && e.target instanceof Element && !e.target.closest('#side-more-menu, #side-more, #open-projects, .tour-card')) setMore(false);
  });
  document.addEventListener('keydown', (e) => {
    if (!moreOpen()) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      const back = mode === 'projects' ? $('#open-projects') : $('#side-more');
      setMore(false);
      (back?.getClientRects().length ? back : $('#side-more')).focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    if (!(document.activeElement instanceof Element) || !menu().contains(document.activeElement)) return;
    const items = [...menu().querySelectorAll('#pl-q, .side-go, .side-pin')].filter((n) => n.getClientRects().length);
    const i = items.indexOf(document.activeElement);
    e.preventDefault();
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  });
  // The team's "working" dot also shows on All places while Team is in there.
  for (const id of ['#team-dot', '#msgs-dot']) {
    const dot = $(id);
    if (dot) new MutationObserver(syncDot).observe(dot, { attributes: true, attributeFilter: ['hidden'] });
  }
  // The place whose window is open is marked in the list.
  const mark = () => {
    for (const [dest, id] of Object.entries(DIALOG)) {
      const d = document.getElementById(id);
      // T207: the Board is the Planner on its Board tab (the window is wide then): one of the two is lit.
      const board = Boolean(d?.classList.contains('bd-wide'));
      const open = Boolean(d?.open) && (id !== 'planner' || (dest === 'board') === board);
      document.querySelector(`#open-${dest}`)?.classList.toggle('is-open', open);
    }
  };
  for (const id of new Set(Object.values(DIALOG))) {
    const d = document.getElementById(id);
    if (d) new MutationObserver(mark).observe(d, { attributes: true, attributeFilter: ['open', 'class'] });
  }
}

/**
 * V3 §2: outside Sara Classic the places lead the sidebar (Go to, then Projects and Conversations) and
 * her face, Help and Settings sit in a footer row. The nodes move in the DOM, so the focus order is the
 * order you see; Sara Classic keeps the places under the list, exactly as before.
 */
export function placeRail(on = document.documentElement.dataset.palette !== 'classic') {
  const side = $('#sidebar');
  const nav = $('#side-nav');
  const convs = $('#conversations');
  if (!side || !nav || !convs) return;
  let foot = $('#side-foot');
  const row = document.querySelector('#sidebar .side-foot-row');
  const upd = $('#side-update');
  const lvl = document.querySelector('#sidebar .side-level-row');
  if (on) {
    if (nav.nextElementSibling !== convs) convs.before(nav);
    if (!foot) {
      foot = document.createElement('div');
      foot.id = 'side-foot';
      foot.className = 'side-foot';
      side.append(foot);
    }
    if (lvl && lvl.parentElement !== foot) foot.append(lvl);
    if (row && row.parentElement !== foot) foot.append(row);
    if (upd && upd.parentElement !== foot) foot.append(upd);
  } else {
    if (lvl && lvl.parentElement !== nav) nav.append(lvl);
    if (row && row.parentElement !== nav) nav.append(row);
    if (upd && upd.parentElement !== nav) nav.append(upd);
    if (convs.nextElementSibling !== nav) convs.after(nav);
    foot?.remove();
  }
  // T209 D: the Chat section's heading (and its tag filter) sit right above the conversations either way.
  const chat = $('#side-chat');
  const tags = $('#tag-filter');
  if (chat && convs.previousElementSibling !== (tags ?? chat)) convs.before(chat);
  if (tags && convs.previousElementSibling !== tags) convs.before(tags);
  side.classList.toggle('rail', on);
}

/** After a language change: the pins' labels, the lines and the section names use the new words. */
export const relabelNav = () => layout();
