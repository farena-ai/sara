// T212 group A (docs/DEV_LOOP.md): the dev loop's routes. Owner only: household members and the demo are
// refused (403 ownerOnly), like the build loop. The owner's click is the OK for starting a debug session
// or a profile run (both stay in the project's workspace, time-limited and capped).
//   GET  /api/devloop/limits                       the limits (Settings → Projects & building → Debugging and profiling)
//   PUT  /api/devloop/limits  {debugMinutes?, profileMinutes?, cores?, testFirstRounds?}
//   GET  /api/devloop/:pid                         { debug: {adapters, session, minutes, cores}, profiles, impact: {treeSitter, lsp} }
//   POST /api/devloop/:pid/debug  {program, args?, adapter?, breakpoints?, stopOnEntry?}   → 201 { session }
//   POST /api/devloop/:pid/debug/:action  {frame?, expression?, file?, lines?}   continue | next | stepIn | stepOut | pause | variables | evaluate | breakpoints | stop
//   GET  /api/devloop/:pid/impact?symbol=&file=    where it is used and what breaks if it changes
//   POST /api/devloop/:pid/profiles  {kind, target, label?}   → 202 { profile }
//   GET  /api/devloop/:pid/profiles/:id            { profile (with its flame graph), before, compare }
//   POST /api/devloop/:pid/profiles/:id/faster     "Make this faster" → 202 { conversationId }
import { HttpError, readJson, send } from '../http.ts';
import { buildProject, codeDir } from '../build/common.ts';
import { BuildError } from '../build/store.ts';
import { treeSitterBin } from '../codemap/tree-sitter.ts';
import { debugAct, debugPanel, startDebug, DEBUG_ACTIONS, type DebugAction } from '../devloop/debug.ts';
import { impactOf } from '../devloop/impact.ts';
import { compareProfiles, makeFaster, profile, profiles, runProfile, type ProfileKind } from '../devloop/profile.ts';
import { cleanDevLimits, DevError, devLimits } from '../devloop/store.ts';
import type { AdapterId } from '../devloop/adapters.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createDevLoopRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  return async (req, res, method, parts) => {
    const [a, b, c, d, e] = parts;
    if (a !== 'devloop') return NEXT;
    if (opts.demo || opts.member || app.member) throw new HttpError(403, 'Debugging and profiling are only for the owner of this server.', { ownerOnly: true });
    const guard = async <T>(fn: () => T | Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (err) {
        if (err instanceof DevError || err instanceof BuildError) throw new HttpError(err.status, err.message);
        throw err;
      }
    };
    if (b === 'limits' && !c) {
      if (method === 'GET') return send(res, 200, devLimits(app.settings.get()));
      if (method === 'PUT') {
        const body = await readJson(req);
        const next = await guard(() => cleanDevLimits(body, app.settings.get()));
        app.settings.update({ devLoop: next });
        return send(res, 200, devLimits(app.settings.get()));
      }
    }
    if (!b || !/^\d+$/.test(b)) throw new HttpError(400, 'Invalid project id.');
    const p = await guard(() => buildProject(app, Number(b)));
    const id = (v: string | undefined) => {
      if (!v || !/^\d+$/.test(v)) throw new HttpError(400, 'Invalid id.');
      return Number(v);
    };
    if (!c && method === 'GET') {
      const debug = p.workspace ? await guard(() => debugPanel(app, p.id)) : null;
      return send(res, 200, { project: { id: p.id, name: p.name, workspace: p.workspace ?? null }, debug, profiles: profiles(app, p.id, 12), impact: { treeSitter: Boolean(treeSitterBin()), lsp: Boolean(app.lsp), map: Boolean(app.codemap) } });
    }
    if (c === 'debug' && method === 'POST' && !e) {
      const x = await readJson(req);
      if (!d) {
        const bps = Array.isArray(x.breakpoints) ? (x.breakpoints as unknown[]).filter((v): v is Record<string, unknown> => Boolean(v) && typeof v === 'object').map((v) => ({ file: String(v.file ?? ''), line: Number(v.line) })) : [];
        const session = await guard(() => startDebug(app, p.id, { program: String(x.program ?? ''), ...(Array.isArray(x.args) ? { args: (x.args as unknown[]).map(String) } : typeof x.args === 'string' && x.args.trim() ? { args: x.args.trim().split(/\s+/) } : {}), ...(typeof x.adapter === 'string' && x.adapter ? { adapter: x.adapter as AdapterId } : {}), breakpoints: bps, stopOnEntry: x.stopOnEntry === true }));
        return send(res, 201, { session });
      }
      if (!DEBUG_ACTIONS.includes(d as DebugAction)) throw new HttpError(404, 'Not found');
      const lines = Array.isArray(x.lines) ? (x.lines as unknown[]).map(Number) : [];
      return send(res, 200, { session: await guard(() => debugAct(app, p.id, d as DebugAction, { ...(x.frame !== undefined ? { frame: Number(x.frame) } : {}), ...(typeof x.expression === 'string' ? { expression: x.expression } : {}), ...(typeof x.file === 'string' ? { file: x.file } : {}), lines })) });
    }
    if (c === 'impact' && !d && method === 'GET') {
      const q = new URL(req.url ?? '/', 'http://x').searchParams;
      const dir = await guard(() => codeDir(app, p));
      const file = q.get('file')?.trim();
      return send(res, 200, await guard(() => impactOf(app, dir, q.get('symbol') ?? '', file ? { file } : {})));
    }
    if (c === 'profiles') {
      if (!d && method === 'POST') {
        const x = await readJson(req);
        return send(res, 202, { profile: await guard(() => runProfile(app, p.id, { kind: String(x.kind ?? '') as ProfileKind, target: String(x.target ?? ''), ...(typeof x.label === 'string' ? { label: x.label } : {}) })) });
      }
      if (d && !e && method === 'GET') {
        const x = profile(app, id(d));
        if (!x || x.projectId !== p.id) throw new HttpError(404, 'No such profile.');
        const before = x.compareTo ? profile(app, x.compareTo) : undefined;
        return send(res, 200, { profile: x, before: before ? { ...before, flame: null } : null, compare: before ? compareProfiles(before, x) : null });
      }
      if (d && e === 'faster' && method === 'POST') {
        const r = await guard(() => makeFaster(app, p.id, id(d)));
        return send(res, 202, { conversationId: r.conversationId });
      }
    }
    throw new HttpError(404, 'Not found');
  };
}
