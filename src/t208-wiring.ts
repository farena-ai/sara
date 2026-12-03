// T208 lead wiring: the wave 1 groups were built side by side and expose hooks for each other. This file
// joins them once, at start (imported by main.ts):
//   - A's "Plan it" step in Start a project calls B's planFromBrief (a draft shown for OK; nothing made yet);
//   - B's "Make a test" on a "done means" calls C's testsFromDoneMeans (she writes it in the project's chat).
import { setPlanHook } from './intent/start.ts';
import { planFromBrief } from './project-plan.ts';
import { setDoneTestWriter } from './done-means.ts';
import { testsFromDoneMeans } from './build/done-tests.ts';
import './t208-asks.ts'; // plan drafts and her brief suggestions in Waiting on you (item 52)

let joined = false;
export function joinT208(): void {
  if (joined) return;
  joined = true;
  setPlanHook((app, projectId) => planFromBrief(app, projectId));
  setDoneTestWriter(async (app, projectId, item) => {
    const r = await testsFromDoneMeans(app, projectId, [item.id]);
    void r.done.catch(() => undefined);
    return { test: undefined, message: `She is writing a test for this in the project chat (${r.conversationId}); it is linked when it exists.` };
  });
}
