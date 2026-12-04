// T212 group G (docs/PLATFORMS_AND_LANGUAGES.md): the routes of platforms and languages. Owner only:
// household members and the demo are refused (403 ownerOnly). Installs always wait for the owner's OK
// on the approval card (in the project's Shipping chat, like "Install developer tools"); the owner's
// click on the Build tab is the OK for a run of the project's own files (emulator, lint, tests, export,
// notebook), each capped and time-limited.
//   GET  /api/langs/limits                         the switch and limits (Settings → Projects & building → Debugging and profiling)
//   PUT  /api/langs/limits  {emulator?, emulatorMinutes?, emulatorMemoryMb?, kernelMinutes?, buildMinutes?, cores?}
//   GET  /api/langs/:pid                           { project, stacks, emulator, tauriMobile, game, notebooks, last }
//   POST /api/langs/:pid/packs  {packs}            → the approval card { approvalId, conversationId }
//   POST /api/langs/:pid/jupyter                   → the approval card for her own Jupyter
//   POST /api/langs/:pid/emulator  {avd?}          → 202 { session }
//   POST /api/langs/:pid/emulator/stop | apk
//   POST /api/langs/:pid/wow/lint | wow/test       → the result
//   POST /api/langs/:pid/godot/export  {preset?, debug?}   → 202 { jobId, out }
//   GET  /api/langs/:pid/notebooks/view?file=      → its charts and errors
//   POST /api/langs/:pid/notebooks/run  {file, kernel?}     → 202 { jobId }
//   POST /api/langs/:pid/notebooks/app  {file, replace?}    → the app's files
import { HttpError, readJson, send } from '../http.ts';
import { gameView, exportGodot, lintAddon, testAddon } from '../langs/game.ts';
import { AVD_LINE, emulatorState, installApk, SDK_LINE, startEmulator, stopEmulator, tauriMobile } from '../langs/mobile.ts';
import { installJupyter, kernelsView, listNotebooks, notebookToApp, notebookView, runNotebook } from '../langs/notebooks.ts';
import { cleanPacks, installPacks, packsSummary } from '../langs/packs.ts';
import { cleanLangLimits, LangError, langLimits, lastRuns } from '../langs/store.ts';
import { platformProject, PlatformError, projectConversation, workspaceOf } from '../platform/common.ts';
import { projectStacks } from '../platform/stack.ts';
import { getBrief } from '../project-brief.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createLangRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  return async (req, res, method, parts) => {
    const [a, b, c, d] = parts;
    if (a !== 'langs') return NEXT;
    if (opts.demo || opts.member || app.member) throw new HttpError(403, 'This is only for the owner of this server.', { ownerOnly: true });
    const guard = async <T>(fn: () => T | Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (err) {
        if (err instanceof LangError || err instanceof PlatformError) throw new HttpError(err.status, err.message);
        throw err;
      }
    };
    if (b === 'limits' && !c) {
      if (method === 'GET') return send(res, 200, langLimits(app.settings.get()));
      if (method === 'PUT') {
        const body = await readJson(req);
        const next = await guard(() => cleanLangLimits(body, app.settings.get()));
        app.settings.update({ langs: next });
        if (next.emulator === false) stopEmulator();
        return send(res, 200, langLimits(app.settings.get()));
      }
    }
    if (!b || !/^\d+$/.test(b)) throw new HttpError(400, 'Invalid project id.');
    const p = await guard(() => platformProject(app, Number(b)));
    const dir = workspaceOf(app, p);
    const need = () => {
      if (!dir || !p.workspace) throw new HttpError(409, 'This project has no workspace (code folder) yet.');
      return dir;
    };
    // An install: the usual card in the project's chat; it runs after Allow.
    const approval = (name: string, summary: string, args: Record<string, unknown>, run: () => Promise<string>) => {
      const conv = projectConversation(app, p);
      const before = new Set(app.approvals.pendingFor(conv));
      try {
        ctx.requestApproval(conv, name, summary, args, run);
      } catch (err) {
        throw new HttpError(409, (err as Error).message);
      }
      return { approvalId: app.approvals.pendingFor(conv).find((id) => !before.has(id)) ?? null, conversationId: conv };
    };

    if (!c && method === 'GET') {
      const brief = (() => {
        try {
          return getBrief(app, p.id);
        } catch {
          return undefined;
        }
      })();
      const facts = projectStacks(dir, { kind: brief?.kind ?? '', stack: { choice: brief?.stack.choice ?? '' } });
      return send(res, 200, {
        project: { id: p.id, name: p.name, workspace: p.workspace ?? null },
        stacks: facts.stacks,
        emulator: await emulatorState(app),
        emulatorLines: { sdk: SDK_LINE, avd: AVD_LINE },
        tauriMobile: tauriMobile(app),
        game: gameView(dir),
        notebooks: { kernels: await kernelsView(app), files: dir ? listNotebooks(dir) : [] },
        last: lastRuns(app, p.id),
      });
    }
    if (c === 'packs' && !d && method === 'POST') {
      const x = await readJson(req);
      const packs = await guard(() => cleanPacks(x.packs));
      return send(res, 200, approval('langs_packs', packsSummary(packs), { project: p.name, packs }, () => installPacks(app, packs)));
    }
    if (c === 'jupyter' && !d && method === 'POST') {
      await readJson(req);
      return send(res, 200, approval('langs_jupyter', 'Install Jupyter for notebooks on this server (in her own data folder: jupyter, nbconvert, ipykernel, pandas, matplotlib; about 300 MB)', { project: p.name }, () => installJupyter(app)));
    }
    if (c === 'emulator' && method === 'POST') {
      const x = await readJson(req);
      if (!d) return send(res, 202, { session: await guard(() => startEmulator(app, p, typeof x.avd === 'string' && x.avd ? x.avd : undefined)) });
      if (d === 'stop') return send(res, 200, { stopped: stopEmulator() });
      if (d === 'apk') return send(res, 200, { installed: await guard(() => installApk(app, p, need())) });
    }
    if (c === 'wow' && method === 'POST') {
      await readJson(req);
      if (d === 'lint') return send(res, 200, { lint: await guard(() => lintAddon(app, p, need())) });
      if (d === 'test') return send(res, 200, { test: await guard(() => testAddon(app, p, need())) });
    }
    if (c === 'godot' && d === 'export' && method === 'POST') {
      const x = await readJson(req);
      const r = await guard(() => exportGodot(app, p, need(), typeof x.preset === 'string' ? x.preset : '', x.debug === true));
      r.done.catch(() => undefined);
      return send(res, 202, { jobId: r.jobId, out: r.out });
    }
    if (c === 'notebooks') {
      if (d === 'view' && method === 'GET') {
        const file = new URL(req.url ?? '/', 'http://x').searchParams.get('file') ?? '';
        return send(res, 200, { notebook: await guard(() => notebookView(need(), file)) });
      }
      if (d === 'run' && method === 'POST') {
        const x = await readJson(req);
        const r = await guard(() => runNotebook(app, p, need(), String(x.file ?? ''), typeof x.kernel === 'string' && x.kernel ? x.kernel : undefined));
        r.done.catch(() => undefined);
        return send(res, 202, { jobId: r.jobId });
      }
      if (d === 'app' && method === 'POST') {
        const x = await readJson(req);
        return send(res, 200, { app: await guard(() => notebookToApp(app, p, need(), String(x.file ?? ''), x.replace === true)) });
      }
    }
    throw new HttpError(404, 'Not found');
  };
}
