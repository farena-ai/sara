// T208 group B: the direction cards of the project home (web/project-plan.js mounts them): "done means"
// (item 6), options first (item 4), the reference board (item 5) and document starters (item 16).
// Routes: /api/project-plan/:id/… and the brief's own list routes (/api/projects/:id/brief/:list).
import { t } from './naming.js';
import { act, btn, card, el, input, muted, own, planApi, select } from './plan-ui.js';

const STATUS = () => ({ open: t('Still open'), met: t('Met'), failed: t('Not met') });

// ---------------------------------------------------------------- done means (item 6)

export async function renderDoneMeans(slot, s, reload) {
  const id = s.project.id;
  const c = await planApi(`/project-plan/${id}/done-means`);
  const { box, body } = card(t('Done means'), c.writing ? t('How you will know the document is finished. At the end each line is checked and marked met or not met, with how it was checked.') : t('How you will know each part works. Each line can become a test; mark it met or not met with how it was checked.'));
  const say = el('p', 'muted small');
  say.setAttribute('role', 'status');
  body.append(el('p', 'small', c.total ? t('{met} met, {failed} not met, {open} open', { met: c.met, failed: c.failed, open: c.open }) : t('Nothing yet. Write what done means, or let her suggest it from the brief.')));
  const words = STATUS();
  const mark = async (it, status) => {
    const evidence = status === 'open' ? '' : prompt(t('How was it checked?'), it.evidence ?? '')?.trim();
    if (status !== 'open' && !evidence) return;
    if (await act(say, () => planApi(`/project-plan/${id}/done-means/${it.id}/check`, { method: 'POST', body: { status, evidence } }))) reload();
  };
  for (const it of c.items) {
    const row = el('div', `pp-item pl-dm pl-dm-${it.status}`);
    row.append(el('span', 'chip', words[it.status] ?? it.status), ' ');
    if (it.feature) row.append(own(el('strong', '', it.feature)), ': ');
    row.append(own(el('span', '', it.text)));
    if (it.evidence) row.append(el('small', 'muted', ` · ${t('checked')}: `), own(el('small', 'muted', it.evidence)));
    if (it.test) row.append(el('small', 'muted', ` · ${t('test')}: `), own(el('code', '', it.test)));
    const acts = el('span', 'pl-row-acts');
    acts.append(btn(t('Met'), 'ghost small', () => void mark(it, 'met')), btn(t('Not met'), 'ghost small', () => void mark(it, 'failed')));
    if (it.status !== 'open') acts.append(btn(t('Reopen'), 'ghost small', () => void mark(it, 'open')));
    if (!c.writing && !it.test) acts.append(btn(t('Make a test'), 'ghost small', async () => {
      const r = await act(say, () => planApi(`/project-plan/${id}/done-means/${it.id}/test`, { method: 'POST', body: {} }));
      if (r) say.textContent = r.test ? t('A test covers it now.') : t('Added a card to write the test.');
    }));
    row.append(' ', acts);
    body.append(row);
  }
  const feature = input(t('Part or feature'), t('Part (optional)'), 120);
  const text = input(t('Done when'), t('e.g. A saved recipe is still there after a restart'), 400);
  const add = el('div', 'add-row');
  add.append(feature, text, btn(t('Add'), '', async () => {
    if (!text.value.trim()) return;
    if (await act(say, () => planApi(`/projects/${id}/brief/done-means`, { method: 'POST', body: { feature: feature.value, text: text.value } }))) reload();
  }));
  const sug = el('div', 'pl-suggest');
  body.append(add, btn(t('Suggest from the brief'), 'ghost small', async () => {
    const r = await act(say, () => planApi(`/project-plan/${id}/done-means/suggest`, { method: 'POST', body: {} }));
    if (!r) return;
    if (!r.items.length) return void sug.replaceChildren(muted(t('Nothing new to suggest.')));
    sug.replaceChildren(...r.items.map((x) => {
      const row = el('div', 'pp-item small');
      if (x.feature) row.append(own(el('strong', '', x.feature)), ': ');
      row.append(own(el('span', '', x.text)), ' ', btn(t('Add'), 'ghost small', async () => {
        if (await act(say, () => planApi(`/projects/${id}/brief/done-means`, { method: 'POST', body: x }))) reload();
      }));
      return row;
    }));
  }), sug, say);
  slot.replaceChildren(box);
}

// ---------------------------------------------------------------- options first (item 4)

const KINDS = () => [['screens', t('Screens')], ['outline', t('Outlines')], ['paragraph', t('Sample paragraphs')], ['style', t('Picture and icon styles')]];
const isPicture = (kind) => kind === 'screens' || kind === 'style';

export async function renderOptions(slot, s, reload) {
  const id = s.project.id;
  const { sets } = await planApi(`/project-plan/${id}/options`);
  const { box, body } = card(t('Options first'), t('Before a big build she makes two or three quick takes side by side. Pick one, mix two, or ask again. The pick goes into the brief as a decision and a reference. Pictures that cost money are made in chat, and she asks first.'), 'pl-wide');
  const say = el('p', 'muted small');
  say.setAttribute('role', 'status');
  const kind = select(KINDS(), 'screens', t('Kind of options'));
  const ask = input(t('What the options are for'), t('e.g. the home screen'), 300);
  const go = el('div', 'add-row');
  go.append(kind, ask, btn(t('Make options'), '', async () => {
    if (await act(say, () => planApi(`/project-plan/${id}/options`, { method: 'POST', body: { kind: kind.value, ask: ask.value } }))) reload();
  }));
  body.append(go, say);
  if (!sets.length) body.append(muted(t('No options yet.')));
  const kindWords = Object.fromEntries(KINDS());
  for (const set of sets.slice(0, 3)) {
    const sec = el('div', 'pl-set');
    const h = el('p', 'small');
    h.append(el('strong', '', kindWords[set.kind] ?? set.kind));
    if (set.ask) h.append(': ', own(el('span', '', set.ask)));
    h.append(el('span', 'muted', ` · ${set.how === 'mix' ? t('a mix') : set.how === 'again' ? t('again') : t('new')}${set.status === 'picked' ? ` · ${t('picked')}` : ''}`));
    sec.append(h);
    const row = el('div', 'pl-takes');
    for (const tk of set.takes) {
      const fig = el('figure', `pl-take${set.pick?.take === tk.id ? ' pl-picked' : ''}`);
      if (isPicture(set.kind)) {
        const img = el('img');
        img.src = `/api/project-plan/${id}/options/${set.id}/${tk.id}.svg`;
        img.alt = tk.title;
        img.loading = 'lazy';
        fig.append(img);
      } else fig.append(own(el('pre', 'pl-take-text', tk.body)));
      const cap = el('figcaption', 'small');
      cap.append(own(el('strong', '', tk.title)), ' ', own(el('span', 'muted', tk.summary)));
      if (tk.prompt) cap.append(el('br'), own(el('span', 'muted', tk.prompt)));
      if (set.status !== 'picked') cap.append(el('br'), btn(t('Pick'), 'small', async () => {
        const note = prompt(t('Why this one? (optional)'), '') ?? null;
        if (note === null) return;
        if (await act(say, () => planApi(`/project-plan/${id}/options/${set.id}/pick`, { method: 'POST', body: { take: tk.id, note } }))) reload();
      }));
      fig.append(cap);
      row.append(fig);
    }
    sec.append(row);
    if (set.status !== 'picked') {
      const acts = el('div', 'add-row pl-mix');
      const pairs = set.takes.map((x) => [x.id, x.title]);
      const a = select(pairs, set.takes[0]?.id, t('First take'));
      const b = select(pairs, set.takes[1]?.id ?? set.takes[0]?.id, t('Second take'));
      const how = input(t('How to mix them'), t('e.g. this layout with that colour'), 300);
      acts.append(
        btn(t('Again'), 'ghost small', async () => {
          if (await act(say, () => planApi(`/project-plan/${id}/options/${set.id}/again`, { method: 'POST', body: {} }))) reload();
        }),
        ...(set.takes.length > 1 ? [a, b, how, btn(t('Mix'), 'ghost small', async () => {
          if (await act(say, () => planApi(`/project-plan/${id}/options/${set.id}/mix`, { method: 'POST', body: { takes: [a.value, b.value], how: how.value } }))) reload();
        })] : []),
      );
      sec.append(acts);
    }
    body.append(sec);
  }
  slot.replaceChildren(box);
}

// ---------------------------------------------------------------- the reference board (item 5)

const readFile = (file) => new Promise((ok, bad) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result));
  r.onerror = () => bad(r.error);
  r.readAsDataURL(file);
});

export async function renderReferences(slot, s, reload) {
  const id = s.project.id;
  const refs = s.brief.references;
  const { box, body } = card(t('Reference board'), t('Screenshots, links, apps and documents you like. She looks at each one and notes what is liked (layout, colours, tone, flow) and uses it when she builds. Pages are read only when they are public.'), 'pl-wide');
  const say = el('p', 'muted small');
  say.setAttribute('role', 'status');
  const url = input(t('Web address'), 'https://', 2000);
  const note = input(t('What you like about it'), t('e.g. the calm colours'), 400);
  const file = Object.assign(el('input'), { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif' });
  file.setAttribute('aria-label', t('Add a picture'));
  const look = async (refId) => {
    const r = await act(say, () => planApi(`/project-plan/${id}/references/${refId}/look`, { method: 'POST', body: {} }));
    if (!r) return;
    if (r.looked) return reload();
    say.textContent = r.why === 'unreadable' ? t('It could not be read (a private page or a missing file). Add what you like yourself.') : t('No model could look at it right now.');
  };
  const addRow = el('div', 'add-row');
  addRow.append(url, note, btn(t('Add link'), '', async () => {
    if (!url.value.trim()) return;
    const r = await act(say, () => planApi(`/project-plan/${id}/references`, { method: 'POST', body: { url: url.value.trim(), note: note.value } }));
    if (r) await look(r.item.id);
  }));
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    const data = await readFile(f).catch(() => '');
    const r = await act(say, () => planApi(`/project-plan/${id}/references`, { method: 'POST', body: { name: f.name, data, note: note.value } }));
    if (r) await look(r.item.id);
  });
  const pick = el('label', 'small pl-file', `${t('Add a picture')} `);
  pick.append(file);
  body.append(addRow, pick, say);
  if (!refs.length) body.append(muted(t('The board is empty.')));
  const grid = el('div', 'pl-refs');
  for (const r of refs) {
    const fig = el('figure', 'pl-ref');
    const path = r.path ?? '';
    const opt = /^options:(\d+)\/([a-c])$/.exec(path);
    if (path.startsWith('refs:') || (opt && r.kind === 'image')) {
      const img = el('img');
      img.src = opt ? `/api/project-plan/${id}/options/${opt[1]}/${opt[2]}.svg` : `/api/project-plan/${id}/references/file/${encodeURIComponent(path.slice(5))}`;
      img.alt = r.note || t('Picture');
      img.loading = 'lazy';
      fig.append(img);
    }
    const cap = el('figcaption', 'small');
    if (r.url) {
      const a = own(el('a', '', r.url.replace(/^https?:\/\//, '').slice(0, 60)));
      a.href = r.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      cap.append(a, el('br'));
    } else if (path && !path.startsWith('refs:')) cap.append(own(el('code', '', path)), el('br'));
    if (r.note) cap.append(own(el('span', '', r.note)));
    if (r.likes?.length) {
      const likes = el('ul', 'pl-likes');
      for (const l of r.likes) likes.append(own(el('li', 'chip', l)));
      cap.append(likes);
    }
    cap.append(
      btn(t('Look at it'), 'ghost small', () => void look(r.id)),
      btn(t('Remove'), 'ghost small', async () => {
        if (!confirm(t('Remove this from the brief? The history keeps a note of it.'))) return;
        if (await act(say, () => planApi(`/projects/${id}/brief/references/${r.id}`, { method: 'DELETE' }))) reload();
      }),
    );
    fig.append(cap);
    grid.append(fig);
  }
  body.append(grid);
  slot.replaceChildren(box);
}

// ---------------------------------------------------------------- document starters (item 16)

/** The starters' names and what they are, in the app's language (templates/doc-starters). */
export const DOC_STARTER_WORDS = () => ({
  'grant': [t('Grant application'), t('Need, project, outcomes, budget, timeline and how success is measured.')],
  'policy': [t('Policy'), t('Purpose, who it applies to, the rules, responsibilities and the review date.')],
  'proposal': [t('Proposal'), t('The problem, what you offer, how, the cost and the next step.')],
  'report': [t('Report'), t('A summary up front, findings, what they mean and recommendations.')],
  'resume': [t('Resume'), t('A one-page resume: profile, experience, skills and education.')],
  'slide-outline': [t('Slide outline'), t('A short talk or pitch: the opening, the problem, the idea, the proof and the ask.')],
  'sop': [t('Standard operating procedure'), t('Purpose, scope, roles, steps and checks.')],
  'spreadsheet-model': [t('Spreadsheet model'), t('Inputs, a monthly calculation and a summary, with formulas.')],
});

export async function renderDocStarters(slot, s) {
  const id = s.project.id;
  const { starters } = await planApi('/project-plan/doc-starters');
  const { box, body } = card(t('Start from a document starter'), t('A small ready-to-fill document filled in from the brief. It is saved in the Library and linked from the brief.'));
  const say = el('p', 'muted small');
  say.setAttribute('role', 'status');
  const words = DOC_STARTER_WORDS();
  const which = select(starters.map((x) => [x.name, words[x.name]?.[0] ?? x.title]), starters[0]?.name, t('Document starter'));
  const what = el('p', 'muted small');
  const show = () => (what.textContent = words[which.value]?.[1] ?? '');
  which.addEventListener('change', show);
  const title = input(t('Title'), t('Title (optional)'), 150);
  const row = el('div', 'add-row');
  row.append(which, title, btn(t('Make it'), '', async () => {
    const r = await act(say, () => planApi(`/project-plan/${id}/doc-starter`, { method: 'POST', body: { name: which.value, title: title.value } }));
    if (r) say.textContent = t('Made {name}. It is in the Library.', { name: r.doc.title });
  }));
  body.append(row, what, say);
  show();
  slot.replaceChildren(box);
}
