// T208 F (owner, 2026-12-03) items 44 and 45: share a project page, and sign-off.
//   44  A read-only progress page for a client or teammate behind an unguessable link that expires
//       (1 hour to 30 days) and that the owner can revoke at any time. It shows what the owner ticked:
//       a short brief summary (goal, who it is for, must have, later), what is done, what is in
//       progress, and the questions that need the reader's input. Built when it is opened from the
//       brief and the board, scrubbed like a shared chat (src/share.ts scrubForShare). Chats, notes,
//       files, costs and git are never on it. Only the SHA-256 of the 256-bit token is stored.
//   45  Sign-off: the owner puts a preview link, a draft text or a file of the workspace (a frozen,
//       scrubbed copy) on a link; the reader comments and approves or asks for changes. Comments become
//       board cards; the owner sees the status on the project home and the phone.
// Off until the owner makes a link; nothing while sharing is off by policy or private local mode is on.
// The public page is src/routes/project-public.ts (no script, never indexed, rate limited).
import { mailState } from './project-feedback-mail.ts';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import type { AppContext } from './chat.ts';
import { en, enf } from './i18n.ts';
import { privateLocalOn } from './net-guard.ts';
import { policy } from './policy-profile.ts';
import { addHealthExtra, EaseError, easeDb, easeProject, tellProject } from './project-ease.ts';
import { getBrief } from './project-brief.ts';
import { boardOf, projectDir } from './project-home.ts';
import { scrubForShare, SHARE_EXPIRY, type ShareExpiry } from './share.ts';

export const PAGE_EXPIRY = SHARE_EXPIRY;
export const DEFAULT_PAGE_EXPIRY: ShareExpiry = '7d';
export const MAX_LIVE_PAGES = 20;
export const MAX_SIGNOFF_BODY = 20_000;

export interface PageOptions {
  /** The brief summary (goal, who it is for, must have, later). */
  brief: boolean;
  /** To-dos done (the last 30 days) and done means met. */
  done: boolean;
  /** To-dos in progress. */
  doing: boolean;
  /** Ids of the brief's open questions to ask the reader (none by default). */
  questions: string[];
}
export const DEFAULT_PAGE_OPTIONS: PageOptions = { brief: true, done: true, doing: true, questions: [] };

export interface ProjectShareRow {
  id: string;
  projectId: number;
  title: string;
  createdAt: string;
  expiresAt: string;
  views: number;
  lastViewAt: string | null;
  options: PageOptions;
}
type Row = Record<string, string | number | null>;
const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');
const nowIso = (app: Pick<AppContext, 'now'>) => app.now().toISOString();

/** Why a public page can't be made or shown now (undefined: it can). */
export function sharingBlocked(): string | undefined {
  if (!policy().sharingOn) return en('Sharing is turned off on this server.');
  if (privateLocalOn()) return en('Private local mode is on: nothing leaves this computer.');
  return undefined;
}

export function cleanOptions(app: AppContext, projectId: number, v: unknown): PageOptions {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const open = new Set(getBrief(app, projectId).questions.filter((q) => q.status === 'open').map((q) => q.id));
  const questions = Array.isArray(o.questions) ? [...new Set(o.questions.map(String))].filter((id) => open.has(id)).slice(0, 20) : [];
  return { brief: o.brief !== false, done: o.done !== false, doing: o.doing !== false, questions };
}

const view = (r: Row): ProjectShareRow => ({ id: String(r.id), projectId: Number(r.project_id), title: String(r.title), createdAt: String(r.created_at), expiresAt: String(r.expires_at), views: Number(r.views), lastViewAt: (r.last_view_at as string | null) ?? null, options: { ...DEFAULT_PAGE_OPTIONS, ...(JSON.parse(String(r.options)) as Partial<PageOptions>) } });

/** Makes a link. The token is shown once (in the answer) and never stored. */
export function createProjectShare(app: AppContext, projectId: number, i: { title?: unknown; expires?: unknown; options?: unknown }): ProjectShareRow & { token: string } {
  const p = easeProject(app, projectId);
  const why = sharingBlocked();
  if (why) throw new EaseError(why, 409);
  const expires = String(i.expires ?? DEFAULT_PAGE_EXPIRY) as ShareExpiry;
  if (!(expires in PAGE_EXPIRY)) throw new EaseError(en('Pick an expiry: 1 hour, 1 day, 7 days or 30 days.'));
  if (listProjectShares(app, projectId).length >= MAX_LIVE_PAGES) throw new EaseError(en('This project has 20 live links. Revoke one first.'), 409);
  const title = scrubForShare(String(i.title ?? '').trim() || p.name, app.redactor).text.replace(/\s+/g, ' ').slice(0, 120);
  const options = cleanOptions(app, projectId, i.options);
  const token = randomBytes(32).toString('base64url');
  const id = randomBytes(6).toString('hex');
  const at = app.now();
  const expiresAt = new Date(at.getTime() + PAGE_EXPIRY[expires]).toISOString();
  easeDb(app).prepare('INSERT INTO project_shares (id, token_hash, project_id, title, created_at, expires_at, options) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, hashOf(token), projectId, title, at.toISOString(), expiresAt, JSON.stringify(options));
  return { ...getShare(app, projectId, id)!, token };
}

export function getShare(app: AppContext, projectId: number, id: string): ProjectShareRow | undefined {
  const r = easeDb(app).prepare('SELECT * FROM project_shares WHERE id = ? AND project_id = ? AND revoked_at IS NULL AND expires_at > ?').get(String(id), projectId, nowIso(app)) as Row | undefined;
  return r ? view(r) : undefined;
}

/** Live links of a project, newest first. */
export function listProjectShares(app: AppContext, projectId: number): ProjectShareRow[] {
  return (easeDb(app).prepare('SELECT * FROM project_shares WHERE project_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC').all(projectId, nowIso(app)) as Row[]).map(view);
}

/** Revokes a link at once (its sign-offs close with it). */
export function revokeProjectShare(app: AppContext, projectId: number, id: string): boolean {
  const r = getShare(app, projectId, id);
  if (!r) return false;
  const at = nowIso(app);
  const db = easeDb(app);
  db.prepare('UPDATE project_shares SET revoked_at = ? WHERE id = ?').run(at, r.id);
  db.prepare("UPDATE project_signoffs SET closed_at = ? WHERE share_id = ? AND closed_at IS NULL").run(at, r.id);
  app.events?.publish({ type: 'project', projectId, what: 'share' });
  return true;
}

/** A deleted project's links all stop. */
export function dropProjectShares(app: AppContext, projectId: number): void {
  easeDb(app).prepare('UPDATE project_shares SET revoked_at = ? WHERE project_id = ? AND revoked_at IS NULL').run(nowIso(app), projectId);
}

/** The live link of a token (not expired, not revoked, its project still there), counting a view. */
export function openProjectShare(app: AppContext, token: string, o: { count?: boolean } = {}): ProjectShareRow | undefined {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return undefined;
  const h = hashOf(token);
  const r = easeDb(app).prepare('SELECT * FROM project_shares WHERE token_hash = ?').get(h) as Row | undefined;
  if (!r || !timingSafeEqual(Buffer.from(String(r.token_hash)), Buffer.from(h))) return undefined;
  if (r.revoked_at || Date.parse(String(r.expires_at)) <= app.now().getTime()) return undefined;
  const p = app.planner?.projects(true).find((x) => x.id === Number(r.project_id) && !x.builtin);
  if (!p || p.status !== 'active') return undefined;
  if (o.count !== false) easeDb(app).prepare('UPDATE project_shares SET views = views + 1, last_view_at = ? WHERE id = ?').run(nowIso(app), String(r.id));
  return view(r);
}

// ---------------------------------------------------------------- what the page shows

export interface PageSignoff {
  id: number;
  title: string;
  kind: 'link' | 'text' | 'file';
  url: string | null;
  body: string;
  status: 'waiting' | 'approved' | 'changes';
  decidedAt: string | null;
  comments: { name: string; text: string; verdict: string | null; at: string }[];
}
export interface PageData {
  title: string;
  project: string;
  brief: { goal: string; audience: string; mustHave: string[]; later: string[] } | null;
  done: { title: string; at: string }[];
  met: string[];
  doing: string[];
  questions: { id: string; text: string; why: string }[];
  signoffs: PageSignoff[];
  expiresAt: string;
  /** T209 B: the project's feedback address, when feedback by email is on. */
  feedbackEmail?: { address: string; subjectTag: string | null };
}

/** Exactly what the page (and the owner's preview) shows: scrubbed, never chats, notes, files or costs. */
export function pageData(app: AppContext, share: Pick<ProjectShareRow, 'projectId' | 'title' | 'options' | 'expiresAt' | 'id'>): PageData {
  const p = easeProject(app, share.projectId);
  const scrub = (s: string, max = 300) => scrubForShare(String(s ?? ''), app.redactor).text.replace(/\s+/g, ' ').trim().slice(0, max);
  const o = share.options;
  const b = getBrief(app, p.id);
  const out: PageData = { title: scrub(share.title, 120), project: scrub(p.name, 120), brief: null, done: [], met: [], doing: [], questions: [], signoffs: [], expiresAt: share.expiresAt };
  if (o.brief) out.brief = { goal: scrub(b.goal, 1000), audience: scrub(b.audience, 400), mustHave: b.mustHave.slice(0, 15).map((x) => scrub(x)), later: b.scope.later.slice(0, 10).map((x) => scrub(x)) };
  if (o.done) {
    const since = new Date(app.now().getTime() - 30 * 86_400_000).toISOString();
    out.done = (app.planner?.tasks({ status: 'done', projectId: p.id }) ?? [])
      .filter((t) => t.doneAt && t.doneAt >= since)
      .sort((x, y) => String(y.doneAt).localeCompare(String(x.doneAt)))
      .slice(0, 25)
      .map((t) => ({ title: scrub(t.title, 160), at: t.doneAt! }));
    out.met = b.doneMeans.filter((d) => d.status === 'met').slice(0, 20).map((d) => scrub(d.feature ? `${d.feature}: ${d.text}` : d.text));
  }
  if (o.doing) {
    const board = boardOf(app);
    try {
      const v = board?.view(board.forProject(p.id).id);
      const role = new Map(v?.columns.map((c) => [c.id, c.role]) ?? []);
      out.doing = (v?.cards ?? []).filter((c) => role.get(c.columnId) === 'doing' && c.status !== 'done').slice(0, 15).map((c) => scrub(c.title, 160));
    } catch {
      out.doing = [];
    }
  }
  const want = new Set(o.questions);
  out.questions = b.questions.filter((q) => q.status === 'open' && want.has(q.id)).map((q) => ({ id: q.id, text: scrub(q.text, 400), why: scrub(q.why, 400) }));
  try {
    const mail = mailState(app, p.id);
    if (mail.on && mail.address) out.feedbackEmail = { address: mail.address, subjectTag: mail.subjectTag };
  } catch {
    /* no mail feedback */
  }
  out.signoffs = signoffsOf(app, p.id, { shareId: share.id, open: true }).map((s) => ({ id: s.id, title: s.title, kind: s.kind, url: s.url, body: s.body, status: s.status, decidedAt: s.decidedAt, comments: s.comments.map((c) => ({ name: c.name, text: c.text, verdict: c.verdict, at: c.at })) }));
  return out;
}

// ---------------------------------------------------------------- 45: sign-off

export interface Signoff {
  id: number;
  shareId: string;
  projectId: number;
  title: string;
  kind: 'link' | 'text' | 'file';
  url: string | null;
  body: string;
  status: 'waiting' | 'approved' | 'changes';
  decidedAt: string | null;
  decidedBy: string | null;
  seen: boolean;
  createdAt: string;
  closedAt: string | null;
  comments: { id: number; name: string; text: string; verdict: string | null; at: string; cardId: number | null }[];
}

const TEXT_EXT = new Set(['.md', '.markdown', '.txt', '.html', '.htm', '.csv', '.json', '.rst', '.adoc']);

/** A file of the project's workspace as plain text (an html page loses its tags). */
function readWorkspaceText(app: AppContext, projectId: number, path: string): string {
  const p = easeProject(app, projectId);
  const dir = projectDir(app, p);
  if (!dir) throw new EaseError(en('This project has no workspace: paste the text instead.'));
  if (!path || isAbsolute(path) || path.includes('\0')) throw new EaseError(en('Give a file path inside the workspace.'));
  const full = resolve(dir, path);
  let real: string;
  try {
    real = realpathSync(full);
  } catch {
    throw new EaseError(en('No such file in the workspace.'), 404);
  }
  const rel = relative(realpathSync(dir), real);
  if (rel.startsWith('..') || isAbsolute(rel) || /(^|[\\/])\.(git|env)/i.test(rel)) throw new EaseError(en('Give a file path inside the workspace.'));
  if (!TEXT_EXT.has(extname(real).toLowerCase())) throw new EaseError(en('Pick a text, Markdown or HTML file.'));
  if (!existsSync(real) || statSync(real).size > 400_000) throw new EaseError(en('That file is too big to share (400 KB at most).'));
  let text = readFileSync(real, 'utf8');
  if (/\.html?$/i.test(real)) text = text.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|h\d|li|tr)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  return text;
}

export function createSignoff(app: AppContext, projectId: number, i: { shareId?: unknown; title?: unknown; kind?: unknown; url?: unknown; body?: unknown; path?: unknown }): Signoff {
  easeProject(app, projectId);
  const share = getShare(app, projectId, String(i.shareId ?? ''));
  if (!share) throw new EaseError(en('Pick one of the live links of this project.'), 404);
  const kind = String(i.kind ?? 'text');
  if (kind !== 'link' && kind !== 'text' && kind !== 'file') throw new EaseError(en('Pick a link, a text or a file.'));
  const scrub = (s: string) => scrubForShare(s, app.redactor).text;
  const title = scrub(String(i.title ?? '').replace(/\s+/g, ' ').trim()).slice(0, 160);
  if (!title) throw new EaseError(en('Give it a title.'));
  let url: string | null = null;
  let body = '';
  if (kind === 'link') {
    try {
      const u = new URL(String(i.url ?? ''));
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('scheme');
      url = u.toString().slice(0, 1000);
    } catch {
      throw new EaseError(en('Give a link that starts with http:// or https://.'));
    }
    body = scrub(String(i.body ?? '')).slice(0, 2000);
  } else if (kind === 'text') {
    body = scrub(String(i.body ?? '')).trim();
    if (!body) throw new EaseError(en('Paste the text to sign off.'));
  } else {
    body = scrub(readWorkspaceText(app, projectId, String(i.path ?? '').trim())).trim();
    if (!body) throw new EaseError(en('That file is empty.'));
  }
  if (body.length > MAX_SIGNOFF_BODY) body = `${body.slice(0, MAX_SIGNOFF_BODY)}…`;
  const r = easeDb(app).prepare("INSERT INTO project_signoffs (share_id, project_id, title, kind, url, body, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'waiting', ?)").run(share.id, projectId, title, kind, url, body, nowIso(app));
  app.events?.publish({ type: 'project', projectId, what: 'signoff' });
  return signoffById(app, Number(r.lastInsertRowid))!;
}

function signoffView(app: AppContext, r: Row): Signoff {
  const comments = (easeDb(app).prepare('SELECT * FROM project_signoff_comments WHERE signoff_id = ? ORDER BY id').all(Number(r.id)) as Row[]).map((c) => ({ id: Number(c.id), name: String(c.name), text: String(c.text), verdict: (c.verdict as string | null) ?? null, at: String(c.at), cardId: c.card_id === null ? null : Number(c.card_id) }));
  return { id: Number(r.id), shareId: String(r.share_id), projectId: Number(r.project_id), title: String(r.title), kind: String(r.kind) as Signoff['kind'], url: (r.url as string | null) ?? null, body: String(r.body), status: String(r.status) as Signoff['status'], decidedAt: (r.decided_at as string | null) ?? null, decidedBy: (r.decided_by as string | null) ?? null, seen: Boolean(r.seen), createdAt: String(r.created_at), closedAt: (r.closed_at as string | null) ?? null, comments };
}
export function signoffById(app: AppContext, id: number): Signoff | undefined {
  const r = easeDb(app).prepare('SELECT * FROM project_signoffs WHERE id = ?').get(id) as Row | undefined;
  return r ? signoffView(app, r) : undefined;
}
/** A project's sign-offs, newest first (open ones only with `open`; one link's with `shareId`). */
export function signoffsOf(app: AppContext, projectId: number, o: { shareId?: string; open?: boolean } = {}): Signoff[] {
  const rows = easeDb(app).prepare(`SELECT * FROM project_signoffs WHERE project_id = ?${o.shareId ? ' AND share_id = ?' : ''}${o.open ? ' AND closed_at IS NULL' : ''} ORDER BY id DESC LIMIT 50`).all(projectId, ...(o.shareId ? [o.shareId] : [])) as Row[];
  return rows.map((r) => signoffView(app, r));
}

/** The owner closes a sign-off (it leaves the page) or marks a decision as seen. */
export function updateSignoff(app: AppContext, projectId: number, id: number, a: { close?: boolean; seen?: boolean }): Signoff {
  const s = signoffById(app, id);
  if (!s || s.projectId !== projectId) throw new EaseError(en('No such sign-off.'), 404);
  if (a.close) easeDb(app).prepare('UPDATE project_signoffs SET closed_at = ?, seen = 1 WHERE id = ?').run(nowIso(app), id);
  else if (a.seen) easeDb(app).prepare('UPDATE project_signoffs SET seen = 1 WHERE id = ?').run(id);
  app.events?.publish({ type: 'project', projectId, what: 'signoff' });
  return signoffById(app, id)!;
}

export const MAX_COMMENT = 2000;
/**
 * The reader's comment on a sign-off (from the public page): kept, put on the board as a card, and
 * with a verdict (approve / changes) it sets the status. The owner gets a note on the phone.
 */
export function readerComment(app: AppContext, share: ProjectShareRow, signoffId: number, i: { name?: unknown; text?: unknown; verdict?: unknown }): Signoff {
  const s = signoffById(app, signoffId);
  if (!s || s.shareId !== share.id || s.closedAt) throw new EaseError(en('This sign-off is closed.'), 404);
  const name = String(i.name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || en('A reader');
  const text = String(i.text ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim().slice(0, MAX_COMMENT);
  const verdict = i.verdict === 'approve' || i.verdict === 'changes' ? i.verdict : null;
  if (!text && !verdict) throw new EaseError(en('Write a comment or pick a choice.'));
  if (verdict === 'changes' && !text) throw new EaseError(en('Say what should change.'));
  const p = easeProject(app, share.projectId);
  const at = nowIso(app);
  let cardId: number | null = null;
  if (text) {
    const board = boardOf(app);
    if (board) {
      const head = verdict === 'changes' ? enf('Changes asked: {title}', { title: s.title }) : enf('Comment on {title}', { title: s.title });
      try {
        const card = board.addCard(board.forProject(p.id).id, { title: `${head}: ${text.replace(/\s+/g, ' ').slice(0, 80)}`.slice(0, 200), notes: `${text}\n\n${name} (${en('sign-off page')})` }, 'webhook:signoff');
        cardId = card.id;
      } catch {
        cardId = null;
      }
    }
  }
  const db = easeDb(app);
  db.prepare('INSERT INTO project_signoff_comments (signoff_id, name, text, verdict, at, card_id) VALUES (?, ?, ?, ?, ?, ?)').run(s.id, name, text, verdict, at, cardId);
  if (verdict) db.prepare('UPDATE project_signoffs SET status = ?, decided_at = ?, decided_by = ?, seen = 0 WHERE id = ?').run(verdict === 'approve' ? 'approved' : 'changes', at, name, s.id);
  app.events?.publish({ type: 'project', projectId: p.id, what: 'signoff' });
  const line = verdict === 'approve' ? enf('{name} approved “{title}” on the project page of {project}.', { name, title: s.title, project: p.name }) : verdict === 'changes' ? enf('{name} asked for changes to “{title}” ({project}). It is on the board.', { name, title: s.title, project: p.name }) : enf('{name} commented on “{title}” ({project}). It is on the board.', { name, title: s.title, project: p.name });
  void tellProject(app, p, line, { push: verdict ? en('A sign-off was answered') : en('A new comment on a sign-off'), tag: `signoff-${s.id}` });
  return signoffById(app, s.id)!;
}

/** Sign-off counts for the health line. */
addHealthExtra((app, projectId) => {
  const open = signoffsOf(app, projectId, { open: true });
  const changes = open.filter((s) => s.status === 'changes' && !s.seen);
  return { signoffs: { waiting: open.filter((s) => s.status === 'waiting').length, changes: changes.length, ...(changes[0] ? { title: changes[0].title } : {}) } };
});

/** For her: a project's links and sign-offs. */
export function shareText(app: AppContext, projectId: number): string {
  const links = listProjectShares(app, projectId);
  const sos = signoffsOf(app, projectId, { open: true });
  const lines = [links.length ? `Live project pages (${links.length}):` : 'No live project pages.'];
  for (const l of links) lines.push(`- ${l.id} ${JSON.stringify(l.title)}: ${l.views} views, expires ${l.expiresAt}`);
  if (sos.length) lines.push('Sign-offs:', ...sos.map((s) => `- #${s.id} ${JSON.stringify(s.title)} (${s.kind}) on ${s.shareId}: ${s.status}${s.decidedBy ? ` by ${JSON.stringify(s.decidedBy)}` : ''}, ${s.comments.length} comments`));
  return lines.join('\n');
}

