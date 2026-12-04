// T208 group E (docs/DOC_PROJECTS.md): document projects in the web app.
//   renderDocPanel(box, project)    the project home's Document card: start the document from an
//                                   outline or a learned format, then its sections with their stage
//                                   (each one a card on the board), her draft, and the tools below.
//   renderDocTools(box, writingId)  the tools for one document (also in Create → Writing): style and
//                                   audience, sources and the claim check, review readers, versions
//                                   and the Word file with changes, checks, preview and export.
//   renderSuggestions(box, chapterId, onChange)   her suggested changes to a section, as tracked
//                                   changes with Accept / Reject per change (Create → Writing).
// Routes: /api/doc-projects…, /api/doc-formats; the brief's style through /api/projects/:id/brief.
import { serverText, t } from './naming.js';

async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? 'GET',
    credentials: 'same-origin',
    headers: opts.body !== undefined ? { 'content-type': 'application/json' } : {},
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(serverText(data, `HTTP ${res.status}`)), { status: res.status, data });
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
      await fn();
    } finally {
      b.disabled = false;
    }
  });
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
function select(options, value, label) {
  const s = node('select');
  for (const [v, text] of options) {
    const o = node('option', '', text);
    o.value = v;
    s.append(o);
  }
  if (value !== undefined && value !== null) s.value = value;
  s.setAttribute('aria-label', label);
  return s;
}
function field(label, control, tip) {
  const row = node('label', 'dp-row');
  row.append(node('span', 'dp-label', label), control);
  if (tip) row.append(tipButton(tip));
  return row;
}
function status(box) {
  const p = node('p', 'muted small dp-status');
  p.setAttribute('role', 'status');
  box.append(p);
  return (text, bad = false) => {
    p.textContent = text;
    p.classList.toggle('error', bad);
  };
}
function download(href, name) {
  const a = node('a');
  a.href = href;
  a.download = name;
  a.click();
}

export const STAGE_WORDS = () => ({ outline: t('Outline'), draft: t('Draft'), review: t('Review'), final: t('Final') });
export const PERSONA_WORDS = () => ({ boss: t('Your boss'), client: t('The client'), legal: t('Legal'), 'first-time': t('A first-time reader'), custom: t('Someone else') });
/** A margin note's reader ("legal", "custom:a procurement officer") in words. */
export function personaWord(p) {
  if (!p) return '';
  if (p.startsWith('custom:')) return t('Read as: {who}', { who: p.slice(7) });
  return t('Read as: {who}', { who: PERSONA_WORDS()[p] ?? p });
}
const ISSUE_WORDS = () => ({
  'heading-skip': t('A heading skips a level'),
  'heading-empty': t('A heading has no words'),
  'section-empty': t('A section is empty'),
  'image-missing': t('A picture can’t be found'),
  'citation-missing': t('A citation has no source'),
  'suggestions-open': t('Suggestions are waiting for an answer'),
});
const TONES = () => [['', t('Not set')], ['plain and clear', t('Plain and clear')], ['friendly', t('Friendly')], ['formal', t('Formal')], ['persuasive', t('Persuasive')], ['technical', t('Technical')]];
const LEVELS = () => [['', t('Not set')], ['plain words for anyone', t('Plain words for anyone')], ['general professional', t('General professional')], ['expert', t('Expert')]];

/** Opens Create → Writing at this document. */
async function openWriting(writingId) {
  try {
    const m = await import('./create-write.js');
    m.setWritingProject(writingId);
  } catch {
    /* the place opens on its last project */
  }
  document.getElementById('project-page')?.close?.();
  location.hash = '#view=create:writing';
}

// ------------------------------------------------------------------ the project home card

/** Mounts the Document card on the project home (`home` is #pp-home); one call from web/project-home.js. */
export function mountDocPanel(home, project) {
  if (!home || !project) return;
  let card = home.querySelector('#phm-doc');
  if (!card) {
    card = node('section', 'phm-card phm-doc');
    card.id = 'phm-doc';
    (home.querySelector('#phm-tab-write') ?? home).append(card);
  }
  void renderDocPanel(card, project).catch(() => {});
}

/** The project home's Document card for a Planner project. */
export async function renderDocPanel(box, project) {
  box.hidden = false;
  box.replaceChildren(node('h3', '', t('Document')));
  const say = status(box);
  let r;
  try {
    r = await api(`/doc-projects/project/${project.id}`);
  } catch (err) {
    if (err.status === 403) return void (box.hidden = true);
    return say(err.message, true);
  }
  // A code project, or one whose brief says it is something else, shows no card until a document is started.
  // T209 E: the card keeps its slot on the Write tab (hidden, not removed).
  if (!r.doc && (project.workspace || (r.kind && r.kind !== 'document' && r.kind !== 'creative'))) return void (box.hidden = true);
  if (!r.doc) return startCard(box, project, r, say);
  const doc = r.doc;
  const stages = STAGE_WORDS();
  const head = node('p', 'small');
  head.append(raw(node('strong', '', doc.title)), ` · ${doc.words === 1 ? t('1 word') : t('{n} words', { n: doc.words.toLocaleString() })} · ${Object.entries(doc.stages).filter(([, n]) => n).map(([s, n]) => `${stages[s]} ${n}`).join(' · ')}`);
  box.append(head);
  const list = node('ol', 'dp-sections');
  for (const s of doc.sections) {
    const li = node('li');
    const pick = select(Object.entries(stages), s.stage, t('Stage of {title}', { title: s.title }));
    pick.addEventListener('change', async () => {
      try {
        await api(`/doc-projects/sections/${s.id}`, { method: 'PATCH', body: { stage: pick.value } });
        say(t('Moved. Its card on the board moved too.'));
      } catch (err) {
        say(err.message, true);
      }
    });
    li.append(raw(node('span', 'dp-sec-title', s.title)), node('span', 'muted small', ` ${s.words === 1 ? t('1 word') : t('{n} words', { n: s.words.toLocaleString() })}${s.proposals ? ` · ${s.proposals === 1 ? t('1 suggestion') : t('{n} suggestions', { n: s.proposals })}` : ''}`), pick);
    li.append(button(t('Draft it'), 'ghost small', async () => {
      say(t('Writing a draft…'));
      try {
        await api(`/doc-projects/sections/${s.id}/draft`, { method: 'POST', body: {} });
        say(t('The draft is waiting as suggested changes. Open it in Writing to accept or reject them.'));
      } catch (err) {
        say(err.message, true);
      }
    }));
    list.append(li);
  }
  box.append(list);
  const acts = node('div', 'cr-acts');
  acts.append(button(t('Write'), 'small', () => openWriting(doc.writingId)), tipButton(t('Each section is a card on this project’s board. Moving the card moves the stage, and changing the stage here moves the card.')));
  box.append(acts);
  const tools = node('div', 'dp-tools');
  box.append(tools);
  await renderDocTools(tools, doc.writingId, { doc });
}

async function startCard(box, project, r, say) {
  box.append(node('p', 'muted small', t('Write this project as a document: an outline, sections on the board, sources, versions and exports.')));
  const title = node('input');
  title.maxLength = 120;
  title.value = project.name ?? '';
  const outline = select(r.starters.map((s) => [s.id, s.learned ? t('{name} (learned)', { name: s.name }) : s.name]), r.starters.find((s) => !s.learned)?.id, t('Start from'));
  const preview = node('p', 'muted small');
  const show = () => {
    const s = r.starters.find((x) => x.id === outline.value);
    preview.textContent = s ? s.sections.join(' · ') : '';
  };
  outline.addEventListener('change', show);
  show();
  box.append(
    field(t('Title'), title),
    field(t('Start from'), outline, t('The sections the document starts with. A learned format comes from your own past documents, with their boilerplate and tone.')),
    preview,
    button(t('Start the document'), 'small', async () => {
      try {
        await api(`/doc-projects/project/${project.id}`, { method: 'POST', body: { title: title.value, outline: outline.value } });
        await renderDocPanel(box, project);
      } catch (err) {
        say(err.message, true);
      }
    }),
  );
  const learn = node('details', 'dp-learn');
  learn.append(node('summary', 'small', t('Learn a format from past documents')));
  box.append(learn);
  learn.addEventListener('toggle', () => {
    if (learn.open && learn.children.length === 1) void learnForm(learn, async () => {
      const again = await api(`/doc-projects/project/${project.id}`);
      box.replaceChildren(node('h3', '', t('Document')));
      await startCard(box, project, again, status(box));
    });
  }, { once: false });
}

/** Pick past documents from the Library; the format is learned from them. */
async function learnForm(box, done) {
  const say = status(box);
  let docs = [];
  try {
    docs = (await api('/library')).docs ?? [];
  } catch (err) {
    return say(err.message, true);
  }
  const usable = docs.filter((d) => /\.(docx|dotx|md|markdown|txt|pdf|html?)$/i.test(d.name)).slice(0, 200);
  if (!usable.length) return say(t('Add a few of your past documents to the Library first.'));
  const pick = node('select');
  pick.multiple = true;
  pick.size = Math.min(8, usable.length);
  pick.setAttribute('aria-label', t('Past documents'));
  for (const d of usable) {
    const o = raw(node('option', '', d.name));
    o.value = String(d.id);
    pick.append(o);
  }
  const name = node('input');
  name.maxLength = 80;
  name.placeholder = t('e.g. Quarterly report');
  box.append(
    field(t('Past documents'), pick, t('Pick one to eight of your own documents of the same kind. Their shared headings become the outline; paragraphs that repeat word for word become boilerplate.')),
    field(t('Name'), name),
    button(t('Learn the format'), 'small', async () => {
      const ids = [...pick.selectedOptions].map((o) => Number(o.value));
      try {
        const r = await api('/doc-formats', { method: 'POST', body: { libraryIds: ids, name: name.value } });
        say(t('Learned: {sections}', { sections: r.format.sections.map((s) => s.title).join(' · ') }));
        await done?.();
      } catch (err) {
        say(err.message, true);
      }
    }),
  );
}

// ------------------------------------------------------------------ the tools of one document

/** The tools for one document: style, sources, review, versions, export. */
export async function renderDocTools(box, writingId, o = {}) {
  let doc = o.doc;
  try {
    doc ??= (await api(`/doc-projects/${writingId}`)).doc;
  } catch (err) {
    box.replaceChildren(node('p', 'muted small', err.message));
    return;
  }
  box.replaceChildren();
  const part = (title, fill, open = false) => {
    const d = node('details', 'dp-part');
    d.open = open;
    d.append(node('summary', '', title));
    const body = node('div', 'dp-body');
    d.append(body);
    let done = false;
    const load = () => {
      if (!done && d.open) {
        done = true;
        void fill(body);
      }
    };
    d.addEventListener('toggle', load);
    load();
    box.append(d);
  };
  part(t('Readers and style'), (b) => styleForm(b, doc));
  part(t('Sources and claims'), (b) => sourcesForm(b, doc));
  part(t('Read it as…'), (b) => reviewForm(b, doc));
  part(t('Versions and changes'), (b) => versionsForm(b, doc));
  part(t('Check and export'), (b) => exportForm(b, doc));
}

async function styleForm(box, doc) {
  const say = status(box);
  const st = doc.style;
  let templates = [];
  try {
    templates = (await api('/doc-projects/starters')).templates ?? [];
  } catch {
    templates = [];
  }
  const audience = node('input');
  audience.maxLength = 300;
  audience.value = st.audience;
  audience.placeholder = t('e.g. The board of a small charity');
  const withCurrent = (list, v) => (v && !list.some(([x]) => x === v) ? [...list, [v, v]] : list);
  const tone = select(withCurrent(TONES(), st.tone), st.tone, t('Tone'));
  const level = select(withCurrent(LEVELS(), st.readingLevel), st.readingLevel, t('Reading level'));
  const tpl = select([['', t('None')], ...templates.map((x) => [x.ref, x.kind === 'format' ? t('{name} (learned)', { name: x.name }) : x.name]), ...(st.template && !templates.some((x) => x.ref === st.template) ? [[st.template, st.templateName || st.template]] : [])], st.template, t('Template'));
  const cite = select([['footnotes', t('Numbered notes and a source list')], ['inline', t('Source titles in the text')]], doc.cite, t('Citations'));
  const save = async (patch) => {
    try {
      await api(`/projects/${doc.projectId}/brief`, { method: 'PUT', body: patch });
      say(t('Saved in the project brief.'));
    } catch (err) {
      say(err.message, true);
    }
  };
  audience.addEventListener('change', () => void save({ audience: audience.value }));
  tone.addEventListener('change', () => void save({ style: { tone: tone.value } }));
  level.addEventListener('change', () => void save({ style: { readingLevel: level.value } }));
  tpl.addEventListener('change', () => void save({ style: { template: tpl.value } }));
  cite.addEventListener('change', async () => {
    try {
      await api(`/doc-projects/${doc.writingId}`, { method: 'PATCH', body: { cite: cite.value } });
      say(t('Saved.'));
    } catch (err) {
      say(err.message, true);
    }
  });
  box.prepend(
    field(t('Who reads it'), audience, t('The people this document is for. Drafts and review notes are written for them.')),
    field(t('Tone'), tone, t('How it should sound. Her drafts follow it.')),
    field(t('Reading level'), level, t('How easy it should be to read. Her drafts follow it.')),
    field(t('Template'), tpl, t('A Word file or template from your Library (.docx or .dotx) dresses the Word export with its fonts, colours and page. A learned format gives the outline and tone.')),
    field(t('Citations'), cite, t('How sources show in the export: numbered notes with a source list at the end, or the source’s title in brackets.')),
  );
}

async function sourcesForm(box, doc) {
  const say = status(box);
  const list = node('ol', 'dp-sources');
  const draw = (sources) => {
    list.replaceChildren();
    for (const s of sources) {
      const li = node('li');
      li.value = s.n;
      li.append(raw(node('span', '', s.title)), node('span', 'muted small', ` [${s.n}] · ${s.kind === 'link' ? t('Web link') : s.kind === 'library' ? t('Library') : t('Pasted text')}`), button(t('Remove'), 'ghost small', async () => {
        await api(`/doc-projects/sources/${s.id}`, { method: 'DELETE' }).catch((err) => say(err.message, true));
        sources.splice(sources.indexOf(s), 1);
        draw(sources);
      }));
      list.append(li);
    }
    if (!sources.length) list.append(node('li', 'muted small', t('No sources yet.')));
  };
  const sources = [...doc.sources];
  draw(sources);
  const add = async (body) => {
    try {
      const r = await api(`/doc-projects/${doc.writingId}/sources`, { method: 'POST', body });
      sources.push(r.source);
      draw(sources);
      say(t('Added as [{n}]. Cite it like that after a sentence.', { n: r.source.n }));
      return true;
    } catch (err) {
      say(err.message, true);
      return false;
    }
  };
  const url = node('input');
  url.type = 'url';
  url.placeholder = 'https://';
  url.setAttribute('aria-label', t('Web link'));
  const urlRow = node('div', 'add-row');
  urlRow.append(url, button(t('Add link'), 'small', async () => {
    if (await add({ url: url.value })) url.value = '';
  }));
  const lib = node('select');
  lib.setAttribute('aria-label', t('Library document'));
  lib.append(node('option', '', t('Pick a Library document…')));
  void api('/library').then((r) => {
    for (const d of (r.docs ?? []).slice(0, 300)) {
      const o = raw(node('option', '', d.name));
      o.value = String(d.id);
      lib.append(o);
    }
  }).catch(() => {});
  lib.addEventListener('change', async () => {
    if (!lib.value || !/^\d+$/.test(lib.value)) return;
    await add({ libraryId: Number(lib.value) });
    lib.selectedIndex = 0;
  });
  const pasteTitle = node('input');
  pasteTitle.placeholder = t('Title of the source');
  pasteTitle.setAttribute('aria-label', t('Title of the source'));
  const paste = node('textarea');
  paste.rows = 3;
  paste.placeholder = t('Or paste the source’s text');
  paste.setAttribute('aria-label', t('Text of the source'));
  const claims = node('div', 'dp-claims');
  box.prepend(
    list,
    field(t('Web link'), urlRow, t('The page is read once, now, and kept with the document. Only public pages.')),
    field(t('Library'), lib),
    pasteTitle,
    paste,
    button(t('Add text'), 'ghost small', async () => {
      if (await add({ text: paste.value, title: pasteTitle.value })) paste.value = pasteTitle.value = '';
    }),
    node('h4', '', t('Claim check')),
    button(t('Check the claims'), 'small', async () => {
      try {
        const r = await api(`/doc-projects/${doc.writingId}/claims`);
        claims.replaceChildren();
        if (!r.sources) return claims.append(node('p', 'muted small', t('Add sources first, then cite them as [1], [2]… after a sentence.')));
        claims.append(node('p', 'small', r.backed === 1 ? t('1 sentence backed by a source, {unbacked} not backed.', { unbacked: r.unbacked }) : t('{backed} sentences backed by a source, {unbacked} not backed.', { backed: r.backed, unbacked: r.unbacked })));
        for (const s of r.sections) {
          if (!s.unbacked.length && !s.missing.length) continue;
          const sec = node('div', 'dp-claim');
          sec.append(raw(node('strong', 'small', s.title)));
          if (s.missing.length) sec.append(node('p', 'small error', t('Cites sources that aren’t attached: {list}', { list: s.missing.map((n) => `[${n}]`).join(' ') })));
          const ul = node('ul', 'small');
          for (const u of s.unbacked) ul.append(raw(node('li', '', u)));
          sec.append(ul);
          claims.append(sec);
        }
      } catch (err) {
        say(err.message, true);
      }
    }),
    tipButton(t('Lists sentences that cite no source, or cite one that says nothing about them. Questions are fine without a source.')),
    claims,
  );
}

async function reviewForm(box, doc) {
  const say = status(box);
  const persona = select(Object.entries(PERSONA_WORDS()), 'boss', t('Reader'));
  const custom = node('input');
  custom.maxLength = 300;
  custom.placeholder = t('e.g. a procurement officer at a city council');
  custom.setAttribute('aria-label', t('Who the reader is'));
  custom.hidden = true;
  persona.addEventListener('change', () => (custom.hidden = persona.value !== 'custom'));
  box.prepend(
    field(t('Reader'), persona, t('She reads the document as this person and leaves specific notes in the margin, each tied to the words it is about.')),
    custom,
    button(t('Read it'), 'small', async () => {
      say(t('Reading…'));
      try {
        const r = await api(`/doc-projects/${doc.writingId}/read-as`, { method: 'POST', body: { persona: persona.value, custom: custom.value } });
        say(r.added === 1 ? t('1 note in the margin. Open the sections in Writing to see it.') : t('{n} notes in the margin. Open the sections in Writing to see them.', { n: r.added }));
      } catch (err) {
        say(err.message, true);
      }
    }),
  );
}

/** A word-level compare: kept words plain, added ones marked, removed ones struck through. */
function diffView(ops) {
  const p = node('div', 'dp-diff');
  for (const op of ops) p.append(op.t === '=' ? document.createTextNode(op.s) : raw(node(op.t === '+' ? 'ins' : 'del', '', op.s)));
  return p;
}

async function versionsForm(box, doc) {
  const say = status(box);
  const list = node('ul', 'dp-versions');
  const out = node('div');
  const draw = (versions) => {
    list.replaceChildren();
    if (!versions.length) list.append(node('li', 'muted small', t('No versions yet. Keep one before big changes.')));
    for (const v of versions) {
      const li = node('li');
      li.append(raw(node('span', '', v.label)), node('span', 'muted small', ` ${new Date(v.createdAt).toLocaleString()} · ${v.words === 1 ? t('1 word') : t('{n} words', { n: v.words.toLocaleString() })}`));
      li.append(button(t('Compare with now'), 'ghost small', async () => {
        try {
          const r = await api(`/doc-projects/${doc.writingId}/compare?from=${v.id}`);
          out.replaceChildren(node('p', 'small', r.added === 1 ? t('1 word added, {removed} taken out.', { removed: r.removed }) : t('{added} words added, {removed} taken out.', { added: r.added, removed: r.removed })), diffView(r.ops));
        } catch (err) {
          say(err.message, true);
        }
      }));
      li.append(button(t('Word file with changes'), 'ghost small', async () => {
        try {
          const r = await api(`/doc-projects/${doc.writingId}/redline`, { method: 'POST', body: { from: v.id } });
          download(`/api/library/made/${r.madeId}/file`, r.name);
          say(t('{name} is in the Library too. Word shows each change to accept or reject.', { name: r.name }));
        } catch (err) {
          say(err.message, true);
        }
      }));
      list.append(li);
    }
  };
  draw(doc.versions);
  const label = node('input');
  label.maxLength = 120;
  label.placeholder = t('e.g. Sent to Alex');
  label.setAttribute('aria-label', t('Name of the version'));
  const row = node('div', 'add-row');
  row.append(label, button(t('Keep this version'), 'small', async () => {
    try {
      await api(`/doc-projects/${doc.writingId}/versions`, { method: 'POST', body: { label: label.value } });
      label.value = '';
      draw((await api(`/doc-projects/${doc.writingId}/versions`)).versions);
    } catch (err) {
      say(err.message, true);
    }
  }), tipButton(t('A copy of the whole document as it is now. Compare any version with now, or get a Word file that shows the changes as tracked changes.')));
  box.prepend(row, list, out);
}

async function exportForm(box, doc) {
  const say = status(box);
  const issues = node('ul', 'dp-issues');
  const frame = node('iframe', 'dp-preview');
  frame.title = t('Preview');
  frame.setAttribute('sandbox', '');
  frame.hidden = true;
  const showIssues = (list) => {
    issues.replaceChildren();
    const words = ISSUE_WORDS();
    if (!list.length) issues.append(node('li', 'small', t('Nothing to fix.')));
    for (const i of list) {
      const li = node('li', `small${i.serious ? ' error' : ''}`);
      li.append(`${words[i.kind] ?? i.kind}: `, raw(node('span', '', i.where)));
      issues.append(li);
    }
  };
  const run = async (format, extra = {}) => {
    try {
      const r = await api(`/doc-projects/${doc.writingId}/export`, { method: 'POST', body: { format, ...extra } });
      if (r.url) {
        say(r.google === 'gslides' ? t('Made in Google Slides.') : r.google === 'gsheet' ? t('Made in Google Sheets.') : t('Made in Google Docs.'));
        window.open(r.url, '_blank', 'noopener');
        return;
      }
      download(`/api/library/made/${r.madeId}/file`, r.name);
      say(r.template ? t('{name} made with the template {template}. It is in the Library.', { name: r.name, template: r.template }) : t('{name} is in the Library too.', { name: r.name }));
    } catch (err) {
      const d = err.data ?? {};
      if (Array.isArray(d.issues)) {
        showIssues(d.issues);
        say(err.message, true);
        if (confirm(t('Some things need fixing. Export anyway?'))) await run(format, { ...extra, force: true });
        return;
      }
      if (d.needsOk) {
        const ask = format === 'gslides' ? t('This makes new Google Slides in your Google Drive. Go ahead?') : format === 'gsheet' ? t('This makes a new Google Sheet in your Google Drive. Go ahead?') : t('This makes a new Google Doc in your Google account. Go ahead?');
        if (confirm(ask)) await run(format, { ...extra, confirm: true });
        return;
      }
      say(err.message, true);
      if (d.connect) void drawGoogle();
    }
  };
  const acts = node('div', 'cr-acts');
  acts.append(
    button(t('Check'), 'ghost small', async () => {
      try {
        showIssues((await api(`/doc-projects/${doc.writingId}/check`)).issues);
      } catch (err) {
        say(err.message, true);
      }
    }),
    button(t('Preview'), 'ghost small', () => {
      frame.hidden = false;
      frame.src = `/api/doc-projects/${doc.writingId}/preview?at=${Date.now()}`;
    }),
  );
  const formats = node('div', 'cr-acts');
  for (const [f, label] of [['docx', t('Word')], ['pdf', t('PDF')], ['html', t('Web page')], ['md', t('Markdown')], ['pptx', t('Slides')]]) formats.append(button(label, 'small', () => run(f)));
  formats.append(button(t('Spreadsheet'), 'small', async () => {
    try {
      const r = await api(`/doc-projects/${doc.writingId}/sheet`, { method: 'POST', body: {} });
      download(`/api/library/made/${r.madeId}/file`, r.name);
      say(t('{name} is in the Library too.', { name: r.name }));
    } catch (err) {
      say(err.message, true);
    }
  }), tipButton(t('Checks run first: headings, empty sections, missing pictures and citations. Word uses your template. Slides take each section’s main points; the spreadsheet adds totals as formulas. Google Docs asks first.')));
  // T209 B: Google Docs, Slides and Sheets in the owner's Drive (the Word, PowerPoint or Excel export, converted).
  const google = node('div', 'cr-acts dp-google');
  const toSettings = () => document.dispatchEvent(new CustomEvent('sara:open-settings', { detail: 'ab-google' }));
  async function drawGoogle() {
    let g = { connected: false, docs: false, drive: false };
    try {
      g = await api('/doc-projects/google');
    } catch {
      /* shown as not connected */
    }
    google.replaceChildren();
    if (!g.connected || !g.docs) {
      google.append(node('span', 'small muted', g.connected ? t('To make Google Docs, Slides or Sheets, allow Docs and Sheets for Google first.') : t('Google is not connected, so Google Docs, Slides and Sheets are off.')), button(t('Open Connections'), 'ghost small', toSettings));
      return;
    }
    google.append(button(t('Google Doc'), 'small', () => run('gdoc')));
    if (g.drive) google.append(button(t('Google Slides'), 'small', () => run('gslides')), button(t('Google Sheet'), 'small', () => run('gsheet')));
    else google.append(node('span', 'small muted', t('For Google Slides and Sheets, sign in to Google again so she may save files to your Drive.')), button(t('Open Connections'), 'ghost small', toSettings));
    google.append(tipButton(t('Makes the Word, slides or spreadsheet export here, then puts it in your Google Drive as a Google Doc, Slides or Sheet. It asks you first each time.')));
  }
  void drawGoogle();
  box.prepend(acts, issues, frame, node('h4', '', t('Export')), formats, google);
}

// ------------------------------------------------------------------ suggestions on a section

/** Her suggested changes to a section, each with Accept / Reject; `beforeAnswer` saves the open text first, `onChange` reloads the section. */
export async function renderSuggestions(box, chapterId, onChange, beforeAnswer) {
  box.replaceChildren();
  let r;
  try {
    r = await api(`/doc-projects/sections/${chapterId}/proposals`);
  } catch {
    return;
  }
  const bar = node('div', 'cr-acts');
  bar.append(button(t('Ask for a draft'), 'ghost small', async () => {
    try {
      await beforeAnswer?.();
      await api(`/doc-projects/sections/${chapterId}/draft`, { method: 'POST', body: {} });
      await renderSuggestions(box, chapterId, onChange, beforeAnswer);
    } catch (err) {
      bar.append(node('span', 'small error', err.message));
    }
  }), tipButton(t('She drafts this section from its outline, the brief’s style and the sources. It arrives as suggested changes; nothing is replaced until you accept.')));
  box.append(bar);
  for (const p of r.proposals) {
    const card = node('section', 'dp-sug');
    card.append(node('p', 'small', p.by === 'her' ? t('Suggested by her') : t('Suggested by you')));
    if (p.note) card.append(raw(node('p', 'muted small', p.note)));
    if (p.stale) {
      card.append(node('p', 'small error', t('The section changed after this was suggested.')), button(t('Drop it'), 'ghost small', async () => {
        await api(`/doc-projects/proposals/${p.id}`, { method: 'DELETE' });
        await renderSuggestions(box, chapterId, onChange, beforeAnswer);
      }));
      box.append(card);
      continue;
    }
    const picks = {};
    const list = node('ol', 'dp-hunks');
    for (const h of p.hunks) {
      const li = node('li');
      const view = node('span', 'dp-diff');
      if (h.before) view.append(raw(node('span', 'muted', `…${h.before.slice(-30)}`)));
      if (h.del) view.append(raw(node('del', '', h.del)));
      if (h.ins) view.append(raw(node('ins', '', h.ins)));
      const yes = node('input');
      yes.type = 'checkbox';
      yes.checked = true;
      picks[h.i] = 'accept';
      yes.addEventListener('change', () => (picks[h.i] = yes.checked ? 'accept' : 'reject'));
      const lab = node('label', 'small');
      lab.append(yes, ` ${t('Take this change')}`);
      li.append(view, lab);
      list.append(li);
    }
    const answer = async (rest) => {
      try {
        await beforeAnswer?.();
        await api(`/doc-projects/proposals/${p.id}/resolve`, { method: 'POST', body: rest ? { rest } : { decisions: picks } });
        await onChange?.();
      } catch (err) {
        card.append(node('p', 'small error', err.message));
      }
    };
    const acts = node('div', 'cr-acts');
    acts.append(button(t('Apply the ticked changes'), 'small', () => answer()), button(t('Accept all'), 'ghost small', () => answer('accept')), button(t('Reject all'), 'ghost small', () => answer('reject')));
    card.append(list, acts);
    box.append(card);
  }
}
