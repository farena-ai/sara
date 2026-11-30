// T119 (G14): Settings → Connections → Phone and notifications → ntfy, the open companion's own.
// The owner's only (a member's companion and the demo answer none of it).
//   GET  /api/ntfy        her ntfy settings (a fresh private topic offered when she has none)
//   PUT  /api/ntfy        { on?, server?, topic?, preview?, token? } checked, saved as hers
//   POST /api/ntfy/test   one test message to her topic → { ok, why?, status? }
import { HttpError, readJson, send } from '../http.ts';
import { ntfyPut, ntfyTest, ntfyView } from '../ntfy.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createNtfyRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  return async (req, res, method, parts) => {
    if (parts[0] !== 'ntfy') return NEXT;
    if (opts.demo) throw new HttpError(404, 'Not found');
    if (opts.member) throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
    if (parts.length === 1 && method === 'GET') return send(res, 200, ntfyView(app));
    if (parts.length === 1 && method === 'PUT') return send(res, 200, ntfyPut(app, await readJson(req)));
    if (parts[1] === 'test' && parts.length === 2 && method === 'POST') {
      await readJson(req).catch(() => ({}));
      return send(res, 200, await ntfyTest(app));
    }
    throw new HttpError(404, 'Not found');
  };
}
