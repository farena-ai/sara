// T208 group C (owner, 2026-12-03): the build loop's routes (docs/BUILD_LOOP.md). Owner only: household
// members and the demo are refused (403 ownerOnly), like the project home and the brief.
//   GET    /api/build/:pid                          the panel: how cards are built, builds, the project's cards
//   PUT    /api/build/:pid/prefs        {mode?, testFirst?}  solo | roles | crew (T212 C16); test first (T212 C1)
//   POST   /api/build/:pid/cards/:task  {mode?}     "Build this card" → 201 { run }
//   POST   /api/build/:pid/runs/:id/approve         merge (the owner's OK) → { run }
//   POST   /api/build/:pid/runs/:id/again {notes}   send back with notes / try again → { run }
//   POST   /api/build/:pid/runs/:id/stop            → { run }
//   POST   /api/build/:pid/runs/:id/discard         delete the worktree and its branch → { run }
//   GET    /api/build/:pid/preview                  { options }
//   POST   /api/build/:pid/preview/android          { uploadId, device }
//   POST   /api/build/:pid/preview/ask  {what}      web | desktop | mac → { conversationId }
//   POST   /api/build/preview-project {url}       the project a preview belongs to → { projectId, name }
//   POST   /api/build/:pid/marks        {url, phone?}   screenshot + element map → 201 { mark }
//   POST   /api/build/:pid/marks/:id    {box|arrow, note, image?} → { conversationId, targets }
//   GET    /api/build/:pid/coverage                 { rows, covered, passing, total, framework }
//   POST   /api/build/:pid/coverage/check           link marks and run the tests → coverage
//   POST   /api/build/:pid/tests        {ids?}      testsFromDoneMeans → 202 { conversationId, items }
//   GET    /api/build/:pid/crashes                  { crashes, sources }
//   POST   /api/build/:pid/crashes      {source, text?, runId?}  → 201 { crash }
//   GET    /api/build/:pid/quality                  { pass, findings } | { pass: null }
//   POST   /api/build/:pid/quality      {url}       run the passes → { pass, findings }
//   POST   /api/build/:pid/findings/:id/fix         → { conversationId }
//   POST   /api/build/:pid/findings/:id/dismiss     → { finding }
//   GET    /api/build/:pid/changes                  { commits, edits, checkpoints }
//   POST   /api/build/:pid/changes/explain {ref}    → explained
//   POST   /api/build/:pid/changes/undo    {ref}    → { kind, … }
import { boardFor } from '../board.ts';
import { HttpError, readJson, send } from '../http.ts';
import { approveBuild, againBuild, buildRuns, discardBuild, startBuild, stopBuild } from '../build/card-loop.ts';
import { buildProject } from '../build/common.ts';
import { crashes, crashSources, startCrashFix } from '../build/crash-fix.ts';
import { checkCoverage, coverage, testsFromDoneMeans } from '../build/done-tests.ts';
import { changeList, explainChange, undoChange } from '../build/explain.ts';
import { previewProject, shootMark, sendMark } from '../build/point-say.ts';
import { androidShot, askPreview, previewOptions } from '../build/preview-kinds.ts';
import { dismissFinding, fixFinding, latestPass, runQualityPass } from '../build/quality-pass.ts';
import { BuildError, buildMode, setBuildMode, type BuildMode } from '../build/store.ts';
import { setTestFirst, testFirst } from '../devloop/store.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createBuildRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  return async (req, res, method, parts) => {
    const [a, b, c, d, e] = parts;
    if (a !== 'build') return NEXT;
    if (opts.demo || opts.member || app.member) throw new HttpError(403, 'Building projects is only for the owner of this server.', { ownerOnly: true });
    const guard = async <T>(fn: () => T | Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (err) {
        if (err instanceof BuildError) throw new HttpError(err.status, err.message);
        throw err;
      }
    };
    if (b === 'preview-project' && !c && method === 'POST') {
      const x = await readJson(req);
      return send(res, 200, await guard(() => previewProject(app, String(x.url ?? ''))));
    }
    if (!b || !/^\d+$/.test(b)) throw new HttpError(400, 'Invalid project id.');
    const pid = Number(b);
    const p = await guard(() => buildProject(app, pid));
    const body = async () => (method === 'GET' ? {} : await readJson(req));
    const id = (v: string | undefined) => {
      if (!v || !/^\d+$/.test(v)) throw new HttpError(400, 'Invalid id.');
      return Number(v);
    };
    if (!c && method === 'GET') {
      const board = app.board ?? (app.planner ? boardFor(app.planner) : undefined);
      const cards = (app.planner?.tasks({ projectId: p.id }) ?? [])
        .filter((t) => t.projectId === p.id && t.status !== 'done')
        .slice(0, 40)
        .map((t) => ({ id: t.id, title: t.title, column: board?.column(board.card(t.id)?.columnId ?? -1)?.name ?? '' }));
      return send(res, 200, { project: { id: p.id, name: p.name, workspace: p.workspace ?? null }, mode: buildMode(app, p.id), testFirst: testFirst(app, p.id), runs: buildRuns(app, p.id, 12), cards, code: Boolean(p.workspace), worktrees: Boolean(app.worktrees) });
    }
    if (c === 'prefs' && !d && method === 'PUT') {
      const x = await body();
      const out: { mode: BuildMode; testFirst: boolean } = { mode: buildMode(app, p.id), testFirst: testFirst(app, p.id) };
      if (x.testFirst !== undefined) out.testFirst = setTestFirst(app, p.id, x.testFirst === true);
      if (x.mode !== undefined || x.testFirst === undefined) out.mode = await guard(() => setBuildMode(app, p.id, x.mode));
      return send(res, 200, out);
    }
    if (c === 'cards' && d && !e && method === 'POST') {
      const x = await body();
      const mode = x.mode === 'roles' || x.mode === 'solo' || x.mode === 'crew' ? (x.mode as BuildMode) : undefined;
      return send(res, 201, { run: await guard(() => startBuild(app, p.id, id(d), mode ? { mode } : {})) });
    }
    if (c === 'runs' && d && e && method === 'POST' && !parts[5]) {
      const run = id(d);
      if (!buildRuns(app, p.id, 500).some((r) => r.id === run)) throw new HttpError(404, 'No such build.');
      if (e === 'approve') return send(res, 200, { run: await guard(() => approveBuild(app, run)) });
      if (e === 'again') {
        const x = await body();
        return send(res, 200, { run: await guard(() => againBuild(app, run, String(x.notes ?? ''))) });
      }
      if (e === 'stop') return send(res, 200, { run: await guard(() => stopBuild(app, run)) });
      if (e === 'discard') return send(res, 200, { run: await guard(() => discardBuild(app, run)) });
    }
    if (c === 'preview') {
      if (!d && method === 'GET') return send(res, 200, { options: await guard(() => previewOptions(app, p.id)) });
      if (d === 'android' && !e && method === 'POST') return send(res, 200, await guard(() => androidShot(app, p.id)));
      if (d === 'ask' && !e && method === 'POST') {
        const x = await body();
        const what = x.what === 'desktop' || x.what === 'mac' ? x.what : 'web';
        return send(res, 200, await guard(() => askPreview(app, p.id, what)));
      }
    }
    if (c === 'marks' && method === 'POST') {
      // The marked picture comes along (a JPEG drawn in the app), so this body may be bigger.
      const x = d ? await readJson(req, 12 * 1024 * 1024) : await body();
      if (!d) return send(res, 201, { mark: await guard(() => shootMark(app, p.id, String(x.url ?? ''), { phone: x.phone === true })) });
      if (!e) return send(res, 200, await guard(() => sendMark(app, p.id, id(d), x)));
    }
    if (c === 'coverage') {
      if (!d && method === 'GET') return send(res, 200, await guard(() => coverage(app, p.id)));
      if (d === 'check' && !e && method === 'POST') return send(res, 200, await guard(() => checkCoverage(app, p.id)));
    }
    if (c === 'tests' && !d && method === 'POST') {
      const x = await body();
      const ids = Array.isArray(x.ids) ? x.ids.map(String).filter((s: string) => /^dm\d+$/.test(s)).slice(0, 50) : [];
      const r = await guard(() => testsFromDoneMeans(app, p.id, ids));
      r.done.catch(() => undefined);
      return send(res, 202, { conversationId: r.conversationId, items: r.items });
    }
    if (c === 'crashes' && !d) {
      if (method === 'GET') return send(res, 200, { crashes: crashes(app, p.id), sources: await guard(() => crashSources(app, p.id)) });
      if (method === 'POST') {
        const x = await body();
        return send(res, 201, { crash: await guard(() => startCrashFix(app, p.id, x)) });
      }
    }
    if (c === 'quality' && !d) {
      if (method === 'GET') return send(res, 200, latestPass(app, p.id) ?? { pass: null, findings: [] });
      if (method === 'POST') {
        const x = await body();
        return send(res, 200, await guard(() => runQualityPass(app, p.id, String(x.url ?? ''))));
      }
    }
    if (c === 'findings' && d && e && method === 'POST' && !parts[5]) {
      if (e === 'fix') return send(res, 200, await guard(() => fixFinding(app, p.id, id(d))));
      if (e === 'dismiss') return send(res, 200, { finding: await guard(() => dismissFinding(app, p.id, id(d))) });
    }
    if (c === 'changes') {
      if (!d && method === 'GET') return send(res, 200, await guard(() => changeList(app, p.id)));
      if ((d === 'explain' || d === 'undo') && !e && method === 'POST') {
        const x = await body();
        const ref = String(x.ref ?? '');
        return send(res, 200, d === 'explain' ? await guard(() => explainChange(app, p.id, ref)) : await guard(() => undoChange(app, p.id, ref)));
      }
    }
    throw new HttpError(404, 'Not found');
  };
}
