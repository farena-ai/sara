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
//   POST   /api/shipping/project/:ws/targets/:id/deploy · /rollback   (card)
//   GET    /api/shipping/monitors?workspace=               the uptime checks
//   POST   /api/shipping/monitors                          {url, everyMin, workspace, log: {server, path, words}} (a log: card)
//   PUT    /api/shipping/monitors/:id · DELETE · POST /:id/check · POST /:id/log (ask again)
//   GET    /api/shipping/runs/:id                          one run with its whole output
//   POST   /api/shipping/runs/:id/fix                      Ask her to fix it / Start a fix
import type { AppContext } from '../chat.ts';
import { HttpError, readJson, send } from '../http.ts';
import { en, enf } from '../i18n.ts';
import { checkProjectCi, ciView, setCi } from '../shipping/ci.ts';
import { githubConnected, projectNames, projectOrThrow, ShipError, shippingConversation } from '../shipping/common.ts';
import { runTarget, saveTarget, targetOrThrow, targetsView, deploySummary, waitingRun } from '../shipping/deploy.ts';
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
      if (!d && method === 'GET') return send(res, 200, { ...projectView(app, ws), ci: await ciView(app, ws) });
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
        await body();
        const t = await wrap(() => targetOrThrow(app, ws, Number(e)));
        const rollback = p === 'rollback';
        if (rollback && !t.rollback) throw new HttpError(400, 'This target has no rollback command.');
        const waiting = waitingRun(app, t, rollback);
        return send(res, 200, ask(ws, rollback ? 'ship_rollback' : 'ship_deploy', deploySummary(app, t, rollback), { project: ws, target: t.name, server: t.server, commands: rollback ? [t.rollback] : t.commands }, waiting, () => runTarget(app, t.id, { rollback, runId: waiting.id })));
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
    }
    throw new HttpError(404, 'Not found');
  };
}
