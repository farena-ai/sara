// T208 group E (docs/DOC_PROJECTS.md): document projects (src/creating/doc-projects.ts) and learned
// formats (src/creating/doc-formats.ts). Owner only, like the project brief: household members and the
// demo get 403. :wid is the document's writing project (only one that belongs to a Planner project).
//   GET    /api/doc-projects/starters                          { starters, templates }
//   GET    /api/doc-projects/google                            { connected, docs, drive } (T209 B: the Google buttons)
//   GET    /api/doc-projects/project/:pid                      { doc | null, kind (the brief's), starters, templates }
//   POST   /api/doc-projects/project/:pid {title, outline, sections}   { doc }  start it
//   GET    /api/doc-projects/:wid                              { doc }
//   PATCH  /api/doc-projects/:wid {cite}                       { doc }
//   PATCH  /api/doc-projects/sections/:cid {stage}             { section }
//   POST   /api/doc-projects/sections/:cid/draft {ask}         { proposal }  her draft, as a suggestion
//   GET    /api/doc-projects/sections/:cid/proposals           { proposals }
//   POST   /api/doc-projects/sections/:cid/proposals {text, note}   { proposal }
//   POST   /api/doc-projects/proposals/:id/resolve {decisions, rest}   { accepted, rejected, chapter }
//   DELETE /api/doc-projects/proposals/:id
//   POST   /api/doc-projects/:wid/sources {url | libraryId | text, title}   { source }
//   DELETE /api/doc-projects/sources/:id
//   GET    /api/doc-projects/:wid/claims
//   GET    /api/doc-projects/:wid/versions · POST {label}
//   GET    /api/doc-projects/:wid/compare?from=&to=
//   POST   /api/doc-projects/:wid/redline {from, to}
//   POST   /api/doc-projects/:wid/read-as {persona, custom, chapterId}
//   GET    /api/doc-projects/:wid/check                        { issues }
//   GET    /api/doc-projects/:wid/preview                      the export's look (HTML, no scripts)
//   POST   /api/doc-projects/:wid/export {format, force, confirm}
//   POST   /api/doc-projects/:wid/slides · POST /api/doc-projects/:wid/sheet
//   GET    /api/doc-formats · POST /api/doc-formats {libraryIds, name} · DELETE /api/doc-formats/:id
import { HttpError, readJson, send, SECURITY_HEADERS } from '../http.ts';
import { DocProjectError, docProjectsFor, googleState } from '../creating/doc-projects.ts';
import { docFormatsFor, FormatError } from '../creating/doc-formats.ts';
import { writingProjectsFor } from '../creating/writing-projects.ts';
import { getBrief } from '../project-brief.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export const DOC_FAMILIES = ['doc-projects', 'doc-formats'];

const num = (v: unknown): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, 'Not found');
  return n;
};

export function createDocProjectRoutes(ctx: RouteCtx): RouteHandler {
  const { app, opts } = ctx;
  return async (req, res, method, parts) => {
    const [a, b, c, d] = parts;
    if (!DOC_FAMILIES.includes(a)) return NEXT;
    if (opts.demo || opts.member || app.member) {
      if (method !== 'GET') await readJson(req).catch(() => undefined);
      throw new HttpError(403, 'Document projects are only for the owner of this server.', { ownerOnly: true });
    }
    const body = async (): Promise<Record<string, unknown>> => {
      const x = (await readJson(req, 1024 * 1024).catch(() => null)) as Record<string, unknown> | null;
      if (!x || typeof x !== 'object' || Array.isArray(x)) throw new HttpError(400, 'Send an object.');
      return x;
    };
    const q = new URL(req.url ?? '/', 'http://x').searchParams;
    const docs = docProjectsFor(app);
    try {
      if (a === 'doc-formats') {
        const f = docFormatsFor(app);
        if (!b && method === 'GET') return send(res, 200, { formats: f.list() });
        if (!b && method === 'POST') {
          const v = await body();
          return send(res, 201, { format: await f.learn({ libraryIds: v.libraryIds, name: v.name }) });
        }
        if (b && !c && method === 'DELETE') return send(res, 200, { ok: f.remove(num(b)) });
        throw new HttpError(405, 'Method not allowed');
      }
      if (b === 'google' && !c && method === 'GET') {
        return send(res, 200, { ...googleState(app), page: 'ab-google' });
      }
      if (b === 'starters' && method === 'GET') return send(res, 200, { starters: docs.starters(), templates: docs.templateChoices() });
      if (b === 'project') {
        const pid = num(c);
        if (!app.planner?.projects(true).some((p) => p.id === pid && !p.builtin)) throw new HttpError(404, 'Project not found');
        if (method === 'GET') {
          const wid = docs.writingOf(pid);
          return send(res, 200, { doc: wid === undefined ? null : docs.overview(wid), kind: getBrief(app, pid).kind, starters: docs.starters(), templates: docs.templateChoices() });
        }
        if (method === 'POST') {
          const v = await body();
          return send(res, 200, { doc: docs.start(pid, { title: v.title as string, outline: v.outline as string, sections: v.sections }, 'owner') });
        }
        throw new HttpError(405, 'Method not allowed');
      }
      // A section (chapter) of a document.
      if (b === 'sections') {
        const cid = num(c);
        const ch = writingProjectsFor(app).chapter(cid);
        if (!ch || docs.projectOf(ch.projectId) === undefined) throw new HttpError(404, 'That section isn’t here.');
        if (!d && method === 'PATCH') return send(res, 200, { section: docs.setStage(cid, String((await body()).stage ?? '')) });
        if (d === 'draft' && method === 'POST') return send(res, 200, { proposal: await docs.draft(cid, String((await body()).ask ?? '')) });
        if (d === 'proposals' && method === 'GET') return send(res, 200, { proposals: docs.proposals(cid) });
        if (d === 'proposals' && method === 'POST') {
          const v = await body();
          return send(res, 200, { proposal: docs.propose(cid, String(v.text ?? ''), 'owner', String(v.note ?? '')) });
        }
        throw new HttpError(404, 'Not found');
      }
      if (b === 'proposals') {
        const id = num(c);
        const wid = docs.proposalWritingId(id);
        if (wid === undefined || docs.projectOf(wid) === undefined) throw new HttpError(404, 'That suggestion isn’t here any more.');
        if (d === 'resolve' && method === 'POST') {
          const v = await body();
          const r = docs.resolve(id, (v.decisions ?? {}) as Record<string, unknown>, v.rest === 'accept' ? 'accept' : 'reject');
          return send(res, 200, { accepted: r.accepted, rejected: r.rejected, chapter: r.chapter });
        }
        if (!d && method === 'DELETE') return send(res, 200, { ok: docs.dropProposal(id) });
        throw new HttpError(404, 'Not found');
      }
      if (b === 'sources' && method === 'DELETE') {
        const id = num(c);
        const wid = docs.sourceWritingId(id);
        if (wid === undefined || docs.projectOf(wid) === undefined) throw new HttpError(404, 'Not found');
        return send(res, 200, { ok: docs.removeSource(id) });
      }
      const wid = num(b);
      if (docs.projectOf(wid) === undefined || !writingProjectsFor(app).get(wid)) throw new HttpError(404, 'That document isn’t here.');
      if (!c) {
        if (method === 'GET') return send(res, 200, { doc: docs.overview(wid) });
        if (method === 'PATCH') {
          const v = await body();
          if (v.cite !== undefined) docs.setCite(wid, String(v.cite));
          return send(res, 200, { doc: docs.overview(wid) });
        }
        throw new HttpError(405, 'Method not allowed');
      }
      if (c === 'sources' && method === 'POST') {
        const v = await body();
        return send(res, 201, { source: await docs.addSource(wid, { url: v.url, libraryId: v.libraryId, text: v.text, title: v.title }) });
      }
      if (c === 'claims' && method === 'GET') return send(res, 200, docs.claims(wid));
      if (c === 'versions' && method === 'GET') return send(res, 200, { versions: docs.versions(wid) });
      if (c === 'versions' && method === 'POST') return send(res, 201, { version: docs.saveVersion(wid, String((await body()).label ?? ''), 'owner') });
      if (c === 'compare' && method === 'GET') return send(res, 200, docs.compare(wid, q.get('from') ?? '', q.get('to') || 'current'));
      if (c === 'redline' && method === 'POST') {
        const v = await body();
        return send(res, 200, docs.redline(wid, String(v.from ?? ''), String(v.to ?? '') || 'current'));
      }
      if (c === 'read-as' && method === 'POST') {
        const v = await body();
        return send(res, 200, await docs.readAs(wid, String(v.persona ?? ''), { custom: String(v.custom ?? ''), ...(v.chapterId ? { chapterId: Number(v.chapterId) } : {}) }));
      }
      if (c === 'check' && method === 'GET') return send(res, 200, { issues: docs.preflight(wid) });
      if (c === 'preview' && method === 'GET') {
        res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'self'; sandbox", 'x-frame-options': 'SAMEORIGIN', 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' });
        return void res.end(docs.preview(wid));
      }
      if (c === 'export' && method === 'POST') {
        const v = await body();
        return send(res, 200, await docs.export(wid, String(v.format ?? 'docx'), { force: v.force === true, confirm: v.confirm === true }));
      }
      if (c === 'slides' && method === 'POST') return send(res, 200, docs.deck(wid));
      if (c === 'sheet' && method === 'POST') return send(res, 200, docs.sheet(wid));
      throw new HttpError(404, 'Not found');
    } catch (err) {
      if (err instanceof DocProjectError) throw new HttpError(err.status, err.message, err.extra);
      if (err instanceof FormatError) throw new HttpError(err.status, err.message);
      throw err;
    }
  };
}
