// T207 (18): Read later (src/read-later.ts), in the person's own space (a household member's answers
// theirs). Not on the demo server.
//   GET    /api/later?status=new|read|archived|all   {items, counts}
//   POST   /api/later                                {url, title?, note?, via?} → 201 {item}
//   PATCH  /api/later/:id                            {status} → {item}
//   DELETE /api/later/:id
//   POST   /api/later/:id/retry                      reads the page again → {item}
import { HttpError, readJson, send } from '../http.ts';
import { LATER_STATUSES, LaterError, laterFor, type LaterStatus } from '../read-later.ts';
import { todayChanged } from '../today.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

const VIAS = new Set(['app', 'share']);

export function createReadLaterRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  const wrap = async <T>(fn: () => T | Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof LaterError) throw new HttpError(err.status, err.message);
      throw err;
    }
  };
  return async (req, res, method, parts) => {
    if (parts[0] !== 'later') return NEXT;
    if (opts.demo) throw new HttpError(404, 'Not found');
    const l = laterFor(app);
    const [, p1, p2] = parts;
    if (!p1 && method === 'GET') {
      const q = new URL(req.url ?? '/', 'http://x').searchParams.get('status') ?? 'new';
      const status = (([...LATER_STATUSES, 'all'] as string[]).includes(q) ? q : 'new') as LaterStatus | 'all';
      return send(res, 200, { items: l.list({ status }), counts: l.counts() });
    }
    if (!p1 && method === 'POST') {
      const body = await readJson(req);
      const item = await wrap(() => l.save(body.url, { title: body.title, note: body.note, via: VIAS.has(String(body.via)) ? String(body.via) : 'app' }));
      todayChanged(app, 'later');
      return send(res, 201, { item });
    }
    const id = Number(p1);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(404, 'Not found');
    if (!p2 && method === 'PATCH') {
      const body = await readJson(req);
      const item = await wrap(() => l.mark(id, body.status));
      todayChanged(app, 'later');
      return send(res, 200, { item });
    }
    if (!p2 && method === 'DELETE') {
      if (!l.remove(id)) throw new HttpError(404, 'Link not found.');
      todayChanged(app, 'later');
      return send(res, 200, { ok: true });
    }
    if (p2 === 'retry' && method === 'POST') return send(res, 200, { item: await wrap(() => l.retry(id)) });
    throw new HttpError(404, 'Not found');
  };
}
