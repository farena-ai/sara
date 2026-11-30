// T184 (C36): everything one person wrote in the business instance, for a departing member.
// Organization administrators only. Per workspace: the chats they started, the messages they sent,
// the documents and files they added, their comments on shared items and the document versions they
// saved; their team pages (C16 export); and the shares they gave or received (metadata). Nothing is
// deleted. One `person.export` audit line.
import type { DatabaseSync } from 'node:sqlite';
import { appendAudit } from './audit.ts';
import type { BusinessPages } from './pages.ts';
import { BusinessAccessError, validId } from './policy.ts';
import type { BusinessProfile } from './profile.ts';
import type { BusinessShares } from './shares.ts';
import type { BusinessControlStore } from './store.ts';
import type { BusinessPrincipal } from './types.ts';
import { openWorkspaceDatabase } from './workspaces.ts';

const rows = (db: DatabaseSync, sql: string, ...params: string[]) => db.prepare(sql).all(...params).map(row => ({ ...row }));

export function exportMember(deps: { profile: BusinessProfile; control: BusinessControlStore; pages: BusinessPages; shares: BusinessShares }, principal: BusinessPrincipal, person: string) {
  deps.control.policy.requireOrganizationAdmin(principal); validId(person);
  const identity = deps.control.identities.get(person); if (!identity) throw new BusinessAccessError(404);
  const workspaces = [];
  for (const row of deps.control.database.prepare('SELECT id,name FROM workspaces ORDER BY created_at,id').all()) {
    const id = String(row.id);
    const db = openWorkspaceDatabase(deps.profile, id);
    try {
      const data = {
        conversations: rows(db, "SELECT c.id,c.title,c.created_at AS createdAt FROM conversations c JOIN content_authorship a ON a.kind='conversation' AND a.resource_id=c.id WHERE a.actor_id=? ORDER BY c.created_at,c.id", person),
        messages: rows(db, "SELECT m.id,m.conversation_id AS conversationId,c.title AS conversation,m.body,m.created_at AS createdAt FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.actor_id=? AND m.role='user' ORDER BY m.created_at,m.id", person),
        documents: rows(db, "SELECT d.id,d.title,d.mime,d.body,d.created_at AS createdAt FROM documents d JOIN content_authorship a ON a.kind='document' AND a.resource_id=d.id WHERE a.actor_id=? ORDER BY d.created_at,d.id", person),
        files: rows(db, "SELECT u.id,u.name,u.mime,u.body,u.created_at AS createdAt FROM uploads u JOIN content_authorship a ON a.kind='upload' AND a.resource_id=u.id WHERE a.actor_id=? ORDER BY u.created_at,u.id", person),
        documentVersions: rows(db, 'SELECT document_id AS documentId,revision,title,body,edited_at AS editedAt FROM document_versions WHERE editor_id=? ORDER BY document_id,revision', person),
        comments: rows(db, 'SELECT id,kind,resource_id AS resourceId,body,created_at AS createdAt FROM share_comments WHERE author_id=? ORDER BY created_at,id', person),
      };
      if (Object.values(data).some(list => list.length)) workspaces.push({ id, name: String(row.name), ...data });
    } finally { db.close(); }
  }
  const pages = deps.pages.exportPerson(principal, person).workspaces;
  const shares = deps.shares.personShares(person);
  deps.control.transaction(() => appendAudit(deps.control.database, { action: 'person.export', actorId: principal.identityId, subjectId: person }));
  return { kind: 'business-member-export', version: 1, person: { id: person, name: identity.name }, exportedAt: new Date().toISOString(), workspaces, pages, shares };
}
