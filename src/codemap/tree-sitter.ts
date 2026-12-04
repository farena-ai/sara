// T212 group A item C3: tree-sitter where it is available. When the `tree-sitter` command is on the
// server (with grammars set up for the project's languages), `tree-sitter tags <files>` gives every
// definition and reference by name and line, read from a real parse instead of the code map's own
// line-based extractor (src/codemap/extract.ts). The dev loop's "where is X used" and "what breaks if
// I change Y" (src/devloop/impact.ts) use it to keep only real uses (not a word in a comment or a
// string) and to find definitions the extractor does not know. Without the command, or when it
// fails or finds nothing, the code map's results stand as they are (the fallback).
import { execFile } from 'node:child_process';
import { findOnPath } from '../lsp.ts';

export interface TsTag {
  name: string;
  /** function, method, class, call… as tree-sitter names it. */
  kind: string;
  def: boolean;
  /** 1-based. */
  line: number;
}

/** Tests: a stand-in for the command (its output for these files). */
export const treeSitterDeps: { bin?: () => string | undefined; run?: (bin: string, cwd: string, files: string[]) => Promise<string> } = {};

export function treeSitterBin(): string | undefined {
  return treeSitterDeps.bin ? treeSitterDeps.bin() : findOnPath('tree-sitter');
}

/**
 * Reads `tree-sitter tags` output: a file path on its own line, then one indented line per tag with
 * the name first, the kind, "def" or "ref" and the position "(row, column)" (0-based).
 */
export function parseTags(out: string): Map<string, TsTag[]> {
  const m = new Map<string, TsTag[]>();
  let file = '';
  for (const raw of out.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    if (!/^\s/.test(raw)) {
      file = raw.trim().replace(/\\/g, '/');
      if (!m.has(file)) m.set(file, []);
      continue;
    }
    if (!file) continue;
    const line = raw.trim();
    const name = /^(\S+)/.exec(line)?.[1];
    const pos = /\((\d+),\s*(\d+)\)/.exec(line);
    if (!name || !pos) continue;
    const def = /(^|[\s|])def(inition)?([\s|]|$)/.test(line);
    const kind = /\|\s*([\w.-]+)/.exec(line)?.[1] ?? /^\S+\s+([\w.-]+)/.exec(line)?.[1] ?? '';
    m.get(file)!.push({ name, kind, def, line: Number(pos[1]) + 1 });
  }
  return m;
}

const run = (bin: string, cwd: string, files: string[]): Promise<string> =>
  treeSitterDeps.run
    ? treeSitterDeps.run(bin, cwd, files)
    : new Promise((done) => {
        execFile(bin, ['tags', ...files], { cwd, timeout: 20_000, maxBuffer: 8_000_000, windowsHide: true }, (_err, stdout) => done(String(stdout ?? '')));
      });

/** Tags of some workspace files (paths relative to `dir`); undefined when tree-sitter isn't there or found nothing. */
export async function treeSitterTags(dir: string, files: string[]): Promise<Map<string, TsTag[]> | undefined> {
  const bin = treeSitterBin();
  if (!bin || !files.length) return undefined;
  const all = new Map<string, TsTag[]>();
  const list = [...new Set(files)].slice(0, 120);
  for (let i = 0; i < list.length; i += 20) {
    let out = '';
    try {
      out = await run(bin, dir, list.slice(i, i + 20));
    } catch {
      out = '';
    }
    for (const [f, tags] of parseTags(out)) {
      const key = list.find((x) => f === x || f.endsWith(`/${x}`)) ?? f;
      all.set(key, [...(all.get(key) ?? []), ...tags]);
    }
  }
  return [...all.values()].some((t) => t.length) ? all : undefined;
}
