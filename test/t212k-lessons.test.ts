// T212 K, P5 (docs/PROJECT_LESSONS.md): each coding project's editable list of lessons and mistakes.
// The store (same line counted again, the short list kept short, pinned first), her prompt's section,
// the owner's route, and her tool (adds as "sara", lists, removes in its own workspace only).
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { HttpError } from '../src/http.ts';
import { LESSONS, lessonsSection, ProjectLessons } from '../src/project-lessons.ts';
import { ProjectKnowledgeStore, projectSection } from '../src/projectknow.ts';
import { projectLessonsRoute } from '../src/routes/project-lessons.ts';
import type { Settings } from '../src/settings.ts';
import { createPlatformPlusTools } from '../src/tools/platform-plus.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { listen, makeApp, tempDir } from './helpers.ts';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

test('P5: lessons and mistakes per project: the same line counts again, a fix fills in, pinned first, the list stays short', () => {
  let t = Date.parse('2026-12-04T10:00:00Z');
  const L = new ProjectLessons(new DatabaseSync(':memory:'), () => new Date((t += 1000)));
  assert.throws(() => L.add('main', 'app', { text: '  ' }, 'owner'), /Write the lesson/);
  const a = L.add('main', 'app', { kind: 'lesson', text: 'Run   the type check before committing.' }, 'owner');
  assert.equal(a.again, false);
  assert.equal(a.lesson.text, 'Run the type check before committing.');
  const m = L.add('main', 'app', { kind: 'mistake', text: 'Edited the generated features.js by hand.' }, 'sara');
  assert.equal(m.lesson.by, 'sara');
  const again = L.add('main', 'app', { kind: 'mistake', text: 'edited the generated FEATURES.JS by hand', fix: 'Run node scripts/gen-features.ts.' }, 'sara');
  assert.equal(again.again, true);
  assert.equal(again.lesson.seen, 2);
  assert.equal(again.lesson.fix, 'Run node scripts/gen-features.ts.');
  // Another project is its own list.
  L.add('main', 'site', { text: 'Use the staging bucket.' }, 'owner');
  assert.equal(L.list('main', 'app').length, 2);
  // Order: pinned, then mistakes, then the most seen.
  assert.deepEqual(L.list('main', 'app').map((l) => l.kind), ['mistake', 'lesson']);
  L.update(a.lesson.id, { pinned: true });
  assert.deepEqual(L.list('main', 'app').map((l) => l.id), [a.lesson.id, m.lesson.id]);
  // A lesson has no fix; changing a mistake to a lesson drops it.
  assert.equal(L.update(m.lesson.id, { kind: 'lesson' }).fix, '');
  assert.throws(() => L.update(999, { text: 'x' }), /gone/);
  assert.equal(L.remove(m.lesson.id), true);
  // At most 60 per project: the least-seen unpinned lines go first; pinned ones stay.
  for (let i = 0; i < LESSONS.perProject + 5; i++) L.add('main', 'app', { text: `Line number ${i}` }, 'owner');
  const all = L.list('main', 'app');
  assert.equal(all.length, LESSONS.perProject);
  assert.ok(all.some((l) => l.id === a.lesson.id), 'the pinned line stays');
});

test('P5: her prompt gets the lines (pinned and mistakes first, at most 12) in the project section', (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-04T10:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const L = new ProjectLessons(app.store.db, () => app.now());
  L.add('main', '.', { kind: 'mistake', text: 'Pushed without running the tests.', fix: 'Run the tests first.' }, 'sara');
  L.add('main', '.', { kind: 'mistake', text: 'Pushed without running the tests.' }, 'sara');
  L.add('main', '.', { text: 'The API lives in src/api.' }, 'owner');
  const list = L.list('main', '.');
  const s = lessonsSection(list);
  assert.match(s, /^Lessons for this project/);
  assert.match(s, /- Mistake to avoid: Pushed without running the tests\. Instead: Run the tests first\. \(came up 2 times\)/);
  assert.match(s, /- Lesson: The API lives in src\/api\./);
  assert.equal(lessonsSection([]), '');
  for (let i = 0; i < 20; i++) L.add('main', '.', { text: `Extra ${i}` }, 'owner');
  assert.equal(lessonsSection(L.list('main', '.')).split('\n').length, 1 + LESSONS.inPrompt);
  const section = projectSection([{ workspace: 'main', path: '.', facts: { name: 'app', languages: [], commands: {}, layout: [], conventions: [], recentCommits: [], rules: '' } as Any, notes: [], lessons: list, updatedAt: '' }]);
  assert.match(section ?? '', /Mistake to avoid: Pushed without running the tests/);
});

test('P5: the owner’s route lists, adds, edits and removes; a bad path is refused', async (t) => {
  const L = new ProjectLessons(new DatabaseSync(':memory:'));
  const { server, url } = await listen(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const u = new URL(req.url ?? '/', 'http://x');
      const id = u.pathname.split('/').filter(Boolean)[3];
      await projectLessonsRoute(L, req, res, req.method ?? 'GET', id, u);
    } catch (err) {
      res.writeHead(err instanceof HttpError ? err.status : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message }));
    }
  });
  t.after(() => server.close());
  const call = async (path: string, method = 'GET', body?: unknown) => {
    const r = await fetch(`${url}/api/code-projects/lessons${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, json: (await r.json().catch(() => null)) as Any };
  };
  const made = await call('', 'POST', { workspace: 'main', path: 'app/', kind: 'mistake', text: 'Forgot the migration.', fix: 'Add it to db-schema.' });
  assert.equal(made.status, 200);
  assert.equal(made.json.lesson.path, 'app', 'a trailing slash is the same project');
  assert.equal((await call('?workspace=main&path=app')).json.lessons.length, 1);
  const id = made.json.lesson.id;
  assert.equal((await call(`/${id}`, 'PATCH', { pinned: true })).json.lesson.pinned, true);
  assert.equal((await call('', 'POST', { workspace: 'main', path: '../etc', text: 'x' })).status, 400);
  assert.equal((await call('', 'POST', { workspace: 'main', path: 'app', text: '' })).status, 400);
  assert.equal((await call(`/${id}`, 'DELETE')).json.deleted, true);
  assert.equal((await call('/abc', 'DELETE')).status, 404);
});

test('P5: her tool adds a mistake as hers, counts a repeat, lists, and removes only in its own workspace; members can’t', async (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-12-04T10:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  app.settings.update({ ownerName: 'Alex' } as Partial<Settings>);
  app.projects = new ProjectKnowledgeStore(app, app.store.db);
  const tool = createPlatformPlusTools(() => app).find((x) => x.spec.name === 'project_lesson')!;
  const conv = app.store.createConversation({ title: 'Code', mode: 'coding' } as never);
  const ctx = { conversationId: conv.id } as ToolContext;
  assert.match(String(await tool.run({ action: 'add', kind: 'mistake', text: 'Ran the whole suite.', fix: 'Run only the files I changed.' }, ctx)), /Added #1/);
  assert.match(String(await tool.run({ action: 'add', kind: 'mistake', text: 'Ran the whole suite' }, ctx)), /counted again \(2 times\)/);
  assert.equal(app.projects.lessons.get(1)?.by, 'sara');
  assert.match(String(await tool.run({ action: 'list' }, ctx)), /#1 mistake ×2: Ran the whole suite\. → Run only the files I changed\./);
  const other = app.projects.lessons.add('work', '.', { text: 'Not hers to touch.' }, 'owner').lesson;
  await assert.rejects(() => Promise.resolve(tool.run({ action: 'remove', id: other.id }, ctx)), /no lesson/);
  assert.match(String(await tool.run({ action: 'remove', id: 1 }, ctx)), /Removed #1/);
  (app as Any).member = { id: 'm1' };
  await assert.rejects(() => Promise.resolve(tool.run({ action: 'list' }, ctx)), /owner/);
});
