// T212 D (docs/IMAGE_STUDIO.md): the Image studio and its parts, against a fake ComfyUI on 127.0.0.1 (never a
// real ComfyUI or image API). I1 make (no GPU host = the connect state, nothing sent; a style's LoRA, a
// character's reference picture and a project's brand colours in the workflow; pictures kept in the Library
// and in Everything she made; history), I2 the workflow library (secrets stripped, share and import, checks
// for missing nodes and models, a run fills the prompt and seed), I3 characters (her own look, the sheet),
// I4 training (consent, only the owner's own pictures, the GPU queue kind "train", the LoRA becomes a style),
// I5 brand kits (the design system is the one place for colours; slides and her prompt use it), I6 assets
// (icons in every size, splash screens, sprite sheets, written into the workspace), the routes (owner yes,
// members 403, the demo 404) and her tools. Invented owner: Alex.
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { decodePng, encodePngRgba } from '../src/app-icon.ts';
import { creationsFor } from '../src/creating/creations.ts';
import { makeDocument } from '../src/documents/make.ts';
import { resetGpuHostCache } from '../src/gpu-host.ts';
import { gpuGate, GpuQueue, setGpuQueue } from '../src/gpu-queue.ts';
import { HttpError } from '../src/http.ts';
import { makeIcons, makeSplash, makeSpriteSheet, scaleRect } from '../src/imaging/assets.ts';
import { brandPromptWords, colourName, getBrand, saveBrand, writeBrandFiles } from '../src/imaging/brand.ts';
import { companionCharacter, saveCharacter } from '../src/imaging/characters.ts';
import { checkWorkflow } from '../src/imaging/comfy.ts';
import { ImageStudio, type StudioJob } from '../src/imaging/studio.ts';
import { findLora, ownPictures, prepareTraining, trainingLine } from '../src/imaging/train.ts';
import { importShare, saveStyle, saveWorkflow, shareFile } from '../src/imaging/workflows.ts';
import { LibraryStore } from '../src/library/store.ts';
import { designOrDefault } from '../src/platform/design.ts';
import { platformSection } from '../src/platform/prompt.ts';
import { NEXT, type RouteCtx } from '../src/routes/context.ts';
import { createImagingRoutes } from '../src/routes/imaging.ts';
import type { Settings } from '../src/settings.ts';
import { createImagingTools } from '../src/tools/imaging.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { listen, makeApp, readBody, tempDir, type TestApp } from './helpers.ts';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const GB = 1024 ** 3;

/** A small RGBA picture: a coloured square with a transparent border (a "logo"). */
function png(w = 64, h = 64, c: [number, number, number] = [40, 90, 200]): Buffer {
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x > 4 && y > 4 && x < w - 5 && y < h - 5) px.set([...c, 255], (y * w + x) * 4);
  return encodePngRgba({ w, h, px });
}

// ---------- a fake ComfyUI with the /object_info of the nodes the studio uses

const F = (min = -1e9, max = 1e9) => ['FLOAT', { min, max }];
const I = (min = 0, max = 2 ** 53) => ['INT', { min, max }];
function objectInfo(o: { ipadapter: boolean; training: boolean; folders: string[]; extra?: Record<string, unknown>; loras?: string[] }) {
  const n = (required: Record<string, unknown>, output: string[], more: object = {}) => ({ input: { required, ...('optional' in more ? {} : {}) }, output, ...more });
  const info: Record<string, unknown> = {
    CheckpointLoaderSimple: n({ ckpt_name: [['SDXL\\juggernautXL.safetensors', 'nsfw-mix.safetensors']] }, ['MODEL', 'CLIP', 'VAE']),
    LoraLoader: n({ model: ['MODEL'], clip: ['CLIP'], lora_name: [['watercolor.safetensors', 'mira-face.safetensors', ...(o.loras ?? [])]], strength_model: F(-100, 100), strength_clip: F(-100, 100) }, ['MODEL', 'CLIP']),
    CLIPTextEncode: n({ text: ['STRING', { multiline: true }], clip: ['CLIP'] }, ['CONDITIONING']),
    EmptyLatentImage: n({ width: I(16, 16384), height: I(16, 16384), batch_size: I(1, 4096) }, ['LATENT']),
    KSampler: n({ model: ['MODEL'], seed: I(), steps: I(1, 10000), cfg: F(0, 100), sampler_name: [['euler', 'dpmpp_2m']], scheduler: [['normal', 'karras']], positive: ['CONDITIONING'], negative: ['CONDITIONING'], latent_image: ['LATENT'], denoise: F(0, 1) }, ['LATENT']),
    VAEDecode: n({ samples: ['LATENT'], vae: ['VAE'] }, ['IMAGE']),
    VAEEncode: n({ pixels: ['IMAGE'], vae: ['VAE'] }, ['LATENT']),
    SaveImage: n({ images: ['IMAGE'], filename_prefix: ['STRING'] }, [], { output_node: true }),
    LoadImage: n({ image: [['a.png'], { image_upload: true }] }, ['IMAGE', 'MASK']),
    ...(o.extra ?? {}),
  };
  if (o.ipadapter) {
    info.IPAdapterUnifiedLoader = { input: { required: { model: ['MODEL'], preset: [['STANDARD (medium strength)', 'PLUS (high strength)', 'PLUS FACE (portraits)']] }, optional: { ipadapter: ['IPADAPTER'] } }, output: ['MODEL', 'IPADAPTER'] };
    info.IPAdapter = { input: { required: { model: ['MODEL'], ipadapter: ['IPADAPTER'], image: ['IMAGE'], weight: F(-1, 3), start_at: F(0, 1), end_at: F(0, 1), weight_type: [['standard', 'style transfer']] }, optional: { attn_mask: ['MASK'] } }, output: ['MODEL'] };
  }
  if (o.training) {
    info.LoadImageSetFromFolderNode = { input: { required: { folder: [o.folders] }, optional: { resize_method: [['None', 'Stretch', 'Crop', 'Pad']] } }, output: ['IMAGE'] };
    info.TrainLoraNode = { input: { required: { model: ['MODEL'], latents: ['LATENT'], positive: ['CONDITIONING'], batch_size: I(1, 10000), grad_accumulation_steps: I(1, 1024), steps: I(1, 100000), learning_rate: F(0, 1), rank: I(1, 128), optimizer: [['AdamW', 'Adam', 'SGD']], loss_function: [['MSE', 'L1']], seed: I(), training_dtype: [['bf16', 'fp32']], lora_dtype: [['bf16', 'fp32']], algorithm: [['LoRA', 'LoHa']], gradient_checkpointing: ['BOOLEAN'], existing_lora: [['[None]']] } }, output: ['MODEL', 'LORA_MODEL', 'LOSS_MAP', 'INT'] };
    info.SaveLoRANode = { input: { required: { lora: ['LORA_MODEL'], prefix: ['STRING'] }, optional: { steps: ['INT'] } }, output: [], output_node: true };
  }
  return info;
}

async function fakeComfy(t: { after: (fn: () => void) => void }, o: { ipadapter?: boolean; training?: boolean; extra?: Record<string, unknown>; listTrained?: boolean } = {}) {
  const state = { prompts: [] as Any[], uploads: [] as { name: string; subfolder: string }[], gets: [] as string[], views: 0, loras: [] as string[] };
  const { server, url } = await listen(async (req: IncomingMessage, res: ServerResponse) => {
    const u = new URL(req.url ?? '/', 'http://x');
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'POST' && u.pathname === '/upload/image') {
      const raw = Buffer.from(await readBody(req), 'latin1').toString('latin1');
      const name = /filename="([^"]+)"/.exec(raw)?.[1] ?? 'x.png';
      const subfolder = /name="subfolder"\r\n\r\n([^\r]*)/.exec(raw)?.[1] ?? '';
      state.uploads.push({ name, subfolder });
      return send(200, { name, subfolder, type: 'input' });
    }
    if (req.method === 'POST' && u.pathname === '/prompt') {
      const body = JSON.parse(await readBody(req));
      state.prompts.push(body.prompt);
      // A host whose extra_model_paths.yaml lists output/loras as a loras folder: the trained LoRA shows in LoraLoader.
      const save = (Object.values(body.prompt) as Any[]).find((x) => x.class_type === 'SaveLoRANode');
      if (save && o.listTrained) state.loras.push(`${String(save.inputs.prefix).replace('/', '\\')}_300_steps_00001_.safetensors`);
      return send(200, { prompt_id: `p${state.prompts.length}`, number: state.prompts.length });
    }
    if (req.method === 'POST') {
      await readBody(req);
      return send(200, {});
    }
    state.gets.push(u.pathname);
    if (u.pathname === '/system_stats') return send(200, { system: { comfyui_version: '0.3.60' }, devices: [{ name: 'cuda:0 NVIDIA GeForce RTX 4090 : cudaMallocAsync', type: 'cuda', index: 0, vram_total: 24 * GB, vram_free: 20 * GB }] });
    if (u.pathname === '/object_info') return send(200, objectInfo({ ipadapter: o.ipadapter ?? true, training: o.training ?? true, folders: [...new Set(state.uploads.map((x) => x.subfolder).filter((x) => x.startsWith('sara-train')))], extra: o.extra, loras: state.loras }));
    if (u.pathname === '/queue') return send(200, { queue_running: [], queue_pending: [] });
    const h = /^\/history\/(.+)$/.exec(u.pathname);
    if (h) {
      const id = decodeURIComponent(h[1]);
      const n = Number(id.slice(1));
      const wf = state.prompts[n - 1] ?? {};
      const train = Object.values(wf).some((x: Any) => x.class_type === 'TrainLoraNode');
      const batch = Number((Object.values(wf).find((x: Any) => x.class_type === 'EmptyLatentImage') as Any)?.inputs?.batch_size ?? 1);
      const outputs = train ? { '6': { loras: [{ filename: 'noetrel-x_00001_.safetensors', subfolder: 'loras', type: 'output' }] } } : { '9': { images: Array.from({ length: batch }, (_, i) => ({ filename: `out_${n}_${i}.png`, subfolder: 'sara-studio', type: 'output' })) } };
      return send(200, { [id]: { status: { status_str: 'success', completed: true }, outputs } });
    }
    if (u.pathname === '/view') {
      state.views++;
      res.writeHead(200, { 'content-type': 'image/png' });
      return res.end(png(32, 32, [200, 100, 50]));
    }
    send(404, {});
  });
  t.after(() => server.close());
  return { url, state };
}

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-12-04T10:00:00Z') };
  const app: TestApp = makeApp(dir, clock);
  app.library = new LibraryStore(app.store.db, dir, () => clock.now);
  resetGpuHostCache();
  const queue = new GpuQueue({ settings: app.settings });
  setGpuQueue(queue);
  t.after(() => {
    setGpuQueue(undefined);
    resetGpuHostCache();
    app.store.close();
    cleanup();
  });
  const studio = (o: object = {}) => new ImageStudio(app as Any, { gpu: gpuGate(app.settings, { queue }), pollMs: 5, sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))), random: () => 0.5, ...o });
  const addPicture = (name: string, bytes = png(), origin: Any = 'library') => {
    const d = app.library!.add({ name, bytes, keep: true, origin, learn: false, conversationId: null });
    app.library!.setRead(d.id, { kind: 'image', title: name, parts: [{ text: name, where: 'picture' }], warnings: [] });
    return app.library!.get(d.id)!;
  };
  return { app, dir, clock, queue, studio, addPicture };
}
const connect = (app: TestApp, url: string) => app.settings.update({ gpu: { comfyUrl: url } } as Partial<Settings>);
async function done(s: ImageStudio, j: StudioJob | { gpu: unknown }): Promise<StudioJob> {
  assert.ok(!('gpu' in j), 'a job, not the connect state');
  return s.wait((j as StudioJob).id, 10_000);
}

// ---------- I1 make

test('t212d make: with no GPU host nothing is sent anywhere; the connect state comes back (and words-only OpenAI still works)', async (t) => {
  const { app, studio } = setup(t);
  let calls = 0;
  const s = studio({ fetch: async () => (calls++, new Response('{}')) });
  const r = await s.make({ prompt: 'a lighthouse at dusk' });
  assert.ok('gpu' in r);
  assert.equal((r as Any).gpu.state, 'connect');
  assert.equal(calls, 0, 'no ComfyUI was asked');
  const st = await s.status(true);
  assert.equal(st.gpu?.state, 'connect');
  assert.equal(st.openai, false);
  // OpenAI images (a cloud engine he already uses) for words-only pictures.
  const b64 = png(16, 16).toString('base64');
  const o = studio({ openaiKey: () => 'sk-test', openaiFetch: async () => new Response(JSON.stringify({ data: [{ b64_json: b64 }] })) });
  const j = await done(o, await o.make({ prompt: 'a lighthouse', engine: 'openai' }));
  assert.equal(j.status, 'done', j.error);
  assert.equal(j.engine, 'openai');
  assert.equal(app.library!.get(j.libraryIds[0])!.kind, 'image');
  await assert.rejects(() => o.make({ prompt: 'x', engine: 'openai', workflowId: 1 }), /not in the library/);
});

test('t212d make: on the GPU host with a style LoRA, a character by reference and a project brand; kept in the Library and the history', async (t) => {
  const { app, studio, addPicture, queue } = setup(t);
  const c = await fakeComfy(t);
  connect(app, c.url);
  const s = studio();
  const ref = addPicture('mira.png');
  const style = saveStyle(s.store, { name: 'Watercolour', words: 'soft watercolour wash', lora: 'watercolor.safetensors', loraStrength: 0.7 });
  const mira = saveCharacter(app as Any, s.store, { name: 'Mira', description: 'a young woman with short red hair', outfit: 'a green raincoat', refs: [ref.id], method: 'reference', weight: 0.9 });
  const pid = app.planner!.projectId('Trail buddy')!;
  saveBrand(app as Any, app.planner!.projects().find((p) => p.id === pid)!, { colors: { primary: '#1d4ed8', secondary: '#f97316', accent: '#16a34a' }, voice: 'friendly' });
  const j = await done(s, await s.make({ prompt: 'walking in the rain', styleId: style.id, characterId: mira.id, projectId: pid, count: 2, size: 'portrait' }));
  assert.equal(j.status, 'done', j.error);
  assert.equal(j.libraryIds.length, 2, 'two pictures');
  const wf = c.state.prompts[0];
  const nodes = Object.values(wf) as Any[];
  const lora = nodes.find((n) => n.class_type === 'LoraLoader');
  assert.equal(lora.inputs.lora_name, 'watercolor.safetensors');
  assert.equal(lora.inputs.strength_model, 0.7);
  assert.equal(nodes.find((n) => n.class_type === 'IPAdapterUnifiedLoader').inputs.preset, 'PLUS FACE (portraits)', 'a face preset for a character');
  assert.equal(nodes.find((n) => n.class_type === 'IPAdapter').inputs.weight, 0.9);
  assert.equal(nodes.find((n) => n.class_type === 'CheckpointLoaderSimple').inputs.ckpt_name, 'SDXL\\juggernautXL.safetensors', 'the tame model, as ComfyUI lists it');
  assert.deepEqual([nodes.find((n) => n.class_type === 'EmptyLatentImage').inputs.width, nodes.find((n) => n.class_type === 'EmptyLatentImage').inputs.batch_size], [832, 2]);
  const text = nodes.find((n) => n._meta?.title === 'SARA_PROMPT').inputs.text;
  assert.match(text, /short red hair.*green raincoat.*walking in the rain.*colour palette of blue, orange and green, friendly feel.*soft watercolour wash/);
  assert.deepEqual(c.state.uploads.map((u) => u.subfolder), ['sara-studio'], 'the reference picture went up once');
  // Kept: Library + Everything she made + history; the GPU queue had it (source studio).
  const made = creationsFor(app as Any).list({ kind: 'picture' }).items;
  assert.equal(made.length, 2);
  assert.equal(made[0].engine, 'comfyui');
  assert.equal(made[0].params.characterId, mira.id);
  const h = s.history();
  assert.equal(h.items.length, 2);
  assert.ok(h.items.every((x) => j.libraryIds.includes(x.libraryId)));
  assert.ok(queue.list().some((x) => x.source === 'studio' && x.kind === 'image' && x.state === 'done'));
  // "More like this" keeps its parent for the side-by-side view.
  const again = await done(s, await s.make({ prompt: 'walking in the rain', parent: j.libraryIds[0] }));
  assert.equal(s.history().items.find((x) => x.libraryId === again.libraryIds[0])?.parent, j.libraryIds[0]);
});

test('t212d make: a missing node is said plainly and nothing is queued; kid mode and minors are refused', async (t) => {
  const { app, studio, addPicture } = setup(t);
  const c = await fakeComfy(t, { ipadapter: false });
  connect(app, c.url);
  const s = studio();
  const mira = saveCharacter(app as Any, s.store, { name: 'Mira', refs: [addPicture('m.png').id], method: 'reference' });
  const j = await done(s, await s.make({ prompt: 'at the beach', characterId: mira.id }));
  assert.equal(j.status, 'failed');
  assert.match(j.error!, /ComfyUI_IPAdapter_plus/);
  assert.equal(c.state.prompts.length, 0, 'nothing queued');
  await assert.rejects(() => s.make({ prompt: 'a nude 12 year old girl' }), /minors/);
});

// ---------- I2 the workflow library

test('t212d workflows: secrets stripped, shared and imported with their styles, checked against the host, run with the prompt and seed', async (t) => {
  const { app, studio } = setup(t);
  const c = await fakeComfy(t, { extra: { FancyUpscaler: { input: { required: { image: ['IMAGE'] } }, output: ['IMAGE'] } } });
  connect(app, c.url);
  const s = studio();
  const wf = {
    '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'juggernautXL.safetensors' } },
    '2': { class_type: 'CLIPTextEncode', inputs: { clip: ['1', 1], text: 'placeholder' }, _meta: { title: 'Positive' } },
    '3': { class_type: 'CLIPTextEncode', inputs: { clip: ['1', 1], text: 'ugly' }, _meta: { title: 'Negative' } },
    '4': { class_type: 'EmptyLatentImage', inputs: { width: 1024, height: 1024, batch_size: 1 } },
    '5': { class_type: 'KSampler', inputs: { model: ['1', 0], positive: ['2', 0], negative: ['3', 0], latent_image: ['4', 0], seed: 1, steps: 20, cfg: 6, sampler_name: 'euler', scheduler: 'normal', denoise: 1 } },
    '6': { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
    '7': { class_type: 'SaveImage', inputs: { images: ['6', 0], filename_prefix: 'x' } },
    '8': { class_type: 'SomeApiNode', inputs: { api_key: 'sk-secret-123', prompt: 'p' } },
  };
  const { saved, removed } = saveWorkflow(s.store, { name: 'My SDXL', workflow: wf });
  assert.deepEqual(removed, ['8.api_key']);
  assert.equal(saved.workflow['8'].inputs!.api_key, '');
  assert.equal(saved.promptNode, '2', 'the positive text box, not the negative');
  assert.equal(saved.kind, 'image');
  saveStyle(s.store, { name: 'Moody', words: 'moody light', workflowId: saved.id });
  const share = shareFile(s.store, saved);
  assert.match(share.name, /^My-SDXL\.comfy\.json$/);
  assert.doesNotMatch(share.json, /sk-secret/);
  const imp = importShare(s.store, share.json, 'From a friend');
  assert.equal(imp.saved.source, 'shared');
  assert.equal(imp.styles[0].name, 'Moody');
  assert.equal(imp.styles[0].workflowId, imp.saved.id);
  assert.throws(() => importShare(s.store, '{not json'), /not JSON/);
  // The check names the missing node and model; a full one is ready.
  const check = await s.checkSaved(saved.id);
  assert.ok(!('gpu' in check));
  assert.deepEqual((check as Any).missingNodes, ['SomeApiNode']);
  assert.equal(s.store.workflow(saved.id)!.lastCheck!.ok, false);
  delete (wf as Any)['8'];
  const good = saveWorkflow(s.store, { name: 'Clean', workflow: wf }).saved;
  assert.equal(((await s.checkSaved(good.id)) as Any).ok, true, 'juggernautXL found in its SDXL subfolder');
  const missingModel = checkWorkflow(objectInfo({ ipadapter: true, training: true, folders: [] }), { ...wf, '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'flux-dev.safetensors' } } } as Any);
  assert.deepEqual(missingModel.missingModels, ['flux-dev.safetensors']);
  // Run it: the prompt goes into node 2 and every seed is the job's.
  const j = await done(s, await s.make({ prompt: 'a red fox', workflowId: good.id }));
  assert.equal(j.status, 'done', j.error);
  const sent = c.state.prompts.at(-1);
  assert.equal(sent['2'].inputs.text, 'a red fox');
  assert.equal(sent['3'].inputs.text, 'ugly');
  assert.equal(sent['5'].inputs.seed, j.seed);
  assert.equal(sent['1'].inputs.ckpt_name, 'SDXL\\juggernautXL.safetensors');
});

// ---------- I3 characters

test('t212d characters: checked, from her own look, and a reference sheet kept with the character', async (t) => {
  const { app, dir, studio, addPicture } = setup(t);
  const c = await fakeComfy(t);
  connect(app, c.url);
  const s = studio();
  assert.throws(() => saveCharacter(app as Any, s.store, { name: 'X', refs: [999] }), /not a picture/);
  assert.throws(() => saveCharacter(app as Any, s.store, { name: 'X', method: 'lora' }), /LoRA file/);
  // Her own look: the portrait goes into the Library once.
  const portrait = join(dir, 'portrait.jpg');
  const { writeFileSync } = await import('node:fs');
  writeFileSync(portrait, png(40, 40));
  (app as Any).look = { fileOrDefault: () => portrait };
  const her = companionCharacter(app as Any, s.store);
  assert.equal(her.companion, true);
  assert.equal(her.refs.length, 1);
  assert.equal(companionCharacter(app as Any, s.store).id, her.id, 'the same character next time');
  assert.equal(app.library!.list().filter((d) => d.name.includes('portrait')).length, 1, 'no second copy');
  const knight = saveCharacter(app as Any, s.store, { name: 'Knight', description: 'a tall knight in silver armour', refs: [addPicture('k.png').id], seed: 42 });
  const j = await done(s, await s.sheet(knight.id));
  assert.equal(j.status, 'done', j.error);
  assert.equal(j.seed, 42, 'the fixed seed');
  assert.equal(s.store.character(knight.id)!.sheetId, j.libraryIds[0]);
  const text = (Object.values(c.state.prompts[0]) as Any[]).find((n) => n._meta?.title === 'SARA_PROMPT').inputs.text;
  assert.match(text, /reference sheet.*front.*side view.*back view.*silver armour/);
});

// ---------- I4 training

test('t212d train: consent first, only his own pictures, the GPU queue (train), and the LoRA becomes a style', async (t) => {
  const { app, studio, addPicture, queue } = setup(t);
  const c = await fakeComfy(t);
  connect(app, c.url);
  const s = studio();
  const own = Array.from({ length: 6 }, (_, i) => addPicture(`walk-${i}.png`, png(24 + i, 24)));
  const fromDiscord = addPicture('friend.png', png(30, 30), 'discord');
  const madeByHer = addPicture('made.png', png(31, 31));
  creationsFor(app as Any).record({ kind: 'picture', source: 'other', engine: 'comfyui', prompt: 'x', ref: `library:${madeByHer.id}` });
  const listed = ownPictures(app as Any).map((p) => p.id);
  assert.ok(own.every((p) => listed.includes(p.id)));
  assert.ok(!listed.includes(fromDiscord.id) && !listed.includes(madeByHer.id), 'not pictures from others or made by her');
  const base = { name: 'My sketches', pictures: own.map((p) => p.id) };
  assert.throws(() => prepareTraining(app as Any, s.store, base), /consent/);
  assert.throws(() => prepareTraining(app as Any, s.store, { ...base, consent: { own: true } }), /consent/);
  assert.throws(() => prepareTraining(app as Any, s.store, { ...base, pictures: [...base.pictures, fromDiscord.id], consent: { own: true, others: true } }), /Only your own pictures.*#\d+/);
  assert.throws(() => prepareTraining(app as Any, s.store, { ...base, pictures: base.pictures.slice(0, 3), consent: { own: true, others: true } }), /at least 5/);
  const tr = prepareTraining(app as Any, s.store, { ...base, consent: { own: true, others: true }, steps: 300, rank: 8 });
  assert.equal(tr.trigger, 'mysketchesstyle');
  assert.equal(tr.consent.version, 1);
  assert.equal(tr.pictures.length, 6);
  assert.ok(tr.pictures.every((p) => p.sha), 'each file hash kept with the consent');
  const j = await done(s, await s.train(tr.id));
  assert.equal(j.status, 'done', j.error);
  assert.equal(c.state.uploads.filter((u) => u.subfolder === `sara-train-${tr.id}`).length, 6);
  const wf = c.state.prompts[0];
  const node = (cls: string) => (Object.values(wf) as Any[]).find((n) => n.class_type === cls);
  assert.equal(node('TrainLoraNode').inputs.steps, 300);
  assert.equal(node('TrainLoraNode').inputs.rank, 8);
  assert.equal(node('LoadImageSetFromFolderNode').inputs.folder, `sara-train-${tr.id}`);
  assert.equal(node('CLIPTextEncode').inputs.text, 'mysketchesstyle');
  const after = s.store.training(tr.id)!;
  assert.equal(after.status, 'done');
  assert.equal(after.loraFile, 'loras/noetrel-x_00001_.safetensors');
  // ComfyUI's API cannot write models/loras: the finished card says exactly where it is and where it goes.
  assert.equal(after.loraPlace, 'output');
  assert.match(after.error, /output\/loras\/noetrel-x_00001_\.safetensors.*ComfyUI\/models\/loras.*extra_model_paths\.yaml.*Check again/);
  assert.match(trainingLine(after), /still in the output folder: move it to models\/loras/);
  let style = s.store.styles().find((x) => x.trainingId === tr.id)!;
  assert.equal(style.lora, 'noetrel-x_00001_.safetensors');
  // Not moved yet: Check again says so. Then he moves it (and another training's file is never taken).
  assert.equal((await s.checkLora(tr.id) as Any).loraPlace, 'output');
  c.state.loras.push(`loras\\noetrel-mysketchesstyle-${tr.id}0_300_steps_00001_.safetensors`);
  assert.equal((await s.checkLora(tr.id) as Any).loraPlace, 'output', 'not training #10’s file');
  c.state.loras.push(`noetrel-mysketchesstyle-${tr.id}_300_steps_00001_.safetensors`);
  const moved = (await s.checkLora(tr.id)) as Any;
  assert.equal(moved.loraPlace, 'loras');
  assert.equal(moved.loraFile, `noetrel-mysketchesstyle-${tr.id}_300_steps_00001_.safetensors`);
  assert.equal(moved.error, '');
  style = s.store.styles().find((x) => x.trainingId === tr.id)!;
  assert.equal(style.lora, moved.loraFile, 'the style uses the name ComfyUI lists');
  assert.equal(style.words, 'mysketchesstyle');
  assert.ok(queue.list().some((x) => x.kind === 'train' && x.source === 'train' && x.state === 'done'));
  await assert.rejects(() => s.train(tr.id), /already trained/);
});

test('t212d train: a host that lists output/loras gets the LoRA ready to use; missing training nodes are a plain state, nothing sent', async (t) => {
  const { app, studio, addPicture } = setup(t);
  const c = await fakeComfy(t, { listTrained: true });
  connect(app, c.url);
  const s = studio();
  const own = Array.from({ length: 5 }, (_, i) => addPicture(`q${i}.png`, png(20 + i, 22)));
  const tr = prepareTraining(app as Any, s.store, { name: 'Ink', pictures: own.map((p) => p.id), consent: { own: true, others: true } });
  assert.equal((await done(s, await s.train(tr.id))).status, 'done');
  const after = s.store.training(tr.id)!;
  assert.equal(after.loraPlace, 'loras');
  assert.equal(after.loraFile, `loras\\noetrel-inkstyle-${tr.id}_300_steps_00001_.safetensors`);
  assert.equal(after.error, '');
  assert.equal(s.store.styles().find((x) => x.trainingId === tr.id)!.lora, after.loraFile);

  // A ComfyUI without the training nodes: checked against its /object_info before anything is sent.
  const bare = await fakeComfy(t, { training: false });
  connect(app, bare.url);
  const s2 = studio();
  const tr2 = prepareTraining(app as Any, s2.store, { name: 'Moss', pictures: own.map((p) => p.id), consent: { own: true, others: true } });
  const j = await done(s2, await s2.train(tr2.id));
  assert.notEqual(j.status, 'failed', 'not a false failure');
  const missing = s2.store.training(tr2.id)!;
  assert.equal(missing.status, 'missing-nodes');
  assert.match(missing.error, /missing nodes this training needs: .*LoadImageSetFromFolderNode.*TrainLoraNode.*SaveLoRANode|missing nodes this training needs: .*TrainLoraNode/);
  for (const n of ['LoadImageSetFromFolderNode', 'TrainLoraNode', 'SaveLoRANode']) assert.ok(missing.error.includes(n), n);
  assert.equal(bare.state.uploads.length, 0, 'no pictures sent');
  assert.equal(bare.state.prompts.length, 0, 'nothing queued');
  assert.equal(s2.store.styles().filter((x) => x.trainingId === tr2.id).length, 0);
});

test('t212d train: findLora matches only this training’s file', () => {
  assert.equal(findLora(['a.safetensors', 'loras/noetrel-sky-1_200_steps_00001_.safetensors', 'loras/noetrel-sky-12_00001_.safetensors'], 'loras/noetrel-sky-1'), 'loras/noetrel-sky-1_200_steps_00001_.safetensors');
  assert.equal(findLora(['loras\\noetrel-sky-10_00001_.safetensors'], 'loras/noetrel-sky-1'), undefined);
  assert.equal(findLora(['noetrel-sky-1.safetensors'], 'loras/noetrel-sky-1'), 'noetrel-sky-1.safetensors');
});

test('t212d train: no GPU host, no training; a picture changed after consent is refused', async (t) => {
  const { app, studio, addPicture } = setup(t);
  const s = studio();
  const own = Array.from({ length: 5 }, (_, i) => addPicture(`p${i}.png`, png(20 + i, 20)));
  const tr = prepareTraining(app as Any, s.store, { name: 'Sky', pictures: own.map((p) => p.id), consent: { own: true, others: true } });
  const r = await s.train(tr.id);
  assert.ok('gpu' in r, 'the connect state, never the CPU');
  app.store.db.prepare('UPDATE library_docs SET sha = ? WHERE id = ?').run('changed', own[0].id);
  await assert.rejects(() => s.train(tr.id), /changed after you gave consent/);
});

// ---------- I5 brand kits

test('t212d brand: colours live in the design system, the kit adds logos and voice; pictures, slides, files and her prompt use it', (t) => {
  const { app, dir, addPicture } = setup(t);
  const pid = app.planner!.projectId('Trail buddy')!;
  app.planner!.updateProject(pid, { workspace: 'trail' });
  const p = app.planner!.projects().find((x) => x.id === pid)!;
  const logo = addPicture('logo.png', png(80, 40));
  assert.equal(getBrand(app as Any, p).saved, false);
  const b = saveBrand(app as Any, p, { tagline: 'Walk further', voice: 'warm and plain', logos: [{ role: 'main', libraryId: logo.id }], colors: { primary: '#0f766e' }, fonts: { heading: 'Inter, sans-serif' } });
  assert.equal(designOrDefault(app as Any, pid).colors.primary, '#0f766e', 'one place for colours: the design system');
  assert.equal(designOrDefault(app as Any, pid).fonts.heading, 'Inter, sans-serif');
  assert.equal(b.logos[0].libraryId, logo.id);
  assert.throws(() => saveBrand(app as Any, p, { logos: [{ role: 'main', libraryId: 999 }] }), /not a PNG or JPEG/);
  assert.equal(colourName('#0f766e'), 'deep teal');
  assert.match(brandPromptWords(b), /teal.*warm and plain feel/);
  // Slides in a chat of the project take the brand colour and the logo on the cover.
  const conv = app.store.createConversation({ title: 'Trail', projectId: pid });
  const { made } = makeDocument(app as Any, { format: 'pptx', title: 'Pitch', content: '# Pitch\n\nHello\n\n# Two\n\n- a' }, { conversationId: conv.id });
  assert.equal(made.spec.brand?.accent, '0f766e');
  assert.equal(made.spec.brand?.logo, `library:${logo.id}`);
  const off = saveBrand(app as Any, p, { use: { slides: false } });
  assert.equal(off.use.slides, false);
  assert.equal(makeDocument(app as Any, { format: 'pptx', title: 'Plain', content: '# A' }, { conversationId: conv.id }).made.spec.brand, undefined);
  // Files in the workspace and her prompt for the project.
  const files = writeBrandFiles(app as Any, p);
  assert.ok(files.includes('brand/logo-main.png') && files.includes('brand/brand.json') && files.includes('design/tokens.css'));
  const ws = join(dir, 'workspaces', 'trail');
  assert.equal(JSON.parse(readFileSync(join(ws, 'brand', 'brand.json'), 'utf8')).tagline, 'Walk further');
  assert.match(platformSection(app as Any, { projectId: pid, partner: undefined } as Any) ?? '', /Brand kit: Trail buddy — "Walk further".*brand\/logo-main/);
});

// ---------- I6 assets

test('t212d assets: icons in every size, splash screens and a sprite sheet with its atlas, in the workspace', (t) => {
  const { app, dir, addPicture } = setup(t);
  const pid = app.planner!.projectId('Pocket game')!;
  app.planner!.updateProject(pid, { workspace: 'pocket' });
  const p = app.planner!.projects().find((x) => x.id === pid)!;
  const ws = join(dir, 'workspaces', 'pocket');
  const logo = addPicture('logo.png', png(96, 96));
  const icons = makeIcons(app as Any, p, logo.id);
  const size = (f: string) => {
    const img = decodePng(readFileSync(join(ws, f)))!;
    return [img.w, img.h];
  };
  assert.deepEqual(size('assets/icon.png'), [1024, 1024]);
  assert.deepEqual(size('assets/icons/android/mipmap-xxxhdpi/ic_launcher.png'), [192, 192]);
  assert.deepEqual(size('assets/icons/android/play-store-512.png'), [512, 512]);
  assert.deepEqual(size('assets/icons/ios/AppIcon.appiconset/icon-60@3x.png'), [180, 180]);
  const contents = JSON.parse(readFileSync(join(ws, 'assets/icons/ios/AppIcon.appiconset/Contents.json'), 'utf8'));
  assert.ok(contents.images.some((i: Any) => i.size === '83.5x83.5' && i.idiom === 'ipad'));
  for (const img of contents.images) assert.ok(existsSync(join(ws, 'assets/icons/ios/AppIcon.appiconset', img.filename)), img.filename);
  // iOS icons have no transparency; the round Android one may.
  const ios = decodePng(readFileSync(join(ws, 'assets/icons/ios/AppIcon.appiconset/icon-20@2x.png')))!;
  assert.equal(ios.px[3], 255);
  assert.ok(existsSync(join(ws, 'assets/icons/web/favicon.ico')) && existsSync(join(ws, 'assets/icons/windows/app.ico')) && existsSync(join(ws, 'assets/icons/macos/icon_1024x1024.png')));
  assert.ok(icons.files.length > 40);
  const splash = makeSplash(app as Any, p, logo.id, ['android-portrait']);
  assert.deepEqual(size(splash.files[0]), [1080, 1920]);
  const frames = [0, 1, 2, 3, 4].map((i) => addPicture(`f${i}.png`, png(40, 50, [i * 40, 100, 200])).id);
  const sheet = makeSpriteSheet(app as Any, p, frames, { name: 'Hero Run', cell: 32 });
  assert.deepEqual(sheet.files, ['assets/sprites/hero-run.png', 'assets/sprites/hero-run.json']);
  const atlas = JSON.parse(readFileSync(join(ws, 'assets/sprites/hero-run.json'), 'utf8'));
  assert.deepEqual(atlas.meta.size, { w: 3 * 32 + 2 * 2, h: 2 * 32 + 2 });
  assert.deepEqual(atlas.frames.hero_run_04 ?? atlas.frames['hero-run_04'], { frame: { x: 34, y: 34, w: 32, h: 32 }, rotated: false, trimmed: false, spriteSourceSize: { x: 0, y: 0, w: 32, h: 32 }, sourceSize: { w: 32, h: 32 } });
  assert.throws(() => makeSpriteSheet(app as Any, p, Array(65).fill(frames[0])), /At most 64/);
  assert.throws(() => makeIcons(app as Any, p, 9999), /not a PNG or JPEG/);
  // A 2x2 picture scaled down averages (no stray pixels).
  const half = scaleRect({ w: 2, h: 2, px: new Uint8Array([255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 255]) }, 0, 0, 2, 2, 1, 1);
  assert.deepEqual([...half.px], [128, 0, 128, 255]);
});

// ---------- the routes and her tools

async function serve(t: { after: (fn: () => void) => void }, app: TestApp, opts: { member?: boolean; demo?: boolean } = {}) {
  const ctx = { app, opts, active: new Map() } as unknown as RouteCtx;
  const handler = createImagingRoutes(ctx);
  const { server, url } = await listen(async (req, res) => {
    try {
      const parts = new URL(req.url ?? '/', 'http://x').pathname.split('/').filter(Boolean).slice(1);
      if ((await handler(req, res, req.method ?? 'GET', parts)) === NEXT) throw new HttpError(404, 'next');
    } catch (err) {
      if (res.headersSent) return void res.end();
      res.writeHead(err instanceof HttpError ? err.status : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message }));
    }
  });
  t.after(() => server.close());
  return async (path: string, method = 'GET', body?: unknown) => {
    const r = await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await r.text();
    let json: Any = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: r.status, json, text, headers: r.headers };
  };
}

test('t212d routes: the owner uses the studio (connect state without a host); members get 403, the demo 404', async (t) => {
  const { app, addPicture } = setup(t);
  const call = await serve(t, app);
  const home = await call('/studio');
  assert.equal(home.status, 200);
  assert.equal(home.json.status.gpu.state, 'connect');
  assert.deepEqual(home.json.sizes, ['square', 'portrait', 'landscape', 'wide']);
  const make = await call('/studio/make', 'POST', { prompt: 'a cat' });
  assert.equal(make.status, 200);
  assert.equal(make.json.gpu.state, 'connect', 'no failure, the connect card');
  assert.equal((await call('/studio/make', 'POST', { prompt: '' })).status, 400);
  const saved = await call('/studio/workflows', 'POST', { name: 'Tiny', workflow: { '1': { class_type: 'SaveImage', inputs: { images: ['2', 0], filename_prefix: 'x' } }, '2': { class_type: 'LoadImage', inputs: { image: 'a.png' } } } });
  assert.equal(saved.status, 200);
  const share = await call(`/studio/workflows/${saved.json.workflow.id}/share`);
  assert.match(share.headers.get('content-disposition') ?? '', /attachment; filename="Tiny\.comfy\.json"/);
  assert.equal((await call('/studio/styles', 'POST', { name: 'Ink', words: 'ink drawing' })).json.style.name, 'Ink');
  const ch = await call('/studio/characters', 'POST', { name: 'Bo', description: 'a small robot' });
  assert.equal(ch.json.character.name, 'Bo');
  const pics = [0, 1, 2, 3, 4].map((i) => addPicture(`x${i}.png`, png(20 + i, 20)).id);
  assert.equal((await call('/studio/train', 'POST', { name: 'S', pictures: pics, consent: { own: true } })).status, 400);
  const tr = await call('/studio/train', 'POST', { name: 'S', pictures: pics, consent: { own: true, others: true } });
  assert.equal(tr.status, 200);
  assert.equal((await call('/studio/train')).json.consent.own, 'These are my own pictures: I took or made them myself.');
  assert.equal((await call(`/studio/train/${tr.json.training.id}/start`, 'POST', {})).json.gpu.state, 'connect');
  const pid = app.planner!.projectId('Site')!;
  assert.equal((await call(`/studio/brand/${pid}`, 'PUT', { tagline: 'Hi' })).json.brand.tagline, 'Hi');
  const logo = addPicture('l.png', png(40, 40));
  const icons = await call(`/studio/assets/${pid}/icons`, 'POST', { libraryId: logo.id, sets: ['web'] });
  assert.equal(icons.status, 200);
  const file = await call(`/studio/assets/${pid}/file?path=${encodeURIComponent('assets/icons/web/icon-192.png')}`);
  assert.equal(file.headers.get('content-type'), 'image/png');
  assert.equal((await call(`/studio/assets/${pid}/file?path=${encodeURIComponent('../../sara.db')}`)).status, 404);
  for (const opts of [{ member: true }, { demo: true }]) {
    const other = await serve(t, app, opts);
    for (const [path, method] of [['/studio', 'GET'], ['/studio/make', 'POST'], [`/studio/brand/${pid}`, 'PUT'], ['/studio/train', 'POST']] as const) {
      const r = await other(path, method, method === 'GET' ? undefined : { prompt: 'x' });
      assert.equal(r.status, opts.member ? 403 : 404, `${JSON.stringify(opts)} ${method} ${path}`);
    }
  }
});

test('t212d tools: owner only; with no GPU host she says how to connect; she can never start a training he did not prepare', async (t) => {
  const { app } = setup(t);
  const tools = createImagingTools(() => app as Any);
  const tool = (n: string) => tools.find((x) => x.spec.name === n)!;
  const ctx = { signal: new AbortController().signal, workspaceDir: '' } as unknown as ToolContext;
  assert.equal(tool('image_make').defaultPermission, 'ask');
  assert.equal(tool('style_train').defaultPermission, 'ask');
  assert.equal(tool('image_studio').defaultPermission, 'auto');
  assert.equal(tool('image_make').isAvailable!(), true);
  assert.match(await tool('image_make').run({ prompt: 'a cat' }, ctx), /No GPU host is connected.*Settings → Models & usage → GPU/);
  assert.match(await tool('style_train').run({ training: 'anything' }, ctx), /prepares one himself.*picks his own pictures/);
  assert.match(await tool('image_studio').run({ show: 'status' }, ctx), /No GPU host/);
  assert.match(await tool('character_save').run({ name: 'Pip', description: 'a fox' }, ctx), /Saved: #\d+ Pip/);
  const member = Object.assign(Object.create(app), { member: { id: 'kid', child: () => true } });
  assert.equal(createImagingTools(() => member).every((x) => !x.isAvailable!()), true, 'members and kids: none');
});
