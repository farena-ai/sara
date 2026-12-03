// T208 wave 0: the project brief (src/project-brief.ts). Owner only: household members and the demo
// are refused (403 ownerOnly). Answered for routes/planner.ts, which owns the /api/projects family.
//   GET    /api/projects/:id/brief                       { brief, stats }
//   PUT    /api/projects/:id/brief         {fields…, version?}   change plain fields (version: refuse 409 if it moved on)
//   GET    /api/projects/:id/brief/history?sinceVersion=&since=&limit=   { version, changes } newest first
//   GET    /api/projects/:id/brief/changes?sinceVersion=|since=          { from, to, changes } each field once
//   GET    /api/projects/:id/brief/:list                 { items }   (:list = done-means, assumptions, questions,
//   POST   /api/projects/:id/brief/:list   {item}        201 { item }  decisions, glossary, risks, references)
//   PATCH  /api/projects/:id/brief/:list/:item {fields}  { item }
//   DELETE /api/projects/:id/brief/:list/:item           { ok }
import { HttpError, readJson, send } from '../http.ts';
import { addBriefItem, briefChangesSince, BriefConflictError, BriefError, briefHistory, briefItems, briefListOf, briefStats, getBrief, removeBriefItem, updateBrief, updateBriefItem } from '../project-brief.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createProjectBriefRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  return async (req, res, method, parts) => {
    const [a, b, c, d, e, f] = parts;
    if (a !== 'projects' || !b || c !== 'brief') return NEXT;
    if (opts.demo || opts.member || app.member) throw new HttpError(403, 'Project briefs are only for the owner of this server.', { ownerOnly: true });
    if (!/^\d+$/.test(b)) throw new HttpError(400, 'Invalid project id.');
    const id = Number(b);
    if (!app.planner?.projects(true).some((p) => p.id === id && !p.builtin)) throw new HttpError(404, 'Project not found');
    const q = new URL(req.url ?? '/', 'http://x').searchParams;
    const run = <T>(fn: () => T): T => {
      try {
        return fn();
      } catch (err) {
        if (err instanceof BriefError) throw new HttpError(err instanceof BriefConflictError ? 409 : 400, err.message);
        throw err;
      }
    };
    const sinceOf = () => ({ ...(q.get('sinceVersion') ? { sinceVersion: Number(q.get('sinceVersion')) || 0 } : {}), ...(q.get('since') ? { since: String(q.get('since')) } : {}) });
    if (!d) {
      if (method === 'GET') {
        const brief = getBrief(app, id);
        return send(res, 200, { brief, stats: briefStats(brief) });
      }
      if (method === 'PUT') {
        const { version, ...patch } = await readJson(req);
        const brief = run(() => updateBrief(app, id, patch, 'owner', version === undefined || version === null ? {} : { expectVersion: Number(version) }));
        return send(res, 200, { brief, stats: briefStats(brief) });
      }
      throw new HttpError(405, 'Method not allowed');
    }
    if (d === 'history' && !e && method === 'GET') {
      const changes = run(() => briefHistory(app, id, { ...sinceOf(), ...(q.get('limit') ? { limit: Number(q.get('limit')) || 200 } : {}) }));
      return send(res, 200, { version: getBrief(app, id).version, changes });
    }
    if (d === 'changes' && !e && method === 'GET') return send(res, 200, run(() => briefChangesSince(app, id, sinceOf())));
    const list = briefListOf(d);
    if (!list) throw new HttpError(404, 'Not found');
    if (!e) {
      if (method === 'GET') return send(res, 200, { items: briefItems(app, id, list) });
      if (method === 'POST') {
        const body = await readJson(req);
        return send(res, 201, { item: run(() => addBriefItem(app, id, list, body, 'owner')) });
      }
      throw new HttpError(405, 'Method not allowed');
    }
    if (f) throw new HttpError(404, 'Not found');
    if (method === 'PATCH') {
      const body = await readJson(req);
      const item = run(() => updateBriefItem(app, id, list, e, body, 'owner'));
      if (!item) throw new HttpError(404, 'Not found');
      return send(res, 200, { item });
    }
    if (method === 'DELETE') {
      if (!run(() => removeBriefItem(app, id, list, e, 'owner'))) throw new HttpError(404, 'Not found');
      return send(res, 200, { ok: true });
    }
    throw new HttpError(405, 'Method not allowed');
  };
}
