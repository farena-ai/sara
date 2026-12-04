// T212 P5: /api/code-projects/lessons (owner only, like the rest of code-projects; members get 403
// from the household gate). GET ?workspace&path → {lessons}; POST {workspace, path, kind, text, fix?};
// PATCH /:id {kind?, text?, fix?, pinned?}; DELETE /:id.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpError, readJson, send, validWorkspace } from '../http.ts';
import { LessonError, type ProjectLessons } from '../project-lessons.ts';

const asHttp = (err: unknown): never => {
  if (err instanceof LessonError) throw new HttpError(err.status, err.message);
  throw err;
};
const cleanPath = (v: unknown): string => {
  const p = String(v ?? '.').trim().replace(/\/+$/, '') || '.';
  if (p.length > 200 || p.split('/').includes('..')) throw new HttpError(400, 'Bad request');
  return p;
};

export async function projectLessonsRoute(lessons: ProjectLessons, req: IncomingMessage, res: ServerResponse, method: string, id: string | undefined, url: URL): Promise<void> {
  try {
    if (!id && method === 'GET') {
      const ws = validWorkspace(url.searchParams.get('workspace') ?? 'main');
      return send(res, 200, { lessons: lessons.list(ws, cleanPath(url.searchParams.get('path'))) });
    }
    if (!id && method === 'POST') {
      const body = await readJson(req);
      const ws = validWorkspace(String(body.workspace ?? 'main'));
      return send(res, 200, lessons.add(ws, cleanPath(body.path), { kind: body.kind, text: body.text, fix: body.fix }, 'owner'));
    }
    const n = Number(id);
    if (!Number.isInteger(n) || n < 1) throw new HttpError(404, 'Not found');
    if (method === 'PATCH') return send(res, 200, { lesson: lessons.update(n, await readJson(req)) });
    if (method === 'DELETE') return send(res, 200, { deleted: lessons.remove(n) });
    throw new HttpError(405, 'Method not allowed');
  } catch (err) {
    asHttp(err);
  }
}
