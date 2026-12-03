// T209 B item 1 (owner, 2026-12-03): project feedback by email. "Have it set up for when an email is
// set up for the agent ... activated once the user gives the agent an email address."
//
// Her own mailbox is the Email add-on (plugins/email, docs/EMAIL_BRIDGE.md): every companion has her
// own address, never shared (src/companion-accounts.ts). While she has none, the Feedback panel shows
// one calm line and a link to where that is set up; nothing fails. When the add-on is on with an
// address, every project gets a feedback address of its own, on by itself (the owner can switch it off
// per project):
//   - her+p<tag>@domain (a plus address) where her provider takes them (Gmail, Fastmail), or
//   - her own address with [p:<tag>] in the subject (any provider; always accepted too).
// <tag> is 6 random letters and digits per project, so the address can't be guessed from an id.
//
// The add-on reads the headers first (as for every mail). Only mail to that exact address or with
// that exact tag is taken: no auto-replies, lists or bounces, a cap per project and per sender per
// day. Then it downloads the body and hands Sara the sender, subject, text and up to 5 attachments
// (op `feedback.mail`, src/plugins/manager.ts). It lands in the same inbox and the same review flow
// as the feedback form (src/project-feedback.ts, source "email"); attachments are kept as files next
// to the item. Nothing in it reaches a model as instructions: it is stored, sorted by plain rules
// and shown. She never answers it, unless the owner turns on a short acknowledgement for the project;
// even then only to a sender whose provider's sender check passed (no mail to a forged address).
//
// Tables (additive, the space's own store.db): project_feedback_mail, project_feedback_files.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from './chat.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';
import { appLanguage, en, tr } from './i18n.ts';
import { compareSemver } from './plugins/manifest.ts';
import { addFeedback, feedbackItem, type FeedbackItem } from './project-feedback.ts';
import { EaseError, easeDb, easeProject } from './project-ease.ts';
import { projectById } from './project-home.ts';

/** Feedback mails a project takes in a day, and from one sender. */
export const MAIL_DAILY_CAP = 30;
export const MAIL_SENDER_DAILY_CAP = 5;
export const MAIL_FILES = { count: 5, bytes: 10 * 1024 * 1024, total: 20 * 1024 * 1024 } as const;
/** The Email add-on version that hands feedback mail to Sara. */
export const MAIL_PLUGIN_MIN = '1.1.0';
/** Where her email address is set up (Settings → Connections → Email). */
export const MAIL_SETUP_PAGE = 'co-email';
/** Providers that deliver her+anything@ to her mailbox. */
const PLUS_PROVIDERS = new Set(['gmail', 'fastmail']);
const TAG_RE = /^[a-z0-9]{6}$/;
const EMAIL_RE = /^[^\s@<>,;]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/;

const SCHEMA = defineSchema('project-feedback-mail', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS project_feedback_mail (
    project_id INTEGER PRIMARY KEY, tag TEXT NOT NULL UNIQUE, off INTEGER NOT NULL DEFAULT 0, ack INTEGER NOT NULL DEFAULT 0,
    day TEXT, day_count INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS project_feedback_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT, feedback_id INTEGER NOT NULL, project_id INTEGER NOT NULL, name TEXT NOT NULL,
    mime TEXT NOT NULL, size INTEGER NOT NULL, file TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS project_feedback_files_item ON project_feedback_files(feedback_id);`);
});
const db = (app: Pick<AppContext, 'store'>) => {
  ensureSchema(app.store.db, SCHEMA);
  return easeDb(app);
};
type Row = Record<string, string | number | null>;

// ---------------------------------------------------------------- her mailbox

export interface HerMailbox {
  address: string;
  /** The add-on's "Mail provider" choice, lower case. */
  provider: string;
  /** Her provider takes plus addresses. */
  plus: boolean;
  /** The add-on is new enough to hand feedback mail to Sara. */
  ready: boolean;
}

/** Her own mailbox: the Email add-on, on for this companion, with an address. Undefined until then. */
export function herMailbox(app: AppContext): HerMailbox | undefined {
  const plugins = (app.settings.get() as { plugins?: Record<string, { enabled?: boolean; settings?: Record<string, unknown> }> }).plugins ?? {};
  const e = plugins.email;
  if (e?.enabled !== true) return undefined;
  const address = String(e.settings?.address ?? '').trim().toLowerCase();
  if (!EMAIL_RE.test(address)) return undefined;
  const provider = String(e.settings?.provider ?? 'other').toLowerCase();
  const version = app.pluginManager?.store.get('email')?.version ?? '0.0.0';
  let ready = false;
  try {
    ready = compareSemver(version, MAIL_PLUGIN_MIN) >= 0;
  } catch {
    ready = false;
  }
  return { address, provider, plus: PLUS_PROVIDERS.has(provider), ready };
}

// ---------------------------------------------------------------- per project

export interface MailFeedbackState {
  /** She has her own address (the Email add-on is on and has one). */
  available: boolean;
  /** Her address is there but the Email add-on must be updated first. */
  needsUpdate: boolean;
  /** Feedback by email is on for this project (on by itself once she has an address). */
  on: boolean;
  /** What people write to. */
  address: string | null;
  /** With no plus addresses: put this in the subject. */
  subjectTag: string | null;
  /** A short acknowledgement goes back (off unless the owner turns it on). */
  ack: boolean;
  today: number;
  cap: number;
  /** The Settings page where her address is set up. */
  setupPage: string;
}

function rowOf(app: AppContext, projectId: number): Row | undefined {
  return db(app).prepare('SELECT * FROM project_feedback_mail WHERE project_id = ?').get(projectId) as Row | undefined;
}

/** The project's row, made with a fresh tag the first time. */
function ensureRow(app: AppContext, projectId: number): Row {
  const had = rowOf(app, projectId);
  if (had) return had;
  const abc = 'abcdefghijkmnpqrstuvwxyz23456789';
  for (let i = 0; i < 20; i++) {
    const tag = [...randomBytes(6)].map((b) => abc[b % abc.length]).join('');
    const r = db(app).prepare('INSERT OR IGNORE INTO project_feedback_mail (project_id, tag) VALUES (?, ?)').run(projectId, tag);
    if (r.changes) break;
  }
  return rowOf(app, projectId)!;
}

/** The address (or subject tag) for a tag, as people should write it. */
function addressFor(box: HerMailbox, tag: string): { address: string; subjectTag: string | null } {
  if (!box.plus) return { address: box.address, subjectTag: `[p:${tag}]` };
  const at = box.address.lastIndexOf('@');
  return { address: `${box.address.slice(0, at)}+p${tag}${box.address.slice(at)}`, subjectTag: null };
}

export function mailState(app: AppContext, projectId: number): MailFeedbackState {
  easeProject(app, projectId);
  const box = herMailbox(app);
  const base = { ack: false, today: 0, cap: MAIL_DAILY_CAP, setupPage: MAIL_SETUP_PAGE };
  if (!box) return { ...base, available: false, needsUpdate: false, on: false, address: null, subjectTag: null };
  const r = ensureRow(app, projectId);
  const where = addressFor(box, String(r.tag));
  const on = !Number(r.off) && box.ready;
  return {
    ...base,
    available: true,
    needsUpdate: !box.ready,
    on,
    address: on ? where.address : null,
    subjectTag: on ? where.subjectTag : null,
    ack: Boolean(r.ack),
    today: r.day === app.now().toISOString().slice(0, 10) ? Number(r.day_count) : 0,
  };
}

/** The owner's switches: feedback by email on or off for this project, and the short acknowledgement. */
export function setMail(app: AppContext, projectId: number, o: { on?: unknown; ack?: unknown }): MailFeedbackState {
  easeProject(app, projectId);
  ensureRow(app, projectId);
  if (typeof o.on === 'boolean') db(app).prepare('UPDATE project_feedback_mail SET off = ? WHERE project_id = ?').run(o.on ? 0 : 1, projectId);
  if (typeof o.ack === 'boolean') db(app).prepare('UPDATE project_feedback_mail SET ack = ? WHERE project_id = ?').run(o.ack ? 1 : 0, projectId);
  app.events?.publish({ type: 'project', projectId, what: 'feedback' });
  return mailState(app, projectId);
}

/** A new address for the project (the old one stops at once), e.g. after spam. */
export function newMailAddress(app: AppContext, projectId: number): MailFeedbackState {
  easeProject(app, projectId);
  const r = rowOf(app, projectId);
  if (r) db(app).prepare('DELETE FROM project_feedback_mail WHERE project_id = ?').run(projectId);
  ensureRow(app, projectId);
  if (r) db(app).prepare('UPDATE project_feedback_mail SET off = ?, ack = ? WHERE project_id = ?').run(Number(r.off), Number(r.ack), projectId);
  app.events?.publish({ type: 'project', projectId, what: 'feedback' });
  return mailState(app, projectId);
}

// ---------------------------------------------------------------- incoming mail

/**
 * The project a mail is for: one of its recipients is her+p<tag>@her-domain, or it is to her own
 * address with [p:<tag>] in the subject. Only a live project with feedback by email on.
 */
export function mailTarget(app: AppContext, o: { to: readonly string[]; subject: string }): { projectId: number; tag: string } | undefined {
  const box = herMailbox(app);
  if (!box?.ready) return undefined;
  const at = box.address.lastIndexOf('@');
  const local = box.address.slice(0, at);
  const domain = box.address.slice(at + 1);
  const to = o.to.map((x) => String(x ?? '').trim().toLowerCase().replace(/^<|>$/g, '')).filter(Boolean);
  let tag: string | undefined;
  for (const a of to) {
    const m = /^(.+)\+p([a-z0-9]{6})@(.+)$/.exec(a);
    if (m && m[1] === local && m[3] === domain) {
      tag = m[2];
      break;
    }
  }
  if (!tag && to.includes(box.address)) tag = /\[p:([a-z0-9]{6})\]/i.exec(o.subject)?.[1]?.toLowerCase();
  if (!tag || !TAG_RE.test(tag)) return undefined;
  const r = db(app).prepare('SELECT project_id, off FROM project_feedback_mail WHERE tag = ?').get(tag) as Row | undefined;
  if (!r || Number(r.off)) return undefined;
  const p = projectById(app, Number(r.project_id));
  if (!p || p.builtin || p.status !== 'active') return undefined;
  return { projectId: p.id, tag };
}

const dayOf = (app: AppContext) => app.now().toISOString().slice(0, 10);

function senderToday(app: AppContext, projectId: number, from: string): number {
  const since = `${dayOf(app)}T00:00:00.000Z`;
  return Number((db(app).prepare("SELECT COUNT(*) AS n FROM project_feedback WHERE project_id = ? AND source = 'email' AND (contact = ? OR substr(contact, 1, ?) = ?) AND at >= ?").get(projectId, from, from.length + 1, `${from} `, since) as Row).n);
}

/** Headers only: would this mail be taken? `reason`: 'not-for-a-project' or 'rate'. */
export function checkMail(app: AppContext, o: { to: readonly string[]; subject: string; from: string }): { take: boolean; projectId?: number; reason?: string } {
  const t = mailTarget(app, o);
  if (!t) return { take: false, reason: 'not-for-a-project' };
  const r = rowOf(app, t.projectId)!;
  const today = r.day === dayOf(app) ? Number(r.day_count) : 0;
  if (today >= MAIL_DAILY_CAP || senderToday(app, t.projectId, o.from.toLowerCase()) >= MAIL_SENDER_DAILY_CAP) return { take: false, projectId: t.projectId, reason: 'rate' };
  return { take: true, projectId: t.projectId };
}

export interface MailIn {
  to: readonly string[];
  subject: string;
  from: string;
  name?: string;
  text: string;
  messageId?: string;
  /** The sender's provider check passed. */
  aligned?: boolean;
  files?: { name: string; mime: string; data: Buffer }[];
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, '_').replace(/^\.+/, '_').trim().slice(0, 120) || 'file';

/** One feedback mail into the project's inbox. Returns the item and, when the owner turned it on, the acknowledgement to send. */
export function addMailFeedback(app: AppContext, m: MailIn): { item: FeedbackItem; ack: string | null; files: number } {
  const from = String(m.from ?? '').trim().toLowerCase();
  if (!EMAIL_RE.test(from)) throw new EaseError(en('That mail has no sender address.'));
  const c = checkMail(app, { to: m.to, subject: m.subject, from });
  if (!c.take) throw new EaseError(c.reason === 'rate' ? en('This project has had enough feedback by email for today.') : en('That mail is not for a project.'), c.reason === 'rate' ? 429 : 404);
  const projectId = c.projectId!;
  const subject = String(m.subject ?? '').replace(/\[p:[a-z0-9]{6}\]/gi, '').replace(/\s+/g, ' ').trim();
  const body = String(m.text ?? '').trim();
  const text = [subject, body].filter(Boolean).join('\n\n');
  const name = String(m.name ?? '').replace(/[\r\n<>"]+/g, ' ').trim().slice(0, 60);
  const contact = `${from}${name ? ` (${name})` : ''}${m.aligned ? '' : ' · sender not checked'}`;
  const ref = m.messageId && /^<[^\s<>]{3,250}>$/.test(m.messageId) ? `mail:${m.messageId.slice(1, -1).toLowerCase()}` : undefined;
  const before = ref ? (db(app).prepare('SELECT id FROM project_feedback WHERE project_id = ? AND ref = ?').get(projectId, ref) as Row | undefined) : undefined;
  const item = addFeedback(app, projectId, { source: 'email', text, contact, ...(ref ? { ref } : {}) });
  if (before) return { item, ack: null, files: 0 };
  const day = dayOf(app);
  const r = rowOf(app, projectId)!;
  db(app).prepare('UPDATE project_feedback_mail SET day = ?, day_count = ? WHERE project_id = ?').run(day, (r.day === day ? Number(r.day_count) : 0) + 1, projectId);
  // The attachments, kept as files next to the item (never opened or run here).
  let kept = 0;
  let total = 0;
  const dir = join(app.dataDir, 'project-feedback', String(projectId), String(item.id));
  for (const f of (m.files ?? []).slice(0, MAIL_FILES.count)) {
    if (!f?.data?.length || f.data.length > MAIL_FILES.bytes || total + f.data.length > MAIL_FILES.total) continue;
    total += f.data.length;
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const nm = safeName(String(f.name ?? 'file'));
    const file = `${kept + 1}-${nm}`;
    writeFileSync(join(dir, file), f.data);
    db(app).prepare('INSERT INTO project_feedback_files (feedback_id, project_id, name, mime, size, file) VALUES (?, ?, ?, ?, ?, ?)').run(item.id, projectId, nm, String(f.mime ?? 'application/octet-stream').slice(0, 100), f.data.length, file);
    kept++;
  }
  const p = easeProject(app, projectId);
  const ack = r.ack && m.aligned ? tr('Thank you. Your feedback on {project} arrived and will be read.', appLanguage(app.settings.get()), { project: p.name }) : null;
  return { item: feedbackItem(app, projectId, item.id)!, ack, files: kept };
}

// ---------------------------------------------------------------- attachments

export interface FeedbackFile {
  id: number;
  feedbackId: number;
  name: string;
  mime: string;
  size: number;
}

/** The files of some feedback items, by item id. */
export function feedbackFiles(app: AppContext, projectId: number, ids: readonly number[]): Map<number, FeedbackFile[]> {
  const out = new Map<number, FeedbackFile[]>();
  if (!ids.length) return out;
  const rows = db(app).prepare(`SELECT id, feedback_id, name, mime, size FROM project_feedback_files WHERE project_id = ? AND feedback_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).all(projectId, ...ids) as Row[];
  for (const r of rows) {
    const list = out.get(Number(r.feedback_id)) ?? [];
    list.push({ id: Number(r.id), feedbackId: Number(r.feedback_id), name: String(r.name), mime: String(r.mime), size: Number(r.size) });
    out.set(Number(r.feedback_id), list);
  }
  return out;
}

/** One attachment's path on disk (undefined: not this project's). */
export function feedbackFilePath(app: AppContext, projectId: number, feedbackId: number, fileId: number): { path: string; name: string; size: number } | undefined {
  const r = db(app).prepare('SELECT * FROM project_feedback_files WHERE id = ? AND feedback_id = ? AND project_id = ?').get(fileId, feedbackId, projectId) as Row | undefined;
  if (!r) return undefined;
  const path = join(app.dataDir, 'project-feedback', String(projectId), String(feedbackId), String(r.file));
  return existsSync(path) ? { path, name: String(r.name), size: Number(r.size) } : undefined;
}

/** One line for her tool. */
export function mailStateText(s: MailFeedbackState, herName: string): string {
  if (!s.available) return `Feedback by email starts when ${herName} has her own email address (Settings, Connections, Email).`;
  if (s.needsUpdate) return 'Feedback by email needs the newer Email add-on: update it in Settings, Connections, Email.';
  if (!s.on) return 'Feedback by email is off for this project.';
  return `Feedback by email is on: people write to ${s.address}${s.subjectTag ? ` with ${s.subjectTag} in the subject` : ''}. Today: ${s.today} of ${s.cap}.${s.ack ? ' A short thank-you goes back to checked senders.' : ''}`;
}
