// T208 wave 0: her tools for the project brief (src/project-brief.ts). Owner only (main.ts leaves them
// out for household members and the demo). Both are about the chat's own project unless a project is
// named. What she changes is marked "by her" and shows in the brief's history.
import type { AppContext } from '../chat.ts';
import { addBriefItem, BRIEF_FIELDS, BRIEF_KINDS, BRIEF_LISTS, briefChangesSince, briefDiffText, BriefError, briefItemLine, briefListOf, briefText, getBrief, removeBriefItem, updateBrief, updateBriefItem } from '../project-brief.ts';
import type { Project } from '../planner.ts';
import { str, ToolError, type Tool } from './types.ts';

export const PROJECT_BRIEF_TOOLS = ['project_brief', 'project_brief_item'] as const;

const ownProjects = (app: AppContext): Project[] => (app.planner?.projects() ?? []).filter((p) => !p.builtin);

/** The project an id or name points at, else the chat's own project. */
export function briefProject(app: AppContext, raw: unknown, conversationId?: string): Project {
  const v = String(raw ?? '').trim();
  const all = app.planner?.projects(true).filter((p) => !p.builtin) ?? [];
  const names = () => ownProjects(app).map((p) => p.name).join(', ') || 'none';
  if (v) {
    const p = /^#?\d+$/.test(v) ? all.find((x) => x.id === Number(v.replace('#', ''))) : all.find((x) => x.name.toLowerCase() === v.toLowerCase());
    if (!p) throw new ToolError(`No project called "${v}". Projects: ${names()}.`);
    return p;
  }
  const conv = conversationId ? app.store.getConversation(conversationId) : undefined;
  const here = conv?.projectId ? all.find((p) => p.id === conv.projectId) : undefined;
  if (here) return here;
  throw new ToolError(`This chat is not in a project. Name one: ${names()}.`);
}

const asObject = (v: unknown, what: string): Record<string, unknown> => {
  if (v === undefined || v === null) return {};
  if (typeof v === 'string') {
    try {
      return asObject(JSON.parse(v), what);
    } catch {
      throw new ToolError(`"${what}" must be an object.`);
    }
  }
  if (typeof v !== 'object' || Array.isArray(v)) throw new ToolError(`"${what}" must be an object.`);
  return v as Record<string, unknown>;
};

const wrap = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (err) {
    if (err instanceof BriefError) throw new ToolError(err.message);
    throw err;
  }
};

export function createProjectBriefTools(app: () => AppContext): Tool[] {
  const brief: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'project_brief',
      description: `The project's brief: what it is and what the owner wants (kind, goal, audience, must have, nice to have, not doing, constraints, stack, first version vs later, document style) and its lists (done means, assumptions, open questions, decisions, glossary, risks, references). Actions: show (default), update (change fields: give only the ones that change; a list field replaces the whole list, so show first), changes (what changed since a version or date). For list items use project_brief_item. Project: a name or id; default this chat's project. Record what the owner said, not guesses: guesses go in as assumptions.`,
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['show', 'update', 'changes'] },
          project: { type: 'string', description: "Project name or id (default: this chat's project)" },
          fields: {
            type: 'object',
            description: `update: the fields to change. ${BRIEF_FIELDS.join(', ')}. kind is one of ${BRIEF_KINDS.join(', ')}. mustHave, niceToHave, notDoing, constraints are lists of short lines. stack {choice, reasons}, scope {first[], later[]}, style {tone, readingLevel, template}. An empty value clears a field.`,
            properties: {
              kind: { type: 'string', enum: [...BRIEF_KINDS] },
              goal: { type: 'string' },
              audience: { type: 'string' },
              mustHave: { type: 'array', items: { type: 'string' } },
              niceToHave: { type: 'array', items: { type: 'string' } },
              notDoing: { type: 'array', items: { type: 'string' } },
              constraints: { type: 'array', items: { type: 'string' } },
              stack: { type: 'object', properties: { choice: { type: 'string' }, reasons: { type: 'string' } } },
              scope: { type: 'object', properties: { first: { type: 'array', items: { type: 'string' } }, later: { type: 'array', items: { type: 'string' } } } },
              style: { type: 'object', properties: { tone: { type: 'string' }, readingLevel: { type: 'string' }, template: { type: 'string' } } },
            },
          },
          since_version: { type: 'number', description: 'changes: since this version' },
          since: { type: 'string', description: 'changes: since this date (YYYY-MM-DD or a date and time)' },
        },
        additionalProperties: false,
      },
    },
    isAvailable: () => Boolean(app().planner),
    summarize: (a) => (a.action === 'update' ? `brief: ${Object.keys(asObject(a.fields, 'fields')).join(', ') || 'no fields'}` : a.action === 'changes' ? 'brief changes' : 'project brief'),
    async run(args, ctx) {
      const a = app();
      const p = briefProject(a, args.project, ctx.conversationId);
      const action = String(args.action ?? 'show');
      if (action === 'update') {
        const fields = asObject(args.fields, 'fields');
        if (!Object.keys(fields).length) throw new ToolError('Give the fields to change.');
        const before = getBrief(a, p.id).version;
        const b = wrap(() => updateBrief(a, p.id, fields, 'her'));
        return b.version === before ? `Nothing changed in the brief of ${p.name}.` : `Saved the brief of ${p.name} (version ${b.version}): ${Object.keys(fields).join(', ')}. The owner sees it on the project page's Plan tab.`;
      }
      if (action === 'changes') {
        const sv = args.since_version;
        const since = typeof args.since === 'string' && args.since.trim() ? args.since.trim() : undefined;
        if ((sv === undefined || sv === null || sv === '') && !since) throw new ToolError('Give since_version or since.');
        return briefDiffText(wrap(() => briefChangesSince(a, p.id, { ...(sv !== undefined && sv !== null && sv !== '' ? { sinceVersion: Number(sv) || 0 } : {}), ...(since ? { since } : {}) })));
      }
      if (action !== 'show') throw new ToolError('action must be show, update or changes.');
      return briefText(getBrief(a, p.id), p.name);
    },
  };
  const item: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'project_brief_item',
      description: `Add, update or remove one item in a list of the project's brief. Lists and their fields: doneMeans {feature, text, status open|met|failed, evidence, test}; assumptions {text, status unconfirmed|confirmed|corrected, correction, source}; questions {text, why, status open|answered|dropped, answer, blocking}; decisions {what, why, at, source}; glossary {term, meaning}; risks {text, spike, status open|spiked|resolved|accepted}; references {kind link|image|file|app, url or path, note, likes[]}. Record your guesses as unconfirmed assumptions, and questions that are not blocking here instead of interrupting. Update and remove need the item's id (from project_brief).`,
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['add', 'update', 'remove'] },
          list: { type: 'string', enum: [...BRIEF_LISTS] },
          id: { type: 'string', description: 'update/remove: the item id, e.g. q3' },
          item: { type: 'object', description: "add/update: the item's fields (update: only the ones that change)" },
          project: { type: 'string', description: "Project name or id (default: this chat's project)" },
        },
        required: ['action', 'list'],
        additionalProperties: false,
      },
    },
    isAvailable: () => Boolean(app().planner),
    summarize: (a) => `brief ${String(a.list ?? '')}: ${String(a.action ?? '')}${a.id ? ` ${String(a.id)}` : ''}`,
    async run(args, ctx) {
      const a = app();
      const p = briefProject(a, args.project, ctx.conversationId);
      const list = briefListOf(args.list);
      if (!list) throw new ToolError(`list must be one of: ${BRIEF_LISTS.join(', ')}.`);
      const action = String(args.action ?? '');
      const fields = asObject(args.item, 'item');
      // Where it came from: this chat, unless she says otherwise.
      const withSource = (list === 'assumptions' || list === 'questions' || list === 'decisions') && ctx.conversationId && fields.source === undefined ? { ...fields, source: ctx.conversationId } : fields;
      if (action === 'add') {
        const it = wrap(() => addBriefItem(a, p.id, list, withSource, 'her'));
        return `Added ${it.id} to ${list} of ${p.name}: ${briefItemLine(list, it)}`;
      }
      const id = str(args, 'id');
      if (action === 'update') {
        const it = wrap(() => updateBriefItem(a, p.id, list, id, fields, 'her'));
        if (!it) throw new ToolError(`No ${id} in ${list} of ${p.name}.`);
        return `Updated ${id} in ${list} of ${p.name}: ${briefItemLine(list, it)}`;
      }
      if (action === 'remove') {
        if (!wrap(() => removeBriefItem(a, p.id, list, id, 'her'))) throw new ToolError(`No ${id} in ${list} of ${p.name}.`);
        return `Removed ${id} from ${list} of ${p.name}.`;
      }
      throw new ToolError('action must be add, update or remove.');
    },
  };
  return [brief, item];
}
