// T207 (owner, 2026-12-02) item 9: time per project, recorded automatically. Time spent in a
// project's coding chats becomes entries in the existing time tracking (src/work/time.ts) with that
// project's name, marked automatic (project_time_auto). Off until the owner turns it on (Settings →
// Coding projects), because it writes to his time sheet and invoices; only chats after that moment
// count. A session is a run of messages with gaps under 15 minutes; it is recorded once it has been
// quiet for 20 minutes. Entries can be changed or removed like any other; a removed one never
// comes back. A session that overlaps time he logged himself is skipped, never merged.
import type { AppContext } from './chat.ts';
import { localDayOf, timeStoreOf, type TimeEntry } from './work/time.ts';
import { zonedParts } from './planner.ts';
import { codingProjects, homeDb, projectById, projectHomePrefs } from './project-home.ts';

/** A pause longer than this starts a new session. */
export const GAP_MS = 15 * 60_000;
/** A session is recorded once nothing happened in it for this long. */
export const SETTLE_MS = 20 * 60_000;
/** Time before the first message that counts (reading, thinking, typing it). */
export const LEAD_MS = 3 * 60_000;
/** The tick looks at most this often. */
const EVERY_MS = 5 * 60_000;

export interface Session {
  start: string;
  end: string;
  conversations: string[];
}

/** Groups message times into sessions (gaps under GAP_MS), each with LEAD_MS before its first message. */
export function sessionsOf(msgs: readonly { at: string; conversationId: string; role: string }[]): Session[] {
  const sorted = [...msgs].sort((a, b) => a.at.localeCompare(b.at));
  const out: Session[] = [];
  let cur: { start: number; last: number; convs: Set<string>; owner: boolean } | undefined;
  const flush = () => {
    if (cur?.owner) out.push({ start: new Date(cur.start - LEAD_MS).toISOString(), end: new Date(cur.last).toISOString(), conversations: [...cur.convs] });
  };
  for (const m of sorted) {
    const t = Date.parse(m.at);
    if (Number.isNaN(t)) continue;
    if (!cur || t - cur.last > GAP_MS) {
      flush();
      cur = { start: t, last: t, convs: new Set(), owner: false };
    }
    cur.last = t;
    cur.convs.add(m.conversationId);
    // Only a session where the owner wrote something is his time (her replies alone never count).
    if (m.role === 'user') cur.owner = true;
  }
  flush();
  return out;
}

const hhmm = (iso: string, tz?: string) => {
  const p = zonedParts(new Date(iso), tz);
  return `${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`;
};

/** Records the settled sessions of one project since its cursor. Returns the entries made. */
export function recordProjectTime(app: AppContext, projectId: number, now: Date = app.now()): TimeEntry[] {
  const prefs = projectHomePrefs(app);
  const p = projectById(app, projectId);
  if (!prefs.autoTime || !p) return [];
  const db = homeDb(app);
  const cursor = (db.prepare('SELECT through FROM project_time_cursor WHERE project_id = ?').get(projectId) as { through?: string } | undefined)?.through ?? prefs.autoTimeSince ?? now.toISOString();
  const convs = app.store.listConversations().filter((c) => c.projectId === projectId && c.mode === 'coding' && !c.private && !c.partner);
  if (!convs.length) return [];
  const ids = convs.map((c) => c.id);
  const rows = db.prepare(`SELECT conversation_id, role, created_at FROM messages WHERE created_at > ? AND role IN ('user', 'assistant') AND conversation_id IN (${ids.map(() => '?').join(',')}) ORDER BY created_at LIMIT 5000`).all(cursor, ...ids) as { conversation_id: string; role: string; created_at: string }[];
  const settled = sessionsOf(rows.map((r) => ({ at: r.created_at, conversationId: r.conversation_id, role: r.role })));
  // The last session may still be going; only sessions quiet for SETTLE_MS are recorded.
  const ready = settled.filter((s) => now.getTime() - Date.parse(s.end) >= SETTLE_MS);
  if (!ready.length) {
    // Her replies alone (no owner message) move the cursor too, once settled.
    const last = rows.at(-1)?.created_at;
    if (last && now.getTime() - Date.parse(last) >= SETTLE_MS && !settled.length) db.prepare('INSERT INTO project_time_cursor (project_id, through) VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET through = excluded.through').run(projectId, last);
    return [];
  }
  const tz = app.settings.get().timeZone;
  const time = timeStoreOf(db, () => app.now());
  const made: TimeEntry[] = [];
  const title = new Map(convs.map((c) => [c.id, c.title]));
  for (const s of ready) {
    // At least one minute; the start never goes before the cursor (the time before it is counted already or was before he turned this on).
    const start = s.start < cursor ? cursor : s.start;
    const endMs = Math.max(Date.parse(s.end), Date.parse(start) + 60_000);
    const end = new Date(endMs).toISOString();
    let state = 'logged';
    let entryId: number | null = null;
    try {
      const day = localDayOf(new Date(start), tz);
      const note = `automatic: ${s.conversations.map((id) => title.get(id) ?? '').filter(Boolean).join(', ')}`.slice(0, 300);
      const e = time.add({ day, start: hhmm(start, tz), end: hhmm(end, tz), project: p.name, note }, tz);
      entryId = e.id;
      made.push(e);
    } catch {
      // It overlaps time he logged himself, or rounds to nothing: skipped, never merged.
      state = 'skipped';
    }
    db.prepare('INSERT INTO project_time_auto (project_id, entry_id, start, end, state, conversations, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(projectId, entryId, start, end, state, JSON.stringify(s.conversations), now.toISOString());
  }
  const through = ready.at(-1)!.end;
  db.prepare('INSERT INTO project_time_cursor (project_id, through) VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET through = excluded.through').run(projectId, through);
  return made;
}

const lastRun = new WeakMap<object, number>();

/** ReminderScheduler.tick: every coding project, at most every 5 minutes, only when turned on. */
export function projectTimeTick(app: AppContext, now: Date = app.now()): number {
  if (app.demo || app.member || app.offRecord || !app.planner) return 0;
  if (!projectHomePrefs(app).autoTime) return 0;
  const was = lastRun.get(app.store) ?? 0;
  if (now.getTime() - was < EVERY_MS) return 0;
  lastRun.set(app.store, now.getTime());
  let n = 0;
  for (const p of codingProjects(app)) n += recordProjectTime(app, p.id, now).length;
  return n;
}

export interface ProjectTimeEntry extends TimeEntry {
  auto: boolean;
}

/** Monday of the local week of `now`. */
export function weekOf(now: Date, tz?: string): { from: string; to: string } {
  const p = zonedParts(now, tz);
  const today = Date.UTC(p.y, p.mo - 1, p.d);
  const monday = today - ((p.wd + 6) % 7) * 86_400_000;
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: iso(monday), to: iso(monday + 6 * 86_400_000) };
}

/** This week's entries of a project (by its name, as the time sheet files them), automatic ones marked. */
export function projectWeek(app: AppContext, projectId: number, now: Date = app.now()): { from: string; to: string; hours: number; entries: ProjectTimeEntry[] } {
  const p = projectById(app, projectId);
  if (!p) throw new Error('No such project.');
  const db = homeDb(app);
  const wk = weekOf(now, app.settings.get().timeZone);
  const auto = new Set((db.prepare("SELECT entry_id FROM project_time_auto WHERE project_id = ? AND state = 'logged' AND entry_id IS NOT NULL").all(projectId) as { entry_id: number }[]).map((r) => Number(r.entry_id)));
  const report = timeStoreOf(db, () => app.now()).report(wk.from, wk.to, 'project');
  const entries = report.entries.filter((e) => e.project.toLowerCase() === p.name.toLowerCase()).map((e) => ({ ...e, auto: auto.has(e.id) }));
  const hours = Math.round(entries.reduce((n, e) => n + Math.round((e.hours ?? 0) * 100), 0)) / 100;
  return { ...wk, hours, entries };
}

/** Removes one of the project's entries (automatic or not); an automatic one is remembered as removed. */
export function removeProjectEntry(app: AppContext, projectId: number, entryId: number): boolean {
  const db = homeDb(app);
  const p = projectById(app, projectId);
  const time = timeStoreOf(db, () => app.now());
  const e = time.get(entryId);
  if (!p || !e || e.project.toLowerCase() !== p.name.toLowerCase()) return false;
  const ok = time.remove(entryId);
  if (ok) db.prepare("UPDATE project_time_auto SET state = 'removed' WHERE entry_id = ? AND project_id = ?").run(entryId, projectId);
  return ok;
}

/** Changes one of the project's entries: its start and end (local clock times on its day), or its hours, and its note. */
export function editProjectEntry(app: AppContext, projectId: number, entryId: number, patch: { start?: string; end?: string; hours?: number; note?: string; day?: string }): ProjectTimeEntry {
  const db = homeDb(app);
  const p = projectById(app, projectId);
  const time = timeStoreOf(db, () => app.now());
  const e = time.get(entryId);
  if (!p || !e || e.project.toLowerCase() !== p.name.toLowerCase()) throw new Error('No such time entry in this project.');
  if (e.running) throw new Error('Stop the timer first.');
  const tz = app.settings.get().timeZone;
  const day = patch.day ?? e.day;
  const note = patch.note !== undefined ? patch.note : e.note;
  const timed = patch.start !== undefined || patch.end !== undefined;
  const start = timed ? (patch.start ?? (e.start ? hhmm(e.start, tz) : '09:00')) : undefined;
  const end = timed ? (patch.end ?? (e.end ? hhmm(e.end, tz) : '10:00')) : undefined;
  // The old entry is taken out first (an edited time may overlap only itself), then put back on failure.
  const wasAuto = Boolean(db.prepare("SELECT 1 FROM project_time_auto WHERE entry_id = ? AND state = 'logged'").get(entryId));
  time.remove(entryId);
  let made: TimeEntry;
  try {
    made = timed ? time.add({ day, start, end, project: e.project, client: e.client, clientId: e.clientId, note }, tz) : time.add({ day, hours: patch.hours ?? e.hours ?? 0, project: e.project, client: e.client, clientId: e.clientId, note }, tz);
  } catch (err) {
    const back = e.start && e.end ? time.add({ day: e.day, start: hhmm(e.start, tz), end: hhmm(e.end, tz), project: e.project, client: e.client, clientId: e.clientId, note: e.note }, tz) : time.add({ day: e.day, hours: e.hours ?? 0, project: e.project, client: e.client, clientId: e.clientId, note: e.note }, tz);
    if (wasAuto) db.prepare('UPDATE project_time_auto SET entry_id = ? WHERE entry_id = ?').run(back.id, entryId);
    throw err;
  }
  if (wasAuto) db.prepare('UPDATE project_time_auto SET entry_id = ? WHERE entry_id = ?').run(made.id, entryId);
  return { ...made, auto: wasAuto };
}
