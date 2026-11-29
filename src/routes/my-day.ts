// T76: the person's own day (src/my-day.ts) for this space: the owner, or a household member in their
// own space. Every companion of the same person shares it. The demo gets 403. Audited in src/server.ts.
//   GET /api/my-day   {day, view, greetingKey, presets}  (day null: not set; the clock rules apply)
//   PUT /api/my-day   {preset, week?, quietFollowsSleep?, learn?} → the same
import { HttpError, readJson, send } from '../http.ts';
import { cleanMyDay, dayView, greetingKeyFor, myDayOf, presetWeek } from '../my-day.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createMyDayRoutes(ctx: RouteCtx): RouteHandler {
  const { app } = ctx;
  const view = () => {
    const s = app.settings.get();
    const now = app.now();
    return {
      day: myDayOf(s),
      learn: s.myDay?.learn !== false,
      quietFollowsSleep: s.myDay?.quietFollowsSleep !== false,
      view: dayView(s, now),
      greetingKey: greetingKeyFor(s, now),
      presets: { day: presetWeek('day'), evening: presetWeek('evening'), night: presetWeek('night') },
    };
  };
  return async (req, res, method, parts) => {
    if (parts[0] !== 'my-day') return NEXT;
    if (ctx.opts.demo) {
      if (method !== 'GET') await readJson(req).catch(() => undefined);
      throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
    }
    if (parts.length > 1) throw new HttpError(404, 'Not found');
    if (method === 'GET') return send(res, 200, view());
    if (method === 'PUT') {
      // A child account can read its day but not change it.
      if (app.member?.child?.()) throw new HttpError(403, "A child account can't change this.");
      const body = (await readJson(req)) as Record<string, unknown>;
      let next;
      try {
        next = cleanMyDay(body ?? {}, app.settings.get().myDay, app.now());
      } catch (err) {
        throw new HttpError(400, (err as Error).message);
      }
      app.settings.update({ myDay: next });
      return send(res, 200, view());
    }
    throw new HttpError(405, 'Method not allowed');
  };
}
