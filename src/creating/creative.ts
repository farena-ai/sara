// T207 item 20 (docs/CREATING.md "Creative projects"): a song, a painting series, a story or a video
// as a project of its kind, with its pieces moving from idea to draft to finished, and versions of each
// piece. Built on the board (src/board.ts), not beside it: a creative project IS a board of your own
// with three columns (Idea → To do, Draft → Doing, Finished → Done), each piece is a card (a Planner
// task), so it also shows on the Board and in the Planner. What this adds: the project's kind, and a
// list of versions per card, each pointing at a file that already exists (something she made, from
// "Everything she made", or a file in the Library: an upload, a picture, a recording).
//
// Tables (additive, the space's own store.db): creative_projects, card_versions.
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from '../chat.ts';
import { type BoardStore, boardFor, type Card, type ColumnRole } from '../board.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import { en } from '../i18n.ts';
import { creationLink, creationsFor } from './creations.ts';

export const CREATIVE_KINDS = ['music', 'art', 'writing', 'video'] as const;
export type CreativeKind = (typeof CREATIVE_KINDS)[number];
export const STAGES = ['idea', 'draft', 'finished'] as const;
export type Stage = (typeof STAGES)[number];
/** The stage's column on the board (its role, which the board and her card tools understand). */
export const STAGE_ROLE: Record<Stage, ColumnRole> = { idea: 'todo', draft: 'doing', finished: 'done' };
/** The creative board template: the three columns a new creative project's board starts with. */
export const CREATIVE_COLUMNS: readonly { name: string; role: ColumnRole }[] = [
  { name: 'Idea', role: 'todo' },
  { name: 'Draft', role: 'doing' },
  { name: 'Finished', role: 'done' },
];
export const CREATIVE = { maxProjects: 100, maxVersions: 50, note: 300 } as const;

export interface CreativeProject {
  boardId: number;
  name: string;
  kind: CreativeKind;
  createdAt: string;
  /** Pieces per stage. */
  counts: Record<Stage, number>;
}
export interface PieceVersion {
  id: number;
  taskId: number;
  /** 1, 2, 3… in the order they were added. */
  version: number;
  /** "creation:<id>" or "library:<id>". */
  ref: string;
  note: string;
  createdAt: string;
  /** Where the page shows or downloads it. */
  preview?: string;
  open?: string;
  name?: string;
}
export interface Piece {
  id: number;
  title: string;
  notes: string;
  stage: Stage;
  versions: PieceVersion[];
}

const SCHEMA = defineSchema('creative', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS creative_projects (board_id INTEGER PRIMARY KEY, kind TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS card_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL, ref TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS card_versions_task ON card_versions(task_id, id);`);
});

export class CreativeError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type Row = Record<string, unknown>;

export class CreativeProjects {
  readonly #app: AppContext;
  readonly #db: DatabaseSync;
  readonly #board: BoardStore;

  constructor(app: AppContext) {
    if (!app.planner) throw new CreativeError(404, en('The Planner isn’t available here.'));
    this.#app = app;
    this.#db = app.store.db;
    this.#board = app.board ?? boardFor(app.planner);
    ensureSchema(this.#db, SCHEMA);
  }

  #stageOf(boardId: number, columnId: number): Stage {
    const role = this.#board.columns(boardId).find((c) => c.id === columnId)?.role;
    return role === 'done' ? 'finished' : role === 'doing' || role === 'waiting' || role === 'other' ? 'draft' : 'idea';
  }

  list(): CreativeProject[] {
    const out: CreativeProject[] = [];
    for (const r of this.#db.prepare('SELECT * FROM creative_projects ORDER BY created_at DESC').all() as Row[]) {
      const board = this.#board.board(Number(r.board_id));
      if (!board) continue;
      const counts: Record<Stage, number> = { idea: 0, draft: 0, finished: 0 };
      for (const c of this.#board.view(board.id)?.cards ?? []) counts[this.#stageOf(board.id, c.columnId)]++;
      out.push({ boardId: board.id, name: board.name, kind: String(r.kind) as CreativeKind, createdAt: String(r.created_at), counts });
    }
    return out;
  }

  get(boardId: number): CreativeProject | undefined {
    return this.list().find((p) => p.boardId === boardId);
  }

  #must(boardId: number): CreativeProject {
    const p = this.get(boardId);
    if (!p) throw new CreativeError(404, en('That creative project isn’t here.'));
    return p;
  }

  /** A new creative project: a board of its own made from the creative template. */
  create(name: string, kind: string): CreativeProject {
    if (!(CREATIVE_KINDS as readonly string[]).includes(kind)) throw new CreativeError(400, en('Pick music, art, writing or video.'));
    if (this.list().length >= CREATIVE.maxProjects) throw new CreativeError(409, en('That’s the most creative projects this keeps.'));
    let board;
    try {
      board = this.#board.createBoard(name, CREATIVE_COLUMNS);
    } catch (err) {
      throw new CreativeError(400, (err as Error).message);
    }
    this.#db.prepare('INSERT INTO creative_projects (board_id, kind, created_at) VALUES (?, ?, ?)').run(board.id, kind, this.#app.now().toISOString());
    return this.get(board.id)!;
  }

  /** Stops being a creative project; `board` also deletes its board (its pieces go back to the to-do list). */
  remove(boardId: number, o: { board?: boolean } = {}): boolean {
    const gone = this.#db.prepare('DELETE FROM creative_projects WHERE board_id = ?').run(boardId).changes > 0;
    if (gone && o.board) this.#board.deleteBoard(boardId);
    return gone;
  }

  /** The project with its pieces by stage, each with its versions. */
  view(boardId: number): { project: CreativeProject; pieces: Piece[] } {
    const project = this.#must(boardId);
    const v = this.#board.view(boardId)!;
    const pieces = v.cards.map((c: Card) => ({ id: c.id, title: c.title, notes: c.notes, stage: this.#stageOf(boardId, c.columnId), versions: this.versions(c.id) }));
    return { project, pieces };
  }

  #piece(taskId: number): Card {
    const c = this.#board.card(taskId);
    if (!c || !this.get(c.boardId)) throw new CreativeError(404, en('That piece isn’t in a creative project.'));
    return c;
  }

  addPiece(boardId: number, title: string, stage: string = 'idea', who = 'me'): Piece {
    this.#must(boardId);
    const s = (STAGES as readonly string[]).includes(stage) ? (stage as Stage) : 'idea';
    let card: Card;
    try {
      card = this.#board.addCard(boardId, { title, columnId: this.#board.roleColumn(boardId, STAGE_ROLE[s]).id }, who);
    } catch (err) {
      throw new CreativeError(400, (err as Error).message);
    }
    return { id: card.id, title: card.title, notes: card.notes, stage: s, versions: [] };
  }

  /** Moves a piece to idea, draft or finished. */
  move(taskId: number, stage: string, who = 'me'): Piece {
    const c = this.#piece(taskId);
    if (!(STAGES as readonly string[]).includes(stage)) throw new CreativeError(400, en('Pick idea, draft or finished.'));
    const moved = this.#board.moveToRole(c.id, STAGE_ROLE[stage as Stage], who);
    return { id: moved.id, title: moved.title, notes: moved.notes, stage: stage as Stage, versions: this.versions(moved.id) };
  }

  versions(taskId: number): PieceVersion[] {
    const rows = this.#db.prepare('SELECT * FROM card_versions WHERE task_id = ? ORDER BY id').all(taskId) as Row[];
    return rows.map((r, i) => ({ id: Number(r.id), taskId, version: i + 1, ref: String(r.ref), note: String(r.note), createdAt: String(r.created_at), ...this.#where(String(r.ref)) }));
  }

  #where(ref: string): { preview?: string; open?: string; name?: string } {
    const cre = /^creation:(\d+)$/.exec(ref);
    if (cre) {
      const c = creationsFor(this.#app).get(Number(cre[1]));
      if (!c) return {};
      const l = creationLink(c);
      return { ...(l.preview ? { preview: l.preview } : {}), ...(l.open ? { open: l.open } : {}), name: c.title || c.prompt.slice(0, 80) };
    }
    const lib = /^library:(\d+)$/.exec(ref);
    if (lib) {
      const d = this.#app.library?.get(Number(lib[1]));
      if (!d) return {};
      const pic = /\.(png|jpe?g|webp|gif)$/i.test(d.name);
      return { open: `/api/library/${d.id}/file`, ...(pic ? { preview: `/api/library/${d.id}/file` } : {}), name: d.title || d.name };
    }
    return {};
  }

  /** A new version of a piece: something she made (`creationId`) or a Library file (`libraryId`). */
  addVersion(taskId: number, v: { creationId?: number; libraryId?: number; note?: string }): PieceVersion {
    this.#piece(taskId);
    let ref: string;
    if (v.creationId) {
      if (!creationsFor(this.#app).get(Number(v.creationId))) throw new CreativeError(404, en('That one isn’t in Everything she made any more.'));
      ref = `creation:${Number(v.creationId)}`;
    } else if (v.libraryId) {
      if (!this.#app.library?.get(Number(v.libraryId))) throw new CreativeError(404, en('That file isn’t in the Library.'));
      ref = `library:${Number(v.libraryId)}`;
    } else throw new CreativeError(400, en('Pick something she made or add a file.'));
    if (this.versions(taskId).length >= CREATIVE.maxVersions) throw new CreativeError(409, en('That’s the most versions one piece keeps.'));
    const note = String(v.note ?? '').replace(/\s+/g, ' ').trim().slice(0, CREATIVE.note);
    const id = Number(this.#db.prepare('INSERT INTO card_versions (task_id, ref, note, created_at) VALUES (?, ?, ?, ?)').run(taskId, ref, note, this.#app.now().toISOString()).lastInsertRowid);
    this.#board.log(taskId, 'me', 'edited', { version: ref });
    return this.versions(taskId).find((x) => x.id === id)!;
  }

  removeVersion(id: number): boolean {
    return this.#db.prepare('DELETE FROM card_versions WHERE id = ?').run(id).changes > 0;
  }

  /** Short text for her tool. */
  text(boardId?: number): string {
    if (boardId === undefined) {
      const list = this.list();
      if (!list.length) return 'No creative projects yet.';
      return list.map((p) => `#${p.boardId} ${p.name} (${p.kind}): ${p.counts.idea} idea, ${p.counts.draft} draft, ${p.counts.finished} finished`).join('\n');
    }
    const { project, pieces } = this.view(boardId);
    const lines = [`#${project.boardId} ${project.name} (${project.kind})`];
    for (const s of STAGES) {
      const here = pieces.filter((p) => p.stage === s);
      lines.push(`${s}: ${here.length ? here.map((p) => `[${p.id}] ${p.title}${p.versions.length ? ` (${p.versions.length} versions)` : ''}`).join('; ') : '-'}`);
    }
    return lines.join('\n');
  }
}

const STORES = new WeakMap<object, CreativeProjects>();
export function creativeFor(app: AppContext): CreativeProjects {
  let s = STORES.get(app.store.db);
  if (!s) STORES.set(app.store.db, (s = new CreativeProjects(app)));
  return s;
}
