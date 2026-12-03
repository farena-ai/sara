// T208 wave 1, group B: her tools for direction and planning (owner only; main.ts leaves them out for
// household members and the demo). All default to the chat's own project (`project` names another).
// What she changes in the brief is marked "by her"; cards she makes on the board are hers ('sara').
//   project_plan        draft / apply (only after the owner's OK) / discard / show / progress / scope / risks / spike / stack
//   project_options     make / again / mix / pick / list: 2-3 quick takes before a big build
//   project_reference   add / look / list: the reference board and what is liked
//   project_done_means  suggest / list / check / test: "done means" per feature
//   document_starter    list / make: a document from a starter (proposal, report, SOP…)
import type { AppContext } from '../chat.ts';
import { listDocStarters, makeDocStarter } from '../doc-starters.ts';
import { checkDoneMeans, checklistText, doneChecklist, doneMeansToTest, suggestDoneMeans } from '../done-means.ts';
import { BriefError, getBrief } from '../project-brief.ts';
import { OPTION_KINDS, makeOptions, mixOptions, optionSets, optionSetText, pickOption } from '../project-options.ts';
import { applyPlan, discardDraft, draftText, PlanError, planFromBrief, planProgress, progressText, projectPlan, proposeScope, setScope, spikeCard, suggestRisks } from '../project-plan.ts';
import { addReference, lookAtReference, referencesText } from '../project-references.ts';
import { adviceText, chooseStack, cleanNeeds, needsFromBrief, recommendStacks, stackWords } from '../stack-advisor.ts';
import { briefProject } from './project-brief.ts';
import { str, ToolError, type Tool } from './types.ts';

export const PROJECT_PLAN_TOOLS = ['project_plan', 'project_options', 'project_reference', 'project_done_means', 'document_starter'] as const;

const wrap = async <T>(fn: () => T | Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof PlanError || err instanceof BriefError) throw new ToolError(err.message);
    throw err;
  }
};
const obj = (v: unknown): Record<string, unknown> => {
  if (typeof v === 'string') {
    try {
      return obj(JSON.parse(v));
    } catch {
      return {};
    }
  }
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
};
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v.trim() ? v.split(/\n|;/).map((x) => x.trim()).filter(Boolean) : []);

export function createProjectPlanTools(getApp: () => AppContext): Tool[] {
  const project = { type: 'string', description: "Project name or id (default: this chat's project)" };
  const plan: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'project_plan',
      description:
        "Plan the project from its brief. draft: milestones and board cards with sizes and blockers, kept as a draft the owner sees on the project page (or a re-plan of what changed in the brief). apply: make the drafted cards; only after the owner said OK to that draft. discard: drop the draft. show: the plan and the waiting draft. progress: milestones vs the board, what slipped, what is left. scope_propose: your cut into first version and later; scope_set: save first/later (later items become Later cards). risks: risks the brief suggests, each with a small spike; spike: a 'try it first' card for a risk id. stack: recommend a stack from needs {platforms, offline, budget, skills, hosting}, or save one with stack_id.",
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['draft', 'apply', 'discard', 'show', 'progress', 'scope_propose', 'scope_set', 'risks', 'spike', 'stack'] },
          project,
          first: { type: 'array', items: { type: 'string' }, description: 'scope_set: the first version' },
          later: { type: 'array', items: { type: 'string' }, description: 'scope_set: later' },
          risk: { type: 'string', description: 'spike: the risk id, e.g. r3' },
          needs: { type: 'object', description: 'stack: platforms [web, ios, android, windows, mac, linux, browser, terminal, server, print], offline true/false, budget free|some, skills [js, python, csharp, swift, kotlin, dart, rust, none], hosting none|static|own|store' },
          stack_id: { type: 'string', description: 'stack: save this pick (an id from the recommendation) into the brief' },
        },
        required: ['action'],
        additionalProperties: false,
      },
    },
    isAvailable: () => Boolean(getApp().planner),
    summarize: (a) => `project plan: ${String(a.action ?? '')}`,
    async run(args, ctx) {
      const app = getApp();
      const p = briefProject(app, args.project, ctx.conversationId);
      const action = String(args.action ?? '');
      switch (action) {
        case 'draft': {
          const d = await wrap(() => planFromBrief(app, p.id));
          return `${draftText(d)}\n\nThe owner sees this draft on the project page of ${p.name} with OK and Not now. Make the cards (apply) only when the owner says OK.`;
        }
        case 'apply': {
          const pl = await wrap(() => applyPlan(app, p.id, 'her'));
          return `Made the plan on the board of ${p.name}: ${pl.milestones.length} milestones, ${pl.cards.length} cards.`;
        }
        case 'discard':
          return (await wrap(() => discardDraft(app, p.id))) ? 'Dropped the waiting draft.' : 'There was no draft waiting.';
        case 'show': {
          const pl = await wrap(() => projectPlan(app, p.id));
          const lines = pl.milestones.map((m) => `${m.title}${m.target ? ` (target ${m.target})` : ''}: ${pl.cards.filter((c) => c.milestoneId === m.id).map((c) => `[${c.size}${c.status === 'done' ? ', done' : ''}] ${c.title}`).join('; ') || 'no cards'}`);
          return [pl.appliedAt ? `Plan of ${p.name} (from brief version ${pl.briefVersion}):` : `${p.name} has no plan on the board yet.`, ...lines, ...(pl.stale ? [`The brief changed since (${pl.staleFields.join(', ')}): draft a re-plan.`] : []), ...(pl.draft ? ['', draftText(pl.draft)] : [])].join('\n');
        }
        case 'progress':
          return progressText(await wrap(() => planProgress(app, p.id)));
        case 'scope_propose': {
          const s = await wrap(() => proposeScope(app, p.id));
          return `First version: ${s.first.join('; ') || 'nothing yet'}\nLater: ${s.later.join('; ') || 'nothing'}\nSave it with scope_set when the owner agrees (or the owner moves items on the project page).`;
        }
        case 'scope_set': {
          const r = await wrap(() => setScope(app, p.id, { first: arr(args.first), later: arr(args.later) }, 'her'));
          return `Saved the cut in the brief of ${p.name}: ${r.brief.scope.first.length} first, ${r.brief.scope.later.length} later; ${r.laterCards} Later cards, ${r.movedBack} moved back to To do.`;
        }
        case 'risks': {
          const b = getBrief(app, p.id);
          const open = b.risks.filter((r) => r.status === 'open');
          const sug = suggestRisks(b);
          return [`Open risks: ${open.map((r) => `${r.id} ${r.text}${r.spike ? ` (try first: ${r.spike})` : ''}`).join('; ') || 'none'}`, sug.length ? `Suggested (add with project_brief_item list risks): ${sug.map((s) => `${s.text} Try first: ${s.spike}`).join(' | ')}` : 'No new suggestions.'].join('\n');
        }
        case 'spike': {
          const r = await wrap(() => spikeCard(app, p.id, str(args, 'risk'), 'her'));
          return r.created ? `Made a "try it first" card (#${r.taskId}) at the top of To do.` : `There is already a card for it (#${r.taskId}).`;
        }
        case 'stack': {
          const b = getBrief(app, p.id);
          const given = obj(args.needs);
          const needs = Object.keys(given).length ? cleanNeeds(given, b.kind) : needsFromBrief(b);
          if (args.stack_id) {
            const words = await stackWords(app, needs, recommendStacks(needs));
            const nb = await wrap(() => chooseStack(app, p.id, String(args.stack_id), needs, 'her', words));
            return `Saved the stack in the brief: ${nb.stack.choice}.`;
          }
          return adviceText(needs, recommendStacks(needs));
        }
      }
      throw new ToolError('action must be one of: draft, apply, discard, show, progress, scope_propose, scope_set, risks, spike, stack.');
    },
  };

  const options: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'project_options',
      description: `Show me options first: before a big build, make 2 or 3 quick takes for the owner to pick from, shown side by side on the project page. kind: ${OPTION_KINDS.join(', ')} (screens = rough mockups, style = picture and icon styles; pictures from an image engine are made separately with your image tool, which asks first when it costs). make (kind, ask), again (set), mix (set, takes [two take ids], how, e.g. "this layout with that colour"), pick (set, take, note: saved in the brief as a decision and a reference), list.`,
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['make', 'again', 'mix', 'pick', 'list'] },
          project,
          kind: { type: 'string', enum: [...OPTION_KINDS] },
          ask: { type: 'string', description: 'make: what the takes are for, e.g. "the home screen"' },
          set: { type: 'number', description: 'again/mix/pick: the set id' },
          takes: { type: 'array', items: { type: 'string' }, description: 'mix: two take ids (a, b, c)' },
          how: { type: 'string', description: 'mix: how to combine them' },
          take: { type: 'string', description: 'pick: the take id' },
          note: { type: 'string', description: 'pick: why (the owner\'s words)' },
        },
        required: ['action'],
        additionalProperties: false,
      },
    },
    isAvailable: () => Boolean(getApp().planner),
    summarize: (a) => `options: ${String(a.action ?? '')}${a.kind ? ` ${String(a.kind)}` : ''}`,
    async run(args, ctx) {
      const app = getApp();
      const p = briefProject(app, args.project, ctx.conversationId);
      const action = String(args.action ?? '');
      const set = Number(args.set);
      if (action === 'make') return `${optionSetText(await wrap(() => makeOptions(app, p.id, { kind: args.kind, ask: args.ask })))}\nThe owner sees them side by side on the project page.`;
      if (action === 'again') return optionSetText(await wrap(() => makeOptions(app, p.id, { kind: undefined, again: set })));
      if (action === 'mix') return optionSetText(await wrap(() => mixOptions(app, p.id, set, { takes: args.takes, how: args.how })));
      if (action === 'pick') {
        const r = await wrap(() => pickOption(app, p.id, set, str(args, 'take'), args.note, 'her'));
        return `Saved the pick in the brief: decision ${r.decision.id}, reference ${r.reference.id}.`;
      }
      if (action === 'list') return optionSets(app, p.id, 5).map(optionSetText).join('\n\n') || 'No options made for this project yet.';
      throw new ToolError('action must be make, again, mix, pick or list.');
    },
  };

  const reference: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'project_reference',
      description: "The project's reference board: links, pictures, apps and documents the owner likes. list: each with what is liked (read it before building a screen, a style or a text). add: a link (url) or a Library document (path library:<id>), with a note. look: read one (by id, e.g. ref3) and note what is liked about its layout, colours, tone and flow.",
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'add', 'look'] },
          project,
          url: { type: 'string' },
          path: { type: 'string', description: 'add: library:<id> for a Library document' },
          kind: { type: 'string', enum: ['link', 'image', 'file', 'app'] },
          note: { type: 'string' },
          id: { type: 'string', description: 'look: the reference id' },
        },
        required: ['action'],
        additionalProperties: false,
      },
    },
    isAvailable: () => Boolean(getApp().planner),
    summarize: (a) => `reference board: ${String(a.action ?? '')}`,
    async run(args, ctx) {
      const app = getApp();
      const p = briefProject(app, args.project, ctx.conversationId);
      const action = String(args.action ?? 'list');
      if (action === 'list') return referencesText(app, p.id);
      if (action === 'add') {
        const it = await wrap(() => addReference(app, p.id, { kind: args.kind, url: args.url, path: args.path, note: args.note }, 'her'));
        return `Added ${it.id} to the reference board of ${p.name}. Use look to note what is liked.`;
      }
      if (action === 'look') {
        const r = await wrap(() => lookAtReference(app, p.id, str(args, 'id')));
        return r.looked ? `Noted what is liked about ${r.item.id}: ${r.item.likes?.join('; ')}` : r.why === 'unreadable' ? `Could not read ${r.item.id} (a private or unreachable page, or a missing file). Ask the owner what is liked about it.` : 'No model could look at it right now.';
      }
      throw new ToolError('action must be list, add or look.');
    },
  };

  const done: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'project_done_means',
      description: "\"Done means\" per feature (the brief's doneMeans list). suggest: lines from the brief to offer the owner (add the ones the owner wants with project_brief_item). list: the checklist with status. check: mark one met or failed (id, status met|failed|open, evidence: what showed it; required). test: for a code project, turn one into a test (or a card to write it). For a document, go through the checklist at the end and check each one.",
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['suggest', 'list', 'check', 'test'] },
          project,
          id: { type: 'string', description: 'check/test: the item id, e.g. dm2' },
          status: { type: 'string', enum: ['met', 'failed', 'open'] },
          evidence: { type: 'string' },
        },
        required: ['action'],
        additionalProperties: false,
      },
    },
    isAvailable: () => Boolean(getApp().planner),
    summarize: (a) => `done means: ${String(a.action ?? '')}${a.id ? ` ${String(a.id)}` : ''}`,
    async run(args, ctx) {
      const app = getApp();
      const p = briefProject(app, args.project, ctx.conversationId);
      const action = String(args.action ?? 'list');
      if (action === 'list') return checklistText(await wrap(() => doneChecklist(app, p.id)));
      if (action === 'suggest') {
        const s = await wrap(() => suggestDoneMeans(app, p.id));
        return s.items.length ? `Suggested "done means" (offer them; add with project_brief_item list doneMeans):\n${s.items.map((x) => `- ${x.feature ? `${x.feature}: ` : ''}${x.text}`).join('\n')}` : 'Nothing new to suggest from the brief.';
      }
      if (action === 'check') {
        const it = await wrap(() => checkDoneMeans(app, p.id, str(args, 'id'), args.status, args.evidence, 'her'));
        return `Marked ${it.id} ${it.status}.`;
      }
      if (action === 'test') return (await wrap(() => doneMeansToTest(app, p.id, str(args, 'id'), 'her'))).message;
      throw new ToolError('action must be suggest, list, check or test.');
    },
  };

  const starter: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'document_starter',
      description: `Start a document for the project from a small starter, filled from the brief (kept in the Library and linked from the brief). Starters: ${listDocStarters().map((s) => `${s.name} (${s.title}, ${s.format})`).join('; ') || 'none installed'}. For code projects use starter_create instead.`,
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'make'] },
          project,
          name: { type: 'string', description: 'make: the starter' },
          title: { type: 'string', description: "make: the document's title" },
        },
        required: ['action'],
        additionalProperties: false,
      },
    },
    isAvailable: () => Boolean(getApp().planner) && listDocStarters().length > 0,
    summarize: (a) => `document starter: ${String(a.action ?? '')}${a.name ? ` ${String(a.name)}` : ''}`,
    async run(args, ctx) {
      const app = getApp();
      if (String(args.action ?? 'list') === 'list') return listDocStarters().map((s) => `${s.name}: ${s.title} (${s.format}). ${s.description}`).join('\n');
      const p = briefProject(app, args.project, ctx.conversationId);
      const d = await wrap(() => makeDocStarter(app, p.id, str(args, 'name'), { title: args.title, by: 'her', ...(ctx.conversationId ? { conversationId: ctx.conversationId } : {}) }));
      return `Made "${d.name}" (document #${d.id}) from the starter; it is in the Library and on the brief's references.`;
    },
  };
  return [plan, options, reference, done, starter];
}

