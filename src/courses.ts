// T212 W10 (Noetrel 4.0.0): the course and study-plan builder. From any topic (and how much time the
// person has: weeks, sessions a week, minutes a session, their level and goal) she writes a course:
// modules of short lessons, each with what it teaches, the lesson text and one thing to practise, laid
// out on dates from the start day. Each module gets a quiz on request: a study set made from that
// module's lessons by the existing study maker (src/study.ts), so its cards come back by spaced
// repetition in Library → Study like every other set. One model call per course (and one per quiz),
// capped; when no model answers, a plain outline is made locally that she can teach from in chat.
// Each person's own (their own space's store). Tables: courses, course_lessons.
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from './chat.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';
import { localDay } from './family.ts';
import { complete } from './life.ts';
import { backgroundConversation } from './store.ts';
import { studyFor } from './study.ts';

export const COURSE = { maxCourses: 50, maxLessons: 60, weeks: [1, 26], perWeek: [1, 7], minutes: [10, 180], lessonChars: 4000 } as const;
export const LEVELS = ['new', 'some', 'advanced'] as const;
export type Level = (typeof LEVELS)[number];
export interface CourseModule {
  title: string;
  /** The study set of its quiz, once made. */
  setId: number | null;
}
export interface Lesson {
  id: number;
  courseId: number;
  ord: number;
  module: number;
  title: string;
  goals: string[];
  body: string;
  practice: string;
  due: string;
  doneAt: string | null;
}
export interface Course {
  id: number;
  topic: string;
  title: string;
  level: Level;
  goal: string;
  weeks: number;
  perWeek: number;
  minutes: number;
  start: string;
  modules: CourseModule[];
  made: 'model' | 'local';
  createdAt: string;
}
export interface CourseView extends Course {
  lessons: Lesson[];
  done: number;
  next: Lesson | null;
  /** Lessons due on or before today and not done. */
  behind: number;
}
export class CourseError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export interface CourseOptions {
  /** Tests: the model call (default: the background model through complete()). */
  model?: (system: string, user: string, maxTokens: number) => Promise<string>;
}

const SCHEMA = defineSchema('courses', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS courses (id INTEGER PRIMARY KEY AUTOINCREMENT, topic TEXT NOT NULL, title TEXT NOT NULL, level TEXT NOT NULL, goal TEXT NOT NULL DEFAULT '', weeks INTEGER NOT NULL, per_week INTEGER NOT NULL, minutes INTEGER NOT NULL, start TEXT NOT NULL, modules TEXT NOT NULL DEFAULT '[]', made TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS course_lessons (id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL, ord INTEGER NOT NULL, module INTEGER NOT NULL, title TEXT NOT NULL, goals TEXT NOT NULL DEFAULT '[]', body TEXT NOT NULL DEFAULT '', practice TEXT NOT NULL DEFAULT '', due TEXT NOT NULL, done_at TEXT);
CREATE INDEX IF NOT EXISTS course_lessons_course ON course_lessons (course_id, ord);`);
});

const clip = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const text = (v: unknown, n: number) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n);
const range = (v: unknown, [lo, hi]: readonly [number, number], d: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && v !== undefined && v !== null && v !== '' ? Math.min(hi, Math.max(lo, n)) : d;
};
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The dates of the sessions: `perWeek` spread over each week from the start day. */
export function sessionDays(start: string, weeks: number, perWeek: number, count: number): string[] {
  const out: string[] = [];
  for (let w = 0; w < weeks && out.length < count; w++) for (let i = 0; i < perWeek && out.length < count; i++) out.push(addDays(start, w * 7 + Math.floor((i * 7) / perWeek)));
  while (out.length < count) out.push(addDays(out.at(-1) ?? start, 1));
  return out;
}

function jsonOf(reply: string): Record<string, unknown> | undefined {
  const m = /\{[\s\S]*\}/.exec(reply.replace(/```(?:json)?/g, ''));
  if (!m) return undefined;
  try {
    const j = JSON.parse(m[0]) as unknown;
    return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

interface Draft {
  title: string;
  modules: { title: string; lessons: { title: string; goals: string[]; body: string; practice: string }[] }[];
}

/** The model's outline, cleaned and cut to `count` lessons (undefined: not usable). */
export function cleanOutline(j: Record<string, unknown> | undefined, count: number): Draft | undefined {
  if (!j || !Array.isArray(j.modules)) return undefined;
  const modules: Draft['modules'] = [];
  let n = 0;
  for (const m of j.modules.slice(0, 20) as Record<string, unknown>[]) {
    if (!m || typeof m !== 'object' || n >= count) continue;
    const lessons = (Array.isArray(m.lessons) ? m.lessons : [])
      .filter((l): l is Record<string, unknown> => Boolean(l) && typeof l === 'object')
      .map((l) => ({ title: clip(l.title, 140), goals: (Array.isArray(l.goals) ? l.goals : []).map((g) => clip(g, 200)).filter(Boolean).slice(0, 5), body: text(l.text ?? l.body, COURSE.lessonChars), practice: clip(l.practice, 400) }))
      .filter((l) => l.title)
      .slice(0, count - n);
    if (!lessons.length) continue;
    n += lessons.length;
    modules.push({ title: clip(m.title, 120) || `Part ${modules.length + 1}`, lessons });
  }
  return modules.length ? { title: clip(j.title, 120), modules } : undefined;
}

/** A plain outline when no model answers: she teaches each lesson in chat. */
export function localOutline(topic: string, count: number): Draft {
  const parts = [
    { title: 'The basics', what: (i: number) => (i === 0 ? `What ${topic} is and why it matters` : `Key words and ideas of ${topic}, part ${i + 1}`) },
    { title: 'Core skills', what: (i: number) => `Core skill ${i + 1} in ${topic}` },
    { title: 'Practice', what: (i: number) => `Practice session ${i + 1}: use what you learned` },
    { title: 'Review', what: (i: number) => (i === 0 ? 'Review: what stuck and what did not' : `Review ${i + 1}: fill the gaps`) },
  ];
  const sizes = [Math.ceil(count * 0.3), Math.ceil(count * 0.3), Math.ceil(count * 0.25)];
  sizes.push(Math.max(0, count - sizes.reduce((a, b) => a + b, 0)));
  return {
    title: topic,
    modules: parts
      .map((p, k) => ({ title: p.title, lessons: Array.from({ length: Math.max(0, sizes[k]) }, (_, i) => ({ title: p.what(i), goals: [], body: '', practice: '' })) }))
      .filter((m) => m.lessons.length),
  };
}

interface CourseRow {
  id: number;
  topic: string;
  title: string;
  level: Level;
  goal: string;
  weeks: number;
  per_week: number;
  minutes: number;
  start: string;
  modules: string;
  made: 'model' | 'local';
  created_at: string;
}
interface LessonRow {
  id: number;
  course_id: number;
  ord: number;
  module: number;
  title: string;
  goals: string;
  body: string;
  practice: string;
  due: string;
  done_at: string | null;
}

export class Courses {
  readonly #app: AppContext;
  readonly #db: DatabaseSync;
  readonly #o: CourseOptions;
  constructor(app: AppContext, db: DatabaseSync = app.store.db, o: CourseOptions = {}) {
    this.#app = app;
    this.#db = db;
    this.#o = o;
    ensureSchema(db, SCHEMA);
  }
  today(): string {
    return localDay(this.#app.now(), this.#app.settings.get().timeZone || undefined);
  }
  async #model(system: string, user: string, max: number): Promise<string> {
    if (this.#o.model) return this.#o.model(system, user, max);
    const conv = backgroundConversation(this.#app.store, 'Study');
    return complete(this.#app, conv, [{ role: 'system', content: system }, { role: 'user', content: user }], max, 'background');
  }
  #course(r: CourseRow): Course {
    return { id: r.id, topic: r.topic, title: r.title, level: r.level, goal: r.goal, weeks: r.weeks, perWeek: r.per_week, minutes: r.minutes, start: r.start, modules: JSON.parse(r.modules) as CourseModule[], made: r.made, createdAt: r.created_at };
  }
  #lesson(r: LessonRow): Lesson {
    return { id: r.id, courseId: r.course_id, ord: r.ord, module: r.module, title: r.title, goals: JSON.parse(r.goals) as string[], body: r.body, practice: r.practice, due: r.due, doneAt: r.done_at };
  }
  lessons(courseId: number): Lesson[] {
    return (this.#db.prepare('SELECT * FROM course_lessons WHERE course_id = ? ORDER BY ord').all(courseId) as unknown as LessonRow[]).map((r) => this.#lesson(r));
  }
  #view(c: Course): CourseView {
    const lessons = this.lessons(c.id);
    const today = this.today();
    const open = lessons.filter((l) => !l.doneAt);
    return { ...c, lessons, done: lessons.length - open.length, next: open[0] ?? null, behind: open.filter((l) => l.due <= today).length };
  }
  list(): CourseView[] {
    return (this.#db.prepare('SELECT * FROM courses ORDER BY id DESC').all() as unknown as CourseRow[]).map((r) => this.#view(this.#course(r)));
  }
  get(id: number): CourseView {
    const r = this.#db.prepare('SELECT * FROM courses WHERE id = ?').get(id) as CourseRow | undefined;
    if (!r) throw new CourseError(404, 'That course is not here.');
    return this.#view(this.#course(r));
  }
  /** Lessons due today or earlier and not done, across courses (the Study page and her daily look). */
  dueToday(): { course: string; courseId: number; lesson: Lesson }[] {
    const today = this.today();
    return this.list().flatMap((c) => c.lessons.filter((l) => !l.doneAt && l.due <= today).slice(0, 3).map((lesson) => ({ course: c.title, courseId: c.id, lesson })));
  }

  async make(v: { topic?: unknown; level?: unknown; goal?: unknown; weeks?: unknown; perWeek?: unknown; minutes?: unknown; start?: unknown }): Promise<CourseView> {
    const topic = clip(v.topic, 160);
    if (topic.length < 2) throw new CourseError(400, 'Say what the course is about.');
    if (Number((this.#db.prepare('SELECT COUNT(*) AS n FROM courses').get() as { n: number }).n) >= COURSE.maxCourses) throw new CourseError(409, 'You have as many courses as this keeps. Remove an old one first.');
    const level: Level = LEVELS.includes(v.level as Level) ? (v.level as Level) : 'new';
    const goal = clip(v.goal, 300);
    const weeks = range(v.weeks, COURSE.weeks, 4);
    const perWeek = range(v.perWeek, COURSE.perWeek, 3);
    const minutes = range(v.minutes, COURSE.minutes, 30);
    const start = typeof v.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.start) ? v.start : this.today();
    const count = Math.min(COURSE.maxLessons, weeks * perWeek);
    const system = [
      'You write a short course for one learner. Answer with JSON only, no other words:',
      '{"title": "course title", "modules": [{"title": "module title", "lessons": [{"title": "lesson title", "goals": ["what they can do after it"], "text": "the lesson itself, plain words, 150 to 400 words", "practice": "one small exercise"}]}]}.',
      `Exactly ${count} lessons in total, in 2 to 8 modules, in a sensible order from simple to harder; each lesson fits ${minutes} minutes.`,
      'Teach real, checkable facts; say so when something depends on the source or is debated. Write in the language of the topic as the learner wrote it.',
    ].join('\n');
    const user = `Topic: ${topic}\nTheir level: ${level === 'new' ? 'new to it' : level === 'some' ? 'knows a little' : 'already good at it'}${goal ? `\nTheir goal: ${goal}` : ''}\nTime: ${weeks} weeks, ${perWeek} sessions a week, ${minutes} minutes each.`;
    let reply = '';
    try {
      reply = await this.#model(system, user, 8000);
    } catch {
      reply = '';
    }
    let draft = cleanOutline(jsonOf(reply), count);
    let made: Course['made'] = 'model';
    if (!draft) {
      draft = localOutline(topic, count);
      made = 'local';
    }
    const total = draft.modules.reduce((n, m) => n + m.lessons.length, 0);
    const days = sessionDays(start, weeks, perWeek, total);
    this.#db.exec('BEGIN');
    try {
      const id = Number(this.#db.prepare('INSERT INTO courses (topic, title, level, goal, weeks, per_week, minutes, start, modules, made, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(topic, draft.title || topic, level, goal, weeks, perWeek, minutes, start, JSON.stringify(draft.modules.map((m) => ({ title: m.title, setId: null }))), made, this.#app.now().toISOString()).lastInsertRowid);
      const put = this.#db.prepare('INSERT INTO course_lessons (course_id, ord, module, title, goals, body, practice, due) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      let ord = 0;
      draft.modules.forEach((m, mi) => {
        for (const l of m.lessons) {
          put.run(id, ord, mi, l.title, JSON.stringify(l.goals), l.body, l.practice, days[ord]);
          ord++;
        }
      });
      this.#db.exec('COMMIT');
      return this.get(id);
    } catch (err) {
      this.#db.exec('ROLLBACK');
      throw err;
    }
  }

  done(lessonId: number, on = true): CourseView {
    const r = this.#db.prepare('SELECT course_id FROM course_lessons WHERE id = ?').get(lessonId) as { course_id: number } | undefined;
    if (!r) throw new CourseError(404, 'That lesson is not here.');
    this.#db.prepare('UPDATE course_lessons SET done_at = ? WHERE id = ?').run(on ? this.#app.now().toISOString() : null, lessonId);
    return this.get(r.course_id);
  }

  /** Moves every open lesson so the next one is today (after a break), keeping the rhythm. */
  catchUp(courseId: number): CourseView {
    const c = this.get(courseId);
    const open = c.lessons.filter((l) => !l.doneAt);
    const days = sessionDays(this.today(), Math.ceil(open.length / c.perWeek) + 1, c.perWeek, open.length);
    const put = this.#db.prepare('UPDATE course_lessons SET due = ? WHERE id = ?');
    open.forEach((l, i) => put.run(days[i], l.id));
    return this.get(courseId);
  }

  /** The quiz of one module: a study set made from its lessons (spaced repetition in Library → Study). */
  async quiz(courseId: number, module: number): Promise<{ course: CourseView; setId: number }> {
    const c = this.get(courseId);
    const m = c.modules[module];
    if (!m) throw new CourseError(404, 'That part of the course is not here.');
    if (m.setId && studyFor(this.#app).get(m.setId)) return { course: c, setId: m.setId };
    const lessons = c.lessons.filter((l) => l.module === module);
    const body = lessons.map((l) => `## ${l.title}\n${l.goals.map((g) => `- ${g}`).join('\n')}\n${l.body}`).join('\n\n');
    if (body.replace(/[#\-\s]/g, '').length < 80) throw new CourseError(409, 'These lessons have no text yet. Ask her to teach them in chat first, or make the course again with a model connected.');
    const set = await studyFor(this.#app).make({ text: body, title: `${c.title}: ${m.title}` });
    const modules = c.modules.map((x, i) => (i === module ? { ...x, setId: set.id } : x));
    this.#db.prepare('UPDATE courses SET modules = ? WHERE id = ?').run(JSON.stringify(modules), courseId);
    return { course: this.get(courseId), setId: set.id };
  }

  remove(id: number): void {
    this.get(id);
    this.#db.prepare('DELETE FROM course_lessons WHERE course_id = ?').run(id);
    this.#db.prepare('DELETE FROM courses WHERE id = ?').run(id);
  }

  /** One course as plain text (her tools). */
  text(id: number): string {
    const c = this.get(id);
    const lines = [`Course #${c.id} “${c.title}” (${c.weeks} weeks, ${c.perWeek} a week, ${c.minutes} min; ${c.done}/${c.lessons.length} done${c.made === 'local' ? '; a plain outline, teach each lesson in chat' : ''})`];
    c.modules.forEach((m, mi) => {
      lines.push(`${mi + 1}. ${m.title}${m.setId ? ` (quiz: study set #${m.setId})` : ''}`);
      for (const l of c.lessons.filter((x) => x.module === mi)) lines.push(`   - lesson ${l.id} · ${l.due} · ${l.doneAt ? 'done' : 'to do'} · ${l.title}`);
    });
    return lines.join('\n');
  }
}

const CACHE = new WeakMap<object, Courses>();
/** Tests: options for the next coursesFor(app). */
export function setCourseOptions(app: AppContext, o: CourseOptions): void {
  CACHE.set(app, new Courses(app, app.store.db, o));
}
export function coursesFor(app: AppContext): Courses {
  let c = CACHE.get(app);
  if (!c) {
    c = new Courses(app, app.store.db);
    CACHE.set(app, c);
  }
  return c;
}
