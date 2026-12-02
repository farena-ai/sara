// T207 C (item 12): focus blocks. Start one (25, 50 or 90 minutes, or a custom length) with what you
// are on and, if it is for a project, which one. While it runs: a timer in the header and on Today,
// do not disturb follows it (src/day-flow/dnd.ts, unless turned off in Settings), and she keeps her
// replies short (the "Quiet when I'm focused" line, src/turn-context.ts). When it ends (on the tick, or
// Stop) she asks what got done; the answer becomes a journal entry and, for a project, time in time
// tracking (src/work/time.ts), the same entries as "Clients and hours".
import type { AppContext } from '../chat.ts';
import { ownChat } from '../home-chat.ts';
import { en, trOwner } from '../i18n.ts';
import { identityOf } from '../persona.ts';
import { journalFor } from '../journal.ts';
import { localDate } from '../memory-worker.ts';
import { timeStoreOf } from '../work/time.ts';
import { dayFlowOf } from './settings.ts';
import { clip, dayStore, dayStoreIfAny, DayError } from './store.ts';
import { addNextSource } from '../whats-next.ts';

export interface FocusBlock {
  id: number;
  what: string;
  project: string | null;
  minutes: number;
  startedAt: string;
  endsAt: string;
  endedAt: string | null;
  state: 'running' | 'ended';
  /** She asked what got done (the chat line and the timer card). */
  asked: boolean;
  outcome: string | null;
  journalId: number | null;
  timeId: number | null;
}
type Row = Record<string, unknown>;
const toBlock = (r: Row): FocusBlock => ({
  id: Number(r.id),
  what: String(r.what),
  project: (r.project as string | null) || null,
  minutes: Number(r.minutes),
  startedAt: String(r.started_at),
  endsAt: String(r.ends_at),
  endedAt: (r.ended_at as string | null) ?? null,
  state: r.state === 'running' ? 'running' : 'ended',
  asked: Number(r.asked) === 1,
  outcome: (r.outcome as string | null) ?? null,
  journalId: r.journal_id === null || r.journal_id === undefined ? null : Number(r.journal_id),
  timeId: r.time_id === null || r.time_id === undefined ? null : Number(r.time_id),
});

export const FOCUS_MIN = 5;
export const FOCUS_MAX = 240;

export function focusBlock(app: AppContext, id: number): FocusBlock | undefined {
  const r = dayStore(app).db.prepare('SELECT * FROM focus WHERE id = ?').get(id) as Row | undefined;
  return r ? toBlock(r) : undefined;
}

/** The block running now (none after its end, even before the tick has closed it). */
export function currentFocus(app: AppContext, now: Date = app.now()): FocusBlock | undefined {
  const s = dayStoreIfAny(app);
  if (!s) return undefined;
  const r = s.db.prepare("SELECT * FROM focus WHERE state = 'running' ORDER BY id DESC LIMIT 1").get() as Row | undefined;
  const b = r ? toBlock(r) : undefined;
  return b && Date.parse(b.endsAt) > now.getTime() ? b : undefined;
}

/** Ended blocks still waiting for "what got done" (the last day). */
export function waitingFocus(app: AppContext, now: Date = app.now()): FocusBlock[] {
  const s = dayStoreIfAny(app);
  if (!s) return [];
  const since = new Date(now.getTime() - 24 * 3_600_000).toISOString();
  return (s.db.prepare("SELECT * FROM focus WHERE state = 'ended' AND outcome IS NULL AND ended_at >= ? ORDER BY id DESC LIMIT 5").all(since) as Row[]).map(toBlock);
}

/** Blocks of one local day (Today's tile, the wrap-up). */
export function focusOn(app: AppContext, day: string): FocusBlock[] {
  const s = dayStoreIfAny(app);
  if (!s) return [];
  const tz = app.settings.get().timeZone;
  const since = new Date(Date.parse(`${day}T00:00:00Z`) - 36 * 3_600_000).toISOString();
  return (s.db.prepare('SELECT * FROM focus WHERE started_at >= ? ORDER BY id').all(since) as Row[]).map(toBlock).filter((b) => localDate(b.startedAt, tz) === day);
}

/** Starts a block (a running one ends first, as if Stop was pressed). */
export function startFocus(app: AppContext, o: { what?: unknown; minutes?: unknown; project?: unknown }): FocusBlock {
  const set = dayFlowOf(app.settings.get());
  const what = clip(o.what, 200) || trOwner(en('Focus block'), app.settings.get());
  const minutes = o.minutes === undefined || o.minutes === null || o.minutes === '' ? set.focus.minutes : Math.round(Number(o.minutes));
  if (!Number.isFinite(minutes) || minutes < FOCUS_MIN || minutes > FOCUS_MAX) throw new DayError(en('A focus block is 5 to 240 minutes.'));
  const project = clip(o.project, 120) || null;
  if (currentFocus(app)) stopFocus(app);
  const now = app.now();
  const s = dayStore(app);
  const id = Number(s.db.prepare('INSERT INTO focus (what, project, minutes, started_at, ends_at) VALUES (?, ?, ?, ?, ?)').run(what, project, minutes, now.toISOString(), new Date(now.getTime() + minutes * 60_000).toISOString()).lastInsertRowid);
  s.set('dnd.focusOff', null);
  app.events?.publish({ type: 'day', what: 'focus' });
  app.events?.publish({ type: 'day', what: 'dnd' });
  return focusBlock(app, id)!;
}

/** Ends the running block now (early). She asks what got done, like at the end. */
export function stopFocus(app: AppContext): FocusBlock | undefined {
  const s = dayStoreIfAny(app);
  const r = s?.db.prepare("SELECT * FROM focus WHERE state = 'running' ORDER BY id DESC LIMIT 1").get() as Row | undefined;
  if (!s || !r) return undefined;
  const now = app.now().toISOString();
  const end = Date.parse(String(r.ends_at)) < Date.parse(now) ? String(r.ends_at) : now;
  s.db.prepare("UPDATE focus SET state = 'ended', ended_at = ? WHERE id = ?").run(end, Number(r.id));
  app.events?.publish({ type: 'day', what: 'focus' });
  app.events?.publish({ type: 'day', what: 'dnd' });
  return focusBlock(app, Number(r.id));
}

/** Adds minutes to the running block ("Five more minutes"). */
export function extendFocus(app: AppContext, minutes: unknown): FocusBlock {
  const b = currentFocus(app);
  if (!b) throw new DayError(en('No focus block is running.'), 404);
  const n = Math.round(Number(minutes));
  if (!Number.isFinite(n) || n < 1 || b.minutes + n > FOCUS_MAX) throw new DayError(en('A focus block is 5 to 240 minutes.'));
  dayStore(app).db.prepare('UPDATE focus SET minutes = minutes + ?, ends_at = ? WHERE id = ?').run(n, new Date(Date.parse(b.endsAt) + n * 60_000).toISOString(), b.id);
  app.events?.publish({ type: 'day', what: 'focus' });
  return focusBlock(app, b.id)!;
}

/**
 * On the tick: a block whose time is up ends, and she asks what got done, once (a line in her own
 * chat and a notification). Returns the blocks that ended.
 */
export function focusDue(app: AppContext, now: Date = app.now()): FocusBlock[] {
  const s = dayStoreIfAny(app);
  if (!s) return [];
  const due = (s.db.prepare("SELECT * FROM focus WHERE state = 'running' AND ends_at <= ?").all(now.toISOString()) as Row[]).map(toBlock);
  for (const b of due) s.db.prepare("UPDATE focus SET state = 'ended', ended_at = ends_at WHERE id = ?").run(b.id);
  const ended = (s.db.prepare("SELECT * FROM focus WHERE state = 'ended' AND asked = 0 AND outcome IS NULL").all() as Row[]).map(toBlock);
  for (const b of ended) askWhatGotDone(app, b);
  if (due.length || ended.length) {
    app.events?.publish({ type: 'day', what: 'focus' });
    app.events?.publish({ type: 'day', what: 'dnd' });
  }
  return ended;
}

function askWhatGotDone(app: AppContext, b: FocusBlock): void {
  const s = app.settings.get();
  dayStore(app).db.prepare('UPDATE focus SET asked = 1 WHERE id = ?').run(b.id);
  if (app.demo) return;
  const text = trOwner(en('Your focus block on “{what}” is done. What got done? Tell me here or on the timer card, and I’ll put it in your journal.'), s, { what: b.what });
  const conv = ownChat(app);
  if (conv) {
    const msg = app.store.addMessage(conv.id, 'assistant', text, { focusEnd: b.id });
    app.events?.publish({ type: 'message', conversationId: conv.id, message: { id: msg.id, role: msg.role, content: msg.content, createdAt: msg.createdAt, meta: msg.meta }, reason: 'reminder' });
  }
  void app.push?.notifyOwner(trOwner(en('Focus block done'), s, undefined, identityOf(app.persona)), text, conv?.id ?? '', `focus-${b.id}`).catch(() => undefined);
}

const hm = (iso: string, tz?: string): string => new Intl.DateTimeFormat('en-GB', { timeZone: tz || undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

/** The person's own database for hours (the main companion's, like time tracking everywhere). */
function workDb(app: AppContext) {
  try {
    return app.companions?.main.app.store.db ?? app.store.db;
  } catch {
    return app.store.db;
  }
}

/**
 * What got done: a journal entry ("Focus, 50 min: the report. Done: …") and, for a project, the time in
 * time tracking (start to end, or the minutes when that time is already logged). Empty words skip the
 * journal but still log the time.
 */
export function finishFocus(app: AppContext, id: number, outcome: unknown): FocusBlock {
  const b = focusBlock(app, id);
  if (!b) throw new DayError(en('That focus block is gone.'), 404);
  if (b.state === 'running') stopFocus(app);
  const cur = focusBlock(app, id)!;
  if (cur.outcome !== null) throw new DayError(en('That focus block is already written down.'), 409);
  const done = clip(outcome, 1000);
  const s = app.settings.get();
  const tz = s.timeZone;
  const end = cur.endedAt ?? app.now().toISOString();
  const mins = Math.max(1, Math.round((Date.parse(end) - Date.parse(cur.startedAt)) / 60_000));
  let journalId: number | null = null;
  if (done) {
    const text = trOwner(en('Focus, {n} min: {what}. Done: {done}'), s, { n: mins, what: cur.what, done });
    journalId = journalFor(app).add({ text, at: new Date(end), timeZone: tz }).id;
  }
  let timeId: number | null = null;
  if (cur.project && mins >= 6) {
    const times = timeStoreOf(workDb(app), app.now);
    const day = localDate(cur.startedAt, tz);
    const note = clip(`${cur.what}${done ? `: ${done}` : ''}`, 300);
    try {
      timeId = times.add({ day, start: hm(cur.startedAt, tz), end: hm(end, tz), project: cur.project, note }, tz).id;
    } catch {
      try {
        timeId = times.add({ day, hours: mins / 60, project: cur.project, note }, tz).id;
      } catch {
        timeId = null;
      }
    }
  }
  dayStore(app).db.prepare('UPDATE focus SET outcome = ?, asked = 1, journal_id = ?, time_id = ? WHERE id = ?').run(done, journalId, timeId, id);
  app.events?.publish({ type: 'day', what: 'focus' });
  return focusBlock(app, id)!;
}

/** "Skip": nothing to write down (no journal entry; the time is still logged for a project). */
export function skipFocusNote(app: AppContext, id: number): FocusBlock {
  return finishFocus(app, id, '');
}

/** Short replies while a block runs (Settings → Your day: on by default). */
export function focusShortNow(app: AppContext): boolean {
  try {
    return Boolean(currentFocus(app)) && dayFlowOf(app.settings.get()).focus.short;
  } catch {
    return false;
  }
}

// T207: a running focus block is the first answer of "what's next" (src/whats-next.ts, order 1).
export const FOCUS_NEXT_LINE = en('You are focusing until {time}');
addNextSource((app, now) => {
  const b = currentFocus(app, now);
  if (!b) return undefined;
  const tz = app.settings.get().timeZone || undefined;
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(new Date(b.endsAt));
  return [{ kind: 'focus', title: b.what || trOwner('Focus', app.settings.get()), why: { key: FOCUS_NEXT_LINE, params: { time } }, start: { action: 'open', view: 'today' }, at: b.startedAt }];
});
