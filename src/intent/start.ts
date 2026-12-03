// T208 A item 47: one "Start a project" button (the sidebar's "+ Project" and Today). The steps:
//   1. pick the kind (the brief's kinds) and a name, and say the idea in a line if you like;
//   2. create: the Planner project, its brief (kind, the idea as the goal) and a chat in it, with
//      Shape it started there (src/intent/shape.ts), so her first reply asks the first question;
//   3. the interview fills the brief and ends with the one-page brief for OK;
//   4. "Plan it": the planning step another part of Sara registers (setPlanHook; group B's
//      planFromBrief), else the brief opens;
//   5. the first build or draft: one message in the project's chat.
// `startProjectFlow` lists the steps so other parts can hook in; the routes and the web call them.
import type { AppContext } from '../chat.ts';
import { en } from '../i18n.ts';
import { BRIEF_KINDS, getBrief, updateBrief, type BriefKind } from '../project-brief.ts';
import { clip, intentOwner, ownProject } from './core.ts';
import { shapeAdvance, shapeView, startShape, type ShapeView } from './shape.ts';

/** What the planning step answers: a short line for the owner and whether anything was planned. */
export interface PlanResult {
  planned: boolean;
  /** Where the web goes next: the plan's own view, or the brief. */
  open: 'plan' | 'brief';
  text?: string;
  [k: string]: unknown;
}
export type PlanHook = (app: AppContext, projectId: number) => Promise<PlanResult | unknown> | PlanResult | unknown;

let planHook: PlanHook | undefined;
/** Group B (or the lead) registers the plan step (`planFromBrief`); undefined clears it. */
export function setPlanHook(fn: PlanHook | undefined): void {
  planHook = fn;
}
export const hasPlanHook = (): boolean => Boolean(planHook);

export class StartError extends Error {}

/** Step 2: the project, its brief and its chat, with Shape it started in the chat. */
export function createStartedProject(app: AppContext, input: { name?: unknown; kind?: unknown; idea?: unknown; conversationId?: string }): { projectId: number; conversationId: string; shape: ShapeView } {
  if (!intentOwner(app)) throw new StartError(en('Only the owner can start projects here.'));
  const name = String(input.name ?? '').replace(/\s+/g, ' ').trim();
  if (!name) throw new StartError(en('Give the project a name.'));
  if (name.length > 80) throw new StartError(en('Keep the name under 80 characters.'));
  const kind = input.kind === undefined || input.kind === null || input.kind === '' ? null : String(input.kind);
  if (kind !== null && !(BRIEF_KINDS as readonly string[]).includes(kind)) throw new StartError(`Pick a kind: ${BRIEF_KINDS.join(', ')}.`);
  const idea = clip(input.idea, 1000);
  const pl = app.planner!;
  if (pl.projects(true).some((p) => p.name.toLowerCase() === name.toLowerCase())) throw new StartError(en('A project with that name exists already. Pick another name.'));
  const projectId = pl.projectId(name)!;
  const patch: Record<string, unknown> = {};
  if (kind) patch.kind = kind as BriefKind;
  if (idea) patch.goal = idea;
  if (Object.keys(patch).length) updateBrief(app, projectId, patch, 'owner');
  // A chat she is in already moves into the project (her tool); else a new chat for it.
  const have = input.conversationId ? app.store.getConversation(input.conversationId) : undefined;
  if (have) app.store.setProject([have.id], projectId);
  const conv = have ?? app.store.createConversation({ title: name, projectId, titleSource: 'owner' });
  startShape(app, projectId, conv.id);
  app.events?.publish({ type: 'planner', what: 'tasks' });
  return { projectId, conversationId: conv.id, shape: shapeView(app, projectId)! };
}

/** Step 4: plan the project from its brief (the registered plan step), else open the brief. */
export async function planStartedProject(app: AppContext, projectId: number): Promise<PlanResult> {
  if (!ownProject(app, projectId)) throw new StartError('No such project.');
  if (!planHook) return { planned: false, open: 'brief' };
  const r = (await planHook(app, projectId)) as Partial<PlanResult> | undefined;
  return { ...(r && typeof r === 'object' ? r : {}), planned: r?.planned !== false, open: r?.open === 'brief' ? 'brief' : 'plan' };
}

/** Step 5: what the first step of the work is (a draft for documents and creative work, else a first build). */
export function firstStepOf(app: AppContext, projectId: number): 'draft' | 'build' {
  const k = getBrief(app, projectId).kind;
  return k === 'document' || k === 'creative' ? 'draft' : 'build';
}

/** The steps, in order, for other parts to hook into (the lead wires group B's planner here). */
export const startProjectFlow = {
  kinds: BRIEF_KINDS,
  create: createStartedProject,
  interview: (app: AppContext, projectId: number, conversationId: string | null): ShapeView => startShape(app, projectId, conversationId),
  answered: (app: AppContext, projectId: number, questionId?: string): ShapeView => shapeAdvance(app, projectId, questionId),
  plan: planStartedProject,
  firstStep: firstStepOf,
  setPlanHook,
} as const;
