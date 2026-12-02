// T207 (owner, 2026-12-02) item 10: start from my own project. One of the owner's workspaces is the
// template: its files are copied into a new workspace, without .git, dependencies (node_modules,
// .venv…), build output, .env and other secret files, and big binaries; the package name is renamed
// (package.json, pyproject.toml, Cargo.toml, the README's first heading); a Planner project and a
// coding chat are made for it. Offered next to the tested starters ("From my projects"). Nothing
// outside the new folder is written, and an existing workspace is never written over.
import { closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { AppContext } from './chat.ts';
import { packageName } from './starters.ts';
import { isSecretPath, WORKSPACE_NAME_RE, workspacesBase } from './tools/workspace.ts';
import { hostFor } from './workspace-host.ts';

/** Folders never copied: version control, dependencies, build output, caches, her own work folders. */
export const SKIP_DIRS = new Set(['.git', '.hg', '.svn', 'node_modules', 'bower_components', '.venv', 'venv', 'env', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', 'dist', 'build', 'out', 'target', '.next', '.nuxt', '.svelte-kit', '.turbo', '.parcel-cache', '.cache', 'coverage', '.gradle', '.idea', '.vs', 'bin', 'obj', '.sara-worktrees', '.terraform', 'vendor']);
/** A file over this size is left out. */
export const MAX_FILE = 5 * 1024 * 1024;
/** A binary file (a zero byte in its first 8 KB) over this size is left out. */
export const MAX_BINARY = 512 * 1024;
const MAX_FILES = 20_000;
const MAX_TOTAL = 300 * 1024 * 1024;

export interface CopyPlan {
  files: { rel: string; size: number }[];
  skipped: { dirs: number; secrets: number; big: number; links: number };
  bytes: number;
}

function isBinary(file: string): boolean {
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(8000);
    const n = readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n).includes(0);
  } finally {
    closeSync(fd);
  }
}

/** What would be copied from `src` (nothing is written). */
export function planCopy(src: string): CopyPlan {
  const plan: CopyPlan = { files: [], skipped: { dirs: 0, secrets: 0, big: 0, links: 0 }, bytes: 0 };
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, e.name);
      const rel = relative(src, abs).replaceAll('\\', '/');
      if (e.isSymbolicLink()) {
        plan.skipped.links++;
        continue;
      }
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name.toLowerCase()) || e.name.startsWith('.sara-')) plan.skipped.dirs++;
        else if (isSecretPath(`${rel}/x`)) plan.skipped.secrets++;
        else walk(abs);
        continue;
      }
      if (!e.isFile()) continue;
      if (isSecretPath(rel)) {
        plan.skipped.secrets++;
        continue;
      }
      const size = lstatSync(abs).size;
      if (size > MAX_FILE || (size > MAX_BINARY && isBinary(abs))) {
        plan.skipped.big++;
        continue;
      }
      plan.files.push({ rel, size });
      plan.bytes += size;
      if (plan.files.length > MAX_FILES || plan.bytes > MAX_TOTAL) throw new Error('That project is too big to copy as a template (over 20,000 files or 300 MB without its dependencies and build output).');
    }
  };
  walk(src);
  return plan;
}

const TOML_NAME = /^(\s*name\s*=\s*)(["'])([^"']*)\2/m;

/** Renames the copy: package names and the README's first heading. Returns the files changed. */
export function renameCopy(dir: string, from: string, to: string): string[] {
  const changed: string[] = [];
  const edit = (rel: string, fn: (s: string) => string) => {
    const f = join(dir, rel);
    if (!existsSync(f)) return;
    const s = readFileSync(f, 'utf8');
    const n = fn(s);
    if (n !== s) {
      writeFileSync(f, n);
      changed.push(rel);
    }
  };
  edit('package.json', (s) => s.replace(/("name"\s*:\s*")([^"]*)(")/, (_m, a: string, _n: string, b: string) => `${a}${packageName(to)}${b}`));
  edit('package-lock.json', (s) => s.replace(/^(\{\s*"name"\s*:\s*")([^"]*)(")/, (_m, a: string, _n: string, b: string) => `${a}${packageName(to)}${b}`).replace(/("packages"\s*:\s*\{\s*""\s*:\s*\{\s*"name"\s*:\s*")([^"]*)(")/, (_m, a: string, _n: string, b: string) => `${a}${packageName(to)}${b}`));
  for (const toml of ['pyproject.toml', 'Cargo.toml']) edit(toml, (s) => s.replace(TOML_NAME, (_m, a: string, q: string) => `${a}${q}${packageName(to)}${q}`));
  const readme = readdirSync(dir).find((n) => /^readme(\.md)?$/i.test(n));
  if (readme) {
    edit(readme, (s) => {
      const lines = s.split('\n');
      const i = lines.findIndex((l) => /^#\s+/.test(l));
      if (i < 0) return s;
      const fold = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, '');
      // Only a heading that names the old project is renamed (anything else stays as he wrote it).
      if (!fold(lines[i]).includes(fold(from))) return s;
      lines[i] = `# ${to}`;
      return lines.join('\n');
    });
  }
  return changed;
}

export interface CopyResult {
  workspace: string;
  projectId: number | null;
  conversationId: string | null;
  copied: number;
  bytes: number;
  skipped: CopyPlan['skipped'];
  renamed: string[];
}

/** The owner's workspaces that can be a template (on this computer, holding something). */
export function templateWorkspaces(app: AppContext): { workspace: string; projects: string[] }[] {
  const base = join(workspacesBase(app), 'workspaces');
  if (!existsSync(base)) return [];
  const projects = app.planner?.projects() ?? [];
  return readdirSync(base, { withFileTypes: true })
    .filter((d) => d.isDirectory() && WORKSPACE_NAME_RE.test(d.name) && !hostFor(join(base, d.name)))
    .filter((d) => readdirSync(join(base, d.name)).some((n) => !n.startsWith('.sara-')))
    .map((d) => ({ workspace: d.name, projects: projects.filter((p) => p.workspace === d.name && !p.builtin).map((p) => p.name) }))
    .sort((a, b) => Number(b.projects.length > 0) - Number(a.projects.length > 0) || a.workspace.localeCompare(b.workspace));
}

/**
 * Copies workspace `from` into a new workspace `to`, renamed. Makes a Planner project called `name`
 * (default: `to`) with that workspace and a coding chat in it, unless `project: false`.
 */
export function copyFromProject(app: AppContext, o: { from: string; to: string; name?: string; project?: boolean }): CopyResult {
  if (!WORKSPACE_NAME_RE.test(o.from)) throw new Error(`"${o.from}" isn't a workspace name.`);
  if (!WORKSPACE_NAME_RE.test(o.to)) throw new Error('Name the new project with letters, digits, dots, dashes or underscores (up to 64), e.g. "shop-v2".');
  const base = resolve(workspacesBase(app), 'workspaces');
  const src = join(base, o.from);
  const dst = join(base, o.to);
  if (!existsSync(src) || !lstatSync(src).isDirectory()) throw new Error(`There is no workspace called "${o.from}".`);
  if (hostFor(src)) throw new Error(`"${o.from}" runs on another machine; only a workspace on this computer can be a template.`);
  if (existsSync(dst)) throw new Error(`There is already a workspace called "${o.to}". Pick another name.`);
  const name = (o.name ?? o.to).replace(/\s+/g, ' ').trim().slice(0, 80) || o.to;
  if (o.project !== false && app.planner?.projects(true).some((p) => p.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is already a project called "${name}". Pick another name.`);
  const plan = planCopy(src);
  mkdirSync(dst, { recursive: true, mode: 0o700 });
  try {
    for (const f of plan.files) {
      const target = join(dst, f.rel);
      mkdirSync(join(target, '..'), { recursive: true });
      copyFileSync(join(src, f.rel), target);
    }
  } catch (err) {
    rmSync(dst, { recursive: true, force: true });
    throw err;
  }
  const renamed = renameCopy(dst, o.from, o.to);
  let projectId: number | null = null;
  let conversationId: string | null = null;
  if (o.project !== false && app.planner) {
    const id = app.planner.projectId(name)!;
    app.planner.updateProject(id, { workspace: o.to, description: `Copied from ${o.from}` });
    projectId = id;
    conversationId = app.store.createConversation({ title: name, mode: 'coding', workspace: o.to, projectId: id }).id;
  }
  return { workspace: o.to, projectId, conversationId, copied: plan.files.length, bytes: plan.bytes, skipped: plan.skipped, renamed };
}

/** The English summary (her tool, the chat notice). */
export function copyText(r: CopyResult, from: string): string {
  const left = [r.skipped.dirs ? `${r.skipped.dirs} folders (git, dependencies, build output)` : '', r.skipped.secrets ? `${r.skipped.secrets} secret files (.env, keys)` : '', r.skipped.big ? `${r.skipped.big} big files` : '', r.skipped.links ? `${r.skipped.links} links` : ''].filter(Boolean);
  return `Made "${r.workspace}" from your project "${from}": ${r.copied} files copied${left.length ? `; left out ${left.join(', ')}` : ''}.${r.renamed.length ? ` Renamed in ${r.renamed.join(', ')}.` : ''} Install its dependencies before running it (they were not copied).`;
}
