// T207 C (docs/YOUR_DAY.md): Your day's routes (src/day-flow/). The person's own space: a household
// member gets their own (MEMBER_ROUTES). Not on the demo.
//   GET    /api/day                          everything the header, Today tile and dialogs show
//   GET    /api/day/settings · PUT          Settings → Your day (dayFlow)
//   GET    /api/day/captures?state=done      the inbox, or the last sorted ones
//   POST   /api/day/captures {text, source}  a thought into the inbox (sorted in the background)
//   POST   /api/day/captures/:id/file {kind?, title?, when?} · /drop · /sort · POST /api/day/captures/file-all
//   POST   /api/day/focus {what?, minutes?, project?} · /focus/stop · /focus/more {minutes} · /focus/:id/done {outcome}
//   PUT    /api/day/dnd {length: minutes | "morning" | "off"} or {on: false}
//   GET    /api/day/plan · POST (lay out / re-plan) · DELETE (clear drafts)
//   POST   /api/day/plan/accept {google?}   keeps the drafts; google: one approval card adds them to Google Calendar
//   PATCH  /api/day/plan/blocks/:id {start, end?} · DELETE /api/day/plan/blocks/:id · PUT /api/day/plan/estimate {taskId, minutes}
//   GET    /api/day/wrap · POST /api/day/wrap/choose {taskId, choice} · /wrap/line {text} · /wrap/done
import { fromWall } from '../calendar-view.ts';
import { ownChat } from '../home-chat.ts';
import { HttpError, readJson, send } from '../http.ts';
import { en } from '../i18n.ts';
import { addCapture, dropCapture, fileAllSorted, fileCapture, getCapture, inboxCount, listCaptures, sortCapture, sortSoon } from '../day-flow/capture.ts';
import { DND_LENGTHS, dndNow, setDnd } from '../day-flow/dnd.ts';
import { currentFocus, extendFocus, finishFocus, focusOn, startFocus, stopFocus, waitingFocus } from '../day-flow/focus.ts';
import { acceptPlan, clearDrafts, googleArgs, markGoogle, moveBlock, planDay, planView, removeBlock, setEstimate, todaysTodos } from '../day-flow/plan.ts';
import { DEFAULT_DAY_FLOW, dayFlowOf, ESTIMATES, FOCUS_MINUTES, normDayFlow } from '../day-flow/settings.ts';
import { DayError } from '../day-flow/store.ts';
import { dndSync } from '../day-flow/tick.ts';
import { chooseWrap, finishWrap, wrapLine, wrapUp, type WrapChoice } from '../day-flow/wrap.ts';
import { localDate } from '../memory-worker.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

const num = (v: unknown): number => (/^\d{1,12}$/.test(String(v)) ? Number(v) : NaN);

export function createDayRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  const wrap = async <T>(fn: () => T | Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof DayError) throw new HttpError(err.status, err.message, err.params ? { params: err.params } : undefined);
      throw err;
    }
  };
  const calendarAdd = () => {
    const t = app.tools.get('calendar_add');
    return t && (t.isAvailable?.() ?? true) ? t : undefined;
  };

  function overview() {
    const now = app.now();
    const tz = app.settings.get().timeZone;
    const day = localDate(now, tz);
    const w = wrapUp(app);
    const set = dayFlowOf(app.settings.get());
    return {
      day,
      dnd: dndNow(app, now),
      focus: { current: currentFocus(app, now) ?? null, waiting: waitingFocus(app, now), today: focusOn(app, day).length },
      captures: { count: inboxCount(app), items: listCaptures(app, { limit: 50 }) },
      plan: { ...planView(app, day), todos: todaysTodos(app, now).length, google: Boolean(calendarAdd()) },
      wrap: { on: set.wrap.on, at: set.wrap.at, sentAt: w.sentAt, doneAt: w.doneAt, open: w.open.filter((x) => !x.choice).length, done: w.done.length },
      settings: set,
      choices: { focus: FOCUS_MINUTES, dnd: DND_LENGTHS, estimates: ESTIMATES },
      at: now.toISOString(),
    };
  }

  /** One approval card: add the accepted blocks that aren't on Google yet to Google Calendar. */
  function askGoogle(day: string): { asked: number } {
    const tool = calendarAdd();
    const conv = ownChat(app) ?? app.store.listConversations().find((c) => c.channel === 'web' && !c.partner && !c.private);
    if (!tool || !conv) throw new HttpError(400, en('Google Calendar is not connected.'));
    const blocks = planView(app, day).blocks.filter((b) => b.state === 'accepted' && !b.googleId);
    if (!blocks.length) return { asked: 0 };
    const tz = app.settings.get().timeZone;
    const fmt = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz || undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
    const summary = `Add ${blocks.length} time block${blocks.length === 1 ? '' : 's'} to Google Calendar: ${blocks.map((b) => `${fmt(b.start)} ${b.title}`).join('; ')}`.slice(0, 400);
    ctx.requestApproval(conv.id, 'calendar_add', summary, { blocks: blocks.map((b) => googleArgs(app, b)) }, async () => {
      const out: string[] = [];
      for (const b of blocks) {
        const r = await tool.run(googleArgs(app, b), { workspaceDir: app.dataDir, signal: AbortSignal.timeout(60_000), sandbox: app.sandbox, conversationId: conv.id });
        markGoogle(app, b.id, /\(event ([^)\s]+)\)/.exec(r)?.[1] ?? 'added');
        out.push(r.split('\n')[0]);
      }
      app.events?.publish({ type: 'day', what: 'plan' });
      return out.join('\n');
    });
    return { asked: blocks.length };
  }

  /** A block's time from the Calendar (a local wall time like 2026-12-03T10:30) or an instant. */
  const instant = (v: unknown): string | undefined => {
    if (v === undefined || v === null || v === '') return undefined;
    const s = String(v);
    if (/(Z|[+-]\d{2}:\d{2})$/.test(s)) return s;
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return fromWall(s.slice(0, 16), app.settings.get().timeZone);
    return s;
  };

  return async (req, res, method, parts) => {
    if (parts[0] !== 'day') return NEXT;
    if (opts.demo) throw new HttpError(404, 'Not found');
    const [, b, c, d] = parts;
    return wrap(async () => {
      if (!b && method === 'GET') {
        dndSync(app);
        return send(res, 200, overview());
      }
      // ---------- settings
      if (b === 'settings' && !c) {
        if (method === 'GET') return send(res, 200, { settings: dayFlowOf(app.settings.get()), defaults: DEFAULT_DAY_FLOW, choices: { focus: FOCUS_MINUTES, estimates: ESTIMATES }, google: Boolean(calendarAdd()) });
        if (method === 'PUT') {
          const body = await readJson(req);
          const cur = dayFlowOf(app.settings.get());
          const merged = { capture: { ...cur.capture, ...(body.capture as object) }, focus: { ...cur.focus, ...(body.focus as object) }, dnd: { ...cur.dnd, ...(body.dnd as object) }, plan: { ...cur.plan, ...(body.plan as object) }, wrap: { ...cur.wrap, ...(body.wrap as object) } };
          app.settings.update({ dayFlow: normDayFlow(merged, cur, true) });
          app.events?.publish({ type: 'day', what: 'dnd' });
          return send(res, 200, { settings: dayFlowOf(app.settings.get()) });
        }
      }
      // ---------- capture
      if (b === 'captures') {
        if (!c && method === 'GET') {
          const u = new URL(req.url ?? '/', 'http://x');
          return send(res, 200, { captures: listCaptures(app, { state: u.searchParams.get('state') === 'done' ? 'done' : 'inbox' }), count: inboxCount(app) });
        }
        if (!c && method === 'POST') {
          const body = await readJson(req);
          const cap = addCapture(app, body.text, body.source ?? 'app');
          sortSoon(app, cap.id);
          return send(res, 201, { capture: cap, count: inboxCount(app) });
        }
        if (c === 'file-all' && method === 'POST') return send(res, 200, { filed: fileAllSorted(app), count: inboxCount(app) });
        const id = num(c);
        if (Number.isFinite(id) && method === 'POST') {
          if (d === 'file') {
            const body = await readJson(req);
            const r = fileCapture(app, id, { kind: body.kind, title: body.title, when: body.when });
            return send(res, 200, { ...r, count: inboxCount(app) });
          }
          if (d === 'drop') return send(res, 200, { capture: dropCapture(app, id), count: inboxCount(app) });
          if (d === 'sort') {
            if (!getCapture(app, id)) throw new DayError(en('That capture is gone.'), 404);
            return send(res, 200, { capture: await sortCapture(app, id) });
          }
        }
      }
      // ---------- focus
      if (b === 'focus') {
        if (!c && method === 'GET') return send(res, 200, { current: currentFocus(app) ?? null, waiting: waitingFocus(app) });
        if (!c && method === 'POST') {
          const body = await readJson(req);
          const f = startFocus(app, { what: body.what, minutes: body.minutes, project: body.project });
          dndSync(app);
          return send(res, 201, { focus: f, dnd: dndNow(app) });
        }
        if (c === 'stop' && method === 'POST') {
          const f = stopFocus(app);
          if (!f) throw new DayError(en('No focus block is running.'), 404);
          dndSync(app);
          return send(res, 200, { focus: f, dnd: dndNow(app) });
        }
        if (c === 'more' && method === 'POST') {
          const body = await readJson(req);
          return send(res, 200, { focus: extendFocus(app, body.minutes ?? 5) });
        }
        const id = num(c);
        if (Number.isFinite(id) && d === 'done' && method === 'POST') {
          const body = await readJson(req);
          const f = finishFocus(app, id, body.outcome);
          dndSync(app);
          return send(res, 200, { focus: f });
        }
      }
      // ---------- do not disturb
      if (b === 'dnd' && !c && method === 'PUT') {
        const body = await readJson(req);
        const len = body.on === false || body.length === false ? false : body.length === 'morning' || body.length === 'off' ? body.length : Number(body.length ?? body.minutes);
        if (len !== false && typeof len === 'number' && !Number.isFinite(len)) throw new DayError(en('Pick how long: 30 minutes, an hour, two, four, until the morning or until you turn it off.'));
        setDnd(app, len as number | 'morning' | 'off' | false);
        dndSync(app);
        return send(res, 200, { dnd: dndNow(app) });
      }
      if (b === 'dnd' && !c && method === 'GET') return send(res, 200, { dnd: dndNow(app) });
      // ---------- plan my day
      if (b === 'plan') {
        if (!c && method === 'GET') return send(res, 200, { plan: planView(app), google: Boolean(calendarAdd()) });
        if (!c && method === 'POST') return send(res, 200, { plan: await planDay(app), google: Boolean(calendarAdd()) });
        if (!c && method === 'DELETE') return send(res, 200, { cleared: clearDrafts(app), plan: planView(app) });
        if (c === 'accept' && method === 'POST') {
          const body = await readJson(req);
          const day = planView(app).day;
          acceptPlan(app, day);
          const google = body.google === true ? askGoogle(day) : { asked: 0 };
          return send(res, 200, { plan: planView(app, day), google });
        }
        if (c === 'estimate' && method === 'PUT') {
          const body = await readJson(req);
          return send(res, 200, { minutes: setEstimate(app, Number(body.taskId), body.minutes) });
        }
        if (c === 'blocks') {
          const id = num(d);
          if (!Number.isFinite(id)) throw new HttpError(404, 'Not found');
          if (method === 'PATCH') {
            const body = await readJson(req);
            return send(res, 200, { block: moveBlock(app, id, { start: instant(body.start), end: instant(body.end) }) });
          }
          if (method === 'DELETE') {
            if (!removeBlock(app, id)) throw new DayError(en('That block is gone.'), 404);
            return send(res, 200, { ok: true });
          }
        }
      }
      // ---------- evening wrap-up
      if (b === 'wrap') {
        if (!c && method === 'GET') return send(res, 200, { wrap: wrapUp(app) });
        if (c === 'choose' && method === 'POST') {
          const body = await readJson(req);
          return send(res, 200, { wrap: chooseWrap(app, Number(body.taskId), String(body.choice) as WrapChoice | 'undo') });
        }
        if (c === 'line' && method === 'POST') {
          const body = await readJson(req);
          return send(res, 200, { wrap: wrapLine(app, body.text) });
        }
        if (c === 'done' && method === 'POST') return send(res, 200, { wrap: finishWrap(app) });
      }
      throw new HttpError(404, 'Not found');
    });
  };
}
