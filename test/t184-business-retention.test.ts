// T184 (C36): business retention rules (preview, grace, automatic deletion with an audit line, paused by
// a legal hold), sharing a chat or document with a teammate (view / comment / edit, revocation, off by
// default) and the departing-member export. Also: an existing instance keeps every row after the update.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createBusinessRuntime } from '../src/business/runtime.ts';
import { BusinessRetention } from '../src/business/retention.ts';
import { openWorkspaceDatabase } from '../src/business/workspaces.ts';
import { AUDIT_ACTIONS } from '../src/business/audit.ts';
import { contentFixture } from './helpers/business-content.ts';

type Fixture = Awaited<ReturnType<typeof contentFixture>>;
const DAY = 86_400_000;
const T0 = Date.parse('2026-06-01T00:00:00Z');
const at = (days: number) => new Date(T0 + days * DAY).toISOString();
const json = async (r: Response) => { const text = await r.text(); try { return JSON.parse(text); } catch { return text; } };

function space(f: Fixture) {
  const w = f.runtime.control.createWorkspace(f.admin.principal, { name: 'Sales' });
  const editor = f.add('Blake'); const viewer = f.add('Casey'); const outsider = f.add('Drew');
  f.grant(w.id, editor, 'contributor'); f.grant(w.id, viewer, 'viewer');
  return { w, editor, viewer, outsider };
}
/** Writes content with chosen dates straight into the workspace database. */
function put(f: Fixture, workspaceId: string, write: (db: DatabaseSync) => void) {
  const db = openWorkspaceDatabase(f.profile, workspaceId);
  try { write(db); } finally { db.close(); }
}
function chat(db: DatabaseSync, actor: string, title: string, created: string, lastMessage?: string) {
  const id = randomUUID();
  db.prepare('INSERT INTO conversations(id,title,created_at) VALUES (?,?,?)').run(id, title, created);
  db.prepare("INSERT INTO content_authorship(kind,resource_id,actor_id) VALUES ('conversation',?,?)").run(id, actor);
  db.prepare("INSERT INTO messages(id,conversation_id,actor_id,role,body,created_at) VALUES (?,?,?,'user',?,?)").run(randomUUID(), id, actor, `${title} text`, created);
  if (lastMessage) db.prepare("INSERT INTO messages(id,conversation_id,actor_id,role,body,created_at) VALUES (?,?,?,'assistant',?,?)").run(randomUUID(), id, actor, 'reply', lastMessage);
  return id;
}
function doc(db: DatabaseSync, actor: string, title: string, created: string) {
  const id = randomUUID();
  db.prepare("INSERT INTO documents(id,title,mime,body,created_at) VALUES (?,?,'text/markdown',?,?)").run(id, title, `${title} body`, created);
  db.prepare("INSERT INTO content_authorship(kind,resource_id,actor_id) VALUES ('document',?,?)").run(id, actor);
  db.prepare('INSERT INTO citations(id,document_id,excerpt) VALUES (?,?,?)').run(randomUUID(), id, 'quote');
  return id;
}
const count = (f: Fixture, w: string, table: string) => { const db = openWorkspaceDatabase(f.profile, w); try { return Number((db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n); } finally { db.close(); } };

test('retention: nothing is deleted without a rule; rules are for organization administrators only', async () => {
  const f = await contentFixture();
  try {
    const { w, editor } = space(f);
    put(f, w.id, db => { chat(db, f.admin.principal.identityId, 'Ancient', at(-3000)); doc(db, f.admin.principal.identityId, 'Old spec', at(-3000)); });
    const retention = new BusinessRetention({ profile: f.profile, control: f.runtime.control, now: () => T0 });
    assert.deepEqual(retention.runAll(), []);
    assert.equal(retention.runWorkspace(w.id).deleted.chats, 0);
    assert.equal(count(f, w.id, 'conversations'), 1); assert.equal(count(f, w.id, 'documents'), 1);
    const view = await json(await f.request(`/api/business/workspaces/${w.id}/retention`));
    assert.deepEqual(view.rules, []);
    assert.deepEqual([view.preview.chats, view.preview.files, view.preview.activity], [null, null, null]);
    assert.equal((await f.request(`/api/business/workspaces/${w.id}/retention`, editor)).status, 403);
    assert.equal((await f.request(`/api/business/workspaces/${w.id}/retention`, editor, { chats: 30 })).status, 403);
    // Only the listed choices; the activity log keeps at least 90 days; unknown fields refused.
    for (const bad of [{ chats: 45 }, { activity: 30 }, { chats: -1 }, { chats: 30, pages: 30 }]) assert.equal((await f.request(`/api/business/workspaces/${w.id}/retention`, f.admin, bad)).status, 400);
  } finally { await f.close(); }
});

test('retention: preview, grace before the first deletion, automatic deletion with one audit line', async () => {
  const f = await contentFixture();
  try {
    const { w } = space(f);
    const me = f.admin.principal.identityId;
    let ids: Record<string, string> = {};
    put(f, w.id, db => {
      ids = { old: chat(db, me, 'Q1 pipeline', at(-100)), revived: chat(db, me, 'Revived', at(-100), at(-2)), fresh: chat(db, me, 'This week', at(-1)), oldDoc: doc(db, me, 'Old spec', at(-200)), newDoc: doc(db, me, 'New spec', at(-3)) };
      db.prepare("INSERT INTO notifications(id,kind,resource_id,created_at) VALUES (?,'conversation.changed',?,?)").run(randomUUID(), ids.old, at(-100));
    });
    let now = T0;
    const retention = new BusinessRetention({ profile: f.profile, control: f.runtime.control, now: () => now });
    const draft = retention.preview(f.admin.principal, w.id, { chats: 30, files: 180 });
    assert.deepEqual(draft.chats!.items.map(item => item.title), ['Q1 pipeline']);
    assert.deepEqual(draft.files!.items.map(item => item.title), ['Old spec']);
    assert.equal(draft.held, false);
    // Saving the rule shows the same preview and starts after the grace days.
    const saved = retention.set(f.admin.principal, w.id, { chats: 30, files: 180 });
    assert.equal(saved.rules.length, 2);
    assert.equal(saved.rules[0].startsAt, new Date(T0 + 7 * DAY).toISOString());
    assert.equal(saved.preview.chats!.count, 1);
    assert.equal(retention.runWorkspace(w.id).deleted.chats, 0, 'nothing goes during the grace days');
    assert.equal(count(f, w.id, 'conversations'), 3);
    now = T0 + 8 * DAY; // 'Revived' last moved 10 days ago and stays; 'This week' stays.
    const run = retention.runWorkspace(w.id);
    assert.deepEqual(run.deleted, { chats: 1, files: 1, activity: 0 });
    assert.equal(count(f, w.id, 'conversations'), 2); assert.equal(count(f, w.id, 'documents'), 1);
    assert.equal(count(f, w.id, 'citations'), 1, 'the old document’s citation went with it');
    put(f, w.id, db => {
      assert.equal(db.prepare('SELECT 1 FROM messages WHERE conversation_id=?').get(ids.old), undefined);
      assert.equal(db.prepare('SELECT 1 FROM notifications WHERE resource_id=?').get(ids.old), undefined);
      const line = db.prepare("SELECT revision,actor_id FROM business_audit WHERE action='retention.delete'").all();
      assert.deepEqual(line.map(r => [r.revision, r.actor_id]), [[2, null]]);
    });
    assert.equal(f.runtime.control.database.prepare("SELECT revision FROM business_audit WHERE action='retention.delete' AND workspace_id=?").get(w.id)?.revision, 2);
    assert.equal(f.runtime.control.database.prepare("SELECT count(*) AS n FROM business_audit WHERE action='retention.set'").get()?.n, 2);
    // A second run finds nothing more and writes no line.
    assert.deepEqual(retention.runWorkspace(w.id).deleted, { chats: 0, files: 0, activity: 0 });
    put(f, w.id, db => assert.equal(db.prepare("SELECT count(*) AS n FROM business_audit WHERE action='retention.delete'").get()?.n, 1));
    // A longer rule keeps its start; removing a rule (null) keeps everything again.
    const longer = retention.set(f.admin.principal, w.id, { chats: 90 });
    assert.equal(longer.rules.find(rule => rule.kind === 'chats')!.startsAt, new Date(T0 + 7 * DAY).toISOString());
    assert.deepEqual(retention.set(f.admin.principal, w.id, { chats: null, files: null }).rules, []);
  } finally { await f.close(); }
});

test('retention: a legal hold pauses deletion; the activity log rule keeps the run line', async () => {
  const f = await contentFixture();
  try {
    const { w } = space(f);
    const me = f.admin.principal.identityId;
    put(f, w.id, db => { chat(db, me, 'Old', at(-400)); db.prepare("INSERT INTO business_audit(at,action,actor_id,workspace_id) VALUES (?,'content.send',?,?)").run(T0 - 400 * DAY, me, w.id); });
    let now = T0;
    const retention = new BusinessRetention({ profile: f.profile, control: f.runtime.control, now: () => now });
    retention.set(f.admin.principal, w.id, { chats: 365, activity: 365 });
    assert.equal((await f.request(`/api/business/workspaces/${w.id}/hold`, f.admin, { on: true })).status, 200);
    now = T0 + 10 * DAY;
    const paused = retention.runWorkspace(w.id);
    assert.equal(paused.paused, true);
    assert.equal(count(f, w.id, 'conversations'), 1);
    assert.equal(retention.view(f.admin.principal, w.id).lastRun!.paused, true);
    assert.equal(retention.view(f.admin.principal, w.id).preview.held, true);
    assert.equal((await f.request(`/api/business/workspaces/${w.id}/hold`, f.admin, { on: false })).status, 200);
    const run = retention.runWorkspace(w.id);
    assert.equal(run.deleted.chats, 1);
    assert.equal(run.deleted.activity, 1);
    put(f, w.id, db => {
      assert.equal(db.prepare("SELECT count(*) AS n FROM business_audit WHERE action='content.send' AND at < ?").get(T0 - 300 * DAY)?.n, 0);
      assert.equal(db.prepare("SELECT revision FROM business_audit WHERE action='retention.delete'").get()?.revision, 2);
      assert.ok(db.prepare("SELECT 1 FROM business_audit WHERE action='content.hold'").get(), 'recent activity stays');
    });
  } finally { await f.close(); }
});

test('sharing: off by default; view, comment and edit; revocation; turning sharing off ends every share', async () => {
  const f = await contentFixture();
  try {
    const { w, editor, viewer, outsider } = space(f);
    const me = f.admin.principal.identityId;
    let docId = ''; let chatId = '';
    put(f, w.id, db => { docId = doc(db, editor.principal.identityId, 'Price list', at(0)); chatId = chat(db, me, 'Deal room', at(0)); });
    const shares = `/api/business/workspaces/${w.id}/shares`;
    const offer = (permission: string, kind = 'document', resourceId = docId) => ({ kind, resourceId, recipientId: outsider.principal.identityId, permission });
    assert.deepEqual(await json(await f.request(`/api/business/workspaces/${w.id}/sharing`, editor)), { mode: 'off', canShare: false });
    const off = await f.request(shares, editor, offer('view'));
    assert.equal(off.status, 409);
    assert.match((await off.json()).error, /Sharing is off/);
    // Only an organization administrator changes the mode.
    assert.equal((await f.request(`/api/business/workspaces/${w.id}/sharing`, editor, { mode: 'members' })).status, 403);
    assert.equal((await f.request(`/api/business/workspaces/${w.id}/sharing`, f.admin, { mode: 'managers' })).status, 200);
    assert.equal((await f.request(shares, editor, offer('view'))).status, 404, 'managers only: a contributor cannot share');
    assert.equal((await f.request(`/api/business/workspaces/${w.id}/sharing`, f.admin, { mode: 'members' })).status, 200);
    assert.equal((await f.request(shares, viewer, offer('view'))).status, 404, 'view-only members never share');
    assert.equal((await f.request(shares, editor, offer('edit', 'conversation', chatId))).status, 400, 'a chat is not edited');
    assert.equal((await f.request(shares, editor, { ...offer('view'), recipientId: editor.principal.identityId })).status, 400);
    const given = await f.request(shares, editor, offer('view'));
    assert.equal(given.status, 201);
    const share = await given.json();
    assert.equal(share.recipient, 'Drew');
    // The outsider still has no workspace access, only the shared item.
    assert.equal((await f.request(`/api/business/workspaces/${w.id}/documents/${docId}`, outsider)).status, 404);
    const mine = await json(await f.request('/api/business/shared', outsider));
    assert.deepEqual(mine.map((s: { title: string; workspace: string; permission: string }) => [s.title, s.workspace, s.permission]), [['Price list', 'Sales', 'view']]);
    const opened = await json(await f.request(`/api/business/shared/${share.id}`, outsider));
    assert.equal(opened.body, 'Price list body');
    assert.deepEqual([opened.canComment, opened.canEdit], [false, false]);
    assert.equal((await f.request(`/api/business/shared/${share.id}/comments`, outsider, { body: 'hi' })).status, 404);
    assert.equal((await f.request(`/api/business/shared/${share.id}`, viewer)).status, 404, 'a share is for its recipient only');
    // Upgrade to comment, then edit (the same share).
    assert.equal((await json(await f.request(shares, editor, offer('comment')))).id, share.id);
    assert.equal((await f.request(`/api/business/shared/${share.id}/comments`, outsider, { body: 'Is the 10% still right?' })).status, 201);
    assert.equal((await f.request(`/api/business/shared/${share.id}`, outsider, { title: 'Price list', body: 'x', revision: 1 })).status, 404);
    await f.request(shares, editor, offer('edit'));
    const edited = await f.request(`/api/business/shared/${share.id}`, outsider, { title: 'Price list 2027', body: 'New prices', revision: 1 });
    assert.equal(edited.status, 200);
    assert.equal((await edited.json()).revision, 2);
    assert.equal((await f.request(`/api/business/shared/${share.id}`, outsider, { title: 'Stale', body: 'old', revision: 1 })).status, 409);
    put(f, w.id, db => {
      assert.deepEqual(db.prepare('SELECT revision,body,editor_id FROM document_versions WHERE document_id=? ORDER BY revision').all(docId).map(r => [r.revision, r.body, r.editor_id]), [[1, 'Price list body', editor.principal.identityId], [2, 'New prices', outsider.principal.identityId]]);
      assert.throws(() => db.prepare("UPDATE document_versions SET body='rewritten' WHERE revision=1").run(), /SARA_EDIT_HISTORY/);
    });
    assert.equal((await json(await f.request(`/api/business/workspaces/${w.id}/documents/${docId}`, viewer))).body, 'New prices');
    // Workspace members see who has access and the comments, and can answer.
    const access = await json(await f.request(`${shares}?kind=document&id=${docId}`, viewer));
    assert.deepEqual(access.shares.map((s: { recipient: string; permission: string }) => [s.recipient, s.permission]), [['Drew', 'edit']]);
    assert.deepEqual(access.comments.map((c: { author: string; body: string }) => [c.author, c.body]), [['Drew', 'Is the 10% still right?']]);
    assert.equal((await f.request(`/api/business/workspaces/${w.id}/share-comments`, viewer, { kind: 'document', resourceId: docId, body: 'Yes' })).status, 201);
    assert.equal((await json(await f.request(`/api/business/shared/${share.id}`, outsider))).comments.length, 2);
    // Revocation: a viewer can't, the person who shared can.
    assert.equal((await f.request(`/api/business/shares/${share.id}/revoke`, viewer, {})).status, 404);
    assert.equal((await f.request(`/api/business/shares/${share.id}/revoke`, editor, {})).status, 200);
    assert.equal((await f.request(`/api/business/shared/${share.id}`, outsider)).status, 404);
    assert.deepEqual(await json(await f.request('/api/business/shared', outsider)), []);
    // Turning sharing off ends every live share of the workspace.
    const again = await json(await f.request(shares, editor, offer('comment', 'conversation', chatId)));
    assert.equal((await json(await f.request(`/api/business/shared/${again.id}`, outsider))).title, 'Deal room');
    assert.deepEqual(await json(await f.request(`/api/business/workspaces/${w.id}/sharing`, f.admin, { mode: 'off' })), { mode: 'off', ended: 1 });
    assert.equal((await f.request(`/api/business/workspaces/${w.id}/sharing`, f.admin, { mode: 'members' })).status, 200);
    assert.equal((await f.request(`/api/business/shared/${again.id}`, outsider)).status, 404, 'turning it back on does not bring old shares back');
    const actions = f.runtime.control.database.prepare("SELECT action FROM business_audit WHERE action IN ('sharing.set','share.create','share.revoke') ORDER BY id").all().map(r => r.action);
    assert.deepEqual(actions, ['sharing.set', 'sharing.set', 'share.create', 'share.create', 'share.create', 'share.revoke', 'share.create', 'sharing.set', 'sharing.set']);
  } finally { await f.close(); }
});

test('sharing: a retention rule that deletes a shared item ends its share', async () => {
  const f = await contentFixture();
  try {
    const { w, outsider } = space(f);
    let docId = '';
    put(f, w.id, db => { docId = doc(db, f.admin.principal.identityId, 'Old', at(-400)); });
    f.runtime.shares.setMode(f.admin.principal, w.id, { mode: 'managers' });
    const share = f.runtime.shares.share(f.admin.principal, w.id, { kind: 'document', resourceId: docId, recipientId: outsider.principal.identityId, permission: 'comment' });
    f.runtime.shares.comment(outsider.principal, share.id, { body: 'note' });
    let now = T0;
    const retention = new BusinessRetention({ profile: f.profile, control: f.runtime.control, now: () => now });
    retention.set(f.admin.principal, w.id, { files: 365 });
    now = T0 + 8 * DAY;
    assert.equal(retention.runWorkspace(w.id).deleted.files, 1);
    assert.equal(count(f, w.id, 'share_comments'), 0);
    assert.notEqual(f.runtime.control.database.prepare('SELECT revoked_at FROM business_shares WHERE id=?').get(share.id)?.revoked_at, null);
    assert.deepEqual(f.runtime.shares.sharedWithMe(outsider.principal), []);
  } finally { await f.close(); }
});

test('departing member: one export with their chats, messages, documents, comments, versions, pages and shares', async () => {
  const f = await contentFixture();
  try {
    const { w, editor, outsider } = space(f);
    const person = editor.principal.identityId;
    let docId = '';
    put(f, w.id, db => { chat(db, person, 'Blake’s chat', at(0)); docId = doc(db, person, 'Blake’s doc', at(0)); chat(db, f.admin.principal.identityId, 'Not Blake’s', at(0)); });
    assert.equal((await f.request(`/api/business/workspaces/${w.id}/pages`, editor, { title: 'Blake’s page', body: 'text' })).status, 201);
    f.runtime.shares.setMode(f.admin.principal, w.id, { mode: 'members' });
    f.runtime.shares.share(editor.principal, w.id, { kind: 'document', resourceId: docId, recipientId: outsider.principal.identityId, permission: 'view' });
    f.runtime.shares.commentInWorkspace(editor.principal, w.id, { kind: 'document', resourceId: docId, body: 'Blake’s comment' });
    assert.equal((await f.request(`/api/business/org/users/${person}/export`, editor)).status, 403);
    const response = await f.request(`/api/business/org/users/${person}/export`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-disposition') ?? '', /attachment; filename="export-Blake\.json"/);
    const data = await response.json();
    assert.equal(data.kind, 'business-member-export');
    assert.equal(data.person.name, 'Blake');
    const ws = data.workspaces[0];
    assert.deepEqual(ws.conversations.map((c: { title: string }) => c.title), ['Blake’s chat']);
    assert.deepEqual(ws.messages.map((m: { body: string }) => m.body), ['Blake’s chat text']);
    assert.deepEqual(ws.documents.map((d: { title: string }) => d.title), ['Blake’s doc']);
    assert.deepEqual(ws.comments.map((c: { body: string }) => c.body), ['Blake’s comment']);
    assert.deepEqual(data.pages[0].pages.map((p: { title: string }) => p.title), ['Blake’s page']);
    assert.deepEqual(data.shares.map((s: { recipient: string }) => s.recipient), ['Drew']);
    assert.equal(f.runtime.control.database.prepare("SELECT subject_id FROM business_audit WHERE action='person.export'").get()?.subject_id, person);
    assert.equal(count(f, w.id, 'conversations'), 2, 'an export deletes nothing');
  } finally { await f.close(); }
});

test('update: an instance from before T184 keeps every row; no rule, no sharing, no deletion', async () => {
  const f = await contentFixture();
  let closed = false;
  try {
    const { w } = space(f);
    const me = f.admin.principal.identityId;
    const ids = await f.seed(w.id, 'canary-T184');
    put(f, w.id, db => { chat(db, me, 'Ancient', at(-3000)); });
    assert.equal((await f.request(`/api/business/workspaces/${w.id}/pages`, f.admin, { title: 'Kept page', body: 'kept' })).status, 201);
    const before = { audit: f.runtime.control.database.prepare('SELECT count(*) AS n FROM business_audit').get()?.n, workspaceAudit: count(f, w.id, 'business_audit') };
    await f.runtime.close(); closed = true;
    // Turn both databases back into their 3.67 shape: no T184 tables, and audit CHECK lists without the new actions.
    const old = AUDIT_ACTIONS.filter(action => !['retention.set', 'retention.delete', 'sharing.set', 'share.create', 'share.revoke', 'share.comment', 'share.edit', 'person.export'].includes(action));
    const downgrade = (path: string, drops: string[]) => {
      const db = new DatabaseSync(path);
      try {
        for (const table of drops) db.exec(`DROP TABLE IF EXISTS ${table}`);
        const triggers = db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND instr(sql,'business_audit')>0").all();
        for (const trigger of triggers) db.exec(`DROP TRIGGER "${trigger.name}"`);
        db.exec(`CREATE TABLE audit_old (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, action TEXT NOT NULL CHECK(action IN (${old.map(a => `'${a}'`).join(',')})), actor_id TEXT, workspace_id TEXT, subject_id TEXT, revision INTEGER CHECK(revision>=0));
          INSERT INTO audit_old SELECT * FROM business_audit; DROP TABLE business_audit; ALTER TABLE audit_old RENAME TO business_audit;`);
        for (const trigger of triggers) db.exec(String(trigger.sql));
      } finally { db.close(); }
    };
    const controlPath = join(f.profile.businessDir, 'business.db');
    downgrade(controlPath, ['business_retention_rules', 'business_retention_runs', 'business_sharing', 'business_shares']);
    downgrade(join(f.profile.businessDir, 'workspaces', w.id, 'content.db'), ['share_comments', 'document_versions']);
    const runtime = createBusinessRuntime({ profile: f.profile, origin: f.runtime.origin });
    try {
      assert.equal(runtime.control.database.prepare('SELECT count(*) AS n FROM business_audit').get()?.n, before.audit);
      runtime.retention.runAll();
      const db = openWorkspaceDatabase(f.profile, w.id);
      try {
        assert.equal(Number(db.prepare('SELECT count(*) AS n FROM business_audit').get()?.n), before.workspaceAudit);
        for (const [table, id] of [['conversations', ids.conversation], ['messages', ids.message], ['documents', ids.document], ['uploads', ids.upload], ['memories', ids.memory], ['citations', ids.citation]]) assert.ok(db.prepare(`SELECT 1 FROM ${table} WHERE id=?`).get(id), table);
        assert.equal(Number(db.prepare('SELECT count(*) AS n FROM conversations').get()?.n), 2);
        assert.equal(Number(db.prepare("SELECT count(*) AS n FROM pages WHERE title='Kept page'").get()?.n), 1);
      } finally { db.close(); }
      assert.equal(runtime.shares.mode(w.id), 'off');
      assert.deepEqual(runtime.retention.view(f.admin.principal, w.id).rules, []);
      // The rebuilt audit table takes the new actions.
      runtime.shares.setMode(f.admin.principal, w.id, { mode: 'managers' });
    } finally { await runtime.close(); }
  } finally { if (!closed) await f.close(); else rmSync(f.dir, { recursive: true, force: true }); }
});

test('the team page loads: /identity.js (the product name) is served to the business page', async () => {
  const f = await contentFixture();
  try {
    const response = await fetch(f.runtime.origin + '/identity.js');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /javascript/);
    const source = await response.text();
    assert.match(source, /export function withBrand/);
    assert.doesNotMatch(source, /: string\)/, 'types are stripped');
    for (const file of ['/business-shares.js', '/business-retention.js']) assert.equal((await fetch(f.runtime.origin + file)).status, 200, file);
  } finally { await f.close(); }
});
