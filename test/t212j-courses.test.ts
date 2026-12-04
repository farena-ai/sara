// T212 J (W10): courses and study plans from any topic. A stand-in model writes the outline; the lessons
// land on dates that fit the person's time; a module's quiz becomes a study set (spaced repetition);
// with no model a plain outline is made locally. Each person's own (a member's courses stay theirs).
import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanOutline, coursesFor, localOutline, sessionDays, setCourseOptions } from '../src/courses.ts';
import { Study } from '../src/study.ts';
import { createStudyTools } from '../src/tools/study.ts';
import { routeServer } from './helpers/route.ts';
import type { TestApp } from './helpers.ts';

const OUTLINE = JSON.stringify({
  title: 'Sourdough basics',
  modules: [
    { title: 'The starter', lessons: [{ title: 'What a starter is', goals: ['Explain wild yeast'], text: 'A sourdough starter is flour and water where wild yeast and lactic acid bacteria live. Feed it every day with equal weights of flour and water, keep it warm, and it doubles in four to eight hours.', practice: 'Mix 50 g flour with 50 g water.' }, { title: 'Feeding', goals: [], text: 'Feed the starter once a day. Discard half before each feed so it does not grow too big. A ripe starter smells sour and has bubbles all through it.', practice: 'Feed and watch it rise.' }] },
    { title: 'The bread', lessons: [{ title: 'Mixing', goals: [], text: 'Mix flour, water, salt and ripe starter. Rest it, then fold it a few times.', practice: '' }, { title: 'Baking', goals: [], text: 'Bake in a hot covered pot first, then uncovered.', practice: '' }, { title: 'Extra lesson past the count', text: 'x' }] },
  ],
});
const fakeStudy = (app: TestApp) => {
  app.study = new Study(app, app.store.db, { model: async () => JSON.stringify({ title: 'quiz', summary: ['yeast'], cards: [{ type: 'basic', front: 'What lives in a starter?', back: 'Wild yeast and bacteria' }, { type: 'choice', front: 'How often to feed?', choices: ['Daily', 'Yearly', 'Never', 'Hourly'], answer: 'Daily' }] }) });
};

test('session dates and outlines', () => {
  assert.deepEqual(sessionDays('2026-12-07', 2, 3, 6), ['2026-12-07', '2026-12-09', '2026-12-11', '2026-12-14', '2026-12-16', '2026-12-18']);
  assert.equal(sessionDays('2026-12-07', 1, 1, 3).length, 3, 'never short of dates');
  const d = cleanOutline(JSON.parse(OUTLINE), 4)!;
  assert.equal(d.modules.reduce((n, m) => n + m.lessons.length, 0), 4, 'cut to the count');
  assert.equal(cleanOutline({ nope: 1 }, 4), undefined);
  const local = localOutline('Chess', 12);
  assert.equal(local.modules.reduce((n, m) => n + m.lessons.length, 0), 12);
  assert.match(local.modules[0].lessons[0].title, /What Chess is/);
});

test('make a course: lessons on dates, done, catch up, a module quiz is a study set', async (t) => {
  const s = await routeServer(t, { setup: (app) => {
    setCourseOptions(app, { model: async () => OUTLINE });
    fakeStudy(app);
  } });
  assert.equal((await s.call('/study/courses', { method: 'POST', body: { topic: '' } })).status, 400);
  const r = await s.call('/study/courses', { method: 'POST', body: { topic: 'Sourdough bread', level: 'new', weeks: 2, perWeek: 2, minutes: 20, start: '2026-11-30' } });
  assert.equal(r.status, 201);
  const c = r.json.course as { id: number; title: string; made: string; lessons: { id: number; due: string; module: number }[]; modules: { setId: number | null }[]; next: { id: number } };
  assert.equal(c.title, 'Sourdough basics');
  assert.equal(c.made, 'model');
  assert.deepEqual(c.lessons.map((l) => l.due), ['2026-11-30', '2026-12-03', '2026-12-07', '2026-12-10']);
  assert.deepEqual(c.lessons.map((l) => l.module), [0, 0, 1, 1]);
  const list = await s.call('/study/courses');
  assert.equal((list.json.today as unknown[]).length, 1, 'one lesson due today (2026-11-30)');
  const done = await s.call(`/study/courses/lessons/${c.lessons[0].id}/done`, { method: 'POST', body: {} });
  assert.equal((done.json.course as { done: number }).done, 1);
  const quiz = await s.call(`/study/courses/${c.id}/quiz`, { method: 'POST', body: { module: 0 } });
  assert.equal(quiz.status, 200);
  const setId = Number(quiz.json.setId);
  assert.ok(s.app.study!.get(setId), 'a real study set');
  assert.equal(s.app.study!.cards(setId).length, 2);
  assert.equal(Number((await s.call(`/study/courses/${c.id}/quiz`, { method: 'POST', body: { module: 0 } })).json.setId), setId, 'made once');
  assert.equal((await s.call(`/study/courses/${c.id}/quiz`, { method: 'POST', body: { module: 9 } })).status, 404);
  const cu = await s.call(`/study/courses/${c.id}/catch-up`, { method: 'POST', body: {} });
  assert.equal(((cu.json.course as { lessons: { due: string; doneAt: string | null }[] }).lessons.find((l) => !l.doneAt)!).due, '2026-11-30');
  assert.equal((await s.call(`/study/courses/${c.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await s.call(`/study/courses/${c.id}`)).status, 404);
});

test('no model: a plain outline; a quiz needs lesson text first', async (t) => {
  const s = await routeServer(t, { setup: (app) => setCourseOptions(app, { model: async () => 'sorry' }) });
  const r = await s.call('/study/courses', { method: 'POST', body: { topic: 'Chess openings', weeks: 1, perWeek: 3 } });
  const c = r.json.course as { id: number; made: string; lessons: unknown[] };
  assert.equal(c.made, 'local');
  assert.equal(c.lessons.length, 3);
  const q = await s.call(`/study/courses/${c.id}/quiz`, { method: 'POST', body: { module: 0 } });
  assert.equal(q.status, 409);
  assert.match(String(q.json.error), /no text yet/);
});

test('a member has their own courses; the demo has none', async (t) => {
  const m = await routeServer(t, { mode: 'member', setup: (app) => setCourseOptions(app, { model: async () => OUTLINE }) });
  assert.equal((await m.call('/study/courses', { method: 'POST', body: { topic: 'Bread', weeks: 1, perWeek: 2 } })).status, 201);
  assert.equal(((await m.call('/study/courses')).json.courses as unknown[]).length, 1);
  const d = await routeServer(t, { mode: 'demo' });
  assert.ok([403, 404].includes((await d.call('/study/courses')).status));
});

test('her course tool: make, show, lesson, done, quiz', async (t) => {
  const s = await routeServer(t, { setup: (app) => {
    setCourseOptions(app, { model: async () => OUTLINE });
    fakeStudy(app);
  } });
  const tool = createStudyTools(() => s.app).find((x) => x.spec.name === 'course')!;
  const ctx = { signal: new AbortController().signal } as never;
  const made = await tool.run({ action: 'make', topic: 'Sourdough', weeks: 2, per_week: 2 }, ctx);
  assert.match(made, /Course #1 “Sourdough basics”/);
  const lesson = coursesFor(s.app).get(1).lessons[1];
  assert.match(await tool.run({ action: 'lesson', id: lesson.id }, ctx), /Discard half/);
  assert.match(await tool.run({ action: 'done', id: lesson.id }, ctx), /1\/4 done/);
  assert.match(await tool.run({ action: 'quiz', id: 1, module: 0 }, ctx), /study set #\d+/);
  assert.match(await tool.run({ action: 'list' }, ctx), /#1 “Sourdough basics”: 1\/4 lessons done/);
});
