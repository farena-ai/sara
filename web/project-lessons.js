// T212 P5 (docs/PROJECT_LESSONS.md): lessons and mistakes per project, on the code project card. He
// adds, edits, pins and removes lines; she adds them with her tool project_lesson, and the same
// mistake again counts "came up" instead of a new line. Routes: /api/code-projects/lessons.

/** A self-contained list editor; api follows app.js's authenticated JSON API convention. */
export function renderProjectLessons({ workspace, path, lessons = [], api, t }) {
  const node = (tag, text = '', cls = '') => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const button = (text, cls, fn) => {
    const b = node('button', text, cls);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  };
  let list = [...lessons];
  const root = node('details', '', 'pj-lessons team-detail');
  const summary = node('summary');
  root.append(summary);
  root.append(node('p', t('What she learned here and the mistakes not to repeat. She reads this list before she works on this project. Edit it any time.'), 'muted small'));
  const rows = node('ul', '', 'pj-lessons-list');
  const status = node('p', '', 'muted small');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  let busy = false;
  const act = async (fn) => {
    if (busy) return;
    busy = true;
    status.textContent = '';
    try {
      await fn();
    } catch (err) {
      status.textContent = err.message;
    } finally {
      busy = false;
    }
  };
  const kindPick = (value) => {
    const s = node('select');
    s.append(new Option(t('Lesson'), 'lesson'), new Option(t('Mistake'), 'mistake'));
    s.value = value;
    s.setAttribute('aria-label', t('Kind'));
    return s;
  };
  const sort = () => list.sort((a, b) => Number(b.pinned) - Number(a.pinned) || Number(b.kind === 'mistake') - Number(a.kind === 'mistake') || b.seen - a.seen || b.id - a.id);
  function editor(l, li) {
    const kind = kindPick(l.kind);
    const text = Object.assign(node('input'), { maxLength: 300, value: l.text });
    text.setAttribute('aria-label', t('Lesson or mistake'));
    const fix = Object.assign(node('input'), { maxLength: 300, value: l.fix, placeholder: t('What to do instead') });
    fix.setAttribute('aria-label', t('What to do instead'));
    const showFix = () => (fix.hidden = kind.value !== 'mistake');
    kind.addEventListener('change', showFix);
    showFix();
    const save = button(t('Save'), 'small', () =>
      act(async () => {
        const r = await api(`/code-projects/lessons/${l.id}`, { method: 'PATCH', body: { kind: kind.value, text: text.value, fix: fix.value } });
        list = list.map((x) => (x.id === l.id ? r.lesson : x));
        render();
      }),
    );
    const cancel = button(t('Cancel'), 'ghost small', () => render());
    li.replaceChildren(kind, text, fix, save, cancel);
    text.focus();
  }
  function render() {
    sort();
    summary.textContent = list.length ? t('Lessons and mistakes ({n})', { n: list.length }) : t('Lessons and mistakes');
    rows.replaceChildren(
      ...list.map((l) => {
        const li = node('li', '', `pj-lesson ${l.kind === 'mistake' ? 'pj-mistake' : ''}`);
        const words = node('span', '', 'pj-lesson-words');
        words.append(node('strong', l.kind === 'mistake' ? t('Mistake') : t('Lesson')), document.createTextNode(` ${l.text}`));
        if (l.fix) words.append(node('span', ` ${t('Instead: {fix}', { fix: l.fix })}`, 'muted'));
        if (l.seen > 1) words.append(node('span', ` ${l.seen === 1 ? t('Came up once') : t('Came up {n} times', { n: l.seen })}`, 'muted small'));
        if (l.by === 'sara') words.append(node('span', ` ${t('(she added it)')}`, 'muted small'));
        const pin = button(l.pinned ? t('Unpin') : t('Pin'), 'ghost small', () =>
          act(async () => {
            const r = await api(`/code-projects/lessons/${l.id}`, { method: 'PATCH', body: { pinned: !l.pinned } });
            list = list.map((x) => (x.id === l.id ? r.lesson : x));
            render();
          }),
        );
        pin.title = t('Pinned lines always reach her, first.');
        const edit = button(t('Edit'), 'ghost small', () => editor(l, li));
        const del = button('✕', 'ghost small', () =>
          act(async () => {
            await api(`/code-projects/lessons/${l.id}`, { method: 'DELETE' });
            list = list.filter((x) => x.id !== l.id);
            render();
          }),
        );
        del.title = t('Remove this line');
        del.setAttribute('aria-label', t('Remove this line'));
        li.append(words, pin, edit, del);
        return li;
      }),
    );
  }
  const add = node('div', '', 'add-row');
  const kind = kindPick('mistake');
  const text = Object.assign(node('input'), { maxLength: 300, placeholder: t('e.g. Ran the tests before the build') });
  text.setAttribute('aria-label', t('Lesson or mistake'));
  const fix = Object.assign(node('input'), { maxLength: 300, placeholder: t('What to do instead') });
  fix.setAttribute('aria-label', t('What to do instead'));
  kind.addEventListener('change', () => (fix.hidden = kind.value !== 'mistake'));
  const go = button(t('Add'), 'ghost small', () => {
    if (!text.value.trim()) return;
    void act(async () => {
      const r = await api('/code-projects/lessons', { method: 'POST', body: { workspace, path, kind: kind.value, text: text.value, fix: fix.value } });
      list = [...list.filter((x) => x.id !== r.lesson.id), r.lesson];
      text.value = '';
      fix.value = '';
      if (r.again) status.textContent = t('Already on the list: counted once more.');
      render();
    });
  });
  add.append(kind, text, fix, go);
  root.append(rows, add, status);
  render();
  return root;
}
