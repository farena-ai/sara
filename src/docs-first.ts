// T141 "Docs before code" (docs/ROADMAP_AFTER_3.42.md, Coding, T141): when she writes code that uses a
// package from the project (npm, Python, Go, Rust), the result of that write carries a short block
// of facts read from the project itself: the installed version (and what the manifest or lockfile
// asks for) and the real signatures of the names she used, taken from the package's .d.ts / .pyi /
// .py files. Weaker models guess library APIs from memory and get versions wrong; this puts the
// real ones in front of her on the very next step, before she writes more code against them.
//
// Cheap by design: no model call, no process started (nothing of the project runs), only files
// inside the workspace are read (src/codemap/safe-read.ts: no links out), bounded by DOCS_FIRST
// (files, bytes, characters), and each package / name is shown once a turn. Nothing at all when the
// edited file imports no third-party package. Go and Rust get versions only (their sources live
// outside the project). Setting: precise.checks.docsFirst (src/diagnostics.ts); on for new installs.
import { builtinModules } from 'node:module';
import { readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { extract, type Sym } from './codemap/extract.ts';
import { isPlainFileInside, readTextInside } from './codemap/safe-read.ts';
import { inside, resolveInside } from './tools/workspace.ts';
import { editList } from './tools/multi-edit.ts';

export const DOCS_FIRST = {
  /** The whole block, at most. */
  maxChars: 1_500,
  /** One signature, at most. */
  perSig: 320,
  /** Signatures per package in one block. */
  sigsPerPkg: 6,
  /** Packages in one block. */
  pkgsPerBlock: 5,
  /** Declaration files read while looking for one name (re-exports followed). */
  maxFiles: 40,
  /** Bytes read from one declaration / source file. */
  maxFileChars: 1_500_000,
} as const;

export type LibLang = 'js' | 'py' | 'go' | 'rust';

/** One import of a third-party package in a source file. */
export interface LibImport {
  lang: LibLang;
  /** The package (npm name, Python top-level module, Go module path as written, Rust crate). */
  pkg: string;
  /** The module path imported (npm subpath like "zod/v4", Python dotted module "requests.adapters"). */
  module: string;
  /** Named imports: what the package calls it and the local name. */
  names: { imported: string; local: string }[];
  /** A local name standing for the whole module (namespace, default, `import x`, `require`). */
  whole?: string;
  /** `whole` is a default import (JS): calling it means the default export. */
  isDefault?: boolean;
}

const JS_EXT = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
export function libLangOf(file: string): LibLang | undefined {
  const e = extname(file).toLowerCase();
  if (JS_EXT.has(e)) return 'js';
  if (e === '.py') return 'py';
  if (e === '.go') return 'go';
  if (e === '.rs') return 'rust';
  return undefined;
}

const NODE_BUILTINS = new Set(builtinModules.map((m) => m.replace(/^node:/, '').split('/')[0]!));
/** "zod/v4" → "zod", "@a/b/c" → "@a/b"; undefined for relative, absolute, aliases and Node's own modules. */
export function npmName(spec: string): string | undefined {
  if (!spec || /^[./#~]|^[a-z]+:/i.test(spec) || spec.startsWith('@/')) return undefined;
  const parts = spec.split('/');
  const name = spec.startsWith('@') ? (parts.length > 1 && parts[1] ? `${parts[0]}/${parts[1]}` : undefined) : parts[0];
  if (!name || !/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(name)) return undefined;
  if (!name.startsWith('@') && NODE_BUILTINS.has(name)) return undefined;
  return name;
}

const ident = /^[A-Za-z_$][\w$]*$/;
function namedList(inner: string, js: boolean): { imported: string; local: string }[] {
  const out: { imported: string; local: string }[] = [];
  for (const raw of inner.split(',')) {
    const p = raw.replace(/\btype\s+/, '').trim().split(/\s+as\s+|\s*:\s*/);
    const imported = (p[0] ?? '').trim();
    const local = (p[1] ?? imported).trim();
    if (ident.test(imported) && ident.test(local)) out.push({ imported, local });
    else if (!js && imported === '*') continue;
  }
  return out;
}

/** The third-party imports of one source file (JS/TS, Python, Go, Rust), by plain patterns. */
export function importsIn(lang: LibLang, text: string): LibImport[] {
  const out: LibImport[] = [];
  if (lang === 'js') {
    const add = (spec: string, names: { imported: string; local: string }[], whole?: string, isDefault?: boolean) => {
      const pkg = npmName(spec);
      if (pkg) out.push({ lang, pkg, module: spec, names, ...(whole ? { whole } : {}), ...(isDefault ? { isDefault } : {}) });
    };
    // import a, { b as c } from 'x' · import * as n from 'x' · import type { T } from 'x' · export { a } from 'x'
    for (const m of text.matchAll(/(?:^|[;\n])\s*(?:import|export)\s+(?:type\s+)?([\w$\s{},*]*?)\s*from\s*['"]([^'"\n]+)['"]/g)) {
      const clause = m[1]!.trim();
      const spec = m[2]!;
      const brace = /\{([^}]*)\}/.exec(clause);
      const names = brace ? namedList(brace[1]!, true) : [];
      const rest = clause.replace(/\{[^}]*\}/, '').replace(/,/g, ' ').trim();
      const ns = /\*\s*as\s+([\w$]+)/.exec(rest);
      const def = !ns && rest && ident.test(rest.split(/\s+/)[0]!) ? rest.split(/\s+/)[0] : undefined;
      add(spec, names, ns?.[1] ?? def, Boolean(def));
    }
    // import 'x' (side effects only)
    for (const m of text.matchAll(/(?:^|[;\n])\s*import\s*['"]([^'"\n]+)['"]/g)) add(m[1]!, []);
    // const x = require('x') · const { a, b: c } = require('x') · await import('x')
    for (const m of text.matchAll(/(?:const|let|var)\s+(\{[^}]*\}|[\w$]+)\s*=\s*(?:await\s+)?(?:require|import)\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g)) {
      const lhs = m[1]!;
      if (lhs.startsWith('{')) add(m[2]!, namedList(lhs.slice(1, -1), true));
      else add(m[2]!, [], lhs, true);
    }
  } else if (lang === 'py') {
    for (const line of text.split(/\r?\n/)) {
      const l = line.replace(/#.*$/, '');
      const from = /^\s*from\s+([\w.]+)\s+import\s+\(?([^)]*)\)?/.exec(l);
      if (from) {
        const mod = from[1]!;
        if (mod.startsWith('.')) continue;
        out.push({ lang, pkg: mod.split('.')[0]!, module: mod, names: namedList(from[2]!.replace(/\\$/, ''), false) });
        continue;
      }
      const imp = /^\s*import\s+(.+)$/.exec(l);
      if (!imp) continue;
      for (const part of imp[1]!.split(',')) {
        const [mod, alias] = part.trim().split(/\s+as\s+/).map((x) => x.trim());
        if (!mod || !/^[\w.]+$/.test(mod)) continue;
        out.push({ lang, pkg: mod.split('.')[0]!, module: mod, names: [], whole: alias || mod });
      }
    }
  } else if (lang === 'go') {
    const specs: string[] = [];
    for (const m of text.matchAll(/^\s*import\s+(?:[\w.]+\s+)?"([^"]+)"/gm)) specs.push(m[1]!);
    for (const m of text.matchAll(/^\s*import\s*\(([\s\S]*?)\)/gm)) for (const q of m[1]!.matchAll(/"([^"]+)"/g)) specs.push(q[1]!);
    // The standard library has no dot in its first path part.
    for (const s of specs) if (s.split('/')[0]!.includes('.')) out.push({ lang, pkg: s, module: s, names: [] });
  } else {
    const seen = new Set<string>();
    for (const m of text.matchAll(/^\s*(?:pub\s+)?(?:use\s+(?:::)?|extern\s+crate\s+)([A-Za-z_]\w*)/gm)) {
      const c = m[1]!;
      if (['crate', 'self', 'super', 'std', 'core', 'alloc'].includes(c) || seen.has(c)) continue;
      seen.add(c);
      out.push({ lang, pkg: c, module: c, names: [] });
    }
  }
  return out;
}

// ------------------------------------------------------------------ reading inside the workspace

/** Reads a file inside the workspace (no links out); '' when missing or refused. */
const readIn = (ws: string, abs: string, max: number = DOCS_FIRST.maxFileChars): string => readTextInside(ws, abs, max, 16_000_000);
/** A plain file inside the workspace (no links out). */
const fileIn = (ws: string, abs: string): boolean => isPlainFileInside(ws, abs);
function dirIn(ws: string, abs: string): boolean {
  try {
    return statSync(abs).isDirectory() && inside(realpathSync.native(ws), realpathSync.native(abs));
  } catch {
    return false;
  }
}
function listIn(ws: string, abs: string): string[] {
  if (!dirIn(ws, abs)) return [];
  try {
    return readdirSync(abs);
  } catch {
    return [];
  }
}
/** The folders from the edited file's folder up to the workspace root (nearest first). */
function upFrom(ws: string, file: string): string[] {
  const out: string[] = [];
  let d = dirname(file);
  while (inside(ws, d)) {
    out.push(d);
    if (resolve(d) === resolve(ws)) break;
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  return out;
}
const json = (s: string): Record<string, unknown> | undefined => {
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
};
const oneLine = (s: string, max: number = DOCS_FIRST.perSig): string => {
  const t = s.replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

// ------------------------------------------------------------------ declarations from text

/** Blanks comments so a commented-out line is never shown (positions kept). */
const noComments = (lines: string[]): string[] => {
  let inBlock = false;
  return lines.map((l) => {
    let out = '';
    for (let i = 0; i < l.length; i++) {
      if (inBlock) {
        if (l[i] === '*' && l[i + 1] === '/') { inBlock = false; i++; }
        continue;
      }
      if (l[i] === '/' && l[i + 1] === '*') { inBlock = true; i++; continue; }
      if (l[i] === '/' && l[i + 1] === '/') break;
      out += l[i];
    }
    return out;
  });
};

/** A TS/JS declaration as one line: a function's parameters and return type, a class's or interface's first members. */
function tsDecl(lines: string[], sym: Sym, isDts: boolean): string {
  const clean = (s: string) => s.replace(/^\s*export\s+(?:declare\s+)?|^\s*declare\s+/, '');
  if (sym.kind === 'class' || sym.kind === 'interface' || sym.kind === 'enum' || sym.kind === 'namespace') {
    const head = clean(lines[sym.line - 1] ?? '').replace(/\{.*$/, '').trim();
    const members: string[] = [];
    let depth = 0;
    for (let i = sym.line - 1; i < Math.min(sym.end, sym.line + 80) && members.length < 6; i++) {
      const l = lines[i] ?? '';
      if (depth === 1 && l.trim() && !/^\s*[}\]]/.test(l) && !/^\s*(?:private|#)/.test(l)) members.push(oneLine(l, 110).replace(/[;,]$/, ''));
      for (const ch of l) depth += ch === '{' ? 1 : ch === '}' ? -1 : 0;
    }
    return oneLine(`${head} { ${members.join('; ')}${members.length ? '; ' : ''}… }`);
  }
  const fn = sym.kind === 'function' || sym.kind === 'method';
  // A value in a .js source: its first line is all that is useful.
  if (!isDts && !fn) return oneLine(clean(lines[sym.line - 1] ?? ''));
  let text = '';
  let paren = 0;
  let brace = 0;
  for (let i = sym.line - 1; i < Math.min(lines.length, sym.line + 14); i++) {
    const l = lines[i] ?? '';
    for (let j = 0; j < l.length; j++) {
      const ch = l[j]!;
      if (ch === '(') paren++;
      else if (ch === ')') paren--;
      else if (ch === '{') {
        // A function with a body (a .js source): the declaration ends here.
        if (!isDts && paren === 0) return oneLine(clean(text));
        brace++;
      } else if (ch === '}') brace--;
      else if (ch === ';' && paren === 0 && brace === 0) return oneLine(clean(text));
      text += ch;
    }
    text += ' ';
    // A .d.ts written without semicolons: the declaration ends where the next one starts.
    const nextLine = (lines[i + 1] ?? '').trim();
    if (paren === 0 && brace === 0 && text.includes(')') && /^(?:export|declare|type|interface|function|class|const|let|var|import|namespace|enum|module|\/\/|\/\*|\*|$)/.test(nextLine)) break;
  }
  return oneLine(clean(text));
}

/** A Python def or class as one line (a class with its __init__). */
function pyDecl(lines: string[], sym: Sym, all: Sym[]): string {
  const header = (s: Sym): string => {
    let text = '';
    let paren = 0;
    for (let i = s.line - 1; i < Math.min(lines.length, s.line + 25); i++) {
      const l = (lines[i] ?? '').replace(/#.*$/, '');
      for (const ch of l) paren += ch === '(' || ch === '[' ? 1 : ch === ')' || ch === ']' ? -1 : 0;
      text += ` ${l.trim()}`;
      if (paren <= 0 && /:\s*(?:\.\.\.)?\s*$/.test(l)) break;
    }
    return oneLine(text.replace(/:\s*(?:\.\.\.)?\s*$/, ''));
  };
  if (sym.kind === 'class') {
    const init = all.find((x) => x.parent === sym.name && x.name === '__init__');
    if (init) return oneLine(`${header(sym)}: ${header(init).replace(/^def __init__\(self,?\s*/, '__init__(')}`);
    const methods = all.filter((x) => x.parent === sym.name && !x.name.startsWith('_')).slice(0, 6).map((x) => x.name);
    return oneLine(`${header(sym)}${methods.length ? `: ${methods.join(', ')}` : ''}`);
  }
  return header(sym);
}

// ------------------------------------------------------------------ npm

interface NpmPkg {
  dir: string;
  version?: string;
  declared?: string;
  locked?: string;
  manifest?: Record<string, unknown>;
  /** Types from @types/<name> (with its version), when the package ships none. */
  typesDir?: string;
  typesVersion?: string;
}

function findNpm(ws: string, file: string, pkg: string): NpmPkg | undefined {
  let found: NpmPkg | undefined;
  let declared: string | undefined;
  let locked: string | undefined;
  for (const d of upFrom(ws, file)) {
    if (!found) {
      const pj = json(readIn(ws, join(d, 'node_modules', pkg, 'package.json'), 400_000));
      if (pj) found = { dir: join(d, 'node_modules', pkg), version: typeof pj.version === 'string' ? pj.version : undefined, manifest: pj };
    }
    if (declared === undefined) {
      const own = json(readIn(ws, join(d, 'package.json'), 400_000));
      for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        const v = (own?.[k] as Record<string, unknown> | undefined)?.[pkg];
        if (typeof v === 'string') { declared = v; break; }
      }
    }
    if (locked === undefined) {
      const lock = json(readIn(ws, join(d, 'package-lock.json'), 8_000_000));
      const v = ((lock?.packages as Record<string, { version?: string }> | undefined)?.[`node_modules/${pkg}`])?.version;
      if (typeof v === 'string') locked = v;
    }
  }
  if (!found && declared === undefined && locked === undefined) return undefined;
  const out: NpmPkg = found ?? { dir: '' };
  if (declared !== undefined) out.declared = declared;
  if (locked !== undefined) out.locked = locked;
  if (found) {
    const typesName = `@types/${pkg.startsWith('@') ? pkg.slice(1).replace('/', '__') : pkg}`;
    for (const d of upFrom(ws, file)) {
      const tj = json(readIn(ws, join(d, 'node_modules', typesName, 'package.json'), 400_000));
      if (tj) { out.typesDir = join(d, 'node_modules', typesName); out.typesVersion = typeof tj.version === 'string' ? tj.version : undefined; break; }
    }
  }
  return out;
}

/** The first `types` path found in an exports entry (conditions, nested). */
function typesIn(v: unknown): string | undefined {
  if (typeof v === 'string') return /\.d\.[cm]?ts$/.test(v) ? v : undefined;
  if (Array.isArray(v)) { for (const x of v) { const t = typesIn(x); if (t) return t; } return undefined; }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.types === 'string') return o.types;
    for (const k of ['import', 'require', 'node', 'default']) { const t = typesIn(o[k]); if (t) return t; }
  }
  return undefined;
}
function dtsFile(ws: string, base: string): string | undefined {
  const noJs = base.replace(/\.[cm]?js$/, '');
  for (const c of [base, `${noJs}.d.ts`, `${noJs}.d.mts`, `${noJs}.d.cts`, join(noJs, 'index.d.ts'), join(noJs, 'index.d.mts')]) {
    if (/\.d\.[cm]?ts$/.test(c) && fileIn(ws, c)) return c;
  }
  return undefined;
}
/** The package's entry .d.ts for a module path ("zod" or "zod/v4"), or its JS entry when it ships no types. */
function npmEntry(ws: string, p: NpmPkg, pkg: string, module: string): { file: string; dts: boolean } | undefined {
  const sub = module.slice(pkg.length).replace(/^\//, '');
  const m = p.manifest ?? {};
  const exp = m.exports;
  const key = sub ? `./${sub}` : '.';
  const fromExports = exp && typeof exp === 'object' && !Array.isArray(exp) ? typesIn((exp as Record<string, unknown>)[key] ?? (key === '.' && !Object.keys(exp).some((k) => k.startsWith('.')) ? exp : undefined)) : undefined;
  const tries: string[] = [];
  if (fromExports) tries.push(join(p.dir, fromExports));
  if (!sub) for (const k of ['types', 'typings']) if (typeof m[k] === 'string') tries.push(join(p.dir, m[k] as string));
  tries.push(join(p.dir, sub || 'index'));
  if (!sub && typeof m.main === 'string') tries.push(join(p.dir, m.main));
  for (const t of tries) { const f = dtsFile(ws, t); if (f) return { file: f, dts: true }; }
  if (p.typesDir) {
    const tj = json(readIn(ws, join(p.typesDir, 'package.json'), 400_000)) ?? {};
    const tt = [typeof tj.types === 'string' ? join(p.typesDir, tj.types) : '', typeof tj.typings === 'string' ? join(p.typesDir, tj.typings) : '', join(p.typesDir, sub || 'index')].filter(Boolean);
    for (const t of tt) { const f = dtsFile(ws, t); if (f) return { file: f, dts: true }; }
  }
  // No types: the JS entry itself.
  for (const t of [typeof m.module === 'string' ? join(p.dir, m.module) : '', typeof m.main === 'string' ? join(p.dir, m.main) : '', join(p.dir, sub || 'index.js')].filter(Boolean)) {
    for (const c of [t, `${t}.js`, join(t, 'index.js')]) if (/\.[cm]?js$/.test(c) && fileIn(ws, c)) return { file: c, dts: false };
  }
  return undefined;
}

const relSpec = (from: string, spec: string): string => resolve(dirname(from), spec);

/** Looks for `name` from a .d.ts (or .js) file, following re-exports; at most `maxFiles` files. */
function searchTs(ws: string, start: string, wanted: string, dts: boolean): string[] {
  const queue: { file: string; name: string }[] = [{ file: start, name: wanted }];
  const seen = new Set<string>();
  const loose: string[] = [];
  while (queue.length && seen.size < DOCS_FIRST.maxFiles) {
    const { file, name } = queue.shift()!;
    const key = `${file}\u0000${name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const text = readIn(ws, file);
    if (!text) continue;
    const lines = text.split(/\r?\n/);
    const syms = extract(dts ? 'typescript' : 'javascript', text).symbols;
    const all = syms.filter((s) => s.name === name && !s.parent);
    // A class or function merged with a namespace of the same name: the class or function says more.
    const top = all.some((s) => s.kind !== 'namespace') ? all.filter((s) => s.kind !== 'namespace') : all;
    if (top.length) {
      const cl = noComments(lines);
      return top.slice(0, 3).map((s) => tsDecl(cl, s, dts));
    }
    if (!loose.length) {
      const inner = syms.filter((s) => s.name === name);
      if (inner.length) loose.push(...inner.slice(0, 2).map((s) => tsDecl(noComments(lines), s, dts)));
    }
    const next = (spec: string, n: string) => {
      if (!spec.startsWith('.')) return;
      const f = dts ? dtsFile(ws, relSpec(file, spec)) : [relSpec(file, spec), `${relSpec(file, spec)}.js`, join(relSpec(file, spec), 'index.js')].find((c) => fileIn(ws, c));
      if (f) queue.push({ file: f, name: n });
    };
    if (name === 'default') {
      const d = /export\s+default\s+(?:function\s+|class\s+)?([\w$]+)|export\s*=\s*([\w$]+)/.exec(text);
      const target = d?.[1] ?? d?.[2];
      if (target) queue.unshift({ file, name: target });
    }
    for (const m of text.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}\s*(?:from\s*['"]([^'"]+)['"])?/g)) {
      for (const it of namedList(m[1]!, true)) {
        if (it.local !== name) continue;
        if (m[2]) next(m[2], it.imported);
        else if (it.imported !== name) queue.unshift({ file, name: it.imported });
        else {
          // `export { x }` of an imported x: follow the import.
          for (const im of text.matchAll(/import\s+(?:type\s+)?([\w$\s{},*]*?)\s*from\s*['"]([^'"]+)['"]/g)) {
            const br = /\{([^}]*)\}/.exec(im[1]!);
            const hit = br ? namedList(br[1]!, true).find((x) => x.local === name) : undefined;
            if (hit) next(im[2]!, hit.imported);
            else if (im[1]!.replace(/\{[^}]*\}/, '').split(/[\s,]+/).includes(name)) next(im[2]!, 'default');
          }
        }
      }
    }
    for (const m of text.matchAll(/export\s+\*\s+from\s*['"]([^'"]+)['"]/g)) next(m[1]!, name);
    for (const m of text.matchAll(/export\s+\*\s+as\s+([\w$]+)\s+from\s*['"]([^'"]+)['"]/g)) if (m[1] === name) return [`namespace ${name} (from ${m[2]})`];
  }
  return loose;
}

// ------------------------------------------------------------------ Python

interface PyPkg {
  site?: string;
  dist?: string;
  version?: string;
  declared?: string;
}

const pyNorm = (s: string) => s.toLowerCase().replace(/[-_.]+/g, '_');

function siteDirs(ws: string, file: string): string[] {
  const out: string[] = [];
  for (const d of upFrom(ws, file)) {
    for (const v of ['.venv', 'venv', 'env', '.env']) {
      const root = join(d, v);
      if (!dirIn(ws, root)) continue;
      const win = join(root, 'Lib', 'site-packages');
      if (dirIn(ws, win)) out.push(win);
      for (const py of listIn(ws, join(root, 'lib')).filter((x) => /^python3/.test(x))) {
        const s = join(root, 'lib', py, 'site-packages');
        if (dirIn(ws, s)) out.push(s);
      }
    }
  }
  return out;
}

/** True when the project has its own module of that name next to the file (not a package). */
function localPy(ws: string, file: string, top: string): boolean {
  for (const d of upFrom(ws, file)) if (fileIn(ws, join(d, `${top}.py`)) || dirIn(ws, join(d, top))) return true;
  return false;
}

function findPy(ws: string, file: string, top: string): PyPkg | undefined {
  let found: PyPkg | undefined;
  for (const site of siteDirs(ws, file)) {
    const entries = listIn(ws, site);
    const hasModule = entries.includes(top) || entries.includes(`${top}.py`) || entries.includes(`${top}-stubs`);
    for (const e of entries) {
      const m = /^(.+?)-([^-]+)\.dist-info$/.exec(e);
      if (!m) continue;
      const tops = readIn(ws, join(site, e, 'top_level.txt'), 4000).split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
      if (tops.includes(top) || (!tops.length && pyNorm(m[1]!) === pyNorm(top))) {
        const meta = readIn(ws, join(site, e, 'METADATA'), 4000);
        found = { site, dist: /^Name:\s*(.+)$/m.exec(meta)?.[1]?.trim() ?? m[1]!, version: /^Version:\s*(.+)$/m.exec(meta)?.[1]?.trim() ?? m[2]! };
        break;
      }
    }
    if (!found && hasModule) found = { site };
    if (found) break;
  }
  // What the project asks for: requirements*.txt, pyproject.toml, a lockfile.
  const want = pyNorm(found?.dist ?? top);
  for (const d of upFrom(ws, file)) {
    for (const f of listIn(ws, d).filter((x) => /^requirements.*\.txt$|^pyproject\.toml$|^setup\.cfg$|^Pipfile$/i.test(x))) {
      for (const line of readIn(ws, join(d, f), 200_000).split(/\r?\n/)) {
        const m = /^\s*["']?([A-Za-z0-9][\w.-]*)(\[[^\]]*\])?\s*((?:[<>=!~]=?|===?)[^"';#]*|=\s*["'][^"']*["'])?/.exec(line);
        if (m && pyNorm(m[1]!) === want && m[3]) {
          (found ??= {}).declared = `${f}: ${oneLine(`${m[1]}${m[3]}`.replace(/\s*=\s*["']/, ' ').replace(/["']$/, '').replace(/[\s,]+$/, ''), 80)}`;
          break;
        }
      }
      if (found?.declared) break;
    }
    if (!found?.version) {
      for (const f of ['poetry.lock', 'uv.lock']) {
        const t = readIn(ws, join(d, f), 4_000_000);
        const m = t ? new RegExp(`name\\s*=\\s*"([^"]+)"\\s*\\r?\\nversion\\s*=\\s*"([^"]+)"`, 'g') : undefined;
        for (const x of m ? t.matchAll(m) : []) if (pyNorm(x[1]!) === want) { (found ??= {}).version = x[2]!; (found as PyPkg & { lock?: string }).lock = f; break; }
      }
    }
    if (found?.declared) break;
  }
  return found;
}

/** The files of a dotted module in site-packages (stubs first). */
function pyModuleFiles(ws: string, site: string, module: string): string[] {
  const parts = module.split('.');
  const out: string[] = [];
  const bases = [join(site, `${parts[0]}-stubs`, ...parts.slice(1)), join(site, ...parts)];
  for (const b of bases) for (const c of [`${b}.pyi`, join(b, '__init__.pyi'), `${b}.py`, join(b, '__init__.py')]) if (fileIn(ws, c)) out.push(c);
  return out;
}

function searchPy(ws: string, site: string, module: string, wanted: string): string[] {
  const queue: { module: string; name: string }[] = [{ module, name: wanted }];
  const seen = new Set<string>();
  let files = 0;
  while (queue.length && files < DOCS_FIRST.maxFiles) {
    const { module: mod, name } = queue.shift()!;
    if (seen.has(`${mod}\u0000${name}`)) continue;
    seen.add(`${mod}\u0000${name}`);
    for (const f of pyModuleFiles(ws, site, mod)) {
      files++;
      const text = readIn(ws, f);
      const lines = text.split(/\r?\n/);
      const all = extract('python', text).symbols;
      const top = all.filter((s) => s.name === name && !s.parent);
      if (top.length) return top.slice(0, 3).map((s) => pyDecl(lines, s, all));
      const pkgBase = basename(f).startsWith('__init__') ? mod : mod.split('.').slice(0, -1).join('.');
      for (const m of text.matchAll(/^from\s+(\.*)([\w.]*)\s+import\s+(?:\(([^)]*)\)|([^\n]*))/gm)) {
        const dots = m[1]!.length;
        const target = dots ? [...pkgBase.split('.').slice(0, pkgBase.split('.').length - (dots - 1)), ...(m[2] ? [m[2]] : [])].filter(Boolean).join('.') : m[2]!;
        if (!target) continue;
        const list = (m[3] ?? m[4] ?? '').replace(/#.*$/gm, '');
        const items = list.split(',').map((x) => x.trim().split(/\s+as\s+/));
        for (const [imported, local] of items) if ((local ?? imported) === name && imported) queue.push({ module: target, name: imported });
        if (list.trim() === '*') queue.push({ module: target, name });
      }
    }
    // `name` may be a submodule: `from a import b` where a/b.py exists.
    if (mod === module && name === wanted && pyModuleFiles(ws, site, `${mod}.${name}`).length) return [`module ${mod}.${name}`];
  }
  return [];
}

// ------------------------------------------------------------------ Go and Rust (versions only)

function goVersion(ws: string, file: string, path: string): string | undefined {
  for (const d of upFrom(ws, file)) {
    const t = readIn(ws, join(d, 'go.mod'), 400_000);
    if (!t) continue;
    let best: { mod: string; ver: string } | undefined;
    for (const m of t.matchAll(/^\s*(?:require\s+)?([\w.~/-]+\.[\w.~/-]+)\s+(v[\w.+-]+)/gm)) {
      const mod = m[1]!;
      if ((path === mod || path.startsWith(`${mod}/`)) && (!best || mod.length > best.mod.length)) best = { mod, ver: m[2]! };
    }
    return best ? `${best.mod} ${best.ver} (go.mod)` : undefined;
  }
  return undefined;
}

function rustVersion(ws: string, file: string, crate: string): string | undefined {
  for (const d of upFrom(ws, file)) {
    const t = readIn(ws, join(d, 'Cargo.lock'), 4_000_000);
    if (!t) continue;
    for (const m of t.matchAll(/\[\[package\]\]\s*\r?\nname\s*=\s*"([^"]+)"\s*\r?\nversion\s*=\s*"([^"]+)"/g)) if (m[1]!.replace(/-/g, '_') === crate) return `${m[1]} ${m[2]} (Cargo.lock)`;
    return undefined;
  }
  return undefined;
}

// ------------------------------------------------------------------ the names she used

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The package names the written text uses: named imports used (or imported) there, `alias.member` and a call of a default import. */
export function usedNames(imp: LibImport, written: string): string[] {
  const out = new Set<string>();
  for (const n of imp.names) if (new RegExp(`(?<![\\w$.])${escapeRe(n.local)}(?![\\w$])`).test(written)) out.add(n.imported);
  if (imp.whole) {
    for (const m of written.matchAll(new RegExp(`(?<![\\w$.])${escapeRe(imp.whole)}\\.([A-Za-z_$][\\w$]*)`, 'g'))) out.add(m[1]!);
    if (imp.lang === 'js' && imp.isDefault && new RegExp(`(?<![\\w$.])${escapeRe(imp.whole)}\\s*\\(`).test(written)) out.add('default');
  }
  return [...out];
}

// ------------------------------------------------------------------ one turn

/** One package's facts for the block. */
export interface LibFacts {
  pkg: string;
  lang: LibLang;
  /** "zod 3.23.8 (package.json asks ^3.22.0)". */
  head: string;
  sigs: string[];
}

/**
 * One turn's library facts (created by runTurn when precise.checks.docsFirst is on): after each
 * successful write or edit of a source file, the facts not shown yet this turn, as one short block.
 */
export class DocsFirstTurn {
  readonly #ws: string;
  readonly #shown = new Set<string>();
  readonly #cache = new Map<string, unknown>();
  /** Blocks given this turn (tests and the run record). */
  blocks = 0;
  ms = 0;

  constructor(ws: string) {
    this.#ws = ws;
  }

  #memo<T>(key: string, f: () => T): T {
    if (!this.#cache.has(key)) this.#cache.set(key, f());
    return this.#cache.get(key) as T;
  }

  /** The block for a write_file / edit_file call that went through ('' when there is nothing new). */
  after(name: string, args: Record<string, unknown>, status: string): string {
    if (status !== 'ok' || (name !== 'write_file' && name !== 'edit_file')) return '';
    const t0 = performance.now();
    try {
      const writes: { path: string; text: string }[] = [];
      if (name === 'write_file') writes.push({ path: String(args.path ?? args.file ?? ''), text: typeof args.content === 'string' ? args.content : '' });
      else for (const e of editList(args)) writes.push({ path: e.path, text: e.new_string });
      const facts: LibFacts[] = [];
      const byFile = new Map<string, string>();
      for (const w of writes) if (w.path) byFile.set(w.path, `${byFile.get(w.path) ?? ''}\n${w.text}`);
      for (const [path, written] of byFile) facts.push(...this.#forFile(path, written));
      return facts.length ? renderBlock(facts) : '';
    } catch {
      return ''; // facts never break a write
    } finally {
      this.ms += performance.now() - t0;
    }
  }

  #forFile(path: string, written: string): LibFacts[] {
    const lang = libLangOf(path);
    if (!lang || !written.trim()) return [];
    let abs: string;
    try {
      abs = resolveInside(this.#ws, path);
    } catch {
      return [];
    }
    const text = readIn(this.#ws, abs) || written;
    const out = new Map<string, LibFacts>();
    for (const imp of importsIn(lang, text)) {
      const names = usedNames(imp, written).slice(0, 8);
      const importedHere = new RegExp(`['"]${escapeRe(imp.module)}['"]|import\\s+${escapeRe(imp.module)}\\b|from\\s+${escapeRe(imp.module)}\\s+import|use\\s+(?:::)?${escapeRe(imp.pkg)}\\b|extern\\s+crate\\s+${escapeRe(imp.pkg)}\\b`).test(written);
      if (!names.length && !importedHere) continue;
      const f = this.#facts(abs, imp, names);
      if (!f) continue;
      const prev = out.get(f.pkg);
      if (prev) prev.sigs.push(...f.sigs.filter((s) => !prev.sigs.includes(s)));
      else out.set(f.pkg, f);
    }
    return [...out.values()].filter((f) => f.head || f.sigs.length);
  }

  #facts(abs: string, imp: LibImport, names: string[]): LibFacts | undefined {
    const ws = this.#ws;
    const id = `${imp.lang}:${imp.pkg}`;
    const fresh = (n: string) => !this.#shown.has(`${id}#${imp.module}#${n}`);
    const headNew = !this.#shown.has(id);
    const todo = names.filter(fresh);
    if (!headNew && !todo.length) return undefined;
    let head = '';
    const sigs: string[] = [];
    if (imp.lang === 'js') {
      const p = this.#memo(`npm:${dirname(abs)}:${imp.pkg}`, () => findNpm(ws, abs, imp.pkg));
      if (!p) return undefined;
      const asks = [p.declared ? `package.json asks ${p.declared}` : '', !p.version && p.locked ? `lockfile has ${p.locked}` : ''].filter(Boolean).join(', ');
      head = p.version ? `${imp.pkg} ${p.version} installed${asks ? ` (${asks})` : ''}${p.typesVersion ? `, types from @types ${p.typesVersion}` : ''}` : `${imp.pkg}: not installed${asks ? ` (${asks})` : ''}`;
      const entry = p.version ? this.#memo(`npm-entry:${p.dir}:${imp.module}`, () => npmEntry(ws, p, imp.pkg, imp.module)) : undefined;
      if (entry) for (const n of todo) for (const s of searchTs(ws, entry.file, n, entry.dts)) sigs.push(n === 'default' ? `default export: ${s}` : s);
      if (entry && !entry.dts && sigs.length) head += ' (no type files: read from its JavaScript)';
    } else if (imp.lang === 'py') {
      if (this.#memo(`pylocal:${dirname(abs)}:${imp.pkg}`, () => localPy(ws, abs, imp.pkg))) return undefined;
      const p = this.#memo(`py:${dirname(abs)}:${imp.pkg}`, () => findPy(ws, abs, imp.pkg));
      if (!p) return undefined;
      const name = p.dist ?? imp.pkg;
      head = p.version ? `${name} ${p.version} ${p.site ? 'installed' : `in ${(p as PyPkg & { lock?: string }).lock ?? 'the lockfile'}`}${p.declared ? ` (${p.declared})` : ''}` : p.site ? `${name} installed (no version found)${p.declared ? ` (${p.declared})` : ''}` : `${name}: ${p.declared ?? 'asked for'}; no installed copy inside the project`;
      if (p.site) for (const n of todo) sigs.push(...searchPy(ws, p.site, imp.module, n));
    } else if (imp.lang === 'go') {
      head = this.#memo(`go:${imp.pkg}`, () => goVersion(ws, abs, imp.pkg)) ?? '';
    } else {
      head = this.#memo(`rs:${imp.pkg}`, () => rustVersion(ws, abs, imp.pkg)) ?? '';
    }
    if (!head) return undefined;
    // The version line was given earlier this turn: the name alone heads the new signatures.
    if (!headNew) head = imp.pkg;
    for (const n of todo) this.#shown.add(`${id}#${imp.module}#${n}`);
    this.#shown.add(id);
    const uniq = [...new Set(sigs)].slice(0, DOCS_FIRST.sigsPerPkg);
    if (!headNew && !uniq.length) return undefined;
    return { pkg: imp.pkg, lang: imp.lang, head, sigs: uniq };
  }
}

/** The block added to the write's result: short, capped, plain. */
export function renderBlock(facts: LibFacts[]): string {
  const lines = ['[Library facts, read from this project (installed versions and real signatures; trust these over memory):'];
  let size = lines[0]!.length;
  for (const f of facts.slice(0, DOCS_FIRST.pkgsPerBlock)) {
    const part = [`- ${f.head}`, ...f.sigs.map((s) => `    ${s}`)];
    for (const l of part) {
      if (size + l.length + 2 > DOCS_FIRST.maxChars) {
        lines.push('  …');
        return `${lines.join('\n')}]`;
      }
      lines.push(l);
      size += l.length + 1;
    }
  }
  return `${lines.join('\n')}]`;
}

/** For tests and the cost note: a relative path in the workspace. */
export const relIn = (ws: string, abs: string): string => relative(ws, abs).split(sep).join('/');

/**
 * Start-up (src/main.ts): a first start writes precise.checks.docsFirst on. An existing install gets
 * nothing written (missing reads as off), so its settings file stays byte for byte. True when written.
 */
export function migrateDocsFirst(settings: { get(): unknown; update(patch: never): unknown }, existingInstall: boolean): boolean {
  const cur = (settings.get() as { precise?: { checks?: Record<string, unknown> } }).precise;
  if (existingInstall || cur?.checks?.docsFirst !== undefined) return false;
  settings.update({ precise: { ...(cur ?? {}), checks: { ...(cur?.checks ?? {}), docsFirst: true } } } as never);
  return true;
}
