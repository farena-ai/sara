// T207 (19, owner 2026-12-02): one "what's next" answer. The single most useful next thing across
// what is already kept, with why in one line and one tap to start it (web/whats-next.js: the header
// button, Today and the phone's Now card; her whats_next tool in chat). Nothing is stored; nothing
// runs by itself: starting a to-do moves its card to Doing (the person's own click), everything else
// opens the place where it waits.
//
// Order (first match wins, the rest come as "after that"):
//   1. a running focus block (other features register it with addNextSource)
//   2. an approval waiting for the person's OK
//   3. a calendar event starting within 30 minutes
//   4. an overdue to-do (high priority first, then the oldest due)
//   5. a card in Doing on the board
//   6. a to-do due today
//   7. a goal milestone due within 2 days (or late)
//   8. the next calendar event today
//   9. the highest-priority open to-do
import type { AppContext } from './chat.ts';
import { boardFor } from './board.ts';
import { localDay } from './family.ts';
import { en } from './i18n.ts';
import { dayStartUtc, type Task } from './planner.ts';

export type NextKind = 'focus' | 'approval' | 'event' | 'overdue' | 'doing' | 'due' | 'goal' | 'todo' | 'project';
export interface NextItem {
  kind: NextKind;
  title: string;
  /** The one line why, as an English key for t() with its params (src/i18n.ts, web/i18n/*.json). */
  why: { key: string; params?: Record<string, string | number> };
  /** What one tap does: open a place (view), open a chat, move a to-do to Doing. */
  start: { action: 'open' | 'chat' | 'doing'; view?: string; conversationId?: string; taskId?: number; goalId?: number; day?: string };
  at?: string;
}
export interface NextAnswer {
  next: NextItem | null;
  /** Up to three more, in order. */
  after: NextItem[];
  /** A short line when there is nothing (key for t()). */
  empty?: string;
}
export interface NextDeps {
  approvals?: () => { approvalId: string; conversationId: string; name: string; summary: string; since: string }[];
  /** Calendar events between two instants (default: Today's calendar reader, 5 s). */
  events?: (from: Date, to: Date) => Promise<{ title: string; start: string; allDay: boolean }[]>;
}

/** Another feature's own "next" candidates (a focus block, …): first in the list when they answer. */
export type NextSource = (app: AppContext, now: Date) => NextItem[] | undefined;
const SOURCES = new Set<NextSource>();
export function addNextSource(fn: NextSource): () => void {
  SOURCES.add(fn);
  return () => SOURCES.delete(fn);
}

export const NEXT_LINES = [
  en('She is waiting for your OK'),
  en('Starts in {n} min'),
  en('Was due {when}'),
  en('In Doing on your board'),
  en('Due at {time}'),
  en('A step of your goal “{goal}”, due {when}'),
  en('A step of your goal “{goal}”, late since {when}'),
  en('Next on your calendar today, at {time}'),
  en('Your most important open to-do'),
  en('Nothing needs you right now. Enjoy the space.'),
];

const PRIO = { high: 0, normal: 1, low: 2 } as const;
const byPrio = (a: Task, b: Task) => PRIO[a.priority] - PRIO[b.priority] || String(a.dueAt ?? '9').localeCompare(String(b.dueAt ?? '9')) || a.id - b.id;

export async function whatsNext(app: AppContext, deps: NextDeps = {}): Promise<NextAnswer> {
  const now = app.now();
  const tz = app.settings.get().timeZone || undefined;
  const today = localDay(now, tz);
  const fmtDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(iso));
  const hm = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  const items: NextItem[] = [];

  for (const src of SOURCES) {
    try {
      items.push(...(src(app, now) ?? []));
    } catch {
      /* a source that fails is left out */
    }
  }
  for (const a of deps.approvals?.() ?? []) items.push({ kind: 'approval', title: a.summary || a.name, why: { key: 'She is waiting for your OK' }, start: { action: 'chat', conversationId: a.conversationId }, at: a.since });

  // Calendar: soon (≤ 30 min) first; the rest of today later in the order.
  let events: { title: string; start: string; allDay: boolean }[] = [];
  try {
    const end = dayStartUtc(new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10), tz);
    const read =
      deps.events ??
      (async (a: Date, b: Date) => {
        const t = await import('./today.ts');
        return t.hasCalendar(app) ? await t.calendarEvents(app, a, b, 20, 5000) : [];
      });
    events = (await read(now, end)).filter((e) => !e.allDay && Date.parse(e.start) >= now.getTime()).sort((a, b) => a.start.localeCompare(b.start));
  } catch {
    events = [];
  }
  const soon = events.filter((e) => Date.parse(e.start) - now.getTime() <= 30 * 60_000);
  for (const e of soon) items.push({ kind: 'event', title: e.title || '(no title)', why: { key: 'Starts in {n} min', params: { n: Math.max(0, Math.round((Date.parse(e.start) - now.getTime()) / 60_000)) } }, start: { action: 'open', view: 'calendar', day: today }, at: e.start });

  const open = (app.planner?.tasks({ status: 'open' }) ?? []).filter((t) => t.status === 'open');
  // Due times are instants (a day without a time is 17:00 local, src/planner.ts): late = before now.
  const overdue = open.filter((t) => t.dueAt && Date.parse(t.dueAt) < now.getTime()).sort(byPrio);
  for (const t of overdue) items.push({ kind: 'overdue', title: t.title, why: { key: 'Was due {when}', params: { when: fmtDay(t.dueAt!) } }, start: { action: 'doing', taskId: t.id }, at: t.dueAt! });

  // Cards in Doing (a board column with the doing role), not already listed.
  const listed = new Set(items.filter((i) => i.start.taskId).map((i) => i.start.taskId));
  if (app.planner) {
    const board = app.board ?? boardFor(app.planner);
    for (const t of open.slice(0, 300)) {
      if (listed.has(t.id)) continue;
      try {
        const c = board.card(t.id);
        if (c && board.column(c.columnId)?.role === 'doing') items.push({ kind: 'doing', title: t.title, why: { key: 'In Doing on your board' }, start: { action: 'open', view: 'board', taskId: t.id } });
      } catch {
        /* no board tables */
      }
    }
  }
  const shown = new Set(items.filter((i) => i.start.taskId).map((i) => i.start.taskId));
  const dueToday = open.filter((t) => !shown.has(t.id) && t.dueAt && fmtDay(t.dueAt) === today).sort(byPrio);
  for (const t of dueToday) items.push({ kind: 'due', title: t.title, why: { key: 'Due at {time}', params: { time: hm(t.dueAt!) } }, start: { action: 'doing', taskId: t.id }, at: t.dueAt! });

  // Goal milestones due within 2 days, or late.
  const soonDay = new Date(Date.parse(`${today}T12:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);
  for (const g of app.longGoals?.list({ open: true }) ?? []) {
    if (g.status !== 'active') continue;
    const m = g.milestones.find((x) => x.status === 'todo');
    if (!m?.due || m.due > soonDay) continue;
    items.push({ kind: 'goal', title: m.text, why: { key: m.due < today ? 'A step of your goal “{goal}”, late since {when}' : 'A step of your goal “{goal}”, due {when}', params: { goal: g.title, when: m.due } }, start: { action: 'open', view: 'goals', goalId: g.id }, at: m.due });
  }
  for (const e of events.filter((x) => !soon.includes(x)).slice(0, 1)) items.push({ kind: 'event', title: e.title || '(no title)', why: { key: 'Next on your calendar today, at {time}', params: { time: hm(e.start) } }, start: { action: 'open', view: 'calendar', day: today }, at: e.start });
  const used = new Set(items.filter((i) => i.start.taskId).map((i) => i.start.taskId));
  const best = open.filter((t) => !used.has(t.id)).sort(byPrio)[0];
  if (best) items.push({ kind: 'todo', title: best.title, why: { key: 'Your most important open to-do' }, start: { action: 'doing', taskId: best.id } });

  if (!items.length) return { next: null, after: [], empty: 'Nothing needs you right now. Enjoy the space.' };
  return { next: items[0], after: items.slice(1, 4) };
}

/**
 * Starts a to-do: its card moves to the board's Doing column (the person's click; a repeating one
 * keeps its rhythm). Returns the card's board id so the app can open it.
 */
export function startTask(app: AppContext, taskId: number): { taskId: number; boardId: number } {
  if (!app.planner) throw new Error('No planner here.');
  const t = app.planner.task(taskId);
  if (!t || t.status !== 'open') throw new Error('To-do not found.');
  const board = app.board ?? boardFor(app.planner);
  const c = board.moveToRole(taskId, 'doing', 'me');
  return { taskId, boardId: c.boardId };
}

/** Her tool's text. */
export function nextText(a: NextAnswer, words: (key: string, params?: Record<string, string | number>) => string): string {
  if (!a.next) return words(a.empty ?? 'Nothing needs you right now. Enjoy the space.');
  const line = (i: NextItem) => `${i.title} (${words(i.why.key, i.why.params)})`;
  return [`Next: ${line(a.next)}`, ...a.after.map((i) => `After that: ${line(i)}`)].join('\n');
}
