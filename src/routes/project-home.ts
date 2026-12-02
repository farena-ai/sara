// T207 (owner, 2026-12-02): the project home (item 1), the daily dev log (item 2), automatic project
// time (item 9) and starting from one of the owner's own projects (item 10). Owner only: household
// members and the demo are refused.
//   GET    /api/project-home/settings                 the switches (dev log each morning, its time, her wording, automatic time)
//   PUT    /api/project-home/settings
//   GET    /api/project-home/:id                      the home
//   PUT    /api/project-home/:id/next   {text}        the next step (the owner's)
//   GET    /api/project-home/:id/devlog?day=          one project's dev log
//   GET    /api/project-home/:id/time                 this week's entries (automatic ones marked)
//   PATCH  /api/project-home/:id/time/:entry          {start,end | hours, note}
//   DELETE /api/project-home/:id/time/:entry
//   GET    /api/devlog?day=&words=1                    every coding project's dev log
//   POST   /api/devlog/send                            the dev log as a message now
//   GET    /api/project-templates                      the owner's workspaces that can be a template
//   POST   /api/project-templates   {from, name}       copy one into a new workspace with a project and a chat
import { devLog, devLogText, sendDevLog } from '../dev-log.ts';
import { HttpError, readJson, send } from '../http.ts';
import { projectById, projectHome, projectHomePrefs, saveProjectHomePrefs, setNextStep } from '../project-home.ts';
import { copyFromProject, copyText, templateWorkspaces } from '../project-copy.ts';
import { editProjectEntry, projectWeek, removeProjectEntry } from '../project-time.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createProjectHomeRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  return async (req, res, method, parts) => {
    const [a, b, c, d] = parts;
    if (a !== 'project-home' && a !== 'devlog' && a !== 'project-templates') return NEXT;
    if (opts.demo || opts.member || app.member) throw new HttpError(403, 'Project homes are only for the owner of this server.');
    const bad = (err: unknown): never => {
      throw err instanceof HttpError ? err : new HttpError(400, (err as Error).message);
    };
    if (a === 'project-home' && b === 'settings' && !c) {
      if (method === 'GET') return send(res, 200, projectHomePrefs(app));
      if (method === 'PUT') {
        try {
          return send(res, 200, saveProjectHomePrefs(app, await readJson(req)));
        } catch (err) {
          return bad(err);
        }
      }
      throw new HttpError(405, 'Method not allowed');
    }
    if (a === 'project-home' && b) {
      if (!/^\d+$/.test(b)) throw new HttpError(400, 'Invalid project id.');
      const id = Number(b);
      const p = projectById(app, id);
      if (!p) throw new HttpError(404, 'Project not found');
      if (!c && method === 'GET') return send(res, 200, await projectHome(app, id, { active: ctx.active }));
      if (c === 'next' && !d && method === 'PUT') {
        const body = await readJson(req);
        try {
          return send(res, 200, { next: setNextStep(app, id, String(body.text ?? ''), 'me') ?? null });
        } catch (err) {
          return bad(err);
        }
      }
      if (c === 'devlog' && !d && method === 'GET') {
        const day = new URL(req.url ?? '/', 'http://x').searchParams.get('day') ?? undefined;
        const log = await devLog(app, { projectId: id, ...(day ? { day } : {}), words: false });
        return send(res, 200, { ...log, text: devLogText(log) });
      }
      if (c === 'time' && !d && method === 'GET') return send(res, 200, { ...projectWeek(app, id), auto: projectHomePrefs(app).autoTime });
      if (c === 'time' && d && /^\d+$/.test(d)) {
        if (method === 'DELETE') {
          let ok = false;
          try {
            ok = removeProjectEntry(app, id, Number(d));
          } catch (err) {
            return bad(err);
          }
          if (!ok) throw new HttpError(404, 'Time entry not found');
          return send(res, 200, { ok: true });
        }
        if (method === 'PATCH') {
          const body = await readJson(req);
          const patch: { start?: string; end?: string; hours?: number; note?: string } = {};
          if (typeof body.start === 'string') patch.start = body.start;
          if (typeof body.end === 'string') patch.end = body.end;
          if (body.hours !== undefined) patch.hours = Number(body.hours);
          if (typeof body.note === 'string') patch.note = body.note;
          try {
            return send(res, 200, { entry: editProjectEntry(app, id, Number(d), patch) });
          } catch (err) {
            return bad(err);
          }
        }
      }
      throw new HttpError(404, 'Not found');
    }
    if (a === 'devlog' && !b && method === 'GET') {
      const url = new URL(req.url ?? '/', 'http://x');
      const day = url.searchParams.get('day') ?? undefined;
      const log = await devLog(app, { ...(day ? { day } : {}), words: url.searchParams.get('words') === '1' ? undefined : false });
      return send(res, 200, { ...log, text: devLogText(log) });
    }
    if (a === 'devlog' && b === 'send' && !c && method === 'POST') return send(res, 200, { conversationId: (await sendDevLog(app)) ?? null });
    if (a === 'project-templates' && !b) {
      if (method === 'GET') return send(res, 200, { templates: templateWorkspaces(app) });
      if (method === 'POST') {
        const body = await readJson(req);
        const from = String(body.from ?? '');
        try {
          const r = copyFromProject(app, { from, to: String(body.name ?? '').trim() });
          const text = copyText(r, from);
          if (r.conversationId) {
            const msg = app.store.addMessage(r.conversationId, 'notice', text);
            app.events?.publish({ type: 'message', conversationId: r.conversationId, message: msg, reason: 'job' });
          }
          return send(res, 201, { ...r, message: text });
        } catch (err) {
          return bad(err);
        }
      }
    }
    throw new HttpError(404, 'Not found');
  };
}
