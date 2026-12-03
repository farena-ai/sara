// T208 A: the intent helpers' routes (src/intent/*). Owner only: household members and the demo are
// refused (403 ownerOnly), the same as the brief's routes.
//   GET  /api/intent/queue                           open questions and due check-ins across projects (Today)
//   POST /api/intent/start         {name, kind, idea}   a new project, its brief and a chat with Shape it on
//   GET  /api/intent/offers?ids=1,2                   offers by id (the chat cards)
//   POST /api/intent/offers/:id/take  {edit fields}   OK: into the brief; /dismiss: No
//   POST /api/intent/cards/:messageId {answer}        a card's answer: ok|change (restate, one-page brief), keep|adjust (check-in)
//   GET  /api/intent/:pid                             the project page's panels (shape, check-in, offers, waiting items)
//   POST /api/intent/:pid/shape     {action: start|stop|ok|change, conversationId?}
//   POST /api/intent/:pid/plan                        "Plan it" (the registered plan step, else the brief)
//   POST /api/intent/:pid/checkin   {outcome: keep|adjust|ask}
//   POST /api/intent/:pid/brainstorm {conversationId} a chat's talk as brief suggestions
//   GET  /api/intent/:pid/brief.(md|html|docx|pdf)    the one-page brief
import { BriefError, briefStats, getBrief } from '../project-brief.ts';
import { HttpError, readJson, SECURITY_HEADERS, send } from '../http.ts';
import { brainstormToBrief } from '../intent/brainstorm.ts';
import { answerCheckin, checkinState, markCheckinDue } from '../intent/checkin.ts';
import { intentSettings, ownProject } from '../intent/core.ts';
import { EXPORT_FORMATS, exportBrief, BRIEF_CSP, type ExportFormat } from '../intent/export.ts';
import { dismissOffer, offer, openOffers, takeOffer } from '../intent/offers.ts';
import { questionQueue } from '../intent/questions.ts';
import { shapeAnswer, shapeStop, shapeView, startShape } from '../intent/shape.ts';
import { createStartedProject, firstStepOf, hasPlanHook, planStartedProject, StartError } from '../intent/start.ts';
import type { IntentCard } from '../intent/core.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export function createIntentRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  const run = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (err) {
      if (err instanceof BriefError || err instanceof StartError) throw new HttpError(400, err.message);
      throw err;
    }
  };
  const project = (raw: string) => {
    if (!/^\d+$/.test(raw)) throw new HttpError(400, 'Invalid project id.');
    const p = ownProject(app, Number(raw));
    if (!p) throw new HttpError(404, 'Project not found');
    return p;
  };
  return async (req, res, method, parts) => {
    const [a, b, c, d] = parts;
    if (a !== 'intent') return NEXT;
    if (opts.demo || opts.member || app.member || !app.planner) throw new HttpError(403, 'Project briefs are only for the owner of this server.', { ownerOnly: true });

    if (b === 'queue' && !c && method === 'GET') {
      const checkins = (app.planner.projects() ?? [])
        .filter((p) => !p.builtin)
        .map((p) => {
          try {
            const s = checkinState(app, p.id);
            return s.due ? { projectId: p.id, projectName: p.name, reason: s.reason, changes: s.diff.changes.length } : undefined;
          } catch {
            return undefined;
          }
        })
        .filter(Boolean);
      return send(res, 200, { questions: questionQueue(app).slice(0, 20), checkins });
    }

    if (b === 'start' && !c && method === 'POST') {
      const body = await readJson(req);
      const made = run(() => createStartedProject(app, body));
      return send(res, 201, { ...made, firstStep: firstStepOf(app, made.projectId) });
    }

    if (b === 'offers' && !c && method === 'GET') {
      const ids = String(new URL(req.url ?? '/', 'http://x').searchParams.get('ids') ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 40);
      return send(res, 200, { offers: ids.map((id) => offer(app, id)).filter((o) => o && ownProject(app, o.projectId)) });
    }
    if (b === 'offers' && c && /^\d+$/.test(c) && (d === 'take' || d === 'dismiss') && method === 'POST') {
      const body = d === 'take' ? await readJson(req) : {};
      const o = run(() => (d === 'take' ? takeOffer(app, Number(c), body) : dismissOffer(app, Number(c))));
      return send(res, 200, { offer: o });
    }

    if (b === 'cards' && c && /^\d+$/.test(c) && !d && method === 'POST') {
      const { answer } = await readJson(req);
      const msg = app.store.messageById(Number(c));
      const card = msg?.role === 'notice' ? (msg.meta?.intent as IntentCard | undefined) : undefined;
      if (!msg || !card || !ownProject(app, card.projectId)) throw new HttpError(404, 'Not found');
      let status: string;
      if (card.kind === 'restate' || card.kind === 'brief-review') {
        if (answer !== 'ok' && answer !== 'change') throw new HttpError(400, 'Answer OK or Change.');
        status = answer;
        if (card.kind === 'brief-review') run(() => shapeAnswer(app, card.projectId, answer === 'ok'));
      } else if (card.kind === 'checkin') {
        if (answer !== 'keep' && answer !== 'adjust') throw new HttpError(400, 'Answer Keep or Adjust.');
        status = answer;
        run(() => answerCheckin(app, card.projectId, answer));
      } else throw new HttpError(400, 'This card takes no answer.');
      app.store.updateMessageMeta(msg.id, { intent: { ...card, status } });
      return send(res, 200, { ok: true, status });
    }

    if (!b) throw new HttpError(404, 'Not found');
    // The one-page brief: /api/intent/:pid/brief.<format>
    const exp = c ? /^brief\.(md|html|docx|pdf)$/.exec(c) : null;
    if (exp && !d && method === 'GET') {
      const p = project(b);
      const f = exportBrief(app, p.id, exp[1] as ExportFormat);
      const inline = f.type.startsWith('text/html');
      res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': f.type, 'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.filename)}"`, 'cache-control': 'no-store', ...(inline ? { 'content-security-policy': BRIEF_CSP } : {}) });
      res.end(f.body);
      return;
    }
    const p = project(b);

    if (!c && method === 'GET') {
      const brief = getBrief(app, p.id);
      const shape = shapeView(app, p.id);
      return send(res, 200, {
        projectId: p.id,
        kind: brief.kind,
        stats: briefStats(brief),
        shape: shape ?? null,
        checkin: checkinState(app, p.id),
        offers: openOffers(app, p.id),
        assumptions: brief.assumptions.filter((x) => x.status === 'unconfirmed'),
        questions: brief.questions.filter((x) => x.status === 'open'),
        decisions: brief.decisions.slice(-8).reverse(),
        hasPlan: hasPlanHook(),
        firstStep: firstStepOf(app, p.id),
        formats: EXPORT_FORMATS,
        settings: intentSettings(app),
      });
    }

    if (c === 'shape' && !d && method === 'POST') {
      const body = await readJson(req);
      const action = String(body.action ?? '');
      if (action === 'start') {
        // The interview's own chat when it has one and it still exists, else the one given, else a new chat.
        const had = shapeView(app, p.id)?.conversationId;
        const given = typeof body.conversationId === 'string' ? app.store.getConversation(body.conversationId) : undefined;
        const keep = had && app.store.getConversation(had) && !app.store.getConversation(had)?.archivedAt ? had : given?.projectId === p.id ? given.id : undefined;
        const conversationId = keep ?? app.store.createConversation({ title: p.name, projectId: p.id, titleSource: 'owner' }).id;
        return send(res, 200, { shape: run(() => startShape(app, p.id, conversationId)), conversationId, resumed: Boolean(had && keep === had) });
      }
      if (action === 'stop') return send(res, 200, { shape: shapeStop(app, p.id) ?? null });
      if (action === 'ok' || action === 'change') return send(res, 200, { shape: run(() => shapeAnswer(app, p.id, action === 'ok')) });
      throw new HttpError(400, 'Pick start, stop, ok or change.');
    }

    if (c === 'plan' && !d && method === 'POST') return send(res, 200, await planStartedProject(app, p.id));

    if (c === 'checkin' && !d && method === 'POST') {
      const { outcome } = await readJson(req);
      if (outcome === 'ask') {
        markCheckinDue(app, p.id, 'asked');
        return send(res, 200, checkinState(app, p.id));
      }
      if (outcome !== 'keep' && outcome !== 'adjust') throw new HttpError(400, 'Answer Keep or Adjust.');
      return send(res, 200, answerCheckin(app, p.id, outcome));
    }

    if (c === 'brainstorm' && !d && method === 'POST') {
      const { conversationId } = await readJson(req);
      const conv = typeof conversationId === 'string' ? app.store.getConversation(conversationId) : undefined;
      if (!conv || conv.projectId !== p.id) throw new HttpError(404, 'Not found');
      const r = await brainstormToBrief(app, conv.id);
      return send(res, 200, { offers: r.offers, reason: r.reason ?? null });
    }

    throw new HttpError(404, 'Not found');
  };
}
