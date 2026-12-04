// T212 H (docs/VISUAL.md): photo cleanup, image to code, charts, vision checks, 3D and print-ready PDFs.
// Owner only (members get 403: 'visual' is not a member route); never the demo (404). GPU work (the AI
// photo touch-up, image to 3D) answers { gpu } with the shared connect state when no GPU host is ready.
//   GET  /api/visual                         { prefs, jobs }
//   PUT  /api/visual/prefs                   { blurLine?, checkAfterBuild?, diffPercent?, blenderMinutes? } → { prefs }
//   GET  /api/visual/jobs                    POST /api/visual/jobs/:id/cancel
//   GET  /api/visual/photos                  { status, doubles: n, blurry: n, fixed }                     (I7)
//   GET  /api/visual/photos/doubles          GET /api/visual/photos/blurry
//   POST /api/visual/photos/not-doubles      { ids }      POST /api/visual/photos/keep-soft { id }
//   POST /api/visual/photos/fix              { ids, fixes, aspect?, engine? } → { job } | { gpu }
//   POST /api/visual/chart                   ChartAsk → MadeChart                                          (I9)
//   GET  /api/visual/print                   { presets }  POST /api/visual/print/check  POST /api/visual/print  (I12)
//   GET  /api/visual/vision/:project         latest run, pages                                             (I10)
//   POST /api/visual/vision/:project/run     { url } · PUT .../pages { pages } · POST .../accept/:id · POST .../fix/:id
//   GET  /api/visual/picture/:project        matches       POST .../page  PageAsk   POST .../match  MatchAsk   (I8)
//   POST /api/visual/picture/:project/rescore/:id  { url? }
//   GET  /api/visual/3d                      { blender, mcp, props, minutes }                              (I11)
//   POST /api/visual/3d/blender              BlenderAsk → { job }   POST /api/visual/3d/live { prop?, parts?, name? }
//   POST /api/visual/3d/from-picture         { libraryId, workflowId?, name? } → { job } | { gpu }
import { HttpError, readJson, readRaw, send } from '../http.ts';
import { trOwner } from '../i18n.ts';
import { BuildError } from '../build/store.ts';
import { buildProject } from '../build/common.ts';
import { photoLibraryOf } from '../photo-library.ts';
import { makeChart, type ChartAsk } from '../visual/charts.ts';
import { lookMatches, matchLook, pageFromPicture, rescoreMatch } from '../visual/from-picture.ts';
import { cancelVisualJob, visualJob, visualJobs, VisualError } from '../visual/jobs.ts';
import { blurry, doubles, fixedCopies, fixPhotos, keepSoft, lookStatus, notDoubles, type FixAsk } from '../visual/photo-cleanup.ts';
import { setVisualPrefs, visualPrefs } from '../visual/prefs.ts';
import { checkPrint, makePrint, presetOf, PRINT_PRESETS, type PrintAsk } from '../visual/print.ts';
import { blenderJob, imageTo3d, sendToBlender, threeDStatus, type BlenderAsk } from '../visual/three-d.ts';
import { acceptVision, fixVision, latestVision, runVision, setVisionPages } from '../visual/vision-check.ts';
import { measure } from '../documents/images.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

const MAX_BODY = 16 * 1024 * 1024;

export function createVisualRoutes(ctx: RouteCtx): RouteHandler {
  const { app } = ctx;
  const T = (s: string) => trOwner(s, app.settings.get());
  return async (req, res, method, parts) => {
    const [a, b, c, d, e] = parts;
    if (a !== 'visual') return NEXT;
    if (ctx.opts.demo) {
      if (method !== 'GET') await readRaw(req, MAX_BODY).catch(() => undefined);
      throw new HttpError(404, 'Not found');
    }
    if (app.member) throw new HttpError(403, 'Only the owner of this server can use this.');
    const wrap = async <R>(f: () => Promise<R> | R): Promise<R> => {
      try {
        return await f();
      } catch (err) {
        if (err instanceof VisualError || err instanceof BuildError) throw new HttpError(err.status, T(err.message));
        throw err;
      }
    };
    const body = async () => (method === 'GET' ? {} : (((await readJson(req, MAX_BODY)) ?? {}) as Record<string, unknown>));
    const id = (v: unknown) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0);
    const jobOrGpu = (r: unknown) => send(res, 200, r && typeof r === 'object' && 'gpu' in r ? r : { job: r });

    if (!b && method === 'GET') return send(res, 200, { prefs: visualPrefs(app), jobs: visualJobs(app) });
    if (b === 'prefs' && !c && method === 'PUT') return send(res, 200, { prefs: await wrap(async () => setVisualPrefs(app, await body())) });
    if (b === 'jobs') {
      if (!c && method === 'GET') return send(res, 200, { jobs: visualJobs(app) });
      if (c && !d && method === 'GET') {
        const j = visualJob(app, c);
        if (!j) throw new HttpError(404, 'Not found');
        return send(res, 200, { job: j });
      }
      if (c && d === 'cancel' && method === 'POST') {
        const j = cancelVisualJob(app, c);
        if (!j) throw new HttpError(404, 'Not found');
        return send(res, 200, { job: j });
      }
    }

    // ---------------------------------------------------------------- I7 photo cleanup
    if (b === 'photos') {
      const lib = photoLibraryOf(app);
      const now = () => app.now();
      if (!c && method === 'GET') {
        const line = visualPrefs(app).blurLine;
        return send(res, 200, { folder: Boolean(lib.folder()), status: lookStatus(lib), doubles: doubles(lib).length, blurry: blurry(lib, line).length, fixed: fixedCopies(lib) });
      }
      if (c === 'doubles' && method === 'GET') return send(res, 200, { groups: doubles(lib) });
      if (c === 'blurry' && method === 'GET') return send(res, 200, { photos: blurry(lib, visualPrefs(app).blurLine), line: visualPrefs(app).blurLine });
      if (c === 'not-doubles' && method === 'POST') {
        const x = await body();
        await wrap(() => notDoubles(lib, Array.isArray(x.ids) ? x.ids.map(Number) : [], now));
        return send(res, 200, { ok: true });
      }
      if (c === 'keep-soft' && method === 'POST') {
        const x = await body();
        await wrap(() => keepSoft(lib, id(x.id), now));
        return send(res, 200, { ok: true });
      }
      if (c === 'fix' && method === 'POST') {
        const x = await body();
        return jobOrGpu(await wrap(() => fixPhotos(app, x as unknown as FixAsk)));
      }
    }

    // ---------------------------------------------------------------- I9 charts
    if (b === 'chart' && !c && method === 'POST') {
      const x = await body();
      return send(res, 200, await wrap(() => makeChart(app, x as unknown as ChartAsk)));
    }

    // ---------------------------------------------------------------- I12 print
    if (b === 'print') {
      if (!c && method === 'GET') return send(res, 200, { presets: PRINT_PRESETS });
      if (c === 'check' && method === 'POST') {
        const x = await body();
        const p = presetOf(String(x.preset ?? ''));
        if (!p) throw new HttpError(400, trOwner('Pick a print size.', app.settings.get()));
        let pic: { width: number; height: number } | undefined;
        if (x.libraryId) {
          const doc = app.library?.get(Number(x.libraryId));
          const bytes = doc ? app.library!.file(doc) : undefined;
          const m = bytes ? measure(bytes) : undefined;
          if (!m) throw new HttpError(404, trOwner('That picture is not in the Library.', app.settings.get()));
          pic = { width: m.width, height: m.height };
        }
        return send(res, 200, { check: checkPrint(p, pic, { landscape: x.landscape === true, placement: x.placement === 'fit' ? 'fit' : 'fill' }) });
      }
      if (!c && method === 'POST') {
        const x = await body();
        if (!presetOf(String(x.preset ?? ''))) throw new HttpError(400, trOwner('Pick a print size.', app.settings.get()));
        const m = await wrap(() => makePrint(app, x as unknown as PrintAsk));
        return send(res, 200, { libraryId: m.libraryId, check: m.check, pieces: m.pieces, cantShow: m.cantShow, bytes: m.pdf.length });
      }
    }

    // ---------------------------------------------------------------- I10 vision check
    if (b === 'vision' && id(c)) {
      const pid = id(c);
      if (!d && method === 'GET') return send(res, 200, await wrap(() => latestVision(app, buildProject(app, pid).id)));
      if (d === 'run' && method === 'POST') {
        const x = await body();
        if (!app.browsers) throw new HttpError(409, trOwner('The browser for screenshots is not ready on this server.', app.settings.get()));
        return send(res, 200, await wrap(() => runVision(app, pid, String(x.url ?? ''), { look: x.look !== false })));
      }
      if (d === 'pages' && method === 'PUT') {
        const x = await body();
        return send(res, 200, { pages: await wrap(() => setVisionPages(app, pid, x.pages)) });
      }
      if (d === 'accept' && id(e) && method === 'POST') return send(res, 200, { check: await wrap(() => acceptVision(app, pid, id(e))) });
      if (d === 'fix' && id(e) && method === 'POST') return send(res, 200, await wrap(() => fixVision(app, pid, id(e))));
    }

    // ---------------------------------------------------------------- I8 image to code
    if (b === 'picture' && id(c)) {
      const pid = id(c);
      if (!d && method === 'GET') return send(res, 200, { matches: await wrap(() => lookMatches(app, buildProject(app, pid).id)) });
      if (d === 'page' && method === 'POST') {
        const x = await body();
        return send(res, 200, await wrap(() => pageFromPicture(app, pid, x)));
      }
      if (d === 'match' && method === 'POST') {
        const x = await body();
        if (!app.browsers) throw new HttpError(409, trOwner('The browser for screenshots is not ready on this server.', app.settings.get()));
        return send(res, 200, await wrap(() => matchLook(app, pid, x as unknown as Parameters<typeof matchLook>[2])));
      }
      if (d === 'rescore' && id(e) && method === 'POST') {
        const x = await body();
        if (!app.browsers) throw new HttpError(409, trOwner('The browser for screenshots is not ready on this server.', app.settings.get()));
        return send(res, 200, { match: await wrap(() => rescoreMatch(app, pid, id(e), x.url ? String(x.url) : undefined)) });
      }
    }

    // ---------------------------------------------------------------- I11 3D
    if (b === '3d') {
      if (!c && method === 'GET') return send(res, 200, threeDStatus(app));
      if (c === 'blender' && method === 'POST') {
        const x = await body();
        return send(res, 200, { job: await wrap(() => blenderJob(app, x as unknown as BlenderAsk)) });
      }
      if (c === 'live' && method === 'POST') {
        const x = await body();
        return send(res, 200, { said: await wrap(() => sendToBlender(app, x as Pick<BlenderAsk, 'prop' | 'parts' | 'name'>)) });
      }
      if (c === 'from-picture' && method === 'POST') {
        const x = await body();
        return jobOrGpu(await wrap(() => imageTo3d(app, { libraryId: id(x.libraryId), ...(id(x.workflowId) ? { workflowId: id(x.workflowId) } : {}), ...(x.name ? { name: String(x.name) } : {}), ...(id(x.projectId) ? { projectId: id(x.projectId) } : {}) })));
      }
    }
    throw new HttpError(404, 'Not found');
  };
}
