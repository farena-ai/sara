// T207 item 24 (docs/CREATING.md "Writing projects"): a book, a thesis or a long story, in chapters, with
// an outline, a word-count goal (the whole and words a day) and progress, her notes in the margin (each
// tied to the words it is about, until the owner marks it done), and export through the existing
// document maker (src/documents/make.ts: Word or PDF, kept in the Library like any document she made).
//
// The owner writes; she reads, outlines and leaves margin notes from the chat (her writing_project
// tool). She may add a new chapter or add to the end of one; replacing a chapter's words asks first.
//
// Tables (additive, the space's own store.db): writing_projects, writing_chapters, writing_margin, writing_days.
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from '../chat.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import { en } from '../i18n.ts';
import { localDay } from '../time-sense.ts';

export const WRITING = { projects: 50, chapters: 200, chapterChars: 200_000, outline: 4000, title: 120, notes: 300, note: 1000, quote: 300, goalMax: 2_000_000, dailyMax: 50_000 } as const;
export const EXPORT_FORMATS = ['docx', 'pdf', 'md'] as const;

export interface WritingProject {
  id: number;
  title: string;
  /** The whole project's word goal (0: none). */
  goalWords: number;
  /** Words a day (0: none). */
  dailyWords: number;
  /** A local date, YYYY-MM-DD, or null. */
  due: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface Chapter {
  id: number;
  projectId: number;
  ord: number;
  title: string;
  outline: string;
  text: string;
  words: number;
  updatedAt: string;
}
export interface MarginNote {
  id: number;
  chapterId: number;
  /** The words it is about (found again in the chapter by the page). */
  quote: string;
  text: string;
  by: 'sara' | 'me';
  done: boolean;
  createdAt: string;
}
export interface Progress {
  words: number;
  goalWords: number;
  pct: number;
  today: number;
  dailyWords: number;
  /** Words written on each of the last 14 days (oldest first). */
  days: { day: string; words: number }[];
  /** Words a day still needed to reach the goal by the due date (0 when no goal or date). */
  perDayToDue: number;
}

const SCHEMA = defineSchema('writing-projects', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS writing_projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, goal_words INTEGER NOT NULL DEFAULT 0, daily_words INTEGER NOT NULL DEFAULT 0,
    due TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS writing_chapters (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, ord REAL NOT NULL, title TEXT NOT NULL,
    outline TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', words INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS writing_chapters_project ON writing_chapters(project_id, ord);
  CREATE TABLE IF NOT EXISTS writing_margin (
    id INTEGER PRIMARY KEY AUTOINCREMENT, chapter_id INTEGER NOT NULL, quote TEXT NOT NULL DEFAULT '', text TEXT NOT NULL,
    by TEXT NOT NULL DEFAULT 'sara', done INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS writing_margin_chapter ON writing_margin(chapter_id, id);
  CREATE TABLE IF NOT EXISTS writing_days (project_id INTEGER NOT NULL, day TEXT NOT NULL, start_words INTEGER NOT NULL, end_words INTEGER NOT NULL, PRIMARY KEY (project_id, day));`);
});

export class WritingError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type Row = Record<string, unknown>;
const line = (s: unknown, max: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
/** Words as a writer counts them: runs of letters or digits (apostrophes and hyphens inside a word keep it one). */
export function countWords(text: string): number {
  return (String(text).match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
}
const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const toProject = (r: Row): WritingProject => ({ id: Number(r.id), title: String(r.title), goalWords: Number(r.goal_words), dailyWords: Number(r.daily_words), due: (r.due as string | null) ?? null, createdAt: String(r.created_at), updatedAt: String(r.updated_at) });
const toChapter = (r: Row): Chapter => ({ id: Number(r.id), projectId: Number(r.project_id), ord: Number(r.ord), title: String(r.title), outline: String(r.outline ?? ''), text: String(r.text ?? ''), words: Number(r.words), updatedAt: String(r.updated_at) });
const toNote = (r: Row): MarginNote => ({ id: Number(r.id), chapterId: Number(r.chapter_id), quote: String(r.quote ?? ''), text: String(r.text), by: r.by === 'me' ? 'me' : 'sara', done: Boolean(r.done), createdAt: String(r.created_at) });

export class WritingProjects {
  readonly #app: AppContext;
  readonly #db: DatabaseSync;

  constructor(app: AppContext) {
    this.#app = app;
    this.#db = app.store.db;
    ensureSchema(this.#db, SCHEMA);
  }

  #iso(): string {
    return this.#app.now().toISOString();
  }
  #today(): string {
    return localDay(this.#app.now(), this.#app.settings.get().timeZone);
  }

  list(): (WritingProject & { words: number; chapters: number })[] {
    return (this.#db.prepare('SELECT p.*, (SELECT COALESCE(SUM(words), 0) FROM writing_chapters c WHERE c.project_id = p.id) AS w, (SELECT COUNT(*) FROM writing_chapters c WHERE c.project_id = p.id) AS n FROM writing_projects p ORDER BY p.updated_at DESC').all() as Row[]).map((r) => ({ ...toProject(r), words: Number(r.w), chapters: Number(r.n) }));
  }

  get(id: number): WritingProject | undefined {
    const r = this.#db.prepare('SELECT * FROM writing_projects WHERE id = ?').get(id) as Row | undefined;
    return r ? toProject(r) : undefined;
  }

  #must(id: number): WritingProject {
    const p = this.get(id);
    if (!p) throw new WritingError(404, en('That writing project isn’t here.'));
    return p;
  }

  #goals(v: { goalWords?: unknown; dailyWords?: unknown; due?: unknown }, cur?: WritingProject): Pick<WritingProject, 'goalWords' | 'dailyWords' | 'due'> {
    const n = (x: unknown, max: number, d: number) => (x === undefined ? d : Math.max(0, Math.min(max, Math.floor(Number(x) || 0))));
    return { goalWords: n(v.goalWords, WRITING.goalMax, cur?.goalWords ?? 0), dailyWords: n(v.dailyWords, WRITING.dailyMax, cur?.dailyWords ?? 0), due: v.due === undefined ? (cur?.due ?? null) : isDay(v.due) ? v.due : null };
  }

  /** A new project, with a first chapter to write in. */
  create(v: { title: string; goalWords?: number; dailyWords?: number; due?: string | null }): WritingProject {
    const title = line(v.title, WRITING.title);
    if (!title) throw new WritingError(400, en('Give the project a name.'));
    if (this.list().length >= WRITING.projects) throw new WritingError(409, en('That’s the most writing projects this keeps.'));
    const g = this.#goals(v);
    const iso = this.#iso();
    const id = Number(this.#db.prepare('INSERT INTO writing_projects (title, goal_words, daily_words, due, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(title, g.goalWords, g.dailyWords, g.due, iso, iso).lastInsertRowid);
    this.addChapter(id, { title: 'Chapter 1' });
    return this.get(id)!;
  }

  update(id: number, v: { title?: string; goalWords?: number; dailyWords?: number; due?: string | null }): WritingProject {
    const cur = this.#must(id);
    const title = v.title !== undefined ? line(v.title, WRITING.title) : cur.title;
    if (!title) throw new WritingError(400, en('Give the project a name.'));
    const g = this.#goals(v, cur);
    this.#db.prepare('UPDATE writing_projects SET title = ?, goal_words = ?, daily_words = ?, due = ?, updated_at = ? WHERE id = ?').run(title, g.goalWords, g.dailyWords, g.due, this.#iso(), id);
    return this.get(id)!;
  }

  remove(id: number): boolean {
    for (const c of this.chapters(id)) this.#db.prepare('DELETE FROM writing_margin WHERE chapter_id = ?').run(c.id);
    this.#db.prepare('DELETE FROM writing_chapters WHERE project_id = ?').run(id);
    this.#db.prepare('DELETE FROM writing_days WHERE project_id = ?').run(id);
    return this.#db.prepare('DELETE FROM writing_projects WHERE id = ?').run(id).changes > 0;
  }

  chapters(projectId: number): Chapter[] {
    return (this.#db.prepare('SELECT * FROM writing_chapters WHERE project_id = ? ORDER BY ord, id').all(projectId) as Row[]).map(toChapter);
  }

  chapter(id: number): Chapter | undefined {
    const r = this.#db.prepare('SELECT * FROM writing_chapters WHERE id = ?').get(id) as Row | undefined;
    return r ? toChapter(r) : undefined;
  }

  #mustChapter(id: number): Chapter {
    const c = this.chapter(id);
    if (!c) throw new WritingError(404, en('That chapter isn’t here.'));
    return c;
  }

  /** Finds a chapter of a project by id, number in order (1, 2…) or title words (her tool). */
  findChapter(projectId: number, which: unknown): Chapter | undefined {
    const list = this.chapters(projectId);
    const n = Number(which);
    if (Number.isInteger(n) && n > 0) return list.find((c) => c.id === n) ?? list[n - 1];
    const w = line(which, WRITING.title).toLowerCase();
    return w ? (list.find((c) => c.title.toLowerCase() === w) ?? list.find((c) => c.title.toLowerCase().includes(w))) : undefined;
  }

  addChapter(projectId: number, v: { title?: string; outline?: string; text?: string; after?: number }): Chapter {
    this.#must(projectId);
    const list = this.chapters(projectId);
    if (list.length >= WRITING.chapters) throw new WritingError(409, en('That’s the most chapters one project keeps.'));
    const title = line(v.title, WRITING.title) || `Chapter ${list.length + 1}`;
    const at = v.after ? list.findIndex((c) => c.id === v.after) : -1;
    const ord = at >= 0 ? (list[at + 1] ? (list[at].ord + list[at + 1].ord) / 2 : list[at].ord + 1) : (list.at(-1)?.ord ?? 0) + 1;
    const text = String(v.text ?? '').slice(0, WRITING.chapterChars);
    const id = Number(this.#db.prepare('INSERT INTO writing_chapters (project_id, ord, title, outline, text, words, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(projectId, ord, title, String(v.outline ?? '').trim().slice(0, WRITING.outline), text, countWords(text), this.#iso()).lastInsertRowid);
    this.#tally(projectId);
    return this.chapter(id)!;
  }

  /** Saves a chapter's title, outline or words (a full replacement of what's given). */
  saveChapter(id: number, v: { title?: string; outline?: string; text?: string }): Chapter {
    const c = this.#mustChapter(id);
    const title = v.title !== undefined ? line(v.title, WRITING.title) || c.title : c.title;
    const text = v.text !== undefined ? String(v.text).slice(0, WRITING.chapterChars) : c.text;
    if (v.text !== undefined && String(v.text).length > WRITING.chapterChars) throw new WritingError(413, en('A chapter can be up to 200,000 characters; split it into two.'));
    const outline = v.outline !== undefined ? String(v.outline).trim().slice(0, WRITING.outline) : c.outline;
    this.#db.prepare('UPDATE writing_chapters SET title = ?, outline = ?, text = ?, words = ?, updated_at = ? WHERE id = ?').run(title, outline, text, countWords(text), this.#iso(), id);
    this.#tally(c.projectId);
    return this.chapter(id)!;
  }

  /** Adds words to the end of a chapter (her "continue it here" from the chat). */
  appendChapter(id: number, more: string): Chapter {
    const c = this.#mustChapter(id);
    const text = c.text ? `${c.text.replace(/\s+$/, '')}\n\n${String(more).trim()}` : String(more).trim();
    if (text.length > WRITING.chapterChars) throw new WritingError(413, en('A chapter can be up to 200,000 characters; split it into two.'));
    return this.saveChapter(id, { text });
  }

  moveChapter(id: number, dir: 'up' | 'down'): Chapter[] {
    const c = this.#mustChapter(id);
    const list = this.chapters(c.projectId);
    const i = list.findIndex((x) => x.id === id);
    const j = dir === 'up' ? i - 1 : i + 1;
    if (j >= 0 && j < list.length) {
      this.#db.prepare('UPDATE writing_chapters SET ord = ? WHERE id = ?').run(list[j].ord, id);
      this.#db.prepare('UPDATE writing_chapters SET ord = ? WHERE id = ?').run(c.ord, list[j].id);
    }
    return this.chapters(c.projectId);
  }

  removeChapter(id: number): boolean {
    const c = this.chapter(id);
    if (!c) return false;
    this.#db.prepare('DELETE FROM writing_margin WHERE chapter_id = ?').run(id);
    this.#db.prepare('DELETE FROM writing_chapters WHERE id = ?').run(id);
    this.#tally(c.projectId);
    return true;
  }

  notes(chapterId: number, o: { all?: boolean } = {}): MarginNote[] {
    return (this.#db.prepare(`SELECT * FROM writing_margin WHERE chapter_id = ? ${o.all ? '' : 'AND done = 0'} ORDER BY id`).all(chapterId) as Row[]).map(toNote);
  }

  /** A note in the margin, tied to the words it is about (when they are in the chapter). */
  addNote(chapterId: number, v: { text: string; quote?: string }, by: 'sara' | 'me' = 'sara'): MarginNote {
    const c = this.#mustChapter(chapterId);
    const text = String(v.text ?? '').trim().slice(0, WRITING.note);
    if (!text) throw new WritingError(400, en('Write the note first.'));
    let quote = line(v.quote, WRITING.quote);
    if (quote && !c.text.replace(/\s+/g, ' ').includes(quote)) quote = '';
    if (this.notes(chapterId, { all: true }).length >= 300) throw new WritingError(409, en('That’s the most notes one chapter keeps.'));
    const id = Number(this.#db.prepare('INSERT INTO writing_margin (chapter_id, quote, text, by, created_at) VALUES (?, ?, ?, ?, ?)').run(chapterId, quote, text, by, this.#iso()).lastInsertRowid);
    return toNote(this.#db.prepare('SELECT * FROM writing_margin WHERE id = ?').get(id) as Row);
  }

  setNoteDone(id: number, done: boolean): boolean {
    return this.#db.prepare('UPDATE writing_margin SET done = ? WHERE id = ?').run(done ? 1 : 0, id).changes > 0;
  }

  removeNote(id: number): boolean {
    return this.#db.prepare('DELETE FROM writing_margin WHERE id = ?').run(id).changes > 0;
  }

  /** Keeps today's word count (the first count of the day is where today started). */
  #tally(projectId: number): void {
    const words = this.#words(projectId);
    const day = this.#today();
    const had = this.#db.prepare('SELECT * FROM writing_days WHERE project_id = ? AND day = ?').get(projectId, day) as Row | undefined;
    if (had) this.#db.prepare('UPDATE writing_days SET end_words = ? WHERE project_id = ? AND day = ?').run(words, projectId, day);
    else {
      const before = this.#db.prepare('SELECT end_words FROM writing_days WHERE project_id = ? AND day < ? ORDER BY day DESC LIMIT 1').get(projectId, day) as Row | undefined;
      const start = before ? Number(before.end_words) : Math.min(words, this.#lastWords.get(projectId) ?? 0);
      this.#db.prepare('INSERT INTO writing_days (project_id, day, start_words, end_words) VALUES (?, ?, ?, ?)').run(projectId, day, start, words);
    }
    this.#lastWords.set(projectId, words);
    this.#db.prepare('UPDATE writing_projects SET updated_at = ? WHERE id = ?').run(this.#iso(), projectId);
  }
  readonly #lastWords = new Map<number, number>();

  #words(projectId: number): number {
    return Number((this.#db.prepare('SELECT COALESCE(SUM(words), 0) AS w FROM writing_chapters WHERE project_id = ?').get(projectId) as Row).w);
  }

  progress(projectId: number): Progress {
    const p = this.#must(projectId);
    const words = this.#words(projectId);
    const today = this.#today();
    const rows = this.#db.prepare('SELECT day, start_words, end_words FROM writing_days WHERE project_id = ? ORDER BY day DESC LIMIT 14').all(projectId) as Row[];
    const days = rows.reverse().map((r) => ({ day: String(r.day), words: Math.max(0, Number(r.end_words) - Number(r.start_words)) }));
    const todayWords = days.find((d) => d.day === today)?.words ?? 0;
    let perDayToDue = 0;
    if (p.goalWords > words && p.due && p.due >= today) {
      const left = Math.max(1, Math.round((Date.parse(`${p.due}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000) + 1);
      perDayToDue = Math.ceil((p.goalWords - words) / left);
    }
    return { words, goalWords: p.goalWords, pct: p.goalWords ? Math.min(100, Math.round((words / p.goalWords) * 100)) : 0, today: todayWords, dailyWords: p.dailyWords, days, perDayToDue };
  }

  /** The whole manuscript as Markdown: the title, then each chapter under its heading. */
  markdown(projectId: number): string {
    const p = this.#must(projectId);
    return [`# ${p.title}`, ...this.chapters(projectId).map((c) => `## ${c.title}\n\n${c.text.trim()}`)].join('\n\n').trim() + '\n';
  }

  /** Exports through the document maker (Word or PDF, kept in the Library), or as Markdown text. */
  async export(projectId: number, format: string): Promise<{ madeId?: number; libraryId?: number | null; name: string; markdown?: string }> {
    const p = this.#must(projectId);
    if (!(EXPORT_FORMATS as readonly string[]).includes(format)) throw new WritingError(400, en('Pick Word, PDF or Markdown.'));
    const content = this.markdown(projectId);
    if (format === 'md') return { name: `${p.title}.md`, markdown: content };
    const { makeDocument, DocError } = await import('../documents/make.ts');
    try {
      const { made } = makeDocument(this.#app, { format, title: p.title, content, template: 'plain' }, { keep: true });
      return { madeId: made.id, libraryId: made.libraryId, name: made.name };
    } catch (err) {
      if (err instanceof DocError) throw new WritingError(422, err.message);
      throw err;
    }
  }

  /** Short text for her tool. */
  text(projectId?: number): string {
    if (projectId === undefined) {
      const list = this.list();
      if (!list.length) return 'No writing projects yet.';
      return list.map((p) => `#${p.id} ${p.title}: ${p.words} words in ${p.chapters} chapters${p.goalWords ? ` (goal ${p.goalWords})` : ''}`).join('\n');
    }
    const p = this.#must(projectId);
    const pr = this.progress(projectId);
    const lines = [`Writing project #${p.id} “${p.title}”: ${pr.words} words${p.goalWords ? ` of ${p.goalWords} (${pr.pct}%)` : ''}${p.dailyWords ? `, today ${pr.today} of ${p.dailyWords}` : ''}${p.due ? `, due ${p.due}` : ''}`];
    this.chapters(projectId).forEach((c, i) => {
      const open = this.notes(c.id).length;
      lines.push(`${i + 1}. [${c.id}] ${c.title}: ${c.words} words${open ? `, ${open} open margin notes` : ''}${c.outline ? `\n   outline: ${c.outline.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`);
    });
    return lines.join('\n');
  }
}

const STORES = new WeakMap<object, WritingProjects>();
export function writingProjectsFor(app: AppContext): WritingProjects {
  let s = STORES.get(app.store.db);
  if (!s) STORES.set(app.store.db, (s = new WritingProjects(app)));
  return s;
}
