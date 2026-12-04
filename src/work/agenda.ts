// T212 W4 (Noetrel 4.0.0): meetings end to end. The meeting notes, action items and follow-up drafts
// already exist (src/meetings.ts: notes, action items to the Planner, follow-up emails per attendee
// group); 4.0.0 adds the part before the meeting and closes the loop after it:
// - Agenda prep: for a meeting in his calendar (the next 7 days), she gathers what is open with those
//   people: action items and questions left from earlier meetings with them (src/meetings.ts) and
//   recent mail with them (subjects and first lines), then a small model writes a short agenda (goal,
//   topics with minutes, questions, what to prepare). Without a model the agenda is put together from
//   the same parts in code. He edits it, keeps it in the Library, or emails it to the attendees, and
//   emailing is an approval card first.
// - After: action items go to the board (a card on the general board) as well as the Planner, and a
//   follow-up email is sent only after the approval card (src/routes/meetings.ts).
import type { DatabaseSync } from 'node:sqlite';
import type { AppContext } from '../chat.ts';
import { fenceLines } from '../cheap.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import { en } from '../i18n.ts';
import { allEvents, calendarSources } from '../mail/calendars.ts';
import { addressOf } from '../mail/types.ts';
import { privateLocalOn } from '../net-guard.ts';
import { askModel, clip, EMAIL, jsonIn, longText, mailReady, NoMailbox, runMail, WorkError, workDeps } from './common.ts';
import { gatherThreads } from '../biz/followups.ts';

export const AGENDA = { days: 7, mailDays: 21, maxItems: 10, keep: 60 } as const;

export interface UpcomingMeeting {
  id: string;
  title: string;
  start: string;
  end?: string;
  attendees: string[];
  account?: string;
  /** An agenda already made for it. */
  agendaId: number | null;
}
export interface AgendaItem {
  topic: string;
  minutes: number;
  owner: string;
  notes: string;
}
export interface Agenda {
  id: number;
  eventId: string;
  title: string;
  start: string;
  attendees: string[];
  goal: string;
  items: AgendaItem[];
  questions: string[];
  prep: string[];
  /** Where the parts came from (shown under the agenda). */
  sources: string[];
  docId: number | null;
  emailed: boolean;
  createdAt: string;
}
export type EventsReader = (from: Date, to: Date) => Promise<{ id: string; title: string; start: string; end?: string; allDay?: boolean; attendees?: string[]; account?: string }[]>;

const SCHEMA = defineSchema('work-agenda', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS desk_agendas (id INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL, title TEXT NOT NULL, start TEXT NOT NULL, attendees TEXT NOT NULL DEFAULT '[]', body TEXT NOT NULL DEFAULT '{}', doc_id INTEGER, emailed INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS desk_agendas_event ON desk_agendas (event_id, id);`);
});
const db = (app: AppContext): DatabaseSync => {
  ensureSchema(app.store.db, SCHEMA);
  return app.store.db;
};

const EVENTS = new WeakMap<object, EventsReader>();
/** Tests: the calendar (default: every connected calendar, src/mail/calendars.ts). */
export function setAgendaEvents(app: object, r: EventsReader): void {
  EVENTS.set(app, r);
}

/** The agenda as Markdown (the Library copy and the email). */
export function agendaMarkdown(a: Pick<Agenda, 'title' | 'start' | 'attendees' | 'goal' | 'items' | 'questions' | 'prep'>): string {
  const total = a.items.reduce((n, i) => n + (i.minutes || 0), 0);
  return [
    `# Agenda: ${a.title}`,
    `${a.start.replace('T', ' ').slice(0, 16)}${a.attendees.length ? ` · ${a.attendees.join(', ')}` : ''}`,
    a.goal ? `\n**Goal:** ${a.goal}` : '',
    '\n## Topics',
    ...a.items.map((i, n) => `${n + 1}. ${i.topic}${i.minutes ? ` (${i.minutes} min)` : ''}${i.owner ? ` · ${i.owner}` : ''}${i.notes ? `\n   ${i.notes}` : ''}`),
    total ? `\nAbout ${total} minutes.` : '',
    a.questions.length ? '\n## Questions to settle' : '',
    ...a.questions.map((q) => `- ${q}`),
    a.prep.length ? '\n## To prepare' : '',
    ...a.prep.map((p) => `- ${p}`),
  ].filter((l) => l !== '').join('\n');
}

const cleanItems = (v: unknown): AgendaItem[] =>
  (Array.isArray(v) ? v : [])
    .map((x) => (typeof x === 'string' ? { topic: x } : (x as Partial<AgendaItem>)))
    .map((x) => ({ topic: clip(x?.topic, 200), minutes: Math.min(240, Math.max(0, Math.round(Number(x?.minutes) || 0))), owner: clip(x?.owner, 80), notes: clip(x?.notes, 400) }))
    .filter((x) => x.topic)
    .slice(0, AGENDA.maxItems);
const cleanList = (v: unknown, n = 8): string[] => (Array.isArray(v) ? v.map((x) => clip(x, 300)).filter(Boolean).slice(0, n) : []);

type Row = { id: number; event_id: string; title: string; start: string; attendees: string; body: string; doc_id: number | null; emailed: number; created_at: string };
const toAgenda = (r: Row): Agenda => {
  const b = JSON.parse(r.body) as Partial<Agenda>;
  return { id: r.id, eventId: r.event_id, title: r.title, start: r.start, attendees: JSON.parse(r.attendees) as string[], goal: b.goal ?? '', items: b.items ?? [], questions: b.questions ?? [], prep: b.prep ?? [], sources: b.sources ?? [], docId: r.doc_id, emailed: Boolean(r.emailed), createdAt: r.created_at };
};

export class Agendas {
  readonly #app: AppContext;
  constructor(app: AppContext) {
    this.#app = app;
  }
  async #events(from: Date, to: Date) {
    const r = EVENTS.get(this.#app);
    if (r) return r(from, to);
    if (privateLocalOn()) return [];
    return (await allEvents(calendarSources(this.#app), from, to, 30, AbortSignal.timeout(10_000))).events;
  }
  /** Meetings with other people in the next days (events with at least one other attendee). */
  async upcoming(days: number = AGENDA.days): Promise<UpcomingMeeting[]> {
    const now = this.#app.now();
    const mine = new Set((this.#app.mailAccounts?.list() ?? []).map((a) => a.address.toLowerCase()));
    const list = await this.#events(now, new Date(now.getTime() + days * 86_400_000));
    const made = new Map((db(this.#app).prepare('SELECT event_id, MAX(id) AS id FROM desk_agendas GROUP BY event_id').all() as { event_id: string; id: number }[]).map((r) => [r.event_id, r.id]));
    return list
      .filter((e) => !e.allDay)
      .map((e) => ({ id: e.id, title: clip(e.title, 200) || 'Meeting', start: e.start, ...(e.end ? { end: e.end } : {}), attendees: (e.attendees ?? []).map((a) => addressOf(a)).filter((a) => EMAIL.test(a) && !mine.has(a)).slice(0, 30), ...(e.account ? { account: e.account } : {}), agendaId: made.get(e.id) ?? null }))
      .filter((e) => e.attendees.length)
      .sort((a, b) => a.start.localeCompare(b.start))
      .slice(0, 20);
  }
  list(): Agenda[] {
    return (db(this.#app).prepare('SELECT * FROM desk_agendas ORDER BY id DESC LIMIT 30').all() as Row[]).map(toAgenda);
  }
  get(id: number): Agenda {
    const r = db(this.#app).prepare('SELECT * FROM desk_agendas WHERE id = ?').get(id) as Row | undefined;
    if (!r) throw new WorkError(404, en('Not found'));
    return toAgenda(r);
  }

  /** What is open with these people: earlier meetings' open items and questions, and recent mail. */
  async #context(attendees: string[]): Promise<{ open: string[]; questions: string[]; mail: string[]; sources: string[] }> {
    const who = new Set(attendees.map((a) => a.toLowerCase()));
    const open: string[] = [];
    const questions: string[] = [];
    const sources: string[] = [];
    for (const m of this.#app.meetings?.list() ?? []) {
      const n = m.notes;
      if (!n) continue;
      const shared = (n.event?.attendees ?? []).some((a) => who.has(addressOf(a)));
      if (!shared) continue;
      const before = open.length + questions.length;
      for (const a of n.actions) if (!a.taskId) open.push(`${a.task}${a.owner ? ` (${a.owner})` : ''}`);
      for (const q of n.questions ?? []) questions.push(q);
      if (open.length + questions.length > before) sources.push(`meeting: ${m.title}`);
    }
    const mail: string[] = [];
    try {
      const d = workDeps(this.#app).readThreads;
      const { threads } = d ? await d(AGENDA.mailDays) : await gatherThreads(this.#app, AGENDA.mailDays, AbortSignal.timeout(30_000));
      for (const t of threads) {
        const people = [t.from, t.to, t.cc].join(',').toLowerCase();
        if (![...who].some((a) => people.includes(a))) continue;
        mail.push(`${clip(t.subject, 160)}: ${clip(t.snippet, 200)}`);
        if (mail.length >= 8) break;
      }
      if (mail.length) sources.push(`${mail.length} recent emails`);
    } catch {
      /* no mailbox: the agenda is made from the rest */
    }
    return { open: open.slice(0, 12), questions: questions.slice(0, 8), mail, sources };
  }

  /** Makes (or makes again) the agenda for one upcoming meeting. `notes`: his own words on what it is for. */
  async prepare(eventId: string, notes = ''): Promise<Agenda> {
    const ev = (await this.upcoming(30)).find((e) => e.id === eventId);
    if (!ev) throw new WorkError(404, en('That meeting is not in your calendar in the next days.'));
    const c = await this.#context(ev.attendees);
    const parts = [
      `Meeting: ${ev.title}, ${ev.start}, with ${ev.attendees.join(', ')}`,
      notes ? `What ${this.#app.settings.get().ownerName || 'the owner'} wants from it (his words): ${clip(notes, 1000)}` : '',
    ].filter(Boolean);
    const data = [...c.open.map((x) => `Open action item: ${x}`), ...c.questions.map((x) => `Open question: ${x}`), ...c.mail.map((x) => `Recent email: ${x}`)];
    const out = await askModel(this.#app, 'agenda', 'You prepare a short meeting agenda. Answer with one JSON object: {"goal": one sentence, "items": [{"topic", "minutes", "owner", "notes"}] (3 to 7 topics, realistic minutes), "questions": [open questions to settle], "prep": [what to prepare or bring]}. Use the open items and emails when they fit; never invent facts, figures or promises.', `${parts.join('\n')}\n\n${data.length ? fenceLines(data, 'What is open with these people') : '(nothing open on record)'}`, 700);
    const got = jsonIn<{ goal?: unknown; items?: unknown; questions?: unknown; prep?: unknown }>(out);
    const items = cleanItems(got?.items);
    const body = {
      goal: clip(got?.goal, 300) || (notes ? clip(notes, 300) : ''),
      // Without a model: the open items and questions become the topics.
      items: items.length ? items : cleanItems([...(notes ? [{ topic: clip(notes, 200), minutes: 10 }] : []), ...c.open.map((o) => ({ topic: o, minutes: 5 })), ...c.mail.slice(0, 3).map((m) => ({ topic: m.split(':')[0], minutes: 5 }))]),
      questions: got ? cleanList(got.questions) : c.questions,
      prep: cleanList(got?.prep),
      sources: c.sources,
    };
    if (!body.items.length) body.items = [{ topic: ev.title, minutes: 15, owner: '', notes: '' }];
    const r = db(this.#app).prepare('INSERT INTO desk_agendas (event_id, title, start, attendees, body, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(ev.id, ev.title, ev.start, JSON.stringify(ev.attendees), JSON.stringify(body), this.#app.now().toISOString());
    db(this.#app).prepare('DELETE FROM desk_agendas WHERE id NOT IN (SELECT id FROM desk_agendas ORDER BY id DESC LIMIT ?)').run(AGENDA.keep);
    return this.get(Number(r.lastInsertRowid));
  }
  edit(id: number, v: { goal?: unknown; items?: unknown; questions?: unknown; prep?: unknown }): Agenda {
    const a = this.get(id);
    const body = { goal: v.goal !== undefined ? clip(v.goal, 300) : a.goal, items: v.items !== undefined ? cleanItems(v.items) : a.items, questions: v.questions !== undefined ? cleanList(v.questions) : a.questions, prep: v.prep !== undefined ? cleanList(v.prep) : a.prep, sources: a.sources };
    db(this.#app).prepare('UPDATE desk_agendas SET body = ? WHERE id = ?').run(JSON.stringify(body), id);
    return this.get(id);
  }
  /** Keeps it as a Markdown document in the Library. */
  keep(id: number): Agenda {
    const a = this.get(id);
    const lib = this.#app.library;
    if (!lib) throw new WorkError(409, en('The Library is not available here.'));
    const name = `Agenda - ${a.title.replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 100)} - ${a.start.slice(0, 10)}.md`;
    const doc = lib.add({ name, bytes: Buffer.from(agendaMarkdown(a), 'utf8'), keep: true, origin: 'library', learn: false });
    db(this.#app).prepare('UPDATE desk_agendas SET doc_id = ? WHERE id = ?').run(doc.id, id);
    return this.get(id);
  }
  /** Emailing the agenda waits for the approval card: `run` sends it after Allow. */
  emailPlan(id: number): { summary: string; run: () => Promise<string>; agenda: Agenda } {
    const a = this.get(id);
    if (privateLocalOn()) throw new WorkError(409, en('In private local mode Sara sends no email.'));
    if (!a.attendees.length) throw new WorkError(400, en('Give at least one address.'));
    if (!mailReady(this.#app)) throw new NoMailbox();
    const subject = `Agenda: ${a.title}`;
    const body = agendaMarkdown(a).replace(/^# .*\n/, '');
    const summary = `SEND the agenda of "${a.title}"\nTo: ${a.attendees.join(', ')}\nSubject: ${subject}\n\n${body.slice(0, 3000)}`;
    const run = async (): Promise<string> => {
      await runMail(this.#app, true, { to: a.attendees.join(', '), subject, body: longText(body, 20_000) });
      db(this.#app).prepare('UPDATE desk_agendas SET emailed = 1 WHERE id = ?').run(id);
      return `Sent the agenda of "${a.title}" to ${a.attendees.join(', ')}.`;
    };
    return { summary, run, agenda: a };
  }
}

const ONE = new WeakMap<object, Agendas>();
export function agendasFor(app: AppContext): Agendas {
  let a = ONE.get(app);
  if (!a) ONE.set(app, (a = new Agendas(app)));
  return a;
}
