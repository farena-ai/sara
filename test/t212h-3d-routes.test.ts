// T212 H I11 (docs/VISUAL.md) and the routes and tools of the whole group. Blender runs as a stand-in
// (the real one never starts here): only where it is installed, at most 2 cores, a time limit, a fixed
// script reading a JSON spec, the model and pictures into the Library; "Send to Blender" through a
// connected Blender tool server; image to 3D only on the GPU host (kind 3d) with the connect state
// without one. Routes: the owner gets them, household members 403, the demo 404.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { FEATURES } from '../src/features/index.ts';
import { LibraryStore } from '../src/library/store.ts';
import { createVisualTools } from '../src/tools/visual.ts';
import { waitVisualJob } from '../src/visual/jobs.ts';
import { pngOf } from '../src/visual/pixels.ts';
import { BLENDER_SCRIPT, blenderDeps, blenderJob, blenderError, cleanParts, fillImageWorkflow, hunyuanWorkflow, imageTo3d, liveScript, PROPS, sendToBlender, threeDStatus } from '../src/visual/three-d.ts';
import { routeServer } from './helpers/route.ts';
import { fakeComfy, fakeGate, infoFor, noGpu, scene, visualApp } from './t212h-rig.ts';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const GLB = Buffer.concat([Buffer.from('glTF', 'latin1'), Buffer.from([2, 0, 0, 0]), Buffer.alloc(200, 1)]);

function fakeBlender(t: { after: (fn: () => void) => void }, o: { fail?: string; slow?: boolean } = {}) {
  const saved = { ...blenderDeps };
  const runs: { args: string[]; timeoutMs: number; spec: Any; script: string }[] = [];
  blenderDeps.find = () => 'C:/Program Files/Blender Foundation/Blender 4.2/blender.exe';
  blenderDeps.run = async (_bin, args, opts) => {
    const at = args.indexOf('--');
    const spec = JSON.parse(readFileSync(args[at + 1], 'utf8'));
    runs.push({ args, timeoutMs: opts.timeoutMs, spec, script: readFileSync(args[args.indexOf('--python') + 1], 'utf8') });
    if (o.slow) return { code: null, out: '', stoppedBy: 'time' };
    if (o.fail) return { code: 1, out: `Blender 4.2\nTraceback (most recent call last):\n  File "make.py"\nRuntimeError: ${o.fail}\n` };
    const out = args[at + 2];
    for (let i = 1; i <= spec.angles; i++) writeFileSync(join(out, `view-${i}.png`), pngOf(scene(32, 32, { seed: i })));
    if (spec.kind === 'model') writeFileSync(join(out, 'model.glb'), GLB);
    writeFileSync(join(out, 'scene.blend'), Buffer.from('BLENDER-v402'));
    return { code: 0, out: 'SARA_RESULT {}' };
  };
  t.after(() => Object.assign(blenderDeps, saved));
  return runs;
}

test('t212h 3D: a ready prop in Blender: capped and time-limited, a fixed script with a JSON spec, files in the Library', async (t) => {
  const { app } = visualApp(t);
  const runs = fakeBlender(t);
  app.settings.update({ visual: { blenderMinutes: 3 } } as never);
  const j = blenderJob(app as Any, { kind: 'model', prop: 'crate', angles: 2 });
  const done = await waitVisualJob(app as Any, j.id, 10_000);
  assert.equal(done.status, 'done', done.error);
  const r = runs[0];
  assert.deepEqual(r.args.slice(0, 5), ['-b', '--factory-startup', '-noaudio', '-t', '2']);
  assert.equal(r.timeoutMs, 3 * 60_000);
  assert.equal(r.script, BLENDER_SCRIPT, 'always the same script: nothing from the request runs as code');
  assert.equal(r.spec.kind, 'model');
  assert.equal(r.spec.parts.length, PROPS.crate.parts.length);
  assert.match(BLENDER_SCRIPT, /r\.threads = 2/);
  assert.match(BLENDER_SCRIPT, /scene\.cycles\.device = 'CPU'/);
  const names = done.made.map((id) => (app as Any).library.get(id).name).sort();
  assert.deepEqual(names, ['Wooden crate view 1.png', 'Wooden crate view 2.png', 'Wooden crate.blend', 'Wooden crate.glb']);
  // Parts are checked: unknown shapes dropped, sizes kept in range, text cleaned.
  const parts = cleanParts([{ shape: 'cube', size: [1, 1, 1e9], at: [0, 0, 0], colour: 'red' }, { shape: 'import os', size: [1, 1, 1], at: [0, 0, 0], colour: '#ffffff' }, { shape: 'text', text: "Hi'); import os; ('", size: [1, 1, 1], at: [0, 0, 0], colour: '#000000' }]);
  assert.equal(parts.length, 2);
  assert.equal(parts[0].size[2], 100);
  assert.equal(parts[0].colour, '#b0b0b0');
  assert.ok(!/[();]/.test(parts[1].text!));
  assert.throws(() => blenderJob(app as Any, { kind: 'model', prop: 'spaceship' }), /no ready prop/);
  assert.throws(() => blenderJob(app as Any, { kind: 'render' }), /Pick a 3D file/);
});

test('t212h 3D: a render of a Library model; Blender errors and the time limit are said plainly; not installed = 409', async (t) => {
  const { app } = visualApp(t);
  const runs = fakeBlender(t);
  const model = (app as Any).library.add({ name: 'chair.glb', bytes: GLB, keep: true, learn: false });
  const j = blenderJob(app as Any, { kind: 'product', libraryId: model.id, angles: 1, backdrop: '#123456' });
  const done = await waitVisualJob(app as Any, j.id, 10_000);
  assert.equal(done.status, 'done', done.error);
  assert.equal(runs[0].spec.kind, 'product');
  assert.equal(runs[0].spec.backdrop, '#123456');
  assert.match(runs[0].spec.model, /model\.glb$/);
  assert.equal(done.made.length, 2, 'one picture and the scene');
  const pic = (app as Any).library.add({ name: 'photo.png', bytes: pngOf(scene(8, 8)), keep: true, learn: false });
  assert.throws(() => blenderJob(app as Any, { kind: 'render', libraryId: pic.id }), /not a 3D model/);
  // Blender says why it failed.
  Object.assign(blenderDeps, { run: async () => ({ code: 1, out: 'Traceback (most recent call last):\nRuntimeError: Error: File format is not supported' }) });
  const bad = await waitVisualJob(app as Any, blenderJob(app as Any, { kind: 'model', prop: 'coin' }).id, 10_000);
  assert.equal(bad.status, 'failed');
  assert.match(bad.error!, /File format is not supported/);
  Object.assign(blenderDeps, { run: async () => ({ code: null, out: '', stoppedBy: 'time' }) });
  const slow = await waitVisualJob(app as Any, blenderJob(app as Any, { kind: 'model', prop: 'coin' }).id, 10_000);
  assert.match(slow.error!, /longer than 5 minutes/);
  assert.equal(blenderError('a\nb\nValueError: bad thing'), 'ValueError: bad thing');
  blenderDeps.find = () => undefined;
  assert.throws(() => blenderJob(app as Any, { kind: 'model', prop: 'coin' }), (e: Any) => e.status === 409 && /not installed/.test(e.message));
  assert.equal(threeDStatus(app as Any).blender.found, false);
});

test('t212h 3D: "Send to Blender" goes through a connected Blender tool server with a script of the parts', async (t) => {
  const { app } = visualApp(t);
  await assert.rejects(() => sendToBlender(app as Any, { prop: 'barrel' }), /No Blender tool server/);
  const calls: Any[] = [];
  app.settings.update({ mcpServers: [{ name: 'blender' }] } as never);
  (app as Any).mcp = { get: () => ({ status: 'ready', tools: [{ name: 'execute_blender_code' }], callTool: async (name: string, args: Any) => (calls.push({ name, args }), 'made 4 parts in Barrel') }) };
  assert.equal(threeDStatus(app as Any).mcp, 'blender');
  const said = await sendToBlender(app as Any, { prop: 'barrel' });
  assert.equal(said, 'made 4 parts in Barrel');
  assert.equal(calls[0].name, 'execute_blender_code');
  assert.match(calls[0].args.code, /^import bpy, json, math/);
  assert.match(liveScript(PROPS.coin.parts, 'Coin'), /json\.loads/, 'the parts go in as data');
});

test('t212h 3D: image to 3D only on the GPU host (kind 3d), the connect state without one, the mesh into the Library', async (t) => {
  const { app } = visualApp(t);
  const pic = (app as Any).library.add({ name: 'sword.png', bytes: pngOf(scene(64, 64, { seed: 12 })), keep: true, learn: false });
  const none = await imageTo3d(app as Any, { libraryId: pic.id }, { gpu: noGpu });
  assert.equal((none as Any).gpu.state, 'connect');
  const info = infoFor(hunyuanWorkflow('x', 'y', 1) as Any, { ckpt_name: ['hunyuan3d-dit-v2-mini.safetensors'] });
  const c = await fakeComfy(t, info, [{ key: '3d', filename: 'prop_00001_.glb', body: GLB }]);
  const gate = fakeGate(c.url);
  const j = await imageTo3d(app as Any, { libraryId: pic.id }, { gpu: gate, sleep: async () => undefined, pollMs: 1 });
  const done = await waitVisualJob(app as Any, (j as Any).id, 10_000);
  assert.equal(done.status, 'done', done.error);
  assert.equal(gate.specs[0].kind, '3d');
  assert.equal(gate.specs[0].source, 'to3d');
  assert.equal(c.st.prompts[0]['1'].inputs.ckpt_name, 'hunyuan3d-dit-v2-mini.safetensors');
  assert.deepEqual(c.st.views, ['prop_00001_.glb']);
  const doc = (app as Any).library.get(done.made[0]);
  assert.equal(doc.name, 'sword.glb');
  assert.deepEqual((app as Any).library.file(doc), GLB);
  // His own workflow: the picture goes into its Load Image node.
  const own = fillImageWorkflow({ '5': { class_type: 'LoadImage', inputs: { image: 'old.png' } } } as Any, 'sara-3d/new.png');
  assert.equal((own as Any)['5'].inputs.image, 'sara-3d/new.png');
  assert.throws(() => fillImageWorkflow({ '1': { class_type: 'KSampler', inputs: {} } } as Any, 'x'), /no Load Image/);
  await assert.rejects(() => imageTo3d(app as Any, { libraryId: 9999 }, { gpu: gate }), /Pick a picture/);
});

test('t212h routes: the owner gets the visual tools; household members 403; the demo 404', async (t) => {
  const s = await routeServer(t, { setup: (app) => ((app as Any).library = new LibraryStore(app.store.db, app.dataDir)) });
  const home = await s.call('/visual');
  assert.equal(home.status, 200);
  assert.equal((home.json.prefs as Any).blurLine, 25);
  const prefs = await s.call('/visual/prefs', { method: 'PUT', body: { blurLine: 40, diffPercent: 999, checkAfterBuild: false } });
  assert.deepEqual(prefs.json.prefs, { blurLine: 40, checkAfterBuild: false, diffPercent: 50, blenderMinutes: 5 });
  assert.ok(((await s.call('/visual/print')).json.presets as Any[]).length >= 10);
  const chk = await s.call('/visual/print/check', { method: 'POST', body: { preset: 'card-eu' } });
  assert.equal((chk.json.check as Any).verdict, 'none');
  assert.equal((await s.call('/visual/print/check', { method: 'POST', body: { preset: 'nope' } })).status, 400);
  const chart = await s.call('/visual/chart', { method: 'POST', body: { title: 'Steps', data: 'Mon: 4000\nTue: 6500' } });
  assert.equal(chart.status, 200);
  assert.equal(chart.json.points, 2);
  assert.equal((await s.call('/visual/chart', { method: 'POST', body: { title: 'Nothing' } })).status, 400);
  const photos = await s.call('/visual/photos');
  assert.equal(photos.status, 200);
  assert.equal(photos.json.folder, false);
  assert.equal((await s.call('/visual/photos/fix', { method: 'POST', body: { ids: [] } })).status, 400);
  assert.equal((await s.call('/visual/3d')).status, 200);
  assert.equal((await s.call('/visual/jobs/nope')).status, 404);
  assert.equal((await s.call('/visual/vision/9999')).status, 404);
  const member = await routeServer(t, { mode: 'member' });
  assert.equal((await member.call('/visual')).status, 403);
  assert.equal((await member.call('/visual/chart', { method: 'POST', body: { title: 'x', data: 'a: 1' } })).status, 403);
  const demo = await routeServer(t, { mode: 'demo' });
  assert.ok([403, 404].includes((await demo.call('/visual')).status), 'the demo never gets it');
});

test("t212h tools: her seven visual tools are registered by the feature and are the owner's only", (t) => {
  const { app } = visualApp(t);
  const tools = createVisualTools(() => app as Any);
  const names = tools.map((x) => x.spec.name);
  assert.deepEqual(names, ['photo_cleanup', 'page_from_picture', 'match_look', 'make_chart', 'vision_check', 'make_3d', 'print_ready']);
  const f = FEATURES.find((x) => x.id === 'visual')!;
  assert.deepEqual([...f.tools!].sort(), [...names].sort());
  assert.deepEqual(f.ownerSettings, ['visual']);
  const chart = tools.find((x) => x.spec.name === 'make_chart')!;
  assert.equal(chart.isAvailable!(), true);
  (app as Any).member = { id: 'm1' };
  assert.ok(tools.every((x) => x.isAvailable!() === false));
  // GPU work asks first.
  const make3d = tools.find((x) => x.spec.name === 'make_3d')!;
  assert.equal(make3d.asksFirst!({ action: 'from_picture' }), true);
  assert.equal(make3d.asksFirst!({ action: 'status' }), false);
  const photo = tools.find((x) => x.spec.name === 'photo_cleanup')!;
  assert.equal(photo.asksFirst!({ action: 'fix', engine: 'gpu' }), true);
  assert.equal(photo.asksFirst!({ action: 'fix', engine: 'cpu' }), false);
});
