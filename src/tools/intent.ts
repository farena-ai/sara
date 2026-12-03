// T208 A: her tools for shaping a project and keeping its intent clear (src/intent/*). Owner only
// (main.ts leaves them out for household members and the demo). About the chat's own project unless
// one is named (the same lookup as the brief tools).
// - shape_it (1, 47): the guided interview: start (a new project too), next, skip, finish (the one-page
//   brief for OK), stop, status.
// - restate (8): what she understood, will do and won't, as a card with OK / Change; she then waits.
// - check_in (11): the vision check-in: show what changed since the last one, keep or adjust.
// - brainstorm_to_brief (51): this chat's talk as suggestions for the brief, shown for OK.
// - brief_page (2): the one-page brief as a link to print or download (Word, PDF, Markdown).
import type { AppContext } from '../chat.ts';
import { briefDiffText, BriefError, getBrief, updateBrief } from '../project-brief.ts';
import { brainstormToBrief } from '../intent/brainstorm.ts';
import { answerCheckin, checkinState, markCheckinDue } from '../intent/checkin.ts';
import { clip, intentOwner } from '../intent/core.ts';
import { EXPORT_FORMATS } from '../intent/export.ts';
import { kindOf, onePageBrief, shapeAdvance, shapeFinish, shapeLine, shapeStop, shapeView, startShape } from '../intent/shape.ts';
import { createStartedProject, StartError } from '../intent/start.ts';
import { queueIntentCard } from '../intent/turn.ts';
import { briefProject } from './project-brief.ts';
import { str, ToolError, type Tool } from './types.ts';

export const INTENT_TOOLS = ['shape_it', 'restate', 'check_in', 'brainstorm_to_brief', 'brief_page'] as const;

const wrap = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (err) {
    if (err instanceof BriefError || err instanceof StartError) throw new ToolError(err.message);
    throw err;
  }
};

const lines = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? v.split('\n') : []).map((x) => clip(String(x ?? '').replace(/^\s*(?:[-*•]|\d+[.)])\s*/, ''), 200)).filter(Boolean).slice(0, 10);

export function createIntentTools(getApp: () => AppContext): Tool[] {
  const shapeIt: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'shape_it',
      description:
        'Shape it: a guided interview that fills the project brief, one question at a time. start: begin or pick up the interview for this chat\'s project (or give name to start a new project and move this chat into it; kind optional). next: the owner answered the current question (put the answer in the brief first). skip: they don\'t know or want to skip it. finish: all asked; shows the owner the one-page brief for OK. stop: pause (start picks it up). status: where it stands.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['start', 'next', 'skip', 'finish', 'stop', 'status'] },
          project: { type: 'string', description: "Project name or id (default: this chat's project)" },
          name: { type: 'string', description: 'start: a new project with this name (this chat moves into it)' },
          kind: { type: 'string', description: 'start: document, web, mobile, desktop, tool, api, extension, creative or other' },
          question: { type: 'string', description: 'next/skip: the question id (default: the current one)' },
        },
        required: ['action'],
        additionalProperties: false,
      },
    },
    summarize: (a) => `shape it: ${String(a.action ?? '')}`,
    async run(args, ctx) {
      const app = getApp();
      if (!intentOwner(app)) throw new ToolError('Shape it is only for the owner of this server.');
      const action = String(args.action ?? '');
      const conv = ctx.conversationId ? app.store.getConversation(ctx.conversationId) : undefined;
      if (action === 'start' && str(args, 'name', false).trim()) {
        if (!conv) throw new ToolError('Shape it works in a chat.');
        // This chat goes into the new project and the interview runs here.
        const made = wrap(() => createStartedProject(app, { name: args.name, kind: kindOf(args.kind) ?? null, conversationId: conv.id }));
        const v = made.shape;
        return `Started the project ${JSON.stringify(str(args, 'name', false).trim())} and moved this chat into it. ${shapeLine(v)}`;
      }
      const p = wrap(() => briefProject(app, args.project, ctx.conversationId));
      if (action === 'start') {
        const k = kindOf(args.kind);
        if (k && !getBrief(app, p.id).kind) wrap(() => updateBrief(app, p.id, { kind: k }, 'her'));
        return shapeLine(startShape(app, p.id, conv?.projectId === p.id ? conv.id : null));
      }
      if (action === 'status') return shapeLine(shapeView(app, p.id));
      if (action === 'stop') return shapeView(app, p.id) ? `${shapeLine(shapeStop(app, p.id))}` : shapeLine(undefined);
      if (action === 'next' || action === 'skip') return wrap(() => shapeLine(shapeAdvance(app, p.id, str(args, 'question', false))));
      if (action === 'finish') {
        const v = wrap(() => shapeFinish(app, p.id));
        const b = getBrief(app, p.id);
        const text = onePageBrief(b, p.name);
        if (ctx.conversationId) queueIntentCard(ctx.conversationId, { kind: 'brief-review', projectId: p.id, version: b.version, text: clip(text, 4000) });
        return `The one-page brief (version ${b.version}) is shown to the owner under your reply with OK and Change. Say in a line that it is ready for their OK; don't repeat it all.\n${shapeLine(v)}`;
      }
      throw new ToolError('action must be start, next, skip, finish, stop or status.');
    },
  };

  const restate: Tool = {
    defaultPermission: 'auto',
    // Bookkeeping: shows a card, changes nothing (it may run in Plan first and restate-first replies).
    changes: false,
    spec: {
      name: 'restate',
      description: 'Before big work: show the owner what you understood, what you will do and what you won\'t do, as a card with OK and Change. Then stop and wait for their answer; don\'t start the work in this reply.',
      parameters: {
        type: 'object',
        properties: {
          understood: { type: 'string', description: 'What you understood they want, in one or two sentences' },
          will: { type: 'array', items: { type: 'string' }, description: 'What you will do, short steps' },
          wont: { type: 'array', items: { type: 'string' }, description: "What you won't do (left out, or for later)" },
        },
        required: ['understood', 'will'],
        additionalProperties: false,
      },
    },
    summarize: () => 'restate the request',
    async run(args, ctx) {
      const app = getApp();
      if (!ctx.conversationId) throw new ToolError('restate works in a chat.');
      const conv = app.store.getConversation(ctx.conversationId);
      const p = wrap(() => briefProject(app, undefined, ctx.conversationId));
      const understood = clip(args.understood, 400);
      if (!understood) throw new ToolError('Give what you understood.');
      const will = lines(args.will);
      if (!will.length) throw new ToolError('Give what you will do (will: ["…"]).');
      const card = { kind: 'restate' as const, projectId: p.id, understood, will, wont: lines(args.wont), ...(conv?.mode === 'coding' ? { plan: true } : {}) };
      if (!queueIntentCard(ctx.conversationId, card)) throw new ToolError('restate works in a project chat of the owner.');
      return 'Shown to the owner under your reply with OK and Change. Stop here: end your reply in a line and wait for their answer.';
    },
  };

  const checkIn: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'check_in',
      description: 'The vision check-in for this chat\'s project: show (what changed in the brief since the last check-in, and whether one is due), keep (the owner says it is still what they want), adjust (they want to change it: then help them change the brief), ask (start a check-in now).',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['show', 'keep', 'adjust', 'ask'] },
          project: { type: 'string', description: "Project name or id (default: this chat's project)" },
        },
        required: ['action'],
        additionalProperties: false,
      },
    },
    summarize: (a) => `check-in: ${String(a.action ?? '')}`,
    async run(args, ctx) {
      const app = getApp();
      const p = wrap(() => briefProject(app, args.project, ctx.conversationId));
      const action = String(args.action ?? 'show');
      if (action === 'keep' || action === 'adjust') {
        answerCheckin(app, p.id, action);
        return action === 'keep' ? 'Check-in recorded: still what they want.' : 'Check-in recorded: they want to adjust. Help them change the brief now (project_brief, project_brief_item).';
      }
      if (action === 'ask') markCheckinDue(app, p.id, 'asked');
      const s = checkinState(app, p.id);
      return [`${s.due ? `A check-in is due (${s.reason}).` : 'No check-in is due.'} Last check-in: ${s.last.at ? `${s.last.at.slice(0, 10)} at version ${s.last.version} (${s.last.outcome})` : 'never'}.`, briefDiffText(s.diff)].join('\n');
    },
  };

  const brainstorm: Tool = {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'brainstorm_to_brief',
      description: "Turn this chat's talk (a brainstorm, by voice or typed) into suggestions for the project's brief: lines for the goal, must have, not doing, constraints and scope, plus open questions, decisions, assumptions and risks. They are shown to the owner for OK; nothing goes in by itself. Use it at the end of a brainstorm.",
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
    summarize: () => 'brainstorm to brief',
    async run(_args, ctx) {
      const app = getApp();
      if (!ctx.conversationId) throw new ToolError('This works in a chat.');
      wrap(() => briefProject(app, undefined, ctx.conversationId));
      const r = await brainstormToBrief(app, ctx.conversationId, { card: false });
      if (!r.offers.length) return r.reason ?? 'Nothing new for the brief.';
      queueIntentCard(ctx.conversationId, { kind: 'offers', projectId: r.offers[0]!.projectId, ids: r.offers.map((o) => o.id) });
      return `${r.offers.length} suggestions are shown to the owner under your reply, each with OK and No.`;
    },
  };

  const briefPage: Tool = {
    defaultPermission: 'auto',
    changes: false,
    spec: {
      name: 'brief_page',
      description: 'The one-page brief of a project to print or download: answers with a link (print page, Word, PDF or Markdown). Give the link to the owner as a markdown link, copied exactly.',
      parameters: {
        type: 'object',
        properties: {
          format: { type: 'string', enum: [...EXPORT_FORMATS], description: 'html (a page to print), docx (Word), pdf, md (Markdown). Default html.' },
          project: { type: 'string', description: "Project name or id (default: this chat's project)" },
        },
        additionalProperties: false,
      },
    },
    summarize: (a) => `one-page brief (${String(a.format ?? 'html')})`,
    async run(args, ctx) {
      const app = getApp();
      const p = wrap(() => briefProject(app, args.project, ctx.conversationId));
      const f = (EXPORT_FORMATS as readonly string[]).includes(String(args.format)) ? String(args.format) : 'html';
      return `The one-page brief of ${JSON.stringify(p.name)}: [${f === 'html' ? 'Open to print' : `Download (${f})`}](/api/intent/${p.id}/brief.${f})`;
    },
  };

  return [shapeIt, restate, checkIn, brainstorm, briefPage];
}
