// T207 item 25 (docs/TODO_SYNC.md): two-way sync between the Planner's to-dos and Todoist, Notion,
// Obsidian and Linear. Not a second to-do list: each service is tied to one Planner project, its items
// are ordinary to-dos there (so the board, Today and her tools see them), and a small link table
// remembers which to-do is which item and how both looked after the last sync.
//
// Rules (owner, 2026-12-02):
// - Keys live in the encrypted vault (`todo-sync:<service>`), never in settings or the database.
// - The first sync is a preview: it writes nothing anywhere until the owner presses OK (or allows her
//   tool's card in chat). After that it runs on the reminder tick at a modest interval.
// - When both sides changed since the last sync, the newest change wins; the other version is kept in
//   the to-do's history (the board's card activity, `synced`).
// - Stop syncing leaves both sides exactly as they are (the next start shows a preview again). A to-do
//   deleted on one side is not deleted on the other: that pair is just no longer linked.
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { boardFor } from './board.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';
import { BRAND } from './identity.ts';
import { en, enf } from './i18n.ts';
import { netFetch } from './net-guard.ts';
import { zonedParts, zonedToUtc, type PlannerStore, type Task } from './planner.ts';
import {
  linearAdapter,
  linearTeams,
  notionAdapter,
  notionId,
  obsidianAdapter,
  SERVICE_NAMES,
  SYNC_SERVICES,
  SyncError,
  todoistAdapter,
  vaultFolder,
  inboxFile,
  type Adapter,
  type AdapterDeps,
  type FetchLike,
  type ItemFields,
  type RemoteItem,
  type SyncService,
} from './todo-sync-services.ts';

export { SYNC_SERVICES, SERVICE_NAMES, SyncError, type SyncService } from './todo-sync-services.ts';

export const SYNC_EVERY = [5, 10, 30, 60] as const;
export const DEFAULT_EVERY = 10;
/** A day with no time comes in at this hour (the same as MCP's add_task). */
const DAY_HOUR = 9;
/** At most this many single look-ups (items done or moved there) per run. */
const MAX_GETS = 200;
/** A pair whose to-do was done this long ago (and is not listed there any more) rests. */
const OLD_DONE_MS = 30 * 86_400_000;

export interface SyncCounts {
  broughtIn: number;
  sentOut: number;
  linked: number;
  updatedHere: number;
  updatedThere: number;
  conflicts: number;
  unlinked: number;
  failed: number;
}
/** What a sync did or (preview) would do: titles per kind. */
export interface SyncPlan {
  bringIn: string[];
  sendOut: string[];
  link: string[];
  updateHere: string[];
  updateThere: string[];
  conflicts: string[];
  unlink: string[];
  failed: string[];
}
export interface ServiceConfig {
  on: boolean;
  approved: boolean;
  project: string;
  everyMin: number;
  /** Notion: the database link; Obsidian: the vault folder; Linear: the team id (empty: the first team). */
  target: string;
  /** Obsidian: the note new to-dos go to. */
  file: string;
  account: string;
  lastRunAt: string;
  lastOkAt: string;
  lastError: string;
  last: (SyncCounts & { at: string }) | null;
}
export interface ServiceView extends ServiceConfig {
  service: SyncService;
  name: string;
  /** A key saved (Obsidian: a folder chosen). */
  connected: boolean;
  links: number;
  running: boolean;
}

const vaultKey = (s: SyncService) => `todo-sync:${s}`;
const defaults = (s: SyncService): ServiceConfig => ({ on: false, approved: false, project: SERVICE_NAMES[s], everyMin: DEFAULT_EVERY, target: '', file: s === 'obsidian' ? `${BRAND} tasks.md` : '', account: '', lastRunAt: '', lastOkAt: '', lastError: '', last: null });
export const isService = (v: unknown): v is SyncService => typeof v === 'string' && (SYNC_SERVICES as readonly string[]).includes(v);

/** D1: the sync's own tables, next to the planner's (versioned: src/db-schema.ts; no foreign keys, so no dependency). */
export const TODO_SYNC_SCHEMA = defineSchema(
  'todo-sync',
  1,
  (db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS todo_sync_services (service TEXT PRIMARY KEY, config TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS todo_sync_links (
  service TEXT NOT NULL, remote_id TEXT NOT NULL, task_id INTEGER NOT NULL,
  local_hash TEXT NOT NULL, remote_hash TEXT NOT NULL, at TEXT NOT NULL,
  PRIMARY KEY (service, remote_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS todo_sync_links_task ON todo_sync_links(service, task_id);`);
  });

// ------------------------------------------------------------------------------- the network (tests)

const BASES: Record<Exclude<SyncService, 'obsidian'>, string> = { todoist: 'https://api.todoist.com', notion: 'https://api.notion.com', linear: 'https://api.linear.app' };
let transport: { fetch?: FetchLike; bases?: Partial<typeof BASES> } = {};
/** Tests: point the services at fake local servers (no argument: the real ones). */
export function setTodoSyncTransport(t: { fetch?: FetchLike; bases?: Partial<typeof BASES> } = {}): void {
  transport = t;
}

interface Vaultish {
  get(name: string): string | undefined;
  set(name: string, value: string): void;
  delete(name: string): void;
}
interface Link {
  service: SyncService;
  remoteId: string;
  taskId: number;
  localHash: string;
  remoteHash: string;
}

type Keeps = Adapter['keeps'];
const hash = (o: unknown) => createHash('sha1').update(JSON.stringify(o)).digest('hex').slice(0, 20);
const titleKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

export class TodoSync {
  readonly planner: PlannerStore;
  readonly db: DatabaseSync;
  readonly #vault: Vaultish;
  readonly #tz: () => string | undefined;
  readonly #now: () => Date;
  readonly #onChange: () => void;
  readonly #running = new Set<SyncService>();

  constructor(o: { planner: PlannerStore; vault: Vaultish; timeZone?: () => string | undefined; now?: () => Date; onChange?: () => void }) {
    this.planner = o.planner;
    this.db = o.planner.db;
    this.#vault = o.vault;
    this.#tz = o.timeZone ?? (() => undefined);
    this.#now = o.now ?? (() => new Date());
    this.#onChange = o.onChange ?? (() => {});
    ensureSchema(this.db, TODO_SYNC_SCHEMA);
  }

  // ------------------------------------------------------------------ config

  config(s: SyncService): ServiceConfig {
    const row = this.db.prepare('SELECT config FROM todo_sync_services WHERE service = ?').get(s) as { config: string } | undefined;
    let saved: Partial<ServiceConfig> = {};
    try {
      saved = row ? (JSON.parse(row.config) as Partial<ServiceConfig>) : {};
    } catch {
      /* a broken row reads as new */
    }
    return { ...defaults(s), ...saved };
  }
  #save(s: SyncService, patch: Partial<ServiceConfig>): ServiceConfig {
    const next = { ...this.config(s), ...patch };
    this.db.prepare('INSERT INTO todo_sync_services (service, config) VALUES (?, ?) ON CONFLICT(service) DO UPDATE SET config = excluded.config').run(s, JSON.stringify(next));
    return next;
  }
  connected(s: SyncService): boolean {
    return s === 'obsidian' ? Boolean(this.config(s).target) : Boolean(this.#vault.get(vaultKey(s)));
  }
  view(s: SyncService): ServiceView {
    const n = Number((this.db.prepare('SELECT COUNT(*) AS n FROM todo_sync_links WHERE service = ?').get(s) as { n: number }).n);
    return { ...this.config(s), service: s, name: SERVICE_NAMES[s], connected: this.connected(s), links: n, running: this.#running.has(s) };
  }
  views(): ServiceView[] {
    return SYNC_SERVICES.map((s) => this.view(s));
  }

  /**
   * Saves the key (vault), the place and the choices. A new key or place is checked with the service
   * first (nothing is written there). Changing the place forgets the old links and asks for a new preview.
   */
  async configure(s: SyncService, body: { key?: unknown; target?: unknown; file?: unknown; project?: unknown; everyMin?: unknown }): Promise<ServiceView> {
    const cur = this.config(s);
    const patch: Partial<ServiceConfig> = {};
    if (body.project !== undefined) {
      const p = String(body.project ?? '').trim();
      if (!p || p.length > 80) throw new SyncError(en('Give the Planner project a name (up to 80 letters).'));
      patch.project = p;
    }
    if (body.everyMin !== undefined) {
      const n = Number(body.everyMin);
      if (!(SYNC_EVERY as readonly number[]).includes(n)) throw new SyncError(enf('Sync every {list} minutes.', { list: SYNC_EVERY.join(', ') }));
      patch.everyMin = n;
    }
    if (body.file !== undefined && s === 'obsidian') {
      const f = String(body.file ?? '').trim();
      if (!/\S/.test(f) || f.length > 200 || /[<>:"|?*]/.test(f.replace(/^[A-Za-z]:/, ''))) throw new SyncError(en('Give a note name like Tasks.md.'));
      if (cur.target) inboxFile(cur.target, f);
      patch.file = f;
    }
    let key = s === 'obsidian' ? '' : (this.#vault.get(vaultKey(s)) ?? '');
    let newKey = false;
    if (body.key !== undefined && s !== 'obsidian') {
      const k = String(body.key ?? '').trim();
      if (!k || k.length > 400 || /\s/.test(k)) throw new SyncError(en('Paste the whole key (no spaces).'));
      newKey = k !== key;
      key = k;
    }
    let target = cur.target;
    if (body.target !== undefined) {
      const raw = String(body.target ?? '').trim();
      if (s === 'notion') {
        if (!notionId(raw)) throw new SyncError(en('Paste the link of the Notion database (or its id).'));
        target = raw;
      } else if (s === 'obsidian') target = vaultFolder(raw);
      else if (s === 'linear') {
        if (raw && !/^[\w-]{1,80}$/.test(raw)) throw new SyncError(en('Pick a team from the list.'));
        target = raw;
      }
    }
    if (s === 'obsidian' && (patch.file ?? cur.file) && target) inboxFile(target, patch.file ?? cur.file);
    const placeChanged = target !== cur.target;
    if (newKey || placeChanged) {
      const probe = this.#adapter(s, { key, target, file: patch.file ?? cur.file });
      if (!probe) throw new SyncError(s === 'obsidian' ? en('Choose your vault folder first.') : en('Paste the key first.'));
      if (s !== 'notion' || target) patch.account = await probe.check();
      if (newKey) this.#vault.set(vaultKey(s), key);
    }
    if (placeChanged) {
      patch.target = target;
      // Another database, vault or team: the old pairs mean nothing there.
      if (cur.target) {
        this.db.prepare('DELETE FROM todo_sync_links WHERE service = ?').run(s);
        patch.approved = false;
        patch.on = false;
      }
    }
    this.#save(s, patch);
    return this.view(s);
  }

  /** Linear's teams for the pick-list (needs the key). */
  async teams(): Promise<{ id: string; name: string }[]> {
    const key = this.#vault.get(vaultKey('linear'));
    if (!key) throw new SyncError(en('Paste the key first.'));
    return linearTeams(key, this.#deps('linear'));
  }

  /** Stop syncing: nothing more is read or written; both sides stay as they are. The next start shows a preview. */
  stop(s: SyncService): ServiceView {
    this.#save(s, { on: false, approved: false });
    return this.view(s);
  }

  /** Forget the key, the place and the pairs (both sides stay as they are). */
  forget(s: SyncService): ServiceView {
    this.#vault.delete(vaultKey(s));
    this.db.prepare('DELETE FROM todo_sync_links WHERE service = ?').run(s);
    this.db.prepare('DELETE FROM todo_sync_services WHERE service = ?').run(s);
    return this.view(s);
  }

  // ------------------------------------------------------------------ running

  /** The first sync (or the first after a stop): what would happen, nothing written. */
  async preview(s: SyncService): Promise<SyncPlan> {
    return this.#run(s, true);
  }

  /** The owner's OK: sync from now on (this run included). */
  async start(s: SyncService): Promise<SyncPlan> {
    if (!this.connected(s)) throw new SyncError(s === 'obsidian' ? en('Choose your vault folder first.') : en('Paste the key first.'));
    if (s === 'notion' && !this.config(s).target) throw new SyncError(en('Paste the link of the Notion database first.'));
    this.#save(s, { approved: true, on: true });
    return this.syncNow(s);
  }

  /** One sync now (only after the owner's OK). */
  async syncNow(s: SyncService): Promise<SyncPlan> {
    const c = this.config(s);
    if (!c.approved || !c.on) throw new SyncError(en('Look at the preview and press OK first.'), 409);
    return this.#run(s, false);
  }

  /** The tick: each service that is on and due runs once (never two runs of one service at a time). */
  async due(now: Date = this.#now()): Promise<number> {
    let ran = 0;
    for (const s of SYNC_SERVICES) {
      const c = this.config(s);
      if (!c.on || !c.approved || this.#running.has(s)) continue;
      const last = c.lastRunAt ? Date.parse(c.lastRunAt) : 0;
      if (now.getTime() - last < c.everyMin * 60_000) continue;
      try {
        await this.#run(s, false);
      } catch {
        /* recorded in lastError */
      }
      ran++;
    }
    return ran;
  }

  #deps(s: Exclude<SyncService, 'obsidian'>): AdapterDeps {
    return { fetch: transport.fetch ?? ((u, i) => netFetch(u, i)), base: transport.bases?.[s] ?? BASES[s], timeZone: this.#tz };
  }
  #adapter(s: SyncService, o: { key?: string; target?: string; file?: string } = {}): Adapter | null {
    const c = this.config(s);
    const key = o.key ?? this.#vault.get(vaultKey(s)) ?? '';
    const target = o.target ?? c.target;
    if (s === 'obsidian') return target ? obsidianAdapter(target, o.file ?? c.file, { timeZone: this.#tz }) : null;
    if (!key) return null;
    if (s === 'todoist') return todoistAdapter(key, this.#deps(s));
    if (s === 'notion') return notionAdapter(key, target, this.#deps(s));
    return linearAdapter(key, target, this.#deps(s));
  }

  links(s: SyncService): Link[] {
    return (this.db.prepare('SELECT * FROM todo_sync_links WHERE service = ? ORDER BY rowid').all(s) as Record<string, string | number>[]).map((r) => ({
      service: s,
      remoteId: String(r.remote_id),
      taskId: Number(r.task_id),
      localHash: String(r.local_hash),
      remoteHash: String(r.remote_hash),
    }));
  }
  #link(s: SyncService, remoteId: string, taskId: number, lh: string, rh: string): void {
    this.db.prepare('DELETE FROM todo_sync_links WHERE service = ? AND (task_id = ? OR remote_id = ?)').run(s, taskId, remoteId);
    this.db.prepare('INSERT INTO todo_sync_links (service, remote_id, task_id, local_hash, remote_hash, at) VALUES (?, ?, ?, ?, ?, ?)').run(s, remoteId, taskId, lh, rh, this.#now().toISOString());
  }
  #unlink(s: SyncService, remoteId: string): void {
    this.db.prepare('DELETE FROM todo_sync_links WHERE service = ? AND remote_id = ?').run(s, remoteId);
  }

  // ---- the two sides in one shape

  /** A to-do's due as a service has it: a day when it is at the usual hour (or the service keeps days only), else the instant. */
  #toRemoteDue(dueAt: string | null, keeps: Keeps): string | null {
    if (!dueAt) return null;
    const p = zonedParts(new Date(dueAt), this.#tz());
    const day = `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
    if (!keeps.time || (p.h === DAY_HOUR && p.mi === 0)) return day;
    return new Date(Math.floor(Date.parse(dueAt) / 60_000) * 60_000).toISOString();
  }
  #toLocalDue(due: string | null, current: string | null, keeps: Keeps): string | null {
    if (!due) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(due)) {
      // A service that keeps days only: the same day keeps the to-do's own time.
      if (current && this.#toRemoteDue(current, { ...keeps, time: false }) === due) return current;
      const [y, mo, d] = due.split('-').map(Number);
      return zonedToUtc(y, mo, d, DAY_HOUR, 0, this.#tz()).toISOString();
    }
    return new Date(due).toISOString();
  }
  #fields(t: Task, keeps: Keeps): ItemFields {
    return { title: t.title, notes: keeps.notes ? t.notes : '', done: t.status === 'done', due: this.#toRemoteDue(t.dueAt, keeps), priority: keeps.priority ? t.priority : 'normal' };
  }
  #remoteFields(r: RemoteItem, keeps: Keeps): ItemFields {
    return { title: r.title, notes: keeps.notes ? r.notes : '', done: r.done, due: keeps.time ? r.due : r.due ? r.due.slice(0, 10) : null, priority: keeps.priority ? r.priority : 'normal' };
  }
  #same(a: ItemFields, b: ItemFields): boolean {
    return a.title.trim() === b.title.trim() && a.notes.trim() === b.notes.trim() && a.done === b.done && a.due === b.due && a.priority === b.priority;
  }

  /** Writes a service's version onto the to-do (as the service, so its history says where it came from). */
  #applyHere(s: SyncService, t: Task, f: ItemFields, keeps: Keeps): Task {
    return boardFor(this.planner).as(`sync:${s}`, () =>
      this.planner.updateTask(t.id, {
        title: f.title || t.title,
        ...(keeps.notes ? { notes: f.notes } : {}),
        ...(keeps.priority ? { priority: f.priority } : {}),
        dueAt: this.#toLocalDue(f.due, t.dueAt, keeps),
        status: f.done ? 'done' : 'open',
      }),
    )!;
  }
  #history(s: SyncService, taskId: number, kept: ItemFields, keptFrom: 'here' | 'there'): void {
    boardFor(this.planner).log(taskId, `sync:${s}`, 'synced', { service: s, conflict: true, keptFrom, kept: { title: kept.title, ...(kept.notes ? { notes: kept.notes.slice(0, 1000) } : {}), done: kept.done, due: kept.due, priority: kept.priority } });
  }

  async #run(s: SyncService, dry: boolean): Promise<SyncPlan> {
    if (this.#running.has(s)) throw new SyncError(en('A sync is already running.'), 409);
    const adapter = this.#adapter(s);
    if (!adapter) throw new SyncError(s === 'obsidian' ? en('Choose your vault folder first.') : en('Paste the key first.'));
    if (s === 'notion' && !this.config(s).target) throw new SyncError(en('Paste the link of the Notion database first.'));
    this.#running.add(s);
    const startedAt = this.#now().toISOString();
    const plan: SyncPlan = { bringIn: [], sendOut: [], link: [], updateHere: [], updateThere: [], conflicts: [], unlink: [], failed: [] };
    let changedHere = false;
    try {
      const remote = await adapter.list();
      const keeps = adapter.keeps;
      const byId = new Map(remote.map((r) => [r.id, r]));
      const cfg = this.config(s);
      const project = this.planner.projects(true).find((p) => p.name.toLowerCase() === cfg.project.toLowerCase());
      const seenRemote = new Set<string>();
      const seenTasks = new Set<number>();
      let gets = 0;
      const step = async (title: string, fn: () => Promise<void>) => {
        try {
          await fn();
        } catch (err) {
          plan.failed.push(`${title}: ${(err as Error).message}`);
        }
      };

      // 1. The pairs from before.
      for (const l of this.links(s)) {
        seenRemote.add(l.remoteId);
        seenTasks.add(l.taskId);
        const t = this.planner.task(l.taskId);
        let r = byId.get(l.remoteId) ?? null;
        // Done here long ago and not listed there (done too): the pair rests, so old ones cost no look-ups.
        if (!r && !adapter.listsAll && t?.status === 'done' && t.doneAt && this.#now().getTime() - Date.parse(t.doneAt) > OLD_DONE_MS) {
          if (!dry) this.#unlink(s, l.remoteId);
          continue;
        }
        if (!r && !adapter.listsAll && gets < MAX_GETS) {
          gets++;
          try {
            r = await adapter.get(l.remoteId);
          } catch (err) {
            plan.failed.push(`${t?.title ?? l.remoteId}: ${(err as Error).message}`);
            continue;
          }
        } else if (!r && !adapter.listsAll) continue;
        if (!t || !r) {
          // Deleted on one side: the other stays; the pair is no longer linked.
          plan.unlink.push(t?.title ?? r?.title ?? l.remoteId);
          if (!dry) this.#unlink(s, l.remoteId);
          continue;
        }
        const here = this.#fields(t, keeps);
        const there = this.#remoteFields(r, keeps);
        const lh = hash(here);
        const rh = hash(there);
        const hereChanged = lh !== l.localHash;
        const thereChanged = rh !== l.remoteHash;
        if (!hereChanged && !thereChanged) continue;
        if (this.#same(here, there)) {
          if (!dry) this.#link(s, l.remoteId, t.id, lh, rh);
          continue;
        }
        let winner: 'here' | 'there' = hereChanged ? 'here' : 'there';
        if (hereChanged && thereChanged) {
          winner = Date.parse(t.updatedAt) >= Date.parse(r.updatedAt) ? 'here' : 'there';
          plan.conflicts.push(t.title);
        }
        (winner === 'here' ? plan.updateThere : plan.updateHere).push(winner === 'here' ? t.title : there.title);
        if (dry) continue;
        await step(t.title, async () => {
          if (winner === 'here') {
            const after = await adapter.update(r.id, here, r);
            if (hereChanged && thereChanged) this.#history(s, t.id, there, 'there');
            this.#link(s, r.id, t.id, lh, hash(this.#remoteFields(after, keeps)));
          } else {
            const after = this.#applyHere(s, t, there, keeps);
            changedHere = true;
            if (hereChanged && thereChanged) this.#history(s, t.id, here, 'here');
            this.#link(s, r.id, t.id, hash(this.#fields(after, keeps)), rh);
          }
        });
      }

      // 2. New on both sides: the same title pairs up; open items come in or go out.
      const localNew = project ? this.planner.tasks({ status: 'all', projectId: project.id }).filter((t) => !seenTasks.has(t.id)) : [];
      const freeLocal = new Map<string, Task[]>();
      for (const t of localNew) if (t.status === 'open') freeLocal.set(titleKey(t.title), [...(freeLocal.get(titleKey(t.title)) ?? []), t]);
      for (const r0 of remote) {
        if (seenRemote.has(r0.id) || !r0.title) continue;
        const twin = freeLocal.get(titleKey(r0.title))?.shift();
        if (twin) {
          plan.link.push(twin.title);
          seenTasks.add(twin.id);
          if (dry) continue;
          await step(twin.title, async () => {
            const r = adapter.claim ? await adapter.claim(r0) : r0;
            const here = this.#fields(twin, keeps);
            const there = this.#remoteFields(r, keeps);
            if (this.#same(here, there)) return this.#link(s, r.id, twin.id, hash(here), hash(there));
            // The first meeting: the newest version wins, the other is kept in the history.
            if (Date.parse(twin.updatedAt) >= Date.parse(r.updatedAt)) {
              const after = await adapter.update(r.id, here, r);
              this.#history(s, twin.id, there, 'there');
              this.#link(s, r.id, twin.id, hash(here), hash(this.#remoteFields(after, keeps)));
            } else {
              const after = this.#applyHere(s, twin, there, keeps);
              changedHere = true;
              this.#history(s, twin.id, here, 'here');
              this.#link(s, r.id, twin.id, hash(this.#fields(after, keeps)), hash(there));
            }
          });
          continue;
        }
        if (r0.done) continue; // finished there before the sync knew it: not brought in
        plan.bringIn.push(r0.title);
        if (dry) continue;
        await step(r0.title, async () => {
          const r = adapter.claim ? await adapter.claim(r0) : r0;
          const there = this.#remoteFields(r, keeps);
          const t = boardFor(this.planner).as(`sync:${s}`, () =>
            this.planner.addTask({ title: there.title, project: cfg.project, notes: there.notes, priority: there.priority, dueAt: this.#toLocalDue(there.due, null, keeps) }),
          );
          changedHere = true;
          this.#link(s, r.id, t.id, hash(this.#fields(t, keeps)), hash(there));
        });
      }
      for (const t of localNew) {
        if (seenTasks.has(t.id) || t.status !== 'open') continue;
        plan.sendOut.push(t.title);
        if (dry) continue;
        await step(t.title, async () => {
          const here = this.#fields(t, keeps);
          const r = await adapter.create(here);
          this.#link(s, r.id, t.id, hash(here), hash(this.#remoteFields(r, keeps)));
        });
      }
      if (!dry) {
        const counts: SyncCounts = { broughtIn: plan.bringIn.length, sentOut: plan.sendOut.length, linked: plan.link.length, updatedHere: plan.updateHere.length, updatedThere: plan.updateThere.length, conflicts: plan.conflicts.length, unlinked: plan.unlink.length, failed: plan.failed.length };
        this.#save(s, { lastRunAt: startedAt, lastOkAt: plan.failed.length ? this.config(s).lastOkAt : this.#now().toISOString(), lastError: plan.failed[0]?.slice(0, 300) ?? '', last: { ...counts, at: startedAt } });
      }
      return plan;
    } catch (err) {
      if (!dry) this.#save(s, { lastRunAt: startedAt, lastError: String((err as Error).message).slice(0, 300) });
      throw err;
    } finally {
      this.#running.delete(s);
      if (changedHere) this.#onChange();
    }
  }
}

// ------------------------------------------------------------------------------- one per planner

const SYNCS = new WeakMap<PlannerStore, TodoSync>();
interface AppLike {
  planner?: PlannerStore;
  vault: Vaultish;
  now: () => Date;
  settings: { get(): { timeZone?: string } };
  events?: { publish(ev: never): void };
}
/** The sync of this companion's planner (companions sharing a planner share it). */
export function todoSyncFor(app: AppLike): TodoSync | undefined {
  const planner = app.planner;
  if (!planner) return undefined;
  let s = SYNCS.get(planner);
  if (!s) {
    s = new TodoSync({ planner, vault: app.vault, timeZone: () => app.settings.get().timeZone, now: () => app.now(), onChange: () => app.events?.publish({ type: 'planner', what: 'tasks' } as never) });
    SYNCS.set(planner, s);
  }
  return s;
}

/** The reminder tick's job: services that are on and due sync (nothing at all when none is set up). */
export function todoSyncTick(app: AppLike, now: Date): Promise<number> | undefined {
  if (!app.planner) return undefined;
  const has = app.planner.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'todo_sync_services'").get();
  if (!has) return undefined;
  return todoSyncFor(app)?.due(now);
}

/** One plain line for her (tool) and the owner: what a sync did or would do. */
export function planLine(s: SyncService, p: SyncPlan, dry: boolean): string {
  const name = SERVICE_NAMES[s];
  const bits: string[] = [];
  const n = (k: number, one: string, many: string) => k && bits.push(`${k} ${k === 1 ? one : many}`);
  n(p.bringIn.length, `to-do ${dry ? 'to bring in' : 'brought in'} from ${name}`, `to-dos ${dry ? 'to bring in' : 'brought in'} from ${name}`);
  n(p.sendOut.length, `to-do ${dry ? 'to send' : 'sent'} to ${name}`, `to-dos ${dry ? 'to send' : 'sent'} to ${name}`);
  n(p.link.length, `pair ${dry ? 'to link' : 'linked'} (same title)`, `pairs ${dry ? 'to link' : 'linked'} (same title)`);
  n(p.updateHere.length, `change ${dry ? 'to take' : 'taken'} from ${name}`, `changes ${dry ? 'to take' : 'taken'} from ${name}`);
  n(p.updateThere.length, `change ${dry ? 'to send' : 'sent'} to ${name}`, `changes ${dry ? 'to send' : 'sent'} to ${name}`);
  n(p.conflicts.length, 'changed on both sides (newest wins, the other kept in its history)', 'changed on both sides (newest wins, the other kept in their history)');
  n(p.unlink.length, 'deleted on one side (no longer linked)', 'deleted on one side (no longer linked)');
  n(p.failed.length, 'could not be synced', 'could not be synced');
  return bits.length ? `${name}: ${bits.join('; ')}.` : `${name}: nothing to change.`;
}
