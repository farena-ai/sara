// T131 (owner request, Track H): how much of each signed-in subscription is left, as small rings in
// the top bar between her name and the search box (GET /api/quota, src/routes/quota.ts). T134: one
// meter per signed-in subscription, muted (no made-up numbers) until it reports, with the honest
// reason and a link to the provider's own usage page. A tap opens the details: each window, when it
// starts again, when it was last updated and from whom. Phones: one ring (the lowest known, else
// muted) that opens the same details. Updated every minute while the page is in front, and right
// after a reply (that reply is where most numbers come from).
// Settings → Models & usage → Subscriptions → "Show what is left in the top bar" turns it off, and
// one checkbox per subscription takes that one out (renderQuotaChoices, settings.quotaHidden).
// The pure helpers (windowName, resetWords, levelOf, quotaView, ringDash) are tested in Node
// (test/t131-quota.test.ts).
import { t } from './naming.js';

const POLL_MS = 60_000;
/** Until the first answer (the page loads before sign-in): ask again sooner. */
const FIRST_MS = 15_000;
const $ = (s) => document.querySelector(s);

// T170: Ollama Cloud through t(), so the ring, the details and Settings all use the app language's one name.
const NAMES = { chatgpt: () => 'ChatGPT', claude: () => 'Claude', grok: () => 'Grok', 'ollama-cloud': () => t('Ollama Cloud') };
/** The provider's short name ("from Claude"). */
export const providerName = (kind) => (NAMES[kind] ?? (() => String(kind)))();

/** A window's name: "5-hour", "Week", "Session"… (Codex windows are named by their length). */
export function windowName(w) {
  switch (w.id) {
    case 'five_hour':
      return t('5-hour');
    case 'seven_day':
    case 'weekly':
      return t('Week');
    case 'seven_day_opus':
      return t('Week (Opus)');
    case 'seven_day_sonnet':
      return t('Week (Sonnet)');
    case 'session':
      return t('Session limit');
    case 'period':
      return t('Included credits');
    case 'plan':
      return t('Plan limit');
  }
  const m = Number(w.windowMinutes) || 0;
  if (m === 10080) return t('Week');
  if (m > 0 && m % 1440 === 0) return t('{n}-day', { n: m / 1440 });
  if (m > 0 && m % 60 === 0) return t('{n}-hour', { n: m / 60 });
  if (m > 0) return t('{n}-minute', { n: m });
  return w.id === 'secondary' ? t('Longer limit') : t('Short limit');
}

/** When a window starts again: a time today or tomorrow ("3:40 PM"), else a day ("Tue 9:00 AM") or a date. */
export function resetWords(at, now = Date.now(), locale = undefined) {
  if (!at) return '';
  const d = new Date(at);
  const time = d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  const ms = at - now;
  if (ms < 20 * 3600_000) return time;
  if (ms < 6.5 * 86400_000) return `${d.toLocaleDateString(locale, { weekday: 'short' })} ${time}`;
  return d.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

/** How worrying a percent left is: ok (accent), warn, low (danger). */
export const levelOf = (left) => (left <= 10 ? 'low' : left <= 25 ? 'warn' : 'ok');

function ago(ms) {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return t('just now');
  if (min < 60) return t('{n} min ago', { n: min });
  if (min < 48 * 60) return t('{n} h ago', { n: Math.floor(min / 60) });
  return t('{n} days ago', { n: Math.floor(min / 1440) });
}

/**
 * What the meters show for GET /api/quota's answer: one per provider, its lowest percent left (the
 * window that will stop her first), its level and the detail lines. Empty when nothing is reported.
 */
export function quotaView(data, now = Date.now(), locale = undefined) {
  if (!data?.show || !Array.isArray(data.meters)) return [];
  return data.meters
    .filter((m) => m && m.providerId)
    .map((m) => {
      const name = providerName(m.kind);
      const usage = typeof m.usageUrl === 'string' && /^https:\/\//.test(m.usageUrl) ? m.usageUrl : m.kind === 'chatgpt' ? 'https://chatgpt.com/settings/usage' : '';
      if (!Array.isArray(m.windows) || !m.windows.length) {
        // T134: signed in, no numbers (yet): a muted ring and the honest reason.
        const note =
          m.state === 'unreported'
            ? t("{provider} doesn't report how much is left", { provider: name })
            : m.state === 'quiet'
              ? m.kind === 'claude'
                ? t('Claude reports how much is left only near a limit')
                : t("{provider}'s replies here carry no usage numbers", { provider: name })
              : m.kind === 'ollama-cloud'
                ? t('Waiting for Ollama to report usage')
                : t('Waiting for the first reply to report usage');
        return { key: m.providerId, kind: m.kind, name, left: null, level: 'muted', lines: [], note, updated: '', manage: usage, manageLabel: t('See usage at {provider}', { provider: name }) };
      }
      const left = Math.min(...m.windows.map((w) => Number(w.left)));
      const lines = m.windows.map((w) => {
        const when = resetWords(w.resetsAt, now, locale);
        return when ? t('{window}: {n}% left, resets {when}', { window: windowName(w), n: w.left, when }) : t('{window}: {n}% left', { window: windowName(w), n: w.left });
      });
      if (m.purchasedUsd > 0) lines.push(t('Bought credits: ${usd}', { usd: Number(m.purchasedUsd).toFixed(2) }));
      return {
        key: m.providerId,
        kind: m.kind,
        name,
        left,
        level: levelOf(left),
        lines,
        note: '',
        updated: t('Updated {when}, from {provider}', { when: ago(now - m.updatedAt), provider: name }),
        manage: usage,
        // OpenAI's guidelines name the ChatGPT link "Manage usage".
        manageLabel: m.kind === 'chatgpt' ? t('Manage usage') : t('See usage at {provider}', { provider: name }),
      };
    });
}

/** T134: the meter with the least left among those with numbers (none while none has any). */
export const lowestKnown = (view) => view.filter((v) => v.left !== null).reduce((a, b) => (!a || b.left < a.left ? b : a), null);

/** The ring's stroke-dasharray for a percent left on a circle of radius r. */
export function ringDash(left, r = 7) {
  const c = 2 * Math.PI * r;
  const on = (Math.max(0, Math.min(100, Number(left) || 0)) / 100) * c;
  return `${on.toFixed(2)} ${(c - on).toFixed(2)}`;
}

const SVG = 'http://www.w3.org/2000/svg';
function ring(left, level) {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 18 18');
  s.setAttribute('class', `qm-ring ${level}`);
  s.setAttribute('aria-hidden', 'true');
  const track = document.createElementNS(SVG, 'circle');
  const arc = document.createElementNS(SVG, 'circle');
  for (const c of [track, arc]) {
    c.setAttribute('cx', '9');
    c.setAttribute('cy', '9');
    c.setAttribute('r', '7');
  }
  track.setAttribute('class', 'qm-track');
  arc.setAttribute('class', 'qm-arc');
  arc.setAttribute('stroke-dasharray', ringDash(left));
  s.append(track, arc);
  return s;
}
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

const ui = { ctx: null, data: null, view: [], timer: 0, open: false, anchor: null, last: 0, answered: false };

function render() {
  const host = $('#quota-meters');
  if (!host) return;
  // T170: worked out again at each paint, so the words and times follow the app language even when the
  // first answer came before the language was loaded.
  ui.view = quotaView(ui.data, Date.now(), document.documentElement.lang || undefined);
  const view = ui.view;
  host.replaceChildren();
  host.hidden = !view.length;
  document.documentElement.classList.toggle('v4-has-quota', view.length > 0);
  if (!view.length) {
    closePop();
    return;
  }
  for (const v of view) {
    const known = v.left !== null;
    const b = el('button', `qm qm-${v.level}`);
    b.type = 'button';
    b.dataset.provider = v.key;
    b.setAttribute('aria-haspopup', 'dialog');
    b.setAttribute('aria-expanded', 'false');
    b.setAttribute('aria-label', known ? t('{provider}: {n}% left', { provider: v.name, n: v.left }) : `${v.name}: ${v.note}`);
    b.title = [`${v.name}`, ...(known ? [...v.lines, v.updated] : [v.note])].join('\n');
    b.append(ring(v.left, v.level), el('span', 'qm-name', v.name));
    if (known) b.append(el('span', 'qm-pct num', `${v.left}%`));
    b.addEventListener('click', () => togglePop(b));
    host.append(b);
  }
  // Phones: one ring, the lowest known (muted while none is known), for all of them.
  const low = lowestKnown(view);
  const one = el('button', `qm qm-one qm-${low ? low.level : 'muted'}`);
  one.type = 'button';
  one.setAttribute('aria-haspopup', 'dialog');
  one.setAttribute('aria-expanded', 'false');
  one.setAttribute('aria-label', low ? t('Subscriptions: {n}% left at the lowest', { n: low.left }) : t('What is left of your subscriptions'));
  one.title = t('What is left of your subscriptions');
  one.append(ring(low ? low.left : null, low ? low.level : 'muted'));
  if (low) one.append(el('span', 'qm-pct num', `${low.left}%`));
  one.addEventListener('click', () => togglePop(one));
  host.append(one);
  if (ui.open) fillPop();
}

function fillPop() {
  const pop = $('#quota-pop');
  if (!pop) return;
  pop.replaceChildren(el('h3', 'qm-head', t('What is left')));
  for (const v of ui.view) {
    const sec = el('section', `qm-sec qm-${v.level}`);
    const top = el('div', 'qm-top');
    top.append(ring(v.left, v.level), el('strong', '', v.name));
    if (v.left !== null) {
      top.append(el('span', 'qm-big num', t('{n}% left', { n: v.left })));
      const ul = el('ul', 'qm-lines');
      for (const line of v.lines) ul.append(el('li', '', line));
      sec.append(top, ul, el('p', 'qm-upd muted small', v.updated));
    } else sec.append(top, el('p', 'qm-upd muted small', v.note));
    if (v.manage) {
      const a = el('a', 'small', v.manageLabel);
      a.href = v.manage;
      a.target = '_blank';
      a.rel = 'noopener';
      sec.append(a);
    }
    pop.append(sec);
  }
}

function place(anchor) {
  const pop = $('#quota-pop');
  if (!pop || !anchor) return;
  const r = anchor.getBoundingClientRect();
  const w = Math.min(300, window.innerWidth - 16);
  pop.style.width = `${w}px`;
  pop.style.top = `${Math.round(r.bottom + 6)}px`;
  pop.style.left = `${Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)))}px`;
}

function togglePop(anchor) {
  if (ui.open && ui.anchor === anchor) return closePop();
  ui.view = quotaView(ui.data, Date.now(), document.documentElement.lang || undefined);
  ui.open = true;
  ui.anchor?.setAttribute('aria-expanded', 'false');
  ui.anchor = anchor;
  anchor.setAttribute('aria-expanded', 'true');
  fillPop();
  const pop = $('#quota-pop');
  if (!pop) return;
  pop.hidden = false;
  place(anchor);
}

function closePop() {
  const pop = $('#quota-pop');
  if (pop) pop.hidden = true;
  ui.anchor?.setAttribute('aria-expanded', 'false');
  ui.open = false;
  ui.anchor = null;
}

/** Asks again now (after a reply, a sign-in or the setting changed). */
export async function quotaKick() {
  if (!ui.ctx || document.hidden) return;
  ui.last = Date.now();
  let data = null;
  try {
    data = await ui.ctx.api('/quota');
    ui.answered = true;
  } catch {
    data = null; // a member the owner shares nothing with, or the server is busy: nothing to show
  }
  ui.data = data;
  render();
}

/**
 * T134: Settings → Subscriptions: one "show in the top bar" checkbox per signed-in subscription
 * (GET /api/quota's choices), saved as settings.quotaHidden. host: the element to fill; api: the app's.
 */
export async function renderQuotaChoices(host, api, onError = () => {}) {
  if (!host) return;
  let data = null;
  try {
    data = await api('/quota');
  } catch {
    data = null;
  }
  const choices = Array.isArray(data?.choices) ? data.choices : [];
  const wrap = host.closest('[data-quota-pick]') ?? host;
  wrap.hidden = !choices.length;
  host.replaceChildren(
    ...choices.map((c) => {
      const label = el('label', 'row small');
      const box = el('input');
      box.type = 'checkbox';
      box.checked = c.shown !== false;
      box.dataset.provider = c.providerId;
      box.addEventListener('change', async () => {
        // Ones signed out for now keep their choice.
        const others = (Array.isArray(data?.hidden) ? data.hidden : []).filter((id) => !choices.some((x) => x.providerId === id));
        const hide = [...others, ...[...host.querySelectorAll('input[type=checkbox]')].filter((b) => !b.checked).map((b) => b.dataset.provider)];
        try {
          await api('/settings', { method: 'PUT', body: { quotaHidden: hide } });
          void quotaKick();
        } catch (err) {
          box.checked = !box.checked;
          onError(err);
        }
      });
      label.append(box, document.createTextNode(` ${providerName(c.kind)}`));
      return label;
    }),
  );
}

/** ctx: { api }. */
export function initQuota(ctx) {
  ui.ctx = ctx;
  document.addEventListener('click', (e) => {
    if (!ui.open) return;
    const pop = $('#quota-pop');
    if (pop?.contains(e.target) || ui.anchor?.contains(e.target)) return;
    closePop();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ui.open) {
      const a = ui.anchor;
      closePop();
      a?.focus();
    }
  });
  window.addEventListener('resize', () => ui.open && place(ui.anchor));
  void quotaKick();
  ui.timer = setInterval(() => {
    if (Date.now() - ui.last >= (ui.answered ? POLL_MS : FIRST_MS) - 500) void quotaKick();
  }, FIRST_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void quotaKick();
  });
}
