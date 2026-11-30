// G8 (docs/ROADMAP_AFTER_3.42.md): Jupyter notebooks. read_file shows an .ipynb as numbered cells
// with their outputs as text (pictures in outputs go to the model like any other picture, G1);
// notebook_edit replaces, inserts or deletes one cell and writes valid nbformat 4 back in the
// file's own indentation; run_notebook runs it with Jupyter (only when `jupyter` is on PATH) through
// the same command approval as shell.
import { randomBytes } from 'node:crypto';
import { statSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from './workspace-fs.ts';
import { delimiter, dirname, join, relative } from 'node:path';
import { assertFresh, noteSeen } from './edit-guard.ts';
import { runCommand } from './sandbox.ts';
import { clip, num, str, ToolError, type Tool } from './types.ts';
import { assertWritable, displayPath, resolveInside } from './workspace.ts';

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });

type Source = string | string[];
export interface NbCell {
  cell_type: 'code' | 'markdown' | 'raw' | string;
  source: Source;
  metadata?: Record<string, unknown>;
  outputs?: NbOutput[];
  execution_count?: number | null;
  id?: string;
  attachments?: unknown;
  [k: string]: unknown;
}
export interface NbOutput {
  output_type: 'stream' | 'execute_result' | 'display_data' | 'error' | string;
  name?: string;
  text?: Source;
  data?: Record<string, Source>;
  ename?: string;
  evalue?: string;
  traceback?: string[];
  execution_count?: number | null;
  [k: string]: unknown;
}
export interface Notebook {
  cells: NbCell[];
  metadata: Record<string, unknown>;
  nbformat: number;
  nbformat_minor: number;
  [k: string]: unknown;
}

/** A picture in a cell's outputs (base64, as the notebook keeps it). */
export interface NbPicture {
  cell: number;
  mime: string;
  data: string;
}

const joinSrc = (s: Source | undefined): string => (Array.isArray(s) ? s.join('') : typeof s === 'string' ? s : '');
/** nbformat keeps multi-line strings as a list of lines, each ending in "\n" but the last. */
export const toLines = (s: string): string[] => (s ? s.split(/(?<=\n)/) : []);
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;
const OUTPUT_CHARS = 4000;
const PICTURES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

/** The notebook in a file's text, or undefined when it isn't one (then it reads as plain JSON). */
export function parseNotebook(text: string): { nb: Notebook; indent: number } | undefined {
  let nb: unknown;
  try {
    nb = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return undefined;
  }
  const n = nb as Partial<Notebook> | null;
  if (!n || typeof n !== 'object' || !Array.isArray(n.cells) || typeof n.nbformat !== 'number') return undefined;
  if (!n.metadata || typeof n.metadata !== 'object') n.metadata = {};
  if (typeof n.nbformat_minor !== 'number') n.nbformat_minor = 0;
  const m = /^\{\r?\n( +|\t)"/.exec(text.replace(/^\uFEFF/, ''));
  return { nb: n as Notebook, indent: m ? (m[1] === '\t' ? 1 : m[1].length) : 1 };
}

/** The notebook as text she reads: numbered cells, their sources, then their outputs. */
export function renderNotebook(nb: Notebook, only?: number): { lines: string[]; pictures: NbPicture[] } {
  const lines: string[] = [];
  const pictures: NbPicture[] = [];
  nb.cells.forEach((c, i) => {
    const n = i + 1;
    if (only !== undefined && n !== only) return;
    const count = c.cell_type === 'code' ? ` [${c.execution_count ?? ' '}]` : '';
    lines.push(`--- cell ${n} · ${c.cell_type}${count} ---`);
    lines.push(...joinSrc(c.source).split('\n'));
    for (const o of c.outputs ?? []) {
      let body = '';
      if (o.output_type === 'stream') body = joinSrc(o.text);
      else if (o.output_type === 'error') body = [`${o.ename ?? 'Error'}: ${o.evalue ?? ''}`, ...(o.traceback ?? []).map((l) => l.replace(ANSI, ''))].join('\n');
      else if (o.data) {
        const pics = Object.keys(o.data).filter((k) => PICTURES.has(k));
        for (const p of pics) {
          pictures.push({ cell: n, mime: p, data: joinSrc(o.data[p]).replace(/\s+/g, '') });
          body += `[picture: ${p}]\n`;
        }
        if (o.data['text/plain'] !== undefined && !pics.length) body += joinSrc(o.data['text/plain']);
        else if (o.data['text/markdown'] !== undefined) body += joinSrc(o.data['text/markdown']);
        else if (o.data['text/html'] !== undefined && !pics.length) body += '[HTML output]';
      }
      if (!body.trim()) continue;
      lines.push(`--- output${o.output_type === 'error' ? ' (error)' : o.name === 'stderr' ? ' (stderr)' : ''} ---`);
      lines.push(...clip(body.replace(ANSI, '').trimEnd(), OUTPUT_CHARS).split('\n'));
    }
  });
  return { lines, pictures };
}

/** What kind of notebook it is, for read_file's first line. */
export function notebookHeader(name: string, nb: Notebook): string {
  const ks = (nb.metadata.kernelspec ?? {}) as { display_name?: string; name?: string };
  const lang = ((nb.metadata.language_info ?? {}) as { name?: string }).name;
  const kernel = ks.display_name || ks.name || lang;
  return `${name}: Jupyter notebook, ${nb.cells.length} cell${nb.cells.length === 1 ? '' : 's'}${kernel ? `, ${kernel}` : ''} (nbformat ${nb.nbformat}.${nb.nbformat_minor}). Change cells with notebook_edit (edit_file can't match the cells as shown here).`;
}

/** A new, empty nbformat 4.5 notebook (Python). */
export function emptyNotebook(): Notebook {
  return { cells: [], metadata: { kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' }, language_info: { name: 'python' } }, nbformat: 4, nbformat_minor: 5 };
}

function newCell(type: string, source: string, withId: boolean): NbCell {
  // Keys in nbformat's own (sorted) order.
  const cell: NbCell = type === 'code'
    ? { cell_type: 'code', execution_count: null, ...(withId ? { id: randomBytes(4).toString('hex') } : {}), metadata: {}, outputs: [], source: toLines(source) }
    : { cell_type: type, ...(withId ? { id: randomBytes(4).toString('hex') } : {}), metadata: {}, source: toLines(source) };
  return cell;
}

export type EditAction = 'replace' | 'insert' | 'delete';

/** Changes one cell (1-based). Returns what happened, in words. */
export function editNotebook(nb: Notebook, action: EditAction, cell: number, source: string, cellType?: string): string {
  const n = nb.cells.length;
  const withId = nb.nbformat > 4 || (nb.nbformat === 4 && nb.nbformat_minor >= 5) || nb.cells.some((c) => typeof c.id === 'string');
  if (cellType !== undefined && !['code', 'markdown', 'raw'].includes(cellType)) throw new ToolError('cell_type is "code", "markdown" or "raw".');
  if (action === 'insert') {
    if (cell < 1 || cell > n + 1) throw new ToolError(`Insert at a cell number from 1 to ${n + 1} (the notebook has ${n} cells; ${n + 1} adds one at the end).`);
    nb.cells.splice(cell - 1, 0, newCell(cellType ?? 'code', source, withId));
    return `Inserted a ${cellType ?? 'code'} cell as cell ${cell}`;
  }
  if (cell < 1 || cell > n) throw new ToolError(n ? `There is no cell ${cell}: the notebook has cells 1 to ${n}.` : 'The notebook has no cells yet: insert one at cell 1.');
  if (action === 'delete') {
    const [gone] = nb.cells.splice(cell - 1, 1);
    return `Deleted cell ${cell} (${gone.cell_type})`;
  }
  const old = nb.cells[cell - 1];
  const type = cellType ?? old.cell_type;
  if (type !== old.cell_type) {
    const fresh = newCell(type, source, false);
    if (typeof old.id === 'string') fresh.id = old.id;
    if (old.metadata) fresh.metadata = old.metadata;
    nb.cells[cell - 1] = fresh;
    return `Replaced cell ${cell} (now ${type})`;
  }
  old.source = toLines(source);
  if (type === 'code' && (old.outputs?.length || old.execution_count !== null)) {
    old.outputs = [];
    old.execution_count = null;
    return `Replaced cell ${cell} (code); its old outputs were cleared`;
  }
  return `Replaced cell ${cell} (${type})`;
}

/** The text written back: nbformat's own layout (the file's indentation, a newline at the end). */
export function serializeNotebook(nb: Notebook, indent = 1): string {
  return `${JSON.stringify(nb, null, indent)}\n`;
}

export const notebookEditTool: Tool = {
  defaultPermission: 'auto',
  changes: true,
  spec: {
    name: 'notebook_edit',
    description:
      'Change one cell of a Jupyter notebook (.ipynb) in the workspace: replace its source, insert a new cell before cell N (N = cell count + 1 adds one at the end; a missing notebook is created), or delete it. Cells are numbered from 1 as read_file shows them. Replacing a code cell clears its old outputs.',
    parameters: obj(
      {
        path: { type: 'string' },
        cell: { type: 'integer', description: 'Cell number (1-based)' },
        action: { type: 'string', enum: ['replace', 'insert', 'delete'], description: 'Default "replace"' },
        source: { type: 'string', description: 'The cell\u2019s new source (replace, insert)' },
        cell_type: { type: 'string', enum: ['code', 'markdown', 'raw'], description: 'For insert (default code), or to change a cell\u2019s type' },
      },
      ['path', 'cell'],
    ),
  },
  summarize: (a) => `${String(a.action ?? 'replace')} cell ${String(a.cell)} in ${String(a.path)}`,
  async run(args, ctx) {
    const file = resolveInside(ctx.workspaceDir, str(args, 'path'));
    assertWritable(ctx.workspaceDir, file);
    const shown = displayPath(ctx.workspaceDir, file);
    if (!/\.ipynb$/i.test(file)) throw new ToolError('notebook_edit is for .ipynb notebooks; use edit_file for other files.');
    const action = (str(args, 'action', false) || 'replace') as EditAction;
    if (!['replace', 'insert', 'delete'].includes(action)) throw new ToolError('action is "replace", "insert" or "delete".');
    const cell = Math.floor(num(args, 'cell', 0));
    const source = typeof args.source === 'string' ? args.source : '';
    if (action !== 'delete' && typeof args.source !== 'string') throw new ToolError('Give the cell\u2019s source.');
    const cellType = str(args, 'cell_type', false) || undefined;
    const exists = await stat(file).then((s) => s.isFile()).catch(() => false);
    let parsed: { nb: Notebook; indent: number } | undefined;
    if (exists) {
      await assertFresh(ctx, file, shown, { overwrite: false });
      parsed = parseNotebook(await readFile(file, 'utf8'));
      if (!parsed) throw new ToolError(`${shown} is not a notebook Sara can read (not nbformat JSON with cells).`);
      if (parsed.nb.nbformat !== 4) throw new ToolError(`${shown} is nbformat ${parsed.nb.nbformat}; notebook_edit writes nbformat 4. Open it in Jupyter once to upgrade it.`);
    } else {
      if (action !== 'insert') throw new ToolError(`File not found: ${shown}`);
      parsed = { nb: emptyNotebook(), indent: 1 };
    }
    const did = editNotebook(parsed.nb, action, cell, source, cellType);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, serializeNotebook(parsed.nb, parsed.indent));
    await noteSeen(ctx, file);
    const n = parsed.nb.cells.length;
    return `${did} in ${shown}${exists ? '' : ' (a new notebook)'}. It has ${n} cell${n === 1 ? '' : 's'} now.`;
  },
};

/** A program on PATH (with PATHEXT on Windows), like src/lsp.ts findOnPath (not imported: lsp.ts pulls in the coding tools). */
function onPath(bin: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const exts = process.platform === 'win32' ? (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : [''];
  for (const d of (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean))
    for (const e of exts) {
      try {
        if (statSync(join(d, bin + e)).isFile()) return join(d, bin + e);
      } catch {
        /* not here */
      }
    }
  return undefined;
}

/** Jupyter on PATH (looked up once a minute: the owner may install it while Sara runs). */
let jupyterSeen: { at: number; path: string | undefined } | undefined;
export function jupyterOnPath(now = Date.now()): string | undefined {
  if (!jupyterSeen || now - jupyterSeen.at > 60_000) jupyterSeen = { at: now, path: onPath('jupyter') };
  return jupyterSeen.path;
}
/** Tests: look on PATH again. */
export function resetJupyterLookup(): void {
  jupyterSeen = undefined;
}

export const runNotebookTool: Tool = {
  defaultPermission: 'ask',
  runsCommands: true,
  changes: true,
  spec: {
    name: 'run_notebook',
    description:
      'Run a Jupyter notebook (.ipynb) in the workspace from top to bottom with Jupyter (jupyter nbconvert --execute) and save its outputs into it. Returns which cells failed and their errors; read_file shows the outputs.',
    parameters: obj({ path: { type: 'string' }, timeout_seconds: { type: 'integer', description: 'Default 600, max 1800' } }, ['path']),
  },
  isAvailable: () => Boolean(jupyterOnPath()),
  summarize: (a) => `run notebook ${String(a.path)}`,
  async run(args, ctx) {
    const file = resolveInside(ctx.workspaceDir, str(args, 'path'));
    assertWritable(ctx.workspaceDir, file);
    const shown = displayPath(ctx.workspaceDir, file);
    if (!/\.ipynb$/i.test(file)) throw new ToolError('run_notebook runs .ipynb notebooks.');
    if (!(await stat(file).then((s) => s.isFile()).catch(() => false))) throw new ToolError(`File not found: ${shown}`);
    const rel = relative(ctx.workspaceDir, file).split('\\').join('/');
    // Double quotes work in sh and cmd.exe alike; names with quote or expansion characters are refused.
    if (/["$`%!\r\n]/.test(rel)) throw new ToolError('Rename the notebook first: its name has quote or $ % ! characters.');
    const timeoutS = Math.min(1800, Math.max(1, num(args, 'timeout_seconds', 600)));
    // The Jupyter that was found (commands on Linux run with a cleaned PATH that may not have its folder).
    const exe = jupyterOnPath();
    const jupyter = exe && !/["$`%!\r\n]/.test(exe) ? `"${exe}"` : 'jupyter';
    const command = `${jupyter} nbconvert --to notebook --execute --inplace --ExecutePreprocessor.timeout=${timeoutS} "${rel}"`;
    const before = await readFile(file, 'utf8').catch(() => '');
    const r = await runCommand(command, ctx.workspaceDir, ctx.sandbox, { timeoutMs: (timeoutS + 60) * 1000, signal: ctx.signal });
    const status = r.timedOut ? `timed out after ${timeoutS + 60}s` : `exit code ${r.exitCode ?? 'none'}`;
    const after = await readFile(file, 'utf8').catch(() => '');
    // The outputs already in the file are not this run's: when Jupyter didn't write it, say so and nothing else.
    if (after === before) return `[${status}] ${shown} was not changed: Jupyter did not save a run of it, so its outputs are the old ones.
${clip(r.output.trimEnd(), 8000) || '(no output)'}`;
    const parsed = parseNotebook(after);
    await noteSeen(ctx, file);
    if (!parsed) return `[${status}] ${shown} could not be read back after the run.\n${clip(r.output.trimEnd(), 8000)}`;
    const code = parsed.nb.cells.map((c, i) => ({ c, n: i + 1 })).filter((x) => x.c.cell_type === 'code');
    const ran = code.filter((x) => x.c.execution_count !== null && x.c.execution_count !== undefined).length;
    const failed = code.filter((x) => (x.c.outputs ?? []).some((o) => o.output_type === 'error'));
    const lines = [`[${status}, ${(r.ms / 1000).toFixed(1)}s] ${shown}: ${ran} of ${code.length} code cells ran${failed.length ? `, ${failed.length} failed` : ''}. Outputs are saved in the notebook (read_file shows them).`];
    for (const f of failed.slice(0, 5)) {
      const e = (f.c.outputs ?? []).find((o) => o.output_type === 'error')!;
      lines.push(`Cell ${f.n}: ${e.ename ?? 'Error'}: ${String(e.evalue ?? '').slice(0, 400)}`);
    }
    if (r.exitCode !== 0 && !failed.length) lines.push(clip(r.output.trimEnd(), 8000) || '(no output)');
    return lines.join('\n');
  },
};
