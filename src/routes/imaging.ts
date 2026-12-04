// T212 D (docs/IMAGE_STUDIO.md): the Image studio (I1), the workflow library and styles (I2), characters
// (I3), training a style (I4), brand kits (I5) and game and app assets (I6). The owner's only: household
// members get 403, the demo 404. Anything that draws or trains answers `{gpu}` (the "Connect a GPU" state)
// when no GPU host is connected, never a failure; the page shows the shared card.
//   GET    /api/studio                               {status, jobs, prefs, styles, characters, workflows, projects}
//   GET    /api/studio/status?fresh=1                {status}
//   PUT    /api/studio/prefs                         {checkpoint?, size?}
//   POST   /api/studio/make                          {prompt, engine?, styleId?, characterId?, projectId?, workflowId?, size?, count?, parent?} → {job} | {gpu}
//   GET    /api/studio/jobs/:id · POST /jobs/:id/cancel
//   GET    /api/studio/history?q=&offset=            {items, total}
//   GET    /api/studio/workflows · POST {name, workflow, notes?, kind?, prompt?} · PATCH/DELETE /workflows/:id
//   POST   /api/studio/workflows/import              {file, name?}  a share file (or a plain API workflow)
//   GET    /api/studio/workflows/comfyui             {names} saved inside ComfyUI (through its tool server)
//   POST   /api/studio/workflows/comfyui             {name}  copy one into the library
//   POST   /api/studio/workflows/:id/check           {check} | {gpu}
//   GET    /api/studio/workflows/:id/share           the share file (JSON download, no secrets)
//   POST   /api/studio/styles · DELETE /styles/:id
//   POST   /api/studio/characters · POST /characters/companion · DELETE /characters/:id · POST /characters/:id/sheet
//   GET    /api/studio/train                         {own, trainings, consent, limits}
//   POST   /api/studio/train {name, trigger?, pictures, consent:{own,others}, steps?, rank?, workflowId?} · POST /train/:id/start|cancel · DELETE /train/:id
//   POST   /api/studio/train/:id/check-lora           {training} or {gpu} (looks for the finished LoRA among the host's loras)
//   GET    /api/studio/brand/:pid · PUT /brand/:pid · POST /brand/:pid/write
//   GET    /api/studio/assets/:pid · POST /assets/:pid/icons|splash|screenshots|sprites · GET /assets/:pid/file?path=
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { HttpError, readJson, SECURITY_HEADERS, send } from '../http.ts';
import { trOwner } from '../i18n.ts';
import { listComfyWorkflows, loadComfyWorkflow } from '../image-engines.ts';
import { assetRuns, ICON_SETS, makeIcons, makeScreenshots, makeSplash, makeSpriteSheet, SPLASH_SIZES, type IconSet, type SplashSize } from '../imaging/assets.ts';
import { getBrand, saveBrand, writeBrandFiles } from '../imaging/brand.ts';
import { companionCharacter, saveCharacter } from '../imaging/characters.ts';
import { SIZE_NAMES } from '../imaging/recipes.ts';
import { studioFor } from '../imaging/studio.ts';
import { CONSENT_TEXT, CONSENT_VERSION, ownPictures, prepareTraining, TRAIN_LIMITS } from '../imaging/train.ts';
import { importShare, saveStyle, saveWorkflow, shareFile, WORKFLOW_KINDS } from '../imaging/workflows.ts';
import { mediaFor } from '../media-studio.ts';
import { artifactDir, PlatformError, platformProject, workspaceOf } from '../platform/common.ts';
import { SHOT_SIZES, type ShotSize } from '../platform/store-helper.ts';
import { ToolError } from '../tools/types.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

const WORKFLOW_BODY = 1024 * 1024;

export function createImagingRoutes(ctx: RouteCtx): RouteHandler {
  const { app } = ctx;
  const T = (s: string) => trOwner(s, app.settings.get());
  return async (req, res, method, parts) => {
    const [a, b, c, d] = parts;
    if (a !== 'studio') return NEXT;
    if (ctx.opts.demo || app.demo) {
      if (method !== 'GET') await readJson(req).catch(() => undefined);
      throw new HttpError(404, 'Not found');
    }
    const s = ctx.opts.member || app.member || app.offRecord ? undefined : studioFor(app);
    if (!s) {
      if (method !== 'GET') await readJson(req).catch(() => undefined);
      throw new HttpError(403, T('Only the owner of this server can use this.'), { ownerOnly: true });
    }
    const wrap = async <R>(f: () => Promise<R> | R): Promise<R> => {
      try {
        return await f();
      } catch (err) {
        if (err instanceof ToolError) throw new HttpError(400, T(err.message));
        if (err instanceof PlatformError) throw new HttpError(err.status, T(err.message));
        throw err;
      }
    };
    const body = async (max?: number) => ((method === 'GET' || method === 'DELETE' ? {} : await readJson(req, max)) ?? {}) as Record<string, unknown>;
    const q = new URL(req.url ?? '/', 'http://x').searchParams;
    const id = (v: unknown) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0);
    const projects = () => (app.planner?.projects() ?? []).filter((p) => !p.builtin).map((p) => ({ id: p.id, name: p.name, workspace: Boolean(p.workspace) }));
    const lightWorkflow = (w: NonNullable<ReturnType<typeof s.store.workflow>>) => ({ id: w.id, name: w.name, kind: w.kind, notes: w.notes, source: w.source, prompt: w.promptNode ? `${w.promptNode}.${w.promptInput}` : '', nodes: Object.keys(w.workflow).length, lastCheck: w.lastCheck, updatedAt: w.updatedAt });

    // ---------------- the place
    if (!b && method === 'GET') return send(res, 200, { status: await s.status(q.get('fresh') === '1'), jobs: s.jobs(), prefs: s.prefs(), sizes: SIZE_NAMES, styles: s.store.styles(), characters: s.store.characters(), workflows: s.store.workflows().map(lightWorkflow), projects: projects() });
    if (b === 'status' && method === 'GET') return send(res, 200, { status: await s.status(q.get('fresh') === '1') });
    if (b === 'prefs' && method === 'PUT') return send(res, 200, { prefs: s.setPrefs((await body()) as never) });
    if (b === 'make' && method === 'POST') {
      const x = await body();
      const r = await wrap(() => s.make({ prompt: String(x.prompt ?? ''), engine: x.engine === 'openai' ? 'openai' : 'comfyui', ...(id(x.styleId) ? { styleId: id(x.styleId) } : {}), ...(id(x.characterId) ? { characterId: id(x.characterId) } : {}), ...(id(x.projectId) ? { projectId: id(x.projectId) } : {}), ...(id(x.workflowId) ? { workflowId: id(x.workflowId) } : {}), ...(typeof x.size === 'string' ? { size: x.size as never } : {}), ...(x.count ? { count: Number(x.count) } : {}), ...(id(x.parent) ? { parent: id(x.parent) } : {}), ...(x.seed !== undefined && x.seed !== '' ? { seed: Number(x.seed) } : {}) }));
      return send(res, 200, 'gpu' in r ? { gpu: r.gpu } : { job: r });
    }
    if (b === 'jobs' && c) {
      if (!d && method === 'GET') {
        const j = s.job(c);
        if (!j) throw new HttpError(404, 'Not found');
        return send(res, 200, { job: j });
      }
      if (d === 'cancel' && method === 'POST') {
        await body().catch(() => ({}));
        const j = s.cancel(c);
        if (!j) throw new HttpError(404, 'Not found');
        return send(res, 200, { job: j });
      }
    }
    if (b === 'history' && method === 'GET') return send(res, 200, s.history({ q: q.get('q') ?? undefined, offset: Number(q.get('offset')) || 0 }));

    // ---------------- I2 workflows and styles
    if (b === 'workflows') {
      if (!c && method === 'GET') return send(res, 200, { workflows: s.store.workflows().map(lightWorkflow), kinds: WORKFLOW_KINDS });
      if (!c && method === 'POST') {
        const x = await body(WORKFLOW_BODY);
        const r = await wrap(() => saveWorkflow(s.store, x));
        return send(res, 200, { workflow: lightWorkflow(r.saved), removed: r.removed });
      }
      if (c === 'import' && method === 'POST') {
        const x = await body(WORKFLOW_BODY);
        const r = await wrap(() => importShare(s.store, x.file, x.name));
        return send(res, 200, { workflow: lightWorkflow(r.saved), styles: r.styles, removed: r.removed });
      }
      if (c === 'comfyui') {
        const media = mediaFor(app);
        const tools = { get: (n: string) => app.tools.get(n), permission: (n: string) => app.tools.permission(n, app.settings.get().toolPermissions) };
        if (method === 'GET') return send(res, 200, { names: media?.ready() ? await wrap(() => listComfyWorkflows({ tools }, media.server())) : [], connected: Boolean(media?.ready()) });
        if (method === 'POST') {
          const x = await body();
          if (!media?.ready()) throw new HttpError(409, T("ComfyUI's tool server isn't connected, so its saved workflows can't be read. Paste or upload the workflow instead."));
          const wf = await wrap(() => loadComfyWorkflow({ tools }, media.server(), String(x.name ?? '')));
          const r = await wrap(() => saveWorkflow(s.store, { name: String(x.name ?? '').replace(/\.json$/i, '').split('/').pop(), workflow: wf }, 'comfyui'));
          return send(res, 200, { workflow: lightWorkflow(r.saved), removed: r.removed });
        }
      }
      const w = id(c) ? s.store.workflow(id(c)) : undefined;
      if (id(c) && !w) throw new HttpError(404, 'Not found');
      if (w && !d && method === 'PATCH') {
        const x = await body();
        const kind = (WORKFLOW_KINDS as readonly string[]).includes(String(x.kind)) ? (String(x.kind) as never) : undefined;
        const [node, input] = typeof x.prompt === 'string' ? x.prompt.split('.') : [];
        if (node && !w.workflow[node]) throw new HttpError(400, T('That node is not in the workflow.'));
        const next = s.store.updateWorkflow(w.id, { ...(typeof x.name === 'string' && x.name.trim() ? { name: x.name.trim().slice(0, 80) } : {}), ...(typeof x.notes === 'string' ? { notes: x.notes.slice(0, 500) } : {}), ...(kind ? { kind } : {}), ...(typeof x.prompt === 'string' ? { promptNode: node ?? '', promptInput: input || 'text' } : {}) });
        return send(res, 200, { workflow: lightWorkflow(next!) });
      }
      if (w && !d && method === 'DELETE') return send(res, 200, { ok: s.store.removeWorkflow(w.id) });
      if (w && d === 'check' && method === 'POST') {
        await body().catch(() => ({}));
        const r = await wrap(() => s.checkSaved(w.id));
        return send(res, 200, 'gpu' in r ? { gpu: r.gpu } : { check: { ok: r.ok, missingNodes: r.missingNodes, missingModels: r.missingModels, problems: r.problems } });
      }
      if (w && d === 'share' && method === 'GET') {
        const f = shareFile(s.store, w);
        res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="${f.name}"`, 'cache-control': 'private, no-store' });
        res.end(f.json);
        return;
      }
    }
    if (b === 'styles') {
      if (!c && method === 'POST') return send(res, 200, { style: await wrap(async () => saveStyle(s.store, await body())) });
      if (id(c) && method === 'DELETE') return send(res, 200, { ok: s.store.removeStyle(id(c)) });
    }

    // ---------------- I3 characters
    if (b === 'characters') {
      if (!c && method === 'POST') return send(res, 200, { character: await wrap(async () => saveCharacter(app, s.store, await body())) });
      if (c === 'companion' && method === 'POST') {
        await body().catch(() => ({}));
        return send(res, 200, { character: await wrap(() => companionCharacter(app, s.store)) });
      }
      if (id(c) && !d && method === 'DELETE') return send(res, 200, { ok: s.store.removeCharacter(id(c)) });
      if (id(c) && d === 'sheet' && method === 'POST') {
        await body().catch(() => ({}));
        const r = await wrap(() => s.sheet(id(c)));
        return send(res, 200, 'gpu' in r ? { gpu: r.gpu } : { job: r });
      }
    }

    // ---------------- I4 train a style
    if (b === 'train') {
      if (!c && method === 'GET') return send(res, 200, { own: ownPictures(app), trainings: s.store.trainings(), consent: { ...CONSENT_TEXT, version: CONSENT_VERSION }, limits: TRAIN_LIMITS });
      if (!c && method === 'POST') return send(res, 200, { training: await wrap(async () => prepareTraining(app, s.store, await body())) });
      if (id(c) && d === 'start' && method === 'POST') {
        await body().catch(() => ({}));
        const r = await wrap(() => s.train(id(c)));
        return send(res, 200, 'gpu' in r ? { gpu: r.gpu } : { job: r, training: s.store.training(id(c)) });
      }
      if (id(c) && d === 'check-lora' && method === 'POST') {
        await body().catch(() => ({}));
        const r = await wrap(() => s.checkLora(id(c)));
        return send(res, 200, 'gpu' in r ? { gpu: r.gpu } : { training: r });
      }
      if (id(c) && d === 'cancel' && method === 'POST') {
        await body().catch(() => ({}));
        return send(res, 200, { training: s.cancelTraining(id(c)) ?? null });
      }
      if (id(c) && !d && method === 'DELETE') return send(res, 200, { ok: s.store.removeTraining(id(c)) });
    }

    // ---------------- I5 brand kits and I6 assets (per project)
    if (b === 'brand' && c) {
      const p = await wrap(() => platformProject(app, c));
      if (!d && method === 'GET') return send(res, 200, { brand: getBrand(app, p) });
      if (!d && method === 'PUT') return send(res, 200, { brand: await wrap(async () => saveBrand(app, p, await body())) });
      if (d === 'write' && method === 'POST') {
        await body().catch(() => ({}));
        return send(res, 200, { files: await wrap(() => writeBrandFiles(app, p)) });
      }
    }
    if (b === 'assets' && c) {
      const p = await wrap(() => platformProject(app, c));
      if (!d && method === 'GET') return send(res, 200, { runs: assetRuns(app, p.id), workspace: Boolean(workspaceOf(app, p) && p.workspace), iconSets: ICON_SETS, splashSizes: Object.keys(SPLASH_SIZES), shotSizes: Object.keys(SHOT_SIZES), brand: getBrand(app, p) });
      if (d === 'file' && method === 'GET') {
        const rel = String(q.get('path') ?? '');
        if (!assetRuns(app, p.id).some((r) => r.files.includes(rel))) throw new HttpError(404, 'Not found');
        const root = resolve(workspaceOf(app, p) ?? artifactDir(app, p.id, 0));
        const full = resolve(join(root, ...rel.split('/')));
        if (!full.startsWith(root + sep) || !existsSync(full)) throw new HttpError(404, 'Not found');
        const bytes = readFileSync(full);
        const type = /\.png$/i.test(rel) ? 'image/png' : /\.ico$/i.test(rel) ? 'image/x-icon' : /\.json$/i.test(rel) ? 'application/json' : 'application/octet-stream';
        res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': type, 'content-length': String(bytes.length), 'content-security-policy': "default-src 'none'; sandbox", 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' });
        res.end(bytes);
        return;
      }
      if (method === 'POST') {
        const x = await body();
        const lib = id(x.libraryId);
        const ids = Array.isArray(x.libraryIds) ? (x.libraryIds as unknown[]).map(id).filter(Boolean) : [];
        let run;
        if (d === 'icons') run = await wrap(() => makeIcons(app, p, lib, Array.isArray(x.sets) ? (x.sets as IconSet[]) : undefined));
        else if (d === 'splash') run = await wrap(() => makeSplash(app, p, lib, Array.isArray(x.sizes) ? (x.sizes as SplashSize[]) : undefined));
        else if (d === 'screenshots') run = await wrap(() => makeScreenshots(app, p, ids, Array.isArray(x.sizes) ? (x.sizes as ShotSize[]) : ['play-phone', 'ios-6.9']));
        else if (d === 'sprites') run = await wrap(() => makeSpriteSheet(app, p, ids, { name: typeof x.name === 'string' ? x.name : undefined, cell: Number(x.cell) || undefined, columns: Number(x.columns) || undefined }));
        else throw new HttpError(404, 'Not found');
        return send(res, 200, { run, runs: assetRuns(app, p.id) });
      }
    }
    throw new HttpError(404, 'Not found');
  };
}
