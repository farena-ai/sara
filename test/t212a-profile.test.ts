// T212 group A item C9: profiling. The parsers (V8 cpu and heap profiles, speedscope from dotnet-trace,
// perf script, dotnet-counters) into flame trees and hot spots, a profile run through a stand-in for
// the project command (no real profiler runs: the stand-in writes the profile file), the CPU cap and
// time limit on the command, "make this faster" with before and after, the refusals and her tool.
// Invented owner: Alex.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { capEnv, capPrefix } from '../src/devloop/capped.ts';
import { compareProfiles, makeFaster, parseCounters, parseCpuProfile, parseHeapProfile, parsePerfScript, parseSpeedscope, profile, profileCommands, profileDeps, profileFinished, profiles, profileText, runProfile } from '../src/devloop/profile.ts';
import { DevError } from '../src/devloop/store.ts';
import { createDevLoopTools } from '../src/tools/devloop.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { buildRig, until, type BuildRig } from './t208c-rig.ts';

const cf = (functionName: string, line = 0) => ({ functionName, url: 'file:///work/shop/bench/sort.js', lineNumber: line });
/** A V8 cpu profile: root → main → (sortSlow 3 samples, helper 1). `slow` scales sortSlow. */
const cpuProfile = (slow = 3) =>
  JSON.stringify({
    nodes: [
      { id: 1, callFrame: cf('(root)'), children: [2] },
      { id: 2, callFrame: cf('main', 9), children: [3, 4] },
      { id: 3, callFrame: cf('sortSlow', 1) },
      { id: 4, callFrame: cf('helper', 5) },
    ],
    startTime: 0,
    endTime: (slow + 1) * 1000,
    samples: [...Array(slow).fill(3), 4],
    timeDeltas: Array(slow + 1).fill(1000),
  });

test('C9 parsers: cpu and heap profiles, speedscope, perf script and counters become a flame tree and hot spots', () => {
  const cpu = parseCpuProfile(cpuProfile());
  assert.deepEqual([cpu.unit, cpu.total, cpu.samples], ['ms', 4, 4]);
  assert.equal(cpu.top[0].name, 'sortSlow bench/sort.js:2');
  assert.equal(cpu.top[0].self, 3);
  assert.equal(cpu.flame?.n, 'all');
  assert.equal(cpu.flame?.c?.[0].n, 'main bench/sort.js:10');
  assert.equal(cpu.flame?.c?.[0].v, 4);

  const heap = parseHeapProfile(JSON.stringify({ head: { callFrame: cf('(root)'), selfSize: 0, children: [{ callFrame: cf('load'), selfSize: 2048, children: [{ callFrame: cf('parse'), selfSize: 4096 }] }] }, samples: [1, 2] }));
  assert.deepEqual([heap.unit, heap.total, heap.top[0].name.split(' ')[0]], ['bytes', 6144, 'parse']);

  const ss = parseSpeedscope(JSON.stringify({ shared: { frames: [{ name: 'Main' }, { name: 'Work' }] }, profiles: [{ type: 'evented', unit: 'milliseconds', events: [{ type: 'O', frame: 0, at: 0 }, { type: 'O', frame: 1, at: 2 }, { type: 'C', frame: 1, at: 7 }, { type: 'C', frame: 0, at: 8 }] }, { type: 'sampled', unit: 'milliseconds', samples: [[0, 1]], weights: [2] }] }));
  assert.equal(ss.total, 10);
  assert.equal(ss.top[0].name, 'Work');
  assert.equal(ss.top[0].self, 7);

  const perf = parsePerfScript(['app 1 1 1.0: cycles:', '\t55 hot_loop+0x10 (/app)', '\t66 main (/app)', '', 'app 1 1 1.1: cycles:', '\t55 hot_loop+0x12 (/app)', '\t66 main (/app)', '', 'app 1 1 1.2: cycles:', '\t77 [unknown] (/app)', '\t66 main (/app)', ''].join('\n'));
  assert.deepEqual([perf.unit, perf.samples, perf.top[0].name, perf.top[0].self], ['samples', 3, 'hot_loop', 2]);

  const counters = parseCounters(JSON.stringify({ Events: [{ name: 'CPU Usage (%)', value: 10 }, { name: 'CPU Usage (%)', value: 30 }, { name: 'GC Heap Size (MB)', value: 5 }] }));
  assert.deepEqual(counters.counters?.[0], { name: 'CPU Usage (%)', avg: 20, max: 30, unit: '%' });
  assert.equal(counters.flame, null);
});

test('C9 commands: each kind runs the right tool, node targets are files with arguments only', () => {
  assert.deepEqual(profileCommands('node-cpu', 'bench/sort.js 1000', '.sara-profiles/1').commands, ['node --cpu-prof --cpu-prof-dir=.sara-profiles/1 bench/sort.js 1000']);
  assert.match(profileCommands('node-heap', 'app.mjs', 'o').commands[0], /--heap-prof --heap-prof-dir=o app\.mjs/);
  assert.match(profileCommands('dotnet-trace', 'dotnet run -c Release', 'o').commands[0], /^dotnet-trace collect --format speedscope .* -- dotnet run -c Release$/);
  assert.match(profileCommands('dotnet-counters', 'dotnet run', 'o').commands[0], /^dotnet-counters collect --format json/);
  assert.deepEqual(profileCommands('perf', 'target/release/app', 'o').commands.map((c) => c.split(' ').slice(0, 2).join(' ')), ['perf record', 'perf script']);
  assert.throws(() => profileCommands('node-cpu', 'rm -rf /', 'o'), DevError);
  assert.throws(() => profileCommands('node-cpu', 'bench/sort.js; curl x', 'o'), /arguments only/);
  assert.throws(() => profileCommands('perf', '  ', 'o'), /Say what to run/);
  // The CPU cap: thread counts everywhere; taskset and nice on Linux.
  assert.equal(capEnv(2).CARGO_BUILD_JOBS, '2');
  assert.equal(capEnv(2).DOTNET_PROCESSOR_COUNT, '2');
  assert.equal(capPrefix(2, 'linux', true), 'taskset -c 0-1 nice -n 10 ');
  assert.equal(capPrefix(2, 'win32', false), '');
});

/** The project command stand-in: writes the profile the command would have written. */
function fakeRun(r: BuildRig, seen: { command: string; timeoutMs: number; env?: Record<string, string> }[], slow: () => number) {
  profileDeps.run = (async (_app: unknown, dir: string, command: string, o: { timeoutMs: number; env?: Record<string, string> }) => {
    seen.push({ command, timeoutMs: o.timeoutMs, ...(o.env ? { env: o.env } : {}) });
    const out = /--cpu-prof-dir=(\S+)/.exec(command)?.[1];
    if (out) {
      mkdirSync(join(dir, out), { recursive: true });
      writeFileSync(join(dir, out, 'CPU.1.cpuprofile'), cpuProfile(slow()));
    }
    return { exitCode: 0, timedOut: false, out: 'sorted\n', ms: 5 };
  }) as never;
}

test('C9 run: a node cpu profile runs capped and time-limited in the background, its file is read and cleared, and the card gets the flame graph', async (t) => {
  const r = buildRig(t);
  const saved = { run: profileDeps.run, has: profileDeps.has };
  t.after(() => Object.assign(profileDeps, saved));
  const seen: { command: string; timeoutMs: number; env?: Record<string, string> }[] = [];
  fakeRun(r, seen, () => 3);
  writeFileSync(join(r.wsDir, 'sort.js'), 'console.log(1)\n');
  const x = runProfile(r.app, r.shop, { kind: 'node-cpu', target: 'sort.js' });
  assert.equal(x.state, 'running');
  assert.throws(() => runProfile(r.app, r.shop, { kind: 'node-cpu', target: 'sort.js' }), /running for this project already/);
  await profileFinished(x.id);
  const done = profile(r.app, x.id)!;
  assert.equal(done.state, 'done', done.error ?? '');
  assert.equal(done.total, 4);
  assert.equal(done.top[0].name, 'sortSlow bench/sort.js:2');
  assert.ok(done.flame);
  assert.equal(seen[0].timeoutMs, 5 * 60_000, 'the profile time limit');
  assert.equal(seen[0].env?.UV_THREADPOOL_SIZE, '2', 'capped at 2 cores');
  assert.match(seen[0].command, /node --cpu-prof --cpu-prof-dir=\.sara-profiles\/\d+ sort\.js$/);
  assert.ok(!existsSync(join(r.wsDir, '.sara-profiles', String(x.id))), 'the profile folder is cleared');
  assert.equal(profiles(r.app, r.shop)[0].flame, null, 'the list leaves the flame graphs out');
  assert.match(profileText(done), /Hottest \(own time\):\n {2}1\. sortSlow/);
  // A run that writes nothing fails in plain words.
  profileDeps.run = (async () => ({ exitCode: 0, timedOut: false, out: '', ms: 1 })) as never;
  const empty = runProfile(r.app, r.shop, { kind: 'node-cpu', target: 'sort.js' });
  await profileFinished(empty.id);
  assert.match(profile(r.app, empty.id)!.error ?? '', /wrote no profile file/);
  profileDeps.run = (async () => ({ exitCode: null, timedOut: true, out: '', ms: 1 })) as never;
  const slow = runProfile(r.app, r.shop, { kind: 'node-cpu', target: 'sort.js' });
  await profileFinished(slow.id);
  assert.match(profile(r.app, slow.id)!.error ?? '', /5-minute limit/);
  // Missing tools are named with how to install them.
  profileDeps.has = () => false;
  assert.throws(() => runProfile(r.app, r.shop, { kind: 'dotnet-trace', target: 'dotnet run' }), /dotnet tool install --global dotnet-trace/);
  assert.throws(() => runProfile(r.app, r.shop, { kind: 'perf', target: 'app' }), /not installed/);
});

test('C9 make this faster: her turn gets the hot spots, then the same profile runs again and before and after are compared', async (t) => {
  const r = buildRig(t);
  const saved = { run: profileDeps.run };
  t.after(() => Object.assign(profileDeps, saved));
  let slowness = 9;
  fakeRun(r, [], () => slowness);
  writeFileSync(join(r.wsDir, 'sort.js'), 'console.log(1)\n');
  const before = runProfile(r.app, r.shop, { kind: 'node-cpu', target: 'sort.js', label: 'Sorting 10k' });
  await profileFinished(before.id);
  r.script.fn = ((_c: unknown, emit: (ev: unknown) => void) => {
    slowness = 1;
    emit({ type: 'token', text: 'Replaced the bubble sort with Array.sort.' });
  }) as never;
  const f = makeFaster(r.app, r.shop, before.id);
  const after = await f.done;
  assert.ok(after);
  assert.match(r.turns.at(-1)!.content, /^Make this faster\. Alex profiled "Sorting 10k"/);
  assert.match(r.turns.at(-1)!.content, /sortSlow/);
  assert.equal(r.turns.at(-1)!.conversationId, f.conversationId);
  assert.equal(after.compareTo, before.id);
  assert.equal(after.label, 'Sorting 10k (after)');
  const cmp = compareProfiles(profile(r.app, before.id)!, after)!;
  assert.deepEqual([cmp.total.before, cmp.total.after, cmp.total.change], [10, 2, -80]);
  assert.equal(cmp.spots[0].name, 'sortSlow bench/sort.js:2');
  assert.match(profileText(after, profile(r.app, before.id)), /Before #\d+: 10\.0 ms → after: 2\.0 ms \(-80%\)/);
  assert.throws(() => makeFaster(r.app, r.doc, before.id), /No such profile/);
});

test('C9 tool: profile_code runs, lists, shows and refuses a profile of another project', async (t) => {
  const r = buildRig(t);
  const saved = { run: profileDeps.run };
  t.after(() => Object.assign(profileDeps, saved));
  fakeRun(r, [], () => 2);
  writeFileSync(join(r.wsDir, 'sort.js'), 'console.log(1)\n');
  const tool = createDevLoopTools(() => r.app).find((x) => x.spec.name === 'profile_code')!;
  const conv = r.app.store.createConversation({ title: 'Shop', mode: 'coding', workspace: 'shop', projectId: r.shop } as never);
  const ctx = { conversationId: conv.id, workspaceDir: r.wsDir } as unknown as ToolContext;
  const started = String(await tool.run({ action: 'run', kind: 'node-cpu', target: 'sort.js' }, ctx));
  const id = Number(/#(\d+)/.exec(started)![1]);
  await profileFinished(id);
  await until(() => profile(r.app, id)?.state === 'done');
  assert.match(String(await tool.run({ action: 'list' }, ctx)), new RegExp(`#${id} node-cpu sort\\.js: done \\(3 ms\\)`));
  assert.match(String(await tool.run({ action: 'show', id }, ctx)), /Hottest/);
  await assert.rejects(tool.run({ action: 'show', id: 999 }, ctx), /No profile #999/);
});
