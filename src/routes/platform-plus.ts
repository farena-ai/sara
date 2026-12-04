// T212 wave 2, group K (src/features/platform-plus.ts). The owner's only: members get 403 (these
// families are not member routes), the demo gets 404.
//   GET    /api/overnight                 { runs, reports, limits }
//   POST   /api/overnight                 { title?, workspace?, steps: [{label?, command, minutes?}], now?, stopOnFail?, maxUsd? }
//   POST   /api/overnight/:id/stop | resume | report-now (report-now: only the id "report")
//   DELETE /api/overnight/:id
//   GET    /api/own-tests                 { sets, runs, scores, busy }
//   POST   /api/own-tests/sets            { name, kind }        PATCH/DELETE /api/own-tests/sets/:id
//   POST   /api/own-tests/sets/:id/items  { prompt, checks? }   PATCH/DELETE /api/own-tests/items/:id
//   POST   /api/own-tests/runs            { setId, models?, judge?, includePaid?, copies? }
//   GET    /api/own-tests/runs/:id        { run, results }      POST .../stop | reveal   DELETE
//   POST   /api/own-tests/results/:id     { stars }             GET .../picture (image/png)
//   GET    /api/phone-hub                 cards waiting (phone-approvable or not), builds, overnight, GPU jobs, the last report
//   POST   /api/phone-hub/approvals/:id   { approved }  only a plain card (phoneMayApprove), like the phone buttons
//   GET    /api/offline                   offlineView + offlineLine
//   POST   /api/offline/check             checks the internet now
import { audit } from '../audit-trail.ts';
import { decideAnyCompanion } from '../group-round.ts';
import { HttpError, readJson, send } from '../http.ts';
import { checkInternet, offlineView } from '../offline-fallback.ts';
import { phoneMayApprove } from '../phone-actions.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

const id = (s: string | undefined): number => {
  const n = Number(s);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, 'Not found');
  return n;
};

/** OvernightError / OwnTestError / LessonError carry a status: same words, same status. */
const wrap = async <T>(fn: () => T | Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (typeof status === 'number' && !(err instanceof HttpError)) throw new HttpError(status, (err as Error).message);
    throw err;
  }
};

export function createPlatformPlusRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts, active } = ctx;
  return async (req, res, method, parts) => {
    const fam = parts[0];
    if (fam !== 'overnight' && fam !== 'own-tests' && fam !== 'phone-hub' && fam !== 'offline') return NEXT;
    if (opts.demo) throw new HttpError(404, 'Not found');
    if (app.member || opts.member) throw new HttpError(403, 'Only the owner of this server can use this.');

    // ---- P8: offline ----
    if (fam === 'offline') {
      const view = async () => {
        const { offlineLine } = await import('../offline-fallback.ts');
        const v = offlineView(app.settings.get());
        return { ...v, line: offlineLine(v) };
      };
      if (parts.length === 1 && method === 'GET') return send(res, 200, await view());
      if (parts[1] === 'check' && parts.length === 2 && method === 'POST') {
        await checkInternet(app.settings.get()).catch(() => undefined);
        return send(res, 200, await view());
      }
      throw new HttpError(404, 'Not found');
    }

    // ---- P4: overnight runs ----
    if (fam === 'overnight') {
      const { overnightFor } = await import('../overnight-app.ts');
      const { overnightLimits } = await import('../features/platform-plus.ts');
      const o = overnightFor(app);
      if (!o) throw new HttpError(404, 'Not found');
      const all = () => ({ runs: o.list(), reports: o.reports(7), limits: overnightLimits(app.settings.get()) });
      if (parts.length === 1 && method === 'GET') return send(res, 200, all());
      if (parts.length === 1 && method === 'POST') {
        const b = await readJson(req);
        const run = await wrap(() => o.create({ title: b.title, workspace: b.workspace, steps: b.steps, now: b.now, stopOnFail: b.stopOnFail, maxUsd: b.maxUsd }));
        audit({ action: 'overnight.create', role: 'owner', outcome: 'ok', target: `run:${run.id}`, content: run.steps.map((x) => x.command).join(' && ').slice(0, 500) });
        return send(res, 200, { run, ...all() });
      }
      if (parts.length === 3 && method === 'POST') {
        const n = id(parts[1]);
        if (parts[2] === 'stop') await wrap(() => o.stop(n));
        else if (parts[2] === 'resume') {
          const b = await readJson(req).catch(() => ({}) as Record<string, unknown>);
          await wrap(() => o.resume(n, { now: b.now !== false }));
        } else throw new HttpError(404, 'Not found');
        return send(res, 200, all());
      }
      if (parts.length === 2 && method === 'DELETE') {
        if (!(await wrap(() => o.remove(id(parts[1]))))) throw new HttpError(404, 'Not found');
        return send(res, 200, all());
      }
      throw new HttpError(404, 'Not found');
    }

    // ---- P6: his own test sets ----
    if (fam === 'own-tests') {
      const { ownTestsFor } = await import('../own-tests-app.ts');
      const t = ownTestsFor(app);
      if (!t) throw new HttpError(404, 'Not found');
      const all = () => ({ sets: t.sets(), runs: t.runs(), scores: t.scores(), busy: t.busy() ?? null });
      if (parts.length === 1 && method === 'GET') return send(res, 200, all());
      const [, part, key, sub] = parts;
      if (part === 'sets') {
        if (parts.length === 2 && method === 'POST') {
          const body = await readJson(req);
          const set = await wrap(() => t.createSet({ name: body.name, kind: body.kind }));
          return send(res, 200, { set, ...all() });
        }
        if (parts.length === 3 && method === 'PATCH') {
          const body = await readJson(req);
          await wrap(() => t.renameSet(id(key), body.name));
          return send(res, 200, all());
        }
        if (parts.length === 3 && method === 'DELETE') {
          if (!(await wrap(() => t.removeSet(id(key))))) throw new HttpError(404, 'Not found');
          return send(res, 200, all());
        }
        if (parts.length === 4 && sub === 'items' && method === 'POST') {
          const body = await readJson(req);
          await wrap(() => t.addItem(id(key), { prompt: body.prompt, checks: body.checks }));
          return send(res, 200, all());
        }
        if (parts.length === 3 && method === 'GET') {
          const s = t.set(id(key));
          if (!s) throw new HttpError(404, 'Not found');
          return send(res, 200, { set: s, runs: t.runs(s.id), scores: t.scores(s.id) });
        }
      }
      if (part === 'items' && parts.length === 3) {
        if (method === 'PATCH') {
          const body = await readJson(req);
          await wrap(() => t.updateItem(id(key), { prompt: body.prompt, checks: body.checks }));
          return send(res, 200, all());
        }
        if (method === 'DELETE') {
          if (!t.removeItem(id(key))) throw new HttpError(404, 'Not found');
          return send(res, 200, all());
        }
      }
      if (part === 'runs') {
        if (parts.length === 2 && method === 'POST') {
          const body = await readJson(req);
          const models = Array.isArray(body.models) ? (body.models as { providerId?: unknown; model?: unknown }[]).map((m) => ({ providerId: String(m?.providerId ?? ''), model: String(m?.model ?? '') })) : [];
          const j = body.judge as { providerId?: unknown; model?: unknown } | null | undefined;
          const judge = j && j.providerId && j.model ? { providerId: String(j.providerId), model: String(j.model) } : null;
          const { run } = await wrap(() => t.start({ setId: id(String(body.setId)), models, judge, includePaid: body.includePaid === true, copies: Number(body.copies) || 1 }));
          return send(res, 200, { run, ...all() });
        }
        if (parts.length === 3 && method === 'GET') {
          const n = id(key);
          const run = t.run(n);
          if (!run) throw new HttpError(404, 'Not found');
          return send(res, 200, { run, results: t.results(n), set: t.set(run.setId) ?? null });
        }
        if (parts.length === 3 && method === 'DELETE') {
          if (!(await wrap(() => t.removeRun(id(key))))) throw new HttpError(404, 'Not found');
          return send(res, 200, all());
        }
        if (parts.length === 4 && method === 'POST') {
          const n = id(key);
          if (sub === 'stop') t.stop(n);
          else if (sub === 'reveal') await wrap(() => t.reveal(n));
          else throw new HttpError(404, 'Not found');
          return send(res, 200, { run: t.run(n), results: t.results(n) });
        }
      }
      if (part === 'results') {
        if (parts.length === 3 && method === 'POST') {
          const body = await readJson(req);
          await wrap(() => t.rate(id(key), body.stars));
          return send(res, 200, { ok: true });
        }
        if (parts.length === 4 && sub === 'picture' && method === 'GET') {
          const png = t.picture(id(key));
          if (!png) throw new HttpError(404, 'Not found');
          res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' });
          res.end(png);
          return undefined;
        }
      }
      throw new HttpError(404, 'Not found');
    }

    // ---- P7: the phone hub ----
    if (parts.length === 1 && method === 'GET') {
      const cards: { id: string; conversationId: string; title: string; name: string; summary: string; phone: boolean }[] = [];
      for (const [conv, turn] of active) {
        for (const a of turn.approvals.values()) {
          cards.push({ id: a.approvalId, conversationId: conv, title: app.store.getConversation(conv)?.title ?? '', name: a.name, summary: a.summary.slice(0, 400), phone: phoneMayApprove(a) });
        }
      }
      const jobs = (app.jobs?.list({ limit: 12 }) ?? []).map((j) => ({ id: j.id, label: j.label.slice(0, 160), status: j.status, startedAt: j.startedAt, endedAt: j.endedAt, conversationId: j.conversationId, tail: j.tail.slice(-400) }));
      const { overnightFor } = await import('../overnight-app.ts');
      const o = overnightFor(app);
      const overnight = o ? o.list(8).map((r) => ({ id: r.id, title: r.title, status: r.status, why: r.why, done: r.next, total: r.steps.length, spentUsd: r.spentUsd })) : [];
      const report = o?.reports(1)[0] ?? null;
      let gpu: unknown[] = [];
      try {
        const { gpuQueue } = await import('../gpu-queue.ts');
        gpu = gpuQueue(app.settings).list(8);
      } catch {
        gpu = [];
      }
      const ntfyOn = app.settings.get().ntfy?.on === true;
      const pushOn = Boolean(app.push);
      return send(res, 200, { cards, jobs, overnight, gpu, report, notify: { ntfy: ntfyOn, push: pushOn } });
    }
    if (parts[1] === 'approvals' && parts.length === 3 && method === 'POST') {
      const body = await readJson(req);
      if (typeof body.approved !== 'boolean') throw new HttpError(400, 'Bad request');
      const want = parts[2];
      let ev: Parameters<typeof phoneMayApprove>[0] | undefined;
      for (const t of active.values()) for (const a of t.approvals.values()) if (a.approvalId === want) ev = a;
      if (!ev) throw new HttpError(404, 'That request is no longer waiting.');
      // The same rule as the phone's buttons: a card with a choice to make, computer use, spending or
      // a sandbox question is answered on the computer, in the chat.
      if (!phoneMayApprove(ev)) throw new HttpError(403, 'Answer this one in the chat on your computer.', { pcOnly: true });
      if (!decideAnyCompanion(app, want, body.approved)) throw new HttpError(404, 'That request is no longer waiting.');
      return send(res, 200, { ok: true });
    }
    throw new HttpError(404, 'Not found');
  };
}
