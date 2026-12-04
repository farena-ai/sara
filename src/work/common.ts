// T212 F (Noetrel 4.0.0, W1–W6): what the work desk's parts share. One seam for tests (`setWorkDeps`:
// the model, page reads, mail reads, social posting, pictures), one small key/value table, the desk's
// own chat (where its approval cards wait) and the error type the routes turn into HTTP answers.
// Every part is the owner's own: a household member, an off-the-record twin and the demo get none.
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from '../chat.ts';
import { cheapCall } from '../cheap.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import { en, trOwner } from '../i18n.ts';
import { backgroundConversation } from '../store.ts';
import type { Tool } from '../tools/types.ts';

export class WorkError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * No mailbox can send (owner rule: no false failures). Nothing that sends is offered or asked for:
 * the routes answer `{noMailbox: true}` and the page shows a plain line with a link to connect one,
 * the ask-first tools return this line instead of a card, and the draft stays as it is.
 */
export const NO_MAILBOX = 'No mailbox is connected, so this was not sent and no card was made. Connect a mailbox to send this: Settings → Email and calendar. The draft stays on the Work desk.';
export class NoMailbox extends Error {
  constructor() {
    super(NO_MAILBOX);
  }
}
/**
 * Her mail tool for sending (or saving a draft), the same path she uses in chat: mail_send /
 * mail_draft when any mailbox besides Google is connected (it hands Gmail accounts to the Gmail
 * tools itself), else gmail_send / gmail_draft when only Gmail is. Undefined: no mailbox can.
 */
export function mailToolFor(app: Pick<AppContext, 'tools'>, send = true): Tool | undefined {
  for (const name of send ? ['mail_send', 'gmail_send'] : ['mail_draft', 'gmail_draft']) {
    const tool = app.tools.get(name);
    if (!tool) continue;
    try {
      if (tool.isAvailable?.() !== false) return tool;
    } catch {
      /* not this one */
    }
  }
  return undefined;
}
/** Whether a mailbox can send right now (Gmail, Outlook or IMAP). */
export function mailReady(app: Pick<AppContext, 'tools'>): boolean {
  return Boolean(mailToolFor(app));
}
/** Sends (or saves a draft) through mailToolFor. The Gmail tools take no `account` (one Gmail). */
export async function runMail(app: AppContext, send: boolean, args: Record<string, unknown>, conversationId?: string): Promise<string> {
  const tool = mailToolFor(app, send);
  if (!tool) throw new NoMailbox();
  const { account, ...rest } = args;
  void account;
  const a = tool.spec.name.startsWith('gmail_') ? rest : args;
  return String(await tool.run(a, { workspaceDir: app.dataDir, signal: AbortSignal.timeout(60_000), sandbox: app.sandbox, conversationId: conversationId ?? deskChat(app) } as never));
}

/** A sent social post's result (the address of the post when the service gives one). */
export interface PostResult {
  url?: string;
  id?: string;
}

export interface WorkDeps {
  /** A small model call (system, user) → text, or undefined when no model answered. Default: the quick route. */
  model?: (system: string, user: string, o: { maxTokens: number; source: string }) => Promise<string | undefined>;
  /** Reads a public page or file (live sheets, comparison rows). Default: the guarded fetch of web_fetch. */
  fetchText?: (url: URL, signal: AbortSignal) => Promise<{ text: string; type: string }>;
  /** Reads recent mail threads (default: src/biz/followups.ts gatherThreads). */
  readThreads?: (days: number) => Promise<{ threads: import('../biz/followups.ts').ThreadTip[]; me: string[]; problems: string[] }>;
  /** Reads one email's text (default: the mail_read tool). */
  readMessage?: (account: string, id: string) => Promise<string>;
  /** Posts to a social service (default: the real clients in src/work/social-post.ts). Tests always pass a fake. */
  post?: (channel: import('./social.ts').SocialChannel, text: string, image: Buffer | undefined, signal: AbortSignal) => Promise<PostResult>;
  /** Tests: makes a picture from words and skips the engine check. */
  makeImage?: (prompt: string, signal: AbortSignal) => Promise<Buffer>;
  /** The real picture maker (src/main.ts): the owner's picture engine, ComfyUI only on the GPU host. */
  enginePicture?: (prompt: string, signal: AbortSignal) => Promise<Buffer>;
}

const DEPS = new WeakMap<object, WorkDeps>();
export function setWorkDeps(app: object, d: WorkDeps): void {
  DEPS.set(app, { ...(DEPS.get(app) ?? {}), ...d });
}
export function workDeps(app: object): WorkDeps {
  return DEPS.get(app) ?? {};
}

/** The owner's own app only. */
export function ownerDesk(app: Pick<AppContext, 'member' | 'demo' | 'offRecord'>): boolean {
  return !app.member && !app.demo && !app.offRecord;
}

const KV = defineSchema('work-desk-kv', 1, (db) => {
  db.exec('CREATE TABLE IF NOT EXISTS work_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
});
export function kvGet(db: DatabaseSync, key: string): string | undefined {
  ensureSchema(db, KV);
  return (db.prepare('SELECT value FROM work_kv WHERE key = ?').get(key) as { value: string } | undefined)?.value;
}
export function kvSet(db: DatabaseSync, key: string, value: string): void {
  ensureSchema(db, KV);
  db.prepare('INSERT INTO work_kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

/** The desk's own chat: approval cards for mail, posts and support replies wait there. */
export function deskChat(app: AppContext): string {
  const id = kvGet(app.store.db, 'chat');
  if (id && app.store.getConversation(id)) return id;
  const c = app.store.createConversation({ title: trOwner(en('Work desk'), app.settings.get()) });
  kvSet(app.store.db, 'chat', c.id);
  return c.id;
}

/** A line in the desk's chat (and the owner's phone when `push`). */
export function deskNote(app: AppContext, text: string, push?: { title: string; tag: string }): void {
  try {
    const conv = deskChat(app);
    const msg = app.store.addMessage(conv, 'notice', text.slice(0, 1500));
    app.events?.publish({ type: 'message', conversationId: conv, message: msg, reason: 'job' });
    if (push) void app.push?.notifyOwner(push.title, text.slice(0, 200), conv, push.tag).catch(() => undefined);
  } catch {
    /* a closed store at shutdown */
  }
}

/** One small model call. Undefined when none answered (no model, the daily cap, an error). */
export async function askModel(app: AppContext, source: string, system: string, user: string, maxTokens = 600): Promise<string | undefined> {
  const d = workDeps(app).model;
  if (d) return d(system, user, { maxTokens, source });
  const r = await cheapCall(app, { source: `desk:${source}`, purpose: `desk-${source}`, conv: backgroundConversation(app.store, 'Work desk'), model: 'quick', messages: [{ role: 'system', content: system }, { role: 'user', content: user }], maxTokens, temperature: 0.3, cap: { runs: 200 }, estTokens: 4000, timeoutMs: 90_000 });
  return r.ok ? r.text : undefined;
}

/** The first JSON object or array in a model's answer. */
export function jsonIn<T>(text: string | undefined): T | undefined {
  if (!text) return undefined;
  const s = text.replace(/```(?:json)?/g, '');
  const at = s.search(/[[{]/);
  if (at < 0) return undefined;
  for (let end = s.length; end > at; end--) {
    const ch = s[end - 1];
    if (ch !== '}' && ch !== ']') continue;
    try {
      return JSON.parse(s.slice(at, end)) as T;
    } catch {
      /* shorter */
    }
  }
  return undefined;
}

export const clip = (v: unknown, n: number): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const longText = (v: unknown, n: number): string => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, n);
export const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** Reads a public address through the same guard as web_fetch (public addresses only, redirects checked). */
export async function readPublic(app: AppContext, url: URL, signal: AbortSignal, o: { html?: boolean } = {}): Promise<{ text: string; type: string }> {
  const d = workDeps(app).fetchText;
  if (d) return d(url, signal);
  const { guardedGet } = await import('../tools/builtin.ts');
  const r = await guardedGet(url, { signal, timeoutMs: 30_000, ...(o.html ? { keepHtml: true } : {}) });
  if (r.status >= 400) throw new WorkError(502, `${url.host}: HTTP ${r.status}`);
  return { text: o.html && r.html ? r.html : r.text, type: r.contentType };
}

/** Page text from HTML (scripts and styles dropped, tags to spaces). */
export const plainText = (html: string): string =>
  html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

/** A public http(s) address without a password in it. */
export function webUrl(raw: unknown): URL {
  const s = String(raw ?? '').trim();
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new WorkError(400, en('That is not a web address (it should start with http:// or https://).'));
  }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password || s.length > 2000) throw new WorkError(400, en('That is not a web address (it should start with http:// or https://).'));
  return u;
}
