// T208 A item 2: the one-page brief, printable and exportable with the document writers Sara has
// (src/doc-write.ts: Word and PDF from the same small Markdown), plus Markdown and a print-ready HTML
// page. In the owner's language (the labels; his own words stay as he wrote them).
import { createHash } from 'node:crypto';
import type { AppContext } from '../chat.ts';
import { markdownToDocx, markdownToPdf } from '../doc-write.ts';
import { esc } from '../documents/html.ts';
import { appLanguage, en, tr } from '../i18n.ts';
import { getBrief, type BriefKind } from '../project-brief.ts';
import { ownProject } from './core.ts';
import { onePageBrief } from './shape.ts';

export const EXPORT_FORMATS = ['md', 'html', 'docx', 'pdf'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** The labels as the extractor sees them (src/i18n.ts tr looks them up). */
const WORDS: Record<string, string> = {
  Kind: en('Kind'), Goal: en('Goal'), 'Who it is for': en('Who it is for'), 'Must have': en('Must have'), 'Nice to have': en('Nice to have'), 'Not doing': en('Not doing'), Constraints: en('Constraints'), Stack: en('Stack'), 'First version': en('First version'), Later: en('Later'), Style: en('Style'), Tone: en('Tone'), 'Reading level': en('Reading level'), Template: en('Template'), 'Done means': en('Done means'), Decisions: en('Decisions'), Assumptions: en('Assumptions'), 'Open questions': en('Open questions'), Risks: en('Risks'), Glossary: en('Glossary'), References: en('References'), 'Try first': en('Try first'), 'The brief is empty.': en('The brief is empty.'),
};
const KINDS: Record<BriefKind, string> = { document: en('Document'), web: en('Web app'), mobile: en('Phone app'), desktop: en('Desktop app'), tool: en('Tool or script'), api: en('API or service'), extension: en('Browser extension'), creative: en('Creative work'), other: en('Something else') };

/** The one-page brief of a project as Markdown in the owner's language. */
export function briefMarkdown(app: AppContext, projectId: number): { name: string; md: string } {
  const p = ownProject(app, projectId);
  if (!p) throw new Error('No such project.');
  const lang = appLanguage(app.settings.get());
  const md = onePageBrief(getBrief(app, projectId), p.name, (s) => tr(WORDS[s] ?? s, lang), (k) => tr(KINDS[k], lang));
  return { name: p.name, md };
}

/** The print page's own style (served with a CSP that allows exactly this style by its hash). */
export const BRIEF_CSS = 'body{font:15px/1.45 system-ui,sans-serif;max-width:44rem;margin:2rem auto;padding:0 1rem;color:#111;background:#fff}h1{font-size:1.6rem;margin:0 0 .5rem}h2{font-size:1.05rem;margin:1.1rem 0 .3rem}p,ul{margin:.3rem 0}@media print{body{margin:0;max-width:none;font-size:11pt}}';
export const BRIEF_CSP = `default-src 'none'; style-src 'sha256-${createHash('sha256').update(BRIEF_CSS).digest('base64')}'; frame-ancestors 'none'`;

/** Markdown (the one-page brief's small dialect) as a print-ready page. */
export function briefHtml(md: string, title: string): string {
  const inline = (s: string) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  const body: string[] = [];
  let inList = false;
  for (const line of md.split('\n')) {
    const li = /^- (.*)$/.exec(line);
    if (li) {
      if (!inList) body.push('<ul>');
      inList = true;
      body.push(`<li>${inline(li[1]!)}</li>`);
      continue;
    }
    if (inList) body.push('</ul>');
    inList = false;
    if (line.startsWith('# ')) body.push(`<h1>${inline(line.slice(2))}</h1>`);
    else if (line.startsWith('## ')) body.push(`<h2>${inline(line.slice(3))}</h2>`);
    else if (line.trim()) body.push(`<p>${inline(line)}</p>`);
  }
  if (inList) body.push('</ul>');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${BRIEF_CSS}</style></head><body>${body.join('\n')}</body></html>`;
}

/** The file of a project's one-page brief in a format: its name, type and bytes. */
export function exportBrief(app: AppContext, projectId: number, format: ExportFormat): { filename: string; type: string; body: Buffer } {
  const { name, md } = briefMarkdown(app, projectId);
  const base = `${name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'project'}-brief`;
  const title = `${name}`;
  if (format === 'docx') return { filename: `${base}.docx`, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', body: markdownToDocx(md, title) };
  if (format === 'pdf') return { filename: `${base}.pdf`, type: 'application/pdf', body: markdownToPdf(md, title) };
  if (format === 'html') return { filename: `${base}.html`, type: 'text/html; charset=utf-8', body: Buffer.from(briefHtml(md, title)) };
  return { filename: `${base}.md`, type: 'text/markdown; charset=utf-8', body: Buffer.from(md) };
}
