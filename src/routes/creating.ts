// T207 group E (docs/CREATING.md): the Create place's routes. Each person's own space (a household
// member's own store.db); never the demo. Everything she made and overnight batches are the owner's only
// (they spend the owner's picture engines); creative projects, thinking boards and writing projects
// are anyone's own.
//   GET    /api/creations?q&kind&engine&state&offset      the list (older ones picked up first), engines
//   GET    /api/creations/:id                             one, and how "Make another like this" would go
//   PATCH  /api/creations/:id {state}                     kept | favourite | discarded
//   DELETE /api/creations/:id                             off the list (the file stays where it is)
//   POST   /api/creations/:id/again                       pictures and clips: an approval card in the Creating chat;
//                                                         documents: she writes another there
//   GET    /api/batches                                   batches, what waits to be picked, the picture engine
//   POST   /api/batches/plan {creationId|prompt, count, maxUsd, maxMinutes, now}   what it would do
//   POST   /api/batches {…the same}                       saved, then the approval card
//   POST   /api/batches/:id/stop · DELETE /api/batches/:id
//   POST   /api/batches/:id/rest {state}                  keep or discard every result still to pick
//   GET/POST /api/creative · GET/DELETE /api/creative/:board · POST /api/creative/:board/pieces
//   PATCH  /api/creative/pieces/:task {stage} · POST /api/creative/pieces/:task/versions · DELETE /api/creative/versions/:id
//   GET/POST /api/thinking · GET/PATCH/DELETE /api/thinking/:id · POST /api/thinking/:id/nodes|links|turn
//   PATCH/DELETE /api/thinking/nodes/:id · DELETE /api/thinking/links/:id
//   GET/POST /api/writing-projects · GET/PATCH/DELETE /api/writing-projects/:id · POST …/:id/chapters|export
//   GET/PATCH/DELETE /api/writing-projects/chapters/:id · POST …/chapters/:id/move|notes · PATCH/DELETE …/notes/:id
import type { AppContext } from '../chat.ts';
import { HttpError, readJson, send } from '../http.ts';
import { trOwner } from '../i18n.ts';
import { againPlan, makersOf, runAgain } from '../creating/again.ts';
import { batchesFor } from '../creating/batches.ts';
import { type Creation, creationLink, creationsFor } from '../creating/creations.ts';
import { CREATIVE_KINDS, creativeFor } from '../creating/creative.ts';
import { NODE_COLORS, thinkingFor } from '../creating/thinking.ts';
import { writingProjectsFor } from '../creating/writing-projects.ts';
import { madeDocs } from '../documents/make.ts';
import { NEXT, type RouteCtx, type RouteHandler } from './context.ts';

export const CREATING_FAMILIES = ['creations', 'batches', 'creative', 'thinking', 'writing-projects'];
/** The chat her Allow cards and results for this place go to (made on first use). */
export const CREATING_CHANNEL = 'creating';

export function creatingConversation(app: AppContext): string {
  return (app.store.findChannelConversation(CREATING_CHANNEL, 'main') ?? app.store.createConversation({ title: trOwner('Creating', app.settings.get()), channel: CREATING_CHANNEL, channelKey: 'main', mode: 'chat' })).id;
}

const id = (v: unknown): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, 'Not found');
  return n;
};

/** A row as the page shows it: where to see it and open it. */
function shown(app: AppContext, c: Creation): Creation & { preview?: string; open?: string; library?: number } {
  const made = /^made:(\d+)$/.exec(c.ref);
  if (made) {
    const m = madeDocs(app).get(Number(made[1]));
    return { ...c, ...(m ? { open: `/api/library/made/${m.id}/file`, ...(m.libraryId ? { library: m.libraryId } : {}) } : {}) };
  }
  return { ...c, ...creationLink(c) };
}

export function createCreatingRoutes(ctx: RouteCtx): RouteHandler {
  const { app } = ctx;
  return async (req, res, method, parts) => {
    const [a, b, c, d] = parts;
    if (!CREATING_FAMILIES.includes(a)) return NEXT;
    if (ctx.opts.demo) {
      if (method !== 'GET') await readJson(req).catch(() => undefined);
      throw new HttpError(403, 'Not on the demo.');
    }
    const body = async (): Promise<Record<string, unknown>> => {
      const x = (await readJson(req, 1024 * 1024).catch(() => null)) as Record<string, unknown> | null;
      if (!x || typeof x !== 'object' || Array.isArray(x)) throw new HttpError(400, 'Send an object.');
      return x;
    };
    const ownerOnly = () => {
      if (ctx.opts.member) throw new HttpError(403, 'Only the owner of this server can use this.');
    };
    try {
      if (a === 'creations') return await creations(b, c);
      if (a === 'batches') return await batches(b, c);
      if (a === 'creative') return await creative(b, c, d);
      if (a === 'thinking') return await thinking(b, c, d);
      if (a === 'writing-projects') return await writing(b, c, d);
      return NEXT;
    } catch (err) {
      if (err instanceof HttpError) throw err;
      const status = (err as { status?: number }).status;
      if (typeof status === 'number') throw new HttpError(status, (err as Error).message);
      throw err;
    }

    async function creations(b?: string, c?: string) {
      ownerOnly();
      const store = creationsFor(app);
      if (!b && method === 'GET') {
        store.sync(app);
        const q = new URL(req.url ?? '/', 'http://x').searchParams;
        const r = store.list({ q: q.get('q') ?? '', kind: q.get('kind') ?? '', engine: q.get('engine') ?? '', state: q.get('state') ?? '', offset: Number(q.get('offset') ?? 0) });
        return send(res, 200, { items: r.items.map((x) => shown(app, x)), total: r.total, engines: store.engines() });
      }
      const cr = store.get(id(b));
      if (!cr) throw new HttpError(404, 'That one isn’t in Everything she made any more.');
      if (!c && method === 'GET') {
        let again: Record<string, unknown>;
        try {
          const p = againPlan(app, cr);
          again = { ok: true, way: p.way, summary: p.summary, usd: p.usd, gpu: p.gpu };
        } catch (err) {
          again = { ok: false, why: (err as Error).message };
        }
        return send(res, 200, { item: shown(app, cr), again });
      }
      if (!c && method === 'PATCH') {
        const x = await body();
        if (!['kept', 'favourite', 'discarded'].includes(String(x.state))) throw new HttpError(400, 'Pick keep, favourite or discard.');
        return send(res, 200, { item: shown(app, store.setState(cr.id, x.state as 'kept')!) });
      }
      if (!c && method === 'DELETE') return send(res, 200, { ok: store.remove(cr.id) });
      if (c === 'again' && method === 'POST') {
        await readJson(req).catch(() => undefined);
        const p = againPlan(app, cr);
        const conv = creatingConversation(app);
        if (p.way === 'document') {
          void ctx.runBackground(conv, `Write another document like “${cr.title}” (made document ${cr.ref.replace('made:', '#')}): the same kind, length and format, with new words. Use make_document.`).catch(() => {});
          return send(res, 200, { started: true, conversationId: conv });
        }
        try {
          ctx.requestApproval(conv, 'make_another', p.summary, { id: cr.id }, async () => {
            const { made } = await runAgain(app, cr);
            return `Made #${made.id} like #${cr.id}: it is in Create → Everything she made.`;
          });
        } catch (err) {
          throw new HttpError(409, (err as Error).message);
        }
        return send(res, 200, { asked: true, conversationId: conv });
      }
      throw new HttpError(405, 'Method not allowed');
    }

    async function batches(b?: string, c?: string) {
      ownerOnly();
      const bs = batchesFor(app);
      const draft = (x: Record<string, unknown>) => ({ creationId: x.creationId ? Number(x.creationId) : null, prompt: typeof x.prompt === 'string' ? x.prompt : '', count: Number(x.count), maxUsd: x.maxUsd === undefined || x.maxUsd === null || x.maxUsd === '' ? undefined : Number(x.maxUsd), maxMinutes: x.maxMinutes === undefined || x.maxMinutes === '' ? undefined : Number(x.maxMinutes), now: x.now === true });
      if (!b && method === 'GET') {
        const info = makersOf(app).picture?.info();
        const pick = bs.toPick().map((p) => ({ batch: p.batch, items: p.items.map((x) => shown(app, x)) }));
        return send(res, 200, { batches: bs.list(), pick, engine: info ?? null });
      }
      if (b === 'plan' && method === 'POST') {
        const p = bs.plan(draft(await body()));
        return send(res, 200, { summary: p.summary, usd: p.usd, gpu: p.gpu, maxUsd: p.draft.maxUsd, maxMinutes: p.draft.maxMinutes });
      }
      if (!b && method === 'POST') {
        const x = draft(await body());
        const conv = creatingConversation(app);
        const p = bs.plan(x);
        const batch = bs.create(x, { approved: false, conversationId: conv });
        try {
          ctx.requestApproval(conv, 'overnight_batch', p.summary, { batch: batch.id }, async () => {
            bs.decide(batch.id, true);
            return `Batch #${batch.id} is set: ${p.summary}.`;
          }, (r) => {
            if (!r.ok) bs.decide(batch.id, false);
          });
        } catch (err) {
          bs.remove(batch.id);
          throw new HttpError(409, (err as Error).message);
        }
        return send(res, 200, { batch: bs.get(batch.id), conversationId: conv });
      }
      const bt = bs.get(id(b));
      if (!bt) throw new HttpError(404, 'That batch isn’t here.');
      if (c === 'stop' && method === 'POST') return send(res, 200, { batch: bs.stop(bt.id) });
      if (!c && method === 'DELETE') return send(res, 200, { ok: bs.remove(bt.id) });
      if (c === 'rest' && method === 'POST') {
        const x = await body();
        const state = x.state === 'discarded' ? 'discarded' : 'kept';
        const store = creationsFor(app);
        const items = store.list({ batchId: bt.id, state: 'pick', limit: 200 }).items;
        for (const it of items) store.setState(it.id, state);
        return send(res, 200, { changed: items.length });
      }
      throw new HttpError(405, 'Method not allowed');
    }

    async function creative(b?: string, c?: string, d?: string) {
      const s = creativeFor(app);
      if (!b) {
        if (method === 'GET') return send(res, 200, { projects: s.list(), kinds: CREATIVE_KINDS });
        if (method === 'POST') {
          const x = await body();
          return send(res, 200, { project: s.create(String(x.name ?? ''), String(x.kind ?? '')) });
        }
        throw new HttpError(405, 'Method not allowed');
      }
      if (b === 'pieces') {
        const task = id(c);
        if (!d && method === 'PATCH') return send(res, 200, { piece: s.move(task, String((await body()).stage ?? '')) });
        if (d === 'versions' && method === 'POST') {
          const x = await body();
          return send(res, 200, { version: s.addVersion(task, { creationId: x.creationId ? Number(x.creationId) : undefined, libraryId: x.libraryId ? Number(x.libraryId) : undefined, note: typeof x.note === 'string' ? x.note : '' }) });
        }
        throw new HttpError(405, 'Method not allowed');
      }
      if (b === 'versions' && method === 'DELETE') return send(res, 200, { ok: s.removeVersion(id(c)) });
      const board = id(b);
      if (!c && method === 'GET') return send(res, 200, s.view(board));
      if (!c && method === 'DELETE') {
        const q = new URL(req.url ?? '/', 'http://x').searchParams;
        return send(res, 200, { ok: s.remove(board, { board: q.get('board') === '1' }) });
      }
      if (c === 'pieces' && method === 'POST') {
        const x = await body();
        return send(res, 200, { piece: s.addPiece(board, String(x.title ?? ''), String(x.stage ?? 'idea')) });
      }
      throw new HttpError(405, 'Method not allowed');
    }

    async function thinking(b?: string, c?: string, d?: string) {
      const s = thinkingFor(app);
      if (!b) {
        if (method === 'GET') return send(res, 200, { boards: s.boards(), colors: NODE_COLORS });
        if (method === 'POST') {
          const x = await body();
          return send(res, 200, s.create(String(x.title ?? ''), x.idea == null ? undefined : String(x.idea)));
        }
        throw new HttpError(405, 'Method not allowed');
      }
      if (b === 'nodes') {
        const n = id(c);
        if (method === 'PATCH') {
          const x = await body();
          return send(res, 200, { node: s.updateNode(n, { text: typeof x.text === 'string' ? x.text : undefined, note: typeof x.note === 'string' ? x.note : undefined, x: x.x === undefined ? undefined : Number(x.x), y: x.y === undefined ? undefined : Number(x.y), color: typeof x.color === 'string' ? x.color : undefined }) });
        }
        if (method === 'DELETE') return send(res, 200, { ok: s.removeNode(n) });
        throw new HttpError(405, 'Method not allowed');
      }
      if (b === 'links' && method === 'DELETE') return send(res, 200, { ok: s.unlink(id(c)) });
      const board = id(b);
      if (!c && method === 'GET') return send(res, 200, s.view(board));
      if (!c && method === 'PATCH') return send(res, 200, { board: s.rename(board, String((await body()).title ?? '')) });
      if (!c && method === 'DELETE') return send(res, 200, { ok: s.remove(board) });
      if (c === 'nodes' && method === 'POST') {
        const x = await body();
        return send(res, 200, { node: s.addNode(board, { text: String(x.text ?? ''), note: typeof x.note === 'string' ? x.note : '', x: x.x === undefined ? undefined : Number(x.x), y: x.y === undefined ? undefined : Number(x.y), color: typeof x.color === 'string' ? x.color : undefined, near: x.near ? Number(x.near) : undefined }) });
      }
      if (c === 'links' && method === 'POST') {
        const x = await body();
        return send(res, 200, { link: s.link(board, Number(x.from), Number(x.to), typeof x.label === 'string' ? x.label : '') });
      }
      if (c === 'turn' && method === 'POST') return send(res, 200, s.turnInto(board, String((await body()).into ?? '')));
      throw new HttpError(405, 'Method not allowed');
    }

    async function writing(b?: string, c?: string, d?: string) {
      const s = writingProjectsFor(app);
      if (!b) {
        if (method === 'GET') return send(res, 200, { projects: s.list() });
        if (method === 'POST') {
          const x = await body();
          return send(res, 200, { project: s.create({ title: String(x.title ?? ''), goalWords: x.goalWords === undefined ? undefined : Number(x.goalWords), dailyWords: x.dailyWords === undefined ? undefined : Number(x.dailyWords), due: typeof x.due === 'string' ? x.due : null }) });
        }
        throw new HttpError(405, 'Method not allowed');
      }
      if (b === 'chapters') {
        const ch = id(c);
        if (!d && method === 'GET') {
          const one = s.chapter(ch);
          if (!one) throw new HttpError(404, 'That chapter isn’t here.');
          // T208: a note a review reader left (docs/DOC_PROJECTS.md "Read it as…") says which reader.
          const persona = ctx.opts.member || app.member ? {} : (await import('../creating/doc-projects.ts')).docProjectsFor(app).personaNotes(one.projectId);
          return send(res, 200, { chapter: one, notes: s.notes(ch, { all: true }).map((n) => (persona[n.id] ? { ...n, persona: persona[n.id] } : n)) });
        }
        if (!d && method === 'PATCH') {
          const x = await body();
          const chapter = s.saveChapter(ch, { title: typeof x.title === 'string' ? x.title : undefined, outline: typeof x.outline === 'string' ? x.outline : undefined, text: typeof x.text === 'string' ? x.text : undefined });
          return send(res, 200, { chapter: { ...chapter, text: undefined }, progress: s.progress(chapter.projectId) });
        }
        if (!d && method === 'DELETE') return send(res, 200, { ok: s.removeChapter(ch) });
        if (d === 'move' && method === 'POST') return send(res, 200, { chapters: s.moveChapter(ch, (await body()).dir === 'up' ? 'up' : 'down').map((x) => ({ ...x, text: undefined })) });
        if (d === 'notes' && method === 'POST') {
          const x = await body();
          return send(res, 200, { note: s.addNote(ch, { text: String(x.text ?? ''), quote: typeof x.quote === 'string' ? x.quote : '' }, 'me') });
        }
        throw new HttpError(405, 'Method not allowed');
      }
      if (b === 'notes') {
        const n = id(c);
        if (method === 'PATCH') return send(res, 200, { ok: s.setNoteDone(n, (await body()).done === true) });
        if (method === 'DELETE') return send(res, 200, { ok: s.removeNote(n) });
        throw new HttpError(405, 'Method not allowed');
      }
      const pid = id(b);
      if (!c && method === 'GET') {
        const project = s.get(pid);
        if (!project) throw new HttpError(404, 'That writing project isn’t here.');
        const chapters = s.chapters(pid).map((x) => ({ ...x, text: undefined, notes: s.notes(x.id).length }));
        // T208: the Planner project whose document this is (the page then shows the document tools).
        const docOf = ctx.opts.member || app.member ? undefined : (await import('../creating/doc-projects.ts')).docProjectsFor(app).projectOf(pid);
        return send(res, 200, { project, chapters, progress: s.progress(pid), ...(docOf !== undefined ? { docOf } : {}) });
      }
      if (!c && method === 'PATCH') {
        const x = await body();
        return send(res, 200, { project: s.update(pid, { title: typeof x.title === 'string' ? x.title : undefined, goalWords: x.goalWords === undefined ? undefined : Number(x.goalWords), dailyWords: x.dailyWords === undefined ? undefined : Number(x.dailyWords), due: x.due === undefined ? undefined : typeof x.due === 'string' && x.due ? x.due : null }) });
      }
      if (!c && method === 'DELETE') return send(res, 200, { ok: s.remove(pid) });
      if (c === 'chapters' && method === 'POST') {
        const x = await body();
        return send(res, 200, { chapter: s.addChapter(pid, { title: typeof x.title === 'string' ? x.title : '', after: x.after ? Number(x.after) : undefined }) });
      }
      if (c === 'export' && method === 'POST') return send(res, 200, await s.export(pid, String((await body()).format ?? '')));
      throw new HttpError(405, 'Method not allowed');
    }
  };
}
