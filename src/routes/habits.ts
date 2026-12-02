// T207 (15): habits (src/habits.ts), in the person's own space (a household member's answers theirs).
// Not on the demo server.
//   GET    /api/habits                      {habits: status list, prefs, today}
//   POST   /api/habits                      {name, perWeek?} → 201 {habit}
//   PATCH  /api/habits/:id                  {name?, perWeek?, archived?, position?}
//   DELETE /api/habits/:id
//   POST   /api/habits/:id/check            {done?: boolean (default true), day?: YYYY-MM-DD} → {habit}
//   PUT    /api/habits/prefs                {checkin?, at?} → {prefs}
import { HabitError, habitsFor } from '../habits.ts';
import { HttpError, readJson, send } from '../http.ts';
import { todayChanged } from '../today.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createHabitRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  const wrap = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (err) {
      if (err instanceof HabitError) throw new HttpError(err.status, err.message);
      throw err;
    }
  };
  const view = () => {
    const b = habitsFor(app);
    return { habits: b.all(), prefs: b.prefs(), today: b.today() };
  };
  return async (req, res, method, parts) => {
    if (parts[0] !== 'habits') return NEXT;
    if (opts.demo) throw new HttpError(404, 'Not found');
    const b = habitsFor(app);
    const [, p1, p2] = parts;
    if (!p1 && method === 'GET') return send(res, 200, view());
    if (!p1 && method === 'POST') {
      const body = await readJson(req);
      const habit = wrap(() => b.add({ name: body.name, perWeek: body.perWeek ?? 7 }));
      todayChanged(app, 'habits');
      return send(res, 201, { habit: b.status(habit.id) });
    }
    if (p1 === 'prefs' && !p2 && method === 'PUT') {
      const body = await readJson(req);
      return send(res, 200, { prefs: b.setPrefs({ ...(typeof body.checkin === 'boolean' ? { checkin: body.checkin } : {}), ...(typeof body.at === 'string' ? { at: body.at } : {}) }) });
    }
    const id = Number(p1);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(404, 'Not found');
    if (!p2 && method === 'PATCH') {
      const body = await readJson(req);
      wrap(() => b.update(id, body));
      todayChanged(app, 'habits');
      return send(res, 200, { habit: b.status(id) });
    }
    if (!p2 && method === 'DELETE') {
      if (!b.remove(id)) throw new HttpError(404, 'Habit not found.');
      todayChanged(app, 'habits');
      return send(res, 200, { ok: true });
    }
    if (p2 === 'check' && method === 'POST') {
      const body = await readJson(req);
      const habit = wrap(() => b.check(id, { done: body.done !== false, ...(typeof body.day === 'string' ? { day: body.day } : {}), via: 'app' }));
      todayChanged(app, 'habits');
      return send(res, 200, { habit });
    }
    throw new HttpError(404, 'Not found');
  };
}
