// T212 group A item C3 (owner, 2026-12-04): "Repo map and code search: a symbol index for each project
// (tree-sitter), so she can answer 'where is X used' and 'what breaks if I change Y' across big repos."
// Built on the Phase 50 code map (src/codemap: the symbol index, the word index and the import graph)
// and the language servers (src/lsp.ts). For one name:
// - where it is defined and every place that uses it: the language server's references when one runs
//   for that file, else the code map's uses, checked by tree-sitter when it is on the server
//   (src/codemap/tree-sitter.ts) so a word in a comment or a string is not counted;
// - what breaks if it changes: the files that use it, the files that import those (one step further,
//   "may break"), and the tests among them (the ones to run after the change), with a plain risk.
import type { AppContext } from '../chat.ts';
import type { CodeMapStore, SymbolRow } from '../codemap/store.ts';
import { treeSitterTags } from '../codemap/tree-sitter.ts';
import { DevError } from './store.ts';

export type ImpactEngine = 'lsp' | 'tree-sitter' | 'code map';
export interface ImpactUse {
  path: string;
  line: number;
  text: string;
}
export interface Impact {
  symbol: string;
  engine: ImpactEngine;
  defs: { path: string; line: number; kind: string; exported: boolean }[];
  uses: ImpactUse[];
  /** How many uses in all (uses holds the first ones). */
  total: number;
  /** Files that use it directly. */
  files: string[];
  /** Files that import a direct one (one step further): they may break too. */
  indirect: string[];
  /** Test files among them, or importing them: run these after the change. */
  tests: string[];
  risk: 'none' | 'low' | 'medium' | 'high';
  why: string;
  /** The map was still being built (results may be incomplete). */
  partial: boolean;
}

const TEST = /(\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[\w-]+\.py$|_test\.(py|go)$|(^|\/)(tests?|__tests__|spec)\/|Tests?\.cs$)/i;
const NAME = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;

/** Tests: a stand-in for the language server's references (undefined: no server). */
export const impactDeps: { lspTimeoutMs: number } = { lspTimeoutMs: 8000 };

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  let t: NodeJS.Timeout | undefined;
  const r = await Promise.race([p.catch(() => undefined), new Promise<undefined>((done) => (t = setTimeout(() => done(undefined), ms)))]);
  if (t) clearTimeout(t);
  return r;
}

/** The impact of changing one name, in the workspace folder `dir`. */
export async function impactOf(app: Pick<AppContext, 'codemap' | 'lsp'>, dir: string, symbolRaw: string, o: { file?: string; limit?: number } = {}): Promise<Impact> {
  const symbol = String(symbolRaw ?? '').trim().replace(/\(\)$/, '').slice(0, 120);
  const name = symbol.split(/[.:#]+/).pop() ?? '';
  if (!NAME.test(name)) throw new DevError('Give a function, class, method or variable name, e.g. addToCart or Cart.total.');
  if (!app.codemap) throw new DevError('The code map is not available here.', 409);
  const r = await app.codemap.until(dir, 8000);
  const store: CodeMapStore = r.store;
  const limit = Math.max(5, Math.min(200, o.limit ?? 60));
  const found = store.refs(name, 2000);
  const parent = symbol.includes('.') ? symbol.split('.').slice(-2, -1)[0] : '';
  let defs: SymbolRow[] = found.defs.filter((d) => (!o.file || d.path === o.file) && (!parent || !d.parent || d.parent === parent));
  if (!defs.length) defs = found.defs;
  let uses: ImpactUse[] = found.uses;
  let engine: ImpactEngine = 'code map';

  // A language server's references are the most exact, when one runs for the defining file.
  const d0 = defs[0];
  if (app.lsp && d0) {
    const text = store.lines(d0.path, d0.line, d0.line)[0] ?? '';
    const col = text.indexOf(name);
    if (col >= 0) {
      const locs = await withTimeout(app.lsp.references(dir, d0.path, d0.line, col + 1), impactDeps.lspTimeoutMs);
      if (locs?.length) {
        const defAt = new Set(defs.map((d) => `${d.path}:${d.line}`));
        uses = locs.filter((l) => !l.path.startsWith('(') && !defAt.has(`${l.path}:${l.line}`)).map((l) => ({ path: l.path, line: l.line, text: (store.lines(l.path, l.line, l.line)[0] ?? '').trim().slice(0, 140) }));
        engine = 'lsp';
      }
    }
  }
  // tree-sitter (when it is here): only lines where a parse finds the name count; it can also find a definition the map missed.
  if (engine === 'code map') {
    const files = [...new Set([...uses.map((u) => u.path), ...defs.map((d) => d.path)])];
    const tags = await treeSitterTags(dir, files);
    if (tags) {
      const at = new Set<string>();
      const tsDefs: { path: string; line: number; kind: string }[] = [];
      for (const [f, list] of tags) {
        for (const tg of list.filter((x) => x.name === name)) {
          at.add(`${f}:${tg.line}`);
          if (tg.def) tsDefs.push({ path: f, line: tg.line, kind: tg.kind });
        }
      }
      uses = uses.filter((u) => at.has(`${u.path}:${u.line}`) && !tsDefs.some((d) => d.path === u.path && d.line === u.line));
      if (!defs.length && tsDefs.length) defs = tsDefs.map((d): SymbolRow => ({ path: d.path, line: d.line, end: d.line, kind: d.kind || 'function', name, signature: '', exported: false, parent: null }));
      engine = 'tree-sitter';
    }
  }

  const direct = [...new Set(uses.map((u) => u.path))].sort();
  const defFiles = new Set(defs.map((d) => d.path));
  // Files that import a defining file and name it, even where the word search missed them.
  for (const f of defFiles) {
    for (const by of store.deps(f).importedBy) {
      if (!direct.includes(by.path) && (!by.names || new RegExp(`(^|[^\\w$])${name.replace(/\$/g, '\\$')}([^\\w$]|$)`).test(by.names) || /\*/.test(by.names))) direct.push(by.path);
    }
  }
  const directSet = new Set([...direct, ...defFiles]);
  const indirect = new Set<string>();
  for (const f of direct) for (const by of store.deps(f).importedBy) if (!directSet.has(by.path)) indirect.add(by.path);
  const tests = new Set<string>([...directSet, ...indirect].filter((f) => TEST.test(f)));
  for (const f of [...directSet]) for (const by of store.deps(f).importedBy) if (TEST.test(by.path)) tests.add(by.path);

  const exported = defs.some((d) => d.exported);
  const n = direct.filter((f) => !defFiles.has(f)).length;
  const risk: Impact['risk'] = !defs.length && !uses.length ? 'none' : n === 0 && indirect.size === 0 ? 'low' : n <= 3 && indirect.size <= 5 ? 'medium' : 'high';
  const why = !defs.length && !uses.length
    ? `No "${name}" found in this workspace.`
    : `${uses.length} use${uses.length === 1 ? '' : 's'} in ${direct.length} file${direct.length === 1 ? '' : 's'}${indirect.size ? `, ${indirect.size} more file${indirect.size === 1 ? '' : 's'} import those` : ''}${exported ? '; it is exported, so code outside may use it too' : ''}${tests.size ? `; ${tests.size} test file${tests.size === 1 ? '' : 's'} cover${tests.size === 1 ? 's' : ''} it` : '; no test covers it'}.`;
  return {
    symbol,
    engine,
    defs: defs.slice(0, 20).map((d) => ({ path: d.path, line: d.line, kind: d.kind, exported: d.exported })),
    uses: uses.slice(0, limit),
    total: uses.length,
    files: direct.slice(0, 200),
    indirect: [...indirect].sort().slice(0, 200),
    tests: [...tests].sort().slice(0, 100),
    risk,
    why,
    partial: !r.done,
  };
}

/** Her words for it (the code_impact tool). */
export function impactText(x: Impact): string {
  const lines = [`${x.symbol}: ${x.why} Risk of a change: ${x.risk}. (Found with ${x.engine}.)${x.partial ? ' The code map is still being built, so this may be incomplete.' : ''}`];
  if (x.defs.length) lines.push('Defined:', ...x.defs.map((d) => `  ${d.path}:${d.line} (${d.kind}${d.exported ? ', exported' : ''})`));
  if (x.uses.length) lines.push(`Used (${x.total}):`, ...x.uses.slice(0, 30).map((u) => `  ${u.path}:${u.line}  ${u.text}`));
  if (x.indirect.length) lines.push(`May break too (import a file that uses it): ${x.indirect.slice(0, 20).join(', ')}${x.indirect.length > 20 ? ', …' : ''}`);
  if (x.tests.length) lines.push(`Tests to run after the change: ${x.tests.slice(0, 20).join(', ')}`);
  return lines.join('\n');
}
