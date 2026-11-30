// T184 (C36): retention rules per business workspace. Organization administrators choose how long
// chats, files and the workspace activity log are kept. No rule means kept until someone deletes it
// (the default, and what every existing workspace has after an update). A new or shorter rule waits
// RETENTION_GRACE_DAYS before its first deletion; the preview shows exactly what the next run takes.
// A legal hold pauses every deletion. Each run that deletes writes one audit line (workspace and
// organization) with the number of items, never their content.
import type { DatabaseSync } from 'node:sqlite';
import { appendAudit } from './audit.ts';
import { contentHeld } from './pages-schema.ts';
import { BusinessAccessError, exactFields, validId } from './policy.ts';
import type { BusinessProfile } from './profile.ts';
import type { BusinessControlStore } from './store.ts';
import type { BusinessPrincipal } from './types.ts';
import { openWorkspaceDatabase } from './workspaces.ts';
import { ACTIVITY_MIN_DAYS, RETENTION_DAYS, RETENTION_GRACE_DAYS, RETENTION_KINDS, type RetentionKind } from './share-schema.ts';

const DAY = 86_400_000;
export interface RetentionRule { kind: RetentionKind; days: number; startsAt: string; setBy: string | null; setAt: string }
export interface RetentionItem { id: string; title: string; at: string }
export interface RetentionPreview {
  held: boolean;
  /** Per kind: how many go at the next run and up to 20 of them, oldest first. */
  chats: { count: number; items: RetentionItem[] } | null;
  files: { count: number; items: RetentionItem[] } | null;
  activity: { count: number } | null;
}
export interface RetentionRun { workspaceId: string; paused: boolean; deleted: { chats: number; files: number; activity: number }; conversations: string[]; documents: string[] }
type Days = Partial<Record<RetentionKind, number | null>>;

const iso = (ms: number) => new Date(ms).toISOString();
const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(',');

/** Chats whose last message (or creation, when empty) is older than the cut-off. */
function oldChats(db: DatabaseSync, cutoff: string, limit = -1): RetentionItem[] {
  return db.prepare(`SELECT c.id, c.title, coalesce((SELECT max(m.created_at) FROM messages m WHERE m.conversation_id=c.id), c.created_at) AS at FROM conversations c
    WHERE coalesce((SELECT max(m.created_at) FROM messages m WHERE m.conversation_id=c.id), c.created_at) < ? ORDER BY at, c.id LIMIT ?`).all(cutoff, limit)
    .map(row => ({ id: String(row.id), title: String(row.title), at: String(row.at) }));
}
/** Documents and uploaded files created before the cut-off. */
function oldFiles(db: DatabaseSync, cutoff: string, limit = -1): (RetentionItem & { table: 'documents' | 'uploads' })[] {
  return db.prepare(`SELECT 'documents' AS t, id, title, created_at AS at FROM documents WHERE created_at < ? UNION ALL SELECT 'uploads', id, name, created_at FROM uploads WHERE created_at < ? ORDER BY at, id LIMIT ?`).all(cutoff, cutoff, limit)
    .map(row => ({ table: row.t as 'documents' | 'uploads', id: String(row.id), title: String(row.title), at: String(row.at) }));
}
function deleteIn(db: DatabaseSync, sql: string, ids: string[]): number {
  let changes = 0;
  for (let i = 0; i < ids.length; i += 200) { const part = ids.slice(i, i + 200); changes += Number(db.prepare(sql.replace('(?)', `(${placeholders(part.length)})`)).run(...part).changes); }
  return changes;
}

export class BusinessRetention {
  readonly #profile: BusinessProfile;
  readonly #control: BusinessControlStore;
  readonly #now: () => number;
  constructor(deps: { profile: BusinessProfile; control: BusinessControlStore; now?: () => number }) {
    this.#profile = deps.profile; this.#control = deps.control; this.#now = deps.now ?? Date.now;
  }
  #workspaceDb<T>(workspaceId: string, operation: (db: DatabaseSync) => T): T {
    const db = openWorkspaceDatabase(this.#profile, workspaceId);
    try { return operation(db); } finally { db.close(); }
  }
  #admin(principal: BusinessPrincipal, workspaceId: string): void {
    this.#control.policy.requireOrganizationAdmin(principal); validId(workspaceId);
    if (!this.#control.workspace(workspaceId)) throw new BusinessAccessError(404);
  }
  #rules(workspaceId: string): RetentionRule[] {
    return this.#control.database.prepare('SELECT kind,days,starts_at,set_by,set_at FROM business_retention_rules WHERE workspace_id=? ORDER BY kind').all(workspaceId)
      .map(row => ({ kind: row.kind as RetentionKind, days: Number(row.days), startsAt: iso(Number(row.starts_at)), setBy: row.set_by === null ? null : String(row.set_by), setAt: iso(Number(row.set_at)) }));
  }
  #days(input: unknown): Days {
    exactFields(input, [...RETENTION_KINDS]);
    const out: Days = {};
    for (const kind of RETENTION_KINDS) {
      const value = input[kind];
      if (value === undefined) continue;
      if (value !== null && (!(RETENTION_DAYS as readonly unknown[]).includes(value) || (kind === 'activity' && (value as number) < ACTIVITY_MIN_DAYS))) throw new BusinessAccessError(400);
      out[kind] = value as number | null;
    }
    return out;
  }

  /** The workspace's rules, its last run and what the next run would delete. */
  view(principal: BusinessPrincipal, workspaceId: string) {
    this.#admin(principal, workspaceId);
    const rules = this.#rules(workspaceId);
    const run = this.#control.database.prepare('SELECT ran_at,deleted,paused FROM business_retention_runs WHERE workspace_id=?').get(workspaceId);
    return { rules, lastRun: run ? { at: iso(Number(run.ran_at)), deleted: Number(run.deleted), paused: Number(run.paused) === 1 } : null, preview: this.#preview(workspaceId, Object.fromEntries(rules.map(rule => [rule.kind, rule.days]))), choices: RETENTION_DAYS, activityMinDays: ACTIVITY_MIN_DAYS, graceDays: RETENTION_GRACE_DAYS };
  }
  /** What a draft set of rules would delete (nothing is saved). */
  preview(principal: BusinessPrincipal, workspaceId: string, input: unknown): RetentionPreview {
    this.#admin(principal, workspaceId);
    return this.#preview(workspaceId, this.#days(input));
  }
  #preview(workspaceId: string, days: Days): RetentionPreview {
    const now = this.#now();
    return this.#workspaceDb(workspaceId, db => {
      const cutoff = (kind: RetentionKind) => days[kind] ? now - (days[kind] as number) * DAY : undefined;
      const chats = cutoff('chats'); const files = cutoff('files'); const activity = cutoff('activity');
      const all = (items: RetentionItem[]) => ({ count: items.length, items: items.slice(0, 20) });
      return {
        held: contentHeld(db),
        chats: chats === undefined ? null : all(oldChats(db, iso(chats))),
        files: files === undefined ? null : all(oldFiles(db, iso(files)).map(({ id, title, at }) => ({ id, title, at }))),
        activity: activity === undefined ? null : { count: Number((db.prepare('SELECT count(*) AS n FROM business_audit WHERE at < ?').get(activity) as { n: number }).n) },
      };
    });
  }
  /**
   * Saves the rules (`null` removes one: keep until deleted). A new rule, or a shorter one, starts
   * after the grace days; a longer one keeps its start. One `retention.set` audit line per change.
   */
  set(principal: BusinessPrincipal, workspaceId: string, input: unknown) {
    this.#admin(principal, workspaceId);
    const days = this.#days(input); const now = this.#now();
    this.#control.transaction(() => {
      this.#control.policy.requireOrganizationAdmin(principal);
      for (const kind of RETENTION_KINDS) {
        if (!(kind in days)) continue;
        const value = days[kind]; const current = this.#control.database.prepare('SELECT days,starts_at FROM business_retention_rules WHERE workspace_id=? AND kind=?').get(workspaceId, kind);
        if (value === null) {
          if (!current) continue;
          this.#control.database.prepare('DELETE FROM business_retention_rules WHERE workspace_id=? AND kind=?').run(workspaceId, kind);
        } else {
          if (current && Number(current.days) === value) continue;
          const startsAt = current && Number(current.days) < (value as number) ? Number(current.starts_at) : now + RETENTION_GRACE_DAYS * DAY;
          this.#control.database.prepare('INSERT INTO business_retention_rules(workspace_id,kind,days,starts_at,set_by,set_at) VALUES (?,?,?,?,?,?) ON CONFLICT(workspace_id,kind) DO UPDATE SET days=excluded.days,starts_at=excluded.starts_at,set_by=excluded.set_by,set_at=excluded.set_at')
            .run(workspaceId, kind, value as number, startsAt, principal.identityId, now);
        }
        appendAudit(this.#control.database, { action: 'retention.set', actorId: principal.identityId, workspaceId, revision: value ?? 0 });
      }
    });
    return this.view(principal, workspaceId);
  }

  /**
   * One retention pass over one workspace: only rules whose start has come, nothing while a legal
   * hold is on. Deletes in one transaction with its audit line; then ends shares of what went.
   */
  runWorkspace(workspaceId: string): RetentionRun {
    validId(workspaceId);
    const now = this.#now();
    const rules = this.#control.database.prepare('SELECT kind,days FROM business_retention_rules WHERE workspace_id=? AND starts_at<=?').all(workspaceId, now);
    const result: RetentionRun = { workspaceId, paused: false, deleted: { chats: 0, files: 0, activity: 0 }, conversations: [], documents: [] };
    if (!rules.length || !this.#control.workspace(workspaceId)) return result;
    const cutoff = Object.fromEntries(rules.map(rule => [String(rule.kind), now - Number(rule.days) * DAY])) as Partial<Record<RetentionKind, number>>;
    this.#workspaceDb(workspaceId, db => {
      if (contentHeld(db)) { result.paused = true; return; }
      db.exec('BEGIN IMMEDIATE');
      try {
        if (cutoff.chats !== undefined) {
          const ids = oldChats(db, iso(cutoff.chats)).map(chat => chat.id);
          deleteIn(db, "DELETE FROM share_comments WHERE kind='conversation' AND resource_id IN (?)", ids);
          deleteIn(db, 'DELETE FROM notifications WHERE resource_id IN (?)', ids);
          deleteIn(db, "DELETE FROM content_authorship WHERE kind='conversation' AND resource_id IN (?)", ids);
          deleteIn(db, 'DELETE FROM messages WHERE conversation_id IN (?)', ids);
          result.deleted.chats = deleteIn(db, 'DELETE FROM conversations WHERE id IN (?)', ids);
          result.conversations = ids;
        }
        if (cutoff.files !== undefined) {
          const files = oldFiles(db, iso(cutoff.files));
          const documents = files.filter(file => file.table === 'documents').map(file => file.id); const uploads = files.filter(file => file.table === 'uploads').map(file => file.id);
          deleteIn(db, 'DELETE FROM citations WHERE document_id IN (?)', documents);
          deleteIn(db, 'DELETE FROM document_versions WHERE document_id IN (?)', documents);
          deleteIn(db, "DELETE FROM share_comments WHERE kind='document' AND resource_id IN (?)", documents);
          deleteIn(db, 'DELETE FROM notifications WHERE resource_id IN (?)', documents);
          deleteIn(db, "DELETE FROM content_authorship WHERE kind='document' AND resource_id IN (?)", documents);
          deleteIn(db, "DELETE FROM content_authorship WHERE kind='upload' AND resource_id IN (?)", uploads);
          result.deleted.files = deleteIn(db, 'DELETE FROM documents WHERE id IN (?)', documents) + deleteIn(db, 'DELETE FROM uploads WHERE id IN (?)', uploads);
          result.documents = documents;
        }
        if (cutoff.activity !== undefined) result.deleted.activity = Number(db.prepare('DELETE FROM business_audit WHERE at < ?').run(cutoff.activity).changes);
        const total = result.deleted.chats + result.deleted.files + result.deleted.activity;
        if (total) appendAudit(db, { action: 'retention.delete', workspaceId, revision: total });
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    });
    const total = result.deleted.chats + result.deleted.files + result.deleted.activity;
    this.#control.transaction(() => {
      if (total) appendAudit(this.#control.database, { action: 'retention.delete', workspaceId, revision: total });
      const end = (kind: 'conversation' | 'document', ids: string[]) => {
        for (let i = 0; i < ids.length; i += 200) {
          const part = ids.slice(i, i + 200);
          this.#control.database.prepare(`UPDATE business_shares SET revoked_at=? WHERE workspace_id=? AND kind=? AND revoked_at IS NULL AND resource_id IN (${placeholders(part.length)})`).run(now, workspaceId, kind, ...part);
        }
      };
      end('conversation', result.conversations); end('document', result.documents);
      this.#control.database.prepare('INSERT INTO business_retention_runs(workspace_id,ran_at,deleted,paused) VALUES (?,?,?,?) ON CONFLICT(workspace_id) DO UPDATE SET ran_at=excluded.ran_at,deleted=excluded.deleted,paused=excluded.paused').run(workspaceId, now, total, result.paused ? 1 : 0);
    });
    return result;
  }
  /** Every workspace with a rule; a workspace that fails is skipped (the next round tries again). */
  runAll(): RetentionRun[] {
    const out: RetentionRun[] = [];
    for (const row of this.#control.database.prepare('SELECT DISTINCT workspace_id FROM business_retention_rules ORDER BY workspace_id').all()) {
      try { out.push(this.runWorkspace(String(row.workspace_id))); } catch { /* Next round. */ }
    }
    return out;
  }
}
