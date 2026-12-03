// T209 F (docs/design/T209_POLISH.md): every keyboard shortcut in one list, in the Help window
// ("Keyboard shortcuts") and on the ? key anywhere outside a text box. Advanced users find the fast
// ways in one place; nothing here adds a key that isn't wired elsewhere (test/t209f-polish.test.ts
// checks that every Alt+ place key in web/app.js is listed). No imports: app.js passes its t().
const same = (s) => s;

const mac = () => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');
const pageLang = () => globalThis.document?.documentElement?.lang ?? 'en';
/** "Ctrl+K" as this computer writes it (⌘K on a Mac; German keyboards say Strg, as the rest of the app does). */
export function keyLabel(k, isMac = mac(), lang = pageLang()) {
  if (isMac) return k.replace(/Ctrl\+/g, '⌘').replace(/Alt\+/g, '⌥').replace(/Shift\+/g, '⇧');
  return lang === 'de' ? k.replace(/Ctrl\+/g, 'Strg+') : k;
}

/** The groups shown, in order: [title, [[keys, what it does], …]]. */
export function keyGroups(t = same) {
  return [
    [t('Anywhere'), [
      ['Ctrl+K', t('Ask or do anything…')],
      ['Ctrl+,', t('Settings')],
      ['Ctrl+\\', t('Fold or open her panel')],
      ['Ctrl+Shift+O', t('New conversation')],
      ['Shift+Esc', t('Back to the message box')],
      ['?', t('Keyboard shortcuts')],
    ]],
    [t('Places'), [
      ['Alt+T', t('Today')],
      ['Alt+P', t('Planner')],
      ['Alt+C', t('Calendar')],
      ['Alt+K', t('Board')],
      ['Alt+M', t('Memory')],
      ['Alt+L', t('Library')],
      ['Alt+B', t('Scrapbook')],
      ['Alt+Y', t('Your story')],
      ['Alt+H', t('Her page')],
      ['Alt+N', t('New conversation')],
      ['Alt+Q', t('Quick capture')],
    ]],
    [t('For coders'), [
      ['Alt+G', t('Team')],
      ['Alt+I', t('Findings')],
      ['Alt+V', t('Evals')],
      ['Alt+Enter', t('While she works: send the other way (now or after this)')],
      ['Ctrl+Enter', t('While she works: interrupt now')],
    ]],
    [t('Calendar'), [
      ['N', t('Add')],
      ['T', t('Go to today')],
      ['M · W · D · A', t('Month, week, day, agenda')],
      ['PageUp · PageDown', t('Back and forward')],
      ['/', t('Search the calendar')],
    ]],
    [t('Board'), [
      ['Space', t('Pick up a card, then drop it')],
      ['← → ↑ ↓', t('Move the picked-up card')],
      ['Esc', t('Put it back')],
    ]],
  ];
}

/** Draws the list into `box` (a definition list per group). */
export function renderKeyList(box, t = same, doc = document) {
  if (!box) return;
  const parts = [];
  for (const [title, rows] of keyGroups(t)) {
    const sec = doc.createElement('section');
    sec.className = 'keys-group';
    const h = doc.createElement('h4');
    h.textContent = title;
    const dl = doc.createElement('dl');
    for (const [keys, what] of rows) {
      const dt = doc.createElement('dt');
      const kbd = doc.createElement('kbd');
      kbd.textContent = keyLabel(keys);
      dt.append(kbd);
      const dd = doc.createElement('dd');
      dd.textContent = what;
      dl.append(dt, dd);
    }
    sec.append(h, dl);
    parts.push(sec);
  }
  box.replaceChildren(...parts);
}

/** True when a key press is the "?" that opens the list (not typed into a box, no window open but Today). */
export function isKeyListKey(e, doc = document) {
  if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey) return false;
  const tgt = e.target;
  if (tgt && (tgt.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tgt.tagName ?? ''))) return false;
  return !doc.querySelector('dialog[open]:not(#today)');
}

/** Wires the Help window's list and the ? key; `openHelp()` opens the Help window. */
export function initKeyList({ openHelp, t = same }) {
  const box = document.querySelector('#hm-keys');
  renderKeyList(box, t);
  document.addEventListener('sara-language', () => renderKeyList(box, t));
  document.addEventListener('keydown', (e) => {
    if (!isKeyListKey(e)) return;
    e.preventDefault();
    openHelp();
    setTimeout(() => {
      const h = document.querySelector('#hm-keys-h');
      h?.scrollIntoView({ block: 'start' });
      h?.focus?.();
    }, 60);
  });
}
