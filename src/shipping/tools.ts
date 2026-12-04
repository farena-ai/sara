// T207 B: her shipping tools, so the owner can ask in chat ("is CI green on the shop?", "check the
// packages", "release a new patch version", "deploy to the web box", "watch https://…"). The tools
// that act (update, release and publish, deploy or roll back, start watching) ask first: the turn's
// approval card. The project defaults to the chat's own workspace.
import type { AppContext } from '../chat.ts';
import { ToolError, type Tool, type ToolContext } from '../tools/types.ts';
import { checkProjectCi, ciView, latestOpenFailure, rerunFailedJobs, setCi } from './ci.ts';
import { prWatches, watchPr } from './prwatch.ts';
import { preflightLine, scanTitle, startSecurityScan, type ScanResult } from './scan.ts';
import { githubConnected, projectOrThrow, ShipError } from './common.ts';
import { deploySummary, runTarget, targetsView } from './deploy.ts';
import { checkPackages, latestReport, updatePackages } from './packages.ts';
import { makeRelease, publishRelease, releaseDraft } from './release.ts';
import { shipStore } from './store.ts';
import { approveLog, monitorView, saveMonitor } from './uptime.ts';

const str = (v: unknown): string => (v === undefined || v === null ? '' : String(v).trim());

export const SHIP_TOOLS = ['ship_status', 'ship_ci_watch', 'ship_check_packages', 'ship_update_packages', 'ship_release_draft', 'ship_release', 'ship_deploy', 'ship_watch_url', /* T212 B */ 'ship_ci_rerun', 'ship_watch_pr', 'ship_security_check'] as const;

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const PROJECT = { type: 'string', description: 'The project (workspace name). Default: this chat’s workspace.' };

function projectOf(app: AppContext, args: Record<string, unknown>, ctx: ToolContext): string {
  const conv = ctx.conversationId ? app.store.getConversation(ctx.conversationId) : undefined;
  try {
    return projectOrThrow(app, args.project ?? conv?.workspace ?? 'main');
  } catch (err) {
    throw new ToolError((err as Error).message);
  }
}
const tool = async <T>(f: () => Promise<T> | T): Promise<T> => {
  try {
    return await f();
  } catch (err) {
    if (err instanceof ShipError) throw new ToolError(err.message);
    throw err;
  }
};

export function createShippingTools(getApp: () => AppContext): Tool[] {
  const app = getApp;
  return [
    {
      spec: { name: 'ship_status', description: 'How a coding project ships: its CI (GitHub Actions) watch and the last run, the last package check, the release recipe and the last release, deploy targets with their last deploy, and the uptime checks with their state.', parameters: obj({ project: PROJECT }) },
      defaultPermission: 'auto',
      interruptible: true,
      changes: false,
      summarize: (a) => `Shipping status of ${str(a.project) || 'this project'}`,
      async run(args, ctx) {
        const a = app();
        const ws = projectOf(a, args, ctx);
        const ci = await ciView(a, ws);
        const pk = latestReport(a, ws)?.report;
        const st = shipStore(a);
        const rel = st.runs(ws, ['release', 'publish'], 1)[0];
        const lines = [
          `Project ${ws}.`,
          `CI: ${ci.on ? `watching ${ci.repo} on ${ci.branch}; ${ci.last ? `last run "${ci.last.name}" ${ci.last.conclusion} (${ci.last.url})` : 'not looked yet'}${ci.error ? `; last error: ${ci.error}` : ''}` : `off${ci.detected ? ` (repository ${ci.detected})` : ''}`}.`,
          `Packages: ${pk ? `${pk.outdated} out of date, ${pk.vulnerable} with known problems (checked ${pk.at.slice(0, 16)})` : 'not checked yet'}.`,
          `Last release: ${rel ? `${rel.title} (${rel.startedAt.slice(0, 10)})` : 'none made here'}.`,
          `Deploy targets: ${targetsView(a, ws).map((t) => `${t.name} on ${t.serverName ?? t.server}${t.last ? ` (last: ${t.last.title})` : ''}`).join('; ') || 'none'}.`,
          `Uptime checks: ${st.monitors(ws).map((m) => `${m.url} ${m.state.ok === undefined ? 'not checked yet' : m.state.ok ? 'up' : `down (${m.state.error ?? ''})`}`).join('; ') || 'none'}.`,
        ];
        return lines.join('\n');
      },
    },
    {
      spec: { name: 'ship_ci_watch', description: 'Turn the CI watch of a project on or off (GitHub Actions runs of one branch, looked at every 15 minutes; a red run tells the owner with the failing log). Also looks right away.', parameters: obj({ project: PROJECT, on: { type: 'boolean' }, repo: { type: 'string', description: 'owner/name (default: the project’s GitHub remote)' }, branch: { type: 'string', description: 'default main' } }, ['on']) },
      defaultPermission: 'ask',
      changes: true,
      isAvailable: () => githubConnected(app()),
      summarize: (a) => `${a.on === false ? 'Stop watching' : 'Watch'} CI of ${str(a.project) || 'this project'}${a.branch ? ` on ${str(a.branch)}` : ''}`,
      async run(args, ctx) {
        const a = app();
        const ws = projectOf(a, args, ctx);
        const v = await tool(() => setCi(a, ws, { on: args.on !== false, ...(args.repo ? { repo: args.repo } : {}), ...(args.branch ? { branch: args.branch } : {}) }));
        if (!v.on) return `The CI watch of ${ws} is off.`;
        await checkProjectCi(a, ws);
        const now = await ciView(a, ws);
        return `Watching CI of ${ws}: ${now.repo} on ${now.branch}. ${now.last ? `Newest run: "${now.last.name}" ${now.last.conclusion}.` : 'No finished runs yet.'}`;
      },
    },
    {
      spec: { name: 'ship_check_packages', description: 'Check a project’s packages now with the package managers’ own commands (npm outdated and npm audit; pip in the project’s .venv; pip-audit and cargo audit when installed; dotnet list package for NuGet): what is out of date and what has known security problems, with severity. Installs nothing.', parameters: obj({ project: PROJECT }) },
      defaultPermission: 'auto',
      changes: false,
      summarize: (a) => `Check the packages of ${str(a.project) || 'this project'}`,
      async run(args, ctx) {
        const a = app();
        const ws = projectOf(a, args, ctx);
        const { report } = await tool(() => checkPackages(a, ws));
        const rows = report.items.slice(0, 25).map((i) => `- ${i.manager} ${i.name}${i.current ? ` ${i.current}` : ''}${i.latest && i.latest !== i.current ? ` → ${i.latest}` : ''}${i.severity ? ` [${i.severity}]` : ''}${i.advisory ? ` ${i.advisory}` : ''}`);
        return [`${ws}: ${report.outdated} out of date, ${report.vulnerable} with known problems.`, ...rows, ...(report.items.length > 25 ? [`(${report.items.length - 25} more on the Shipping page)`] : []), ...report.notes.map((n) => `Note: ${n}`)].join('\n');
      },
    },
    {
      spec: { name: 'ship_update_packages', description: 'Update a project’s packages on a new branch (npm update and npm audit fix, cargo update, dotnet add package for outdated NuGet packages), add changelog notes (what went from which version to which, majors marked) under Unreleased in its changelog, run its own tests there, commit on that branch and go back to the branch it was on. Reports the branch, the notes and whether the tests pass.', parameters: obj({ project: PROJECT }) },
      defaultPermission: 'ask',
      runsCommands: true,
      changes: true,
      summarize: (a) => `Update the packages of ${str(a.project) || 'this project'} on a new branch and run its tests`,
      async run(args, ctx) {
        const a = app();
        const ws = projectOf(a, args, ctx);
        const r = await tool(() => updatePackages(a, ws));
        return `${r.title}.${(r.data.changed as string[] | undefined)?.length ? ` Changed: ${(r.data.changed as string[]).join(', ')}.` : ''}${r.data.notes ? `\n${String(r.data.notes).slice(0, 2500)}` : ''} Output:\n${r.output.slice(-2500)}`;
      },
    },
    {
      spec: { name: 'ship_release_draft', description: 'Draft the next release of a project from its saved recipe: the current and next version, the last tag, the commits since then and release notes drafted from them. Changes nothing.', parameters: obj({ project: PROJECT, bump: { type: 'string', enum: ['patch', 'minor', 'major'] } }) },
      defaultPermission: 'auto',
      interruptible: true,
      changes: false,
      summarize: (a) => `Draft the next release of ${str(a.project) || 'this project'}`,
      async run(args, ctx) {
        const a = app();
        const ws = projectOf(a, args, ctx);
        const d = await tool(() => releaseDraft(a, ws, args.bump));
        return [`${ws}: ${d.current ?? 'no version found'} → ${d.next ?? '?'} (tag ${d.tag ?? '?'}), last tag ${d.lastTag ?? 'none'}, ${d.commits.length} commits since.${d.dirty ? ` ${d.dirty} files have uncommitted changes (a release needs them committed).` : ''}`, await preflightLine(a, ws), '', d.notes || '(no notes: no commits since the last tag)'].join('\n');
      },
    },
    {
      spec: { name: 'ship_release', description: 'Make a release of a project the way its recipe says: write the version, add the notes to the changelog, commit and tag; then, when publish is true, push the branch and the tag and make the GitHub release if the recipe says so. Use ship_release_draft first and show the owner the notes.', parameters: obj({ project: PROJECT, version: { type: 'string', description: 'The new version (default: the recipe’s next one)' }, notes: { type: 'string', description: 'The release notes (default: the drafted ones)' }, publish: { type: 'boolean', description: 'Also publish (push, GitHub release). Default false.' } }) },
      defaultPermission: 'ask',
      changes: true,
      summarize: (a) => `${a.publish ? 'Release and publish' : 'Release (here, not published)'} ${str(a.project) || 'this project'}${a.version ? ` as ${str(a.version)}` : ''}`,
      async run(args, ctx) {
        const a = app();
        const ws = projectOf(a, args, ctx);
        const made = await tool(() => makeRelease(a, ws, { version: args.version, notes: args.notes }));
        if (!args.publish) return `${made.title}. Say the word to publish it.`;
        const pub = await tool(() => publishRelease(a, ws, made.id));
        return `${made.title}. ${pub.title}.${pub.data.url ? ` ${String(pub.data.url)}` : ''}`;
      },
    },
    {
      spec: { name: 'ship_deploy', description: 'Deploy a project to one of its named deploy targets (its own server over SSH: the commands in order, a systemd service or containers; or Cloudflare Pages, Fly or Vercel from this computer with the project’s tokens), then the health check; or roll back with the target’s rollback command. branch: deploy that branch as a preview (its own address); default the production branch. Each target has a cost note: say it when it costs money. Reports the output and the address.', parameters: obj({ project: PROJECT, target: { type: 'string', description: 'The target’s name' }, branch: { type: 'string', description: 'A branch to deploy as a preview (optional)' }, rollback: { type: 'boolean' } }, ['target']) },
      defaultPermission: 'ask',
      runsCommands: true,
      changes: true,
      summarize: (a) => `${a.rollback ? 'Roll back' : 'Deploy'} ${str(a.project) || 'this project'}${a.branch && !a.rollback ? ` (branch ${str(a.branch)}, a preview)` : ''} ${a.rollback ? 'on' : 'to'} ${str(a.target)}`,
      // T212 C11: the card's line names the kind and carries the target's cost note.
      async prepare(args, ctx) {
        try {
          const a = app();
          const ws = projectOf(a, args, ctx as ToolContext);
          const t = shipStore(a).targets(ws).find((x) => x.name.toLowerCase() === str(args.target).toLowerCase());
          return t ? { summary: deploySummary(a, t, args.rollback === true, args.branch && args.rollback !== true ? str(args.branch) : undefined) } : {};
        } catch {
          return {};
        }
      },
      async run(args, ctx) {
        const a = app();
        const ws = projectOf(a, args, ctx);
        const name = str(args.target).toLowerCase();
        const t = shipStore(a).targets(ws).find((x) => x.name.toLowerCase() === name);
        if (!t) throw new ToolError(`${ws} has no deploy target called “${str(args.target)}”. Targets: ${shipStore(a).targets(ws).map((x) => x.name).join(', ') || 'none (add one on the Shipping page)'}.`);
        const r = await tool(() => runTarget(a, t.id, { rollback: args.rollback === true, ...(args.branch && args.rollback !== true ? { branch: str(args.branch) } : {}) }));
        return `${r.title}.\n${r.output.slice(-3000)}`;
      },
    },
    {
      spec: { name: 'ship_watch_url', description: 'Start an uptime check of an address (a GET every 5, 15, 30 or 60 minutes; the owner hears when it stops answering and when it is back), optionally for a project and optionally also new error lines in a log file on one of the owner’s SSH servers.', parameters: obj({ url: { type: 'string' }, everyMin: { type: 'integer', enum: [5, 15, 30, 60] }, project: { type: 'string', description: 'The project it belongs to (optional)' }, server: { type: 'string', description: 'SSH server for the log (optional)' }, logPath: { type: 'string', description: 'Full path of the log file on that server (optional)' } }, ['url']) },
      defaultPermission: 'ask',
      changes: true,
      summarize: (a) => `Watch ${str(a.url)} every ${Number(a.everyMin) || 5} minutes${a.logPath ? ` and new errors in ${str(a.logPath)}` : ''}`,
      async run(args) {
        const a = app();
        const ws = args.project ? await tool(() => projectOrThrow(a, args.project)) : null;
        const r = await tool(() => saveMonitor(a, ws, { url: args.url, everyMin: Number(args.everyMin) || 5, ...(args.logPath ? { log: { server: args.server, path: args.logPath } } : {}) }));
        // The owner allowed this call on its card, the log part included.
        const m = r.askLog ? approveLog(a, r.monitor.id) : r.monitor;
        const v = monitorView(a, m);
        return `Watching ${v.url} every ${v.everyMin} minutes${v.log ? `, and new error lines in ${v.log.path} on ${v.serverName ?? v.log.server}` : ''}. The first look comes with the next round.`;
      },
    },
    {
      spec: { name: 'ship_ci_rerun', description: 'Re-run the failed jobs of a red GitHub Actions run through GitHub’s API with the owner’s GitHub token (it uses CI minutes). Default: the project’s newest open CI failure.', parameters: obj({ project: PROJECT, run: { type: 'integer', description: 'The kept CI failure’s id (from ship_status or the card); default the newest' } }) },
      defaultPermission: 'ask',
      changes: true,
      isAvailable: () => githubConnected(app()),
      summarize: (a) => `Re-run the failed CI jobs of ${str(a.project) || 'this project'} on GitHub`,
      async run(args, ctx) {
        const a = app();
        const ws = projectOf(a, args, ctx);
        const ci = Number(args.run) > 0 ? shipStore(a).run(Number(args.run)) : latestOpenFailure(a, ws);
        if (!ci || ci.kind !== 'ci' || ci.workspace !== ws) throw new ToolError(`${ws} has no red CI run to re-run.`);
        const r = await tool(() => rerunFailedJobs(a, ci.id));
        return `${r.title}.`;
      },
    },
    {
      spec: { name: 'ship_watch_pr', description: 'Watch a GitHub pull request until all its checks are green: looks every 5 minutes; tells the owner once it is green, or with the failing log (and Ask her to fix it, Re-run failed jobs) when a check fails; ends when merged or closed or after a week. Without pr: lists the project’s watches.', parameters: obj({ project: PROJECT, pr: { type: 'string', description: 'Its link, owner/name#7, or its number in the project’s repository' } }) },
      defaultPermission: 'auto',
      changes: true,
      isAvailable: () => githubConnected(app()),
      summarize: (a) => (a.pr ? `Watch pull request ${str(a.pr)} until green` : 'Pull requests being watched'),
      async run(args, ctx) {
        const a = app();
        const ws = projectOf(a, args, ctx);
        if (!str(args.pr)) {
          const list = prWatches(a, ws);
          return list.length ? list.map((w) => `- ${w.repo}#${w.number}: ${w.state}${w.checks.length ? ` (${w.checks.filter((c) => c.conclusion === 'success').length}/${w.checks.length} checks green)` : ''}`).join('\n') : 'No pull requests watched in this project.';
        }
        const ci = await ciView(a, ws);
        const w = await tool(() => watchPr(a, ws, { pr: args.pr }, ci.repo ?? ci.detected ?? undefined));
        return w.state === 'green' ? `${w.repo}#${w.number} is already green.` : `Watching ${w.repo}#${w.number} until green (now: ${w.state}). The owner hears when it is green or when a check fails.`;
      },
    },
    {
      spec: { name: 'ship_security_check', description: 'The security check before a release (also on the project’s Ship tab): a secret scan of every tracked file, semgrep’s code scan when it is installed (toolchain_install can install it, after the owner’s OK), the packages with known problems, and an SBOM (CycloneDX JSON). Runs in the background (about a minute; semgrep up to 10 minutes) and tells the result.', parameters: obj({ project: PROJECT }) },
      defaultPermission: 'auto',
      interruptible: true,
      changes: false,
      summarize: (a) => `Security check of ${str(a.project) || 'this project'}`,
      async run(args, ctx) {
        const a = app();
        const ws = projectOf(a, args, ctx);
        const { done } = startSecurityScan(a, ws);
        const r = await done;
        const res = r.data.result as ScanResult | undefined;
        if (!res) return r.title;
        const lines = [`${ws}: ${scanTitle(res)}.`];
        for (const x of res.secrets.slice(0, 10)) lines.push(`- Secret: ${x.title} at ${x.file}:${x.line}`);
        for (const x of res.sast.slice(0, 10)) lines.push(`- Code (${x.severity}): ${x.message} at ${x.file}:${x.line}`);
        if (res.sastNote) lines.push(res.sastNote);
        return lines.join('\n');
      },
    },
  ];
}
