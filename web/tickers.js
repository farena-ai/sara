// T130 (owner request): the news, stocks and sports tickers along the bottom of the chat, Today and
// Calendar (src/tickers.ts serves them). One slim bar per ticker that is on; on phones one bar at a
// time, its label switches to the next. One CSS animation per bar (a transform on a doubled track, its
// length measured once per update); it pauses on hover, focus and touch. With reduced motion the bar
// steps through its items one at a time instead. Each ticker asks the server again when the server
// says (news ~10 min, stocks ~90 s while the market is open, sports ~1 min while a game is on), never
// while the page is hidden, and never while that ticker is off. The time of the data is always shown;
// a failed update keeps the last items and says when they are from.
import { t } from './naming.js';
import { barMode, changeText, loopSeconds, marketNote, nextPoll, reducedMotion, sameLocalDay, STEP_MS } from './ticker-logic.js';

/** @type {{ api: (path: string, o?: object) => Promise<any> } | null} */
let ctx = null;
const KINDS = ['news', 'stocks', 'sports'];
const $ = (s) => document.querySelector(s);

/** The league names the bar and Settings show (proper names stay as they are). */
export const LEAGUE_NAMES = {
  nfl: () => 'NFL', nba: () => 'NBA', wnba: () => 'WNBA', mlb: () => 'MLB', nhl: () => 'NHL', mls: () => 'MLS', nwsl: () => 'NWSL', cfl: () => 'CFL',
  ncaaf: () => t('College football'), ncaab: () => t("Men's college basketball"), ncaaw: () => t("Women's college basketball"),
  ncaabase: () => t('College baseball'), ncaasoft: () => t('College softball'), ncaahockey: () => t("Men's college hockey"), ncaawhockey: () => t("Women's college hockey"),
  ncaavb: () => t("Women's college volleyball"), ncaamvb: () => t("Men's college volleyball"), ncaalax: () => t("Men's college lacrosse"), ncaawlax: () => t("Women's college lacrosse"),
  ncaamsoc: () => t("Men's college soccer"), ncaawsoc: () => t("Women's college soccer"),
  epl: () => 'Premier League', laliga: () => 'La Liga', bundesliga: () => 'Bundesliga', seriea: () => 'Serie A', ligue1: () => 'Ligue 1', ucl: () => 'Champions League', uel: () => 'Europa League', efl: () => 'EFL Championship', ligamx: () => 'Liga MX', worldcup: () => 'FIFA World Cup',
};
/** Short league tags in the bar. */
const leagueTags = { ncaaf: 'NCAAF', ncaab: 'NCAAM', ncaaw: 'NCAAW', ncaabase: 'NCAA BSB', ncaasoft: 'NCAA SB', ncaahockey: 'NCAA HKY', ncaawhockey: 'NCAAW HKY', ncaavb: 'NCAAW VB', ncaamvb: 'NCAAM VB', ncaalax: 'NCAA LAX', ncaawlax: 'NCAAW LAX', ncaamsoc: 'NCAA SOC', ncaawsoc: 'NCAAW SOC', epl: 'EPL', laliga: 'LALIGA', bundesliga: 'BUN', seriea: 'SERIE A', ligue1: 'L1', ucl: 'UCL', uel: 'UEL', efl: 'EFL', ligamx: 'LIGA MX', worldcup: 'WC' };
export const leagueTag = (k) => leagueTags[k] ?? String(k).toUpperCase();
const KIND_NAME = { news: () => t('News'), stocks: () => t('Stocks'), sports: () => t('Sports') };
const GROUP_NAME = { index: () => t('Markets'), mine: () => t('My symbols'), active: () => t('Most active'), gainers: () => t('Gainers'), losers: () => t('Losers') };

/** The ticker's settings (GET /api/tickers .settings), the latest data per kind, timers. */
const state = { settings: null, data: {}, timers: {}, due: {}, phoneKind: null, started: false };

const lang = () => document.documentElement.lang || undefined;
const clock = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(lang(), { hour: 'numeric', minute: '2-digit' }).format(d);
};
const day = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(lang(), { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(d);
};
const money = (n) => new Intl.NumberFormat(lang(), { minimumFractionDigits: n >= 1000 ? 0 : 2, maximumFractionDigits: 2 }).format(n);
/** T135: a stock's change as Settings → Tickers → Stocks says (percent, the default; dollars; or both). */
const points = (n) => (n === 1 ? t('1 pt') : t('{n} pts', { n }));
const chgText = (it, mode = state.settings?.stocks?.changeAs) => changeText(it, mode ?? 'percent', lang(), points);

function h(tag, cls = '', text = '') {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
}

const phone = () => Boolean(window.matchMedia?.('(max-width: 720px)').matches);

export function initTickers(c) {
  ctx = c;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    for (const k of KINDS) if (state.due[k] && Date.now() >= state.due[k]) void poll(k);
  });
  window.matchMedia?.('(max-width: 720px)').addEventListener?.('change', () => render());
  window.matchMedia?.('(prefers-reduced-motion: reduce)').addEventListener?.('change', () => render());
  // Settings → Appearance → Motion: Reduced (web/a11y-mode.js) switches the bars to stepping at once.
  let still = reducedMotion();
  new MutationObserver(() => {
    if (still === reducedMotion()) return;
    still = reducedMotion();
    render();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#tk-pop')?.hidden) closePop(true);
  });
  document.addEventListener('pointerdown', (e) => {
    const pop = $('#tk-pop');
    if (pop && !pop.hidden && !pop.contains(e.target) && !e.target.closest?.('.tk-item')) closePop(false);
  });
}

/** After sign-in (and after Settings → Tickers saved): read the settings and start the tickers that are on. */
export async function startTickers() {
  if (!ctx) return;
  let view;
  try {
    view = await ctx.api('/tickers');
  } catch {
    return; // the demo, or signed out
  }
  state.settings = view.settings;
  state.started = true;
  for (const k of KINDS) {
    clearTimeout(state.timers[k]);
    if (!state.settings[k].on) {
      delete state.data[k];
      delete state.due[k];
    }
  }
  render();
  for (const k of KINDS) if (state.settings[k].on) void poll(k);
}

async function poll(kind) {
  clearTimeout(state.timers[kind]);
  if (!state.settings?.[kind]?.on) return;
  if (document.hidden) {
    state.due[kind] = Date.now();
    return;
  }
  try {
    state.data[kind] = await ctx.api(`/tickers/data/${kind}`);
  } catch {
    state.data[kind] = { ...(state.data[kind] ?? { items: [], sources: [], at: null }), stale: true, next: 120000 };
  }
  const next = nextPoll(state.data[kind]?.next);
  state.due[kind] = Date.now() + next;
  state.timers[kind] = setTimeout(() => void poll(kind), next);
  renderBar(kind);
}

// ---------------------------------------------------------------- the dock

function dock() {
  return $('#ticker-dock');
}

/** Which bars show: every ticker that is on; on a phone only one (its label switches). */
function shown() {
  const on = KINDS.filter((k) => state.settings?.[k]?.on);
  if (!phone() || on.length <= 1) return on;
  if (!on.includes(state.phoneKind)) state.phoneKind = on[0];
  return [state.phoneKind];
}

function render() {
  const d = dock();
  if (!d || !state.settings) return;
  const kinds = shown();
  for (const bar of [...d.querySelectorAll('.tk-bar')]) if (!kinds.includes(bar.dataset.kind)) bar.remove();
  for (const k of kinds) if (!d.querySelector(`.tk-bar[data-kind="${k}"]`)) d.append(makeBar(k));
  // Keep the order news, stocks, sports.
  for (const k of kinds) d.append(d.querySelector(`.tk-bar[data-kind="${k}"]`));
  d.hidden = kinds.length === 0;
  const chat = $('#chat');
  chat?.classList.toggle('has-tickers', kinds.length > 0);
  chat?.style.setProperty('--tk-n', String(kinds.length));
  for (const k of kinds) renderBar(k);
}

function makeBar(kind) {
  const bar = h('div', 'tk-bar');
  bar.dataset.kind = kind;
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', t('{name} ticker', { name: KIND_NAME[kind]() }));
  const label = h('button', 'tk-label');
  label.type = 'button';
  label.addEventListener('click', () => {
    // On a phone the label switches to the next ticker that is on; elsewhere it pauses or plays.
    const on = KINDS.filter((k) => state.settings?.[k]?.on);
    if (phone() && on.length > 1) {
      state.phoneKind = on[(on.indexOf(kind) + 1) % on.length];
      render();
      dock()?.querySelector('.tk-label')?.focus();
      return;
    }
    bar.classList.toggle('tk-paused');
    syncLabel(bar);
  });
  const view = h('div', 'tk-view');
  const track = h('div', 'tk-track');
  view.append(track);
  // Touch: a tap or press holds the bar still for a few seconds.
  let release = 0;
  view.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    bar.classList.add('tk-held');
    clearTimeout(release);
  });
  const letGo = (e) => {
    if (e.pointerType !== 'touch') return;
    clearTimeout(release);
    release = setTimeout(() => bar.classList.remove('tk-held'), 3000);
  };
  view.addEventListener('pointerup', letGo);
  view.addEventListener('pointercancel', letGo);
  // Keyboard: focus moves item by item; the bar stops scrolling and shows the focused one.
  bar.addEventListener('focusin', (e) => {
    if (!e.target.closest?.('.tk-track')) return;
    bar.classList.add('tk-manual');
    e.target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  });
  bar.addEventListener('focusout', (e) => {
    if (!bar.contains(e.relatedTarget)) bar.classList.remove('tk-manual');
    // Like every focus-out handler: the page back at the top once a phone keyboard is gone (web/viewport.js).
    window.saraViewport?.settle();
  });
  const meta = h('span', 'tk-meta');
  meta.setAttribute('role', 'status');
  const step = h('div', 'tk-steps');
  const prev = h('button', 'tk-step', '‹');
  prev.type = 'button';
  prev.setAttribute('aria-label', t('Previous'));
  const next = h('button', 'tk-step', '›');
  next.type = 'button';
  next.setAttribute('aria-label', t('Next'));
  prev.addEventListener('click', () => stepBy(bar, -1));
  next.addEventListener('click', () => stepBy(bar, 1));
  step.append(prev, next);
  bar.append(label, view, step, meta);
  return bar;
}

function syncLabel(bar) {
  const kind = bar.dataset.kind;
  const label = bar.querySelector('.tk-label');
  const on = KINDS.filter((k) => state.settings?.[k]?.on);
  label.textContent = KIND_NAME[kind]();
  if (phone() && on.length > 1) {
    label.classList.add('tk-switch');
    label.setAttribute('aria-label', t('{name}: show the next ticker', { name: KIND_NAME[kind]() }));
    label.removeAttribute('aria-pressed');
  } else {
    label.classList.remove('tk-switch');
    const paused = bar.classList.contains('tk-paused');
    label.setAttribute('aria-pressed', String(paused));
    label.setAttribute('aria-label', paused ? t('{name}: paused, press to play', { name: KIND_NAME[kind]() }) : t('{name}: press to pause', { name: KIND_NAME[kind]() }));
  }
}

/** The line at the end: where the data is from, when, and whether it is live. */
export function metaText(kind, d) {
  if (!d) return t('Loading…');
  if (d.state === 'private') return t('Paused: “Nothing leaves this computer” is on.');
  if (d.state === 'unavailable') return t('Not available here.');
  const when = d.at ? clock(d.at) : '';
  // The time first, so a narrow bar never cuts it off.
  if (d.stale) return when ? t('{time} · couldn’t update, trying again soon', { time: when }) : t('Couldn’t update. Trying again soon.');
  const src = (d.sources ?? []).slice(0, 3).join(', ');
  if (kind === 'stocks') return d.live ? t('{time} · {source}, delayed', { source: src, time: when }) : t('{time} · market closed · {source}', { source: src, time: when });
  return src ? `${when} · ${src}` : when;
}

function renderBar(kind) {
  const bar = dock()?.querySelector(`.tk-bar[data-kind="${kind}"]`);
  if (!bar) return;
  const d = state.data[kind];
  const set = state.settings?.[kind] ?? {};
  bar.dataset.speed = set.speed ?? 'medium';
  bar.classList.toggle('tk-stale', Boolean(d?.stale));
  bar.classList.toggle('tk-live', Boolean(d?.live));
  syncLabel(bar);
  const meta = bar.querySelector('.tk-meta');
  // Paused or not available: the message stands in the bar itself, not in the small line at the end.
  const blocked = d?.state === 'private' || d?.state === 'unavailable';
  meta.textContent = blocked ? '' : metaText(kind, d);
  meta.hidden = blocked;
  // The whole line on hover (a phone shows the start of it: the time).
  meta.title = [meta.textContent, d?.missing?.length ? d.missing.join(', ') : ''].filter(Boolean).join(' · ');
  const track = bar.querySelector('.tk-track');
  const items = d?.items ?? [];
  const list = h('div', 'tk-list');
  if (!items.length) {
    const empty = h('span', 'tk-empty', blocked ? metaText(kind, d) : d && d.state === 'ok' ? emptyText(kind, set) : '');
    list.append(empty);
  } else for (const node of itemsOf(kind, items)) list.append(node);
  const mode = barMode(reducedMotion(), items.length);
  const motion = mode === 'run';
  bar.classList.toggle('tk-stepping', mode === 'step');
  track.replaceChildren(list);
  if (motion) {
    // The second copy makes the loop seamless; it is hidden from screen readers and the Tab key.
    const copy = list.cloneNode(true);
    copy.setAttribute('aria-hidden', 'true');
    for (const n of copy.querySelectorAll('a, button')) n.tabIndex = -1;
    for (const n of copy.querySelectorAll('.tk-item')) wireItem(n, kind, items);
    track.append(copy);
    // One layout read per update: the list's width sets the animation's length.
    const w = list.scrollWidth;
    track.style.setProperty('--tk-dur', `${loopSeconds(w, set.speed)}s`);
    track.classList.add('tk-run');
  } else {
    track.classList.remove('tk-run');
    track.style.removeProperty('--tk-dur');
    bar.dataset.step = '0';
    showStep(bar);
    clearInterval(bar._stepTimer);
    if (items.length > 1) bar._stepTimer = setInterval(() => {
      if (bar.matches(':hover, :focus-within') || bar.classList.contains('tk-paused') || bar.classList.contains('tk-held') || !bar.isConnected) return;
      stepBy(bar, 1);
    }, STEP_MS[set.speed] ?? STEP_MS.medium);
  }
  for (const n of list.querySelectorAll('.tk-item')) wireItem(n, kind, items);
}

function emptyText(kind, set) {
  if (kind === 'sports') return set.show === 'live' ? t('No games on right now.') : t('No games today in your leagues.');
  if (kind === 'news') return t('No headlines. Pick a source in Settings → Tickers.');
  return t('Nothing to show. Pick what to follow in Settings → Tickers.');
}

/** Reduced motion: one item at a time. */
export function showStep(bar) {
  const items = [...bar.querySelectorAll('.tk-list > *')];
  let at = Number(bar.dataset.step) || 0;
  // T170: a group tag ("Markets") is never a step of its own: it shows with the item after it.
  while (items[at] && !items[at].classList.contains('tk-item') && at < items.length - 1) at++;
  items.forEach((n, i) => {
    n.hidden = bar.classList.contains('tk-stepping') && i !== at && !(i === at - 1 && n.classList.contains('tk-group'));
  });
}
export function stepBy(bar, dir) {
  const items = [...bar.querySelectorAll('.tk-list > .tk-item')];
  if (!items.length) return;
  // Group tags step along with the item after them.
  const all = [...bar.querySelectorAll('.tk-list > *')];
  let at = Number(bar.dataset.step) || 0;
  while (all[at] && !all[at].classList.contains('tk-item') && at < all.length - 1) at++;
  do at = (at + dir + all.length) % all.length;
  while (!all[at].classList.contains('tk-item'));
  bar.dataset.step = String(at);
  showStep(bar);
}

/** The bar's items (group tags between stock lists). */
export function itemsOf(kind, items) {
  const out = [];
  let group = '';
  for (const it of items) {
    if (kind === 'stocks' && it.group !== group) {
      group = it.group;
      out.push(h('span', 'tk-group', GROUP_NAME[group]?.() ?? group));
    }
    out.push(kind === 'news' ? newsItem(it) : kind === 'stocks' ? stockItem(it) : sportItem(it));
  }
  return out;
}

function newsItem(it) {
  const a = h(it.link ? 'a' : 'span', 'tk-item tk-news');
  if (it.link) {
    a.href = it.link;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  a.dataset.id = it.id;
  a.append(h('span', 'tk-src', it.source), h('span', 'tk-title', it.title));
  if (it.at) a.title = `${it.source} · ${day(it.at)}`;
  return a;
}

const dirOf = (it) => (it.change > 0 || it.pct > 0 ? 'up' : it.change < 0 || it.pct < 0 ? 'down' : 'flat');

function stockItem(it) {
  const b = h('button', `tk-item tk-stock tk-${dirOf(it)}`);
  b.type = 'button';
  b.dataset.id = it.id;
  const name = it.group === 'index' ? it.name : it.symbol;
  const chg = h('span', 'tk-chg');
  const arrow = h('span', 'tk-arrow', dirOf(it) === 'up' ? '▲' : dirOf(it) === 'down' ? '▼' : '–');
  arrow.setAttribute('aria-hidden', 'true');
  const moved = chgText(it);
  chg.append(arrow, document.createTextNode(moved));
  b.append(h('span', 'tk-sym', name), h('span', 'tk-price', money(it.price)), chg);
  b.setAttribute('aria-label', dirOf(it) === 'up' && moved ? t('{name} {price}, up {pct}', { name, price: money(it.price), pct: moved }) : dirOf(it) === 'down' && moved ? t('{name} {price}, down {pct}', { name, price: money(it.price), pct: moved }) : `${name} ${money(it.price)}`);
  return b;
}

function sportItem(it) {
  const b = h('button', `tk-item tk-game tk-${it.state}${it.fav ? ' tk-fav' : ''}`);
  b.type = 'button';
  b.dataset.id = it.id;
  const side = (s, won) => {
    const span = h('span', `tk-side${won ? ' tk-won' : ''}`);
    span.append(h('span', 'tk-abbr', s.abbr || s.name));
    if (s.score !== null && s.score !== undefined) span.append(h('span', 'tk-score', String(s.score)));
    return span;
  };
  b.append(h('span', 'tk-lg', leagueTag(it.league)), side(it.away, it.winner === 'away'), side(it.home, it.winner === 'home'));
  // T140 fix: a game on another day ("Upcoming games") shows its day, not only a time that reads as today.
  const when = it.state === 'pre' ? (sameLocalDay(it.start) ? clock(it.start) : day(it.start)) : it.detail;
  b.append(h('span', 'tk-detail', when));
  if (it.state === 'in') b.prepend(h('span', 'tk-dot'));
  if (it.fav) b.setAttribute('aria-description', t('A favorite team'));
  return b;
}

function wireItem(n, kind, items) {
  if (kind === 'news') return;
  n.addEventListener('click', (e) => {
    const it = items.find((x) => x.id === n.dataset.id);
    if (!it) return;
    e.preventDefault();
    openPop(n, kind, it);
  });
}

// ---------------------------------------------------------------- the detail popover

let popFrom = null;
function openPop(from, kind, it) {
  const pop = $('#tk-pop');
  if (!pop) return;
  popFrom = from;
  const body = h('div', 'tk-pop-body');
  if (kind === 'stocks') {
    const head = h('p', 'tk-pop-h');
    head.append(h('strong', '', it.group === 'index' ? it.name : it.symbol), document.createTextNode(` ${it.group === 'index' ? '' : it.name}`));
    // The detail view always shows the amount and the percent (as it did before the bar's choice existed).
    const line = h('p', `tk-pop-big tk-${dirOf(it)}`);
    line.append(h('span', '', money(it.price)), document.createTextNode(' '), h('span', 'tk-chg', chgText(it, 'both')));
    body.append(head, line);
    const note = marketText(it.market);
    if (note) body.append(h('p', `tk-pop-meta tk-mkt${it.market.open ? ' tk-mkt-open' : ''}`, note));
    body.append(h('p', 'tk-pop-meta', `${GROUP_NAME[it.group]?.() ?? ''} · ${t('Prices can be delayed up to 15 minutes.')}`));
    body.append(link(it.link, t('Open on Yahoo Finance')));
  } else {
    body.append(h('p', 'tk-pop-h', LEAGUE_NAMES[it.league]?.() ?? it.league));
    for (const [s, won] of [[it.away, it.winner === 'away'], [it.home, it.winner === 'home']]) {
      const row = h('p', `tk-pop-team${won ? ' tk-won' : ''}`);
      row.append(h('span', '', s.name || s.abbr));
      if (s.record) row.append(h('span', 'tk-pop-meta', ` (${s.record})`));
      if (s.score !== null && s.score !== undefined) row.append(h('strong', 'tk-pop-score', String(s.score)));
      body.append(row);
    }
    body.append(h('p', 'tk-pop-meta', it.state === 'pre' ? day(it.start) : it.detail));
    if (it.fav) body.append(h('p', 'tk-pop-fav', t('A favorite team')));
    body.append(link(it.link, t('Open on ESPN')));
  }
  const close = h('button', 'ghost small tk-pop-x', '×');
  close.type = 'button';
  close.setAttribute('aria-label', t('Close'));
  close.addEventListener('click', () => closePop(true));
  pop.replaceChildren(close, body);
  pop.hidden = false;
  from.closest('.tk-bar')?.classList.add('tk-held');
  // Above the item, inside the window.
  const r = from.getBoundingClientRect();
  const w = pop.offsetWidth;
  pop.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left))}px`;
  pop.style.bottom = `${Math.max(8, window.innerHeight - r.top + 6)}px`;
  pop.querySelector('a')?.focus();
}
/** T140: "Closed · opens Mon 9:30 AM" style, in this device's time; '' when the market isn't known. */
function marketText(m) {
  const kind = marketNote(m);
  if (!kind) return '';
  const time = sameLocalDay(m.at) ? clock(m.at) : day(m.at);
  if (kind === 'open') return t('Open · closes {time}', { time });
  if (kind === 'early') return t('Open · closes early, {time}', { time });
  if (kind === 'holiday') return t('Closed for a holiday · opens {time}', { time });
  return t('Closed · opens {time}', { time });
}

function link(href, text) {
  const a = h('a', 'tk-pop-link', text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}
function closePop(focus) {
  const pop = $('#tk-pop');
  if (!pop || pop.hidden) return;
  pop.hidden = true;
  popFrom?.closest('.tk-bar')?.classList.remove('tk-held');
  if (focus && popFrom?.isConnected) popFrom.focus();
  popFrom = null;
}

/** Tests and Settings: the current settings. */
export const tickerSettings = () => state.settings;
