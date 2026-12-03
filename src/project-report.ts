// T208 F (owner, 2026-12-03) item 46: the weekly status report of a project, written for a chosen
// reader (the owner, a boss, a client) from real progress: to-dos done and in progress (the board),
// commits (the workspace's git, read only), brief changes and decisions of the week, open questions,
// time and budget. Nothing is made up and no model is called: the facts are put in plain sentences,
// and each reader gets what fits (a client never sees commits, costs or internal questions). Kept per
// week and reader; the owner can edit the text. Sending goes through an approval card (email to an
// address, or a copy to the owner's own Telegram or Discord chat to forward); Copy needs nothing.
import type { AppContext } from './chat.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';
import { en, toLang, tr, type Lang } from './i18n.ts';
import { budgetStatus, EaseError, easeDb, easeDefaults, easeProject, updatesChat } from './project-ease.ts';
import { briefHistory, getBrief } from './project-brief.ts';
import { boardOf, nextStepOf, projectDir, readGit, type GitReader } from './project-home.ts';
import { weekOf } from './project-time.ts';
import { dayStartUtc } from './planner.ts';
import { timeStoreOf } from './work/time.ts';

export type Reader = 'me' | 'boss' | 'client';
export const READERS: readonly Reader[] = ['me', 'boss', 'client'];
export type SendVia = 'email' | 'telegram' | 'discord';
export const VIAS: readonly SendVia[] = ['email', 'telegram', 'discord'];
export const REPORT_MAX = 20_000;

export interface Report {
  id: number;
  projectId: number;
  week: string;
  reader: Reader;
  text: string;
  madeAt: string;
  sentAt: string | null;
  sentVia: string | null;
  sentTo: string | null;
  /** T209 B: the language it was written in. */
  lang: Lang;
}
type Row = Record<string, string | number | null>;
const view = (r: Row): Report => ({ lang: toLang(r.lang) ?? 'en', id: Number(r.id), projectId: Number(r.project_id), week: String(r.week), reader: String(r.reader) as Reader, text: String(r.text), madeAt: String(r.made_at), sentAt: (r.sent_at as string | null) ?? null, sentVia: (r.sent_via as string | null) ?? null, sentTo: (r.sent_to as string | null) ?? null });

export interface WeekFacts {
  project: string;
  from: string;
  to: string;
  done: string[];
  doing: string[];
  next: string[];
  commits: string[];
  briefChanges: string[];
  decisions: { what: string; why: string }[];
  questions: string[];
  risks: string[];
  hours: number;
  budget: string | null;
  goal: string;
}

const FIELD_WORDS: Record<string, string> = { kind: en('what it is'), goal: en('the goal'), audience: en('who it is for'), mustHave: en('must have'), niceToHave: en('nice to have'), notDoing: en('not doing'), constraints: en('constraints'), 'stack.choice': en('the stack'), 'scope.first': en('the first version'), 'scope.later': en('later'), 'style.tone': en('the tone') };

/** The facts of one week (`week`: its Monday, YYYY-MM-DD; default this week). */
export async function weekFacts(app: AppContext, projectId: number, week?: string, deps: { git?: GitReader } = {}): Promise<WeekFacts> {
  const p = easeProject(app, projectId);
  const tz = app.settings.get().timeZone || undefined;
  const wk = week ? { from: week, to: new Date(Date.parse(`${week}T12:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10) } : weekOf(app.now(), tz);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(wk.from)) throw new EaseError(en('Give the week as its Monday, like 2026-11-30.'));
  const since = dayStartUtc(wk.from, tz).toISOString();
  const until = dayStartUtc(new Date(Date.parse(`${wk.to}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10), tz).toISOString();
  const inWeek = (iso: string | null | undefined) => Boolean(iso && iso >= since && iso < until);
  const done = (app.planner?.tasks({ status: 'done', projectId: p.id }) ?? []).filter((t) => inWeek(t.doneAt)).map((t) => t.title);
  const board = boardOf(app);
  let doing: string[] = [];
  let next: string[] = [];
  try {
    const v = board?.view(board.forProject(p.id).id);
    const role = new Map(v?.columns.map((c) => [c.id, c.role]) ?? []);
    const open = (v?.cards ?? []).filter((c) => c.status !== 'done' && role.get(c.columnId) !== 'done');
    doing = open.filter((c) => role.get(c.columnId) === 'doing').map((c) => c.title);
    next = open.filter((c) => role.get(c.columnId) === 'todo').slice(0, 5).map((c) => c.title);
  } catch {
    /* no board */
  }
  const step = nextStepOf(app, p.id);
  if (step && !next.includes(step.text)) next.unshift(step.text);
  let commits: string[] = [];
  const dir = projectDir(app, p);
  if (dir) {
    const g = await (deps.git ?? readGit)(dir, { since, until, max: 40 }).catch(() => undefined);
    commits = (g?.commits ?? []).map((c) => app.redactor.redact(c.subject));
  }
  const b = getBrief(app, p.id);
  const changed = [...new Set(briefHistory(app, p.id, { since, limit: 300 }).filter((c) => c.at < until).map((c) => c.field.split('.')[0] === 'scope' || c.field.split('.')[0] === 'style' || c.field.split('.')[0] === 'stack' ? c.field : c.field.split('.')[0]))];
  const briefChanges = changed.map((f) => FIELD_WORDS[f] ?? f).filter((f) => !['decisions', 'questions', 'assumptions', 'glossary', 'references', 'risks', 'doneMeans'].includes(f));
  const decisions = b.decisions.filter((d) => inWeek(d.at)).map((d) => ({ what: d.what, why: d.why }));
  const questions = b.questions.filter((q) => q.status === 'open').map((q) => q.text);
  const risks = b.risks.filter((r) => r.status === 'open').map((r) => r.text);
  let hours = 0;
  try {
    const rep = timeStoreOf(app.store.db, () => app.now()).report(wk.from, wk.to, 'project');
    hours = Math.round(rep.entries.filter((e) => e.project.toLowerCase() === p.name.toLowerCase()).reduce((n, e) => n + (e.hours ?? 0), 0) * 100) / 100;
  } catch {
    hours = 0;
  }
  let budget: string | null = null;
  try {
    const st = budgetStatus(app, p.id);
    if (st.budget) budget = `${Math.round(st.frac * 100)}% used${st.level === 'reached' ? ' (used up)' : st.level === 'warn' ? ' (over 80%)' : ''}`;
  } catch {
    budget = null;
  }
  return { project: p.name, from: wk.from, to: wk.to, done, doing, next: next.slice(0, 5), commits, briefChanges, decisions, questions, risks, hours, budget, goal: b.goal };
}

/**
 * The report text for one reader, from the week's facts only. T209 B: every heading and label is in
 * `lang` (the report language; English by default), through the same translation files as the app.
 * The facts themselves (to-do titles, commits, decisions) stay as they were written.
 */
export function reportText(f: WeekFacts, reader: Reader, ownerName = '', lang: Lang = 'en'): string {
  const w = (text: string, params?: Record<string, unknown>) => tr(text, lang, params);
  const list = (xs: string[], max = 12) => xs.slice(0, max).map((x) => `- ${x}`).concat(xs.length > max ? [`- ${w(en('…and {n} more'), { n: xs.length - max })}`] : []);
  const changes = () => f.briefChanges.map((x) => w(x)).join(', ');
  const budget = f.budget ? budgetWords(f.budget, w) : '';
  const out: string[] = [];
  const range = { project: f.project, from: f.from, to: f.to };
  if (reader === 'client') {
    out.push(w(en('{project}: progress for the week of {from} to {to}'), range), '');
    if (f.goal) out.push(w(en('Where we are heading: {goal}'), { goal: f.goal }), '');
    out.push(f.done.length ? w(en('Finished this week ({n}):'), { n: f.done.length }) : w(en('Nothing was finished this week.')), ...list(f.done));
    if (f.doing.length) out.push('', w(en('In progress:')), ...list(f.doing, 8));
    if (f.next.length) out.push('', w(en('Coming next:')), ...list(f.next, 5));
    if (f.briefChanges.length) out.push('', w(en('What changed in the plan: {list}.'), { list: changes() }));
    if (f.decisions.length) out.push('', w(en('Decisions:')), ...list(f.decisions.map((d) => (d.why ? `${d.what} (${d.why})` : d.what)), 6));
    out.push('', ownerName ? `${w(en('Best regards,'))}\n${ownerName}` : w(en('Best regards')));
    return out.join('\n');
  }
  if (reader === 'boss') {
    out.push(w(en('{project}: weekly status, {from} to {to}'), range), '');
    const summary = [w(en('{n} done'), { n: f.done.length }), w(en('{n} in progress'), { n: f.doing.length }), f.commits.length ? w(en('{n} commits'), { n: f.commits.length }) : '', f.hours ? w(en('{n} h logged'), { n: f.hours }) : '', budget ? w(en('budget {budget}'), { budget }) : ''].filter(Boolean).join(', ');
    out.push(w(en('Summary: {summary}.'), { summary }), '');
    if (f.done.length) out.push(w(en('Done:')), ...list(f.done, 10), '');
    if (f.doing.length) out.push(w(en('In progress:')), ...list(f.doing, 8), '');
    if (f.next.length) out.push(w(en('Next:')), ...list(f.next, 5), '');
    if (f.decisions.length) out.push(w(en('Decisions:')), ...list(f.decisions.map((d) => (d.why ? `${d.what} (${d.why})` : d.what)), 6), '');
    if (f.briefChanges.length) out.push(w(en('Plan changes: {list}.'), { list: changes() }), '');
    if (f.questions.length || f.risks.length) out.push(w(en('Open questions and risks:')), ...list([...f.questions, ...f.risks], 8), '');
    return out.join('\n').trim();
  }
  out.push(w(en('{project}: my week, {from} to {to}'), range), '');
  out.push(w(en('Done ({n}):'), { n: f.done.length }), ...(f.done.length ? list(f.done, 20) : [`- ${w(en('nothing'))}`]), '');
  if (f.doing.length) out.push(w(en('In progress:')), ...list(f.doing), '');
  if (f.next.length) out.push(w(en('Next:')), ...list(f.next), '');
  if (f.commits.length) out.push(w(en('Commits ({n}):'), { n: f.commits.length }), ...list(f.commits, 15), '');
  if (f.briefChanges.length) out.push(w(en('Brief changes: {list}.'), { list: changes() }), '');
  if (f.decisions.length) out.push(w(en('Decisions:')), ...list(f.decisions.map((d) => (d.why ? `${d.what}: ${d.why}` : d.what))), '');
  if (f.questions.length) out.push(w(en('Open questions:')), ...list(f.questions), '');
  if (f.risks.length) out.push(w(en('Open risks:')), ...list(f.risks), '');
  out.push(`${w(en('Time: {hours} h'), { hours: f.hours })}${budget ? ` · ${w(en('Budget: {budget}'), { budget })}` : ''}`);
  return out.join('\n').trim();
}

/** The budget line weekFacts writes ("85% used (over 80%)"), in the report language. */
function budgetWords(b: string, w: (text: string, params?: Record<string, unknown>) => string): string {
  const m = /^(\d+)% used(?: \((used up|over 80%)\))?$/.exec(b);
  if (!m) return b;
  const used = w(en('{n}% used'), { n: Number(m[1]) });
  return m[2] === 'used up' ? `${used} (${w(en('used up'))})` : m[2] ? `${used} (${w(en('over 80%'))})` : used;
}

export function reportsOf(app: AppContext, projectId: number, limit = 20): Report[] {
  return (langDb(app).prepare('SELECT r.*, l.lang AS lang FROM project_reports r LEFT JOIN project_report_langs l ON l.report_id = r.id WHERE r.project_id = ? ORDER BY r.week DESC, r.id DESC LIMIT ?').all(projectId, limit) as Row[]).map(view);
}
export function reportById(app: AppContext, projectId: number, id: number): Report | undefined {
  const r = langDb(app).prepare('SELECT r.*, l.lang AS lang FROM project_reports r LEFT JOIN project_report_langs l ON l.report_id = r.id WHERE r.id = ? AND r.project_id = ?').get(id, projectId) as Row | undefined;
  return r ? view(r) : undefined;
}

/** Writes (or writes again, unless it was sent) the week's report for a reader. */
export async function makeReport(app: AppContext, projectId: number, o: { reader?: unknown; week?: unknown; lang?: unknown } = {}, deps: { git?: GitReader } = {}): Promise<Report> {
  const reader = (o.reader ?? 'me') as Reader;
  if (!READERS.includes(reader)) throw new EaseError(en('Pick who reads it: you, a boss or a client.'));
  const asked = o.lang === undefined || o.lang === null || o.lang === '' ? undefined : toLang(o.lang);
  if (o.lang !== undefined && o.lang !== null && o.lang !== '' && asked !== o.lang) throw new EaseError(en('Pick one of the app’s languages.'));
  const lang = asked ?? reportLangOf(app, projectId).lang;
  const f = await weekFacts(app, projectId, o.week ? String(o.week) : undefined, deps);
  const text = reportText(f, reader, app.settings.get().ownerName?.trim() ?? '', lang);
  const db = easeDb(app);
  const had = db.prepare('SELECT * FROM project_reports WHERE project_id = ? AND week = ? AND reader = ?').get(projectId, f.from, reader) as Row | undefined;
  if (had?.sent_at) throw new EaseError(en('This week’s report for that reader was already sent.'), 409);
  db.prepare('INSERT INTO project_reports (project_id, week, reader, text, made_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id, week, reader) DO UPDATE SET text = excluded.text, made_at = excluded.made_at').run(projectId, f.from, reader, text, app.now().toISOString());
  const made = db.prepare('SELECT id FROM project_reports WHERE project_id = ? AND week = ? AND reader = ?').get(projectId, f.from, reader) as Row;
  langDb(app).prepare('INSERT INTO project_report_langs (report_id, lang) VALUES (?, ?) ON CONFLICT(report_id) DO UPDATE SET lang = excluded.lang').run(Number(made.id), lang);
  app.events?.publish({ type: 'project', projectId, what: 'report' });
  return reportById(app, projectId, Number(made.id))!;
}

// ---------------------------------------------------------------- T209 B: the report language

const LANG_SCHEMA = defineSchema('project-report-lang', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS project_report_lang (project_id INTEGER PRIMARY KEY, lang TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS project_report_langs (report_id INTEGER PRIMARY KEY, lang TEXT NOT NULL);`);
});
const langDb = (app: AppContext) => {
  const db = easeDb(app);
  ensureSchema(db, LANG_SCHEMA);
  return db;
};

/** The language a project's reports are written in: its own pick, else Settings (English unless changed). */
export function reportLangOf(app: AppContext, projectId: number): { lang: Lang; own: boolean; fallback: Lang } {
  const fallback = easeDefaults(app).reportLang;
  const r = langDb(app).prepare('SELECT lang FROM project_report_lang WHERE project_id = ?').get(projectId) as Row | undefined;
  const own = r ? toLang(r.lang) : undefined;
  return { lang: own ?? fallback, own: Boolean(own), fallback };
}

/** A project's own report language (null: the one in Settings). */
export function setReportLang(app: AppContext, projectId: number, lang: unknown): { lang: Lang; own: boolean; fallback: Lang } {
  easeProject(app, projectId);
  if (lang === null || lang === undefined || lang === '') langDb(app).prepare('DELETE FROM project_report_lang WHERE project_id = ?').run(projectId);
  else {
    const l = toLang(lang);
    if (!l || l !== lang) throw new EaseError(en('Pick one of the app’s languages.'));
    langDb(app).prepare('INSERT INTO project_report_lang (project_id, lang) VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET lang = excluded.lang').run(projectId, l);
  }
  return reportLangOf(app, projectId);
}

/** The owner's own edit of a report (not after it was sent). */
export function editReport(app: AppContext, projectId: number, id: number, text: unknown): Report {
  const r = reportById(app, projectId, id);
  if (!r) throw new EaseError(en('No such report.'), 404);
  if (r.sentAt) throw new EaseError(en('This report was already sent.'), 409);
  const t = String(text ?? '').trim();
  if (!t) throw new EaseError(en('The report is empty.'));
  easeDb(app).prepare('UPDATE project_reports SET text = ? WHERE id = ?').run(t.slice(0, REPORT_MAX), id);
  return reportById(app, projectId, id)!;
}

const EMAIL = /^[^\s@<>,;]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

/** What sending would do, checked (throws EaseError): the summary on the approval card and the action. */
export function sendPlan(app: AppContext, projectId: number, id: number, o: { via?: unknown; to?: unknown }): { report: Report; via: SendVia; to: string | null; summary: string; run: () => Promise<string> } {
  const p = easeProject(app, projectId);
  const report = reportById(app, projectId, id);
  if (!report) throw new EaseError(en('No such report.'), 404);
  const via = String(o.via ?? '') as SendVia;
  if (!VIAS.includes(via)) throw new EaseError(en('Pick email, Telegram or Discord.'));
  const to = via === 'email' ? String(o.to ?? '').trim() : null;
  if (via === 'email' && !EMAIL.test(to ?? '')) throw new EaseError(en('Give the email address to send it to.'));
  const subject = tr('{project}: status, week of {week}', report.lang, { project: p.name, week: report.week });
  if (via === 'email') {
    const mail = app.tools.get('mail_send');
    if (!mail || mail.isAvailable?.() === false) throw new EaseError(en('No mailbox is connected: connect one in Settings, Connections, Email and calendar.'), 409);
  } else {
    const b = app.bridges?.[via] as { sendOwnText?: (t: string) => Promise<unknown>; status?: () => { running?: boolean; linked?: boolean } } | undefined;
    if (!b?.sendOwnText || !b.status?.()?.running) throw new EaseError(via === 'telegram' ? en('Telegram is not connected.') : en('Discord is not connected.'), 409);
  }
  const summary = via === 'email' ? `SEND the ${report.reader} report of ${p.name} (week of ${report.week}) by email\nTo: ${to}\nSubject: ${subject}\n\n${report.text.slice(0, 3000)}` : `SEND the ${report.reader} report of ${p.name} (week of ${report.week}) to your own ${via === 'telegram' ? 'Telegram' : 'Discord'} chat\n\n${report.text.slice(0, 3000)}`;
  const run = async (): Promise<string> => {
    const conv = updatesChat(app, p);
    if (via === 'email') {
      const mail = app.tools.get('mail_send')!;
      await mail.run({ to, subject, body: report.text }, { workspaceDir: app.dataDir, signal: AbortSignal.timeout(60_000), sandbox: app.sandbox, conversationId: conv.id });
    } else {
      const b = app.bridges?.[via] as { sendOwnText: (t: string) => Promise<unknown> };
      for (let i = 0; i < report.text.length; i += 1800) await b.sendOwnText(report.text.slice(i, i + 1800));
    }
    easeDb(app).prepare('UPDATE project_reports SET sent_at = ?, sent_via = ?, sent_to = ? WHERE id = ?').run(app.now().toISOString(), via, to, id);
    app.events?.publish({ type: 'project', projectId, what: 'report' });
    return via === 'email' ? `Sent the report of ${p.name} to ${to}.` : `Sent the report of ${p.name} to your ${via} chat.`;
  };
  return { report, via, to, summary, run };
}
