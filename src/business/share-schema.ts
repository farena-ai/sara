// T184 (C36): tables for business sharing and retention. Tables only (no service imports), so the
// workspace opener and the control store can install them without import cycles.
// Control database: retention rules and their last run, the sharing mode per workspace, and the shares.
// Each workspace's content database: comments on shared chats/documents and document versions.
import type { DatabaseSync } from 'node:sqlite';
import { EDIT_HISTORY_ERROR, LEGAL_HOLD_ERROR } from '../legal-hold.ts';

export const RETENTION_KINDS = ['chats', 'files', 'activity'] as const;
export type RetentionKind = typeof RETENTION_KINDS[number];
/** Days a rule may keep things; no rule means kept until someone deletes them. */
export const RETENTION_DAYS = [30, 90, 180, 365, 730, 1095, 2555] as const;
/** The activity log is kept at least this long (an audit needs a history). */
export const ACTIVITY_MIN_DAYS = 90;
/** A new or shorter rule waits this long before its first deletion, so the preview can be checked. */
export const RETENTION_GRACE_DAYS = 7;
export const SHARING_MODES = ['off', 'managers', 'members'] as const;
export type SharingMode = typeof SHARING_MODES[number];
export const SHARE_KINDS = ['conversation', 'document'] as const;
export type ShareKind = typeof SHARE_KINDS[number];
export const SHARE_PERMISSIONS = ['view', 'comment', 'edit'] as const;
export type SharePermission = typeof SHARE_PERMISSIONS[number];

export function installShareControl(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS business_retention_rules (workspace_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('chats','files','activity')),
      days INTEGER NOT NULL CHECK(days>=30), starts_at INTEGER NOT NULL, set_by TEXT NOT NULL, set_at INTEGER NOT NULL, PRIMARY KEY(workspace_id, kind));
    CREATE TABLE IF NOT EXISTS business_retention_runs (workspace_id TEXT PRIMARY KEY, ran_at INTEGER NOT NULL, deleted INTEGER NOT NULL, paused INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS business_sharing (workspace_id TEXT PRIMARY KEY, mode TEXT NOT NULL CHECK(mode IN ('managers','members')), set_by TEXT NOT NULL, set_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS business_shares (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('conversation','document')),
      resource_id TEXT NOT NULL, recipient_id TEXT NOT NULL, permission TEXT NOT NULL CHECK(permission IN ('view','comment','edit')),
      created_by TEXT NOT NULL, created_at INTEGER NOT NULL, revoked_at INTEGER, revoked_by TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS business_shares_live ON business_shares(workspace_id, kind, resource_id, recipient_id) WHERE revoked_at IS NULL;
    CREATE INDEX IF NOT EXISTS business_shares_recipient ON business_shares(recipient_id, revoked_at);`);
}

export function installShareContent(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS share_comments (id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('conversation','document')), resource_id TEXT NOT NULL,
      author_id TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS share_comments_resource ON share_comments(kind, resource_id, created_at);
    CREATE TABLE IF NOT EXISTS document_versions (id INTEGER PRIMARY KEY AUTOINCREMENT, document_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>=1),
      title TEXT NOT NULL, body TEXT NOT NULL, editor_id TEXT, edited_at TEXT NOT NULL, UNIQUE(document_id, revision));
    CREATE TRIGGER IF NOT EXISTS document_versions_append BEFORE UPDATE ON document_versions
      WHEN NEW.document_id IS NOT OLD.document_id OR NEW.revision IS NOT OLD.revision OR NEW.title IS NOT OLD.title OR NEW.body IS NOT OLD.body OR NEW.edited_at IS NOT OLD.edited_at OR (NEW.editor_id IS NOT NULL AND NEW.editor_id IS NOT OLD.editor_id)
      BEGIN SELECT RAISE(ABORT, '${EDIT_HISTORY_ERROR}'); END;`);
  for (const table of ['share_comments', 'document_versions']) db.exec(`CREATE TRIGGER IF NOT EXISTS sara_hold_${table} BEFORE DELETE ON ${table} WHEN EXISTS (SELECT 1 FROM sara_legal_hold) BEGIN SELECT RAISE(ABORT, '${LEGAL_HOLD_ERROR}'); END;`);
}
