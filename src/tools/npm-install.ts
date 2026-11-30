// T176 (C34): npm_install, her "Install it for me" for a missing npm package. The chat's approval
// card shows what the registry says before anything runs (src/prereqs/npm-install.ts has the rules):
// the exact command, the package, its exact version and its publisher, and where it goes. Never a
// global install. A project install runs like her own shell commands (the same sandbox, network
// and remote-workspace rules); a tool server's package goes into that server's own folder, where
// its `npx -y <name>@<version>` finds it, and the server is started again.
import { existsSync, mkdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { audit } from '../audit-trail.ts';
import type { AppContext } from '../chat.ts';
import { privateLocalOn } from '../net-guard.ts';
import { EXACT_VERSION, INSTALL_TIMEOUT_MS, installArgs, lineKeeper, lookAlike, npmEnv, npmLine, ownNpm, parseSpec, readView, serverPackage, toolsFolder, validName, WELL_KNOWN, whyFailed, type NpmRunner, type StepOutcome } from '../prereqs/npm-install.ts';
import type { InstallsSetting } from '../prereqs/service.ts';
import { policy } from '../policy-profile.ts';
import { runCommand, type SandboxInfo } from './sandbox.ts';
import { str, ToolError, type NpmApproval, type Prepared, type Tool, type ToolContext } from './types.ts';
import { readFile } from './workspace-fs.ts';
import { resolveInside, workspaceDir, workspacesBase } from './workspace.ts';

const PLAN_MS = 10 * 60_000;
const RANGE = /^[0-9A-Za-z.^~<>=*|\sxX+-]{1,64}$/;

/** One install, as the card shows it. */
interface NpmPlan {
  where: 'project' | 'tools';
  name: string;
  version: string;
  publisher?: string;
  deprecated?: string;
  /** Absolute folder the package goes into. */
  folder: string;
  /** The folder as the card says it (workspace-relative, or the tool server's folder). */
  show: string;
  args: string[];
  line: string;
  server?: string;
  source: NpmApproval['source'];
  lookAlike?: string;
  adds: boolean;
  at: number;
}

export interface NpmToolDeps {
  /** Sara's own npm (tests: a fake npm-cli.js run by node). */
  npm?: NpmRunner;
  /** A project install, run like her shell commands (tests may run the fake npm directly). */
  runProject?: (args: string[], line: string, o: { workspace: string; sandbox: SandboxInfo; signal: AbortSignal; onLine: (l: string) => void; env: Record<string, string> }) => Promise<StepOutcome>;
}

const description =
  'Install a missing npm package for the owner, never globally. where "project": npm install <package> in a folder of this workspace (it is added to package.json there). where "tools": a tool server\'s own package (the one its recipe names) into that server\'s folder, so it starts without downloading; give server. The owner sees the exact command, version and publisher first. Use this instead of npm install -g or a shell install when a module or a tool server\'s package is missing.';

/** The setting Settings → Skills & tools → Program installs, held to the EC5 pin (off refuses). */
function installsOff(app: AppContext): boolean {
  const own = (app.settings.get() as { prereqs?: { installs?: InstallsSetting } }).prereqs?.installs;
  return own === 'off' || policy().pins.programInstalls === 'off';
}

/** Her tools' folder in a conversation (the active task worktree's, else the workspace). */
function convWorkspace(app: AppContext, conversationId: string | undefined): string | undefined {
  const conv = conversationId ? app.store.getConversation(conversationId) : undefined;
  if (!conv) return undefined;
  const root = workspaceDir(workspacesBase(app), conv.workspace);
  const tree = conv.mode === 'coding' ? app.worktrees?.active(conv.id) : undefined;
  const d = tree ? app.worktrees!.dirOf(tree, root) : '';
  return d && existsSync(d) ? d : root;
}

async function readJson(file: string): Promise<Record<string, unknown> | undefined> {
  try {
    const v = JSON.parse(await readFile(file, 'utf8')) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Every package a package.json names (dependencies of each kind), with its range. */
function deps(pkg: Record<string, unknown> | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const k of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    const o = pkg?.[k];
    if (o && typeof o === 'object') for (const [n, r] of Object.entries(o as Record<string, unknown>)) if (typeof r === 'string' && !out.has(n)) out.set(n, r);
  }
  return out;
}

export function createNpmInstallTool(app: AppContext, d: NpmToolDeps = {}): Tool {
  const plans = new Map<string, NpmPlan>();
  const npm = (): NpmRunner => {
    const r = d.npm ?? ownNpm();
    if (!r) throw new ToolError(`npm was not found beside the Node.js that runs this app, so nothing can be installed here.`);
    return r;
  };
  const cacheDir = () => join(app.dataDir, 'cache', 'npm');
  const keyOf = (args: Record<string, unknown>, ws: string | undefined) => JSON.stringify([args.package, args.version ?? '', args.where ?? '', args.server ?? '', args.folder ?? '', ws ?? '']);

  async function plan(args: Record<string, unknown>, ws: string | undefined, signal: AbortSignal): Promise<NpmPlan> {
    if (installsOff(app)) throw new ToolError('Program installs are off on this server (Settings → Skills & tools), so packages are not installed either.');
    const spec = parseSpec(str(args, 'package'));
    const name = spec.name;
    const asked = typeof args.version === 'string' && args.version.trim() ? args.version.trim() : spec.version;
    if (!validName(name)) throw new ToolError(`“${name.slice(0, 80)}” is not an npm package name (lowercase letters, digits, - . _ ~ and an optional @scope/).`);
    if (asked !== undefined && !EXACT_VERSION.test(asked)) throw new ToolError(`Give an exact version like 1.4.2 (not “${asked.slice(0, 40)}”), or leave it out for the newest one.`);
    const server = typeof args.server === 'string' && args.server.trim() ? args.server.trim() : undefined;
    const where = args.where === 'tools' || (args.where === undefined && server) ? 'tools' : 'project';
    let folder: string;
    let show: string;
    let viewSpec: string;
    let source: NpmApproval['source'];
    let look: string | undefined;
    let adds = false;
    if (where === 'tools') {
      if (!server) throw new ToolError('Say which tool server (server) the package is for.');
      const cfg = (app.settings.get().mcpServers ?? []).find((s) => s.name === server);
      if (!cfg) throw new ToolError(`There is no tool server named “${server.slice(0, 40)}”.`);
      const own = serverPackage(cfg);
      if (!own) throw new ToolError(`The tool server “${server}” does not start with npx and one pinned package, so there is nothing to install for it.`);
      // The typosquat guard: only the package its recipe names, at the version it names.
      if (own.name !== name) throw new ToolError(`The tool server “${server}” runs the package “${own.name}”, not “${name}”. Nothing was installed.`);
      if (asked && asked !== own.version) throw new ToolError(`The tool server “${server}” runs ${own.name}@${own.version}, not version ${asked}. Nothing was installed.`);
      folder = toolsFolder(app.dataDir, server);
      show = `${server}`;
      viewSpec = `${name}@${own.version}`;
      source = app.storeInstalls?.byRef('mcp', server) ? 'store' : 'settings';
    } else {
      if (!ws) throw new ToolError('This chat has no workspace to install into.');
      folder = resolveInside(ws, typeof args.folder === 'string' ? args.folder : '.');
      show = relative(ws, folder).split(sep).join('/') || '.';
      const listed = deps(await readJson(join(folder, 'package.json')));
      const range = listed.get(name);
      source = range !== undefined ? 'package.json' : 'request';
      adds = range === undefined;
      if (adds) look = lookAlike(name, [...listed.keys(), ...WELL_KNOWN]);
      viewSpec = asked ? `${name}@${asked}` : range && RANGE.test(range) ? `${name}@${range}` : name;
    }
    const r = await npm().view(['view', viewSpec, 'name', 'version', '_npmUser', 'deprecated', '--json'], { signal, env: npmEnv(process.env, cacheDir()) });
    if (r.code !== 0) throw new ToolError(`Could not look up ${viewSpec} on npm: ${whyFailed(`${r.out}\n${r.err}`.split(/\r?\n/), 'npm could not look the package up.')}`);
    const meta = readView(r.out, name);
    if (!meta) throw new ToolError(`npm has no version of ${viewSpec}.`);
    // The registry must answer for exactly the name asked (and the version pinned).
    if (meta.name !== name) throw new ToolError(`npm answered for “${meta.name}”, not “${name}”. Nothing was installed.`);
    if (where === 'tools' && meta.version !== viewSpec.slice(name.length + 1)) throw new ToolError(`npm answered with version ${meta.version}, not ${viewSpec.slice(name.length + 1)}. Nothing was installed.`);
    if (asked && meta.version !== asked) throw new ToolError(`npm answered with version ${meta.version}, not ${asked}. Nothing was installed.`);
    const prefix = where === 'tools' ? folder : show;
    const a = installArgs(name, meta.version, prefix, { save: where === 'project' });
    return { where, name, version: meta.version, ...(meta.publisher ? { publisher: meta.publisher } : {}), ...(meta.deprecated ? { deprecated: meta.deprecated } : {}), folder, show, args: a, line: npmLine(a), ...(server ? { server } : {}), source, ...(look ? { lookAlike: look } : {}), adds, at: Date.now() };
  }

  const summary = (p: NpmPlan) => `Install ${p.name}@${p.version} from npm${p.publisher ? ` (published by ${p.publisher})` : ''} ${p.where === 'tools' ? `for the tool server ${p.server}` : `in ${p.show === '.' ? 'the workspace' : p.show}`}: ${p.line}`;
  const detail = (p: NpmPlan): NpmApproval => ({ kind: 'npm', name: p.name, version: p.version, ...(p.publisher ? { publisher: p.publisher } : {}), command: p.line, where: p.where, folder: p.show, ...(p.server ? { server: p.server } : {}), source: p.source, ...(p.lookAlike ? { lookAlike: p.lookAlike } : {}), ...(p.deprecated ? { deprecated: p.deprecated } : {}), adds: p.adds });

  /** Whether the package is really there afterwards (never claim an install that wasn't seen). */
  async function landed(p: NpmPlan): Promise<string | undefined> {
    const pj = await readJson(join(p.folder, 'node_modules', ...p.name.split('/'), 'package.json'));
    return typeof pj?.version === 'string' ? pj.version : undefined;
  }

  async function runProject(p: NpmPlan, ctx: ToolContext, onLine: (l: string) => void): Promise<StepOutcome> {
    const env = { npm_config_global: 'false', npm_config_location: 'project', npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false' };
    if (d.runProject) return d.runProject(p.args, p.line, { workspace: ctx.workspaceDir, sandbox: ctx.sandbox, signal: ctx.signal, onLine, env });
    const r = await runCommand(p.line, ctx.workspaceDir, ctx.sandbox, { timeoutMs: INSTALL_TIMEOUT_MS, signal: ctx.signal, onOutput: onLine, env });
    return r.timedOut ? { code: null, error: 'timeout' } : { code: r.exitCode };
  }

  return {
    spec: {
      name: 'npm_install',
      description,
      parameters: {
        type: 'object',
        properties: {
          package: { type: 'string', description: 'The npm package name, e.g. "express" or "@scope/name" (a version may follow after @)' },
          version: { type: 'string', description: 'An exact version like 4.21.2; leave out for the newest (or what package.json asks for)' },
          where: { type: 'string', enum: ['project', 'tools'], description: 'project (default): this workspace; tools: a tool server\'s own folder' },
          folder: { type: 'string', description: 'project: the folder in the workspace with the package.json (default ".")' },
          server: { type: 'string', description: 'tools: the tool server\'s name' },
        },
        required: ['package'],
        additionalProperties: false,
      },
    },
    defaultPermission: 'ask',
    changes: true,
    summarize: (a) => `npm install ${String(a.package ?? '').slice(0, 80)}${a.version ? `@${String(a.version).slice(0, 30)}` : ''}${a.where === 'tools' || a.server ? ` (tool server ${String(a.server ?? '').slice(0, 40)})` : a.folder ? ` in ${String(a.folder).slice(0, 80)}` : ''}`,
    async prepare(args, pctx): Promise<Prepared> {
      if (pctx.replay) return {};
      const ws = convWorkspace(app, pctx.conversationId);
      try {
        const p = await plan(args, ws, pctx.signal);
        plans.set(keyOf(args, ws), p);
        for (const [k, v] of plans) if (Date.now() - v.at > PLAN_MS) plans.delete(k);
        // A name that only looks like a known one always asks, even when the tool may run on its own.
        return { summary: summary(p), detail: detail(p), ...(p.lookAlike ? { ask: true } : {}) };
      } catch (err) {
        return { refuse: (err as Error).message };
      }
    },
    async run(args, ctx) {
      if (privateLocalOn()) throw new ToolError('Nothing leaves this computer is on: installing a package needs the internet.');
      const key = keyOf(args, ctx.workspaceDir);
      const cached = plans.get(key);
      plans.delete(key);
      const p = cached && Date.now() - cached.at < PLAN_MS ? cached : await plan(args, ctx.workspaceDir, ctx.signal);
      if (p.where === 'project' && !ctx.sandbox.network) throw new ToolError('Commands in this chat have no internet (a private chat, or the command network setting is off), so npm cannot download the package. Nothing was installed.');
      const keep = lineKeeper();
      let out: StepOutcome;
      if (p.where === 'tools') {
        mkdirSync(p.folder, { recursive: true, mode: 0o700 });
        const ctl = AbortSignal.any([ctx.signal, AbortSignal.timeout(INSTALL_TIMEOUT_MS)]);
        out = await npm().install(p.args, { cwd: p.folder, env: npmEnv(process.env, cacheDir()), signal: ctl, onLine: keep.add });
      } else {
        out = await runProject(p, ctx, keep.add);
      }
      const got = await landed(p);
      const ok = out.code === 0 && got === p.version;
      audit({ action: 'prereq.npm', target: p.name, who: 'owner', role: 'owner', channel: 'chat', outcome: ok ? 'ok' : 'failed', keys: [p.where, p.version, ...(out.error ? [out.error] : [])] });
      const tail = keep.lines.slice(-8).join('\n');
      if (!ok) {
        const why = out.error === 'timeout' ? 'npm took longer than 10 minutes and was stopped.' : out.error === 'stopped' || ctx.signal.aborted ? 'It was stopped.' : out.code === 0 ? (got ? `npm finished, but node_modules has version ${got}, not ${p.version}.` : 'npm finished, but the package is not in node_modules.') : whyFailed(keep.lines, out.error ? `npm could not start: ${out.error}` : `npm stopped with exit code ${out.code}.`);
        throw new ToolError(`The install of ${p.name}@${p.version} did not work: ${why}${tail ? `\nnpm's last lines:\n${tail}` : ''}`);
      }
      let after = '';
      if (p.where === 'tools' && p.server) {
        const cfg = (app.settings.get().mcpServers ?? []).find((s) => s.name === p.server);
        if (cfg?.enabled && app.mcp) {
          let status = 'error';
          let error = '';
          try {
            const conn = await app.mcp.start(cfg);
            status = conn.status;
            error = conn.error ?? '';
          } catch (err) {
            error = (err as Error).message;
          }
          after = status === 'ready' ? ` The tool server ${p.server} was started again and is ready.` : ` The tool server ${p.server} was started again but is not ready: ${error || status}.`;
        } else after = ` The tool server ${p.server} is switched off; it uses the package when it is switched on.`;
      }
      const where = p.where === 'tools' ? `the tool server ${p.server}'s own folder` : `the project folder ${p.show}${p.adds ? ' (added to package.json)' : ''}`;
      return `Installed ${p.name}@${p.version}${p.publisher ? ` (published by ${p.publisher})` : ''} into ${where} with: ${p.line}.${after}${tail ? `\nnpm's last lines:\n${tail}` : ''}`;
    },
  };
}
