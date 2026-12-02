// T207 B: "Ask her to fix it" (a red CI run) and "Start a fix" (a site down, new error lines in a
// log): a new coding conversation in that project with what went wrong, and her first turn in it.
// One problem starts one conversation: a second press opens the same one.
import type { AppContext } from '../chat.ts';
import { clip } from '../tools/types.ts';
import { ShipError } from './common.ts';
import { ciFixPrompt } from './ci.ts';
import { shipStore } from './store.ts';
import { uptimeFixPrompt } from './uptime.ts';

export async function startFix(app: AppContext, runId: number, runBackground: (conversationId: string, content: string) => Promise<void>): Promise<{ conversationId: string; started: boolean }> {
  const st = shipStore(app);
  const run = st.run(runId);
  if (!run || !['ci', 'uptime', 'log'].includes(run.kind)) throw new ShipError('That problem is gone.', 404);
  const had = run.data.conversationId as string | undefined;
  if (had && app.store.getConversation(had)) return { conversationId: had, started: false };
  const ws = run.workspace;
  const prompt = run.kind === 'ci' ? ciFixPrompt(run) : uptimeFixPrompt(run);
  const title = run.kind === 'ci' ? `Fix CI: ${clip(String(run.data.job ?? run.title), 50)}` : `Fix: ${clip(run.title, 55)}`;
  const conv = app.store.createConversation({ title, mode: 'coding', workspace: ws });
  st.updateRun(run.id, { data: { conversationId: conv.id } });
  void runBackground(conv.id, prompt).catch((err) => console.warn(`shipping fix: ${(err as Error).message}`));
  return { conversationId: conv.id, started: true };
}
