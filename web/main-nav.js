// T209 D (docs/design/T209_MAIN.md): the main screen's frame. + New with its small menu (Chat, Project,
// Group chat, Off the record, Never stored) in place of the row of new-buttons, and the Simple or Expert
// switch (the sidebar's footer and Settings → You → Appearance; web/ui-level.js keeps the level).
// The old buttons (#new-chat, #new-project, #new-group, #new-offrecord) keep their ids and handlers: the
// menu clicks them, so shortcuts, tours and Ctrl K do exactly what they did.
import { t } from './naming.js';
import { getLevel, onLevel, setLevel } from './ui-level.js';

const $ = (s) => document.querySelector(s);

/** The menu's entries a person can use now (Group chat only with two companions or more). */
export function newChoices(o = {}) {
  const group = o.group ?? (() => !$('#new-group')?.hidden);
  return ['chat', 'project', ...(group() ? ['group'] : []), 'offrecord', 'never'];
}

const menu = () => $('#new-menu');
const btn = () => $('#new-menu-btn');
export const newMenuOpen = () => Boolean(menu() && !menu().hidden);

/** Opens or closes + New's menu. */
export function setNewMenu(open, { focus = false } = {}) {
  const m = menu();
  if (!m || m.hidden === !open) return;
  if (open) {
    const can = newChoices();
    for (const b of m.querySelectorAll('[data-new]')) b.hidden = !can.includes(b.dataset.new);
  }
  m.hidden = !open;
  btn()?.setAttribute('aria-expanded', String(open));
  if (open && focus) m.querySelector('[data-new]:not([hidden])')?.focus();
}

/** Starts what the menu entry names, through the old buttons (or the app's own start for Never stored). */
function start(kind, o) {
  setNewMenu(false);
  if (kind === 'chat') $('#new-chat')?.click();
  else if (kind === 'project') $('#new-project')?.click();
  else if (kind === 'group') $('#new-group')?.click();
  else if (kind === 'offrecord') $('#new-offrecord')?.click();
  else if (kind === 'never') o.neverStored?.();
}

/** The level's word and state on the footer switch and the Settings list. */
export function showLevel(level = getLevel()) {
  const b = $('#level-btn');
  if (b) {
    const expert = level === 'expert';
    b.setAttribute('aria-pressed', String(expert));
    $('#level-word').textContent = expert ? t('Expert view') : t('Simple view');
    b.title = expert ? t('Expert: everything shows. Click for Simple, the everyday places only.') : t('Simple: the everyday places. Click for Expert, which shows everything.');
    b.setAttribute('aria-label', expert ? t('Expert view is on. Switch to Simple') : t('Simple view is on. Switch to Expert'));
  }
  const sel = $('#ap-level');
  if (sel) sel.value = level;
}

async function choose(level, note) {
  try {
    const r = await setLevel(level);
    if (note) note.textContent = r.saved === 'device' ? t('Saved on this device.') : t('Saved. Your other devices follow.');
  } catch (err) {
    if (note) note.textContent = err.message;
  }
}

/**
 * Wires + New and the Simple or Expert switch. `o.neverStored()` starts a Never stored chat;
 * `o.closeMenus()` closes the app's other pop-up menus first.
 */
export function initMainNav(o = {}) {
  const b = btn();
  const m = menu();
  if (b && m) {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      o.closeMenus?.();
      setNewMenu(!newMenuOpen(), { focus: e.detail === 0 });
    });
    m.addEventListener('click', (e) => {
      const item = e.target instanceof Element ? e.target.closest('[data-new]') : null;
      if (item) start(item.dataset.new, o);
    });
    // Capture: other buttons (All places, Projects) stop their clicks, and the menu still closes.
    document.addEventListener('click', (e) => {
      if (newMenuOpen() && e.target instanceof Element && !e.target.closest('#new-menu, #new-menu-btn')) setNewMenu(false);
    }, true);
    // Esc closes it from anywhere (the pointer opened it, so the keyboard may be elsewhere).
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !newMenuOpen()) return;
      e.stopPropagation();
      setNewMenu(false);
      if (m.contains(document.activeElement) || document.activeElement === document.body) b.focus();
    }, true);
    m.addEventListener('keydown', (e) => {
      const items = [...m.querySelectorAll('[data-new]:not([hidden])')];
      const i = items.indexOf(document.activeElement);
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setNewMenu(false);
        b.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        (e.key === 'Home' ? items[0] : items.at(-1))?.focus();
      } else if (e.key === 'Tab') setNewMenu(false);
    });
  }
  $('#level-btn')?.addEventListener('click', () => void choose(getLevel() === 'expert' ? 'simple' : 'expert', null));
  $('#ap-level')?.addEventListener('change', (e) => void choose(e.target.value, $('#ap-level-note')));
  onLevel((l) => showLevel(l));
  showLevel();
}

/** After a language change: the switch's words. */
export const relabelMainNav = () => showLevel();
