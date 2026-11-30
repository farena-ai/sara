// Phase 51: "Bring your history". The owner uploads a ChatGPT or Claude data export; a preview
// says what's in it; then the conversations come in as archived past conversations (original
// times and titles; the other assistant's replies marked as theirs), and, if wanted, she learns
// from them in the background a few conversations a minute through the normal memory pipeline
// (the exact-words rule against the owner's own lines). Everything can be removed again.
import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { AppContext } from '../chat.ts';
import { openZip } from '../library/zip.ts';
import { ReadError } from '../library/read.ts';
import { historyParts, memorySettings, summarizeConversation } from '../memory-worker.ts';
import { looksLikeChatGPT, parseChatGPT } from './chatgpt.ts';
import { looksLikeClaude, parseClaude } from './claude.ts';
import { type FindOpts, findSessions, type FoundKind, type FoundSessions, readFound } from './find-sessions.ts';
import { growthOf } from './grow.ts';
import { exportNotes, type ExportNote } from './notes.ts';
import { looksLikeClaudeCode, looksLikeCodex, parseClaudeCode, parseCodex, type SessionFile } from './sessions.ts';
import { type HistorySource, noSkips, type ParsedExport, type SkipCounts, SOURCE_CHANNEL, SOURCE_NAME } from './types.ts';
import { type ChatExport, importChatExport, isChatExport, readChatExport, scrubSecrets } from '../chat-export.ts';
import { en } from '../i18n.ts';

export { SOURCE_CHANNEL, SOURCE_NAME } from './types.ts';

/** Biggest export accepted (the zip as uploaded). */
export const MAX_HISTORY_BYTES = 500 * 1024 * 1024;
/** One conversations file inside the zip (a JSON string can't be much bigger than this). */
const MAX_JSON_BYTES = 450 * 1024 * 1024;
/** Real exports hold thousands of pictures and files besides the conversations. */
const ZIP_LIMITS = { maxEntries: 300_000, maxEntryBytes: MAX_JSON_BYTES, maxTotalBytes: 1.5 * 1024 * 1024 * 1024 };
/** Default pause between two conversations she learns from (three a minute). */
export const LEARN_GAP_MS = 20_000;
const PREVIEW_TTL_MS = 2 * 3600_000;
const CONVERSATIONS_FILE = /(^|\/)conversations(-\d+)?\.jsonl?$/i;

/** Reads an export (a zip, or a bare conversations.json) and tells which assistant it's from. */
export function readExport(bytes: Buffer, now: Date): ParsedExport {
  const head = bytes.subarray(0, 64).toString('utf8').trimStart();
  const lists: unknown[] = [];
  // V1.1: the other files of a zip (memories, custom instructions, projects) for the notes.
  let zipNames: string[] = [];
  let readOther: (name: string) => string | undefined = () => undefined;
  const parse = (text: string, jsonl: boolean) => {
    try {
      if (!jsonl) return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as unknown;
      return text.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as unknown);
    } catch {
      throw new ReadError(en("The conversations file in this export isn't valid JSON, so it can't be read."));
    }
  };
  if (head.startsWith('[') || head.startsWith('{')) {
    const text = bytes.toString('utf8');
    let v: unknown;
    try {
      v = parse(text, false);
    } catch (err) {
      // T117: one JSON object per line: a Claude Code or Codex session file.
      if (!head.startsWith('{')) throw err;
      return readSessions([{ name: 'session.jsonl', lines: parse(text, true) as unknown[] }], now);
    }
    if (isChatExport(v)) return readChats([v], now);
    // A session file of a single line parses as one object.
    if (v && !Array.isArray(v) && !('conversations' in (v as object)) && (looksLikeClaudeCode([v]) || looksLikeCodex([v]))) return readSessions([{ name: 'session.jsonl', lines: [v] }], now);
    lists.push(Array.isArray(v) ? v : (v as { conversations?: unknown }).conversations);
  } else {
    const zip = openZip(bytes, ZIP_LIMITS);
    zipNames = [...zip.entries.keys()];
    readOther = (n) => {
      const e = zip.get(n);
      return e && e.size <= 64 * 1024 * 1024 ? zip.read(n).toString('utf8') : undefined;
    };
    const names = [...zip.entries.keys()].filter((n) => CONVERSATIONS_FILE.test(n) && !/__MACOSX\//.test(n)).sort();
    if (!names.length) {
      // T117: a zip of coding session files (Claude Code, Codex), or of chats exported from here.
      const files = [...zip.entries.keys()].filter((n) => /\.jsonl?$/i.test(n) && !/__MACOSX\//.test(n) && (zip.get(n)?.size ?? 0) <= MAX_JSON_BYTES).sort();
      const sessions = files.filter((n) => /\.jsonl$/i.test(n)).map((n) => ({ name: n, lines: parse(zip.read(n).toString('utf8'), true) as unknown[] }));
      if (sessions.some((f) => looksLikeClaudeCode(f.lines) || looksLikeCodex(f.lines))) return readSessions(sessions, now);
      const chats = files.filter((n) => /\.json$/i.test(n)).map((n) => safeJson(zip.read(n).toString('utf8'))).filter(isChatExport);
      if (chats.length) return readChats(chats, now);
    }
    if (!names.length) throw new ReadError(en('No conversations.json in this file. Upload the .zip that ChatGPT or Claude emailed you (Export data).'));
    for (const n of names) {
      const e = zip.get(n)!;
      if (e.size > MAX_JSON_BYTES) throw new ReadError(en('The conversations file in this export is too big to read in one go (over 450 MB).'));
      const v = parse(zip.read(n).toString('utf8'), /\.jsonl$/i.test(n));
      lists.push(Array.isArray(v) ? v : (v as { conversations?: unknown })?.conversations);
    }
  }
  const withNotes = (p: ParsedExport): ParsedExport => {
    const { notes, clipped } = exportNotes(p.source, zipNames, readOther, p.bio);
    return { ...p, notes, skipped: { ...p.skipped, ...(clipped ? { clipped } : {}) } };
  };
  if (lists.some(looksLikeChatGPT)) return withNotes(parseChatGPT(lists, now));
  if (lists.some(looksLikeClaude)) return withNotes(parseClaude(lists, now));
  if (lists.every((l) => Array.isArray(l) && !l.length)) throw new ReadError(en('This export has no conversations in it.'));
  throw new ReadError(en("This doesn't look like a ChatGPT or Claude export. Upload the .zip from Settings → Data controls → Export (ChatGPT) or Settings → Privacy → Export data (Claude)."));
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return undefined;
  }
}

/** T117: Claude Code or Codex session files (each file is one source; the kind most files are wins). */
function readSessions(files: SessionFile[], now: Date): ParsedExport {
  const cc = files.filter((f) => looksLikeClaudeCode(f.lines));
  const cx = files.filter((f) => !looksLikeClaudeCode(f.lines) && looksLikeCodex(f.lines));
  if (!cc.length && !cx.length) throw new ReadError(en("This doesn't look like a Claude Code or Codex session file (one JSON line per step)."));
  return cc.length >= cx.length ? parseClaudeCode(cc, now) : parseCodex(cx, now);
}

/** T117: chats exported from here (Export this chat → JSON), brought back whole. */
function readChats(list: unknown[], now: Date): ParsedExport {
  let chats: ChatExport[];
  try {
    chats = list.map((v) => readChatExport(v, now));
  } catch (err) {
    throw new ReadError((err as Error).message);
  }
  const conversations = chats.map((c) => ({
    sourceId: c.chat.id,
    title: c.chat.title,
    createdAt: c.chat.createdAt,
    updatedAt: c.chat.updatedAt,
    messages: c.messages.filter((m) => m.role !== 'tool').map((m) => ({ role: m.role as 'user' | 'assistant', text: m.text, createdAt: m.at })),
  }));
  const skipped = noSkips();
  skipped.emptyConversations = conversations.filter((c) => !c.messages.length).length;
  return { source: 'sarachat', conversations: conversations.filter((c) => c.messages.length), skipped, chats };
}

export interface HistoryPreview {
  id: string;
  source: HistorySource;
  /** "ChatGPT" / "Claude". */
  name: string;
  conversations: number;
  messages: number;
  yourMessages: number;
  /** Already brought in before (skipped on import). */
  already: number;
  /** T163: coding sessions brought in before that have new messages since (they are added on import). */
  grown: number;
  from: string | null;
  to: string | null;
  sampleTitles: string[];
  skipped: SkipCounts;
  /** V1.1: notes this export brings (saved memories, custom instructions, project knowledge). */
  notes: { memories: number; instructions: number; projects: number; already: number; samples: string[] };
  /** T145: sessions found on this computer: older files left out to keep one read under 500 MB. */
  filesLeft?: number;
}

/** T145: "Look for coding sessions on this computer" (off until the owner turns it on). */
export interface FoundStatus {
  on: boolean;
  found: FoundSessions[];
}

export interface HistoryStatus {
  state: 'idle' | 'importing' | 'learning' | 'paused' | 'done' | 'error';
  source?: HistorySource;
  name?: string;
  imported: number;
  skippedExisting: number;
  /** T163: sessions already here that got their new messages. */
  updated?: number;
  total: number;
  /** Learning: conversations done / to do, notes written. */
  learned: number;
  learnTotal: number;
  notes: number;
  failed: number;
  message?: string;
  /** What's on this server now. */
  onServer: { conversations: number; notes: number; bySource: Record<string, number> };
}

interface Queue {
  ids: string[];
  total: number;
  learned: number;
  notes: number;
  failed: number;
  paused: boolean;
  source?: HistorySource;
  /** C9: the first conversation in `ids` is long and already read through this message id. */
  part?: { id: string; through: number };
  /** T163: a session that went on: learning starts after this message id (the part learned before). */
  from?: Record<string, number>;
}

const QUEUE_KEY = 'history-import:queue';

/** Streams an upload into a file, stopping past `max` bytes. Returns the size. */
export async function saveUpload(body: AsyncIterable<Buffer> & NodeJS.ReadableStream, path: string, max: number): Promise<number> {
  let size = 0;
  const count = new Transform({
    transform(chunk: Buffer, _enc, done) {
      size += chunk.length;
      if (size > max) return done(Object.assign(new Error('too big'), { code: 'TOO_BIG' }));
      done(null, chunk);
    },
  });
  try {
    await pipeline(body, count, createWriteStream(path, { mode: 0o600 }));
  } catch (err) {
    rmSync(path, { force: true });
    throw err;
  }
  return size;
}

export class HistoryImporter {
  readonly #app: () => AppContext;
  readonly #gapMs: number;
  /** The latest preview only, with its parsed export (run uses it; the file is read once). */
  readonly #previews = new Map<string, { at: number; preview: HistoryPreview; parsed: ParsedExport }>();
  /** One upload at a time: a 500 MB export parsed twice in parallel would take gigabytes. */
  #uploading = false;
  #status: Omit<HistoryStatus, 'onServer'> = { state: 'idle', imported: 0, skippedExisting: 0, total: 0, learned: 0, learnTotal: 0, notes: 0, failed: 0 };
  #learning: Promise<void> | undefined;
  #abort: AbortController | undefined;
  #timer: NodeJS.Timeout | undefined;
  #wake: (() => void) | undefined;
  #stopped = false;
  /** V1.1: what the latest run brought and skipped (the first-evening checklist reads it). */
  #last: LastRun | undefined;

  /** T145: where to look for coding sessions (tests point it at fixture folders). */
  readonly #find: FindOpts;

  constructor(app: () => AppContext, opts: { learnGapMs?: number; find?: FindOpts } = {}) {
    this.#app = app;
    this.#gapMs = opts.learnGapMs ?? LEARN_GAP_MS;
    this.#find = opts.find ?? {};
  }

  /** T145: whether the owner turned on looking for coding sessions on this computer. */
  findOn(): boolean {
    return this.#app().settings.get().historyFind?.sessions === true;
  }

  /** T145: turns looking for sessions on or off (nothing is read while it is off). */
  setFindOn(on: boolean): FoundStatus {
    this.#app().settings.update({ historyFind: { ...this.#app().settings.get().historyFind, sessions: on } });
    return this.found();
  }

  /** T145: the coding sessions on this computer, by tool (none looked for while the switch is off). */
  found(): FoundStatus {
    const on = this.findOn();
    return { on, found: on ? findSessions(this.#find) : [] };
  }

  /** T145: reads one tool's sessions from its standard folders into a preview, like an uploaded file. */
  previewFound(kind: FoundKind): HistoryPreview {
    if (!this.findOn()) throw new Error('Turn on "Look for Claude Code, Codex and Cursor sessions on this computer" first.');
    if (this.#uploading) throw new Error('Another history file is being read. Wait for it to finish, then try again.');
    this.#uploading = true;
    try {
      const { parsed, filesLeft } = readFound(kind, this.#app().now(), this.#find);
      const pv = this.#previewOf(parsed);
      if (filesLeft) pv.filesLeft = filesLeft;
      return pv;
    } finally {
      this.#uploading = false;
    }
  }

  get dir(): string {
    return join(this.#app().dataDir, 'cache', 'history-import');
  }

  /**
   * A fresh temp file for an upload. Only one upload runs at a time (call uploadDone() when it is
   * read); leftover *.upload files older than the preview time are cleared, never one still being
   * written.
   */
  uploadPath(): string {
    if (this.#uploading) throw new Error('Another history file is being read. Wait for it to finish, then try again.');
    mkdirSync(this.dir, { recursive: true });
    const cutoff = Date.now() - PREVIEW_TTL_MS;
    for (const f of readdirSync(this.dir)) {
      if (!f.endsWith('.upload')) continue;
      const p = join(this.dir, f);
      try {
        if (statSync(p).mtimeMs < cutoff) rmSync(p, { force: true });
      } catch {
        /* gone already */
      }
    }
    for (const [id, pv] of this.#previews) if (pv.at < cutoff) this.#previews.delete(id);
    this.#uploading = true;
    return join(this.dir, `${randomUUID()}.upload`);
  }

  /** The upload from uploadPath() is finished (read, refused or failed): the next one may start. */
  uploadDone(path?: string): void {
    this.#uploading = false;
    if (path) rmSync(path, { force: true });
  }

  get uploading(): boolean {
    return this.#uploading;
  }

  /** Reads an uploaded export and keeps it for `run` (the preview the owner sees first). */
  preview(path: string): HistoryPreview {
    let parsed: ParsedExport;
    try {
      parsed = readExport(readFileSync(path), this.#app().now());
    } finally {
      // Read once: the parsed result is kept for run, so the file isn't needed any more.
      rmSync(path, { force: true });
    }
    return this.#previewOf(parsed);
  }

  #previewOf(parsed: ParsedExport): HistoryPreview {
    const app = this.#app();
    const channel = SOURCE_CHANNEL[parsed.source];
    const convs = parsed.conversations;
    const times = convs.flatMap((c) => [c.createdAt, c.messages.at(-1)!.createdAt]).sort();
    let grown = 0;
    const already = convs.filter((c) => {
      if (parsed.source === 'sarachat') return Boolean(app.store.getConversation(c.sourceId));
      const had = app.store.firstChannelConversation(channel, c.sourceId);
      if (had && growthOf(app, had.id, c)) grown++;
      return Boolean(had);
    }).length - grown;
    const id = randomUUID();
    const preview: HistoryPreview = {
      id,
      source: parsed.source,
      name: SOURCE_NAME[parsed.source],
      conversations: convs.length,
      messages: convs.reduce((n, c) => n + c.messages.length, 0),
      yourMessages: convs.reduce((n, c) => n + c.messages.filter((m) => m.role === 'user').length, 0),
      already,
      grown,
      from: times[0] ?? null,
      to: times.at(-1) ?? null,
      sampleTitles: [...convs].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)).slice(0, 6).map((c) => c.title),
      skipped: parsed.skipped,
      notes: (() => {
        const list = parsed.notes ?? [];
        const have = existingNotes(app, channel);
        return { memories: list.filter((n) => n.kind === 'memory').length, instructions: list.filter((n) => n.kind === 'instructions').length, projects: list.filter((n) => n.kind === 'project').length, already: list.filter((n) => have.has(app.redactor.redact(noteText(n, SOURCE_NAME[parsed.source])))).length, samples: list.slice(0, 4).map((n) => n.text.slice(0, 120)) };
      })(),
    };
    // Only the newest preview is kept (each holds a whole parsed export in memory).
    this.#previews.clear();
    this.#previews.set(id, { at: Date.now(), preview, parsed });
    return preview;
  }

  status(): HistoryStatus {
    const app = this.#app();
    const ids = app.store.importedConversationIds();
    const bySource: Record<string, number> = {};
    for (const s of Object.keys(SOURCE_CHANNEL) as HistorySource[]) {
      const n = app.store.importedConversationIds(SOURCE_CHANNEL[s]).length;
      if (n) bySource[SOURCE_NAME[s]] = n;
    }
    const notes = ids.length ? Number((app.store.db.prepare(`SELECT COUNT(*) AS n FROM memories WHERE conversation_id IN (SELECT id FROM conversations WHERE channel LIKE 'import-%')`).get() as { n: number }).n) : 0;
    const q = this.#queue();
    const st = { ...this.#status };
    if (q && st.state !== 'importing') {
      st.learned = q.learned;
      st.learnTotal = q.total;
      st.notes = q.notes;
      st.failed = q.failed;
      if (q.ids.length) {
        st.state = q.paused ? 'paused' : 'learning';
        // A later import without learning mustn't leave its "brought in" note over the running job.
        if (!q.paused) st.message = `Learning from your history in the background, a few conversations a minute (${q.learned} of ${q.total} so far).`;
      }
    }
    return { ...st, onServer: { conversations: ids.length, notes, bySource } };
  }

  #publish(): void {
    this.#app().events?.publish({ type: 'history-import', status: this.status() });
  }

  #queue(): Queue | undefined {
    const raw = this.#app().memory?.kvGet(QUEUE_KEY);
    if (!raw) return undefined;
    try {
      return JSON.parse(raw) as Queue;
    } catch {
      return undefined;
    }
  }

  #saveQueue(q: Queue | undefined): void {
    this.#app().memory?.kvSet(QUEUE_KEY, q ? JSON.stringify(q) : '');
  }

  /** Brings the previewed conversations in. Returns when they're stored; learning goes on in the background. */
  async run(id: string, options: { learn?: boolean; oldestFirst?: boolean; notes?: boolean } = {}): Promise<HistoryStatus> {
    const pv = this.#previews.get(id);
    if (!pv) throw new Error('That preview has expired. Upload the export again.');
    if (this.#status.state === 'importing') throw new Error('An import is already running.');
    const app = this.#app();
    this.#previews.delete(id);
    const learn = options.learn !== false && Boolean(app.memory);
    const oldestFirst = options.oldestFirst !== false;
    const parsed = pv.parsed;
    const name = SOURCE_NAME[parsed.source];
    const channel = SOURCE_CHANNEL[parsed.source];
    const convs = [...parsed.conversations].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
    this.#status = { state: 'importing', source: parsed.source, name, imported: 0, skippedExisting: 0, total: convs.length, learned: 0, learnTotal: 0, notes: 0, failed: 0 };
    this.#publish();
    const added: string[] = [];
    // T163: sessions that went on: the conversation and the message id learning starts after.
    const grew: { id: string; after: number }[] = [];
    try {
      for (let i = 0; i < convs.length; i++) {
        const c = convs[i];
        if (parsed.source === 'sarachat') {
          // T117: a chat exported from here comes back whole (steps too), as a chat of its own.
          const chat = parsed.chats?.find((x) => x.chat.id === c.sourceId);
          if (!chat || importChatExport(app, chat).already) this.#status.skippedExisting++;
          else this.#status.imported++;
        } else if (app.store.firstChannelConversation(channel, c.sourceId)) {
          const had = app.store.firstChannelConversation(channel, c.sourceId)!;
          const g = growthOf(app, had.id, c);
          if (!g) this.#status.skippedExisting++;
          else {
            const before = Number((app.store.db.prepare('SELECT MAX(id) AS n FROM messages WHERE conversation_id = ?').get(had.id) as { n: number | null }).n ?? 0);
            if (g.grown) app.store.updateMessageContent(g.grown.id, g.grown.content);
            const r = g.add.length ? app.store.appendImported(had.id, parsed.source, g.add, c.updatedAt) : undefined;
            // The everyday memory worker leaves these alone too; this job learns from the new part.
            if (r) app.memory?.setState(had.id, { summarizedThrough: r.lastId, lastError: null });
            grew.push({ id: had.id, after: g.grown ? g.grown.id - 1 : before });
            this.#status.updated = (this.#status.updated ?? 0) + 1;
          }
        } else {
          const r = app.store.insertImported({
            title: c.coding ? scrubSecrets(app.redactor, c.title) : c.title,
            channel,
            channelKey: c.sourceId,
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
            // T117: a coding session is a coding chat in its project (not archived, so it shows there).
            archived: !c.coding,
            from: parsed.source,
            ...(c.coding ? { mode: 'coding' as const, projectId: projectFor(app, c.coding.project) } : {}),
            // T117: coding sessions often hold keys and tokens (env dumps, configs): scrubbed on the way in.
            messages: c.messages.map((m) => ({ role: m.role, content: c.coding ? scrubSecrets(app.redactor, m.text) : m.text, createdAt: m.createdAt, ...(m.attachments ? { attachments: m.attachments } : {}) })),
          });
          // The everyday memory worker leaves these alone: learning is this job's (rate-limited) work.
          app.memory?.setState(r.id, { summarizedThrough: r.lastId, lastError: null });
          added.push(r.id);
          this.#status.imported++;
        }
        if (i % 25 === 24) {
          this.#publish();
          await new Promise((res) => setImmediate(res));
        }
      }
    } catch (err) {
      this.#status = { ...this.#status, state: 'error', message: `Stopped after ${this.#status.imported} conversations: ${(err as Error).message}` };
      this.#publish();
      throw err;
    }
    // V1.1: the export's notes (on by default), on one archived conversation of the same channel, so
    // "Remove imported history" takes them too.
    const brought = options.notes !== false ? saveNotes(app, parsed, channel, name) : 0;
    this.#last = { source: parsed.source, name, conversations: this.#status.imported, already: this.#status.skippedExisting, notes: brought, skipped: { ...parsed.skipped }, at: app.now().toISOString() };
    const memOn = app.memory && memorySettings(app).enabled;
    if (learn && (added.length || grew.length) && memOn) {
      const old = this.#queue();
      // A session still waiting in the queue is learned whole anyway; one learned before only from its new part.
      const later = grew.filter((g) => !old?.ids.includes(g.id));
      const fresh = [...(oldestFirst ? added : [...added].reverse()), ...later.map((g) => g.id)];
      const q: Queue = old?.ids.length ? { ...old, ids: [...old.ids, ...fresh], total: old.total + fresh.length } : { ids: fresh, total: fresh.length, learned: 0, notes: 0, failed: 0, paused: false, source: parsed.source };
      if (later.length) q.from = { ...q.from, ...Object.fromEntries(later.map((g) => [g.id, g.after])) };
      this.#saveQueue(q);
      this.#status = { ...this.#status, state: 'learning', message: `Brought in ${this.#status.imported} conversations${this.#status.updated ? ` (${this.#status.updated} already here got their new messages)` : ''}. Learning from them in the background, a few a minute.` };
      this.start();
    } else {
      this.#status = {
        ...this.#status,
        state: 'done',
        message: `Brought in ${this.#status.imported} conversations${this.#status.skippedExisting ? ` (${this.#status.skippedExisting} were already here)` : ''}.${this.#status.updated ? ` ${this.#status.updated} already here got their new messages.` : ''}${learn && added.length && !memOn ? ' Memory is off, so she did not learn from them.' : ''}`,
      };
    }
    this.#publish();
    return this.status();
  }

  /** V1.1: the latest run's counts (this server session only). */
  lastRun(): LastRun | undefined {
    return this.#last;
  }

  /** Starts (or resumes after a restart) the background learning. */
  start(): void {
    this.#stopped = false;
    if (this.#learning) return void this.#wake?.();
    const q = this.#queue();
    if (!q?.ids.length || q.paused) return;
    this.#learning = this.#learnLoop().finally(() => (this.#learning = undefined));
  }

  /** Waits until the learning stops (tests). */
  idle(): Promise<void> {
    return this.#learning ?? Promise.resolve();
  }

  async #learnLoop(): Promise<void> {
    const app = this.#app();
    let failsInRow = 0;
    while (!this.#stopped) {
      const q = this.#queue();
      if (!q?.ids.length || q.paused || !app.memory) break;
      const id = q.ids[0];
      if (!app.store.getConversation(id)) {
        q.ids.shift();
        this.#saveQueue(q);
        continue;
      }
      if (app.isBusy?.(id)) {
        await this.#sleep(this.#gapMs || 1000);
        continue;
      }
      this.#abort = new AbortController();
      // C9: a long conversation is read one part per round (historyParts), with the usual pause
      // between rounds. The queue remembers how far the first conversation got, so a pause or a
      // restart goes on from there.
      const after = q.part?.id === id ? q.part.through : (q.from?.[id] ?? 0);
      let parts: ReturnType<typeof historyParts> = [];
      let r: Awaited<ReturnType<typeof summarizeConversation>> | undefined;
      try {
        parts = historyParts(app, id, after);
        r = await summarizeConversation(app, app.memory!, id, { ...(parts[0] ?? { fromId: after }), signal: this.#abort.signal });
      } catch (err) {
        console.warn(`history import: learning from ${id} failed: ${(err as Error).message}`);
      }
      this.#abort = undefined;
      if (this.#stopped) break;
      const now = this.#queue();
      if (!now || now.ids[0] !== id) continue; // cancelled, paused-and-cleared or removed meanwhile
      const ok = Boolean(r && !r.error);
      if (r && ok) now.notes += (r.summaryId ? 1 : 0) + r.factIds.length + (r.dateIds?.length ?? 0);
      if (ok && parts.length > 1) {
        // More of this conversation is left: it stays first in the queue.
        failsInRow = 0;
        now.part = { id, through: parts[0].throughId };
        this.#saveQueue(now);
        this.#publish();
        if (now.paused) break;
        await this.#sleep(this.#gapMs);
        continue;
      }
      const part = now.part;
      delete now.part;
      now.ids.shift();
      if (!ok) {
        now.failed++;
        failsInRow++;
      } else {
        failsInRow = 0;
        now.learned++;
      }
      // The model keeps failing (not set up, unreachable): pause and say why, instead of burning through.
      if (failsInRow >= 3) {
        now.paused = true;
        now.ids.unshift(id);
        now.failed--;
        if (part) now.part = part;
        this.#status = { ...this.#status, message: `Paused: the background model didn't answer (${r?.error ?? 'error'}). Check Settings → Models & usage, then press Resume.` };
      }
      if (now.from && !now.ids.includes(id)) delete now.from[id];
      this.#saveQueue(now);
      if (!now.ids.length) {
        this.#status = { ...this.#status, state: 'done', message: `Learned from ${now.learned} imported conversations (${now.notes} notes).${now.failed ? ` ${now.failed} couldn't be read by the model.` : ''}` };
      }
      this.#publish();
      if (now.paused || !now.ids.length) break;
      await this.#sleep(this.#gapMs);
    }
  }

  #sleep(ms: number): Promise<void> {
    return new Promise((res) => {
      this.#wake = () => {
        clearTimeout(this.#timer);
        this.#wake = undefined;
        res();
      };
      this.#timer = setTimeout(() => this.#wake?.(), ms);
      this.#timer.unref?.();
    });
  }

  pause(): HistoryStatus {
    const q = this.#queue();
    if (q?.ids.length) {
      q.paused = true;
      this.#saveQueue(q);
      this.#status = { ...this.#status, message: 'Paused. Resume whenever you like.' };
    }
    this.#wake?.();
    this.#publish();
    return this.status();
  }

  resume(): HistoryStatus {
    const q = this.#queue();
    if (q?.ids.length) {
      q.paused = false;
      this.#saveQueue(q);
      this.#status = { ...this.#status, state: 'learning', message: 'Learning from your history again.' };
      this.start();
    }
    this.#publish();
    return this.status();
  }

  /** Stops learning; what's imported and learned so far stays. */
  cancel(): HistoryStatus {
    const q = this.#queue();
    this.#abort?.abort();
    this.#saveQueue(undefined);
    this.#wake?.();
    this.#status = { ...this.#status, state: 'done', message: q ? `Stopped learning. ${q.learned} of ${q.total} conversations were learned from; the rest stay as past conversations she can look through.` : this.#status.message };
    this.#publish();
    return this.status();
  }

  /** Learns from imported conversations she hasn't learned from yet (e.g. imported with learning off). */
  learnRest(): HistoryStatus {
    const app = this.#app();
    if (!app.memory) throw new Error('Memory is not available.');
    const learned = new Set((app.store.db.prepare(`SELECT DISTINCT conversation_id AS id FROM memories WHERE kind = 'summary' AND conversation_id IN (SELECT id FROM conversations WHERE channel LIKE 'import-%')`).all() as { id: string }[]).map((r) => r.id));
    const q = this.#queue();
    const queued = new Set(q?.ids ?? []);
    const ids = app.store.importedConversationIds().filter((id) => !learned.has(id) && !queued.has(id));
    if (ids.length) {
      this.#saveQueue(q?.ids.length ? { ...q, ids: [...q.ids, ...ids], total: q.total + ids.length, paused: false } : { ids, total: ids.length, learned: 0, notes: 0, failed: 0, paused: false });
      this.#status = { ...this.#status, state: 'learning', message: `Learning from ${ids.length} imported conversations, a few a minute.` };
      this.start();
    }
    this.#publish();
    return this.status();
  }

  /** Phase 104 (move-in): learn from these imported conversations in the background (the same queue, pause and resume). */
  queueLearning(ids: string[], source: HistorySource): HistoryStatus {
    const app = this.#app();
    if (!ids.length || !app.memory || !memorySettings(app).enabled) return this.status();
    const q = this.#queue();
    const queued = new Set(q?.ids ?? []);
    const add = ids.filter((id) => !queued.has(id));
    this.#saveQueue(q?.ids.length ? { ...q, ids: [...q.ids, ...add], total: q.total + add.length } : { ids: add, total: add.length, learned: 0, notes: 0, failed: 0, paused: false, source });
    this.#status = { ...this.#status, state: 'learning', source, name: SOURCE_NAME[source], message: `Learning from ${add.length} moved-in conversations in the background, a few a minute.` };
    this.start();
    this.#publish();
    return this.status();
  }

  /** Phase 104 (move-in Undo): these conversations leave the learning queue (one in progress is stopped). */
  forget(ids: string[]): void {
    const q = this.#queue();
    if (!q) return;
    const gone = new Set(ids);
    if (gone.has(q.ids[0] ?? '')) this.#abort?.abort();
    const rest = q.ids.filter((x) => !gone.has(x));
    this.#saveQueue(rest.length ? { ...q, ids: rest, total: Math.max(rest.length, q.total - (q.ids.length - rest.length)) } : undefined);
    this.#wake?.();
  }

  /** "Remove imported history": the imported conversations and every note learned from them. */
  remove(source?: HistorySource): { conversations: number; notes: number } {
    const app = this.#app();
    this.#abort?.abort();
    const ids = app.store.importedConversationIds(source ? SOURCE_CHANNEL[source] : undefined);
    const q = this.#queue();
    if (q) {
      const gone = new Set(ids);
      const rest = q.ids.filter((x) => !gone.has(x));
      this.#saveQueue(rest.length ? { ...q, ids: rest } : undefined);
    }
    let notes = 0;
    const db = app.store.db;
    db.exec('BEGIN');
    try {
      for (const id of ids) {
        if (app.memory) {
          const mine = (db.prepare('SELECT id FROM memories WHERE conversation_id = ?').all(id) as { id: number }[]).map((r) => r.id);
          // Notes these had replaced are current again.
          for (const m of mine) db.prepare('UPDATE memories SET superseded_by = NULL WHERE superseded_by = ?').run(m);
          notes += app.memory.deleteForConversation(id);
        }
        app.store.deleteConversation(id);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    this.#wake?.();
    this.#status = { state: 'idle', imported: 0, skippedExisting: 0, total: 0, learned: 0, learnTotal: 0, notes: 0, failed: 0, message: `Removed ${ids.length} imported conversations and ${notes} notes learned from them.` };
    for (const id of ids) app.events?.publish({ type: 'memory', conversationId: id });
    this.#publish();
    return { conversations: ids.length, notes };
  }

  stop(): void {
    this.#stopped = true;
    this.#abort?.abort();
    this.#wake?.();
    this.#previews.clear();
  }

  /** For tests: whether an upload file is still kept. */
  /** V1.1: is this preview still here (Move in runs it with a bundle)? */
  hasPreview(id: string): boolean {
    return this.#previews.has(id);
  }

  hasFile(path: string): boolean {
    return existsSync(path);
  }
}

/** T117: the project a coding session is filed in (found or made by its folder's name). */
function projectFor(app: AppContext, name: string | null): number | null {
  if (!name || !app.planner) return null;
  try {
    return app.planner.projectId(name);
  } catch {
    return null;
  }
}

/** V1.1: what a run brought, for the first-evening checklist (src/movein/evening.ts). */
export interface LastRun {
  source: HistorySource;
  name: string;
  conversations: number;
  already: number;
  notes: number;
  skipped: SkipCounts;
  at: string;
}

/** The note's words as stored (the export's name in front, so recall knows where it came from). */
function noteText(n: ExportNote, name: string): string {
  if (n.kind === 'instructions') return n.about === 'answers' ? `How I want answers (my ${name} custom instructions): ${n.text}` : `About me (from my ${name} custom instructions): ${n.text}`;
  if (n.kind === 'project') return `From ${name}: ${n.text}`;
  return n.text;
}

const NOTES_KEY = 'notes';

function existingNotes(app: AppContext, channel: string): Set<string> {
  const anchor = app.store.firstChannelConversation(channel, NOTES_KEY);
  if (!anchor || !app.memory) return new Set();
  return new Set((app.store.db.prepare('SELECT content FROM memories WHERE conversation_id = ?').all(anchor.id) as { content: string }[]).map((r) => r.content));
}

/** Saves an export's notes (skipping ones already here); returns how many were added. */
function saveNotes(app: AppContext, parsed: ParsedExport, channel: string, name: string): number {
  const list = parsed.notes ?? [];
  if (!list.length || !app.memory) return 0;
  const day = app.now().toISOString().slice(0, 10);
  let anchor = app.store.firstChannelConversation(channel, NOTES_KEY);
  if (!anchor) {
    const r = app.store.insertImported({ title: `Notes from ${name}`, channel, channelKey: NOTES_KEY, createdAt: app.now().toISOString(), updatedAt: app.now().toISOString(), archived: true, from: parsed.source, messages: [{ role: 'assistant', content: `Saved memories, custom instructions and project knowledge brought from ${name} on ${day}.`, createdAt: app.now().toISOString() }] });
    app.memory.setState(r.id, { summarizedThrough: r.lastId, lastError: null });
    anchor = app.store.firstChannelConversation(channel, NOTES_KEY);
  }
  if (!anchor) return 0;
  const have = existingNotes(app, channel);
  let n = 0;
  for (const note of list) {
    const content = app.redactor.redact(noteText(note, name));
    if (have.has(content)) continue;
    have.add(content);
    app.memory.add({ kind: note.kind === 'instructions' && note.about === 'answers' ? 'self' : 'fact', content, conversationId: anchor.id, sourceMessageId: null, happenedOn: day, evidence: note.from });
    n++;
  }
  if (n) app.events?.publish({ type: 'memory', conversationId: anchor.id });
  return n;
}
