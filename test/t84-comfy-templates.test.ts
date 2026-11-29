// T84: the two shipped ComfyUI templates (3.52 Alive look video loops, 3.53 look edits) checked against a
// saved, trimmed GET /object_info of the owner's ComfyUI 0.46 (test/fixtures/comfy/object-info-0.46.json):
// every node class, input name, input type and option, and each model file matched to what is installed.
// Nothing here talks to a real ComfyUI.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { comfyPreflight, fillAliveWorkflow, loadAliveTemplate, resolveModels, wanFrames } from '../src/alive-comfy.ts';
import { checkComfyWorkflow } from '../src/comfy-check.ts';
import type { ComfyWorkflow } from '../src/image-engines.ts';
import { COMFY_DENOISE, comfyLookCheck, comfyLookEdit, fillLookEditWorkflow, loadLookEditTemplate } from '../src/look-comfy.ts';
import { ROOT } from './helpers.ts';

const SNAPSHOT = join(ROOT, 'test', 'fixtures', 'comfy', 'object-info-0.46.json');
const snapshot = (): Record<string, unknown> => {
  const raw = JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as Record<string, unknown>;
  delete raw._note;
  return raw;
};
type Info = Record<string, { input: { required: Record<string, [unknown, Record<string, unknown>?]> } }>;
/** The snapshot with some model files taken off ComfyUI's list (as if they were not installed). */
const without = (names: string[]) => {
  const info = snapshot() as Info;
  for (const n of Object.values(info)) for (const v of Object.values(n.input?.required ?? {})) if (Array.isArray(v[0])) v[0] = (v[0] as string[]).filter((x) => !names.includes(x));
  return info as Record<string, unknown>;
};
/** A ComfyUI stand-in that answers only the read-only calls (pre-flight), from the snapshot. */
const readOnly = (info: Record<string, unknown>, calls: string[] = []) => async (url: string, init?: RequestInit) => {
  const u = new URL(url);
  calls.push(`${init?.method ?? 'GET'} ${u.pathname}`);
  if (u.pathname === '/system_stats') return Response.json({ system: { comfyui_version: '0.46.0' }, devices: [{ name: 'cuda:0 GPU', vram_total: 32 * 1024 ** 3, vram_free: 30 * 1024 ** 3 }] });
  if (u.pathname === '/object_info') return Response.json(info);
  return new Response('not here', { status: 404 });
};

test('T84 snapshot: trimmed, with no private paths and no other model names', () => {
  const text = readFileSync(SNAPSHOT, 'utf8');
  assert.doesNotMatch(text, /[A-Za-z]:\\\\|\/Users\/|\\\\Users\\\\|\/home\//);
  assert.ok(text.length < 60_000, 'only the node classes the templates use');
});

test('T84 Alive video template: every node and input fits ComfyUI 0.46; the missing 4-step LoRAs get the installed stand-in', () => {
  const info = snapshot();
  const t = loadAliveTemplate(ROOT);
  // As written, only the two Wan 2.2 Lightning LoRAs are not on this PC.
  assert.deepEqual(checkComfyWorkflow(info, t), [
    'node 3 (lightx2v 4-step (high)): lora_name is "wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors", which ComfyUI does not list',
    'node 4 (lightx2v 4-step (low)): lora_name is "wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors", which ComfyUI does not list',
  ]);
  const r = resolveModels(info, t);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(
    r.swaps.map((s) => [s.node, s.to, s.standIn]),
    [
      ['3', 'lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors', true],
      ['4', 'lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors', true],
    ],
  );
  assert.equal(t['3']!.inputs!.lora_name, 'wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors', 'the template itself is not changed');
  // Filled the way a clip is made, it is still valid.
  const wf = fillAliveWorkflow(r.workflow, { first: 'sara-alive/a.jpg', last: 'sara-alive/a.jpg', prompt: 'subtle breathing', negative: 'zoom', seed: 2 ** 31 - 1, frames: wanFrames(6), size: 640, prefix: 'sara-alive/idle' });
  assert.deepEqual(checkComfyWorkflow(info, wf), []);
});

test('T84 look edit template: every node and input fits ComfyUI 0.46, with an installed SDXL checkpoint', () => {
  const info = snapshot();
  const t = loadLookEditTemplate(ROOT);
  assert.deepEqual(checkComfyWorkflow(info, t), []);
  const wf = fillLookEditWorkflow(resolveModels(info, t).workflow, { image: 'sara-look/portrait.png', prompt: 'a smile', negative: 'blurry', seed: Math.floor(0.999 * 2 ** 48), denoise: COMFY_DENOISE.large, prefix: 'sara-look' });
  assert.deepEqual(checkComfyWorkflow(info, wf), []);
  // Not installed: the next listed checkpoint, found in its subfolder (ComfyUI on Windows lists "SDXL\\name").
  const r = resolveModels(without(['RealVisXL_V4.0.safetensors']), t);
  assert.equal(r.workflow['1']!.inputs!.ckpt_name, 'SDXL\\juggernautXL_ragnarok.safetensors');
  assert.equal(r.swaps[0]!.standIn, true);
  // The same file in a subfolder is not a stand-in.
  const same = resolveModels(info, { a: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'sd_xl_base_1.0.safetensors' } } });
  assert.deepEqual(same.swaps.map((s) => [s.to, s.standIn]), [['SDXL\\sd_xl_base_1.0.safetensors', false]]);
});

test('T84 the checker catches what ComfyUI would refuse', () => {
  const info = snapshot();
  const t = loadLookEditTemplate(ROOT);
  const bad: ComfyWorkflow = structuredClone(t);
  bad['7']!.inputs!.sampler_name = 'dpmpp_9m';
  bad['7']!.inputs!.steps = 2.5;
  bad['7']!.inputs!.denoise = 1.5;
  bad['3']!.inputs!.cropp = 'center';
  delete bad['3']!.inputs!.crop;
  bad['8']!.inputs!.vae = ['1', 0];
  bad['x'] = { class_type: 'NoSuchNode', inputs: {} };
  const p = checkComfyWorkflow(info, bad);
  assert.ok(p.some((x) => /sampler_name is "dpmpp_9m", which ComfyUI does not list/.test(x)));
  assert.ok(p.some((x) => /steps must be a whole number/.test(x)));
  assert.ok(p.some((x) => /denoise is 1\.5, outside 0 to 1/.test(x)));
  assert.ok(p.some((x) => /the input crop is missing/.test(x)));
  assert.ok(p.some((x) => /has no input called cropp/.test(x)));
  assert.ok(p.some((x) => /vae wants VAE but node 1 gives MODEL/.test(x)));
  assert.ok(p.some((x) => /NoSuchNode is not installed/.test(x)));
  assert.deepEqual(checkComfyWorkflow(info, { a: { class_type: 'VAEDecode', inputs: { samples: ['b', 0], vae: ['b', 2] } }, b: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'RealVisXL_V4.0.safetensors' } } }), [
    'node a (VAEDecode): samples wants LATENT but node b gives MODEL',
    'the workflow has no output node (Save Image or Video Combine), so ComfyUI would not run it',
  ]);
});

test('T84 pre-flight: a model that is nowhere is named with the folder it goes in; a found one is used', async () => {
  const t = loadAliveTemplate(ROOT);
  const none = without(['lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors']);
  const p = await comfyPreflight({ base: 'http://127.0.0.1:8188', fetch: readOnly(none) as never }, t);
  assert.equal(p.ok, false);
  assert.equal(p.workflow, undefined);
  assert.match(p.message!, /missing these models: wan2\.2_i2v_lightx2v_4steps_lora_v1_high_noise\.safetensors \(a LoRA: it goes in ComfyUI's models\/loras folder\); wan2\.2_i2v_lightx2v_4steps_lora_v1_low_noise/);
  const ok = await comfyPreflight({ base: 'http://127.0.0.1:8188', fetch: readOnly(snapshot()) as never }, t);
  assert.equal(ok.ok, true);
  assert.equal(ok.workflow!['3']!.inputs!.lora_name, 'lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors');
});

test('T84 Check my PC for her look: which checkpoint it uses, and which one it stands in for', async () => {
  const d = (info: Record<string, unknown>) => ({ base: () => 'http://127.0.0.1:8188', fetch: readOnly(info) as never, template: () => loadLookEditTemplate(ROOT) });
  assert.deepEqual(await comfyLookCheck(d(snapshot())), { ok: true, model: 'RealVisXL_V4.0.safetensors' });
  assert.deepEqual(await comfyLookCheck(d(without(['RealVisXL_V4.0.safetensors']))), { ok: true, model: 'juggernautXL_ragnarok.safetensors', insteadOf: 'RealVisXL_V4.0.safetensors' });
  const none = await comfyLookCheck(d(without(['RealVisXL_V4.0.safetensors', 'SDXL\\juggernautXL_ragnarok.safetensors', 'SDXL\\sd_xl_base_1.0.safetensors'])));
  assert.equal(none.ok, false);
  assert.match(none.message!, /missing these models: RealVisXL_V4\.0\.safetensors \(a checkpoint: it goes in ComfyUI's models\/checkpoints folder\)/);
  assert.match((await comfyLookCheck({ base: () => 'ftp://pc', template: () => loadLookEditTemplate(ROOT) })).message!, /must start with http/);
});

test('T84 a look edit with a model missing uploads and queues nothing', async () => {
  const calls: string[] = [];
  const info = without(['RealVisXL_V4.0.safetensors', 'SDXL\\juggernautXL_ragnarok.safetensors', 'SDXL\\sd_xl_base_1.0.safetensors']);
  await assert.rejects(
    comfyLookEdit({ base: () => 'http://127.0.0.1:8188', fetch: readOnly(info, calls) as never, sleep: async () => {}, template: () => loadLookEditTemplate(ROOT) }, Buffer.from([0x89, 1, 2, 3]), 'a smile', { change: 'small' }),
    (e: Error & { code?: string }) => e.code === 'setup' && /isn't ready for her look: ComfyUI is missing these models: RealVisXL_V4\.0\.safetensors/.test(e.message),
  );
  assert.deepEqual(calls, ['GET /system_stats', 'GET /object_info']);
});
