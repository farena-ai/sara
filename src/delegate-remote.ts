// T181 (G15 left): delegate_task on a workspace that runs on another machine (src/workspace-host.ts).
// Claude Code or Grok Build runs there, as the background job it is here: in the conversation's
// folder there (its task worktree too), with the task in a file there, an undo point taken there
// first, and the changed files and its report after. It uses that machine's own install and sign-in
// (nothing of this computer's, no key or token, goes there); when it is missing there she says so
// in plain words. The owner's OK (delegate_task asks) is the same as here, and that machine is its
// own boundary, like every command of hers there.
import { randomBytes } from 'node:crypto';
import { join, relative, sep } from 'node:path';
import type { AppContext } from './chat.ts';
import { MAX_JOB_MS } from './jobs.ts';
import { PROVIDER_PRESETS } from './providers/registry.ts';
import { claudeUsageParser, shq } from './tools/coding.ts';
import { ToolError, type ToolContext } from './tools/types.ts';
import { workspaceDir, workspacesBase } from './tools/workspace.ts';
import type { Budget } from './usage.ts';
import type { WorkspaceHost } from './workspace-host.ts';

/** Where the agents usually install for one user (a login shell over ssh may not have them on PATH). */
const USER_BINS = '"$HOME/.local/bin:$HOME/.npm-global/bin:$HOME/.bun/bin:$HOME/.grok/bin:$HOME/bin:$PATH"';

/** The shell line there: the agent with its task file, then the file removed; plain words when missing. */
export function remoteAgentCommand(kind: 'claude' | 'grok', o: { label: string; promptFile: string; cd: string; usd?: number }): string {
  const name = kind === 'claude' ? 'Claude Code' : 'Grok Build';
  const bin = kind === 'claude' ? 'claude' : 'grok';
  const f = shq(o.promptFile);
  const run =
    kind === 'claude'
      ? `claude -p --output-format stream-json --verbose --permission-mode bypassPermissions --max-turns 60${o.usd ? ` --max-budget-usd ${o.usd}` : ''} < ${f}`
      : `grok --prompt-file ${f} --permission-mode bypassPermissions --always-approve --max-turns 60`;
  const missing = `${name} is not installed on ${o.label} (no ${bin} command there). Install it there and sign in once on that machine, then hand the task over again.`;
  return [
    `export PATH=${USER_BINS}`,
    ...(o.cd ? [`cd -- ${shq(o.cd)} || exit 1`] : []),
    `command -v ${bin} >/dev/null 2>&1 || { rm -f ${f}; echo ${shq(missing)}; exit 127; }`,
    `${run}; code=$?; rm -f ${f}; exit $code`,
  ].join('\n');
}

export async function delegateThere(
  app: AppContext,
  ctx: ToolContext,
  host: WorkspaceHost,
  o: { kind: 'claude' | 'grok'; task: string; minutes: number; budget: Budget; conversationId: string; workspace: string; report: (kind: 'claude' | 'grok', output: string) => string },
): Promise<string> {
  const { kind, task, minutes, budget, conversationId, workspace } = o;
  const name = kind === 'claude' ? 'Claude Code' : 'Grok Build';
  // The job starts in the workspace folder there; the conversation may work in a subfolder (its worktree).
  const root = workspaceDir(workspacesBase(app), workspace);
  const cd = relative(root, ctx.workspaceDir).split(sep).join('/');
  if (cd.startsWith('..')) throw new ToolError('That folder is outside the workspace.');
  const promptName = `.sara-task-${randomBytes(9).toString('hex')}.md`;
  const command = remoteAgentCommand(kind, { label: host.label, promptFile: promptName, cd, ...(budget.usd ? { usd: budget.usd } : {}) });
  const { job } = app.jobs!.start({
    conversationId,
    workspace,
    kind: 'agent',
    recoveryIntent: { kind: 'agent', agent: kind, task },
    label: `${name}: ${task.replace(/\s+/g, ' ').slice(0, 200)}`,
    command,
    timeoutMs: Math.min(MAX_JOB_MS, minutes * 60_000),
    env: { DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
    sandbox: { ...app.sandbox, network: true },
    ...(budget.tokens || budget.usd ? { budget } : {}),
    ...(kind === 'claude' ? { meter: { config: PROVIDER_PRESETS.find((p) => p.id === 'claude-sub')!, model: 'claude-code', parse: claudeUsageParser() } } : {}),
    // The undo point first, then the task file (so an Undo never brings the task file back).
    before: async () => {
      const undo = (await app.snapshots.takeAny(workspace, ctx.workspaceDir, `before ${name}: ${task.slice(0, 120)}`, conversationId)).id;
      await host.writeFile(join(ctx.workspaceDir, promptName), task);
      return { undo };
    },
    after: async (r, pre) => {
      const after = (await app.snapshots.takeAny(workspace, ctx.workspaceDir, `after ${name}`, conversationId)).id;
      const raw = app.snapshots.compare(workspace, String(pre.undo), after);
      const mine = (f: string) => /(^|\/)\.sara-task-/.test(f);
      const files = { added: raw.added.filter((f) => !mine(f)), changed: raw.changed.filter((f) => !mine(f)), removed: raw.removed.filter((f) => !mine(f)) };
      return { agent: kind, undo: pre.undo, files, summary: o.report(kind, r.output), on: host.label };
    },
  });
  return `${name} is working on it on ${host.label} as background job #${job.id} (up to ${minutes} minutes), with that machine's own ${name}. An undo point was made there first. Its report and the changed files will come back here when it's done; don't describe results before then.`;
}
