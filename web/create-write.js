// T207 item 24 (docs/CREATING.md "Writing projects"): Create → Writing. A project's chapters on the left,
// the chapter you write in the middle (its outline above it), her notes in the margin on the right (each
// tied to the words it is about: Show selects them), the word goal and words today at the top, and
// export to Word, PDF or Markdown. Saves on its own a moment after you stop typing (and on Ctrl+S).
import { t } from './naming.js';
import { emptyState } from './tidy.js';

const $ = (s) => document.querySelector(s);
let ctx = null;
let project = null;
let chapter = null;
let dirty = false;
let saving = null;
let timer = 0;
/** The open chapter's fields (what flush() saves). */
let pending = null;
/** T208: the Planner project whose document this is (document tools and suggestions show), else null. */
let docOf = null;

/** T208: the project home's Write button opens this writing project next. */
export function setWritingProject(id) {
  project = id;
  chapter = null;
}

export function initWriting(c) {
  ctx = c;
  $('#cr-w-new')?.addEventListener('click', () => void newProject());
}

const api = (path, opts) => ctx.api(path, opts);
const words = (s) => (String(s).match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;

export async function openWriting() {
  if (project) return showProject(project);
  return listProjects();
}

async function newProject() {
  const title = $('#cr-w-title').value.trim();
  if (!title) return ctx.say(t('Give the project a name.'), true);
  try {
    const r = await api('/writing-projects', { method: 'POST', body: { title, goalWords: Number($('#cr-w-goal').value) || 0, dailyWords: Number($('#cr-w-daily').value) || 0 } });
    $('#cr-w-title').value = '';
    await showProject(r.project.id);
  } catch (err) {
    ctx.say(err.message, true);
  }
}

async function listProjects() {
  await flush();
  project = null;
  chapter = null;
  $('#cr-w-new-row').hidden = false;
  const box = $('#cr-w-body');
  let r;
  try {
    r = await api('/writing-projects');
  } catch (err) {
    return ctx.say(err.message, true);
  }
  box.replaceChildren();
  if (!r.projects.length) return box.append(emptyState({ icon: 'file-edit', text: t('No writing projects yet. Start one above: a book, a thesis, a long story.') }));
  const list = ctx.el('div', 'cr-cards');
  for (const p of r.projects) {
    const card = ctx.el('button', 'cr-card');
    card.type = 'button';
    card.append(ctx.el('strong', '', p.title), ctx.el('span', 'muted small', p.goalWords ? t('{words} of {goal} words', { words: p.words.toLocaleString(), goal: p.goalWords.toLocaleString() }) : p.words === 1 ? t('1 word') : t('{words} words', { words: p.words.toLocaleString() })));
    if (p.goalWords) {
      const bar = ctx.el('progress');
      bar.max = p.goalWords;
      bar.value = Math.min(p.words, p.goalWords);
      bar.setAttribute('aria-label', t('Progress'));
      card.append(bar);
    }
    card.addEventListener('click', () => void showProject(p.id));
    list.append(card);
  }
  box.append(list);
}

function progressLine(pr) {
  const bits = [pr.goalWords ? t('{words} of {goal} words ({pct}%)', { words: pr.words.toLocaleString(), goal: pr.goalWords.toLocaleString(), pct: pr.pct }) : pr.words === 1 ? t('1 word') : t('{words} words', { words: pr.words.toLocaleString() })];
  bits.push(pr.dailyWords ? t('today {n} of {goal}', { n: pr.today.toLocaleString(), goal: pr.dailyWords.toLocaleString() }) : t('today {n}', { n: pr.today.toLocaleString() }));
  if (pr.perDayToDue) bits.push(t('{n} a day to finish on time', { n: pr.perDayToDue.toLocaleString() }));
  return bits.join(' · ');
}

async function showProject(id, chapterId) {
  await flush();
  project = id;
  $('#cr-w-new-row').hidden = true;
  let r;
  try {
    r = await api(`/writing-projects/${id}`);
  } catch (err) {
    project = null;
    ctx.say(err.message, true);
    return listProjects();
  }
  const box = $('#cr-w-body');
  box.replaceChildren();
  const p = r.project;
  docOf = r.docOf ?? null;
  const head = ctx.el('div', 'cr-head');
  head.append(ctx.button(`← ${t('All projects')}`, 'ghost small', () => listProjects()), ctx.el('h3', '', p.title));
  const prog = ctx.el('p', 'small cr-w-progress', progressLine(r.progress));
  prog.id = 'cr-w-progress';
  const bar = ctx.el('progress');
  bar.id = 'cr-w-bar';
  bar.max = Math.max(1, r.progress.goalWords);
  bar.value = Math.min(r.progress.words, bar.max);
  bar.hidden = !r.progress.goalWords;
  bar.setAttribute('aria-label', t('Progress'));
  // Goals (folded) and export.
  const goals = ctx.el('details', 'cr-w-goals');
  goals.append(ctx.el('summary', 'small', t('Goals and export')));
  const row = ctx.el('div', 'add-row');
  const num = (label, value, max) => {
    const i = ctx.el('input');
    i.type = 'number';
    i.min = '0';
    i.max = String(max);
    i.value = String(value || '');
    i.setAttribute('aria-label', label);
    i.placeholder = label;
    return i;
  };
  const goal = num(t('Word goal'), p.goalWords, 2000000);
  const daily = num(t('Words a day'), p.dailyWords, 50000);
  const due = ctx.el('input');
  due.type = 'date';
  due.value = p.due ?? '';
  due.setAttribute('aria-label', t('Finish by'));
  row.append(goal, daily, due, ctx.button(t('Save'), 'small', async () => {
    await api(`/writing-projects/${id}`, { method: 'PATCH', body: { goalWords: Number(goal.value) || 0, dailyWords: Number(daily.value) || 0, due: due.value || null } });
    await showProject(id, chapter);
  }));
  const ex = ctx.el('div', 'cr-acts');
  for (const [format, label] of [['docx', t('Word')], ['pdf', t('PDF')], ['md', t('Markdown')]]) {
    ex.append(ctx.button(t('Export as {format}', { format: label }), 'ghost small', async () => {
      await flush();
      const out = await api(`/writing-projects/${id}/export`, { method: 'POST', body: { format } });
      if (out.markdown !== undefined) {
        const a = ctx.el('a');
        a.href = URL.createObjectURL(new Blob([out.markdown], { type: 'text/markdown' }));
        a.download = out.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        return;
      }
      const a = ctx.el('a');
      a.href = `/api/library/made/${out.madeId}/file`;
      a.download = out.name;
      a.click();
      ctx.say(t('{name} is in the Library too.', { name: out.name }));
    }));
  }
  ex.append(ctx.button(t('Delete project'), 'ghost small danger', async () => {
    if (!confirm(t('Delete this writing project and all its chapters?'))) return;
    await api(`/writing-projects/${id}`, { method: 'DELETE' });
    await listProjects();
  }));
  goals.append(row, ex);
  // Chapters | the chapter | margin notes.
  const cols = ctx.el('div', 'cr-w-cols');
  const nav = ctx.el('nav', 'cr-w-chapters');
  nav.setAttribute('aria-label', t('Chapters'));
  const ol = ctx.el('ol');
  for (const c of r.chapters) {
    const li = ctx.el('li', c.id === chapterId ? 'on' : '');
    const go = ctx.button(c.title, 'linkish small', () => showProject(id, c.id));
    if (c.id === chapterId) go.setAttribute('aria-current', 'true');
    li.append(go, ctx.el('span', 'muted small', ` ${c.words === 1 ? t('1 word') : t('{n} words', { n: c.words.toLocaleString() })}${c.notes ? ` · ${c.notes === 1 ? t('1 note') : t('{n} notes', { n: c.notes })}` : ''}`));
    const up = ctx.button('↑', 'ghost small', async () => {
      await api(`/writing-projects/chapters/${c.id}/move`, { method: 'POST', body: { dir: 'up' } });
      await showProject(id, chapterId);
    }, t('Move {title} up', { title: c.title }));
    const down = ctx.button('↓', 'ghost small', async () => {
      await api(`/writing-projects/chapters/${c.id}/move`, { method: 'POST', body: { dir: 'down' } });
      await showProject(id, chapterId);
    }, t('Move {title} down', { title: c.title }));
    li.append(up, down);
    ol.append(li);
  }
  nav.append(ol, ctx.button(`+ ${t('Add a chapter')}`, 'ghost small', async () => {
    const r2 = await api(`/writing-projects/${id}/chapters`, { method: 'POST', body: {} });
    await showProject(id, r2.chapter.id);
  }));
  const main = ctx.el('div', 'cr-w-main');
  const side = ctx.el('aside', 'cr-w-margin');
  side.setAttribute('aria-label', t('Notes in the margin'));
  cols.append(nav, main, side);
  box.append(head, prog, bar, goals, cols);
  // T208 (docs/DOC_PROJECTS.md): a project's document has its tools under the desk.
  if (docOf) {
    const tools = ctx.el('details', 'cr-w-doc');
    tools.append(ctx.el('summary', 'small', t('Document tools')));
    const inner = ctx.el('div');
    tools.append(inner);
    tools.addEventListener('toggle', () => {
      if (tools.open && !inner.childElementCount) void import('./doc-project.js').then((m) => m.renderDocTools(inner, id)).catch((err) => ctx.say(err.message, true));
    });
    box.append(tools);
  }
  const pick = chapterId ?? r.chapters[0]?.id;
  if (pick) await showChapter(pick, main, side);
}

async function showChapter(id, main, side) {
  chapter = id;
  const r = await api(`/writing-projects/chapters/${id}`);
  const c = r.chapter;
  main.replaceChildren();
  const title = ctx.el('input', 'cr-w-ctitle');
  title.value = c.title;
  title.maxLength = 120;
  title.setAttribute('aria-label', t('Chapter title'));
  const outline = ctx.el('textarea', 'cr-w-outline');
  outline.rows = 3;
  outline.value = c.outline;
  outline.placeholder = t('Outline: what happens in this chapter');
  outline.setAttribute('aria-label', t('Outline'));
  const text = ctx.el('textarea', 'cr-w-text');
  text.id = 'cr-w-text';
  text.value = c.text;
  text.placeholder = t('Write here…');
  text.setAttribute('aria-label', t('Chapter text'));
  text.spellcheck = true;
  const count = ctx.el('p', 'muted small');
  const show = () => {
    const n = words(text.value);
    count.textContent = `${n === 1 ? t('1 word') : t('{n} words', { n: n.toLocaleString() })}${dirty ? ` · ${t('not saved yet')}` : ''}`;
  };
  show();
  const changed = () => {
    dirty = true;
    show();
    clearTimeout(timer);
    timer = setTimeout(() => void flush().then(show), 1500);
  };
  for (const f of [title, outline, text]) f.addEventListener('input', changed);
  text.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void flush().then(show);
    }
  });
  const del = ctx.button(t('Delete chapter'), 'ghost small danger', async () => {
    if (!confirm(t('Delete this chapter and its notes?'))) return;
    dirty = false;
    await api(`/writing-projects/chapters/${id}`, { method: 'DELETE' });
    chapter = null;
    await showProject(project);
  });
  main.append(title, outline, text, count, del);
  // T208: her suggested changes to a document's section, to accept or reject one by one.
  if (docOf) {
    const sug = ctx.el('div', 'cr-w-sug');
    outline.after(sug);
    void import('./doc-project.js').then((m) => m.renderSuggestions(sug, id, () => showProject(project, id), flush)).catch(() => {});
  }
  pending = { id, title, outline, text };
  // Margin notes: hers and yours, tied to the words they are about.
  side.replaceChildren(ctx.el('h4', '', t('Notes in the margin')));
  const open = r.notes.filter((n) => !n.done);
  const done = r.notes.filter((n) => n.done);
  if (!r.notes.length) side.append(ctx.el('p', 'muted small', t('No notes yet. Ask her in chat: “read chapter 2 and leave notes in the margin”.')));
  for (const n of [...open, ...done]) {
    const card = ctx.el('div', `cr-note${n.done ? ' done' : ''}${n.by === 'sara' ? ' by-her' : ''}`);
    if (n.quote) {
      const q = ctx.button(`“${n.quote.slice(0, 80)}”`, 'linkish small cr-quote', () => {
        const at = text.value.indexOf(n.quote);
        if (at < 0) return ctx.say(t('Those words aren’t in the chapter any more.'));
        text.focus();
        text.setSelectionRange(at, at + n.quote.length);
      }, t('Show these words in the chapter'));
      card.append(q);
    }
    card.append(ctx.el('p', 'small', n.text), ctx.el('span', 'muted small', n.persona ? personaLabel(n.persona) : n.by === 'sara' ? t('From her') : t('Yours')));
    const box = ctx.el('input');
    box.type = 'checkbox';
    box.checked = n.done;
    box.setAttribute('aria-label', t('Done'));
    box.addEventListener('change', async () => {
      await api(`/writing-projects/notes/${n.id}`, { method: 'PATCH', body: { done: box.checked } }).catch((err) => ctx.say(err.message, true));
      card.classList.toggle('done', box.checked);
    });
    const lab = ctx.el('label', 'small');
    lab.append(box, ` ${t('Done')}`);
    card.append(lab, ctx.button(t('Remove'), 'ghost small', async () => {
      await api(`/writing-projects/notes/${n.id}`, { method: 'DELETE' });
      await showChapter(id, main, side);
    }));
    side.append(card);
  }
  const add = ctx.el('div', 'cr-note-add');
  const note = ctx.el('textarea');
  note.rows = 2;
  note.placeholder = t('A note (select words in the chapter first to tie it to them)');
  note.setAttribute('aria-label', t('A note in the margin'));
  add.append(note, ctx.button(t('Add note'), 'small', async () => {
    if (!note.value.trim()) return;
    await flush();
    const quote = text.value.slice(text.selectionStart, text.selectionEnd).trim().slice(0, 300);
    await api(`/writing-projects/chapters/${id}/notes`, { method: 'POST', body: { text: note.value, quote } });
    await showChapter(id, main, side);
  }));
  side.append(add);
}

/** T208: a review reader's note says who read it (web/doc-project.js has the same words). */
function personaLabel(p) {
  const words = { boss: t('Your boss'), client: t('The client'), legal: t('Legal'), 'first-time': t('A first-time reader') };
  return t('Read as: {who}', { who: p.startsWith('custom:') ? p.slice(7) : (words[p] ?? p) });
}

/** Saves the open chapter if it changed (one save at a time). */
async function flush() {
  clearTimeout(timer);
  if (saving) await saving;
  if (!dirty || !pending) return;
  const p = pending;
  dirty = false;
  saving = api(`/writing-projects/chapters/${p.id}`, { method: 'PATCH', body: { title: p.title.value, outline: p.outline.value, text: p.text.value } })
    .then((r) => {
      const line = document.getElementById('cr-w-progress');
      if (line) line.textContent = progressLine(r.progress);
      const bar = document.getElementById('cr-w-bar');
      if (bar && r.progress.goalWords) bar.value = Math.min(r.progress.words, bar.max);
    })
    .catch((err) => {
      dirty = true;
      ctx.say(err.message, true);
    })
    .finally(() => {
      saving = null;
    });
  await saving;
}

/** Saves before the window closes. */
export function writingClosing() {
  void flush();
}
