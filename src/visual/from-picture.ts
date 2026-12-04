// T212 H item I8 (docs/VISUAL.md "From a picture"): image to code. A sketch on paper, a whiteboard photo
// or a screenshot of another app becomes a working page or app screen in the project, and "make it look
// like this" brings the live preview closer to a picture. Built on the build loop's pieces: her turn in
// the project's chat (src/build/common.ts herTurn, her tools asking as usual), her testing browser on the
// preview (src/build/page-probe.ts, previews only), the project's design system and brand kit (she is
// told to use design/tokens.css and brand/), and the picture likeness score (src/visual/pixels.ts) so
// the Build tab shows how close the preview is, before and after.
import { readFileSync } from 'node:fs';
import type { AppContext } from '../chat.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import { buildProject, herTurn, ownerName, projectChat, uploadsOf } from '../build/common.ts';
import { DESKTOP, ELEMENT_MAP, PHONE, projectPreview, withProbe } from '../build/page-probe.ts';
import { clip, json } from '../build/store.ts';
import { measure } from '../documents/images.ts';
import { getBrand } from '../imaging/brand.ts';
import { designOrDefault } from '../platform/design.ts';
import { likeness, readPicture } from './pixels.ts';
import { VisualError } from './jobs.ts';

type Row = Record<string, string | number | null>;

export const MATCH_SCHEMA = defineSchema('look-matches', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS look_matches (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '', path TEXT NOT NULL DEFAULT '', url TEXT, phone INTEGER NOT NULL DEFAULT 0,
    scores TEXT NOT NULL DEFAULT '[]', conversation_id TEXT, created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS look_matches_project ON look_matches(project_id, id);`);
});

const dbOf = (app: Pick<AppContext, 'store'>) => {
  ensureSchema(app.store.db, MATCH_SCHEMA);
  return app.store.db;
};

export interface MatchScore {
  at: string;
  /** 0-100: how alike the preview and the picture look (tone and layout). */
  score: number;
  shot: string;
}
export interface LookMatch {
  id: number;
  projectId: number;
  /** page: a new page from the picture; match: "make it look like this" on a preview. */
  kind: 'page' | 'match';
  /** The picture (an upload id). */
  target: string;
  note: string;
  path: string;
  url: string | null;
  phone: boolean;
  scores: MatchScore[];
  conversationId: string | null;
  createdAt: string;
}
const matchOf = (r: Row): LookMatch => ({ id: Number(r.id), projectId: Number(r.project_id), kind: r.kind === 'match' ? 'match' : 'page', target: String(r.target), note: String(r.note ?? ''), path: String(r.path ?? ''), url: r.url === null ? null : String(r.url), phone: Number(r.phone) === 1, scores: json<MatchScore[]>(r.scores, []), conversationId: r.conversation_id === null ? null : String(r.conversation_id), createdAt: String(r.created_at) });

export function lookMatches(app: AppContext, projectId: number, limit = 10): LookMatch[] {
  return (dbOf(app).prepare('SELECT * FROM look_matches WHERE project_id = ? ORDER BY id DESC LIMIT ?').all(projectId, limit) as Row[]).map(matchOf);
}
function matchById(app: AppContext, projectId: number, id: number): LookMatch {
  const r = dbOf(app).prepare('SELECT * FROM look_matches WHERE id = ? AND project_id = ?').get(id, projectId) as Row | undefined;
  if (!r) throw new VisualError('No such picture match.', 404);
  return matchOf(r);
}

/** The picture as an upload id: an upload as it is, or a Library picture copied into her picture store. */
export function pictureUpload(app: AppContext, src: { uploadId?: unknown; libraryId?: unknown; image?: unknown }): string {
  const uploads = uploadsOf(app);
  if (typeof src.image === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(src.image)) {
    if (src.image.length > 14 * 1024 * 1024) throw new VisualError('That picture is too big (over 10 MB).');
    return uploads.save(src.image).id;
  }
  if (src.uploadId !== undefined && src.uploadId !== null && String(src.uploadId)) {
    const id = String(src.uploadId);
    if (!/^[\w-]{1,80}$/.test(id) || !uploads.get(id)) throw new VisualError('That picture is gone; add it again.', 404);
    return id;
  }
  if (src.libraryId !== undefined && src.libraryId !== null && String(src.libraryId)) {
    const doc = app.library?.get(Number(src.libraryId));
    const bytes = doc ? app.library!.file(doc) : undefined;
    const pic = bytes ? measure(bytes) : undefined;
    if (!bytes || !pic || pic.mime === 'image/gif') throw new VisualError('That Library item is not a picture.', 404);
    return uploads.saveBytes(bytes).id;
  }
  throw new VisualError('Add a picture: a sketch, a photo of a whiteboard or a screenshot.');
}

function uploadBytes(app: AppContext, id: string): Buffer | undefined {
  const f = app.uploads?.get(id);
  try {
    return f ? readFileSync(f.path) : undefined;
  } catch {
    return undefined;
  }
}

/** What she is told about the project's look (design tokens and brand kit), one line. */
function lookLine(app: AppContext, p: Parameters<typeof getBrand>[1] & { id: number }): string {
  const d = designOrDefault(app, p.id);
  const b = getBrand(app, p);
  const parts = [`the project's design system (colours ${d.colors.primary} / ${d.colors.accent}, fonts ${d.fonts.heading} and ${d.fonts.body}${d.saved ? '; design/tokens.css in the workspace when it is written' : ''})`];
  if (b.saved) parts.push(`its brand kit "${b.name}" (logos in brand/ when written)`);
  return parts.join(' and ');
}

export interface PageAsk {
  uploadId?: string;
  libraryId?: number;
  image?: string;
  /** page (a web page) or screen (an app screen in the project's own framework). */
  what?: 'page' | 'screen';
  /** Where it goes ("about.html", "src/screens/Settings.tsx"); she picks when empty. */
  path?: string;
  note?: string;
}

/** A new page or app screen from the picture: her turn in a new chat of the project. */
export async function pageFromPicture(app: AppContext, projectId: number, a: PageAsk): Promise<{ match: LookMatch; conversationId: string }> {
  const p = buildProject(app, projectId);
  if (!p.workspace) throw new VisualError('This project has no code folder (workspace) to build in.', 409);
  const target = pictureUpload(app, a);
  const what = a.what === 'screen' ? 'screen' : 'page';
  const path = clip(String(a.path ?? '').trim().replace(/\\/g, '/'), 200);
  if (path && (path.includes('..') || path.startsWith('/'))) throw new VisualError('Give a path inside the project, like about.html or src/screens/Settings.tsx.');
  const note = clip(String(a.note ?? '').replace(/\r/g, '').trim(), 1500);
  const conversationId = projectChat(app, p, `From a picture: ${note ? clip(note, 50) : what === 'screen' ? 'an app screen' : 'a page'}`);
  const prompt = [
    `${ownerName(app)} gave you a picture (attached): a sketch, a whiteboard photo or a screenshot. Build it as a working ${what === 'screen' ? "app screen in this project's own framework and language" : 'web page'} in this project.`,
    path ? `Put it at \`${path}\`${what === 'page' ? ' and link it from the existing navigation if there is one' : ''}.` : `Pick a sensible file name and place for it in the project, the way its other ${what === 'screen' ? 'screens' : 'pages'} are made.`,
    `Read the picture carefully: the layout, the order of the parts, the headings and words, buttons, fields, lists and pictures. Hand-drawn boxes with an X are pictures; squiggly lines are text. Keep it real: buttons and links work, forms have labels, it reads well at phone width too.`,
    `Use ${lookLine(app, p)} instead of the colours in the picture, unless ${ownerName(app)} says to copy them.`,
    note ? `${ownerName(app)} added: "${note}"` : '',
    'When it is done, start or reload the preview so it can be compared with the picture.',
  ].filter(Boolean).join('\n');
  const id = Number(dbOf(app).prepare("INSERT INTO look_matches (project_id, kind, target, note, path, url, phone, scores, conversation_id, created_at) VALUES (?, 'page', ?, ?, ?, NULL, 0, '[]', ?, ?)").run(p.id, target, note, path, conversationId, app.now().toISOString()).lastInsertRowid);
  void herTurn(app, conversationId, prompt, { images: [target] });
  return { match: matchById(app, p.id, id), conversationId };
}

/** One screenshot of the preview and how alike it is to the picture. */
async function scoreNow(app: AppContext, p: ReturnType<typeof buildProject>, url: string, target: string, phone: boolean): Promise<{ score: MatchScore; elements: { sel: string; tag: string; text: string }[] }> {
  const { address } = projectPreview(app, p, url);
  const v = phone ? PHONE : DESKTOP;
  const got = await withProbe(app, `look-match:${p.id}`, async (probe) => {
    await probe.viewport(v);
    const opened = await probe.open(address);
    if (opened.error) throw new VisualError('The preview did not open.', 502);
    const shot = await probe.screenshot(v);
    const map = await probe.evaluate<{ items?: { sel: string; tag: string; text: string; w: number; h: number }[] }>(ELEMENT_MAP).catch(() => ({ items: [] }));
    return { shot, items: map?.items ?? [] };
  });
  const bytes = Buffer.from(got.shot.data, 'base64');
  const shotId = uploadsOf(app).saveBytes(bytes).id;
  const a = readPicture(bytes);
  const tb = uploadBytes(app, target);
  const b = tb ? readPicture(tb) : undefined;
  const score = a && b ? likeness(b, a) : 0;
  // The biggest parts of the page, so she knows where things are in the code.
  const elements = got.items
    .filter((e) => e && e.text)
    .sort((x, y) => y.w * y.h - x.w * x.h)
    .slice(0, 25)
    .map((e) => ({ sel: clip(String(e.sel), 160), tag: String(e.tag), text: clip(String(e.text), 60) }));
  return { score: { at: app.now().toISOString(), score, shot: shotId }, elements };
}

export interface MatchAsk extends Omit<PageAsk, 'what' | 'path'> {
  url: string;
  phone?: boolean;
}

/** "Make it look like this": the preview now, the picture, the score, and her turn to change the code. */
export async function matchLook(app: AppContext, projectId: number, a: MatchAsk): Promise<{ match: LookMatch; conversationId: string }> {
  const p = buildProject(app, projectId);
  const target = pictureUpload(app, a);
  const url = String(a.url ?? '');
  const { preview } = projectPreview(app, p, url);
  const now = await scoreNow(app, p, url, target, a.phone === true);
  const note = clip(String(a.note ?? '').replace(/\r/g, '').trim(), 1500);
  const conversationId = preview.conversationId && app.store.getConversation(preview.conversationId) ? preview.conversationId : projectChat(app, p, 'Make it look like this');
  const path = url.replace(/^\/preview\/[0-9a-f]{32}/i, '') || '/';
  const prompt = [
    `${ownerName(app)} wants the page ${path} of the app's preview to look like the picture (first attached). The second attachment is how the preview looks now (${a.phone ? 'phone' : 'desktop'} width); right now they are ${now.score}% alike.`,
    'Change the layout, spacing, sizes, colours and words in the code so the page matches the picture. Keep everything that works working (links, forms, data).',
    now.elements.length ? `The biggest parts of the page now: ${now.elements.slice(0, 15).map((e) => `\`${e.sel}\` (<${e.tag}> "${e.text}")`).join('; ')}.` : '',
    note ? `${ownerName(app)} added: "${note}"` : '',
    'Reload the preview when you are done; the Build tab measures how close it got.',
  ].filter(Boolean).join('\n');
  const id = Number(dbOf(app).prepare("INSERT INTO look_matches (project_id, kind, target, note, path, url, phone, scores, conversation_id, created_at) VALUES (?, 'match', ?, ?, ?, ?, ?, ?, ?, ?)").run(p.id, target, note, path, url, a.phone ? 1 : 0, JSON.stringify([now.score]), conversationId, app.now().toISOString()).lastInsertRowid);
  void herTurn(app, conversationId, prompt, { images: [target, now.score.shot] });
  return { match: matchById(app, p.id, id), conversationId };
}

/** Check again: a new screenshot of the preview and its score (after she changed it). */
export async function rescoreMatch(app: AppContext, projectId: number, matchId: number, url?: string): Promise<LookMatch> {
  const p = buildProject(app, projectId);
  const m = matchById(app, p.id, matchId);
  const u = String(url ?? m.url ?? '');
  if (!u) throw new VisualError('Pick the preview to compare (start one under Live preview).');
  const now = await scoreNow(app, p, u, m.target, m.phone);
  const scores = [...m.scores, now.score].slice(-10);
  dbOf(app).prepare('UPDATE look_matches SET scores = ?, url = ? WHERE id = ?').run(JSON.stringify(scores), u, m.id);
  return matchById(app, p.id, m.id);
}

export function matchText(m: LookMatch): string {
  const s = m.scores;
  const first = s[0]?.score;
  const last = s[s.length - 1]?.score;
  return `${m.kind === 'page' ? 'A page from a picture' : 'Make it look like this'}${m.path ? ` (${m.path})` : ''}: ${s.length ? (s.length > 1 ? `${first}% → ${last}% alike` : `${last}% alike`) : 'not measured yet'}.`;
}
