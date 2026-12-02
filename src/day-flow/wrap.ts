// T207 C (item 14): the evening wrap-up. Opt-in (Settings → Your day), at a time the person picks:
// what got done today, each open item with Tomorrow / Later / Drop in one tap, and one line for the
// journal. About two minutes. In the app (a card in her own chat that opens the wrap-up, and the
// Today tile) and, when chosen, as a message on Telegram or Discord, answered with /wrap there.
// The list is plain facts from the Planner and today's focus blocks (no model).
import type { AppContext } from '../chat.ts';
import { alertApps, appReady, type AppKind } from '../destinations.ts';
import { ownChat } from '../home-chat.ts';
import { en, trOwner } from '../i18n.ts';
import { identityOf } from '../persona.ts';
import { journalFor } from '../journal.ts';
import { localDate } from '../memory-worker.ts';
import { zonedParts, zonedToUtc, type Priority, type Task } from '../planner.ts';
import { dayBounds } from '../today.ts';
import { dndOn } from './dnd.ts';
import { focusOn } from './focus.ts';
import { dayFlowOf, minutesOf } from './settings.ts';
import { clip, dayStore, dayStoreIfAny, DayError } from './store.ts';

export const WRAP_CHOICES = ['tomorrow', 'later', 'drop'] as const;
export type WrapChoice = (typeof WRAP_CHOICES)[number];
export interface WrapItem {
  taskId: number;
  title: string;
  due: string | null;
  overdue: boolean;
  choice: WrapChoice | null;
  /** What it was before the choice (Undo puts it back; a dropped to-do is made again). */
  was?: { title: string; notes: string; priority: Priority; dueAt: string | null; project: string | null };
}
export interface WrapUp {
  day: string;
  sentAt: string | null;
  done: { title: string; kind: 'todo' | 'focus'; note?: string }[];
  open: WrapItem[];
  line: string | null;
  journalId: number | null;
  doneAt: string | null;
}

type Row = Record<string, unknown>;

/** What got done on a local day: to-dos ticked off and focus blocks with what came of them. */
export function doneOn(app: AppContext, day: string): WrapUp['done'] {
  const tz = app.settings.get().timeZone;
  const todos = (app.planner?.tasks({ status: 'done' }) ?? []).filter((t) => t.doneAt && localDate(t.doneAt, tz) === day).map((t) => ({ title: t.title, kind: 'todo' as const }));
  const focus = focusOn(app, day)
    .filter((b) => b.state === 'ended')
    .map((b) => ({ title: b.what, kind: 'focus' as const, ...(b.outcome ? { note: b.outcome } : {}) }));
  return [...todos, ...focus];
}

/** Open to-dos for tonight's list: due today or overdue. */
function openToday(app: AppContext, now: Date): Task[] {
  const tz = app.settings.get().timeZone;
  const end = dayBounds(now, tz).end.getTime();
  return (app.planner?.tasks({ status: 'open' }) ?? []).filter((t) => t.dueAt && Date.parse(t.dueAt) < end).sort((a, b) => (a.dueAt ?? '').localeCompare(b.dueAt ?? '') || a.id - b.id).slice(0, 20);
}

function read(app: AppContext, day: string): WrapUp | undefined {
  const r = dayStoreIfAny(app)?.db.prepare('SELECT * FROM wrap WHERE day = ?').get(day) as Row | undefined;
  if (!r) return undefined;
  let open: WrapItem[] = [];
  try {
    open = JSON.parse(String(r.items_json)) as WrapItem[];
  } catch {
    open = [];
  }
  return { day, sentAt: (r.sent_at as string | null) ?? null, done: doneOn(app, day), open, line: (r.line as string | null) ?? null, journalId: r.journal_id === null || r.journal_id === undefined ? null : Number(r.journal_id), doneAt: (r.done_at as string | null) ?? null };
}

/** Tonight's wrap-up (made with tonight's open items the first time it is opened or sent). */
export function wrapUp(app: AppContext, day?: string): WrapUp {
  const now = app.now();
  const d = day ?? localDate(now, app.settings.get().timeZone);
  const had = read(app, d);
  if (had) {
    // To-dos added later today join the list (each once).
    const known = new Set(had.open.map((x) => x.taskId));
    const more = d === localDate(now, app.settings.get().timeZone) ? openToday(app, now).filter((t) => !known.has(t.id)) : [];
    if (!more.length) return had;
    const open = [...had.open, ...more.map((t) => item(t, now))];
    dayStore(app).db.prepare('UPDATE wrap SET items_json = ? WHERE day = ?').run(JSON.stringify(open), d);
    return { ...had, open };
  }
  const open = openToday(app, now).map((t) => item(t, now));
  dayStore(app).db.prepare('INSERT INTO wrap (day, items_json) VALUES (?, ?) ON CONFLICT(day) DO NOTHING').run(d, JSON.stringify(open));
  return read(app, d)!;
}
const item = (t: Task, now: Date): WrapItem => ({ taskId: t.id, title: t.title, due: t.dueAt, overdue: Boolean(t.dueAt && Date.parse(t.dueAt) < now.getTime()), choice: null });

function save(app: AppContext, w: WrapUp): void {
  dayStore(app).db.prepare('UPDATE wrap SET items_json = ? WHERE day = ?').run(JSON.stringify(w.open), w.day);
  app.events?.publish({ type: 'day', what: 'wrap' });
}

/** Tomorrow at the same local time (09:00 when it had none). */
function tomorrowAt(app: AppContext, due: string | null): string {
  const tz = app.settings.get().timeZone;
  const now = app.now();
  const base = zonedParts(new Date(now.getTime() + 86_400_000), tz);
  const at = due ? zonedParts(new Date(due), tz) : { h: 9, mi: 0 };
  return zonedToUtc(base.y, base.mo, base.d, at.h, at.mi, tz).toISOString();
}

/**
 * One tap on an item: Tomorrow (due tomorrow, same time), Later (no date: it waits on the list), Drop
 * (taken off the list; Undo makes it again) or 'undo'.
 */
export function chooseWrap(app: AppContext, taskId: number, choice: WrapChoice | 'undo', day?: string): WrapUp {
  const w = wrapUp(app, day);
  const it = w.open.find((x) => x.taskId === taskId);
  if (!it) throw new DayError(en('That to-do is not on tonight’s list.'), 404);
  const pl = app.planner;
  if (!pl) throw new DayError(en('The Planner is not available here.'), 404);
  if (choice === 'undo') {
    if (!it.was) return w;
    if (it.choice === 'drop') {
      const t = pl.addTask({ title: it.was.title, notes: it.was.notes, priority: it.was.priority, dueAt: it.was.dueAt, project: it.was.project });
      it.taskId = t.id;
    } else pl.updateTask(it.taskId, { dueAt: it.was.dueAt });
    it.choice = null;
    delete it.was;
  } else {
    if (!(WRAP_CHOICES as readonly string[]).includes(choice)) throw new DayError(en('Pick Tomorrow, Later or Drop.'));
    const t = pl.task(it.taskId);
    if (!t) throw new DayError(en('That to-do is gone.'), 404);
    it.was ??= { title: t.title, notes: t.notes, priority: t.priority, dueAt: t.dueAt, project: t.project };
    if (choice === 'tomorrow') pl.updateTask(t.id, { dueAt: tomorrowAt(app, it.was.dueAt) });
    else if (choice === 'later') pl.updateTask(t.id, { dueAt: null });
    else pl.deleteTask(t.id);
    it.choice = choice;
  }
  app.events?.publish({ type: 'planner', what: 'tasks' });
  save(app, w);
  return w;
}

/** The one line for the journal (written once; again replaces nothing: it adds another entry). */
export function wrapLine(app: AppContext, text: unknown, day?: string): WrapUp {
  const line = clip(text, 1000);
  if (!line) throw new DayError(en('Write a line for your journal first.'));
  const w = wrapUp(app, day);
  const e = journalFor(app).add({ text: line, at: app.now(), timeZone: app.settings.get().timeZone });
  dayStore(app).db.prepare('UPDATE wrap SET line = ?, journal_id = ?, done_at = ? WHERE day = ?').run(line, e.id, app.now().toISOString(), w.day);
  app.events?.publish({ type: 'day', what: 'wrap' });
  return wrapUp(app, w.day);
}

/** "Done for tonight": marks the wrap-up finished (whatever was left unanswered stays as it is). */
export function finishWrap(app: AppContext, day?: string): WrapUp {
  const w = wrapUp(app, day);
  dayStore(app).db.prepare('UPDATE wrap SET done_at = COALESCE(done_at, ?) WHERE day = ?').run(app.now().toISOString(), w.day);
  app.events?.publish({ type: 'day', what: 'wrap' });
  return wrapUp(app, w.day);
}

/** The wrap-up as plain text (Telegram, Discord): what got done, the numbered open items, how to answer. */
export function wrapText(app: AppContext, w: WrapUp): string {
  const s = app.settings.get();
  const tr = (k: string, p?: Record<string, unknown>) => trOwner(k, s, p, identityOf(app.persona));
  const lines = [tr(en('Evening wrap-up.'))];
  lines.push(w.done.length ? tr(en('Done today: {list}'), { list: w.done.map((d) => d.title).join(', ') }) : tr(en('Nothing ticked off today, and that is fine.')));
  const open = w.open.filter((x) => !x.choice);
  if (open.length) {
    lines.push(tr(en('Still open:')));
    w.open.forEach((x, i) => {
      if (!x.choice) lines.push(`${i + 1}. ${x.title}`);
    });
    lines.push(tr(en('Answer /wrap 1 tomorrow, /wrap 2 later or /wrap 3 drop, and /wrap note with one line for your journal.')));
  } else lines.push(tr(en('Nothing left open. Send /wrap note with one line for your journal, if you like.')));
  return lines.join('\n');
}

const CHOICE_WORDS: Record<WrapChoice, RegExp> = {
  tomorrow: /^(t|tomorrow|morgen|manana|mañana|demain|amanha|amanhã|domani)$/i,
  later: /^(l|later|spater|später|luego|despues|después|plus-tard|tard|depois|dopo|piu-tardi)$/i,
  drop: /^(d|drop|weg|streichen|quitar|borrar|supprimer|retirer|largar|tirar|togli|elimina)$/i,
};

/** /wrap from a chat app: the list; "1 tomorrow 2 later"; "note <line>". Returns the reply. */
export function wrapCommand(app: AppContext, args: string): string {
  const s = app.settings.get();
  const tr = (k: string, p?: Record<string, unknown>) => trOwner(k, s, p, identityOf(app.persona));
  const a = args.trim();
  const w = wrapUp(app);
  if (!a) return wrapText(app, w);
  const note = /^(note|journal|notiz|nota|note:)\s+([\s\S]+)$/i.exec(a);
  if (note) {
    wrapLine(app, note[2]);
    return tr(en('Saved in your journal. Good night.'));
  }
  const words = a.replace(/\bplus tard\b/gi, 'plus-tard').replace(/\bpiù tardi\b/gi, 'piu-tardi').split(/[\s,;]+/).filter(Boolean);
  const said: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const n = Number(words[i]);
    if (!Number.isInteger(n) || n < 1) continue;
    const word = (words[i + 1] ?? '').normalize('NFC');
    const choice = (Object.keys(CHOICE_WORDS) as WrapChoice[]).find((c) => CHOICE_WORDS[c].test(word));
    const it = w.open[n - 1];
    if (!choice || !it) continue;
    try {
      chooseWrap(app, it.taskId, choice);
      said.push(`${n}. ${it.title}: ${tr(choice === 'tomorrow' ? en('tomorrow') : choice === 'later' ? en('later') : en('dropped'))}`);
    } catch {
      /* a to-do that is gone is skipped */
    }
    i++;
  }
  if (!said.length) return tr(en('Send /wrap 1 tomorrow, /wrap 2 later, /wrap 3 drop, or /wrap note and a line for your journal.'));
  return said.join('\n');
}

/**
 * On the tick: at the chosen time, once a day, the wrap-up goes out (her own chat, a notification,
 * and Telegram/Discord when chosen). Do not disturb makes it wait (until it ends, the same evening).
 */
export function wrapDue(app: AppContext, now: Date = app.now()): boolean {
  if (app.demo) return false;
  const s = app.settings.get();
  const set = dayFlowOf(s);
  if (!set.wrap.on) return false;
  const tz = s.timeZone;
  const p = zonedParts(now, tz);
  if (p.h * 60 + p.mi < minutesOf(set.wrap.at)) return false;
  const day = localDate(now, tz);
  if (read(app, day)?.sentAt) return false;
  if (dndOn(app, now)) return false;
  const w = wrapUp(app, day);
  dayStore(app).db.prepare('UPDATE wrap SET sent_at = ? WHERE day = ?').run(now.toISOString(), day);
  const tr = (k: string, p0?: Record<string, unknown>) => trOwner(k, s, p0, identityOf(app.persona));
  const open = w.open.filter((x) => !x.choice).length;
  const text = open ? tr(en('Time for your evening wrap-up: {done} done today, {open} still open. Two minutes: pick Tomorrow, Later or Drop for each, and one line for your journal.'), { done: w.done.length, open }) : tr(en('Time for your evening wrap-up: {done} done today and nothing left open. One line for your journal?'), { done: w.done.length });
  const conv = ownChat(app);
  if (conv) {
    const msg = app.store.addMessage(conv.id, 'assistant', text, { wrapUp: day });
    app.events?.publish({ type: 'message', conversationId: conv.id, message: { id: msg.id, role: msg.role, content: msg.content, createdAt: msg.createdAt, meta: msg.meta }, reason: 'reminder' });
  }
  if (set.wrap.apps) {
    const kinds = (['telegram', 'discord'] as AppKind[]).filter((k) => appReady(app, k));
    if (kinds.length) alertApps(app, { apps: kinds, to: [] }, wrapText(app, w), true);
  }
  void app.push?.notifyOwner(tr(en('Evening wrap-up')), text, conv?.id ?? '', `wrap-${day}`).catch(() => undefined);
  app.events?.publish({ type: 'day', what: 'wrap' });
  return true;
}
