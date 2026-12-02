// T207 item 25: the to-do sync's routes (src/todo-sync.ts). Owner only (members have no
// `todo-sync` family, src/household.ts refuses it); not on the demo server.
//   GET    /api/todo-sync                      every service: connected, on, project, interval, last result
//   PUT    /api/todo-sync/:service             { key?, target?, file?, project?, everyMin? } (a new key or place is checked first)
//   GET    /api/todo-sync/linear/teams         Linear's teams for the pick-list
//   POST   /api/todo-sync/:service/preview     what the first sync would do; nothing is written
//   POST   /api/todo-sync/:service/start       the owner's OK: sync now and from now on
//   POST   /api/todo-sync/:service/sync        one sync now (after the OK)
//   POST   /api/todo-sync/:service/stop        stop syncing; both sides stay as they are
//   DELETE /api/todo-sync/:service             forget the key, place and pairs
import { HttpError, readJson, send } from '../http.ts';
import { isService, planLine, SYNC_EVERY, SyncError, todoSyncFor, type SyncService, type TodoSync } from '../todo-sync.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createTodoSyncRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  const wrap = async <T>(fn: () => T | Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof SyncError) throw new HttpError(err.status >= 500 ? 502 : err.status, err.message);
      throw err;
    }
  };
  return async (req, res, method, parts) => {
    if (parts[0] !== 'todo-sync') return NEXT;
    if (opts.demo) throw new HttpError(404, 'Not found');
    const sync: TodoSync | undefined = todoSyncFor(app);
    if (!sync) throw new HttpError(404, 'Not found');
    if (parts.length === 1 && method === 'GET') {
      return send(res, 200, { services: sync.views(), every: SYNC_EVERY, projects: sync.planner.projects().filter((p) => !p.builtin).map((p) => p.name) });
    }
    const s = parts[1];
    if (!isService(s)) throw new HttpError(404, 'Not found');
    const service = s as SyncService;
    if (parts.length === 3 && parts[2] === 'teams' && method === 'GET' && service === 'linear') return send(res, 200, { teams: await wrap(() => sync.teams()) });
    if (parts.length === 2 && method === 'PUT') {
      const body = await readJson(req);
      return send(res, 200, { service: await wrap(() => sync.configure(service, body)) });
    }
    if (parts.length === 2 && method === 'DELETE') return send(res, 200, { service: sync.forget(service) });
    if (parts.length === 3 && method === 'POST') {
      const act = parts[2];
      if (act === 'preview') {
        const plan = await wrap(() => sync.preview(service));
        return send(res, 200, { plan, line: planLine(service, plan, true), service: sync.view(service) });
      }
      if (act === 'start' || act === 'sync') {
        const plan = await wrap(() => (act === 'start' ? sync.start(service) : sync.syncNow(service)));
        return send(res, 200, { plan, line: planLine(service, plan, false), service: sync.view(service) });
      }
      if (act === 'stop') return send(res, 200, { service: sync.stop(service) });
    }
    throw new HttpError(404, 'Not found');
  };
}
