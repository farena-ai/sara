// T207 item 25: her tool for the to-do sync (src/todo-sync.ts). She can say how it stands, sync now
// and stop. A sync the owner has not OK'd yet (the first one, or the first after a stop) asks first:
// the card shows the preview (what would come in, go out, pair up), and nothing is written before Allow.
// Keys are never handled in chat: they are pasted on the service's Settings page.
import { isService, planLine, SERVICE_NAMES, SYNC_SERVICES, todoSyncFor, type SyncService, type TodoSync } from '../todo-sync.ts';
import { str, ToolError, type Tool } from './types.ts';

const ACTIONS = ['status', 'sync', 'stop'] as const;
type AppLike = Parameters<typeof todoSyncFor>[0];

function service(args: Record<string, unknown>): SyncService {
  const s = str(args, 'service').trim().toLowerCase();
  if (!isService(s)) throw new ToolError(`service is one of ${SYNC_SERVICES.join(', ')}.`);
  return s;
}

function statusLine(sync: TodoSync): string {
  return sync
    .views()
    .map((v) => {
      if (!v.connected) return `${v.name}: not set up (Settings → Connections → ${v.name}).`;
      if (!v.on || !v.approved) return `${v.name}: set up, not syncing (the owner OKs the first sync after a preview). Planner project: ${v.project}.`;
      const last = v.last ? ` Last sync ${v.last.at}: ${v.last.broughtIn} in, ${v.last.sentOut} out, ${v.last.updatedHere + v.last.updatedThere} changes, ${v.last.conflicts} conflicts${v.last.failed ? `, ${v.last.failed} failed` : ''}.` : '';
      return `${v.name}: syncing every ${v.everyMin} min with the Planner project "${v.project}" (${v.links} linked).${last}${v.lastError ? ` Last problem: ${v.lastError}` : ''}`;
    })
    .join('\n');
}

export function createTodoSyncTool(app: () => AppLike | undefined): Tool {
  const syncOf = () => {
    const a = app();
    const s = a ? todoSyncFor(a) : undefined;
    if (!s) throw new ToolError('The Planner is not available here.');
    return s;
  };
  return {
    defaultPermission: 'auto',
    changes: true,
    spec: {
      name: 'todo_sync',
      description:
        'Two-way sync of Planner to-dos with Todoist, Notion, Obsidian or Linear. action "status": how each service stands. "sync": sync one service now (the first sync shows the owner a preview and waits for his OK). "stop": stop syncing one service (both sides stay as they are). Keys are set on the Settings page, never in chat.',
      parameters: {
        type: 'object',
        properties: { action: { type: 'string', enum: [...ACTIONS] }, service: { type: 'string', enum: [...SYNC_SERVICES] } },
        required: ['action'],
        additionalProperties: false,
      },
    },
    // The first sync (or the first after a stop) always asks, even where no preview could be made.
    asksFirst: (a) => {
      if (a.action !== 'sync' || !isService(String(a.service ?? '').toLowerCase())) return false;
      const c = syncOf().config(String(a.service).toLowerCase() as SyncService);
      return !(c.approved && c.on);
    },
    summarize: (a) => (a.action === 'status' ? 'To-do sync: how it stands' : `To-do sync: ${String(a.action)} ${SERVICE_NAMES[a.service as SyncService] ?? String(a.service ?? '')}`),
    async prepare(args) {
      if (args.action !== 'sync') return {};
      const sync = syncOf();
      const s = service(args);
      const c = sync.config(s);
      if (c.approved && c.on) return {};
      if (!sync.connected(s)) return { refuse: `${SERVICE_NAMES[s]} isn’t set up yet. The owner pastes the key on Settings → Connections → ${SERVICE_NAMES[s]}.` };
      try {
        const plan = await sync.preview(s);
        return { ask: true, summary: `First sync with ${SERVICE_NAMES[s]} (Planner project "${c.project}"). ${planLine(s, plan, true)} Nothing is written before you allow it.` };
      } catch (err) {
        return { refuse: `${SERVICE_NAMES[s]}: ${(err as Error).message}` };
      }
    },
    async run(args) {
      const action = String(args.action ?? '');
      if (!(ACTIONS as readonly string[]).includes(action)) throw new ToolError('action is status, sync or stop.');
      const sync = syncOf();
      if (action === 'status') return statusLine(sync);
      const s = service(args);
      if (action === 'stop') {
        sync.stop(s);
        return `Stopped syncing with ${SERVICE_NAMES[s]}. Both sides stay as they are; starting again shows a preview first.`;
      }
      const c = sync.config(s);
      // Reached only after the card was allowed when this is the first sync (prepare asked).
      const plan = c.approved && c.on ? await sync.syncNow(s) : await sync.start(s);
      return planLine(s, plan, false) + (plan.failed.length ? `\nProblems: ${plan.failed.slice(0, 5).join('; ')}` : '');
    },
  };
}
