// T209 F (docs/design/T209_POLISH.md): a bare file field shows the browser's own "Choose File / No file
// chosen" in the browser's language, not the app's, and looks unlike every other button. This turns one
// into the app's button ("Choose a file", a data-pick button: web/app.js clicks the hidden field) with
// the picked file's name next to it. The field itself stays in the page with its id, so the code that
// reads `input.files` is unchanged. A page that empties the field fires "change" so the name clears.
// No imports: the page passes its t() (so this file also loads in tests).
const same = (s) => s;

/** Turns one file field into a button and a name; returns { sync } (null when already done or missing). */
export function friendlyFile(input, t = same, doc = document) {
  if (!input || input.dataset.friendly) return null;
  input.dataset.friendly = '1';
  const pick = doc.createElement('button');
  pick.type = 'button';
  pick.className = 'ghost small file-pick-btn';
  pick.dataset.pick = input.id;
  const what = input.getAttribute('aria-label');
  const name = doc.createElement('span');
  name.className = 'muted small file-pick-name';
  const sync = () => {
    pick.textContent = t('Choose a file');
    if (what) pick.setAttribute('aria-label', `${t('Choose a file')}: ${t(what)}`);
    name.textContent = input.files?.[0]?.name ?? t('No file picked yet');
  };
  input.hidden = true;
  input.before(pick, name);
  input.addEventListener('change', sync);
  doc.addEventListener?.('sara-language', sync);
  sync();
  return { sync };
}
