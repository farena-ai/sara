// T208 group E (docs/DOC_PROJECTS.md): her tool for document projects (src/creating/doc-projects.ts).
// Owner only (main.ts leaves it out for household members and the demo). About the chat's own project
// unless one is named. She never replaces the owner's words: her drafts and edits arrive as
// suggestions (tracked changes) he accepts or rejects. A Google Docs export asks first.
import type { AppContext } from '../chat.ts';
import { DocProjectError, docProjectsFor, DOC_STAGES, EXPORTS, GOOGLE_EXPORTS, PERSONAS } from '../creating/doc-projects.ts';
import { docFormatsFor, FormatError } from '../creating/doc-formats.ts';
import { writingProjectsFor } from '../creating/writing-projects.ts';
import { briefProject } from './project-brief.ts';
import { str, ToolError, type Tool } from './types.ts';

export const DOC_PROJECT_TOOLS = ['doc_project'] as const;

const ACTIONS = ['show', 'start', 'stage', 'draft', 'suggest', 'add_source', 'claims', 'read_as', 'version', 'compare', 'redline', 'formats', 'learn_format', 'check', 'export', 'slides', 'spreadsheet'] as const;

async function wrap<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof DocProjectError || err instanceof FormatError) throw new ToolError(err.message);
    throw err;
  }
}

export function createDocProjectTools(app: () => AppContext): Tool[] {
  const tool: Tool = {
    defaultPermission: 'auto',
    changes: true,
    asksFirst: (a) => a.action === 'export' && (GOOGLE_EXPORTS as readonly unknown[]).includes(a.format),
    spec: {
      name: 'doc_project',
      description: `A document project (a report, proposal, policy… as a Planner project of kind document): sections with stages (${DOC_STAGES.join(' → ')}) that move their board cards, sources cited as [n], versions, review notes and exports. The audience, tone, reading level and template come from the project brief (project_brief). Actions: show; start (outline: report|proposal|memo|plan|plain or format:<id>, or sections: titles); stage (section, stage); draft (section, ask: you draft it from its outline, the style and the sources; it arrives as a suggestion the owner accepts or rejects); suggest (section, text: your new text for the section, as tracked changes); add_source (url | library_id | text, title); claims (sentences no source backs); read_as (persona: ${PERSONAS.join('|')}, custom: who, section?: notes in the margin); version (label); compare (from, to: version ids or "current"); redline (from, to: a Word file with tracked changes); formats; learn_format (library_ids, name: learn sections, boilerplate and tone from past documents); check (problems before an export); export (format: ${EXPORTS.join('|')}; gdoc, gslides and gsheet make a Google Doc, Slides or Sheet in the owner's Google Drive and ask the owner first); slides; spreadsheet (with formulas). Never invent facts: use [TODO] for what is missing.`,
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: [...ACTIONS] },
          project: { type: 'string', description: "Project name or id (default: this chat's project)" },
          section: { type: 'string', description: 'A section by id, number (1, 2…) or title.' },
          stage: { type: 'string', enum: [...DOC_STAGES] },
          outline: { type: 'string' },
          sections: { type: 'array', items: { type: 'string' } },
          title: { type: 'string' },
          text: { type: 'string' },
          ask: { type: 'string' },
          url: { type: 'string' },
          library_id: { type: 'integer' },
          library_ids: { type: 'array', items: { type: 'integer' } },
          name: { type: 'string' },
          persona: { type: 'string', enum: [...PERSONAS] },
          custom: { type: 'string' },
          label: { type: 'string' },
          from: { type: 'string' },
          to: { type: 'string' },
          format: { type: 'string', enum: [...EXPORTS] },
          force: { type: 'boolean', description: 'export: even with problems found by check' },
        },
        required: ['action'],
        additionalProperties: false,
      },
    },
    summarize: (a) => (a.action === 'export' && (GOOGLE_EXPORTS as readonly unknown[]).includes(a.format) ? (a.format === 'gslides' ? 'Make Google Slides from the document' : a.format === 'gsheet' ? 'Make a Google Sheet from the document' : 'Make a Google Doc from the document') : `document: ${String(a.action)}${a.section ? ` ${String(a.section).slice(0, 40)}` : ''}`),
    async run(args, ctx) {
      const a = app();
      const d = docProjectsFor(a);
      const act = str(args, 'action');
      if (act === 'formats') {
        const list = docFormatsFor(a).list();
        return list.length ? list.map((f) => `format:${f.id} ${f.name}: ${f.sections.map((s) => s.title).join(' | ')}${f.tone.length ? `\n  tone: ${f.tone.join(' ')}` : ''}`).join('\n') : 'No learned formats yet. learn_format reads past documents from the Library.';
      }
      if (act === 'learn_format') {
        const f = await wrap(() => docFormatsFor(a).learn({ libraryIds: args.library_ids ?? args.library_id, name: args.name }));
        return `Learned format:${f.id} “${f.name}”: ${f.sections.length} sections (${f.sections.map((s) => s.title).join(' | ')}), ${f.boilerplate.length} boilerplate paragraphs. Tone: ${f.tone.join(' ') || 'nothing special'}. It is offered when a document starts.`;
      }
      const project = briefProject(a, args.project, ctx.conversationId);
      if (act === 'start') {
        const o = await wrap(() => d.start(project.id, { title: str(args, 'title', false), outline: str(args, 'outline', false), sections: args.sections }, 'her'));
        return `${d.text(o.writingId)}\nIt is in Create → Writing and on the project's board.`;
      }
      const wid = d.writingOf(project.id);
      if (wid === undefined) throw new ToolError(`Project “${project.name}” has no document yet. Use start (outline: report, proposal, memo, plan, plain, or a learned format).`);
      const section = () => {
        const c = writingProjectsFor(a).findChapter(wid, args.section);
        if (!c) throw new ToolError(`No section "${String(args.section ?? '')}". Use show to see them.`);
        return c;
      };
      return wrap(async () => {
        switch (act) {
          case 'show':
            return d.text(wid);
          case 'stage': {
            const s = d.setStage(section().id, str(args, 'stage'), 'sara');
            return `“${s.title}” is now at ${s.stage}; its card moved.`;
          }
          case 'draft': {
            const p = await d.draft(section().id, str(args, 'ask', false) ?? '');
            return `Draft suggested for the section as ${p.hunks.length} tracked changes. The owner accepts or rejects them in Create → Writing.`;
          }
          case 'suggest': {
            const p = d.propose(section().id, str(args, 'text'), 'her', str(args, 'ask', false) ?? '');
            return `Suggested as ${p.hunks.length} tracked changes for the owner to accept or reject.`;
          }
          case 'add_source': {
            const s = await d.addSource(wid, { url: args.url, libraryId: args.library_id, text: args.text, title: args.title });
            return `Source [${s.n}] “${s.title}” attached (${s.chars} characters). Cite it as [${s.n}].`;
          }
          case 'claims': {
            const c = d.claims(wid);
            if (!c.sources) return 'No sources attached yet: add_source first, then cite them as [n].';
            const lines = [`${c.backed} sentences backed, ${c.unbacked} not backed by a source.`];
            for (const s of c.sections) if (s.unbacked.length || s.missing.length) lines.push(`${s.title}:${s.missing.length ? ` cites missing sources ${s.missing.map((n) => `[${n}]`).join(' ')};` : ''}${s.unbacked.map((u) => `\n- ${u}`).join('')}`);
            return lines.join('\n');
          }
          case 'read_as': {
            const r = await d.readAs(wid, str(args, 'persona'), { custom: str(args, 'custom', false), ...(args.section ? { chapterId: section().id } : {}) });
            return `${r.added} notes left in the margin over ${r.sections} sections${r.skipped ? ` (${r.skipped} left out: their words weren't in the text)` : ''}.`;
          }
          case 'version': {
            const v = d.saveVersion(wid, str(args, 'label', false) ?? '', 'her');
            return `Version #${v.id} “${v.label}” kept (${v.words} words).`;
          }
          case 'compare': {
            const c = d.compare(wid, str(args, 'from'), str(args, 'to', false) || 'current');
            const shown = c.ops.filter((o) => o.t !== '=').slice(0, 40).map((o) => `${o.t} ${o.s.trim().slice(0, 200)}`);
            return [`${c.added} words added, ${c.removed} taken out.`, ...shown].join('\n');
          }
          case 'redline': {
            const r = d.redline(wid, str(args, 'from'), str(args, 'to', false) || 'current');
            return `${r.name} made with ${r.insertions} insertions and ${r.deletions} deletions as tracked changes. It is in the Library.`;
          }
          case 'check': {
            const issues = d.preflight(wid);
            return issues.length ? issues.map((i) => `- ${i.serious ? 'must fix' : 'check'}: ${i.kind} (${i.where})`).join('\n') : 'Nothing to fix before an export.';
          }
          case 'export': {
            const r = await d.export(wid, str(args, 'format', false) || 'docx', { force: args.force === true, confirm: true, by: 'her' });
            return r.url ? `${r.google === 'gslides' ? 'Google Slides' : r.google === 'gsheet' ? 'Google Sheet' : 'Google Doc'} made: ${r.url}` : `${r.name} made${r.template ? ` in the template ${r.template}` : ''}. It is in the Library.${r.issues.length ? ` Notes: ${r.issues.map((i) => `${i.kind} (${i.where})`).join(', ')}.` : ''}`;
          }
          case 'slides': {
            const r = d.deck(wid);
            return `${r.name} made with ${r.slides} slides. It is in the Library.`;
          }
          case 'spreadsheet': {
            const r = d.sheet(wid);
            return `${r.name} made with the sheets ${r.sheets.join(', ')} (totals as formulas). It is in the Library.`;
          }
          default:
            throw new ToolError(`Unknown action "${act}".`);
        }
      });
    },
  };
  return [tool];
}
