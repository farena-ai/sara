// T212 group G (C19): kernels on the server (time-limited, capped at the set cores), a notebook run as a
// job, its charts and errors, her own Jupyter installed after the OK, and "turn this into an app" (a
// Streamlit app made from the notebook). Fakes only: `langDeps` stands in for jupyter, python and pip.
// The data analysis starter's own Python tests run when Python is on this computer.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { installJupyter, jupyterHome, kernelsView, listNotebooks, nbconvertArgs, notebookToApp, notebookToStreamlit, notebookView, parseKernelspecs, runNotebook } from '../src/langs/notebooks.ts';
import { langDeps, type CappedOpts, type CappedRun } from '../src/langs/run.ts';
import { lastRuns } from '../src/langs/store.ts';
import { platformProject } from '../src/platform/common.ts';
import { PrereqService } from '../src/prereqs/service.ts';
import { usePrereqService } from '../src/routes/prereqs.ts';
import { copyStarter } from '../src/starters.ts';
import { buildRig, type BuildRig } from './t208c-rig.ts';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const KERNELS = JSON.stringify({ kernelspecs: { python3: { spec: { display_name: 'Python 3 (ipykernel)', language: 'python' } }, ir: { spec: { display_name: 'R', language: 'R' } } } });
type Call = { cmd: string; args: string[]; o: CappedOpts };

function nb(cells: { cell_type: string; source: string; outputs?: unknown[] }[]) {
  return { cells: cells.map((c) => ({ metadata: {}, ...(c.cell_type === 'code' ? { outputs: [], execution_count: null } : {}), ...c })), metadata: { kernelspec: { name: 'python3', display_name: 'Python 3' } }, nbformat: 4, nbformat_minor: 5 };
}

/** jupyter "on the PATH" (or her own), python found by the fake computer; `answer` per run. */
function fakeJupyter(t: { after: (fn: () => void) => void }, r: BuildRig, o: { jupyter?: boolean; answer?: (c: Call) => Partial<CappedRun> } = {}) {
  const saved = { ...langDeps };
  const calls: Call[] = [];
  langDeps.platform = 'linux';
  langDeps.exists = (p) => existsSync(p);
  langDeps.which = (b) => (b === 'jupyter' && o.jupyter !== false ? '/usr/bin/jupyter' : undefined);
  langDeps.exec = async (cmd, args, opts) => {
    const c = { cmd: cmd.replace(/\\/g, '/'), args, o: opts };
    calls.push(c);
    if (args[0] === 'kernelspec') return { code: 0, out: KERNELS };
    return { code: 0, out: '', ...(o.answer?.(c) ?? {}) };
  };
  t.after(() => Object.assign(langDeps, saved));
  usePrereqService(r.app, new PrereqService({ platform: 'linux', arch: 'x64', env: { PATH: '/usr/bin', HOME: '/home/alex' }, exists: (f) => f === '/usr/bin/python3', list: () => [], version: () => undefined, tmpRoot: join(r.dir, 'cache'), setting: () => 'ask', runner: async () => ({ code: 0, out: '' }) as never }));
  return calls;
}

test('C19 kernels: read from jupyter kernelspec (a few seconds, one core); none when Jupyter is missing', async (t) => {
  const r = buildRig(t, { git: false });
  assert.deepEqual(parseKernelspecs(`[W] warning\n${KERNELS}`).map((k) => k.name), ['python3', 'ir']);
  assert.deepEqual(parseKernelspecs('not json'), []);
  const calls = fakeJupyter(t, r);
  const v = await kernelsView(r.app);
  assert.deepEqual([v.jupyter, v.where, v.kernels.map((k) => k.display), v.minutes, v.cores], [true, 'system', ['Python 3 (ipykernel)', 'R'], 10, 2]);
  assert.equal(calls[0].o.cores, 1);
  fakeJupyter(t, r, { jupyter: false });
  const none = await kernelsView(r.app);
  assert.deepEqual([none.jupyter, none.python], [false, true]);
});

test('C19 run: a notebook runs as a capped, time-limited job and its charts and errors show', async (t) => {
  const r = buildRig(t, { git: false });
  const p = platformProject(r.app, r.shop);
  r.app.settings.update({ langs: { kernelMinutes: 4, cores: 1 } } as never);
  writeFileSync(join(r.wsDir, 'sales.ipynb'), JSON.stringify(nb([{ cell_type: 'markdown', source: '# Sales' }, { cell_type: 'code', source: 'plot()' }, { cell_type: 'code', source: '1/0' }])));
  assert.deepEqual(listNotebooks(r.wsDir), ['sales.ipynb']);
  assert.deepEqual(nbconvertArgs('sales.ipynb', 4, 'python3'), ['nbconvert', '--to', 'notebook', '--execute', '--inplace', '--ExecutePreprocessor.timeout=240', '--ExecutePreprocessor.kernel_name=python3', 'sales.ipynb']);
  // The run "executes" it: a chart in cell 2, an error in cell 3.
  const calls = fakeJupyter(t, r, {
    answer: (c) => {
      if (c.args[0] !== 'nbconvert') return {};
      const f = join(c.o.cwd, c.args[c.args.length - 1]);
      const n = JSON.parse(readFileSync(f, 'utf8'));
      n.cells[1].outputs = [{ output_type: 'display_data', data: { 'image/png': PNG, 'text/plain': '<Figure>' }, metadata: {} }];
      n.cells[2].outputs = [{ output_type: 'error', ename: 'ZeroDivisionError', evalue: 'division by zero', traceback: [] }];
      writeFileSync(f, JSON.stringify(n));
      return { code: 1, out: 'CellExecutionError' };
    },
  });
  assert.throws(() => runNotebook(r.app, p, r.wsDir, '../x.ipynb'), /outside the project/);
  assert.throws(() => runNotebook(r.app, p, r.wsDir, 'sales.ipynb', 'bad kernel!'), /not a kernel name/);
  const job = runNotebook(r.app, p, r.wsDir, 'sales.ipynb');
  const last = await job.done;
  const run = calls.find((c) => c.args[0] === 'nbconvert')!;
  assert.equal(run.cmd, '/usr/bin/jupyter');
  assert.equal(run.o.cores, 1);
  assert.equal(run.o.timeoutMs, 4 * 60_000);
  assert.equal(last.ok, false);
  assert.match(last.line, /stopped with an error in cell 3: ZeroDivisionError: division by zero/);
  assert.equal(lastRuns(r.app, r.shop).notebook.line, last.line);
  const v = notebookView(r.wsDir, 'sales.ipynb');
  assert.deepEqual([v.cells, v.code, v.charts.length, v.charts[0].cell, v.errors[0].cell], [3, 2, 1, 2, 3]);
  assert.match(v.charts[0].url, /^data:image\/png;base64,/);
  // Stopped by the limit: it says so.
  fakeJupyter(t, r, { answer: () => ({ code: null, stoppedBy: 'time' }) });
  const slow = await runNotebook(r.app, p, r.wsDir, 'sales.ipynb').done;
  assert.match(slow.line, /longer than the 4-minute limit/);
  // No Jupyter: a plain reason.
  fakeJupyter(t, r, { jupyter: false });
  assert.throws(() => runNotebook(r.app, p, r.wsDir, 'sales.ipynb'), /Jupyter is not installed here/);
});

test('C19 Jupyter: her own copy is made with venv and pip in the data folder (capped, 20 minutes at most)', async (t) => {
  const r = buildRig(t, { git: false });
  const calls = fakeJupyter(t, r, { jupyter: false });
  const out = await installJupyter(r.app);
  assert.match(out, /Jupyter is installed in/);
  const [venv, pip] = calls;
  assert.deepEqual([venv.cmd, venv.args], ['/usr/bin/python3', ['-m', 'venv', jupyterHome(r.app)]]);
  assert.deepEqual(pip.args.slice(0, 3), ['-m', 'pip', 'install']);
  for (const x of ['jupyter', 'nbconvert', 'ipykernel', 'pandas', 'matplotlib']) assert.ok(pip.args.includes(x), x);
  assert.equal(pip.o.cores, 2);
  assert.equal(pip.o.timeoutMs, 20 * 60_000);
});

test('C19 app: the data analysis starter (its tests pass) becomes a Streamlit app with its own modules found', (t) => {
  const r = buildRig(t, { git: false });
  const p = platformProject(r.app, r.shop);
  copyStarter(r.wsDir, 'data-analysis', 'sales');
  const d = join(r.wsDir, 'sales');
  const n = JSON.parse(readFileSync(join(d, 'analysis.ipynb'), 'utf8'));
  assert.match(n.cells[0].source.join?.('') ?? n.cells[0].source, /^# sales/);
  const made = notebookToApp(r.app, p, r.wsDir, 'sales/analysis.ipynb');
  assert.deepEqual(made.files, ['sales/analysis-app/app.py', 'sales/analysis-app/requirements.txt', 'sales/analysis-app/README.md']);
  assert.deepEqual(made.requirements, ['matplotlib', 'pandas', 'streamlit'], 'lib.py is the notebook\'s own module');
  const app = readFileSync(join(d, 'analysis-app', 'app.py'), 'utf8');
  assert.match(app, /import streamlit as st/);
  assert.match(app, /sys\.path\.insert\(0, os\.getcwd\(\)\)/);
  assert.match(app, /st\.markdown\("## Revenue per month"\)/);
  assert.match(app, /st\.write\(df\.head\(\)\)/);
  assert.match(app, /_show_figures\(\)/);
  assert.throws(() => notebookToApp(r.app, p, r.wsDir, 'sales/analysis.ipynb'), /is there already/);
  assert.doesNotThrow(() => notebookToApp(r.app, p, r.wsDir, 'sales/analysis.ipynb', true));
  assert.equal(lastRuns(r.app, r.shop)['notebook-app'].ok, true);
  const pure = notebookToStreamlit(nb([{ cell_type: 'code', source: '%matplotlib inline\nimport sklearn\nx = 1\nx' }]) as never, 'demo');
  assert.match(pure.app, /# \(notebook only\) %matplotlib inline/);
  assert.match(pure.app, /st\.write\(x\)/);
  assert.deepEqual(pure.requirements, ['matplotlib', 'scikit-learn', 'streamlit']);
  // With Python here: the app compiles and the starter's own tests pass (no packages needed).
  const py = ['python3', 'python'].find((x) => spawnSync(x, ['--version'], { encoding: 'utf8' }).status === 0);
  if (!py) return;
  const c = spawnSync(py, ['-m', 'py_compile', join(d, 'analysis-app', 'app.py')], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(c.status, 0, c.stderr);
  const u = spawnSync(py, ['-m', 'unittest'], { cwd: d, encoding: 'utf8', timeout: 60_000 });
  assert.equal(u.status, 0, u.stderr);
  assert.match(u.stderr, /OK/);
});
