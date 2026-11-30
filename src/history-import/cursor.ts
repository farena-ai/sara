// T145 (G13): chats from the Cursor editor, read from its own SQLite files on this computer (read-only).
// Cursor keeps them in its user folder (Windows %APPDATA%\Cursor\User, macOS ~/Library/Application
// Support/Cursor/User, Linux ~/.config/Cursor/User). Format as observed and as described by public
// export tools (checked 2026-11; Cursor does not document it, so it may change):
// - globalStorage/state.vscdb, table cursorDiskKV(key, value):
//   'composerData:<id>' → { composerId, name?, createdAt (ms), lastUpdatedAt?, fullConversationHeadersOnly:
//   [{ bubbleId, type }] } (older versions keep the messages inline as `conversation: [bubble…]`), and
//   'bubbleId:<composerId>:<bubbleId>' → { type: 1 (you) | 2 (Cursor), text, createdAt?, toolFormerData?:
//   { name, rawArgs | params }, thinking? }.
// - workspaceStorage/<hash>/workspace.json { folder: 'file:///…' } names the project folder; its own
//   state.vscdb (table ItemTable) has 'composer.composerData' → { allComposers: [{ composerId }] } (which
//   chats belong to that folder) and the older chat panel 'workbench.panel.aichat.view.aichat.chatdata'
//   → { tabs: [{ tabId, chatTitle, lastSendTime, bubbles: [{ type: 'user' | 'ai', text }] }] }.
// Only the folder's last name is kept; the files are opened read-only and never changed.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { finish, stepLabel, Turns } from './sessions.ts';
import { type ImportedConversation, isoTime, noSkips, type ParsedExport } from './types.ts';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : undefined);
const MAX_WORKSPACES = 2000;

function json(v: unknown): unknown {
  const text = typeof v === 'string' ? v : v instanceof Uint8Array ? Buffer.from(v).toString('utf8') : '';
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** A SQLite file opened read-only (undefined when missing or unreadable). */
function open(path: string): DatabaseSync | undefined {
  if (!existsSync(path)) return undefined;
  try {
    return new DatabaseSync(path, { readOnly: true });
  } catch {
    return undefined;
  }
}

function hasTable(db: DatabaseSync, name: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

/** The project folder of each workspace: its folder's URI decoded, and the chats it lists. */
function workspaces(userDir: string): { folder: string | null; db: string }[] {
  const base = join(userDir, 'workspaceStorage');
  let names: string[] = [];
  try {
    names = readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.isSymbolicLink()).map((e) => e.name).slice(0, MAX_WORKSPACES);
  } catch {
    return [];
  }
  return names.map((n) => {
    const meta = obj(json(safeRead(join(base, n, 'workspace.json'))));
    const uri = typeof meta?.folder === 'string' ? meta.folder : typeof meta?.workspace === 'string' ? meta.workspace : '';
    let folder: string | null = null;
    if (uri) {
      try {
        folder = decodeURIComponent(uri.replace(/^[a-z-]+:\/\/[^/]*/i, ''));
      } catch {
        folder = null;
      }
    }
    return { folder, db: join(base, n, 'state.vscdb') };
  });
}

function safeRead(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

function itemValue(db: DatabaseSync, key: string): unknown {
  if (!hasTable(db, 'ItemTable')) return undefined;
  return json((db.prepare('SELECT value FROM ItemTable WHERE key = ?').get(key) as { value?: unknown } | undefined)?.value);
}

/** How many Cursor chats there are (for the "found" line): composer chats plus the older panel's. */
export function countCursor(userDir: string): number {
  let n = 0;
  const g = open(join(userDir, 'globalStorage', 'state.vscdb'));
  if (g) {
    try {
      if (hasTable(g, 'cursorDiskKV'))
        for (const row of g.prepare("SELECT value FROM cursorDiskKV WHERE key LIKE 'composerData:%'").iterate() as Iterable<{ value: unknown }>) {
          const c = obj(json(row.value));
          const list = c?.fullConversationHeadersOnly ?? c?.conversation;
          if (Array.isArray(list) && list.length) n++;
        }
    } catch {
      /* unreadable: counted as none */
    } finally {
      g.close();
    }
  }
  for (const w of workspaces(userDir)) {
    const db = open(w.db);
    if (!db) continue;
    try {
      const tabs = obj(itemValue(db, 'workbench.panel.aichat.view.aichat.chatdata'))?.tabs;
      if (Array.isArray(tabs)) n += tabs.filter((t) => Array.isArray(obj(t)?.bubbles) && (obj(t)!.bubbles as unknown[]).length).length;
    } catch {
      /* skipped */
    } finally {
      db.close();
    }
  }
  return n;
}

/** Cursor's "edit_file" / "run_terminal_cmd" step with the one argument that says what it did. */
function toolStep(tf: Obj): string {
  const name = String(tf.name ?? tf.tool ?? 'tool');
  const args = obj(json(tf.rawArgs)) ?? obj(json(tf.params)) ?? obj(tf.params) ?? {};
  const a = { ...args, file_path: args.target_file ?? args.relative_workspace_path ?? args.file_path, query: args.query ?? args.search_term };
  return stepLabel(name, a);
}

/** Reads every Cursor chat in a Cursor user folder (read-only). */
export function readCursor(userDir: string, now: Date): ParsedExport {
  const skipped = noSkips();
  const out: ImportedConversation[] = [];
  const project = new Map<string, string | null>();
  const legacy: { folder: string | null; tabs: Obj[] }[] = [];
  for (const w of workspaces(userDir)) {
    const db = open(w.db);
    if (!db) continue;
    try {
      const all = obj(itemValue(db, 'composer.composerData'))?.allComposers;
      if (Array.isArray(all)) for (const c of all) if (typeof obj(c)?.composerId === 'string') project.set(String(obj(c)!.composerId), w.folder);
      const tabs = obj(itemValue(db, 'workbench.panel.aichat.view.aichat.chatdata'))?.tabs;
      if (Array.isArray(tabs)) legacy.push({ folder: w.folder, tabs: tabs.map(obj).filter((t): t is Obj => Boolean(t)) });
    } catch {
      /* one unreadable workspace doesn't stop the rest */
    } finally {
      db.close();
    }
  }
  const g = open(join(userDir, 'globalStorage', 'state.vscdb'));
  if (g) {
    try {
      if (hasTable(g, 'cursorDiskKV')) {
        const bubble = g.prepare('SELECT value FROM cursorDiskKV WHERE key = ?');
        for (const row of g.prepare("SELECT key, value FROM cursorDiskKV WHERE key LIKE 'composerData:%'").iterate() as Iterable<{ key: string; value: unknown }>) {
          const c = obj(json(row.value));
          if (!c) continue;
          const id = typeof c.composerId === 'string' ? c.composerId : row.key.slice('composerData:'.length);
          let bubbles: Obj[] = [];
          if (Array.isArray(c.fullConversationHeadersOnly) && c.fullConversationHeadersOnly.length) {
            for (const h of c.fullConversationHeadersOnly) {
              const bid = obj(h)?.bubbleId;
              if (typeof bid !== 'string') continue;
              const b = obj(json((bubble.get(`bubbleId:${id}:${bid}`) as { value?: unknown } | undefined)?.value));
              if (b) bubbles.push(b);
            }
          } else if (Array.isArray(c.conversation)) bubbles = c.conversation.map(obj).filter((b): b is Obj => Boolean(b));
          const created = isoTime(c.createdAt) ?? now.toISOString();
          const t = new Turns(created);
          for (const b of bubbles) {
            const at = t.time(b.createdAt ?? b.timingInfo);
            const text = typeof b.text === 'string' ? b.text.trim() : '';
            if (b.type === 1 || b.type === 'user') {
              if (text) t.user(text, at);
              else skipped.hidden++;
              const imgs = Array.isArray(b.images) ? b.images.length : 0;
              skipped.images += imgs;
              continue;
            }
            if (obj(b.thinking)) skipped.hidden++;
            const tf = obj(b.toolFormerData);
            if (tf) {
              t.step(toolStep(tf), at);
              skipped.tool++;
            }
            if (text) t.text(text, at);
          }
          finish(`cursor:${id}`, typeof c.name === 'string' ? c.name : undefined, project.get(id) ?? null, t, created, skipped, out);
        }
      }
    } catch {
      /* an unreadable store: what was read so far stays */
    } finally {
      g.close();
    }
  }
  // The older chat panel (before Composer): plain user / ai bubbles.
  for (const w of legacy) {
    for (const tab of w.tabs) {
      const bubbles = Array.isArray(tab.bubbles) ? tab.bubbles.map(obj).filter((b): b is Obj => Boolean(b)) : [];
      if (!bubbles.length) continue;
      const created = isoTime(tab.lastSendTime) ?? now.toISOString();
      const t = new Turns(created);
      for (const b of bubbles) {
        const text = typeof b.text === 'string' ? b.text.trim() : typeof b.rawText === 'string' ? b.rawText.trim() : '';
        if (!text) {
          skipped.hidden++;
          continue;
        }
        if (b.type === 'user') t.user(text, created);
        else t.text(text, created);
      }
      finish(`cursor-chat:${String(tab.tabId ?? out.length)}`, typeof tab.chatTitle === 'string' ? tab.chatTitle : undefined, w.folder, t, created, skipped, out);
    }
  }
  return { source: 'cursor', conversations: out, skipped };
}
