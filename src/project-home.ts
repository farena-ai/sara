// T207 (owner, 2026-12-02) item 1: the project home. One page per coding project (a Planner project
// with a workspace): a status line, its open to-dos (the project's board cards), the latest check and
// test results (src/diagnostics.ts, goal checks), branches and recent commits (git in the workspace,
// read only), what she is doing now (running jobs, runs and turns) and a next step (hers or the
// owner's, stored and editable). Everything is read from the stores that own the data; nothing is
// copied. Owner only: the routes and tools refuse household members and the demo.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from './chat.ts';
import { boardFor, type BoardStore } from './board.ts';
import { checksDb } from './diagnostics.ts';
import { defineSchema, ensureSchema } from './db-schema.ts';
import type { Project } from './planner.ts';
import { GIT_SAFE } from './tools/coding.ts';
import { workspaceDir, workspacesBase } from './tools/workspace.ts';

// ---------------------------------------------------------------- settings (one small file)

export interface ProjectHomePrefs {
  /** Item 2: the dev log as a message each morning (opt-in). */
  devlogMorning: boolean;
  /** Local "HH:MM". */
  devlogTime: string;
  /** Item 2: let her model word the dev log in a few sentences (the facts stay as they are). */
  devlogWords: boolean;
  /** Item 9: time in a project's coding chats becomes time entries (off by default: it writes to his time sheet). */
  autoTime: boolean;
  /** When automatic time was turned on (chats before that are never counted). */
  autoTimeSince?: string;
  /** The latest morning slot she looked at (a local date). */
  slot?: string;
}
export const PROJECT_HOME_DEFAULTS: ProjectHomePrefs = { devlogMorning: false, devlogTime: '08:30', devlogWords: false, autoTime: false };
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const prefsFile = (app: Pick<AppContext, 'dataDir'>) => join(app.dataDir, 'project-home.json');

export function projectHomePrefs(app: Pick<AppContext, 'dataDir'>): ProjectHomePrefs {
  let s: Partial<ProjectHomePrefs> = {};
  try {
    if (existsSync(prefsFile(app))) s = JSON.parse(readFileSync(prefsFile(app), 'utf8')) as Partial<ProjectHomePrefs>;
  } catch {
    s = {};
  }
  return {
    devlogMorning: s.devlogMorning === true,
    devlogTime: typeof s.devlogTime === 'string' && TIME_RE.test(s.devlogTime) ? s.devlogTime : PROJECT_HOME_DEFAULTS.devlogTime,
    devlogWords: s.devlogWords === true,
    autoTime: s.autoTime === true,
    ...(typeof s.autoTimeSince === 'string' ? { autoTimeSince: s.autoTimeSince } : {}),
    ...(typeof s.slot === 'string' ? { slot: s.slot } : {}),
  };
}

function writePrefs(app: Pick<AppContext, 'dataDir'>, p: ProjectHomePrefs): void {
  const tmp = `${prefsFile(app)}.tmp`;
  writeFileSync(tmp, JSON.stringify(p, null, 1));
  renameSync(tmp, prefsFile(app));
}

/** Saves the switches the page sends (anything else is ignored). Turning automatic time on starts counting now. */
export function saveProjectHomePrefs(app: Pick<AppContext, 'dataDir' | 'now'>, patch: Record<string, unknown>): ProjectHomePrefs {
  const p = projectHomePrefs(app);
  if (typeof patch.devlogMorning === 'boolean') p.devlogMorning = patch.devlogMorning;
  if (typeof patch.devlogWords === 'boolean') p.devlogWords = patch.devlogWords;
  if (typeof patch.devlogTime === 'string') {
    if (!TIME_RE.test(patch.devlogTime)) throw new Error('Give the time as HH:MM, like 08:30.');
    p.devlogTime = patch.devlogTime;
  }
  if (typeof patch.autoTime === 'boolean') {
    if (patch.autoTime && !p.autoTime) p.autoTimeSince = app.now().toISOString();
    p.autoTime = patch.autoTime;
  }
  writePrefs(app, p);
  return projectHomePrefs(app);
}

/** The morning slot is remembered here (src/dev-log.ts). */
export function setDevlogSlot(app: Pick<AppContext, 'dataDir'>, slot: string): void {
  writePrefs(app, { ...projectHomePrefs(app), slot });
}

// ---------------------------------------------------------------- the tables

/** D1: the next step per project and the automatic time records (src/project-time.ts). */
export const PROJECT_HOME_SCHEMA = defineSchema('project-home', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS project_next (
    project_id INTEGER PRIMARY KEY, text TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS project_time_auto (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, entry_id INTEGER,
    start TEXT NOT NULL, end TEXT NOT NULL, state TEXT NOT NULL, conversations TEXT NOT NULL, at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS project_time_auto_project ON project_time_auto(project_id, start);
  CREATE TABLE IF NOT EXISTS project_time_cursor (project_id INTEGER PRIMARY KEY, through TEXT NOT NULL);`);
});
export const homeDb = (app: Pick<AppContext, 'store'>) => {
  ensureSchema(app.store.db, PROJECT_HOME_SCHEMA);
  return app.store.db;
};

// ---------------------------------------------------------------- which projects

/** The owner's own app (never a household member's space, an off-the-record twin or the demo). */
export const ownerOnly = (app: Pick<AppContext, 'member' | 'demo' | 'offRecord'>): boolean => !app.member && !app.demo && !app.offRecord;

/** Coding projects: the owner's active, non-channel Planner projects with a workspace. */
export function codingProjects(app: AppContext): Project[] {
  return (app.planner?.projects() ?? []).filter((p) => !p.builtin && Boolean(p.workspace));
}

export function projectById(app: AppContext, id: number): Project | undefined {
  return app.planner?.projects(true).find((p) => p.id === id && !p.builtin);
}

/** A project's workspace folder on this computer (undefined: no workspace or a bad name). */
export function projectDir(app: AppContext, p: Pick<Project, 'workspace'>): string | undefined {
  if (!p.workspace) return undefined;
  try {
    return workspaceDir(workspacesBase(app), p.workspace);
  } catch {
    return undefined;
  }
}

/** The project's conversations (its own chats, never private or someone else's). */
export function projectConversations(app: AppContext, projectId: number) {
  return app.store.listConversations().filter((c) => c.projectId === projectId && !c.private && !c.partner);
}

// ---------------------------------------------------------------- git (read only)

export interface Commit {
  sha: string;
  at: string;
  author: string;
  subject: string;
}
export interface GitFacts {
  branch: string | null;
  branches: { name: string; at: string; current: boolean }[];
  commits: Commit[];
  /** Files changed and not committed. */
  dirty: number;
}
/** Reads git in a folder; `since`/`until` (ISO) ask for every branch's commits in that range. Tests stand in. */
export type GitReader = (dir: string, o?: { since?: string; until?: string; max?: number }) => Promise<GitFacts | undefined>;

const gitRun = (dir: string, args: string[]): Promise<string | undefined> =>
  new Promise((resolve) => {
    // No owner OK for these, so the repository's own settings may not make git run programs (GIT_SAFE).
    execFile('git', [...GIT_SAFE, '-C', dir, ...args], { timeout: 5000, windowsHide: true, maxBuffer: 1_000_000 }, (err, out) => resolve(err ? undefined : String(out)));
  });

const same = (a: string, b: string): boolean => {
  try {
    return realpathSync(a).toLowerCase() === realpathSync(b).toLowerCase();
  } catch {
    return false;
  }
};

const parseCommits = (out: string | undefined): Commit[] =>
  (out ?? '')
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [sha = '', at = '', author = '', ...rest] = l.split('\t');
      return { sha, at: Number.isNaN(Date.parse(at)) ? at : new Date(at).toISOString(), author: author.slice(0, 80), subject: rest.join('\t').slice(0, 200) };
    })
    .filter((c) => c.sha);

export const readGit: GitReader = async (dir, o = {}) => {
  if (!existsSync(dir)) return undefined;
  // Only the workspace's own repository: a workspace inside another checkout is not a repository of its own.
  const top = (await gitRun(dir, ['rev-parse', '--show-toplevel']))?.trim();
  if (!top || !same(top, dir)) return undefined;
  const fmt = '--format=%h%x09%cI%x09%an%x09%s';
  const range = o.since ? ['--all', `--since=${o.since}`, ...(o.until ? [`--until=${o.until}`] : [])] : [];
  const [head, refs, log, status] = await Promise.all([
    gitRun(dir, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
    gitRun(dir, ['for-each-ref', '--sort=-committerdate', '--count=8', '--format=%(refname:short)%09%(committerdate:iso-strict)%09%(HEAD)', 'refs/heads']),
    gitRun(dir, ['--no-pager', 'log', '-n', String(o.max ?? 8), ...range, fmt]),
    gitRun(dir, ['status', '--porcelain']),
  ]);
  const branches = (refs ?? '')
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [name = '', at = '', cur = ''] = l.split('\t');
      return { name, at: Number.isNaN(Date.parse(at)) ? at : new Date(at).toISOString(), current: cur.trim() === '*' };
    });
  return { branch: head?.trim() || null, branches, commits: parseCommits(log), dirty: (status ?? '').split('\n').filter(Boolean).length };
};

// ---------------------------------------------------------------- the next step

export interface NextStep {
  text: string;
  /** 'sara' (her suggestion), 'me' (the owner wrote it) or 'checkpoint' (from her latest project checkpoint). */
  by: 'sara' | 'me' | 'checkpoint';
  at: string;
}

export function nextStepOf(app: AppContext, projectId: number): NextStep | undefined {
  const r = homeDb(app).prepare('SELECT text, by, at FROM project_next WHERE project_id = ?').get(projectId) as { text: string; by: string; at: string } | undefined;
  if (r) return { text: r.text, by: r.by === 'me' ? 'me' : 'sara', at: r.at };
  // Her latest checkpoint of the workspace (root project) holds next steps she wrote; the first one is offered.
  const p = projectById(app, projectId);
  if (!p?.workspace) return undefined;
  try {
    const cp = app.store.db.prepare("SELECT next_steps, created_at FROM project_checkpoints WHERE workspace = ? AND path = '.' ORDER BY id DESC LIMIT 1").get(p.workspace) as { next_steps: string; created_at: string } | undefined;
    const first = cp ? (JSON.parse(cp.next_steps) as string[])[0] : undefined;
    return first ? { text: first, by: 'checkpoint', at: cp!.created_at } : undefined;
  } catch {
    return undefined; // no checkpoints table yet
  }
}

/** Sets (or with an empty text clears) the project's next step. */
export function setNextStep(app: AppContext, projectId: number, text: string, by: 'sara' | 'me'): NextStep | undefined {
  if (!projectById(app, projectId)) throw new Error('No such project.');
  const clean = String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean.length > 300) throw new Error('Keep the next step under 300 characters.');
  const db = homeDb(app);
  if (!clean) {
    db.prepare('DELETE FROM project_next WHERE project_id = ?').run(projectId);
    return nextStepOf(app, projectId);
  }
  const at = app.now().toISOString();
  db.prepare('INSERT INTO project_next (project_id, text, by, at) VALUES (?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET text = excluded.text, by = excluded.by, at = excluded.at').run(projectId, clean, by, at);
  return { text: clean, by, at };
}

// ---------------------------------------------------------------- the home

export interface HomeCard {
  id: number;
  title: string;
  role: string;
  column: string;
  dueAt: string | null;
  /** Her work on it now (running, waiting, question…). */
  work: string | null;
  /** Why it waits on him (the card's question). */
  ask: string | null;
}
export interface HomeCheck {
  name: string;
  state: string;
  errors: number;
  at: string;
  kind: 'check' | 'goal';
}
export interface HomeNow {
  kind: 'job' | 'run' | 'turn' | 'card';
  label: string;
  since: string;
  conversationId: string | null;
}
export interface ProjectHome {
  project: { id: number; name: string; workspace: string | null; description: string };
  status: { state: 'working' | 'blocked' | 'failing' | 'quiet' | 'idle'; open: number; doing: number; waiting: number; failing: number; running: number; lastCommitAt: string | null; lastActiveAt: string | null; dirty: number };
  todos: HomeCard[];
  checks: HomeCheck[];
  git: GitFacts | null;
  now: HomeNow[];
  next: NextStep | null;
  conversations: { id: string; title: string; updatedAt: string }[];
}

const hasTable = (app: AppContext, name: string): boolean => Boolean(app.store.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

export const boardOf = (app: AppContext): BoardStore | undefined => app.board ?? (app.planner ? boardFor(app.planner) : undefined);

/** The project's cards that are not done, Doing and Waiting first. */
export function projectCards(app: AppContext, projectId: number): HomeCard[] {
  const board = boardOf(app);
  if (!board) return [];
  const view = board.view(board.forProject(projectId).id);
  if (!view) return [];
  const col = new Map(view.columns.map((c) => [c.id, c]));
  const rank: Record<string, number> = { doing: 0, waiting: 1, todo: 2, other: 3 };
  return view.cards
    .filter((c) => col.get(c.columnId)?.role !== 'done' && c.status !== 'done')
    .map((c) => ({ id: c.id, title: c.title, role: col.get(c.columnId)?.role ?? 'todo', column: col.get(c.columnId)?.name ?? '', dueAt: c.dueAt, work: c.work && !['done', 'stopped'].includes(c.work.state) ? c.work.state : null, ask: c.work?.ask?.text ?? null }))
    .sort((a, b) => (rank[a.role] ?? 3) - (rank[b.role] ?? 3));
}

/** The latest result of each checker of the workspace, then its goal checks (newest first, at most 6). */
export function projectChecks(app: AppContext, p: Project, limit = 6): HomeCheck[] {
  if (!p.workspace) return [];
  const out: HomeCheck[] = [];
  const seen = new Set<string>();
  try {
    // Newest first by when they ran (the latest result per checker decides).
    for (const r of checksDb(app).runs(p.workspace, undefined, 40).sort((x, y) => (x.startedAt < y.startedAt ? 1 : x.startedAt > y.startedAt ? -1 : y.id - x.id))) {
      const key = `${r.project}:${r.checker}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name: r.project === '.' ? r.checker : `${r.checker} (${r.project})`, state: r.state, errors: r.errors + r.otherErrors, at: r.startedAt, kind: 'check' });
    }
  } catch {
    /* no checks database yet */
  }
  if (hasTable(app, 'goal_checks') && hasTable(app, 'chat_goals')) {
    const convs = new Set(app.store.listConversations().filter((c) => c.workspace === p.workspace && !c.private && !c.partner).map((c) => c.id));
    const rows = app.store.db.prepare('SELECT gc.kind, gc.ok, gc.failed, gc.at, g.conversation_id AS cid FROM goal_checks gc JOIN chat_goals g ON g.id = gc.goal_id WHERE gc.id IN (SELECT MAX(id) FROM goal_checks GROUP BY goal_id) ORDER BY gc.id DESC LIMIT 30').all() as { kind: string; ok: number; failed: number | null; at: string; cid: string }[];
    for (const r of rows) if (convs.has(r.cid)) out.push({ name: `goal ${r.kind}`, state: r.ok ? 'ok' : 'errors', errors: r.ok ? 0 : (r.failed ?? 1), at: r.at, kind: 'goal' });
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, limit);
}

const FAILING = new Set(['errors', 'broken', 'timeout']);

/** What she is doing now in the project: running jobs in its workspace, runs and turns in its chats, cards she works. */
export function projectNow(app: AppContext, p: Project, activeTurns: ReadonlyMap<string, { startedAt: string; detail?: string }> = new Map()): HomeNow[] {
  const convs = projectConversations(app, p.id);
  const ids = new Set(convs.map((c) => c.id));
  const title = new Map(convs.map((c) => [c.id, c.title]));
  const out: HomeNow[] = [];
  const jobs = app.jobs?.running() ?? [];
  for (const j of jobs) if (j.workspace === p.workspace || ids.has(j.conversationId)) out.push({ kind: 'job', label: j.label.slice(0, 160), since: j.startedAt, conversationId: j.conversationId });
  if (!app.jobs && hasTable(app, 'jobs') && p.workspace) {
    for (const r of app.store.db.prepare("SELECT conversation_id, label, started_at FROM jobs WHERE status = 'running' AND workspace = ? ORDER BY id DESC LIMIT 5").all(p.workspace) as { conversation_id: string; label: string; started_at: string }[]) out.push({ kind: 'job', label: r.label.slice(0, 160), since: r.started_at, conversationId: r.conversation_id });
  }
  for (const [cid, turn] of activeTurns) if (ids.has(cid)) out.push({ kind: 'turn', label: title.get(cid) ?? '', since: turn.startedAt, conversationId: cid });
  if (hasTable(app, 'runs') && ids.size) {
    const rows = app.store.db.prepare(`SELECT conversation_id, title, started_at FROM runs WHERE status = 'running' AND conversation_id IN (${[...ids].map(() => '?').join(',')}) ORDER BY id DESC LIMIT 5`).all(...ids) as { conversation_id: string; title: string; started_at: string }[];
    for (const r of rows) if (!out.some((o) => o.conversationId === r.conversation_id && o.kind === 'turn')) out.push({ kind: 'run', label: r.title || title.get(r.conversation_id) || '', since: r.started_at, conversationId: r.conversation_id });
  }
  for (const c of projectCards(app, p.id)) if (c.work === 'running' || c.work === 'queued') out.push({ kind: 'card', label: c.title, since: '', conversationId: null });
  return out.slice(0, 8);
}

/** The whole home of one project. `git` reads the workspace (tests stand in). */
export async function projectHome(app: AppContext, projectId: number, deps: { git?: GitReader; active?: ReadonlyMap<string, { startedAt: string; detail?: string }> } = {}): Promise<ProjectHome> {
  const p = projectById(app, projectId);
  if (!p) throw new Error('No such project.');
  const dir = projectDir(app, p);
  const git = dir ? ((await (deps.git ?? readGit)(dir).catch(() => undefined)) ?? null) : null;
  if (git) for (const c of git.commits) c.subject = app.redactor.redact(c.subject);
  const todos = projectCards(app, p.id);
  const checks = projectChecks(app, p);
  const now = projectNow(app, p, deps.active);
  const convs = projectConversations(app, p.id).filter((c) => !c.archivedAt).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  // The latest result per name decides "failing".
  const latest = new Map<string, HomeCheck>();
  for (const c of checks) if (!latest.has(c.name)) latest.set(c.name, c);
  const failing = [...latest.values()].filter((c) => FAILING.has(c.state)).length;
  const doing = todos.filter((c) => c.role === 'doing').length;
  const waiting = todos.filter((c) => c.role === 'waiting').length;
  const lastCommitAt = git?.commits[0]?.at ?? null;
  const lastActiveAt = convs[0]?.updatedAt ?? null;
  const state = now.length ? 'working' : waiting ? 'blocked' : failing ? 'failing' : doing || todos.length ? 'quiet' : 'idle';
  return {
    project: { id: p.id, name: p.name, workspace: p.workspace, description: p.description ?? '' },
    status: { state, open: todos.length, doing, waiting, failing, running: now.length, lastCommitAt, lastActiveAt, dirty: git?.dirty ?? 0 },
    todos: todos.slice(0, 12),
    checks,
    git,
    now,
    next: nextStepOf(app, p.id) ?? null,
    conversations: convs.slice(0, 5).map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt })),
  };
}

const ago = (iso: string | null, now: Date): string => {
  if (!iso) return 'never';
  const min = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60_000));
  return min < 60 ? `${min} min ago` : min < 48 * 60 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} days ago`;
};

/** The English status line (her tool and chat; the web app words the same facts through t()). */
export function statusText(h: ProjectHome, now: Date): string {
  const s = h.status;
  const parts = [
    s.running ? `working now (${s.running})` : '',
    s.doing ? `${s.doing} doing` : '',
    s.waiting ? `${s.waiting} waiting on you` : '',
    `${s.open} open to-do${s.open === 1 ? '' : 's'}`,
    s.failing ? `${s.failing} failing check${s.failing === 1 ? '' : 's'}` : h.checks.length ? 'checks passing' : '',
    h.git ? `last commit ${ago(s.lastCommitAt, now)}${s.dirty ? `, ${s.dirty} uncommitted file${s.dirty === 1 ? '' : 's'}` : ''}` : '',
  ].filter(Boolean);
  return parts.join(' · ');
}

/** The home as text for her (the project_home tool). Titles and subjects are the owner's own data, quoted. */
export function projectHomeText(h: ProjectHome, now: Date): string {
  const q = (s: string) => JSON.stringify(s);
  const lines = [`Project ${q(h.project.name)} (workspace ${h.project.workspace ?? 'none'}): ${statusText(h, now)}.`];
  if (h.next) lines.push(`Next step (${h.next.by === 'me' ? 'set by the owner' : h.next.by === 'checkpoint' ? 'from your checkpoint' : 'your suggestion'}): ${q(h.next.text)}`);
  else lines.push('No next step is set yet. Suggest one with project_home action "set_next".');
  if (h.todos.length) lines.push('Open to-dos:', ...h.todos.slice(0, 8).map((c) => `- #${c.id} ${q(c.title)} [${c.column || c.role}]${c.ask ? ` waiting: ${q(c.ask)}` : ''}`));
  if (h.checks.length) lines.push('Latest checks:', ...h.checks.map((c) => `- ${c.name}: ${c.state}${c.errors ? ` (${c.errors} errors)` : ''}, ${ago(c.at, now)}`));
  if (h.git) {
    lines.push(`Branch: ${h.git.branch ?? '(detached)'}; branches: ${h.git.branches.map((b) => b.name).join(', ') || 'none'}`);
    if (h.git.commits.length) lines.push('Recent commits:', ...h.git.commits.slice(0, 5).map((c) => `- ${c.sha} ${q(c.subject)} (${ago(c.at, now)})`));
  }
  if (h.now.length) lines.push('Running now:', ...h.now.map((n) => `- ${n.kind}: ${q(n.label)}`));
  return lines.join('\n');
}
