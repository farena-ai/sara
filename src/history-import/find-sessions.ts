// T145 (G13): Bring your history finds coding sessions on this computer by itself, so the owner
// doesn't have to dig for the files. Only when he turned "Look for coding sessions on this computer"
// on (off on every install until he does), only the tools' own standard folders, read-only, and
// nothing leaves this computer: the sessions are read here and come in as coding chats, exactly as
// an uploaded file would.
//   Claude Code: $CLAUDE_CONFIG_DIR/projects, ~/.claude/projects, ~/.config/claude/projects
//                ($XDG_CONFIG_HOME/claude/projects), one <session>.jsonl per session.
//   Codex CLI:   $CODEX_HOME or ~/.codex: sessions/YYYY/MM/DD/rollout-….jsonl (older: sessions/
//                rollout-….jsonl) and archived_sessions/.
//   Cursor:      its user folder (Windows %APPDATA%\Cursor\User, macOS ~/Library/Application
//                Support/Cursor/User, Linux $XDG_CONFIG_HOME/Cursor/User or ~/.config/Cursor/User),
//                SQLite files read by src/history-import/cursor.ts.
// The page never sends a path: it names a kind, and the server looks only in these places. Links
// are not followed. The places are shown with ~ for the home folder.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ReadError } from '../library/read.ts';
import { countCursor, readCursor } from './cursor.ts';
import { parseClaudeCode, parseCodex, type SessionFile } from './sessions.ts';
import type { ParsedExport } from './types.ts';
import { enf } from '../i18n.ts';

export type FoundKind = 'claudecode' | 'codex' | 'cursor';
export const FOUND_KINDS: readonly FoundKind[] = ['claudecode', 'codex', 'cursor'];
export const isFoundKind = (v: unknown): v is FoundKind => typeof v === 'string' && (FOUND_KINDS as readonly string[]).includes(v);
const FOUND_NAME: Record<FoundKind, string> = { claudecode: 'Claude Code', codex: 'Codex', cursor: 'Cursor' };

/** Where to look (tests pass their own; the server uses this process's). */
export interface FindOpts {
  env?: NodeJS.ProcessEnv;
  home?: string;
  platform?: NodeJS.Platform;
  /** Most bytes of session files read for one preview (newest first). */
  maxBytes?: number;
}

export interface FoundSessions {
  kind: FoundKind;
  name: string;
  /** The folders, with ~ for the home folder. */
  where: string[];
  /** Session files (Claude Code, Codex) or chats (Cursor). */
  sessions: number;
  bytes: number;
  /** The newest file's time (ISO), when known. */
  newest: string | null;
}

const MAX_FILES = 20_000;
const MAX_DEPTH = 6;
const MAX_FILE_BYTES = 200 * 1024 * 1024;
const DEFAULT_MAX_BYTES = 500 * 1024 * 1024;

function ctx(opts: FindOpts) {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const home = opts.home ?? (platform === 'win32' ? env.USERPROFILE : env.HOME) ?? '';
  return { env, platform, home };
}

const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** The standard folders of one tool that exist here (each once). */
export function sessionPlaces(kind: FoundKind, opts: FindOpts = {}): string[] {
  const { env, platform, home } = ctx(opts);
  const xdg = env.XDG_CONFIG_HOME || (home ? join(home, '.config') : '');
  const list: string[] = [];
  if (kind === 'claudecode') {
    if (env.CLAUDE_CONFIG_DIR) list.push(join(env.CLAUDE_CONFIG_DIR, 'projects'));
    if (home) list.push(join(home, '.claude', 'projects'));
    if (xdg && platform !== 'win32') list.push(join(xdg, 'claude', 'projects'));
  } else if (kind === 'codex') {
    const base = env.CODEX_HOME || (home ? join(home, '.codex') : '');
    if (base) list.push(join(base, 'sessions'), join(base, 'archived_sessions'));
  } else {
    if (platform === 'win32') {
      if (env.APPDATA) list.push(join(env.APPDATA, 'Cursor', 'User'));
    } else if (platform === 'darwin') {
      if (home) list.push(join(home, 'Library', 'Application Support', 'Cursor', 'User'));
    } else if (xdg) list.push(join(xdg, 'Cursor', 'User'));
  }
  return [...new Set(list.map((p) => resolve(p)))].filter(isDir);
}

/** Session files under a folder (links not followed, dot folders skipped), newest first. */
function sessionFiles(kind: FoundKind, dir: string): { path: string; size: number; mtime: number }[] {
  const out: { path: string; size: number; mtime: number }[] = [];
  const todo: [string, number][] = [[dir, 0]];
  let seen = 0;
  while (todo.length && seen < MAX_FILES) {
    const [d, depth] = todo.pop()!;
    let entries: import('node:fs').Dirent[] = [];
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (++seen > MAX_FILES) break;
      if (e.isSymbolicLink() || e.name.startsWith('.')) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) {
        if (depth < MAX_DEPTH) todo.push([p, depth + 1]);
        continue;
      }
      if (!e.isFile() || !/\.jsonl$/i.test(e.name)) continue;
      if (kind === 'codex' && !/^rollout-/i.test(e.name)) continue;
      try {
        const st = statSync(p);
        if (st.size > 0 && st.size <= MAX_FILE_BYTES) out.push({ path: p, size: st.size, mtime: st.mtimeMs });
      } catch {
        /* gone */
      }
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

const tilde = (p: string, home: string) => (home && p.toLowerCase().startsWith(home.toLowerCase()) ? `~${p.slice(home.length)}` : p);

/** What is on this computer, per tool (only tools with something found). */
export function findSessions(opts: FindOpts = {}): FoundSessions[] {
  const { home } = ctx(opts);
  const found: FoundSessions[] = [];
  for (const kind of FOUND_KINDS) {
    const places = sessionPlaces(kind, opts);
    if (!places.length) continue;
    if (kind === 'cursor') {
      const n = places.reduce((s, p) => s + countCursor(p), 0);
      const db = places.map((p) => join(p, 'globalStorage', 'state.vscdb')).filter((p) => existsSync(p));
      let newest: number | null = null;
      for (const p of db) {
        try {
          newest = Math.max(newest ?? 0, statSync(p).mtimeMs);
        } catch {
          /* gone */
        }
      }
      if (n) found.push({ kind, name: FOUND_NAME[kind], where: places.map((p) => tilde(p, home)), sessions: n, bytes: 0, newest: newest ? new Date(newest).toISOString() : null });
      continue;
    }
    const files = places.flatMap((p) => sessionFiles(kind, p));
    if (!files.length) continue;
    found.push({ kind, name: FOUND_NAME[kind], where: places.map((p) => tilde(p, home)), sessions: files.length, bytes: files.reduce((s, f) => s + f.size, 0), newest: new Date(Math.max(...files.map((f) => f.mtime))).toISOString() });
  }
  return found;
}

/** One JSON object per line; a line that doesn't parse (a session still being written) is skipped. */
function readLines(path: string): unknown[] {
  let text = '';
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return [];
  }
  const out: unknown[] = [];
  for (const l of text.split(/\r?\n/)) {
    if (!l.trim()) continue;
    try {
      out.push(JSON.parse(l));
    } catch {
      /* skipped */
    }
  }
  return out;
}

/** Reads one tool's sessions from its folders (newest first, up to `maxBytes`). `filesLeft`: older files not read. */
export function readFound(kind: FoundKind, now: Date, opts: FindOpts = {}): { parsed: ParsedExport; filesLeft: number } {
  const places = sessionPlaces(kind, opts);
  const none = () => new ReadError(enf('No {FOUND_NAME} sessions were found on this computer.', { FOUND_NAME: FOUND_NAME[kind] }));
  if (!places.length) throw none();
  if (kind === 'cursor') {
    const parts = places.map((p) => readCursor(p, now));
    const parsed: ParsedExport = { source: 'cursor', conversations: parts.flatMap((p) => p.conversations), skipped: parts[0].skipped };
    for (const p of parts.slice(1)) for (const k of Object.keys(p.skipped) as (keyof typeof p.skipped)[]) parsed.skipped[k] = (parsed.skipped[k] ?? 0) + (p.skipped[k] ?? 0);
    if (!parsed.conversations.length) throw none();
    return { parsed, filesLeft: 0 };
  }
  const max = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const all = places.flatMap((p) => sessionFiles(kind, p)).sort((a, b) => b.mtime - a.mtime);
  const files: SessionFile[] = [];
  let bytes = 0;
  let left = 0;
  for (const f of all) {
    if (bytes + f.size > max) {
      left++;
      continue;
    }
    bytes += f.size;
    files.push({ name: f.path.replace(/\\/g, '/'), lines: readLines(f.path) });
  }
  const parsed = kind === 'claudecode' ? parseClaudeCode(files, now) : parseCodex(files, now);
  if (!parsed.conversations.length) throw none();
  return { parsed, filesLeft: left };
}
