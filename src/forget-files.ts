// Forget reaches the notes she kept herself (owner decision 2026-11-29): text notes files she wrote to
// a workspace with her own file tools, and her project notes. Lines naming what was forgotten are
// removed; nothing else in the file changes. Code and files she did not write are never touched.
import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { extname } from 'node:path';
import type { AppContext } from './chat.ts';
import { isSecretPath, resolveInside, workspaceDir, workspacesBase } from './tools/workspace.ts';
import { editPaths } from './tools/multi-edit.ts';

/** Notes are plain text: these endings (or none). A program file is never rewritten by a forget. */
const NOTE_EXT = new Set(['', '.md', '.markdown', '.txt', '.text', '.org', '.rst', '.notes']);
const MAX_BYTES = 1_000_000;

/** The workspace files she wrote herself (write_file or edit_file that worked), newest first, once each. */
export function ownWrittenFiles(app: AppContext): { workspace: string; path: string }[] {
  let rows: { meta: string | null; workspace: string }[] = [];
  try {
    rows = app.store.db
      .prepare("SELECT m.meta, c.workspace FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.role = 'tool' AND c.partner IS NULL AND (m.meta LIKE '%\"write_file\"%' OR m.meta LIKE '%\"edit_file\"%') ORDER BY m.id DESC LIMIT 5000")
      .all() as { meta: string | null; workspace: string }[];
  } catch {
    return [];
  }
  const seen = new Set<string>();
  const out: { workspace: string; path: string }[] = [];
  for (const r of rows) {
    let meta: { name?: unknown; status?: unknown; args?: Record<string, unknown> } = {};
    try {
      meta = JSON.parse(r.meta ?? '{}');
    } catch {
      continue;
    }
    if ((meta.name !== 'write_file' && meta.name !== 'edit_file') || meta.status !== 'ok') continue;
    const paths = meta.name === 'edit_file' ? editPaths(meta.args ?? {}) : [typeof meta.args?.path === 'string' ? meta.args.path : ''];
    for (const raw of paths) {
      const p = raw.trim();
      if (!p) continue;
      const key = `${r.workspace}\u0000${p}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ workspace: String(r.workspace || 'main'), path: p });
    }
  }
  return out;
}

/**
 * Removes the lines that match any of `needles` from her own notes files and her project notes.
 * Returns the files changed (workspace/path) and how many project notes went. Never throws.
 */
export function forgetInOwnNotes(app: AppContext, needles: RegExp[]): { files: string[]; projectNotes: number } {
  const files: string[] = [];
  let projectNotes = 0;
  if (!needles.length) return { files, projectNotes };
  const hit = (s: string) => needles.some((n) => n.test(s));
  for (const f of ownWrittenFiles(app)) {
    try {
      if (!NOTE_EXT.has(extname(f.path).toLowerCase()) || isSecretPath(f.path)) continue;
      const abs = resolveInside(workspaceDir(workspacesBase(app), f.workspace), f.path);
      if (!existsSync(abs)) continue;
      const st = lstatSync(abs);
      if (!st.isFile() || st.size > MAX_BYTES) continue;
      const text = readFileSync(abs, 'utf8');
      if (text.includes('\u0000') || !hit(text)) continue;
      const kept = text.split(/(?<=\n)/).filter((line) => !hit(line));
      writeFileSync(abs, kept.join(''));
      files.push(`${f.workspace}/${f.path.replace(/^[/\\]+/, '')}`);
    } catch {
      /* a file that can't be read or written is left as it is */
    }
  }
  try {
    const rows = app.store.db.prepare('SELECT id, text FROM project_notes').all() as { id: number; text: string }[];
    const del = app.store.db.prepare('DELETE FROM project_notes WHERE id = ?');
    for (const r of rows) if (hit(r.text)) projectNotes += Number(del.run(r.id).changes);
  } catch {
    /* no project notes table in this space */
  }
  return { files, projectNotes };
}
