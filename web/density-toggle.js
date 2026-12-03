// T209 F (docs/design/T209_POLISH.md): the developer places (Team, Findings, Evals) get a "Compact"
// switch in their header, so a coder can fit more rows without hunting in Settings. It is the same
// setting as Settings → You → Appearance → Layout (the #ap-density pick-list, saved per device):
// the switch only flips that list and lets its own change handler apply it.
// No imports: app.js passes its t() (so this file also loads in tests).
const same = (s) => s;

/** The places that show the switch. */
export const DENSE_VIEWS = ['#team', '#findings', '#evals'];

/** The density a press switches to. */
export const nextDensity = (now) => (now === 'compact' ? 'comfy' : 'compact');

/** Adds the switch to one place's title; returns { sync } (null when there is no title or it has one). */
export function addDensityToggle(dialog, t = same, doc = document) {
  const h2 = dialog?.querySelector('h2');
  if (!h2 || h2.querySelector('.density-toggle')) return null;
  const b = doc.createElement('button');
  b.type = 'button';
  b.className = 'ghost small density-toggle';
  const sync = () => {
    const on = doc.documentElement.dataset.density === 'compact';
    b.textContent = t('Compact');
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? t('On: rows sit closer, so more fit on the screen. The same as Settings, Appearance, Layout.') : t('Off: comfortable spacing. Turn it on to fit more rows on the screen (Settings, Appearance, Layout).');
  };
  b.addEventListener('click', () => {
    const sel = doc.querySelector('#ap-density');
    if (!sel) return;
    sel.value = nextDensity(doc.documentElement.dataset.density);
    sel.dispatchEvent(new Event('change'));
    sync();
  });
  // At the end of the title row (like the ? tips some titles carry), so the page's layout is unchanged.
  h2.append(b);
  doc.addEventListener?.('sara-language', sync);
  sync();
  return { sync };
}

/** Adds the switch to every developer place (once, at start). */
export function initDensityToggles(t = same, doc = document) {
  for (const sel of DENSE_VIEWS) addDensityToggle(doc.querySelector(sel), t, doc);
}
