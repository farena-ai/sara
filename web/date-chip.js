// T151 (E2, POLISH.md V7): a date field as a chip. The browser's empty date input shows its own
// "mm/dd/yyyy" placeholder next to friendly fields; the chip says "No date" (or the date, in the
// browser's words) and opens the picker. The input stays in the page (hidden, not removed), so the
// form code still reads and resets `input.value`; call `chip.sync()` (or fire "change") after a reset.
// No imports: app.js passes its t() (so this file also loads in tests).
const same = (s) => s;

/**
 * The chip's words for a value ("" → "No date"); `locale` for tests. T172: `yearly` (a birthday kept
 * as a day of the year, the year only a placeholder) shows the day and month alone, never a weekday.
 */
export function dateChipLabel(value, locale, t = same, yearly = false) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''));
  if (!m) return t('No date');
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  if (yearly) return d.toLocaleDateString(locale || [], { month: 'long', day: 'numeric' });
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(locale || [], { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

/**
 * Turns `<input type="date">` into a chip with a clear button; returns { el, sync }. `t`: the app's
 * translate. T172: `o.yearly` (a function, read on every sync) for a day of the year (dateChipLabel);
 * `o.clear: false` for a field that must keep a day (no × button).
 */
export function dateChip(input, t = same, o = {}) {
  if (!input || input.dataset.chip) return null;
  input.dataset.chip = '1';
  const wrap = document.createElement('span');
  wrap.className = 'date-chip';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'date-chip-btn';
  // T209 F: the field's name in the app's language, read when the chip changes (a label set or
  // translated after the chip was made still reads right).
  const nameOf = () => {
    const n = input.getAttribute('aria-label') || input.title;
    return n ? t(n) : t('Date');
  };
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'date-chip-clear';
  clear.textContent = '×';
  clear.setAttribute('aria-label', t('Clear date'));
  input.parentNode.insertBefore(wrap, input);
  wrap.append(btn, clear, input);
  input.classList.add('date-chip-input');
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  const sync = () => {
    // T170: the date in the app's language (the page's lang), not the browser's.
    btn.textContent = dateChipLabel(input.value, globalThis.document?.documentElement?.lang || undefined, t, Boolean(o.yearly?.()));
    btn.setAttribute('aria-label', `${nameOf()}: ${btn.textContent}`);
    wrap.classList.toggle('set', Boolean(input.value));
    clear.hidden = !input.value || o.clear === false;
  };
  btn.addEventListener('click', () => {
    try {
      input.showPicker();
    } catch {
      // Older browsers: focus the (hidden) field so its own picker opens.
      input.focus();
      input.click();
    }
  });
  clear.addEventListener('click', () => {
    input.value = '';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    btn.focus();
  });
  input.addEventListener('change', sync);
  input.addEventListener('input', sync);
  globalThis.document?.addEventListener?.('sara-language', sync);
  sync();
  return { el: wrap, sync };
}
