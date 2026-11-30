// E4 (docs/ops/E4_DESIGN.md): bounded environment alerts. The owner picks a plain file inside one of
// his workspaces (or Sara's own SARA_LOG_FILE), a few literal words, and how often. On the reminder
// scheduler's existing 15-second tick (src/reminders.ts, no timer here) a due watch reads only the
// new bytes (at most READ_CAP), matches with includes() and, for a new line, posts one in-chat card
// and one notification. A check is a plain read: no model, no tool, no command, no "fix".
//
// Every check re-proves the path: lstat each part (no links), not a secret, a plain file, opened
// no-follow, fstat = lstat (no swap). Rotation (new file) or truncation restarts at 0 with one note;
// the first enable starts at the end. Lines are cut at 4 KB; what is kept or sent is 300 characters
// through the vault-secret scrub. Repeats inside 6 h count up (normalizeMessage); pings are at most
// one per watch per 10 minutes and 12 a day, quiet hours fold them into one later ping. Alerts are
// kept 14 days / 200 per watch. Watches end after 30 days unless renewed and come back paused after
// a restart. A watch may also send its ping to the owner's own linked Telegram or Discord chat
// ("Also send to", off unless he turns it on per watch; never a chat id, group or room), as part of
// the same ping, so every limit above is shared. Matched lines are app notices, which the model never reads (src/chat.ts history), so a
// line reaches a model only when the owner asks about that alert (ask()).
//
// T144 (F8, "monitoring in bounds"): she can also make a watch when the owner asks in his own chat
// ("tell me when the build log says ERROR", src/tools/file-watch.ts), inside the same bounds. A watch
// is either new lines in a file (kind 'lines') or new files landing in a folder (kind 'folder'): a
// folder in a workspace, or one of the folders the Noetrel app on his computer already lets her
// list (root 'device', read with the same f.list op as pc_files, at most every 15 minutes). Words
// are plain text, or simple regular expressions run with a time limit (WATCH.regexMs: a pattern
// that takes longer pauses its watch with one notice). Local watches wake on file events (src/watch-live.ts:
// debounced, at most one check per watch every 10 s) and keep the slow every-N-minutes check as the fallback,
// so a busy file never turns into a storm of reads. Alerts follow the 'files' feed of Where alerts
// go (src/destinations.ts; by default the same chat as before).
//
// Tables (additive, the companion's own store.db): env_watches, env_alerts, env_watch_pings.
import { createHash } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, lstatSync, opendirSync, openSync, readdirSync, readSync, realpathSync } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { runInNewContext } from 'node:vm';
import type { DatabaseSync } from 'node:sqlite';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { AppContext } from './chat.ts';
import { alertApps, alertPlace } from './destinations.ts';
import { cleanRelPath, fileEntries, FileRuleError, matchRoot, rootLabel } from './hands-files.ts';
import { en, trOwner } from './i18n.ts';
import { quietNow } from './life.ts';
import { privateLocalOn } from './net-guard.ts';
import { normalizeMessage } from './triggers.ts';
import { inside, isSecretPath, WORKSPACE_NAME_RE, workspacesBase } from './tools/workspace.ts';
import { WatchWaker } from './watch-live.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';

export const WATCH = {
  maxActive: 5,
  maxTotal: 10,
  maxPatterns: 5,
  patternMin: 2,
  patternMax: 80,
  readCap: 256 * 1024,
  lineCap: 4096,
  keepChars: 300,
  everyMinFloor: 5,
  everyMinDefault: 15,
  everyMinMax: 24 * 60,
  checkNowMs: 10_000,
  pingGapMs: 10 * 60_000,
  pingsPerDay: 12,
  dedupeMs: 6 * 3600_000,
  keepDays: 14,
  keepRows: 200,
  lifeDays: 30,
  missesToPause: 3,
  /** T144: a folder check lists at most this many entries (a computer's own list stops at 200). */
  folderCap: 2000,
  /** T144: the time limit for matching one check's lines against regular expressions. */
  regexMs: 100,
  /** T144: a file event waits this long (more events fold in) and checks at most once per wakeGapMs. */
  wakeDelayMs: 1500,
  wakeGapMs: 10_000,
  /** T144: a folder on the owner's computer is listed over its connection, so less often. */
  deviceEveryMinFloor: 15,
  deviceEveryMinDefault: 30,
} as const;

/** Names of files still being written (browser downloads, office lock files): not "landed" yet. */
const TEMP_NAME = /\.(crdownload|part|partial|download|tmp|temp|opdownload)$|^~\$|^\.~lock/i;

const NOFOLLOW = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;
const DAY_MS = 24 * 3600_000;

export class WatchError extends Error {
  readonly status: number;
  readonly params?: Record<string, unknown>;
  constructor(status: number, message: string, params?: Record<string, unknown>) {
    super(message);
    this.status = status;
    if (params) this.params = params;
  }
}

export type WatchState = 'active' | 'paused' | 'stopped';
export type WatchKind = 'lines' | 'folder';
export type WatchRoot = 'workspace' | 'log' | 'device';
export interface Watch {
  id: number;
  path: string;
  file: string;
  rootKind: WatchRoot;
  /** T144: new lines in a file, or new files in a folder. */
  kind: WatchKind;
  workspace: string | null;
  rel: string;
  /** T144 (root 'device'): the computer's name and the allowed folder's name ("Downloads"). */
  device: string | null;
  folder: string | null;
  patterns: string[];
  /** T144: the patterns are simple regular expressions (run with a time limit). */
  regex: boolean;
  /** T144: 'chat' when she made it because he asked in a chat. */
  origin: 'owner' | 'chat';
  caseIns: boolean;
  everyMin: number;
  state: WatchState;
  reason: string | null;
  conversationId: string | null;
  /** Also send each ping to these bridges (the owner's own linked chat on each). Empty by default. */
  alsoTo: WatchBridge[];
  lastCheckAt: string | null;
  lastMatchAt: string | null;
  lastError: string | null;
  endsAt: string;
  createdAt: string;
}
export interface WatchAlert {
  id: number;
  watchId: number;
  pattern: string;
  line: string;
  firstAt: string;
  lastAt: string;
  count: number;
  notified: boolean;
}
export interface CheckResult {
  ok: boolean;
  matched: string[];
  error?: string;
  note?: 'rotated' | 'skipped' | 'queued';
  skippedKb?: number;
}

interface Row {
  id: number;
  path_abs: string;
  root_kind: WatchRoot;
  kind: WatchKind;
  regex: number;
  seen_json: string | null;
  device_id: string | null;
  origin: string;
  root_dir: string;
  workspace: string | null;
  patterns_json: string;
  case_ins: number;
  every_min: number;
  state: WatchState;
  reason: string | null;
  dev: string | null;
  ino: string | null;
  offset: number;
  misses: number;
  conversation_id: string | null;
  also_to: string;
  last_check_at: string | null;
  last_match_at: string | null;
  last_ping_at: string | null;
  last_error: string | null;
  ends_at: string;
  created_at: string;
  updated_at: string;
}

/** A refusal reason for the path checks (shown in the app as words; never a host detail). */
class PathRefused extends Error {}

/** D1: the file watches tables (versioned: src/db-schema.ts). */
const WATCH_SCHEMA = defineSchema('watch', 2, (db) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS env_watches (
      id INTEGER PRIMARY KEY AUTOINCREMENT, path_abs TEXT NOT NULL, root_kind TEXT NOT NULL, root_dir TEXT NOT NULL,
      workspace TEXT, patterns_json TEXT NOT NULL, case_ins INTEGER NOT NULL DEFAULT 0, every_min INTEGER NOT NULL,
      state TEXT NOT NULL, reason TEXT, dev TEXT, ino TEXT, offset INTEGER NOT NULL DEFAULT 0, misses INTEGER NOT NULL DEFAULT 0,
      conversation_id TEXT, last_check_at TEXT, last_match_at TEXT, last_ping_at TEXT, last_error TEXT,
      ends_at TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS env_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, watch_id INTEGER NOT NULL, key TEXT NOT NULL, pattern TEXT NOT NULL,
      line_capped TEXT NOT NULL, first_at TEXT NOT NULL, last_at TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 1,
      notified INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS env_alerts_watch ON env_alerts(watch_id, key);
    CREATE TABLE IF NOT EXISTS env_watch_pings (id INTEGER PRIMARY KEY AUTOINCREMENT, watch_id INTEGER NOT NULL, day TEXT NOT NULL, at TEXT NOT NULL);
  `);
  // E4 follow-up: the per-watch "Also send to" bridges (JSON list; empty = web push and the card only).
  const cols = (db.prepare('PRAGMA table_info(env_watches)').all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes('also_to')) db.exec("ALTER TABLE env_watches ADD COLUMN also_to TEXT NOT NULL DEFAULT '[]'");
  // T144: folder watches, regular expressions, watches on the owner's computer, made from a chat.
  if (!cols.includes('kind')) db.exec("ALTER TABLE env_watches ADD COLUMN kind TEXT NOT NULL DEFAULT 'lines'");
  if (!cols.includes('regex')) db.exec('ALTER TABLE env_watches ADD COLUMN regex INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('seen_json')) db.exec('ALTER TABLE env_watches ADD COLUMN seen_json TEXT');
  if (!cols.includes('device_id')) db.exec('ALTER TABLE env_watches ADD COLUMN device_id TEXT');
  if (!cols.includes('origin')) db.exec("ALTER TABLE env_watches ADD COLUMN origin TEXT NOT NULL DEFAULT 'owner'");
});

function ensureTables(db: DatabaseSync): void {
  ensureSchema(db, WATCH_SCHEMA);
}

/** Bridges a watch may also ping: the owner's own linked chat on each, nothing else. */
export const WATCH_BRIDGES = ['telegram', 'discord'] as const;
export type WatchBridge = (typeof WATCH_BRIDGES)[number];

/** Sara's own log, when SARA_LOG_FILE is set (read live, so a changed setting is honoured). */
function saraLog(): string | undefined {
  const f = process.env.SARA_LOG_FILE?.trim();
  return f ? resolve(f) : undefined;
}

/**
 * Opens `abs` for reading after proving it is a plain, non-secret file inside `rootDir` reached
 * without any link. Throws PathRefused with a reason code.
 */
function openChecked(rootDir: string, abs: string, rootKind: 'workspace' | 'log'): { fd: number; st: BigIntStats } {
  const rel = relative(rootDir, abs);
  if (!rel || !inside(rootDir, abs)) throw new PathRefused('outside');
  if (rootKind === 'log' ? abs !== saraLog() || isSecretPath(basename(abs)) : isSecretPath(rel)) throw new PathRefused(rootKind === 'log' && abs !== saraLog() ? 'outside' : 'secret');
  let cur = rootDir;
  let pre: BigIntStats | undefined;
  try {
    if (lstatSync(rootDir).isSymbolicLink()) throw new PathRefused('link');
    for (const part of rel.split(sep)) {
      cur = join(cur, part);
      pre = lstatSync(cur, { bigint: true });
      if (pre.isSymbolicLink()) throw new PathRefused('link');
    }
  } catch (e) {
    if (e instanceof PathRefused) throw e;
    throw new PathRefused('missing');
  }
  if (!pre || !pre.isFile()) throw new PathRefused('not-file');
  let fd: number;
  try {
    if (!inside(realpathSync.native(rootDir), realpathSync.native(abs))) throw new PathRefused('link');
    fd = openSync(abs, constants.O_RDONLY | NOFOLLOW);
  } catch (e) {
    if (e instanceof PathRefused) throw e;
    throw new PathRefused('missing');
  }
  const st = fstatSync(fd, { bigint: true });
  if (!st.isFile() || st.ino !== pre.ino || st.dev !== pre.dev) {
    closeSync(fd);
    throw new PathRefused('swapped');
  }
  return { fd, st };
}

function readAt(fd: number, start: number, len: number): Buffer {
  const buf = Buffer.alloc(len);
  let off = 0;
  while (off < len) {
    const n = readSync(fd, buf, off, len - off, start + off);
    if (n <= 0) break;
    off += n;
  }
  return off === len ? buf : buf.subarray(0, off);
}

const toLines = (buf: Buffer, dropFirst: boolean): string[] => {
  const lines = buf.toString('utf8').split('\n').map((l) => l.replace(/\r$/, '').slice(0, WATCH.lineCap));
  if (dropFirst) lines.shift();
  return lines.filter((l) => l.length);
};

/** Nested repeats like (a+)+ can take forever on one line: refused up front (the time limit covers the rest). */
const NESTED_REPEAT = /\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)\s*[+*{]/;

/**
 * The words to look for. A file watch needs 1 to 5; a folder watch may have none (every new file
 * counts) and then matches file names. With `regex` each must compile and must not nest repeats.
 */
function cleanPatterns(raw: unknown, o: { optional?: boolean; regex?: boolean; caseIns?: boolean } = {}): string[] {
  const list = Array.isArray(raw) ? raw.map((p) => (typeof p === 'string' ? p.trim() : '')) : raw === undefined || raw === null ? [] : [''];
  const uniq = [...new Set(list)];
  if ((!uniq.length && !o.optional) || uniq.length > WATCH.maxPatterns || uniq.some((p) => p.length < WATCH.patternMin || p.length > WATCH.patternMax || /[\r\n]/.test(p))) {
    throw new WatchError(400, en('Add 1 to 5 words to look for, each 2 to 80 characters.'));
  }
  if (o.regex) {
    for (const p of uniq) {
      if (NESTED_REPEAT.test(p)) throw new WatchError(400, en('“{pattern}” could take too long to check. Use a simpler pattern, or plain words.'), { pattern: p });
      try {
        new RegExp(p, o.caseIns ? 'i' : '');
      } catch {
        throw new WatchError(400, en('“{pattern}” isn’t a pattern that works. Check the brackets and slashes, or use plain words.'), { pattern: p });
      }
    }
  }
  return uniq;
}

function cleanEvery(raw: unknown, device = false): number {
  const floor = device ? WATCH.deviceEveryMinFloor : WATCH.everyMinFloor;
  if (raw === undefined || raw === null || raw === '') return device ? WATCH.deviceEveryMinDefault : WATCH.everyMinDefault;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < floor || n > WATCH.everyMinMax) throw new WatchError(400, device ? en('How often, for a folder on your computer: every 15 minutes to every 24 hours.') : en('How often: every 5 minutes to every 24 hours.'));
  return n;
}

/**
 * T144: which lines match which pattern. Plain words with includes(); regular expressions inside a
 * separate context with a time limit, so one bad pattern on one long line can't hold the server.
 */
export function matchLines(lines: readonly string[], patterns: readonly string[], o: { regex: boolean; caseIns: boolean }): { hits: { line: string; pattern: string }[]; slow: boolean } {
  if (!patterns.length) return { hits: lines.map((line) => ({ line, pattern: '' })), slow: false };
  if (!o.regex) {
    const low = o.caseIns ? patterns.map((p) => p.toLowerCase()) : patterns;
    const hits: { line: string; pattern: string }[] = [];
    for (const line of lines) {
      const l = o.caseIns ? line.toLowerCase() : line;
      const i = low.findIndex((p) => l.includes(p));
      if (i >= 0) hits.push({ line, pattern: patterns[i] });
    }
    return { hits, slow: false };
  }
  if (!lines.length) return { hits: [], slow: false };
  try {
    const found = runInNewContext('const res = pats.map((p) => new RegExp(p, flags)); const out = []; for (let n = 0; n < lines.length; n++) { const i = res.findIndex((re) => re.test(lines[n])); if (i >= 0) out.push([n, i]); } out', { lines: [...lines], pats: [...patterns], flags: o.caseIns ? 'i' : '' }, { timeout: WATCH.regexMs }) as [number, number][];
    return { hits: Array.from(found, ([n, i]) => ({ line: lines[n], pattern: patterns[i] })), slow: false };
  } catch {
    return { hits: [], slow: true };
  }
}

/** T144: proves `abs` is a real folder inside `rootDir` reached without links (the root itself counts). */
function dirChecked(rootDir: string, abs: string): string {
  if (!inside(rootDir, abs)) throw new PathRefused('outside');
  const rel = relative(rootDir, abs);
  if (rel && isSecretPath(rel)) throw new PathRefused('secret');
  try {
    if (lstatSync(rootDir).isSymbolicLink()) throw new PathRefused('link');
    let cur = rootDir;
    for (const part of rel ? rel.split(sep) : []) {
      cur = join(cur, part);
      if (lstatSync(cur).isSymbolicLink()) throw new PathRefused('link');
    }
    if (!lstatSync(abs).isDirectory()) throw new PathRefused('not-dir');
    if (!inside(realpathSync.native(rootDir), realpathSync.native(abs))) throw new PathRefused('link');
  } catch (e) {
    if (e instanceof PathRefused) throw e;
    throw new PathRefused('missing');
  }
  return rel;
}

/** T144: the plain files in a folder (no links, folders, hidden, secret or half-written ones), capped. */
function listFolder(rootDir: string, abs: string): { names: string[]; more: boolean } {
  const rel = dirChecked(rootDir, abs);
  const names: string[] = [];
  let more = false;
  const dir = opendirSync(abs);
  try {
    for (let d = dir.readSync(); d !== null; d = dir.readSync()) {
      if (names.length >= WATCH.folderCap) {
        more = true;
        break;
      }
      if (!d.isFile() || d.name.startsWith('.') || TEMP_NAME.test(d.name) || isSecretPath(rel ? join(rel, d.name) : d.name)) continue;
      names.push(d.name);
    }
  } finally {
    dir.closeSync();
  }
  return { names, more };
}

/** Short hashes of the names a folder watch has seen (names themselves are not kept). */
const nameKey = (name: string): string => createHash('sha256').update(name).digest('hex').slice(0, 16);

const REFUSED: Record<string, string> = {
  outside: en('Pick a file inside one of your workspaces, or {brand}’s own log.'),
  secret: en('That file can’t be watched: it holds keys or {brand}’s own data.'),
  link: en('That isn’t a plain file (a folder, a link or a device).'),
  'not-file': en('That isn’t a plain file (a folder, a link or a device).'),
  swapped: en('That isn’t a plain file (a folder, a link or a device).'),
  missing: en('That file doesn’t exist.'),
  'not-dir': en('That isn’t a folder.'),
  'missing-dir': en('That folder doesn’t exist.'),
};

export class Watches {
  readonly #app: AppContext;
  readonly #db: DatabaseSync;
  readonly #checkNowAt = new Map<number, number>();
  #sweptAt = 0;
  /** T144: file events wake checks sooner (only after startLive()). */
  #waker: WatchWaker | undefined;
  /** T144: device folder checks in flight (one per watch). */
  readonly #deviceBusy = new Set<number>();

  constructor(app: AppContext, db: DatabaseSync) {
    this.#app = app;
    this.#db = db;
    ensureTables(db);
    // After a restart nothing runs by itself: the owner turns each watch back on.
    db.prepare("UPDATE env_watches SET state = 'paused', reason = 'restart' WHERE state = 'active'").run();
  }

  #now(): Date {
    return this.#app.now();
  }

  #row(id: number): Row | undefined {
    return this.#db.prepare('SELECT * FROM env_watches WHERE id = ?').get(id) as Row | undefined;
  }

  #view(r: Row): Watch {
    const device = r.root_kind === 'device';
    return {
      id: r.id,
      path: r.path_abs,
      file: device ? (r.path_abs.includes('/') ? r.path_abs.split('/').at(-1)! : rootLabel(r.root_dir)) : basename(r.path_abs) || r.path_abs,
      rootKind: r.root_kind,
      kind: r.kind === 'folder' ? 'folder' : 'lines',
      workspace: r.workspace,
      rel: r.root_kind === 'log' ? basename(r.path_abs) : device ? r.path_abs.split('/').slice(1).join('/') : relative(r.root_dir, r.path_abs).split(sep).join('/'),
      device: device ? (this.#deviceView(r.device_id)?.label ?? r.workspace ?? null) : null,
      folder: device ? rootLabel(r.root_dir) : null,
      patterns: JSON.parse(r.patterns_json) as string[],
      regex: Boolean(r.regex),
      origin: r.origin === 'chat' ? 'chat' : 'owner',
      caseIns: Boolean(r.case_ins),
      everyMin: r.every_min,
      state: r.state,
      reason: r.reason,
      conversationId: r.conversation_id,
      alsoTo: JSON.parse(r.also_to || '[]') as WatchBridge[],
      lastCheckAt: r.last_check_at,
      lastMatchAt: r.last_match_at,
      lastError: r.last_error,
      endsAt: r.ends_at,
      createdAt: r.created_at,
    };
  }

  #set(id: number, patch: Record<string, string | number | null>): void {
    const keys = Object.keys(patch);
    this.#db.prepare(`UPDATE env_watches SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => patch[k]), this.#now().toISOString(), id);
  }

  get(id: number): Watch | undefined {
    const r = this.#row(id);
    return r ? this.#view(r) : undefined;
  }

  list(): Watch[] {
    return (this.#db.prepare('SELECT * FROM env_watches ORDER BY id').all() as unknown as Row[]).map((r) => this.#view(r));
  }

  /** Which bridges are linked to the owner's own chat right now (the "Also send to" choices). */
  #linked(): Record<WatchBridge, boolean> {
    const b = this.#app.bridges;
    return { telegram: Boolean(b?.telegram?.ownerLinked()), discord: Boolean(b?.discord?.ownerLinked()) };
  }

  /** "Also send to": only the names of bridges linked to the owner's own chat (no ids, groups, rooms). */
  #alsoTo(raw: unknown): WatchBridge[] {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw) || raw.some((x) => typeof x !== 'string' || !(WATCH_BRIDGES as readonly string[]).includes(x))) throw new WatchError(400, en('Alerts can only also go to your own linked Telegram or Discord chat.'));
    const list = [...new Set(raw as WatchBridge[])];
    const linked = this.#linked();
    if (list.some((b) => !linked[b])) throw new WatchError(400, en('Link your Telegram or Discord first (Settings → Connections → Apps and services), then pick it here.'));
    return list;
  }

  /** The owner's own chats can get the card: web chats and his private bridge chats, never guests or rooms. */
  /** T144: file_watch puts the card in the chat it was asked in when that chat is one of his own. */
  ownChat(id: string | undefined): boolean {
    return Boolean(id && this.#ownChat(id));
  }

  #ownChat(id: string): boolean {
    const c = this.#app.store.getConversation(id);
    return Boolean(c && !c.partner && ['web', 'telegram', 'discord'].includes(c.channel));
  }

  #cardChat(raw: unknown): string | null {
    if (raw === undefined || raw === null || raw === '') return null;
    if (typeof raw !== 'string' || !this.#ownChat(raw)) throw new WatchError(400, en('Pick one of your own chats for the alert cards.'));
    return raw;
  }

  /** The owner's own chats the card can go to (most recent first, at most 30). */
  chats(): { id: string; title: string }[] {
    return this.#app.store.listConversations().filter((c) => this.#ownChat(c.id)).slice(0, 30).map((c) => ({ id: c.id, title: c.title }));
  }

  /** What the picker offers: the owner's workspaces, whether Sara's own log is set, the linked bridges. */
  roots(): { workspaces: string[]; log: boolean; bridges: Record<WatchBridge, boolean> } {
    const dir = join(workspacesBase(this.#app), 'workspaces');
    let names: string[] = [];
    try {
      names = existsSync(dir) ? readdirSync(dir).filter((n) => WORKSPACE_NAME_RE.test(n) && !isSecretPath(n) && lstatSync(join(dir, n)).isDirectory()).sort() : [];
    } catch {
      names = [];
    }
    const log = saraLog();
    return { workspaces: names, log: Boolean(log && existsSync(log)), bridges: this.#linked() };
  }

  #activeCount(): number {
    return (this.#db.prepare("SELECT COUNT(*) AS n FROM env_watches WHERE state = 'active'").get() as { n: number }).n;
  }

  #limits(): void {
    const total = (this.#db.prepare('SELECT COUNT(*) AS n FROM env_watches').get() as { n: number }).n;
    if (total >= WATCH.maxTotal) throw new WatchError(409, en('You have {n} watches. Delete one first.'), { n: WATCH.maxTotal });
    if (this.#activeCount() >= WATCH.maxActive) throw new WatchError(409, en('{n} watches are already on. Pause one first.'), { n: WATCH.maxActive });
  }

  /**
   * The owner's tap on Turn on, or (T144) his request in his own chat through file_watch. A file
   * watch starts at the end of the file; a folder watch remembers the files there now.
   */
  create(body: { root?: unknown; workspace?: unknown; path?: unknown; kind?: unknown; patterns?: unknown; regex?: unknown; caseIns?: unknown; everyMin?: unknown; conversationId?: unknown; alsoTo?: unknown; origin?: unknown }): Watch {
    const kind: WatchKind = body.kind === 'folder' ? 'folder' : 'lines';
    const regex = body.regex === true;
    const patterns = cleanPatterns(body.patterns, { optional: kind === 'folder', regex, caseIns: Boolean(body.caseIns) });
    const everyMin = cleanEvery(body.everyMin);
    const alsoTo = this.#alsoTo(body.alsoTo);
    const conv = this.#cardChat(body.conversationId);
    let rootDir: string;
    let abs: string;
    let workspace: string | null = null;
    const rootKind = body.root === 'log' ? 'log' : body.root === 'workspace' ? 'workspace' : null;
    if (rootKind === 'log') {
      const log = saraLog();
      if (!log || kind === 'folder') throw new WatchError(400, REFUSED.outside);
      rootDir = dirname(log);
      abs = log;
    } else if (rootKind === 'workspace') {
      const name = typeof body.workspace === 'string' ? body.workspace : '';
      const rel = typeof body.path === 'string' ? body.path.trim().replace(/^\.[\\/]?$/, '') : '';
      if (!WORKSPACE_NAME_RE.test(name) || (!rel && kind === 'lines') || isAbsolute(rel) || /^[\\/]/.test(rel)) throw new WatchError(400, REFUSED.outside);
      const ws = join(workspacesBase(this.#app), 'workspaces', name);
      try {
        const st = lstatSync(ws);
        if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('no');
        rootDir = realpathSync.native(ws);
      } catch {
        throw new WatchError(400, REFUSED.outside);
      }
      abs = resolve(rootDir, rel);
      workspace = name;
    } else throw new WatchError(400, REFUSED.outside);
    let dev = '';
    let ino = '';
    let offset = 0;
    let seen: string | null = null;
    try {
      if (kind === 'folder') {
        seen = JSON.stringify(listFolder(rootDir, abs).names.map(nameKey));
      } else {
        const opened = openChecked(rootDir, abs, rootKind);
        closeSync(opened.fd);
        dev = String(opened.st.dev);
        ino = String(opened.st.ino);
        offset = Number(opened.st.size);
      }
    } catch (e) {
      if (e instanceof PathRefused) throw new WatchError(400, REFUSED[kind === 'folder' && e.message === 'missing' ? 'missing-dir' : e.message] ?? REFUSED.outside);
      throw e;
    }
    this.#limits();
    const id = this.#insert({ abs, rootKind, rootDir, workspace, kind, patterns, regex, caseIns: Boolean(body.caseIns), everyMin, dev, ino, offset, seen, conv, alsoTo, origin: body.origin === 'chat' ? 'chat' : 'owner', deviceId: null });
    this.#sync();
    return this.get(id)!;
  }

  #insert(v: { abs: string; rootKind: WatchRoot; rootDir: string; workspace: string | null; kind: WatchKind; patterns: string[]; regex: boolean; caseIns: boolean; everyMin: number; dev: string; ino: string; offset: number; seen: string | null; conv: string | null; alsoTo: WatchBridge[]; origin: 'owner' | 'chat'; deviceId: string | null }): number {
    const now = this.#now();
    const iso = now.toISOString();
    const r = this.#db
      .prepare('INSERT INTO env_watches (path_abs, root_kind, root_dir, workspace, kind, regex, seen_json, device_id, origin, patterns_json, case_ins, every_min, state, dev, ino, offset, conversation_id, also_to, last_check_at, ends_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(v.abs, v.rootKind, v.rootDir, v.workspace, v.kind, v.regex ? 1 : 0, v.seen, v.deviceId, v.origin, JSON.stringify(v.patterns), v.caseIns ? 1 : 0, v.everyMin, 'active', v.dev || null, v.ino || null, v.offset, v.conv, JSON.stringify(v.alsoTo), iso, new Date(now.getTime() + WATCH.lifeDays * DAY_MS).toISOString(), iso, iso);
    return Number(r.lastInsertRowid);
  }

  // ------------------------------------------------------------ T144: a folder on the owner's computer

  #deviceView(id: string | null) {
    if (!id) return undefined;
    try {
      return this.#app.hands?.devices().find((d) => d.id === id);
    } catch {
      return undefined;
    }
  }

  /** The computers that may list folders for a watch ("Files" on in the app there). */
  devicesWithFiles(): { id: string; label: string; connected: boolean; folders: string[] }[] {
    let list: ReturnType<NonNullable<AppContext['hands']>['devices']> = [];
    try {
      list = this.#app.hands?.devices() ?? [];
    } catch {
      list = [];
    }
    return list.filter((d) => d.ops?.includes('f.list') && d.optIn?.files).map((d) => ({ id: d.id, label: d.label, connected: d.connected, folders: d.fileRoots?.length ? d.fileRoots : ['desktop', 'documents', 'downloads'] }));
  }

  /** One f.list on that computer, read only, without taking the computer from a chat that uses it. */
  async #deviceList(deviceId: string, root: string, rel: string): Promise<{ names: string[]; more: boolean }> {
    const hub = this.#app.hands;
    if (!hub) throw Object.assign(new Error('offline'), { code: 'offline' });
    const r = await hub.request(deviceId, 'f.list', { folder: root, path: rel }, { what: 'checking a watched folder' });
    const names = fileEntries(r.result.entries).filter((e) => !e.dir && !TEMP_NAME.test(e.name)).map((e) => e.name);
    return { names, more: Boolean(r.result.more) };
  }

  /**
   * T144: "tell me when a new file lands in Downloads/invoices": a folder watch on the owner's own
   * computer, inside the folders the app there already lets her list ("Files" on). Only names, never
   * a file's contents, at most every 15 minutes.
   */
  async createOnDevice(body: { computer?: unknown; folder?: unknown; path?: unknown; patterns?: unknown; regex?: unknown; caseIns?: unknown; everyMin?: unknown; conversationId?: unknown; alsoTo?: unknown; origin?: unknown }): Promise<Watch> {
    const regex = body.regex === true;
    const patterns = cleanPatterns(body.patterns, { optional: true, regex, caseIns: Boolean(body.caseIns) });
    const everyMin = cleanEvery(body.everyMin, true);
    const alsoTo = this.#alsoTo(body.alsoTo);
    const conv = this.#cardChat(body.conversationId);
    const all = this.devicesWithFiles();
    if (!all.length) throw new WatchError(400, en('No computer lets her list its folders yet: switch on “Files” in the {brand} app there (Settings → Computer use).'));
    const want = String(body.computer ?? '').trim().toLowerCase();
    const picked = want ? all.filter((d) => d.id === body.computer || d.label.toLowerCase().includes(want)) : all.filter((d) => d.connected).length === 1 ? all.filter((d) => d.connected) : all.length === 1 ? all : [];
    if (picked.length !== 1) throw new WatchError(400, en('Which computer? {list}'), { list: all.map((d) => d.label).join(', ') });
    const d = picked[0];
    let parts: string[];
    try {
      parts = cleanRelPath(body.path);
    } catch (e) {
      throw new WatchError(400, e instanceof FileRuleError ? e.message : REFUSED.outside);
    }
    const named = body.folder !== undefined && String(body.folder).trim() !== '';
    let root = named ? matchRoot(body.folder, d.folders) : undefined;
    if (!root && !named && parts.length) {
      root = matchRoot(parts[0], d.folders);
      if (root) parts = parts.slice(1);
    }
    if (!root) throw new WatchError(400, en('Pick one of the folders she may list on {computer}: {list}.'), { computer: d.label, list: d.folders.map((x) => rootLabel(x)).join(', ') });
    if (!d.connected) throw new WatchError(409, en('{computer} isn’t connected right now. Open the {brand} app there and ask again.'), { computer: d.label });
    let listed: { names: string[] };
    try {
      listed = await this.#deviceList(d.id, root, parts.join('/'));
    } catch (e) {
      throw new WatchError(400, (e as Error).message || REFUSED['missing-dir']);
    }
    this.#limits();
    const id = this.#insert({ abs: [root, ...parts].join('/'), rootKind: 'device', rootDir: root, workspace: d.label, kind: 'folder', patterns, regex, caseIns: Boolean(body.caseIns), everyMin, dev: '', ino: '', offset: 0, seen: JSON.stringify(listed.names.map(nameKey)), conv, alsoTo, origin: body.origin === 'chat' ? 'chat' : 'owner', deviceId: d.id });
    return this.get(id)!;
  }

  /** One folder check on the owner's computer (async: the scheduler starts it and goes on). */
  async #deviceCheck(id: number): Promise<CheckResult> {
    if (this.#deviceBusy.has(id)) return { ok: true, matched: [], note: 'queued' };
    const r = this.#row(id);
    if (!r || r.state === 'stopped' || !r.device_id) return { ok: false, matched: [], error: 'stopped' };
    const view = this.#deviceView(r.device_id);
    // Asleep or closed is normal for a computer: no miss, the next check tries again.
    if (!view?.connected) {
      this.#set(id, { last_check_at: this.#now().toISOString(), last_error: 'offline' });
      return { ok: false, matched: [], error: 'offline' };
    }
    // In use by a chat right now: the next tick tries again (no request, so it costs nothing).
    if (view.busy) return { ok: true, matched: [], note: 'queued' };
    this.#deviceBusy.add(id);
    this.#set(id, { last_check_at: this.#now().toISOString() });
    try {
      let listed: { names: string[]; more: boolean };
      try {
        listed = await this.#deviceList(r.device_id, r.root_dir, r.path_abs.split('/').slice(1).join('/'));
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code === 'offline' || code === 'timeout' || code === 'stopped' || code === 'takeover') {
          this.#set(id, { last_error: 'offline' });
          return { ok: false, matched: [], error: 'offline' };
        }
        return this.#miss(this.#row(id) ?? r, code === 'denied_local' ? 'files-off' : 'missing');
      }
      const fresh = this.#row(id);
      if (!fresh || fresh.state === 'stopped') return { ok: false, matched: [], error: 'stopped' };
      const now = this.#now();
      const res = this.#newFiles(fresh, listed.names, listed.more, now);
      this.#notify(this.#row(id)!, now);
      return res;
    } finally {
      this.#deviceBusy.delete(id);
    }
  }

  /** Records the names not seen before as alerts (matching the words, if any) and remembers the folder now. */
  #newFiles(r: Row, names: string[], more: boolean, now: Date): CheckResult {
    const iso = now.toISOString();
    const seen = new Set<string>(JSON.parse(r.seen_json || '[]') as string[]);
    const fresh = names.filter((n) => !seen.has(nameKey(n)));
    const { hits, slow } = matchLines(fresh, JSON.parse(r.patterns_json) as string[], { regex: Boolean(r.regex), caseIns: Boolean(r.case_ins) });
    if (slow) return this.#slow(r, iso);
    const matched: string[] = [];
    for (const h of hits) {
      matched.push(this.#app.redactor.redact(h.line));
      this.#record(r, h.pattern, h.line, iso, now.getTime());
    }
    // A cut list (more than the cap): keep what was seen before too, so nothing old comes back as new.
    const keys = names.map(nameKey);
    const next = more ? [...new Set([...keys, ...seen])].slice(0, WATCH.folderCap * 2) : keys;
    this.#set(r.id, { seen_json: JSON.stringify(next), misses: 0, last_error: more ? 'skipped' : null, last_check_at: iso, ...(matched.length ? { last_match_at: iso } : {}) });
    if (matched.length) this.#trimAlerts(r.id);
    return { ok: true, matched, ...(more ? { note: 'skipped' as const } : {}) };
  }

  /** A folder in a workspace: list it (capped) and compare. */
  #checkFolder(r: Row): CheckResult {
    let listed: { names: string[]; more: boolean };
    try {
      listed = listFolder(r.root_dir, r.path_abs);
    } catch (e) {
      return this.#miss(r, e instanceof PathRefused ? e.message : 'missing');
    }
    return this.#newFiles(r, listed.names, listed.more, this.#now());
  }

  /** A check that could not read: counts a miss; 3 in a row pause the watch with one notice. */
  #miss(r: Row, code: string): CheckResult {
    const misses = r.misses + 1;
    this.#set(r.id, { last_check_at: this.#now().toISOString(), last_error: code, misses });
    if (misses >= WATCH.missesToPause && r.state === 'active') this.#pausedNotice(r, code);
    return { ok: false, matched: [], error: code };
  }

  /** A regular expression ran past its time limit: the watch pauses with one notice (the owner simplifies it). */
  #slow(r: Row, iso: string): CheckResult {
    this.#set(r.id, { last_check_at: iso, last_error: 'slow' });
    if (r.state === 'active') this.#pausedNotice(r, 'slow');
    return { ok: false, matched: [], error: 'slow' };
  }

  #trimAlerts(id: number): void {
    this.#db.prepare('DELETE FROM env_alerts WHERE watch_id = ? AND id NOT IN (SELECT id FROM env_alerts WHERE watch_id = ? ORDER BY id DESC LIMIT ?)').run(id, id, WATCH.keepRows);
  }

  // ------------------------------------------------------------ T144: waking on file events

  /**
   * Lets active local watches wake on file events (src/watch-live.ts; main.ts turns it on, tests when
   * they want it). Events only make a check come sooner; the every-N-minutes check on the tick stays
   * as the fallback when events don't come.
   */
  startLive(): void {
    this.#waker ??= new WatchWaker((id) => void this.wake(id), { delayMs: WATCH.wakeDelayMs, gapMs: WATCH.wakeGapMs });
    this.#sync();
  }

  stopLive(): void {
    this.#waker?.close();
    this.#waker = undefined;
  }

  /** Watches that wake on file events now. */
  liveIds(): number[] {
    return this.#waker?.ids() ?? [];
  }

  #sync(): void {
    if (!this.#waker) return;
    const rows = this.#db.prepare("SELECT id, kind, path_abs FROM env_watches WHERE state = 'active' AND root_kind != 'device'").all() as unknown as Pick<Row, 'id' | 'kind' | 'path_abs'>[];
    this.#waker.sync(rows.map((r) => (r.kind === 'folder' ? { id: r.id, dir: r.path_abs, leaf: null } : { id: r.id, dir: dirname(r.path_abs), leaf: basename(r.path_abs) })));
  }

  /** One check because the file or folder changed, and its alert when one is due. */
  wake(id: number): CheckResult | undefined {
    try {
      const r = this.#row(id);
      if (!r || r.state !== 'active' || r.root_kind === 'device') return undefined;
      const res = this.check(id);
      const after = this.#row(id);
      if (after) this.#notify(after, this.#now());
      return res;
    } catch {
      return undefined;
    }
  }

  #must(id: number): Row {
    const r = this.#row(id);
    if (!r) throw new WatchError(404, en('Watch not found'));
    return r;
  }

  patch(id: number, body: { patterns?: unknown; caseIns?: unknown; everyMin?: unknown; alsoTo?: unknown; conversationId?: unknown }): Watch {
    const r = this.#must(id);
    if (r.state === 'stopped') throw new WatchError(409, en('This watch has stopped. Add it again to start over.'));
    const p: Record<string, string | number | null> = {};
    if (body.patterns !== undefined) p.patterns_json = JSON.stringify(cleanPatterns(body.patterns, { optional: r.kind === 'folder', regex: Boolean(r.regex), caseIns: body.caseIns !== undefined ? Boolean(body.caseIns) : Boolean(r.case_ins) }));
    if (body.everyMin !== undefined) p.every_min = cleanEvery(body.everyMin, r.root_kind === 'device');
    if (body.caseIns !== undefined) p.case_ins = body.caseIns ? 1 : 0;
    if (body.alsoTo !== undefined) p.also_to = JSON.stringify(this.#alsoTo(body.alsoTo));
    if (body.conversationId !== undefined) p.conversation_id = this.#cardChat(body.conversationId);
    if (Object.keys(p).length) this.#set(id, p);
    return this.get(id)!;
  }

  pause(id: number, reason = 'owner'): Watch {
    const r = this.#must(id);
    if (r.state === 'active') this.#set(id, { state: 'paused', reason });
    this.#sync();
    return this.get(id)!;
  }

  /** Turn back on (also renews the 30 days). */
  resume(id: number): Watch {
    const r = this.#must(id);
    if (r.state === 'stopped') throw new WatchError(409, en('This watch has stopped. Add it again to start over.'));
    if (r.state !== 'paused') throw new WatchError(409, en('This watch isn’t paused.'));
    if (this.#activeCount() >= WATCH.maxActive) throw new WatchError(409, en('{n} watches are already on. Pause one first.'), { n: WATCH.maxActive });
    const now = this.#now();
    this.#set(id, { state: 'active', reason: null, misses: 0, ends_at: new Date(now.getTime() + WATCH.lifeDays * DAY_MS).toISOString() });
    this.#sync();
    return this.get(id)!;
  }

  /** Stop: no more checks from now on (the row stays, with its alerts, until forgotten). */
  stop(id: number, reason = 'owner'): Watch {
    const r = this.#must(id);
    if (r.state !== 'stopped') this.#set(id, { state: 'stopped', reason });
    this.#sync();
    return this.get(id)!;
  }

  /** Stop and forget: the watch and its alerts are deleted. */
  forget(id: number): void {
    this.#db.prepare('DELETE FROM env_alerts WHERE watch_id = ?').run(id);
    this.#db.prepare('DELETE FROM env_watch_pings WHERE watch_id = ?').run(id);
    this.#db.prepare('DELETE FROM env_watches WHERE id = ?').run(id);
    this.#checkNowAt.delete(id);
    this.#sync();
  }

  alerts(id: number): WatchAlert[] {
    const rows = this.#db.prepare('SELECT * FROM env_alerts WHERE watch_id = ? ORDER BY id DESC').all(id) as unknown as { id: number; watch_id: number; pattern: string; line_capped: string; first_at: string; last_at: string; count: number; notified: number }[];
    return rows.map((a) => ({ id: a.id, watchId: a.watch_id, pattern: a.pattern, line: a.line_capped, firstAt: a.first_at, lastAt: a.last_at, count: a.count, notified: Boolean(a.notified) }));
  }

  #keep(line: string): string {
    return this.#app.redactor.redact(line).replace(/\s+/g, ' ').trim().slice(0, WATCH.keepChars);
  }

  #matchAll(r: Row, lines: string[]): ReturnType<typeof matchLines> {
    return matchLines(lines, JSON.parse(r.patterns_json) as string[], { regex: Boolean(r.regex), caseIns: Boolean(r.case_ins) });
  }

  /**
   * One check: new lines since the stored offset (a file), or new files (a folder), matched and
   * recorded. A folder on the owner's computer is listed asynchronously ('queued').
   */
  check(id: number): CheckResult {
    const r = this.#row(id);
    if (!r || r.state === 'stopped') return { ok: false, matched: [], error: 'stopped' };
    if (r.root_kind === 'device') {
      void this.#deviceCheck(id).catch(() => undefined);
      return { ok: true, matched: [], note: 'queued' };
    }
    if (r.kind === 'folder') return this.#checkFolder(r);
    const now = this.#now();
    const iso = now.toISOString();
    let opened: { fd: number; st: BigIntStats };
    try {
      opened = openChecked(r.root_dir, r.path_abs, r.root_kind);
    } catch (e) {
      return this.#miss(r, e instanceof PathRefused ? e.message : 'missing');
    }
    const { fd, st } = opened;
    let res: CheckResult;
    let offset: number;
    try {
      const size = Number(st.size);
      let start = r.offset;
      let note: CheckResult['note'];
      let skipped = 0;
      if (r.ino !== String(st.ino) || r.dev !== String(st.dev) || size < start) {
        start = 0;
        note = 'rotated';
      }
      if (size - start > WATCH.readCap) {
        skipped = size - WATCH.readCap - start;
        start = size - WATCH.readCap;
        note ??= 'skipped';
      }
      const buf = readAt(fd, start, size - start);
      const nl = buf.lastIndexOf(0x0a);
      let body: Buffer;
      if (nl >= 0) {
        body = buf.subarray(0, nl);
        offset = start + nl + 1;
      } else if (buf.length >= WATCH.readCap) {
        body = buf;
        offset = start + buf.length;
      } else {
        body = Buffer.alloc(0);
        offset = start;
      }
      const { hits, slow } = this.#matchAll(r, toLines(body, skipped > 0));
      if (slow) {
        // The lines are passed by (the offset moves on); the watch pauses until the pattern is simpler.
        this.#set(id, { dev: String(st.dev), ino: String(st.ino), offset });
        return this.#slow(r, iso);
      }
      const matched: string[] = [];
      for (const h of hits) {
        matched.push(this.#app.redactor.redact(h.line));
        this.#record(r, h.pattern, h.line, iso, now.getTime());
      }
      res = { ok: true, matched, ...(note ? { note } : {}), ...(skipped ? { skippedKb: Math.ceil(skipped / 1024) } : {}) };
      this.#set(id, { dev: String(st.dev), ino: String(st.ino), offset, misses: 0, last_error: note === 'rotated' ? 'rotated' : skipped ? 'skipped' : null, last_check_at: iso, ...(matched.length ? { last_match_at: iso } : {}) });
    } finally {
      closeSync(fd);
    }
    if (res.matched.length) {
      this.#db.prepare('DELETE FROM env_alerts WHERE watch_id = ? AND id NOT IN (SELECT id FROM env_alerts WHERE watch_id = ? ORDER BY id DESC LIMIT ?)').run(id, id, WATCH.keepRows);
    }
    return res;
  }

  #record(r: Row, pattern: string, line: string, iso: string, at: number): void {
    const kept = this.#keep(line);
    const key = createHash('sha256').update(`${r.id}\n${pattern}\n${normalizeMessage(kept)}`).digest('hex');
    const prev = this.#db.prepare('SELECT id, first_at FROM env_alerts WHERE watch_id = ? AND key = ? ORDER BY id DESC LIMIT 1').get(r.id, key) as { id: number; first_at: string } | undefined;
    if (prev && at - Date.parse(prev.first_at) < WATCH.dedupeMs) {
      this.#db.prepare('UPDATE env_alerts SET count = count + 1, last_at = ? WHERE id = ?').run(iso, prev.id);
      return;
    }
    this.#db.prepare('INSERT INTO env_alerts (watch_id, key, pattern, line_capped, first_at, last_at, count, notified) VALUES (?, ?, ?, ?, ?, ?, 1, 0)').run(r.id, key, pattern, kept, iso, iso);
    // N2: automations that start when this file watch sees a new line.
    this.#app.automations?.watchFired('file', r.id, `${pattern}: ${kept}`);
  }

  /** Check now (≤ 1 per 10 s): a check, plus a preview of matches in the last 256 KB (never a ping). */
  checkNow(id: number): { watch: Watch; result: CheckResult; preview: string[] } {
    const r = this.#must(id);
    if (r.state === 'stopped') throw new WatchError(409, en('This watch has stopped. Add it again to start over.'));
    const t = this.#now().getTime();
    const last = this.#checkNowAt.get(id);
    if (last !== undefined && t - last < WATCH.checkNowMs) throw new WatchError(429, en('Checked a moment ago. Try again in a few seconds.'));
    this.#checkNowAt.set(id, t);
    const preview: string[] = [];
    try {
      if (r.kind === 'lines' && r.root_kind !== 'device') {
        const { fd, st } = openChecked(r.root_dir, r.path_abs, r.root_kind);
        try {
          const size = Number(st.size);
          const start = Math.max(0, size - WATCH.readCap);
          for (const h of this.#matchAll(r, toLines(readAt(fd, start, size - start), start > 0)).hits) preview.push(this.#keep(h.line));
        } finally {
          closeSync(fd);
        }
      }
    } catch {
      /* the check below records why */
    }
    const result = this.check(id);
    this.#notify(this.#row(id)!, this.#now());
    return { watch: this.get(id)!, result, preview: preview.slice(-5) };
  }

  #day(now: Date): string {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: this.#app.settings.get().timeZone || undefined }).format(now);
    } catch {
      return now.toISOString().slice(0, 10);
    }
  }

  #conversation(r: Row): string {
    const store = this.#app.store;
    if (r.conversation_id && this.#ownChat(r.conversation_id)) return r.conversation_id;
    return (store.listConversations().find((c) => this.#ownChat(c.id)) ?? store.createConversation({ title: 'Watches' })).id;
  }

  /** The card and the ping for what is new (folded: one per watch per 10 min, 12 a day, none in quiet hours). */
  #notify(r: Row, now: Date): boolean {
    const pending = this.#db.prepare('SELECT id, pattern, line_capped FROM env_alerts WHERE watch_id = ? AND notified = 0 ORDER BY id').all(r.id) as unknown as { id: number; pattern: string; line_capped: string }[];
    if (!pending.length || quietNow(this.#app, now)) return false;
    if (r.last_ping_at && now.getTime() - Date.parse(r.last_ping_at) < WATCH.pingGapMs) return false;
    const day = this.#day(now);
    if ((this.#db.prepare('SELECT COUNT(*) AS n FROM env_watch_pings WHERE day = ?').get(day) as { n: number }).n >= WATCH.pingsPerDay) return false;
    const s = this.#app.settings.get();
    const file = this.#view(r).file;
    const folder = r.kind === 'folder';
    const first = pending[0];
    const more = pending.length - 1;
    // T144: the 'files' feed of Where alerts go; by default (origin) the same chat as before.
    const place = alertPlace(this.#app, 'files', { item: `file:${r.id}`, origin: () => this.#conversation(r) });
    const conversationId = place.conversationId ?? '';
    const iso = now.toISOString();
    if (conversationId) {
      const msg = this.#app.store.addMessage(conversationId, 'notice', `watch:${first.line_capped}`, { watch: { id: r.id, alertId: first.id, file, pattern: first.pattern, more, ...(folder ? { folder: true } : {}) } });
      this.#app.events?.publish({ type: 'message', conversationId, message: msg, reason: 'reply' });
    }
    const text = more ? `${first.line_capped} ${trOwner('(+{n} more)', s, { n: more })}` : first.line_capped;
    const title = folder ? trOwner('New file in {folder}', s, { folder: file }) : trOwner('Watch: {file}', s, { file });
    void this.#app.push?.notifyOwner(title, text, conversationId, `watch-${r.id}`).catch(() => {});
    // "Also send to": the same ping, the same capped and scrubbed text, the owner's own chat only.
    const linked = this.#linked();
    const also = (JSON.parse(r.also_to || '[]') as WatchBridge[]).filter((b) => linked[b]);
    for (const b of also) void this.#app.bridges?.[b]?.toOwner(`${title}\n${text}`).catch(() => false);
    alertApps(this.#app, { ...place, apps: place.apps.filter((k) => !also.includes(k)) }, `${title}\n${text}`, true);
    this.#db.prepare('UPDATE env_alerts SET notified = 1 WHERE watch_id = ? AND notified = 0').run(r.id);
    this.#db.prepare('INSERT INTO env_watch_pings (watch_id, day, at) VALUES (?, ?, ?)').run(r.id, day, iso);
    this.#set(r.id, { last_ping_at: iso });
    return true;
  }

  #pausedNotice(r: Row, code: string): void {
    const reason = code === 'slow' || code === 'files-off' ? code : 'missing';
    this.#set(r.id, { state: 'paused', reason });
    this.#sync();
    const s = this.#app.settings.get();
    const file = this.#view(r).file;
    const conversationId = this.#conversation(r);
    const text =
      reason === 'slow'
        ? trOwner('Paused watching {file}: a pattern took too long to check. Make it simpler, then turn it on again.', s, { file })
        : reason === 'files-off'
          ? trOwner('Paused watching {file}: “Files” is off on that computer now.', s, { file })
          : trOwner('Paused watching {file}: it was missing or unreadable 3 checks running.', s, { file });
    const msg = this.#app.store.addMessage(conversationId, 'notice', `watch:${text}`, { watch: { id: r.id, paused: code, file } });
    this.#app.events?.publish({ type: 'message', conversationId, message: msg, reason: 'reply' });
    void this.#app.push?.notifyOwner(trOwner('Watch: {file}', s, { file }), text, conversationId, `watch-${r.id}-paused`).catch(() => {});
  }

  /** Called from ReminderScheduler.tick() (the same 15 s clock and guard). Returns checks run. */
  due(now: Date = this.#now()): number {
    const t = now.getTime();
    let checks = 0;
    this.#sync();
    for (const r of this.#db.prepare("SELECT * FROM env_watches WHERE state != 'stopped'").all() as unknown as Row[]) {
      if (Date.parse(r.ends_at) <= t) {
        this.#set(r.id, { state: 'stopped', reason: 'ended' });
        continue;
      }
      if (r.state !== 'active') continue;
      if (!r.last_check_at || t - Date.parse(r.last_check_at) >= r.every_min * 60_000) {
        this.check(r.id);
        checks++;
      }
    }
    // Held pings (rate limit, quiet hours) go out folded once allowed.
    for (const r of this.#db.prepare("SELECT * FROM env_watches WHERE state = 'active' AND id IN (SELECT watch_id FROM env_alerts WHERE notified = 0)").all() as unknown as Row[]) this.#notify(r, now);
    if (t - this.#sweptAt >= 10 * 60_000) {
      this.#sweptAt = t;
      this.#db.prepare('DELETE FROM env_alerts WHERE last_at < ?').run(new Date(t - WATCH.keepDays * DAY_MS).toISOString());
      this.#db.prepare('DELETE FROM env_watch_pings WHERE at < ?').run(new Date(t - 2 * DAY_MS).toISOString());
    }
    return checks;
  }

  /**
   * "Ask about this alert": the owner's own message about one capped line (he sends it as a normal
   * chat turn, with his normal approvals). `cloud` tells the app to say a cloud model would read it.
   */
  ask(alertId: number): { conversationId: string; text: string; cloud: boolean } {
    const a = this.#db.prepare('SELECT watch_id, line_capped FROM env_alerts WHERE id = ?').get(alertId) as { watch_id: number; line_capped: string } | undefined;
    const r = a ? this.#row(a.watch_id) : undefined;
    if (!a || !r) throw new WatchError(404, en('Alert not found'));
    const file = this.#view(r).file;
    const text =
      r.kind === 'folder'
        ? trOwner('About the new file “{line}” in {file}: what is it, and what should I do with it? Don’t change anything yet.', this.#app.settings.get(), { file, line: a.line_capped })
        : trOwner('About this line from {file}: “{line}”. What does it mean, and what should I check? Don’t change anything yet.', this.#app.settings.get(), { file, line: a.line_capped });
    return { conversationId: this.#conversation(r), text, cloud: !privateLocalOn() };
  }
}

