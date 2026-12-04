// T212 B (C14): API docs from the code, in the style of the project's stack (TypeDoc for TypeScript and
// JavaScript, rustdoc for Rust, DocFX for .NET, pydoc for Python): every exported function, class,
// interface, type and constant with its signature and its doc comment, read straight from the source
// files (no tool to install, no model call). Kept with the project (platform config 'apidocs') and
// shown on its Build tab; Write to docs/API.md puts them in the repository when the owner wants that.
//
// Kept fresh after each merge: once made, the docs, the guided tour and its architecture diagram
// (src/platform/import.ts makeTour) are made again when the project's main branch moves (a merge or a
// commit landing on it), looked at on the reminder tick at most every 15 minutes. The owner can turn
// that off per project.
import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AppContext } from '../chat.ts';
import type { Project } from '../planner.ts';
import { projectGit } from '../shipping/common.ts';
import { clip } from '../tools/types.ts';
import { getConfig, needWorkspace, PlatformError, platformProject, setConfig, workspaceOf } from './common.ts';
import { makeTour, type Tour } from './import.ts';
import { stackOfDir } from './stack.ts';

export type DocStyle = 'typedoc' | 'rustdoc' | 'docfx' | 'pydoc';
export type ApiKind = 'function' | 'class' | 'interface' | 'type' | 'const' | 'struct' | 'enum' | 'trait' | 'method' | 'record';
export interface ApiItem { kind: ApiKind; name: string; signature: string; doc: string; line: number }
export interface ApiModule { file: string; style: DocStyle; items: ApiItem[] }
export interface ApiDocs { styles: DocStyle[]; at: string; head: string | null; modules: ApiModule[]; count: number; files: number }
export interface DocsAuto { on: boolean; head: string | null; refreshedAt: string | null; lastLook: string | null }

const MAX_FILES = 400;
const MAX_BYTES = 300_000;
const SKIP_DIR = /^(node_modules|\.git|dist|build|out|target|bin|obj|vendor|\.venv|venv|coverage|__pycache__|test|tests|__tests__|spec|e2e|examples?)$/i;
const STYLE_OF: [RegExp, DocStyle][] = [[/\.(m?ts|tsx|m?js|jsx)$/i, 'typedoc'], [/\.rs$/i, 'rustdoc'], [/\.cs$/i, 'docfx'], [/\.py$/i, 'pydoc']];
export const STYLE_WORDS: Record<DocStyle, string> = { typedoc: 'TypeDoc style', rustdoc: 'rustdoc style', docfx: 'DocFX style', pydoc: 'pydoc style' };

const one = (s: string): string => clip(s.replace(/\s+/g, ' ').trim(), 220);
/** A constant's line without its value (a value can be a key or a password: never copied into the docs). Functions keep their parameters. */
const noValue = (l: string): string => (/=\s*(?:async\s*)?(?:\(|function\b|<|[A-Za-z_$][\w$]*\s*=>)/.test(l) ? l : l.replace(/\s*=(?!=|>).*$/, ''));

function jsDoc(lines: string[], i: number): string {
  let j = i - 1;
  while (j >= 0 && /^\s*(@\w+|\/\/)/.test(lines[j]) && !/\*\//.test(lines[j])) j--;
  if (j < 0 || !/\*\/\s*$/.test(lines[j])) return '';
  const end = j;
  while (j >= 0 && !/\/\*\*/.test(lines[j])) j--;
  if (j < 0) return '';
  return clip(lines.slice(j, end + 1).join('\n').replace(/\/\*\*|\*\//g, '').split('\n').map((l) => l.replace(/^\s*\*\s?/, '')).filter((l) => !/^@/.test(l.trim())).join(' ').replace(/\s+/g, ' ').trim(), 600);
}

function slashDoc(lines: string[], i: number, mark: RegExp): string {
  const out: string[] = [];
  for (let j = i - 1; j >= 0; j--) {
    const l = lines[j].trim();
    if (/^#\[|^\[/.test(l)) continue; // attributes
    if (!mark.test(l)) break;
    out.unshift(l.replace(mark, '').trim());
  }
  return clip(out.join(' ').replace(/<\/?(summary|remarks|para|c|code)>/g, '').replace(/<(param|returns)[^>]*>.*?<\/\1>/g, '').replace(/<see cref="([^"]+)"\s*\/>/g, '$1').replace(/\s+/g, ' ').trim(), 600);
}

/** TypeScript and JavaScript: exported declarations with their JSDoc. */
export function extractTs(text: string): ApiItem[] {
  const lines = text.split(/\r?\n/);
  const out: ApiItem[] = [];
  lines.forEach((l, i) => {
    const m = /^export\s+(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(async\s+)?(function\*?|class|interface|type|const|let|enum)\s+([A-Za-z_$][\w$]*)/.exec(l);
    if (!m) return;
    const kind: ApiKind = m[2].startsWith('function') ? 'function' : m[2] === 'let' ? 'const' : (m[2] as ApiKind);
    out.push({ kind, name: m[3], signature: one((kind === 'const' ? noValue(l) : l).replace(/\s*\{\s*$/, '').replace(/\s*=>\s*\{?\s*$/, ' =>')), doc: jsDoc(lines, i), line: i + 1 });
  });
  return out;
}

/** Rust: pub items with their /// comments. */
export function extractRust(text: string): ApiItem[] {
  const lines = text.split(/\r?\n/);
  const out: ApiItem[] = [];
  lines.forEach((l, i) => {
    const m = /^\s*pub\s+(?:async\s+)?(?:unsafe\s+)?(fn|struct|enum|trait|type|const)\s+([A-Za-z_]\w*)/.exec(l);
    if (!m) return;
    const kind: ApiKind = m[1] === 'fn' ? 'function' : (m[1] as ApiKind);
    out.push({ kind, name: m[2], signature: one((kind === 'const' ? noValue(l) : l).replace(/\s*\{\s*$/, '').replace(/;\s*$/, '')), doc: slashDoc(lines, i, /^\/\/\/\s?/), line: i + 1 });
  });
  return out;
}

/** C#: public types and members with their /// XML comments (the summary). */
export function extractCSharp(text: string): ApiItem[] {
  const lines = text.split(/\r?\n/);
  const out: ApiItem[] = [];
  lines.forEach((l, i) => {
    const t = /^\s*public\s+(?:(?:static|sealed|abstract|partial|readonly|async|virtual|override|unsafe)\s+)*(class|interface|struct|enum|record)\s+([A-Za-z_]\w*)/.exec(l);
    const m = t ? null : /^\s*public\s+(?:(?:static|async|virtual|override|abstract|sealed|new|unsafe)\s+)*[\w<>[\],.? ]+?\s+([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\(/.exec(l);
    if (!t && !m) return;
    out.push({ kind: t ? (t[1] as ApiKind) : 'method', name: t ? t[2] : m![1], signature: one(l.replace(/\s*\{\s*$/, '').replace(/\s*=>.*$/, '')), doc: slashDoc(lines, i, /^\/\/\/\s?/), line: i + 1 });
  });
  return out;
}

/** Python: public top-level functions and classes (and class methods) with their docstrings. */
export function extractPython(text: string): ApiItem[] {
  const lines = text.split(/\r?\n/);
  const out: ApiItem[] = [];
  let inClass = '';
  lines.forEach((l, i) => {
    if (/^\S/.test(l)) inClass = '';
    const m = /^(\s{0,4})(?:async\s+)?(def|class)\s+([A-Za-z]\w*)/.exec(l);
    if (!m || (m[1].length && !inClass)) return;
    if (m[2] === 'class' && !m[1].length) inClass = m[3];
    let doc = '';
    const next = lines.slice(i + 1, i + 12).join('\n');
    const d = /^\s*(?:"""|''')([\s\S]*?)(?:"""|''')/.exec(next);
    if (d && lines[i + 1] !== undefined && /^\s*(?:"""|''')/.test(lines[i + 1])) doc = clip(d[1].replace(/\s+/g, ' ').trim(), 600);
    out.push({ kind: m[2] === 'class' ? 'class' : m[1].length ? 'method' : 'function', name: m[1].length ? `${inClass}.${m[3]}` : m[3], signature: one(l.replace(/:\s*$/, '')), doc, line: i + 1 });
  });
  return out;
}

const EXTRACT: Record<DocStyle, (t: string) => ApiItem[]> = { typedoc: extractTs, rustdoc: extractRust, docfx: extractCSharp, pydoc: extractPython };

/** The source files to read (no tests, builds or dependencies), up to MAX_FILES. */
function sources(dir: string): { rel: string; style: DocStyle }[] {
  const out: { rel: string; style: DocStyle }[] = [];
  const walk = (rel: string, depth: number) => {
    if (out.length >= MAX_FILES || depth > 8) return;
    let names: string[] = [];
    try {
      names = readdirSync(join(dir, rel)).sort();
    } catch {
      return;
    }
    for (const n of names) {
      if (n.startsWith('.')) continue;
      const p = rel ? `${rel}/${n}` : n;
      let isDir = false;
      try {
        isDir = statSync(join(dir, p)).isDirectory();
      } catch {
        continue;
      }
      if (isDir) {
        if (!SKIP_DIR.test(n)) walk(p, depth + 1);
        continue;
      }
      if (/\.(test|spec|d)\.[mc]?[jt]sx?$|\.min\.js$|_test\.py$|^test_.*\.py$|Tests?\.cs$/i.test(n)) continue;
      const style = STYLE_OF.find(([re]) => re.test(n))?.[1];
      if (style) out.push({ rel: p, style });
      if (out.length >= MAX_FILES) return;
    }
  };
  walk('', 0);
  return out;
}

/** The API docs of a project folder. */
export function apiDocsFor(dir: string, now: Date, head: string | null = null): ApiDocs {
  const modules: ApiModule[] = [];
  const files = sources(dir);
  for (const f of files) {
    let text = '';
    try {
      if (statSync(join(dir, f.rel)).size > MAX_BYTES) continue;
      text = readFileSync(join(dir, f.rel), 'utf8');
    } catch {
      continue;
    }
    const items = EXTRACT[f.style](text);
    if (items.length) modules.push({ file: f.rel, style: f.style, items });
  }
  const styles = [...new Set(modules.map((m) => m.style))];
  return { styles, at: now.toISOString(), head, modules, count: modules.reduce((n, m) => n + m.items.length, 0), files: files.length };
}

const KIND_HEAD: Record<ApiKind, string> = { function: 'Functions', class: 'Classes', interface: 'Interfaces', type: 'Type aliases', const: 'Variables', struct: 'Structs', enum: 'Enumerations', trait: 'Traits', method: 'Methods', record: 'Records' };

/** The docs as one Markdown page (sections per file, then per kind, as TypeDoc, rustdoc or DocFX lay them out). */
export function apiMarkdown(d: ApiDocs, name: string): string {
  const out = [`# ${name}: API`, '', `Made from the code on ${d.at.slice(0, 10)} (${d.styles.map((s) => STYLE_WORDS[s]).join(', ') || 'no exported code found'}). ${d.count} item${d.count === 1 ? '' : 's'} in ${d.modules.length} file${d.modules.length === 1 ? '' : 's'}.`, ''];
  for (const m of d.modules) {
    out.push(`## ${m.file}`, '');
    const kinds = [...new Set(m.items.map((i) => i.kind))];
    for (const k of kinds) {
      out.push(`### ${KIND_HEAD[k]}`, '');
      for (const it of m.items.filter((i) => i.kind === k)) {
        out.push(`#### ${it.name}`, '', '```', it.signature, '```', '');
        if (it.doc) out.push(it.doc, '');
        out.push(`Defined in ${m.file}:${it.line}.`, '');
      }
    }
  }
  return out.join('\n');
}

/** The main branch's commit (what "after each merge" compares). */
export async function mainHead(app: AppContext, dir: string): Promise<string | null> {
  const ref = (await projectGit(app, dir, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).catch(() => ({ code: 1, out: '' }))).out.trim().split(/\r?\n/).pop()?.replace(/^origin\//, '');
  for (const b of [ref, 'main', 'master'].filter(Boolean) as string[]) {
    const r = await projectGit(app, dir, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`]).catch(() => ({ code: 1, out: '' }));
    const sha = r.out.trim().split(/\r?\n/).pop() ?? '';
    if (r.code === 0 && /^[0-9a-f]{40,64}$/.test(sha)) return sha;
  }
  return null;
}

export const docsAuto = (app: AppContext, projectId: number): DocsAuto => ({ on: false, head: null, refreshedAt: null, lastLook: null, ...(getConfig<DocsAuto>(app, projectId, 'docsAuto') ?? {}) });

/** Makes the API docs, the tour and its diagram fresh now. The first time also turns "after each merge" on. */
export async function refreshDocs(app: AppContext, p: Project, o: { auto?: boolean } = {}): Promise<{ docs: ApiDocs; tour: Tour }> {
  const dir = needWorkspace(app, p);
  const head = await mainHead(app, dir);
  const docs = apiDocsFor(dir, app.now(), head);
  const old = getConfig<Tour>(app, p.id, 'tour');
  const tour = makeTour(app, dir, { name: p.name, source: old?.source ?? (p.workspace ?? p.name), mode: old?.mode ?? 'copy' });
  setConfig(app, p.id, 'apidocs', docs);
  setConfig(app, p.id, 'tour', tour);
  const auto = docsAuto(app, p.id);
  const first = !getConfig<DocsAuto>(app, p.id, 'docsAuto');
  setConfig(app, p.id, 'docsAuto', { ...auto, on: first ? true : auto.on, head, refreshedAt: app.now().toISOString(), ...(o.auto ? { lastLook: app.now().toISOString() } : {}) });
  return { docs, tour };
}

export function setDocsAuto(app: AppContext, projectId: number, on: boolean): DocsAuto {
  platformProject(app, projectId);
  const next = { ...docsAuto(app, projectId), on };
  setConfig(app, projectId, 'docsAuto', next);
  return next;
}

export function docsView(app: AppContext, projectId: number) {
  const p = platformProject(app, projectId);
  const docs = getConfig<ApiDocs>(app, p.id, 'apidocs') ?? null;
  return { docs, auto: docsAuto(app, p.id), tour: getConfig<Tour>(app, p.id, 'tour') ?? null, hasCode: Boolean(p.workspace && workspaceOf(app, p)) };
}

/** Write to docs/API.md in the project (the owner's button: his own repository, no push). */
export function writeApiMarkdown(app: AppContext, projectId: number): string {
  const p = platformProject(app, projectId);
  const dir = needWorkspace(app, p);
  const docs = getConfig<ApiDocs>(app, p.id, 'apidocs');
  if (!docs) throw new PlatformError('Make the API docs first.', 409);
  const file = join(dir, 'docs', 'API.md');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, apiMarkdown(docs, p.name));
  return 'docs/API.md';
}

export const DOCS_EVERY_MS = 15 * 60_000;
const lastRound = new WeakMap<object, number>();

/** The reminder tick's part: projects whose docs keep fresh, made again when their main branch moved. */
export async function docsTick(app: AppContext, now: Date): Promise<string[]> {
  if (app.member || app.demo || !app.planner) return [];
  const last = lastRound.get(app.store) ?? 0;
  if (now.getTime() - last < DOCS_EVERY_MS && now.getTime() >= last) return [];
  lastRound.set(app.store, now.getTime());
  const done: string[] = [];
  for (const p of app.planner.projects().filter((x) => !x.builtin && x.workspace)) {
    const auto = getConfig<DocsAuto>(app, p.id, 'docsAuto');
    if (!auto?.on) continue;
    const dir = workspaceOf(app, p);
    if (!dir) continue;
    const head = await mainHead(app, dir);
    if (!head || head === auto.head) {
      setConfig(app, p.id, 'docsAuto', { ...auto, lastLook: now.toISOString() });
      continue;
    }
    try {
      await refreshDocs(app, p, { auto: true });
      done.push(p.name);
    } catch (err) {
      console.warn(`project docs ${p.name}: ${(err as Error).message}`);
    }
  }
  return done;
}

/** Tests: forget the last round's time. */
export function resetDocsTick(app: AppContext): void {
  lastRound.delete(app.store);
}

/** Plain lines for her tool. */
export function docsText(d: ApiDocs, name: string, auto: DocsAuto): string {
  const top = d.modules.slice(0, 8).map((m) => `- ${m.file}: ${m.items.slice(0, 6).map((i) => i.name).join(', ')}${m.items.length > 6 ? ` and ${m.items.length - 6} more` : ''}`);
  return [`API docs of ${name} (${d.styles.map((s) => STYLE_WORDS[s]).join(', ') || 'no exported code found'}): ${d.count} items in ${d.modules.length} files, made ${d.at.slice(0, 16).replace('T', ' ')}.`, ...top, auto.on ? 'They, the tour and the diagram are made again after each merge to the main branch.' : 'Keeping them fresh after each merge is off.'].join('\n');
}
