// T207 item 25 (docs/TODO_SYNC.md): the four services the Planner's to-dos sync with, each behind the
// same small interface (src/todo-sync.ts does the syncing). Official APIs only:
//   Todoist  https://api.todoist.com/api/v1 (the unified API v1; REST v2 is retired), Bearer token
//   Notion   https://api.notion.com/v1 with Notion-Version 2025-09-03 (databases hold data sources)
//   Linear   https://api.linear.app/graphql, a personal API key sent as the Authorization header as is
//   Obsidian a vault folder on this computer: Markdown "- [ ]" lines (Tasks plugin dates kept)
// Nothing here runs by itself: src/todo-sync.ts calls these only after the owner's OK.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { writeFileAtomic } from './fs-util.ts';
import { en, enf } from './i18n.ts';
import type { Priority } from './planner.ts';

export const SYNC_SERVICES = ['todoist', 'notion', 'obsidian', 'linear'] as const;
export type SyncService = (typeof SYNC_SERVICES)[number];
export const SERVICE_NAMES: Record<SyncService, string> = { todoist: 'Todoist', notion: 'Notion', obsidian: 'Obsidian', linear: 'Linear' };

/** One to-do as a service has it. `due`: 'YYYY-MM-DD' (a day) or an ISO instant (a time). */
export interface RemoteItem {
  id: string;
  title: string;
  notes: string;
  done: boolean;
  due: string | null;
  priority: Priority;
  /** When it last changed there (ISO). */
  updatedAt: string;
}
/** What is written to a service. */
export type ItemFields = Omit<RemoteItem, 'id' | 'updatedAt'>;

export interface Adapter {
  readonly service: SyncService;
  /** Which fields the service keeps (the others are left alone on both sides). */
  readonly keeps: { notes: boolean; priority: boolean; time: boolean };
  /** list() holds every item there is (one missing from it is gone; no get() needed). */
  readonly listsAll: boolean;
  /** Checks the key and the target; a short line naming the account or place. */
  check(): Promise<string>;
  /** Everything in scope: open items, and done ones where the service lists them. */
  list(): Promise<RemoteItem[]>;
  /** One item that was not in the list (done or moved); null when it is gone. */
  get(id: string): Promise<RemoteItem | null>;
  create(f: ItemFields): Promise<RemoteItem>;
  update(id: string, f: ItemFields, before: RemoteItem): Promise<RemoteItem>;
  /** Obsidian: give an unlinked line its own tag before it is linked (the others keep their ids). */
  claim?(item: RemoteItem): Promise<RemoteItem>;
}

export class SyncError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
export interface AdapterDeps {
  fetch: FetchLike;
  /** API addresses (tests point them at fake local servers). */
  base: string;
  timeZone: () => string | undefined;
}

const TIMEOUT_MS = 20_000;
const MAX_PAGES = 20;

async function call<T>(d: AdapterDeps, name: string, path: string, init: RequestInit & { json?: unknown } = {}, headers: Record<string, string> = {}): Promise<T> {
  let res: Response;
  try {
    res = await d.fetch(`${d.base}${path}`, {
      method: init.method ?? 'GET',
      headers: { accept: 'application/json', ...(init.json !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new SyncError(enf('{name} can’t be reached ({why}).', { name, why: (err as Error).message }), 502);
  }
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new SyncError(enf('{name} refused the key. Check it and save it again.', { name }), 400);
  if (res.status === 404) throw new SyncError(enf('{name} says not found.', { name }), 404);
  if (res.status === 429) throw new SyncError(enf('{name} asks to slow down. She tries again later.', { name }), 429);
  if (!res.ok) throw new SyncError(enf('{name} answered {status}.', { name, status: res.status }), 502);
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new SyncError(enf('{name} sent something that isn’t JSON.', { name }), 502);
  }
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A time without a zone ("2026-12-05T15:00:00", floating) as an instant in the owner's zone. */
function floating(s: string, tz?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s);
  if (!m) return s;
  // Local wall time to UTC without importing the planner's helpers at load (they are pure, though).
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const off = (at: number) => {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(at));
    const g = (t: string) => Number(p.find((x) => x.type === t)?.value);
    return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour') % 24, g('minute'), g('second')) - Math.floor(at / 1000) * 1000;
  };
  let t = guess - off(guess);
  t = guess - off(t);
  return new Date(t).toISOString();
}
/** A service's due value as 'YYYY-MM-DD' or an ISO instant (minute precision). */
export function normDue(v: unknown, tz?: string): string | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const s = v.trim();
  if (DAY.test(s)) return s;
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s : floating(s, tz);
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return new Date(Math.floor(t / 60_000) * 60_000).toISOString();
}
const dayOf = (due: string | null): string | null => (due ? due.slice(0, 10) : null);

// ------------------------------------------------------------------------------------------ Todoist

interface TodoistTask {
  id: string;
  content: string;
  description?: string;
  checked?: boolean;
  is_deleted?: boolean;
  priority?: number;
  due?: { date?: string; timezone?: string | null } | null;
  updated_at?: string | null;
  added_at?: string | null;
}

/** Todoist's priority (4 = urgent … 1 = normal) as the Planner's. */
const todoistPriority = (p?: number): Priority => (p && p >= 3 ? 'high' : 'normal');
const toTodoistPriority = (p: Priority): number => (p === 'high' ? 4 : 1);

export function todoistAdapter(key: string, d: AdapterDeps): Adapter {
  const H = { authorization: `Bearer ${key}` };
  const api = <T>(path: string, init: RequestInit & { json?: unknown } = {}) => call<T>(d, 'Todoist', `/api/v1${path}`, init, H);
  const item = (t: TodoistTask): RemoteItem => ({
    id: String(t.id),
    title: String(t.content ?? '').trim(),
    notes: String(t.description ?? ''),
    done: t.checked === true,
    due: normDue(t.due?.date, t.due?.timezone ?? d.timeZone()),
    priority: todoistPriority(t.priority),
    updatedAt: t.updated_at ?? t.added_at ?? new Date(0).toISOString(),
  });
  const dueBody = (due: string | null) => (due === null ? { due_string: 'no date' } : DAY.test(due) ? { due_date: due } : { due_datetime: due });
  return {
    service: 'todoist',
    keeps: { notes: true, priority: true, time: true },
    listsAll: false,
    async check() {
      const r = await api<{ results: unknown[] }>('/projects?limit=1');
      if (!r || !Array.isArray(r.results)) throw new SyncError(en('Todoist answered in a way she doesn’t know.'), 502);
      return 'Todoist';
    },
    async list() {
      const out: RemoteItem[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < MAX_PAGES; i++) {
        const page: { results: TodoistTask[]; next_cursor: string | null } = await api(`/tasks?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
        for (const t of page.results ?? []) if (!t.is_deleted) out.push(item(t));
        cursor = page.next_cursor;
        if (!cursor) break;
      }
      return out;
    },
    async get(id) {
      try {
        const t = await api<TodoistTask>(`/tasks/${encodeURIComponent(id)}`);
        return t && !t.is_deleted ? item(t) : null;
      } catch (err) {
        if (err instanceof SyncError && err.status === 404) return null;
        throw err;
      }
    },
    async create(f) {
      const t = await api<TodoistTask>('/tasks', { method: 'POST', json: { content: f.title, description: f.notes, priority: toTodoistPriority(f.priority), ...(f.due ? dueBody(f.due) : {}) } });
      if (f.done) {
        await api(`/tasks/${encodeURIComponent(t.id)}/close`, { method: 'POST' });
        return { ...item(t), done: true };
      }
      return item(t);
    },
    async update(id, f, before) {
      const body: Record<string, unknown> = {};
      if (f.title !== before.title) body.content = f.title;
      if (f.notes !== before.notes) body.description = f.notes;
      if (f.priority !== before.priority) body.priority = toTodoistPriority(f.priority);
      if (f.due !== before.due) Object.assign(body, dueBody(f.due));
      let t: RemoteItem = before;
      if (Object.keys(body).length) t = item(await api<TodoistTask>(`/tasks/${encodeURIComponent(id)}`, { method: 'POST', json: body }));
      if (f.done !== before.done) {
        await api(`/tasks/${encodeURIComponent(id)}/${f.done ? 'close' : 'reopen'}`, { method: 'POST' });
        t = { ...t, done: f.done };
      }
      return { ...t, title: f.title, notes: f.notes, due: f.due, priority: Object.keys(body).length ? t.priority : before.priority };
    },
  };
}

// ------------------------------------------------------------------------------------------- Notion

export const NOTION_VERSION = '2025-09-03';
interface NotionProp {
  id?: string;
  type: string;
  name?: string;
  status?: { options?: { id: string; name: string }[]; groups?: { name: string; option_ids: string[] }[] };
}
interface NotionPage {
  id: string;
  last_edited_time?: string;
  archived?: boolean;
  in_trash?: boolean;
  properties?: Record<string, Record<string, unknown> & { type?: string }>;
}
/** A Notion database id from a pasted link or id (32 hex digits, dashes or not). */
export function notionId(raw: string): string | null {
  const m = /([0-9a-f]{32})(?:[?#/]|$)/i.exec(raw.replace(/-/g, '')) ?? /([0-9a-f]{32})/i.exec(raw.replace(/-/g, ''));
  if (!m) return null;
  const h = m[1].toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export interface NotionShape {
  dataSource: string;
  name: string;
  title: string;
  done?: { prop: string; kind: 'checkbox' } | { prop: string; kind: 'status'; doneName: string; openName: string };
  due?: string;
  notes?: string;
}
/** Which properties hold the title, done, the due date and notes (the first fitting ones). */
export function notionShape(dataSource: string, name: string, props: Record<string, NotionProp>): NotionShape {
  const entries = Object.entries(props);
  const title = entries.find(([, p]) => p.type === 'title')?.[0];
  if (!title) throw new SyncError(en('That Notion database has no title column.'));
  const shape: NotionShape = { dataSource, name, title };
  const checkbox = entries.find(([n, p]) => p.type === 'checkbox' && /done|complete|finished|erledigt|hecho|fait/i.test(n)) ?? entries.find(([, p]) => p.type === 'checkbox');
  const status = entries.find(([, p]) => p.type === 'status');
  if (checkbox) shape.done = { prop: checkbox[0], kind: 'checkbox' };
  else if (status) {
    const opts = status[1].status?.options ?? [];
    const groups = status[1].status?.groups ?? [];
    const inGroup = (g: RegExp) => {
      const grp = groups.find((x) => g.test(x.name));
      return grp ? opts.find((o) => grp.option_ids.includes(o.id))?.name : undefined;
    };
    const doneName = inGroup(/complete/i) ?? opts.find((o) => /done|complete/i.test(o.name))?.name;
    const openName = inGroup(/to-?do/i) ?? opts.find((o) => o.name !== doneName)?.name;
    if (doneName && openName) shape.done = { prop: status[0], kind: 'status', doneName, openName };
  }
  const due = entries.find(([n, p]) => p.type === 'date' && /due|date|deadline|when/i.test(n)) ?? entries.find(([, p]) => p.type === 'date');
  if (due) shape.due = due[0];
  const notes = entries.find(([n, p]) => p.type === 'rich_text' && /note|description|details|beschreib|notas/i.test(n));
  if (notes) shape.notes = notes[0];
  return shape;
}

const plain = (rt: unknown): string => (Array.isArray(rt) ? rt.map((x) => String((x as { plain_text?: string; text?: { content?: string } }).plain_text ?? (x as { text?: { content?: string } }).text?.content ?? '')).join('') : '');
const rich = (s: string) => (s ? [{ type: 'text', text: { content: s.slice(0, 2000) } }] : []);

export function notionAdapter(key: string, database: string, d: AdapterDeps): Adapter {
  const H = { authorization: `Bearer ${key}`, 'notion-version': NOTION_VERSION };
  const api = <T>(path: string, init: RequestInit & { json?: unknown } = {}) => call<T>(d, 'Notion', `/v1${path}`, init, H);
  let shape: NotionShape | undefined;
  const load = async (): Promise<NotionShape> => {
    if (shape) return shape;
    const id = notionId(database);
    if (!id) throw new SyncError(en('Paste the link of the Notion database (or its id).'));
    let db: { title?: unknown; data_sources?: { id: string; name?: string }[] };
    try {
      db = await api(`/databases/${id}`);
    } catch (err) {
      if (err instanceof SyncError && err.status === 404) throw new SyncError(en('Notion can’t find that database. Share it with your integration (••• → Connections) and try again.'), 404);
      throw err;
    }
    const ds = db.data_sources?.[0];
    if (!ds) throw new SyncError(en('That Notion database has no data source.'));
    const src = await api<{ properties?: Record<string, NotionProp> }>(`/data_sources/${ds.id}`);
    shape = notionShape(ds.id, plain(db.title) || ds.name || 'Notion', src.properties ?? {});
    return shape;
  };
  const item = (s: NotionShape, p: NotionPage): RemoteItem => {
    const pr = p.properties ?? {};
    const doneP = s.done ? (pr[s.done.prop] as Record<string, unknown> | undefined) : undefined;
    const done = !s.done || !doneP ? false : s.done.kind === 'checkbox' ? doneP.checkbox === true : (doneP.status as { name?: string } | null)?.name === s.done.doneName;
    const date = s.due ? ((pr[s.due] as { date?: { start?: string; time_zone?: string | null } | null } | undefined)?.date ?? null) : null;
    return {
      id: p.id,
      title: plain((pr[s.title] as { title?: unknown } | undefined)?.title).trim(),
      notes: s.notes ? plain((pr[s.notes] as { rich_text?: unknown } | undefined)?.rich_text) : '',
      done,
      due: normDue(date?.start, date?.time_zone ?? d.timeZone()),
      priority: 'normal',
      updatedAt: p.last_edited_time ?? new Date(0).toISOString(),
    };
  };
  const props = (s: NotionShape, f: ItemFields, before?: RemoteItem) => {
    const out: Record<string, unknown> = {};
    if (!before || f.title !== before.title) out[s.title] = { title: rich(f.title) };
    if (s.notes && (!before || f.notes !== before.notes)) out[s.notes] = { rich_text: rich(f.notes) };
    if (s.done && (!before || f.done !== before.done)) out[s.done.prop] = s.done.kind === 'checkbox' ? { checkbox: f.done } : { status: { name: f.done ? s.done.doneName : s.done.openName } };
    if (s.due && (!before || f.due !== before.due)) out[s.due] = { date: f.due ? { start: f.due } : null };
    return out;
  };
  return {
    service: 'notion',
    get keeps() {
      return { notes: Boolean(shape?.notes), priority: false, time: true };
    },
    listsAll: true,
    async check() {
      const s = await load();
      return s.name;
    },
    async list() {
      const s = await load();
      const out: RemoteItem[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < MAX_PAGES; i++) {
        const r: { results?: NotionPage[]; has_more?: boolean; next_cursor?: string | null } = await api(`/data_sources/${s.dataSource}/query`, { method: 'POST', json: { page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) } });
        for (const p of r.results ?? []) if (!p.archived && !p.in_trash && (p as { object?: string }).object !== 'data_source') out.push(item(s, p));
        if (!r.has_more || !r.next_cursor) break;
        cursor = r.next_cursor;
      }
      return out;
    },
    async get(id) {
      const s = await load();
      try {
        const p = await api<NotionPage>(`/pages/${encodeURIComponent(id)}`);
        return p.archived || p.in_trash ? null : item(s, p);
      } catch (err) {
        if (err instanceof SyncError && err.status === 404) return null;
        throw err;
      }
    },
    async create(f) {
      const s = await load();
      return item(s, await api<NotionPage>('/pages', { method: 'POST', json: { parent: { type: 'data_source_id', data_source_id: s.dataSource }, properties: props(s, f) } }));
    },
    async update(id, f, before) {
      const s = await load();
      const p = props(s, f, before);
      if (!Object.keys(p).length) return before;
      return item(s, await api<NotionPage>(`/pages/${encodeURIComponent(id)}`, { method: 'PATCH', json: { properties: p } }));
    },
  };
}

// ------------------------------------------------------------------------------------------- Linear

interface LinearIssue {
  id: string;
  identifier?: string;
  title: string;
  description?: string | null;
  dueDate?: string | null;
  priority?: number;
  updatedAt?: string;
  state?: { type?: string } | null;
  team?: { id: string } | null;
}
const ISSUE = 'id identifier title description dueDate priority updatedAt state { type } team { id }';
/** Linear's priority (1 urgent, 2 high, 3 medium, 4 low, 0 none) as the Planner's. */
const linearPriority = (p?: number): Priority => (p === 1 || p === 2 ? 'high' : p === 4 ? 'low' : 'normal');
const toLinearPriority = (p: Priority): number => (p === 'high' ? 2 : p === 'low' ? 4 : 0);

export function linearAdapter(key: string, team: string, d: AdapterDeps): Adapter {
  const gql = async <T>(query: string, variables: Record<string, unknown> = {}): Promise<T> => {
    const r = await call<{ data?: T; errors?: { message?: string; extensions?: { code?: string } }[] }>(d, 'Linear', '/graphql', { method: 'POST', json: { query, variables } }, { authorization: key });
    if (r?.errors?.length) {
      const e = r.errors[0];
      if (/AUTHENTICATION|FORBIDDEN/i.test(e.extensions?.code ?? '')) throw new SyncError(en('Linear refused the key. Check it and save it again.'));
      throw new SyncError(`Linear: ${String(e.message ?? 'error').slice(0, 200)}`, 502);
    }
    if (!r?.data) throw new SyncError(en('Linear answered in a way she doesn’t know.'), 502);
    return r.data;
  };
  let viewer: { id: string; name: string } | undefined;
  const states = new Map<string, { type: string; id: string; position: number }[]>();
  const me = async () => (viewer ??= (await gql<{ viewer: { id: string; name: string } }>('query { viewer { id name } }')).viewer);
  const item = (i: LinearIssue): RemoteItem => ({
    id: i.id,
    title: String(i.title ?? '').trim(),
    notes: String(i.description ?? ''),
    done: i.state?.type === 'completed' || i.state?.type === 'canceled',
    due: i.dueDate ? i.dueDate.slice(0, 10) : null,
    priority: linearPriority(i.priority),
    updatedAt: i.updatedAt ?? new Date(0).toISOString(),
  });
  const stateFor = async (teamId: string, done: boolean): Promise<string | undefined> => {
    if (!states.has(teamId)) {
      const r = await gql<{ team: { states: { nodes: { id: string; type: string; position: number }[] } } }>('query($id: String!) { team(id: $id) { states { nodes { id type position } } } }', { id: teamId });
      states.set(teamId, r.team.states.nodes);
    }
    const all = [...(states.get(teamId) ?? [])].sort((a, b) => a.position - b.position);
    return (done ? all.find((s) => s.type === 'completed') : (all.find((s) => s.type === 'unstarted') ?? all.find((s) => s.type === 'backlog')))?.id;
  };
  const teamOf = async (): Promise<string> => {
    if (team) return team;
    const r = await gql<{ teams: { nodes: { id: string }[] } }>('query { teams(first: 1) { nodes { id } } }');
    const id = r.teams.nodes[0]?.id;
    if (!id) throw new SyncError(en('Your Linear workspace has no team to add issues to.'));
    return id;
  };
  return {
    service: 'linear',
    keeps: { notes: true, priority: true, time: false },
    listsAll: false,
    async check() {
      const v = await me();
      return v.name;
    },
    async list() {
      const out: RemoteItem[] = [];
      let after: string | null = null;
      for (let i = 0; i < MAX_PAGES; i++) {
        const r: { viewer: { assignedIssues: { nodes: LinearIssue[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } } = await gql(
          `query($after: String) { viewer { assignedIssues(first: 100, after: $after, filter: { completedAt: { null: true }, canceledAt: { null: true } }) { nodes { ${ISSUE} } pageInfo { hasNextPage endCursor } } } }`,
          { after },
        );
        for (const n of r.viewer.assignedIssues.nodes) out.push(item(n));
        if (!r.viewer.assignedIssues.pageInfo.hasNextPage) break;
        after = r.viewer.assignedIssues.pageInfo.endCursor;
      }
      return out;
    },
    async get(id) {
      try {
        const r = await gql<{ issue: (LinearIssue & { archivedAt?: string | null; trashed?: boolean | null }) | null }>(`query($id: String!) { issue(id: $id) { ${ISSUE} archivedAt trashed } }`, { id });
        return r.issue && !r.issue.archivedAt && !r.issue.trashed ? item(r.issue) : null;
      } catch (err) {
        if (err instanceof SyncError && /not found|entity/i.test(err.message)) return null;
        throw err;
      }
    },
    async create(f) {
      const teamId = await teamOf();
      const v = await me();
      const stateId = f.done ? await stateFor(teamId, true) : undefined;
      const r = await gql<{ issueCreate: { success: boolean; issue: LinearIssue } }>(`mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { ${ISSUE} } } }`, {
        input: { teamId, title: f.title, description: f.notes, assigneeId: v.id, priority: toLinearPriority(f.priority), ...(f.due ? { dueDate: dayOf(f.due) } : {}), ...(stateId ? { stateId } : {}) },
      });
      if (!r.issueCreate.success) throw new SyncError(en('Linear did not add the issue.'), 502);
      return item(r.issueCreate.issue);
    },
    async update(id, f, before) {
      const input: Record<string, unknown> = {};
      if (f.title !== before.title) input.title = f.title;
      if (f.notes !== before.notes) input.description = f.notes;
      if (f.priority !== before.priority) input.priority = toLinearPriority(f.priority);
      if (dayOf(f.due) !== dayOf(before.due)) input.dueDate = dayOf(f.due);
      if (f.done !== before.done) {
        const cur = await gql<{ issue: LinearIssue }>(`query($id: String!) { issue(id: $id) { ${ISSUE} } }`, { id });
        const stateId = cur.issue.team?.id ? await stateFor(cur.issue.team.id, f.done) : undefined;
        if (stateId) input.stateId = stateId;
      }
      if (!Object.keys(input).length) return before;
      const r = await gql<{ issueUpdate: { success: boolean; issue: LinearIssue } }>(`mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { ${ISSUE} } } }`, { id, input });
      if (!r.issueUpdate.success) throw new SyncError(en('Linear did not save the change.'), 502);
      return item(r.issueUpdate.issue);
    },
  };
}

/** Linear teams for the pick-list. */
export async function linearTeams(key: string, d: AdapterDeps): Promise<{ id: string; name: string }[]> {
  const r = await call<{ data?: { teams: { nodes: { id: string; name: string }[] } }; errors?: unknown[] }>(d, 'Linear', '/graphql', { method: 'POST', json: { query: 'query { teams(first: 50) { nodes { id name } } }' } }, { authorization: key });
  if (r?.errors?.length || !r?.data) throw new SyncError(en('Linear refused the key. Check it and save it again.'));
  return r.data.teams.nodes.map((n) => ({ id: n.id, name: n.name }));
}

// ----------------------------------------------------------------------------------------- Obsidian

/** "- [ ] text", "* [x] text" (any indent). */
const TASK_LINE = /^(\s*[-*+] \[)([ xX])(\] )(.*)$/;
const BLOCK = /\s\^(nt-[a-z0-9]+)\s*$/;
const DUE = /\s*📅\s*(\d{4}-\d{2}-\d{2})/u;
const DONE_ON = /\s*✅\s*\d{4}-\d{2}-\d{2}/u;
const PRIO: [RegExp, Priority][] = [
  [/\s*[🔺⏫🔼]️?/u, 'high'],
  [/\s*[🔽⏬]️?/u, 'low'],
];
const SKIP_DIRS = new Set(['.obsidian', '.trash', '.git', 'node_modules']);
const MAX_FILES = 3000;
const MAX_BYTES = 2_000_000;

export interface ObsidianLine {
  file: string;
  line: number;
  indent: string;
  item: RemoteItem;
  /** Its own tag (^nt-…), when it has one. */
  tag?: string;
}

/** One Markdown task line read (title without the Tasks plugin's markers and her tag). */
export function parseTaskLine(text: string): { indent: string; done: boolean; title: string; due: string | null; priority: Priority; tag?: string } | null {
  const m = TASK_LINE.exec(text);
  if (!m) return null;
  let rest = m[4];
  const tag = BLOCK.exec(rest)?.[1];
  rest = rest.replace(BLOCK, '');
  const due = DUE.exec(rest)?.[1] ?? null;
  rest = rest.replace(DUE, '').replace(DONE_ON, '');
  let priority: Priority = 'normal';
  for (const [re, p] of PRIO) if (re.test(rest)) ((priority = p), (rest = rest.replace(re, '')));
  return { indent: m[1].slice(0, m[1].length - 3), done: m[2] !== ' ', title: rest.trim(), due, priority, ...(tag ? { tag } : {}) };
}

/** The line written back: the Tasks plugin's markers after the text, her tag last. */
export function taskLine(indent: string, f: ItemFields, tag: string, today: string): string {
  const parts = [`${indent}- [${f.done ? 'x' : ' '}] ${f.title.replace(/\s*\n\s*/g, ' ')}`];
  if (f.priority === 'high') parts.push('⏫');
  if (f.priority === 'low') parts.push('🔽');
  if (f.due) parts.push(`📅 ${dayOf(f.due)}`);
  if (f.done) parts.push(`✅ ${today}`);
  parts.push(`^${tag}`);
  return parts.join(' ');
}

const newTag = () => `nt-${randomBytes(4).toString('hex')}`;
const localDay = (tz?: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/** The vault folder, checked: an existing folder (absolute path). */
export function vaultFolder(raw: string): string {
  const p = raw.trim().replace(/^["']|["']$/g, '');
  if (!p || !isAbsolute(p)) throw new SyncError(en('Give the full path of your Obsidian vault folder.'));
  if (!existsSync(p) || !statSync(p).isDirectory()) throw new SyncError(en('That folder doesn’t exist on this computer.'));
  return resolve(p);
}

/** A Markdown file name inside the vault (no going outside it). */
export function inboxFile(folder: string, name: string): string {
  const n = (name.trim() || 'Tasks.md').replace(/\\/g, '/');
  const file = resolve(folder, n.endsWith('.md') ? n : `${n}.md`);
  const rel = relative(folder, file);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new SyncError(en('The file for new to-dos must be inside the vault.'));
  return file;
}

export function obsidianAdapter(folder: string, inbox: string, d: Pick<AdapterDeps, 'timeZone'>): Adapter {
  let root = '';
  /** Where each tagged line was last seen (update finds it again, even when it moved). */
  let seen = new Map<string, ObsidianLine>();
  const open = () => {
    const f = vaultFolder(folder);
    root = realpathSync(f);
    return root;
  };
  const inside = (p: string) => {
    try {
      const real = realpathSync(p);
      return real === root || real.startsWith(root + sep);
    } catch {
      return false;
    }
  };
  const files = (): string[] => {
    const out: string[] = [];
    const walk = (dir: string) => {
      for (const ent of readdirSync(dir, { withFileTypes: true })) {
        if (out.length >= MAX_FILES) return;
        if (ent.name.startsWith('.') && ent.isDirectory()) continue;
        const p = join(dir, ent.name);
        if (ent.isDirectory()) {
          if (!SKIP_DIRS.has(ent.name) && inside(p)) walk(p);
        } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) out.push(p);
      }
    };
    walk(root);
    return out;
  };
  const scan = (): ObsidianLine[] => {
    open();
    const out: ObsidianLine[] = [];
    for (const file of files()) {
      const st = statSync(file);
      if (st.size > MAX_BYTES || !inside(file)) continue;
      const lines = readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((text, i) => {
        const t = parseTaskLine(text);
        if (!t || !t.title) return;
        const rel = relative(root, file).split(sep).join('/');
        out.push({
          file,
          line: i,
          indent: t.indent,
          ...(t.tag ? { tag: t.tag } : {}),
          item: { id: t.tag ?? `${rel}#${i + 1}`, title: t.title, notes: '', done: t.done, due: t.due, priority: t.priority, updatedAt: st.mtime.toISOString() },
        });
      });
    }
    seen = new Map(out.filter((l) => l.tag).map((l) => [l.tag!, l]));
    return out;
  };
  /** Rewrites one line (found by its tag, or at its place for an untagged one) and returns the new item. */
  const rewrite = (match: (text: string, i: number) => boolean, file: string, make: (indent: string) => string): string => {
    if (!inside(file)) throw new SyncError(en('That file is outside the vault.'));
    const raw = readFileSync(file, 'utf8');
    const nl = raw.includes('\r\n') ? '\r\n' : '\n';
    const lines = raw.split(/\r?\n/);
    const at = lines.findIndex(match);
    if (at < 0) throw new SyncError(en('The line changed while she worked; she tries again next time.'), 409);
    const t = parseTaskLine(lines[at]);
    lines[at] = make(t?.indent ?? '');
    writeFileAtomic(file, lines.join(nl), statSync(file).mode & 0o777);
    return statSync(file).mtime.toISOString();
  };
  return {
    service: 'obsidian',
    keeps: { notes: false, priority: true, time: false },
    listsAll: true,
    async check() {
      open();
      const n = files().length;
      return `${n} note${n === 1 ? '' : 's'}`;
    },
    async list() {
      return scan().map((l) => l.item);
    },
    async get(id) {
      scan();
      return seen.get(id)?.item ?? null;
    },
    async claim(item) {
      if (item.id.startsWith('nt-')) return item;
      const hash = item.id.lastIndexOf('#');
      const file = resolve(root || open(), item.id.slice(0, hash));
      const line = Number(item.id.slice(hash + 1)) - 1;
      const tag = newTag();
      const updatedAt = rewrite((text, i) => i === line && parseTaskLine(text)?.title === item.title, file, (indent) => taskLine(indent, item, tag, localDay(d.timeZone())));
      return { ...item, id: tag, updatedAt };
    },
    async create(f) {
      open();
      const file = inboxFile(root, inbox);
      const tag = newTag();
      const line = taskLine('', f, tag, localDay(d.timeZone()));
      mkdirSync(dirname(file), { recursive: true });
      const had = existsSync(file) ? readFileSync(file, 'utf8') : '';
      writeFileAtomic(file, had && !had.endsWith('\n') ? `${had}\n${line}\n` : `${had}${line}\n`, had ? statSync(file).mode & 0o777 : 0o644);
      return { ...f, id: tag, notes: '', updatedAt: statSync(file).mtime.toISOString() };
    },
    async update(id, f, before) {
      if (!seen.has(id)) scan();
      const l = seen.get(id);
      if (!l) throw new SyncError(en('That line is gone from the vault.'), 404);
      const updatedAt = rewrite((text) => parseTaskLine(text)?.tag === id, l.file, (indent) => taskLine(indent, f, id, localDay(d.timeZone())));
      return { ...before, ...f, notes: '', id, updatedAt };
    },
  };
}
