// T207 (16): next week's top three (src/week-plan.ts), the step after the weekly look back. The
// person's own space (a household member's answers theirs). Not on the demo server.
//   GET  /api/week-plan   {week, days, candidates, picks, thisWeek, calendars: [{id, address}] (writable)}
//   POST /api/week-plan   {picks: [{key, day, time?, calendar?}]} → {week, picks, results}
// A pick with `calendar` also becomes an event through calendar_add, as the Calendar page adds one:
// the person's click is the OK, and a calendar tool switched off in the tool settings stays off.
import { calendarSources } from '../mail/calendars.ts';
import { forgetCalendar, toolOn } from '../calendar-view.ts';
import { HttpError, readJson, send } from '../http.ts';
import { en } from '../i18n.ts';
import { todayChanged } from '../today.ts';
import type { ToolContext } from '../tools/types.ts';
import { eventTimes, WeekPlanError, weekPlanFor, type WeekPick } from '../week-plan.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createWeekPlanRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  const calendars = () => {
    try {
      return toolOn(app, 'calendar_add') ? calendarSources(app).filter((s) => (s.kind as string) !== 'link').map((s) => ({ id: s.id, address: s.address })) : [];
    } catch {
      return [];
    }
  };
  const addEvent = async (p: WeekPick): Promise<string> => {
    const tool = app.tools.get('calendar_add');
    if (!tool || !toolOn(app, 'calendar_add')) throw new Error(en('Changing calendars is turned off in your tool settings.'));
    if (!calendars().some((c) => c.id === p.calendar)) throw new Error(en('That calendar is not connected.'));
    const tctx: ToolContext = { workspaceDir: app.dataDir, signal: AbortSignal.timeout(60_000), sandbox: app.sandbox };
    const out = String(await tool.run({ account: p.calendar, title: p.title, ...eventTimes(p) }, tctx));
    forgetCalendar(app);
    todayChanged(app, 'coming');
    return out.split('\n')[0];
  };
  return async (req, res, method, parts) => {
    if (parts[0] !== 'week-plan') return NEXT;
    if (opts.demo) throw new HttpError(404, 'Not found');
    if (parts.length !== 1) throw new HttpError(404, 'Not found');
    const w = weekPlanFor(app);
    if (method === 'GET') {
      const week = w.week();
      return send(res, 200, { week, days: w.days(week), candidates: w.candidates(), picks: w.saved(week), thisWeek: w.thisWeek(), calendars: calendars() });
    }
    if (method === 'POST') {
      const body = await readJson(req);
      try {
        return send(res, 200, await w.save(body.picks, { addEvent }));
      } catch (err) {
        if (err instanceof WeekPlanError) throw new HttpError(err.status, err.message);
        throw err;
      }
    }
    throw new HttpError(404, 'Not found');
  };
}
