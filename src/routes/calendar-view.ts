// T95: the Calendar view's routes (web/calendar.js, src/calendar-view.ts).
//   GET    /api/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD[&q=words][&fresh=1]   everything known in the range
//   POST   /api/calendar/events {account, title, start, end?, location?, notes?}   a new event (calendar_add)
//   PATCH  /api/calendar/events {account, id, title?, start?, end?, location?, notes?, scope?} (calendar_update)
//   DELETE /api/calendar/events {account, id, scope?}                              (calendar_remove)
// T150: `scope` for one time of a repeating event: 'one' (default), 'following' or 'all' (src/calendar-repeat.ts).
// To-dos, reminders, bills and her plans change through their own routes (/api/tasks, /api/reminders,
// /api/money/bills, /api/agenda/items). Events go through the same calendar tools she uses, so the
// account's own rights decide (a calendar added by link is read only; Google changes its main calendar);
// the person's click is the OK (as Travel's "Add to calendar" and Revert), and a tool switched off in the
// tool settings stays off here too.
import { buildCalendar, forgetCalendar, toolOn } from '../calendar-view.ts';
import { scopeOf } from '../calendar-repeat.ts';
import { calendarSources } from '../mail/calendars.ts';
import { HttpError, readJson, send } from '../http.ts';
import { en } from '../i18n.ts';
import { todayChanged } from '../today.ts';
import type { ToolContext } from '../tools/types.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

const WALL = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

export function createCalendarViewRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  const run = async (name: string, args: Record<string, unknown>): Promise<string> => {
    const tool = app.tools.get(name);
    if (!tool || !toolOn(app, name)) throw new HttpError(409, en('Changing calendars is turned off in your tool settings.'));
    const tctx: ToolContext = { workspaceDir: app.dataDir, signal: AbortSignal.timeout(60_000), sandbox: app.sandbox };
    try {
      return String(await tool.run(args, tctx));
    } catch (err) {
      throw new HttpError(400, (err as Error).message.slice(0, 300));
    }
  };
  /** The event's calendar must be one of this companion's (her own or shared with her), and not read only. */
  const writable = (account: unknown): string => {
    const id = String(account ?? '');
    const s = calendarSources(app).find((x) => x.id === id);
    if (!s) throw new HttpError(404, en('That calendar is not connected.'));
    if ((s.kind as string) === 'link') throw new HttpError(409, en('A calendar added by link is read only. Change it in the app it comes from.'));
    return id;
  };
  const changed = () => {
    forgetCalendar(app);
    todayChanged(app, 'day');
    todayChanged(app, 'coming');
  };
  const text = (v: unknown, max: number) => (v === undefined ? undefined : String(v ?? '').slice(0, max));
  const when = (v: unknown) => {
    if (v === undefined || v === null || v === '') return undefined;
    const s = String(v);
    if (!WALL.test(s)) throw new HttpError(400, en('Give times like 2026-10-24T15:00 (or 2026-10-24 for all day).'));
    return s;
  };

  return async (req, res, method, parts) => {
    const [a, b, c] = parts;
    if (a !== 'calendar') return NEXT;
    if (!b && method === 'GET') {
      const url = new URL(req.url ?? '/', 'http://x');
      try {
        const out = await buildCalendar(app, { from: url.searchParams.get('from') ?? undefined, to: url.searchParams.get('to') ?? undefined, fresh: url.searchParams.has('fresh'), q: url.searchParams.get('q') ?? undefined, demo: Boolean(opts.demo) });
        return send(res, 200, out);
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new HttpError(400, (err as Error).message);
      }
    }
    if (b === 'events' && !c) {
      if (opts.demo) throw new HttpError(403, 'Not available in the demo.');
      const body = await readJson(req);
      const account = writable(body.account);
      if (method === 'POST') {
        const title = String(body.title ?? '').trim().slice(0, 300);
        if (!title) throw new HttpError(400, en('Give it a title.'));
        const start = when(body.start);
        if (!start) throw new HttpError(400, en('Give times like 2026-10-24T15:00 (or 2026-10-24 for all day).'));
        const end = when(body.end);
        const out = await run('calendar_add', { account, title, start, ...(end ? { end } : {}), ...(text(body.location, 300) ? { location: text(body.location, 300) } : {}), ...(text(body.notes, 4000) ? { notes: text(body.notes, 4000) } : {}) });
        const id = /\(event ([^)\s]+)\)/.exec(out)?.[1];
        if (!id) throw new HttpError(502, out.slice(0, 300));
        changed();
        return send(res, 201, { ok: true, id, account, text: out.split('\n')[0] });
      }
      const id = String(body.id ?? '');
      if (!id || id.length > 1024) throw new HttpError(400, en('That is not an event id.'));
      const scope = scopeOf(body.scope);
      const scoped = scope === 'one' ? {} : { scope };
      if (method === 'PATCH') {
        const start = when(body.start);
        const end = when(body.end);
        const args = { account, id, ...(text(body.title, 300)?.trim() ? { title: text(body.title, 300)!.trim() } : {}), ...(start ? { start } : {}), ...(end ? { end } : {}), ...(body.location !== undefined ? { location: text(body.location, 300) } : {}), ...(body.notes !== undefined ? { notes: text(body.notes, 4000) } : {}), ...scoped };
        const out = await run('calendar_update', args);
        changed();
        return send(res, 200, { ok: true, id: /\(event ([^)\s]+)\)/.exec(out)?.[1] ?? id, account, text: out.split('\n')[0] });
      }
      if (method === 'DELETE') {
        const out = await run('calendar_remove', { account, id, ...scoped });
        changed();
        return send(res, 200, { ok: true, text: out.split('\n')[0] });
      }
    }
    return NEXT;
  };
}
