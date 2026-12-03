// T209 D (docs/design/T209_MAIN.md): Simple or Expert for the whole app.
//   GET /api/ui-level        { level, canSave }  (the owner's first read decides and saves a missing level)
//   PUT /api/ui-level        { level: simple|expert }  the owner only; a member's switch stays on their device
import { audit } from '../audit-trail.ts';
import { HttpError, readJson, send } from '../http.ts';
import { setUiLevel, uiLevelOf, UiLevelError } from '../ui-level.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createUiLevelRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  return async (req, res, method, parts) => {
    const [a, b] = parts;
    if (a !== 'ui-level') return NEXT;
    if (b) throw new HttpError(404, 'Not found');
    const owner = !(opts.demo || opts.member || app.member || app.demo);
    if (method === 'GET') return send(res, 200, { level: uiLevelOf(app, { decide: owner }).level, canSave: owner });
    if (method === 'PUT') {
      const body = (await readJson(req).catch(() => ({}))) as Record<string, unknown>;
      if (!owner) throw new HttpError(403, 'Only the owner of this server can change this for everyone. Your choice stays on this device.', { ownerOnly: true });
      try {
        const level = setUiLevel(app, body.level);
        audit({ action: 'ui.level', target: 'app', keys: [level] });
        return send(res, 200, { level, canSave: true });
      } catch (err) {
        if (err instanceof UiLevelError) throw new HttpError(err.status, err.message);
        throw err;
      }
    }
    throw new HttpError(405, 'Method not allowed');
  };
}
