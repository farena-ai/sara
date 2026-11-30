// Conversation storage on SQLite (built into Node 24). One owner per server.
import { assertNotHeld, installHold, withholdEdit } from './legal-hold.ts';
import { ensureLeanTables } from './lean.ts';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Role } from './providers/types.ts';
import { StartupError } from './settings.ts';
import { SOURCE_NAME, type HistorySource } from './history-import/types.ts';
import { installSessionHandoffSchema, installSessionRoomInvalidation } from './session-handoffs.ts';
import { installSceneRoomInvalidation, installSharedSceneSchema } from './shared-scenes.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';

/** Phase 51: conversations brought in from another assistant's export live on these channels. */
export const isImportChannel = (channel: string): boolean => channel.startsWith('import-');
/** Phase 51: "ChatGPT" / "Claude" for an imported conversation's channel (undefined otherwise). */
export function importedName(channel: string | undefined | null): string | undefined {
  if (!channel || !isImportChannel(channel)) return undefined;
  return SOURCE_NAME[channel.slice(7) as HistorySource] ?? 'another assistant';
}
/**
 * Phase 104 (move-in, docs/design/MOVE_IN.md §6.5): an imported conversation the owner said was HER
 * past ("she moved here") has a channel key starting "her:". Her lines in it are her own words, and
 * notes from it say "from before the move" instead of "that was another assistant".
 */
export const isHerPast = (conv: { channel: string; channelKey: string | null } | null | undefined): boolean => Boolean(conv && isImportChannel(conv.channel) && conv.channelKey?.startsWith('her:'));
/** Phase 104: the other assistant of an imported conversation (undefined when it was her own past). */
export function importedOther(conv: { channel: string; channelKey: string | null } | null | undefined): string | undefined {
  return conv && !isHerPast(conv) ? importedName(conv.channel) : undefined;
}
/** Phase 104: where she lived before ("Hermes Agent") for a conversation from her own past. */
export function movedFrom(conv: { channel: string; channelKey: string | null } | null | undefined): string | undefined {
  return conv && isHerPast(conv) ? importedName(conv.channel) : undefined;
}
/** Phase 51: SQL: message `m` wasn't brought in from an export (imported messages carry meta.importedFrom). */
export const NOT_IMPORTED = `(m.meta IS NULL OR m.meta NOT LIKE '%"importedFrom"%')`;

/**
 * 3.3.0: a stand-in conversation for background work (research, learning) that must route a model
 * call before he has any chat: it is NOT stored, so his first chat is his own (not "Research").
 */
export function backgroundConversation(store: Store, title: string): Conversation {
  const found = store.listConversations().find((c) => !c.partner && !c.private);
  if (found) return found;
  const at = new Date().toISOString();
  return { id: '', title, providerId: null, model: null, workspace: 'main', mode: 'chat', private: false, channel: 'web', channelKey: null, partner: null, projectId: null, archivedAt: null, tags: [], createdAt: at, updatedAt: at };
}

export interface Conversation {
  id: string;
  title: string;
  providerId: string | null;
  model: string | null;
  workspace: string;
  /** 'coding' adds the engineering workflow and a higher step limit. */
  mode: ConversationMode;
  /** Private: local models only, no web or MCP tools (nothing leaves the server). */
  private: boolean;
  /** Where the conversation lives: 'web', 'telegram', 'discord'. */
  channel: string;
  /** Chat id on that channel (e.g. a Telegram chat id). */
  channelKey: string | null;
  /**
   * Set when Sara is talking with someone other than the owner (display name). Such chats get no
   * tools, no memory, no adult content and their own AI disclosure.
   */
  partner: string | null;
  /** Planner project this conversation belongs to (null = no project). */
  projectId: number | null;
  /** Set when archived: hidden from the main list, nothing deleted. */
  archivedAt: string | null;
  /** T43 (C3): how hard she thinks in this chat; absent = the level in Settings. */
  /** T133: 'max' too (the message box's thinking switch, on models that have a deepest level). */
  thinking?: 'quick' | 'balanced' | 'thorough' | 'max';
  /** Phase 22: the owner's tags (lower-case words, e.g. "health", "taxes"). */
  tags: string[];
  /** Phase 107 (CH1): set by /new: this session of a chat is closed (never cleared). Null = open. */
  endedAt?: string | null;
  /** Phase 107: the first conversation of this chat (null = this is the first one). */
  sessionOf?: string | null;
  /**
   * Phase 109 (CH3): who named it: 'placeholder' (from the opening, no model), 'auto' (she retitled
   * it from what it covered) or 'owner' (he typed or kept it: never changed). Null = a row from
   * before 2.42.0 (`titleSourceOf` classifies it).
   */
  titleSource?: TitleSource | null;
  /** Phase 109: the last message id the current title covers. */
  titledThrough?: number | null;
  createdAt: string;
  updatedAt: string;
  dialogueEpoch?: number;
}

/** Phase 22: tags are short lower-case labels. */
export function cleanTags(v: unknown): string[] {
  if (!Array.isArray(v)) throw new Error('Tags must be a list.');
  const out = [...new Set(v.map((t) => String(t).toLowerCase().trim().replace(/^#/, '').replace(/[^\p{L}\p{N} _-]/gu, '').replace(/\s+/g, '-').slice(0, 24)).filter(Boolean))];
  if (out.length > 8) throw new Error('Up to 8 tags per conversation.');
  return out;
}

export type ConversationMode = 'chat' | 'coding';
export type TitleSource = 'placeholder' | 'auto' | 'owner';
/** Phase 109: one earlier title (newest last, 10 kept). `source` may also be 'code' (the no-model fallback). */
export interface TitleEntry {
  title: string;
  source: TitleSource | 'code';
  at: string;
  through: number | null;
}
export const TITLE_HISTORY_MAX = 10;
export const CONVERSATION_MODES: readonly ConversationMode[] = ['chat', 'coding'];

export interface StoredMessage {
  id: number;
  conversationId: string;
  role: Role | 'notice';
  content: string;
  createdAt: string;
  /**
   * Extra structured data. Assistant: { toolCalls }. Tool: { toolCallId, name, args, status, ms }.
   */
  meta?: Record<string, unknown>;
  ownerOrigin?: 'direct-v1' | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  provider_id TEXT,
  model TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_conversation ON messages(conversation_id, id);
CREATE TABLE IF NOT EXISTS safety_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  conversation_id TEXT,
  created_at TEXT NOT NULL
);
`;

type Row = Record<string, string | number | null>;

/** Phase 43: the owner's side of a chat (partner IS NULL) or someone else's. */
const whoFilter = (who?: 'owner' | 'partner'): string => (who === 'owner' ? ' AND partner IS NULL' : who === 'partner' ? ' AND partner IS NOT NULL' : '');

function toConversation(r: Row): Conversation {
  return {
    id: String(r.id),
    title: String(r.title),
    providerId: (r.provider_id as string | null) ?? null,
    model: (r.model as string | null) ?? null,
    workspace: String(r.workspace ?? 'main'),
    mode: (r.mode === 'coding' ? 'coding' : 'chat') as ConversationMode,
    private: Number(r.private ?? 0) === 1,
    channel: String(r.channel ?? 'web'),
    channelKey: (r.channel_key as string | null) ?? null,
    partner: (r.partner as string | null) ?? null,
    projectId: r.project_id === null || r.project_id === undefined ? null : Number(r.project_id),
    archivedAt: (r.archived_at as string | null) ?? null,
    tags: r.tags ? (JSON.parse(String(r.tags)) as string[]) : [],
    endedAt: (r.ended_at as string | null | undefined) ?? null,
    sessionOf: (r.session_of as string | null | undefined) ?? null,
    titleSource: r.title_source === 'placeholder' || r.title_source === 'auto' || r.title_source === 'owner' ? r.title_source : null,
    titledThrough: r.titled_through === null || r.titled_through === undefined ? null : Number(r.titled_through),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    dialogueEpoch: Number(r.dialogue_epoch ?? 0),
    ...(r.thinking === 'quick' || r.thinking === 'balanced' || r.thinking === 'thorough' || r.thinking === 'max' ? { thinking: r.thinking } : {}),
  };
}

/**
 * T179: a message's metadata, read without ever throwing. Old native imports may carry metadata that
 * isn't a JSON object (broken JSON, an array, false, null); the row keeps those bytes untouched, and
 * readers get a note instead (`unreadableMeta`) plus `importedFrom`, so every check that leaves out
 * imported lines leaves it out too (fails closed: never read as the owner's own words).
 */
export const UNREADABLE_META: Readonly<Record<string, unknown>> = Object.freeze({ importedFrom: 'unreadable', unreadableMeta: true });
const warnedMeta = new Set<number>();
export function readMessageMeta(raw: unknown, id?: number): Record<string, unknown> | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  try {
    const v: unknown = JSON.parse(String(raw));
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    /* below */
  }
  if (id !== undefined && !warnedMeta.has(id) && warnedMeta.size < 1000) {
    warnedMeta.add(id);
    console.warn(`messages: the details kept with message ${id} could not be read; skipped (the stored text is unchanged)`);
  }
  return { ...UNREADABLE_META };
}

function toMessage(r: Row): StoredMessage {
  const meta = readMessageMeta(r.meta, Number(r.id));
  return {
    id: Number(r.id),
    conversationId: String(r.conversation_id),
    role: r.role as StoredMessage['role'],
    content: String(r.content),
    ownerOrigin: r.owner_origin === 'direct-v1' ? 'direct-v1' : null,
    createdAt: String(r.created_at),
    ...(meta ? { meta } : {}),
  };
}

type Stmt = ReturnType<DatabaseSync['prepare']>;
/** S3: per database, the statements and the rows of the chats being read (Store.messages). */
const MESSAGE_READS = new WeakMap<DatabaseSync, { changes: Stmt; version: Stmt; read: Stmt; print: Stmt; full: number; rows: Map<string, { changes: number; version: number; rows: Row[] }> }>();

function readsOf(db: DatabaseSync) {
  let kept = MESSAGE_READS.get(db);
  if (!kept) {
    kept = {
      changes: db.prepare('SELECT total_changes() AS n'),
      version: db.prepare('PRAGMA data_version'),
      read: db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY id'),
      print: db.prepare(`SELECT COUNT(*) AS n, TOTAL(id) AS ids, TOTAL(octet_length(content)) AS bytes, TOTAL(meta LIKE '%"forgotten":true%') AS gone FROM messages WHERE conversation_id = ? AND id >= ? AND id <= ?`),
      full: 0,
      rows: new Map(),
    };
    MESSAGE_READS.set(db, kept);
  }
  return kept;
}

/** C7 tests: how many times `Store.messages` really went to the database (not served from what was kept). */
export function fullMessageReads(db: DatabaseSync): number {
  return MESSAGE_READS.get(db)?.full ?? 0;
}

/**
 * C7: a short print of the rows from `fromId` through `toId`: how many, their ids, the bytes of
 * their text, how many are forgotten. A delete, an edit (delete and add again), a forget or a new
 * text of another length changes it. `Store.messagesPrintNow` works out the same in the database.
 */
export function messagesPrint(rows: readonly StoredMessage[], fromId: number, toId: number): string {
  let n = 0, ids = 0, bytes = 0, gone = 0;
  for (const m of rows) {
    if (m.id < fromId || m.id > toId) continue;
    n++;
    ids += m.id;
    bytes += Buffer.byteLength(m.content, 'utf8');
    if (m.meta?.forgotten === true) gone++;
  }
  return `${n}:${ids}:${bytes}:${gone}`;
}

/** Additive migrations only (rollback-safe): add columns that older versions ignore. */
function migrate(db: DatabaseSync): void {
  const cols = (table: string) => new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Row[]).map((r) => String(r.name)));
  if (!cols('messages').has('meta')) db.exec('ALTER TABLE messages ADD COLUMN meta TEXT');
  if (!cols('messages').has('owner_origin')) db.exec('ALTER TABLE messages ADD COLUMN owner_origin TEXT');
  if (!cols('conversations').has('dialogue_epoch')) db.exec('ALTER TABLE conversations ADD COLUMN dialogue_epoch INTEGER NOT NULL DEFAULT 0');
  db.exec(`CREATE TRIGGER IF NOT EXISTS dialogue_epoch_update AFTER UPDATE OF content, role, conversation_id, meta ON messages
WHEN (old.role IN ('user','assistant') OR new.role IN ('user','assistant'))
AND (old.content IS NOT new.content OR old.role IS NOT new.role OR old.conversation_id IS NOT new.conversation_id OR old.meta IS NOT new.meta)
BEGIN
  UPDATE conversations SET dialogue_epoch = dialogue_epoch + 1 WHERE id = old.conversation_id OR id = new.conversation_id;
END;
CREATE TRIGGER IF NOT EXISTS dialogue_epoch_delete AFTER DELETE ON messages
WHEN old.role IN ('user','assistant') BEGIN
  UPDATE conversations SET dialogue_epoch = dialogue_epoch + 1 WHERE id = old.conversation_id;
END;`);

  if (!cols('conversations').has('workspace')) db.exec("ALTER TABLE conversations ADD COLUMN workspace TEXT NOT NULL DEFAULT 'main'");
  if (!cols('conversations').has('mode')) db.exec("ALTER TABLE conversations ADD COLUMN mode TEXT NOT NULL DEFAULT 'chat'");
  if (!cols('conversations').has('private')) db.exec('ALTER TABLE conversations ADD COLUMN private INTEGER NOT NULL DEFAULT 0');
  if (!cols('conversations').has('channel')) db.exec("ALTER TABLE conversations ADD COLUMN channel TEXT NOT NULL DEFAULT 'web'");
  if (!cols('conversations').has('channel_key')) db.exec('ALTER TABLE conversations ADD COLUMN channel_key TEXT');
  if (!cols('conversations').has('partner')) db.exec('ALTER TABLE conversations ADD COLUMN partner TEXT');
  if (!cols('conversations').has('project_id')) db.exec('ALTER TABLE conversations ADD COLUMN project_id INTEGER');
  if (!cols('conversations').has('archived_at')) db.exec('ALTER TABLE conversations ADD COLUMN archived_at TEXT');
  if (!cols('conversations').has('tags')) db.exec('ALTER TABLE conversations ADD COLUMN tags TEXT');
  // Phase 107 (CH1): sessions of one chat. /new closes the current one (ended_at) and opens the next
  // (session_of = the chat's first conversation). Older versions ignore both columns.
  if (!cols('conversations').has('ended_at')) db.exec('ALTER TABLE conversations ADD COLUMN ended_at TEXT');
  if (!cols('conversations').has('session_of')) db.exec('ALTER TABLE conversations ADD COLUMN session_of TEXT');
  // Phase 109 (CH3): titles that grow: who named it, the last 10 titles, the last message it covers.
  if (!cols('conversations').has('title_source')) db.exec('ALTER TABLE conversations ADD COLUMN title_source TEXT');
  if (!cols('conversations').has('title_history')) db.exec('ALTER TABLE conversations ADD COLUMN title_history TEXT');
  if (!cols('conversations').has('titled_through')) db.exec('ALTER TABLE conversations ADD COLUMN titled_through INTEGER');
  // Phase 123 (LEAN §4.12, §5.12): /tools all per chat, the tools she looked up, and the folds of /compact.
  if (!cols('conversations').has('lean_off')) db.exec('ALTER TABLE conversations ADD COLUMN lean_off INTEGER');
  // T43 (C3): a thinking level of its own for one chat (NULL = the one in Settings).
  if (!cols('conversations').has('thinking')) db.exec('ALTER TABLE conversations ADD COLUMN thinking TEXT');
  // B4 (docs/CRISIS_EVALS.md): when the app's crisis notice was shown in this conversation (once per
  // conversation). Kept on this row only: never copied to a new session, an import or an export copy.
  if (!cols('conversations').has('crisis_notice_at')) db.exec('ALTER TABLE conversations ADD COLUMN crisis_notice_at TEXT');
  // B4: a flagged message whose notice was not repeated is still recorded, marked here.
  if (!cols('safety_events').has('detail')) db.exec('ALTER TABLE safety_events ADD COLUMN detail TEXT');
  ensureLeanTables(db);
  db.exec(`CREATE TABLE IF NOT EXISTS compactions (
  id INTEGER PRIMARY KEY, conversation_id TEXT NOT NULL, from_id INTEGER NOT NULL, through_id INTEGER NOT NULL,
  pinned_ids TEXT, folded INTEGER NOT NULL, summary TEXT, kind TEXT NOT NULL, focus TEXT, model TEXT,
  local INTEGER NOT NULL DEFAULT 0, tokens INTEGER NOT NULL DEFAULT 0, chars_before INTEGER NOT NULL, chars_after INTEGER NOT NULL,
  trigger TEXT NOT NULL, by_place TEXT, safety TEXT, replaced_by INTEGER, created_at TEXT NOT NULL, undone_at TEXT, undo_reason TEXT);
CREATE INDEX IF NOT EXISTS compactions_conv ON compactions(conversation_id, created_at DESC);`);
  db.exec('CREATE INDEX IF NOT EXISTS conversations_channel_open ON conversations(channel, channel_key, ended_at, created_at)');
  // Phase 107: the bridges' command menus (what was last registered with Telegram / Discord, when, any error).
  db.exec('CREATE TABLE IF NOT EXISTS bridge_menus (bridge TEXT PRIMARY KEY, hash TEXT, at TEXT, error TEXT)');
  // Phase 32: a word index over every message, so she can look through past conversations.
  const hasFts = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'messages_fts'").get();
  db.exec(`
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(content, content='messages', content_rowid='id', tokenize='porter unicode61');
CREATE TRIGGER IF NOT EXISTS messages_fts_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content);
END;
CREATE TRIGGER IF NOT EXISTS messages_fts_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.id, old.content);
END;
CREATE TRIGGER IF NOT EXISTS messages_fts_au AFTER UPDATE OF content ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.id, old.content);
  INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content);
END;`);
  if (!hasFts) db.exec("INSERT INTO messages_fts(messages_fts) VALUES ('rebuild')");
}

/** D1: the chat store's tables (conversations, messages, the word index, session handoffs, shared scenes). */
export const STORE_SCHEMA = defineSchema('store', 2, (db) => {
  db.exec(SCHEMA);
  migrate(db);
  installSessionHandoffSchema(db);
  installSharedSceneSchema(db);
});

export class Store {
  readonly db: DatabaseSync;
  readonly #now: () => Date;
  /** G4: told when a conversation is deleted (its background jobs stop). */
  readonly #onDeleted = new Set<(id: string) => void>();

  /** G4: calls `fn` with each deleted conversation's id; returns a function that stops it. */
  onConversationDeleted(fn: (id: string) => void): () => void {
    this.#onDeleted.add(fn);
    return () => void this.#onDeleted.delete(fn);
  }

  constructor(path: string, now: () => Date = () => new Date()) {
    try {
      this.db = new DatabaseSync(path);
      // WAL with synchronous=NORMAL: each commit no longer waits for a disk flush (it measured
      // ~80 ms per commit on the home server, for every saved message and run step). SQLite's own
      // guidance for WAL: the file can't be corrupted; only the last moments of writes can be lost
      // if the whole machine loses power, never on a crash of Sara herself.
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;');
      ensureSchema(this.db, STORE_SCHEMA);
      // Outside the versioned step: these depend on tables other stores create later (rooms,
      // memories, library_docs), so they look again at every start, as they always did.
      installSessionRoomInvalidation(this.db);
      installSceneRoomInvalidation(this.db);
      installHold(this.db);
    } catch (err) {
      const e = err as Error & { code?: string; errcode?: number };
      throw new StartupError(
        /not a database|malformed|corrupt|SQLITE_CORRUPT|SQLITE_NOTADB/i.test(`${e.message} ${e.code ?? ''}`)
          ? `Her database ${path} is damaged (${e.message}).`
          : `Her database ${path} couldn't be opened (${e.message}). Check that the data folder exists, is a folder, and that Sara may write to it, and that the disk isn't full.`,
      );
    }
    this.#now = now;
  }

  close(): void {
    this.db.close();
  }

  createConversation(
    opts: { title?: string; providerId?: string | null; model?: string | null; workspace?: string; mode?: ConversationMode; private?: boolean; channel?: string; channelKey?: string | null; partner?: string | null; projectId?: number | null; sessionOf?: string | null; titleSource?: TitleSource } = {},
  ): Conversation {
    const ts = this.#now().toISOString();
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO conversations (id, title, provider_id, model, workspace, mode, private, channel, channel_key, partner, project_id, session_of, title_source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, opts.title ?? 'New conversation', opts.providerId ?? null, opts.model ?? null, opts.workspace ?? 'main', opts.mode ?? 'chat', opts.private ? 1 : 0, opts.channel ?? 'web', opts.channelKey ?? null, opts.partner ?? null, opts.projectId ?? null, opts.sessionOf ?? null, opts.titleSource ?? null, ts, ts);
    return this.getConversation(id)!;
  }

  /**
   * The conversation for a chat on a channel (e.g. one Telegram chat). Phase 107: the chat's open
   * session (a /new session first, newest first), else its first conversation, so callers from
   * before sessions (the room note, the bot guard, plugins) keep their meaning: with no /new, this
   * is exactly the old "oldest match".
   */
  findChannelConversation(channel: string, key: string, who?: 'owner' | 'partner'): Conversation | undefined {
    const r = this.db
      .prepare(`SELECT * FROM conversations WHERE channel = ? AND channel_key = ?${whoFilter(who)} AND ended_at IS NULL ORDER BY (session_of IS NULL), CASE WHEN session_of IS NULL THEN created_at END ASC, created_at DESC, rowid DESC LIMIT 1`)
      .get(channel, key) as Row | undefined;
    return r ? toConversation(r) : this.firstChannelConversation(channel, key, who);
  }

  /** Phase 107: the chat's first conversation, ended or not (the old "any row" form; imports use it for dedupe). */
  firstChannelConversation(channel: string, key: string, who?: 'owner' | 'partner'): Conversation | undefined {
    // Phase 43: a chat can hold both (someone talked to her before being made an owner).
    const r = this.db.prepare(`SELECT * FROM conversations WHERE channel = ? AND channel_key = ?${whoFilter(who)} ORDER BY created_at, rowid LIMIT 1`).get(channel, key) as Row | undefined;
    return r ? toConversation(r) : undefined;
  }

  /** Phase 107 (CH1): the current session of a chat: the newest one that /new hasn't closed. */
  currentChannelConversation(channel: string, key: string, who?: 'owner' | 'partner'): Conversation | undefined {
    const r = this.db.prepare(`SELECT * FROM conversations WHERE channel = ? AND channel_key = ?${whoFilter(who)} AND ended_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(channel, key) as Row | undefined;
    return r ? toConversation(r) : undefined;
  }

  /** Phase 107: the newest session of a chat, open or ended (a new session continues its chain). */
  latestChannelConversation(channel: string, key: string, who?: 'owner' | 'partner'): Conversation | undefined {
    const r = this.db.prepare(`SELECT * FROM conversations WHERE channel = ? AND channel_key = ?${whoFilter(who)} ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(channel, key) as Row | undefined;
    return r ? toConversation(r) : undefined;
  }

  /** Phase 107: closes a session (/new). Returns false when it was already closed. Never reopened. */
  endConversation(id: string): boolean {
    return Number(this.db.prepare('UPDATE conversations SET ended_at = ? WHERE id = ? AND ended_at IS NULL').run(this.#now().toISOString(), id).changes) > 0;
  }

  /** Phase 107: every session of one chat (by its first conversation), oldest first. */
  sessionsOf(conv: Pick<Conversation, 'id' | 'sessionOf'>): Conversation[] {
    const root = conv.sessionOf ?? conv.id;
    return (this.db.prepare('SELECT * FROM conversations WHERE id = ? OR session_of = ? ORDER BY created_at, rowid').all(root, root) as Row[]).map(toConversation);
  }

  /** Phase 107: the chat keys a channel family has (e.g. every Telegram group an owner works in: 'telegram-work'). */
  channelKeys(channelPrefix: string): string[] {
    return (this.db.prepare("SELECT DISTINCT channel_key FROM conversations WHERE (channel = ? OR channel LIKE ? || '-%') AND channel_key IS NOT NULL ORDER BY channel_key").all(channelPrefix, channelPrefix) as Row[]).map((r) => String(r.channel_key));
  }

  /** Phase 107: the menu state of a bridge (what was registered last). */
  bridgeMenu(bridge: string): { hash: string | null; at: string | null; error: string | null } | undefined {
    const r = this.db.prepare('SELECT hash, at, error FROM bridge_menus WHERE bridge = ?').get(bridge) as Row | undefined;
    return r ? { hash: (r.hash as string | null) ?? null, at: (r.at as string | null) ?? null, error: (r.error as string | null) ?? null } : undefined;
  }

  setBridgeMenu(bridge: string, v: { hash: string | null; at: string | null; error: string | null }): void {
    this.db.prepare('INSERT INTO bridge_menus (bridge, hash, at, error) VALUES (?, ?, ?, ?) ON CONFLICT(bridge) DO UPDATE SET hash = excluded.hash, at = excluded.at, error = excluded.error').run(bridge, v.hash, v.at, v.error);
  }

  getConversation(id: string): Conversation | undefined {
    const r = this.db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as Row | undefined;
    return r ? toConversation(r) : undefined;
  }

  listConversations(): Conversation[] {
    // Phase 51: imported history comes last, so "the latest conversation" is never one of them.
    return (this.db.prepare("SELECT * FROM conversations ORDER BY (channel LIKE 'import-%'), updated_at DESC").all() as Row[]).map(toConversation);
  }

  /**
   * Phase 51: one conversation from another assistant's export, with its original times, in one
   * transaction. Archived unless asked otherwise; every message carries meta.importedFrom.
   * T117: a coding session (Claude Code, Codex) comes in as a coding chat, filed in its project.
   */
  insertImported(c: { title: string; channel: string; channelKey: string; createdAt: string; updatedAt: string; archived: boolean; from: string; herPast?: boolean; mode?: ConversationMode; projectId?: number | null; messages: { role: 'user' | 'assistant'; content: string; createdAt: string; attachments?: string[] }[] }): { id: string; firstId: number; lastId: number } {
    const id = randomUUID();
    const ins = this.db.prepare('INSERT INTO messages (conversation_id, role, content, created_at, meta) VALUES (?, ?, ?, ?, ?)');
    let firstId = 0;
    let lastId = 0;
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare('INSERT INTO conversations (id, title, provider_id, model, workspace, mode, private, channel, channel_key, partner, project_id, archived_at, created_at, updated_at) VALUES (?, ?, NULL, NULL, ?, ?, 0, ?, ?, NULL, ?, ?, ?, ?)')
        .run(id, c.title, 'main', c.mode ?? 'chat', c.channel, c.channelKey, c.projectId ?? null, c.archived ? this.#now().toISOString() : null, c.createdAt, c.updatedAt);
      for (const m of c.messages) {
        const meta = { importedFrom: c.from, ...(c.herPast ? { herPast: true } : {}), ...(m.attachments?.length ? { attachments: m.attachments } : {}) };
        lastId = Number(ins.run(id, m.role, m.content, m.createdAt, JSON.stringify(meta)).lastInsertRowid);
        firstId ||= lastId;
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return { id, firstId, lastId };
  }

  /** T163: more imported messages at the end of an imported conversation (a session that went on). */
  appendImported(conversationId: string, from: string, messages: { role: 'user' | 'assistant'; content: string; createdAt: string; attachments?: string[] }[], updatedAt?: string): { firstId: number; lastId: number } {
    const ins = this.db.prepare('INSERT INTO messages (conversation_id, role, content, created_at, meta) VALUES (?, ?, ?, ?, ?)');
    let firstId = 0;
    let lastId = 0;
    this.db.exec('BEGIN');
    try {
      for (const m of messages) {
        const meta = { importedFrom: from, ...(m.attachments?.length ? { attachments: m.attachments } : {}) };
        lastId = Number(ins.run(conversationId, m.role, m.content, m.createdAt, JSON.stringify(meta)).lastInsertRowid);
        firstId ||= lastId;
      }
      if (updatedAt) this.db.prepare('UPDATE conversations SET updated_at = MAX(updated_at, ?) WHERE id = ?').run(updatedAt, conversationId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return { firstId, lastId };
  }

  /** Phase 51: ids of imported conversations (all, or from one channel). */
  importedConversationIds(channel?: string): string[] {
    const rows = (channel ? this.db.prepare('SELECT id FROM conversations WHERE channel = ? ORDER BY created_at').all(channel) : this.db.prepare("SELECT id FROM conversations WHERE channel LIKE 'import-%' ORDER BY created_at").all()) as Row[];
    return rows.map((r) => String(r.id));
  }

  updateConversation(id: string, patch: { title?: string; providerId?: string | null; model?: string | null; workspace?: string; mode?: ConversationMode; private?: boolean; projectId?: number | null; archived?: boolean; tags?: string[]; thinking?: 'quick' | 'balanced' | 'thorough' | 'max' | null }): Conversation | undefined {
    const c = this.getConversation(id);
    if (!c) return undefined;
    // T43 (C3): not activity either (the chat keeps its place in the list).
    if (patch.thinking !== undefined) {
      this.db.prepare('UPDATE conversations SET thinking = ? WHERE id = ?').run(patch.thinking, id);
      const { thinking: _t, ...rest } = patch;
      if (!Object.keys(rest).length) return this.getConversation(id);
      return this.updateConversation(id, rest);
    }
    // Nothing to change (a PATCH that only renamed it: setTitle did that): not activity either.
    if (!Object.values(patch).some((v) => v !== undefined)) return c;
    // Tags don't count as activity either.
    if (patch.tags !== undefined) {
      const tags = cleanTags(patch.tags);
      this.db.prepare('UPDATE conversations SET tags = ? WHERE id = ?').run(tags.length ? JSON.stringify(tags) : null, id);
      const { tags: _t, ...rest } = patch;
      if (!Object.keys(rest).length) return this.getConversation(id);
      return this.updateConversation(id, rest);
    }
    // Filing and archiving don't count as activity (the list order stays put).
    if (patch.projectId !== undefined || patch.archived !== undefined) {
      this.db
        .prepare('UPDATE conversations SET project_id = ?, archived_at = ? WHERE id = ?')
        .run(patch.projectId !== undefined ? patch.projectId : c.projectId, patch.archived === undefined ? c.archivedAt : patch.archived ? (c.archivedAt ?? this.#now().toISOString()) : null, id);
      const { projectId: _p, archived: _a, ...rest } = patch;
      if (!Object.keys(rest).length) return this.getConversation(id);
      return this.updateConversation(id, rest);
    }
    // Y5: renaming a chat or changing its model, mode or privacy is not activity: only messages move a
    // chat up the list (it used to jump to the top when its model was changed).
    this.db
      .prepare('UPDATE conversations SET title = ?, provider_id = ?, model = ?, workspace = ?, mode = ?, private = ? WHERE id = ?')
      .run(
        patch.title ?? c.title,
        patch.providerId !== undefined ? patch.providerId : c.providerId,
        patch.model !== undefined ? patch.model : c.model,
        patch.workspace ?? c.workspace,
        patch.mode ?? c.mode,
        (patch.private ?? c.private) ? 1 : 0,
        id,
      );
    return this.getConversation(id);
  }

  /**
   * Phase 108 (CH2): one page of a sidebar group, newest first (`updated_at`, then id, so rows
   * with the same time never repeat or go missing between pages). `project`: a project id, 'none'
   * (live conversations outside every project in `projects`) or 'archived'. `before` is the last
   * row of the previous page. `more` = how many rows come after this page.
   */
  conversationPage(opts: { project: number | 'none' | 'archived'; projects?: readonly number[]; limit: number; before?: { updatedAt: string; id: string } }): { conversations: Conversation[]; more: number } {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (opts.project === 'archived') where.push('archived_at IS NOT NULL');
    else if (opts.project === 'none') {
      where.push('archived_at IS NULL');
      const ids = (opts.projects ?? []).filter((n) => Number.isInteger(n));
      where.push(ids.length ? `(project_id IS NULL OR project_id NOT IN (${ids.map(() => '?').join(', ')}))` : '1 = 1');
      args.push(...ids);
    } else {
      where.push('archived_at IS NULL AND project_id = ?');
      args.push(opts.project);
    }
    const base = where.join(' AND ');
    const page = [...args];
    let cursor = '';
    if (opts.before) {
      cursor = ' AND (updated_at < ? OR (updated_at = ? AND id < ?))';
      page.push(opts.before.updatedAt, opts.before.updatedAt, opts.before.id);
    }
    const limit = Math.max(1, Math.min(200, Math.floor(opts.limit)));
    const rows = this.db.prepare(`SELECT * FROM conversations WHERE ${base}${cursor} ORDER BY updated_at DESC, id DESC LIMIT ?`).all(...page, limit) as Row[];
    const last = rows.at(-1);
    let more = 0;
    if (last) {
      more = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM conversations WHERE ${base} AND (updated_at < ? OR (updated_at = ? AND id < ?))`).get(...args, String(last.updated_at), String(last.updated_at), String(last.id)) as Row).n);
    }
    return { conversations: rows.map(toConversation), more };
  }

  /** Phase 108: every session of a chat key on these channels (B3 renames placeholder titles). */
  sessionsByKey(key: string, channels: readonly string[]): Conversation[] {
    if (!channels.length) return [];
    return (this.db.prepare(`SELECT * FROM conversations WHERE channel_key = ? AND channel IN (${channels.map(() => '?').join(', ')}) ORDER BY created_at`).all(key, ...channels) as Row[]).map(toConversation);
  }

  /** Phase 108: a new title that doesn't count as activity (the list order stays put). */
  renameQuietly(id: string, title: string): void {
    this.db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(title.slice(0, 200), id);
  }

  /** Phase 109 (CH3): the title's state: its source as stored (null = an old row), its history (newest last), the last message it covers. */
  titleState(id: string): { source: TitleSource | null; history: TitleEntry[]; through: number | null } | undefined {
    const r = this.db.prepare('SELECT title_source, title_history, titled_through FROM conversations WHERE id = ?').get(id) as Row | undefined;
    if (!r) return undefined;
    let history: TitleEntry[] = [];
    try {
      const h = r.title_history ? (JSON.parse(String(r.title_history)) as unknown) : [];
      if (Array.isArray(h)) history = h.filter((e): e is TitleEntry => Boolean(e && typeof e === 'object' && typeof (e as TitleEntry).title === 'string')).slice(-TITLE_HISTORY_MAX);
    } catch {
      /* a damaged list starts again */
    }
    const src = r.title_source;
    return { source: src === 'placeholder' || src === 'auto' || src === 'owner' ? src : null, history, through: r.titled_through === null || r.titled_through === undefined ? null : Number(r.titled_through) };
  }

  /**
   * Phase 109: sets the title and who named it, without counting as activity (the list order
   * stays put). A changed title is added to the history (newest last, 10 kept); `through` moves
   * on when given. `record: false` changes the source only (no history entry).
   */
  setTitle(id: string, title: string, opts: { source: TitleSource; through?: number | null; historySource?: TitleEntry['source']; record?: boolean }): Conversation | undefined {
    const st = this.titleState(id);
    const c = this.getConversation(id);
    if (!st || !c) return undefined;
    const clean = title.replace(/\s+/g, ' ').trim().slice(0, 200) || c.title;
    const history = [...st.history];
    const through = opts.through === undefined ? st.through : opts.through;
    // The first change of an old row keeps where it started.
    if (!history.length && clean !== c.title && opts.record !== false) history.push({ title: c.title, source: st.source ?? 'placeholder', at: c.createdAt, through: null });
    if (opts.record !== false && clean !== c.title) history.push({ title: clean, source: opts.historySource ?? opts.source, at: this.#now().toISOString(), through: through ?? null });
    this.db.prepare('UPDATE conversations SET title = ?, title_source = ?, title_history = ?, titled_through = ? WHERE id = ?').run(clean, opts.source, history.length ? JSON.stringify(history.slice(-TITLE_HISTORY_MAX)) : null, through ?? null, id);
    return this.getConversation(id);
  }

  /** Phase 109: the first thing he (or a partner) said in it (classifying an old row's title). */
  firstUserText(id: string): string | undefined {
    const r = this.db.prepare(`SELECT content FROM messages WHERE conversation_id = ? AND role = 'user' ORDER BY id LIMIT 1`).get(id) as Row | undefined;
    return r ? String(r.content) : undefined;
  }

  /** Phase 109: the title still fits (or was checked): only the covered message id moves on. */
  setTitledThrough(id: string, through: number): void {
    this.db.prepare('UPDATE conversations SET titled_through = ? WHERE id = ?').run(through, id);
  }

  /** Phase 108: files conversations into a project without counting as activity (the backfill and its Undo). */
  setProject(ids: readonly string[], projectId: number | null): number {
    const st = this.db.prepare('UPDATE conversations SET project_id = ? WHERE id = ?');
    let n = 0;
    for (const id of ids) n += Number(st.run(projectId, id).changes);
    return n;
  }

  /** A project was deleted: its conversations move to "no project". */
  clearProject(projectId: number): number {
    return Number(this.db.prepare('UPDATE conversations SET project_id = NULL WHERE project_id = ?').run(projectId).changes);
  }

  deleteConversation(id: string): boolean {
    assertNotHeld(this.db);
    // Phase 123: its tool loads and folds go with it.
    this.db.prepare('DELETE FROM tool_loads WHERE conversation_id = ?').run(id);
    this.db.prepare('DELETE FROM compactions WHERE conversation_id = ?').run(id);
    const gone = Number(this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id).changes) > 0;
    if (gone) {
      for (const fn of this.#onDeleted) {
        try {
          fn(id);
        } catch {
          /* a listener's problem never stops a delete */
        }
      }
    }
    return gone;
  }

  addMessage(conversationId: string, role: StoredMessage['role'], content: string, meta?: Record<string, unknown>): StoredMessage {
    const ts = this.#now().toISOString();
    const r = this.db
      .prepare('INSERT INTO messages (conversation_id, role, content, created_at, meta) VALUES (?, ?, ?, ?, ?)')
      .run(conversationId, role, content, ts, meta ? JSON.stringify(meta) : null);
    // Talking in an archived conversation brings it back.
    this.db.prepare(`UPDATE conversations SET updated_at = ?${role === 'user' ? ', archived_at = NULL' : ''} WHERE id = ?`).run(ts, conversationId);
    return { id: Number(r.lastInsertRowid), conversationId, role, content, createdAt: ts, ...(meta ? { meta } : {}) };
  }

  /**
   * Replaces a message's text (Phase 28: a blocked reply is replaced, not kept). Under a legal hold
   * the previous text goes to the edit history; `withhold` (a safety replacement) records only that it happened.
   */
  updateMessageContent(id: number, content: string, o: { withhold?: boolean } = {}): void {
    const write = () => void this.db.prepare('UPDATE messages SET content = ? WHERE id = ?').run(content, id);
    if (o.withhold) withholdEdit(this.db, 'message', id, write);
    else write();
  }

  /** Merges keys into a message's meta. */
  updateMessageMeta(id: number, patch: Record<string, unknown>): void {
    const r = this.db.prepare('SELECT meta FROM messages WHERE id = ?').get(id) as Row | undefined;
    if (!r) return;
    // T179: unreadable old details are kept, as they were, next to the new ones (never dropped).
    const had = readMessageMeta(r.meta, id);
    const meta = { ...(had?.unreadableMeta === true ? { ...had, unreadableRaw: String(r.meta).slice(0, 100_000) } : had), ...patch };
    this.db.prepare('UPDATE messages SET meta = ? WHERE id = ?').run(JSON.stringify(meta), id);
  }

  messageById(id: number): StoredMessage | undefined {
    const r = this.db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Row | undefined;
    return r ? toMessage(r) : undefined;
  }

  /** Photo ids referenced by any stored message. */
  imagesInUse(): Set<string> {
    const out = new Set<string>();
    // Phase 49: screenshots on her replies (the proof strip) count too.
    // Phase 115: pictures from other people (kept until the sweep removes them) count too.
    for (const r of this.db.prepare(`SELECT meta FROM messages WHERE meta LIKE '%"images"%' OR meta LIKE '%"proof"%' OR meta LIKE '%"othersPhotos"%'`).all() as Row[]) {
      const m = (readMessageMeta(r.meta) ?? {}) as { images?: unknown; proof?: unknown; othersPhotos?: unknown };
      for (const list of [m.images, m.proof, m.othersPhotos]) if (Array.isArray(list)) for (const id of list) out.add(String(id));
    }
    return out;
  }

  /** Deletes a message and everything after it in its conversation (regenerate / edit). */
  deleteMessagesFrom(conversationId: string, fromId: number): number {
    assertNotHeld(this.db);
    // Phase 123 (LEAN §5.8): a fold covering a deleted message is dropped (its summary erased).
    this.db.prepare("UPDATE compactions SET undone_at = ?, undo_reason = 'deleted', summary = NULL WHERE conversation_id = ? AND through_id >= ? AND undone_at IS NULL").run(this.#now().toISOString(), conversationId, fromId);
    return Number(this.db.prepare('DELETE FROM messages WHERE conversation_id = ? AND id >= ?').run(conversationId, fromId).changes);
  }

  /** Search titles and owner/Sara messages (newest first). Partner chats included; tool output is not. */
  search(q: string, limit = 40): { conversationId: string; title: string; messageId: number | null; role: string | null; snippet: string; createdAt: string }[] {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
    if (!words.length) return [];
    const like = (col: string) => words.map(() => `instr(lower(${col}), ?) > 0`).join(' AND ');
    const titles = (this.db.prepare(`SELECT id, title, updated_at FROM conversations WHERE ${like('title')} ORDER BY updated_at DESC LIMIT ?`).all(...words, limit) as Row[]).map((r) => ({
      conversationId: String(r.id),
      title: String(r.title),
      messageId: null,
      role: null,
      snippet: '',
      createdAt: String(r.updated_at),
    }));
    const msgs = (
      this.db
        .prepare(`SELECT m.id, m.conversation_id, m.role, m.content, m.created_at, c.title FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.role IN ('user','assistant') AND ${like('m.content')} ORDER BY m.id DESC LIMIT ?`)
        .all(...words, limit) as Row[]
    ).map((r) => {
      const content = String(r.content).replace(/\s+/g, ' ');
      const at = Math.max(0, content.toLowerCase().indexOf(words[0]) - 60);
      return {
        conversationId: String(r.conversation_id),
        title: String(r.title),
        messageId: Number(r.id),
        role: String(r.role),
        snippet: `${at ? '…' : ''}${content.slice(at, at + 180)}${content.length > at + 180 ? '…' : ''}`,
        createdAt: String(r.created_at),
      };
    });
    return [...titles, ...msgs].slice(0, limit);
  }

  /**
   * Phase 22: one page of a conversation, oldest first: the latest `limit` messages (or those
   * before `before`), and how many earlier ones there are.
   */
  messagesPage(conversationId: string, opts: { before?: number; limit: number }): { messages: StoredMessage[]; earlier: number } {
    const before = opts.before ?? Number.MAX_SAFE_INTEGER;
    const rows = (this.db.prepare('SELECT * FROM messages WHERE conversation_id = ? AND id < ? ORDER BY id DESC LIMIT ?').all(conversationId, before, opts.limit) as Row[]).reverse();
    const first = rows[0] ? Number(rows[0].id) : before;
    const earlier = Number((this.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND id < ?').get(conversationId, first) as Row).n);
    return { messages: rows.map(toMessage), earlier };
  }

  /** Phase 22: pinned messages of a conversation, oldest first. */
  pinnedMessages(conversationId: string): StoredMessage[] {
    return (this.db.prepare(`SELECT * FROM messages WHERE conversation_id = ? AND meta LIKE '%"pinned":true%' ORDER BY id`).all(conversationId) as Row[]).map(toMessage).filter((m) => m.meta?.pinned === true);
  }

  /** Phase 22: every tag in use, with how many conversations have it (most used first). */
  allTags(): { tag: string; count: number }[] {
    const n = new Map<string, number>();
    for (const r of this.db.prepare('SELECT tags FROM conversations WHERE tags IS NOT NULL').all() as Row[]) for (const t of JSON.parse(String(r.tags)) as string[]) n.set(t, (n.get(t) ?? 0) + 1);
    return [...n].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }

  /** Phase 78: the newest message id of a conversation (0 when empty). */
  lastMessageId(conversationId: string): number {
    const r = this.db.prepare('SELECT MAX(id) AS id FROM messages WHERE conversation_id = ?').get(conversationId) as Row | undefined;
    return Number(r?.id ?? 0);
  }

  /**
   * S3: one turn reads its conversation many times (several per model step), and a long-lived chat
   * has thousands of rows. The rows of the chats being read are kept until anything in the database
   * changes (this connection's change count, or another connection's commit), so a repeat read does
   * not go to the database again: about 8 times faster at 5,000 messages.
   *
   * Every caller gets rows of its own, `meta` included (parsed again from its text): callers change
   * what they get (a turn marks messages as it goes), and the first try at this (X1) handed out a
   * shared, frozen `meta`, which made such a change throw.
   *
   * What is kept hangs off the database, not off `this`: the store is also used through objects
   * made from it (`Object.create(store)`, a turn's scoped view), and a private field cannot be read
   * through those. That, not stale rows, is what broke the first try (test/phase89.test.ts).
   */
  messages(conversationId: string): StoredMessage[] {
    const kept = readsOf(this.db);
    const changes = Number((kept.changes.get() as Row).n);
    const version = Number((kept.version.get() as Row).data_version);
    const hit = kept.rows.get(conversationId);
    if (hit && hit.changes === changes && hit.version === version) return hit.rows.map(toMessage);
    kept.full++;
    const rows = kept.read.all(conversationId) as Row[];
    kept.rows.delete(conversationId);
    kept.rows.set(conversationId, { changes, version, rows });
    // A handful of chats at most (the ones with a turn running now); the oldest goes first.
    if (kept.rows.size > 8) kept.rows.delete(kept.rows.keys().next().value!);
    return rows.map(toMessage);
  }

  /**
   * C7: changes whenever anything in the database changes (the same signal `messages` keeps its
   * rows by). Two tiny reads, no rows.
   */
  changeStamp(): string {
    const kept = readsOf(this.db);
    return `${Number((kept.changes.get() as Row).n)}:${Number((kept.version.get() as Row).data_version)}`;
  }

  /** C7: which of these messages are still there and not forgotten. */
  liveMessageIds(ids: readonly number[]): Set<number> {
    if (!ids.length) return new Set();
    const rows = this.db.prepare(`SELECT id FROM messages WHERE id IN (${ids.map(() => '?').join(',')}) AND (meta IS NULL OR meta NOT LIKE '%"forgotten":true%')`).all(...ids) as Row[];
    return new Set(rows.map((r) => Number(r.id)));
  }

  /**
   * C7: the print of a conversation's rows from `fromId` through `toId` (see `messagesPrint`),
   * worked out in the database: no rows are loaded.
   */
  messagesPrintNow(conversationId: string, fromId: number, toId: number): string {
    const r = readsOf(this.db).print.get(conversationId, fromId, toId) as Row;
    return `${Number(r.n)}:${Number(r.ids)}:${Number(r.bytes)}:${Number(r.gone)}`;
  }

  /** Only the trusted ordinary owner runtime calls this after its current context gates. */
  markDirectOwnerMessage(id: number): void {
    this.db.prepare("UPDATE messages SET owner_origin = 'direct-v1' WHERE id = ? AND role = 'user'").run(id);
  }

  /** Persistent source predicates; filtering precedes the bounded newest-row selection. */
  followUpEvidenceSince(iso: string, opts: { workspace: string; until: string; conversationId?: string; messageId?: number }): StoredMessage[] {
    const rooms = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rooms'").get();
    const roomFilter = rooms ? "AND NOT EXISTS (SELECT 1 FROM rooms r WHERE r.key = c.channel_key AND r.bridge = CASE WHEN c.channel LIKE 'telegram%' THEN 'telegram' WHEN c.channel LIKE 'discord%' THEN 'discord' ELSE c.channel END AND r.kind <> 'dm')" : '';
    return (this.db.prepare(`SELECT m.* FROM messages m JOIN conversations c ON c.id=m.conversation_id
WHERE m.role='user' AND m.owner_origin='direct-v1'
AND julianday(m.created_at) >= julianday(?) AND julianday(m.created_at) <= julianday(?)
AND c.workspace=? AND c.mode IN ('chat','coding') AND c.private=0 AND c.partner IS NULL AND c.archived_at IS NULL
AND (c.channel IN ('web','telegram','telegram-nsfw','discord','discord-nsfw') OR (c.channel GLOB 'plugin-?*' AND c.channel NOT GLOB '*[^a-z0-9-]*'))
AND (c.channel_key IS NULL OR (c.channel_key NOT LIKE 'room:%' AND NOT (c.channel LIKE 'telegram%' AND c.channel_key LIKE '-%')))
AND (m.meta IS NULL OR (json_valid(m.meta) AND json_type(m.meta)='object'))
AND NOT EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(m.meta) THEN m.meta ELSE '{}' END) j
  WHERE j.key IN ('group','groupFrom','untrusted','hookFrom','importedFrom','forgotten','skipped','external','externalApp','replay','resume','outside','clientHistory','clientNote','roomId','roomNote','roomNow','roomCrisis','voiceRoom','persist','recorder'))
${roomFilter} ${opts.conversationId ? 'AND c.id=?' : ''} ${opts.messageId !== undefined ? 'AND m.id=?' : ''}
ORDER BY m.id DESC LIMIT 200`).all(iso, opts.until, opts.workspace, ...(opts.conversationId ? [opts.conversationId] : []), ...(opts.messageId !== undefined ? [opts.messageId] : [])) as Row[]).reverse().map(toMessage);
  }

  /** Time of the latest owner message (any owner conversation) before a given message id. */
  /** Phase 37: the owner's own messages since a time (newest 200), for "did we talk about it?". */
  ownerMessagesSince(iso: string): string[] {
    return (this.db.prepare(`SELECT content FROM messages m WHERE role = 'user' AND created_at >= ? AND ${NOT_IMPORTED} ORDER BY id DESC LIMIT 200`).all(iso) as { content: string }[]).map((r) => r.content);
  }

  lastOwnerMessageAt(beforeId = Number.MAX_SAFE_INTEGER): Date | undefined {
    const r = this.db
      .prepare(`SELECT m.created_at FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.role = 'user' AND c.partner IS NULL AND ${NOT_IMPORTED} AND m.id < ? ORDER BY m.id DESC LIMIT 1`)
      .get(beforeId) as Row | undefined;
    return r ? new Date(String(r.created_at)) : undefined;
  }

  /** Time of the very first owner message. */
  firstOwnerMessageAt(): Date | undefined {
    const r = this.db.prepare(`SELECT MIN(m.created_at) AS t FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.role = 'user' AND c.partner IS NULL AND ${NOT_IMPORTED}`).get() as Row | undefined;
    return r?.t ? new Date(String(r.t)) : undefined;
  }

  /** Latest disclosure notice (in one conversation, or any), used for the periodic AI reminder. */
  lastDisclosureAt(conversationId?: string): Date | undefined {
    const r = (
      conversationId
        ? this.db.prepare("SELECT created_at FROM messages WHERE role = 'notice' AND content LIKE 'disclosure:%' AND conversation_id = ? ORDER BY id DESC LIMIT 1").get(conversationId)
        : this.db.prepare("SELECT created_at FROM messages WHERE role = 'notice' AND content LIKE 'disclosure:%' ORDER BY id DESC LIMIT 1").get()
    ) as Row | undefined;
    return r ? new Date(String(r.created_at)) : undefined;
  }

  /** Counts only (no message content) so the owner can meet any reporting duty without exposing chats. */
  recordSafetyEvent(kind: string, conversationId?: string, detail?: string): void {
    this.db.prepare('INSERT INTO safety_events (kind, conversation_id, created_at, detail) VALUES (?, ?, ?, ?)').run(kind, conversationId ?? null, this.#now().toISOString(), detail ?? null);
  }

  /**
   * B4 (owner, 2026-11-24: "yes once only not multiple times in a session"): one flagged message in
   * a conversation. Always records a `crisis_referral` event. Returns true when the app's crisis
   * notice is to be shown: the first flagged message of this conversation, or every one with `every`
   * (child accounts). Later ones are recorded with detail `notice_already_shown`. Fails safe: if the
   * mark can't be read or written, or the conversation row is missing, the notice is shown.
   */
  crisisFlag(conversationId: string, opts: { every?: boolean } = {}): boolean {
    let show = true;
    try {
      const at = this.#now().toISOString();
      const claimed = Number(this.db.prepare('UPDATE conversations SET crisis_notice_at = ? WHERE id = ? AND crisis_notice_at IS NULL').run(at, conversationId).changes) > 0;
      if (!claimed && !opts.every) show = !this.crisisNoticeShownAt(conversationId);
    } catch (err) {
      console.warn(`safety: crisis notice mark: ${(err as Error).message}`);
      show = true;
    }
    this.recordSafetyEvent('crisis_referral', conversationId, show ? undefined : 'notice_already_shown');
    return show;
  }

  /** B4: when the crisis notice was first shown in this conversation, or undefined. */
  crisisNoticeShownAt(conversationId: string): Date | undefined {
    const r = this.db.prepare('SELECT crisis_notice_at FROM conversations WHERE id = ?').get(conversationId) as Row | undefined;
    return r?.crisis_notice_at ? new Date(String(r.crisis_notice_at)) : undefined;
  }

  /** B4: the crisis events of one conversation, oldest first (counts and marks only, no text). */
  crisisEvents(conversationId: string): { at: string; detail: string | null }[] {
    const rows = this.db.prepare("SELECT created_at, detail FROM safety_events WHERE kind = 'crisis_referral' AND conversation_id = ? ORDER BY id").all(conversationId) as Row[];
    return rows.map((r) => ({ at: String(r.created_at), detail: r.detail == null ? null : String(r.detail) }));
  }

  /** Phase 69: when this kind of safety event last happened in a conversation (the camera pauses after a block). */
  lastSafetyEventAt(kind: string, conversationId: string): Date | undefined {
    const r = this.db.prepare('SELECT created_at FROM safety_events WHERE kind = ? AND conversation_id = ? ORDER BY id DESC LIMIT 1').get(kind, conversationId) as Row | undefined;
    return r ? new Date(String(r.created_at)) : undefined;
  }

  safetyEventCounts(): Record<string, number> {
    const rows = this.db.prepare('SELECT kind, COUNT(*) AS n FROM safety_events GROUP BY kind').all() as Row[];
    return Object.fromEntries(rows.map((r) => [String(r.kind), Number(r.n)]));
  }
}
