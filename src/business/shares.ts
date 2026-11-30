// T184 (C36): sharing one chat or document of a business workspace with a teammate outside it.
// Off for every workspace until an organization administrator allows it (managers only, or managers
// and contributors). A share names one active organization member and one permission: view, comment
// (view and add comments) or edit (documents only: save a new version; every version is kept). The
// person who shared, a workspace manager or an organization administrator can end it at any time;
// turning sharing off ends every share of that workspace. Every check runs again on each request.
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { appendAudit } from './audit.ts';
import { businessText, BUSINESS_DOCUMENT_BYTES } from './documents.ts';
import { BusinessAccessError, exactFields, validId } from './policy.ts';
import type { BusinessProfile } from './profile.ts';
import type { BusinessControlStore } from './store.ts';
import { teamGuest } from './team-schema.ts';
import type { BusinessPrincipal } from './types.ts';
import { openWorkspaceDatabase } from './workspaces.ts';
import { SHARE_KINDS, SHARE_PERMISSIONS, SHARING_MODES, type ShareKind, type SharePermission, type SharingMode } from './share-schema.ts';
import { en } from '../i18n.ts';

export const SHARE_COMMENT_BYTES = 4096;
export interface ShareRow { id: string; workspaceId: string; kind: ShareKind; resourceId: string; recipientId: string; recipient: string | null; permission: SharePermission; createdBy: string; sharedBy: string | null; createdAt: string }
export interface ShareComment { id: string; authorId: string; author: string | null; body: string; createdAt: string }

const iso = (ms: number) => new Date(ms).toISOString();
const SHARING_OFF = () => new BusinessAccessError(409, en('Sharing is off for this workspace. An organization administrator can turn it on.'));

export class BusinessShares {
  readonly #profile: BusinessProfile;
  readonly #control: BusinessControlStore;
  constructor(deps: { profile: BusinessProfile; control: BusinessControlStore }) { this.#profile = deps.profile; this.#control = deps.control; }
  get #db() { return this.#control.database; }
  #name(id: string | null): string | null { return id ? this.#control.identities.get(id)?.name ?? null : null; }
  #workspaceDb<T>(workspaceId: string, operation: (db: DatabaseSync) => T): T {
    const db = openWorkspaceDatabase(this.#profile, workspaceId);
    try { return operation(db); } finally { db.close(); }
  }
  mode(workspaceId: string): SharingMode {
    const row = this.#db.prepare('SELECT mode FROM business_sharing WHERE workspace_id=?').get(workspaceId);
    return row ? row.mode as SharingMode : 'off';
  }
  #row(row: Record<string, unknown>): ShareRow {
    return { id: String(row.id), workspaceId: String(row.workspace_id), kind: row.kind as ShareKind, resourceId: String(row.resource_id), recipientId: String(row.recipient_id), recipient: this.#name(String(row.recipient_id)), permission: row.permission as SharePermission, createdBy: String(row.created_by), sharedBy: this.#name(String(row.created_by)), createdAt: iso(Number(row.created_at)) };
  }
  /** The resource's title, or a 404 when it is not in this workspace. */
  #title(db: DatabaseSync, kind: ShareKind, id: string): string {
    validId(id);
    const row = db.prepare(kind === 'conversation' ? 'SELECT title FROM conversations WHERE id=?' : 'SELECT title FROM documents WHERE id=?').get(id);
    if (!row) throw new BusinessAccessError(404);
    return String(row.title);
  }
  #comments(db: DatabaseSync, kind: ShareKind, id: string): ShareComment[] {
    return db.prepare('SELECT id,author_id,body,created_at FROM share_comments WHERE kind=? AND resource_id=? ORDER BY created_at,id LIMIT 500').all(kind, id)
      .map(row => ({ id: String(row.id), authorId: String(row.author_id), author: this.#name(String(row.author_id)), body: String(row.body), createdAt: String(row.created_at) }));
  }

  // ---- organization administrators: the sharing mode per workspace ----
  setMode(principal: BusinessPrincipal, workspaceId: string, input: unknown): { mode: SharingMode; ended: number } {
    exactFields(input, ['mode']);
    if (!(SHARING_MODES as readonly unknown[]).includes(input.mode)) throw new BusinessAccessError(400);
    const mode = input.mode as SharingMode;
    this.#control.policy.requireOrganizationAdmin(principal); validId(workspaceId);
    if (!this.#control.workspace(workspaceId)) throw new BusinessAccessError(404);
    return this.#control.transaction(() => {
      this.#control.policy.requireOrganizationAdmin(principal);
      let ended = 0;
      if (mode === 'off') {
        this.#db.prepare('DELETE FROM business_sharing WHERE workspace_id=?').run(workspaceId);
        ended = Number(this.#db.prepare('UPDATE business_shares SET revoked_at=?,revoked_by=? WHERE workspace_id=? AND revoked_at IS NULL').run(Date.now(), principal.identityId, workspaceId).changes);
      } else this.#db.prepare('INSERT INTO business_sharing(workspace_id,mode,set_by,set_at) VALUES (?,?,?,?) ON CONFLICT(workspace_id) DO UPDATE SET mode=excluded.mode,set_by=excluded.set_by,set_at=excluded.set_at').run(workspaceId, mode, principal.identityId, Date.now());
      appendAudit(this.#db, { action: 'sharing.set', actorId: principal.identityId, workspaceId, revision: SHARING_MODES.indexOf(mode) });
      return { mode, ended };
    });
  }

  // ---- workspace members ----
  /** Whether this member may share here (shown as the Share button). */
  canShare(principal: BusinessPrincipal, workspaceId: string): { mode: SharingMode; canShare: boolean } {
    const context = this.#control.policy.authorizeWorkspace(principal, workspaceId, 'read');
    const mode = this.mode(workspaceId);
    const can = mode === 'managers' ? context.role === 'manager' : mode === 'members' ? context.role !== 'viewer' : false;
    return { mode, canShare: can && !teamGuest(this.#db, principal.identityId) };
  }
  /** Active organization members outside this workspace, for the share form (only for someone who may share). */
  candidates(principal: BusinessPrincipal, workspaceId: string): { id: string; name: string; guest: boolean }[] {
    if (!this.canShare(principal, workspaceId).canShare) throw new BusinessAccessError(404);
    return this.#db.prepare(`SELECT i.id,i.name FROM business_identities i JOIN organization_members o ON o.identity_id=i.id
      WHERE i.status='active' AND o.status='active' AND i.id<>? AND NOT EXISTS(SELECT 1 FROM workspace_members w WHERE w.workspace_id=? AND w.identity_id=i.id AND w.status='active')
      ORDER BY i.name,i.id LIMIT 200`).all(principal.identityId, workspaceId).map(row => ({ id: String(row.id), name: String(row.name), guest: teamGuest(this.#db, String(row.id)) }));
  }
  /** Who has access to one chat or document, and the comments on it (any workspace member). */
  forResource(principal: BusinessPrincipal, workspaceId: string, kind: unknown, resourceId: unknown) {
    if (!(SHARE_KINDS as readonly unknown[]).includes(kind)) throw new BusinessAccessError(400);
    validId(resourceId);
    this.#control.policy.authorizeWorkspace(principal, workspaceId, 'read');
    const comments = this.#workspaceDb(workspaceId, db => { this.#title(db, kind as ShareKind, resourceId); return this.#comments(db, kind as ShareKind, resourceId); });
    const shares = this.#db.prepare('SELECT * FROM business_shares WHERE workspace_id=? AND kind=? AND resource_id=? AND revoked_at IS NULL ORDER BY created_at,id').all(workspaceId, kind as string, resourceId).map(row => this.#row(row));
    return { ...this.canShare(principal, workspaceId), shares, comments };
  }
  share(principal: BusinessPrincipal, workspaceId: string, input: unknown): ShareRow {
    exactFields(input, ['kind', 'resourceId', 'recipientId', 'permission']);
    const { kind, resourceId, recipientId, permission } = input;
    if (!(SHARE_KINDS as readonly unknown[]).includes(kind) || !(SHARE_PERMISSIONS as readonly unknown[]).includes(permission)) throw new BusinessAccessError(400);
    if (kind === 'conversation' && permission === 'edit') throw new BusinessAccessError(400, en('A shared chat can be viewed or commented on, not edited.'));
    validId(resourceId); validId(recipientId);
    if (!this.canShare(principal, workspaceId).canShare) throw this.mode(workspaceId) === 'off' ? SHARING_OFF() : new BusinessAccessError(404);
    if (recipientId === principal.identityId) throw new BusinessAccessError(400);
    const recipient = this.#control.identities.get(recipientId); const membership = this.#control.organizationMembership(recipientId);
    if (!recipient || recipient.status !== 'active' || membership?.status !== 'active') throw new BusinessAccessError(404);
    if (permission !== 'view' && teamGuest(this.#db, recipientId)) throw new BusinessAccessError(409, en('Guests can only be given view access.'));
    this.#workspaceDb(workspaceId, db => this.#title(db, kind as ShareKind, resourceId));
    return this.#control.transaction(() => {
      if (!this.canShare(principal, workspaceId).canShare) throw new BusinessAccessError(404);
      const live = this.#db.prepare('SELECT id FROM business_shares WHERE workspace_id=? AND kind=? AND resource_id=? AND recipient_id=? AND revoked_at IS NULL').get(workspaceId, kind as string, resourceId, recipientId);
      const id = live ? String(live.id) : randomUUID();
      if (live) this.#db.prepare('UPDATE business_shares SET permission=? WHERE id=?').run(permission as string, id);
      else this.#db.prepare('INSERT INTO business_shares(id,workspace_id,kind,resource_id,recipient_id,permission,created_by,created_at) VALUES (?,?,?,?,?,?,?,?)').run(id, workspaceId, kind as string, resourceId, recipientId, permission as string, principal.identityId, Date.now());
      appendAudit(this.#db, { action: 'share.create', actorId: principal.identityId, workspaceId, subjectId: recipientId, revision: SHARE_PERMISSIONS.indexOf(permission as SharePermission) });
      return this.#row(this.#db.prepare('SELECT * FROM business_shares WHERE id=?').get(id)!);
    });
  }
  /** The person who shared, a manager of the workspace or an organization administrator. */
  revoke(principal: BusinessPrincipal, shareId: unknown): void {
    validId(shareId);
    const organization = this.#control.policy.requireOrganization(principal);
    const row = this.#db.prepare('SELECT * FROM business_shares WHERE id=? AND revoked_at IS NULL').get(shareId);
    if (!row) throw new BusinessAccessError(404);
    const workspaceId = String(row.workspace_id);
    let allowed = organization.role === 'orgadmin';
    if (!allowed) {
      try { const context = this.#control.policy.authorizeWorkspace(principal, workspaceId, 'read'); allowed = context.role === 'manager' || row.created_by === principal.identityId; }
      catch { allowed = false; }
    }
    if (!allowed) throw new BusinessAccessError(404);
    this.#control.transaction(() => {
      this.#db.prepare('UPDATE business_shares SET revoked_at=?,revoked_by=? WHERE id=? AND revoked_at IS NULL').run(Date.now(), principal.identityId, shareId);
      appendAudit(this.#db, { action: 'share.revoke', actorId: principal.identityId, workspaceId, subjectId: String(row.recipient_id) });
    });
  }
  /** A workspace member's comment on a chat or document (shown to the people it is shared with too). */
  commentInWorkspace(principal: BusinessPrincipal, workspaceId: string, input: unknown): ShareComment {
    exactFields(input, ['kind', 'resourceId', 'body']);
    if (!(SHARE_KINDS as readonly unknown[]).includes(input.kind)) throw new BusinessAccessError(400);
    validId(input.resourceId);
    this.#control.policy.authorizeWorkspace(principal, workspaceId, 'read');
    return this.#comment(principal, workspaceId, input.kind as ShareKind, input.resourceId, input.body);
  }
  #comment(principal: BusinessPrincipal, workspaceId: string, kind: ShareKind, resourceId: string, text: unknown): ShareComment {
    const body = businessText(text, SHARE_COMMENT_BYTES).trim();
    const comment = { id: randomUUID(), authorId: principal.identityId, author: this.#name(principal.identityId), body, createdAt: new Date().toISOString() };
    this.#workspaceDb(workspaceId, db => {
      db.exec('BEGIN IMMEDIATE');
      try {
        this.#title(db, kind, resourceId);
        db.prepare('INSERT INTO share_comments(id,kind,resource_id,author_id,body,created_at) VALUES (?,?,?,?,?,?)').run(comment.id, kind, resourceId, comment.authorId, body, comment.createdAt);
        appendAudit(db, { action: 'share.comment', actorId: principal.identityId, workspaceId, subjectId: resourceId });
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    });
    return comment;
  }

  // ---- the person a chat or document is shared with ----
  /** A live share for this person, with sharing still on and the workspace active. */
  #mine(principal: BusinessPrincipal, shareId: unknown): Record<string, unknown> {
    validId(shareId);
    this.#control.policy.requireOrganization(principal);
    const row = this.#db.prepare('SELECT * FROM business_shares WHERE id=? AND recipient_id=? AND revoked_at IS NULL').get(shareId, principal.identityId);
    if (!row) throw new BusinessAccessError(404);
    const workspace = this.#control.workspace(String(row.workspace_id));
    if (!workspace || workspace.status !== 'active' || this.mode(workspace.id) === 'off') throw new BusinessAccessError(404);
    return row;
  }
  sharedWithMe(principal: BusinessPrincipal) {
    this.#control.policy.requireOrganization(principal);
    const out: (ShareRow & { title: string; workspace: string })[] = [];
    for (const row of this.#db.prepare('SELECT * FROM business_shares WHERE recipient_id=? AND revoked_at IS NULL ORDER BY created_at DESC,id LIMIT 200').all(principal.identityId)) {
      const workspace = this.#control.workspace(String(row.workspace_id));
      if (!workspace || workspace.status !== 'active' || this.mode(workspace.id) === 'off') continue;
      try { out.push({ ...this.#row(row), workspace: workspace.name, title: this.#workspaceDb(workspace.id, db => this.#title(db, row.kind as ShareKind, String(row.resource_id))) }); }
      catch { /* Gone (deleted by a rule or a person): not listed. */ }
    }
    return out;
  }
  open(principal: BusinessPrincipal, shareId: unknown) {
    const row = this.#mine(principal, shareId); const share = this.#row(row);
    const workspace = this.#control.workspace(share.workspaceId)!;
    const content = this.#workspaceDb(share.workspaceId, db => {
      const title = this.#title(db, share.kind, share.resourceId);
      const comments = share.permission === 'view' ? [] : this.#comments(db, share.kind, share.resourceId);
      if (share.kind === 'conversation') {
        const messages = db.prepare('SELECT id,actor_id,role,body,created_at FROM messages WHERE conversation_id=? ORDER BY created_at,id LIMIT 200').all(share.resourceId)
          .map(m => ({ id: String(m.id), role: String(m.role), author: m.role === 'assistant' ? null : this.#name(String(m.actor_id)), body: String(m.body), createdAt: String(m.created_at) }));
        return { title, messages, comments };
      }
      const document = db.prepare('SELECT title,mime,body,created_at FROM documents WHERE id=?').get(share.resourceId)!;
      return { title, mime: String(document.mime), body: String(document.body), revision: this.#revision(db, share.resourceId), comments };
    });
    return { share, workspace: workspace.name, canComment: share.permission !== 'view', canEdit: share.permission === 'edit', ...content };
  }
  #revision(db: DatabaseSync, documentId: string): number {
    return Math.max(1, Number((db.prepare('SELECT max(revision) AS r FROM document_versions WHERE document_id=?').get(documentId) as { r: number | null }).r ?? 1));
  }
  comment(principal: BusinessPrincipal, shareId: unknown, input: unknown): ShareComment {
    exactFields(input, ['body']);
    const share = this.#row(this.#mine(principal, shareId));
    if (share.permission === 'view') throw new BusinessAccessError(404);
    return this.#comment(principal, share.workspaceId, share.kind, share.resourceId, input.body);
  }
  /** Edit access on a document: a new version; the revision it started from must still be current. */
  edit(principal: BusinessPrincipal, shareId: unknown, input: unknown) {
    exactFields(input, ['title', 'body', 'revision']);
    const share = this.#row(this.#mine(principal, shareId));
    if (share.permission !== 'edit' || share.kind !== 'document') throw new BusinessAccessError(404);
    const title = businessText(input.title, 200).trim(); const body = businessText(input.body, BUSINESS_DOCUMENT_BYTES);
    if (!Number.isSafeInteger(input.revision) || (input.revision as number) < 1) throw new BusinessAccessError(400);
    const at = new Date().toISOString();
    return this.#workspaceDb(share.workspaceId, db => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = db.prepare('SELECT d.title,d.body,d.created_at,a.actor_id FROM documents d LEFT JOIN content_authorship a ON a.kind=\'document\' AND a.resource_id=d.id WHERE d.id=?').get(share.resourceId);
        if (!current) throw new BusinessAccessError(404);
        const revision = this.#revision(db, share.resourceId);
        if (revision !== input.revision) throw new BusinessAccessError(409, en('This document changed since you opened it. Reload it, then make your change again.'));
        // The first edit keeps the original as version 1.
        if (!db.prepare('SELECT 1 FROM document_versions WHERE document_id=?').get(share.resourceId)) db.prepare('INSERT INTO document_versions(document_id,revision,title,body,editor_id,edited_at) VALUES (?,1,?,?,?,?)').run(share.resourceId, String(current.title), String(current.body), current.actor_id === null ? null : String(current.actor_id), String(current.created_at));
        db.prepare('UPDATE documents SET title=?,body=? WHERE id=?').run(title, body, share.resourceId);
        db.prepare('INSERT INTO document_versions(document_id,revision,title,body,editor_id,edited_at) VALUES (?,?,?,?,?,?)').run(share.resourceId, revision + 1, title, body, principal.identityId, at);
        db.prepare("INSERT INTO notifications(id,kind,resource_id,created_at) VALUES (?,'document.changed',?,?)").run(randomUUID(), share.resourceId, at);
        appendAudit(db, { action: 'share.edit', actorId: principal.identityId, workspaceId: share.workspaceId, subjectId: share.resourceId, revision: revision + 1 });
        db.exec('COMMIT');
        return { title, body, revision: revision + 1 };
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    });
  }

  /** Shares this person received or gave (metadata, for the departing-member export). */
  personShares(person: string) {
    return this.#db.prepare('SELECT * FROM business_shares WHERE recipient_id=? OR created_by=? ORDER BY created_at,id').all(person, person)
      .map(row => ({ ...this.#row(row), revokedAt: row.revoked_at === null ? null : iso(Number(row.revoked_at)) }));
  }
}
