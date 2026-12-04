// T212 W1 (Noetrel 4.0.0): inbox zero. Built on what reads mail already (src/biz/followups.ts
// gatherThreads and rankFollowUps: who waits for an answer; the List-Unsubscribe header the mail
// providers read) and the mail tools (mail_read, mail_draft, mail_send). Two parts:
//
// - Unsubscribe suggestions: senders of list mail that write often and mostly stay unread. Each is a
//   card with Unsubscribe and Keep. Unsubscribing by email is an approval card (the owner's OK, then
//   mail_send to the list's own address); a web link is only shown for the owner to open himself (she
//   never opens links from mail). Nothing is unsubscribed on its own.
// - A standing flow of reply drafts in his voice: on the reminder tick (at most every 30 minutes, when
//   he turned it on) she drafts replies to the mail waiting for him, in his voice (his own notes on how
//   he writes, and the last replies he sent from here as examples). Drafts wait on the desk: he edits,
//   saves them to his mailbox's Drafts, or sends one, and sending is ALWAYS an approval card first.
//   Mail text is other people's words: fenced as data, never followed.
import type { DatabaseSync } from 'node:sqlite';
import { gatherThreads, looksAutomated, rankFollowUps, type ThreadTip } from '../biz/followups.ts';
import type { AppContext } from '../chat.ts';
import { fenceLines } from '../cheap.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import { en, trOwner } from '../i18n.ts';
import { addressOf } from '../mail/types.ts';
import { privateLocalOn } from '../net-guard.ts';
import { askModel, clip, deskChat, deskNote, EMAIL, kvGet, kvSet, longText, mailReady, mailToolFor, NoMailbox, runMail, WorkError, workDeps } from './common.ts';

export const IZ = { scanDays: 30, draftDays: 7, minCount: 3, unreadShare: 0.6, everyMs: 30 * 60_000, perRun: 4, maxReady: 20, samples: 5, voice: 1500 } as const;

export interface UnsubMethod {
  kind: 'email' | 'link';
  /** mailto: address (kind email) or the https link (kind link). */
  to: string;
  subject?: string;
  body?: string;
}
export type UnsubStatus = 'suggested' | 'kept' | 'asked' | 'done';
export interface UnsubSuggestion {
  sender: string;
  name: string;
  account: string;
  count: number;
  unread: number;
  methods: UnsubMethod[];
  status: UnsubStatus;
  updatedAt: string;
}
export type DraftStatus = 'ready' | 'asked' | 'sent' | 'saved' | 'dismissed';
export interface ReplyDraft {
  id: number;
  account: string;
  threadId: string;
  latestId: string;
  to: string;
  from: string;
  subject: string;
  original: string;
  body: string;
  edited: boolean;
  status: DraftStatus;
  note: string;
  createdAt: string;
  doneAt: string | null;
}

const SCHEMA = defineSchema('work-inbox-zero', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS iz_unsub (sender TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', account TEXT NOT NULL DEFAULT '', count INTEGER NOT NULL DEFAULT 0, unread INTEGER NOT NULL DEFAULT 0, methods TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'suggested', updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS iz_drafts (id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, thread_id TEXT NOT NULL, latest_id TEXT NOT NULL UNIQUE, to_addr TEXT NOT NULL, from_line TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL DEFAULT '', original TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', first_body TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'ready', note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, done_at TEXT);`);
});
const db = (app: AppContext): DatabaseSync => {
  ensureSchema(app.store.db, SCHEMA);
  return app.store.db;
};

/** The List-Unsubscribe header's ways out (mailto and https only). */
export function unsubMethods(header: string): UnsubMethod[] {
  const out: UnsubMethod[] = [];
  for (const m of header.matchAll(/<([^>]+)>/g)) {
    const raw = m[1].trim();
    if (/^mailto:/i.test(raw)) {
      const [addr, query = ''] = raw.slice(7).split('?');
      const q = new URLSearchParams(query);
      const to = decodeURIComponent(addr);
      if (EMAIL.test(to)) out.push({ kind: 'email', to, ...(q.get('subject') ? { subject: clip(q.get('subject'), 200) } : {}), ...(q.get('body') ? { body: clip(q.get('body'), 500) } : {}) });
    } else if (/^https:\/\//i.test(raw) && raw.length <= 2000) out.push({ kind: 'link', to: raw });
  }
  return out;
}

/** Senders worth unsubscribing from: list mail, often, mostly unread. Pure (tests use fixtures). */
export function pickUnsubscribes(threads: ThreadTip[], me: string[]): Omit<UnsubSuggestion, 'status' | 'updatedAt'>[] {
  const mine = new Set(me.map((x) => x.toLowerCase()));
  const by = new Map<string, Omit<UnsubSuggestion, 'status' | 'updatedAt'>>();
  for (const t of threads) {
    const header = t.headers['list-unsubscribe'] ?? '';
    if (!header || t.fromMe) continue;
    const sender = addressOf(t.from);
    if (!sender || mine.has(sender)) continue;
    const s = by.get(sender) ?? { sender, name: clip(t.from.replace(/<[^>]+>/, '').replace(/"/g, ''), 120) || sender, account: t.account, count: 0, unread: 0, methods: [] };
    s.count += Math.max(1, t.count);
    if (t.unread) s.unread += 1;
    if (!s.methods.length) s.methods = unsubMethods(header);
    by.set(sender, s);
  }
  return [...by.values()].filter((s) => s.methods.length && s.count >= IZ.minCount && s.unread / Math.max(1, s.count) >= IZ.unreadShare).sort((a, b) => b.count - a.count);
}

type URow = { sender: string; name: string; account: string; count: number; unread: number; methods: string; status: UnsubStatus; updated_at: string };
const toUnsub = (r: URow): UnsubSuggestion => ({ sender: r.sender, name: r.name, account: r.account, count: r.count, unread: r.unread, methods: JSON.parse(r.methods) as UnsubMethod[], status: r.status, updatedAt: r.updated_at });
type DRow = { id: number; account: string; thread_id: string; latest_id: string; to_addr: string; from_line: string; subject: string; original: string; body: string; first_body: string; status: DraftStatus; note: string; created_at: string; done_at: string | null };
const toDraft = (r: DRow): ReplyDraft => ({ id: r.id, account: r.account, threadId: r.thread_id, latestId: r.latest_id, to: r.to_addr, from: r.from_line, subject: r.subject, original: r.original, body: r.body, edited: r.body !== r.first_body, status: r.status, note: r.note, createdAt: r.created_at, doneAt: r.done_at });

const threadsOf = (app: AppContext, days: number) => (workDeps(app).readThreads ? workDeps(app).readThreads!(days) : gatherThreads(app, days, AbortSignal.timeout(90_000)));

async function readMessage(app: AppContext, account: string, id: string): Promise<string> {
  const d = workDeps(app).readMessage;
  if (d) return d(account, id);
  const tool = app.tools.get('mail_read');
  if (!tool || tool.isAvailable?.() === false) return '';
  return String(await tool.run({ id, account }, { workspaceDir: app.dataDir, signal: AbortSignal.timeout(60_000), sandbox: app.sandbox } as never)).slice(0, 12_000);
}

async function mailTool(app: AppContext, name: 'mail_send' | 'mail_draft', args: Record<string, unknown>): Promise<string> {
  if (!mailToolFor(app, name === 'mail_send')) throw new WorkError(409, en('No mailbox is connected: connect one in Settings, Connections, Email and calendar.'));
  return runMail(app, name === 'mail_send', args);
}

export class InboxZero {
  readonly #app: AppContext;
  constructor(app: AppContext) {
    this.#app = app;
  }
  #now = () => this.#app.now().toISOString();

  // ------------------------------------------------------------ settings

  settings(): { flow: boolean; voice: string; samples: number; lastRun: string | null } {
    const d = db(this.#app);
    return { flow: kvGet(d, 'iz.flow') === '1', voice: kvGet(d, 'iz.voice') ?? '', samples: this.#samples().length, lastRun: kvGet(d, 'iz.lastRun') ?? null };
  }
  save(v: { flow?: unknown; voice?: unknown }): ReturnType<InboxZero['settings']> {
    const d = db(this.#app);
    if (v.flow !== undefined) kvSet(d, 'iz.flow', v.flow ? '1' : '0');
    if (v.voice !== undefined) kvSet(d, 'iz.voice', longText(v.voice, IZ.voice));
    return this.settings();
  }
  #samples(): string[] {
    try {
      return JSON.parse(kvGet(db(this.#app), 'iz.samples') ?? '[]') as string[];
    } catch {
      return [];
    }
  }
  #learn(body: string): void {
    const s = [body.slice(0, 1200), ...this.#samples().filter((x) => x !== body)].slice(0, IZ.samples);
    kvSet(db(this.#app), 'iz.samples', JSON.stringify(s));
  }

  // ------------------------------------------------------------ unsubscribe suggestions

  async scanUnsubscribes(): Promise<UnsubSuggestion[]> {
    const { threads, me } = await threadsOf(this.#app, IZ.scanDays);
    const d = db(this.#app);
    const now = this.#now();
    for (const s of pickUnsubscribes(threads, me)) {
      d.prepare(`INSERT INTO iz_unsub (sender, name, account, count, unread, methods, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'suggested', ?)
        ON CONFLICT(sender) DO UPDATE SET name = excluded.name, account = excluded.account, count = excluded.count, unread = excluded.unread, methods = excluded.methods, updated_at = excluded.updated_at`).run(s.sender, s.name, s.account, s.count, s.unread, JSON.stringify(s.methods), now);
    }
    kvSet(d, 'iz.unsubScan', now);
    return this.unsubscribes();
  }
  unsubscribes(all = false): UnsubSuggestion[] {
    const rows = db(this.#app).prepare(`SELECT * FROM iz_unsub ${all ? '' : "WHERE status IN ('suggested', 'asked')"} ORDER BY count DESC LIMIT 50`).all() as URow[];
    return rows.map(toUnsub);
  }
  #unsub(sender: string): UnsubSuggestion {
    const r = db(this.#app).prepare('SELECT * FROM iz_unsub WHERE sender = ?').get(String(sender ?? '').toLowerCase()) as URow | undefined;
    if (!r) throw new WorkError(404, en('Not found'));
    return toUnsub(r);
  }
  #setUnsub(sender: string, status: UnsubStatus): UnsubSuggestion {
    db(this.#app).prepare('UPDATE iz_unsub SET status = ?, updated_at = ? WHERE sender = ?').run(status, this.#now(), sender);
    return this.#unsub(sender);
  }
  keep(sender: string): UnsubSuggestion {
    return this.#setUnsub(this.#unsub(sender).sender, 'kept');
  }
  /** He opened the link himself and says it is done. */
  markDone(sender: string): UnsubSuggestion {
    return this.#setUnsub(this.#unsub(sender).sender, 'done');
  }
  /**
   * What unsubscribing takes: an email to the list (an approval card runs `run`), or a link he opens
   * himself (`link`; she never opens it).
   */
  unsubscribePlan(sender: string): { summary: string; run?: () => Promise<string>; link?: string; suggestion: UnsubSuggestion } {
    const s = this.#unsub(sender);
    if (s.status === 'done') throw new WorkError(409, en('Already unsubscribed.'));
    const mail = s.methods.find((m) => m.kind === 'email');
    if (!mail) {
      const link = s.methods.find((m) => m.kind === 'link');
      if (!link) throw new WorkError(409, en('This sender gives no way to unsubscribe.'));
      return { summary: '', link: link.to, suggestion: s };
    }
    if (privateLocalOn()) throw new WorkError(409, en('In private local mode Sara sends no email.'));
    if (!mailReady(this.#app)) throw new NoMailbox();
    const args = { to: mail.to, subject: mail.subject || 'unsubscribe', body: mail.body || 'unsubscribe', account: s.account };
    const summary = `UNSUBSCRIBE from ${s.name} <${s.sender}> by email\nFrom: ${s.account}\nTo: ${mail.to}\nSubject: ${args.subject}\n\n${args.body}`;
    this.#setUnsub(s.sender, 'asked');
    const run = async (): Promise<string> => {
      try {
        await mailTool(this.#app, 'mail_send', args);
      } catch (err) {
        this.#setUnsub(s.sender, 'suggested');
        throw err;
      }
      this.#setUnsub(s.sender, 'done');
      return `Asked ${s.name} to unsubscribe you (sent to ${mail.to}).`;
    };
    return { summary, run, suggestion: s };
  }
  /** Unsubscribing this sender takes an email (a mailbox), not only a web link he opens. */
  unsubByMail(sender: string): boolean {
    return this.#unsub(sender).methods.some((m) => m.kind === 'email');
  }
  /** The approval was declined: back to a suggestion. */
  unsubDeclined(sender: string): void {
    const s = this.#unsub(sender);
    if (s.status === 'asked') this.#setUnsub(s.sender, 'suggested');
  }

  // ------------------------------------------------------------ reply drafts in his voice

  drafts(all = false): ReplyDraft[] {
    const rows = db(this.#app).prepare(`SELECT * FROM iz_drafts ${all ? '' : "WHERE status IN ('ready', 'asked')"} ORDER BY id DESC LIMIT 60`).all() as DRow[];
    return rows.map(toDraft);
  }
  draft(id: number): ReplyDraft {
    const r = db(this.#app).prepare('SELECT * FROM iz_drafts WHERE id = ?').get(id) as DRow | undefined;
    if (!r) throw new WorkError(404, en('Not found'));
    return toDraft(r);
  }
  edit(id: number, v: { subject?: unknown; body?: unknown }): ReplyDraft {
    const d = this.draft(id);
    if (d.status !== 'ready') throw new WorkError(409, en('This email is already handled.'));
    const subject = v.subject !== undefined ? clip(v.subject, 300) || d.subject : d.subject;
    const body = v.body !== undefined ? longText(v.body, 20_000) || d.body : d.body;
    db(this.#app).prepare('UPDATE iz_drafts SET subject = ?, body = ? WHERE id = ?').run(subject, body, id);
    return this.draft(id);
  }
  dismiss(id: number): ReplyDraft {
    this.draft(id);
    db(this.#app).prepare("UPDATE iz_drafts SET status = 'dismissed', done_at = ? WHERE id = ?").run(this.#now(), id);
    return this.draft(id);
  }
  #set(id: number, status: DraftStatus, note = ''): void {
    db(this.#app).prepare('UPDATE iz_drafts SET status = ?, note = ?, done_at = ? WHERE id = ?').run(status, note, status === 'ready' || status === 'asked' ? null : this.#now(), id);
  }
  #args(d: ReplyDraft) {
    return { to: d.to, subject: d.subject, body: d.body, reply_to: d.latestId, account: d.account };
  }
  /** Saves the draft in his mailbox's Drafts folder (he sends it there himself). */
  async saveToMailbox(id: number): Promise<ReplyDraft> {
    const d = this.draft(id);
    if (d.status !== 'ready') throw new WorkError(409, en('This email is already handled.'));
    const out = await mailTool(this.#app, 'mail_draft', this.#args(d));
    this.#set(id, 'saved', clip(out, 300));
    if (d.edited) this.#learn(d.body);
    return this.draft(id);
  }
  /** Sending waits for the approval card: `run` sends after Allow. */
  sendPlan(id: number): { summary: string; run: () => Promise<string>; draft: ReplyDraft } {
    const d = this.draft(id);
    if (d.status !== 'ready') throw new WorkError(409, en('This email is already handled.'));
    if (privateLocalOn()) throw new WorkError(409, en('In private local mode Sara sends no email.'));
    if (!mailReady(this.#app)) throw new NoMailbox();
    this.#set(id, 'asked');
    const summary = `SEND a reply\nFrom: ${d.account}\nTo: ${d.to}\nSubject: ${d.subject}\n\n${d.body.slice(0, 3000)}`;
    const run = async (): Promise<string> => {
      const cur = this.draft(id);
      try {
        await mailTool(this.#app, 'mail_send', this.#args(cur));
      } catch (err) {
        this.#set(id, 'ready', (err as Error).message.slice(0, 300));
        throw err;
      }
      this.#set(id, 'sent');
      this.#learn(cur.body);
      return `Sent your reply to ${cur.to}: “${cur.subject}”.`;
    };
    return { summary, run, draft: d };
  }
  sendDeclined(id: number): void {
    if (this.draft(id).status === 'asked') this.#set(id, 'ready');
  }

  /** One round of the flow: drafts for the mail waiting for him (at most IZ.perRun new ones). */
  async draftRound(o: { force?: boolean } = {}): Promise<ReplyDraft[]> {
    const d = db(this.#app);
    const st = this.settings();
    if (!o.force && !st.flow) return [];
    const now = this.#app.now();
    if (!o.force && st.lastRun && now.getTime() - Date.parse(st.lastRun) < IZ.everyMs) return [];
    kvSet(d, 'iz.lastRun', now.toISOString());
    const waiting = (d.prepare("SELECT COUNT(*) AS n FROM iz_drafts WHERE status IN ('ready', 'asked')").get() as { n: number }).n;
    if (waiting >= IZ.maxReady) return [];
    const { threads, me } = await threadsOf(this.#app, IZ.draftDays);
    const known = new Set((d.prepare('SELECT latest_id FROM iz_drafts').all() as { latest_id: string }[]).map((r) => r.latest_id));
    const todo = rankFollowUps(threads, me, now, 0).filter((t) => !known.has(t.latestId) && !looksAutomated(t)).slice(0, Math.min(IZ.perRun, IZ.maxReady - waiting));
    const made: ReplyDraft[] = [];
    for (const t of todo) {
      const text = (await readMessage(this.#app, t.account, t.latestId).catch(() => '')) || t.snippet;
      const body = await this.#write(t, text);
      if (!body) continue;
      const to = addressOf(t.from);
      if (!EMAIL.test(to)) continue;
      const subject = /^re:/i.test(t.subject) ? t.subject : `Re: ${t.subject}`.trim();
      const r = d.prepare('INSERT OR IGNORE INTO iz_drafts (account, thread_id, latest_id, to_addr, from_line, subject, original, body, first_body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(t.account, t.threadId, t.latestId, to, clip(t.from, 200), clip(subject, 300), longText(text, 4000), body, body, now.toISOString());
      if (r.changes) made.push(this.draft(Number(r.lastInsertRowid)));
    }
    if (made.length && !o.force) deskNote(this.#app, trOwner(en('{n} reply drafts are ready on the Work desk. Nothing is sent without your OK.'), this.#app.settings.get(), { n: made.length }), { title: trOwner(en('Work desk'), this.#app.settings.get()), tag: 'desk-drafts' });
    return made;
  }

  async #write(t: ThreadTip, text: string): Promise<string | undefined> {
    const s = this.#app.settings.get();
    const name = s.ownerName || 'the owner';
    const voice = this.settings().voice;
    const samples = this.#samples();
    const system = [
      `You draft an email reply that ${name} will read, edit and send himself. Write it in ${name}'s own voice, as ${name}, in the language of the email.`,
      voice ? `How ${name} writes (his own words): ${voice}` : 'Keep it short, warm and plain.',
      samples.length ? `Replies ${name} sent before (match this voice, not the content):\n${samples.map((x, i) => `--- example ${i + 1}\n${x}`).join('\n')}` : '',
      'Never promise money, dates, prices or commitments he has not made; put [square brackets] where he must fill in a fact. No subject line, no quoting the email: only the body, ending with his usual sign-off.',
    ].filter(Boolean).join('\n\n');
    const user = `${fenceLines(text.split('\n').slice(0, 120), `The email from ${clip(t.from, 120)}, subject "${clip(t.subject, 200)}"`)}\n\nWrite the reply body.`;
    const out = await askModel(this.#app, 'inbox-drafts', system, user, 700);
    const body = longText(out, 8000);
    return body || undefined;
  }

  /** The tick: the drafts flow (when on). */
  async due(): Promise<void> {
    if (!this.settings().flow) return;
    await this.draftRound();
  }
}

const ONE = new WeakMap<object, InboxZero>();
export function inboxZeroFor(app: AppContext): InboxZero {
  let z = ONE.get(app);
  if (!z) ONE.set(app, (z = new InboxZero(app)));
  return z;
}
