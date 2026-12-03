// T208 group C item 20 (owner, 2026-12-03): "point and say". The preview pane takes a screenshot of
// her app (her testing browser, at desktop or phone width) together with a map of the page's visible
// elements; the owner draws a box or an arrow on it and types a note; it goes to her as a message in
// the chat that runs the app, with the marked picture and the element under the mark (a CSS selector,
// its tag and text), and she makes the change with her tools (which ask as usual).
import type { AppContext } from '../chat.ts';
import { en } from '../i18n.ts';
import { buildProject, herTurn, ownerName, projectChat } from './common.ts';
import { browserAddress } from '../browser.ts';
import { DESKTOP, ELEMENT_MAP, PHONE, projectPreview, withProbe } from './page-probe.ts';
import { BuildError, buildDb, clip, json, type Row } from './store.ts';
import { uploadsOf } from './common.ts';

export interface PageElement {
  sel: string;
  tag: string;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Arrow {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const area = (e: { w: number; h: number }) => Math.max(1, e.w) * Math.max(1, e.h);
const contains = (e: PageElement, x: number, y: number) => x >= e.x && x <= e.x + e.w && y >= e.y && y <= e.y + e.h;

/**
 * The elements a mark points at, best first: for an arrow, the smallest element under its head; for a
 * box, the smallest element holding its centre, then the elements mostly inside the box (largest
 * first). At most five.
 */
export function elementsAt(items: PageElement[], mark: { box?: Box; arrow?: Arrow }): PageElement[] {
  const out: PageElement[] = [];
  const add = (e: PageElement | undefined) => {
    if (e && !out.some((x) => x.sel === e.sel)) out.push(e);
  };
  const smallestAt = (x: number, y: number) => items.filter((e) => contains(e, x, y)).sort((a, b) => area(a) - area(b))[0];
  if (mark.arrow) {
    add(smallestAt(mark.arrow.x2, mark.arrow.y2));
    return out;
  }
  const b = mark.box;
  if (!b) return out;
  add(smallestAt(b.x + b.w / 2, b.y + b.h / 2));
  const inside = items
    .map((e) => {
      const ix = Math.max(0, Math.min(e.x + e.w, b.x + b.w) - Math.max(e.x, b.x));
      const iy = Math.max(0, Math.min(e.y + e.h, b.y + b.h) - Math.max(e.y, b.y));
      return { e, share: (ix * iy) / area(e) };
    })
    .filter((x) => x.share >= 0.6 && area(x.e) <= area(b) * 1.2)
    .sort((a, b2) => area(b2.e) - area(a.e));
  for (const x of inside) add(x.e);
  return out.slice(0, 5);
}

const num = (v: unknown, lo: number, hi: number): number | undefined => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : undefined;
};

/** A box or an arrow from a request, inside the picture (undefined when it is neither). */
export function cleanMark(raw: { box?: unknown; arrow?: unknown }, width: number, height: number): { box?: Box; arrow?: Arrow } | undefined {
  const b = raw.box as Record<string, unknown> | undefined;
  if (b && typeof b === 'object') {
    const x = num(b.x, 0, width);
    const y = num(b.y, 0, height);
    const w = num(b.w, 1, width);
    const h = num(b.h, 1, height);
    if (x !== undefined && y !== undefined && w !== undefined && h !== undefined && w >= 4 && h >= 4) return { box: { x, y, w: Math.min(w, width - x), h: Math.min(h, height - y) } };
  }
  const a = raw.arrow as Record<string, unknown> | undefined;
  if (a && typeof a === 'object') {
    const v = [num(a.x1, 0, width), num(a.y1, 0, height), num(a.x2, 0, width), num(a.y2, 0, height)];
    if (v.every((n) => n !== undefined)) return { arrow: { x1: v[0]!, y1: v[1]!, x2: v[2]!, y2: v[3]! } };
  }
  return undefined;
}

export interface Mark {
  id: number;
  projectId: number;
  conversationId: string | null;
  url: string;
  shot: string;
  width: number;
  height: number;
  note: string;
  state: 'drawn' | 'sent';
  createdAt: string;
}

const markOf = (r: Row): Mark => ({ id: Number(r.id), projectId: Number(r.project_id), conversationId: r.conversation_id === null ? null : String(r.conversation_id), url: String(r.url), shot: String(r.shot), width: Number(r.width), height: Number(r.height), note: r.note === null ? '' : String(r.note), state: r.state === 'sent' ? 'sent' : 'drawn', createdAt: String(r.created_at) });

/** The project a preview link belongs to (the preview pane's Point and say button knows only the link). */
export function previewProject(app: AppContext, url: string): { projectId: number; name: string } {
  const a = browserAddress(String(url ?? ''));
  const preview = a?.kind === 'preview' ? app.previews?.get(a.token) : undefined;
  const p = preview ? app.planner?.projects().find((x) => !x.builtin && x.workspace === preview.workspace) : undefined;
  if (!p) throw new BuildError(en('That preview is not part of a project. Open it from a project to point at it.'), 404);
  return { projectId: p.id, name: p.name };
}

/** A screenshot of a preview of the project, with the element map, ready to be marked. */
export async function shootMark(app: AppContext, projectId: number, url: string, o: { phone?: boolean } = {}): Promise<Mark> {
  const p = buildProject(app, projectId);
  const { preview, address } = projectPreview(app, p, url);
  const v = o.phone ? PHONE : DESKTOP;
  const got = await withProbe(app, `build-mark:${p.id}`, async (probe) => {
    await probe.viewport(v);
    const opened = await probe.open(address);
    if (opened.error) throw new BuildError(en('The preview did not open.'), 502);
    const shot = await probe.screenshot(v);
    const map = await probe.evaluate<{ w: number; h: number; items: PageElement[] }>(ELEMENT_MAP);
    return { shot, map };
  });
  let upload: string;
  try {
    upload = uploadsOf(app).saveBytes(Buffer.from(got.shot.data, 'base64')).id;
  } catch {
    throw new BuildError(en('The screenshot did not work.'), 502);
  }
  const items = (Array.isArray(got.map?.items) ? got.map.items : []).slice(0, 600).map((e) => ({ sel: clip(String(e.sel ?? ''), 300), tag: String(e.tag ?? ''), text: clip(String(e.text ?? ''), 80), x: Number(e.x) || 0, y: Number(e.y) || 0, w: Number(e.w) || 0, h: Number(e.h) || 0 }));
  const id = Number(
    buildDb(app)
      .prepare(`INSERT INTO build_marks (project_id, conversation_id, url, shot, width, height, elements, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'drawn', ?)`)
      .run(p.id, preview.conversationId, url, upload, got.shot.width, got.shot.height, JSON.stringify(items), app.now().toISOString()).lastInsertRowid,
  );
  return markOf(buildDb(app).prepare('SELECT * FROM build_marks WHERE id = ?').get(id) as Row);
}

/** The marked picture and the note go to her; she makes the change. Returns the chat it went to. */
export async function sendMark(app: AppContext, projectId: number, markId: number, body: { box?: unknown; arrow?: unknown; note?: unknown; image?: unknown }): Promise<{ conversationId: string; targets: PageElement[] }> {
  const p = buildProject(app, projectId);
  const r = buildDb(app).prepare('SELECT * FROM build_marks WHERE id = ? AND project_id = ?').get(markId, p.id) as Row | undefined;
  if (!r) throw new BuildError(en('No such mark.'), 404);
  const mark = markOf(r);
  const note = String(body.note ?? '').replace(/\r/g, '').trim().slice(0, 2000);
  if (!note) throw new BuildError(en('Write what to change.'));
  const m = cleanMark(body, mark.width, mark.height);
  if (!m) throw new BuildError(en('Draw a box or an arrow on the screenshot first.'));
  const targets = elementsAt(json<PageElement[]>(r.elements, []), m);
  let picture = mark.shot;
  if (typeof body.image === 'string' && body.image.startsWith('data:image/')) {
    try {
      picture = uploadsOf(app).save(body.image).id;
    } catch {
      /* the plain screenshot goes instead */
    }
  }
  const conversationId = mark.conversationId && app.store.getConversation(mark.conversationId) ? mark.conversationId : projectChat(app, p, `Change: ${clip(note, 60)}`);
  const where = m.arrow ? `an arrow pointing at x ${m.arrow.x2}, y ${m.arrow.y2}` : `a box at x ${m.box!.x}, y ${m.box!.y}, ${m.box!.w} by ${m.box!.h} pixels`;
  const path = mark.url.replace(/^\/preview\/[0-9a-f]{32}/i, '') || '/';
  const prompt = [
    `${ownerName(app)} pointed at something in the preview of the app (page ${path}, a ${mark.width} by ${mark.height} screenshot is attached with the mark drawn on it) and said:`,
    `"${note}"`,
    `The mark: ${where}.`,
    targets.length ? `The element under it: ${targets.map((t, i) => `${i ? 'also ' : ''}\`${t.sel}\` (<${t.tag}>${t.text ? ` "${t.text}"` : ''})`).join('; ')}.` : 'No element was found under it (maybe a background or a canvas).',
    'Find it in the code and make the change, then reload the preview to check it.',
  ].join('\n');
  buildDb(app).prepare(`UPDATE build_marks SET note = ?, target = ?, state = 'sent', conversation_id = ? WHERE id = ?`).run(note, JSON.stringify({ ...m, targets }), conversationId, markId);
  void herTurn(app, conversationId, prompt, { images: [picture] });
  return { conversationId, targets };
}
