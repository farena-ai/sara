// T207 (17): one day put back together (src/day-recall.ts) for the person's own view: the Calendar's
// day sheet ("What happened this day") and #view=day. Their own space (a household member's answers
// theirs, without coding workspaces). Not on the demo server.
//   GET /api/day-recall?day=YYYY-MM-DD|words   → RecallDay (the journal's words included: it is their own)
import { parseDay, recallDay } from '../day-recall.ts';
import { localDay } from '../family.ts';
import { HttpError, send } from '../http.ts';
import { en } from '../i18n.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createDayRecallRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  return async (req, res, method, parts) => {
    if (parts[0] !== 'day-recall') return NEXT;
    if (opts.demo) throw new HttpError(404, 'Not found');
    if (parts.length !== 1 || method !== 'GET') throw new HttpError(404, 'Not found');
    const today = localDay(app.now(), app.settings.get().timeZone || undefined);
    const q = new URL(req.url ?? '/', 'http://x').searchParams.get('day') ?? today;
    const day = parseDay(q, today);
    if (!day) throw new HttpError(400, en('Pick a day up to today.'));
    return send(res, 200, { ...(await recallDay(app, day, { member: Boolean(opts.member) })), today });
  };
}
