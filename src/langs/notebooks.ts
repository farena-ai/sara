// T212 C19 (owner, 2026-12-04): notebooks on the server.
// - Kernels: Jupyter's kernels on this server (`jupyter kernelspec list`). Jupyter itself is installed
//   only after the owner's OK, into its own virtual environment in her data folder (tools/jupyter:
//   jupyter, nbconvert, ipykernel, pandas, matplotlib), never into the system's Python.
// - A notebook run executes it top to bottom (nbconvert --execute --inplace) as a job with a time limit
//   and AT MOST 2 CORES by default (src/devloop/capped.ts: taskset and nice on Linux, thread caps for
//   numpy/pandas through OMP_NUM_THREADS and friends; the kernel is in the run's process group, so the
//   limit stops it too).
// - Analysis projects with charts: the data-analysis starter (templates/starters/data-analysis) and the
//   Notebooks and charts card, which shows each notebook's charts (the pictures in its outputs) and its errors.
// - "Turn this into an app": a Streamlit app made from the notebook (markdown becomes text, charts become
//   st.pyplot, the last value of a cell is shown), in <notebook>-app/ next to it, with its requirements.
//   Nothing is overwritten unless asked.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import type { AppContext } from '../chat.ts';
import { projectConversation } from '../platform/common.ts';
import type { Project } from '../planner.ts';
import { prereqService } from '../routes/prereqs.ts';
import { parseNotebook, renderNotebook, type Notebook } from '../tools/notebook.ts';
import { resolveInside } from '../tools/workspace.ts';
import { asJob, langDeps, stoppedLine, tail } from './run.ts';
import { langLimits, LangError, lastRuns, saveLastRun, type LastRun } from './store.ts';

/** Her own Jupyter (installed after the owner's OK): its folder in the data folder. */
export const jupyterHome = (app: Pick<AppContext, 'dataDir'>): string => join(app.dataDir, 'tools', 'jupyter');
const venvBin = (home: string, name: string) => (langDeps.platform === 'win32' ? join(home, 'Scripts', `${name}.exe`) : join(home, 'bin', name));

/** The jupyter program: her own first, then one on PATH. */
export function jupyterBin(app: Pick<AppContext, 'dataDir'>): string | undefined {
  const own = venvBin(jupyterHome(app), 'jupyter');
  if (langDeps.exists(own)) return own;
  return langDeps.which('jupyter');
}

export interface Kernel {
  name: string;
  display: string;
  language: string;
}
export interface KernelsView {
  jupyter: boolean;
  /** Her own (data folder) or the system's. */
  where: 'own' | 'system' | null;
  kernels: Kernel[];
  /** Python is there to make her own Jupyter from. */
  python: boolean;
  minutes: number;
  cores: number;
  error?: string;
}

/** The kernels (a few seconds at most). */
export async function kernelsView(app: AppContext): Promise<KernelsView> {
  const l = langLimits(app.settings.get());
  const bin = jupyterBin(app);
  const python = prereqService(app).detect('python').found;
  if (!bin) return { jupyter: false, where: null, kernels: [], python, minutes: l.kernelMinutes, cores: l.cores };
  const r = await langDeps.exec(bin, ['kernelspec', 'list', '--json'], { cwd: app.dataDir, cores: 1, timeoutMs: 20_000, maxBytes: 100_000 });
  const where = bin === venvBin(jupyterHome(app), 'jupyter') ? 'own' : 'system';
  if (r.code !== 0) return { jupyter: true, where, kernels: [], python, minutes: l.kernelMinutes, cores: l.cores, error: tail(r.out) || 'jupyter did not answer' };
  return { jupyter: true, where, kernels: parseKernelspecs(r.out), python, minutes: l.kernelMinutes, cores: l.cores };
}

export function parseKernelspecs(out: string): Kernel[] {
  try {
    const j = JSON.parse(out.slice(out.indexOf('{'))) as { kernelspecs?: Record<string, { spec?: { display_name?: string; language?: string } }> };
    return Object.entries(j.kernelspecs ?? {}).map(([name, k]) => ({ name, display: k.spec?.display_name ?? name, language: k.spec?.language ?? '' }));
  } catch {
    return [];
  }
}

export const JUPYTER_PACKAGES = ['jupyter', 'nbconvert', 'ipykernel', 'pandas', 'matplotlib'];

/** Installs her own Jupyter (called only after the owner's OK). Capped; 20 minutes at most. */
export async function installJupyter(app: AppContext): Promise<string> {
  const svc = prereqService(app);
  const d = svc.detect('python');
  if (!d.found || !d.path) throw new LangError('Python is not installed here. Install the Python language pack on the Toolchain card first.', 409);
  const home = jupyterHome(app);
  mkdirSync(dirname(home), { recursive: true });
  const l = langLimits(app.settings.get());
  const o = { cwd: dirname(home), cores: l.cores, timeoutMs: 20 * 60_000, maxBytes: 100_000 };
  if (!langDeps.exists(venvBin(home, 'python'))) {
    const v = await langDeps.exec(d.path, ['-m', 'venv', home], o);
    if (v.code !== 0) throw new LangError(`Python could not make the environment: ${tail(v.out)} (on Debian or Ubuntu: sudo apt install python3-venv).`, 502);
  }
  const r = await langDeps.exec(venvBin(home, 'python'), ['-m', 'pip', 'install', '--upgrade', '--disable-pip-version-check', ...JUPYTER_PACKAGES], o);
  if (r.code !== 0) throw new LangError(stoppedLine(r, 20) ?? `pip could not install Jupyter: ${tail(r.out)}`, 502);
  return `Jupyter is installed in ${home} (${JUPYTER_PACKAGES.join(', ')}). Notebooks run on this server now.`;
}

/** The notebooks of a workspace (three folders deep; checkpoints and packages left out). */
export function listNotebooks(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string, depth: number) => {
    let names: string[];
    try {
      names = readdirSync(d).sort();
    } catch {
      return;
    }
    for (const n of names) {
      if (n.startsWith('.') || n === 'node_modules' || n === '__pycache__' || n.endsWith('-app')) continue;
      const p = join(d, n);
      let st;
      try {
        st = statSync(p);
      } catch {
        continue;
      }
      if (st.isDirectory() && depth < 3) walk(p, depth + 1);
      else if (n.endsWith('.ipynb') && out.length < 100) out.push(relative(dir, p).replace(/\\/g, '/'));
    }
  };
  walk(dir, 0);
  return out;
}

function notebookAt(dir: string, file: string): { abs: string; nb: Notebook } {
  if (!/\.ipynb$/i.test(file)) throw new LangError('Name a notebook (.ipynb).');
  let abs: string;
  try {
    abs = resolveInside(dir, file);
  } catch {
    throw new LangError('That notebook is outside the project.');
  }
  if (!existsSync(abs)) throw new LangError(`There is no notebook ${file} in this project.`, 404);
  const parsed = parseNotebook(readFileSync(abs, 'utf8'));
  if (!parsed) throw new LangError(`${file} is not a Jupyter notebook.`);
  return { abs, nb: parsed.nb };
}

export interface NotebookView {
  file: string;
  cells: number;
  code: number;
  errors: { cell: number; text: string }[];
  /** The charts (pictures in its outputs), as data URLs. */
  charts: { cell: number; mime: string; url: string }[];
  kernel: string;
}

/** One notebook: its errors and charts (at most 12 charts, 3 MB in all). */
export function notebookView(dir: string, file: string): NotebookView {
  const { nb } = notebookAt(dir, file);
  const r = renderNotebook(nb);
  const errors: NotebookView['errors'] = [];
  nb.cells.forEach((c, i) => {
    for (const o of c.outputs ?? []) if (o.output_type === 'error') errors.push({ cell: i + 1, text: `${o.ename ?? 'Error'}: ${o.evalue ?? ''}`.slice(0, 300) });
  });
  const charts: NotebookView['charts'] = [];
  let bytes = 0;
  for (const p of r.pictures) {
    if (charts.length >= 12 || bytes + p.data.length > 3_000_000) break;
    bytes += p.data.length;
    charts.push({ cell: p.cell, mime: p.mime, url: `data:${p.mime};base64,${p.data}` });
  }
  const ks = (nb.metadata.kernelspec ?? {}) as { display_name?: string; name?: string };
  return { file, cells: nb.cells.length, code: nb.cells.filter((c) => c.cell_type === 'code').length, errors, charts, kernel: ks.display_name || ks.name || 'Python 3' };
}

/** nbconvert's command line for a capped run (the per-cell limit is the whole run's). */
export function nbconvertArgs(file: string, minutes: number, kernel?: string): string[] {
  return ['nbconvert', '--to', 'notebook', '--execute', '--inplace', `--ExecutePreprocessor.timeout=${minutes * 60}`, ...(kernel ? [`--ExecutePreprocessor.kernel_name=${kernel}`] : []), file];
}

/** Runs a notebook on this server (a job; time limit and core cap). The owner's click or OK starts it. */
export function runNotebook(app: AppContext, p: Project, dir: string, file: string, kernel?: string): { jobId: number | null; done: Promise<LastRun> } {
  notebookAt(dir, file);
  const bin = jupyterBin(app);
  if (!bin) throw new LangError('Jupyter is not installed here. Install it on the Notebooks and charts card (it asks you first).', 409);
  if (kernel !== undefined && !/^[\w.-]{1,64}$/.test(kernel)) throw new LangError('That is not a kernel name.');
  if (running.has(`${p.id}:${file}`)) throw new LangError('This notebook is running already.', 409);
  const l = langLimits(app.settings.get());
  const key = `${p.id}:${file}`;
  running.add(key);
  const job = asJob(app, p, projectConversation(app, p), `Notebook: ${file}`, l.kernelMinutes * 60_000, async (signal, progress) => {
    try {
      const r = await langDeps.exec(bin, nbconvertArgs(file, l.kernelMinutes, kernel), { cwd: dir, cores: l.cores, timeoutMs: l.kernelMinutes * 60_000, signal, onLine: progress, maxBytes: 200_000 });
      const stop = stoppedLine(r, l.kernelMinutes);
      let view: NotebookView | undefined;
      try {
        view = notebookView(dir, file);
      } catch {
        /* unreadable after the run: the line says why */
      }
      const ok = !stop && r.code === 0;
      const line = stop ?? (ok ? `Ran ${file}: ${view?.code ?? '?'} code cells, ${view?.charts.length ?? 0} charts.` : `${file} stopped with an error${view?.errors[0] ? ` in cell ${view.errors[0].cell}: ${view.errors[0].text}` : `: ${tail(r.out)}`}`);
      saveLastRun(app, p.id, { kind: 'notebook', ok, at: app.now().toISOString(), line, data: { file, errors: view?.errors.slice(0, 10) ?? [], charts: view?.charts.length ?? 0 } });
      return { ok, output: line };
    } finally {
      running.delete(key);
    }
  });
  return { jobId: job.jobId, done: job.done.then((r) => lastRuns(app, p.id).notebook ?? { kind: 'notebook', ok: r.ok, at: app.now().toISOString(), line: r.output }) };
}
const running = new Set<string>();

// ---------------------------------------------------------------- "turn this into an app"

const src = (s: string | string[]) => (Array.isArray(s) ? s.join('') : s);
const STARTS = /^(import|from|def|class|for|while|if|elif|else|try|except|finally|with|return|raise|assert|del|pass|break|continue|global|nonlocal|print\(|@|#)/;
const PIP: Record<string, string> = { sklearn: 'scikit-learn', cv2: 'opencv-python', PIL: 'pillow', yaml: 'pyyaml', bs4: 'beautifulsoup4' };
const STDLIB = new Set(['os', 'sys', 're', 'json', 'csv', 'math', 'statistics', 'random', 'datetime', 'time', 'pathlib', 'collections', 'itertools', 'functools', 'typing', 'io', 'glob', 'string', 'textwrap', 'decimal', 'fractions', 'urllib', 'sqlite3', 'zipfile', 'gzip', 'calendar', 'dataclasses', 'enum', 'copy', 'pprint', 'warnings', 'logging', 'shutil', 'tempfile', 'hashlib', 'base64', 'uuid', 'operator', 'abc', 'contextlib', 'heapq', 'bisect', 'array', 'struct', 'secrets', 'unittest', 'IPython']);

/** Is this line a bare expression worth showing (the last value of a cell)? */
function showable(line: string): boolean {
  const t = line.trim();
  if (!t || /^\s/.test(line) || STARTS.test(t) || t.endsWith(':') || t.endsWith(',') || t.endsWith('\\')) return false;
  if (/(^|[^=!<>])=($|[^=])/.test(t.replace(/(["'])(?:\\.|(?!\1).)*\1/g, '').replace(/\([^)]*\)/g, ''))) return false;
  if (/^(plt|ax|fig)\.|\.show\(\)$|^display\(/.test(t)) return false;
  return true;
}

/** The Streamlit app's source made from a notebook (pure: the tests read it). */
export function notebookToStreamlit(nb: Notebook, title: string, local: (mod: string) => boolean = () => false): { app: string; requirements: string[] } {
  const out: string[] = [
    `# Made from ${title}.ipynb by Noetrel ("turn this notebook into an app"). Run it with:  streamlit run app.py`,
    'import os',
    'import sys',
    'os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))  # the notebook\'s own folder, so its files are found',
    'sys.path.insert(0, os.getcwd())  # and its own modules (like lib.py)',
    'import streamlit as st',
    `st.set_page_config(page_title=${JSON.stringify(title)}, layout="wide")`,
    'import matplotlib',
    'matplotlib.use("Agg")',
    'import matplotlib.pyplot as plt',
    '',
    'def _show_figures(*_a, **_k):',
    '    for n in plt.get_fignums():',
    '        st.pyplot(plt.figure(n))',
    '    plt.close("all")',
    '',
    'plt.show = _show_figures',
    'display = st.write',
    '',
  ];
  const mods = new Set<string>(['streamlit', 'matplotlib']);
  nb.cells.forEach((c, i) => {
    const text = src(c.source).replace(/\r\n/g, '\n').trimEnd();
    if (!text.trim()) return;
    out.push(`# ---- cell ${i + 1} (${c.cell_type})`);
    if (c.cell_type === 'markdown') {
      out.push(`st.markdown(${JSON.stringify(text)})`, '');
      return;
    }
    if (c.cell_type !== 'code') return;
    const lines = text.split('\n').map((l) => (/^\s*[%!]/.test(l) ? `# (notebook only) ${l.trim()}` : l));
    for (const l of lines) {
      const m = /^\s*(?:import\s+([\w.]+)|from\s+([\w.]+)\s+import)/.exec(l);
      if (m) mods.add((m[1] ?? m[2]).split('.')[0]);
    }
    let last = lines.length - 1;
    while (last >= 0 && !lines[last].trim()) last--;
    if (last >= 0 && showable(lines[last])) lines[last] = `st.write(${lines[last].trim().replace(/;$/, '')})`;
    out.push(...lines, '_show_figures()', '');
  });
  const requirements = [...mods].filter((m) => m && !STDLIB.has(m) && !local(m)).map((m) => PIP[m] ?? m).sort();
  return { app: `${out.join('\n').trimEnd()}\n`, requirements };
}

/** Writes <notebook>-app/ next to the notebook (app.py, requirements.txt, README.md). */
export function notebookToApp(app: AppContext, p: Project, dir: string, file: string, replace = false): { folder: string; files: string[]; requirements: string[] } {
  const { abs, nb } = notebookAt(dir, file);
  const stem = basename(abs).replace(/\.ipynb$/i, '');
  const folder = join(dirname(abs), `${stem}-app`);
  if (existsSync(join(folder, 'app.py')) && !replace) throw new LangError(`${relative(dir, folder).replace(/\\/g, '/')}/app.py is there already. Say to replace it to make it again.`, 409);
  const here = dirname(abs);
  const made = notebookToStreamlit(nb, stem, (m) => existsSync(join(here, `${m}.py`)) || existsSync(join(here, m, '__init__.py')));
  mkdirSync(folder, { recursive: true });
  const relFolder = relative(dir, folder).replace(/\\/g, '/');
  writeFileSync(join(folder, 'app.py'), made.app);
  writeFileSync(join(folder, 'requirements.txt'), `${made.requirements.join('\n')}\n`);
  writeFileSync(join(folder, 'README.md'), `# ${stem} as an app\n\nMade from \`${basename(abs)}\` by Noetrel. Each notebook cell runs in order; its text and charts show on one page.\n\n\`\`\`\npython -m pip install -r ${relFolder}/requirements.txt\nstreamlit run ${relFolder}/app.py\n\`\`\`\n\nThe app runs the notebook's code each time the page loads. Change the notebook and turn it into an app again to update it.\n`);
  saveLastRun(app, p.id, { kind: 'notebook-app', ok: true, at: app.now().toISOString(), line: `Made ${relFolder}/app.py from ${file}.`, data: { file, folder: relFolder } });
  return { folder: relFolder, files: ['app.py', 'requirements.txt', 'README.md'].map((f) => `${relFolder}/${f}`), requirements: made.requirements };
}
