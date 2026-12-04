// T212 C18 (owner, 2026-12-04): game projects.
// - World of Warcraft addons (Backstage Forever is one): the .toc checked (Interface, Title, every file
//   it loads is there, Lua files it never loads, SavedVariables names), a Lua lint (luacheck with the
//   WoW API as read-only globals when it is installed; else `luac -p` for syntax; else her own light
//   checks for leaked globals) and a test harness (busted with spec/, or the starter's tests/run.lua with
//   WoW API stand-ins under plain Lua). Lint and tests run capped, with a time limit.
// - Godot: the project and its export presets read from project.godot and export_presets.cfg, and an
//   export run HEADLESS (godot --headless --export-release, Godot 3: --no-window --export), capped and
//   time-limited, as a job in the jobs strip. Missing export templates get a plain line.
// Starters: templates/starters/wow-addon and godot-game. Nothing here installs anything: Lua, luacheck,
// busted and Godot are on the toolchain doctor's list with their install lines.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import type { AppContext } from '../chat.ts';
import { projectConversation } from '../platform/common.ts';
import type { Project } from '../planner.ts';
import { asJob, firstOnPath, langDeps, stoppedLine, tail } from './run.ts';
import { langLimits, LangError, lastRuns, saveLastRun, type LastRun } from './store.ts';

// ---------------------------------------------------------------- WoW addons

export interface TocFile {
  /** The .toc path, relative to the workspace (forward slashes). */
  toc: string;
  /** The addon's folder, relative ('' = the workspace itself). */
  folder: string;
  name: string;
  meta: Record<string, string>;
  /** The files it loads, in order, as written (backslashes turned into slashes). */
  files: { path: string; line: number }[];
}

export interface Finding {
  file: string;
  line: number;
  level: 'error' | 'warning';
  code: string;
  message: string;
}

const rel = (root: string, f: string) => relative(root, f).replace(/\\/g, '/');
const list = (d: string): string[] => {
  try {
    return readdirSync(d);
  } catch {
    return [];
  }
};
const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** Parses one .toc (## metadata, then the files it loads). */
export function parseToc(text: string, toc: string, folder: string): TocFile {
  const meta: Record<string, string> = {};
  const files: TocFile['files'] = [];
  text.replace(/^﻿/, '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const m = /^##\s*([^:]+?)\s*:\s*(.*)$/.exec(line);
    if (m) {
      meta[m[1]] = m[2].trim();
      return;
    }
    if (line.startsWith('#')) return;
    files.push({ path: line.replace(/\\/g, '/'), line: i + 1 });
  });
  const name = basename(toc).replace(/(_(Mainline|Classic|Vanilla|TBC|BCC|Wrath|WOTLKC|Cata|Mists|Standard))?\.toc$/i, '');
  return { toc, folder, name, meta, files };
}

/** The addon .toc files of a workspace (at the top and one folder down). */
export function findTocs(dir: string): TocFile[] {
  const out: TocFile[] = [];
  const look = (d: string) => {
    for (const n of list(d).filter((x) => /\.toc$/i.test(x)).sort()) {
      const f = join(d, n);
      try {
        out.push(parseToc(readFileSync(f, 'utf8').slice(0, 200_000), rel(dir, f), rel(dir, d)));
      } catch {
        /* unreadable: left out */
      }
    }
  };
  look(dir);
  for (const n of list(dir)) if (!n.startsWith('.') && n !== 'node_modules' && isDir(join(dir, n))) look(join(dir, n));
  return out;
}

/** The WoW API names an addon reads (luacheck's --read-globals; a .luacheckrc of the project wins). */
export const WOW_READ_GLOBALS = [
  'CreateFrame', 'UIParent', 'WorldFrame', 'GameTooltip', 'DEFAULT_CHAT_FRAME', 'SlashCmdList', 'C_Timer', 'C_AddOns', 'C_ChatInfo', 'C_Map', 'C_Item', 'C_Spell', 'C_Container',
  'GetTime', 'GetServerTime', 'GetRealmName', 'GetLocale', 'GetBuildInfo', 'GetAddOnMetadata', 'UnitName', 'UnitClass', 'UnitLevel', 'UnitGUID', 'UnitExists', 'UnitIsPlayer', 'UnitHealth', 'UnitHealthMax',
  'IsInGroup', 'IsInRaid', 'IsInGuild', 'GetNumGroupMembers', 'InCombatLockdown', 'hooksecurefunc', 'issecurevariable', 'SendChatMessage', 'PlaySound', 'SOUNDKIT', 'StaticPopupDialogs', 'StaticPopup_Show',
  'wipe', 'strsplit', 'strjoin', 'strtrim', 'strmatch', 'tinsert', 'tremove', 'tContains', 'format', 'date', 'time', 'debugstack', 'geterrorhandler', 'Settings', 'InterfaceOptions_AddCategory', 'LibStub',
];

const KEYWORDS = new Set(['and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return', 'then', 'true', 'until', 'while', 'goto']);

/** The .toc checks (no tools needed). */
export function tocFindings(dir: string, t: TocFile): Finding[] {
  const out: Finding[] = [];
  const add = (line: number, level: Finding['level'], code: string, message: string) => out.push({ file: t.toc, line, level, code, message });
  const iface = t.meta.Interface;
  if (!iface) add(1, 'error', 'toc-interface', 'The .toc has no "## Interface:" line, so WoW calls the addon out of date.');
  else if (!/^\d{5,6}(\s*,\s*\d{5,6})*$/.test(iface)) add(1, 'error', 'toc-interface', `"## Interface: ${iface}" is not a game version number like 110205.`);
  if (!t.meta.Title) add(1, 'warning', 'toc-title', 'The .toc has no "## Title:", so the addon list shows the folder name.');
  if (t.folder && basename(t.folder) !== t.name) add(1, 'warning', 'toc-folder', `The folder "${basename(t.folder)}" and the .toc "${t.name}" differ: WoW only loads an addon whose folder and .toc have the same name.`);
  for (const v of (t.meta.SavedVariables ?? '').split(',').concat((t.meta.SavedVariablesPerCharacter ?? '').split(',')).map((s) => s.trim()).filter(Boolean)) {
    if (!/^[A-Za-z_]\w*$/.test(v)) add(1, 'error', 'toc-savedvars', `"${v}" is not a valid name for saved variables.`);
  }
  const base = join(dir, t.folder);
  const loaded = new Set<string>();
  for (const f of t.files) {
    const p = join(base, f.path);
    loaded.add(f.path.toLowerCase());
    const names = list(dirname(p));
    if (names.includes(basename(p))) continue;
    // Also on Windows and macOS, whose disks ignore the case: WoW on a Mac does not.
    const near = names.find((n) => n.toLowerCase() === basename(p).toLowerCase());
    if (near) add(f.line, 'warning', 'toc-case', `"${f.path}" is "${near}" on disk: the letters' case differs (fine on Windows, not on a Mac).`);
    else add(f.line, 'error', 'toc-missing', `"${f.path}" is in the .toc but not in the folder.`);
  }
  const walk = (d: string, depth: number) => {
    for (const n of list(d)) {
      const p = join(d, n);
      if (n.startsWith('.') || ['tests', 'spec', 'node_modules', 'Libs', 'libs'].includes(n)) continue;
      if (isDir(p) && depth < 3) walk(p, depth + 1);
      else if (/\.lua$/i.test(n) && !loaded.has(rel(base, p).toLowerCase())) add(1, 'warning', 'toc-unloaded', `${rel(base, p)} is never loaded: it is not in ${basename(t.toc)}.`);
    }
  };
  walk(base, 0);
  return out;
}

/** Her own light Lua checks when luacheck isn't installed: globals an addon leaks by accident. */
export function lightLuaFindings(text: string, file: string, allowed: Set<string>): Finding[] {
  const out: Finding[] = [];
  let depth = 0;
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/--.*$/, '');
    if (depth === 0) {
      const fn = /^\s*function\s+([A-Za-z_]\w*)\s*\(/.exec(line);
      if (fn && !allowed.has(fn[1])) out.push({ file, line: i + 1, level: 'warning', code: 'global-function', message: `function ${fn[1]} is global: make it local or put it on the addon's table.` });
      const set = /^([A-Za-z_]\w*)\s*=[^=]/.exec(line);
      if (set && !KEYWORDS.has(set[1]) && !allowed.has(set[1]) && !/^SLASH_\w+\d$/.test(set[1])) out.push({ file, line: i + 1, level: 'warning', code: 'global-set', message: `${set[1]} is set as a global: add "local", or list it under SavedVariables.` });
    }
    // A rough block depth, so only top-level lines count (strings are left out first).
    const words = line.replace(/(["'])(?:\\.|(?!\1).)*\1/g, '').match(/\b(function|do|if|repeat|end|until)\b/g) ?? [];
    for (const w of words) {
      if (w === 'end' || w === 'until') depth = Math.max(0, depth - 1);
      else depth++;
    }
  });
  return out;
}

/** luacheck's plain lines: path:line:col: (W111) message. */
export function parseLuacheck(out: string, root: string): Finding[] {
  const res: Finding[] = [];
  for (const l of out.split(/\r?\n/)) {
    const m = /^(.+?):(\d+):(\d+)(?:-\d+)?: \(([EW])(\d+)\) (.*)$/.exec(l.trim());
    if (!m) continue;
    const file = m[1].startsWith(root) ? rel(root, m[1]) : m[1].replace(/\\/g, '/');
    res.push({ file, line: Number(m[2]), level: m[4] === 'E' ? 'error' : 'warning', code: `${m[4]}${m[5]}`, message: m[6] });
  }
  return res;
}

/** luac -p's errors: luac: path:line: message. */
export function parseLuac(out: string, root: string): Finding[] {
  const res: Finding[] = [];
  for (const l of out.split(/\r?\n/)) {
    const m = /^(?:luac[\w.]*:\s*)?(.+?\.lua):(\d+): (.*)$/.exec(l.trim());
    if (m) res.push({ file: m[1].startsWith(root) ? rel(root, m[1]) : m[1].replace(/\\/g, '/'), line: Number(m[2]), level: 'error', code: 'syntax', message: m[3] });
  }
  return res;
}

const luaFiles = (dir: string, t: TocFile[]): string[] => {
  const out = new Set<string>();
  for (const x of t) for (const f of x.files) if (/\.lua$/i.test(f.path) && existsSync(join(dir, x.folder, f.path))) out.add(join(dir, x.folder, f.path));
  return [...out];
};

export interface LintResult {
  tool: 'luacheck' | 'luac' | 'light';
  addons: { name: string; toc: string; interface?: string; title?: string; files: number }[];
  findings: Finding[];
  errors: number;
  warnings: number;
  /** How to get the full lint when it was not there. */
  hint?: string;
}

/** The lint of the project's addons (capped and time-limited when a tool runs). */
export async function lintAddon(app: AppContext, p: Project, dir: string): Promise<LintResult> {
  const tocs = findTocs(dir);
  if (!tocs.length) throw new LangError('This project has no WoW addon (.toc file) at the top or one folder down.', 409);
  const l = langLimits(app.settings.get());
  const findings: Finding[] = tocs.flatMap((t) => tocFindings(dir, t));
  const files = luaFiles(dir, tocs);
  const saved = new Set(tocs.flatMap((t) => `${t.meta.SavedVariables ?? ''},${t.meta.SavedVariablesPerCharacter ?? ''}`.split(',').map((s) => s.trim()).filter(Boolean)));
  const luacheck = firstOnPath('luacheck');
  const luac = firstOnPath('luac5.1', 'luac', 'luac5.4');
  let tool: LintResult['tool'] = 'light';
  const opts = { cwd: dir, cores: l.cores, timeoutMs: l.buildMinutes * 60_000, maxBytes: 400_000 };
  if (luacheck && files.length) {
    tool = 'luacheck';
    const rc = existsSync(join(dir, '.luacheckrc')) || tocs.some((t) => existsSync(join(dir, t.folder, '.luacheckrc')));
    const slash = new Set<string>();
    for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/\b(SLASH_\w+\d)\s*=/g)) slash.add(m[1]);
    const args = ['--formatter', 'plain', '--codes', '--no-color', ...(rc ? [] : ['--std', 'lua51', '--globals', ...saved, ...slash, 'SlashCmdList', '--read-globals', ...WOW_READ_GLOBALS]), '--', ...files.map((f) => rel(dir, f))];
    const r = await langDeps.exec(luacheck, args, opts);
    const stop = stoppedLine(r, l.buildMinutes);
    if (stop) throw new LangError(stop, 504);
    findings.push(...parseLuacheck(r.out, dir));
  } else if (luac && files.length) {
    tool = 'luac';
    const r = await langDeps.exec(luac, ['-p', ...files.map((f) => rel(dir, f))], opts);
    const stop = stoppedLine(r, l.buildMinutes);
    if (stop) throw new LangError(stop, 504);
    findings.push(...parseLuac(r.out, dir));
  }
  if (tool !== 'luacheck') for (const f of files) findings.push(...lightLuaFindings(readFileSync(f, 'utf8'), rel(dir, f), new Set([...saved, 'SlashCmdList'])));
  const errors = findings.filter((f) => f.level === 'error').length;
  const result: LintResult = {
    tool,
    addons: tocs.map((t) => ({ name: t.name, toc: t.toc, ...(t.meta.Interface ? { interface: t.meta.Interface } : {}), ...(t.meta.Title ? { title: t.meta.Title } : {}), files: t.files.length })),
    findings: findings.slice(0, 300),
    errors,
    warnings: findings.length - errors,
    ...(tool === 'luacheck' ? {} : { hint: 'For the full lint install luacheck: sudo apt install lua5.1 luarocks && sudo luarocks install luacheck (Windows: luarocks install luacheck).' }),
  };
  saveLastRun(app, p.id, { kind: 'wow-lint', ok: errors === 0, at: app.now().toISOString(), line: `${tool}: ${errors} errors, ${result.warnings} warnings`, data: { ...result, findings: result.findings.slice(0, 60) } });
  return result;
}

export interface TestResult {
  runner: 'busted' | 'lua';
  passed: number;
  failed: number;
  failures: { name: string; detail?: string }[];
  output: string;
}

/** TAP lines: ok N - name / not ok N - name (with # lines after a failure as its detail). */
export function parseTap(out: string): Omit<TestResult, 'runner' | 'output'> {
  let passed = 0;
  const failures: TestResult['failures'] = [];
  for (const l of out.split(/\r?\n/)) {
    const m = /^(not )?ok \d+\s*-?\s*(.*)$/.exec(l.trim());
    if (m) {
      if (m[1]) failures.push({ name: m[2] });
      else passed++;
      continue;
    }
    const d = /^#\s+(.*)$/.exec(l.trim());
    if (d && failures.length && !failures[failures.length - 1].detail) failures[failures.length - 1].detail = d[1].slice(0, 300);
  }
  return { passed, failed: failures.length, failures: failures.slice(0, 50) };
}

/** The addon's tests: busted with spec/, or tests/run.lua under plain Lua (the starter's harness). */
export async function testAddon(app: AppContext, p: Project, dir: string): Promise<TestResult> {
  const l = langLimits(app.settings.get());
  const tocs = findTocs(dir);
  const roots = ['', ...tocs.map((t) => t.folder)].filter((v, i, a) => a.indexOf(v) === i);
  const busted = firstOnPath('busted');
  const lua = firstOnPath('lua5.1', 'luajit', 'lua', 'lua5.4');
  const specAt = roots.find((r) => isDir(join(dir, r, 'spec')));
  const runAt = roots.find((r) => existsSync(join(dir, r, 'tests', 'run.lua')));
  let runner: TestResult['runner'];
  let r;
  const opts = (cwd: string) => ({ cwd, cores: l.cores, timeoutMs: l.buildMinutes * 60_000, maxBytes: 400_000 });
  if (busted && specAt !== undefined) {
    runner = 'busted';
    r = await langDeps.exec(busted, ['--output=TAP'], opts(join(dir, specAt)));
  } else if (lua && runAt !== undefined) {
    runner = 'lua';
    r = await langDeps.exec(lua, ['tests/run.lua'], opts(join(dir, runAt)));
  } else if (specAt === undefined && runAt === undefined) {
    throw new LangError('This addon has no tests yet (a spec/ folder for busted, or tests/run.lua like the WoW addon starter).', 409);
  } else {
    throw new LangError(`Lua is not installed here, so the tests can't run. Install it: sudo apt install lua5.1${specAt !== undefined ? ' luarocks && sudo luarocks install busted' : ''} (Windows: winget install DEVCOM.Lua).`, 409);
  }
  const stop = stoppedLine(r, l.buildMinutes);
  if (stop) throw new LangError(stop, 504);
  const t = parseTap(r.out);
  if (r.code !== 0 && !t.failed && !t.passed) throw new LangError(`The tests did not run: ${tail(r.out)}`, 502);
  const result: TestResult = { runner, ...t, output: r.out.slice(-4000) };
  saveLastRun(app, p.id, { kind: 'wow-test', ok: t.failed === 0 && r.code === 0, at: app.now().toISOString(), line: `${runner}: ${t.passed} passed, ${t.failed} failed`, data: { passed: t.passed, failed: t.failed, failures: t.failures.slice(0, 20) } });
  return result;
}

// ---------------------------------------------------------------- Godot

export interface GodotPreset {
  name: string;
  platform: string;
  exportPath: string;
}
export interface GodotFacts {
  name: string;
  /** 4 (config_version 5) or 3 (config_version 4). */
  major: 3 | 4;
  presets: GodotPreset[];
}

/** project.godot and export_presets.cfg (undefined: not a Godot project). */
export function godotFacts(dir: string): GodotFacts | undefined {
  let proj: string;
  try {
    proj = readFileSync(join(dir, 'project.godot'), 'utf8');
  } catch {
    return undefined;
  }
  const name = /^config\/name\s*=\s*"([^"]*)"/m.exec(proj)?.[1] || basename(dir);
  const major = Number(/^config_version\s*=\s*(\d+)/m.exec(proj)?.[1] ?? 5) >= 5 ? 4 : 3;
  const presets: GodotPreset[] = [];
  let cfg = '';
  try {
    cfg = readFileSync(join(dir, 'export_presets.cfg'), 'utf8');
  } catch {
    /* no presets yet */
  }
  for (const block of cfg.split(/^\[preset\.\d+\]\s*$/m).slice(1)) {
    const body = block.split(/^\[/m)[0];
    const get = (k: string) => new RegExp(`^${k}\\s*=\\s*"([^"]*)"`, 'm').exec(body)?.[1] ?? '';
    const n = get('name');
    if (n) presets.push({ name: n, platform: get('platform'), exportPath: get('export_path') });
  }
  return { name, major, presets };
}

const EXT: Record<string, string> = { 'Linux/X11': '.x86_64', Linux: '.x86_64', 'Windows Desktop': '.exe', Web: '/index.html', HTML5: '/index.html', Android: '.apk', macOS: '.zip' };

/** The command line of a headless export (Godot 4, or Godot 3's). */
export function godotExportArgs(major: 3 | 4, preset: string, out: string, debug = false): string[] {
  return major === 4 ? ['--headless', '--path', '.', debug ? '--export-debug' : '--export-release', preset, out] : ['--no-window', '--path', '.', debug ? '--export-debug' : '--export', preset, out];
}

export const godotBin = (): string | undefined => firstOnPath('godot', 'godot4', 'godot-headless', 'godot3');

/** Exports one preset headless, in the background (a job), capped and time-limited. */
export function exportGodot(app: AppContext, p: Project, dir: string, presetRaw: string, debug = false): { jobId: number | null; out: string; done: Promise<LastRun> } {
  const f = godotFacts(dir);
  if (!f) throw new LangError('This project has no project.godot, so it is not a Godot project.', 409);
  if (!f.presets.length) throw new LangError('There is no export preset yet. Add one in the Godot editor (Project → Export) or start from the Godot starter, which has Linux, Windows and Web presets.', 409);
  const preset = f.presets.find((x) => x.name === presetRaw) ?? (presetRaw ? undefined : f.presets[0]);
  if (!preset) throw new LangError(`There is no export preset called "${presetRaw}". There are: ${f.presets.map((x) => x.name).join(', ')}.`, 404);
  const bin = godotBin();
  if (!bin) throw new LangError('Godot is not installed here. The Toolchain card has the steps (the Godot binary and its export templates of the same version).', 409);
  const slug = f.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'game';
  const out = (preset.exportPath || `build/${preset.platform.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'export'}/${slug}${EXT[preset.platform] ?? ''}`).replace(/\\/g, '/');
  if (out.startsWith('/') || /^[A-Za-z]:/.test(out) || out.split('/').includes('..')) throw new LangError('The preset exports outside the project. Point its export path inside the project folder.', 400);
  mkdirSync(dirname(join(dir, out)), { recursive: true });
  const l = langLimits(app.settings.get());
  const conv = projectConversation(app, p);
  const job = asJob(app, p, conv, `Godot export: ${preset.name}`, l.buildMinutes * 60_000, async (signal, progress) => {
    const r = await langDeps.exec(bin, godotExportArgs(f.major, preset.name, out, debug), { cwd: dir, cores: l.cores, timeoutMs: l.buildMinutes * 60_000, signal, onLine: progress, maxBytes: 200_000 });
    const stop = stoppedLine(r, l.buildMinutes);
    const templates = /No export template found|export templates? (?:are|is) missing|template file not found/i.test(r.out);
    const made = existsSync(join(dir, out));
    const ok = !stop && r.code === 0 && made;
    const line = stop ?? (templates ? 'Godot has no export templates for this version. Install them (the Godot editor: Editor → Manage Export Templates; or unpack them into ~/.local/share/godot/export_templates/<version>/).' : ok ? `Exported ${preset.name} to ${out}.` : `The export did not finish: ${tail(r.out) || `exit code ${r.code}`}`);
    const size = made ? statSync(join(dir, out)).size : 0;
    saveLastRun(app, p.id, { kind: 'godot-export', ok, at: app.now().toISOString(), line, data: { preset: preset.name, platform: preset.platform, file: out, bytes: size } });
    return { ok, output: line };
  });
  const done = job.done.then((r) => lastRuns(app, p.id)['godot-export'] ?? { kind: 'godot-export', ok: r.ok, at: app.now().toISOString(), line: r.output });
  return { jobId: job.jobId, out, done };
}

/** What the game card shows (no tool runs). */
export function gameView(dir: string | undefined): { wow: { name: string; toc: string; interface?: string; title?: string }[]; godot: (GodotFacts & { installed: boolean }) | null; lua: { luacheck: boolean; luac: boolean; lua: boolean; busted: boolean } } {
  const tocs = dir ? findTocs(dir) : [];
  const g = dir ? godotFacts(dir) : undefined;
  return {
    wow: tocs.map((t) => ({ name: t.name, toc: t.toc, ...(t.meta.Interface ? { interface: t.meta.Interface } : {}), ...(t.meta.Title ? { title: t.meta.Title } : {}) })),
    godot: g ? { ...g, installed: Boolean(godotBin()) } : null,
    lua: { luacheck: Boolean(firstOnPath('luacheck')), luac: Boolean(firstOnPath('luac5.1', 'luac', 'luac5.4')), lua: Boolean(firstOnPath('lua5.1', 'luajit', 'lua', 'lua5.4')), busted: Boolean(firstOnPath('busted')) },
  };
}
