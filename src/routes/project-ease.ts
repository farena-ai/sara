// T208 F (owner, 2026-12-03): people, status and ease for every project (docs/PROJECT_EASE.md).
// The owner's only: household members and the demo get 403 (ownerOnly). Anything that leaves this
// server (sending a report) waits for the owner's OK on an approval card in the project's updates chat.
//   GET    /api/project-ease/settings                    the defaults (view, what to do at 100%)
//   PUT    /api/project-ease/settings                    (T209 D: view 'app' = follow the app-wide Simple or Expert)
//   GET    /api/project-ease/health                      one health line per project (the sidebar dots)
//   GET    /api/project-ease/:id                         the home's part: view, budget, now, health, counts
//   GET    /api/project-ease/:id/view · PUT {view: simple|expert|null}
//   GET    /api/project-ease/:id/now                     what she is doing now (live)
//   PUT    /api/project-ease/:id/budget    {hours, usd, tokens, period, atLimit} · DELETE · POST …/budget/more
//   GET    /api/project-ease/:id/site                    the site (made yet?), the deploy targets
//   POST   /api/project-ease/:id/site                    make it (again) · POST …/site/preview → a 1-hour link
//   T212 W7: GET|POST …/site/items {kind, title, body, publish} · PATCH|DELETE …/site/items/:n · POST …/site/items/:n/(publish|unpublish)
//            PUT …/site/brief-pages {on} · POST …/site/host (approval card) · DELETE …/site/host (take it down)
//   GET    /api/project-ease/:id/feedback?status=        the form and the inbox
//   POST   /api/project-ease/:id/feedback/form {expires, autoCards} a new link (shown once) · PUT {autoCards} · DELETE
//   POST   /api/project-ease/:id/feedback/github {repo?} the GitHub issues she already read
//   POST   /api/project-ease/:id/feedback/:item/card · …/dismiss
//   PUT    /api/project-ease/:id/feedback/mail {on, ack} · POST …/feedback/mail/new   (T209 B: feedback by email)
//   GET    /api/project-ease/:id/feedback/:item/files/:file  an attachment of a feedback mail (a download)
//   GET    /api/project-ease/:id/shares                  live links, sign-offs, open questions to pick
//   POST   /api/project-ease/:id/shares/preview {title, options}  exactly what the page would show
//   POST   /api/project-ease/:id/shares    {title, expires, options} a new link (shown once) · DELETE …/shares/:sid
//   POST   /api/project-ease/:id/signoffs  {shareId, title, kind, url|body|path} · PATCH …/signoffs/:n {close|seen}
//   PUT    /api/project-ease/:id/reports/lang {lang|null}   T209 B: this project's report language (null: Settings)
//   GET    /api/project-ease/:id/reports · POST {reader, week, lang} · PUT …/reports/:r {text} · POST …/reports/:r/send {via, to}
//   GET    /api/asks                                     what waits on the owner (phone approvals, item 52)
//   POST   /api/asks/:source/:id           {action, text}
import { audit } from '../audit-trail.ts';
import { createReadStream } from 'node:fs';
import { HttpError, readJson, send, SECURITY_HEADERS } from '../http.ts';
import { answerAsk, listAsks } from '../project-asks.ts';
import { allHealth, allowMore, budgetStatus, budgetWarn, EaseError, easeDefaults, easeProject, healthOf, projectNowStatus, saveEaseDefaults, setBudget, setView, updatesChat, viewFollowsApp, viewOf } from '../project-ease.ts';
import { dismissFeedback, formState, importGithubIssues, listFeedback, projectRepo, setAutoCards, toCard, turnOffForm, turnOnForm, FORM_EXPIRY } from '../project-feedback.ts';
import { feedbackFilePath, feedbackFiles, mailState, newMailAddress, setMail } from '../project-feedback-mail.ts';
import { editReport, makeReport, READERS, reportLangOf, reportsOf, sendPlan, setReportLang, VIAS } from '../project-report.ts';
import { LANGUAGES } from '../i18n.ts';
import { cleanOptions, createProjectShare, createSignoff, DEFAULT_PAGE_EXPIRY, listProjectShares, PAGE_EXPIRY, pageData, revokeProjectShare, sharingBlocked, signoffsOf, updateSignoff } from '../project-share.ts';
import { getBrief } from '../project-brief.ts';
import { buildSite, sitePreview, siteState } from '../project-site.ts';
import { BlogError, blogFor } from '../project-blog.ts';
import { hostCheck, HostError, hostedSite, hostName, hostPublish, hostStop } from '../project-site-host.ts';
import { targetsView } from '../shipping/deploy.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';
import { originOf } from './share.ts';

export function createProjectEaseRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  const wrap = async <T>(f: () => T | Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (err) {
      if (err instanceof EaseError) throw new HttpError(err.status, err.message);
      if (err instanceof BlogError || err instanceof HostError) throw new HttpError(err.status, err.message);
      if (err instanceof HttpError) throw err;
      if ((err as { name?: string }).name === 'BriefError') throw new HttpError(400, (err as Error).message);
      throw err;
    }
  };
  const feedbackLink = (req: Parameters<RouteHandler>[0], token: string) => `${originOf(req, opts.trustProxy)}/fb/${token}`;

  return async (req, res, method, parts) => {
    const [a, b, c, d, e] = parts;
    if (a !== 'project-ease' && a !== 'asks') return NEXT;
    if (opts.demo || opts.member || app.member || app.demo) {
      if (method !== 'GET') await readJson(req).catch(() => undefined);
      throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
    }
    const body = async () => (method === 'GET' || method === 'DELETE' ? {} : ((await readJson(req)) as Record<string, unknown>));

    // ------------------------------------------------------------ 52: what waits on the owner
    if (a === 'asks') {
      if (!b && method === 'GET') return send(res, 200, { items: listAsks(app) });
      if (b && c && !d && method === 'POST') {
        const v = await body();
        const done = await wrap(() => answerAsk(app, b, c, v));
        audit({ action: 'asks.answer', target: `${b}:${c}`, keys: [String(v.action ?? '')] });
        return send(res, 200, { ok: true, done, items: listAsks(app) });
      }
      throw new HttpError(404, 'Not found');
    }

    if (b === 'settings' && !c) {
      // T209 D: followsApp = projects follow the app-wide Simple or Expert (view 'app' goes back to it).
      if (method === 'GET') return send(res, 200, { ...easeDefaults(app), followsApp: viewFollowsApp(app) });
      if (method === 'PUT') return send(res, 200, await wrap(async () => ({ ...saveEaseDefaults(app, await body()), followsApp: viewFollowsApp(app) })));
      throw new HttpError(405, 'Method not allowed');
    }
    if (b === 'health' && !c && method === 'GET') return send(res, 200, { projects: allHealth(app) });
    if (!b || !/^\d+$/.test(b)) throw new HttpError(400, 'Invalid project id.');
    const id = Number(b);
    const p = await wrap(() => easeProject(app, id));

    if (!c && method === 'GET') {
      const st = budgetStatus(app, id);
      budgetWarn(app, id, st);
      return send(res, 200, {
        view: viewOf(app, id).view,
        budget: st,
        now: projectNowStatus(app, id, ctx.active),
        health: healthOf(app, id),
        signoffs: signoffsOf(app, id, { open: true }).map((s) => ({ id: s.id, title: s.title, status: s.status, decidedBy: s.decidedBy, decidedAt: s.decidedAt, seen: s.seen, comments: s.comments.length, url: s.url })),
        shares: listProjectShares(app, id).length,
        feedback: { form: formState(app, id), new: listFeedback(app, id, { status: 'new' }).length },
        workspace: p.workspace,
      });
    }
    if (c === 'view' && !d && method === 'GET') return send(res, 200, viewOf(app, id));
    if (c === 'view' && !d && method === 'PUT') {
      const v = await body();
      return send(res, 200, await wrap(() => setView(app, id, v.view ?? null)));
    }
    if (c === 'now' && !d && method === 'GET') return send(res, 200, projectNowStatus(app, id, ctx.active));

    // ------------------------------------------------------------ 50: budget
    if (c === 'budget') {
      if (!d && method === 'GET') return send(res, 200, budgetStatus(app, id));
      if (!d && method === 'PUT') {
        const v = await body();
        const st = await wrap(() => setBudget(app, id, v));
        audit({ action: 'project.budget', target: `project:${id}`, keys: Object.keys(v).slice(0, 6) });
        return send(res, 200, st);
      }
      if (!d && method === 'DELETE') return send(res, 200, await wrap(() => setBudget(app, id, null)));
      if (d === 'more' && method === 'POST') {
        await body();
        const st = await wrap(() => allowMore(app, id));
        audit({ action: 'project.budget.more', target: `project:${id}` });
        return send(res, 200, st);
      }
    }

    // ------------------------------------------------------------ 42: the website
    if (c === 'site') {
      if (!d && method === 'GET') {
        const blog = blogFor(app);
        const hosted = hostedSite(app, id);
        return send(res, 200, {
          site: siteState(app, id) ?? null,
          workspace: p.workspace,
          targets: p.workspace ? targetsView(app, p.workspace).map((t) => ({ id: t.id, name: t.name, kind: t.extras.kind, cost: t.cost })) : [],
          items: blog.list(id),
          briefPages: blog.briefPages(id),
          hosted: hosted ? { ...hosted, url: `${originOf(req, opts.trustProxy)}${hosted.path}` } : null,
        });
      }
      // T212 W7: the blog and the site's own pages.
      if (d === 'items') {
        const blog = blogFor(app);
        const n = e;
        if (!n && method === 'GET') return send(res, 200, { items: blog.list(id) });
        if (!n && method === 'POST') {
          const v = await body();
          return send(res, 201, { item: await wrap(() => blog.add(id, v)) });
        }
        if (n && /^\d+$/.test(n)) {
          const nid = Number(n);
          const act = parts[5];
          if (!act && method === 'PATCH') {
            const v = await body();
            return send(res, 200, { item: await wrap(() => blog.edit(id, nid, v)) });
          }
          if (!act && method === 'DELETE') {
            await wrap(() => blog.remove(id, nid));
            return send(res, 200, { ok: true });
          }
          if ((act === 'publish' || act === 'unpublish') && method === 'POST') {
            await body();
            return send(res, 200, { item: await wrap(() => blog.publish(id, nid, act === 'publish')) });
          }
        }
        throw new HttpError(404, 'Not found');
      }
      if (d === 'brief-pages' && method === 'PUT') {
        const v = await body();
        return send(res, 200, { briefPages: blogFor(app).setBriefPages(id, v.on !== false) });
      }
      // T212 W7: host it on this server, only after his OK on the card.
      if (d === 'host' && method === 'POST') {
        await body();
        const { files } = await wrap(() => hostCheck(app, id));
        const name = hostName(app, id, p.name);
        const url = `${originOf(req, opts.trustProxy)}/ws/${name}/`;
        const conv = updatesChat(app, p);
        const before = new Set(app.approvals.pendingFor(conv.id));
        try {
          ctx.requestApproval(conv.id, 'project_site_host', `PUBLISH the website of ${p.name} on this server
Address: ${url}
${files} files, as they are now. Anyone with the address can read it. No cost.`, { project: p.name, url }, async () => {
            const h = hostPublish(app, id, p.name);
            audit({ action: 'project.site.host', target: `project:${id}`, keys: [h.name] });
            return `Published the website of ${p.name} at ${url}`;
          });
        } catch (err) {
          throw new HttpError(409, (err as Error).message);
        }
        return send(res, 200, { approvalId: app.approvals.pendingFor(conv.id).find((x) => !before.has(x)) ?? null, conversationId: conv.id, url });
      }
      if (d === 'host' && method === 'DELETE') {
        const stopped = hostStop(app, id);
        if (stopped) audit({ action: 'project.site.unhost', target: `project:${id}` });
        return send(res, 200, { stopped });
      }
      if (!d && method === 'POST') {
        await body();
        const made = await wrap(() => buildSite(app, id));
        return send(res, 200, { site: { ...made, relDir: made.inWorkspace ? 'site' : '' } });
      }
      if (d === 'preview' && method === 'POST') {
        await body();
        const pv = await wrap(() => sitePreview(app, id));
        return send(res, 200, { url: `/sp/${pv.token}/index.html`, expiresAt: pv.expiresAt });
      }
    }

    // ------------------------------------------------------------ 43: feedback
    if (c === 'feedback') {
      if (!d && method === 'GET') {
        const status = new URL(req.url ?? '/', 'http://x').searchParams.get('status') ?? undefined;
        const items = listFeedback(app, id, { ...(status ? { status } : {}) });
        const files = feedbackFiles(app, id, items.filter((x) => x.source === 'email').map((x) => x.id));
        return send(res, 200, { form: formState(app, id), mail: mailState(app, id), items: items.map((x) => (files.has(x.id) ? { ...x, files: files.get(x.id) } : x)), repo: projectRepo(app, id), expiries: Object.keys(FORM_EXPIRY), blocked: sharingBlocked() ?? null });
      }
      if (d === 'form') {
        if (method === 'POST') {
          const v = await body();
          const why = sharingBlocked();
          if (why) throw new HttpError(409, why);
          const on = await wrap(() => turnOnForm(app, id, v));
          audit({ action: 'project.feedback.on', target: `project:${id}`, keys: [String(v.expires ?? '90d')] });
          const { token, ...state } = on;
          return send(res, 201, { form: state, link: feedbackLink(req, token) });
        }
        if (method === 'PUT') {
          const v = await body();
          return send(res, 200, { form: setAutoCards(app, id, v.autoCards === true) });
        }
        if (method === 'DELETE') {
          audit({ action: 'project.feedback.off', target: `project:${id}` });
          return send(res, 200, { form: turnOffForm(app, id) });
        }
      }
      if (d === 'mail' && !e && method === 'PUT') {
        const v = await body();
        const mail = await wrap(() => setMail(app, id, v));
        audit({ action: 'project.feedback.mail', target: `project:${id}`, keys: [mail.on ? 'on' : 'off', mail.ack ? 'ack' : 'no-ack'] });
        return send(res, 200, { mail });
      }
      if (d === 'mail' && e === 'new' && method === 'POST') {
        await body();
        audit({ action: 'project.feedback.mail.new', target: `project:${id}` });
        return send(res, 200, { mail: await wrap(() => newMailAddress(app, id)) });
      }
      if (d && /^\d+$/.test(d) && e === 'files' && method === 'GET') {
        const f = feedbackFilePath(app, id, Number(d), Number(parts[5]));
        if (!f) throw new HttpError(404, 'Not found');
        // Someone else's file: always a download, never shown in the app's own origin.
        res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'application/octet-stream', 'content-length': String(f.size), 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' });
        createReadStream(f.path).pipe(res);
        return;
      }
      if (d === 'github' && !e && method === 'POST') {
        const v = await body();
        return send(res, 200, await wrap(() => importGithubIssues(app, id, typeof v.repo === 'string' ? v.repo : undefined)));
      }
      if (d && /^\d+$/.test(d) && method === 'POST' && (e === 'card' || e === 'dismiss')) {
        await body();
        return send(res, 200, { item: await wrap(() => (e === 'card' ? toCard(app, id, Number(d)) : dismissFeedback(app, id, Number(d)))) });
      }
    }

    // ------------------------------------------------------------ 44, 45: share page and sign-off
    if (c === 'shares') {
      if (!d && method === 'GET') {
        const questions = getBrief(app, id)
          .questions.filter((q) => q.status === 'open')
          .map((q) => ({ id: q.id, text: q.text }));
        return send(res, 200, { shares: listProjectShares(app, id), signoffs: signoffsOf(app, id), questions, expiries: Object.keys(PAGE_EXPIRY), defaultExpiry: DEFAULT_PAGE_EXPIRY, blocked: sharingBlocked() ?? null });
      }
      if (d === 'preview' && !e && method === 'POST') {
        const v = await body();
        const options = await wrap(() => cleanOptions(app, id, v.options));
        return send(res, 200, { page: pageData(app, { id: '', projectId: id, title: String(v.title ?? '').trim() || p.name, options, expiresAt: new Date(app.now().getTime() + PAGE_EXPIRY[DEFAULT_PAGE_EXPIRY]).toISOString() }) });
      }
      if (!d && method === 'POST') {
        const v = await body();
        const made = await wrap(() => createProjectShare(app, id, v));
        audit({ action: 'project.share.create', target: `pshare:${made.id}`, keys: [`expires:${String(v.expires ?? DEFAULT_PAGE_EXPIRY)}`] });
        app.events?.publish({ type: 'project', projectId: id, what: 'share' });
        const { token, ...row } = made;
        return send(res, 201, { share: row, link: `${originOf(req, opts.trustProxy)}/pp/${token}` });
      }
      if (d && !e && method === 'DELETE') {
        if (!revokeProjectShare(app, id, d)) throw new HttpError(404, 'Not found');
        audit({ action: 'project.share.revoke', target: `pshare:${d}` });
        return send(res, 200, { ok: true });
      }
    }
    if (c === 'signoffs') {
      if (!d && method === 'GET') return send(res, 200, { signoffs: signoffsOf(app, id) });
      if (!d && method === 'POST') {
        const v = await body();
        const made = await wrap(() => createSignoff(app, id, v));
        audit({ action: 'project.signoff.create', target: `signoff:${made.id}`, keys: [made.kind] });
        return send(res, 201, { signoff: made });
      }
      if (d && /^\d+$/.test(d) && !e && method === 'PATCH') {
        const v = await body();
        return send(res, 200, { signoff: await wrap(() => updateSignoff(app, id, Number(d), { close: v.close === true, seen: v.seen === true })) });
      }
    }

    // ------------------------------------------------------------ 46: the weekly report
    if (c === 'reports') {
      if (!d && method === 'GET') return send(res, 200, { reports: reportsOf(app, id), readers: READERS, vias: VIAS, lang: reportLangOf(app, id), langs: LANGUAGES });
      if (d === 'lang' && !e && method === 'PUT') {
        const v = await body();
        return send(res, 200, { lang: await wrap(() => setReportLang(app, id, v.lang ?? null)) });
      }
      if (!d && method === 'POST') {
        const v = await body();
        return send(res, 200, { report: await wrap(() => makeReport(app, id, v)) });
      }
      if (d && /^\d+$/.test(d) && !e && method === 'PUT') {
        const v = await body();
        return send(res, 200, { report: await wrap(() => editReport(app, id, Number(d), v.text)) });
      }
      if (d && /^\d+$/.test(d) && e === 'send' && method === 'POST') {
        const v = await body();
        const plan = await wrap(() => sendPlan(app, id, Number(d), v));
        const conv = updatesChat(app, p);
        const before = new Set(app.approvals.pendingFor(conv.id));
        try {
          ctx.requestApproval(conv.id, 'project_report_send', plan.summary, { project: p.name, via: plan.via, ...(plan.to ? { to: plan.to } : {}) }, plan.run);
        } catch (err) {
          throw new HttpError(409, (err as Error).message);
        }
        const approvalId = app.approvals.pendingFor(conv.id).find((x) => !before.has(x)) ?? null;
        return send(res, 200, { approvalId, conversationId: conv.id });
      }
    }
    throw new HttpError(404, 'Not found');
  };
}
