// T208 A item 7: the open questions queue. She queues a question in the brief (project_brief_item, list
// questions) instead of stopping the work when the answer isn't blocking, and goes on with a sensible
// assumption. The questions reach the owner together at a good moment: a card under her reply with the
// ones she queued in it, the Today tile and the evening wrap-up line; a blocking question also goes
// to the phone at once (quiet hours respected). The owner's answer goes into the brief (the core's
// PATCH /api/projects/:id/brief/questions/:q), and her next reply in the project is told about it.
import type { AppContext } from '../chat.ts';
import { ownChat } from '../home-chat.ts';
import { quietNow } from '../life.ts';
import { briefHistory, briefItems, briefItemsAcross, onBriefChange, updateBriefItem, type BriefItem } from '../project-brief.ts';
import { clip, intentOwner } from './core.ts';

/** The ids of questions she added to a project after `version` that are still open. */
export function questionsAddedSince(app: AppContext, projectId: number, version: number): string[] {
  const added = briefHistory(app, projectId, { sinceVersion: version, limit: 500 })
    .filter((c) => c.by === 'her' && c.before === null && c.field.startsWith('questions.'))
    .map((c) => c.field.slice('questions.'.length));
  if (!added.length) return [];
  const open = new Set(briefItems(app, projectId, 'questions').filter((q) => q.status === 'open').map((q) => q.id));
  return [...new Set(added)].filter((id) => open.has(id)).reverse();
}

/** Marks questions as put to the owner (askedAt now). */
export function markAsked(app: AppContext, projectId: number, ids: string[]): void {
  const now = app.now().toISOString();
  const items = briefItems(app, projectId, 'questions');
  for (const id of ids) {
    const q = items.find((x) => x.id === id);
    if (q && !q.askedAt) updateBriefItem(app, projectId, 'questions', id, { askedAt: now }, 'her');
  }
}

export interface QueuedQuestion {
  projectId: number;
  projectName: string;
  id: string;
  text: string;
  why: string;
  blocking: boolean;
  askedAt: string | null;
}

/** Every open question across the owner's active projects, blocking ones first, then oldest first. */
export function questionQueue(app: AppContext): QueuedQuestion[] {
  if (!intentOwner(app)) return [];
  return briefItemsAcross(app, 'questions', { status: 'open' })
    .map(({ projectId, projectName, item }) => ({ projectId, projectName, id: item.id, text: item.text, why: item.why ?? '', blocking: item.blocking === true, askedAt: item.askedAt ?? null, createdAt: item.createdAt }))
    .sort((a, b) => Number(b.blocking) - Number(a.blocking) || a.createdAt.localeCompare(b.createdAt))
    .map(({ createdAt: _c, ...q }) => q);
}

/** The evening wrap-up's line (undefined: nothing waiting). */
export function questionsWrapLine(app: AppContext): string | undefined {
  const q = questionQueue(app);
  if (!q.length) return undefined;
  const projects = new Set(q.map((x) => x.projectName)).size;
  return `${q.length} question${q.length === 1 ? '' : 's'} from her ${q.length === 1 ? 'waits' : 'wait'} in ${projects === 1 ? JSON.stringify(q[0]!.projectName) : `${projects} projects`}: ${clip(q[0]!.text, 120)}`;
}

let listening = false;

/** A blocking question she adds goes to the phone at once (registered once, at start). */
export function listenForBlockingQuestions(): void {
  if (listening) return;
  listening = true;
  onBriefChange((e) => {
    if (e.by !== 'her' || !intentOwner(e.app)) return;
    for (const c of e.changes) {
      if (!c.field.startsWith('questions.') || c.before !== null || !c.after) continue;
      let q: BriefItem<'questions'> | undefined;
      try {
        q = briefItems(e.app, e.projectId, 'questions').find((x) => x.id === c.field.slice('questions.'.length));
      } catch {
        continue;
      }
      if (!q || q.blocking !== true || q.status !== 'open') continue;
      if (quietNow(e.app)) continue;
      const conv = q.source ?? ownChat(e.app)?.id ?? '';
      void e.app.push?.notifyOwner('She needs an answer to go on', clip(q.text, 180), conv, `brief-q-${e.projectId}-${c.field}`).catch(() => {});
    }
  });
}
