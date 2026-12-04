// T208 F (owner, 2026-12-03): people, status and ease on the project page's Home tab (docs/PROJECT_EASE.md).
// Top (#pe-top): the health line (53), simple or expert view (48), what she is doing right now (49,
// live from the event stream), the budget (50) and the sign-off status (45).
// Below (#pe-more, "People and sharing"): the project website (42), share links (44) and sign-offs (45),
// the feedback inbox (43) and the weekly status report (46).
// Also: the health dot of each project in the sidebar and the simple view of a project's chats.
// Routes: /api/project-ease/... (src/routes/project-ease.ts). Strings through t(); the owner's own
// words (titles, feedback, report text) are never translated (data-raw).
import { agoWords } from './project-home.js';
import { serverText, t } from './naming.js';
import { onLevel } from './ui-level.js';
import { approval as w2Approval } from './work2-kit.js';

const $ = (s) => document.querySelector(s);

async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? 'GET',
    headers: opts.body !== undefined ? { 'content-type': 'application/json' } : {},
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(serverText(data, `HTTP ${res.status}`)), { status: res.status });
  return data;
}

function node(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function button(label, cls, fn) {
  const b = node('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', fn);
  return b;
}
function tipButton(text) {
  const b = node('button', 'tip', '?');
  b.type = 'button';
  b.dataset.tip = text;
  b.setAttribute('aria-label', text);
  return b;
}
const raw = (n) => {
  n.dataset.raw = '';
  return n;
};
const empty = (text) => node('p', 'muted small', text);
function heading(text, tip, ...extra) {
  const h = node('h3', 'pe-h', text);
  if (tip) h.append(' ', tipButton(tip));
  for (const x of extra) h.append(' ', x);
  return h;
}
function field(label, input) {
  const l = node('label', 'pe-field');
  l.append(node('span', 'small', label), input);
  return l;
}
function input(type, value, attrs = {}) {
  const i = node('input');
  i.type = type;
  if (value !== undefined && value !== null) i.value = String(value);
  for (const [k, v] of Object.entries(attrs)) i.setAttribute(k, String(v));
  return i;
}
function select(options, value, label) {
  const s = node('select');
  for (const [v, text] of options) {
    const o = node('option', '', text);
    o.value = v;
    s.append(o);
  }
  if (value !== undefined && value !== null) s.value = value;
  if (label) s.setAttribute('aria-label', label);
  return s;
}
function check(label, on) {
  const l = node('label', 'row pe-check');
  const c = input('checkbox');
  c.checked = Boolean(on);
  l.append(c, ' ', node('span', '', label));
  return { box: l, input: c };
}
function card(cls = '') {
  return node('section', `phm-card pe-card ${cls}`.trim());
}
const status = () => node('p', 'muted small pe-status');
async function copyText(text, say) {
  try {
    await navigator.clipboard.writeText(text);
    say.textContent = t('Copied.');
  } catch {
    say.textContent = t('Select the text and copy it yourself.');
  }
}
const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');

const LEVEL_WORDS = () => ({ good: t('Healthy'), attention: t('Needs a look'), blocked: t('Waiting on you'), new: t('Just started') });
const EXPIRY_WORDS = () => ({ '1h': t('1 hour'), '1d': t('1 day'), '7d': t('7 days'), '30d': t('30 days'), '90d': t('90 days'), '365d': t('1 year') });
const READER_WORDS = () => ({ me: t('For me'), boss: t('For my boss'), client: t('For a client') });
const VIA_WORDS = () => ({ email: t('Email'), telegram: t('Telegram'), discord: t('Discord') });
const FB_KIND_WORDS = () => ({ bug: t('Bug'), request: t('Request'), question: t('Question'), praise: t('Praise'), other: t('Other') });
const SUGGEST_WORDS = () => ({ card: t('Suggests: make it a to-do'), reply: t('Suggests: reply'), decline: t('Suggests: say no (the brief says not doing)'), merge: t('Suggests: same as an earlier one') });
const SIGNOFF_WORDS = () => ({ waiting: t('Waiting for an answer'), approved: t('Signed off'), changes: t('Changes asked for') });
/** T209 B: the app's languages, each in its own words (never translated). */
const langNames = { en: 'English', de: 'Deutsch', es: 'Español', fr: 'Français', 'pt-BR': 'Português (Brasil)', it: 'Italiano' };
const STEP_KINDS = () => ({ turn: t('Replying'), job: t('Job'), team: t('Team'), card: t('Board card') });

/** A health line in words (the server sends an en() key and its values). */
export function healthLine(h) {
  if (!h?.next?.key) return '';
  return t(h.next.key, h.next.params ?? {});
}

// ------------------------------------------------------------------ state

const ctx = { project: () => null, openConversation: null, close: null };
let shown = null; // { id, data }
let refreshTimer = 0;

export function initProjectEase(o) {
  Object.assign(ctx, o);
}

/** Overview, Ship or People of project `p` opened (web/project-home.js loadProjectHome). */
export async function mountProjectEase(p) {
  const top = $('#pe-top');
  const more = $('#pe-more');
  if (!p || !top || !more) return;
  if (shown?.id !== p.id) $('#pp-home')?.classList.remove('pe-details', 'pe-simple');
  top.replaceChildren(empty(t('Loading…')));
  more.replaceChildren();
  let d;
  try {
    d = await api(`/project-ease/${p.id}`);
  } catch (err) {
    // A household member or the demo: the owner's parts are simply not there.
    top.replaceChildren(...(err.status === 403 ? [] : [empty(err.message)]));
    return;
  }
  if (ctx.project()?.id !== p.id) return;
  shown = { id: p.id, data: d };
  drawTop(p, d);
  drawMore(p, d);
}

function drawTop(p, d) {
  const top = $('#pe-top');
  const home = $('#pp-home');
  // T209 E: the page's header shows the same health as a dot (web/project-tabs.js).
  document.dispatchEvent(new CustomEvent('pe-health', { detail: { id: p.id, level: d.health.level, line: healthLine(d.health) } }));
  home?.classList.toggle('pe-simple', d.view === 'simple');
  const row = node('div', 'pe-health');
  const dot = node('span', `pe-dot pe-${d.health.level}`);
  dot.setAttribute('aria-hidden', 'true');
  row.append(dot, node('strong', '', LEVEL_WORDS()[d.health.level] ?? ''), ' · ', raw(node('span', 'pe-next', healthLine(d.health))));
  row.append(' ', tipButton(t('One line on how this project stands: is the brief clear, are questions open, are the done-means checks met, did the brief move since the plan, the budget, and the best next step.')));
  // 48: simple or expert view.
  const view = node('div', 'pe-view');
  const simple = button(t('Simple'), `small ${d.view === 'simple' ? '' : 'ghost'}`, () => void setView(p, 'simple'));
  const expert = button(t('Expert'), `small ${d.view === 'expert' ? '' : 'ghost'}`, () => void setView(p, 'expert'));
  simple.setAttribute('aria-pressed', String(d.view === 'simple'));
  expert.setAttribute('aria-pressed', String(d.view === 'expert'));
  view.append(simple, expert, tipButton(t('Simple shows the goal, progress, questions and previews; code, checks and tool steps hide behind Details. Expert shows everything. Each project keeps its own choice.')));
  if (d.view === 'simple') {
    const det = button(home?.classList.contains('pe-details') ? t('Hide details') : t('Details'), 'ghost small', () => {
      home?.classList.toggle('pe-details');
      det.textContent = home?.classList.contains('pe-details') ? t('Hide details') : t('Details');
    });
    view.append(det);
  }
  const head = node('div', 'pe-head');
  head.append(row, view);
  const grid = node('div', 'pe-grid');
  grid.append(nowCard(d.now), budgetCard(p, d.budget));
  if (d.signoffs.length) grid.append(signoffStatusCard(p, d.signoffs));
  top.replaceChildren(head, grid);
}

async function setView(p, view) {
  try {
    await api(`/project-ease/${p.id}/view`, { method: 'PUT', body: { view } });
  } catch {
    /* the toggle stays as it was */
  }
  await mountProjectEase(p);
  void refreshDots();
}

// 49: what she is doing right now.
function nowCard(now) {
  const c = card('pe-now');
  c.append(heading(t('Right now'), t('What she is doing on this project at this moment: the step she is on, how far along it is, a rough time left from earlier work, and anything that waits on you. It updates by itself.')));
  if (!now.working && !now.waiting.length) {
    c.append(empty(t('She is not working on this project right now.')));
    return c;
  }
  if (now.current) c.append(raw(node('p', 'pe-current', now.current)));
  for (const s of now.steps) {
    const r = node('div', 'pp-item pe-step');
    r.append(node('small', 'muted', `${STEP_KINDS()[s.kind] ?? s.kind}: `), raw(node('span', '', s.label || t('Untitled'))));
    if (s.step) r.append(raw(node('small', 'muted', ` · ${s.step}`)));
    if (s.total) {
      const bar = node('progress', 'pe-bar');
      bar.max = s.total;
      bar.value = s.done;
      bar.setAttribute('aria-label', s.total === 1 ? t('{done} of 1 step', { done: s.done }) : t('{done} of {total} steps', { done: s.done, total: s.total }));
      r.append(' ', bar, node('small', 'muted', ` ${s.total === 1 ? t('{done} of 1 step', { done: s.done }) : t('{done} of {total} steps', { done: s.done, total: s.total })}`));
    }
    if (s.leftMin !== null && s.leftMin !== undefined) r.append(node('small', 'muted', ` · ${t('about {n} min left', { n: s.leftMin })}`));
    else if (s.since) r.append(node('small', 'muted', ` · ${agoWords(s.since)}`));
    if (s.conversationId) r.append(' ', button(t('Open'), 'ghost small', () => (ctx.close?.(), void ctx.openConversation?.(s.conversationId))));
    c.append(r);
  }
  if (now.waiting.length) {
    c.append(node('p', 'small pe-wait-h', t('Waiting on you')));
    for (const w of now.waiting) {
      const r = node('div', 'pp-item pe-wait');
      r.append(raw(node('span', '', w.text)));
      if (w.conversationId) r.append(' ', button(t('Open'), 'ghost small', () => (ctx.close?.(), void ctx.openConversation?.(w.conversationId))));
      c.append(r);
    }
  }
  return c;
}

// 50: the budget.
function budgetCard(p, st) {
  const c = card('pe-budget');
  c.append(heading(t('Budget'), t('A limit in hours, dollars or tokens for this project, per week, per month or in total. She warns you at 80%. At 100% she stops on this project, or asks you to go on, as you choose.')));
  const say = status();
  const spent = st.spent;
  const b = st.budget;
  if (b) {
    const pct = Math.round(st.frac * 100);
    const bar = node('progress', `pe-bar pe-${st.level}`);
    bar.max = 100;
    bar.value = Math.min(100, pct);
    bar.setAttribute('aria-label', t('{n}% used', { n: pct }));
    c.append(node('p', 'small', t('{n}% used', { n: pct })), bar);
  }
  const parts = [t('{n} h', { n: spent.hours }), `$${Number(spent.usd).toFixed(2)}`, spent.tokens === 1 ? t('1 token') : t('{n} tokens', { n: spent.tokens.toLocaleString() })];
  c.append(node('p', 'muted small', `${b ? ({ week: t('This week'), month: t('This month'), total: t('In total') })[b.period] : t('This month')}: ${parts.join(' · ')}`));
  if (st.spent?.unpriced) c.append(empty(t('Some model calls have no price: they count in tokens only.')));
  if (st.usdIgnored) c.append(empty(t('The models here are paid by subscription, so dollars are not counted; hours and tokens are.')));
  if (st.level === 'reached' && st.atLimit === 'ask') {
    c.append(node('p', 'small pe-reached', t('The budget is used up. She waits for you.')), button(t('Go on (25% more)'), 'small', async () => {
      try {
        await api(`/project-ease/${p.id}/budget/more`, { method: 'POST', body: {} });
        await mountProjectEase(p);
      } catch (err) {
        say.textContent = err.message;
      }
    }));
  } else if (st.level === 'reached') c.append(node('p', 'small pe-reached', t('The budget is used up. She has stopped on this project.')));
  const form = node('div', 'pe-form pe-budget-form');
  const hours = input('number', b?.hours || '', { min: 0, step: 0.5, 'aria-label': t('Hours') });
  const usd = input('number', b?.usd || '', { min: 0, step: 1, 'aria-label': t('Dollars') });
  const tokens = input('number', b?.tokens || '', { min: 0, step: 1000, 'aria-label': t('Tokens') });
  const period = select([['week', t('Per week')], ['month', t('Per month')], ['total', t('In total')]], b?.period ?? 'month', t('Period'));
  const atLimit = select([['', t('As in Settings')], ['ask', t('Ask me to go on')], ['stop', t('Stop')]], b?.atLimit ?? '', t('At 100%'));
  form.append(field(t('Hours'), hours), field(t('Dollars'), usd), field(t('Tokens'), tokens), field(t('Period'), period), field(t('At 100%'), atLimit));
  const save = button(t('Save'), 'small', async () => {
    try {
      await api(`/project-ease/${p.id}/budget`, { method: 'PUT', body: { hours: Number(hours.value) || 0, usd: Number(usd.value) || 0, tokens: Number(tokens.value) || 0, period: period.value, atLimit: atLimit.value || null } });
      await mountProjectEase(p);
    } catch (err) {
      say.textContent = err.message;
    }
  });
  const acts = node('div', 'pe-acts');
  acts.append(save);
  if (b) {
    acts.append(button(t('Remove the budget'), 'ghost small', async () => {
      try {
        await api(`/project-ease/${p.id}/budget`, { method: 'DELETE' });
        await mountProjectEase(p);
      } catch (err) {
        say.textContent = err.message;
      }
    }));
  }
  const det = node('details', 'pe-budget-set');
  det.append(node('summary', 'small', b ? t('Change the budget') : t('Set a budget')), form, acts);
  c.append(det, say);
  return c;
}

// 45: how the sign-offs stand (top), with Seen and Close.
function signoffStatusCard(p, list) {
  const c = card('pe-signoffs');
  c.append(heading(t('Sign-off'), t('Things you asked someone to approve through a shared page. You see when they approve or ask for changes; their comments also become to-dos on the board.')));
  for (const s of list) {
    const r = node('div', `pp-item pe-so pe-so-${s.status}`);
    r.append(raw(node('span', '', s.title)), node('small', 'muted', ` · ${SIGNOFF_WORDS()[s.status] ?? s.status}`));
    if (s.decidedBy) r.append(raw(node('small', 'muted', ` · ${s.decidedBy}`)));
    if (s.comments) r.append(node('small', 'muted', ` · ${s.comments === 1 ? t('1 comment') : t('{n} comments', { n: s.comments })}`));
    if (s.status !== 'waiting' && !s.seen) r.append(' ', button(t('Seen'), 'ghost small', () => void patchSignoff(p, s.id, { seen: true })));
    r.append(' ', button(t('Close'), 'ghost small', () => void patchSignoff(p, s.id, { close: true })));
    c.append(r);
  }
  return c;
}
async function patchSignoff(p, id, body) {
  try {
    await api(`/project-ease/${p.id}/signoffs/${id}`, { method: 'PATCH', body });
  } catch {
    /* shown again as it is */
  }
  await mountProjectEase(p);
}

// ------------------------------------------------------------------ people and sharing

function drawMore(p, d) {
  const more = $('#pe-more');
  more.replaceChildren(
    heading(t('People and sharing'), t('Show the project to other people: a small website, a page with a private link, sign-off, a feedback form and a weekly report. Nothing is public until you turn it on, and you can stop any link.')),
  );
  const grid = node('div', 'pe-grid');
  more.append(grid);
  // T209 E: the website has its own slot on the Ship tab (#pe-site); the rest is the People tab.
  const site = $('#pe-site');
  site?.replaceChildren();
  for (const [fn, cls] of [[siteCard, 'pe-site pe-expert'], [shareCard, 'pe-share'], [feedbackCard, 'pe-feedback'], [reportCard, 'pe-report']]) {
    const c = card(cls);
    (fn === siteCard && site ? site : grid).append(c);
    void fn(c, p, d).catch((err) => c.replaceChildren(empty(err.message)));
  }
}

// 42: the project website.
async function siteCard(c, p) {
  const r = await api(`/project-ease/${p.id}/site`);
  c.replaceChildren(heading(t('Website'), t('She makes a small website from the brief, the README and the docs: a front page and the docs as pages. With a workspace it goes in its site folder; publish it with one of your deploy targets.')));
  const say = status();
  if (r.site) {
    const pages = r.site.files.filter((f) => f.endsWith('.html')).length;
    c.append(node('p', 'small', pages === 1 ? t('Made {when}: 1 page', { when: agoWords(r.site.madeAt) }) : t('Made {when}: {n} pages', { when: agoWords(r.site.madeAt), n: pages })));
  }
  else c.append(empty(t('No website yet.')));
  const acts = node('div', 'pe-acts');
  acts.append(button(r.site ? t('Make it again') : t('Make the website'), 'small', async () => {
    say.textContent = t('Working…');
    try {
      await api(`/project-ease/${p.id}/site`, { method: 'POST', body: {} });
      await siteCard(c, p);
    } catch (err) {
      say.textContent = err.message;
    }
  }));
  const frame = node('iframe', 'pe-frame');
  frame.hidden = true;
  frame.setAttribute('sandbox', '');
  frame.title = t('Website preview');
  if (r.site) {
    acts.append(button(t('Preview'), 'ghost small', async () => {
      try {
        const pv = await api(`/project-ease/${p.id}/site/preview`, { method: 'POST', body: {} });
        frame.src = pv.url;
        frame.hidden = false;
      } catch (err) {
        say.textContent = err.message;
      }
    }));
    if (r.workspace && r.targets.length) {
      const to = select(r.targets.map((x) => [String(x.id), x.name]), String(r.targets[0].id), t('Deploy target'));
      acts.append(to, button(t('Publish'), 'ghost small', async () => {
        try {
          await api(`/shipping/project/${encodeURIComponent(r.workspace)}/targets/${to.value}/deploy`, { method: 'POST', body: {} });
          say.textContent = t('Waiting for your OK in the chat.');
        } catch (err) {
          say.textContent = err.message;
        }
      }));
    } else if (r.workspace) acts.append(node('small', 'muted', t('Add a deploy target under Shipping code to publish it.')));
  }
  c.append(acts, say, frame);
  if (r.targets.length) {
    const COSTS = {
      ssh: () => t('Free: your own server.'),
      systemd: () => t('Free: your own server.'),
      container: () => t('Free: your own server.'),
      'cloudflare-pages': () => t('Free on the Cloudflare Pages free plan. Needs the project secrets CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.'),
      fly: () => t('Fly bills by use (the smallest machine is about 2 dollars a month). She deploys only to an app you made. Needs the project secret FLY_API_TOKEN.'),
      vercel: () => t('Free on the Vercel Hobby plan (personal, non-commercial use); she never changes your plan. Needs the project secret VERCEL_TOKEN.'),
    };
    const ul = node('ul', 'small');
    for (const x of r.targets) ul.append(node('li', '', `${x.name}: ${COSTS[x.kind]?.() ?? ''}`));
    c.append(ul);
  }
  hostPart(c, p, r, say);
  await blogPart(c, p, r, say);
}

// T212 W7: host the website on this server (free), only after his OK on the card.
function hostPart(c, p, r, say) {
  const box = node('div', 'pe-acts');
  if (r.hosted) {
    const a = node('a', 'small', r.hosted.url);
    a.href = r.hosted.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    box.append(node('span', 'small', t('On this server:')), a, button(t('Update it'), 'ghost small', () => void host()), button(t('Take it down'), 'ghost small', async () => {
      try {
        await api(`/project-ease/${p.id}/site/host`, { method: 'DELETE' });
        await siteCard(c, p);
      } catch (err) {
        say.textContent = err.message;
      }
    }));
  } else if (r.site) box.append(button(t('Host it on this server'), 'ghost small', () => void host()), tipButton(t('Free: this server serves the site at its own address, for anyone with the link. It goes up only after your OK on the card, and you can take it down any time.')));
  async function host() {
    try {
      const h = await api(`/project-ease/${p.id}/site/host`, { method: 'POST', body: {} });
      w2Approval(c, h, () => siteCard(c, p));
    } catch (err) {
      say.textContent = err.message;
    }
  }
  c.append(box);
}

// T212 W7: pages from the brief, the site's own pages and a blog.
async function blogPart(c, p, r, say) {
  const bp = check(t('Pages from the brief (About and Roadmap)'), r.briefPages);
  bp.box.append(' ', tipButton(t('Adds an About page from the brief’s goal and audience, and a Roadmap page from its milestones. Make the website again to see them.')));
  bp.input.addEventListener('change', async () => {
    try {
      await api(`/project-ease/${p.id}/site/brief-pages`, { method: 'PUT', body: { on: bp.input.checked } });
      say.textContent = t('Saved. Make the website again to see it.');
    } catch (err) {
      say.textContent = err.message;
    }
  });
  c.append(bp.box, heading(t('Blog and pages'), t('Write posts and extra pages here or ask her in chat. Only published ones go on the website, the next time it is made.')));
  for (const it of r.items) {
    const row = node('div', 'pe-acts');
    row.append(node('strong', 'small', it.title), node('span', 'muted small', `${it.kind === 'post' ? t('Post') : t('Page')} · ${it.status === 'published' ? t('Published') : t('Draft')}${it.date ? ` · ${it.date}` : ''}`));
    row.append(
      button(t('Edit'), 'ghost small', () => editor(it)),
      button(it.status === 'published' ? t('Unpublish') : t('Publish'), 'ghost small', async () => {
        try {
          await api(`/project-ease/${p.id}/site/items/${it.id}/${it.status === 'published' ? 'unpublish' : 'publish'}`, { method: 'POST', body: {} });
          await siteCard(c, p);
        } catch (err) {
          say.textContent = err.message;
        }
      }),
      button(t('Remove'), 'ghost small', async () => {
        try {
          await api(`/project-ease/${p.id}/site/items/${it.id}`, { method: 'DELETE' });
          await siteCard(c, p);
        } catch (err) {
          say.textContent = err.message;
        }
      }),
    );
    c.append(row);
  }
  const form = node('div', 'pe-form');
  c.append(form);
  function editor(it) {
    const kind = select([['post', t('Post')], ['page', t('Page')]], it?.kind ?? 'post', t('Kind'));
    if (it) kind.disabled = true;
    const title = input('text', it?.title ?? '', { 'aria-label': t('Title') });
    const text = node('textarea');
    text.value = it?.body ?? '';
    text.rows = 8;
    text.setAttribute('aria-label', t('Text (Markdown)'));
    form.replaceChildren(field(t('Kind'), kind), field(t('Title'), title), field(t('Text (Markdown)'), text));
    const row = node('div', 'pe-acts');
    row.append(button(t('Save'), 'small', async () => {
      try {
        if (it) await api(`/project-ease/${p.id}/site/items/${it.id}`, { method: 'PATCH', body: { title: title.value, body: text.value } });
        else await api(`/project-ease/${p.id}/site/items`, { method: 'POST', body: { kind: kind.value, title: title.value, body: text.value } });
        await siteCard(c, p);
      } catch (err) {
        say.textContent = err.message;
      }
    }), button(t('Cancel'), 'ghost small', () => form.replaceChildren(button(t('New post or page'), 'ghost small', () => editor()))));
    form.append(row);
  }
  form.append(button(t('New post or page'), 'ghost small', () => editor()));
}

// 44 + 45: share links and sign-offs.
async function shareCard(c, p) {
  const r = await api(`/project-ease/${p.id}/shares`);
  c.replaceChildren(heading(t('Share a page'), t('A read-only page about this project for people without an account: the goal, what is done, what she is doing and the questions you pick. Never chats, files or costs. The link is private, ends on its own and you can stop it.')));
  if (r.blocked) {
    c.append(empty(r.blocked));
    return;
  }
  const say = status();
  // A new link.
  const det = node('details', 'pe-new');
  det.append(node('summary', 'small', t('New link')));
  const title = input('text', p.name, { maxlength: 120, 'aria-label': t('Page title') });
  const exp = select(r.expiries.map((x) => [x, EXPIRY_WORDS()[x] ?? x]), r.defaultExpiry, t('Ends after'));
  const brief = check(t('The goal and who it is for'), true);
  const done = check(t('What is done'), true);
  const doing = check(t('What she is doing'), true);
  det.append(field(t('Page title'), title), field(t('Ends after'), exp), brief.box, done.box, doing.box);
  const qs = r.questions.map((q) => {
    const x = check(q.text, false);
    raw(x.box.querySelector('span'));
    return { id: q.id, ...x };
  });
  if (qs.length) {
    det.append(node('p', 'small', t('Questions to ask the reader')));
    for (const q of qs) det.append(q.box);
  }
  const options = () => ({ brief: brief.input.checked, done: done.input.checked, doing: doing.input.checked, questions: qs.filter((q) => q.input.checked).map((q) => q.id) });
  const preview = node('div', 'pe-preview');
  const made = node('div', 'pe-made');
  const acts = node('div', 'pe-acts');
  acts.append(
    button(t('See what it shows'), 'ghost small', async () => {
      try {
        const pv = await api(`/project-ease/${p.id}/shares/preview`, { method: 'POST', body: { title: title.value, options: options() } });
        preview.replaceChildren(pagePreview(pv.page));
      } catch (err) {
        say.textContent = err.message;
      }
    }),
    button(t('Make the link'), 'small', async () => {
      try {
        const m = await api(`/project-ease/${p.id}/shares`, { method: 'POST', body: { title: title.value, expires: exp.value, options: options() } });
        made.replaceChildren(onceLink(m.link, t('Copy the link now: it is shown only this once.')));
        await listShares();
      } catch (err) {
        say.textContent = err.message;
      }
    }),
  );
  det.append(acts, preview);
  c.append(det, made);
  const list = node('div', 'pp-list pe-links');
  c.append(list, say);
  const listShares = async () => {
    // T209 E: a copy, so clearing r.shares (the next call asks again) does not empty this one.
    const now = r.shares === undefined ? await api(`/project-ease/${p.id}/shares`) : { ...r };
    r.shares = undefined;
    list.replaceChildren(...(now.shares.length ? [] : [empty(t('No live links.'))]));
    for (const s of now.shares) {
      const row = node('div', 'pp-item pe-link');
      row.append(raw(node('span', '', s.title)), node('small', 'muted', ` · ${t('ends {date}', { date: day(s.expiresAt) })} · ${s.views === 1 ? t('1 view') : t('{n} views', { n: s.views })}`));
      row.append(' ', button(t('Ask for sign-off'), 'ghost small', () => signoffForm(row, p, s, () => void shareCard(c, p))));
      row.append(' ', button(t('Stop the link'), 'ghost small', async () => {
        try {
          await api(`/project-ease/${p.id}/shares/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
          await shareCard(c, p);
        } catch (err) {
          say.textContent = err.message;
        }
      }));
      list.append(row);
    }
    const sos = now.signoffs ?? [];
    if (sos.length) {
      list.append(node('p', 'small pe-sub', t('Sign-off')));
      for (const s of sos) {
        const row = node('div', `pp-item pe-so pe-so-${s.status}`);
        row.append(raw(node('span', '', s.title)), node('small', 'muted', ` · ${s.closedAt ? t('Closed') : (SIGNOFF_WORDS()[s.status] ?? s.status)}`));
        for (const cm of s.comments.slice(-3)) row.append(raw(node('p', 'small muted pe-comment', `${cm.name || t('A reader')}: ${cm.text}`)));
        list.append(row);
      }
    }
  };
  await listShares();
}

function onceLink(link, note) {
  const box = node('div', 'pe-once');
  const i = input('text', link, { readonly: '', 'aria-label': t('Link') });
  const say = node('small', 'muted');
  box.append(node('p', 'small', note), i, button(t('Copy'), 'small', () => void copyText(link, say)), say);
  return box;
}

/** The page as the reader will see it (from the server's scrubbed page data). */
function pagePreview(pg) {
  const box = node('div', 'pe-pv');
  box.append(raw(node('strong', '', pg.title)));
  if (pg.brief?.goal) box.append(raw(node('p', 'small', pg.brief.goal)));
  if (pg.done.length) box.append(node('p', 'small', `${t('Done')}: ${pg.done.length}`));
  if (pg.doing.length) box.append(node('p', 'small', `${t('Doing')}: ${pg.doing.length}`));
  if (pg.questions.length) box.append(node('p', 'small', `${t('Questions')}: ${pg.questions.length}`));
  box.append(empty(t('No chats, files, costs or private notes are ever on the page.')));
  return box;
}

function signoffForm(row, p, share, done) {
  if (row.querySelector('.pe-so-form')) return;
  const f = node('div', 'pe-form pe-so-form');
  const title = input('text', '', { maxlength: 160, 'aria-label': t('What to sign off') });
  title.placeholder = t('e.g. The new home page');
  const kind = select([['link', t('A link')], ['text', t('Some text')], ['file', t('A file in the workspace')]], 'link', t('What it is'));
  const value = node('textarea', 'pe-so-value');
  value.rows = 3;
  value.maxLength = 20000;
  value.setAttribute('aria-label', t('The link, text or file path'));
  const say = status();
  f.append(field(t('What to sign off'), title), field(t('What it is'), kind), field(t('The link, text or file path'), value));
  f.append(button(t('Ask for sign-off'), 'small', async () => {
    const v = value.value.trim();
    const body = { shareId: share.id, title: title.value, kind: kind.value, ...(kind.value === 'link' ? { url: v } : kind.value === 'text' ? { body: v } : { path: v }) };
    try {
      await api(`/project-ease/${p.id}/signoffs`, { method: 'POST', body });
      done();
    } catch (err) {
      say.textContent = err.message;
    }
  }), say);
  row.append(f);
}

// 43: the feedback inbox.
async function feedbackCard(c, p) {
  const r = await api(`/project-ease/${p.id}/feedback`);
  c.replaceChildren(heading(t('Feedback'), t('A small form people can fill in (as a link or inside your own site). Each report lands here sorted: bug or request, how urgent, and how it fits the brief. You decide what becomes a to-do.')));
  const say = status();
  const made = node('div', 'pe-made');
  if (r.form.on) {
    c.append(node('p', 'small', r.form.today === 1 ? t('The form is on until {date}. Today: 1 report.', { date: day(r.form.expiresAt) }) : t('The form is on until {date}. Today: {n} reports.', { date: day(r.form.expiresAt), n: r.form.today })));
    const auto = check(t('Put new reports on the board right away'), r.form.autoCards);
    auto.box.append(' ', tipButton(t('Off: reports wait here for you. On: each new report also becomes a to-do on this project’s board.')));
    auto.input.addEventListener('change', async () => {
      try {
        await api(`/project-ease/${p.id}/feedback/form`, { method: 'PUT', body: { autoCards: auto.input.checked } });
      } catch (err) {
        say.textContent = err.message;
      }
    });
    const acts = node('div', 'pe-acts');
    acts.append(
      button(t('New link'), 'ghost small', () => void formOn(p, c, made, say, r.form.autoCards, '90d')),
      button(t('Turn the form off'), 'ghost small', async () => {
        try {
          await api(`/project-ease/${p.id}/feedback/form`, { method: 'DELETE' });
          await feedbackCard(c, p);
        } catch (err) {
          say.textContent = err.message;
        }
      }),
    );
    c.append(auto.box, acts);
  } else if (r.blocked) c.append(empty(r.blocked));
  else {
    const exp = select(r.expiries.map((x) => [x, EXPIRY_WORDS()[x] ?? x]), '90d', t('Ends after'));
    const acts = node('div', 'pe-acts');
    acts.append(field(t('Ends after'), exp), button(t('Turn the form on'), 'small', () => void formOn(p, c, made, say, false, exp.value)));
    c.append(empty(t('The form is off.')), acts);
  }
  c.append(made, mailPart(c, p, r.mail, say));
  const gh = node('div', 'pe-acts');
  gh.append(button(t('Bring in GitHub issues'), 'ghost small', async () => {
    try {
      const x = await api(`/project-ease/${p.id}/feedback/github`, { method: 'POST', body: {} });
      say.textContent = t('{n} new from GitHub.', { n: x.added ?? 0 });
      await drawInbox();
    } catch (err) {
      say.textContent = err.message;
    }
  }), tipButton(t('The issues she already reads from this project’s GitHub repository (Settings, GitHub watch) come in here as feedback, once each.')));
  const filter = select([['new', t('New')], ['carded', t('On the board')], ['dismissed', t('Put aside')], ['', t('All')]], 'new', t('Show'));
  const list = node('div', 'pp-list pe-inbox');
  const drawInbox = async () => {
    const x = await api(`/project-ease/${p.id}/feedback${filter.value ? `?status=${filter.value}` : ''}`);
    list.replaceChildren(...(x.items.length ? x.items.map((it) => feedbackRow(p, it, drawInbox, say)) : [empty(t('Nothing here.'))]));
  };
  filter.addEventListener('change', () => void drawInbox());
  c.append(gh, field(t('Show'), filter), list, say);
  await drawInbox();
}

/** T209 B: opens a Settings page (web/app.js listens), closing the project page first. */
function openSettingsPage(page) {
  ctx.close?.();
  document.dispatchEvent(new CustomEvent('sara:open-settings', { detail: page }));
}

/** T209 B: feedback by email, once she has an email address of her own (src/project-feedback-mail.ts). */
function mailPart(c, p, m, say) {
  const box = node('div', 'pe-mail');
  if (!m) return box;
  if (!m.available || m.needsUpdate) {
    const line = node('p', 'muted small');
    line.append(m.available ? t('Feedback by email needs the newer Email add-on.') : t('Feedback by email starts when Sara has her own email address.'), ' ', button(m.available ? t('Update it') : t('Set up her email'), 'ghost small', () => openSettingsPage(m.setupPage)));
    box.append(line);
    return box;
  }
  const on = check(t('Feedback by email'), m.on);
  on.box.append(' ', tipButton(t('On by itself once she has her own email address. Mail to this project’s address lands here like a form report, with its attachments. She never answers it unless you turn on the thank-you.')));
  on.input.addEventListener('change', () => void putMail({ on: on.input.checked }));
  box.append(on.box);
  if (m.on && m.address) {
    const where = node('p', 'small pe-mail-to');
    const said = node('small', 'muted');
    where.append(t('People write to:'), ' ', raw(node('code', 'pe-code', m.address)), ' ', button(t('Copy'), 'ghost small', () => void copyText(m.address, said)));
    if (m.subjectTag) where.append(' ', t('with this in the subject:'), ' ', raw(node('code', 'pe-code', m.subjectTag)));
    where.append(' ', said);
    box.append(where, node('p', 'muted small', m.cap === 1 ? t('Today: {n} of 1 email.', { n: m.today }) : t('Today: {n} of {cap} emails.', { n: m.today, cap: m.cap })));
    const ack = check(t('Send a short thank-you'), m.ack);
    ack.box.append(' ', tipButton(t('Off: nobody gets an answer. On: a one-line thank-you goes back, only to senders whose mail provider checked their address.')));
    ack.input.addEventListener('change', () => void putMail({ ack: ack.input.checked }));
    const acts = node('div', 'pe-acts');
    acts.append(button(t('New address'), 'ghost small', async () => {
      try {
        await api(`/project-ease/${p.id}/feedback/mail/new`, { method: 'POST', body: {} });
        await feedbackCard(c, p);
      } catch (err) {
        say.textContent = err.message;
      }
    }), tipButton(t('Gives this project a new feedback address. Mail to the old one is no longer taken, for example after spam.')));
    box.append(ack.box, acts);
  }
  async function putMail(body) {
    try {
      await api(`/project-ease/${p.id}/feedback/mail`, { method: 'PUT', body });
      await feedbackCard(c, p);
    } catch (err) {
      say.textContent = err.message;
    }
  }
  return box;
}

async function formOn(p, c, made, say, autoCards, expires) {
  try {
    const m = await api(`/project-ease/${p.id}/feedback/form`, { method: 'POST', body: { expires, autoCards } });
    await feedbackCard(c, p);
    const box = onceLink(m.link, t('Copy the link now: it is shown only this once. A new link stops the old one.'));
    const embed = `<iframe src="${m.link}" width="100%" height="460" title="Feedback"></iframe>`;
    const say2 = node('small', 'muted');
    box.append(node('p', 'small', t('To put the form inside your own site:')), raw(node('code', 'pe-code', embed)), button(t('Copy'), 'ghost small', () => void copyText(embed, say2)), say2);
    c.querySelector('.pe-made')?.replaceChildren(box);
  } catch (err) {
    say.textContent = err.message;
  }
}

function feedbackRow(p, it, redraw, say) {
  const row = node('div', `pp-item pe-fb pe-fb-${it.triage.urgency}`);
  const top = node('div', 'small');
  top.append(node('strong', '', FB_KIND_WORDS()[it.triage.kind] ?? it.triage.kind));
  if (it.triage.urgency === 'high') top.append(node('span', 'pe-urgent', ` · ${t('Urgent')}`));
  top.append(node('span', 'muted', ` · ${agoWords(it.at)}`));
  if (it.source === 'github' && it.ref) top.append(raw(node('span', 'muted', ` · ${it.ref.replace(/^gh:/, '')}`)));
  if (it.source === 'email') {
    top.append(node('span', 'muted', ` · ${t('by email')}`));
    if (it.contact) top.append(raw(node('span', 'muted', ` · ${it.contact}`)));
  }
  row.append(top, raw(node('p', 'pe-fb-text', it.text)));
  if (it.files?.length) {
    const files = node('p', 'small pe-fb-files');
    files.append(node('span', 'muted', `${t('Attachments')}: `));
    for (const f of it.files) {
      const a = raw(node('a', '', f.name));
      a.href = `/api/project-ease/${p.id}/feedback/${it.id}/files/${f.id}`;
      a.setAttribute('download', f.name);
      a.rel = 'noopener';
      files.append(a, ' ');
    }
    row.append(files);
  }
  for (const m of it.triage.matches.slice(0, 2)) row.append(raw(node('p', 'muted small', `${t('In the brief')}: ${m.text}`)));
  row.append(node('p', 'muted small', SUGGEST_WORDS()[it.triage.suggest] ?? ''));
  if (it.status === 'new') {
    const acts = node('div', 'pe-acts');
    acts.append(
      button(t('Make it a to-do'), 'small', async () => {
        try {
          await api(`/project-ease/${p.id}/feedback/${it.id}/card`, { method: 'POST', body: {} });
          await redraw();
        } catch (err) {
          say.textContent = err.message;
        }
      }),
      button(t('Put aside'), 'ghost small', async () => {
        try {
          await api(`/project-ease/${p.id}/feedback/${it.id}/dismiss`, { method: 'POST', body: {} });
          await redraw();
        } catch (err) {
          say.textContent = err.message;
        }
      }),
    );
    row.append(acts);
  }
  return row;
}

// 46: the weekly status report.
async function reportCard(c, p) {
  const r = await api(`/project-ease/${p.id}/reports`);
  c.replaceChildren(heading(t('Weekly report'), t('A status report for the week from what really happened: to-dos done, commits, brief changes and decisions. Pick who it is for: a client never sees commits, costs or open questions. Read it, change it, then copy or send it.')));
  const say = status();
  const reader = select(r.readers.map((x) => [x, READER_WORDS()[x] ?? x]), 'me', t('Who it is for'));
  const acts = node('div', 'pe-acts');
  const box = node('div', 'pe-rep');
  // T209 B: this project's report language (empty: the one in Settings).
  const langs = r.langs ?? [];
  const lang = select([['', t('Same as Settings ({lang})', { lang: langNames[r.lang?.fallback] ?? 'English' })], ...langs.map((x) => [x, langNames[x] ?? x])], r.lang?.own ? r.lang.lang : '', t('Report language'));
  for (const o of lang.options) if (o.value) o.dataset.raw = '';
  lang.addEventListener('change', async () => {
    try {
      await api(`/project-ease/${p.id}/reports/lang`, { method: 'PUT', body: { lang: lang.value || null } });
      say.textContent = t('Saved.');
    } catch (err) {
      say.textContent = err.message;
    }
  });
  if (langs.length) acts.append(field(t('Report language'), lang));
  acts.append(field(t('Who it is for'), reader), button(t('Write this week’s report'), 'small', async () => {
    try {
      const x = await api(`/project-ease/${p.id}/reports`, { method: 'POST', body: { reader: reader.value } });
      showReport(p, x.report, box, r.vias, say);
    } catch (err) {
      say.textContent = err.message;
    }
  }));
  c.append(acts, box);
  if (r.reports.length) {
    const ul = node('div', 'pp-list');
    for (const rep of r.reports.slice(0, 6)) {
      const row = node('div', 'pp-item');
      row.append(node('span', '', `${rep.week} · ${READER_WORDS()[rep.reader] ?? rep.reader}`), node('small', 'muted', rep.sentAt ? ` · ${t('sent {date}', { date: day(rep.sentAt) })}` : ''), ' ', button(t('Open'), 'ghost small', () => showReport(p, rep, box, r.vias, say)));
      ul.append(row);
    }
    c.append(ul);
  }
  c.append(say);
}

function showReport(p, rep, box, vias, say) {
  const text = node('textarea', 'pe-rep-text');
  text.rows = 12;
  text.value = rep.text;
  text.dataset.raw = '';
  text.setAttribute('aria-label', t('Report'));
  text.readOnly = Boolean(rep.sentAt);
  const acts = node('div', 'pe-acts');
  const said = node('small', 'muted');
  acts.append(button(t('Copy'), 'ghost small', () => void copyText(text.value, said)));
  if (!rep.sentAt) {
    acts.append(button(t('Save'), 'ghost small', async () => {
      try {
        await api(`/project-ease/${p.id}/reports/${rep.id}`, { method: 'PUT', body: { text: text.value } });
        said.textContent = t('Saved.');
      } catch (err) {
        say.textContent = err.message;
      }
    }));
    const via = select(vias.map((x) => [x, VIA_WORDS()[x] ?? x]), 'email', t('Send by'));
    const to = input('email', '', { maxlength: 200, 'aria-label': t('To') });
    to.placeholder = 'alex@example.com';
    via.addEventListener('change', () => (to.hidden = via.value !== 'email'));
    acts.append(field(t('Send by'), via), to, button(t('Send'), 'small', async () => {
      try {
        await api(`/project-ease/${p.id}/reports/${rep.id}`, { method: 'PUT', body: { text: text.value } });
        const x = await api(`/project-ease/${p.id}/reports/${rep.id}/send`, { method: 'POST', body: { via: via.value, ...(via.value === 'email' ? { to: to.value } : {}) } });
        said.replaceChildren(t('Waiting for your OK in the chat.'), ' ', button(t('Open'), 'ghost small', () => (ctx.close?.(), void ctx.openConversation?.(x.conversationId))));
      } catch (err) {
        say.textContent = err.message;
      }
    }));
  }
  acts.append(said);
  box.replaceChildren(text, acts);
}

// ------------------------------------------------------------------ live: events, sidebar dots, chats

/** An event from the stream (web/app.js): redraw the open project's top part a moment later. */
export function projectEaseEvent(type, data) {
  if (type === 'project' || type === 'brief' || type === 'board') scheduleDots();
  if (!shown) return;
  const page = $('#project-page');
  const home = $('#pp-home');
  if (!page?.open || !home || home.hidden) return;
  const p = ctx.project();
  if (!p || p.id !== shown.id) return;
  if (type === 'project' || type === 'brief') {
    let ev = null;
    try {
      ev = typeof data === 'string' ? JSON.parse(data) : data;
    } catch {
      ev = null;
    }
    if (ev?.projectId && ev.projectId !== p.id) return;
  }
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => void refreshTop(p), 600);
}

async function refreshTop(p) {
  if (ctx.project()?.id !== p.id) return;
  try {
    const d = await api(`/project-ease/${p.id}`);
    if (ctx.project()?.id !== p.id) return;
    shown = { id: p.id, data: d };
    drawTop(p, d);
  } catch {
    /* the last state stays */
  }
}

let health = new Map();
let dotsTimer = 0;
let dotsLoading = null;

/** A small dot for project `id` in the sidebar (filled when the health is in). */
export function projectHealthDot(id) {
  const s = node('span', 'pe-dot pe-side-dot');
  s.dataset.peDot = String(id);
  paintDot(s);
  if (!dotsLoading) void refreshDots();
  return s;
}
function paintDot(s) {
  const h = health.get(Number(s.dataset.peDot));
  s.className = `pe-dot pe-side-dot${h ? ` pe-${h.level}` : ''}`;
  s.hidden = !h || h.level === 'good' || h.level === 'new';
  const words = h ? `${LEVEL_WORDS()[h.level] ?? ''}: ${healthLine(h)}` : '';
  s.title = words;
  s.setAttribute('aria-label', words);
  s.setAttribute('role', 'img');
}
function scheduleDots() {
  clearTimeout(dotsTimer);
  dotsTimer = setTimeout(() => void refreshDots(), 1500);
}
async function refreshDots() {
  dotsLoading = (async () => {
    try {
      const r = await api('/project-ease/health');
      health = new Map(r.projects.map((h) => [h.projectId, h]));
    } catch {
      return;
    }
    for (const s of document.querySelectorAll('[data-pe-dot]')) paintDot(s);
  })();
  await dotsLoading;
}

const views = new Map();
// T209 D: a project without its own view follows the app-wide level: a switch makes the next look fresh.
onLevel(() => views.clear());
/** 48: a project chat opened: in the simple view her tool steps hide (Expert on the project page shows them). */
export async function projectChatView(conv) {
  document.body.classList.remove('pe-simple-chat', 'pe-details');
  if (!conv?.projectId) return;
  let v = views.get(conv.projectId);
  if (!v) {
    try {
      v = (await api(`/project-ease/${conv.projectId}/view`)).view;
      views.set(conv.projectId, v);
      setTimeout(() => views.delete(conv.projectId), 60_000);
    } catch {
      return;
    }
  }
  document.body.classList.toggle('pe-simple-chat', v === 'simple');
}

// ------------------------------------------------------------------ Settings → Project defaults

/** The defaults for every project: the view new projects show and what happens at 100% of a budget. */
export async function loadProjectEaseSettings() {
  const view = $('#pe-default-view');
  const at = $('#pe-at-limit');
  const lang = $('#pe-report-lang');
  const say = $('#pe-settings-status');
  if (!view || !at) return;
  try {
    const d = await api('/project-ease/settings');
    // T209 D: 'app' = projects follow the app-wide Simple or Expert (web/ui-level.js).
    view.value = d.followsApp ? 'app' : d.view;
    at.value = d.atLimit;
    if (lang) lang.value = d.reportLang ?? 'en';
    $('#pe-settings').hidden = false;
  } catch (err) {
    // Household members and the demo: not theirs.
    if (err.status === 403) $('#pe-settings').hidden = true;
    else if (say) say.textContent = err.message;
    return;
  }
  if (view.dataset.peBound) return;
  view.dataset.peBound = '1';
  const save = async () => {
    try {
      await api('/project-ease/settings', { method: 'PUT', body: { view: view.value, atLimit: at.value, ...(lang ? { reportLang: lang.value } : {}) } });
      if (say) say.textContent = t('Saved.');
      views.clear();
    } catch (err) {
      if (say) say.textContent = err.message;
    }
  };
  view.addEventListener('change', () => void save());
  at.addEventListener('change', () => void save());
  lang?.addEventListener('change', () => void save());
}
