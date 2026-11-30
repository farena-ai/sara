// T130: Settings → You → Tickers (web/tickers.js draws the bars; src/tickers.ts keeps the choices).
// Every change saves at once (PUT /api/tickers, only what changed) and the bars follow. The team
// search reads ESPN's team list only when someone types in it.
import { t } from './naming.js';
import { LEAGUE_NAMES, startTickers } from './tickers.js';

/** @type {{ api: (path: string, o?: object) => Promise<any> } | null} */
let ctx = null;
let view = null;
const $ = (s) => document.querySelector(s);

const CATEGORY_NAMES = {
  top: () => t('Top stories'), world: () => t('World'), us: () => t('United States'), business: () => t('Business and markets'), technology: () => t('Technology'),
  science: () => t('Science'), health: () => t('Health'), politics: () => t('Politics'), sports: () => t('Sports'), entertainment: () => t('Arts and entertainment'),
};
/** The league list in three groups, NCAA together. */
export const LEAGUE_GROUPS = [
  { name: () => t('Pro leagues'), keys: ['nfl', 'nba', 'wnba', 'mlb', 'nhl', 'mls', 'nwsl', 'cfl'] },
  { name: () => t('College (NCAA)'), keys: ['ncaaf', 'ncaab', 'ncaaw', 'ncaabase', 'ncaasoft', 'ncaahockey', 'ncaawhockey', 'ncaavb', 'ncaamvb', 'ncaalax', 'ncaawlax', 'ncaamsoc', 'ncaawsoc'] },
  { name: () => t('Soccer'), keys: ['epl', 'laliga', 'bundesliga', 'seriea', 'ligue1', 'ucl', 'uel', 'efl', 'ligamx', 'worldcup'] },
];
const leagueName = (k) => LEAGUE_NAMES[k]?.() ?? k.toUpperCase();

function h(tag, cls = '', text = '') {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
}
function say(text) {
  const st = $('#tk-status');
  if (st) st.textContent = text;
}

export function initTickerSettings(c) {
  ctx = c;
  const on = (id, ev, fn) => $(id)?.addEventListener(ev, fn);
  on('#tk-news-on', 'change', (e) => void save({ news: { on: e.target.checked } }));
  on('#tk-news-speed', 'change', (e) => void save({ news: { speed: e.target.value } }));
  on('#tk-st-on', 'change', (e) => void save({ stocks: { on: e.target.checked } }));
  on('#tk-st-speed', 'change', (e) => void save({ stocks: { speed: e.target.value } }));
  for (const k of ['indices', 'active', 'gainers', 'losers']) on(`#tk-st-${k}`, 'change', (e) => void save({ stocks: { [k]: e.target.checked } }));
  on('#tk-st-count', 'change', (e) => void save({ stocks: { count: Number(e.target.value) } }));
  on('#tk-st-change', 'change', (e) => void save({ stocks: { changeAs: e.target.value } }));
  on('#tk-sp-on', 'change', (e) => void save({ sports: { on: e.target.checked } }));
  on('#tk-sp-speed', 'change', (e) => void save({ sports: { speed: e.target.value } }));
  on('#tk-sp-show', 'change', (e) => void save({ sports: { show: e.target.value } }));
  on('#tk-sp-pin', 'change', (e) => void save({ sports: { pin: e.target.checked } }));
  on('#tk-news-feed-add', 'click', () => addFeed());
  on('#tk-news-feed', 'keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addFeed();
    }
  });
  on('#tk-st-symbol-add', 'click', () => addSymbol());
  on('#tk-st-symbol', 'keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addSymbol();
    }
  });
  let timer = 0;
  on('#tk-sp-fav-q', 'input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => void findTeams(), 350);
  });
  on('#tk-sp-fav-league', 'change', () => void findTeams());
}

/** The page opened: read the choices and draw the lists. */
export async function loadTickerSettings() {
  if (!ctx || !$('#tk-set')) return;
  try {
    view = await ctx.api('/tickers');
  } catch (err) {
    say(err.message);
    return;
  }
  render();
}

async function save(patch, done = t('Saved.')) {
  if (!ctx) return;
  say(t('Saving…'));
  try {
    view = await ctx.api('/tickers', { method: 'PUT', body: patch });
    say(done);
    render();
    void startTickers();
  } catch (err) {
    say(err.message);
    if (view) render();
  }
}

function check(label, checked, onChange) {
  const l = h('label', 'row tk-check');
  const box = h('input');
  box.type = 'checkbox';
  box.checked = checked;
  box.addEventListener('change', () => onChange(box.checked));
  l.append(box, document.createTextNode(` ${label}`));
  return l;
}
function chip(text, removeLabel, onRemove) {
  const li = h('li', 'tk-chip');
  li.append(h('span', '', text));
  const x = h('button', 'ghost small tk-chip-x', '×');
  x.type = 'button';
  x.setAttribute('aria-label', removeLabel);
  x.addEventListener('click', onRemove);
  li.append(x);
  return li;
}

function render() {
  if (!view) return;
  const s = view.settings;
  $('#tk-private').hidden = !view.privateLocal;
  const val = (id, v) => {
    const n = $(id);
    if (n && document.activeElement !== n) n.value = String(v);
  };
  $('#tk-news-on').checked = s.news.on;
  val('#tk-news-speed', s.news.speed);
  $('#tk-st-on').checked = s.stocks.on;
  val('#tk-st-speed', s.stocks.speed);
  for (const k of ['indices', 'active', 'gainers', 'losers']) $(`#tk-st-${k}`).checked = s.stocks[k];
  val('#tk-st-count', s.stocks.count);
  val('#tk-st-change', s.stocks.changeAs ?? 'percent');
  $('#tk-sp-on').checked = s.sports.on;
  val('#tk-sp-speed', s.sports.speed);
  val('#tk-sp-show', s.sports.show);
  $('#tk-sp-pin').checked = s.sports.pin;
  // News: sources and categories.
  $('#tk-news-sources').replaceChildren(...view.sources.map((src) => check(src.label, s.news.sources.includes(src.id), (c) => void save({ news: { sources: c ? [...s.news.sources, src.id] : s.news.sources.filter((x) => x !== src.id) } }))));
  $('#tk-news-cats').replaceChildren(...view.categories.map((cat) => check(CATEGORY_NAMES[cat]?.() ?? cat, s.news.categories.includes(cat), (c) => void save({ news: { categories: c ? [...s.news.categories, cat] : s.news.categories.filter((x) => x !== cat) } }))));
  $('#tk-news-custom').replaceChildren(...s.news.custom.map((u) => chip(u.replace(/^https:\/\//, ''), t('Remove this feed'), () => void save({ news: { custom: s.news.custom.filter((x) => x !== u) } }))));
  $('#tk-st-symbols').replaceChildren(...s.stocks.symbols.map((sym) => chip(sym, t('Remove {symbol}', { symbol: sym }), () => void save({ stocks: { symbols: s.stocks.symbols.filter((x) => x !== sym) } }))));
  // Sports: leagues in groups, NCAA together.
  const groups = LEAGUE_GROUPS.map((g) => {
    const box = h('div', 'tk-league-group');
    box.append(h('p', 'tk-league-h', g.name()));
    const list = h('div', 'tk-checks');
    for (const k of g.keys.filter((x) => view.leagues.includes(x))) list.append(check(leagueName(k), s.sports.leagues.includes(k), (c) => void save({ sports: { leagues: c ? [...s.sports.leagues, k] : s.sports.leagues.filter((x) => x !== k) } })));
    box.append(list);
    return box;
  });
  $('#tk-sp-leagues').replaceChildren(...groups);
  const sel = $('#tk-sp-fav-league');
  if (sel && !sel.options.length) {
    for (const g of LEAGUE_GROUPS) {
      const og = h('optgroup');
      og.label = g.name();
      for (const k of g.keys) {
        const o = h('option', '', leagueName(k));
        o.value = k;
        og.append(o);
      }
      sel.append(og);
    }
  }
  $('#tk-sp-favs').replaceChildren(...s.sports.favorites.map((f) => chip(`${f.name || f.abbr} · ${leagueName(f.league)}`, t('Remove {team}', { team: f.name || f.abbr }), () => void save({ sports: { favorites: s.sports.favorites.filter((x) => !(x.league === f.league && x.id === f.id)) } }))));
}

function addFeed() {
  const box = $('#tk-news-feed');
  const raw = box.value.trim();
  if (!raw) return;
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    u = null;
  }
  if (!u || u.protocol !== 'https:') return say(t('Use an https:// address.'));
  const custom = view?.settings.news.custom ?? [];
  if (custom.length >= 5) return say(t('At most 5 feeds of your own.'));
  box.value = '';
  void save({ news: { custom: [...custom, u.href] } }, t('Added. It shows with the next update.'));
}

function addSymbol() {
  const box = $('#tk-st-symbol');
  const sym = box.value.trim().toUpperCase().replace(/^\$/, '');
  if (!sym) return;
  if (!/^\^?[A-Z0-9][A-Z0-9.\-^=]{0,14}$/.test(sym)) return say(t('That isn’t a ticker symbol.'));
  const list = view?.settings.stocks.symbols ?? [];
  if (list.length >= 20) return say(t('At most 20 symbols of your own.'));
  box.value = '';
  if (!list.includes(sym)) void save({ stocks: { symbols: [...list, sym] } });
}

async function findTeams() {
  const out = $('#tk-sp-fav-results');
  const q = $('#tk-sp-fav-q').value.trim();
  const league = $('#tk-sp-fav-league').value;
  if (!q || !league) return out.replaceChildren();
  try {
    const r = await ctx.api(`/tickers/teams?league=${encodeURIComponent(league)}&q=${encodeURIComponent(q)}`);
    if (!r.teams.length) return out.replaceChildren(h('li', 'muted small', t('No team by that name.')));
    out.replaceChildren(...r.teams.map((team) => {
      const li = h('li');
      const b = h('button', 'ghost small', `${team.name} (${team.abbr})`);
      b.type = 'button';
      b.addEventListener('click', () => {
        const favs = view?.settings.sports.favorites ?? [];
        if (!favs.some((f) => f.league === league && f.id === team.id)) void save({ sports: { favorites: [...favs, { league, id: team.id, abbr: team.abbr, name: team.name }] } }, t('Added to your favorite teams.'));
        out.replaceChildren();
        $('#tk-sp-fav-q').value = '';
      });
      li.append(b);
      return li;
    }));
  } catch (err) {
    out.replaceChildren(h('li', 'muted small', err.message));
  }
}
