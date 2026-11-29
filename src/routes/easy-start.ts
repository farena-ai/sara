// F5 Easy start (src/easy-start.ts): the first-run guide's "Set it up for me" on this computer.
// The owner's only (a member's models are set up by the owner); the demo answers none of it
// (not in DEMO_READS / DEMO_WRITES of src/server.ts).
//   GET  /api/easy-start           {machine, plan, job, download}: what this computer is and what would be downloaded (nothing is)
//                                  ?chat=<model> another offered size; ?path=cpu sized for the processor (Getting started's choice)
//   POST /api/easy-start/start     {confirm: true, chat?, path?}: the person pressed the button; starts or continues the job
//   POST /api/easy-start/cancel    stops it (Continue picks it up again)
//   POST /api/easy-start/reset     forgets a stopped or finished job
import { HttpError, readJson, send } from '../http.ts';
import { defaultDeps, EasyError, EasyStart, offeredChat, type EasyDeps } from '../easy-start.ts';
import { OLLAMA_DOWNLOAD, ollamaRoot } from '../local-models.ts';
import { localAllowed, privateLocalOn } from '../net-guard.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

/** Tests replace parts of the seams (a fake Ollama, a fake download) before the server starts. */
export const easyStartDeps: { override?: Partial<EasyDeps> } = {};

/** T79: only "cpu" changes the sizing (Getting started's "On the processor"); anything else is the computer's own pick. */
const pathOf = (v: unknown): { path?: 'cpu' } => (v === 'cpu' ? { path: 'cpu' } : {});

export function createEasyStartRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  let job: EasyStart | undefined;
  const get = (): EasyStart =>
    (job ??= new EasyStart(app.dataDir, { ...defaultDeps({ root: () => ollamaRoot(app.settings.get().providers), busy: () => app.modelPuller?.running === true }), ...easyStartDeps.override }));
  const offline = () => privateLocalOn() && !localAllowed('model-downloads');
  return async (req, res, method, parts) => {
    const [a, b] = parts;
    if (a !== 'easy-start') return NEXT;
    if (opts.demo) throw new HttpError(404, 'Not found');
    if (opts.member) throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
    const es = get();
    if (!b && method === 'GET') {
      // ?chat=<model>: the plan with another size the guide offered (still only the table's models).
      const q = new URL(req.url ?? '/', 'http://x').searchParams;
      const chat = q.get('chat')?.slice(0, 200) || undefined;
      return send(res, 200, { ...(await es.view({ privateLocal: offline(), ...(chat ? { chat } : {}), ...pathOf(q.get('path')) })), download: OLLAMA_DOWNLOAD });
    }
    if (b === 'start' && method === 'POST') {
      const body = await readJson(req);
      // Never a download without the person pressing the button that showed the sizes.
      if (body.confirm !== true) throw new HttpError(400, 'Press the button to start the download.');
      if (offline()) throw new HttpError(409, 'Downloading needs the internet. Turn "Nothing leaves this computer" off for the download, then on again.', { code: 'private' });
      const { plan } = await es.view({ privateLocal: offline(), ...(typeof body.chat === 'string' ? { chat: body.chat } : {}), ...pathOf(body.path) });
      if (body.chat !== undefined && !offeredChat(plan, body.chat)) throw new HttpError(400, 'Pick one of the models offered for this computer.');
      try {
        return send(res, 202, { job: es.start(plan), plan });
      } catch (err) {
        if (err instanceof EasyError) throw new HttpError(409, err.message, { code: err.code });
        throw err;
      }
    }
    if (b === 'cancel' && method === 'POST') return send(res, 200, { job: es.cancel() });
    if (b === 'reset' && method === 'POST') return send(res, 200, { job: es.reset() });
    throw new HttpError(404, 'Not found');
  };
}
