// T208 A: what the server starts and stops for the intent helpers (src/intent/*).
// - startIntent(app): a blocking question she adds goes to the phone; a milestone card moved on a
//   project's board makes a vision check-in due. Once per companion app (main.ts).
// - dropIntent(app, projectId): a project was deleted (routes/planner.ts), its helpers' rows go too.
import type { AppContext } from '../chat.ts';
import { boardFor } from '../board.ts';
import { isMilestoneCard, markCheckinDue, dropCheckins } from './checkin.ts';
import { intentDb, intentOwner, ownProject } from './core.ts';
import { dropOffers } from './offers.ts';
import { listenForBlockingQuestions } from './questions.ts';
import { dropShape } from './shape.ts';

const started = new WeakSet<object>();

export function startIntent(app: AppContext): void {
  listenForBlockingQuestions();
  if (!app.planner || started.has(app.planner) || !intentOwner(app)) return;
  started.add(app.planner);
  const board = app.board ?? boardFor(app.planner);
  board.listeners.add((ev) => {
    if (ev.what !== 'moved' || ev.taskId === undefined) return;
    try {
      const card = board.card(ev.taskId);
      if (!card?.projectId || !isMilestoneCard(card) || !ownProject(app, card.projectId)) return;
      const col = board.column(card.columnId);
      // A milestone that moved to Review or Done is a milestone reached.
      if (col && (col.role === 'done' || /review/i.test(col.name))) markCheckinDue(app, card.projectId, 'milestone');
    } catch (err) {
      console.warn(`intent: ${(err as Error).message}`);
    }
  });
}

export function dropIntent(app: AppContext, projectId: number): void {
  try {
    dropShape(app, projectId);
    dropOffers(app, projectId);
    dropCheckins(app, projectId);
    intentDb(app).prepare('DELETE FROM intent_seen WHERE project_id = ?').run(projectId);
  } catch (err) {
    console.warn(`intent: ${(err as Error).message}`);
  }
}
