// T145 (G13): a made-up home folder shaped like a real one with Claude Code, Codex and Cursor
// sessions in their standard places (Linux layout). No real session went into these.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { claudeCodeSession, codexOldSession, codexSession } from './t117-session-fixtures.ts';

export const CURSOR_COMPOSER = 'c0c0c0c0-4444-4000-8000-000000000004';
export const CURSOR_INLINE = 'c0c0c0c0-5555-4000-8000-000000000005';

/** Cursor's globalStorage/state.vscdb and one workspace folder, in its own SQLite layout. */
export function cursorUserDir(user: string): void {
  mkdirSync(join(user, 'globalStorage'), { recursive: true });
  const g = new DatabaseSync(join(user, 'globalStorage', 'state.vscdb'));
  g.exec('CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB); CREATE TABLE cursorDiskKV (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB);');
  const put = g.prepare('INSERT INTO cursorDiskKV (key, value) VALUES (?, ?)');
  const t0 = Date.parse('2026-11-22T14:00:00Z');
  put.run(`composerData:${CURSOR_COMPOSER}`, JSON.stringify({ _v: 3, composerId: CURSOR_COMPOSER, name: 'Dark mode toggle', createdAt: t0, lastUpdatedAt: t0 + 60_000, fullConversationHeadersOnly: [{ bubbleId: 'b1', type: 1 }, { bubbleId: 'b2', type: 2 }, { bubbleId: 'b3', type: 2 }, { bubbleId: 'b4', type: 2 }, { bubbleId: 'b5', type: 1 }, { bubbleId: 'b6', type: 2 }] }));
  const bubble = (id: string, v: Record<string, unknown>) => put.run(`bubbleId:${CURSOR_COMPOSER}:${id}`, Buffer.from(JSON.stringify({ _v: 2, bubbleId: id, ...v })));
  bubble('b1', { type: 1, text: 'Add a dark mode toggle to the header. Key: ghp_' + 'z'.repeat(36), createdAt: '2026-11-22T14:00:01.000Z', images: [{ path: 'shot.png' }] });
  bubble('b2', { type: 2, text: '', thinking: { text: 'Find the header.' }, createdAt: '2026-11-22T14:00:03.000Z' });
  bubble('b3', { type: 2, text: '', toolFormerData: { tool: 5, name: 'read_file', rawArgs: JSON.stringify({ target_file: 'src/Header.tsx' }), result: '{"contents":"export function Header() {}"}', status: 'completed' }, createdAt: '2026-11-22T14:00:04.000Z' });
  bubble('b4', { type: 2, text: 'Added the toggle; it remembers the choice.', toolFormerData: { tool: 7, name: 'edit_file', params: JSON.stringify({ relative_workspace_path: 'src/Header.tsx' }), status: 'completed' }, createdAt: '2026-11-22T14:00:09.000Z' });
  bubble('b5', { type: 1, text: 'Great, thanks.', createdAt: '2026-11-22T14:01:00.000Z' });
  bubble('b6', { type: 2, text: 'Glad to help.', createdAt: '2026-11-22T14:01:02.000Z' });
  // An older composer keeps its messages inline; an empty one (nothing from you) is left out.
  put.run(`composerData:${CURSOR_INLINE}`, JSON.stringify({ _v: 1, composerId: CURSOR_INLINE, createdAt: t0 - 86_400_000, conversation: [{ type: 1, bubbleId: 'x1', text: 'Why does the build fail?' }, { type: 2, bubbleId: 'x2', text: 'A missing import in main.ts.' }] }));
  put.run('composerData:empty', JSON.stringify({ _v: 3, composerId: 'empty', createdAt: t0, fullConversationHeadersOnly: [] }));
  g.close();
  // The workspace: which folder those chats belong to, and the older chat panel's tabs.
  const ws = join(user, 'workspaceStorage', '9f8e7d6c5b4a');
  mkdirSync(ws, { recursive: true });
  writeFileSync(join(ws, 'workspace.json'), JSON.stringify({ folder: 'file:///home/dev/projects/my%20site' }));
  const w = new DatabaseSync(join(ws, 'state.vscdb'));
  w.exec('CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB);');
  const item = w.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)');
  item.run('composer.composerData', JSON.stringify({ allComposers: [{ composerId: CURSOR_COMPOSER, name: 'Dark mode toggle' }], selectedComposerIds: [CURSOR_COMPOSER] }));
  item.run('workbench.panel.aichat.view.aichat.chatdata', JSON.stringify({ tabs: [{ tabId: 'tab-1', chatTitle: 'Regex help', lastSendTime: Date.parse('2025-02-01T10:00:00Z'), bubbles: [{ type: 'user', id: 'u', text: 'A regex for dates?' }, { type: 'ai', id: 'a', text: '\\d{4}-\\d{2}-\\d{2}' }] }, { tabId: 'tab-2', bubbles: [] }] }));
  w.close();
}

/** A home folder with all three tools' sessions where they keep them, plus a stray file elsewhere. */
export function fakeHome(home: string): void {
  const cc = join(home, '.claude', 'projects', '-home-dev-projects-todo-api');
  mkdirSync(cc, { recursive: true });
  // A session still being written: its last line is cut off (skipped, the rest is read).
  writeFileSync(join(cc, 'cc0f5e1a-1111-4a2b-9c3d-000000000001.jsonl'), `${claudeCodeSession()}{"type":"user","message":{"ro`);
  const day = join(home, '.codex', 'sessions', '2026', '11', '21');
  mkdirSync(day, { recursive: true });
  writeFileSync(join(day, 'rollout-2026-11-21T08-00-00-0199aa00-2222-7c3d-8e4f-000000000002.jsonl'), codexSession());
  writeFileSync(join(home, '.codex', 'sessions', 'rollout-2025-05-01-0188bb00-3333-4000-8000-000000000003.jsonl'), codexOldSession());
  // Not a session file (Codex keeps its history here): never read.
  writeFileSync(join(home, '.codex', 'history.jsonl'), '{"session_id":"x","text":"not a session"}\n');
  cursorUserDir(join(home, '.config', 'Cursor', 'User'));
  // Outside every standard place: never looked at.
  mkdirSync(join(home, 'Documents'), { recursive: true });
  writeFileSync(join(home, 'Documents', 'other.jsonl'), claudeCodeSession());
}
