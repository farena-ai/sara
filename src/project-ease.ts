// T208 F (owner, 2026-12-03): ease for every project (docs/PROJECT_EASE.md).
//   48  Simple or expert view per project (a default in Settings → Project defaults).
//   49  What she is doing now: the current step (work plan, jobs, team runs), a rough time left from
//       history, and what she waits on from the owner. The page follows the existing live events.
//   50  A budget per project (hours, dollars, tokens; per week, month or in total): spend summed over
//       the project's chats and jobs (src/usage.ts rows, src/work/time.ts hours, checked with
//       src/budget.ts budgetCheck), a warning at 80%, and at 100% she stops or asks (a setting).
//   53  Project health: one line per project (brief clear, open questions, done-means coverage, drift
//       from the vision, budget, the next best step), on the project home, the sidebar dot and What's
//       next (addNextSource).
// Everything is read from the stores that own it (the brief, the board, usage, time, jobs); this file
// keeps only the per-project switches. Owner only (routes/project-ease.ts refuses members and the demo).
// The tables of the whole group (shares, sign-offs, feedback, reports) are defined here too, in one
// schema step, in the space's own database.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext, TurnHooks } from './chat.ts';
import { budgetCheck, type Budget, type ModelCallPlan } from './budget.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';
import { localDay } from './family.ts';
import { en, enf, toLang, type Lang } from './i18n.ts';
import { dayStartUtc, type Project } from './planner.ts';
import { briefHistory, briefStats, getBrief, type ProjectBrief } from './project-brief.ts';
import { nextStepOf, projectById, projectCards, projectConversations } from './project-home.ts';
import { weekOf } from './project-time.ts';
import type { Billing } from './usage.ts';
import { addNextSource, type NextItem } from './whats-next.ts';
import { timeStoreOf } from './work/time.ts';
import { savedLevel } from './ui-level.ts';
import { workPlanOf } from './work-plan.ts';

// ---------------------------------------------------------------- the tables (the whole group)

export const PROJECT_EASE_SCHEMA = defineSchema('project-ease', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS project_ease (
    project_id INTEGER PRIMARY KEY, view TEXT, budget TEXT, warned TEXT, extra INTEGER NOT NULL DEFAULT 0, extra_period TEXT
  );
  CREATE TABLE IF NOT EXISTS project_shares (
    id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, project_id INTEGER NOT NULL, title TEXT NOT NULL,
    created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT, views INTEGER NOT NULL DEFAULT 0,
    last_view_at TEXT, options TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS project_shares_project ON project_shares(project_id);
  CREATE TABLE IF NOT EXISTS project_signoffs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, share_id TEXT NOT NULL, project_id INTEGER NOT NULL, title TEXT NOT NULL,
    kind TEXT NOT NULL, url TEXT, body TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, decided_at TEXT,
    decided_by TEXT, seen INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, closed_at TEXT
  );
  CREATE INDEX IF NOT EXISTS project_signoffs_project ON project_signoffs(project_id);
  CREATE TABLE IF NOT EXISTS project_signoff_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, signoff_id INTEGER NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL,
    verdict TEXT, at TEXT NOT NULL, card_id INTEGER
  );
  CREATE TABLE IF NOT EXISTS project_feedback_forms (
    project_id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
    auto_cards INTEGER NOT NULL DEFAULT 0, day TEXT, day_count INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS project_feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, source TEXT NOT NULL, kind TEXT NOT NULL,
    text TEXT NOT NULL, contact TEXT, page TEXT, ref TEXT, at TEXT NOT NULL, status TEXT NOT NULL, card_id INTEGER, triage TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS project_feedback_project ON project_feedback(project_id, status);
  CREATE UNIQUE INDEX IF NOT EXISTS project_feedback_ref ON project_feedback(project_id, ref) WHERE ref IS NOT NULL;
  CREATE TABLE IF NOT EXISTS project_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, week TEXT NOT NULL, reader TEXT NOT NULL,
    text TEXT NOT NULL, made_at TEXT NOT NULL, sent_at TEXT, sent_via TEXT, sent_to TEXT,
    UNIQUE(project_id, week, reader)
  );`);
});
export const easeDb = (app: Pick<AppContext, 'store'>) => {
  ensureSchema(app.store.db, PROJECT_EASE_SCHEMA);
  return app.store.db;
};
const hasTable = (app: Pick<AppContext, 'store'>, name: string): boolean => Boolean(app.store.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

/** The project and its owner's app only (never a member's space, the demo or an off-the-record twin). */
export class EaseError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
export function easeProject(app: AppContext, id: number): Project {
  const p = projectById(app, id);
  if (!p) throw new EaseError(en('Project not found'), 404);
  return p;
}

// ---------------------------------------------------------------- defaults (Settings → Project defaults)

export type ViewMode = 'simple' | 'expert';
export type AtLimit = 'ask' | 'stop';
export interface EaseDefaults {
  /** 48: the view of a project that has no choice of its own. */
  view: ViewMode;
  /** 50: what she does when a project's budget is used up, unless the project says otherwise. */
  atLimit: AtLimit;
  /** T209 B: the language of weekly reports (English unless the owner picks another; a project may pick its own). */
  reportLang: Lang;
}
export const EASE_DEFAULTS: EaseDefaults = { view: 'expert', atLimit: 'ask', reportLang: 'en' };
const prefsFile = (app: Pick<AppContext, 'dataDir'>) => join(app.dataDir, 'project-ease.json');

function savedDefaults(app: Pick<AppContext, 'dataDir'>): Partial<EaseDefaults> {
  try {
    if (existsSync(prefsFile(app))) return JSON.parse(readFileSync(prefsFile(app), 'utf8')) as Partial<EaseDefaults>;
  } catch {
    /* a damaged file: the defaults */
  }
  return {};
}
/**
 * T209 D: a project with no view of its own follows the app-wide Simple or Expert (src/ui-level.ts) unless
 * the owner picked a view for every project in Settings → Coding projects. Before the app-wide level is
 * decided (the owner's first visit decides it) projects keep the old default, Expert.
 */
export function viewFollowsApp(app: Pick<AppContext, 'dataDir'>): boolean {
  const v = savedDefaults(app).view;
  return v !== 'simple' && v !== 'expert';
}
export function easeDefaults(app: Pick<AppContext, 'dataDir'> & Partial<Pick<AppContext, 'settings'>>): EaseDefaults {
  const s = savedDefaults(app);
  const appLevel = app.settings ? savedLevel(app as Pick<AppContext, 'settings'>) : null;
  const view: ViewMode = s.view === 'simple' || s.view === 'expert' ? s.view : (appLevel ?? 'expert');
  return { view, atLimit: s.atLimit === 'stop' ? 'stop' : 'ask', reportLang: toLang(s.reportLang) ?? 'en' };
}
/** `view: 'app'` goes back to following the app-wide Simple or Expert. */
export function saveEaseDefaults(app: Pick<AppContext, 'dataDir'> & Partial<Pick<AppContext, 'settings'>>, patch: Record<string, unknown>): EaseDefaults {
  const cur: Partial<EaseDefaults> = { ...savedDefaults(app) };
  if (patch.view !== undefined) {
    if (patch.view === 'app') delete cur.view;
    else if (patch.view !== 'simple' && patch.view !== 'expert') throw new EaseError(en('Pick simple or expert.'));
    else cur.view = patch.view;
  }
  if (patch.atLimit !== undefined) {
    if (patch.atLimit !== 'ask' && patch.atLimit !== 'stop') throw new EaseError(en('Pick ask or stop.'));
    cur.atLimit = patch.atLimit;
  }
  if (patch.reportLang !== undefined) {
    const l = toLang(patch.reportLang);
    if (!l || l !== patch.reportLang) throw new EaseError(en('Pick one of the app’s languages.'));
    cur.reportLang = l;
  }
  const tmp = `${prefsFile(app)}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...(cur.view ? { view: cur.view } : {}), atLimit: cur.atLimit === 'stop' ? 'stop' : 'ask', ...(cur.reportLang ? { reportLang: toLang(cur.reportLang) ?? 'en' } : {}) }, null, 1));
  renameSync(tmp, prefsFile(app));
  return easeDefaults(app);
}

interface EaseRow {
  view: string | null;
  budget: string | null;
  warned: string | null;
  extra: number;
  extra_period: string | null;
}
const rowOf = (app: AppContext, projectId: number): EaseRow | undefined => easeDb(app).prepare('SELECT view, budget, warned, extra, extra_period FROM project_ease WHERE project_id = ?').get(projectId) as EaseRow | undefined;
function writeRow(app: AppContext, projectId: number, patch: Partial<EaseRow>): void {
  const db = easeDb(app);
  db.prepare('INSERT OR IGNORE INTO project_ease (project_id) VALUES (?)').run(projectId);
  for (const [k, v] of Object.entries(patch)) db.prepare(`UPDATE project_ease SET ${k} = ? WHERE project_id = ?`).run(v as string | number | null, projectId);
}

// ---------------------------------------------------------------- 48: simple or expert

export function viewOf(app: AppContext, projectId: number): { view: ViewMode; own: boolean } {
  const v = rowOf(app, projectId)?.view;
  return v === 'simple' || v === 'expert' ? { view: v, own: true } : { view: easeDefaults(app).view, own: false };
}
/** Sets a project's view; null goes back to the default. */
export function setView(app: AppContext, projectId: number, view: unknown): { view: ViewMode; own: boolean } {
  easeProject(app, projectId);
  if (view !== null && view !== 'simple' && view !== 'expert') throw new EaseError(en('Pick simple or expert.'));
  writeRow(app, projectId, { view: view as string | null });
  return viewOf(app, projectId);
}

// ---------------------------------------------------------------- 50: the budget

export type BudgetPeriod = 'week' | 'month' | 'total';
export interface ProjectBudget {
  hours: number;
  usd: number;
  tokens: number;
  period: BudgetPeriod;
  /** null: the default from Settings. */
  atLimit: AtLimit | null;
}
export interface BudgetSpend {
  hours: number;
  usd: number;
  tokens: number;
  /** Paid calls without a price (their cost is not in usd). */
  unpriced: number;
  billing: Billing[];
  calls: number;
}
export interface BudgetStatus {
  budget: ProjectBudget | null;
  spent: BudgetSpend;
  /** Where the period started (ISO instant; the project's start for "total"). */
  from: string;
  /** The share used of each line that has a limit (0–1+). */
  used: { hours?: number; usd?: number; tokens?: number };
  /** The largest share used. */
  frac: number;
  level: 'none' | 'ok' | 'warn' | 'reached';
  /** The line that is used up, in English (her words, the notice). */
  reason?: string;
  atLimit: AtLimit;
  /** Percent added for this period with "Go on" (owner only). */
  extra: number;
  /** A dollar limit can't count here: the calls are local or on a subscription. */
  usdIgnored?: boolean;
}
const BUDGET_MAX = { hours: 10_000, usd: 100_000, tokens: 1_000_000_000 };

export function budgetOf(app: AppContext, projectId: number): ProjectBudget | null {
  const raw = rowOf(app, projectId)?.budget;
  if (!raw) return null;
  try {
    return cleanBudgetInput(JSON.parse(raw) as Record<string, unknown>);
  } catch {
    return null;
  }
}

function cleanBudgetInput(v: Record<string, unknown>): ProjectBudget | null {
  const num = (x: unknown, max: number, name: string): number => {
    if (x === undefined || x === null || x === '') return 0;
    const n = Number(x);
    if (!Number.isFinite(n) || n < 0 || n > max) throw new EaseError(enf('{what} must be a number from 0 to {max}.', { what: name, max }));
    return Math.round(n * 100) / 100;
  };
  const hours = num(v.hours, BUDGET_MAX.hours, 'Hours');
  const usd = num(v.usd, BUDGET_MAX.usd, 'Dollars');
  const tokens = Math.round(num(v.tokens, BUDGET_MAX.tokens, 'Tokens'));
  const period = v.period === undefined ? 'month' : v.period;
  if (period !== 'week' && period !== 'month' && period !== 'total') throw new EaseError(en('Pick a week, a month or the whole project.'));
  const atLimit = v.atLimit === undefined || v.atLimit === null || v.atLimit === '' ? null : v.atLimit;
  if (atLimit !== null && atLimit !== 'ask' && atLimit !== 'stop') throw new EaseError(en('Pick ask or stop.'));
  if (!hours && !usd && !tokens) return null;
  return { hours, usd, tokens, period, atLimit };
}

/** Sets (or with no limits, removes) a project's budget. Changing it starts the warnings over. */
export function setBudget(app: AppContext, projectId: number, v: Record<string, unknown> | null): BudgetStatus {
  easeProject(app, projectId);
  const b = v ? cleanBudgetInput(v) : null;
  writeRow(app, projectId, { budget: b ? JSON.stringify(b) : null, warned: null, extra: 0, extra_period: null });
  app.events?.publish({ type: 'project', projectId, what: 'budget' });
  return budgetStatus(app, projectId);
}

/** Where the budget's period started. */
export function periodStart(app: AppContext, p: Project, period: BudgetPeriod, now: Date = app.now()): string {
  const tz = app.settings.get().timeZone || undefined;
  if (period === 'total') return p.createdAt;
  if (period === 'week') return dayStartUtc(weekOf(now, tz).from, tz).toISOString();
  return dayStartUtc(`${localDay(now, tz).slice(0, 7)}-01`, tz).toISOString();
}
const periodKey = (from: string) => from.slice(0, 10);

/** What the project spent since a time: model calls of its chats and of the jobs they started (or in its workspace), and hours in time tracking. */
export function projectSpend(app: AppContext, p: Project, since: string): BudgetSpend {
  const out: BudgetSpend = { hours: 0, usd: 0, tokens: 0, unpriced: 0, billing: [], calls: 0 };
  const convs = app.store.listConversations().filter((c) => c.projectId === p.id).map((c) => c.id);
  if (hasTable(app, 'usage') && (convs.length || p.workspace)) {
    const db = app.store.db;
    const jobIds = hasTable(app, 'jobs')
      ? (db.prepare(`SELECT id FROM jobs WHERE ${[convs.length ? `conversation_id IN (${convs.map(() => '?').join(',')})` : '', p.workspace && p.workspace !== 'main' ? 'workspace = ?' : ''].filter(Boolean).join(' OR ') || '0'}`).all(...convs, ...(p.workspace && p.workspace !== 'main' ? [p.workspace] : [])) as { id: number }[]).map((r) => Number(r.id))
      : [];
    const where = [convs.length ? `conversation_id IN (${convs.map(() => '?').join(',')})` : '', jobIds.length ? `job_id IN (${jobIds.map(() => '?').join(',')})` : ''].filter(Boolean).join(' OR ');
    if (where) {
      const r = db.prepare(`SELECT COUNT(*) AS calls, COALESCE(SUM(input + output),0) AS tokens, COALESCE(SUM(usd),0) AS usd, COALESCE(SUM(CASE WHEN usd IS NULL AND billing = 'api' THEN 1 ELSE 0 END),0) AS unpriced, GROUP_CONCAT(DISTINCT billing) AS billing FROM usage WHERE at >= ? AND (${where})`).get(since, ...convs, ...jobIds) as Record<string, number | string | null>;
      out.calls = Number(r.calls);
      out.tokens = Number(r.tokens);
      out.usd = Math.round(Number(r.usd) * 1e4) / 1e4;
      out.unpriced = Number(r.unpriced);
      out.billing = String(r.billing ?? '').split(',').filter(Boolean) as Billing[];
    }
  }
  try {
    const tz = app.settings.get().timeZone || undefined;
    const rep = timeStoreOf(app.store.db, () => app.now()).report(localDay(new Date(since), tz), localDay(app.now(), tz), 'project');
    const hours = rep.entries.filter((e) => e.project.toLowerCase() === p.name.toLowerCase() && (!e.start || e.start >= since || e.day >= localDay(new Date(since), tz))).reduce((n, e) => n + (e.hours ?? 0), 0);
    out.hours = Math.round(hours * 100) / 100;
  } catch {
    /* no time tracking tables yet */
  }
  return out;
}

export function budgetStatus(app: AppContext, projectId: number, now: Date = app.now()): BudgetStatus {
  const p = easeProject(app, projectId);
  const b = budgetOf(app, projectId);
  const row = rowOf(app, projectId);
  const defaults = easeDefaults(app);
  const atLimit = b?.atLimit ?? defaults.atLimit;
  const from = periodStart(app, p, b?.period ?? 'month', now);
  const spent = projectSpend(app, p, from);
  const extra = row && row.extra_period === periodKey(from) ? Number(row.extra) : 0;
  if (!b) return { budget: null, spent, from, used: {}, frac: 0, level: 'none', atLimit, extra: 0 };
  const k = 1 + extra / 100;
  const limits: Budget = { ...(b.tokens ? { tokens: b.tokens * k } : {}), ...(b.usd ? { usd: b.usd * k } : {}), ...(b.hours ? { minutes: b.hours * 60 * k } : {}) };
  const chk = budgetCheck(limits, { tokens: spent.tokens, usd: spent.usd, unpriced: spent.unpriced, ms: spent.hours * 3_600_000, billing: spent.billing });
  const used: BudgetStatus['used'] = {};
  if (b.hours) used.hours = spent.hours / (b.hours * k);
  if (b.usd && !chk.usdIgnored) used.usd = spent.usd / (b.usd * k);
  if (b.tokens) used.tokens = spent.tokens / (b.tokens * k);
  const frac = Math.max(0, ...Object.values(used));
  // Hours are over only past the limit (budgetCheck's minutes rule); the others when used up.
  const reached = Boolean(chk.reached) || frac >= 1;
  const top = (Object.entries(used).sort((x, y) => y[1] - x[1])[0]?.[0] ?? 'hours') as 'hours' | 'usd' | 'tokens';
  const words = { hours: `${b.hours} hours`, usd: `$${b.usd.toFixed(2)}`, tokens: `${b.tokens.toLocaleString('en-US')} tokens` };
  return {
    budget: b,
    spent,
    from,
    used,
    frac,
    level: reached ? 'reached' : frac >= 0.8 ? 'warn' : 'ok',
    ...(reached || frac >= 0.8 ? { reason: `${Math.round(frac * 100)}% of its ${b.period === 'total' ? '' : `${b.period}ly `}budget of ${words[top]}${extra ? ` (plus ${extra}% allowed)` : ''}` } : {}),
    atLimit,
    extra,
    ...(chk.usdIgnored ? { usdIgnored: true } : {}),
  };
}

/** The owner's "Go on": 25% more for the rest of this period (never her). */
export function allowMore(app: AppContext, projectId: number): BudgetStatus {
  const p = easeProject(app, projectId);
  const b = budgetOf(app, projectId);
  if (!b) throw new EaseError(en('This project has no budget.'));
  const key = periodKey(periodStart(app, p, b.period));
  const row = rowOf(app, projectId);
  const cur = row?.extra_period === key ? Number(row.extra) : 0;
  writeRow(app, projectId, { extra: Math.min(500, cur + 25), extra_period: key, warned: null });
  app.events?.publish({ type: 'project', projectId, what: 'budget' });
  return budgetStatus(app, projectId);
}

/** The project's own updates chat (approval cards and notices go there; made on first use). */
export function updatesChat(app: AppContext, p: Project) {
  const title = enf('Updates: {name}', { name: p.name }).slice(0, 120);
  const c = app.store.listConversations().find((x) => x.projectId === p.id && x.title === title && !x.partner && !x.private);
  return c ?? app.store.createConversation({ title, projectId: p.id, ...(p.workspace ? { workspace: p.workspace } : {}) });
}

/** A notice in the project's updates chat and, if asked, a note on the owner's phone. */
export async function tellProject(app: AppContext, p: Project, text: string, o: { push?: string; tag?: string } = {}): Promise<string> {
  const conv = updatesChat(app, p);
  const msg = app.store.addMessage(conv.id, 'notice', app.redactor.redact(text.slice(0, 1500)));
  app.events?.publish({ type: 'message', conversationId: conv.id, message: msg, reason: 'job' });
  if (o.push) await app.push?.notifyOwner(o.push, text.slice(0, 200), conv.id, o.tag ?? `project-${p.id}`).catch(() => {});
  return conv.id;
}

/** The 80% warning and the 100% note, once each per period (and again after "Go on" or a new budget). */
export function budgetWarn(app: AppContext, projectId: number, st: BudgetStatus = budgetStatus(app, projectId)): 'warn' | 'reached' | undefined {
  if (st.level !== 'warn' && st.level !== 'reached') return undefined;
  const key = `${periodKey(st.from)}:${st.extra}:${st.level}`;
  const row = rowOf(app, projectId);
  if (row?.warned === key) return undefined;
  writeRow(app, projectId, { warned: key });
  const p = easeProject(app, projectId);
  const pct = Math.round(st.frac * 100);
  const text =
    st.level === 'warn'
      ? enf('Project {name} has used {pct}% of its budget. She keeps going until 100%.', { name: p.name, pct })
      : st.atLimit === 'stop'
        ? enf('Project {name} has used its budget. She stops working on it until you raise the budget.', { name: p.name })
        : enf('Project {name} has used its budget. She waits: press Go on in the project page to allow 25% more, or raise the budget.', { name: p.name });
  void tellProject(app, p, text, { push: st.level === 'warn' ? en('A project budget is at 80%') : en('A project budget is used up'), tag: `budget-${projectId}` });
  app.events?.publish({ type: 'project', projectId, what: 'budget' });
  return st.level;
}

/**
 * 50: the turn hook. In a chat of a project whose budget is used up she does not start new work: one
 * small call without tools says so (and how to go on), then the turn ends. The owner's own app only.
 */
export function projectBudgetHook(app: AppContext, conv: { projectId?: number | null; partner?: string | null }, opts: { replay?: unknown } = {}): TurnHooks | undefined {
  if (!conv.projectId || conv.partner || opts.replay || app.member || app.demo || app.offRecord || !app.planner) return undefined;
  const projectId = conv.projectId;
  if (!projectById(app, projectId) || !budgetOf(app, projectId)) return undefined;
  let told = false;
  return {
    beforeModelCall(): ModelCallPlan | undefined {
      if (told) return { stop: true };
      let st: BudgetStatus;
      try {
        st = budgetStatus(app, projectId);
      } catch {
        return undefined;
      }
      budgetWarn(app, projectId, st);
      if (st.level !== 'reached') return undefined;
      told = true;
      const how = st.atLimit === 'stop' ? 'The owner set it to stop here: nothing more on this project until they raise the budget.' : 'Ask the owner: they can press Go on in the project page (25% more for this period) or raise the budget.';
      return { noTools: true, noThinking: true, maxTokens: 300, notes: [`This project's budget is used up (${st.reason}). Do not start or continue any work on it. In one or two short sentences tell the owner that, and say: ${how}`] };
    },
  };
}

// ---------------------------------------------------------------- 49: what she is doing now

export interface NowStep {
  kind: 'turn' | 'job' | 'team' | 'card';
  label: string;
  /** The step she is on (plan, team step), or null. */
  step: string | null;
  done: number;
  total: number;
  since: string | null;
  /** Rough minutes left from history, or null when there is nothing to go on. */
  leftMin: number | null;
  conversationId: string | null;
}
export interface NowWait {
  kind: 'approval' | 'card' | 'question' | 'budget';
  text: string;
  conversationId: string | null;
  id?: string;
}
export interface NowStatus {
  projectId: number;
  working: boolean;
  steps: NowStep[];
  /** The one line: what she is on now. */
  current: string | null;
  leftMin: number | null;
  waiting: NowWait[];
  at: string;
}
type ActiveMap = ReadonlyMap<string, { startedAt: string; detail?: string; step?: string; approvals?: ReadonlyMap<string, { approvalId: string; summary: string; name: string }> }>;

const minutes = (ms: number) => Math.max(1, Math.round(ms / 60_000));
const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** How long finished jobs of this workspace usually took (ms), or null. */
function jobMedian(app: AppContext, ws: string | null, kind: string): number | null {
  if (!ws || !hasTable(app, 'jobs')) return null;
  const rows = app.store.db.prepare("SELECT started_at, ended_at FROM jobs WHERE workspace = ? AND kind = ? AND status = 'ok' AND ended_at IS NOT NULL ORDER BY id DESC LIMIT 20").all(ws, kind) as { started_at: string; ended_at: string }[];
  return median(rows.map((r) => Date.parse(r.ended_at) - Date.parse(r.started_at)).filter((n) => n > 0));
}

export function projectNowStatus(app: AppContext, projectId: number, active: ActiveMap = new Map()): NowStatus {
  const p = easeProject(app, projectId);
  const now = app.now().getTime();
  const convs = projectConversations(app, p.id);
  const ids = new Set(convs.map((c) => c.id));
  const title = new Map(convs.map((c) => [c.id, c.title]));
  const steps: NowStep[] = [];
  const waiting: NowWait[] = [];
  for (const [cid, turn] of active) {
    if (!ids.has(cid)) continue;
    for (const a of turn.approvals?.values() ?? []) waiting.push({ kind: 'approval', text: a.summary || a.name, conversationId: cid, id: a.approvalId });
    const plan = workPlanOf(cid);
    const done = plan.filter((i) => i.state === 'done').length;
    const cur = plan.find((i) => i.state === 'doing') ?? plan.find((i) => i.state === 'todo');
    const elapsed = now - Date.parse(turn.startedAt);
    // Rough: the pace so far on this list, times what is left.
    const leftMin = plan.length && done && cur ? minutes((elapsed / done) * (plan.length - done)) : null;
    steps.push({ kind: 'turn', label: title.get(cid) ?? '', step: cur?.text ?? turn.step ?? turn.detail ?? null, done, total: plan.length, since: turn.startedAt, leftMin, conversationId: cid });
  }
  for (const j of app.jobs?.running() ?? []) {
    if (!(ids.has(j.conversationId) || (p.workspace && j.workspace === p.workspace))) continue;
    const med = jobMedian(app, j.workspace, j.kind);
    const elapsed = now - Date.parse(j.startedAt);
    steps.push({ kind: 'job', label: j.label.slice(0, 160), step: null, done: 0, total: 0, since: j.startedAt, leftMin: med && med > elapsed ? minutes(med - elapsed) : null, conversationId: j.conversationId });
  }
  for (const r of app.teamRuns?.list(30) ?? []) {
    if (!ids.has(r.conversationId) || !['running', 'waiting', 'paused'].includes(r.status)) continue;
    const done = r.steps.filter((s) => s.status === 'done' || s.status === 'skipped');
    const cur = r.steps.find((s) => s.status === 'running');
    const took = done.filter((s) => s.startedAt && s.endedAt).map((s) => Date.parse(s.endedAt!) - Date.parse(s.startedAt!));
    const each = took.length ? took.reduce((a, b) => a + b, 0) / took.length : null;
    const left = r.steps.length - done.length;
    steps.push({ kind: 'team', label: r.goal.slice(0, 160), step: cur ? `${cur.role}: ${cur.title}` : null, done: done.length, total: r.steps.length, since: r.createdAt, leftMin: each && left ? minutes(each * left) : null, conversationId: r.conversationId });
    if (r.status === 'waiting') waiting.push({ kind: 'approval', text: r.goal.slice(0, 120), conversationId: r.conversationId });
  }
  for (const c of projectCards(app, p.id)) {
    if (c.work === 'running' || c.work === 'queued') steps.push({ kind: 'card', label: c.title, step: null, done: 0, total: 0, since: null, leftMin: null, conversationId: null });
    if (c.role === 'waiting' || c.ask) waiting.push({ kind: 'card', text: c.ask ? `${c.title}: ${c.ask}` : c.title, conversationId: null, id: String(c.id) });
  }
  try {
    for (const q of getBrief(app, p.id).questions) if (q.status === 'open' && q.blocking) waiting.push({ kind: 'question', text: q.text, conversationId: q.source ?? null, id: q.id });
  } catch {
    /* no brief yet */
  }
  try {
    const st = budgetStatus(app, p.id);
    if (st.level === 'reached') waiting.push({ kind: 'budget', text: st.reason ?? '', conversationId: null });
  } catch {
    /* no budget */
  }
  const first = steps[0];
  const leftKnown = steps.map((s) => s.leftMin).filter((n): n is number => n !== null);
  return {
    projectId: p.id,
    working: steps.length > 0,
    steps: steps.slice(0, 8),
    current: first ? (first.step ? `${first.step}` : first.label) : null,
    leftMin: leftKnown.length ? Math.max(...leftKnown) : null,
    waiting: waiting.slice(0, 12),
    at: app.now().toISOString(),
  };
}

export function nowText(s: NowStatus, name: string): string {
  const lines = [s.working ? `Project ${JSON.stringify(name)}: working now${s.current ? ` on ${JSON.stringify(s.current)}` : ''}${s.leftMin ? `, about ${s.leftMin} min left (rough, from history)` : ''}.` : `Project ${JSON.stringify(name)}: nothing running now.`];
  for (const st of s.steps) lines.push(`- ${st.kind}: ${JSON.stringify(st.label)}${st.step ? `, step ${JSON.stringify(st.step)}` : ''}${st.total ? ` (${st.done} of ${st.total} done)` : ''}${st.leftMin ? `, ~${st.leftMin} min left` : ''}`);
  if (s.waiting.length) lines.push('Waiting on the owner:', ...s.waiting.map((w) => `- ${w.kind}: ${JSON.stringify(w.text)}`));
  return lines.join('\n');
}

// ---------------------------------------------------------------- 53: project health

const VISION = ['kind', 'goal', 'audience', 'mustHave', 'notDoing', 'scope.first', 'constraints'];
export type HealthLevel = 'good' | 'attention' | 'blocked' | 'new';
export interface ProjectHealth {
  projectId: number;
  name: string;
  level: HealthLevel;
  brief: { filled: number; fields: number; unconfirmed: number; empty: boolean };
  questions: { open: number; blocking: number };
  coverage: { doneMeans: number; met: number; failed: number; withTest: number };
  drift: { changes: number; fields: string[]; since: string | null; notDoing: string[] };
  budget: BudgetStatus['level'];
  signoffs: { waiting: number; changes: number };
  feedback: number;
  /** The next best step: an English key for t() with its params (src/i18n.ts, web/i18n/*.json). */
  next: { key: string; params?: Record<string, string | number> };
}

export const HEALTH_LINES = [
  en('Answer the open question: {text}'),
  en('Look at the budget: it is used up'),
  en('A reviewer asked for changes: {title}'),
  en('Write the goal in the brief'),
  en('Say what done means for this project'),
  en('Confirm or correct {n} guesses in the brief'),
  en('The brief changed since the plan: check the to-dos'),
  en('A to-do looks like something the brief says not to do: {title}'),
  en('Look at {n} new feedback items'),
  en('A done-means check failed: {text}'),
  en('Next: {text}'),
  en('Budget is at 80%'),
  en('All clear'),
];

const fold = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const STOP = new Set('the a an and or of to in on for with by is are be it this that no not any from at as do we our your their its into than then'.split(' '));
export const keywords = (s: string): string[] => [...new Set(fold(s).split(' ').filter((w) => w.length > 2 && !STOP.has(w)))];
/** How much two texts share (0–1, by the shorter one's key words). */
export function overlap(a: string, b: string): number {
  const ka = keywords(a);
  const kb = new Set(keywords(b));
  if (!ka.length || !kb.size) return 0;
  const hit = ka.filter((w) => kb.has(w)).length;
  return hit / Math.min(ka.length, kb.size);
}

/** When the plan was last looked at: the newest card change of the project or her latest work plan there. */
function planAt(app: AppContext, p: Project): string | null {
  let at: string | null = null;
  for (const t of app.planner?.tasks({ status: 'all', projectId: p.id }) ?? []) if (!at || t.updatedAt > at) at = t.updatedAt;
  try {
    const convs = projectConversations(app, p.id).map((c) => c.id);
    if (convs.length) {
      const r = app.store.db.prepare(`SELECT MAX(created_at) AS at FROM messages WHERE role = 'tool' AND conversation_id IN (${convs.map(() => '?').join(',')}) AND json_extract(meta, '$.name') = 'work_plan'`).get(...convs) as { at: string | null } | undefined;
      if (r?.at && (!at || r.at > at)) at = r.at;
    }
  } catch {
    /* an older messages table */
  }
  return at;
}

export function projectHealth(app: AppContext, projectId: number, extra: { signoffs?: { waiting: number; changes: number; title?: string }; feedback?: number } = {}): ProjectHealth {
  const p = easeProject(app, projectId);
  let brief: ProjectBrief | undefined;
  try {
    brief = getBrief(app, p.id);
  } catch {
    brief = undefined;
  }
  const s = brief ? briefStats(brief) : undefined;
  const empty = !brief || brief.version === 0;
  const blockingQ = brief?.questions.find((q) => q.status === 'open' && q.blocking);
  const failedDm = brief?.doneMeans.find((d) => d.status === 'failed');
  const since = brief && !empty ? planAt(app, p) : null;
  const vision = since && brief ? briefHistory(app, p.id, { since, limit: 200 }).filter((c) => VISION.includes(c.field) || c.field.startsWith('doneMeans.')) : [];
  const fields = [...new Set(vision.map((c) => c.field.split('.')[0]))];
  const open = projectCards(app, p.id);
  const notDoing = brief ? open.filter((c) => brief!.notDoing.some((n) => overlap(c.title, n) >= 0.75)).map((c) => c.title).slice(0, 5) : [];
  let budget: BudgetStatus['level'] = 'none';
  try {
    budget = budgetStatus(app, p.id).level;
  } catch {
    budget = 'none';
  }
  const sign = extra.signoffs ?? { waiting: 0, changes: 0 };
  const feedback = extra.feedback ?? 0;
  const dm = brief?.doneMeans ?? [];
  let next: ProjectHealth['next'];
  if (blockingQ) next = { key: 'Answer the open question: {text}', params: { text: blockingQ.text.slice(0, 120) } };
  else if (budget === 'reached') next = { key: 'Look at the budget: it is used up' };
  else if (sign.changes) next = { key: 'A reviewer asked for changes: {title}', params: { title: (sign.title ?? '').slice(0, 120) } };
  else if (failedDm) next = { key: 'A done-means check failed: {text}', params: { text: (failedDm.feature ? `${failedDm.feature}: ` : '') + failedDm.text.slice(0, 120) } };
  else if (notDoing.length) next = { key: 'A to-do looks like something the brief says not to do: {title}', params: { title: notDoing[0].slice(0, 120) } };
  else if (vision.length) next = { key: 'The brief changed since the plan: check the to-dos' };
  else if (!brief?.goal) next = { key: 'Write the goal in the brief' };
  else if (!dm.length) next = { key: 'Say what done means for this project' };
  else if (s && s.unconfirmedAssumptions) next = { key: 'Confirm or correct {n} guesses in the brief', params: { n: s.unconfirmedAssumptions } };
  else if (feedback) next = { key: 'Look at {n} new feedback items', params: { n: feedback } };
  else if (budget === 'warn') next = { key: 'Budget is at 80%' };
  else {
    const step = nextStepOf(app, p.id);
    next = step ? { key: 'Next: {text}', params: { text: step.text.slice(0, 120) } } : { key: 'All clear' };
  }
  const level: HealthLevel = blockingQ || budget === 'reached' || sign.changes ? 'blocked' : empty && !open.length ? 'new' : failedDm || notDoing.length || vision.length || budget === 'warn' || !brief?.goal || (s?.unconfirmedAssumptions ?? 0) > 0 || feedback ? 'attention' : 'good';
  return {
    projectId: p.id,
    name: p.name,
    level,
    brief: { filled: s?.filled ?? 0, fields: s?.fields ?? 10, unconfirmed: s?.unconfirmedAssumptions ?? 0, empty },
    questions: { open: s?.openQuestions ?? 0, blocking: s?.blockingQuestions ?? 0 },
    coverage: { doneMeans: dm.length, met: dm.filter((d) => d.status === 'met').length, failed: dm.filter((d) => d.status === 'failed').length, withTest: dm.filter((d) => d.test).length },
    drift: { changes: vision.length, fields, since, notDoing },
    budget,
    signoffs: { waiting: sign.waiting, changes: sign.changes },
    feedback,
    next,
  };
}

/** Her words for the health line (English; the app words the same facts through t()). */
export function healthText(h: ProjectHealth): string {
  const fill = (key: string, params: Record<string, string | number> = {}) => key.replace(/\{(\w+)\}/g, (_m, k: string) => String(params[k] ?? ''));
  const parts = [
    `brief ${h.brief.filled}/${h.brief.fields} filled${h.brief.unconfirmed ? `, ${h.brief.unconfirmed} unconfirmed guesses` : ''}`,
    `${h.questions.open} open questions${h.questions.blocking ? ` (${h.questions.blocking} blocking)` : ''}`,
    h.coverage.doneMeans ? `done means ${h.coverage.met}/${h.coverage.doneMeans} met, ${h.coverage.withTest} with a test` : 'no done means yet',
    h.drift.changes ? `${h.drift.changes} vision changes since the plan (${h.drift.fields.join(', ')})` : 'no drift',
    h.budget === 'none' ? 'no budget' : `budget ${h.budget}`,
  ];
  if (h.signoffs.waiting || h.signoffs.changes) parts.push(`sign-offs: ${h.signoffs.waiting} waiting, ${h.signoffs.changes} asked for changes`);
  if (h.feedback) parts.push(`${h.feedback} new feedback`);
  return `${h.name} [${h.level}]: ${parts.join(' · ')}. Next best step: ${fill(h.next.key, h.next.params)}.`;
}

// ---------------------------------------------------------------- What's next

/** Other parts of this group add their counts here (sign-offs, feedback), so health needs no import cycle. */
type HealthExtra = (app: AppContext, projectId: number) => { signoffs?: { waiting: number; changes: number; title?: string }; feedback?: number };
const EXTRAS = new Set<HealthExtra>();
export function addHealthExtra(fn: HealthExtra): void {
  EXTRAS.add(fn);
}
export function healthExtras(app: AppContext, projectId: number): Parameters<typeof projectHealth>[2] {
  const out: NonNullable<Parameters<typeof projectHealth>[2]> = {};
  for (const fn of EXTRAS) {
    try {
      Object.assign(out, fn(app, projectId));
    } catch {
      /* a part that fails is left out */
    }
  }
  return out;
}
export function healthOf(app: AppContext, projectId: number): ProjectHealth {
  return projectHealth(app, projectId, healthExtras(app, projectId));
}
/** Every active project of the owner (the sidebar dots). */
export function allHealth(app: AppContext): ProjectHealth[] {
  return (app.planner?.projects() ?? []).filter((p) => !p.builtin).map((p) => healthOf(app, p.id));
}

/** 53: a project that is blocked on the owner comes up in What's next (and the phone's Now card). */
export function projectNextSource(app: AppContext): NextItem[] | undefined {
  if (app.member || app.demo || app.offRecord || !app.planner) return undefined;
  const out: NextItem[] = [];
  for (const h of allHealth(app)) if (h.level === 'blocked') out.push({ kind: 'project', title: h.name, why: h.next, start: { action: 'open', view: 'waiting' } });
  return out.slice(0, 2);
}
addNextSource(projectNextSource);
