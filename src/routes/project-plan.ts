// T208 wave 1, group B: direction and planning (src/project-plan.ts, done-means.ts, project-options.ts,
// project-references.ts, stack-advisor.ts, doc-starters.ts). Owner only: household members and the demo
// are refused (403 ownerOnly), like the brief's routes. docs/PROJECT_PLAN.md lists every route.
//   GET    /api/project-plan/stacks                         the advisor's table and choices
//   GET    /api/project-plan/doc-starters                   the document starters
//   GET    /api/project-plan/:id                            { plan, progress }
//   POST   /api/project-plan/:id/draft {words?}             draft from the brief (or a re-plan) → { draft, text }
//   DELETE /api/project-plan/:id/draft                      Not now
//   POST   /api/project-plan/:id/apply {briefVersion?}      OK: make the cards → { plan }
//   PATCH  /api/project-plan/:id/cards/:task {size, milestoneId, blockedBy}
//   PATCH  /api/project-plan/:id/milestones/:m {title, target}
//   GET    /api/project-plan/:id/progress
//   POST   /api/project-plan/:id/scope/propose              her cut → { first, later, source }
//   PUT    /api/project-plan/:id/scope {first, later}       save the cut; later items become Later cards
//   GET    /api/project-plan/:id/risks/suggest              { items }
//   POST   /api/project-plan/:id/risks/:r/spike             a "try it first" card
//   GET    /api/project-plan/:id/done-means                 the checklist
//   POST   /api/project-plan/:id/done-means/suggest         { items, source }
//   POST   /api/project-plan/:id/done-means/:dm/test        turn it into a test (or a card to write one)
//   POST   /api/project-plan/:id/done-means/:dm/check {status, evidence}
//   GET    /api/project-plan/:id/options                    { sets }
//   POST   /api/project-plan/:id/options {kind, ask, count} a new set of takes
//   POST   /api/project-plan/:id/options/:s/again|mix|pick
//   GET    /api/project-plan/:id/options/:s/:take.svg       a take's picture
//   POST   /api/project-plan/:id/references {kind,url,path,note,name,data}
//   POST   /api/project-plan/:id/references/:r/look         she notes what is liked
//   GET    /api/project-plan/:id/references/file/:name      a dropped picture
//   GET    /api/project-plan/:id/stack                      the needs the brief suggests and the current stack
//   POST   /api/project-plan/:id/stack {needs}              ranked picks (+ her words)
//   PUT    /api/project-plan/:id/stack {id, needs, words?}  saved into brief.stack
//   POST   /api/project-plan/:id/doc-starter {name, title}  a document from a starter
import { HttpError, readJson, send } from '../http.ts';
import { BriefError, getBrief } from '../project-brief.ts';
import { listDocStarters, makeDocStarter } from '../doc-starters.ts';
import { checkDoneMeans, doneChecklist, doneMeansToTest, hasDoneTestWriter, suggestDoneMeans } from '../done-means.ts';
import { applyPlan, discardDraft, draftText, PlanError, planFromBrief, planProgress, projectPlan, proposeScope, setScope, spikeCard, suggestRisks, updateMilestone, updatePlanCard } from '../project-plan.ts';
import { makeOptions, mixOptions, optionSets, pickOption, takePicture } from '../project-options.ts';
import { addReference, lookAtReference, pictureFile } from '../project-references.ts';
import { BUDGETS, chooseStack, cleanNeeds, HOSTINGS, needsFromBrief, PLATFORMS, recommendStacks, SKILLS, STACKS, stackWords } from '../stack-advisor.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createProjectPlanRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  return async (req, res, method, parts) => {
    const [a, sub, b, c, d, e] = parts;
    if (a !== 'project-plan') return NEXT;
    if (a === 'project-plan' && (opts.demo || opts.member || app.member)) throw new HttpError(403, 'Project briefs are only for the owner of this server.', { ownerOnly: true });
    const run = async <T>(fn: () => T | Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (err) {
        if (err instanceof PlanError) throw new HttpError(/^Project not found$/.test(err.message) ? 404 : 400, err.message);
        if (err instanceof BriefError) throw new HttpError(400, err.message);
        throw err;
      }
    };
    if (sub === 'stacks' && !b && method === 'GET') return send(res, 200, { stacks: STACKS, platforms: PLATFORMS, skills: SKILLS, budgets: BUDGETS, hostings: HOSTINGS });
    if (sub === 'doc-starters' && !b && method === 'GET') return send(res, 200, { starters: listDocStarters().map(({ name, title, description, format }) => ({ name, title, description, format })) });
    if (!sub || !/^\d+$/.test(sub)) throw new HttpError(400, 'Invalid project id.');
    const id = Number(sub);
    if (!app.planner?.projects(true).some((p) => p.id === id && !p.builtin)) throw new HttpError(404, 'Project not found');
    const body = async (max?: number) => (method === 'GET' || method === 'DELETE' ? {} : await readJson(req, max));

    if (!b && method === 'GET') return send(res, 200, await run(() => ({ plan: projectPlan(app, id), progress: planProgress(app, id) })));
    if (b === 'draft' && !c) {
      if (method === 'POST') {
        const v = await body();
        const draft = await run(() => planFromBrief(app, id, { ...(v.words === false ? { words: false } : {}) }));
        return send(res, 200, { draft, text: draftText(draft) });
      }
      if (method === 'DELETE') return send(res, 200, { ok: await run(() => discardDraft(app, id)) });
    }
    if (b === 'apply' && !c && method === 'POST') {
      const v = await body();
      return send(res, 200, { plan: await run(() => applyPlan(app, id, 'owner', v.briefVersion === undefined || v.briefVersion === null ? {} : { expectVersion: Number(v.briefVersion) })) });
    }
    if (b === 'cards' && c && !d && method === 'PATCH') return send(res, 200, { card: await run(async () => updatePlanCard(app, id, Number(c), await body())) });
    if (b === 'milestones' && c && !d && method === 'PATCH') return send(res, 200, { milestone: await run(async () => updateMilestone(app, id, Number(c), await body())) });
    if (b === 'progress' && !c && method === 'GET') return send(res, 200, await run(() => planProgress(app, id)));

    if (b === 'scope') {
      if (c === 'propose' && !d && method === 'POST') return send(res, 200, await run(() => proposeScope(app, id)));
      if (!c && method === 'PUT') {
        const v = await body();
        return send(res, 200, await run(() => setScope(app, id, { first: v.first, later: v.later }, 'owner')));
      }
    }
    if (b === 'risks') {
      if (c === 'suggest' && !d && method === 'GET') return send(res, 200, { items: suggestRisks(getBrief(app, id)) });
      if (c && d === 'spike' && !e && method === 'POST') return send(res, 200, await run(() => spikeCard(app, id, c, 'owner')));
    }
    if (b === 'done-means') {
      if (!c && method === 'GET') return send(res, 200, { ...(await run(() => doneChecklist(app, id))), testWriter: hasDoneTestWriter() });
      if (c === 'suggest' && !d && method === 'POST') return send(res, 200, await run(() => suggestDoneMeans(app, id)));
      if (c && d === 'test' && !e && method === 'POST') return send(res, 200, await run(() => doneMeansToTest(app, id, c, 'owner')));
      if (c && d === 'check' && !e && method === 'POST') {
        const v = await body();
        return send(res, 200, { item: await run(() => checkDoneMeans(app, id, c, v.status, v.evidence, 'owner')) });
      }
    }
    if (b === 'options') {
      if (!c && method === 'GET') return send(res, 200, { sets: optionSets(app, id) });
      if (!c && method === 'POST') {
        const v = await body();
        return send(res, 201, { set: await run(() => makeOptions(app, id, { kind: v.kind, ask: v.ask, count: v.count })) });
      }
      const sid = Number(c);
      if (c && d === 'again' && !e && method === 'POST') return send(res, 201, { set: await run(() => makeOptions(app, id, { kind: undefined, again: sid })) });
      if (c && d === 'mix' && !e && method === 'POST') {
        const v = await body();
        return send(res, 201, { set: await run(() => mixOptions(app, id, sid, { takes: v.takes, how: v.how })) });
      }
      if (c && d === 'pick' && !e && method === 'POST') {
        const v = await body();
        return send(res, 200, await run(() => pickOption(app, id, sid, String(v.take ?? ''), v.note, 'owner')));
      }
      if (c && d && /^[a-c]\.svg$/.test(d) && !e && method === 'GET') {
        const svg = takePicture(app, id, sid, d.slice(0, 1));
        if (!svg) throw new HttpError(404, 'Not found');
        res.writeHead(200, { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'private, max-age=3600', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'x-content-type-options': 'nosniff' });
        res.end(svg);
        return;
      }
    }
    if (b === 'references') {
      if (!c && method === 'POST') {
        const v = await body(9_000_000);
        return send(res, 201, { item: await run(() => addReference(app, id, v, 'owner')) });
      }
      if (c === 'file' && d && !e && method === 'GET') {
        const f = pictureFile(app, id, d);
        if (!f) throw new HttpError(404, 'Not found');
        res.writeHead(200, { 'content-type': f.type, 'cache-control': 'private, max-age=3600', 'content-security-policy': "default-src 'none'", 'x-content-type-options': 'nosniff' });
        res.end(f.bytes);
        return;
      }
      if (c && d === 'look' && !e && method === 'POST') return send(res, 200, await run(() => lookAtReference(app, id, c)));
    }
    if (b === 'stack' && !c) {
      if (method === 'GET') {
        const brief = getBrief(app, id);
        return send(res, 200, { needs: needsFromBrief(brief), current: brief.stack });
      }
      if (method === 'POST') {
        const v = await body();
        const needs = cleanNeeds((v.needs ?? v) as Record<string, unknown>, getBrief(app, id).kind);
        const picks = recommendStacks(needs);
        return send(res, 200, { needs, picks, words: v.words === false ? undefined : await stackWords(app, needs, picks) });
      }
      if (method === 'PUT') {
        const v = await body();
        const needs = cleanNeeds((v.needs ?? {}) as Record<string, unknown>, getBrief(app, id).kind);
        const brief = await run(() => chooseStack(app, id, String(v.id ?? ''), needs, 'owner', typeof v.words === 'string' ? v.words : undefined));
        return send(res, 200, { brief });
      }
    }
    if (b === 'doc-starter' && !c && method === 'POST') {
      const v = await body();
      return send(res, 201, { doc: await run(() => makeDocStarter(app, id, String(v.name ?? ''), { title: v.title, by: 'owner' })) });
    }
    if (!b || ['draft', 'apply', 'progress', 'scope', 'stack', 'doc-starter'].includes(b)) throw new HttpError(405, 'Method not allowed');
    throw new HttpError(404, 'Not found');
  };
}
