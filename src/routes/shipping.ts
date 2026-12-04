// T207 B: shipping a coding project (src/shipping/*.ts). The owner's only: household members, the
// demo and other apps get 403. Everything that pushes, publishes, deploys, updates packages or reads
// a log on a server waits for the owner's OK on an approval card in the project's Shipping
// conversation; the answer says which card (`approvalId`) so the page can show Allow and Deny too.
//   GET    /api/shipping                                   projects, GitHub connected, SSH servers, choices
//   GET    /api/shipping/project/:ws                       everything of one project (CI, packages, recipe, targets, checks, history)
//   PUT    /api/shipping/project/:ws/ci                    {on, repo, branch}
//   POST   /api/shipping/project/:ws/ci/check              look now
//   PUT    /api/shipping/project/:ws/packages              {weekly}
//   POST   /api/shipping/project/:ws/packages/check        check now (no install)
//   POST   /api/shipping/project/:ws/packages/update       update on a branch and run the tests (card)
//   GET    /api/shipping/project/:ws/release?bump=         the draft (next version, notes, commits)
//   PUT    /api/shipping/project/:ws/release               the recipe
//   POST   /api/shipping/project/:ws/release               {version, notes, bump}: make it here (local)
//   POST   /api/shipping/project/:ws/release/:run/publish  push and publish (card)
//   POST   /api/shipping/project/:ws/targets               {name, server, commands, healthUrl, rollback}
//   PUT    /api/shipping/project/:ws/targets/:id · DELETE
//   POST   /api/shipping/project/:ws/targets/:id/deploy {branch?} · /rollback   (card; T212 C11: a branch deploys as a preview)
//   GET    /api/shipping/monitors?workspace=               the uptime checks
//   POST   /api/shipping/monitors                          {url, everyMin, workspace, log: {server, path, words}} (a log: card)
//   PUT    /api/shipping/monitors/:id · DELETE · POST /:id/check · POST /:id/log (ask again)
//   GET    /api/shipping/runs/:id                          one run with its whole output
//   POST   /api/shipping/runs/:id/fix                      Ask her to fix it / Start a fix
//   T212 B (C5)  POST /api/shipping/runs/:id/rerun          re-run the failed jobs of a red CI run (card)
//   POST   /api/shipping/project/:ws/prwatch               {pr}: watch a pull request until green · DELETE /prwatch/:id
//   T212 B (C13) GET  /api/shipping/project/:ws/scan        the last security check · POST: check now (jobs strip)
//   GET    /api/shipping/project/:ws/sbom                  the last SBOM (CycloneDX JSON, a download)
import type { AppContext } from '../chat.ts';
import { createReadStream, existsSync } from 'node:fs';
import { HttpError, readJson, SECURITY_HEADERS, send } from '../http.ts';
import { en, enf } from '../i18n.ts';
import { checkProjectCi, ciView, rerunFailedJobs, setCi } from '../shipping/ci.ts';
import { prWatches, stopPrWatch, watchPr } from '../shipping/prwatch.ts';
import { sbomFile, scanView, startSecurityScan } from '../shipping/scan.ts';
import { githubConnected, projectNames, projectOrThrow, ShipError, shippingConversation } from '../shipping/common.ts';
import { runTarget, saveTarget, targetOrThrow, targetsView, deploySummary, waitingRun, extrasOf } from '../shipping/deploy.ts';
import { checkBranch, COST_NOTES } from '../shipping/deploy-kinds.ts';
import { startFix } from '../shipping/fix.ts';
import { checkPackages, latestReport, updatePackages } from '../shipping/packages.ts';
import { makeRelease, publishRelease, recipeOf, releaseDraft, setRecipe } from '../shipping/release.ts';
import { shipStore, type ShipRun } from '../shipping/store.ts';
import { approveLog, checkMonitor, EVERY_CHOICES, logCommand, monitorView, saveMonitor } from '../shipping/uptime.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

const runView = (r: ShipRun, full = false) => ({ ...r, output: full ? r.output : r.output.slice(-1500) });

export function projectView(app: AppContext, ws: string) {
  const st = shipStore(app);
  return {
    workspace: ws,
    packages: { weekly: Boolean(st.config(ws).packages?.weekly), latest: latestReport(app, ws) },
    recipe: recipeOf(app, ws),
    releases: st.runs(ws, ['release', 'publish'], 10).map((r) => runView(r)),
    targets: targetsView(app, ws),
    monitors: st.monitors(ws).map((m) => monitorView(app, m)),
    runs: st.runs(ws, undefined, 30).map((r) => runView(r)),
    prWatches: prWatches(app, ws), // T212 B (C5)
  };
}

export function createShippingRoutes(ctx: RouteCtx): RouteHandler {
  const { app } = ctx;
  const wrap = async <T>(f: () => T | Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (err) {
      if (err instanceof ShipError) throw new HttpError(err.status, err.message);
      throw err;
    }
  };

  /** An approval card in the project's Shipping conversation; the run waits until it is answered. */
  function ask(ws: string, tool: string, summary: string, args: Record<string, unknown>, waiting: ShipRun, act: () => Promise<{ title: string }>) {
    const st = shipStore(app);
    const conv = shippingConversation(app, ws);
    const before = new Set(app.approvals.pendingFor(conv.id));
    try {
      ctx.requestApproval(conv.id, tool, summary, args, async () => (await act()).title, (r) => {
        if (r.status === 'stopped') st.updateRun(waiting.id, { status: 'declined', title: enf('Not done: {what}', { what: summary }).slice(0, 300), ended: true });
        else if (r.status === 'error' && st.run(waiting.id)?.status !== 'failed') st.updateRun(waiting.id, { status: 'failed', title: r.text, ended: true });
      });
    } catch (err) {
      st.updateRun(waiting.id, { status: 'declined', title: enf('Not asked: {reason}', { reason: (err as Error).message }).slice(0, 300), ended: true });
      throw new HttpError(409, (err as Error).message);
    }
    const approvalId = app.approvals.pendingFor(conv.id).find((id) => !before.has(id)) ?? null;
    return { run: runView(waiting), approvalId, conversationId: conv.id };
  }

  return async (req, res, method, parts) => {
    const [a, b, c, d, e] = parts;
    if (a !== 'shipping') return NEXT;
    if (ctx.opts.demo || ctx.opts.member || app.member) {
      if (method !== 'GET') await readJson(req).catch(() => undefined);
      throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
    }
    const st = shipStore(app);
    const body = async () => (method === 'GET' || method === 'DELETE' ? {} : ((await readJson(req)) as Record<string, unknown>));

    if (!b && method === 'GET') {
      return send(res, 200, { projects: projectNames(app), github: githubConnected(app), servers: (app.ssh?.list() ?? []).filter((s) => !s.draft).map((s) => ({ id: s.id, name: s.name, ready: Boolean(s.fingerprint) })), everyChoices: EVERY_CHOICES });
    }

    // ------------------------------------------------------------ one project
    if (b === 'project' && c) {
      const ws = await wrap(() => projectOrThrow(app, c));
      const [p, q] = [parts[5], parts[6]];
      if (!d && method === 'GET') return send(res, 200, { ...projectView(app, ws), ci: await ciView(app, ws), scan: await scanView(app, ws) });
      // T212 B (C5): watch a pull request until green.
      if (d === 'prwatch' && !e && method === 'POST') {
        const v = await body();
        const ci = await ciView(app, ws);
        return send(res, 200, { watch: await wrap(() => watchPr(app, ws, { pr: v.pr, repo: v.repo, number: v.number }, ci.repo ?? ci.detected ?? undefined)), prWatches: prWatches(app, ws) });
      }
      if (d === 'prwatch' && e && method === 'DELETE') return send(res, 200, { watch: await wrap(() => stopPrWatch(app, Number(e))), prWatches: prWatches(app, ws) });
      // T212 B (C13): the security check before a release, and its SBOM.
      if (d === 'scan' && !e) {
        if (method === 'GET') return send(res, 200, await scanView(app, ws));
        if (method === 'POST') {
          await body();
          const { run } = startSecurityScan(app, ws);
          return send(res, 200, { run: runView(run) });
        }
      }
      if (d === 'sbom' && !e && method === 'GET') {
        const v = await scanView(app, ws);
        const file = v.latest ? sbomFile(app, ws, v.latest.runId) : '';
        if (!file || !existsSync(file)) throw new HttpError(404, 'Run the security check first: it makes the SBOM.');
        res.writeHead(200, { 'content-type': 'application/vnd.cyclonedx+json', 'content-disposition': `attachment; filename="${ws.replace(/[^\w.-]/g, '_')}.cdx.json"`, 'cache-control': 'no-store', ...SECURITY_HEADERS });
        createReadStream(file).pipe(res);
        return;
      }
      if (d === 'ci' && !e && method === 'PUT') return send(res, 200, await wrap(async () => setCi(app, ws, await body())));
      if (d === 'ci' && e === 'check' && method === 'POST') {
        await body();
        const said = await wrap(() => checkProjectCi(app, ws));
        return send(res, 200, { said, ci: await ciView(app, ws) });
      }
      if (d === 'packages' && !e && method === 'PUT') {
        const v = await body();
        st.setConfig(ws, { packages: { weekly: v.weekly === true } });
        return send(res, 200, projectView(app, ws).packages);
      }
      if (d === 'packages' && e === 'check' && method === 'POST') {
        await body();
        const r = await wrap(() => checkPackages(app, ws));
        return send(res, 200, { runId: r.run.id, report: r.report });
      }
      if (d === 'packages' && e === 'update' && method === 'POST') {
        await body();
        const waiting = st.addRun({ workspace: ws, kind: 'update', status: 'waiting', title: en('Update packages on a branch and run the tests') });
        return send(res, 200, ask(ws, 'ship_update_packages', `Update the packages of ${ws} on a new branch and run its tests`, { project: ws }, waiting, () => updatePackages(app, ws, waiting.id)));
      }
      if (d === 'release' && !e) {
        if (method === 'GET') return send(res, 200, await wrap(() => releaseDraft(app, ws, new URL(req.url ?? '/', 'http://x').searchParams.get('bump') ?? undefined)));
        if (method === 'PUT') {
          const v = await body();
          return send(res, 200, { recipe: await wrap(() => setRecipe(app, ws, v)) });
        }
        if (method === 'POST') {
          const v = await body();
          return send(res, 200, { run: runView(await wrap(() => makeRelease(app, ws, v))) });
        }
      }
      if (d === 'release' && e && p === 'publish' && method === 'POST') {
        await body();
        const made = st.run(Number(e));
        if (!made || made.workspace !== ws || made.kind !== 'release' || made.status !== 'ok') throw new HttpError(404, 'That release wasn’t made here.');
        const tag = String(made.data.tag);
        const r = recipeOf(app, ws);
        const what = [r.push ? 'push the branch and the tag' : '', r.githubRelease ? 'make a GitHub release with the notes' : ''].filter(Boolean).join(' and ') || 'mark it published';
        const waiting = st.addRun({ workspace: ws, kind: 'publish', ref: tag, status: 'waiting', title: `Publish ${tag}` });
        return send(res, 200, ask(ws, 'ship_publish', `Publish ${tag} of ${ws}: ${what}`, { project: ws, tag }, waiting, () => publishRelease(app, ws, made.id, waiting.id)));
      }
      if (d === 'targets' && !e && method === 'POST') {
        const v = await body();
        return send(res, 200, { target: await wrap(() => saveTarget(app, ws, v)), targets: targetsView(app, ws) });
      }
      if (d === 'targets' && e && !p) {
        const t = await wrap(() => targetOrThrow(app, ws, Number(e)));
        if (method === 'PUT') {
          const v = await body();
          return send(res, 200, { target: await wrap(() => saveTarget(app, ws, v, t.id)), targets: targetsView(app, ws) });
        }
        if (method === 'DELETE') {
          st.removeTarget(t.id);
          return send(res, 200, { targets: targetsView(app, ws) });
        }
      }
      if (d === 'targets' && e && (p === 'deploy' || p === 'rollback') && !q && method === 'POST') {
        const v = await body();
        const t = await wrap(() => targetOrThrow(app, ws, Number(e)));
        const rollback = p === 'rollback';
        if (rollback && !t.rollback) throw new HttpError(400, 'This target has no rollback command.');
        // T212 C11: a branch other than the production one deploys as a preview; the card has the cost note.
        const x = extrasOf(app, t);
        const branch = rollback ? undefined : await wrap(() => checkBranch(v.branch, x.branch ?? 'main'));
        const waiting = waitingRun(app, t, rollback, branch && branch !== (x.branch ?? 'main') ? branch : undefined);
        return send(res, 200, ask(ws, rollback ? 'ship_rollback' : 'ship_deploy', deploySummary(app, t, rollback, branch), { project: ws, target: t.name, kind: x.kind, ...(t.server ? { server: t.server } : {}), ...(branch ? { branch } : {}), commands: rollback ? [t.rollback] : t.commands, cost: COST_NOTES[x.kind] }, waiting, () => runTarget(app, t.id, { rollback, runId: waiting.id, ...(branch ? { branch } : {}) })));
      }
      throw new HttpError(404, 'Not found');
    }

    // ------------------------------------------------------------ uptime checks
    if (b === 'monitors') {
      if (!c && method === 'GET') {
        const ws = new URL(req.url ?? '/', 'http://x').searchParams.get('workspace');
        return send(res, 200, { monitors: st.monitors(ws === null ? undefined : ws || null).map((m) => monitorView(app, m)), everyChoices: EVERY_CHOICES });
      }
      const askLog = (id: number) => {
        const m = st.monitor(id)!;
        if (!m.log) return null;
        const where = m.workspace ?? 'main';
        const server = app.ssh?.find(m.log.server)?.name ?? m.log.server;
        const waiting = st.addRun({ workspace: where, kind: 'log', ref: String(m.id), status: 'waiting', title: `Read ${m.log.path} on ${server}` });
        return ask(where, 'ship_read_log', `Read the end of ${m.log.path} on ${server} every ${m.everyMin} minutes (only "${logCommand(m.log)}")`, { url: m.url, server, path: m.log.path }, waiting, async () => {
          approveLog(app, m.id);
          return st.updateRun(waiting.id, { status: 'ok', title: `Reading ${m.log!.path} on ${server} for new error lines`, ended: true })!;
        });
      };
      if (!c && method === 'POST') {
        const v = await body();
        const ws = v.workspace ? await wrap(() => projectOrThrow(app, v.workspace)) : null;
        const r = await wrap(() => saveMonitor(app, ws, v));
        return send(res, 200, { monitor: monitorView(app, r.monitor), ...(r.askLog ? { approval: askLog(r.monitor.id) } : {}) });
      }
      const m = c ? st.monitor(Number(c)) : undefined;
      if (!m) throw new HttpError(404, 'That check is gone.');
      if (!d && method === 'PUT') {
        const v = await body();
        const r = await wrap(() => saveMonitor(app, m.workspace, v, m.id));
        return send(res, 200, { monitor: monitorView(app, r.monitor), ...(r.askLog ? { approval: askLog(r.monitor.id) } : {}) });
      }
      if (!d && method === 'DELETE') {
        st.removeMonitor(m.id);
        return send(res, 200, { ok: true });
      }
      if (d === 'check' && method === 'POST') {
        await body();
        return send(res, 200, { monitor: monitorView(app, await checkMonitor(app, m)) });
      }
      if (d === 'log' && method === 'POST') {
        await body();
        if (!m.log) throw new HttpError(400, 'That check has no log to read.');
        return send(res, 200, { approval: askLog(m.id) });
      }
      throw new HttpError(404, 'Not found');
    }

    // ------------------------------------------------------------ runs
    if (b === 'runs' && c) {
      const r = st.run(Number(c));
      if (!r) throw new HttpError(404, 'That run is gone.');
      if (!d && method === 'GET') return send(res, 200, { run: runView(r, true) });
      if (d === 'fix' && method === 'POST') {
        await body();
        return send(res, 200, await wrap(() => startFix(app, r.id, (id, content) => ctx.runBackground(id, content))));
      }
      // T212 B (C5): re-run the failed jobs through GitHub's API, after his OK (the card).
      if (d === 'rerun' && method === 'POST') {
        await body();
        if (r.kind !== 'ci' || !r.ref) throw new HttpError(404, 'That CI run is gone.');
        const waiting = st.addRun({ workspace: r.workspace, kind: 'rerun', ref: r.ref, status: 'waiting', title: `Re-run the failed jobs of run ${String(r.data.number ?? r.ref)}`, data: { ciRunId: r.id, repo: r.data.repo } });
        return send(res, 200, ask(r.workspace, 'ship_ci_rerun', `Re-run the failed jobs of ${String(r.data.repo)} run ${String(r.data.number ?? r.ref)} on GitHub (your GitHub token; it uses CI minutes)`, { repo: r.data.repo, run: r.ref }, waiting, () => rerunFailedJobs(app, r.id, waiting.id)));
      }
    }
    throw new HttpError(404, 'Not found');
  };
}
