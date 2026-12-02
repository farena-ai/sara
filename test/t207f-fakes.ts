// T207 item 25: fake local Todoist, Notion and Linear servers for the to-do sync tests. They answer the
// same paths, headers and shapes as the real APIs (src/todo-sync-services.ts names the docs) and keep
// their items in memory; every write is counted so a test can prove that a preview wrote nothing.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Fake {
  base: string;
  writes: number;
  requests: string[];
  close: () => void;
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let s = '';
  for await (const c of req) s += c;
  return s ? (JSON.parse(s) as Record<string, unknown>) : {};
}
function json(res: ServerResponse, status: number, v: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(v));
}

async function serve(t: { after: (fn: () => void) => void }, handle: (req: IncomingMessage, res: ServerResponse, b: Record<string, unknown>, url: URL, f: Fake) => void): Promise<Fake> {
  const f: Fake = { base: '', writes: 0, requests: [], close: () => {} };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    f.requests.push(`${req.method} ${url.pathname}${url.search}`);
    try {
      handle(req, res, await body(req), url, f);
    } catch (err) {
      json(res, 500, { error: String(err) });
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  f.base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  f.close = () => {
    server.closeAllConnections();
    server.close();
  };
  t.after(f.close);
  return f;
}

// ---------------------------------------------------------------- Todoist (API v1)

export interface TdTask {
  id: string;
  content: string;
  description: string;
  checked: boolean;
  is_deleted: boolean;
  priority: number;
  due: { date: string } | null;
  updated_at: string;
  added_at: string;
}
export async function fakeTodoist(t: { after: (fn: () => void) => void }, o: { token: string; tasks: Partial<TdTask>[]; clock: () => string }) {
  let next = 100;
  const tasks = new Map<string, TdTask>();
  const add = (p: Partial<TdTask>) => {
    const id = p.id ?? String(next++);
    const task: TdTask = { id, content: '', description: '', checked: false, is_deleted: false, priority: 1, due: null, updated_at: o.clock(), added_at: o.clock(), ...p };
    tasks.set(id, task);
    return task;
  };
  for (const p of o.tasks) add(p);
  const f = await serve(t, (req, res, b, url, f) => {
    if (req.headers.authorization !== `Bearer ${o.token}`) return json(res, 401, { error: 'Unauthorized' });
    const p = url.pathname;
    if (req.method === 'GET' && p === '/api/v1/projects') return json(res, 200, { results: [{ id: 'p1', name: 'Inbox' }], next_cursor: null });
    if (req.method === 'GET' && p === '/api/v1/tasks') {
      // Two per page, so the cursor is followed.
      const open = [...tasks.values()].filter((x) => !x.checked && !x.is_deleted);
      const from = Number(url.searchParams.get('cursor') ?? 0);
      return json(res, 200, { results: open.slice(from, from + 2), next_cursor: from + 2 < open.length ? String(from + 2) : null });
    }
    const m = /^\/api\/v1\/tasks\/([^/]+)(?:\/(close|reopen))?$/.exec(p);
    if (req.method === 'POST' && p === '/api/v1/tasks') {
      f.writes++;
      const due = b.due_date ? { date: String(b.due_date) } : b.due_datetime ? { date: String(b.due_datetime) } : null;
      return json(res, 200, add({ content: String(b.content), description: String(b.description ?? ''), priority: Number(b.priority ?? 1), due }));
    }
    if (m) {
      const task = tasks.get(m[1]);
      if (!task || task.is_deleted) return json(res, 404, { error: 'Not found' });
      if (req.method === 'GET' && !m[2]) return json(res, 200, task);
      if (req.method === 'POST') {
        f.writes++;
        task.updated_at = o.clock();
        if (m[2] === 'close') task.checked = true;
        else if (m[2] === 'reopen') task.checked = false;
        else {
          if (b.content !== undefined) task.content = String(b.content);
          if (b.description !== undefined) task.description = String(b.description);
          if (b.priority !== undefined) task.priority = Number(b.priority);
          if (b.due_string === 'no date') task.due = null;
          if (b.due_date) task.due = { date: String(b.due_date) };
          if (b.due_datetime) task.due = { date: String(b.due_datetime) };
        }
        return m[2] ? (res.writeHead(204), res.end()) : json(res, 200, task);
      }
    }
    json(res, 404, { error: 'Not found' });
  });
  return Object.assign(f, { tasks, add });
}

// ---------------------------------------------------------------- Notion (2025-09-03)

export const NOTION_DB = '0123456789abcdef0123456789abcdef';
export interface NoPage {
  id: string;
  title: string;
  done: boolean;
  due: string | null;
  notes: string;
  last_edited_time: string;
  in_trash: boolean;
}
export async function fakeNotion(t: { after: (fn: () => void) => void }, o: { token: string; pages: Partial<NoPage>[]; clock: () => string; version?: string }) {
  let next = 1;
  const pages = new Map<string, NoPage>();
  const add = (p: Partial<NoPage>) => {
    const id = p.id ?? `page-${next++}`;
    const page: NoPage = { id, title: '', done: false, due: null, notes: '', last_edited_time: o.clock(), in_trash: false, ...p };
    pages.set(id, page);
    return page;
  };
  for (const p of o.pages) add(p);
  const rt = (s: string) => (s ? [{ type: 'text', plain_text: s, text: { content: s } }] : []);
  const out = (p: NoPage) => ({
    object: 'page',
    id: p.id,
    last_edited_time: p.last_edited_time,
    in_trash: p.in_trash,
    archived: p.in_trash,
    properties: { Name: { type: 'title', title: rt(p.title) }, Done: { type: 'checkbox', checkbox: p.done }, Due: { type: 'date', date: p.due ? { start: p.due, time_zone: null } : null }, Notes: { type: 'rich_text', rich_text: rt(p.notes) } },
  });
  const apply = (p: NoPage, props: Record<string, Record<string, unknown>>) => {
    const text = (v: unknown) => (Array.isArray(v) ? v.map((x) => (x as { text: { content: string } }).text.content).join('') : '');
    if (props.Name) p.title = text(props.Name.title);
    if (props.Notes) p.notes = text(props.Notes.rich_text);
    if (props.Done) p.done = props.Done.checkbox === true;
    if (props.Due) p.due = (props.Due.date as { start?: string } | null)?.start ?? null;
    p.last_edited_time = o.clock();
  };
  const dsid = 'ds-1111';
  const dashed = `${NOTION_DB.slice(0, 8)}-${NOTION_DB.slice(8, 12)}-${NOTION_DB.slice(12, 16)}-${NOTION_DB.slice(16, 20)}-${NOTION_DB.slice(20)}`;
  const f = await serve(t, (req, res, b, url, f) => {
    if (req.headers.authorization !== `Bearer ${o.token}`) return json(res, 401, { object: 'error', code: 'unauthorized' });
    if (req.headers['notion-version'] !== (o.version ?? '2025-09-03')) return json(res, 400, { object: 'error', code: 'missing_version' });
    const p = url.pathname;
    if (req.method === 'GET' && p === `/v1/databases/${dashed}`) return json(res, 200, { object: 'database', id: dashed, title: rt('Home tasks'), data_sources: [{ id: dsid, name: 'Home tasks' }] });
    if (req.method === 'GET' && p.startsWith('/v1/databases/')) return json(res, 404, { object: 'error', code: 'object_not_found' });
    if (req.method === 'GET' && p === `/v1/data_sources/${dsid}`)
      return json(res, 200, { object: 'data_source', id: dsid, properties: { Name: { id: 'title', type: 'title' }, Done: { id: 'd', type: 'checkbox' }, Due: { id: 'u', type: 'date' }, Notes: { id: 'n', type: 'rich_text' }, Tags: { id: 't', type: 'multi_select' } } });
    if (req.method === 'POST' && p === `/v1/data_sources/${dsid}/query`) {
      const all = [...pages.values()].filter((x) => !x.in_trash);
      const from = Number(b.start_cursor ?? 0);
      const size = Math.min(2, Number(b.page_size ?? 100));
      return json(res, 200, { object: 'list', results: all.slice(from, from + size).map(out), has_more: from + size < all.length, next_cursor: from + size < all.length ? String(from + size) : null });
    }
    if (req.method === 'POST' && p === '/v1/pages') {
      f.writes++;
      if ((b.parent as { data_source_id?: string })?.data_source_id !== dsid) return json(res, 400, { object: 'error', code: 'validation_error' });
      const page = add({});
      apply(page, b.properties as Record<string, Record<string, unknown>>);
      return json(res, 200, out(page));
    }
    const m = /^\/v1\/pages\/([^/]+)$/.exec(p);
    if (m) {
      const page = pages.get(m[1]);
      if (!page) return json(res, 404, { object: 'error', code: 'object_not_found' });
      if (req.method === 'GET') return json(res, 200, out(page));
      if (req.method === 'PATCH') {
        f.writes++;
        apply(page, b.properties as Record<string, Record<string, unknown>>);
        return json(res, 200, out(page));
      }
    }
    json(res, 404, { object: 'error', code: 'object_not_found' });
  });
  return Object.assign(f, { pages, add });
}

// ---------------------------------------------------------------- Linear (GraphQL)

export interface LiIssue {
  id: string;
  identifier: string;
  title: string;
  description: string;
  dueDate: string | null;
  priority: number;
  updatedAt: string;
  state: { type: string; id: string };
  team: { id: string };
  assignee: string;
  completedAt: string | null;
}
const STATES = [
  { id: 'st-backlog', type: 'backlog', position: 0 },
  { id: 'st-todo', type: 'unstarted', position: 1 },
  { id: 'st-doing', type: 'started', position: 2 },
  { id: 'st-done', type: 'completed', position: 3 },
  { id: 'st-cancel', type: 'canceled', position: 4 },
];
export async function fakeLinear(t: { after: (fn: () => void) => void }, o: { key: string; issues: Partial<LiIssue>[]; clock: () => string }) {
  let next = 1;
  const issues = new Map<string, LiIssue>();
  const add = (p: Partial<LiIssue>) => {
    const n = next++;
    const id = p.id ?? `iss-${n}`;
    const i: LiIssue = { id, identifier: `ENG-${n}`, title: '', description: '', dueDate: null, priority: 0, updatedAt: o.clock(), state: { type: 'unstarted', id: 'st-todo' }, team: { id: 'team-1' }, assignee: 'me-1', completedAt: null, ...p };
    issues.set(id, i);
    return i;
  };
  for (const p of o.issues) add(p);
  const view = (i: LiIssue) => ({ id: i.id, identifier: i.identifier, title: i.title, description: i.description, dueDate: i.dueDate, priority: i.priority, updatedAt: i.updatedAt, state: { type: i.state.type }, team: i.team, archivedAt: null, trashed: false });
  const setState = (i: LiIssue, stateId: string) => {
    const s = STATES.find((x) => x.id === stateId)!;
    i.state = { type: s.type, id: s.id };
    i.completedAt = s.type === 'completed' ? o.clock() : null;
  };
  const f = await serve(t, (req, res, b, _url, f) => {
    if (req.headers.authorization !== o.key) return json(res, 200, { errors: [{ message: 'Authentication required, not authenticated', extensions: { code: 'AUTHENTICATION_ERROR' } }] });
    const q = String(b.query ?? '');
    const v = (b.variables ?? {}) as Record<string, unknown>;
    if (q.includes('viewer { id name }')) return json(res, 200, { data: { viewer: { id: 'me-1', name: 'Alex' } } });
    if (q.includes('teams(first')) return json(res, 200, { data: { teams: { nodes: [{ id: 'team-1', name: 'Engineering' }, { id: 'team-2', name: 'Home' }] } } });
    if (q.includes('assignedIssues')) {
      const all = [...issues.values()].filter((i) => i.assignee === 'me-1' && !i.completedAt && i.state.type !== 'canceled');
      const from = Number(v.after ?? 0);
      return json(res, 200, { data: { viewer: { assignedIssues: { nodes: all.slice(from, from + 2).map(view), pageInfo: { hasNextPage: from + 2 < all.length, endCursor: from + 2 < all.length ? String(from + 2) : null } } } } });
    }
    if (q.includes('team(id')) return json(res, 200, { data: { team: { states: { nodes: STATES } } } });
    if (q.includes('issueCreate')) {
      f.writes++;
      const inp = v.input as Record<string, unknown>;
      const i = add({ title: String(inp.title), description: String(inp.description ?? ''), dueDate: (inp.dueDate as string) ?? null, priority: Number(inp.priority ?? 0), team: { id: String(inp.teamId) }, assignee: String(inp.assigneeId) });
      if (inp.stateId) setState(i, String(inp.stateId));
      return json(res, 200, { data: { issueCreate: { success: true, issue: view(i) } } });
    }
    if (q.includes('issueUpdate')) {
      f.writes++;
      const i = issues.get(String(v.id));
      if (!i) return json(res, 200, { errors: [{ message: 'Entity not found' }] });
      const inp = v.input as Record<string, unknown>;
      if (inp.title !== undefined) i.title = String(inp.title);
      if (inp.description !== undefined) i.description = String(inp.description);
      if (inp.priority !== undefined) i.priority = Number(inp.priority);
      if (inp.dueDate !== undefined) i.dueDate = (inp.dueDate as string) ?? null;
      if (inp.stateId) setState(i, String(inp.stateId));
      i.updatedAt = o.clock();
      return json(res, 200, { data: { issueUpdate: { success: true, issue: view(i) } } });
    }
    if (q.includes('issue(id')) {
      const i = issues.get(String(v.id));
      return i ? json(res, 200, { data: { issue: view(i) } }) : json(res, 200, { data: null, errors: [{ message: 'Entity not found: Issue' }] });
    }
    json(res, 200, { errors: [{ message: `unknown query ${q.slice(0, 40)}` }] });
  });
  return Object.assign(f, { issues, add, setState });
}
