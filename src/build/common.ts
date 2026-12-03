// T208 group C: what the build loop's parts share: the project and its workspace, a coding chat in
// the project, and one of her turns run in the background with what it really did (the receipts).
import type { AppContext, ChatEvent, TurnOptions } from '../chat.ts';
import { en } from '../i18n.ts';
import type { Project } from '../planner.ts';
import type { Receipt } from '../receipts.ts';
import { workspaceDir, workspacesBase } from '../tools/workspace.ts';
import { BuildError, clip } from './store.ts';

/** The owner's own project (never a channel's built-in one). */
export function buildProject(app: AppContext, projectId: number): Project {
  const p = app.planner?.projects(true).find((x) => x.id === projectId && !x.builtin);
  if (!p) throw new BuildError(en('Project not found'), 404);
  return p;
}

/** The project's workspace folder; code-only parts refuse a project without one. */
export function codeDir(app: AppContext, p: Project): string {
  if (!p.workspace) throw new BuildError(en('This project has no workspace yet, so there is no code to build.'), 409);
  try {
    return workspaceDir(workspacesBase(app), p.workspace);
  } catch {
    throw new BuildError(en('This project has no workspace yet, so there is no code to build.'), 409);
  }
}

/** A new coding chat in the project (its workspace when it has one). */
export function projectChat(app: AppContext, p: Project, title: string): string {
  return app.store.createConversation({ title: clip(title, 120), projectId: p.id, ...(p.workspace ? { workspace: p.workspace, mode: 'coding' as const } : {}) }).id;
}

export interface TurnResult {
  reply: string;
  receipts: Receipt[];
  error?: string;
  /** Her turn was stopped. */
  stopped?: boolean;
}

/**
 * One of her turns in a conversation, in the background (Stop, approvals and budgets as for any
 * background turn), and what it really did: the tool calls with their results in order.
 */
export async function herTurn(app: AppContext, conversationId: string, content: string, opts: TurnOptions = {}, tap?: (ev: ChatEvent) => void): Promise<TurnResult> {
  const run = app.runTracked;
  if (!run) return { reply: '', receipts: [], error: en('Background work is not available on this server.') };
  const calls = new Map<string, { name: string; args: Record<string, unknown> }>();
  const receipts: Receipt[] = [];
  let reply = '';
  let error: string | undefined;
  try {
    await run(conversationId, content, (ev) => {
      if (ev.type === 'tool_call') {
        calls.set(ev.id, { name: ev.name, args: ev.args ?? {} });
        reply = '';
      } else if (ev.type === 'tool_result') receipts.push({ name: ev.name, status: ev.status, args: calls.get(ev.id)?.args ?? {}, output: ev.output });
      else if (ev.type === 'token') reply += ev.text;
      else if (ev.type === 'replace') reply = ev.text;
      else if (ev.type === 'error') error = ev.message;
      tap?.(ev);
    }, opts);
  } catch (err) {
    error = (err as Error).message;
  }
  return { reply: reply.trim(), receipts, ...(error ? { error: clip(error, 400) } : {}) };
}

/** Owner words in her prompts. */
export const ownerName = (app: AppContext): string => app.settings.get().ownerName?.trim() || 'the owner';

/** Her picture store (every app of the owner has one). */
export function uploadsOf(app: AppContext): NonNullable<AppContext['uploads']> {
  if (!app.uploads) throw new BuildError(en('The screenshot did not work.'), 503);
  return app.uploads;
}
