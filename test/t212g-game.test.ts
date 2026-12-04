// T212 group G (C18): WoW addons (the .toc checks, the Lua lint with luacheck, luac or her light checks,
// the TAP tests) and Godot (its facts, the headless export as a capped job). No real Lua, luacheck or
// Godot runs: `langDeps` is swapped for stand-ins that record the command lines. Invented owner: Alex.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { exportGodot, findTocs, gameView, godotExportArgs, godotFacts, lightLuaFindings, lintAddon, parseLuac, parseLuacheck, parseTap, parseToc, testAddon, tocFindings } from '../src/langs/game.ts';
import { langDeps, type CappedOpts, type CappedRun } from '../src/langs/run.ts';
import { lastRuns } from '../src/langs/store.ts';
import { LangError } from '../src/langs/store.ts';
import { platformProject } from '../src/platform/common.ts';
import { copyStarter } from '../src/starters.ts';
import { buildRig } from './t208c-rig.ts';

type Call = { cmd: string; args: string[]; o: CappedOpts };
/** Stand-ins for the programs: `bins` are "on the PATH"; `answer` gives each run's result. */
function fakeDeps(t: { after: (fn: () => void) => void }, bins: string[], answer: (c: Call) => Partial<CappedRun> | Promise<Partial<CappedRun>> = () => ({})) {
  const saved = { ...langDeps };
  const calls: Call[] = [];
  langDeps.which = (b) => (bins.includes(b) ? `/usr/bin/${b}` : undefined);
  langDeps.exec = async (cmd, args, o) => {
    const c = { cmd, args, o };
    calls.push(c);
    return { code: 0, out: '', ...(await answer(c)) };
  };
  t.after(() => Object.assign(langDeps, saved));
  return calls;
}

test('C18 .toc: parsed, and the checks find a missing file, a case slip, an unloaded file, bad saved variables and a folder mismatch', (t) => {
  const r = buildRig(t, { git: false });
  const toc = parseToc('## Interface: 110205\n## Title: Bags\n## SavedVariables: BagsDB, 9bad\n# a comment\nCore.lua\nui\\Frame.lua\nGone.lua\n', 'Bags/Bags.toc', 'Bags');
  assert.equal(toc.name, 'Bags');
  assert.equal(toc.meta.Interface, '110205');
  assert.deepEqual(toc.files.map((f) => f.path), ['Core.lua', 'ui/Frame.lua', 'Gone.lua']);
  assert.equal(parseToc('', 'X_Mainline.toc', '').name, 'X');
  const d = join(r.wsDir, 'Bags');
  mkdirSync(join(d, 'ui'), { recursive: true });
  writeFileSync(join(d, 'Bags.toc'), '## Interface: 110205\n## Title: Bags\n## SavedVariables: BagsDB, 9bad\nCore.lua\nui\\Frame.lua\nGone.lua\n');
  writeFileSync(join(d, 'Core.lua'), 'local _, ns = ...\n');
  writeFileSync(join(d, 'ui', 'frame.lua'), 'local f = 1\n');
  writeFileSync(join(d, 'Extra.lua'), 'local x = 1\n');
  const [found] = findTocs(r.wsDir);
  assert.equal(found.toc, 'Bags/Bags.toc');
  const codes = tocFindings(r.wsDir, found).map((f) => f.code).sort();
  // ui\Frame.lua is ui/frame.lua on disk (case), which is then also never loaded by that exact name.
  assert.ok(codes.includes('toc-savedvars'));
  assert.ok(codes.includes('toc-missing'));
  assert.ok(codes.includes('toc-case'));
  assert.ok(codes.includes('toc-unloaded'));
  writeFileSync(join(r.wsDir, 'Other.toc'), '## Title: x\n');
  const top = findTocs(r.wsDir).find((x) => x.toc === 'Other.toc')!;
  const tc = tocFindings(r.wsDir, top).map((f) => f.code);
  assert.ok(tc.includes('toc-interface'), 'no Interface line');
});

test('C18 Lua: the light checks find leaked globals at the top level only; luacheck, luac and TAP output are read', () => {
  const text = 'local addon, ns = ...\nfunction Leak() end\nCounter = 0\nlocal function ok() inner = 1 end\nBagsDB = BagsDB or {}\nif x then\n  y = 2\nend\n';
  const f = lightLuaFindings(text, 'Core.lua', new Set(['BagsDB']));
  assert.deepEqual(f.map((x) => [x.line, x.code]), [[2, 'global-function'], [3, 'global-set']]);
  const lc = parseLuacheck('Bags/Core.lua:3:1: (W111) setting non-standard global variable Counter\nBags/Core.lua:9:5: (E011) expected expression near end\nChecking ... 2 warnings\n', '/ws');
  assert.deepEqual(lc.map((x) => [x.file, x.line, x.level]), [['Bags/Core.lua', 3, 'warning'], ['Bags/Core.lua', 9, 'error']]);
  const lp = parseLuac('luac: Bags/Core.lua:7: unexpected symbol near \'=\'\n', '/ws');
  assert.deepEqual(lp.map((x) => [x.file, x.line, x.level]), [['Bags/Core.lua', 7, 'error']]);
  const tap = parseTap('ok 1 - adds\nnot ok 2 - removes\n# expected 1, got 2\nok 3 - saves\n1..3\n');
  assert.deepEqual([tap.passed, tap.failed, tap.failures[0].name, tap.failures[0].detail], [2, 1, 'removes', 'expected 1, got 2']);
});

test('C18 WoW starter: copies with the .toc renamed; the lint uses luacheck (capped) or falls back; the tests run under Lua', async (t) => {
  const r = buildRig(t, { git: false });
  const p = platformProject(r.app, r.shop);
  copyStarter(r.wsDir, 'wow-addon', 'AlexBags');
  const d = join(r.wsDir, 'AlexBags');
  assert.ok(existsSync(join(d, 'AlexBags.toc')), 'the .toc is named after the project');
  assert.match(readFileSync(join(d, 'AlexBags.toc'), 'utf8'), /## SavedVariables: AlexBagsDB/);
  assert.match(readFileSync(join(d, 'tests', 'run.lua'), 'utf8'), /local toc = "AlexBags\.toc"/);
  assert.match(readFileSync(join(d, '.luacheckrc'), 'utf8'), /"AlexBagsDB"/);
  // No tool: her light checks; the starter is clean.
  fakeDeps(t, []);
  const light = await lintAddon(r.app, p, r.wsDir);
  assert.equal(light.tool, 'light');
  assert.equal(light.errors, 0, JSON.stringify(light.findings));
  assert.equal(light.addons[0].name, 'AlexBags');
  assert.match(light.hint ?? '', /luacheck/);
  // luacheck: its output read, the project's .luacheckrc honoured (no --std from her), capped.
  r.app.settings.update({ langs: { cores: 1, buildMinutes: 3 } } as never);
  const calls = fakeDeps(t, ['luacheck', 'lua'], (c) => (c.cmd.endsWith('luacheck') ? { code: 1, out: 'AlexBags/Core.lua:4:1: (W111) setting non-standard global variable Oops\n' } : { code: 0, out: 'ok 1 - counts\nok 2 - slash command\n1..2\n' }));
  const lint = await lintAddon(r.app, p, r.wsDir);
  assert.equal(lint.tool, 'luacheck');
  assert.ok(lint.findings.some((f) => f.message.includes('Oops')));
  const lc = calls.find((c) => c.cmd.endsWith('luacheck'))!;
  assert.equal(lc.o.cores, 1);
  assert.equal(lc.o.timeoutMs, 3 * 60_000);
  assert.ok(!lc.args.includes('--std'), 'the project has a .luacheckrc');
  assert.ok(lc.args.includes('AlexBags/Core.lua'));
  const res = await testAddon(r.app, p, r.wsDir);
  assert.deepEqual([res.runner, res.passed, res.failed], ['lua', 2, 0]);
  const run = calls.find((c) => c.cmd.endsWith('lua'))!;
  assert.deepEqual(run.args, ['tests/run.lua']);
  assert.equal(run.o.cwd, d);
  const last = lastRuns(r.app, r.shop);
  assert.match(last['wow-lint'].line, /^luacheck: 0 errors, 1 warnings/);
  assert.equal(last['wow-test'].ok, true);
  // A run stopped by the limit says so.
  fakeDeps(t, ['lua'], () => ({ code: null, stoppedBy: 'time' }));
  await assert.rejects(testAddon(r.app, p, r.wsDir), /longer than the 3-minute limit/);
  // No Lua: a plain reason.
  fakeDeps(t, []);
  await assert.rejects(testAddon(r.app, p, r.wsDir), /Lua is not installed here/);
});

test('C18 Godot: facts and presets, the export as a capped headless job; outside paths and missing templates say so', async (t) => {
  const r = buildRig(t, { git: false });
  const p = platformProject(r.app, r.shop);
  assert.deepEqual(godotExportArgs(4, 'Linux', 'build/linux/g.x86_64'), ['--headless', '--path', '.', '--export-release', 'Linux', 'build/linux/g.x86_64']);
  assert.deepEqual(godotExportArgs(3, 'Web', 'build/web/index.html', true), ['--no-window', '--path', '.', '--export-debug', 'Web', 'build/web/index.html']);
  assert.equal(godotFacts(r.wsDir), undefined);
  copyStarter(r.wsDir, 'godot-game', 'alex-game');
  const d = join(r.wsDir, 'alex-game');
  const f = godotFacts(d)!;
  assert.equal(f.major, 4);
  assert.deepEqual(f.presets.map((x) => x.name), ['Linux', 'Windows Desktop', 'Web']);
  assert.equal(f.presets[0].exportPath, 'build/linux/alex-game.x86_64');
  // Not installed: a plain reason.
  fakeDeps(t, []);
  assert.throws(() => exportGodot(r.app, p, d, 'Linux'), /Godot is not installed here/);
  assert.equal(gameView(d).godot?.installed, false);
  // Installed: runs headless, capped, and writes the file.
  const calls = fakeDeps(t, ['godot'], (c) => {
    const out = join(c.o.cwd, c.args[c.args.length - 1]);
    writeFileSync(out, 'ELF');
    return { code: 0, out: 'savepack: done' };
  });
  const job = exportGodot(r.app, p, d, 'Linux');
  assert.equal(job.out, 'build/linux/alex-game.x86_64');
  const last = await job.done;
  assert.equal(last.ok, true, last.line);
  assert.match(last.line, /Exported Linux to build\/linux\/alex-game\.x86_64/);
  assert.equal(calls[0].args[0], '--headless');
  assert.equal(calls[0].o.cores, 2);
  assert.equal(calls[0].o.timeoutMs, 15 * 60_000);
  // Missing templates: her plain line.
  fakeDeps(t, ['godot'], () => ({ code: 1, out: 'ERROR: No export template found at the expected path' }));
  const bad = await exportGodot(r.app, p, d, 'Web').done;
  assert.equal(bad.ok, false);
  assert.match(bad.line, /no export templates/);
  // An unknown preset and a path outside the project are refused.
  assert.throws(() => exportGodot(r.app, p, d, 'Switch'), (e: unknown) => e instanceof LangError && e.status === 404);
  writeFileSync(join(d, 'export_presets.cfg'), '[preset.0]\n\nname="Linux"\nplatform="Linux"\nexport_path="../../outside/game"\n');
  assert.throws(() => exportGodot(r.app, p, d, 'Linux'), /outside the project/);
});
