// T212 wave 2, group K: her tools for the owner's platform items (the owner's only; not for members
// or the demo; registered in src/main.ts).
//   project_lesson  the project's lessons and mistakes (P5): list, add (she marks a mistake she made),
//                   remove one she added. He edits them on the project card.
//   overnight_run   make an overnight run of commands (P4); always asks first (it runs commands).
//   overnight_runs  list the runs and the last morning report; stop or resume one.
//   offline_status  what happens when the internet drops (P8).
//   my_tests        his own test sets (P6): list them and the scores; start a run (asks first).
import type { AppContext } from '../chat.ts';
import { offlineLine, offlineView } from '../offline-fallback.ts';
import { reportText, runLine } from '../overnight.ts';
import type { Tool } from './types.ts';
import { ToolError } from './types.ts';

const owner = (app: AppContext, what: string) => {
  if (app.member || app.demo) throw new ToolError(`${what} are the owner’s.`);
};
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export function createPlatformPlusTools(getApp: () => AppContext): Tool[] {
  return [
    {
      spec: {
        name: 'project_lesson',
        description:
          'The coding project’s list of lessons and mistakes (he can see and edit it on the project card; it is put in front of you whenever you work on the project). list: the lines. add: one short line, kind "mistake" for something that went wrong (what you did) with "fix" (what to do instead), or kind "lesson" for something that works here. Add a mistake right after you made one and fixed it, so it does not happen again; an existing line is counted again instead of added twice. remove: a line by its number (only ones you added, unless he asked).',
        parameters: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['list', 'add', 'remove'] },
            project: { type: 'string', description: 'The project folder in the workspace (default: the only or first one).' },
            kind: { type: 'string', enum: ['lesson', 'mistake'] },
            text: { type: 'string' },
            fix: { type: 'string' },
            id: { type: 'number' },
          },
          required: ['action'],
        },
      },
      defaultPermission: 'auto',
      changes: true,
      summarize: (a) => (a.action === 'add' ? `Project ${String(a.kind ?? 'lesson')}: ${String(a.text ?? '').slice(0, 80)}` : a.action === 'remove' ? `Remove project lesson #${String(a.id ?? '?')}` : 'List the project’s lessons'),
      async run(args, ctx) {
        const app = getApp();
        owner(app, 'Project lessons');
        const conv = ctx.conversationId ? app.store.getConversation(ctx.conversationId) : undefined;
        const ws = conv?.workspace ?? 'main';
        if (!app.projects) throw new ToolError('Project lessons are not available here.');
        const paths = app.projects.knownPaths(ws);
        const want = str(args.project);
        const path = want ? (paths.find((p) => p === want || p.endsWith(`/${want}`)) ?? want) : (paths[0] ?? '.');
        const L = app.projects.lessons;
        if (args.action === 'add') {
          const { lesson, again } = L.add(ws, path, { kind: args.kind, text: args.text, fix: args.fix }, 'sara');
          return again ? `Already on the list (#${lesson.id}); counted again (${lesson.seen} times).` : `Added #${lesson.id} to ${path}.`;
        }
        if (args.action === 'remove') {
          const l = L.get(Number(args.id));
          if (!l || l.workspace !== ws) throw new ToolError(`There is no lesson #${String(args.id)} here.`);
          L.remove(l.id);
          return `Removed #${l.id}.`;
        }
        const list = L.list(ws, path);
        if (!list.length) return `No lessons or mistakes for ${path} yet.`;
        return list.map((l) => `#${l.id} ${l.kind}${l.pinned ? ' (pinned)' : ''}${l.seen > 1 ? ` ×${l.seen}` : ''}: ${l.text}${l.fix ? ` → ${l.fix}` : ''}`).join('\n');
      },
    },
    {
      spec: {
        name: 'overnight_run',
        description:
          'Make an overnight run: up to 12 shell commands in the chat’s workspace, one after the other, in his quiet hours (or now). Each step is a checkpoint: a stopped, failed or interrupted run resumes from the next step not done. It runs with a CPU cap (2 cores by default), pauses when the server is too busy or the month’s model spending passes the run’s cap, and the morning report says what finished. Always asks him first.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            steps: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, command: { type: 'string' }, minutes: { type: 'number' } }, required: ['command'] } },
            now: { type: 'boolean', description: 'Start now instead of waiting for the quiet hours.' },
            stopOnFail: { type: 'boolean', description: 'Stop at the first failed step (default true).' },
            maxUsd: { type: 'number', description: 'Pause when model spending this month grows by this much during the run.' },
          },
          required: ['steps'],
        },
      },
      defaultPermission: 'ask',
      runsCommands: true,
      changes: true,
      asksFirst: () => true,
      summarize: (a) => {
        const steps = Array.isArray(a.steps) ? (a.steps as { command?: unknown }[]) : [];
        return `Overnight run${a.title ? ` “${String(a.title).slice(0, 60)}”` : ''}: ${steps.map((s) => String(s?.command ?? '')).join(' → ').slice(0, 300)}`;
      },
      async run(args, ctx) {
        const app = getApp();
        owner(app, 'Overnight runs');
        const { overnightFor } = await import('../overnight-app.ts');
        const o = overnightFor(app);
        if (!o) throw new ToolError('Overnight runs are not available here.');
        const conv = ctx.conversationId ? app.store.getConversation(ctx.conversationId) : undefined;
        try {
          const r = o.create({ title: args.title, workspace: conv?.workspace ?? 'main', steps: args.steps, now: args.now === true, stopOnFail: args.stopOnFail, maxUsd: args.maxUsd });
          return `Made overnight run #${r.id} “${r.title}” (${r.steps.length} steps). ${r.now ? 'It starts on the next tick.' : 'It starts in his quiet hours.'} He sees it under Runs and approvals.`;
        } catch (err) {
          throw new ToolError((err as Error).message);
        }
      },
    },
    {
      spec: {
        name: 'overnight_runs',
        description: 'List the overnight runs (status, steps done, why one paused) and the last morning report; or stop / resume one by its number (resume carries on from its checkpoint).',
        parameters: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'report', 'stop', 'resume'] }, run: { type: 'number' } }, required: ['action'] },
      },
      defaultPermission: 'auto',
      changes: true,
      asksFirst: (a) => a.action === 'resume',
      summarize: (a) => (a.action === 'stop' || a.action === 'resume' ? `${a.action === 'stop' ? 'Stop' : 'Resume'} overnight run #${String(a.run ?? '?')}` : 'List overnight runs'),
      async run(args) {
        const app = getApp();
        owner(app, 'Overnight runs');
        const { overnightFor } = await import('../overnight-app.ts');
        const o = overnightFor(app);
        if (!o) throw new ToolError('Overnight runs are not available here.');
        try {
          if (args.action === 'stop') return runLine(o.stop(Number(args.run)));
          if (args.action === 'resume') return runLine(o.resume(Number(args.run)));
        } catch (err) {
          throw new ToolError((err as Error).message);
        }
        if (args.action === 'report') {
          const r = o.reports(1)[0];
          return r ? `Morning report ${r.day}:\n${reportText(r.lines)}` : 'No morning report yet.';
        }
        const runs = o.list();
        return runs.length ? runs.map(runLine).join('\n') : 'No overnight runs.';
      },
    },
    {
      spec: {
        name: 'offline_status',
        description: 'What happens when the internet drops: whether it is down now, and which model on his GPU host takes over (local models run only on the connected GPU host, never on this server). Use it when he asks why you are on a different model, or how to keep talking offline.',
        parameters: { type: 'object', properties: {} },
      },
      defaultPermission: 'auto',
      changes: false,
      summarize: () => 'Offline status',
      async run() {
        const app = getApp();
        return offlineLine(offlineView(app.settings.get()));
      },
    },
    {
      spec: {
        name: 'my_tests',
        description:
          'His own test sets (Settings → Models & usage → My tests): writing prompts with checks he wrote, and picture prompts for your picture engine. list: the sets. scores: each model’s score (checks passed, his stars, the judge). run: start a set on models he names (asks first; paid-per-use models only when he says so).',
        parameters: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['list', 'scores', 'run'] },
            set: { type: 'number' },
            models: { type: 'array', items: { type: 'object', properties: { providerId: { type: 'string' }, model: { type: 'string' } }, required: ['providerId', 'model'] } },
            includePaid: { type: 'boolean' },
          },
          required: ['action'],
        },
      },
      defaultPermission: 'auto',
      changes: true,
      asksFirst: (a) => a.action === 'run',
      summarize: (a) => (a.action === 'run' ? `Run my test set #${String(a.set ?? '?')}` : 'My test sets'),
      async run(args) {
        const app = getApp();
        owner(app, 'Test sets');
        const { ownTestsFor } = await import('../own-tests-app.ts');
        const t = ownTestsFor(app);
        if (!t) throw new ToolError('Test sets are not available here.');
        const pct = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)}%`);
        if (args.action === 'scores') {
          const s = t.scores(args.set ? Number(args.set) : undefined);
          return s.length ? s.map((m) => `${m.model} (${m.providerId}): ${pct(m.score)} · checks ${pct(m.checks)} · his stars ${pct(m.stars)} · judge ${pct(m.judge)} · ${m.answers} answers`).join('\n') : 'No results yet.';
        }
        if (args.action === 'run') {
          try {
            const models = Array.isArray(args.models) ? (args.models as { providerId: string; model: string }[]) : [];
            const { run } = t.start({ setId: Number(args.set), models, includePaid: args.includePaid === true });
            return `Started run #${run.id} (${run.total} answers). He rates them blind under My tests.`;
          } catch (err) {
            throw new ToolError((err as Error).message);
          }
        }
        const sets = t.sets();
        return sets.length ? sets.map((s) => `#${s.id} ${s.name} (${s.kind}, ${s.items.length} prompts)`).join('\n') : 'No test sets yet. He makes them under Settings → Models & usage → My tests.';
      },
    },
  ];
}
