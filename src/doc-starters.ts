// T208 wave 1, group B, item 16: document starters by type. Small, ready-to-fill documents for a
// project that is a document (templates/doc-starters/<name>.json): proposal, report, SOP, grant,
// policy, resume, slide outline and a spreadsheet model with formulas. Made through the document maker
// (src/documents/make.ts makeDocument: kept in the Library and in "Everything she made"), with the
// project's name, goal, audience and must-have filled in from the brief; the brief gets a reference
// to it and, when empty, its template. The code starters stay in src/starters.ts.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AppContext } from './chat.ts';
import { addBriefItem, getBrief, updateBrief, type BriefBy, type ProjectBrief } from './project-brief.ts';
import { PlanError, planProject } from './project-plan.ts';

export const DOC_STARTERS_DIR = resolve(import.meta.dirname, '..', 'templates', 'doc-starters');

export interface DocStarter {
  name: string;
  title: string;
  description: string;
  format: 'docx' | 'pptx' | 'xlsx';
  template: string;
  content: string;
  slides?: { title: string; subtitle?: string; bullets?: string[] | string; notes?: string }[];
  sheets?: { name: string; rows: unknown[][] }[];
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;

export function listDocStarters(dir = DOC_STARTERS_DIR): DocStarter[] {
  if (!existsSync(dir)) return [];
  const out: DocStarter[] = [];
  for (const f of readdirSync(dir).sort()) {
    const name = f.replace(/\.json$/, '');
    if (!f.endsWith('.json') || !NAME_RE.test(name)) continue;
    try {
      const m = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Partial<DocStarter>;
      if (m.format !== 'docx' && m.format !== 'pptx' && m.format !== 'xlsx') continue;
      out.push({ name, title: String(m.title ?? name), description: String(m.description ?? ''), format: m.format, template: String(m.template ?? 'plain'), content: String(m.content ?? ''), ...(m.slides ? { slides: m.slides } : {}), ...(m.sheets ? { sheets: m.sheets } : {}) });
    } catch {
      /* a broken template is left out */
    }
  }
  return out;
}

/** The starter filled from the brief: the arguments for the document maker. */
export function docStarterArgs(s: DocStarter, b: ProjectBrief, title: string): Record<string, unknown> {
  const must = b.mustHave.length ? b.mustHave : ['[First point]', '[Second point]', '[Third point]'];
  const fill = (v: string) =>
    v
      .replaceAll('__TITLE__', title)
      .replaceAll('__GOAL__', b.goal.replace(/\.$/, '') || '[What this is for]')
      .replaceAll('__AUDIENCE__', b.audience || '[Who it is for]')
      .replaceAll('__MUST__', must.map((m) => `- ${m}`).join('\n'));
  const args: Record<string, unknown> = { format: s.format, title, template: s.template, content: fill(s.content) };
  if (s.slides) args.slides = s.slides.map((sl) => ({ ...sl, title: fill(sl.title), ...(sl.subtitle ? { subtitle: fill(sl.subtitle) } : {}), ...(sl.bullets !== undefined ? { bullets: sl.bullets === '__MUST_LINES__' ? must : (Array.isArray(sl.bullets) ? sl.bullets : [sl.bullets]).map((x) => fill(String(x))) } : {}) }));
  if (s.sheets) args.sheets = s.sheets.map((sh) => ({ name: sh.name, rows: sh.rows.map((r) => r.map((c) => (typeof c === 'string' ? fill(c) : c))) }));
  return args;
}

/**
 * Makes a document from a starter for a project: kept in the Library, linked from the brief as a
 * reference (and its template set when the brief has none). Returns the made document's id and name.
 */
export async function makeDocStarter(app: AppContext, projectId: number, name: string, o: { title?: unknown; by: BriefBy; conversationId?: string }): Promise<{ id: number; name: string; libraryId: number | null; title: string }> {
  const p = planProject(app, projectId);
  const s = listDocStarters().find((x) => x.name === name);
  if (!s) throw new PlanError(`No document starter called "${name}". There are: ${listDocStarters().map((x) => x.name).join(', ')}.`);
  const title = String(o.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 150) || `${p.name} ${s.title.toLowerCase()}`;
  const b = getBrief(app, projectId);
  const { makeDocument } = await import('./documents/make.ts');
  let made: Awaited<ReturnType<typeof makeDocument>>['made'];
  try {
    made = makeDocument(app, docStarterArgs(s, b, title), { ...(o.conversationId ? { conversationId: o.conversationId } : {}), keep: true }).made;
  } catch (err) {
    throw new PlanError((err as Error).message);
  }
  addBriefItem(app, projectId, 'references', { kind: 'file', path: made.libraryId ? `library:${made.libraryId}` : `made:${made.id}`, note: `Started from the ${s.title.toLowerCase()} starter: ${made.name}` }, o.by);
  if (!b.style.template) updateBrief(app, projectId, { style: { template: s.name }, ...(b.kind ? {} : { kind: 'document' }) }, o.by);
  return { id: made.id, name: made.name, libraryId: made.libraryId, title };
}
