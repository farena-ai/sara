// G9 (fewer steps per change): find_files lists the workspace paths that match a glob in one
// step, instead of a list_dir per folder. It follows the project's .gitignore files (every folder's
// own, the deeper one deciding, with "!" lines taking a path back: src/codemap/ignore.ts), never
// goes into .git or node_modules, and never follows links (they could lead outside the workspace).
import type { Dirent } from 'node:fs';
import { readdir, readFile } from './workspace-fs.ts';
import { join } from 'node:path';
import { IgnoreRules } from '../codemap/ignore.ts';
import { num, str, ToolError, type Tool } from './types.ts';
import { displayPath, resolveInside } from './workspace.ts';

export const FIND_FILES = { limit: 300, maxLimit: 2000, maxVisited: 50_000 };
/** Never walked into, whatever the .gitignore says (unless the pattern names the folder itself). */
const ALWAYS_SKIP = new Set(['.git', 'node_modules']);

/** A glob as a regular expression on "/" paths: "**", "*", "?", "[abc]" and "{a,b}". */
export function globRegExp(glob: string): RegExp {
  let out = '';
  let depth = 0;
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 2;
        } else {
          out += '.*';
          i++;
        }
      } else out += '[^/]*';
    } else if (ch === '?') out += '[^/]';
    else if (ch === '[') {
      const close = glob.indexOf(']', i + 1);
      if (close > i + 1) {
        out += `[${glob.slice(i + 1, close).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
        i = close;
      } else out += '\\[';
    } else if (ch === '{') {
      depth++;
      out += '(?:';
    } else if (ch === '}' && depth > 0) {
      depth--;
      out += ')';
    } else if (ch === ',' && depth > 0) out += '|';
    else out += ch.replace(/[.+^${}()|\\/]/g, '\\$&');
  }
  out += ')'.repeat(depth);
  return new RegExp(`^${out}$`);
}

/** What a pattern is matched against: a pattern without "/" matches a file's name in any folder. */
export function globMatcher(pattern: string): (rel: string) => boolean {
  const p = pattern.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (!p) throw new ToolError('pattern is empty.');
  let re: RegExp;
  try {
    re = globRegExp(p);
  } catch {
    throw new ToolError(`Not a pattern find_files can read: ${pattern}`);
  }
  if (!p.includes('/')) return (rel) => re.test(rel.slice(rel.lastIndexOf('/') + 1));
  return (rel) => re.test(rel);
}

/** The .gitignore rules of each folder seen so far (by its workspace path), and the decision for a path. */
class Ignores {
  readonly #rules = new Map<string, IgnoreRules>();

  async load(abs: string, rel: string, entries: Dirent[]): Promise<void> {
    if (!entries.some((e) => e.name === '.gitignore' && e.isFile())) return;
    const text = await readFile(join(abs, '.gitignore'), 'utf8').catch(() => '');
    const rules = new IgnoreRules(text.slice(0, 1_000_000));
    if (rules.size) this.#rules.set(rel, rules);
  }

  /** The deepest .gitignore with a matching line decides, as in git. */
  ignored(rel: string, isDir: boolean): boolean {
    const parts = rel.split('/');
    for (let i = parts.length - 1; i >= 0; i--) {
      const d = this.#rules.get(parts.slice(0, i).join('/'))?.decision(parts.slice(i).join('/'), isDir);
      if (d !== undefined) return d;
    }
    return false;
  }
}

export const findFilesTool: Tool = {
  defaultPermission: 'auto',
  interruptible: true,
  changes: false,
  spec: {
    name: 'find_files',
    description:
      'Find workspace files by glob, in one step: "**/*.test.ts", "src/**/*.{js,ts}", "README*". A pattern without "/" matches file names in any folder. Follows .gitignore; skips .git and node_modules. Returns paths relative to the workspace root.',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Glob pattern' },
        path: { type: 'string', description: 'Folder to look in, default "."' },
        limit: { type: 'integer', description: `Most paths returned, default ${FIND_FILES.limit}` },
      },
      required: ['pattern'],
      additionalProperties: false,
    },
  },
  summarize: (a) => `find ${String(a.pattern ?? '')}${a.path ? ` in ${String(a.path)}` : ''}`,
  async run(args, ctx) {
    const pattern = str(args, 'pattern');
    const match = globMatcher(pattern);
    const limit = Math.min(FIND_FILES.maxLimit, Math.max(1, Math.floor(num(args, 'limit', FIND_FILES.limit))));
    const root = resolveInside(ctx.workspaceDir, str(args, 'path', false) || '.');
    const base = displayPath(ctx.workspaceDir, root);
    const top = await readdir(root, { withFileTypes: true }).catch(() => undefined);
    if (!top) throw new ToolError(`Not a folder: ${base}`);
    // Folders named in the pattern itself ("node_modules/x/**") may be walked.
    const named = new Set(pattern.replace(/\\/g, '/').split('/'));
    const ignores = new Ignores();
    // The .gitignore files above the folder asked for count too.
    if (base !== '.') {
      const parts = base.split('/');
      for (let i = 0; i < parts.length; i++) {
        const rel = parts.slice(0, i).join('/');
        const abs = rel ? resolveInside(ctx.workspaceDir, rel) : ctx.workspaceDir;
        await ignores.load(abs, rel, await readdir(abs, { withFileTypes: true }).catch(() => []));
        if (ignores.ignored(parts.slice(0, i + 1).join('/'), true)) return `No files match ${pattern} (${base} is in .gitignore).`;
      }
    }
    const found: string[] = [];
    let visited = 0;
    let more = false;
    // Breadth first, names sorted: the shallow files come first when the list is cut.
    const queue: { abs: string; rel: string; entries?: Dirent[] }[] = [{ abs: root, rel: base === '.' ? '' : base, entries: top }];
    while (queue.length && !ctx.signal.aborted) {
      const dir = queue.shift()!;
      const entries = dir.entries ?? (await readdir(dir.abs, { withFileTypes: true }).catch(() => [] as Dirent[]));
      await ignores.load(dir.abs, dir.rel, entries);
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (++visited > FIND_FILES.maxVisited) {
          more = true;
          break;
        }
        const rel = dir.rel ? `${dir.rel}/${e.name}` : e.name;
        if (e.isSymbolicLink()) continue;
        if (e.isDirectory()) {
          if (ALWAYS_SKIP.has(e.name) && !named.has(e.name)) continue;
          if (!ignores.ignored(rel, true)) queue.push({ abs: join(dir.abs, e.name), rel });
        } else if (e.isFile() && !ignores.ignored(rel, false)) {
          // Matched from the folder asked for, shown from the workspace root.
          const from = base === '.' ? rel : rel.slice(base.length + 1);
          if (!match(from) && !match(rel)) continue;
          if (found.length >= limit) {
            more = true;
            break;
          }
          found.push(rel);
        }
      }
      if (more) break;
    }
    if (!found.length) return `No files match ${pattern}${base !== '.' ? ` in ${base}` : ''}.`;
    // Found shallow first (so a cut list keeps the top folders), shown in path order.
    found.sort((a, b) => a.localeCompare(b));
    return `${found.join('\n')}${more ? `\n[stopped at ${found.length} paths; narrow the pattern or the folder]` : `\n[${found.length} file${found.length === 1 ? '' : 's'}]`}`;
  },
};
