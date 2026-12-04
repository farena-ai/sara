// T212 W7 (Noetrel 4.0.0): the website builder's blog and pages. Each project's site (src/project-site.ts)
// can have blog posts (dated, draft or published; the site gets blog.html, one page per post and an
// Atom feed) and pages of its own (About, Pricing, Contact…, written by the owner or by her in chat).
// "Pages from the brief" adds an About page and a Roadmap page made from the project brief. Drafts
// never reach the site; publishing the site somewhere is a separate step that asks first
// (src/project-site-host.ts, or a Shipping deploy target). Plain Markdown, rendered escaped.
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from './chat.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';

export const BLOG = { posts: 200, pages: 20, title: 120, body: 100_000 } as const;
export type SiteItemKind = 'post' | 'page';
export interface SiteItem {
  id: number;
  projectId: number;
  kind: SiteItemKind;
  slug: string;
  title: string;
  body: string;
  status: 'draft' | 'published';
  /** The post's date (YYYY-MM-DD), set when it is first published. */
  date: string | null;
  createdAt: string;
  updatedAt: string;
}
export class BlogError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const SCHEMA = defineSchema('project-blog', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS site_items (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, kind TEXT NOT NULL, slug TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft', date TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS site_items_project ON site_items (project_id, kind, id);
CREATE TABLE IF NOT EXISTS site_opts (project_id INTEGER PRIMARY KEY, brief_pages INTEGER NOT NULL DEFAULT 1);`);
});
const db = (app: AppContext): DatabaseSync => {
  ensureSchema(app.store.db, SCHEMA);
  return app.store.db;
};

/** Words that the site uses for its own files (a page may not take one). */
const RESERVED = new Set(['index', 'docs', 'blog', 'feed', 'about', 'roadmap']);
export const siteSlug = (s: string): string => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'page';
const clip = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const body = (v: unknown) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').slice(0, BLOG.body);

interface Row {
  id: number;
  project_id: number;
  kind: SiteItemKind;
  slug: string;
  title: string;
  body: string;
  status: 'draft' | 'published';
  date: string | null;
  created_at: string;
  updated_at: string;
}
const item = (r: Row): SiteItem => ({ id: r.id, projectId: r.project_id, kind: r.kind, slug: r.slug, title: r.title, body: r.body, status: r.status, date: r.date, createdAt: r.created_at, updatedAt: r.updated_at });

export class ProjectBlog {
  readonly #app: AppContext;
  constructor(app: AppContext) {
    this.#app = app;
  }
  #db() {
    return db(this.#app);
  }
  #now() {
    return this.#app.now().toISOString();
  }
  /** Posts newest first (by date, drafts first), then pages by title. */
  list(projectId: number, kind?: SiteItemKind): SiteItem[] {
    const rows = this.#db().prepare('SELECT * FROM site_items WHERE project_id = ? ORDER BY id DESC').all(projectId) as unknown as Row[];
    return rows
      .map(item)
      .filter((x) => !kind || x.kind === kind)
      .sort((a, b) => (a.kind !== b.kind ? (a.kind === 'post' ? -1 : 1) : a.kind === 'post' ? String(b.date ?? '9999').localeCompare(String(a.date ?? '9999')) || b.id - a.id : a.title.localeCompare(b.title)));
  }
  published(projectId: number, kind: SiteItemKind): SiteItem[] {
    return this.list(projectId, kind).filter((x) => x.status === 'published');
  }
  get(projectId: number, id: number): SiteItem {
    const r = this.#db().prepare('SELECT * FROM site_items WHERE id = ? AND project_id = ?').get(id, projectId) as Row | undefined;
    if (!r) throw new BlogError(404, 'That post or page is not here.');
    return item(r);
  }
  #uniqueSlug(projectId: number, kind: SiteItemKind, want: string, except?: number): string {
    const base = siteSlug(want);
    const taken = new Set(this.list(projectId, kind).filter((x) => x.id !== except).map((x) => x.slug));
    let s = kind === 'page' && RESERVED.has(base) ? `${base}-page` : base;
    for (let n = 2; taken.has(s); n++) s = `${base}-${n}`;
    return s;
  }
  add(projectId: number, v: { kind?: unknown; title?: unknown; body?: unknown; publish?: unknown }): SiteItem {
    const kind: SiteItemKind = v.kind === 'page' ? 'page' : 'post';
    const title = clip(v.title, BLOG.title);
    if (!title) throw new BlogError(400, 'Give it a title.');
    if (this.list(projectId, kind).length >= (kind === 'post' ? BLOG.posts : BLOG.pages)) throw new BlogError(409, kind === 'post' ? 'This site has as many posts as it can hold. Remove an old one first.' : 'This site has as many pages as it can hold. Remove one first.');
    const now = this.#now();
    const pub = v.publish === true;
    const r = this.#db().prepare('INSERT INTO site_items (project_id, kind, slug, title, body, status, date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(projectId, kind, this.#uniqueSlug(projectId, kind, title), title, body(v.body), pub ? 'published' : 'draft', pub ? now.slice(0, 10) : null, now, now);
    return this.get(projectId, Number(r.lastInsertRowid));
  }
  edit(projectId: number, id: number, v: { title?: unknown; body?: unknown; date?: unknown }): SiteItem {
    const cur = this.get(projectId, id);
    const title = v.title === undefined ? cur.title : clip(v.title, BLOG.title);
    if (!title) throw new BlogError(400, 'Give it a title.');
    const date = typeof v.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.date) ? v.date : cur.date;
    const slug = title === cur.title ? cur.slug : this.#uniqueSlug(projectId, cur.kind, title, id);
    this.#db().prepare('UPDATE site_items SET title = ?, slug = ?, body = ?, date = ?, updated_at = ? WHERE id = ?').run(title, slug, v.body === undefined ? cur.body : body(v.body), date, this.#now(), id);
    return this.get(projectId, id);
  }
  publish(projectId: number, id: number, on: boolean): SiteItem {
    const cur = this.get(projectId, id);
    if (on && !cur.body.trim()) throw new BlogError(400, 'Write something in it first.');
    this.#db().prepare('UPDATE site_items SET status = ?, date = ?, updated_at = ? WHERE id = ?').run(on ? 'published' : 'draft', on ? (cur.date ?? this.#now().slice(0, 10)) : cur.date, this.#now(), id);
    return this.get(projectId, id);
  }
  remove(projectId: number, id: number): void {
    this.get(projectId, id);
    this.#db().prepare('DELETE FROM site_items WHERE id = ?').run(id);
  }
  /** "Pages from the brief" (About and Roadmap), on by default. */
  briefPages(projectId: number): boolean {
    const r = this.#db().prepare('SELECT brief_pages FROM site_opts WHERE project_id = ?').get(projectId) as { brief_pages: number } | undefined;
    return r ? Boolean(r.brief_pages) : true;
  }
  setBriefPages(projectId: number, on: boolean): boolean {
    this.#db().prepare('INSERT INTO site_opts (project_id, brief_pages) VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET brief_pages = excluded.brief_pages').run(projectId, on ? 1 : 0);
    return on;
  }
}

export const blogFor = (app: AppContext): ProjectBlog => new ProjectBlog(app);
