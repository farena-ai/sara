// T95: the Calendar. A view over the chat column like Today (not a window: the sidebar, her panel and the
// phone's bottom bar stay). Everything she knows is coming up, from one answer (GET /api/calendar,
// src/calendar-view.ts): her calendars and the ones shared with her, to-dos, reminders, bills, birthdays
// and dates, leave-by times, her plans, packages, trips and the family calendar, with the person's work
// and sleep hours behind the week and day grids. Month, week, day and agenda; the legend at the bottom
// shows each kind's colour and hides or shows it (saved on this device). Click a day to add, an item to
// see it, change it or remove it; drag to move (with Undo). Every change goes through the existing routes
// and her calendar tools, so Today and Planner follow. Pure helpers: web/calendar-logic.js.
// Every value from the server is set as text (nothing becomes markup).
import { currentLang, locale, t } from './naming.js';
import { icon } from './icons.js';
import * as L from './calendar-logic.js';
import * as Hol from './calendar-holidays.js';
import { dateChip } from './date-chip.js';
import { openDayRecall } from './day-recall.js';

let ctx = null;
const st = { view: 'month', anchor: '', data: null, results: null, q: '', hidden: new Set(), agendaDays: 30, focusDay: '', undo: null, drag: null, seq: 0, wide: true };
const HIDDEN_KEY = 'sara.calHidden';
const VIEW_KEY = 'sara.calView';
const HOL_KEY = 'sara.calHolidays';
const REG_KEY = 'sara.calHolRegion';
const HOUR_PX = 44;

const $ = (s) => document.querySelector(s);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = text;
  return e;
}
function btn(cls, text, onClick, title) {
  const b = el('button', cls, text);
  b.type = 'button';
  if (title) b.title = title;
  if (onClick) b.addEventListener('click', onClick);
  return b;
}
const store = {
  get(k) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode */
    }
  },
};
const tz = () => st.data?.timeZone || undefined;
const todayDay = () => st.data?.today || L.dayKey(Date.now(), tz());
const weekStart = () => L.weekStartFor(locale());

// ---------- words ----------

/** The legend's names (literal t() calls, so the extractor finds them). */
function kindWords() {
  return { event: t('Events'), task: t('To-dos'), reminder: t('Reminders'), bill: t('Bills'), date: t('Birthdays and dates'), holiday: t('Holidays'), leave: t('Leave by'), plan: t('Her plans'), package: t('Packages'), trip: t('Trips'), family: t('Family'), block: t('Plan my day') };
}
function kindOne(k) {
  return { event: t('Event'), task: t('To-do'), reminder: t('Reminder'), bill: t('Bill'), date: t('Birthday or date'), holiday: t('Holiday'), leave: t('Leave by'), plan: t('Her plan'), package: t('Package'), trip: t('Trip'), family: t('Family event'), block: t('Time block'), 'all day': t('all day') }[k] ?? k;
}
const fmt = (o) => {
  try {
    return new Intl.DateTimeFormat(locale(), { timeZone: tz(), ...o });
  } catch {
    return new Intl.DateTimeFormat(locale(), o);
  }
};
const timeOf = (iso) => fmt({ hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
/** A day's words; days are dates, so they are read in UTC at noon (never a day off). */
const dayWords = (day, o) => new Date(`${day}T12:00:00Z`).toLocaleDateString(locale(), { timeZone: 'UTC', ...o });
const hourWords = (h) => new Date(Date.UTC(2000, 0, 1, h)).toLocaleTimeString(locale(), { timeZone: 'UTC', hour: 'numeric' });
const money = (cents) => (cents === null || cents === undefined ? '' : new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD' }).format(cents / 100));

/** When an item is, in words ("Tue 3 Dec, 9:00 AM – 10:00 AM", "All day"). */
function whenText(x) {
  const [a, b] = L.itemDays(x, tz());
  if (x.allDay) {
    const one = dayWords(a, { weekday: 'short', month: 'short', day: 'numeric' });
    return a === b ? t('{day}, all day', { day: one }) : `${one} – ${dayWords(b, { weekday: 'short', month: 'short', day: 'numeric' })}`;
  }
  const day = dayWords(a, { weekday: 'short', month: 'short', day: 'numeric' });
  if (!x.end) return `${day}, ${timeOf(x.start)}`;
  return a === b ? `${day}, ${timeOf(x.start)} – ${timeOf(x.end)}` : `${day}, ${timeOf(x.start)} – ${dayWords(b, { weekday: 'short', month: 'short', day: 'numeric' })}, ${timeOf(x.end)}`;
}
/** Server words (sources, read-only reasons) are English with a translation key; names stay as they are. */
const said = (s) => (s ? t(s) : '');

// ---------- loading ----------

const shown = () => withHolidays(st.data?.items ?? [], st.data?.from, st.data?.to).filter((x) => !st.hidden.has(x.kind));

// ---------- holidays (T102: worked out here, web/calendar-holidays.js) ----------

/** The browser's languages, for "Automatic" when the time zone says nothing. */
const browserLocales = () => [...(navigator.languages ?? []), navigator.language].filter(Boolean);
/** The country this device shows holidays for ('' for none). */
const holidayCountry = () => Hol.holidayPlace(Hol.holidayChoice(store.get(HOL_KEY)), tz(), browserLocales());
/** T150: the place, with the region picked for that country ("DE-BY"), else the country. */
const holidayPlace = () => {
  const c = holidayCountry();
  return c ? Hol.regionChoice(store.get(REG_KEY), c) || c : '';
};
/** A region's name: its own language's when the app speaks it ("Bayern"), else English. */
function regionName(code) {
  const country = Hol.regionCountry(code);
  const r = Hol.regionsOf(country).find((x) => x.code === code);
  if (!r) return '';
  return r.local && Hol.HOLIDAY_PLACES.find((p) => p.code === country)?.lang === currentLang() ? r.local : r.en;
}
/** A place's name in the app's language ("United States", "United Kingdom (Scotland)", "Germany (Bavaria)"). */
function placeName(code) {
  if (Hol.regionCountry(code)) return `${placeName(Hol.regionCountry(code))} (${regionName(code)})`;
  const p = Hol.HOLIDAY_PLACES.find((x) => x.code === code);
  if (!p) return '';
  let name = p.region;
  try {
    name = new Intl.DisplayNames([locale()], { type: 'region' }).of(p.region) ?? p.region;
  } catch {
    /* older browsers: the code */
  }
  const part = { 'England and Wales': t('England and Wales'), Scotland: t('Scotland'), 'Northern Ireland': t('Northern Ireland') }[p.part];
  return part ? `${name} (${part})` : name;
}
const holCache = { key: '', items: [] };
/** The items plus the holidays of this device's place between two days. */
function withHolidays(items, from, to) {
  const place = holidayPlace();
  if (!place || !from || !to) return items;
  const key = `${place}|${from}|${to}|${currentLang()}`;
  if (holCache.key !== key) {
    holCache.key = key;
    holCache.items = Hol.holidayItems(place, from, to, {
      lang: currentLang(),
      words: {
        observed: (name, style) => (style === 'observed' ? t('{name} (observed)', { name }) : t('{name} (substitute day)', { name })),
        source: placeName(place),
        readOnly: t('Public holidays are worked out on this device. Pick the country under the calendar.'),
      },
    });
  }
  return [...items, ...holCache.items];
}

async function load({ fresh = false } = {}) {
  if (!st.anchor) st.anchor = st.view === 'month' ? `${todayDay().slice(0, 7)}-01` : todayDay();
  const { from, to } = L.rangeFor(st.view, st.anchor, weekStart(), st.agendaDays);
  const seq = ++st.seq;
  $('#cal-status').textContent = st.data ? '' : t('Loading…');
  try {
    const d = await ctx.api(`/calendar?from=${from}&to=${to}${fresh ? '&fresh=1' : ''}`);
    if (seq !== st.seq) return;
    const first = !st.data;
    st.data = d;
    if (first && !st.anchorSet) {
      // The first answer says what today is in her time zone (the browser's may be another day).
      st.anchorSet = true;
      const want = st.view === 'month' ? `${d.today.slice(0, 7)}-01` : d.today;
      st.focusDay = d.today;
      if (want !== st.anchor) {
        st.anchor = want;
        return void load();
      }
    }
    st.focusDay ||= d.today;
    $('#cal-status').textContent = '';
    render();
  } catch (err) {
    if (seq !== st.seq) return;
    $('#cal-status').textContent = err.message;
  }
}

// ---------- the frame ----------

function headLabel() {
  const a = st.anchor;
  if (st.results) return t('Search');
  if (st.view === 'month') return dayWords(a, { month: 'long', year: 'numeric' });
  if (st.view === 'day') return dayWords(a, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const { from, to } = L.rangeFor(st.view, a, weekStart(), st.agendaDays);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${dayWords(from, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) })} – ${dayWords(to, { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

function render() {
  if (!st.data) return;
  const body = $('#cal-body');
  st.wide = !L.isPhone(body.clientWidth || window.innerWidth);
  $('#cal-label').textContent = headLabel();
  for (const b of document.querySelectorAll('[data-cal-view]')) b.setAttribute('aria-pressed', String(!st.results && b.dataset.calView === st.view));
  document.documentElement.dataset.calView = st.view;
  renderLegend();
  renderTrouble();
  body.replaceChildren();
  body.dataset.view = st.results ? 'search' : st.view;
  if (st.results) body.append(searchView());
  else if (st.view === 'month') body.append(monthView());
  else if (st.view === 'agenda') body.append(agendaView(shown(), { from: st.anchor, more: true }));
  else body.append(gridView(st.view === 'week' ? Array.from({ length: 7 }, (_, i) => L.addDays(L.rangeFor('week', st.anchor, weekStart()).from, i)) : [st.anchor]));
  if (st.view === 'week' || st.view === 'day') scrollGrid();
}

function renderLegend() {
  const box = $('#cal-legend');
  box.replaceChildren();
  const words = kindWords();
  const present = new Set(withHolidays(st.data?.items ?? [], st.data?.from, st.data?.to).map((x) => x.kind));
  const place = holidayPlace();
  for (const k of L.KINDS) {
    if (k === 'holiday' && !place) {
      box.append(...holidayPicker(''));
      continue;
    }
    const on = !st.hidden.has(k);
    const b = btn(`cal-chip k-${k}${present.has(k) ? '' : ' cal-chip-none'}`, '', () => {
      if (st.hidden.has(k)) st.hidden.delete(k);
      else st.hidden.add(k);
      store.set(HIDDEN_KEY, JSON.stringify([...st.hidden]));
      render();
      $(`#cal-legend .k-${k}`)?.focus();
    });
    b.setAttribute('aria-pressed', String(on));
    b.append(el('i', 'cal-swatch'), el('span', '', words[k]));
    b.title = on ? t('Hide {kind}', { kind: words[k] }) : t('Show {kind}', { kind: words[k] });
    box.append(b);
    if (k === 'holiday') box.append(...holidayPicker(place));
  }
}

/** Which country's public holidays show (this device): Automatic, None or a country; then its region (T150). */
function holidayPicker(place) {
  const choice = Hol.holidayChoice(store.get(HOL_KEY));
  const wrap = el('label', `cal-hol${place ? '' : ' is-none'}`);
  const sel = el('select', 'cal-hol-pick');
  const auto = Hol.autoPlace(tz(), browserLocales());
  const opt = (value, text) => {
    const o = el('option', '', text);
    o.value = value;
    o.dataset.raw = '';
    return o;
  };
  sel.append(opt('auto', auto ? t('Automatic: {place}', { place: placeName(auto) }) : t('Automatic: none here')), opt('none', t('None')));
  for (const p of Hol.HOLIDAY_PLACES) sel.append(opt(p.code, placeName(p.code)));
  sel.value = choice;
  sel.title = t('Public holidays to show: worked out on this device, nothing is looked up.');
  sel.setAttribute('aria-label', t('Holidays from'));
  sel.addEventListener('change', () => {
    store.set(HOL_KEY, sel.value);
    render();
    $('#cal-legend .cal-hol-pick')?.focus();
  });
  if (!place) wrap.append(el('i', 'cal-swatch k-holiday'), el('span', 'cal-hol-l', t('Holidays')));
  wrap.append(sel);
  const country = holidayCountry();
  const regions = Hol.regionsOf(country);
  if (!regions.length) return [wrap];
  // The country's states, provinces or Länder: their own days are added to the country's.
  const rwrap = el('label', 'cal-hol');
  const rsel = el('select', 'cal-hol-pick cal-hol-region');
  rsel.append(opt('', t('Whole country')));
  for (const r of [...regions].sort((a, b) => regionName(a.code).localeCompare(regionName(b.code), locale()))) rsel.append(opt(r.code, regionName(r.code)));
  rsel.value = Hol.regionChoice(store.get(REG_KEY), country);
  rsel.title = t('Your state, province or region adds its own public holidays to the country’s.');
  rsel.setAttribute('aria-label', t('Region for holidays'));
  rsel.addEventListener('change', () => {
    store.set(REG_KEY, rsel.value);
    render();
    $('#cal-legend .cal-hol-region')?.focus();
  });
  rwrap.append(rsel);
  return [wrap, rwrap];
}

function renderTrouble() {
  const box = $('#cal-trouble');
  const bad = (st.data?.calendars ?? []).filter((c) => c.error);
  box.hidden = !bad.length;
  box.replaceChildren(...bad.map((c) => el('p', '', t('Couldn’t read {name}: {error}', { name: c.name, error: c.error }))));
}

// ---------- one item ----------

function chip(x, { time = true, bar = false } = {}) {
  const b = btn(`cal-item k-${x.kind}${bar ? ' cal-bar' : ''}${x.done ? ' is-done' : ''}${x.overdue ? ' is-late' : ''}${st.clash?.has(x.id) ? ' is-clash' : ''}${x.series ? ' is-series' : ''}${x.kind === 'block' && x.status === 'draft' ? ' is-draft' : ''}`, '', (e) => {
    e.stopPropagation();
    openItem(x);
  });
  b.dataset.id = x.id;
  if (time && !x.allDay && !bar) b.append(el('span', 'cal-time', timeOf(x.start)));
  const name = el('span', 'cal-name', x.kind === 'bill' && x.amountCents !== null && x.amountCents !== undefined ? `${x.title} · ${money(x.amountCents)}` : x.title);
  name.dataset.raw = '';
  b.append(name);
  if (st.clash?.has(x.id)) b.append(el('span', 'cal-flag', '!'));
  b.title = `${kindOne(x.kind)} · ${whenText(x)} · ${x.title}${st.clash?.has(x.id) ? ` · ${t('Overlaps another event')}` : ''}`;
  b.setAttribute('aria-label', b.title);
  if (x.can?.move) {
    b.draggable = true;
    b.addEventListener('dragstart', (e) => {
      st.drag = x;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', x.id);
      b.classList.add('is-dragging');
    });
    b.addEventListener('dragend', () => {
      st.drag = null;
      b.classList.remove('is-dragging');
      for (const n of document.querySelectorAll('.cal-drop')) n.classList.remove('cal-drop');
    });
    // Touch screens: hold, then drag (T102, below).
    b.addEventListener('touchstart', (e) => touchStart(e, x, b), { passive: true });
  }
  return b;
}

/** Drop places by node, for touch drag (which finds them by where the finger is). */
const zones = new WeakMap();
/** A place items can be dropped on: a day (and, in the grids, a time from where it lands). */
function dropZone(node, day, timeAt) {
  node.classList.add('cal-dz');
  zones.set(node, { day, timeAt });
  node.addEventListener('dragover', (e) => {
    if (!st.drag) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    node.classList.add('cal-drop');
  });
  node.addEventListener('dragleave', () => node.classList.remove('cal-drop'));
  node.addEventListener('drop', (e) => {
    e.preventDefault();
    node.classList.remove('cal-drop');
    const x = st.drag;
    st.drag = null;
    if (!x) return;
    const minutes = timeAt && !x.allDay ? timeAt(e) : undefined;
    void move(x, day, minutes);
  });
}

// ---------- month ----------

function monthView() {
  const y = Number(st.anchor.slice(0, 4));
  const m = Number(st.anchor.slice(5, 7));
  const weeks = L.monthGrid(y, m, weekStart());
  const items = shown();
  const days = L.byDay(items, tz());
  st.clash = L.conflicts(items);
  const wrap = el('div', `cal-month${st.wide ? '' : ' is-compact'}`);
  wrap.setAttribute('role', 'grid');
  wrap.setAttribute('aria-label', dayWords(st.anchor, { month: 'long', year: 'numeric' }));
  wrap.style.setProperty('--cal-weeks', String(weeks.length));
  const head = el('div', 'cal-wdays');
  head.setAttribute('role', 'row');
  for (const d of weeks[0]) {
    const h = el('span', 'cal-wday', dayWords(d, { weekday: st.wide ? 'short' : 'narrow' }));
    h.setAttribute('role', 'columnheader');
    h.setAttribute('aria-label', dayWords(d, { weekday: 'long' }));
    head.append(h);
  }
  wrap.append(head);
  // As many lines as a week row has room for (bars first, then the day's own items, then "+n more").
  const bodyH = $('#cal-body')?.clientHeight || 600;
  const rowH = Math.max(96, (bodyH - 36) / weeks.length);
  const lines = Math.max(2, Math.floor((rowH - 34) / 22));
  const lanesMax = st.wide ? Math.min(3, lines - 1) : 0;
  if (!weeks.flat().includes(st.focusDay)) st.focusDay = weeks.flat().includes(todayDay()) ? todayDay() : `${st.anchor.slice(0, 7)}-01`;
  for (const week of weeks) {
    const row = el('div', 'cal-wk');
    row.setAttribute('role', 'row');
    const bars = st.wide ? L.layoutBars(items, week, tz()) : [];
    const shownBars = bars.filter((b) => b.lane < lanesMax);
    const lanes = shownBars.reduce((n, b) => Math.max(n, b.lane + 1), 0);
    row.style.gridTemplateRows = `30px ${'22px '.repeat(lanes)}minmax(0, 1fr)`;
    week.forEach((day, i) => {
      const list = days.get(day) ?? [];
      const cell = el('div', 'cal-cell');
      cell.setAttribute('role', 'gridcell');
      cell.dataset.day = day;
      cell.dataset.busy = String(L.busyLevel(list));
      cell.style.gridColumn = String(i + 1);
      if (day.slice(5, 7) !== st.anchor.slice(5, 7)) cell.classList.add('is-other');
      if (day === todayDay()) {
        cell.classList.add('is-today');
        cell.setAttribute('aria-current', 'date');
      }
      if (day < todayDay()) cell.classList.add('is-past');
      cell.tabIndex = day === st.focusDay ? 0 : -1;
      const full = dayWords(day, { weekday: 'long', month: 'long', day: 'numeric' });
      cell.setAttribute('aria-label', list.length === 1 ? t('{day}: 1 thing', { day: full }) : list.length ? t('{day}: {n} things', { day: full, n: list.length }) : full);
      const num = btn('cal-dnum', String(Number(day.slice(8))), (e) => {
        e.stopPropagation();
        if (!st.wide) return openDay(day);
        setView('day', day);
      }, t('Open {day}', { day: full }));
      num.tabIndex = -1;
      cell.append(num);
      cell.addEventListener('click', () => (st.wide ? openAdd({ day }) : openDay(day)));
      cell.addEventListener('focus', () => (st.focusDay = day));
      dropZone(cell, day);
      if (!st.wide) {
        const dots = el('span', 'cal-dots');
        for (const x of list.slice(0, 4)) dots.append(el('i', `cal-dot k-${x.kind}`));
        if (list.length > 4) dots.append(el('span', 'cal-dot-more', '+'));
        cell.append(dots);
      }
      row.append(cell);
      if (!st.wide) return;
      // Timed items and the bars that didn't fit, under the bars.
      const singles = list.filter((x) => !L.isBar(x, tz()));
      const hiddenBars = bars.filter((b) => b.lane >= lanesMax && b.col <= i && b.col + b.span > i).length;
      const room = Math.max(1, lines - lanes);
      const box = el('div', 'cal-list');
      box.style.gridColumn = String(i + 1);
      box.style.gridRow = String(lanes + 2);
      const fit = singles.length + hiddenBars > room ? room - 1 : room;
      for (const x of singles.slice(0, fit)) box.append(chip(x));
      const left = singles.length - Math.min(fit, singles.length) + hiddenBars;
      if (left > 0)
        box.append(btn('cal-more-n', t('+{n} more', { n: left }), (e) => {
          e.stopPropagation();
          openDay(day);
        }));
      row.append(box);
    });
    for (const b of shownBars) {
      const c = chip(b.item, { bar: true });
      c.style.gridColumn = `${b.col + 1} / span ${b.span}`;
      c.style.gridRow = String(b.lane + 2);
      if (b.cutStart) c.classList.add('cut-start');
      if (b.cutEnd) c.classList.add('cut-end');
      row.append(c);
    }
    wrap.append(row);
  }
  wrap.addEventListener('keydown', monthKeys);
  return wrap;
}

function monthKeys(e) {
  const cell = e.target.closest?.('.cal-cell');
  if (!cell) return;
  const day = cell.dataset.day;
  const go = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
  let next = null;
  if (go) next = L.addDays(day, go);
  else if (e.key === 'Home') next = L.startOfWeek(day, weekStart());
  else if (e.key === 'End') next = L.addDays(L.startOfWeek(day, weekStart()), 6);
  else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    return openDay(day);
  } else return;
  e.preventDefault();
  focusDayCell(next);
}
function focusDayCell(day) {
  st.focusDay = day;
  const cell = document.querySelector(`#cal-body .cal-cell[data-day="${day}"]`);
  if (cell) {
    for (const c of document.querySelectorAll('#cal-body .cal-cell')) c.tabIndex = c === cell ? 0 : -1;
    cell.focus();
    return;
  }
  st.anchor = `${day.slice(0, 7)}-01`;
  st.anchorSet = true;
  void load().then(() => document.querySelector(`#cal-body .cal-cell[data-day="${day}"]`)?.focus());
}

// ---------- week and day ----------

function gridView(days) {
  const items = shown();
  st.clash = L.conflicts(items);
  const by = L.byDay(items, tz());
  const wrap = el('div', `cal-gridview cal-n${days.length}`);
  wrap.style.setProperty('--cal-cols', String(days.length));
  wrap.style.setProperty('--cal-hour', `${HOUR_PX}px`);
  // Day names.
  const head = el('div', 'cal-ghead');
  head.append(el('span', 'cal-gutter'));
  for (const d of days) {
    const h = btn(`cal-gday${d === todayDay() ? ' is-today' : ''}`, '', () => (days.length > 1 ? setView('day', d) : openAdd({ day: d })));
    h.append(el('span', 'cal-gday-w', dayWords(d, { weekday: days.length > 1 ? 'short' : 'long' })), el('strong', 'cal-gday-n', String(Number(d.slice(8)))));
    h.title = days.length > 1 ? t('Open {day}', { day: dayWords(d, { weekday: 'long', month: 'long', day: 'numeric' }) }) : t('Add on {day}', { day: dayWords(d, { weekday: 'long', month: 'long', day: 'numeric' }) });
    if (d === todayDay()) h.setAttribute('aria-current', 'date');
    head.append(h);
  }
  wrap.append(head);
  // All day: bars over the days.
  const bars = L.layoutBars(items, days, tz());
  const lanes = bars.reduce((n, b) => Math.max(n, b.lane + 1), 0);
  const all = el('div', 'cal-allday');
  all.style.gridTemplateRows = `repeat(${Math.max(1, lanes)}, 22px)`;
  const lbl = el('span', 'cal-gutter cal-allday-h', t('All day'));
  all.append(lbl);
  days.forEach((d, i) => {
    const slot = el('div', 'cal-allday-slot');
    slot.style.gridColumn = String(i + 2);
    slot.style.gridRow = `1 / span ${Math.max(1, lanes)}`;
    slot.addEventListener('click', () => openAdd({ day: d, allDay: true }));
    dropZone(slot, d);
    all.append(slot);
  });
  for (const b of bars) {
    const c = chip(b.item, { bar: true });
    c.style.gridColumn = `${b.col + 2} / span ${b.span}`;
    c.style.gridRow = String(b.lane + 1);
    if (b.cutStart) c.classList.add('cut-start');
    if (b.cutEnd) c.classList.add('cut-end');
    all.append(c);
  }
  wrap.append(all);
  // The hours.
  const scroll = el('div', 'cal-gscroll');
  const grid = el('div', 'cal-grid');
  const gut = el('div', 'cal-gutter cal-hours');
  for (let h = 1; h < 24; h++) {
    const s = el('span', 'cal-hour', hourWords(h));
    s.style.top = `${h * HOUR_PX}px`;
    gut.append(s);
  }
  grid.append(gut);
  const now = Date.now();
  days.forEach((d) => {
    const col = el('div', `cal-col${d === todayDay() ? ' is-today' : ''}`);
    col.dataset.day = d;
    const at = (e) => L.snapMinutes(e.clientY - col.getBoundingClientRect().top, HOUR_PX);
    col.addEventListener('click', (e) => {
      if (e.target !== col && !e.target.classList?.contains('cal-block')) return;
      const min = Math.floor(at(e) / 30) * 30;
      openAdd({ day: d, minutes: min });
    });
    dropZone(col, d, at);
    // Your day: work and sleep as quiet bands.
    for (const b of st.data.blocks ?? []) {
      const bx = { start: b.start, end: b.end, allDay: false };
      const [a, z] = L.itemDays(bx, tz());
      if (d < a || d > z) continue;
      const [top, bottom] = L.spanInDay(bx, d, tz());
      const band = el('div', `cal-block b-${b.kind}`);
      band.style.top = `${(top / 60) * HOUR_PX}px`;
      band.style.height = `${((bottom - top) / 60) * HOUR_PX}px`;
      band.title = b.kind === 'work' ? t('Work hours (Your day)') : t('Sleep hours (Your day)');
      if (bottom - top >= 60) band.append(el('span', 'cal-block-l', b.kind === 'work' ? t('Work') : t('Sleep')));
      col.append(band);
    }
    for (const r of L.timedColumns((by.get(d) ?? []).filter((x) => !L.isBar(x, tz())), d, tz())) {
      const c = chip(r.item, { time: true });
      c.classList.add('cal-ev');
      c.style.top = `${(r.top / 60) * HOUR_PX}px`;
      c.style.height = `${Math.max(18, ((r.bottom - r.top) / 60) * HOUR_PX - 2)}px`;
      c.style.left = `calc(${(r.col / r.cols) * 100}% + 2px)`;
      c.style.width = `calc(${100 / r.cols}% - 4px)`;
      if (r.bottom - r.top < 45) c.classList.add('is-short');
      else if (r.item.end) c.querySelector('.cal-time').textContent = `${timeOf(r.item.start)} – ${timeOf(r.item.end)}`;
      col.append(c);
    }
    if (d === L.dayKey(now, tz())) {
      const line = el('div', 'cal-now');
      line.style.top = `${(L.minutesIn(new Date(now).toISOString(), tz()) / 60) * HOUR_PX}px`;
      line.setAttribute('aria-hidden', 'true');
      col.append(line);
    }
    grid.append(col);
  });
  scroll.append(grid);
  wrap.append(scroll);
  return wrap;
}
function scrollGrid() {
  const sc = document.querySelector('#cal-body .cal-gscroll');
  if (!sc) return;
  const items = [...sc.querySelectorAll('.cal-ev')].map((n) => parseFloat(n.style.top)).filter(Number.isFinite);
  const nowLine = sc.querySelector('.cal-now');
  // The now line (with two hours before it), else the first item, but never past 7 AM; a little room above the hour label.
  const target = nowLine ? parseFloat(nowLine.style.top) - 2 * HOUR_PX : items.length ? Math.min(...items) - HOUR_PX / 2 : 7 * HOUR_PX;
  sc.scrollTop = Math.max(0, Math.min(target, 7 * HOUR_PX) - 12);
}

// ---------- touch drag (T102): hold an item, then drag it to another day or time ----------
// A finger that moves before the hold is a scroll (nothing happens). After the hold the item lifts: a
// copy follows the finger, the day (and, in the grids, the time) under it is marked, and the view scrolls
// at its edges. Letting go moves it with the same Undo as the mouse. The Move field in the item's sheet
// stays the other way (and the phone month, which shows dots, uses it).

let touch = null;
const clock = () => performance.now();
function touchStart(e, x, node) {
  if (touch) cancelTouch();
  if (e.touches.length !== 1) return;
  const p = e.touches[0];
  // The browser's own long-press drag would take the touch away.
  node.draggable = false;
  touch = { s: L.press(null, { type: 'down', x: p.clientX, y: p.clientY, t: clock() }), item: x, node, ghost: null, zone: null, mark: null, raf: 0 };
  touch.timer = setTimeout(() => {
    if (!touch) return;
    touch.s = L.press(touch.s, { type: 'hold', t: clock() });
    if (touch.s.phase === 'lifted') lift();
  }, L.HOLD_MS);
}
function lift() {
  const t0 = touch;
  const r = t0.node.getBoundingClientRect();
  t0.dx = Math.min(t0.s.x - r.left, 120);
  t0.dy = Math.min(t0.s.y - r.top, 40);
  const g = t0.node.cloneNode(true);
  g.removeAttribute('id');
  g.className = `${t0.node.className} cal-ghost`;
  g.setAttribute('aria-hidden', 'true');
  g.style.cssText = `left:${r.left}px;top:${r.top}px;width:${Math.min(Math.max(r.width, 120), 240)}px;height:${Math.min(r.height, 80)}px`;
  document.body.append(g);
  t0.ghost = g;
  t0.timeText = g.querySelector('.cal-time')?.textContent ?? '';
  t0.node.classList.add('is-lifted');
  document.documentElement.classList.add('cal-touch-drag');
  try {
    navigator.vibrate?.(12);
  } catch {
    /* no vibration */
  }
  $('#cal-status').textContent = t('Drag to another day, then let go.');
  follow();
  const loop = () => {
    if (touch !== t0) return;
    const sc = scroller();
    if (sc) {
      const rr = sc.getBoundingClientRect();
      const v = L.edgeSpeed(t0.s.y, rr.top, rr.bottom);
      if ((v < 0 && sc.scrollTop > 0) || (v > 0 && sc.scrollTop + sc.clientHeight < sc.scrollHeight)) {
        sc.scrollTop += v;
        follow();
      }
    }
    t0.raf = requestAnimationFrame(loop);
  };
  t0.raf = requestAnimationFrame(loop);
}
/** The part of the view that scrolls under the finger: the hours in the grids, else the body. */
const scroller = () => document.querySelector('#cal-body .cal-gscroll') ?? $('#cal-body');
/** Moves the copy and marks the drop place under the finger (with the time, in the grids). */
function follow() {
  const t0 = touch;
  t0.ghost.style.left = `${t0.s.x - t0.dx}px`;
  t0.ghost.style.top = `${t0.s.y - t0.dy}px`;
  const list = [];
  for (const n of document.querySelectorAll('#cal-body .cal-dz')) {
    const r = n.getBoundingClientRect();
    // Only the part that shows (the hours scroll under the all-day row).
    const clip = (n.closest('.cal-gscroll') ?? $('#cal-body')).getBoundingClientRect();
    list.push({ n, rect: { left: Math.max(r.left, clip.left), right: Math.min(r.right, clip.right), top: Math.max(r.top, clip.top), bottom: Math.min(r.bottom, clip.bottom) } });
  }
  const z = L.pickZone(list, t0.s.x, t0.s.y);
  const info = z ? zones.get(z.n) : null;
  // In the grids the copy's top edge is the new start.
  const minutes = info?.timeAt && !t0.item.allDay ? L.snapMinutes(t0.s.y - t0.dy - z.n.getBoundingClientRect().top, HOUR_PX) : undefined;
  if (t0.zone?.n !== z?.n) {
    t0.zone?.n.classList.remove('cal-drop');
    z?.n.classList.add('cal-drop');
  }
  t0.zone = z && info ? { n: z.n, day: info.day, minutes } : null;
  const time = t0.ghost.querySelector('.cal-time');
  if (minutes === undefined) {
    t0.mark?.remove();
    t0.mark = null;
    if (time) time.textContent = t0.timeText;
    return;
  }
  const words = new Date(Date.UTC(2000, 0, 1, Math.floor(minutes / 60), minutes % 60)).toLocaleTimeString(locale(), { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' });
  // The copy says where it lands.
  if (time) time.textContent = words;
  if (!t0.mark || t0.mark.parentNode !== z.n) {
    t0.mark?.remove();
    t0.mark = el('div', 'cal-drop-at');
    t0.mark.setAttribute('aria-hidden', 'true');
    t0.mark.append(el('span', ''));
    z.n.append(t0.mark);
  }
  t0.mark.style.top = `${(minutes / 60) * HOUR_PX}px`;
  t0.mark.firstChild.textContent = words;
}
function endTouch() {
  const t0 = touch;
  touch = null;
  if (!t0) return null;
  clearTimeout(t0.timer);
  cancelAnimationFrame(t0.raf);
  t0.node.draggable = true;
  t0.node.classList.remove('is-lifted');
  t0.ghost?.remove();
  t0.mark?.remove();
  t0.zone?.n.classList.remove('cal-drop');
  document.documentElement.classList.remove('cal-touch-drag');
  if (t0.ghost) $('#cal-status').textContent = '';
  return t0;
}
const cancelTouch = () => void endTouch();
function onTouchMove(e) {
  if (!touch) return;
  if (e.touches.length !== 1) return cancelTouch();
  const p = e.touches[0];
  touch.s = L.press(touch.s, { type: 'move', x: p.clientX, y: p.clientY, t: clock() });
  if (touch.s.phase === 'cancelled') return cancelTouch();
  if (touch.s.phase !== 'lifted' || !touch.ghost) return;
  // Lifted: the finger drags the item, not the page.
  if (e.cancelable) e.preventDefault();
  follow();
}
function onTouchEnd(e) {
  if (!touch) return;
  const lifted = touch.s.phase === 'lifted' && Boolean(touch.ghost);
  const t0 = endTouch();
  if (!lifted) return;
  // No click after a drop (the item's sheet would open).
  if (e.cancelable) e.preventDefault();
  if (t0.zone) void move(t0.item, t0.zone.day, t0.zone.minutes);
}

// ---------- agenda and search ----------

function agendaView(items, { from, more = false, empty } = {}) {
  st.clash = L.conflicts(items);
  const wrap = el('div', 'cal-agenda');
  const by = L.byDay(items, tz());
  const keys = [...by.keys()].filter((d) => !from || d >= from).sort();
  if (!keys.length) wrap.append(el('p', 'muted cal-empty', empty ?? t('Nothing on the calendar in these days.')));
  for (const day of keys) {
    const sec = el('section', `cal-aday${day === todayDay() ? ' is-today' : ''}`);
    const h = el('h3', 'cal-aday-h');
    const date = btn('cal-aday-date', '', () => setView('day', day));
    date.append(el('strong', 'cal-aday-n', String(Number(day.slice(8)))), el('span', '', dayWords(day, { weekday: 'long' })), el('span', 'cal-aday-m', dayWords(day, { month: 'long', ...(day.slice(0, 4) !== todayDay().slice(0, 4) ? { year: 'numeric' } : {}) })));
    if (day === todayDay()) date.append(el('span', 'cal-pill', t('Today')));
    h.append(date, btn('ghost small cal-icon cal-aday-add', '', () => openAdd({ day }), t('Add on {day}', { day: dayWords(day, { weekday: 'long', month: 'long', day: 'numeric' }) })));
    h.lastChild.append(icon('plus') ?? el('span', '', '+'));
    h.lastChild.setAttribute('aria-label', h.lastChild.title);
    sec.append(h);
    const ul = el('ul', 'cal-alist');
    for (const x of by.get(day)) {
      const li = el('li', '');
      const row = chip(x, { time: false });
      row.classList.add('cal-arow');
      const when = el('span', 'cal-awhen', x.allDay ? t('All day') : x.end && L.dayKey(x.end, tz()) === day ? `${timeOf(x.start)} – ${timeOf(x.end)}` : L.dayKey(x.start, tz()) === day ? timeOf(x.start) : t('All day'));
      row.prepend(when);
      const src = el('span', 'cal-asrc', [kindOne(x.kind), x.source && x.kind === 'event' ? x.source : said(x.source), x.location].filter(Boolean).join(' · '));
      src.dataset.raw = '';
      row.append(src);
      dropZone(li, day);
      li.append(row);
      ul.append(li);
    }
    sec.append(ul);
    wrap.append(sec);
  }
  if (more)
    wrap.append(btn('ghost small cal-agenda-more', t('Show {n} more days', { n: 30 }), () => {
      st.agendaDays += 30;
      void load();
    }));
  return wrap;
}

function searchView() {
  const wrap = el('div', 'cal-search-res');
  const head = el('p', 'cal-res-h');
  const items = st.results.items.filter((x) => !st.hidden.has(x.kind));
  head.append(el('span', '', t('{n} found for “{q}” (a month back, a year ahead)', { n: items.length, q: st.q })), btn('ghost small', t('Clear'), () => clearSearch()));
  wrap.append(head, agendaView(items, { empty: t('Nothing matches.') }));
  return wrap;
}
let searchTimer = 0;
function onSearch() {
  const q = $('#cal-search').value.trim();
  clearTimeout(searchTimer);
  if (!q) return clearSearch(false);
  searchTimer = setTimeout(async () => {
    st.q = q;
    const from = L.addDays(todayDay(), -31);
    const to = L.addDays(todayDay(), 365);
    try {
      const d = await ctx.api(`/calendar?from=${from}&to=${to}&q=${encodeURIComponent(q)}`);
      if ($('#cal-search').value.trim() !== q) return;
      d.items = [...d.items, ...withHolidays([], from, to).filter((x) => L.matches(x, q))].sort((a, b) => (a.allDay ? `${a.start}T00:00` : L.wall(a.start, tz())).localeCompare(b.allDay ? `${b.start}T00:00` : L.wall(b.start, tz())));
      st.results = d;
      render();
    } catch (err) {
      $('#cal-status').textContent = err.message;
    }
  }, 280);
}
function clearSearch(field = true) {
  st.results = null;
  st.q = '';
  if (field) $('#cal-search').value = '';
  render();
}

// ---------- the sheet: an item, a day, the Add and Edit form ----------

const sheet = () => $('#cal-sheet');
function openSheet(title, ...nodes) {
  $('#cal-sheet-h').textContent = title;
  $('#cal-sheet-error').textContent = '';
  $('#cal-sheet-main').replaceChildren(...nodes);
  const d = sheet();
  if (!d.open) d.showModal();
  d.querySelector('#cal-sheet-main input:not([type=hidden]), #cal-sheet-main button')?.focus();
}
const closeSheet = () => sheet().open && sheet().close();
const fail = (err) => ($('#cal-sheet-error').textContent = err?.message ?? String(err));

function openItem(x) {
  const box = el('div', `cal-detail k-${x.kind}`);
  const kind = el('p', 'cal-dkind');
  kind.append(el('i', 'cal-swatch'), el('span', '', kindOne(x.kind)));
  if (x.recurring && !(x.repeat && x.repeat !== 'none')) kind.append(el('span', 'cal-pill', t('Repeats')));
  if (x.repeat && x.repeat !== 'none') kind.append(el('span', 'cal-pill', { daily: t('Every day'), weekdays: t('Every weekday'), weekly: t('Every week'), monthly: t('Every month'), yearly: t('Every year'), once: t('Once') }[x.repeat] ?? x.repeat));
  if (x.done) kind.append(el('span', 'cal-pill', x.kind === 'bill' ? t('Paid') : t('Done')));
  if (x.overdue) kind.append(el('span', 'cal-pill is-late', t('Overdue')));
  box.append(kind, el('p', 'cal-dwhen', whenText(x)));
  const facts = el('dl', 'cal-dfacts');
  const fact = (k, v, raw = true) => {
    if (!v) return;
    const dd = el('dd', '', v);
    if (raw) dd.dataset.raw = '';
    facts.append(el('dt', '', k), dd);
  };
  fact(t('From'), x.kind === 'event' ? x.source : said(x.source), x.kind === 'event');
  if (x.project) fact(t('Project'), x.project);
  if (x.kind === 'bill') {
    fact(t('Amount'), money(x.amountCents));
    if (x.autopay) fact(t('Autopay'), t('On'), false);
  }
  if (x.person) fact(t('Person'), x.person);
  if (x.years) fact(t('Years'), String(x.years), false);
  fact(t('Where'), x.location);
  if (x.kind === 'leave' && x.notes) fact(t('Travel time'), t('{n} min', { n: x.notes }), false);
  else if (x.kind === 'block') {
    if (x.notes) fact(t('Her guess'), t('{n} min', { n: x.notes }), false);
    if (x.status === 'draft') fact(t('Plan'), t('A draft: open Plan my day to accept it.'), false);
  }
  else if (x.kind === 'package') fact(t('Tracking'), x.notes);
  else fact(t('Notes'), x.notes);
  if (st.clash?.has(x.id)) fact(t('Heads up'), t('Overlaps another event'), false);
  if (facts.children.length) box.append(facts);
  if (x.readOnly) box.append(el('p', 'muted small cal-ro', said(x.readOnly)));
  if (x.series) box.append(el('p', 'muted small cal-ro', t('This is a later time of something that repeats. Change the first one to change them all.')));
  const acts = el('p', 'actions-left cal-dacts');
  const can = x.can ?? {};
  // T159: on a repeating to-do, Mark done ticks off this time only.
  if (can.done) acts.append(btn('small', t('Mark done'), () => act(() => ctx.api(`/tasks/${x.ref}`, { method: 'PATCH', body: { status: 'done', ...(x.recurring ? { occ: x.occ, scope: 'one' } : {}) } }), t('Done: {what}', { what: x.title }))));
  if (x.kind === 'task' && x.done && !x.series) acts.append(btn('ghost small', t('Not done yet'), () => act(() => ctx.api(`/tasks/${x.ref}`, { method: 'PATCH', body: { status: 'open' } }), t('Back on your list: {what}', { what: x.title }))));
  if (can.paid) acts.append(btn('small', t('Paid'), () => act(() => ctx.api(`/money/bills/${x.ref}/paid`, { method: 'POST', body: {} }), t('Marked paid: {what}', { what: x.title }))));
  if (can.edit) acts.append(btn('ghost small', t('Edit'), () => openAdd({ item: x })));
  if (can.move) acts.append(moveControl(x));
  if (can.remove) acts.append(btn('ghost small danger', t('Delete'), () => removeItem(x)));
  const goTo = { task: ['planner', t('Open Planner')], reminder: ['planner', t('Open Planner')], bill: ['money', t('Open Money')], trip: ['trips', t('Open Trips')], family: ['family', t('Open Family')], date: ['memory', t('Open Memory')], plan: ['herplans', t('Open her plans')] }[x.kind];
  if (goTo) acts.append(btn('ghost small', goTo[1], () => openPlace(goTo[0], x)));
  acts.append(btn('ghost small', t('Ask her about this'), () => askAbout([x], whenText(x))));
  box.append(acts);
  openSheet(x.title, box);
}

// ---------- one time of a repeating event (T150), to-do or reminder (T159) ----------

/** "Only this one / This and later ones / All of them" for something that repeats; value() gives the scope. */
function scopeField(kind = 'event') {
  const box = el('fieldset', 'cal-scope');
  box.append(el('legend', '', kind === 'event' ? t('This event repeats. Change:') : t('This repeats. Change:')));
  const name = `cal-scope-${++st.seq}`;
  for (const [v, w] of [['one', t('Only this one')], ['following', t('This and later ones')], ['all', t('All of them')]]) {
    const l = el('label', 'row cal-check');
    const r = el('input');
    r.type = 'radio';
    r.name = name;
    r.value = v;
    r.checked = v === 'one';
    l.append(r, el('span', '', w));
    box.append(l);
  }
  return { node: box, value: () => box.querySelector('input:checked')?.value ?? 'one' };
}
/** After a drag or Move on a repeating event: which times move (Cancel leaves it). */
function askScope(x, run) {
  const box = el('div', 'cal-confirm');
  box.append(el('p', '', x.kind === 'event' ? t('This event repeats. Which times should move?') : t('This repeats. Which times should move?')));
  const acts = el('p', 'actions-left cal-dacts');
  acts.append(
    btn('', t('Only this one'), () => (closeSheet(), run('one'))),
    btn('ghost', t('This and later ones'), () => (closeSheet(), run('following'))),
    btn('ghost', t('All of them'), () => (closeSheet(), run('all'))),
    btn('ghost', t('Cancel'), closeSheet),
  );
  box.append(acts);
  openSheet(t('Move “{what}”', { what: x.title }), box);
}

/** Moving without dragging (keyboard, phones): a day field and Move. */
function moveControl(x) {
  const wrap = el('span', 'cal-movebox');
  const input = el('input');
  input.type = 'date';
  input.value = L.itemDays(x, tz())[0];
  input.setAttribute('aria-label', t('Move to another day'));
  wrap.append(input, btn('ghost small', t('Move'), () => {
    if (!input.value) return;
    closeSheet();
    void move(x, input.value);
  }));
  // T172 (E2): the day as a chip that opens the picker (a move always needs a day: no ×).
  dateChip(input, t, { clear: false });
  return wrap;
}

function openDay(day) {
  const list = (L.byDay(shown(), tz()).get(day) ?? []);
  const box = el('div', 'cal-dayview');
  if (!list.length) box.append(el('p', 'muted', t('Nothing on this day yet.')));
  const ul = el('ul', 'cal-alist');
  for (const x of list) {
    const li = el('li');
    const row = chip(x, { time: false });
    row.classList.add('cal-arow');
    row.prepend(el('span', 'cal-awhen', x.allDay || L.dayKey(x.start, tz()) !== day ? t('All day') : timeOf(x.start)));
    li.append(row);
    ul.append(li);
  }
  box.append(ul);
  const acts = el('p', 'actions-left cal-dacts');
  acts.append(btn('small', t('Add on this day'), () => openAdd({ day })), btn('ghost small', t('Open this day'), () => {
    closeSheet();
    setView('day', day);
  }));
  if (list.length) acts.append(btn('ghost small', t('Ask her about this day'), () => askAbout(list, dayWords(day, { weekday: 'long', month: 'long', day: 'numeric' }))));
  // T207 (17): what happened that day (conversations, to-dos done, code, moments, the journal); days up to today.
  if (day <= todayDay()) acts.append(btn('ghost small', t('What happened this day'), () => {
    closeSheet();
    void openDayRecall(day);
  }));
  box.append(acts);
  openSheet(dayWords(day, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }), box);
}

/** The Add form (a day, maybe a time) or the Edit form (an item). */
function openAdd({ day, minutes, allDay = false, item } = {}) {
  const kinds = item ? [item.kind] : (st.data?.canAdd ?? []);
  if (!kinds.length) return void ($('#cal-status').textContent = t('Adding is not available here.'));
  let kind = item ? item.kind : kinds.includes('event') ? 'event' : kinds[0];
  const form = el('div', 'cal-form');
  const pick = el('div', 'cal-kinds');
  pick.setAttribute('role', 'radiogroup');
  pick.setAttribute('aria-label', t('What to add'));
  const words = { event: t('Event'), task: t('To-do'), reminder: t('Reminder'), bill: t('Bill') };
  const tz0 = tz();
  const first = item ? L.itemDays(item, tz0)[0] : day ?? todayDay();
  const last = item ? L.itemDays(item, tz0)[1] : first;
  const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const startT = item && !item.allDay ? L.wall(item.start, tz0).slice(11) : minutes !== undefined ? hm(minutes) : '09:00';
  const endT = item && !item.allDay && item.end ? L.wall(item.end, tz0).slice(11) : hm(Math.min(1439, (minutes ?? 540) + 60));
  const field = (label, input, cls = '') => {
    const l = el('label', `cal-field ${cls}`);
    l.append(el('span', '', label), input);
    return l;
  };
  const inp = (type, value, attrs = {}) => {
    const i = el('input');
    i.type = type;
    if (value !== undefined && value !== null) i.value = value;
    for (const [k, v] of Object.entries(attrs)) i.setAttribute(k, v);
    return i;
  };
  const title = inp('text', item?.title ?? '', { maxlength: '300', autocomplete: 'off' });
  const date = inp('date', first);
  const endDate = inp('date', last);
  const time = inp('time', startT, { step: '300' });
  const end = inp('time', endT, { step: '300' });
  const all = inp('checkbox');
  all.checked = item ? item.allDay : allDay;
  const where = inp('text', item?.location ?? '', { maxlength: '300' });
  const notes = el('textarea');
  notes.rows = 2;
  notes.maxLength = 4000;
  notes.value = item?.notes && item.kind !== 'plan' ? item.notes : '';
  const amount = inp('text', item?.amountCents !== undefined && item?.amountCents !== null ? (item.amountCents / 100).toFixed(2) : '', { inputmode: 'decimal', placeholder: '0.00' });
  const repeat = el('select');
  for (const [v, w] of [['none', t('Does not repeat')], ['daily', t('Every day')], ['weekdays', t('Every weekday')], ['weekly', t('Every week')], ['monthly', t('Every month')]]) {
    const o = el('option', '', w);
    o.value = v;
    repeat.append(o);
  }
  repeat.value = item?.repeat && ['none', 'daily', 'weekdays', 'weekly', 'monthly'].includes(item.repeat) ? item.repeat : 'none';
  const cal = el('select');
  for (const c of (st.data?.calendars ?? []).filter((c) => c.writable && !c.error)) {
    const o = el('option', '', c.name);
    o.value = c.id;
    o.dataset.raw = '';
    cal.append(o);
  }
  if (item?.account) cal.value = item.account;
  const rows = {
    title: field(t('Title'), title),
    date: field(t('Day'), date),
    endDate: field(t('Last day'), endDate),
    all: (() => {
      const l = el('label', 'row cal-check');
      l.append(all, el('span', '', t('All day')));
      return l;
    })(),
    time: field(t('Time'), time),
    end: field(t('Ends'), end),
    cal: field(t('Calendar'), cal),
    where: field(t('Where'), where),
    notes: field(t('Notes'), notes),
    amount: field(t('Amount'), amount),
    repeat: field(t('Repeats'), repeat),
  };
  const scope = item?.recurring ? scopeField(item.kind) : null;
  if (scope) rows.scope = scope.node;
  const hint = el('p', 'muted small cal-form-hint');
  const show = () => {
    const ev = kind === 'event';
    const on = {
      title: true,
      date: true,
      endDate: ev && all.checked,
      all: ev && (!item || item.can?.edit),
      time: kind !== 'bill' && !(ev && all.checked),
      end: ev && !all.checked,
      cal: ev && !item,
      where: ev,
      notes: ev || kind === 'task',
      amount: kind === 'bill',
      repeat: kind === 'reminder',
      scope: Boolean(scope),
    };
    for (const [k, n] of Object.entries(rows)) n.hidden = !on[k];
    rows.title.firstChild.textContent = kind === 'plan' ? t('What she plans') : t('Title');
    hint.textContent = kind === 'bill' ? (item?.repeat && item.repeat !== 'monthly' ? t('The bill’s due date.') : t('A monthly bill: it comes back on this day of every month. She reminds you a few days before; she never pays anything.')) : kind === 'reminder' ? t('She tells you at this time, in the chat (and on your phone when notifications are on).') : kind === 'task' ? t('A to-do in your Planner, due at this time.') : kind === 'plan' ? t('Her own plan: she reaches out around this time.') : ev && !cal.options.length ? t('No calendar can take new events. Connect one in Settings → Email and calendar.') : '';
    for (const b of pick.querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.kind === kind));
  };
  if (!item && kinds.length > 1) {
    for (const k of kinds.filter((k) => words[k])) {
      const b = btn(`cal-kind k-${k}`, '', () => {
        kind = k;
        show();
      });
      b.dataset.kind = k;
      b.setAttribute('role', 'radio');
      b.append(el('i', 'cal-swatch'), el('span', '', words[k]));
      pick.append(b);
    }
    form.append(pick);
  }
  all.addEventListener('change', show);
  form.append(...Object.values(rows), hint);
  const save = btn('', item ? t('Save') : t('Add'), async () => {
    $('#cal-sheet-error').textContent = '';
    const name = title.value.trim();
    if (!name) return fail(new Error(t('Give it a title.')));
    save.disabled = true;
    try {
      await saveForm({ kind, item, name, day: date.value || first, endDay: endDate.value || date.value || first, time: time.value || startT, end: end.value, allDay: all.checked, account: cal.value, location: where.value.trim(), notes: notes.value.trim(), amount: amount.value.trim(), repeat: repeat.value, scope: scope?.value() ?? 'one' });
      closeSheet();
    } catch (err) {
      fail(err);
    } finally {
      save.disabled = false;
    }
  });
  const acts = el('p', 'actions-left cal-dacts');
  acts.append(save, btn('ghost', t('Cancel'), () => (item ? openItem(item) : closeSheet())));
  form.append(acts);
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.type !== 'checkbox') {
      e.preventDefault();
      save.click();
    }
  });
  show();
  openSheet(item ? t('Edit {kind}', { kind: currentLang() === 'de' ? kindOne(item.kind) : kindOne(item.kind).toLowerCase() }) : t('Add on {day}', { day: dayWords(first, { weekday: 'long', month: 'long', day: 'numeric' }) }), form);
  title.focus();
}

async function saveForm(f) {
  const wallStart = `${f.day}T${f.time}`;
  const label = f.item ? t('Saved: {what}', { what: f.name }) : t('Added: {what}', { what: f.name });
  if (f.kind === 'event') {
    const start = f.allDay ? f.day : wallStart;
    let end;
    if (f.allDay) end = L.addDays(f.endDay < f.day ? f.day : f.endDay, 1);
    else if (f.end) end = f.end > f.time ? `${f.day}T${f.end}` : `${L.addDays(f.day, 1)}T${f.end}`;
    // T150: an edit sends the place and notes only when they changed (an event's notes aren't in the view, so an
    // empty field used to wipe them), and the scope for a repeating event.
    const was = (k, v) => f.item && (f.item[k] ?? '') === v;
    const body = { account: f.item?.account ?? f.account, title: f.name, start, ...(end ? { end } : {}), ...(was('location', f.location) ? {} : { location: f.location }), ...(was('notes', f.notes) ? {} : { notes: f.notes }) };
    if (!body.account) throw new Error(t('No calendar can take new events. Connect one in Settings → Email and calendar.'));
    if (f.item) await ctx.api('/calendar/events', { method: 'PATCH', body: { ...body, id: f.item.ref, ...(f.item.recurring && f.scope !== 'one' ? { scope: f.scope } : {}) } });
    else await ctx.api('/calendar/events', { method: 'POST', body });
  } else if (f.kind === 'task') {
    // T159: one time of a repeating to-do (or this and later ones, or all of them).
    const body = { title: f.name, due: wallStart, notes: f.notes, ...(f.item?.recurring ? { occ: f.item.occ, scope: f.scope } : {}) };
    if (f.item) await ctx.api(`/tasks/${f.item.ref}`, { method: 'PATCH', body });
    else await ctx.api('/tasks', { method: 'POST', body });
  } else if (f.kind === 'reminder') {
    const body = { text: f.name, when: wallStart, repeat: f.repeat, ...(f.item?.recurring ? { occ: f.item.occ, scope: f.scope } : {}) };
    if (f.item) await ctx.api(`/reminders/${f.item.ref}`, { method: 'PATCH', body });
    else await ctx.api('/reminders', { method: 'POST', body });
  } else if (f.kind === 'bill') {
    if (f.item) await ctx.api(`/money/bills/${f.item.ref}`, { method: 'PATCH', body: { name: f.name, amount: f.amount, due: f.day } });
    else await ctx.api('/money/bills', { method: 'POST', body: { name: f.name, amount: f.amount, dueDay: Number(f.day.slice(8)) } });
  } else if (f.kind === 'plan' && f.item) {
    await ctx.api(`/agenda/items/${f.item.ref}`, { method: 'PUT', body: { what: f.name, dueAt: L.fromWall(wallStart, tz()) } });
  }
  toast(label);
  await load({ fresh: f.kind === 'event' });
}

async function act(run, done) {
  try {
    await run();
    closeSheet();
    toast(done);
    await load();
  } catch (err) {
    fail(err);
  }
}

function removeItem(x) {
  const box = el('div', 'cal-confirm');
  const gone = x.kind === 'event' ? t('It is removed from {calendar}. This can’t be undone here.', { calendar: x.source }) : x.kind === 'bill' ? t('The bill and its reminders stop. Money keeps your transactions.') : x.kind === 'plan' ? t('She drops this plan.') : t('This can’t be undone here.');
  const p = el('p', '', gone);
  if (x.kind === 'event') p.dataset.raw = '';
  box.append(p);
  const scope = x.recurring ? scopeField(x.kind) : null;
  if (scope) box.append(scope.node);
  const acts = el('p', 'actions-left cal-dacts');
  acts.append(btn('danger', t('Delete'), () => act(() => removeCall(x, scope?.value() ?? 'one'), t('Deleted: {what}', { what: x.title }))), btn('ghost', t('Cancel'), () => openItem(x)));
  box.append(acts);
  openSheet(t('Delete “{what}”?', { what: x.title }), box);
}
function removeCall(x, scope = 'one') {
  if (x.kind === 'event') return ctx.api('/calendar/events', { method: 'DELETE', body: { account: x.account, id: x.ref, ...(x.recurring && scope !== 'one' ? { scope } : {}) } });
  // T159: one time of a repeating to-do or reminder goes in the address (a DELETE here has no body).
  const one = x.recurring && x.occ ? `?occ=${encodeURIComponent(x.occ)}&scope=${scope}` : '';
  if (x.kind === 'task') return ctx.api(`/tasks/${x.ref}${one}`, { method: 'DELETE' });
  if (x.kind === 'reminder') return ctx.api(`/reminders/${x.ref}${one}`, { method: 'DELETE' });
  if (x.kind === 'bill') return ctx.api(`/money/bills/${x.ref}`, { method: 'DELETE' });
  if (x.kind === 'plan') return ctx.api(`/agenda/items/${x.ref}`, { method: 'PUT', body: { cancel: true } });
  if (x.kind === 'block') return ctx.api(`/day/plan/blocks/${x.ref}`, { method: 'DELETE' });
  return Promise.reject(new Error(t('This can’t be changed here.')));
}

/**
 * Moves an item to a day (and a time, in the grids); Undo puts it back. A repeating event asks first which
 * times move (T150); Undo is there for "only this one" (the others make or change a series).
 */
async function move(x, day, minutes, scope) {
  const m = L.moveTo(x, day, tz(), minutes);
  if (L.sameMove(x, m, tz()) && (x.allDay || !x.end || m.end === L.wall(x.end, tz()))) return;
  if (x.recurring && !scope) return askScope(x, (sc) => void move(x, day, minutes, sc));
  // T159: a time of a repeating to-do or reminder moved on its own becomes its own one-off, so no Undo either.
  if (scope && (scope !== 'one' || x.kind !== 'event')) {
    try {
      await moveCall(x, m, scope);
      const when = dayWords(day, { weekday: 'short', month: 'short', day: 'numeric' });
      toast(scope === 'all' ? t('Moved every time of “{what}”', { what: x.title }) : scope === 'one' ? t('Moved “{what}” to {day}', { what: x.title, day: when }) : t('Moved “{what}” from {day} on', { what: x.title, day: when }));
      await load({ fresh: true });
    } catch (err) {
      toast(err.message);
    }
    return;
  }
  const back = x.allDay ? { start: x.start.slice(0, 10), end: (x.end ?? L.addDays(x.start.slice(0, 10), 1)).slice(0, 10), allDay: true } : { start: L.wall(x.start, tz()), ...(x.end ? { end: L.wall(x.end, tz()) } : {}), allDay: false };
  try {
    await moveCall(x, m);
    st.undo = { x: { ...x, start: m.allDay ? m.start : L.fromWall(m.start, tz()), ...(m.end ? { end: m.allDay ? m.end : L.fromWall(m.end, tz()) } : {}) }, back };
    toast(t('Moved “{what}” to {day}', { what: x.title, day: dayWords(day, { weekday: 'short', month: 'short', day: 'numeric' }) }), true);
    await load({ fresh: x.kind === 'event' });
  } catch (err) {
    toast(err.message);
  }
}
function moveCall(x, m, scope = 'one') {
  if (x.kind === 'event') return ctx.api('/calendar/events', { method: 'PATCH', body: { account: x.account, id: x.ref, start: m.start, ...(m.end ? { end: m.end } : {}), ...(scope !== 'one' ? { scope } : {}) } });
  const one = x.recurring && x.occ ? { occ: x.occ, scope } : {};
  if (x.kind === 'task') return ctx.api(`/tasks/${x.ref}`, { method: 'PATCH', body: { due: m.start, ...one } });
  if (x.kind === 'reminder') return ctx.api(`/reminders/${x.ref}`, { method: 'PATCH', body: { when: m.start, ...one } });
  if (x.kind === 'bill') return ctx.api(`/money/bills/${x.ref}`, { method: 'PATCH', body: { due: m.start.slice(0, 10) } });
  if (x.kind === 'plan') return ctx.api(`/agenda/items/${x.ref}`, { method: 'PUT', body: { dueAt: L.fromWall(m.start, tz()) } });
  // T207 C: a Plan my day block (wall times; the server reads them in the zone).
  if (x.kind === 'block') return ctx.api(`/day/plan/blocks/${x.ref}`, { method: 'PATCH', body: { start: m.start, ...(m.end ? { end: m.end } : {}) } });
  return Promise.reject(new Error(t('This can’t be changed here.')));
}
async function undoMove() {
  const u = st.undo;
  st.undo = null;
  $('#cal-toast').hidden = true;
  if (!u) return;
  try {
    await moveCall(u.x, u.back);
    toast(t('Put back: {what}', { what: u.x.title }));
    await load({ fresh: u.x.kind === 'event' });
  } catch (err) {
    toast(err.message);
  }
}

let toastTimer = 0;
function toast(text, undo = false) {
  $('#cal-toast-text').textContent = text;
  $('#cal-toast-undo').hidden = !undo;
  $('#cal-toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    $('#cal-toast').hidden = true;
    if (undo) st.undo = null;
  }, undo ? 9000 : 4000);
}

function openPlace(where, x) {
  closeSheet();
  closeCalendar({ focus: false });
  if (where === 'herplans') return ctx.openHerPlans?.(x.ref);
  if (where === 'memory' && x.personId) return ctx.openPerson?.(x.personId);
  document.querySelector(`#open-${where}`)?.click();
}

/** "Ask her about this day": the chat with the day's items as context (the person checks and sends it). */
function askAbout(list, when) {
  closeSheet();
  closeCalendar({ focus: false });
  const lines = L.dayLines(list, (x) => timeOf(x.start), kindOne);
  void ctx.ask(`${t('About {when} on my calendar:', { when })}\n${lines.join('\n')}\n${t('What should I know, and how should I plan it?')}`);
}

// ---------- the month and year jump ----------

function openJump() {
  const pop = $('#cal-jump-pop');
  const open = pop.hidden;
  pop.hidden = !open;
  $('#cal-jump').setAttribute('aria-expanded', String(open));
  if (!open) return;
  let year = Number(st.anchor.slice(0, 4));
  const paint = () => {
    $('#cal-year').textContent = String(year);
    const box = $('#cal-months');
    box.replaceChildren();
    for (let m = 1; m <= 12; m++) {
      const day = `${year}-${String(m).padStart(2, '0')}-01`;
      const b = btn(`ghost small cal-month-btn${day.slice(0, 7) === st.anchor.slice(0, 7) ? ' is-on' : ''}${day.slice(0, 7) === todayDay().slice(0, 7) ? ' is-now' : ''}`, dayWords(day, { month: 'short' }), () => {
        pop.hidden = true;
        $('#cal-jump').setAttribute('aria-expanded', 'false');
        setView(st.view === 'agenda' || st.view === 'month' ? st.view : 'month', day);
      });
      box.append(b);
    }
  };
  $('#cal-year-prev').onclick = () => {
    year--;
    paint();
  };
  $('#cal-year-next').onclick = () => {
    year++;
    paint();
  };
  paint();
  $('#cal-months .is-on')?.focus();
}

// ---------- export and print ----------

function openExport() {
  closeMenu();
  const { from, to } = L.rangeFor(st.view === 'agenda' ? 'agenda' : st.view, st.anchor, weekStart(), st.agendaDays);
  const box = el('div', 'cal-form');
  const a = el('input');
  a.type = 'date';
  a.value = st.view === 'month' ? `${st.anchor.slice(0, 7)}-01` : from;
  const b = el('input');
  b.type = 'date';
  b.value = st.view === 'month' ? L.addDays(L.step('month', st.anchor, 1), -1) : to;
  const fa = el('label', 'cal-field');
  fa.append(el('span', '', t('From')), a);
  const fb = el('label', 'cal-field');
  fb.append(el('span', '', t('To')), b);
  box.append(fa, fb, el('p', 'muted small', t('Only the kinds shown in the legend go in. Calendar apps can open the file; it is a copy and doesn’t stay in step.')));
  const acts = el('p', 'actions-left cal-dacts');
  acts.append(btn('', t('Download .ics'), async () => {
    try {
      const d = await ctx.api(`/calendar?from=${a.value}&to=${b.value < a.value ? a.value : b.value}`);
      const items = withHolidays(d.items, d.from, d.to).filter((x) => !st.hidden.has(x.kind) && (!x.series || x.seriesId));
      const text = L.toIcs(items, { name: t('{brand} calendar'), kindOf: kindOne, tz: tz() });
      const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar' }));
      const link = el('a');
      link.href = url;
      link.download = `sara-calendar-${a.value}-to-${b.value}.ics`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      closeSheet();
      toast(items.length === 1 ? t('Exported 1 item.') : t('Exported {n} items.', { n: items.length }));
    } catch (err) {
      fail(err);
    }
  }), btn('ghost', t('Cancel'), closeSheet));
  box.append(acts);
  openSheet(t('Export as .ics'), box);
}
function printMonth() {
  closeMenu();
  // A month prints best; the other views print as they are.
  window.print();
}
function closeMenu() {
  $('#cal-more-menu').hidden = true;
  $('#cal-more').setAttribute('aria-expanded', 'false');
}

// ---------- open and close ----------

export const calendarOpen = () => Boolean($('#calendar') && !$('#calendar').hidden);

function setView(v, anchor) {
  if (!L.VIEWS.includes(v)) return;
  st.results = null;
  // The day the person is on: the one asked for, else the focused day, else where the view is.
  const day = anchor || st.focusDay || st.anchor || todayDay();
  st.view = v;
  st.focusDay = day;
  st.anchor = v === 'month' ? `${day.slice(0, 7)}-01` : day;
  st.anchorSet = true;
  if (v === 'agenda') st.agendaDays = 30;
  let saved = {};
  try {
    saved = JSON.parse(store.get(VIEW_KEY) ?? '{}') || {};
  } catch {
    saved = {};
  }
  saved[L.isPhone(window.innerWidth) ? 'phone' : 'wide'] = v;
  store.set(VIEW_KEY, JSON.stringify(saved));
  void load();
}

/** Opens the Calendar over the chat (Today closes: one view at a time). */
export async function openCalendar(opts = {}) {
  const d = $('#calendar');
  if (!d) return;
  ctx.closeToday?.();
  ctx.closeSidebar?.();
  if (d.hidden) {
    st.view = opts.view && L.VIEWS.includes(opts.view) ? opts.view : L.startView(window.innerWidth, store.get(VIEW_KEY));
    st.anchor = '';
    st.anchorSet = false;
    st.data = null;
    st.results = null;
    st.focusDay = '';
    st.agendaDays = 30;
    $('#cal-search').value = '';
    d.hidden = false;
    document.documentElement.classList.add('cal-open');
    $('#open-calendar')?.classList.add('is-open');
    for (const n of $('#chat').children) if (n !== d && n.id !== 'ticker-dock' && n.id !== 'tk-pop') n.inert = true; // T130: tickers stay usable
    $('#cal-title').focus({ preventScroll: true });
  }
  await load();
}
export function closeCalendar({ focus = true } = {}) {
  const d = $('#calendar');
  if (!d || d.hidden) return;
  d.hidden = true;
  if (sheet().open) sheet().close();
  afterClose(focus);
}
function afterClose(focus) {
  document.documentElement.classList.remove('cal-open');
  $('#open-calendar')?.classList.remove('is-open');
  delete document.documentElement.dataset.calView;
  for (const n of $('#chat').children) if (!(n.id === 'today' && n.open)) n.inert = false;
  $('#cal-jump-pop').hidden = true;
  closeMenu();
  if (focus && !matchMedia('(pointer: coarse)').matches) $('#input')?.focus({ preventScroll: true });
}

/** Something on the calendar changed elsewhere (Planner, her tools, another tab): the open view follows. */
let changeTimer = 0;
export function calendarChanged() {
  if (!calendarOpen()) return;
  clearTimeout(changeTimer);
  changeTimer = setTimeout(() => void load(), 400);
}

export function initCalendar(c) {
  ctx = c;
  const d = $('#calendar');
  if (!d) return;
  st.hidden = L.hiddenFrom(store.get(HIDDEN_KEY));
  $('#cal-back').addEventListener('click', () => closeCalendar());
  $('#cal-prev').addEventListener('click', () => nav(-1));
  $('#cal-next').addEventListener('click', () => nav(1));
  $('#cal-today').addEventListener('click', () => setView(st.view, todayDay()));
  $('#cal-jump').addEventListener('click', openJump);
  for (const b of document.querySelectorAll('[data-cal-view]')) b.addEventListener('click', () => setView(b.dataset.calView));
  $('#cal-add').addEventListener('click', () => openAdd({ day: st.view === 'month' ? st.focusDay || todayDay() : st.anchor }));
  $('#cal-search').addEventListener('input', onSearch);
  $('#cal-more').addEventListener('click', (e) => {
    e.stopPropagation();
    const m = $('#cal-more-menu');
    m.hidden = !m.hidden;
    $('#cal-more').setAttribute('aria-expanded', String(!m.hidden));
    if (!m.hidden) m.querySelector('button')?.focus();
  });
  document.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    if (!e.target.closest('#cal-more-menu, #cal-more')) closeMenu();
    if (!e.target.closest('#cal-jump-pop, #cal-jump') && !$('#cal-jump-pop').hidden) {
      $('#cal-jump-pop').hidden = true;
      $('#cal-jump').setAttribute('aria-expanded', 'false');
    }
  });
  $('#cal-export').addEventListener('click', openExport);
  $('#cal-print').addEventListener('click', printMonth);
  $('#cal-refresh').addEventListener('click', () => {
    closeMenu();
    void load({ fresh: true });
  });
  $('#cal-toast-undo').addEventListener('click', () => void undoMove());
  // Touch drag: the finger's moves (not passive: a lifted item keeps the page from scrolling).
  document.addEventListener('touchmove', onTouchMove, { passive: false });
  document.addEventListener('touchend', onTouchEnd, { passive: false });
  document.addEventListener('touchcancel', cancelTouch);
  // A scroll that started first is not a drag; nor is the long-press menu.
  document.addEventListener('scroll', () => touch && !touch.ghost && cancelTouch(), { capture: true, passive: true });
  document.addEventListener('contextmenu', (e) => {
    if (touch && e.target instanceof Element && e.target.closest('#calendar')) e.preventDefault();
  });
  // Keys on the calendar (not while typing): T today, M/W/D/A views, N add, / search, Page Up/Down, Esc back.
  document.addEventListener('keydown', (e) => {
    if (d.hidden || e.defaultPrevented || sheet().open) return;
    const typing = e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable]');
    if (e.key === 'Escape') {
      const other = Boolean(document.querySelector('dialog[open]:not(#today)') || document.querySelector('.her-panel.is-open:is(.mode-overlay, .mode-sheet)') || $('#main').classList.contains('show-sidebar') || document.querySelector('.tour-card'));
      if (other) return;
      if (!$('#cal-jump-pop').hidden || !$('#cal-more-menu').hidden) {
        $('#cal-jump-pop').hidden = true;
        closeMenu();
        return;
      }
      if (typing && $('#cal-search').value) return clearSearch();
      closeCalendar();
      return;
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault();
      return nav(e.key === 'PageUp' ? -1 : 1);
    }
    const k = e.key.toLowerCase();
    const views = { m: 'month', w: 'week', d: 'day', a: 'agenda' };
    if (views[k]) return setView(views[k]);
    if (k === 't') return setView(st.view, todayDay());
    if (k === 'n') {
      e.preventDefault();
      return $('#cal-add').click();
    }
    if (e.key === '/') {
      e.preventDefault();
      $('#cal-search').focus();
    }
  });
  // Planner changes (here, in Planner, by her) and calendar changes (Today's parts) reload the open view.
  window.addEventListener('sara:planner', calendarChanged);
  let lastWide = null;
  window.addEventListener('resize', () => {
    if (!calendarOpen()) return;
    const wide = !L.isPhone(window.innerWidth);
    if (wide !== lastWide && lastWide !== null) render();
    lastWide = wide;
  });
}

function nav(dir) {
  st.results = null;
  st.anchor = L.step(st.view, st.anchor, dir, st.agendaDays);
  st.anchorSet = true;
  st.focusDay = st.anchor;
  void load();
}
