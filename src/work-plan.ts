// G3 (docs/ROADMAP_AFTER_3.42.md, Track G): a live task list for the job, and Plan first.
//
// `work_plan` keeps the steps of the current job in a coding chat: she sets the list, marks a step
// doing when she starts it and done when it is done. Each call answers with the whole list in a fixed
// form; the result card (`{ kind: 'plan' }`, src/cards.ts) is read from that answer, so the web's run
// timeline (web/work-plan.js) and the chat apps' progress message (src/bridges/progress.ts) show the
// same quiet checklist, and a reload or a restart reads the list back from the chat's last call.
//
// Plan first (`/plan` or the coding chat's menu): a turn that may only read, search and look, and
// write the plan; nothing that changes a file or runs a command is offered or can run until the
// owner presses Go. Go is an ordinary turn (the usual approvals) told to work through the list.
//
// T137: acceptance criteria. With "set" she may also give 2 to 5 short criteria ("done when ..."); they
// are kept with the list, shown under it as a second quiet checklist, and marked with "met" once she
// has checked one. The done gate (src/done-gate.ts) asks once for the ones not checked yet.
import { ToolError, type Tool } from './tools/types.ts';
import { toolEffect } from './tools/effects.ts';
import type { ChatMessage } from './providers/types.ts';
import type { Conversation, StoredMessage } from './store.ts';

export const WORK_PLAN = 'work_plan';
export type PlanState = 'todo' | 'doing' | 'done';
export interface PlanItem {
  text: string;
  state: PlanState;
}
export const PLAN_MAX = 30;
const ITEM_MAX = 160;

/** The list of each chat (conversation ids are unique across companions). */
const BOOK = new Map<string, PlanItem[]>();
/** T137: the job's acceptance criteria (state 'todo' or 'done' = met), kept beside its list. */
const CRITERIA = new Map<string, PlanItem[]>();
export const CRITERIA_MAX = 8;

const MARK: Record<PlanState, string> = { todo: ' ', doing: '>', done: 'x' };
const STATE_OF: Record<string, PlanState> = { ' ': 'todo', '>': 'doing', x: 'done' };

const clean = (v: unknown): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, ITEM_MAX);

/** The fixed form every call answers with (the card is read back from it). */
export function planText(items: PlanItem[], criteria: PlanItem[] = []): string {
  if (!items.length) return 'The task list is empty.';
  const done = items.filter((i) => i.state === 'done').length;
  const lines = [`Task list (${done} of ${items.length} done):`, ...items.map((it, n) => `${n + 1}. [${MARK[it.state]}] ${it.text}`)];
  if (criteria.length) {
    const met = criteria.filter((c) => c.state === 'done').length;
    lines.push(`Done when (${met} of ${criteria.length} checked):`, ...criteria.map((c, n) => `C${n + 1}. [${c.state === 'done' ? 'x' : ' '}] ${c.text}`));
  }
  return lines.join('\n');
}

/** The result card: the list read from the tool's (scrubbed) answer. */
export function planCardOf(output: string): { kind: 'plan'; items: PlanItem[]; criteria?: PlanItem[] } | undefined {
  const items: PlanItem[] = [];
  for (const m of output.matchAll(/^\d{1,2}\. \[([ x>])\] (.+)$/gm)) items.push({ text: m[2].slice(0, ITEM_MAX), state: STATE_OF[m[1]] });
  if (!items.length && !/^The task list is empty\.$/m.test(output)) return undefined;
  const criteria: PlanItem[] = [];
  for (const m of output.matchAll(/^C\d{1,2}\. \[([ x])\] (.+)$/gm)) criteria.push({ text: m[2].slice(0, ITEM_MAX), state: m[1] === 'x' ? 'done' : 'todo' });
  return { kind: 'plan', items: items.slice(0, PLAN_MAX), ...(criteria.length && items.length ? { criteria: criteria.slice(0, CRITERIA_MAX) } : {}) };
}

/** The chat's list now (a copy). */
export function workPlanOf(conversationId: string): PlanItem[] {
  return (BOOK.get(conversationId) ?? []).map((i) => ({ ...i }));
}

/** T137: the job's acceptance criteria now (a copy; 'done' = checked and met). */
export function workCriteriaOf(conversationId: string): PlanItem[] {
  return (CRITERIA.get(conversationId) ?? []).map((i) => ({ ...i }));
}

/** The steps not done yet, for the budget's summary and the Continue line. */
export function workPlanLeft(conversationId: string): string[] {
  return (BOOK.get(conversationId) ?? []).filter((i) => i.state !== 'done').map((i) => i.text);
}

/** At the start of a turn: the list from the chat's last work_plan call (after a restart). */
export function primeWorkPlan(store: { messages(id: string): StoredMessage[] }, conversationId: string): void {
  if (BOOK.has(conversationId)) return;
  try {
    const last = store.messages(conversationId).findLast((m) => m.role === 'tool' && m.meta?.name === WORK_PLAN && (m.meta?.status ?? 'ok') === 'ok' && (m.meta?.card as { kind?: string } | undefined)?.kind === 'plan');
    const card = last?.meta?.card as { items?: PlanItem[]; criteria?: PlanItem[] } | undefined;
    if (Array.isArray(card?.items)) BOOK.set(conversationId, card.items.map((i) => ({ text: clean(i.text), state: i.state === 'done' || i.state === 'doing' ? i.state : 'todo' })));
    if (Array.isArray(card?.criteria)) CRITERIA.set(conversationId, card.criteria.slice(0, CRITERIA_MAX).map((i) => ({ text: clean(i.text), state: i.state === 'done' ? 'done' : 'todo' })));
  } catch {
    /* a chat that can't be read starts with no list */
  }
}

/** Test seam: forget a chat's list. */
export function forgetWorkPlan(conversationId: string): void {
  BOOK.delete(conversationId);
  CRITERIA.delete(conversationId);
}

const stepsOf = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? v.split('\n') : []).map((x) => clean(typeof x === 'object' && x ? (x as { text?: unknown }).text : x).replace(/^(?:\d{1,2}[.)]|[-*•]|\[[ x>]\])\s*/, '')).filter(Boolean);
const numOf = (v: unknown, len: number): number => {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n) || n < 1 || n > len) throw new ToolError(len ? `step must be a number from 1 to ${len} (the step's number on the list).` : 'The task list is empty: set it first (action "set" with steps).');
  return n - 1;
};

export const workPlanTool: Tool = {
  defaultPermission: 'auto',
  // Bookkeeping: it changes nothing outside the list (no receipt backs a claim with it).
  changes: false,
  spec: {
    name: WORK_PLAN,
    description:
      'Your task list for the current job, shown to the owner as a checklist. Use it for work with several steps. action "set": the whole list in order (steps: short, checkable steps; replaces the old list), and with it criteria: 2 to 5 short acceptance criteria, each a thing you can check at the end ("the new test passes", "the page shows the total"). "doing": the step (number) you start now. "done": a step you have really finished (its check passed). "met": a criterion (number) you checked and saw met. "add": steps (or criteria) to add at the end. "show": the list. Keep it current as you work; mark done or met only what is.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['set', 'doing', 'done', 'met', 'add', 'show'] },
        steps: { type: 'array', items: { type: 'string' }, description: 'For set and add: the steps, in order' },
        criteria: { type: 'array', items: { type: 'string' }, description: 'For set (and add): short acceptance criteria you will check before you call the job done' },
        step: { type: 'integer', description: 'For doing and done: the step number on the list (1 = first)' },
        criterion: { type: 'integer', description: 'For met: the criterion number (1 = first)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  summarize: (a) => {
    const act = String(a.action ?? '');
    if (act === 'set') return `task list: ${Array.isArray(a.steps) ? a.steps.length : 0} steps`;
    if (act === 'doing' || act === 'done') return `task list: step ${String(a.step ?? '')} ${act}`;
    if (act === 'met') return `task list: criterion ${String(a.criterion ?? '')} met`;
    return `task list ${act}`.trim();
  },
  async run(args, ctx) {
    const id = ctx.conversationId;
    if (!id) throw new ToolError('The task list works in a chat.');
    const action = String(args.action ?? '');
    const list = workPlanOf(id);
    const crit = workCriteriaOf(id);
    if (action === 'set') {
      const steps = stepsOf(args.steps);
      if (!steps.length) throw new ToolError('Give the steps: steps: ["first step", "second step", …].');
      BOOK.set(id, steps.slice(0, PLAN_MAX).map((text) => ({ text, state: 'todo' })));
      // A new list is a new job: its criteria replace the old ones (none given: none kept).
      CRITERIA.set(id, stepsOf(args.criteria).slice(0, CRITERIA_MAX).map((text) => ({ text, state: 'todo' })));
    } else if (action === 'add') {
      const steps = stepsOf(args.steps);
      const more = stepsOf(args.criteria);
      if (!steps.length && !more.length) throw new ToolError('Give the steps to add: steps: ["…"].');
      if (more.length && !list.length) throw new ToolError('The task list is empty: set it first (action "set" with steps and criteria).');
      if (steps.length) BOOK.set(id, [...list, ...steps.map((text) => ({ text, state: 'todo' as const }))].slice(0, PLAN_MAX));
      if (more.length) CRITERIA.set(id, [...crit, ...more.map((text) => ({ text, state: 'todo' as const }))].slice(0, CRITERIA_MAX));
    } else if (action === 'met') {
      if (!crit.length) throw new ToolError('There are no acceptance criteria on the list: give them with action "set" (criteria) or "add".');
      const n = Math.floor(Number(args.criterion ?? args.step));
      if (!Number.isFinite(n) || n < 1 || n > crit.length) throw new ToolError(`criterion must be a number from 1 to ${crit.length} (C1 = 1).`);
      crit[n - 1].state = 'done';
      CRITERIA.set(id, crit);
    } else if (action === 'doing') {
      const n = numOf(args.step, list.length);
      // One step at a time: one that was started and not marked done goes back to open.
      for (const it of list) if (it.state === 'doing') it.state = 'todo';
      list[n].state = 'doing';
      BOOK.set(id, list);
    } else if (action === 'done') {
      const n = numOf(args.step, list.length);
      list[n].state = 'done';
      BOOK.set(id, list);
    } else if (action !== 'show') throw new ToolError('action must be set, doing, done, met, add or show.');
    return planText(workPlanOf(id), workCriteriaOf(id));
  },
};

// ------------------------------------------------------------------------------------------------
// Plan first, then Go
// ------------------------------------------------------------------------------------------------

/** What a turn is for the plan: 'first' (read and plan only), 'go' (run the plan), or neither. */
export function planMode(conv: Pick<Conversation, 'mode' | 'partner'>, opts: { planFirst?: boolean; planGo?: boolean; group?: unknown; replay?: unknown }): 'first' | 'go' | undefined {
  if (conv.mode !== 'coding' || conv.partner || opts.group || opts.replay) return undefined;
  return opts.planFirst ? 'first' : opts.planGo ? 'go' : undefined;
}

/** The turn options from a web message's `plan` field (only in coding chats). */
export function planTurnOpts(v: unknown, conv: Pick<Conversation, 'mode' | 'partner'>): { planFirst?: true; planGo?: true } {
  if (conv.mode !== 'coding' || conv.partner) return {};
  return v === 'first' ? { planFirst: true } : v === 'go' ? { planGo: true } : {};
}

/** A tool Plan first may use: it only reads, searches or looks (and the task list itself). */
export function planReadTool(t: Tool): boolean {
  if (t.spec.name === WORK_PLAN) return true;
  if (t.runsCommands || t.spec.name === 'run_code' || t.spec.name.startsWith('mcp_')) return false;
  return toolEffect(t) === 'reads';
}

/**
 * Plan first: only the read-only tools are offered and may run in this turn (a write or a command
 * the model asks for anyway is "not available here" and never runs). Other turns: unchanged.
 */
export function planFirstTools<T extends Tool>(mode: 'first' | 'go' | undefined, tools: T[], turnTools?: { revoke(names: ReadonlySet<string>): void }): T[] {
  if (mode !== 'first') return tools;
  const keep = tools.filter(planReadTool);
  const gone = new Set(tools.filter((t) => !keep.includes(t)).map((t) => t.spec.name));
  if (gone.size) turnTools?.revoke(gone);
  return keep;
}

/** The app's note for the step: Plan first on every step, Go on the first one. */
export function workPlanNotes(mode: 'first' | 'go' | undefined, step: number, ownerName: string | undefined): ChatMessage[] {
  const owner = ownerName?.trim() || 'the owner';
  if (mode === 'first') {
    return [{ role: 'system', content: `[Note from the app: Plan first. ${owner} wants a plan before anything changes. In this reply only read, search and look: tools that change files or run commands are not available until ${owner} presses Go. Look at what you need, then set the plan with work_plan (action "set": short steps in order, each one you can check, and a few short acceptance criteria), and end with a short summary of the plan and any question you have. Don't write the change itself yet.]` }];
  }
  if (mode === 'go' && step === 0) {
    return [{ role: 'user', content: `[Note from the app: ${owner} pressed Go on the plan on your task list (work_plan). Carry it out now, step by step: mark each step "doing" when you start it and "done" when it is really done. If the plan has to change, change the list and say why.]` }];
  }
  return [];
}
