// T207 item 23 (docs/CREATING.md "Thinking board"): a mind map / whiteboard. Boards of ideas (nodes) and
// links between them; the owner drags them around on the page (or moves them with the keyboard), she
// adds and links nodes from the chat (her thinking_board tool). "Turn into" hands the ideas to the
// systems that already exist, never a copy of one:
//   plan   one Planner to-do per idea, in the board's order
//   goal   a long goal (src/long-goals.ts) named after the main idea, its milestones the ideas linked to it
//   board  a board of its own (src/board.ts) with one card per idea in To do
//
// Tables (additive, the space's own store.db): think_boards, think_nodes, think_links.
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from '../chat.ts';
import { boardFor } from '../board.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import { en } from '../i18n.ts';

export const THINK = { boards: 50, nodes: 200, links: 400, text: 200, note: 1000, title: 80, size: 4000 } as const;
export const NODE_COLORS = ['none', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'gray'] as const;
export type NodeColor = (typeof NODE_COLORS)[number];
export const TURN_INTO = ['plan', 'goal', 'board'] as const;
export type TurnInto = (typeof TURN_INTO)[number];

export interface ThinkBoard {
  id: number;
  title: string;
  nodes: number;
  createdAt: string;
  updatedAt: string;
}
export interface ThinkNode {
  id: number;
  boardId: number;
  text: string;
  note: string;
  x: number;
  y: number;
  color: NodeColor;
  by: 'me' | 'sara';
}
export interface ThinkLink {
  id: number;
  boardId: number;
  from: number;
  to: number;
  label: string;
}

const SCHEMA = defineSchema('thinking', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS think_boards (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, root INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS think_nodes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, board_id INTEGER NOT NULL, text TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
    x REAL NOT NULL, y REAL NOT NULL, color TEXT NOT NULL DEFAULT 'none', by TEXT NOT NULL DEFAULT 'me', created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS think_nodes_board ON think_nodes(board_id, id);
  CREATE TABLE IF NOT EXISTS think_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT, board_id INTEGER NOT NULL, a INTEGER NOT NULL, b INTEGER NOT NULL, label TEXT NOT NULL DEFAULT '');
  CREATE INDEX IF NOT EXISTS think_links_board ON think_links(board_id);`);
});

export class ThinkError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type Row = Record<string, unknown>;
const line = (s: unknown, max: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const clampXY = (n: unknown, d: number) => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.max(0, Math.min(THINK.size, Math.round(v))) : d;
};
const toNode = (r: Row): ThinkNode => ({ id: Number(r.id), boardId: Number(r.board_id), text: String(r.text), note: String(r.note ?? ''), x: Number(r.x), y: Number(r.y), color: (NODE_COLORS as readonly string[]).includes(String(r.color)) ? (String(r.color) as NodeColor) : 'none', by: r.by === 'sara' ? 'sara' : 'me' });
const toLink = (r: Row): ThinkLink => ({ id: Number(r.id), boardId: Number(r.board_id), from: Number(r.a), to: Number(r.b), label: String(r.label ?? '') });

export class ThinkingBoards {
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
  #touch(boardId: number): void {
    this.#db.prepare('UPDATE think_boards SET updated_at = ? WHERE id = ?').run(this.#iso(), boardId);
  }

  boards(): ThinkBoard[] {
    return (this.#db.prepare('SELECT b.*, (SELECT COUNT(*) FROM think_nodes n WHERE n.board_id = b.id) AS n FROM think_boards b ORDER BY b.updated_at DESC').all() as Row[]).map((r) => ({ id: Number(r.id), title: String(r.title), nodes: Number(r.n), createdAt: String(r.created_at), updatedAt: String(r.updated_at) }));
  }

  board(id: number): ThinkBoard | undefined {
    return this.boards().find((b) => b.id === id);
  }

  #must(id: number): ThinkBoard {
    const b = this.board(id);
    if (!b) throw new ThinkError(404, en('That thinking board isn’t here.'));
    return b;
  }

  /** A new board, with its main idea in the middle (the title, unless another is given). */
  create(title: string, center?: string, by: 'me' | 'sara' = 'me'): { board: ThinkBoard; nodes: ThinkNode[]; links: ThinkLink[] } {
    const t = line(title, THINK.title);
    if (!t) throw new ThinkError(400, en('Give the board a name.'));
    if (this.boards().length >= THINK.boards) throw new ThinkError(409, en('That’s the most thinking boards this keeps.'));
    const iso = this.#iso();
    const id = Number(this.#db.prepare('INSERT INTO think_boards (title, created_at, updated_at) VALUES (?, ?, ?)').run(t, iso, iso).lastInsertRowid);
    const root = this.addNode(id, { text: line(center, THINK.text) || t, x: THINK.size / 2, y: THINK.size / 2 }, by);
    this.#db.prepare('UPDATE think_boards SET root = ? WHERE id = ?').run(root.id, id);
    return this.view(id);
  }

  rename(id: number, title: string): ThinkBoard {
    this.#must(id);
    const t = line(title, THINK.title);
    if (!t) throw new ThinkError(400, en('Give the board a name.'));
    this.#db.prepare('UPDATE think_boards SET title = ?, updated_at = ? WHERE id = ?').run(t, this.#iso(), id);
    return this.board(id)!;
  }

  remove(id: number): boolean {
    this.#db.prepare('DELETE FROM think_links WHERE board_id = ?').run(id);
    this.#db.prepare('DELETE FROM think_nodes WHERE board_id = ?').run(id);
    return this.#db.prepare('DELETE FROM think_boards WHERE id = ?').run(id).changes > 0;
  }

  view(id: number): { board: ThinkBoard; nodes: ThinkNode[]; links: ThinkLink[] } {
    const board = this.#must(id);
    const nodes = (this.#db.prepare('SELECT * FROM think_nodes WHERE board_id = ? ORDER BY id').all(id) as Row[]).map(toNode);
    const links = (this.#db.prepare('SELECT * FROM think_links WHERE board_id = ? ORDER BY id').all(id) as Row[]).map(toLink);
    return { board, nodes, links };
  }

  node(id: number): ThinkNode | undefined {
    const r = this.#db.prepare('SELECT * FROM think_nodes WHERE id = ?').get(id) as Row | undefined;
    return r ? toNode(r) : undefined;
  }

  /** Finds a node on a board by its id or its words (her tool names nodes by their text). */
  find(boardId: number, which: unknown): ThinkNode | undefined {
    const nodes = this.view(boardId).nodes;
    const n = Number(which);
    if (Number.isInteger(n) && n > 0) return nodes.find((x) => x.id === n);
    const w = line(which, THINK.text).toLowerCase();
    if (!w) return undefined;
    return nodes.find((x) => x.text.toLowerCase() === w) ?? nodes.find((x) => x.text.toLowerCase().includes(w));
  }

  /**
   * Adds an idea. Without a place it goes on a ring around `near` (the idea it belongs to), else
   * around the middle, so ideas she adds from the chat don't land on top of each other.
   */
  addNode(boardId: number, n: { text: string; note?: string; x?: number; y?: number; color?: string; near?: number }, by: 'me' | 'sara' = 'me'): ThinkNode {
    this.#must(boardId);
    const text = line(n.text, THINK.text);
    if (!text) throw new ThinkError(400, en('Write the idea first.'));
    const count = Number((this.#db.prepare('SELECT COUNT(*) AS n FROM think_nodes WHERE board_id = ?').get(boardId) as Row).n);
    if (count >= THINK.nodes) throw new ThinkError(409, en('That’s the most ideas one board keeps.'));
    let x = n.x;
    let y = n.y;
    if (x === undefined || y === undefined) {
      const near = n.near ? this.node(n.near) : undefined;
      const cx = near?.x ?? THINK.size / 2;
      const cy = near?.y ?? THINK.size / 2;
      const around = near ? Number((this.#db.prepare('SELECT COUNT(*) AS n FROM think_links WHERE a = ? OR b = ?').get(near.id, near.id) as Row).n) : count;
      const ring = 1 + Math.floor(around / 8);
      const angle = ((around % 8) / 8) * Math.PI * 2 + ring * 0.4;
      x = cx + Math.cos(angle) * 220 * ring;
      y = cy + Math.sin(angle) * 150 * ring;
    }
    const color = (NODE_COLORS as readonly string[]).includes(String(n.color)) ? String(n.color) : 'none';
    const id = Number(this.#db.prepare('INSERT INTO think_nodes (board_id, text, note, x, y, color, by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(boardId, text, String(n.note ?? '').trim().slice(0, THINK.note), clampXY(x, THINK.size / 2), clampXY(y, THINK.size / 2), color, by, this.#iso()).lastInsertRowid);
    if (n.near && this.node(n.near)?.boardId === boardId) this.link(boardId, n.near, id);
    this.#touch(boardId);
    return this.node(id)!;
  }

  updateNode(id: number, patch: { text?: string; note?: string; x?: number; y?: number; color?: string }): ThinkNode {
    const cur = this.node(id);
    if (!cur) throw new ThinkError(404, en('That idea isn’t on the board any more.'));
    const text = patch.text !== undefined ? line(patch.text, THINK.text) : cur.text;
    if (!text) throw new ThinkError(400, en('Write the idea first.'));
    const color = patch.color !== undefined && (NODE_COLORS as readonly string[]).includes(patch.color) ? patch.color : cur.color;
    this.#db.prepare('UPDATE think_nodes SET text = ?, note = ?, x = ?, y = ?, color = ? WHERE id = ?').run(text, patch.note !== undefined ? String(patch.note).trim().slice(0, THINK.note) : cur.note, clampXY(patch.x, cur.x), clampXY(patch.y, cur.y), color, id);
    this.#touch(cur.boardId);
    return this.node(id)!;
  }

  removeNode(id: number): boolean {
    const cur = this.node(id);
    if (!cur) return false;
    this.#db.prepare('DELETE FROM think_links WHERE a = ? OR b = ?').run(id, id);
    this.#db.prepare('DELETE FROM think_nodes WHERE id = ?').run(id);
    this.#touch(cur.boardId);
    return true;
  }

  /** Links two ideas of one board (once; a second link between the same two changes its label). */
  link(boardId: number, from: number, to: number, label = ''): ThinkLink {
    const a = this.node(from);
    const b = this.node(to);
    if (!a || !b || a.boardId !== boardId || b.boardId !== boardId) throw new ThinkError(404, en('Both ideas must be on this board.'));
    if (from === to) throw new ThinkError(400, en('Pick two different ideas.'));
    const l = line(label, 60);
    const old = this.#db.prepare('SELECT * FROM think_links WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)').get(from, to, to, from) as Row | undefined;
    if (old) {
      this.#db.prepare('UPDATE think_links SET label = ? WHERE id = ?').run(l, Number(old.id));
      return toLink({ ...old, label: l });
    }
    const n = Number((this.#db.prepare('SELECT COUNT(*) AS n FROM think_links WHERE board_id = ?').get(boardId) as Row).n);
    if (n >= THINK.links) throw new ThinkError(409, en('That’s the most links one board keeps.'));
    const id = Number(this.#db.prepare('INSERT INTO think_links (board_id, a, b, label) VALUES (?, ?, ?, ?)').run(boardId, from, to, l).lastInsertRowid);
    this.#touch(boardId);
    return toLink(this.#db.prepare('SELECT * FROM think_links WHERE id = ?').get(id) as Row);
  }

  unlink(id: number): boolean {
    return this.#db.prepare('DELETE FROM think_links WHERE id = ?').run(id).changes > 0;
  }

  /**
   * The ideas in reading order: the main idea and then outwards,
   * nearest first (breadth first), then any idea not linked to it.
   */
  ordered(boardId: number): { root: ThinkNode | undefined; order: ThinkNode[]; children: ThinkNode[] } {
    const { nodes, links } = this.view(boardId);
    if (!nodes.length) return { root: undefined, order: [], children: [] };
    // The idea the board started with (its middle); when that one was removed, the most linked one.
    const deg = new Map<number, number>();
    for (const l of links) for (const k of [l.from, l.to]) deg.set(k, (deg.get(k) ?? 0) + 1);
    const first = this.#db.prepare('SELECT root FROM think_boards WHERE id = ?').get(boardId) as Row | undefined;
    const root = nodes.find((n) => n.id === Number(first?.root)) ?? [...nodes].sort((a, b) => (deg.get(b.id) ?? 0) - (deg.get(a.id) ?? 0) || a.id - b.id)[0];
    const seen = new Set([root.id]);
    const order = [root];
    const queue = [root.id];
    while (queue.length) {
      const at = queue.shift()!;
      for (const l of links) {
        const other = l.from === at ? l.to : l.to === at ? l.from : 0;
        if (other && !seen.has(other)) {
          seen.add(other);
          order.push(nodes.find((n) => n.id === other)!);
          queue.push(other);
        }
      }
    }
    for (const n of nodes) if (!seen.has(n.id)) order.push(n);
    const children = links.filter((l) => l.from === root.id || l.to === root.id).map((l) => nodes.find((n) => n.id === (l.from === root.id ? l.to : l.from))!);
    return { root, order, children };
  }

  /** Hands the ideas to the Planner, Goals or the Board. Returns what was made (for the page and her tool). */
  turnInto(boardId: number, into: string, o: { conversationId?: string | null } = {}): { into: TurnInto; made: number; id?: number; text: string } {
    const b = this.#must(boardId);
    const { root, order, children } = this.ordered(boardId);
    if (!root) throw new ThinkError(409, en('The board has no ideas yet.'));
    if (into === 'plan') {
      const planner = this.#app.planner;
      if (!planner) throw new ThinkError(404, en('The Planner isn’t available here.'));
      const steps = order.filter((n) => n.id !== root.id || order.length === 1).slice(0, 50);
      for (const n of steps) planner.addTask({ title: n.text, notes: [n.note, `${b.title}`].filter(Boolean).join('\n\n'), project: null, conversationId: o.conversationId ?? null });
      return { into, made: steps.length, text: `${steps.length} to-dos added to the Planner from “${b.title}”.` };
    }
    if (into === 'goal') {
      const goals = this.#app.longGoals;
      if (!goals) throw new ThinkError(404, en('Goals aren’t available here.'));
      const steps = (children.length ? children : order.filter((n) => n.id !== root.id)).slice(0, 10);
      const g = goals.create({ title: root.text, milestones: steps.map((n) => ({ text: n.text })) }, { by: 'page', conversationId: o.conversationId ?? null });
      return { into, made: g.milestones.length, id: g.id, text: `Goal “${g.title}” set up with ${g.milestones.length} milestones.` };
    }
    if (into === 'board') {
      if (!this.#app.planner) throw new ThinkError(404, en('The Planner isn’t available here.'));
      const store = this.#app.board ?? boardFor(this.#app.planner);
      const board = store.createBoard(b.title);
      const steps = order.filter((n) => n.id !== root.id || order.length === 1).slice(0, 100);
      for (const n of steps) store.addCard(board.id, { title: n.text, notes: n.note });
      return { into, made: steps.length, id: board.id, text: `Board “${board.name}” made with ${steps.length} cards.` };
    }
    throw new ThinkError(400, en('Pick a plan, a goal or a board.'));
  }

  /** Short text for her tool: the board as an indented outline from the main idea. */
  text(boardId: number): string {
    const { board, nodes, links } = this.view(boardId);
    const { order } = this.ordered(boardId);
    const lines = [`Thinking board #${board.id} “${board.title}” (${nodes.length} ideas, ${links.length} links)`];
    for (const n of order) lines.push(`- [${n.id}] ${n.text}${n.note ? ` (note: ${n.note.slice(0, 120)})` : ''}`);
    for (const l of links) {
      const a = nodes.find((n) => n.id === l.from)?.text ?? '?';
      const b2 = nodes.find((n) => n.id === l.to)?.text ?? '?';
      lines.push(`  link: ${a} → ${b2}${l.label ? ` (${l.label})` : ''}`);
    }
    return lines.join('\n');
  }
}

const STORES = new WeakMap<object, ThinkingBoards>();
export function thinkingFor(app: AppContext): ThinkingBoards {
  let s = STORES.get(app.store.db);
  if (!s) STORES.set(app.store.db, (s = new ThinkingBoards(app)));
  return s;
}
