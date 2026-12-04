// T212 W7 (Noetrel 4.0.0): host a project's website on this server, at /ws/<name>/ (the address this
// server already has: his own server, or noetrel.com when this server answers there). Publishing copies
// the site as it is now into the data folder (later edits stay private until he publishes again) and
// only happens after his OK on an approval card (src/routes/project-ease.ts); taking it down needs no
// OK. Nothing paid, nothing outside this server. Off in a household member's space and on the demo.
// The pages are served read-only with no script allowed (src/routes/project-public.ts).
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from './chat.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';
import { siteSlug } from './project-blog.ts';
import { MARKER, siteFileIn, siteState } from './project-site.ts';

export interface HostedSite {
  projectId: number;
  name: string;
  /** The path on this server, /ws/<name>/ */
  path: string;
  publishedAt: string;
}
export class HostError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const SCHEMA = defineSchema('project-site-host', 1, (db) => {
  db.exec('CREATE TABLE IF NOT EXISTS site_hosted (project_id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, published_at TEXT NOT NULL)');
});
const db = (app: AppContext): DatabaseSync => {
  ensureSchema(app.store.db, SCHEMA);
  return app.store.db;
};
const hostDir = (app: AppContext, name: string) => join(app.dataDir, 'hosted-sites', name);
const view = (r: { project_id: number; name: string; published_at: string }): HostedSite => ({ projectId: r.project_id, name: r.name, path: `/ws/${r.name}/`, publishedAt: r.published_at });

/** The hosted copy of a project's site, if it is up. */
export function hostedSite(app: AppContext, projectId: number): HostedSite | undefined {
  const r = db(app).prepare('SELECT * FROM site_hosted WHERE project_id = ?').get(projectId) as { project_id: number; name: string; published_at: string } | undefined;
  return r ? view(r) : undefined;
}

/** A free address name for the project (its own name when free). */
export function hostName(app: AppContext, projectId: number, want: string): string {
  const cur = hostedSite(app, projectId);
  if (cur) return cur.name;
  const base = siteSlug(want).slice(0, 40);
  let n = base;
  for (let i = 2; db(app).prepare('SELECT 1 FROM site_hosted WHERE name = ?').get(n); i++) n = `${base}-${i}`;
  return n;
}

/** Checks that there is a site to publish (before the approval card is made). */
export function hostCheck(app: AppContext, projectId: number): { files: number } {
  if (app.member || app.demo) throw new HostError(403, 'Only the owner of this server can publish a website here.');
  const st = siteState(app, projectId);
  if (!st) throw new HostError(409, 'Make the website first.');
  return { files: st.files.length };
}

/** Publishes the site as it is now (runs only after his OK). */
export function hostPublish(app: AppContext, projectId: number, want: string): HostedSite {
  hostCheck(app, projectId);
  const st = siteState(app, projectId)!;
  const name = hostName(app, projectId, want);
  const dir = hostDir(app, name);
  const tmp = `${dir}.new`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(join(app.dataDir, 'hosted-sites'), { recursive: true });
  cpSync(st.dir, tmp, { recursive: true, filter: (src) => !src.endsWith(MARKER) });
  rmSync(dir, { recursive: true, force: true });
  cpSync(tmp, dir, { recursive: true });
  rmSync(tmp, { recursive: true, force: true });
  const at = app.now().toISOString();
  db(app).prepare('INSERT INTO site_hosted (project_id, name, published_at) VALUES (?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET published_at = excluded.published_at').run(projectId, name, at);
  return hostedSite(app, projectId)!;
}

/** Takes the hosted copy down (no OK needed). */
export function hostStop(app: AppContext, projectId: number): boolean {
  const cur = hostedSite(app, projectId);
  if (!cur) return false;
  rmSync(hostDir(app, cur.name), { recursive: true, force: true });
  db(app).prepare('DELETE FROM site_hosted WHERE project_id = ?').run(projectId);
  return true;
}

/** One file of a hosted site, for /ws/<name>/<path> (undefined: not hosted, or no such file). */
export function hostedFile(app: AppContext, name: string, path: string): { type: string; data: Buffer } | undefined {
  if (!/^[a-z0-9-]{1,60}$/.test(name)) return undefined;
  const r = db(app).prepare('SELECT 1 FROM site_hosted WHERE name = ?').get(name);
  const dir = hostDir(app, name);
  if (!r || !existsSync(dir)) return undefined;
  return siteFileIn(dir, path);
}
