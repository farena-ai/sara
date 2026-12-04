// T208 A (owner, 2026-12-03): the web half of the intent helpers (src/intent/*, routes /api/intent).
// - intentNotice(m): the chat cards ('intent:' notices): restate before big work (Yes, go ahead / Not
//   quite), the one-page brief at the end of Shape it (Looks right / Change something, then Plan it and
//   the first step), open questions to answer in place, decisions and new words to add (Add / No), brief
//   suggestions from a brainstorm or a call, and the vision check-in (Still what I want / Adjust).
// - mountIntentPanels(box, project): the project page's Home tab: Shape it, the check-in, assumptions to
//   Confirm or Correct, open questions, recent decisions, suggestions, the one-page brief and
//   "turn a chat into suggestions".
// - openStartProject(): the one "Start a project" window (kind, name, idea), then the chat with Shape it.
// - renderIntentTile(tileHead): the Today tile (open questions across projects, check-ins due).
// - loadIntentSettings(): Settings → Project defaults → Shaping what you want.
import { KIND_WORDS, fieldWords, LIST_DEFS } from './project-brief.js';
import { locale, serverText, t } from './naming.js';

const $ = (s) => document.querySelector(s);
const ctx = { openConversation: null, send: null, prefill: null, openProjectPage: null, openProjectDialog: null, currentConversation: () => null };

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
  b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      await fn(b);
    } finally {
      if (b.isConnected) b.disabled = false;
    }
  });
  return b;
}
/** The owner's or her own words: never translated. */
const raw = (n) => {
  n.dataset.raw = '';
  return n;
};
const say = (box, text) => {
  let p = box.querySelector(':scope > .in-say');
  if (!p) {
    p = node('p', 'in-say muted small');
    p.setAttribute('role', 'status');
    box.append(p);
  }
  p.textContent = text;
};
const qPath = (pid, qid) => `/projects/${pid}/brief/questions/${encodeURIComponent(qid)}`;

/** An answer box under an item: a text input and Save (Enter saves too). */
function answerRow(placeholder, initial, onSave) {
  const row = node('div', 'in-answer');
  const input = node('input');
  input.maxLength = 1000;
  input.placeholder = placeholder;
  input.value = initial ?? '';
  input.setAttribute('aria-label', placeholder);
  const save = button(t('Save'), 'small', async () => {
    if (!input.value.trim()) return input.focus();
    await onSave(input.value.trim());
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      save.click();
    }
  });
  row.append(input, save);
  return row;
}

/** Opens the project page on its brief (the plain view and edit of every field). */
async function openBrief(projectId) {
  // T209 E: the brief is at the top of the page's Plan tab.
  await ctx.openProjectPage?.(projectId, 'plan');
}

// ---------------------------------------------------------------- chat cards

const REASON_WORDS = () => ({ milestone: t('A milestone was reached.'), release: t('A release was made.'), days: t('It has been a while.'), asked: t('A check-in was asked for.') });

/** A suggestion for the brief in plain words: where it goes and what it says. */
function offerWhere(o) {
  if (o.type === 'decision') return t('Decision');
  if (o.type === 'glossary') return t('Glossary');
  const d = o.data ?? {};
  if (d.list) return LIST_DEFS().find((x) => x.key === d.list)?.title ?? d.list;
  return fieldWords(d.field);
}
function offerText(o) {
  const d = o.data ?? {};
  if (o.type === 'decision') return d.why ? `${d.what} (${d.why})` : d.what;
  if (o.type === 'glossary') return d.term;
  return d.value;
}

/** One suggestion with Add and No (a new word asks for its meaning first). */
function offerRow(o, done) {
  const row = node('div', `in-offer in-offer-${o.type}`);
  const text = node('p', 'small');
  text.append(node('strong', '', `${offerWhere(o)}: `), raw(node('span', '', offerText(o) ?? '')));
  row.append(text);
  if (o.status !== 'open') {
    row.append(node('p', 'muted small', o.status === 'taken' ? t('Added to the brief.') : t('Left out.')));
    return row;
  }
  const acts = node('div', 'in-acts');
  const take = async (edit) => {
    try {
      const r = await api(`/intent/offers/${o.id}/take`, { method: 'POST', body: edit });
      row.replaceWith(offerRow(r.offer, done));
      done?.();
    } catch (err) {
      say(row, err.message);
    }
  };
  if (o.type === 'glossary') {
    row.append(answerRow(t('What it means'), o.data?.meaning ?? '', (meaning) => take({ meaning })));
  } else acts.append(button(t('Add'), 'small', () => take({})));
  acts.append(
    button(t('No'), 'ghost small', async () => {
      try {
        const r = await api(`/intent/offers/${o.id}/dismiss`, { method: 'POST', body: {} });
        row.replaceWith(offerRow(r.offer, done));
        done?.();
      } catch (err) {
        say(row, err.message);
      }
    }),
  );
  row.append(acts);
  return row;
}

/** One open question with an answer box, Drop, and a "blocking" mark. */
function questionRow(pid, q, done, projectName) {
  const row = node('div', `in-q${q.blocking ? ' in-blocking' : ''}`);
  const head = node('p', 'small');
  if (q.blocking) head.append(node('span', 'chip in-chip-block', t('Blocking')), ' ');
  head.append(raw(node('span', '', q.text)));
  if (projectName) head.append(' ', raw(node('small', 'muted', `· ${projectName}`)));
  row.append(head);
  if (q.why) row.append(raw(node('p', 'muted small', q.why)));
  const finish = (words) => {
    row.replaceChildren(raw(node('p', 'small', q.text)), node('p', 'muted small', words));
    done?.();
  };
  row.append(
    answerRow(t('Your answer'), '', async (answer) => {
      try {
        await api(qPath(pid, q.id), { method: 'PATCH', body: { status: 'answered', answer } });
        finish(t('Answered.'));
      } catch (err) {
        say(row, err.message);
      }
    }),
  );
  const acts = node('div', 'in-acts');
  acts.append(
    button(t('Drop it'), 'ghost small', async () => {
      try {
        await api(qPath(pid, q.id), { method: 'PATCH', body: { status: 'dropped' } });
        finish(t('Dropped.'));
      } catch (err) {
        say(row, err.message);
      }
    }),
  );
  row.append(acts);
  return row;
}

/** Answers a card (restate, one-page brief, check-in) and redraws it with the answer. */
async function answerCard(m, answer, card) {
  try {
    await api(`/intent/cards/${m.id}`, { method: 'POST', body: { answer } });
    const next = { ...m, meta: { ...m.meta, intent: { ...card, status: answer } } };
    m.meta = next.meta;
    return true;
  } catch (err) {
    alert(err.message);
    return false;
  }
}

function restateCard(m, card, box) {
  box.append(node('p', 'in-title', t('Before I start, here is what I understood')));
  box.append(raw(node('p', 'small', card.understood)));
  const list = (title, items) => {
    if (!items?.length) return;
    box.append(node('p', 'small in-sub', title));
    const ul = node('ul', 'small');
    for (const x of items) ul.append(raw(node('li', '', x)));
    box.append(ul);
  };
  list(t('I will'), card.will);
  list(t('I will not'), card.wont);
  if (card.status) return box.append(node('p', 'muted small', card.status === 'ok' ? t('You said go ahead.') : t('You asked for a change.')));
  const acts = node('div', 'in-acts');
  acts.append(
    button(t('Yes, go ahead'), 'small', async () => {
      if (!(await answerCard(m, 'ok', card))) return;
      acts.replaceWith(node('p', 'muted small', t('You said go ahead.')));
      await ctx.send?.(t('Yes, go ahead.'));
    }),
    button(t('Not quite'), 'ghost small', async () => {
      if (!(await answerCard(m, 'change', card))) return;
      acts.replaceWith(node('p', 'muted small', t('You asked for a change.')));
      ctx.prefill?.(`${t('Not quite:')} `);
    }),
  );
  box.append(acts);
}

/** After the one-page brief is right: Plan it (group B's planner when it is there) and the first step. */
async function planIt(projectId) {
  try {
    const r = await api(`/intent/${projectId}/plan`, { method: 'POST', body: {} });
    if (r.open === 'brief' || !r.planned) await openBrief(projectId);
    else await ctx.openProjectPage?.(projectId);
  } catch (err) {
    alert(err.message);
  }
}
function nextSteps(card) {
  const acts = node('div', 'in-acts');
  acts.append(button(t('Plan it'), 'small', () => planIt(card.projectId)));
  void api(`/intent/${card.projectId}`)
    .then((d) => acts.append(button(d.firstStep === 'draft' ? t('Write the first draft') : t('Start building'), 'ghost small', () => ctx.send?.(d.firstStep === 'draft' ? t('Write the first draft from the brief.') : t('Start building the first version from the brief.')))))
    .catch(() => undefined);
  return acts;
}

function briefReviewCard(m, card, box) {
  box.append(node('p', 'in-title', t('Your one-page brief')));
  box.append(raw(node('div', 'in-brief-text small', card.text)));
  const links = node('p', 'small in-links');
  links.append(node('a', '', t('Open the page')));
  links.firstChild.href = `/api/intent/${card.projectId}/brief.html`;
  links.firstChild.target = '_blank';
  links.firstChild.rel = 'noopener';
  box.append(links);
  if (card.status === 'ok') return box.append(node('p', 'muted small', t('You said it looks right.')), nextSteps(card));
  if (card.status === 'change') return box.append(node('p', 'muted small', t('You asked for a change.')));
  const acts = node('div', 'in-acts');
  acts.append(
    button(t('Looks right'), 'small', async () => {
      if (!(await answerCard(m, 'ok', card))) return;
      acts.replaceWith(node('p', 'muted small', t('You said it looks right.')), nextSteps(card));
    }),
    button(t('Change something'), 'ghost small', async () => {
      if (!(await answerCard(m, 'change', card))) return;
      acts.replaceWith(node('p', 'muted small', t('You asked for a change.')));
      ctx.prefill?.(`${t('Change this in the brief:')} `);
    }),
  );
  box.append(acts);
}

function checkinCard(m, card, box) {
  box.append(node('p', 'in-title', t('Is this still what you want?')));
  box.append(node('p', 'small', REASON_WORDS()[card.reason] ?? ''));
  box.append(node('p', 'muted small', card.to > card.from ? t('The brief changed since the last check-in (version {from} to {to}).', { from: card.from, to: card.to }) : t('The brief has not changed since the last check-in.')));
  if (card.status) return box.append(node('p', 'muted small', card.status === 'keep' ? t('Kept as it is.') : t('You chose to adjust the brief.')));
  const acts = node('div', 'in-acts');
  acts.append(
    button(t('Still what I want'), 'small', async () => {
      if (await answerCard(m, 'keep', card)) acts.replaceWith(node('p', 'muted small', t('Kept as it is.')));
    }),
    button(t('Adjust'), 'ghost small', async () => {
      if (!(await answerCard(m, 'adjust', card))) return;
      acts.replaceWith(node('p', 'muted small', t('You chose to adjust the brief.')));
      await openBrief(card.projectId);
    }),
  );
  box.append(acts);
}

async function questionsCard(card, box) {
  box.append(node('p', 'in-title', t('Questions for you')));
  const list = node('div', 'in-list');
  box.append(list);
  try {
    const d = await api(`/intent/${card.projectId}`);
    const open = d.questions.filter((q) => card.ids.includes(q.id));
    if (!open.length) return list.append(node('p', 'muted small', t('All answered.')));
    for (const q of open) list.append(questionRow(card.projectId, q));
  } catch (err) {
    list.append(node('p', 'muted small', err.message));
  }
}

async function offersCard(card, box) {
  box.append(node('p', 'in-title', t('For the brief?')));
  const list = node('div', 'in-list');
  box.append(list);
  try {
    const d = await api(`/intent/offers?ids=${card.ids.join(',')}`);
    if (!d.offers.length) return list.append(node('p', 'muted small', t('Nothing left to add.')));
    for (const o of d.offers) list.append(offerRow(o));
  } catch (err) {
    list.append(node('p', 'muted small', err.message));
  }
}

/** A chat card of the intent helpers (an 'intent:' notice). */
export function intentNotice(m) {
  const card = m.meta?.intent ?? {};
  const box = node('div', `msg notice intent-notice in-${card.kind ?? 'info'}`);
  if (card.kind === 'restate') restateCard(m, card, box);
  else if (card.kind === 'brief-review') briefReviewCard(m, card, box);
  else if (card.kind === 'checkin') checkinCard(m, card, box);
  else if (card.kind === 'questions') void questionsCard(card, box);
  else if (card.kind === 'offers') void offersCard(card, box);
  else box.append(raw(node('p', 'small', m.content)));
  return box;
}

// ---------------------------------------------------------------- the project page

const SHAPE_WORDS = () => ({ active: t('Shaping is on.'), review: t('The brief is ready to look over.'), done: t('Shaped.'), stopped: t('Paused.') });

/** Starts (or goes on with) Shape it for a project, in its chat. */
async function shapeIt(p) {
  const r = await api(`/intent/${p.id}/shape`, { method: 'POST', body: { action: 'start' } });
  await ctx.openConversation?.(r.conversationId);
  await ctx.send?.(r.resumed ? t("Let's go on shaping {name}.", { name: p.name }) : t('Help me shape {name}.', { name: p.name }));
}

function section(title, tip) {
  const s = node('section', 'phm-card in-card');
  const h = node('h3', '', title);
  if (tip) {
    const b = node('button', 'tip', '?');
    b.type = 'button';
    b.dataset.tip = tip;
    b.setAttribute('aria-label', tip);
    h.append(' ', b);
  }
  s.append(h);
  return s;
}

/**
 * Draws the intent panels in their slot on the project's Plan tab (#phm-intent in `box`, #pp-home). A household member
 * or the demo gets the server's refusal and nothing is drawn.
 */
export async function mountIntentPanels(box, p) {
  if (!box || !p || p.builtin) return;
  let host = box.querySelector('#phm-intent');
  if (!host) {
    host = node('div', 'in-panels');
    host.id = 'phm-intent';
    box.prepend(host);
  }
  let d;
  try {
    d = await api(`/intent/${p.id}`);
  } catch {
    host.replaceChildren();
    return;
  }
  const again = () => void mountIntentPanels(box, p);
  const out = [];

  // Shape it, the one-page brief, Plan it.
  const shape = section(t('Shaping what you want'), t('Shape it asks a few short questions, one at a time, and fills the brief as you answer. At the end you see a one-page brief to say OK or change, then Plan it.'));
  const sh = d.shape;
  const line = node('p', 'small');
  line.textContent = sh ? `${SHAPE_WORDS()[sh.status] ?? ''} ${sh.total === 1 ? t('{done} of 1 question answered.', { done: sh.total - sh.left }) : t('{done} of {total} questions answered.', { done: sh.total - sh.left, total: sh.total })}` : t('The brief is {pct}% filled in.', { pct: Math.round(((d.stats?.filled ?? 0) / (d.stats?.fields || 1)) * 100) });
  shape.append(line);
  const acts = node('div', 'in-acts');
  acts.append(button(sh && sh.status !== 'done' ? t('Go on with Shape it') : t('Shape it'), 'small', () => shapeIt(p).catch((err) => say(shape, err.message))));
  if (sh?.status === 'active')
    acts.append(
      button(t('Pause'), 'ghost small', async () => {
        await api(`/intent/${p.id}/shape`, { method: 'POST', body: { action: 'stop' } }).catch((err) => say(shape, err.message));
        again();
      }),
    );
  acts.append(button(t('Plan it'), 'ghost small', () => planIt(p.id)));
  shape.append(acts);
  const pageLinks = node('p', 'small in-links');
  pageLinks.append(node('span', 'muted', `${t('One-page brief')}: `));
  const fmtWords = { html: t('Open'), md: 'Markdown', docx: 'Word', pdf: 'PDF' };
  for (const f of ['html', 'md', 'docx', 'pdf']) {
    if (!d.formats.includes(f)) continue;
    const a = node('a', '', fmtWords[f]);
    a.href = `/api/intent/${p.id}/brief.${f}`;
    if (f === 'html') {
      a.target = '_blank';
      a.rel = 'noopener';
    } else a.download = '';
    pageLinks.append(a, ' ');
  }
  shape.append(pageLinks);
  out.push(shape);

  // The vision check-in.
  const ci = d.checkin;
  const check = section(t('Vision check-in'), t('At a milestone, a release or every few weeks (Settings, Project defaults) she shows what changed in the brief and asks if it is still what you want.'));
  if (ci.due) {
    check.append(node('p', 'small', REASON_WORDS()[ci.reason] ?? ''));
    const ul = node('ul', 'small in-changes');
    for (const c of (ci.diff?.changes ?? []).slice(-6)) ul.append(raw(node('li', '', `${fieldWords(c.field)}: ${c.after ?? ''}`.slice(0, 200))));
    if (ul.childElementCount) check.append(node('p', 'muted small', t('Changed since the last check-in:')), ul);
    else check.append(node('p', 'muted small', t('The brief has not changed since the last check-in.')));
    const a = node('div', 'in-acts');
    a.append(
      button(t('Still what I want'), 'small', async () => {
        await api(`/intent/${p.id}/checkin`, { method: 'POST', body: { outcome: 'keep' } }).catch((err) => say(check, err.message));
        again();
      }),
      button(t('Adjust'), 'ghost small', async () => {
        await api(`/intent/${p.id}/checkin`, { method: 'POST', body: { outcome: 'adjust' } }).catch((err) => say(check, err.message));
        await openBrief(p.id);
      }),
    );
    check.append(a);
  } else {
    check.append(node('p', 'muted small', ci.last?.at ? t('Last check-in {date}.', { date: new Date(ci.last.at).toLocaleDateString(locale()) }) : t('No check-in yet.')));
    const a = node('div', 'in-acts');
    a.append(
      button(t('Check in now'), 'ghost small', async () => {
        await api(`/intent/${p.id}/checkin`, { method: 'POST', body: { outcome: 'ask' } }).catch((err) => say(check, err.message));
        again();
      }),
    );
    check.append(a);
  }
  out.push(check);

  // Assumptions to confirm or correct.
  if (d.assumptions.length) {
    const s = section(t('Is this right?'), t('Things she assumed about the project. Confirm keeps them; Correct puts your words in their place. Both go into the brief.'));
    for (const a of d.assumptions) {
      const row = node('div', 'in-assume');
      row.append(raw(node('p', 'small', a.text)));
      const acts2 = node('div', 'in-acts');
      const patch = async (body) => {
        try {
          await api(`/projects/${p.id}/brief/assumptions/${encodeURIComponent(a.id)}`, { method: 'PATCH', body });
          again();
        } catch (err) {
          say(row, err.message);
        }
      };
      acts2.append(
        button(t('Confirm'), 'small', () => patch({ status: 'confirmed' })),
        button(t('Correct'), 'ghost small', (b) => {
          b.hidden = true;
          row.append(answerRow(t('What is right instead'), '', (correction) => patch({ status: 'corrected', correction })));
        }),
      );
      row.append(acts2);
      s.append(row);
    }
    out.push(s);
  }

  // Open questions.
  if (d.questions.length) {
    const s = section(t('Open questions'), t('What she needs to know. Blocking ones stop her work until you answer; they also come to your phone. Answers go into the brief.'));
    const sorted = [...d.questions].sort((a, b) => Number(Boolean(b.blocking)) - Number(Boolean(a.blocking)));
    for (const q of sorted) s.append(questionRow(p.id, q, again));
    out.push(s);
  }

  // Suggestions waiting (decisions, new words, brainstorm lines).
  if (d.offers.length) {
    const s = section(t('Suggestions for the brief'), t('Decisions and new words she noticed in chat, and ideas from a brainstorm or a call. Add puts one in the brief; No leaves it out for good.'));
    for (const o of d.offers) s.append(offerRow(o));
    out.push(s);
  }

  // Recent decisions.
  if (d.decisions.length) {
    const s = section(t('Recent decisions'), t('What was decided and why, from the brief. A decision caught in chat links to that chat.'));
    const ul = node('ul', 'small in-decisions');
    for (const x of d.decisions.slice(0, 5)) {
      const li = node('li');
      li.append(raw(node('span', '', x.why ? `${x.what} (${x.why})` : x.what)));
      if (x.source && ctx.openConversation) li.append(' ', button(t('Open the chat'), 'linkish small', () => ctx.openConversation(x.source)));
      ul.append(li);
    }
    s.append(ul);
    out.push(s);
  }

  // A chat or a call turned into brief suggestions.
  const brain = section(t('From a brainstorm'), t('Pick a chat of this project (a call counts too). She reads what you said and suggests lines for the brief. Nothing goes in until you press Add.'));
  const pick = node('select');
  pick.setAttribute('aria-label', t('A chat of this project'));
  const go = button(t('Suggest from this chat'), 'ghost small', async () => {
    if (!pick.value) return;
    try {
      const r = await api(`/intent/${p.id}/brainstorm`, { method: 'POST', body: { conversationId: pick.value } });
      if (!r.offers.length) say(brain, serverText({ error: r.reason }, t('Nothing new for the brief came out of this talk.')));
      else again();
    } catch (err) {
      say(brain, err.message);
    }
  });
  const row = node('div', 'add-row');
  row.append(pick, go);
  brain.append(row);
  out.push(brain);
  void api(`/projects/${p.id}?limit=10`)
    .then((x) => {
      for (const c of x.conversations ?? []) pick.append(Object.assign(document.createElement('option'), { value: c.id, textContent: c.title || t('Untitled chat') }));
      if (!pick.options.length) brain.hidden = true;
    })
    .catch(() => (brain.hidden = true));

  host.replaceChildren(...out);
}

// ---------------------------------------------------------------- Start a project

function startDialog() {
  let d = $('#in-start');
  if (d) return d;
  d = node('dialog', 'in-start');
  d.id = 'in-start';
  d.setAttribute('aria-labelledby', 'in-start-h');
  const form = node('form');
  form.method = 'dialog';
  const h = node('h2', '', t('Start a project'));
  h.id = 'in-start-h';
  const intro = node('p', 'muted small', t('Say what kind of thing it is and the idea in a few words. She then asks a few short questions and writes the brief with you.'));
  const kindL = node('label', '', `${t('What is it?')} `);
  const kind = node('select');
  kind.id = 'in-start-kind';
  kindL.append(kind);
  const nameL = node('label', '', `${t('Name')} `);
  const name = node('input');
  name.id = 'in-start-name';
  name.maxLength = 80;
  name.required = true;
  nameL.append(name);
  const ideaL = node('label', '', `${t('The idea, in your words')} `);
  const idea = node('textarea');
  idea.id = 'in-start-idea';
  idea.rows = 3;
  idea.maxLength = 1000;
  ideaL.append(idea);
  const status = node('p', 'muted small');
  status.id = 'in-start-status';
  status.setAttribute('role', 'status');
  const acts = node('div', 'add-row');
  const go = node('button', '', t('Start'));
  go.type = 'submit';
  go.id = 'in-start-go';
  const plain = node('button', 'ghost', t('Just an empty project'));
  plain.type = 'button';
  plain.addEventListener('click', () => {
    d.close();
    ctx.openProjectDialog?.();
  });
  const cancel = node('button', 'ghost', t('Cancel'));
  cancel.type = 'button';
  cancel.addEventListener('click', () => d.close());
  acts.append(go, plain, cancel);
  form.append(h, intro, kindL, nameL, ideaL, status, acts);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void createFromDialog(d);
  });
  d.append(form);
  document.body.append(d);
  return d;
}

async function createFromDialog(d) {
  const name = $('#in-start-name').value.trim();
  const kind = $('#in-start-kind').value;
  const idea = $('#in-start-idea').value.trim();
  const status = $('#in-start-status');
  if (!name) return $('#in-start-name').focus();
  $('#in-start-go').disabled = true;
  status.textContent = t('Starting…');
  try {
    const r = await api('/intent/start', { method: 'POST', body: { name, kind, idea, ...(d.dataset.conv ? { conversationId: d.dataset.conv } : {}) } });
    d.close();
    await ctx.openConversation?.(r.conversationId);
    await ctx.send?.(t('Help me shape {name}.', { name }));
  } catch (err) {
    status.textContent = err.message;
  } finally {
    $('#in-start-go').disabled = false;
  }
}

/** The one "Start a project" window. `conversationId`: move that chat into the new project. */
export function openStartProject({ conversationId } = {}) {
  const d = startDialog();
  const kind = $('#in-start-kind');
  kind.replaceChildren(...Object.entries(KIND_WORDS()).map(([k, w]) => Object.assign(document.createElement('option'), { value: k, textContent: w })));
  $('#in-start-name').value = '';
  $('#in-start-idea').value = '';
  $('#in-start-status').textContent = '';
  if (conversationId) d.dataset.conv = conversationId;
  else delete d.dataset.conv;
  d.showModal();
  $('#in-start-name').focus();
}

// ---------------------------------------------------------------- Today

let tileHeadFn = null;
/** The Today tile: open questions across projects (blocking first), check-ins due, Start a project. */
export async function renderIntentTile(tileHead) {
  const tile = $('#td-intent');
  if (!tile) return;
  tileHeadFn = tileHead ?? tileHeadFn;
  tile.hidden = false;
  tileHeadFn?.(tile, t('Project questions'));
  const box = tile.querySelector('.td-body');
  let d;
  try {
    d = await api('/intent/queue');
  } catch {
    tile.hidden = true;
    return;
  }
  const rows = [];
  for (const c of d.checkins.slice(0, 3)) {
    const row = node('div', 'today-row in-tile-check');
    row.append(raw(node('span', 'today-main', c.projectName)), node('span', 'today-side muted small', t('Check-in due')));
    row.append(button(t('Open'), 'ghost small', () => ctx.openProjectPage?.(c.projectId)));
    rows.push(row);
  }
  const n = tile.dataset.size === 'S' ? 2 : 4;
  for (const q of d.questions.slice(0, n)) rows.push(questionRow(q.projectId, q, () => void renderIntentTile(), q.projectName));
  if (!rows.length) rows.push(node('p', 'muted small', t('No questions waiting on you.')));
  const foot = node('div', 'in-acts');
  foot.append(button(t('Start a project'), 'ghost small', () => openStartProject()));
  box.replaceChildren(...rows, foot);
}

// ---------------------------------------------------------------- settings

const SETTING_IDS = { restateWords: 'intent-restate', checkinDays: 'intent-checkin', drift: 'intent-drift', decisions: 'intent-decisions', brainstorm: 'intent-brainstorm' };

/** Fills Settings → Project defaults → Shaping what you want. */
export async function loadIntentSettings() {
  if (!$('#intent-settings')) return;
  try {
    const s = (await api('/settings')).intent;
    if (!s) return;
    for (const [k, id] of Object.entries(SETTING_IDS)) {
      const e = $(`#${id}`);
      if (e.type === 'checkbox') e.checked = Boolean(s[k]);
      else e.value = String(s[k]);
    }
  } catch {
    /* a household member never sees this page */
  }
}

async function saveIntentSetting(key, value) {
  const status = $('#intent-settings-status');
  try {
    await api('/settings', { method: 'PUT', body: { intent: { [key]: value } } });
    status.textContent = t('Saved.');
  } catch (err) {
    status.textContent = err.message;
    void loadIntentSettings();
  }
}

export function initIntent(o) {
  Object.assign(ctx, o);
  for (const [k, id] of Object.entries(SETTING_IDS)) {
    const e = $(`#${id}`);
    e?.addEventListener('change', () => void saveIntentSetting(k, e.type === 'checkbox' ? e.checked : Number(e.value)));
  }
}
