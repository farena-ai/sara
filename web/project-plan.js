// T208 group B: direction and planning on the project home (the At a glance tab of every project of the
// owner). One section, "Direction and plan", with cards: the plan from the brief (a draft shown for OK,
// then milestones with sizes and target dates, re-plan when the brief changed), progress against the
// plan, the scope cut (first version vs later, a slider and toggles), risks with "try it first" cards,
// "done means", options first, the reference board, the stack advisor and document starters
// (web/project-direction.js, web/stack-advisor.js). Routes: /api/project-plan (src/routes/project-plan.ts).
import { locale, t } from './naming.js';
import { act, btn, card, el, muted, own, planApi, select, sizeWords } from './plan-ui.js';
import { renderDocStarters, renderDoneMeans, renderOptions, renderReferences } from './project-direction.js';
import { renderStackAdvisor } from './stack-advisor.js';

let mounted = 0;

/** Draws the Direction and plan section of a project's home into `box` (made once, refreshed on each open). */
export async function mountPlanning(box, project) {
  if (!box || !project) return;
  const seq = ++mounted;
  let sec = box.querySelector('#phm-plan');
  if (!sec) {
    sec = el('section', 'phm-plan');
    sec.id = 'phm-plan';
    box.append(sec);
  }
  const fresh = () => seq === mounted;
  const head = el('h3', 'phm-plan-h', t('Direction and plan'));
  const grid = el('div', 'phm-grid pl-grid');
  sec.replaceChildren(head, grid);
  let state;
  try {
    const [p, b] = await Promise.all([planApi(`/project-plan/${project.id}`), planApi(`/projects/${project.id}/brief`)]);
    state = { project, plan: p.plan, progress: p.progress, brief: b.brief };
  } catch (err) {
    if (fresh()) sec.replaceChildren(head, muted(err.message));
    return;
  }
  if (!fresh()) return;
  const reload = () => void mountPlanning(box, project);
  const writing = ['document', 'creative'].includes(state.brief.kind) || (!state.brief.kind && !project.workspace);
  grid.append(planCard(state, reload), progressCard(state), scopeCard(state, reload), risksCard(state, reload));
  for (const fn of [renderDoneMeans, renderOptions, renderReferences, renderStackAdvisor, ...(writing ? [renderDocStarters] : [])]) {
    const slot = el('div', 'pl-slot');
    grid.append(slot);
    try {
      await fn(slot, state, reload);
    } catch (err) {
      slot.replaceChildren(muted(err.message));
    }
    if (!fresh()) return;
  }
}

// ---------------------------------------------------------------- the plan (item 12)

function draftNodes(d) {
  const out = [];
  const sizes = sizeWords();
  for (const m of d.milestones) {
    out.push(own(el('h4', 'pl-ms', m.title)));
    const ul = el('ul', 'pl-cards');
    for (const c of d.cards.filter((x) => x.milestone === m.key)) {
      const li = el('li', 'small');
      li.append(el('span', `chip pl-size pl-size-${c.size}`, sizes[c.size]), ' ', own(el('span', '', c.title)));
      const after = c.blockedBy.map((k) => d.cards.find((x) => x.key === k)?.title).filter(Boolean);
      if (after.length) li.append(el('span', 'muted', ` · ${t('after: {list}', { list: after.join(', ') })}`));
      ul.append(li);
    }
    out.push(ul);
  }
  if (d.drops.length) {
    const p = el('p', 'small');
    p.append(el('span', 'muted', `${t('No longer in the brief, moves to Later')}: `), own(el('span', '', d.drops.map((x) => x.title).join(', '))));
    out.push(p);
  }
  if (!d.cards.length && !d.drops.length) out.push(muted(t('Nothing to change: the plan already covers the brief.')));
  return out;
}

function planCard(s, reload) {
  const { box, body } = card(t('Plan'), t('Milestones and board cards made from the brief, with a size and what has to come first. You see the plan before anything is made; OK puts the cards on the board.'));
  const say = el('p', 'muted small');
  say.setAttribute('role', 'status');
  const id = s.project.id;
  const draft = async () => {
    const r = await act(say, () => planApi(`/project-plan/${id}/draft`, { method: 'POST', body: {} }));
    if (r) reload();
  };
  const d = s.plan.draft;
  if (d) {
    body.append(el('p', 'small pl-wait', d.replan ? t('A re-plan is waiting for your OK.') : t('A plan is waiting for your OK.')), ...draftNodes(d));
    const row = el('div', 'pl-actions');
    row.append(
      btn(t('OK, make the cards'), '', async () => {
        if (await act(say, () => planApi(`/project-plan/${id}/apply`, { method: 'POST', body: { briefVersion: d.briefVersion } }))) reload();
      }),
      btn(t('Not now'), 'ghost', async () => {
        if (await act(say, () => planApi(`/project-plan/${id}/draft`, { method: 'DELETE' }))) reload();
      }),
    );
    body.append(row, say);
    return box;
  }
  if (!s.plan.appliedAt) {
    body.append(muted(t('No plan yet. Fill in the brief, then let her plan it.')), btn(t('Plan it'), '', () => void draft()), say);
    return box;
  }
  if (s.plan.stale) {
    const warn = el('p', 'small pl-stale', t('The brief changed since this plan.'));
    warn.append(' ', btn(t('Re-plan'), 'small', () => void draft()));
    body.append(warn);
  }
  const sizes = sizeWords();
  for (const m of s.plan.milestones) {
    const det = el('details', 'pl-ms-box');
    const sum = el('summary');
    const mine = s.plan.cards.filter((c) => c.milestoneId === m.id);
    sum.append(own(el('strong', '', m.title)), el('span', 'muted small', ` · ${t('{done} of {n} done', { done: mine.filter((c) => c.status === 'done').length, n: mine.length })}`));
    det.append(sum);
    const target = Object.assign(el('input'), { type: 'date', value: m.target ?? '' });
    target.setAttribute('aria-label', t('Target date'));
    target.addEventListener('change', () => void act(say, () => planApi(`/project-plan/${id}/milestones/${m.id}`, { method: 'PATCH', body: { target: target.value || null } })));
    const tl = el('label', 'small pl-target', `${t('Target date')} `);
    tl.append(target);
    det.append(tl);
    const ul = el('ul', 'pl-cards');
    for (const c of mine) {
      const li = el('li', `small${c.status === 'done' ? ' pl-done' : ''}`);
      const sz = select(['S', 'M', 'L'].map((k) => [k, sizes[k]]), c.size, t('Size'));
      sz.addEventListener('change', () => void act(say, () => planApi(`/project-plan/${id}/cards/${c.taskId}`, { method: 'PATCH', body: { size: sz.value } })));
      li.append(sz, ' ', own(el('span', '', c.title)));
      if (c.column) li.append(el('span', 'muted', ` · ${c.column}`));
      ul.append(li);
    }
    det.append(ul);
    body.append(det);
  }
  body.append(btn(t('Re-plan'), 'ghost small', () => void draft()), say);
  return box;
}

// ---------------------------------------------------------------- progress (item 17)

const day = (ymd) => new Date(`${ymd}T12:00:00`).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });

function progressCard(s) {
  const { box, body } = card(t('Progress against the plan'), t('How far each milestone is, what slipped past its date, and about how much is left. The estimate uses card sizes and how many were done in the last four weeks.'));
  const p = s.progress;
  if (!p.planned) {
    body.append(muted(t('Shows once there is a plan on the board.')));
    return box;
  }
  const line = el('p', 'small');
  line.textContent = p.points.left
    ? [p.points.total === 1 ? t('{done} of 1 point done', { done: p.points.done }) : t('{done} of {total} points done', { done: p.points.done, total: p.points.total }), p.daysLeft === 1 ? t('about 1 day left, around {date}', { date: day(p.finishBy) }) : t('about {days} days left, around {date}', { days: p.daysLeft, date: day(p.finishBy) })].join(' · ')
    : t('All planned work is done.');
  body.append(line, muted(p.pace.basis === 'history' ? (p.pace.pointsPerWeek === 1 ? t('Pace: 1 point a week, from the last four weeks.') : t('Pace: {n} points a week, from the last four weeks.', { n: p.pace.pointsPerWeek })) : t('Pace: a first guess until some cards are done.')));
  for (const m of p.milestones) {
    const row = el('div', 'pl-prog');
    const bar = Object.assign(el('progress'), { max: Math.max(1, m.points), value: m.pointsDone });
    bar.setAttribute('aria-label', m.title);
    const bits = [m.cards === 1 ? t('{done} of 1 card', { done: m.done }) : t('{done} of {n} cards', { done: m.done, n: m.cards })];
    if (m.target) bits.push(t('target {date}', { date: day(m.target) }));
    if (m.expected) bits.push(t('expected {date}', { date: day(m.expected) }));
    row.append(own(el('span', 'pl-prog-name', m.title)), bar, el('span', `small ${m.slipped || m.late ? 'phm-bad' : 'muted'}`, `${bits.join(' · ')}${m.slipped ? ` · ${t('slipped')}` : m.late ? ` · ${t('behind')}` : ''}`));
    body.append(row);
  }
  if (p.slipped.length) {
    const sl = el('p', 'small phm-bad');
    sl.append(el('span', '', `${t('Slipped')}: `), own(el('span', '', p.slipped.map((x) => `${x.title} (${day(x.date)})`).join(', '))));
    body.append(sl);
  }
  for (const b of p.blocked.slice(0, 5)) {
    const bl = el('p', 'small');
    bl.append(own(el('span', '', b.title)), el('span', 'muted', ` · ${t('waits on {list}', { list: b.by.join(', ') })}`));
    body.append(bl);
  }
  if (p.unplanned) body.append(muted(p.unplanned === 1 ? t('1 open card is not in the plan.') : t('{n} open cards are not in the plan.', { n: p.unplanned })));
  return box;
}

// ---------------------------------------------------------------- scope (item 13)

function scopeCard(s, reload) {
  const { box, body } = card(t('First version and later'), t('What goes in the first version and what waits. Slide to move the cut, or move one item. Saving updates the brief; items for later become cards in the Later column.'));
  const id = s.project.id;
  const b = s.brief;
  const start = b.scope.first.length || b.scope.later.length ? { first: b.scope.first, later: b.scope.later } : { first: b.mustHave, later: b.niceToHave };
  let items = [...start.first.map((text) => ({ text, first: true })), ...start.later.map((text) => ({ text, first: false }))];
  const say = el('p', 'muted small');
  say.setAttribute('role', 'status');
  if (!items.length) {
    body.append(muted(t('Add must have and nice to have to the brief first.')));
    return box;
  }
  const list = el('ul', 'pl-scope');
  const slider = Object.assign(el('input'), { type: 'range', min: 0, max: items.length, step: 1 });
  slider.setAttribute('aria-label', t('How much goes in the first version'));
  const count = el('span', 'small muted');
  const draw = () => {
    items = [...items.filter((x) => x.first), ...items.filter((x) => !x.first)];
    slider.value = String(items.filter((x) => x.first).length);
    count.textContent = t('{n} of {all} in the first version', { n: slider.value, all: items.length });
    list.replaceChildren(
      ...items.map((it) => {
        const li = el('li', `small ${it.first ? 'pl-first' : 'pl-later'}`);
        li.append(el('span', 'chip', it.first ? t('First version') : t('Later')), ' ', own(el('span', '', it.text)), ' ', btn(it.first ? t('Move to later') : t('Move to first'), 'ghost small', () => {
          it.first = !it.first;
          draw();
        }));
        return li;
      }),
    );
  };
  slider.addEventListener('input', () => {
    const n = Number(slider.value);
    items.forEach((it, i) => (it.first = i < n));
    draw();
  });
  const row = el('div', 'pl-actions');
  row.append(
    btn(t('Her cut'), 'ghost', async () => {
      const r = await act(say, () => planApi(`/project-plan/${id}/scope/propose`, { method: 'POST', body: {} }));
      if (!r) return;
      items = [...r.first.map((text) => ({ text, first: true })), ...r.later.map((text) => ({ text, first: false }))];
      draw();
    }),
    btn(t('Save'), '', async () => {
      const r = await act(say, () => planApi(`/project-plan/${id}/scope`, { method: 'PUT', body: { first: items.filter((x) => x.first).map((x) => x.text), later: items.filter((x) => !x.first).map((x) => x.text) } }));
      if (r) reload();
    }),
  );
  const top = el('div', 'pl-slider');
  top.append(slider, count);
  body.append(top, list, row, say);
  draw();
  return box;
}

// ---------------------------------------------------------------- risks (item 14)

function risksCard(s, reload) {
  const { box, body } = card(t('Risks and unknowns'), t('What could go wrong or is not known yet, each with a small thing to try first. Make it a card to try it before the big work; when the card is done the risk shows as tried out.'));
  const id = s.project.id;
  const say = el('p', 'muted small');
  say.setAttribute('role', 'status');
  const open = s.brief.risks.filter((r) => r.status === 'open' || r.status === 'spiked');
  if (!open.length) body.append(muted(t('No open risks in the brief.')));
  for (const r of open) {
    const row = el('div', 'pp-item');
    row.append(own(el('span', '', r.text)));
    if (r.spike) row.append(el('small', 'muted', ` · ${t('Try first')}: `), own(el('small', 'muted', r.spike)));
    if (r.status === 'spiked') row.append(' ', el('span', 'chip', t('Tried out')));
    else if (r.spike) row.append(' ', btn(t('Make a card'), 'ghost small', async () => {
      const x = await act(say, () => planApi(`/project-plan/${id}/risks/${r.id}/spike`, { method: 'POST', body: {} }));
      if (x) say.textContent = x.created ? t('Added to the top of To do.') : t('There is a card for it already.');
    }));
    body.append(row);
  }
  const more = el('div', 'pl-suggest');
  body.append(
    btn(t('Suggest risks'), 'ghost small', async () => {
      const r = await act(say, () => planApi(`/project-plan/${id}/risks/suggest`));
      if (!r) return;
      if (!r.items.length) return void more.replaceChildren(muted(t('Nothing new to suggest.')));
      more.replaceChildren(
        ...r.items.map((x) => {
          const row = el('div', 'pp-item small');
          row.append(own(el('span', '', x.text)), el('span', 'muted', ` · ${t('Try first')}: `), own(el('span', 'muted', x.spike)), ' ', btn(t('Add'), 'ghost small', async () => {
            if (await act(say, () => planApi(`/projects/${id}/brief/risks`, { method: 'POST', body: { text: x.text, spike: x.spike } }))) reload();
          }));
          return row;
        }),
      );
    }),
    more,
    say,
  );
  return box;
}

