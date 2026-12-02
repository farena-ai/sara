// T207 item 24 (docs/CREATING.md "Writing"): chapters, an outline, word goals with progress, her notes in
// the margin tied to the words they are about, and export through the document maker.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCreatingTools } from '../src/creating/tools.ts';
import { countWords, writingProjectsFor } from '../src/creating/writing-projects.ts';
import { madeDocs } from '../src/documents/make.ts';
import { creationsFor } from '../src/creating/creations.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';
import { routeServer } from './helpers/route.ts';

function withApp(t: { after: (fn: () => void) => void }, clock = { now: new Date('2026-12-01T10:00:00Z') }): TestApp {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, clock);
  app.settings.update({ timeZone: 'UTC' } as never);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return app;
}

test('T207e writing: words are counted like a writer counts them', () => {
  assert.equal(countWords("It's a well-known fact — 42 cats didn’t care."), 8);
  assert.equal(countWords(''), 0);
  assert.equal(countWords('Ünïcode wörds ça marche'), 4);
});

test('T207e writing: chapters in order, words today against the goal, and what a day it takes to finish on time', (t) => {
  const clock = { now: new Date('2026-12-01T10:00:00Z') };
  const app = withApp(t, clock);
  const s = writingProjectsFor(app);
  const p = s.create({ title: 'The Lighthouse', goalWords: 1000, dailyWords: 10, due: '2026-12-10' });
  const [first] = s.chapters(p.id);
  assert.equal(first.title, 'Chapter 1', 'a first chapter to write in');
  s.saveChapter(first.id, { text: 'one two three four five' });
  const second = s.addChapter(p.id, { title: 'The storm', outline: 'Waves; the lamp goes out.' });
  const middle = s.addChapter(p.id, { title: 'Before the storm', after: first.id });
  assert.deepEqual(s.chapters(p.id).map((c) => c.title), ['Chapter 1', 'Before the storm', 'The storm']);
  s.moveChapter(second.id, 'up');
  assert.deepEqual(s.chapters(p.id).map((c) => c.id), [first.id, second.id, middle.id]);
  let pr = s.progress(p.id);
  assert.deepEqual([pr.words, pr.today, pr.pct], [5, 5, 1]);
  assert.equal(pr.perDayToDue, Math.ceil(995 / 10), '995 words left over 10 days');
  // The next day counts from where yesterday ended.
  clock.now = new Date('2026-12-02T10:00:00Z');
  s.appendChapter(second.id, 'six seven eight');
  pr = s.progress(p.id);
  assert.deepEqual([pr.words, pr.today], [8, 3]);
  assert.deepEqual(pr.days.map((d) => [d.day, d.words]), [['2026-12-01', 5], ['2026-12-02', 3]]);
  assert.match(s.text(p.id), /The Lighthouse”: 8 words of 1000 \(1%\), today 3 of 10, due 2026-12-10/);
  assert.equal(s.findChapter(p.id, 2)?.id, second.id, 'by number');
  assert.equal(s.findChapter(p.id, 'storm')?.id, second.id, 'by title words');
  assert.match(s.markdown(p.id), /^# The Lighthouse\n\n## Chapter 1\n\none two three four five\n\n## The storm/);
});

test('T207e writing: notes in the margin are tied to words that are really there; done notes stay until removed', (t) => {
  const app = withApp(t);
  const s = writingProjectsFor(app);
  const p = s.create({ title: 'Essay' });
  const [c] = s.chapters(p.id);
  s.saveChapter(c.id, { text: 'The sea was calm.\nThe night was long and very dark.' });
  const tied = s.addNote(c.id, { text: 'Show, don\'t tell: what makes it long?', quote: 'The night was long' });
  const loose = s.addNote(c.id, { text: 'Strong opening.', quote: 'words that are not there' });
  assert.equal(tied.quote, 'The night was long');
  assert.equal(loose.quote, '', 'a quote not in the chapter is dropped');
  s.setNoteDone(tied.id, true);
  assert.deepEqual(s.notes(c.id).map((n) => n.text), ['Strong opening.']);
  assert.equal(s.notes(c.id, { all: true }).length, 2);
});

test('T207e writing: export makes a Word file through the document maker (listed in Everything she made), or Markdown', async (t) => {
  const app = withApp(t);
  const s = writingProjectsFor(app);
  const p = s.create({ title: 'Field notes' });
  s.saveChapter(s.chapters(p.id)[0].id, { title: 'Spring', text: 'Birds came back early this year.' });
  const docx = await s.export(p.id, 'docx');
  const made = madeDocs(app).get(docx.madeId!)!;
  assert.equal(made.format, 'docx');
  assert.equal(made.title, 'Field notes');
  assert.equal(creationsFor(app).list({ kind: 'document' }).items[0].title, 'Field notes');
  const md = await s.export(p.id, 'md');
  assert.match(md.markdown!, /## Spring\n\nBirds came back early/);
  await assert.rejects(s.export(p.id, 'odt'), /Word, PDF or Markdown/);
});

test('T207e writing (tool): she reads, outlines, adds notes and adds to the end; replacing words asks first', async (t) => {
  const app = withApp(t);
  const tool = createCreatingTools(() => app).find((x) => x.spec.name === 'writing_project')!;
  const sig = { workspaceDir: '', signal: new AbortController().signal } as never;
  const made = await tool.run({ action: 'create', title: 'Novel', goal_words: 50000 }, sig);
  const id = Number(/#(\d+)/.exec(made)![1]);
  await tool.run({ action: 'append', project: id, chapter: 1, text: 'It began in the rain.' }, sig);
  assert.match(await tool.run({ action: 'read', project: id, chapter: 'Chapter 1' }, sig), /It began in the rain\./);
  assert.match(await tool.run({ action: 'note', project: id, chapter: 1, text: 'Whose rain?', quote: 'in the rain' }, sig), /next to “in the rain”/);
  await tool.run({ action: 'outline', project: id, chapter: 1, outline: 'The arrival.' }, sig);
  assert.match(await tool.run({ action: 'show', project: id }, sig), /5 words, 1 open margin notes\n {3}outline: The arrival\./);
  assert.equal(tool.asksFirst!({ action: 'replace' }), true);
  assert.equal(tool.asksFirst!({ action: 'append' }), false);
});

test('T207e writing (routes): a project, a chapter saved with its progress, notes, export; a member keeps their own', async (t) => {
  const srv = await routeServer(t);
  const r = await srv.call('/writing-projects', { method: 'POST', body: { title: 'Memoir', goalWords: 100, dailyWords: 5 } });
  const id = (r.json.project as { id: number }).id;
  const v = await srv.call(`/writing-projects/${id}`);
  const ch = (v.json.chapters as { id: number; text?: string }[])[0];
  assert.equal(ch.text, undefined, 'the list leaves the words out');
  const saved = await srv.call(`/writing-projects/chapters/${ch.id}`, { method: 'PATCH', body: { text: 'We moved house in May.' } });
  assert.equal((saved.json.progress as { words: number }).words, 5);
  const note = await srv.call(`/writing-projects/chapters/${ch.id}/notes`, { method: 'POST', body: { text: 'Which May?', quote: 'in May' } });
  assert.equal((note.json.note as { by: string }).by, 'me');
  const one = await srv.call(`/writing-projects/chapters/${ch.id}`);
  assert.equal((one.json.chapter as { text: string }).text, 'We moved house in May.');
  const ex = await srv.call(`/writing-projects/${id}/export`, { method: 'POST', body: { format: 'pdf' } });
  assert.equal(ex.status, 200);
  assert.match(String(ex.json.name), /\.pdf$/);
  const member = await routeServer(t, { mode: 'member' });
  assert.equal((await member.call('/writing-projects', { method: 'POST', body: { title: 'Ana’s diary' } })).status, 200);
});
