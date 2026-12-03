// T208 F (owner, 2026-12-03) item 43: the feedback inbox. Bug reports and requests from the people
// who use a project land here and become board cards matched to the brief.
//  - A small feedback form and endpoint per project, served by this server (src/routes/project-public.ts,
//    /fb/<token>): off until the owner turns it on, an unguessable link that expires (30, 90 or 365
//    days) and that the owner can switch off or replace, rate limited per address and per project
//    (50 a day), a hidden field and a minimum fill time against bots. Only what the sender typed is kept
//    (the text, the kind, a contact only if they gave one, the page it came from); never an address or
//    a browser fingerprint.
//  - The GitHub issues she already read (src/issues.ts puts them on the planner) come in by one tap.
//  - Replies to a question on a shared project page (src/project-share.ts) come in too.
//  - Each item gets triage suggestions: the kind, how urgent, the brief lines it touches (must have,
//    nice to have, not doing, done means), a likely duplicate, and what to do with it.
//  - T209 B: mail to the project's own address once she has an email address of her own
//    (src/project-feedback-mail.ts, source "email"): the same inbox and the same review flow.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AppContext } from './chat.ts';
import { en, enf } from './i18n.ts';
import { addHealthExtra, EaseError, easeDb, easeProject, keywords, overlap, tellProject } from './project-ease.ts';
import { getBrief } from './project-brief.ts';
import { boardOf } from './project-home.ts';
import { scrubForShare } from './share.ts';
import { shipStore } from './shipping/store.ts';

export const FORM_EXPIRY = { '30d': 30 * 86_400_000, '90d': 90 * 86_400_000, '365d': 365 * 86_400_000 } as const;
export type FormExpiry = keyof typeof FORM_EXPIRY;
export const DAILY_CAP = 50;
export const FEEDBACK_MAX = 4000;
export type FeedbackKind = 'bug' | 'request' | 'question' | 'praise' | 'other';
export const FEEDBACK_KINDS: readonly FeedbackKind[] = ['bug', 'request', 'question', 'praise', 'other'];
export type FeedbackSource = 'form' | 'api' | 'github' | 'page' | 'email';

export interface Triage {
  kind: FeedbackKind;
  urgency: 'high' | 'normal' | 'low';
  /** Brief lines it touches. */
  matches: { list: 'mustHave' | 'niceToHave' | 'notDoing' | 'doneMeans' | 'later'; text: string }[];
  /** A likely earlier item about the same thing. */
  duplicateOf: number | null;
  /** What to do: put it on the board, answer it, say no (the brief says not doing), or join it to the earlier one. */
  suggest: 'card' | 'reply' | 'decline' | 'merge';
}
export interface FeedbackItem {
  id: number;
  projectId: number;
  source: FeedbackSource;
  kind: FeedbackKind;
  text: string;
  contact: string | null;
  page: string | null;
  ref: string | null;
  at: string;
  status: 'new' | 'carded' | 'dismissed';
  cardId: number | null;
  triage: Triage;
}
type Row = Record<string, string | number | null>;
const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

// ---------------------------------------------------------------- the form (owner)

export interface FormState {
  on: boolean;
  createdAt: string | null;
  expiresAt: string | null;
  autoCards: boolean;
  today: number;
}

export function formState(app: AppContext, projectId: number): FormState {
  const r = easeDb(app).prepare('SELECT * FROM project_feedback_forms WHERE project_id = ?').get(projectId) as Row | undefined;
  if (!r || Date.parse(String(r.expires_at)) <= app.now().getTime()) return { on: false, createdAt: null, expiresAt: null, autoCards: Boolean(r?.auto_cards), today: 0 };
  return { on: true, createdAt: String(r.created_at), expiresAt: String(r.expires_at), autoCards: Boolean(r.auto_cards), today: r.day === app.now().toISOString().slice(0, 10) ? Number(r.day_count) : 0 };
}

/** Turns the form on with a new link (the old link stops at once). The token is shown once. */
export function turnOnForm(app: AppContext, projectId: number, o: { expires?: unknown; autoCards?: unknown } = {}): FormState & { token: string } {
  easeProject(app, projectId);
  const expires = String(o.expires ?? '90d') as FormExpiry;
  if (!(expires in FORM_EXPIRY)) throw new EaseError(en('Pick 30 days, 90 days or a year.'));
  const token = randomBytes(32).toString('base64url');
  const at = app.now();
  easeDb(app)
    .prepare('INSERT INTO project_feedback_forms (project_id, token_hash, created_at, expires_at, auto_cards) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET token_hash = excluded.token_hash, created_at = excluded.created_at, expires_at = excluded.expires_at, auto_cards = excluded.auto_cards, day = NULL, day_count = 0')
    .run(projectId, hashOf(token), at.toISOString(), new Date(at.getTime() + FORM_EXPIRY[expires]).toISOString(), o.autoCards === true ? 1 : 0);
  app.events?.publish({ type: 'project', projectId, what: 'feedback' });
  return { ...formState(app, projectId), token };
}

export function setAutoCards(app: AppContext, projectId: number, on: boolean): FormState {
  easeDb(app).prepare('UPDATE project_feedback_forms SET auto_cards = ? WHERE project_id = ?').run(on ? 1 : 0, projectId);
  return formState(app, projectId);
}

/** Switches the form off: its link stops at once. */
export function turnOffForm(app: AppContext, projectId: number): FormState {
  easeDb(app).prepare('DELETE FROM project_feedback_forms WHERE project_id = ?').run(projectId);
  app.events?.publish({ type: 'project', projectId, what: 'feedback' });
  return formState(app, projectId);
}

/** The project of a live form token (undefined: wrong, off or expired). */
export function formProject(app: AppContext, token: string): number | undefined {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return undefined;
  const h = hashOf(token);
  const r = easeDb(app).prepare('SELECT project_id, token_hash, expires_at FROM project_feedback_forms WHERE token_hash = ?').get(h) as Row | undefined;
  if (!r || !timingSafeEqual(Buffer.from(String(r.token_hash)), Buffer.from(h))) return undefined;
  if (Date.parse(String(r.expires_at)) <= app.now().getTime()) return undefined;
  const p = app.planner?.projects(true).find((x) => x.id === Number(r.project_id) && !x.builtin);
  return p && p.status === 'active' ? p.id : undefined;
}

/** Counts one public item against the project's day (false: the day is full). */
function takeDay(app: AppContext, projectId: number): boolean {
  const day = app.now().toISOString().slice(0, 10);
  const r = easeDb(app).prepare('SELECT day, day_count FROM project_feedback_forms WHERE project_id = ?').get(projectId) as Row | undefined;
  const n = r?.day === day ? Number(r.day_count) : 0;
  if (n >= DAILY_CAP) return false;
  easeDb(app).prepare('UPDATE project_feedback_forms SET day = ?, day_count = ? WHERE project_id = ?').run(day, n + 1, projectId);
  return true;
}

// ---------------------------------------------------------------- triage

const BUG = /\b(bug|crash\w*|error|broken|break\w*|fail\w*|wrong|doesn'?t work|does not work|not working|can'?t|cannot|stuck|freez\w*|slow|blank|missing|404|500|exception)\b/i;
const HIGH = /\b(crash\w*|data loss|lost (my|all)|deleted|security|leak\w*|password|payment|charged|can'?t (log|sign) ?in|cannot (log|sign) ?in|down|outage|urgent)\b/i;
const ASK = /\?\s*$|^(how|what|why|where|when|can i|is there|do you|does it)\b/i;
const WISH = /\b(would be (nice|great|cool)|please add|add (a|an|support)|feature|wish|could you|it would help|suggest\w*|request|i'?d like|support for)\b/i;
const PRAISE = /\b(thanks?|thank you|love|great|awesome|nice work|well done)\b/i;

export function triage(app: AppContext, projectId: number, text: string, given?: FeedbackKind, selfId?: number): Triage {
  const kind: FeedbackKind = given && given !== 'other' ? given : BUG.test(text) ? 'bug' : WISH.test(text) ? 'request' : ASK.test(text.trim()) ? 'question' : PRAISE.test(text) ? 'praise' : 'other';
  const urgency: Triage['urgency'] = HIGH.test(text) ? 'high' : kind === 'praise' || kind === 'question' ? 'low' : 'normal';
  const matches: Triage['matches'] = [];
  try {
    const b = getBrief(app, projectId);
    const look = (list: Triage['matches'][number]['list'], lines: string[]) => {
      for (const l of lines) if (overlap(l, text) >= 0.5 && keywords(l).length) matches.push({ list, text: l });
    };
    look('notDoing', b.notDoing);
    look('mustHave', b.mustHave);
    look('niceToHave', b.niceToHave);
    look('later', b.scope.later);
    look('doneMeans', b.doneMeans.map((d) => (d.feature ? `${d.feature} ${d.text}` : d.text)));
  } catch {
    /* no brief */
  }
  let duplicateOf: number | null = null;
  const rows = easeDb(app).prepare("SELECT id, text FROM project_feedback WHERE project_id = ? AND status <> 'dismissed' ORDER BY id DESC LIMIT 200").all(projectId) as Row[];
  for (const r of rows) {
    if (Number(r.id) === selfId) continue;
    if (overlap(text, String(r.text)) >= 0.7 && overlap(String(r.text), text) >= 0.7) {
      duplicateOf = Number(r.id);
      break;
    }
  }
  const suggest: Triage['suggest'] = duplicateOf ? 'merge' : matches.some((m) => m.list === 'notDoing') ? 'decline' : kind === 'question' || kind === 'praise' ? 'reply' : 'card';
  return { kind, urgency, matches: matches.slice(0, 5), duplicateOf, suggest };
}

// ---------------------------------------------------------------- the inbox

const view = (r: Row): FeedbackItem => ({ id: Number(r.id), projectId: Number(r.project_id), source: String(r.source) as FeedbackSource, kind: String(r.kind) as FeedbackKind, text: String(r.text), contact: (r.contact as string | null) ?? null, page: (r.page as string | null) ?? null, ref: (r.ref as string | null) ?? null, at: String(r.at), status: String(r.status) as FeedbackItem['status'], cardId: r.card_id === null ? null : Number(r.card_id), triage: JSON.parse(String(r.triage)) as Triage });

const oneLine = (s: unknown, max: number) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Adds one item. Public ones (form, api, page) count against the project's day and are scrubbed of
 * secrets; with "cards right away" a card is made at once. Throws EaseError 429 when the day is full.
 */
export function addFeedback(app: AppContext, projectId: number, i: { source: FeedbackSource; kind?: unknown; text?: unknown; contact?: unknown; page?: unknown; ref?: string }): FeedbackItem {
  const p = easeProject(app, projectId);
  const text = scrubForShare(String(i.text ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim(), app.redactor).text.slice(0, FEEDBACK_MAX);
  if (text.length < 3) throw new EaseError(en('Write a few words first.'));
  const given = FEEDBACK_KINDS.includes(i.kind as FeedbackKind) ? (i.kind as FeedbackKind) : undefined;
  const contact = oneLine(i.contact, 160) || null;
  let page: string | null = null;
  if (i.page) {
    try {
      const u = new URL(String(i.page));
      if (u.protocol === 'https:' || u.protocol === 'http:') page = `${u.origin}${u.pathname}`.slice(0, 300);
    } catch {
      page = null;
    }
  }
  const pub = i.source === 'form' || i.source === 'api' || i.source === 'page' || i.source === 'email';
  // Email has its own day (src/project-feedback-mail.ts), so a busy form never stops mail or the other way round.
  if (pub && i.source !== 'email' && !takeDay(app, projectId)) throw new EaseError(en('This project has had enough feedback for today. Try again tomorrow.'), 429);
  const t = triage(app, projectId, text, given);
  const db = easeDb(app);
  if (i.ref) {
    const had = db.prepare('SELECT * FROM project_feedback WHERE project_id = ? AND ref = ?').get(projectId, i.ref) as Row | undefined;
    if (had) return view(had);
  }
  const r = db.prepare("INSERT INTO project_feedback (project_id, source, kind, text, contact, page, ref, at, status, triage) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)").run(projectId, i.source, t.kind, text, contact, page, i.ref ?? null, app.now().toISOString(), JSON.stringify(t));
  const id = Number(r.lastInsertRowid);
  app.events?.publish({ type: 'project', projectId, what: 'feedback' });
  if (pub && formState(app, projectId).autoCards && t.suggest !== 'merge') {
    try {
      toCard(app, projectId, id);
    } catch {
      /* stays in the inbox */
    }
  }
  if (pub) void tellProject(app, p, enf('New feedback on {name}: {text}', { name: p.name, text: text.replace(/\s+/g, ' ').slice(0, 140) }), { push: en('New feedback on a project'), tag: `feedback-${projectId}` });
  return feedbackItem(app, projectId, id)!;
}

export function feedbackItem(app: AppContext, projectId: number, id: number): FeedbackItem | undefined {
  const r = easeDb(app).prepare('SELECT * FROM project_feedback WHERE id = ? AND project_id = ?').get(id, projectId) as Row | undefined;
  return r ? view(r) : undefined;
}

export function listFeedback(app: AppContext, projectId: number, o: { status?: string; limit?: number } = {}): FeedbackItem[] {
  const st = o.status && ['new', 'carded', 'dismissed'].includes(o.status) ? o.status : undefined;
  return (easeDb(app).prepare(`SELECT * FROM project_feedback WHERE project_id = ?${st ? ' AND status = ?' : ''} ORDER BY id DESC LIMIT ?`).all(projectId, ...(st ? [st] : []), Math.min(200, o.limit ?? 50)) as Row[]).map(view);
}

const KIND_WORD: Record<FeedbackKind, string> = { bug: 'Bug', request: 'Request', question: 'Question', praise: 'Praise', other: 'Feedback' };

/** Puts an item on the project's board (To do; urgent ones high priority), with the triage in its notes. */
export function toCard(app: AppContext, projectId: number, id: number): FeedbackItem {
  const item = feedbackItem(app, projectId, id);
  if (!item) throw new EaseError(en('No such feedback item.'), 404);
  if (item.cardId) return item;
  const board = boardOf(app);
  if (!board) throw new EaseError(en('The board is not available here.'), 409);
  const t = item.triage;
  const notes = [
    item.text,
    '',
    `${KIND_WORD[t.kind]} · ${t.urgency} · from ${item.source}${item.contact ? ` · contact: ${item.contact}` : ''}${item.page ? ` · page: ${item.page}` : ''}`,
    ...t.matches.map((m) => `Brief (${m.list}): ${m.text}`),
    ...(t.duplicateOf ? [`Looks like feedback #${t.duplicateOf}`] : []),
  ].join('\n');
  const card = board.addCard(board.forProject(projectId).id, { title: `${KIND_WORD[t.kind]}: ${item.text.replace(/\s+/g, ' ').slice(0, 100)}`.slice(0, 200), notes, priority: t.urgency === 'high' ? 'high' : t.urgency === 'low' ? 'low' : 'normal' }, 'webhook:feedback');
  easeDb(app).prepare("UPDATE project_feedback SET status = 'carded', card_id = ? WHERE id = ?").run(card.id, id);
  app.events?.publish({ type: 'project', projectId, what: 'feedback' });
  return feedbackItem(app, projectId, id)!;
}

export function dismissFeedback(app: AppContext, projectId: number, id: number): FeedbackItem {
  const item = feedbackItem(app, projectId, id);
  if (!item) throw new EaseError(en('No such feedback item.'), 404);
  easeDb(app).prepare("UPDATE project_feedback SET status = 'dismissed' WHERE id = ?").run(id);
  app.events?.publish({ type: 'project', projectId, what: 'feedback' });
  return feedbackItem(app, projectId, id)!;
}

/** The project's GitHub repository (its CI watch in Shipping), if one is set. */
export function projectRepo(app: AppContext, projectId: number): string | null {
  const p = easeProject(app, projectId);
  if (!p.workspace) return null;
  try {
    return shipStore(app).config(p.workspace).ci?.repo ?? null;
  } catch {
    return null;
  }
}

/** Brings in the GitHub issues she already read for this project's repository (no network call). */
export function importGithubIssues(app: AppContext, projectId: number, repoArg?: string): { added: number; repo: string } {
  const repo = (repoArg?.trim() || projectRepo(app, projectId) || '').toLowerCase();
  if (!/^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(repo)) throw new EaseError(en('Set the GitHub repository first (Shipping, watch CI), or name it.'));
  let added = 0;
  const prefix = `github ${repo}#`;
  for (const t of app.planner?.tasks({ status: 'open' }) ?? []) {
    if (!t.title.toLowerCase().startsWith(prefix)) continue;
    const m = /#(\d+): (.*)$/.exec(t.title);
    if (!m) continue;
    const ref = `gh:${repo}#${m[1]}`;
    const had = easeDb(app).prepare('SELECT 1 FROM project_feedback WHERE project_id = ? AND ref = ?').get(projectId, ref);
    if (had) continue;
    addFeedback(app, projectId, { source: 'github', text: `${m[2]}\n${t.notes.split('\n')[0] ?? ''}`.trim(), ref });
    added++;
  }
  return { added, repo };
}

addHealthExtra((app, projectId) => ({ feedback: Number((easeDb(app).prepare("SELECT COUNT(*) AS n FROM project_feedback WHERE project_id = ? AND status = 'new'").get(projectId) as Row).n) }));

export function feedbackText(items: FeedbackItem[]): string {
  if (!items.length) return 'No feedback items.';
  return items.map((i) => `#${i.id} [${i.status}] ${i.triage.kind}/${i.triage.urgency} from ${i.source}: ${JSON.stringify(i.text.slice(0, 300))}. Suggest: ${i.triage.suggest}${i.triage.duplicateOf ? ` (like #${i.triage.duplicateOf})` : ''}${i.triage.matches.length ? `; brief: ${i.triage.matches.map((m) => `${m.list} "${m.text}"`).join(', ')}` : ''}${i.cardId ? `; card #${i.cardId}` : ''}`).join('\n');
}
