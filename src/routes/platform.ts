// T208 D: platforms and foundations (src/platform/*.ts). The owner's only: household members, the
// demo and off-the-record apps get 403. A build on another computer (SSH) waits for his OK on an
// approval card in the project's Shipping chat; the answer names the card (`approvalId`) so the page
// shows Allow and Deny too. Program installs go through /api/prereqs (its own card). Secret values
// come in here and go to the vault; no answer ever carries one.
//   GET    /api/platform/settings                     {servers, sshServers}  · PUT {macServer, linuxServer}
//   POST   /api/platform/mac-check                    check the Mac build server now
//   POST   /api/platform/import                       {source, mode copy|link, name}
//   GET    /api/platform/:pid                         everything of one project
//   GET    /api/platform/:pid/toolchain
//   POST   /api/platform/:pid/devtools                T209: install the developer tools (a card first)
//   POST   /api/platform/:pid/recipes                 {recipe | template} · PUT/DELETE /recipes/:id · POST /recipes/:id/run
//   GET    /api/platform/:pid/builds/:id              · POST /builds/:id/stop · GET /builds/:id/files/:name
//   PUT    /api/platform/:pid/design                  · POST /design/write · /design/from-image {picture} · /design/from-references
//   GET    /api/platform/:pid/design/preview          the preview page (sandboxed, its own styles)
//   PUT    /api/platform/:pid/data                    · POST /data/migration {name} · /data/from-brief
//   PUT    /api/platform/:pid/api-spec                · POST /api-spec/from-model · /api-spec/write · /api-spec/run
//   PUT    /api/platform/:pid/secrets/:name           {value?, note?} · DELETE · POST /secrets/env-example
//   PUT    /api/platform/:pid/store                   · POST /store/draft · /store/privacy · /store/screenshots {from, pictures[], sizes[]}
//   T212 B (C20) POST /api/platform/import {…, check: true}: also a card to install, test and report health
//   GET    /api/platform/:pid/health                  the last health report · POST: check again (a card first)
//   T212 B (C14) GET /api/platform/:pid/apidocs       the API docs, the tour and "after each merge"
//   POST   /api/platform/:pid/apidocs                 make them now · PUT {auto} · POST /apidocs/write (docs/API.md)
import { createReadStream, statSync } from 'node:fs';
import { basename } from 'node:path';
import type { AppContext } from '../chat.ts';
import { HttpError, readJson, SECURITY_HEADERS, send } from '../http.ts';
import { getBrief } from '../project-brief.ts';
import { artifactPath, build, builds, buildSummary, declineBuild, recipe, recipes, recipeTemplates, removeRecipe, saveRecipe, signingSteps, startBuild, stopBuild, TARGETS, waitingBuild } from '../platform/builds.ts';
import { needWorkspace, PlatformError, platformProject, projectConversation, workspaceOf } from '../platform/common.ts';
import { apiFromModel, COLUMN_TYPES, getApi, getModel, mermaidEr, runMockApi, saveApi, saveModel, tablesFromBrief, writeMigration, writeMockApi } from '../platform/data-api.ts';
import { designFilesWritten, designFromPicture, designFromReferences, designOrDefault, previewHtml, saveDesign, writeDesignFiles } from '../platform/design.ts';
import { importProject, tourOf } from '../platform/import.ts';
import { apiMarkdown, docsView, refreshDocs, setDocsAuto, writeApiMarkdown } from '../platform/apidocs.ts';
import { healthOf, healthSummary, startHealth } from '../platform/health.ts';
import { listSecrets, removeSecret, SecretError, setSecret, writeEnvExample } from '../platform/secrets.ts';
import { projectStacks } from '../platform/stack.ts';
import { checklist, draftListing, getListing, LIMITS, privacyToBrief, saveListing, SHOT_SIZES, shotDeps, storeScreenshots, type ShotSize } from '../platform/store-helper.ts';
import { checkMac, installDevtools, platformServers, setPlatformServers, toolchainStatus } from '../platform/toolchain.ts';
import { tauriMobile } from '../langs/mobile.ts';
import { devtoolsBusy, devtoolsInfo } from '../devtools.ts';
import type { Project } from '../planner.ts';
import { getConfig } from '../platform/db.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

/** Pictures come as data URLs (a screenshot the owner picked); 20 MB of JSON at most. */
const PICTURE_BODY = 20 * 1024 * 1024;

function pictureOf(v: unknown): Buffer {
  const m = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(v ?? ''));
  if (!m) throw new PlatformError('Pick a PNG or JPEG picture.');
  return Buffer.from(m[2], 'base64');
}

const buildView = (b: NonNullable<ReturnType<typeof build>>, full = false) => ({ ...b, output: full ? b.output : b.output.slice(-1500) });

export function platformView(app: AppContext, p: Project) {
  const dir = workspaceOf(app, p);
  const brief = getBrief(app, p.id);
  const facts = projectStacks(dir, { kind: brief.kind ?? '', stack: { choice: brief.stack.choice ?? '' } });
  const model = getModel(app, p);
  return {
    project: { id: p.id, name: p.name, workspace: p.workspace ?? null, hasCode: Boolean(dir && p.workspace) },
    toolchain: toolchainStatus(app, p.id),
    recipes: recipes(app, p.id).map((r) => ({ ...r, signing: signingSteps(r) })),
    templates: recipeTemplates(facts, { tauriMobile: tauriMobile(app).ok }),
    builds: builds(app, p.id, 20).map((b) => buildView(b)),
    design: { ...designOrDefault(app, p.id), written: designFilesWritten(dir) },
    data: { ...model, mermaid: mermaidEr(model.tables), columnTypes: COLUMN_TYPES },
    api: getApi(app, p),
    secrets: listSecrets(app, p.id),
    store: { listing: getListing(app, p.id), limits: LIMITS, checklist: checklist(app, p), privacy: getConfig<{ findings: unknown[]; at: string }>(app, p.id, 'privacy') ?? null, sizes: SHOT_SIZES },
    tour: tourOf(app, p.id) ?? null,
    health: healthOf(app, p.id), // T212 B (C20)
    targets: TARGETS,
    servers: platformServers(app),
    sshServers: sshServers(app),
  };
}

const sshServers = (app: AppContext) => (app.ssh?.list() ?? []).filter((s) => !s.draft).map((s) => ({ id: s.id, name: s.name, ready: Boolean(s.fingerprint) }));

export function createPlatformRoutes(ctx: RouteCtx): RouteHandler {
  const { app } = ctx;
  const wrap = async <T>(f: () => T | Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (err) {
      if (err instanceof PlatformError) throw new HttpError(err.status, err.message);
      if (err instanceof SecretError) throw new HttpError(400, err.message);
      throw err;
    }
  };

  /** A build on another computer: a card in the project's Shipping chat; the build waits for the answer. */
  function askBuild(p: Project, recipeId: number) {
    const r = recipe(app, p.id, recipeId);
    const conv = projectConversation(app, p);
    const waiting = waitingBuild(app, p.id, r.id);
    const before = new Set(app.approvals.pendingFor(conv));
    const summary = buildSummary(app, r);
    try {
      ctx.requestApproval(conv, r.kind === 'installer' ? 'platform_installer' : 'platform_build', summary, { project: p.name, recipe: r.name, server: r.server, folder: r.remoteDir, commands: r.commands }, async () => {
        const { done } = startBuild(app, p.id, r.id, { buildId: waiting.id });
        const fin = await done;
        return `${fin.title}: ${fin.status}`;
      }, (res) => {
        if (res.status === 'stopped') declineBuild(app, waiting.id, `Not done: ${summary}`.slice(0, 300));
      });
    } catch (err) {
      declineBuild(app, waiting.id, `Not asked: ${(err as Error).message}`.slice(0, 300));
      throw new HttpError(409, (err as Error).message);
    }
    const approvalId = app.approvals.pendingFor(conv).find((id) => !before.has(id)) ?? null;
    return { build: buildView(build(app, waiting.id)!), approvalId, conversationId: conv };
  }

  /** T212 B (C20): install, test and report health, after the owner's OK on a card in the project's chat. */
  function askHealth(p: Project) {
    const conv = projectConversation(app, p);
    const before = new Set(app.approvals.pendingFor(conv));
    const summary = healthSummary(app, p);
    try {
      ctx.requestApproval(conv, 'platform_health', summary, { project: p.name }, async () => {
        const r = await startHealth(app, p.id, { install: true });
        return `Health of ${p.name}: ${r.score}`;
      });
    } catch (err) {
      throw new HttpError(409, (err as Error).message);
    }
    return { approvalId: app.approvals.pendingFor(conv).find((id) => !before.has(id)) ?? null, conversationId: conv, summary };
  }

  return async (req, res, method, parts) => {
    const [a, b, c, d, e, f] = parts;
    if (a !== 'platform') return NEXT;
    if (ctx.opts.demo || ctx.opts.member || app.member || app.demo || app.offRecord) {
      if (method !== 'GET') await readJson(req).catch(() => undefined);
      throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
    }
    const big = b && (c === 'design' && d === 'from-image' || c === 'store' && d === 'screenshots');
    const body = async () => (method === 'GET' || method === 'DELETE' ? {} : ((await readJson(req, big ? PICTURE_BODY : undefined)) as Record<string, unknown>));

    // ------------------------------------------------------------ not about one project
    if (b === 'settings' && !c) {
      if (method === 'GET') return send(res, 200, { servers: platformServers(app), sshServers: sshServers(app) });
      if (method === 'PUT') {
        const v = await body();
        return send(res, 200, { servers: await wrap(() => setPlatformServers(app, v)), sshServers: sshServers(app) });
      }
    }
    if (b === 'mac-check' && !c && method === 'POST') {
      const v = await body();
      return send(res, 200, { mac: await wrap(() => checkMac(app, v.server)) });
    }
    if (b === 'import' && !c && method === 'POST') {
      const v = await body();
      const r = await wrap(() => importProject(app, { source: v.source, mode: v.mode, name: v.name }));
      app.events?.publish({ type: 'planner', what: 'tasks' });
      // T212 B (C20): one step: the import, then one card for install, tests and the health report.
      const health = v.check === true ? await wrap(() => askHealth(platformProject(app, r.projectId))) : null;
      return send(res, 200, { ...r, health });
    }

    // ------------------------------------------------------------ one project
    if (!b || !/^\d+$/.test(b)) throw new HttpError(404, 'Not found');
    const p = await wrap(() => platformProject(app, Number(b)));
    if (!c && method === 'GET') return send(res, 200, await wrap(() => platformView(app, p)));
    if (c === 'toolchain' && !d && method === 'GET') return send(res, 200, { toolchain: await wrap(() => toolchainStatus(app, p.id)) });
    // T212 B (C20): the health report.
    if (c === 'health' && !d) {
      if (method === 'GET') return send(res, 200, { health: healthOf(app, p.id) });
      if (method === 'POST') {
        await body();
        return send(res, 200, await wrap(() => askHealth(p)));
      }
    }
    // T212 B (C14): API docs, tour and diagram (made from the code; fresh after each merge).
    if (c === 'apidocs') {
      if (!d && method === 'GET') return send(res, 200, await wrap(() => docsView(app, p.id)));
      if (!d && method === 'POST') {
        await body();
        await wrap(() => refreshDocs(app, p));
        return send(res, 200, await wrap(() => docsView(app, p.id)));
      }
      if (!d && method === 'PUT') {
        const v = await body();
        await wrap(() => setDocsAuto(app, p.id, v.auto === true));
        return send(res, 200, await wrap(() => docsView(app, p.id)));
      }
      if (d === 'write' && method === 'POST') {
        await body();
        return send(res, 200, { file: await wrap(() => writeApiMarkdown(app, p.id)) });
      }
      if (d === 'markdown' && method === 'GET') {
        const v = await wrap(() => docsView(app, p.id));
        if (!v.docs) throw new HttpError(404, 'Make the API docs first.');
        res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename="API.md"` });
        res.end(apiMarkdown(v.docs, p.name));
        return;
      }
    }
    // T209: "Install developer tools": the usual card in the project's chat; the install starts after Allow.
    if (c === 'devtools' && !d && method === 'POST') {
      await body();
      const info = devtoolsInfo(app, app.now());
      if (info.how === 'manual') return send(res, 200, { approvalId: null, devtools: info });
      const busy = devtoolsBusy(app, app.now());
      if (busy) throw new HttpError(409, busy);
      const conv = projectConversation(app, p);
      const before = new Set(app.approvals.pendingFor(conv));
      const summary = info.how === 'helper' ? 'Install the developer tools on this server (.NET SDK, Rust, Tauri build packages; about 2 GB, in the background)' : 'Install the developer tools on this computer (.NET SDK and Rust, with the program installer)';
      try {
        ctx.requestApproval(conv, 'platform_devtools', summary, { project: p.name, tools: ['.NET SDK', 'Rust', ...(info.how === 'helper' ? ['Tauri build packages'] : [])] }, () => installDevtools(app));
      } catch (err) {
        throw new HttpError(409, (err as Error).message);
      }
      const approvalId = app.approvals.pendingFor(conv).find((id) => !before.has(id)) ?? null;
      return send(res, 200, { approvalId, conversationId: conv, devtools: info });
    }

    if (c === 'recipes') {
      if (!d && method === 'POST') {
        const v = await body();
        const brief = getBrief(app, p.id);
        const t = typeof v.template === 'string' && v.template ? recipeTemplates(projectStacks(workspaceOf(app, p), { kind: brief.kind ?? '', stack: { choice: brief.stack.choice ?? '' } }), { tauriMobile: tauriMobile(app).ok }).find((x) => x.key === v.template) : undefined;
        if (v.template && !t) throw new HttpError(404, 'That template does not fit this project.');
        const fields = v.recipe && typeof v.recipe === 'object' ? (v.recipe as Record<string, unknown>) : {};
        const r = await wrap(() => saveRecipe(app, p.id, { ...(t ?? {}), ...fields }));
        return send(res, 200, { recipe: { ...r, signing: signingSteps(r) } });
      }
      if (d && /^\d+$/.test(d)) {
        const cur = await wrap(() => recipe(app, p.id, Number(d)));
        if (!e && method === 'PUT') {
          const v = await body();
          const r = await wrap(() => saveRecipe(app, p.id, { ...cur, ...v }, cur.id));
          return send(res, 200, { recipe: { ...r, signing: signingSteps(r) } });
        }
        if (!e && method === 'DELETE') return send(res, 200, { ok: await wrap(() => removeRecipe(app, p.id, cur.id)) });
        if (e === 'run' && method === 'POST') {
          await body();
          await wrap(() => needWorkspace(app, p));
          if (cur.place === 'ssh') return send(res, 200, await wrap(() => askBuild(p, cur.id)));
          const { build: started } = await wrap(() => startBuild(app, p.id, cur.id));
          return send(res, 200, { build: buildView(started), approvalId: null });
        }
      }
    }

    if (c === 'builds' && d && /^\d+$/.test(d)) {
      const bl = build(app, Number(d));
      if (!bl || bl.projectId !== p.id) throw new HttpError(404, 'That build is gone.');
      if (!e && method === 'GET') return send(res, 200, { build: buildView(bl, true) });
      if (e === 'stop' && method === 'POST') {
        await body();
        return send(res, 200, { stopped: stopBuild(app, bl.id), build: buildView(build(app, bl.id)!) });
      }
      if (e === 'files' && f && method === 'GET') {
        const file = artifactPath(app, bl, decodeURIComponent(f));
        if (!file) throw new HttpError(404, 'That file is gone.');
        const size = statSync(file).size;
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${basename(file).replace(/["\\\r\n]/g, '_')}"`, 'content-length': size, 'cache-control': 'no-store', ...SECURITY_HEADERS });
        createReadStream(file).pipe(res);
        return;
      }
    }

    if (c === 'design') {
      if (!d && method === 'PUT') {
        const v = await body();
        const dz = await wrap(() => saveDesign(app, p.id, v, 'manual'));
        return send(res, 200, { design: { ...dz, saved: true, written: designFilesWritten(workspaceOf(app, p)) } });
      }
      if (d === 'preview' && method === 'GET') {
        const html = previewHtml(designOrDefault(app, p.id), p.name);
        // Its own page with its own inline styles: nothing runs, nothing loads, framed by this app only.
        res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-ancestors 'self'; sandbox", 'x-frame-options': 'SAMEORIGIN' });
        res.end(html);
        return;
      }
      if (d === 'write' && method === 'POST') {
        await body();
        return send(res, 200, { files: await wrap(() => writeDesignFiles(app, p)) });
      }
      if (d === 'from-image' && method === 'POST') {
        const v = await body();
        const dz = await wrap(() => designFromPicture(app, p.id, pictureOf(v.picture)));
        return send(res, 200, { design: { ...dz, saved: true, written: designFilesWritten(workspaceOf(app, p)) } });
      }
      if (d === 'from-references' && method === 'POST') {
        await body();
        const r = await wrap(() => designFromReferences(app, p));
        return send(res, 200, { design: { ...r.design, saved: true, written: designFilesWritten(workspaceOf(app, p)) }, used: r.used });
      }
    }

    if (c === 'data') {
      const out = () => {
        const m = getModel(app, p);
        return { ...m, mermaid: mermaidEr(m.tables), columnTypes: COLUMN_TYPES };
      };
      if (!d && method === 'PUT') {
        const v = await body();
        await wrap(() => saveModel(app, p, v));
        return send(res, 200, { data: out() });
      }
      if (d === 'from-brief' && method === 'POST') {
        await body();
        const tables = tablesFromBrief(getBrief(app, p.id));
        if (!tables.length) throw new HttpError(409, 'The brief has no glossary terms to start from.');
        await wrap(() => saveModel(app, p, { tables }));
        return send(res, 200, { data: out() });
      }
      if (d === 'migration' && method === 'POST') {
        const v = await body();
        const r = await wrap(() => writeMigration(app, p, typeof v.name === 'string' && v.name ? v.name : 'design'));
        return send(res, 200, { ...r, data: out() });
      }
    }

    if (c === 'api-spec') {
      if (!d && method === 'PUT') {
        const v = await body();
        return send(res, 200, { api: await wrap(() => saveApi(app, p, v)) });
      }
      if (d === 'from-model' && method === 'POST') {
        await body();
        return send(res, 200, { api: await wrap(() => saveApi(app, p, { endpoints: apiFromModel(getModel(app, p).tables) })) });
      }
      if (d === 'write' && method === 'POST') {
        await body();
        return send(res, 200, { files: await wrap(() => writeMockApi(app, p)) });
      }
      if (d === 'run' && method === 'POST') {
        await body();
        return send(res, 200, await wrap(() => runMockApi(app, p)));
      }
    }

    if (c === 'secrets') {
      if (d === 'env-example' && !e && method === 'POST') {
        await body();
        const dir = await wrap(() => needWorkspace(app, p));
        const r = await wrap(() => writeEnvExample(app, p.id, dir));
        return send(res, 200, { names: r.names, file: '.env.example' });
      }
      if (d && d !== 'env-example' && !e) {
        const name = decodeURIComponent(d);
        if (method === 'PUT') {
          const v = await body();
          await wrap(() => setSecret(app, p.id, name, v.value === '' ? undefined : v.value, v.note));
          return send(res, 200, { secrets: listSecrets(app, p.id) });
        }
        if (method === 'DELETE') {
          if (!removeSecret(app, p.id, name)) throw new HttpError(404, 'That secret is gone.');
          return send(res, 200, { secrets: listSecrets(app, p.id) });
        }
      }
    }

    if (c === 'store') {
      const out = () => ({ listing: getListing(app, p.id), checklist: checklist(app, p), privacy: getConfig(app, p.id, 'privacy') ?? null });
      if (!d && method === 'PUT') {
        const v = await body();
        await wrap(() => saveListing(app, p.id, v));
        return send(res, 200, out());
      }
      if (d === 'draft' && method === 'POST') {
        await body();
        await wrap(() => saveListing(app, p.id, { ...draftListing(app, p) }));
        return send(res, 200, out());
      }
      if (d === 'privacy' && method === 'POST') {
        await body();
        const r = await wrap(() => privacyToBrief(app, p));
        return send(res, 200, { ...out(), added: r.added });
      }
      if (d === 'screenshots' && method === 'POST') {
        const v = await body();
        const sizes = (Array.isArray(v.sizes) ? v.sizes.map(String) : []) as ShotSize[];
        const from = String(v.from ?? 'pictures');
        const pictures = from === 'preview' ? [await wrap(() => shotDeps.preview(app, p))] : from === 'emulator' ? [await wrap(() => shotDeps.emulator(app, p))] : await wrap(() => (Array.isArray(v.pictures) ? v.pictures : []).map(pictureOf));
        const r = await wrap(() => storeScreenshots(app, p, pictures, sizes));
        return send(res, 200, { files: r.files, ...out() });
      }
    }
    throw new HttpError(404, 'Not found');
  };
}
