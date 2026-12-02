// T207 C: her tools for Your day, so she can do it when asked in chat: capture, focus,
// do_not_disturb, plan_my_day, wrap_up. Each only changes the person's own Planner, journal, time
// tracking and day store; nothing leaves this computer (Google Calendar stays with calendar_add,
// which asks the owner first).
import type { AppContext } from '../chat.ts';
import { formatLocal } from '../planner.ts';
import { ToolError, type Tool } from '../tools/types.ts';
import { addCapture, CAPTURE_KINDS, dropCapture, fileCapture, listCaptures, sortCapture } from './capture.ts';
import { dndNow, setDnd } from './dnd.ts';
import { currentFocus, extendFocus, finishFocus, startFocus, stopFocus, waitingFocus } from './focus.ts';
import { acceptPlan, clearDrafts, planDay, planView, setEstimate } from './plan.ts';
import { DayError } from './store.ts';
import { chooseWrap, wrapLine, wrapText, wrapUp, WRAP_CHOICES, type WrapChoice } from './wrap.ts';

export const DAY_TOOLS = ['capture', 'focus', 'do_not_disturb', 'plan_my_day', 'wrap_up'] as const;

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const wrapErr = async (fn: () => string | Promise<string>): Promise<string> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof DayError) throw new ToolError(err.message);
    throw err;
  }
};

export function createDayTools(get: () => AppContext): Tool[] {
  const tz = () => get().settings.get().timeZone;
  const when = (iso: string | null) => (iso ? formatLocal(iso, tz()) : 'no time');

  const capture: Tool = {
    defaultPermission: 'auto',
    source: 'built-in',
    changes: true,
    spec: {
      name: 'capture',
      description:
        "The owner's capture inbox (quick thoughts kept to sort later). add: keep a thought now (when he says \"capture this\", \"note that down for later\", \"+ …\"). list: what waits in the inbox, with your guess for each. file: sort one (id; optional kind todo/note/idea/event, title, when) into the Planner. drop: let one go. Prefer add when he only wants it kept; file once he says what it is.",
      parameters: obj({ action: { type: 'string', enum: ['add', 'list', 'file', 'drop'] }, text: { type: 'string', description: 'add: the thought, in his words' }, id: { type: 'number' }, kind: { type: 'string', enum: [...CAPTURE_KINDS] }, title: { type: 'string' }, when: { type: 'string', description: 'Local time like "tomorrow 15:00"' } }, ['action']),
    },
    summarize: (a) => `capture ${String(a.action ?? '')}${a.text ? `: ${String(a.text).slice(0, 60)}` : a.id ? ` #${String(a.id)}` : ''}`,
    run: (args) =>
      wrapErr(async () => {
        const app = get();
        switch (String(args.action)) {
          case 'add': {
            const c = addCapture(app, args.text, 'chat');
            void sortCapture(app, c.id).catch(() => undefined);
            return `Captured #${c.id}. It waits in his capture inbox (header button or Alt+Q) to be sorted.`;
          }
          case 'list': {
            const list = listCaptures(app);
            if (!list.length) return 'The capture inbox is empty.';
            return list.map((c) => `#${c.id} (${c.source}) ${c.text.slice(0, 200)}${c.guess ? ` → guess: ${c.guess.kind} "${c.guess.title}"${c.guess.when ? ` at ${c.guess.when}` : ''}` : ''}`).join('\n');
          }
          case 'file': {
            const r = fileCapture(app, Number(args.id), { kind: args.kind, title: args.title, when: args.when });
            return `Filed #${r.capture.id} as ${r.capture.guess?.kind ?? 'todo'} (${r.made}).`;
          }
          case 'drop':
            dropCapture(app, Number(args.id));
            return `Let #${String(args.id)} go.`;
          default:
            throw new ToolError('action must be add, list, file or drop.');
        }
      }),
  };

  const focus: Tool = {
    defaultPermission: 'auto',
    source: 'built-in',
    changes: true,
    spec: {
      name: 'focus',
      description:
        'Focus blocks: a timer for focused work. start (what; minutes 5-240, default from his settings; optional project name for time tracking), status, stop (ends it early), more (minutes to add), done (id + outcome: what got done, when he tells you after a block; it goes into his journal and, for a project, time tracking). While a block runs, do not disturb is on and you keep replies short.',
      parameters: obj({ action: { type: 'string', enum: ['start', 'status', 'stop', 'more', 'done'] }, what: { type: 'string' }, minutes: { type: 'number' }, project: { type: 'string' }, id: { type: 'number' }, outcome: { type: 'string' } }, ['action']),
    },
    summarize: (a) => `focus ${String(a.action ?? '')}${a.what ? `: ${String(a.what).slice(0, 60)}` : ''}${a.minutes ? ` (${String(a.minutes)} min)` : ''}`,
    run: (args) =>
      wrapErr(() => {
        const app = get();
        switch (String(args.action)) {
          case 'start': {
            const b = startFocus(app, { what: args.what, minutes: args.minutes, project: args.project });
            return `Focus block #${b.id} started: "${b.what}" for ${b.minutes} min, until ${when(b.endsAt)}. Do not disturb follows it.`;
          }
          case 'status': {
            const b = currentFocus(app);
            const wait = waitingFocus(app);
            const left = b ? Math.max(0, Math.round((Date.parse(b.endsAt) - app.now().getTime()) / 60_000)) : 0;
            return [b ? `Running: #${b.id} "${b.what}", ${left} min left.` : 'No focus block is running.', ...wait.map((w) => `Waiting for what got done: #${w.id} "${w.what}" (${w.minutes} min).`)].join('\n');
          }
          case 'stop': {
            const b = stopFocus(app);
            return b ? `Stopped #${b.id} "${b.what}". Ask him what got done.` : 'No focus block is running.';
          }
          case 'more': {
            const b = extendFocus(app, args.minutes ?? 5);
            return `#${b.id} now ends ${when(b.endsAt)}.`;
          }
          case 'done': {
            const id = args.id !== undefined ? Number(args.id) : waitingFocus(app)[0]?.id;
            if (!id) throw new ToolError('No focus block is waiting for what got done.');
            const b = finishFocus(app, id, args.outcome);
            return `Written down for #${b.id}${b.journalId ? ' in his journal' : ''}${b.timeId ? `, and ${b.project}'s time is logged` : ''}.`;
          }
          default:
            throw new ToolError('action must be start, status, stop, more or done.');
        }
      }),
  };

  const dnd: Tool = {
    defaultPermission: 'auto',
    source: 'built-in',
    changes: true,
    spec: {
      name: 'do_not_disturb',
      description: "The owner's do-not-disturb switch: holds notifications, your own messages first, Telegram/Discord pings and voice until it ends, then one summary. Approvals still come, silently. status, on (minutes, or until \"morning\" or \"off\" = until he turns it off), off.",
      parameters: obj({ action: { type: 'string', enum: ['status', 'on', 'off'] }, minutes: { type: 'number' }, until: { type: 'string', enum: ['morning', 'off'] } }, ['action']),
    },
    summarize: (a) => `do not disturb ${String(a.action ?? '')}${a.minutes ? ` ${String(a.minutes)} min` : a.until ? ` until ${String(a.until)}` : ''}`,
    run: (args) =>
      wrapErr(() => {
        const app = get();
        const say = (st: ReturnType<typeof dndNow>) => (st.on ? `Do not disturb is on (${st.reason}${st.what ? `: ${st.what}` : ''})${st.until ? ` until ${when(st.until)}` : ' until he turns it off'}. ${st.held} held so far.` : 'Do not disturb is off.');
        if (args.action === 'status') return say(dndNow(app));
        if (args.action === 'off') return say(setDnd(app, false));
        if (args.action === 'on') return say(setDnd(app, args.until === 'morning' ? 'morning' : args.until === 'off' ? 'off' : args.minutes !== undefined ? Number(args.minutes) : 60));
        throw new ToolError('action must be status, on or off.');
      }),
  };

  const plan: Tool = {
    defaultPermission: 'auto',
    source: 'built-in',
    changes: true,
    spec: {
      name: 'plan_my_day',
      description:
        "Lays today's to-dos around his calendar inside working hours as time blocks (shown in the Calendar's day view as a draft). plan (or re-plan when something ran over), show, accept (keeps the blocks), clear (drops the draft), estimate (task_id + minutes: how long a to-do takes; ask him once when a guess matters). Adding blocks to Google Calendar is calendar_add, which asks him.",
      parameters: obj({ action: { type: 'string', enum: ['plan', 'show', 'accept', 'clear', 'estimate'] }, task_id: { type: 'number' }, minutes: { type: 'number' } }, ['action']),
    },
    summarize: (a) => `plan my day: ${String(a.action ?? '')}`,
    run: (args) =>
      wrapErr(async () => {
        const app = get();
        const show = (p: ReturnType<typeof planView>) =>
          [
            p.blocks.length ? p.blocks.map((b) => `${when(b.start)}–${when(b.end).slice(-5)} ${b.title}${b.guessed ? ` (guessed ${b.estMin} min)` : ''}${b.state === 'draft' ? ' [draft]' : ''}`).join('\n') : 'No blocks today.',
            ...(p.unplaced.length ? [`Didn't fit: ${p.unplaced.map((u) => `${u.title} (${u.estMin} min)`).join(', ')}`] : []),
          ].join('\n');
        switch (String(args.action)) {
          case 'plan':
            return `${show(await planDay(app))}\nShown as a draft in his Calendar's day view; he can drag blocks, then Accept.`;
          case 'show':
            return show(planView(app));
          case 'accept':
            acceptPlan(app);
            return `Accepted.\n${show(planView(app))}`;
          case 'clear':
            return `Dropped ${clearDrafts(app)} draft block(s).`;
          case 'estimate':
            return `To-do #${String(args.task_id)} takes about ${setEstimate(app, Number(args.task_id), args.minutes)} min.`;
          default:
            throw new ToolError('action must be plan, show, accept, clear or estimate.');
        }
      }),
  };

  const wrap: Tool = {
    defaultPermission: 'auto',
    source: 'built-in',
    changes: true,
    spec: {
      name: 'wrap_up',
      description: "The evening wrap-up: what got done today and the open to-dos. show; choose (task_id + choice tomorrow/later/drop, or undo); journal (one line he says for his journal).",
      parameters: obj({ action: { type: 'string', enum: ['show', 'choose', 'journal'] }, task_id: { type: 'number' }, choice: { type: 'string', enum: [...WRAP_CHOICES, 'undo'] }, line: { type: 'string' } }, ['action']),
    },
    summarize: (a) => `wrap-up ${String(a.action ?? '')}${a.choice ? ` ${String(a.choice)}` : ''}`,
    run: (args) =>
      wrapErr(() => {
        const app = get();
        if (args.action === 'show') {
          const w = wrapUp(app);
          return `${wrapText(app, w)}\n(task ids: ${w.open.map((x, i) => `${i + 1}=#${x.taskId}${x.choice ? ` ${x.choice}` : ''}`).join(', ') || 'none'})`;
        }
        if (args.action === 'choose') {
          const w = chooseWrap(app, Number(args.task_id), String(args.choice) as WrapChoice | 'undo');
          const it = w.open.find((x) => x.taskId === Number(args.task_id));
          return `Done: #${String(args.task_id)} ${it?.choice ?? 'back as it was'}.`;
        }
        if (args.action === 'journal') {
          wrapLine(app, args.line);
          return 'Saved in his journal.';
        }
        throw new ToolError('action must be show, choose or journal.');
      }),
  };

  return [capture, focus, dnd, plan, wrap];
}
