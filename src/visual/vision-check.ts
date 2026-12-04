// T212 H item I10 (docs/VISUAL.md "Vision check"): after each build she looks at the running app's
// screenshots to catch broken layouts (visual regression on the Build tab).
//   1  the build loop (src/build/card-loop.ts) passes its checks and has a preview: this runs on its own
//      (or the owner presses Check now on the Build tab)
//   2  each page of the list ("/" unless he adds more) is opened in her testing browser (src/build/
//      page-probe.ts: previews only, the web off) at desktop and phone width; a screenshot and a layout
//      read: sideways scrolling, things past the right edge, words on top of each other, cut-off text,
//      broken pictures, an empty page
//   3  the screenshot is compared with the approved baseline, pixel by pixel (src/visual/pixels.ts):
//      the share that changed and boxes around where; the first run of a page becomes its baseline
//   4  when something changed or looks broken and a model that sees pictures is set, she looks at the
//      baseline, the new screenshot and the marked changes and says in two or three sentences whether
//      the layout is broken (never her full turn: nothing is changed by this)
// The owner then accepts the new look as the baseline, or presses Fix it (her turn in the project's
// chat with the pictures, her tools asking as usual). CPU only; the comparison is capped and time-limited.
import { readFileSync } from 'node:fs';
import type { AppContext } from '../chat.ts';
import { resolveChain } from '../chat.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import { buildProject, herTurn, ownerName, projectChat, uploadsOf } from '../build/common.ts';
import { DESKTOP, PHONE, projectPreview, withProbe, type Viewport } from '../build/page-probe.ts';
import { BuildError, clip, json } from '../build/store.ts';
import { seesPictures } from '../providers/types.ts';
import type { Conversation } from '../store.ts';
import { Deadline, pixelDiff, pngOf, readPicture, type DiffBox } from './pixels.ts';
import { visualPrefs } from './prefs.ts';
import { VisualError } from './jobs.ts';

export const VISION_LIMITS = { pages: 5, keep: 40, diffMs: 20_000 } as const;
export type ViewName = 'desktop' | 'phone';
const VIEWS: Record<ViewName, Viewport> = { desktop: DESKTOP, phone: PHONE };

type Row = Record<string, string | number | null>;

export const VISION_SCHEMA = defineSchema('vision-check', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS vision_baselines (
    project_id INTEGER NOT NULL, page TEXT NOT NULL, view TEXT NOT NULL, shot TEXT NOT NULL,
    width INTEGER NOT NULL, height INTEGER NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (project_id, page, view)
  );
  CREATE TABLE IF NOT EXISTS vision_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, run INTEGER NOT NULL, build_id INTEGER,
    url TEXT NOT NULL, page TEXT NOT NULL, view TEXT NOT NULL, shot TEXT NOT NULL, baseline TEXT, diff TEXT,
    percent REAL, boxes TEXT NOT NULL DEFAULT '[]', layout TEXT NOT NULL DEFAULT '[]', state TEXT NOT NULL,
    look TEXT, conversation_id TEXT, created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS vision_checks_project ON vision_checks(project_id, run);
  CREATE TABLE IF NOT EXISTS vision_pages (project_id INTEGER PRIMARY KEY, pages TEXT NOT NULL);`);
});

const dbOf = (app: Pick<AppContext, 'store'>) => {
  ensureSchema(app.store.db, VISION_SCHEMA);
  return app.store.db;
};

/** What the page tells about its layout (read by LAYOUT_SCRIPT). */
export interface LayoutIssue {
  rule: 'sideways' | 'offscreen' | 'overlap' | 'clipped' | 'image' | 'blank';
  sel?: string;
  text?: string;
}

export const LAYOUT_SCRIPT = `/*sara:layout*/(() => {
  const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s);
  const sel = (el) => { const parts = []; for (let e = el, i = 0; e && e.nodeType === 1 && i < 4; e = e.parentElement, i++) { if (e.id) { parts.unshift('#' + esc(e.id)); break; } let p = e.tagName.toLowerCase(); const c = [...e.classList].filter((x) => /^[A-Za-z_][\\w-]*$/.test(x)).slice(0, 2); if (c.length) p += '.' + c.join('.'); const sib = e.parentElement ? [...e.parentElement.children].filter((x) => x.tagName === e.tagName) : []; if (sib.length > 1) p += ':nth-of-type(' + (sib.indexOf(e) + 1) + ')'; parts.unshift(p); } return parts.join(' > '); };
  const shown = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0; };
  const out = [];
  const vw = innerWidth;
  const sw = document.documentElement.scrollWidth;
  if (sw > vw + 2) out.push({ rule: 'sideways', text: String(sw - vw) });
  const all = document.body ? [...document.body.querySelectorAll('*')].slice(0, 3000) : [];
  for (const el of all) {
    if (out.length > 40) break;
    if (!shown(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right > vw + 4 && r.width < vw * 2 && getComputedStyle(el).position !== 'fixed' && !el.closest('[style*="overflow"]')) out.push({ rule: 'offscreen', sel: sel(el) });
    if (el.tagName === 'IMG' && el.complete && !el.naturalWidth) out.push({ rule: 'image', sel: sel(el) });
    const st = getComputedStyle(el);
    if ((st.overflow === 'hidden' || st.textOverflow === 'clip') && el.scrollWidth > el.clientWidth + 2 && (el.innerText || '').trim() && el.children.length === 0) out.push({ rule: 'clipped', sel: sel(el), text: el.innerText.trim().slice(0, 60) });
  }
  // Words on top of each other: leaf text boxes that cross by more than a third of the smaller one.
  const texts = all.filter((el) => el.children.length === 0 && (el.innerText || '').trim() && shown(el)).slice(0, 300).map((el) => ({ el, r: el.getBoundingClientRect() }));
  let overlaps = 0;
  for (let i = 0; i < texts.length && overlaps < 8; i++) for (let j = i + 1; j < texts.length && overlaps < 8; j++) {
    const a = texts[i].r, b = texts[j].r;
    const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const small = Math.min(a.width * a.height, b.width * b.height);
    if (small > 20 && ix * iy > small / 3 && !texts[i].el.contains(texts[j].el) && !texts[j].el.contains(texts[i].el)) { overlaps++; out.push({ rule: 'overlap', sel: sel(texts[i].el), text: (texts[i].el.innerText || '').trim().slice(0, 40) + ' / ' + (texts[j].el.innerText || '').trim().slice(0, 40) }); }
  }
  const body = document.body ? document.body.getBoundingClientRect() : { height: 0 };
  if (!texts.length && !document.querySelector('img,svg,canvas,video') || body.height < 20) out.push({ rule: 'blank' });
  return out;
})()`;

export const ISSUE_TEXT: Record<LayoutIssue['rule'], string> = {
  sideways: 'The page scrolls sideways ({n} px wider than the screen).',
  offscreen: 'Something sticks out past the right edge.',
  overlap: 'Words sit on top of each other.',
  clipped: 'Text is cut off.',
  image: 'A picture did not load.',
  blank: 'The page looks empty.',
};

export interface VisionCheck {
  id: number;
  run: number;
  buildId: number | null;
  url: string;
  page: string;
  view: ViewName;
  shot: string;
  baseline: string | null;
  diff: string | null;
  percent: number | null;
  boxes: DiffBox[];
  layout: LayoutIssue[];
  /** baseline: the first look (now the baseline); same; changed: more than the line moved; broken: layout problems. */
  state: 'baseline' | 'same' | 'changed' | 'broken' | 'failed';
  look: string | null;
  conversationId: string | null;
  createdAt: string;
}

const checkOf = (r: Row): VisionCheck => ({
  id: Number(r.id),
  run: Number(r.run),
  buildId: r.build_id === null ? null : Number(r.build_id),
  url: String(r.url),
  page: String(r.page),
  view: r.view === 'phone' ? 'phone' : 'desktop',
  shot: String(r.shot),
  baseline: r.baseline === null ? null : String(r.baseline),
  diff: r.diff === null ? null : String(r.diff),
  percent: r.percent === null ? null : Number(r.percent),
  boxes: json<DiffBox[]>(r.boxes, []),
  layout: json<LayoutIssue[]>(r.layout, []),
  state: (['baseline', 'same', 'changed', 'broken', 'failed'].includes(String(r.state)) ? r.state : 'failed') as VisionCheck['state'],
  look: r.look === null ? null : String(r.look),
  conversationId: r.conversation_id === null ? null : String(r.conversation_id),
  createdAt: String(r.created_at),
});

/** The pages checked for a project (paths under the preview), "/" by default. */
export function visionPages(app: AppContext, projectId: number): string[] {
  const r = dbOf(app).prepare('SELECT pages FROM vision_pages WHERE project_id = ?').get(projectId) as Row | undefined;
  const list = json<string[]>(r?.pages, ['/']);
  return list.length ? list : ['/'];
}

/** Sets the pages ("/", "/about", "/shop?x=1"); at most five, each a path inside the preview. */
export function setVisionPages(app: AppContext, projectId: number, pages: unknown): string[] {
  const raw = Array.isArray(pages) ? pages : String(pages ?? '').split(/[\n,]+/);
  const clean = [...new Set(raw.map((p) => String(p).trim()).filter(Boolean).map((p) => (p.startsWith('/') ? p : `/${p}`)))].filter((p) => /^\/[\w\-./?=&%#~]*$/.test(p) && !p.includes('..') && p.length <= 200).slice(0, VISION_LIMITS.pages);
  if (!clean.length) clean.push('/');
  dbOf(app).prepare('INSERT INTO vision_pages (project_id, pages) VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET pages = excluded.pages').run(projectId, JSON.stringify(clean));
  return clean;
}

/** The latest run of checks of a project (one row per page and width), and the baselines kept. */
export function latestVision(app: AppContext, projectId: number): { run: number; checks: VisionCheck[]; pages: string[]; baselines: number } {
  const d = dbOf(app);
  const last = d.prepare('SELECT MAX(run) AS run FROM vision_checks WHERE project_id = ?').get(projectId) as Row;
  const run = Number(last?.run ?? 0);
  const checks = run ? (d.prepare('SELECT * FROM vision_checks WHERE project_id = ? AND run = ? ORDER BY page, view').all(projectId, run) as Row[]).map(checkOf) : [];
  const baselines = Number((d.prepare('SELECT COUNT(*) AS n FROM vision_baselines WHERE project_id = ?').get(projectId) as Row).n);
  return { run, checks, pages: visionPages(app, projectId), baselines };
}

/** Test seam: how she looks at the pictures (a model that sees pictures; tests put a stand-in here). */
export const visionDeps = {
  look: async (app: AppContext, images: Buffer[], prompt: string): Promise<string | null> => herLook(app, images, prompt),
};

const conv = { id: '', title: '', providerId: null, model: null, workspace: 'main', mode: 'chat', private: false, channel: 'web', channelKey: null, partner: null, projectId: null, archivedAt: null, tags: [], createdAt: '', updatedAt: '' } as unknown as Conversation;

/** Her short look with the first model of "Looking at pictures" that can see. Null when none can. */
async function herLook(app: AppContext, images: Buffer[], prompt: string): Promise<string | null> {
  let chain: ReturnType<typeof resolveChain> = [];
  try {
    chain = resolveChain(app, conv, 'vision');
  } catch {
    return null;
  }
  const pick = chain.find((c) => seesPictures(c.provider.config));
  if (!pick) return null;
  let out = '';
  try {
    for await (const ev of pick.provider.stream({ model: pick.model, messages: [{ role: 'user', content: prompt, images: images.map((b) => ({ mime: 'image/png', data: b.toString('base64') })) }], temperature: 0, maxTokens: 400, reasoning: 'none', signal: AbortSignal.timeout(120_000) })) {
      if (ev.type === 'text') out += ev.text;
      if (out.length > 2000) break;
    }
  } catch {
    return null;
  }
  return out.trim().slice(0, 1200) || null;
}

/**
 * Runs the check on a preview of the project: every page at desktop and phone width, compared with its
 * baseline. Returns the run. `buildId`: the build it followed (the Build tab says so).
 */
export async function runVision(app: AppContext, projectId: number, url: string, o: { buildId?: number; look?: boolean } = {}): Promise<{ run: number; checks: VisionCheck[]; pages: string[]; baselines: number }> {
  const p = buildProject(app, projectId);
  const { address } = projectPreview(app, p, url);
  const pages = visionPages(app, p.id);
  const d = dbOf(app);
  const run = Number((d.prepare('SELECT COALESCE(MAX(run), 0) + 1 AS n FROM vision_checks WHERE project_id = ?').get(p.id) as Row).n);
  const prefs = visualPrefs(app);
  const base = address.replace(/[?#].*$/, '').replace(/\/?$/, '/');
  const shots = await withProbe(app, `vision:${p.id}`, async (probe) => {
    const got: { page: string; view: ViewName; data?: Buffer; layout: LayoutIssue[]; error?: string }[] = [];
    for (const view of ['desktop', 'phone'] as ViewName[]) {
      await probe.viewport(VIEWS[view]);
      for (const page of pages) {
        try {
          const opened = await probe.open(new URL(page.replace(/^\//, ''), base).toString());
          if (opened.error) {
            got.push({ page, view, layout: [], error: 'The page did not open.' });
            continue;
          }
          const shot = await probe.screenshot(VIEWS[view]);
          const layout = await probe.evaluate<LayoutIssue[]>(LAYOUT_SCRIPT).catch(() => [] as LayoutIssue[]);
          got.push({ page, view, data: Buffer.from(shot.data, 'base64'), layout: Array.isArray(layout) ? layout.slice(0, 40) : [] });
        } catch (err) {
          got.push({ page, view, layout: [], error: (err as Error).message.slice(0, 200) });
        }
      }
    }
    return got;
  });
  const uploads = uploadsOf(app);
  const now = app.now().toISOString();
  for (const s of shots) {
    if (!s.data) {
      d.prepare("INSERT INTO vision_checks (project_id, run, build_id, url, page, view, shot, layout, state, look, created_at) VALUES (?, ?, ?, ?, ?, ?, '', '[]', 'failed', ?, ?)").run(p.id, run, o.buildId ?? null, url, s.page, s.view, s.error ?? null, now);
      continue;
    }
    const shotId = uploads.saveBytes(s.data).id;
    const bl = d.prepare('SELECT * FROM vision_baselines WHERE project_id = ? AND page = ? AND view = ?').get(p.id, s.page, s.view) as Row | undefined;
    const layout = cleanIssues(s.layout);
    let state: VisionCheck['state'];
    let diffId: string | null = null;
    let percent: number | null = null;
    let boxes: DiffBox[] = [];
    if (!bl) {
      d.prepare('INSERT INTO vision_baselines (project_id, page, view, shot, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(p.id, s.page, s.view, shotId, 0, 0, now);
      state = layout.length ? 'broken' : 'baseline';
    } else {
      const before = readUpload(app, String(bl.shot));
      const after = readPicture(s.data);
      if (before && after) {
        try {
          const r = pixelDiff(before, after, { dl: new Deadline(VISION_LIMITS.diffMs, 'Comparing the screenshots') });
          percent = r.percent;
          boxes = r.boxes;
          if (r.percent > 0) diffId = uploads.saveBytes(pngOf(r.image)).id;
        } catch {
          percent = null;
        }
      }
      state = layout.length ? 'broken' : percent !== null && percent > prefs.diffPercent ? 'changed' : 'same';
    }
    d.prepare('INSERT INTO vision_checks (project_id, run, build_id, url, page, view, shot, baseline, diff, percent, boxes, layout, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(p.id, run, o.buildId ?? null, url, s.page, s.view, shotId, bl ? String(bl.shot) : null, diffId, percent, JSON.stringify(boxes), JSON.stringify(layout), state, now);
  }
  // Only the latest runs are kept.
  d.prepare('DELETE FROM vision_checks WHERE project_id = ? AND run <= ?').run(p.id, run - 8);
  const out = latestVision(app, p.id);
  // Her look, when something changed or looks broken.
  if (o.look !== false) {
    for (const c of out.checks.filter((x) => x.state === 'changed' || x.state === 'broken').slice(0, 2)) {
      const pics = [c.baseline, c.shot, c.diff].filter((x): x is string => Boolean(x)).map((id) => uploadBytes(app, id)).filter((b): b is Buffer => Boolean(b));
      const said = await visionDeps.look(app, pics, lookPrompt(c)).catch(() => null);
      if (said) d.prepare('UPDATE vision_checks SET look = ? WHERE id = ?').run(said, c.id);
    }
  }
  return latestVision(app, p.id);
}

export function cleanIssues(raw: unknown): LayoutIssue[] {
  if (!Array.isArray(raw)) return [];
  const rules = new Set(Object.keys(ISSUE_TEXT));
  return raw
    .filter((x) => x && rules.has(String((x as LayoutIssue).rule)))
    .map((x) => {
      const i = x as LayoutIssue;
      return { rule: i.rule, ...(i.sel ? { sel: clip(String(i.sel), 200) } : {}), ...(i.text ? { text: clip(String(i.text), 100) } : {}) };
    })
    .slice(0, 20);
}

export function issueText(i: LayoutIssue): string {
  return ISSUE_TEXT[i.rule].replace('{n}', String(Number(i.text) || 0));
}

function lookPrompt(c: VisionCheck): string {
  const pics = [c.baseline ? 'the approved baseline screenshot' : '', 'the new screenshot', c.diff ? 'the new one with the changed pixels in red' : ''].filter(Boolean);
  return [
    `These are screenshots of an app's page "${c.page}" at ${c.view} width after a build: ${pics.join(', then ')}.`,
    c.percent !== null ? `${c.percent}% of the pixels changed.` : '',
    c.layout.length ? `The page itself reported: ${c.layout.map(issueText).join(' ')}` : '',
    'Look only at the layout. In two or three short sentences: is anything broken (overlapping, cut off, misaligned, missing, sideways scrolling, unreadable), or is the change fine? Start with "Broken:" or "Looks fine:".',
  ].filter(Boolean).join('\n');
}

function uploadBytes(app: AppContext, id: string): Buffer | undefined {
  try {
    const f = app.uploads?.get(id);
    return f ? readFileSync(f.path) : undefined;
  } catch {
    return undefined;
  }
}
function readUpload(app: AppContext, id: string) {
  const b = uploadBytes(app, id);
  return b ? readPicture(b) : undefined;
}

/** "This is right": the check's screenshot becomes the baseline of its page and width. */
export function acceptVision(app: AppContext, projectId: number, checkId: number): VisionCheck {
  const d = dbOf(app);
  const r = d.prepare('SELECT * FROM vision_checks WHERE id = ? AND project_id = ?').get(checkId, projectId) as Row | undefined;
  if (!r) throw new VisualError('No such check.', 404);
  const c = checkOf(r);
  if (!c.shot) throw new VisualError('That check has no screenshot.');
  d.prepare('INSERT INTO vision_baselines (project_id, page, view, shot, width, height, created_at) VALUES (?, ?, ?, ?, 0, 0, ?) ON CONFLICT(project_id, page, view) DO UPDATE SET shot = excluded.shot, created_at = excluded.created_at').run(projectId, c.page, c.view, c.shot, app.now().toISOString());
  d.prepare("UPDATE vision_checks SET state = 'same', baseline = shot, diff = NULL, percent = 0, boxes = '[]' WHERE id = ?").run(c.id);
  return checkOf(d.prepare('SELECT * FROM vision_checks WHERE id = ?').get(c.id) as Row);
}

/** Fix it: her turn in the project's chat with the screenshots, what changed and the layout problems. */
export async function fixVision(app: AppContext, projectId: number, checkId: number): Promise<{ conversationId: string }> {
  const p = buildProject(app, projectId);
  const d = dbOf(app);
  const r = d.prepare('SELECT * FROM vision_checks WHERE id = ? AND project_id = ?').get(checkId, p.id) as Row | undefined;
  if (!r) throw new BuildError('No such check.', 404);
  const c = checkOf(r);
  const conversationId = c.conversationId && app.store.getConversation(c.conversationId) ? c.conversationId : projectChat(app, p, `Layout fix: ${c.page} (${c.view})`);
  const prompt = [
    `The vision check after a build found a layout problem on the page ${c.page} at ${c.view} width (${c.view === 'phone' ? '390' : '1280'} px), and ${ownerName(app)} asked you to fix it.`,
    c.percent !== null ? `${c.percent}% of the page changed compared with the approved look${c.boxes.length ? `, mostly in ${c.boxes.slice(0, 3).map((b) => `the area at x ${b.x}, y ${b.y} (${b.w} × ${b.h})`).join('; ')}` : ''}.` : '',
    c.layout.length ? `The page reported: ${c.layout.map((i) => `${issueText(i)}${i.sel ? ` (\`${i.sel}\`)` : ''}`).join(' ')}` : '',
    c.look ? `Your first look said: "${c.look}"` : '',
    'The screenshots are attached: the approved look (if there is one), the new one, and the changes in red. Fix the layout in the code, then check the preview again.',
  ].filter(Boolean).join('\n');
  d.prepare('UPDATE vision_checks SET conversation_id = ? WHERE id = ?').run(conversationId, c.id);
  void herTurn(app, conversationId, prompt, { images: [c.baseline, c.shot, c.diff].filter((x): x is string => Boolean(x)) });
  return { conversationId };
}

/** After a build that passed its checks with a preview: the check runs in the background (when it is on). */
export async function visionAfterBuild(app: AppContext, projectId: number, url: string, buildId: number): Promise<void> {
  if (app.member || app.demo || !visualPrefs(app).checkAfterBuild || !app.browsers) return;
  try {
    await runVision(app, projectId, url, { buildId });
  } catch (err) {
    console.warn(`vision check: ${(err as Error).message}`);
  }
}

/** One line for her (tools, build summaries). */
export function visionText(r: { checks: VisionCheck[] }): string {
  if (!r.checks.length) return 'No vision check yet.';
  const bad = r.checks.filter((c) => c.state === 'broken' || c.state === 'changed');
  const line = (c: VisionCheck) => `${c.page} (${c.view}): ${c.state === 'baseline' ? 'baseline saved' : c.state === 'same' ? 'same as approved' : c.state === 'failed' ? 'could not open' : `${c.state}${c.percent !== null ? `, ${c.percent}% changed` : ''}${c.layout.length ? `; ${c.layout.map(issueText).join(' ')}` : ''}${c.look ? `; her look: ${c.look}` : ''}`}`;
  return `${bad.length ? `${bad.length} of ${r.checks.length} need a look.` : 'Nothing looks broken.'}\n${r.checks.map(line).join('\n')}`;
}

export { clip };
