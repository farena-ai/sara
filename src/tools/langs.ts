// T212 group G: her tools for platforms and languages (src/langs/). Owner only (main.ts leaves them out
// for household members and the demo). Each is about the chat's own project unless one is named. Every
// call that runs or installs something asks the owner first (asksFirst), and every run is capped and
// time-limited (src/langs/run.ts).
// - phone_emulator (C10): status (and whether Tauri mobile is offered here), start (asks first; the
//   owner must have turned the emulator on), stop, install_apk (puts the newest APK on it).
// - language_pack (C17): list, install (asks first): Go, Java, Kotlin, PHP, Python. No Swift.
// - game_check (C18): wow_lint, wow_test (the addon's Lua), godot_presets, godot_export (asks first).
// - notebook_kernel (C19): kernels, list, show (charts and errors), run (asks first), install_jupyter
//   (asks first), to_app ("turn this into an app").
import type { AppContext } from '../chat.ts';
import { exportGodot, godotFacts, lintAddon, testAddon, type LintResult } from '../langs/game.ts';
import { emulatorState, emulatorText, installApk, startEmulator, stopEmulator, tauriMobile } from '../langs/mobile.ts';
import { cleanPacks, installPacks, packsText, packsView } from '../langs/packs.ts';
import { installJupyter, kernelsView, listNotebooks, notebookToApp, notebookView, runNotebook } from '../langs/notebooks.ts';
import { LangError } from '../langs/store.ts';
import { needWorkspace, PlatformError } from '../platform/common.ts';
import type { Project } from '../planner.ts';
import { briefProject } from './project-brief.ts';
import { ToolError, type Tool } from './types.ts';

export const LANG_TOOLS = ['phone_emulator', 'language_pack', 'game_check', 'notebook_kernel'] as const;

const wrap = async <T>(fn: () => T | Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof LangError || err instanceof PlatformError) throw new ToolError(err.message);
    throw err;
  }
};
const projectArg = { type: 'string', description: "Project name or id (default: this chat's project)" };
const dirOf = (app: AppContext, p: Project) => wrap(() => needWorkspace(app, p));

export function lintText(r: LintResult): string {
  const head = `Lint (${r.tool}) of ${r.addons.map((a) => `${a.name}${a.interface ? ` (Interface ${a.interface})` : ''}`).join(', ')}: ${r.errors} errors, ${r.warnings} warnings.`;
  const lines = r.findings.slice(0, 40).map((f) => `${f.level === 'error' ? 'E' : 'W'} ${f.file}:${f.line} [${f.code}] ${f.message}`);
  return [head, ...lines, ...(r.findings.length > 40 ? [`…and ${r.findings.length - 40} more.`] : []), ...(r.hint ? [r.hint] : [])].join('\n');
}

export function createLangTools(getApp: () => AppContext): Tool[] {
  const emulator: Tool = {
    defaultPermission: 'auto',
    changes: true,
    asksFirst: (a) => a.action === 'start' || a.action === 'install_apk',
    spec: {
      name: 'phone_emulator',
      description: 'The Android emulator on this server, for phone app projects (Expo, React Native, Android, Flutter, Tauri mobile). Actions: status (default; also says whether Tauri mobile is offered here: only on a Linux host with WebKitGTK 4.1), start (avd: which virtual phone; the owner must have turned the emulator on in Settings; it runs headless with a time limit and a CPU and memory cap, and the project preview shows its screen), stop, install_apk (puts the newest APK the build recipes made on the running emulator). APKs are built with build_recipes / build_run.',
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['status', 'start', 'stop', 'install_apk'] }, avd: { type: 'string' }, project: projectArg }, additionalProperties: false },
    },
    summarize: (a) => (a.action === 'start' ? 'Start the phone emulator' : a.action === 'install_apk' ? 'Install the app on the emulator' : `Phone emulator: ${String(a.action ?? 'status')}`),
    run: async (a, ctx) => {
      const app = getApp();
      const action = String(a.action ?? 'status');
      if (action === 'stop') return stopEmulator() ? 'Stopping the virtual phone.' : 'No virtual phone is running.';
      if (action === 'status') return emulatorText(await emulatorState(app), tauriMobile(app));
      const p = briefProject(app, a.project, ctx.conversationId);
      if (action === 'start') {
        const s = await wrap(() => startEmulator(app, p, typeof a.avd === 'string' && a.avd ? a.avd : undefined));
        return `Started the virtual phone ${s.avd}. It stops by itself by ${s.endsAt}; the jobs strip shows it. When it has booted (a minute or two), install_apk puts the app on it and the project preview shows its screen.`;
      }
      if (action === 'install_apk') {
        const dir = await dirOf(app, p);
        return `Installed ${await wrap(() => installApk(app, p, dir))} on the virtual phone.`;
      }
      throw new ToolError('action must be status, start, stop or install_apk.');
    },
  };

  const packs: Tool = {
    defaultPermission: 'auto',
    changes: true,
    runsCommands: true,
    asksFirst: (a) => a.action === 'install',
    spec: {
      name: 'language_pack',
      description: 'Language packs for code projects: Go, Java, Kotlin, PHP and Python, installed the way the .NET and Rust tools are (on a Linux server by the root updater in the background; on Windows and macOS with the program installer), always after the owner allows it. Actions: list (default: what is installed, versions, the language servers), install (packs: e.g. ["go","php"]). Swift is not offered: it needs a Mac, and the Mac build is parked.',
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'install'] }, packs: { type: 'array', items: { type: 'string', enum: ['go', 'java', 'kotlin', 'php', 'python'] } } }, additionalProperties: false },
    },
    summarize: (a) => (a.action === 'install' ? `Install language packs: ${Array.isArray(a.packs) ? a.packs.join(', ') : ''}` : 'Language packs'),
    run: async (a) => {
      const app = getApp();
      if (a.action === 'install') return await wrap(async () => installPacks(app, cleanPacks(a.packs), 'her'));
      return packsText(packsView(app));
    },
  };

  const game: Tool = {
    defaultPermission: 'auto',
    changes: false,
    asksFirst: (a) => a.action === 'godot_export',
    spec: {
      name: 'game_check',
      description: "Game projects. WoW addons: wow_lint (checks the .toc: Interface, Title, every file it loads, Lua files it never loads; then luacheck with the WoW API, or luac for syntax, or light checks for leaked globals), wow_test (the addon's tests: busted with spec/, or tests/run.lua with WoW API stand-ins). Godot: godot_presets (the project's export presets), godot_export (preset: its name; exports headless in the background, with a time limit and a CPU cap). Lint and tests also run capped.",
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['wow_lint', 'wow_test', 'godot_presets', 'godot_export'] }, preset: { type: 'string' }, debug: { type: 'boolean', description: 'godot_export: a debug build' }, project: projectArg }, required: ['action'], additionalProperties: false },
    },
    summarize: (a) => (a.action === 'godot_export' ? `Export the Godot game${a.preset ? ` (${String(a.preset)})` : ''}` : `Game check: ${String(a.action ?? '')}`),
    run: async (a, ctx) => {
      const app = getApp();
      const p = briefProject(app, a.project, ctx.conversationId);
      const dir = await dirOf(app, p);
      if (a.action === 'wow_lint') return lintText(await wrap(() => lintAddon(app, p, dir)));
      if (a.action === 'wow_test') {
        const r = await wrap(() => testAddon(app, p, dir));
        return [`Tests (${r.runner}): ${r.passed} passed, ${r.failed} failed.`, ...r.failures.slice(0, 20).map((f) => `- ${f.name}${f.detail ? `: ${f.detail}` : ''}`)].join('\n');
      }
      if (a.action === 'godot_presets') {
        const f = godotFacts(dir);
        if (!f) return `${p.name} is not a Godot project (no project.godot).`;
        return `${f.name} (Godot ${f.major}): ${f.presets.length ? f.presets.map((x) => `${x.name} (${x.platform}${x.exportPath ? ` → ${x.exportPath}` : ''})`).join(', ') : 'no export presets yet'}.`;
      }
      if (a.action === 'godot_export') {
        const r = await wrap(() => exportGodot(app, p, dir, typeof a.preset === 'string' ? a.preset : '', a.debug === true));
        return `Exporting to ${r.out} in the background${r.jobId ? ` (job #${r.jobId} in the jobs strip)` : ''}. It stops by itself at the time limit.`;
      }
      throw new ToolError('action must be wow_lint, wow_test, godot_presets or godot_export.');
    },
  };

  const notebooks: Tool = {
    defaultPermission: 'auto',
    changes: true,
    asksFirst: (a) => a.action === 'run' || a.action === 'install_jupyter',
    spec: {
      name: 'notebook_kernel',
      description: "Jupyter notebooks run on this server for data analysis. Actions: kernels (default: is Jupyter here, which kernels), list (the project's notebooks), show (file: its charts and errors; the Build tab shows the charts), run (file, kernel?: runs it top to bottom in the background with a time limit and at most 2 cores by default), install_jupyter (her own Jupyter with pandas and matplotlib in her data folder, never the system's Python), to_app (file: turn the notebook into a Streamlit app next to it; replace: true makes it again). Start an analysis project from the data-analysis starter.",
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['kernels', 'list', 'show', 'run', 'install_jupyter', 'to_app'] }, file: { type: 'string' }, kernel: { type: 'string' }, replace: { type: 'boolean' }, project: projectArg }, additionalProperties: false },
    },
    summarize: (a) => (a.action === 'run' ? `Run the notebook ${String(a.file ?? '')}` : a.action === 'install_jupyter' ? 'Install Jupyter' : a.action === 'to_app' ? `Turn ${String(a.file ?? '')} into an app` : `Notebooks: ${String(a.action ?? 'kernels')}`),
    run: async (a, ctx) => {
      const app = getApp();
      const action = String(a.action ?? 'kernels');
      if (action === 'kernels') {
        const k = await kernelsView(app);
        if (!k.jupyter) return `Jupyter is not installed here${k.python ? '. install_jupyter puts it in her data folder (asks first).' : ', and neither is Python: install the Python language pack first.'}`;
        return `Jupyter (${k.where === 'own' ? 'her own' : 'the system’s'}). Kernels: ${k.kernels.map((x) => `${x.name} (${x.display})`).join(', ') || 'none'}${k.error ? ` (${k.error})` : ''}. Runs stop after ${k.minutes} minutes and use at most ${k.cores} cores.`;
      }
      if (action === 'install_jupyter') return await wrap(() => installJupyter(app));
      const p = briefProject(app, a.project, ctx.conversationId);
      const dir = await dirOf(app, p);
      if (action === 'list') {
        const l = listNotebooks(dir);
        return l.length ? `Notebooks in ${p.name}: ${l.join(', ')}` : `${p.name} has no notebooks yet. The data-analysis starter has one with a chart.`;
      }
      const file = String(a.file ?? '');
      if (action === 'show') {
        const v = await wrap(() => notebookView(dir, file));
        return `${v.file}: ${v.cells} cells (${v.code} code), kernel ${v.kernel}, ${v.charts.length} charts${v.errors.length ? `; errors: ${v.errors.map((e) => `cell ${e.cell}: ${e.text}`).join('; ')}` : ', no errors'}. The Build tab's Notebooks and charts card shows the charts.`;
      }
      if (action === 'run') {
        const r = await wrap(() => runNotebook(app, p, dir, file, typeof a.kernel === 'string' && a.kernel ? a.kernel : undefined));
        return `Running ${file} in the background${r.jobId ? ` (job #${r.jobId})` : ''}. show tells its charts and errors when it ends.`;
      }
      if (action === 'to_app') {
        const r = await wrap(() => notebookToApp(app, p, dir, file, a.replace === true));
        return `Made ${r.files.join(', ')}. Run it with: streamlit run ${r.folder}/app.py (needs: ${r.requirements.join(', ')}).`;
      }
      throw new ToolError('action must be kernels, list, show, run, install_jupyter or to_app.');
    },
  };
  return [emulator, packs, game, notebooks];
}
