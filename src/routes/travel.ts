// S6 (docs/TRAVEL.md): the Trips page, each person's own (a household member's live in their own
// space). Never the demo. Calendar and packing list happen only here, on the person's tap.
//   GET    /api/trips                     {trips, settings, past}
//   PUT    /api/trips/settings            {provider?, key?, alerts?, checkin?, leaveBy?} → {settings}
//   GET    /api/trips/:id                 {trip}
//   PATCH  /api/trips/:id                 {title} → {trip}
//   POST   /api/trips/:id/calendar        → {added, text, trip}
//   POST   /api/trips/:id/packing         → {packing, trip}
//   POST   /api/trips/:id/check           → {trip}
//   DELETE /api/trips/:id
// T212 W11, planning ahead (src/travel-plan.ts; booking stays his step, links only):
//   GET|POST /api/trips/plans · GET|PATCH|DELETE /api/trips/plans/:id · GET /api/trips/plans/:id/markdown
//   POST   /api/trips/plans/:id/options {part: go|stay, name, url, price, values, notes}
//   POST   /api/trips/plans/:id/pick {part, row} · POST /api/trips/plans/:id/items {day, time, title, kind, place, cost, link, note}
//   PATCH|DELETE /api/trips/plans/items/:iid · POST /api/trips/plans/items/:iid/(booked|not-booked)
import { HttpError, readJson, send } from '../http.ts';
import { trOwner } from '../i18n.ts';
import { TravelError, travelFor } from '../travel.ts';
import { PlanError, tripPlansFor } from '../travel-plan.ts';
import { WorkError } from '../work/common.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createTravelRoutes(ctx: RouteCtx): RouteHandler {
  const { app } = ctx;
  const T = (s: string) => trOwner(s, app.settings.get());
  const wrap = async <R>(f: () => Promise<R> | R): Promise<R> => {
    try {
      return await f();
    } catch (err) {
      if (err instanceof TravelError) throw new HttpError(err.status, T(err.message));
      throw err;
    }
  };
  return async (req, res, method, parts) => {
    const [a, b, c] = parts;
    if (a !== 'trips') return NEXT;
    if (ctx.opts.demo) {
      if (method !== 'GET') await readJson(req).catch(() => undefined);
      throw new HttpError(404, 'Not found');
    }
    if (b === 'plans') {
      const tp = tripPlansFor(app);
      const pw = async <R>(f: () => Promise<R> | R): Promise<R> => {
        try {
          return await f();
        } catch (err) {
          if (err instanceof PlanError || err instanceof WorkError) throw new HttpError(err.status, T(err.message));
          throw err;
        }
      };
      const body = async () => (method === 'GET' || method === 'DELETE' ? {} : ((await readJson(req).catch(() => ({}))) as Record<string, unknown>));
      const num = (v: unknown) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0);
      const [, , , d, e] = parts;
      if (!c && method === 'GET') return send(res, 200, { plans: tp.list(), today: tp.today() });
      if (!c && method === 'POST') {
        const v = await body();
        return send(res, 201, { plan: await pw(() => tp.make(v)) });
      }
      if (c === 'items' && num(d)) {
        const iid = num(d);
        if (!e && method === 'PATCH') {
          const v = await body();
          return send(res, 200, { plan: await pw(() => tp.editItem(iid, v)) });
        }
        if (!e && method === 'DELETE') return send(res, 200, { plan: await pw(() => tp.removeItem(iid)) });
        if ((e === 'booked' || e === 'not-booked') && method === 'POST') {
          await body();
          return send(res, 200, { plan: await pw(() => tp.booked(iid, e === 'booked')) });
        }
        throw new HttpError(404, 'Not found');
      }
      const pid = num(c);
      if (!pid) throw new HttpError(404, 'Not found');
      if (!d && method === 'GET') return send(res, 200, { plan: await pw(() => tp.get(pid)) });
      if (!d && method === 'PATCH') {
        const v = await body();
        return send(res, 200, { plan: await pw(() => tp.edit(pid, v)) });
      }
      if (!d && method === 'DELETE') {
        await pw(() => tp.remove(pid));
        return send(res, 200, { ok: true });
      }
      if (d === 'markdown' && method === 'GET') return send(res, 200, { markdown: await pw(() => tp.markdown(pid)) });
      if (d === 'options' && method === 'POST') {
        const v = await body();
        return send(res, 200, { plan: await pw(() => tp.addOption(pid, v.part === 'stay' ? 'stay' : 'go', v)) });
      }
      if (d === 'pick' && method === 'POST') {
        const v = await body();
        return send(res, 200, { plan: await pw(() => tp.pick(pid, v.part === 'stay' ? 'stay' : 'go', num(v.row))) });
      }
      if (d === 'items' && method === 'POST') {
        const v = await body();
        return send(res, 200, { plan: await pw(() => tp.addItem(pid, { ...v, toBook: false })) });
      }
      throw new HttpError(404, 'Not found');
    }
    const s = travelFor(app);
    if (!b && method === 'GET') {
      const all = s.trips({ all: true });
      const now = app.now().getTime();
      return send(res, 200, { trips: s.trips(), past: all.filter((t) => t.endsAt && Date.parse(t.endsAt) < now - 48 * 3600_000).slice(0, 10), settings: s.settings() });
    }
    if (b === 'settings' && !c && method === 'PUT') {
      const body = await readJson(req);
      return send(res, 200, { settings: await wrap(() => s.setSettings(body)) });
    }
    const id = Number(b);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(404, 'Not found');
    const must = () => {
      const t = s.trip(id);
      if (!t) throw new HttpError(404, T('Trip not found.'));
      return t;
    };
    if (!c && method === 'GET') return send(res, 200, { trip: must() });
    if (!c && method === 'DELETE') {
      if (!s.remove(id)) throw new HttpError(404, T('Trip not found.'));
      return send(res, 200, { ok: true });
    }
    if (!c && method === 'PATCH') {
      const body = await readJson(req);
      return send(res, 200, { trip: await wrap(() => s.rename(id, String(body.title ?? ''))) });
    }
    if (c && method === 'POST') {
      await readJson(req).catch(() => ({}));
      must();
      if (c === 'calendar') {
        const r = await wrap(() => s.addToCalendar(id));
        return send(res, 200, { ...r, trip: must() });
      }
      if (c === 'packing') return send(res, 200, { packing: await wrap(() => s.packingList(id)), trip: must() });
      if (c === 'check') return send(res, 200, { trip: await wrap(() => s.checkNow(id)) });
    }
    throw new HttpError(404, 'Not found');
  };
}
