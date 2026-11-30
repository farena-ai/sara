// T151 (E2, POLISH.md P5/P6): Name and personality in three tabs on the same page: Who she is (name,
// picture, characters, import/share, character file), Personality (starting point, how she talks,
// humour, dials, while you code, staying in character, how she comes across) and Her life. The blocks
// carry data-hc in web/index.html; nothing moves in the DOM, so every id and handler stays as it was.
// The relationship is picked on Relationship only: Personality shows "You two: Close friend · Change".
// A search in Settings shows every tab while it runs.

const KEY = 'sara.hcTab';
export const HC_TABS = ['who', 'personality', 'life'];

/** Which tab a stored or asked-for value means (unknown → the first). */
export function hcTabOf(v) {
  return HC_TABS.includes(v) ? v : 'who';
}

/** Shows one tab of the page (or 'all' while a Settings search runs). */
export function showHcTab(page, tab, { remember = true } = {}) {
  if (!page) return;
  const pick = tab === 'all' ? 'all' : hcTabOf(tab);
  page.dataset.hcShow = pick;
  for (const b of page.querySelectorAll('[data-hc-tab]')) {
    const on = b.dataset.hcTab === pick;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on || (pick === 'all' && b.dataset.hcTab === 'who') ? 0 : -1;
  }
  for (const el of page.querySelectorAll('[data-hc]')) el.hidden = pick !== 'all' && el.dataset.hc !== pick;
  if (remember && pick !== 'all') {
    try {
      localStorage.setItem(KEY, pick);
    } catch {
      /* private mode: the first tab next time */
    }
  }
}

/** The one-line relationship under Personality, from the (hidden) picker's current choice. */
export function syncYouTwo(page) {
  const sel = page?.querySelector('#st-rel');
  const line = page?.querySelector('#hc-you-two');
  if (!sel || !line) return;
  const label = sel.selectedOptions?.[0]?.textContent ?? '';
  line.querySelector('#hc-rel').textContent = label;
  line.hidden = !label;
}

export function initHerTabs(doc = document) {
  const page = doc.querySelector('.settings-page[data-page="her-character"]');
  if (!page || page.dataset.hcReady) return;
  page.dataset.hcReady = '1';
  let saved = 'who';
  try {
    saved = localStorage.getItem(KEY) ?? 'who';
  } catch {
    /* no storage */
  }
  showHcTab(page, saved, { remember: false });
  const tabs = [...page.querySelectorAll('[data-hc-tab]')];
  for (const b of tabs) {
    b.addEventListener('click', () => showHcTab(page, b.dataset.hcTab));
    b.addEventListener('keydown', (e) => {
      const i = tabs.indexOf(b);
      const next = e.key === 'ArrowRight' ? tabs[(i + 1) % tabs.length] : e.key === 'ArrowLeft' ? tabs[(i + tabs.length - 1) % tabs.length] : null;
      if (!next) return;
      e.preventDefault();
      showHcTab(page, next.dataset.hcTab);
      next.focus();
    });
  }
  // P6: the relationship lives on its own page; its picker here stays (hidden) for the studio code.
  const rel = page.querySelector('#st-rel');
  rel?.closest('label')?.setAttribute('hidden', '');
  // app.js fills its options and value when the page loads and calls syncYouTwo then.
  rel?.addEventListener('change', () => syncYouTwo(page));
  const search = doc.querySelector('#settings-search');
  search?.addEventListener('input', () => showHcTab(page, search.value.trim() ? 'all' : saved, { remember: false }));
  for (const b of tabs) b.addEventListener('click', () => (saved = b.dataset.hcTab));
  syncYouTwo(page);
}
