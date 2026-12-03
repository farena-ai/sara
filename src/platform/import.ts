// T208 D item 25: import an existing project. The owner points at a folder on this computer or a git
// address; it becomes a workspace (a copy, or a link to the folder itself: the owner picks), a Planner
// project and a coding chat. Then the code map and the project scan (src/codemap, src/projectknow.ts)
// make a guided tour (the main parts, how to run it, its tests) and a reverse-engineered brief: kind
// and stack from the files, and the goal, audience and stack as her guesses (unconfirmed assumptions
// the owner confirms or corrects).
import { cpSync, existsSync, lstatSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import type { AppContext } from '../chat.ts';
import { architectureMermaid } from '../creating/diagrams.ts';
import { addBriefItem, getBrief, updateBrief, type BriefKind } from '../project-brief.ts';
import { planCopy } from '../project-copy.ts';
import { scanProject, type ProjectFacts } from '../projectknow.ts';
import { WORKSPACE_NAME_RE, workspaceDir, workspacesBase } from '../tools/workspace.ts';
import { clean, getConfig, platformDeps, PlatformError, platformProject, setConfig, sh } from './common.ts';
import { stackOfDir, STACK_WORDS, type StackId } from './stack.ts';

export interface TourPart {
  path: string;
  files: number;
  role: string;
}
export interface Tour {
  name: string;
  source: string;
  mode: 'copy' | 'link' | 'clone';
  languages: string[];
  stacks: StackId[];
  parts: TourPart[];
  /** The most-imported files (where to start reading). */
  hubs: { path: string; importedBy: number }[];
  /** Mermaid code of the folders and their imports (the code map). */
  diagram: string;
  run: { install?: string; run?: string; build?: string; test?: string; lint?: string };
  tests: string[];
  readme?: string;
  at: string;
}

const ROLES: [RegExp, string][] = [
  [/^(src|lib|app|source)$/i, 'the source code'],
  [/^(tests?|__tests__|spec|specs|e2e)$/i, 'tests'],
  [/^(docs?|documentation)$/i, 'documentation'],
  [/^(scripts?|tools|bin)$/i, 'scripts and tools'],
  [/^(public|static|assets|images|img|media)$/i, 'static files (pictures, icons)'],
  [/^(android)$/i, 'the Android app project'],
  [/^(ios)$/i, 'the iOS app project'],
  [/^(server|api|backend|services?)$/i, 'the server side'],
  [/^(web|frontend|client|ui|pages|components)$/i, 'the screens and front end'],
  [/^(db|database|migrations|prisma)$/i, 'the database'],
  [/^(\.github|ci|\.circleci)$/i, 'automation (CI)'],
  [/^(src-tauri)$/i, 'the Tauri (Rust) side of the desktop app'],
  [/^(packages|apps|modules)$/i, 'separate packages of a monorepo'],
  [/^(config|configs|settings)$/i, 'configuration'],
];
export const roleOf = (folder: string): string => ROLES.find(([re]) => re.test(folder))?.[1] ?? 'part of the project';

const GIT_URL = /^(https:\/\/[\w.-]+(:\d+)?\/[\w.\-/~%]+?(\.git)?\/?|git@[\w.-]+:[\w.\-/~]+?(\.git)?|ssh:\/\/[\w.@-]+(:\d+)?\/[\w.\-/~]+?(\.git)?)$/;

export function workspaceNameFor(raw: string): string {
  const n = raw.trim().replace(/\.git$/i, '').split(/[\\/:]/).filter(Boolean).pop() ?? '';
  return n.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 64) || 'imported';
}

/** Makes the workspace (copy, link or clone). Returns its folder; nothing is left behind on failure. */
async function makeWorkspace(app: AppContext, source: string, name: string, mode: 'copy' | 'link'): Promise<{ dir: string; mode: Tour['mode'] }> {
  const base = resolve(workspacesBase(app), 'workspaces');
  mkdirSync(base, { recursive: true });
  const dst = join(base, name);
  if (existsSync(dst)) throw new PlatformError(`There is already a workspace called “${name}”. Pick another name.`, 409);
  if (GIT_URL.test(source)) {
    const r = await platformDeps.run(app, base, `git clone -- ${sh(source)} ${sh(name)}`, { network: true, timeoutMs: 15 * 60_000 });
    if (r.code !== 0 || !existsSync(dst)) {
      rmSync(dst, { recursive: true, force: true });
      throw new PlatformError(`Could not clone it: ${clean(r.output, 400)}`, 502);
    }
    return { dir: workspaceDir(workspacesBase(app), name), mode: 'clone' };
  }
  if (!isAbsolute(source)) throw new PlatformError('Give the full path of the folder (like C:\\Users\\Alex\\code\\shop), or a git address.');
  if (!existsSync(source) || !lstatSync(source).isDirectory()) throw new PlatformError('That folder isn’t there.', 404);
  const real = resolve(source);
  if (real.startsWith(base) || resolve(app.dataDir).startsWith(real) || real.startsWith(resolve(app.dataDir))) throw new PlatformError('That folder is inside (or holds) Sara’s own data. Pick a project folder elsewhere.');
  if (mode === 'link') {
    symlinkSync(real, dst, process.platform === 'win32' ? 'junction' : 'dir');
    return { dir: workspaceDir(workspacesBase(app), name), mode: 'link' };
  }
  const plan = planCopy(real);
  mkdirSync(dst, { recursive: true, mode: 0o700 });
  try {
    for (const f of plan.files) {
      mkdirSync(join(dst, f.rel, '..'), { recursive: true });
      cpSync(join(real, f.rel), join(dst, f.rel));
    }
    // The history comes along (a copy of the repository keeps its commits).
    if (existsSync(join(real, '.git')) && lstatSync(join(real, '.git')).isDirectory()) cpSync(join(real, '.git'), join(dst, '.git'), { recursive: true });
  } catch (err) {
    rmSync(dst, { recursive: true, force: true });
    throw err;
  }
  return { dir: workspaceDir(workspacesBase(app), name), mode: 'copy' };
}

/** The tour from the scan and the code map. */
export function makeTour(app: AppContext, dir: string, o: { name: string; source: string; mode: Tour['mode'] }): Tour {
  const facts: ProjectFacts = scanProject(dir, dir);
  const stack = stackOfDir(dir);
  const map = app.codemap?.get(dir);
  try {
    map?.refresh(3000);
  } catch {
    /* the map builds later */
  }
  const files = (() => {
    try {
      return map?.files() ?? [];
    } catch {
      return [];
    }
  })();
  const counts = new Map<string, number>();
  for (const f of files) {
    const top = f.path.includes('/') ? f.path.split('/')[0] : '.';
    counts.set(top, (counts.get(top) ?? 0) + 1);
  }
  const parts: TourPart[] = files.length
    ? [...counts].filter(([p]) => p !== '.').sort((a, b) => b[1] - a[1]).slice(0, 10).map(([path, n]) => ({ path, files: n, role: roleOf(path) }))
    : facts.layout.filter((l) => l.endsWith('/')).slice(0, 10).map((l) => ({ path: l.slice(0, -1), files: 0, role: roleOf(l.slice(0, -1)) }));
  const hubs = (() => {
    try {
      return [...(map?.importCounts() ?? new Map<string, number>())].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([path, importedBy]) => ({ path, importedBy }));
    } catch {
      return [];
    }
  })();
  let diagram = '';
  try {
    if (map) diagram = architectureMermaid(map).code;
  } catch {
    diagram = '';
  }
  const install = stack.stacks.includes('node') ? (stack.pm === 'npm' ? 'npm install' : `${stack.pm} install`) : stack.stacks.includes('python') ? 'python -m venv .venv && pip install -r requirements.txt' : stack.stacks.includes('dotnet') ? 'dotnet restore' : stack.stacks.includes('rust') ? 'cargo fetch' : undefined;
  const tests = facts.layout.filter((l) => /^(tests?|__tests__|spec|specs|e2e)\/$/i.test(l)).map((l) => l.slice(0, -1));
  return {
    name: o.name,
    source: o.source,
    mode: o.mode,
    languages: facts.languages,
    stacks: stack.stacks,
    parts,
    hubs,
    diagram,
    run: { ...(install ? { install } : {}), ...facts.commands },
    tests,
    ...(facts.readme ? { readme: facts.readme } : {}),
    at: app.now().toISOString(),
  };
}

const KIND_OF: [StackId[], BriefKind][] = [[['expo', 'react-native', 'flutter', 'ios', 'android'], 'mobile'], [['electron', 'tauri', 'wpf', 'winui', 'maui', 'macos'], 'desktop'], [['extension'], 'extension'], [['web', 'pwa'], 'web'], [['cli'], 'tool']];

/** The guesses for the brief: kind and stack from the files; goal, audience and stack as unconfirmed assumptions. */
export function reverseBrief(app: AppContext, projectId: number, tour: Tour): { kind?: BriefKind; assumptions: string[] } {
  const brief = getBrief(app, projectId);
  const kind = KIND_OF.find(([s]) => s.some((x) => tour.stacks.includes(x)))?.[1];
  const stackWords = tour.stacks.filter((s) => s !== 'node' || tour.stacks.length === 1).map((s) => STACK_WORDS[s]).join(', ');
  const patch: Record<string, unknown> = {};
  if (!brief.kind && kind) patch.kind = kind;
  if (!brief.stack.choice && stackWords) patch.stack = { choice: stackWords, reasons: 'Read from the project’s files when it was imported.' };
  if (Object.keys(patch).length) updateBrief(app, projectId, patch, 'her');
  const assumptions: string[] = [];
  const readme = tour.readme?.replace(/^#+\s*/, '').trim();
  if (!brief.goal && readme) assumptions.push(`The goal (guessed from the README): ${readme.slice(0, 240)}`);
  const forWho = readme ? /\bfor ([^.!?]{3,60})/i.exec(readme)?.[1] : undefined;
  const audience = forWho ? forWho.trim() : kind === 'tool' ? 'developers who use the command line' : kind === 'extension' ? 'people who use the browser' : kind === 'mobile' ? 'people on their phones' : kind === 'desktop' ? 'people on Windows, Mac or Linux computers' : kind === 'web' ? 'visitors of the web app' : undefined;
  if (!brief.audience && audience) assumptions.push(`The audience (a guess): ${audience}`);
  if (stackWords) assumptions.push(`It is built with ${stackWords}${tour.languages.length ? ` (${tour.languages.slice(0, 3).join(', ')})` : ''}, read from its files.`);
  for (const text of assumptions) addBriefItem(app, projectId, 'assumptions', { text }, 'her');
  return { ...(patch.kind ? { kind: kind! } : {}), assumptions };
}

export interface ImportResult {
  projectId: number;
  workspace: string;
  conversationId: string | null;
  tour: Tour;
  assumptions: string[];
}

/** The whole import: workspace, project, chat, tour and brief guesses. */
export async function importProject(app: AppContext, input: { source: unknown; mode?: unknown; name?: unknown }): Promise<ImportResult> {
  if (app.member || app.demo || app.offRecord) throw new PlatformError('Only the owner of this server can use this.', 403);
  if (!app.planner) throw new PlatformError('The planner isn’t available here.', 409);
  const source = String(input.source ?? '').trim();
  if (!source || source.startsWith('-') || /[\0\r\n]/.test(source)) throw new PlatformError('Give a folder path or a git address.');
  const name = clean(input.name, 80) || workspaceNameFor(source);
  const ws = workspaceNameFor(name);
  if (!WORKSPACE_NAME_RE.test(ws)) throw new PlatformError('Name it with letters, digits, dots, dashes or underscores.');
  if (app.planner.projects(true).some((p) => p.name.toLowerCase() === name.toLowerCase())) throw new PlatformError(`There is already a project called “${name}”. Pick another name.`, 409);
  const made = await makeWorkspace(app, source, ws, input.mode === 'link' ? 'link' : 'copy');
  const id = app.planner.projectId(name)!;
  app.planner.updateProject(id, { workspace: ws, description: `Imported from ${source}` });
  const conversationId = app.store.createConversation({ title: name, mode: 'coding', workspace: ws, projectId: id }).id;
  const tour = makeTour(app, made.dir, { name, source, mode: made.mode });
  setConfig(app, id, 'tour', tour);
  const { assumptions } = reverseBrief(app, id, tour);
  try {
    app.projects?.get(ws, { fresh: true });
  } catch {
    /* her project notes look again later */
  }
  const msg = app.store.addMessage(conversationId, 'notice', tourText(tour));
  app.events?.publish({ type: 'message', conversationId, message: msg, reason: 'job' });
  return { projectId: id, workspace: ws, conversationId, tour, assumptions };
}

export function tourOf(app: AppContext, projectId: number): Tour | undefined {
  platformProject(app, projectId);
  return getConfig<Tour>(app, projectId, 'tour');
}

/** The tour as text (the chat's first notice, her tool). */
export function tourText(t: Tour): string {
  const lines = [`A tour of ${t.name} (${t.mode === 'link' ? 'linked: changes here change your folder' : t.mode === 'clone' ? 'cloned' : 'copied'} from ${t.source}).`];
  if (t.stacks.length || t.languages.length) lines.push(`Built with ${t.stacks.map((s) => STACK_WORDS[s]).join(', ') || 'no known stack'}${t.languages.length ? `; languages ${t.languages.join(', ')}` : ''}.`);
  if (t.readme) lines.push(`README: ${t.readme.slice(0, 300)}`);
  if (t.parts.length) lines.push('Main parts:', ...t.parts.map((p) => `- ${p.path}/: ${p.role}${p.files ? ` (${p.files} files)` : ''}`));
  if (t.hubs.length) lines.push(`Start reading at: ${t.hubs.map((h) => `${h.path} (used by ${h.importedBy})`).join(', ')}.`);
  const r = t.run;
  const how = [r.install && `install: ${r.install}`, r.run && `run: ${r.run}`, r.build && `build: ${r.build}`, r.test && `test: ${r.test}`].filter(Boolean);
  lines.push(how.length ? `How to run it: ${how.join(' · ')}.` : 'No run or build command found yet.');
  lines.push(t.tests.length || r.test ? `Tests: ${[...t.tests.map((x) => `${x}/`), r.test].filter(Boolean).join(', ')}.` : 'No tests found.');
  return lines.join('\n');
}
