// T208 wave 0: the project brief (src/project-brief.ts) as the project page's Brief tab. A plain view
// and edit of every field and every list: what it is, the goal, who it is for, must have, nice to have,
// not doing, constraints, the stack, the first version and later, the writing style; then done means,
// assumptions, open questions, decisions, glossary, risks and references, each with Add, Change, Remove
// and a status pick-list. The history shows who changed what. Routes: /api/projects/:id/brief.
// Wave 1 builds the richer cards (interview, assumptions one-tap, questions queue…) on this.
import { agoWords } from './project-home.js';
import { serverText, t } from './naming.js';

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
/** The owner's own words: never translated. */
const raw = (n) => {
  n.dataset.raw = '';
  return n;
};
const empty = (text) => node('p', 'muted small', text);

/** The kinds of project (src/project-brief.ts BRIEF_KINDS) in plain words. */
export const KIND_WORDS = () => ({
  document: t('Document'),
  web: t('Web app'),
  mobile: t('Phone app'),
  desktop: t('Desktop app'),
  tool: t('Tool or script'),
  api: t('API or service'),
  extension: t('Browser extension'),
  creative: t('Creative work'),
  other: t('Something else'),
});

const STATUS_WORDS = () => ({
  open: t('Still open'),
  met: t('Met'),
  failed: t('Not met'),
  unconfirmed: t('Not confirmed'),
  confirmed: t('Confirmed'),
  corrected: t('Corrected'),
  answered: t('Has an answer'),
  dropped: t('Dropped'),
  spiked: t('Tried out'),
  resolved: t('Resolved'),
  accepted: t('Accepted'),
});

const REF_KINDS = () => ({ link: t('Web link'), image: t('Picture'), file: t('File'), app: t('App') });

/**
 * The seven lists: their route name, title, tip, statuses and fields. A field is `line` (one line),
 * `text` (a few lines), `lines` (one per line, a list), `check` (a switch) or `refkind` (a pick-list).
 */
export const LIST_DEFS = () => [
  {
    key: 'doneMeans', slug: 'done-means', title: t('Done means'),
    tip: t('How you will know a part is finished, one line each. Mark each one met or not met once it is checked.'),
    statuses: ['open', 'met', 'failed'],
    fields: [{ k: 'feature', type: 'line', label: t('Part or feature') }, { k: 'text', type: 'text', label: t('Done when'), req: true }, { k: 'evidence', type: 'line', label: t('How it was checked') }],
    main: (it) => it.text, sub: (it) => [it.feature, it.evidence].filter(Boolean).join(' · '),
  },
  {
    key: 'assumptions', slug: 'assumptions', title: t('Assumptions'),
    tip: t('Things taken as true without being told. Confirm the right ones and correct the wrong ones; a correction is used from the next reply on.'),
    statuses: ['unconfirmed', 'confirmed', 'corrected'],
    fields: [{ k: 'text', type: 'text', label: t('Assumption'), req: true }, { k: 'correction', type: 'text', label: t('Correction') }],
    main: (it) => it.text, sub: (it) => it.correction ?? '',
  },
  {
    key: 'questions', slug: 'questions', title: t('Open questions'),
    tip: t('Questions about the project that are waiting for your answer. Answer one here and the answer goes into the brief.'),
    statuses: ['open', 'answered', 'dropped'],
    fields: [{ k: 'text', type: 'text', label: t('Question'), req: true }, { k: 'why', type: 'line', label: t('Why it matters') }, { k: 'answer', type: 'text', label: t('The answer') }, { k: 'blocking', type: 'check', label: t('Work waits on this') }],
    main: (it) => it.text, sub: (it) => [it.why, it.answer].filter(Boolean).join(' · '),
  },
  {
    key: 'decisions', slug: 'decisions', title: t('Decisions'),
    tip: t('What was decided and why, so nobody has to remember it. Each one keeps its date.'),
    fields: [{ k: 'what', type: 'text', label: t('What was decided'), req: true }, { k: 'why', type: 'text', label: t('Why') }],
    main: (it) => it.what, sub: (it) => it.why ?? '',
  },
  {
    key: 'glossary', slug: 'glossary', title: t('Glossary'),
    tip: t('Words that mean something special in this project. They are used the same way in chats, code and documents.'),
    fields: [{ k: 'term', type: 'line', label: t('Word or term'), req: true }, { k: 'meaning', type: 'text', label: t('Meaning'), req: true }],
    main: (it) => it.term, sub: (it) => it.meaning ?? '',
  },
  {
    key: 'risks', slug: 'risks', title: t('Risks'),
    tip: t('What could go wrong or is still unknown, with a small thing to try first that would settle it.'),
    statuses: ['open', 'spiked', 'resolved', 'accepted'],
    fields: [{ k: 'text', type: 'text', label: t('Risk'), req: true }, { k: 'spike', type: 'line', label: t('Try first') }],
    main: (it) => it.text, sub: (it) => it.spike ?? '',
  },
  {
    key: 'references', slug: 'references', title: t('References'),
    tip: t('Links, pictures, files and apps you like for this project, and what you like about each one.'),
    fields: [{ k: 'kind', type: 'refkind', label: t('Kind') }, { k: 'url', type: 'line', label: t('Web address') }, { k: 'path', type: 'line', label: t('Path') }, { k: 'note', type: 'text', label: t('Note') }, { k: 'likes', type: 'lines', label: t('What you like, one per line') }],
    main: (it) => it.url || it.path || '', sub: (it) => [it.note, ...(it.likes ?? [])].filter(Boolean).join(' · '),
  },
];

/** History field names in plain words ('goal', 'stack.choice', 'questions.q4'). */
export function fieldWords(field) {
  const words = {
    kind: t('Kind'), goal: t('Goal'), audience: t('Who it is for'), mustHave: t('Must have'), niceToHave: t('Nice to have'), notDoing: t('Not doing'), constraints: t('Constraints'),
    'stack.choice': t('Stack'), 'stack.reasons': t('Why this stack'), 'scope.first': t('First version'), 'scope.later': t('Later'),
    'style.tone': t('Tone'), 'style.readingLevel': t('Reading level'), 'style.template': t('Template'),
  };
  if (words[field]) return words[field];
  const [list, id] = String(field).split('.');
  const def = LIST_DEFS().find((d) => d.key === list);
  return def ? `${def.title} ${id ?? ''}`.trim() : field;
}

// ---------------------------------------------------------------- the panel

const lines = (v) => String(v ?? '').split('\n').map((s) => s.trim()).filter(Boolean);

/**
 * Draws the brief of a project into `el` (replacing what is there). Returns { reload }. A household
 * member or the demo gets the server's refusal as a line.
 */
export async function renderBriefPanel(el, projectId) {
  const state = { brief: null, stats: null, history: false };
  const reload = async () => {
    el.replaceChildren(empty(t('Loading…')));
    try {
      const r = await api(`/projects/${projectId}/brief`);
      state.brief = r.brief;
      state.stats = r.stats;
    } catch (err) {
      el.replaceChildren(empty(err.message));
      return;
    }
    draw();
  };
  const draw = () => {
    const b = state.brief;
    const head = node('div', 'pb-head');
    const say = node('p', 'muted small pb-version');
    say.setAttribute('role', 'status');
    say.textContent = b.version
      ? `${t('Version {n}', { n: b.version })} · ${t('changed {when}', { when: agoWords(b.updatedAt) })} · ${b.updatedBy === 'her' ? t('by her') : t('by you')}`
      : t('Nothing in the brief yet. Fill in what you know, or ask her in a chat in this project to help shape it.');
    head.append(say, button(t('History'), 'ghost small', () => void toggleHistory()), button(t('Refresh'), 'ghost small', () => void reload()), tipButton(t('The brief says what this project is and what you want from it. She reads it in every chat of this project and keeps it current with you. Every change is kept in the history.')));
    const hist = node('div', 'pb-history');
    hist.hidden = true;
    const counts = node('p', 'small pb-counts');
    const s = state.stats;
    const bits = [s.fields === 1 ? t('{n} of 1 part filled in', { n: s.filled }) : t('{n} of {all} parts filled in', { n: s.filled, all: s.fields })];
    if (s.openQuestions) bits.push(s.openQuestions === 1 ? t('1 open question') : t('{n} open questions', { n: s.openQuestions }));
    if (s.unconfirmedAssumptions) bits.push(s.unconfirmedAssumptions === 1 ? t('1 assumption to confirm') : t('{n} assumptions to confirm', { n: s.unconfirmedAssumptions }));
    counts.textContent = bits.join(' · ');
    el.replaceChildren(head, hist, counts, fieldsCard(), ...LIST_DEFS().map((d) => listCard(d)));
    async function toggleHistory() {
      if (!hist.hidden) return void (hist.hidden = true);
      hist.hidden = false;
      hist.replaceChildren(empty(t('Loading…')));
      try {
        const r = await api(`/projects/${projectId}/brief/history?limit=40`);
        if (!r.changes.length) return void hist.replaceChildren(empty(t('No changes yet.')));
        const ul = node('ul', 'pb-history-list');
        for (const c of r.changes) {
          const li = node('li', 'small');
          const what = c.before === null ? t('added') : c.after === null ? t('removed') : t('changed');
          li.append(node('span', 'muted', `${t('Version {n}', { n: c.version })} · `), node('strong', '', fieldWords(c.field)), node('span', 'muted', ` ${what} · ${c.by === 'her' ? t('by her') : t('by you')} · ${agoWords(c.at)}`));
          ul.append(li);
        }
        hist.replaceChildren(ul);
      } catch (err) {
        hist.replaceChildren(empty(err.message));
      }
    }
  };

  /** The plain fields as one form with Save (sent with the version it was opened at). */
  function fieldsCard() {
    const b = state.brief;
    const card = node('section', 'phm-card pb-card pb-fields');
    const h = node('h3', '', t('What it is'));
    h.append(' ', tipButton(t('The main facts of the project. Change any of them and press Save. Lists take one line each.')));
    card.append(h);
    const inputs = {};
    const row = (label, input, tip) => {
      const l = node('label', 'pb-row');
      l.append(node('span', 'pb-label', label), ' ', tipButton(tip), input);
      return l;
    };
    const textInput = (v, max) => Object.assign(document.createElement('input'), { value: v ?? '', maxLength: max });
    const area = (v, max, rows = 2) => Object.assign(document.createElement('textarea'), { value: v ?? '', maxLength: max, rows });
    const kind = document.createElement('select');
    kind.append(Object.assign(document.createElement('option'), { value: '', textContent: t('Not chosen yet') }));
    for (const [k, w] of Object.entries(KIND_WORDS())) kind.append(Object.assign(document.createElement('option'), { value: k, textContent: w }));
    kind.value = b.kind ?? '';
    inputs.kind = kind;
    inputs.goal = area(b.goal, 1000, 3);
    inputs.audience = textInput(b.audience, 500);
    inputs.mustHave = area(b.mustHave.join('\n'), 12000, 3);
    inputs.niceToHave = area(b.niceToHave.join('\n'), 12000, 2);
    inputs.notDoing = area(b.notDoing.join('\n'), 12000, 2);
    inputs.constraints = area(b.constraints.join('\n'), 12000, 2);
    inputs.stackChoice = textInput(b.stack.choice, 200);
    inputs.stackReasons = area(b.stack.reasons, 1000, 2);
    inputs.first = area(b.scope.first.join('\n'), 12000, 2);
    inputs.later = area(b.scope.later.join('\n'), 12000, 2);
    inputs.tone = textInput(b.style.tone, 200);
    inputs.readingLevel = textInput(b.style.readingLevel, 200);
    inputs.template = textInput(b.style.template, 200);
    for (const i of Object.values(inputs)) raw(i);
    card.append(
      row(t('Kind'), kind, t('What kind of thing this is. It decides which parts of the project page show and which questions make sense.')),
      row(t('Goal'), inputs.goal, t('What this project should achieve, in a sentence or two.')),
      row(t('Who it is for'), inputs.audience, t('The people who will use or read it.')),
      row(t('Must have'), inputs.mustHave, t('What it must have to be worth it. One per line.')),
      row(t('Nice to have'), inputs.niceToHave, t('What would be good but can wait. One per line.')),
      row(t('Not doing'), inputs.notDoing, t('What is left out on purpose. She checks new requests against this. One per line.')),
      row(t('Constraints'), inputs.constraints, t('Limits to keep: platforms, budget, time, rules, tools that must be used. One per line.')),
      row(t('Stack'), inputs.stackChoice, t('The tools or technology it is built with, like a web app with SvelteKit, or Word with the company template.')),
      row(t('Why this stack'), inputs.stackReasons, t('Why that choice fits, so it is not argued again later.')),
      row(t('First version'), inputs.first, t('What goes into the first version. One per line.')),
      row(t('Later'), inputs.later, t('What waits for a later version. One per line.')),
    );
    const style = document.createElement('details');
    style.className = 'pb-style';
    style.open = b.kind === 'document' || Boolean(b.style.tone || b.style.readingLevel || b.style.template);
    style.append(
      node('summary', '', t('Writing style (for documents)')),
      row(t('Tone'), inputs.tone, t('How it should sound, like friendly, formal or short and direct.')),
      row(t('Reading level'), inputs.readingLevel, t('How easy it should be to read, like plain words for anyone, or expert.')),
      row(t('Template'), inputs.template, t('The template or house style to follow, like the company Word template.')),
    );
    card.append(style);
    const status = node('p', 'muted small');
    status.setAttribute('role', 'status');
    const save = button(t('Save'), '', async () => {
      save.disabled = true;
      const body = {
        version: state.brief.version,
        kind: kind.value || null,
        goal: inputs.goal.value,
        audience: inputs.audience.value,
        mustHave: lines(inputs.mustHave.value),
        niceToHave: lines(inputs.niceToHave.value),
        notDoing: lines(inputs.notDoing.value),
        constraints: lines(inputs.constraints.value),
        stack: { choice: inputs.stackChoice.value, reasons: inputs.stackReasons.value },
        scope: { first: lines(inputs.first.value), later: lines(inputs.later.value) },
        style: { tone: inputs.tone.value, readingLevel: inputs.readingLevel.value, template: inputs.template.value },
      };
      try {
        const r = await api(`/projects/${projectId}/brief`, { method: 'PUT', body });
        state.brief = r.brief;
        state.stats = r.stats;
        draw();
      } catch (err) {
        save.disabled = false;
        status.textContent = err.message;
      }
    });
    const bar = node('div', 'add-row');
    bar.append(save);
    card.append(bar, status);
    return card;
  }

  /** One list: its items (status pick-list, Change, Remove) and Add. */
  function listCard(def) {
    const items = state.brief[def.key] ?? [];
    const card = node('section', `phm-card pb-card pb-list pb-${def.slug}`);
    const h = node('h3', '', def.title);
    h.append(' ', tipButton(def.tip));
    card.append(h);
    const box = node('div', 'pp-list');
    const words = STATUS_WORDS();
    if (!items.length) box.append(empty(t('None yet.')));
    for (const it of items) {
      const row = node('div', `pp-item pb-item${it.status ? ` pb-${it.status}` : ''}`);
      const text = node('div', 'pb-item-text');
      const main = raw(node('span', '', def.main(it)));
      text.append(node('small', 'muted pb-id', `${it.id} `), main);
      if (def.key === 'references') text.prepend(node('small', 'muted', `${REF_KINDS()[it.kind] ?? it.kind} · `));
      const sub = def.sub(it);
      if (sub) text.append(raw(node('small', 'muted pb-sub', ` · ${sub}`)));
      if (it.blocking && it.status === 'open') text.append(node('small', 'chip pb-blocking', t('work waits on this')));
      row.append(text);
      const tools = node('div', 'pb-item-tools');
      if (def.statuses) {
        const sel = document.createElement('select');
        sel.setAttribute('aria-label', t('Status'));
        for (const s of def.statuses) sel.append(Object.assign(document.createElement('option'), { value: s, textContent: words[s] ?? s }));
        sel.value = it.status;
        sel.addEventListener('change', () => void setStatus(def, it, sel));
        tools.append(sel);
      }
      tools.append(button(t('Change'), 'ghost small', () => !row.hidden && row.after(itemForm(def, it, row))), button(t('Remove'), 'ghost small', () => void removeItem(def, it)));
      row.append(tools);
      box.append(row);
    }
    card.append(box);
    const add = button(t('Add'), 'ghost small', () => {
      add.hidden = true;
      card.append(itemForm(def, null, null, () => (add.hidden = false)));
    });
    card.append(add);
    return card;
  }

  async function setStatus(def, it, sel) {
    const body = { status: sel.value };
    // A correction or an answer is needed with these.
    if (sel.value === 'corrected' && !it.correction) {
      const v = prompt(t('What is right instead?'))?.trim();
      if (!v) return void (sel.value = it.status);
      body.correction = v;
    }
    if (sel.value === 'answered' && !it.answer) {
      const v = prompt(t('Your answer'))?.trim();
      if (!v) return void (sel.value = it.status);
      body.answer = v;
    }
    if (!(await save(def, it.id, body))) sel.value = it.status;
  }

  async function removeItem(def, it) {
    if (!confirm(t('Remove this from the brief? The history keeps a note of it.'))) return;
    try {
      await api(`/projects/${projectId}/brief/${def.slug}/${it.id}`, { method: 'DELETE' });
    } catch (err) {
      alert(err.message);
    }
    await reload();
  }

  async function save(def, id, body) {
    try {
      if (id) await api(`/projects/${projectId}/brief/${def.slug}/${id}`, { method: 'PATCH', body });
      else await api(`/projects/${projectId}/brief/${def.slug}`, { method: 'POST', body });
    } catch (err) {
      alert(err.message);
      return false;
    }
    await reload();
    return true;
  }

  /** The add or change form of one item (`it` null: add). */
  function itemForm(def, it, row, onClose) {
    const form = node('div', 'pb-form');
    const inputs = {};
    for (const f of def.fields) {
      const l = node('label', 'pb-row');
      let input;
      if (f.type === 'text' || f.type === 'lines') {
        input = document.createElement('textarea');
        input.rows = 2;
        input.value = f.type === 'lines' ? (it?.[f.k] ?? []).join('\n') : (it?.[f.k] ?? '');
      } else if (f.type === 'check') {
        input = Object.assign(document.createElement('input'), { type: 'checkbox', checked: Boolean(it?.[f.k]) });
        l.classList.add('row');
      } else if (f.type === 'refkind') {
        input = document.createElement('select');
        for (const [k, w] of Object.entries(REF_KINDS())) input.append(Object.assign(document.createElement('option'), { value: k, textContent: w }));
        input.value = it?.[f.k] ?? 'link';
      } else {
        input = Object.assign(document.createElement('input'), { value: it?.[f.k] ?? '' });
      }
      if (f.type !== 'check' && f.type !== 'refkind') raw(input);
      inputs[f.k] = input;
      if (f.type === 'check') l.append(input, ' ', node('span', '', f.label));
      else l.append(node('span', 'pb-label', f.label), input);
      form.append(l);
    }
    const close = () => {
      form.remove();
      if (row) row.hidden = false;
      onClose?.();
    };
    const ok = button(it ? t('Save') : t('Add'), '', async () => {
      const body = {};
      for (const f of def.fields) {
        const i = inputs[f.k];
        body[f.k] = f.type === 'check' ? i.checked : f.type === 'lines' ? lines(i.value) : i.value.trim();
      }
      const missing = def.fields.find((f) => f.req && !body[f.k]);
      if (missing) return void inputs[missing.k].focus();
      ok.disabled = true;
      if (!(await save(def, it?.id, body))) ok.disabled = false;
    });
    const bar = node('div', 'add-row');
    bar.append(ok, button(t('Cancel'), 'ghost small', close));
    form.append(bar);
    if (row) row.hidden = true;
    return form;
  }

  await reload();
  return { reload };
}
