// T212 J (W11, docs/TRAVEL.md "Planning a trip"): planning ahead in Trips. A plan with dates and a
// budget; ways to get there and places to stay compared (the Work desk's comparison tables, scores in
// code); a pick goes on the day-by-day itinerary as "to book" with its link. Booking and buying stay
// his step: the link opens the seller's own page and he marks it booked himself. Nothing here books.
// Server values are set as text. src/routes/travel.ts (/api/trips/plans).
import { t } from './naming.js';
import { $, acts, api, btn, card, el, field, inp, pick, run, status } from './work2-kit.js';

let open = null;

const KIND_WORDS = () => ({ travel: t('Getting there'), stay: t('Stay'), see: t('See or do'), food: t('Food'), errand: t('To do'), other: t('Other') });
const dayText = (d) => {
  try {
    return new Date(`${d}T12:00:00Z`).toLocaleDateString(document.documentElement.lang || undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  } catch {
    return d;
  }
};
const money = (n, cur) => (n === null || n === undefined ? '' : `${n}${cur ? ` ${cur}` : ''}`);

/** A link that opens the seller's page in a new tab (booking is his step). */
function linkOut(url) {
  const a = el('a', 'small', t('Open the link'));
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

function itemRow(x, p, line, redraw) {
  const row = el('div', 'desk-item');
  const top = el('div', 'desk-inline');
  top.append(el('strong', '', `${x.time ? `${x.time} ` : ''}${x.title}`), el('span', 'desk-chip', KIND_WORDS()[x.kind] ?? x.kind));
  if (x.cost !== null) top.append(el('span', 'muted small', money(x.cost, p.currency)));
  if (x.toBook) top.append(el('span', 'desk-chip', x.booked ? t('Booked') : t('To book')));
  row.append(top);
  if (x.place || x.note) row.append(el('p', 'muted small', [x.place, x.note].filter(Boolean).join(' · ')));
  const bar = acts();
  if (x.link) bar.append(linkOut(x.link));
  if (x.toBook || x.booked)
    bar.append(
      btn(x.booked ? t('Not booked yet') : t('I booked it'), 'ghost small', async () => {
        if (await run(line, () => api(`/trips/plans/items/${x.id}/${x.booked ? 'not-booked' : 'booked'}`, { method: 'POST', body: {} }))) await redraw();
      }),
    );
  bar.append(
    btn(t('Remove'), 'ghost small', async () => {
      if (await run(line, () => api(`/trips/plans/items/${x.id}`, { method: 'DELETE' }))) await redraw();
    }),
  );
  row.append(bar);
  return row;
}

function optionsPart(box, p, part, title, line, redraw) {
  const tbl = p[part];
  const sec = el('div', 'desk-item');
  sec.append(el('strong', '', title));
  for (const r of tbl?.rows ?? []) {
    const row = el('div', 'desk-inline');
    row.append(el('span', '', r.name));
    if (r.price !== null) row.append(el('span', 'muted small', money(r.price, p.currency)));
    const vals = Object.entries(r.values ?? {}).map(([k, v]) => `${k}: ${v}`).join(' · ');
    if (vals) row.append(el('span', 'muted small', vals));
    if (tbl.best === r.id) row.append(el('span', 'desk-chip', t('Best fit')));
    if (r.url) row.append(linkOut(r.url));
    row.append(
      btn(t('Pick'), 'ghost small', async () => {
        if (await run(line, () => api(`/trips/plans/${p.id}/pick`, { method: 'POST', body: { part, row: r.id } }))) await redraw();
      }),
    );
    sec.append(row);
  }
  const det = el('details', 'desk-orig');
  det.append(el('summary', '', t('Add an option')));
  const name = inp('text', '', t('Name'));
  const price = inp('number', '', t('Price'));
  const url = inp('url', '', t('Link'));
  const hours = inp('number', '', part === 'go' ? t('Travel time (hours)') : t('Rating'));
  det.append(
    field(t('Name'), name),
    field(t('Price'), price, t('The full price for everyone, in the plan’s currency.')),
    field(t('Link'), url, t('The page where you would book it. She never opens or books it; the link is for you.')),
    field(part === 'go' ? t('Travel time (hours)') : t('Rating'), hours),
    acts(
      btn(t('Add'), 'small', async () => {
        const values = hours.value ? { [part === 'go' ? 'Travel time (hours)' : 'Rating']: hours.value } : {};
        if (await run(line, () => api(`/trips/plans/${p.id}/options`, { method: 'POST', body: { part, name: name.value, price: price.value === '' ? undefined : Number(price.value), url: url.value, values } }))) await redraw();
      }),
    ),
  );
  sec.append(det);
  box.append(sec);
}

function addItemForm(box, p, line, redraw) {
  const det = el('details', 'desk-orig');
  det.append(el('summary', '', t('Add to the itinerary')));
  const title = inp('text', '', t('What'));
  const days = [['', t('Before the trip')], ...p.days.map((d) => [d.day, dayText(d.day)])];
  const day = pick(days, p.days[0]?.day ?? '', t('Day'));
  const time = inp('time', '', t('Time'));
  const kind = pick(Object.entries(KIND_WORDS()), 'see', t('Kind'));
  const cost = inp('number', '', t('Cost'));
  const link = inp('url', '', t('Link'));
  det.append(field(t('What'), title), field(t('Day'), day), field(t('Time'), time), field(t('Kind'), kind), field(t('Cost'), cost, t('An estimate, in the plan’s currency. It adds to the total.')), field(t('Link'), link));
  det.append(
    acts(
      btn(t('Add'), 'small', async () => {
        if (await run(line, () => api(`/trips/plans/${p.id}/items`, { method: 'POST', body: { title: title.value, day: day.value, time: time.value, kind: kind.value, cost: cost.value === '' ? undefined : Number(cost.value), link: link.value } }))) await redraw();
      }),
    ),
  );
  box.append(det);
}

function planView(box, p, line, redraw) {
  box.append(el('h4', '', p.title), el('p', 'muted small', `${dayText(p.start)} – ${dayText(p.end)} · ${p.people === 1 ? t('1 person') : t('{n} people', { n: p.people })}`));
  const sum = p.budget !== null ? t('Estimated total {total} of a {budget} budget', { total: money(p.total, p.currency), budget: money(p.budget, p.currency) }) : t('Estimated total {total}', { total: money(p.total, p.currency) });
  box.append(el('p', 'small', `${sum}${p.toBook ? ` · ${t('Still to book: {n}', { n: p.toBook })}` : ''}`));
  box.append(el('p', 'muted small', t('Booking stays your step: open the link, book it yourself, then mark it booked here.')));
  box.append(
    acts(
      btn(t('Back'), 'ghost small', () => ((open = null), void redraw())),
      btn(t('Copy as text'), 'ghost small', async () => {
        const r = await run(line, () => api(`/trips/plans/${p.id}/markdown`));
        if (!r) return;
        try {
          await navigator.clipboard.writeText(r.markdown);
          line.textContent = t('Copied.');
        } catch {
          line.textContent = r.markdown;
        }
      }),
      btn(t('Remove'), 'ghost small', async () => {
        if (await run(line, () => api(`/trips/plans/${p.id}`, { method: 'DELETE' }))) {
          open = null;
          await redraw();
        }
      }),
    ),
  );
  optionsPart(box, p, 'go', t('Getting there'), line, redraw);
  optionsPart(box, p, 'stay', t('Where to stay'), line, redraw);
  if (p.anyDay.length) {
    box.append(el('h4', '', t('Before the trip')));
    for (const x of p.anyDay) box.append(itemRow(x, p, line, redraw));
  }
  for (const d of p.days) {
    const sec = el('div', 'w2-day');
    sec.append(el('h4', '', dayText(d.day)));
    if (!d.items.length) sec.append(el('p', 'muted small', t('Nothing planned yet.')));
    for (const x of d.items) sec.append(itemRow(x, p, line, redraw));
    box.append(sec);
  }
  addItemForm(box, p, line, redraw);
}

function makeForm(box, line, redraw) {
  const det = el('details', 'desk-orig');
  det.append(el('summary', '', t('Plan a trip')));
  const place = inp('text', '', t('Where'));
  const start = inp('date', '', t('From'));
  const end = inp('date', '', t('To'));
  const people = inp('number', 1, t('People'));
  const budget = inp('number', '', t('Budget'));
  const cur = inp('text', '', t('Currency'));
  cur.placeholder = 'EUR';
  det.append(field(t('Where'), place), field(t('From'), start), field(t('To'), end), field(t('People'), people), field(t('Budget'), budget, t('Optional. The total you want to spend; the plan shows its estimate against it.')), field(t('Currency'), cur));
  det.append(
    acts(
      btn(t('Make the plan'), 'small', async () => {
        const r = await run(line, () => api('/trips/plans', { method: 'POST', body: { place: place.value, start: start.value, end: end.value || start.value, people: Number(people.value), budget: budget.value === '' ? undefined : Number(budget.value), currency: cur.value } }));
        if (r) {
          open = r.plan.id;
          await redraw();
        }
      }),
    ),
  );
  box.append(det);
}

/** Draws the Planning part of Trips into #tp-plans. */
export async function showPlans() {
  const host = $('#tp-plans');
  if (!host) return;
  host.replaceChildren();
  const box = card(t('Planning'), t('Plan a trip ahead: compare ways to get there and places to stay, pick one, and build the days. She never books or pays; you book from the link.'));
  const line = status(box);
  const body = el('div', 'desk-body');
  box.append(body);
  host.append(box);
  const redraw = async () => {
    body.replaceChildren();
    if (open) {
      const r = await run(line, () => api(`/trips/plans/${open}`));
      if (r) return planView(body, r.plan, line, redraw);
      open = null;
    }
    const r = await run(line, () => api('/trips/plans'));
    if (!r) return;
    for (const x of r.plans) {
      const row = el('div', 'desk-item');
      row.append(el('strong', '', x.title), el('p', 'muted small', `${dayText(x.start)} – ${dayText(x.end)}${x.toBook ? ` · ${t('Still to book: {n}', { n: x.toBook })}` : ''}`));
      row.append(acts(btn(t('Open'), 'ghost small', () => ((open = x.id), void redraw()))));
      body.append(row);
    }
    makeForm(body, line, redraw);
  };
  await redraw();
}
