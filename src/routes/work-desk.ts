// T212 F (Noetrel 4.0.0, W1–W6): the Work desk, the owner's only (a household member, the demo and
// anyone else get 403). Everything that goes out (an email, an unsubscribe email, a social post, a
// support answer, an agenda) is an approval card in the Work desk chat first: these routes answer
// {approvalId, conversationId} and the page shows Allow and Deny.
// With no mailbox an email send answers {noMailbox: true, message} instead: no card, the draft stays.
//   GET    /api/desk                                   counts per part
// W1 inbox zero
//   GET    /api/desk/inbox                             {settings, unsubscribes, drafts}
//   PUT    /api/desk/inbox                             {flow, voice} → {settings}
//   POST   /api/desk/inbox/scan                        → {unsubscribes}
//   POST   /api/desk/inbox/run                         → {made, drafts}
//   POST   /api/desk/inbox/unsub/:sender/(go|keep|done) go: {approvalId…} or {link}
//   PATCH  /api/desk/inbox/drafts/:id                  {subject, body} → {draft}
//   POST   /api/desk/inbox/drafts/:id/(save|send|dismiss)
// W2 compare
//   GET|POST /api/desk/compare · GET|PATCH|DELETE /api/desk/compare/:id · GET /api/desk/compare/:id/csv
//   POST   /api/desk/compare/:id/rows · PATCH|DELETE /api/desk/compare/rows/:rid
//   POST   /api/desk/compare/rows/:rid/fill · POST|DELETE /api/desk/compare/rows/:rid/watch {below}
// W3 sheets
//   GET|POST /api/desk/sheets ({url, everyHours, alert} | {docId} | {name, data: base64}) · GET|PATCH|DELETE /api/desk/sheets/:id
//   POST   /api/desk/sheets/:id/refresh · GET /api/desk/sheets/:id/stats · GET /api/desk/sheets/:id/chart?x&y&fn
//   GET    /api/desk/sheets/:id/export?format=csv|xlsx
// W4 agenda
//   GET    /api/desk/agenda → {upcoming, agendas} · POST /api/desk/agenda {eventId, notes} · PATCH /api/desk/agenda/:id
//   POST   /api/desk/agenda/:id/keep · POST /api/desk/agenda/:id/email (approval)
// W5 social
//   GET    /api/desk/social → {channels, posts, image} · POST /api/desk/social/channels · DELETE /api/desk/social/channels/:id
//   POST   /api/desk/social/posts · POST /api/desk/social/plan · PATCH|DELETE /api/desk/social/posts/:id
//   POST   /api/desk/social/posts/:id/image {prompt} · PUT (raw picture) · GET · DELETE
//   POST   /api/desk/social/posts/:id/ask (approval)
// W6 support
//   GET    /api/desk/support → {desks, tickets, projects, docs} · POST /api/desk/support/desks · PATCH|DELETE /api/desk/support/desks/:id
//   POST   /api/desk/support/desks/:id/try {question} · POST /api/desk/support/mail
//   POST   /api/desk/support/tickets/:id/reply {text} (approval) · POST /api/desk/support/tickets/:id/close
import { HttpError, readJson, readRaw, SECURITY_HEADERS, send } from '../http.ts';
import { codingProjects } from '../project-home.ts';
import { agendasFor } from '../work/agenda.ts';
import { deskChat, mailReady, NoMailbox, ownerDesk, WorkError } from '../work/common.ts';
import { compareFor, tableCsv } from '../work/compare.ts';
import { inboxZeroFor } from '../work/inbox-zero.ts';
import { sheetsFor } from '../work/sheets.ts';
import { socialFor } from '../work/social.ts';
import { supportFor } from '../work/support.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

const num = (s: string | undefined): number => {
  const n = Number(s);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, 'Not found');
  return n;
};

export function createWorkDeskRoutes(ctx: RouteCtx): RouteHandler {
  const { app } = ctx;
  const wrap = async <T>(f: () => T | Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (err) {
      if (err instanceof WorkError) throw new HttpError(err.status, err.message);
      throw err;
    }
  };
  /** An approval card in the Work desk chat; `declined` puts the thing back when he says no. */
  const ask = (name: string, summary: string, args: Record<string, unknown>, run: () => Promise<string>, declined: () => void) => {
    const conv = deskChat(app);
    const before = new Set(app.approvals.pendingFor(conv));
    try {
      ctx.requestApproval(conv, name, summary, args, run, (r) => {
        if (r.status === 'stopped') declined();
      });
    } catch (err) {
      declined();
      throw new HttpError(409, (err as Error).message);
    }
    return { approvalId: app.approvals.pendingFor(conv).find((x) => !before.has(x)) ?? null, conversationId: conv };
  };
  /** A send that needs a mailbox: with none, a plain answer (`noMailbox`) and nothing asked or changed. */
  const sendOr = async (res: Parameters<RouteHandler>[1], f: () => Promise<object> | object) => {
    try {
      return send(res, 200, await wrap(async () => await f()));
    } catch (err) {
      if (err instanceof NoMailbox) return send(res, 200, { noMailbox: true, message: err.message });
      throw err;
    }
  };
  const file = (res: Parameters<RouteHandler>[1], bytes: Buffer, type: string, name?: string) => {
    res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': type, 'content-length': bytes.length, 'cache-control': 'no-store', ...(name ? { 'content-disposition': `attachment; filename="${name}"` } : {}) });
    res.end(bytes);
  };

  return async (req, res, method, parts) => {
    if (parts[0] !== 'desk') return NEXT;
    if (ctx.opts.demo || ctx.opts.member || !ownerDesk(app)) {
      if (method !== 'GET') await readRaw(req, 20 * 1024 * 1024).catch(() => undefined);
      throw new HttpError(403, 'Only the owner of this server can use this.', { ownerOnly: true });
    }
    const [, part, sub, b, c] = parts;
    const q = new URL(req.url ?? '/', 'http://x').searchParams;
    const body = async () => (method === 'GET' || method === 'DELETE' ? {} : await readJson(req, 16 * 1024 * 1024).catch((e: unknown) => {
      if (e instanceof HttpError && e.status === 415) return {} as Record<string, unknown>;
      throw e;
    }));

    if (!part && method === 'GET') {
      return send(res, 200, await wrap(async () => ({
        inbox: { drafts: inboxZeroFor(app).drafts().length, unsubscribes: inboxZeroFor(app).unsubscribes().length },
        compare: compareFor(app).list().length,
        sheets: sheetsFor(app).list().length,
        social: socialFor(app).posts().length,
        support: supportFor(app).tickets().length,
      })));
    }

    // ---------------------------------------------------------------- W1 inbox zero
    if (part === 'inbox') {
      const z = inboxZeroFor(app);
      if (!sub && method === 'GET') return send(res, 200, { settings: z.settings(), unsubscribes: z.unsubscribes(), drafts: z.drafts(), mailboxes: (app.mailAccounts?.list() ?? []).filter((x) => !x.problem).length, canSend: mailReady(app) });
      if (!sub && method === 'PUT') return send(res, 200, { settings: z.save(await body()) });
      if (sub === 'scan' && method === 'POST') return send(res, 200, { unsubscribes: await wrap(() => z.scanUnsubscribes()) });
      if (sub === 'run' && method === 'POST') {
        const made = await wrap(() => z.draftRound({ force: true }));
        return send(res, 200, { made: made.length, drafts: z.drafts() });
      }
      if (sub === 'unsub' && b && method === 'POST') {
        const sender = decodeURIComponent(b);
        if (c === 'keep') return send(res, 200, { suggestion: await wrap(() => z.keep(sender)) });
        if (c === 'done') return send(res, 200, { suggestion: await wrap(() => z.markDone(sender)) });
        if (c === 'go') {
          return sendOr(res, () => {
            const plan = z.unsubscribePlan(sender);
            if (plan.link) return { link: plan.link };
            return ask('mail_unsubscribe', plan.summary, { sender: plan.suggestion.sender }, plan.run!, () => z.unsubDeclined(sender));
          });
        }
      }
      if (sub === 'drafts' && b) {
        const id = num(b);
        if (!c && method === 'PATCH') return send(res, 200, { draft: await wrap(async () => z.edit(id, await body())) });
        if (c === 'dismiss' && method === 'POST') return send(res, 200, { draft: await wrap(() => z.dismiss(id)) });
        if (c === 'save' && method === 'POST') return send(res, 200, { draft: await wrap(() => z.saveToMailbox(id)) });
        if (c === 'send' && method === 'POST') {
          return sendOr(res, () => {
            const plan = z.sendPlan(id);
            return ask('mail_send', plan.summary, { to: plan.draft.to, subject: plan.draft.subject }, plan.run, () => z.sendDeclined(id));
          });
        }
      }
    }

    // ---------------------------------------------------------------- W2 compare
    if (part === 'compare') {
      const cmp = compareFor(app);
      if (!sub && method === 'GET') return send(res, 200, { tables: cmp.list() });
      if (!sub && method === 'POST') return send(res, 201, { table: await wrap(async () => cmp.make(await body())) });
      if (sub === 'rows' && b) {
        const rid = num(b);
        if (!c && method === 'PATCH') return send(res, 200, { table: await wrap(async () => cmp.editRow(rid, await body())) });
        if (!c && method === 'DELETE') return send(res, 200, { table: await wrap(() => cmp.removeRow(rid)) });
        if (c === 'fill' && method === 'POST') return send(res, 200, { table: await wrap(() => cmp.fill(rid)) });
        if (c === 'watch' && method === 'POST') {
          const v = await body();
          return send(res, 200, { table: await wrap(() => cmp.watch(rid, v.below, deskChat(app))) });
        }
        if (c === 'watch' && method === 'DELETE') return send(res, 200, { table: await wrap(() => cmp.unwatch(rid)) });
      }
      if (sub && sub !== 'rows') {
        const id = num(sub);
        if (!b && method === 'GET') return send(res, 200, { table: await wrap(() => cmp.get(id)) });
        if (!b && method === 'PATCH') return send(res, 200, { table: await wrap(async () => cmp.update(id, await body())) });
        if (!b && method === 'DELETE') return send(res, 200, { ok: await wrap(() => cmp.remove(id)) });
        if (b === 'csv' && method === 'GET') {
          const t = await wrap(() => cmp.get(id));
          return file(res, Buffer.from(`﻿${tableCsv(t)}\r\n`, 'utf8'), 'text/csv; charset=utf-8', `${t.title.replace(/[^\w.-]+/g, '-').slice(0, 60) || 'compare'}.csv`);
        }
        if (b === 'rows' && method === 'POST') return send(res, 201, { table: await wrap(async () => cmp.addRow(id, await body())) });
      }
    }

    // ---------------------------------------------------------------- W3 sheets
    if (part === 'sheets') {
      const sh = sheetsFor(app);
      if (!sub && method === 'GET') return send(res, 200, { sheets: sh.list(), docs: (app.library?.list() ?? []).filter((d) => /\.(csv|tsv|xlsx|xlsm)$/i.test(d.name)).slice(0, 100).map((d) => ({ id: d.id, name: d.name })) });
      if (!sub && method === 'POST') {
        const v = await body();
        const sheet = await wrap(async () => {
          if (v.url) return sh.fromUrl(v);
          if (v.docId) return sh.fromLibrary(Number(v.docId), v);
          if (typeof v.data !== 'string') throw new WorkError(400, 'Bad request');
          return sh.fromFile({ name: v.name, bytes: Buffer.from(v.data, 'base64'), title: v.title, steps: v.steps, sheet: v.sheet });
        });
        return send(res, 201, { sheet });
      }
      if (sub) {
        const id = num(sub);
        if (!b && method === 'GET') return send(res, 200, { sheet: await wrap(() => sh.get(id, Math.min(2000, Number(q.get('rows')) || 200))) });
        if (!b && method === 'PATCH') return send(res, 200, { sheet: await wrap(async () => sh.update(id, await body())) });
        if (!b && method === 'DELETE') return send(res, 200, { ok: await wrap(() => sh.remove(id)) });
        if (b === 'refresh' && method === 'POST') return send(res, 200, { sheet: await wrap(() => sh.refresh(id)) });
        if (b === 'stats' && method === 'GET') return send(res, 200, { stats: await wrap(() => sh.stats(id)) });
        if (b === 'chart' && method === 'GET') return send(res, 200, { chart: await wrap(() => sh.chart(id, { x: q.get('x') ?? undefined, y: q.get('y') ?? undefined, fn: q.get('fn') ?? undefined })) });
        if (b === 'export' && method === 'GET') {
          const out = await wrap(() => sh.export(id, q.get('format') === 'xlsx' ? 'xlsx' : 'csv'));
          return file(res, out.bytes, out.type, out.name);
        }
      }
    }

    // ---------------------------------------------------------------- W4 agenda
    if (part === 'agenda') {
      const ag = agendasFor(app);
      if (!sub && method === 'GET') {
        let upcoming: Awaited<ReturnType<typeof ag.upcoming>> = [];
        let problem = '';
        try {
          upcoming = await ag.upcoming();
        } catch (err) {
          problem = (err as Error).message.slice(0, 200);
        }
        return send(res, 200, { upcoming, agendas: ag.list(), canSend: mailReady(app), ...(problem ? { problem } : {}) });
      }
      if (!sub && method === 'POST') {
        const v = await body();
        return send(res, 201, { agenda: await wrap(() => ag.prepare(String(v.eventId ?? ''), String(v.notes ?? ''))) });
      }
      if (sub) {
        const id = num(sub);
        if (!b && method === 'PATCH') return send(res, 200, { agenda: await wrap(async () => ag.edit(id, await body())) });
        if (b === 'keep' && method === 'POST') return send(res, 200, { agenda: await wrap(() => ag.keep(id)) });
        if (b === 'email' && method === 'POST') {
          return sendOr(res, () => {
            const plan = ag.emailPlan(id);
            return ask('agenda_send', plan.summary, { agenda: id, to: plan.agenda.attendees }, plan.run, () => undefined);
          });
        }
      }
    }

    // ---------------------------------------------------------------- W5 social
    if (part === 'social') {
      const so = socialFor(app);
      if (!sub && method === 'GET') {
        const image = await so.imageReady().catch(() => ({ ok: false as const }));
        return send(res, 200, { channels: so.channels(), posts: so.posts({ status: q.get('status') === 'all' ? 'all' : 'open' }), image });
      }
      if (sub === 'channels' && !b && method === 'POST') return send(res, 201, { channel: await wrap(async () => so.addChannel(await body())) });
      if (sub === 'channels' && b && method === 'DELETE') return send(res, 200, { ok: await wrap(() => so.removeChannel(num(b))) });
      if (sub === 'plan' && method === 'POST') return send(res, 201, { posts: await wrap(async () => so.plan(await body())) });
      if (sub === 'posts' && !b && method === 'POST') return send(res, 201, { post: await wrap(async () => so.draft(await body())) });
      if (sub === 'posts' && b) {
        const id = num(b);
        if (!c && method === 'PATCH') return send(res, 200, { post: await wrap(async () => so.edit(id, await body())) });
        if (!c && method === 'DELETE') return send(res, 200, { ok: await wrap(() => so.remove(id)) });
        if (c === 'image' && method === 'POST') {
          const v = await body();
          return send(res, 200, { post: await wrap(() => so.makeImage(id, v.prompt)) });
        }
        if (c === 'image' && method === 'PUT') {
          const bytes = await readRaw(req, 9 * 1024 * 1024);
          return send(res, 200, { post: await wrap(() => so.setImage(id, bytes)) });
        }
        if (c === 'image' && method === 'DELETE') return send(res, 200, { post: await wrap(() => so.removeImage(id)) });
        if (c === 'image' && method === 'GET') {
          const img = await wrap(() => so.image(id));
          if (!img) throw new HttpError(404, 'Not found');
          return file(res, img, img[0] === 0xff ? 'image/jpeg' : 'image/png');
        }
        if (c === 'ask' && method === 'POST') {
          const plan = await wrap(() => so.askPlan(id));
          return send(res, 200, ask('social_post', plan.summary, { post: id, channel: plan.post.channel }, plan.run, () => so.declined(id)));
        }
      }
    }

    // ---------------------------------------------------------------- W6 support
    if (part === 'support') {
      const su = supportFor(app);
      if (!sub && method === 'GET') return send(res, 200, { canSend: mailReady(app), desks: su.desks(), tickets: su.tickets({ open: q.get('all') !== '1' }), projects: codingProjects(app).map((p) => ({ id: p.id, name: p.name })), docs: (app.library?.list() ?? []).filter((d) => d.keep && d.status === 'ready').slice(0, 200).map((d) => ({ id: d.id, name: d.title || d.name })) });
      if (sub === 'desks' && !b && method === 'POST') return send(res, 201, { desk: await wrap(async () => su.save(await body())) });
      if (sub === 'desks' && b) {
        const id = num(b);
        if (!c && method === 'PATCH') return send(res, 200, { desk: await wrap(async () => su.save(await body(), id)) });
        if (!c && method === 'DELETE') return send(res, 200, { ok: await wrap(() => su.remove(id)) });
        if (c === 'try' && method === 'POST') {
          const v = await body();
          return send(res, 200, { answer: await wrap(async () => su.answer(su.desk(id), String(v.question ?? ''))) });
        }
      }
      if (sub === 'mail' && method === 'POST') return send(res, 200, { made: (await wrap(() => su.mailRound({ force: true }))).length, tickets: su.tickets() });
      if (sub === 'tickets' && b) {
        const id = num(b);
        if (c === 'close' && method === 'POST') return send(res, 200, { ticket: await wrap(() => su.close(id)) });
        if (c === 'reply' && method === 'POST') {
          const v = await body();
          return sendOr(res, () => {
            const plan = su.replyPlan(id, v.text);
            return ask('support_reply', plan.summary, { ticket: id, channel: plan.ticket.channel }, plan.run, () => su.declined(id));
          });
        }
      }
    }
    throw new HttpError(404, 'Not found');
  };
}
