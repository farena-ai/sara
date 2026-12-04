// T212 P5 (docs/PROJECT_LESSONS.md): memory per project. For each coding project (a repository in a
// workspace, the same key as src/projectknow.ts) a short list he can edit: lessons (what works here)
// and mistakes (what went wrong, and what to do instead), so she stops repeating them. She adds to it
// with her tool project_lesson when he corrects her or a fix finally works; the same mistake again
// counts "seen" up instead of a second line. The list goes into "## This project" for her and the
// team helpers, mistakes first and the most-seen first. He edits, pins and removes lines on the
// project page (Code tab card). The owner's only: members, the demo and private chats never see it.
//
// Table (additive, the space's own store.db): project_lessons.
import type { DatabaseSync } from 'node:sqlite';
import { defineSchema, ensureSchema } from './db-schema.ts';
import { en } from './i18n.ts';

export const LESSON_KINDS = ['lesson', 'mistake'] as const;
export type LessonKind = (typeof LESSON_KINDS)[number];
export const LESSONS = { textChars: 300, fixChars: 300, perProject: 60, inPrompt: 12 } as const;

export interface ProjectLesson {
  id: number;
  workspace: string;
  path: string;
  kind: LessonKind;
  /** The lesson, or what went wrong. */
  text: string;
  /** For a mistake: what to do instead ('' when not said). */
  fix: string;
  /** Who wrote it first. */
  by: 'owner' | 'sara';
  /** How often it came up (1 when written). */
  seen: number;
  /** Pinned lines always go into her prompt, first. */
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export class LessonError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const SCHEMA = defineSchema('project-lessons', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS project_lessons (
    id INTEGER PRIMARY KEY AUTOINCREMENT, workspace TEXT NOT NULL, path TEXT NOT NULL, kind TEXT NOT NULL,
    text TEXT NOT NULL, fix TEXT NOT NULL DEFAULT '', by_who TEXT NOT NULL DEFAULT 'owner', seen INTEGER NOT NULL DEFAULT 1,
    pinned INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS project_lessons_key ON project_lessons (workspace, path);`);
});

const clean = (v: unknown, n: number): string => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const same = (a: string, b: string): boolean => a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() === b.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

type Row = Record<string, unknown>;
const toLesson = (r: Row): ProjectLesson => ({
  id: Number(r.id),
  workspace: String(r.workspace),
  path: String(r.path),
  kind: r.kind === 'mistake' ? 'mistake' : 'lesson',
  text: String(r.text),
  fix: String(r.fix ?? ''),
  by: r.by_who === 'sara' ? 'sara' : 'owner',
  seen: Number(r.seen) || 1,
  pinned: Number(r.pinned) === 1,
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});

export class ProjectLessons {
  readonly #db: DatabaseSync;
  readonly #now: () => Date;

  constructor(db: DatabaseSync, now: () => Date = () => new Date()) {
    this.#db = db;
    this.#now = now;
    ensureSchema(db, SCHEMA);
  }

  /** One project's list: pinned first, then mistakes, then the most-seen, then the newest. */
  list(workspace: string, path: string): ProjectLesson[] {
    return (this.#db.prepare("SELECT * FROM project_lessons WHERE workspace = ? AND path = ? ORDER BY pinned DESC, kind = 'mistake' DESC, seen DESC, id DESC").all(workspace, path) as Row[]).map(toLesson);
  }

  get(id: number): ProjectLesson | undefined {
    const r = this.#db.prepare('SELECT * FROM project_lessons WHERE id = ?').get(id) as Row | undefined;
    return r ? toLesson(r) : undefined;
  }

  /** Adds a line; the same text again (same kind) counts "seen" up instead, and a new fix replaces an empty one. */
  add(workspace: string, path: string, v: { kind?: unknown; text?: unknown; fix?: unknown }, by: 'owner' | 'sara'): { lesson: ProjectLesson; again: boolean } {
    const kind: LessonKind = v.kind === 'mistake' ? 'mistake' : 'lesson';
    const text = clean(v.text, LESSONS.textChars);
    const fix = kind === 'mistake' ? clean(v.fix, LESSONS.fixChars) : '';
    if (!text) throw new LessonError(400, en('Write the lesson or the mistake.'));
    const at = this.#now().toISOString();
    const dup = this.list(workspace, path).find((l) => l.kind === kind && same(l.text, text));
    if (dup) {
      this.#db.prepare('UPDATE project_lessons SET seen = seen + 1, fix = CASE WHEN ? <> \'\' THEN ? ELSE fix END, updated_at = ? WHERE id = ?').run(fix, fix, at, dup.id);
      return { lesson: this.get(dup.id)!, again: true };
    }
    const id = Number(this.#db.prepare('INSERT INTO project_lessons (workspace, path, kind, text, fix, by_who, seen, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?)').run(workspace, path, kind, text, fix, by, at, at).lastInsertRowid);
    // Keep the list short: the least-seen unpinned lines go first.
    const all = this.list(workspace, path);
    if (all.length > LESSONS.perProject) {
      const drop = all.filter((l) => !l.pinned && l.id !== id).sort((a, b) => a.seen - b.seen || a.id - b.id).slice(0, all.length - LESSONS.perProject);
      for (const l of drop) this.#db.prepare('DELETE FROM project_lessons WHERE id = ?').run(l.id);
    }
    return { lesson: this.get(id)!, again: false };
  }

  /** Edits a line (text, fix, kind, pinned). */
  update(id: number, v: { kind?: unknown; text?: unknown; fix?: unknown; pinned?: unknown }): ProjectLesson {
    const cur = this.get(id);
    if (!cur) throw new LessonError(404, en('That lesson is gone.'));
    const kind: LessonKind = v.kind === undefined ? cur.kind : v.kind === 'mistake' ? 'mistake' : 'lesson';
    const text = v.text === undefined ? cur.text : clean(v.text, LESSONS.textChars);
    if (!text) throw new LessonError(400, en('Write the lesson or the mistake.'));
    const fix = kind === 'mistake' ? (v.fix === undefined ? cur.fix : clean(v.fix, LESSONS.fixChars)) : '';
    const pinned = v.pinned === undefined ? cur.pinned : v.pinned === true;
    this.#db.prepare('UPDATE project_lessons SET kind = ?, text = ?, fix = ?, pinned = ?, updated_at = ? WHERE id = ?').run(kind, text, fix, pinned ? 1 : 0, this.#now().toISOString(), id);
    return this.get(id)!;
  }

  remove(id: number): boolean {
    return this.#db.prepare('DELETE FROM project_lessons WHERE id = ?').run(id).changes > 0;
  }
}

/** Her prompt's lines for one project (pinned, mistakes and the most-seen first; at most LESSONS.inPrompt). */
export function lessonsSection(list: readonly ProjectLesson[]): string {
  if (!list.length) return '';
  const lines = list.slice(0, LESSONS.inPrompt).map((l) => {
    const seen = l.seen > 1 ? ` (came up ${l.seen} times)` : '';
    return l.kind === 'mistake' ? `- Mistake to avoid: ${l.text}${l.fix ? ` Instead: ${l.fix}` : ''}${seen}` : `- Lesson: ${l.text}${seen}`;
  });
  return `Lessons for this project (follow them; don't repeat these mistakes):\n${lines.join('\n')}`;
}
