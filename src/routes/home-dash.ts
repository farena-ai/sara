// T212 W12 (Noetrel 4.0.0): the household dashboard (#house), the owner's only (a household member and
// the demo get 403). Reading is free; every change at home is an approval card in the Home chat first
// (these routes answer {approvalId, conversationId} and the page shows Allow and Deny), through the
// existing Home Assistant path (src/home-scenes.ts, src/tools/home.ts).
//   GET    /api/home-dash                          {connected, people, climate, lights, …, scenes, routines, error?}
//   POST   /api/home-dash/control                  {entity, action, brightness?, temperature?} → approval
//   POST   /api/home-dash/scenes                   {name, steps} · PUT|DELETE /api/home-dash/scenes/:id
//   POST   /api/home-dash/scenes/:id/run           → approval
//   POST   /api/home-dash/routines                 {name, trigger, days, sceneId, steps} · PUT|DELETE /api/home-dash/routines/:id
//   POST   /api/home-dash/routines/:id/(push|unpush) → approval (write it into Home Assistant, or take it out)
import { HttpError, readJson, readRaw, send } from '../http.ts';
import { cleanSteps, dashboard, homeChat, HomeError, homeDeps, homeScenesFor, stepText } from '../home-scenes.ts';
import { haChange, haClient, homeConnected } from '../tools/home.ts';
import { ToolError } from '../tools/types.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createHomeDashRoutes(ctx: RouteCtx): RouteHandler {
  const { app } = ctx;
  const wrap = async <T>(f: () => T | Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (err) {
      if (err instanceof HomeError) throw new HttpError(err.status, err.message);
      if (err instanceof ToolError) throw new HttpError(502, err.message);
      throw err;
    }
  };
  /** An approval card in the Home chat; the change runs only on Allow. */
  const ask = (name: string, summary: string, args: Record<string, unknown>, run: () => Promise<string>) => {
    const conv = homeChat(app);
    const before = new Set(app.approvals.pendingFor(conv));
    try {
      ctx.requestApproval(conv, name, summary, args, run);
    } catch (err) {
      throw new HttpError(409, (err as Error).message);
    }
    return { approvalId: app.approvals.pendingFor(conv).find((x) => !before.has(x)) ?? null, conversationId: conv };
  };
  const needHome = () => {
    if (!homeConnected(app)) throw new HomeError(409, 'Connect Home Assistant first: Settings → Connections → Apps and services → Home Assistant.');
  };

  return async (req, res, method, parts) => {
    if (parts[0] !== 'home-dash') return NEXT;
    if (ctx.opts.demo || ctx.opts.member || app.member || app.demo) {
      if (method !== 'GET') await readRaw(req, 1024 * 1024).catch(() => undefined);
      throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
    }
    const [, part, sub, act] = parts;
    const body = async () => (method === 'GET' || method === 'DELETE' ? {} : ((await readJson(req).catch(() => ({}))) as Record<string, unknown>));
    const h = homeScenesFor(app);
    const id = Number(sub);
    const hasId = Number.isInteger(id) && id > 0;

    if (!part && method === 'GET') return send(res, 200, await dashboard(app));
    if (part === 'control' && !sub && method === 'POST') {
      const v = await body();
      await wrap(needHome);
      const [step] = await wrap(() => cleanSteps([v]));
      return send(res, 200, ask('home_control', `HOME: ${stepText(step)}`, { entity_id: step.entity, action: step.action }, async () => `Done: ${await haChange(haClient(app, homeDeps.fetch), step)}`));
    }
    if (part === 'scenes') {
      if (!sub && method === 'GET') return send(res, 200, { scenes: h.scenes() });
      if (!sub && method === 'POST') {
        const v = await body();
        return send(res, 201, { scene: await wrap(() => h.saveScene(v)) });
      }
      if (hasId && !act && method === 'PUT') {
        const v = await body();
        return send(res, 200, { scene: await wrap(() => h.saveScene(v, id)) });
      }
      if (hasId && !act && method === 'DELETE') {
        await wrap(() => h.removeScene(id));
        return send(res, 200, { ok: true });
      }
      if (hasId && act === 'run' && method === 'POST') {
        await body();
        await wrap(needHome);
        const summary = await wrap(() => h.sceneSummary(id));
        return send(res, 200, ask('home_scene_run', summary, { id }, () => h.runScene(id)));
      }
    }
    if (part === 'routines') {
      if (!sub && method === 'GET') return send(res, 200, { routines: h.routines() });
      if (!sub && method === 'POST') {
        const v = await body();
        return send(res, 201, { routine: await wrap(() => h.saveRoutine(v)) });
      }
      if (hasId && !act && method === 'PUT') {
        const v = await body();
        return send(res, 200, { routine: await wrap(() => h.saveRoutine(v, id)) });
      }
      if (hasId && !act && method === 'DELETE') {
        await wrap(() => h.removeRoutine(id));
        return send(res, 200, { ok: true });
      }
      if (hasId && (act === 'push' || act === 'unpush') && method === 'POST') {
        await body();
        await wrap(needHome);
        const summary = await wrap(() => h.routineSummary(id, act === 'unpush'));
        return send(res, 200, ask('home_routine_push', summary, { id, ...(act === 'unpush' ? { remove: true } : {}) }, () => (act === 'push' ? h.pushRoutine(id) : h.unpushRoutine(id))));
      }
    }
    throw new HttpError(404, 'Not found');
  };
}
