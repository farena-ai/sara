// T207 (19): the "what's next" button (src/whats-next.ts), in the person's own space. Not on the demo.
//   GET  /api/next                → {next, after, empty?} (approvals from this server's waiting turns)
//   POST /api/next/start {taskId} → moves that to-do's card to Doing (the person's click) → {taskId, boardId}
import { HttpError, readJson, send } from '../http.ts';
import { en } from '../i18n.ts';
import { todayChanged } from '../today.ts';
import { startTask, whatsNext } from '../whats-next.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createWhatsNextRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  const approvals = () => [...ctx.active.entries()].flatMap(([conversationId, t]) => [...t.approvals.values()].map((ap) => ({ approvalId: ap.approvalId, conversationId, name: ap.name, summary: ap.summary, since: t.startedAt })));
  return async (req, res, method, parts) => {
    if (parts[0] !== 'next') return NEXT;
    if (opts.demo) throw new HttpError(404, 'Not found');
    if (parts.length === 1 && method === 'GET') return send(res, 200, await whatsNext(app, { approvals }));
    if (parts[1] === 'start' && parts.length === 2 && method === 'POST') {
      const body = await readJson(req);
      const id = Number(body.taskId);
      if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, en('Which to-do?'));
      let out;
      try {
        out = startTask(app, id);
      } catch {
        throw new HttpError(404, en('That to-do is not open any more.'));
      }
      todayChanged(app, 'board');
      return send(res, 200, out);
    }
    throw new HttpError(404, 'Not found');
  };
}
