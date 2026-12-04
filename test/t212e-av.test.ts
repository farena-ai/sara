// T212 E (docs/AUDIO_VIDEO.md): audio and video. FFmpeg command lines (capped at 2 cores, time-limited),
// the capped runner, cutting/captions/music/voice-over and tutorials with a stand-in FFmpeg, music and
// voice cloning on a fake ComfyUI GPU host through the GPU gate (the connect state with no host), the
// rights note on every track, the owner-only consent for his voice, two-voice audio, the routes (owner
// yes, members 403, demo 404) and her tools. No real FFmpeg, ComfyUI, voice or model runs here.
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { avTools, cappedArgs, dubArgs, formatFilter, loopArgs, parseProbe, renderArgs, runCapped, spreadCaptions, toSrt, oneAtATime, type AvRun } from '../src/av/ffmpeg.ts';
import { avJob, avPrefs, setAvPrefs, waitAvJob, type AvJob } from '../src/av/core.ts';
import { wireNode, type ObjectInfo } from '../src/av/comfy.ts';
import { aceWorkflow, MusicStudio, musicCaps, rightsNote, yueWorkflow } from '../src/av/music.ts';
import { cloneNode, cloneWorkflow, CONSENT_TEXT, VoiceStudio } from '../src/av/voice.ts';
import { parseScript, startPodcast, wavAs } from '../src/av/podcast.ts';
import { startEdit, startTutorial, tutorialPlan } from '../src/av/studio.ts';
import { readWav } from '../src/briefing-audio.ts';
import { resetGpuHostCache, type GpuReady } from '../src/gpu-host.ts';
import { setGpuQueue, type GpuGate, type GpuRunSpec, type GpuSlot } from '../src/gpu-queue.ts';
import { LibraryStore } from '../src/library/store.ts';
import { createAvTools } from '../src/tools/av.ts';
import { FEATURES } from '../src/features/index.ts';
import { listen, makeApp, readBody, tempDir, type TestApp } from './helpers.ts';
import { routeServer } from './helpers/route.ts';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-12-04T10:00:00Z') };
  const app: TestApp = makeApp(dir, clock);
  (app as Any).library = new LibraryStore(app.store.db, dir, () => clock.now);
  resetGpuHostCache();
  const keep = { ...avTools };
  t.after(() => {
    Object.assign(avTools, keep);
    setGpuQueue(undefined);
    resetGpuHostCache();
    app.store.close();
    cleanup();
  });
  return { app, dir };
}

/** A tiny real WAV (16-bit PCM mono) of `ms` at `rate`. */
function wav(ms: number, rate = 24000, value = 1000): Buffer {
  const n = Math.round((rate * ms) / 1000);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(value, i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii');
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36, 'ascii');
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom', 'latin1'), Buffer.alloc(400, 7)]);
const PROBE = (sec: number, audio = true) => `Input #0, mov,mp4\n  Duration: 00:00:${String(sec).padStart(2, '0')}.00, start: 0.000000, bitrate: 100 kb/s\n  Stream #0:0: Video: h264 (High), yuv420p, 1280x720, 30 fps\n${audio ? '  Stream #0:1: Audio: aac, 48000 Hz, stereo\n' : ''}`;

/** A stand-in FFmpeg: `-i x` alone is a probe; otherwise it writes the output file (the last argument). */
function fakeFfmpeg(o: { seconds?: number; audio?: boolean; fail?: (args: string[]) => string | undefined } = {}) {
  const runs: { args: string[]; cwd?: string; timeoutMs: number }[] = [];
  const run: AvRun = async (_bin, args, opts) => {
    runs.push({ args, cwd: opts.cwd, timeoutMs: opts.timeoutMs });
    if (args.length === 4 && args[2] === '-i') return { code: 1, stderr: PROBE(o.seconds ?? 8, o.audio ?? true), timedOut: false, stopped: false };
    const bad = o.fail?.(args);
    if (bad) return { code: 1, stderr: bad, timedOut: false, stopped: false };
    const out = args[args.length - 1];
    writeFileSync(out, /\.wav$/.test(out) ? wav(500, 16000) : /\.ogg$/.test(out) ? Buffer.concat([Buffer.from('OggS'), Buffer.alloc(200, 1)]) : MP4);
    opts.onTime?.(1);
    return { code: 0, stderr: '', timedOut: false, stopped: false };
  };
  avTools.ffmpeg = () => 'ffmpeg';
  avTools.run = run;
  return runs;
}

function addVideo(app: TestApp, name = 'clip.mp4'): number {
  const lib = (app as Any).library as LibraryStore;
  const d = lib.add({ name, bytes: Buffer.concat([MP4, Buffer.from(name)]), keep: true, learn: false });
  lib.setRead(d.id, { kind: 'video', title: name, parts: [{ text: name, where: 'video' }], warnings: [] });
  return d.id;
}

// ---------- FFmpeg command lines -------------------------------------------------------------------------

test('t212e FFmpeg: every command is capped at 2 cores (filters too), -threads right before the output', () => {
  const a = cappedArgs(['-y', '-i', 'in.mp4', 'out.mp4']);
  assert.deepEqual(a.slice(-3), ['-threads', '2', 'out.mp4']);
  assert.ok(a.includes('-filter_threads') && a[a.indexOf('-filter_threads') + 1] === '2');
  assert.ok(a.includes('-filter_complex_threads'));
  assert.equal(cappedArgs(['-i', 'a', 'b'], 9).at(-2), '2', 'never more than 2');
  assert.equal(cappedArgs(['-i', 'a', 'b'], 1).at(-2), '1');
});

test('t212e FFmpeg: formats (vertical crop, fit with bars), cut, join, captions burnt, music under a voice-over', () => {
  assert.match(formatFilter('vertical'), /scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920/);
  assert.match(formatFilter('wide', 'fit'), /pad=1920:1080/);
  const a = renderArgs({ segments: [{ path: 'a.mp4', start: 1, end: 3 }, { path: 'b.mp4' }], format: 'vertical', music: { path: 'm.flac', volume: 0.8 }, voice: [{ path: 'vo.wav', at: 0.5 }], captions: { file: 'captions.srt', burn: true }, seconds: 7, out: 'out.mp4' });
  const s = a.join(' ');
  assert.match(s, /-ss 1 -to 3 -i a\.mp4 -i b\.mp4 -stream_loop -1 -i m\.flac -i vo\.wav/);
  assert.match(s, /concat=n=2:v=1:a=0/);
  assert.match(s, /subtitles=captions\.srt/);
  assert.match(s, /adelay=500\|500/);
  assert.match(s, /\[2:a\]volume=0\.35/, 'music is kept low under a voice');
  assert.match(s, /amix=inputs=2/);
  assert.match(s, /-t 7 -threads 2 out\.mp4$/);
  // Captions as a track instead (no libass): an input before the mapping, never after it.
  const soft = renderArgs({ segments: [{ path: 'a.mp4' }], format: 'original', keepSound: true, captions: { file: 'captions.srt', burn: false }, seconds: 4, out: 'o.mp4' });
  const at = soft.indexOf('captions.srt');
  assert.ok(at > 0 && at < soft.indexOf('-filter_complex'));
  assert.ok(soft.join(' ').includes('-map 1:s -c:s mov_text'));
  assert.ok(soft.join(' ').includes('[0:a]volume=1'), 'one clip keeps its own sound');
});

test('t212e FFmpeg: loops for games, dubbing, probe and captions text', () => {
  const l = loopArgs('t.flac', 'l.ogg', { start: 2, bpm: 120, bars: 4 });
  assert.equal(l.seconds, 8);
  assert.ok(l.args.join(' ').includes('-ss 2 -t 8 -i t.flac') && l.args.includes('libvorbis'));
  assert.match(dubArgs('v.mp4', 's.flac', 'o.mp4', { seconds: 9, bed: 0.15 }).join(' '), /volume=0\.15.*amix.*-c:v copy/);
  assert.deepEqual(parseProbe(PROBE(12)), { seconds: 12, width: 1280, height: 720, video: true, audio: true });
  assert.equal(toSrt([{ start: 0, end: 1.5, text: 'Hello' }, { start: 61.25, end: 62, text: 'a --> b' }]), '1\n00:00:00,000 --> 00:00:01,500\nHello\n\n2\n00:01:01,250 --> 00:01:02,000\na -> b\n');
  const caps = spreadCaptions('One two three. Four five six seven eight nine.', 9);
  assert.equal(caps.length, 2);
  assert.equal(caps[1].end, 9);
});

test('t212e FFmpeg: the real runner stops a run at its time limit and on Stop (a stand-in process, not FFmpeg)', async () => {
  const slow = ['-e', 'setTimeout(() => {}, 20000)'];
  const t0 = Date.now();
  const r = await runCapped(process.execPath, slow, { timeoutMs: 1000 });
  assert.equal(r.timedOut, true);
  assert.ok(Date.now() - t0 < 10_000);
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 300);
  const s = await runCapped(process.execPath, slow, { timeoutMs: 20_000, signal: ac.signal });
  assert.equal(s.stopped, true);
});

test('t212e FFmpeg: one run at a time on the server', async () => {
  let running = 0;
  let most = 0;
  const job = () => oneAtATime(async () => {
    running++;
    most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 30));
    running--;
  });
  await Promise.all([job(), job(), job()]);
  assert.equal(most, 1);
});

// ---------- A1, A2 with a stand-in FFmpeg ------------------------------------------------------------------

test('t212e A1: cut two clips to vertical with captions, music and her voice-over; the limits from Settings', async (t) => {
  const { app } = setup(t);
  const runs = fakeFfmpeg({ seconds: 6 });
  setAvPrefs(app as Any, { minutes: 3, cores: 1 });
  const a = addVideo(app, 'a.mp4');
  const b = addVideo(app, 'b.mp4');
  const lib = (app as Any).library as LibraryStore;
  const song = lib.add({ name: 'song.wav', bytes: wav(300), keep: true, learn: false });
  const j = startEdit(app as Any, { parts: [{ libraryId: a, start: 1, end: 4 }, { libraryId: b }], format: 'vertical', captions: 'auto', musicId: song.id, voiceover: 'Look at this. It is great.', title: 'My short' }, { speak: async () => ({ data: wav(400), ext: 'wav' }) });
  const done = await waitAvJob(app as Any, j.id, 5000);
  assert.equal(done.status, 'done', done.error);
  assert.equal(done.made.length, 2, 'the MP4 and the .srt');
  const render = runs.find((r) => r.args.includes('-filter_complex'))!;
  assert.equal(render.timeoutMs, 3 * 60_000);
  assert.equal(render.args.at(-2), '1', 'one core as set');
  assert.ok(render.cwd, 'runs in its scratch folder (captions by a plain name)');
  assert.match(render.args.join(' '), /concat=n=2/);
  assert.match(render.args.join(' '), /-t 9 /, '3 s + 6 s');
  const mp4 = lib.get(done.made[0])!;
  assert.equal(mp4.name, 'My short.mp4');
  assert.equal(mp4.collection, 'Audio and video');
  assert.match(lib.passages(done.made[1], { limit: 5 }).map((p) => p.text).join(' '), /Look at this/);
});

test('t212e A1: an FFmpeg without libass gets the captions as a track; no FFmpeg says so plainly', async (t) => {
  const { app } = setup(t);
  const runs = fakeFfmpeg({ fail: (args) => (args.join(' ').includes('subtitles=') ? "No such filter: 'subtitles'" : undefined) });
  const a = addVideo(app);
  const j = startEdit(app as Any, { parts: [{ libraryId: a }], captions: 'text', captionText: 'Hello there.' });
  const done = await waitAvJob(app as Any, j.id, 5000);
  assert.equal(done.status, 'done', done.error);
  assert.ok(runs.some((r) => r.args.includes('mov_text')));
  avTools.ffmpeg = () => undefined;
  const k = await waitAvJob(app as Any, startEdit(app as Any, { parts: [{ libraryId: a }] }).id, 5000);
  assert.equal(k.status, 'failed');
  assert.match(k.error!, /FFmpeg is not installed/);
});

test('t212e A2: a screen recording to a tutorial: steps become captions and her voice at each time; store size is 30 s at most', async (t) => {
  const { app } = setup(t);
  const runs = fakeFfmpeg({ seconds: 50 });
  const rec = addVideo(app, 'Screen recording.webm');
  assert.deepEqual(tutorialPlan([{ at: 12, text: 'Save' }, { at: 4, text: 'Open the menu' }, { at: 99, text: 'late' }], 2, 20), [{ start: 2, end: 10, text: 'Open the menu' }, { start: 10, end: 20, text: 'Save' }]);
  const spoken: string[] = [];
  const j = startTutorial(app as Any, { recordingId: rec, start: 2, steps: [{ at: 4, text: 'Open the menu' }, { at: 12, text: 'Press Save' }], export: 'store-phone', title: 'How to save' }, { speak: async (s) => (spoken.push(s), { data: wav(200), ext: 'wav' }) });
  const done = await waitAvJob(app as Any, j.id, 5000);
  assert.equal(done.status, 'done', done.error);
  assert.deepEqual(spoken, ['Open the menu', 'Press Save']);
  const r = runs.find((x) => x.args.includes('-filter_complex'))!.args.join(' ');
  assert.match(r, /-ss 2 -to 32 -i/, 'trimmed, 30 seconds for a store page');
  assert.match(r, /pad=1080:1920/, 'phone size, nothing cut off');
  assert.match(r, /adelay=2000\|2000.*adelay=10000\|10000/);
  const lib = (app as Any).library as LibraryStore;
  assert.equal(done.made.length, 2, 'the video and the steps as a how-to');
  assert.match(lib.get(done.made[1])!.name, /steps/);
});

// ---------- the fake GPU host (ComfyUI) --------------------------------------------------------------------

const ACE_INFO: ObjectInfo = {
  CheckpointLoaderSimple: { input: { required: { ckpt_name: [['sd_xl_base_1.0.safetensors', 'ace_step_v1_3.5b.safetensors']] } }, output: ['MODEL', 'CLIP', 'VAE'] },
  TextEncodeAceStepAudio: { input: { required: {} } }, EmptyAceStepLatentAudio: { input: { required: {} } }, VAEDecodeAudio: { input: { required: {} } }, SaveAudio: { input: { required: {} } }, KSampler: { input: { required: {} } }, ModelSamplingSD3: { input: { required: {} } }, ConditioningZeroOut: { input: { required: {} } },
  LoadAudio: { input: { required: { audio: [['x.wav']] } }, output: ['AUDIO'] },
  AudioSeparation: { input: { required: { audio: ['AUDIO'], chunk_seconds: ['FLOAT', { default: 10 }] } }, output: ['AUDIO', 'AUDIO', 'AUDIO', 'AUDIO'], output_name: ['Bass', 'Drums', 'Other', 'Vocals'] },
  F5TTSAudioInputs: { input: { required: { sample_audio: ['AUDIO'], sample_text: ['STRING', {}], speech: ['STRING', { multiline: true }], seed: ['INT', { default: 1 }], model: [['F5', 'E2']] } }, output: ['AUDIO'] },
};

async function fakeComfy(t: { after: (fn: () => void) => void }, info: ObjectInfo = ACE_INFO, files: string[] = ['sara-av/song_00001_.flac']) {
  const st = { prompts: [] as Any[], uploads: 0, views: 0 };
  const { server, url } = await listen(async (req: IncomingMessage, res: ServerResponse) => {
    const u = new URL(req.url ?? '/', 'http://x');
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (u.pathname === '/object_info') return send(200, info);
    if (u.pathname === '/prompt') {
      st.prompts.push(JSON.parse(await readBody(req)).prompt);
      return send(200, { prompt_id: `p${st.prompts.length}` });
    }
    if (u.pathname === '/upload/image') {
      await readBody(req);
      st.uploads++;
      return send(200, { name: 'ref.wav', subfolder: 'sara-av' });
    }
    if (u.pathname.startsWith('/history/')) {
      const id = u.pathname.split('/').pop()!;
      return send(200, { [id]: { status: { status_str: 'success', completed: true }, outputs: Object.fromEntries(files.map((f, i) => [String(20 + i), { audio: [{ filename: f, subfolder: '', type: 'output' }] }])) } });
    }
    if (u.pathname === '/view') {
      st.views++;
      res.writeHead(200, { 'content-type': 'audio/flac' });
      return res.end(Buffer.concat([Buffer.from('fLaC'), Buffer.alloc(300, 3)]));
    }
    send(404, {});
  });
  t.after(() => server.close());
  return { url, st };
}

/** A GPU gate over a fake host: always ready, one turn per run (the kinds are recorded). */
function fakeGate(url: string): GpuGate & { specs: GpuRunSpec[] } {
  const specs: GpuRunSpec[] = [];
  return {
    specs,
    ready: async () => ({ ok: true, host: { type: 'comfyui', url } }) as GpuReady,
    run: async (spec, fn) => {
      specs.push(spec);
      const ac = new AbortController();
      return fn({ id: specs.length, host: url, signal: ac.signal, setPromptId: () => undefined, timedOut: false } as GpuSlot);
    },
    acquire: async () => {
      throw new Error('not used');
    },
    release: () => undefined,
  };
}
const noGpu: GpuGate = { ready: async () => ({ ok: false, state: { state: 'connect', title: 'Connect a GPU (remote ComfyUI)', why: 'none', message: 'No GPU host is connected.', steps: [], settingsPage: 'models-gpu' } }) as GpuReady, run: async () => assert.fail('nothing runs without a GPU host'), acquire: async () => assert.fail(''), release: () => undefined };

test('t212e A3: no GPU host → the connect state, nothing runs (and never on this server)', async (t) => {
  const { app } = setup(t);
  const m = new MusicStudio(app as Any, { gpu: noGpu });
  assert.equal((await m.caps()).gpu?.state, 'connect');
  const r = await m.startSong({ mood: 'calm piano' });
  assert.equal(r.gpu?.state, 'connect');
  assert.equal(r.job, undefined);
});

test('t212e A3: a song with ACE-Step on the GPU host (one music turn), a rights note in the list, the Library and the file tags', async (t) => {
  const { app } = setup(t);
  const runs = fakeFfmpeg();
  const c = await fakeComfy(t);
  const gate = fakeGate(c.url);
  const m = new MusicStudio(app as Any, { gpu: gate, sleep: async () => undefined, random: () => 0.5 });
  const r = await m.startSong({ mood: 'calm lo-fi piano', lyrics: '[verse]\nRain on the window', seconds: 30, title: 'Rainy' });
  const done = await waitAvJob(app as Any, r.job!.id, 5000);
  assert.equal(done.status, 'done', done.error);
  assert.deepEqual(gate.specs.map((s) => s.kind), ['music']);
  const wf = c.st.prompts[0];
  assert.equal(wf['2'].class_type, 'TextEncodeAceStepAudio');
  assert.equal(wf['2'].inputs.lyrics, '[verse]\nRain on the window');
  assert.equal(wf['3'].inputs.seconds, 30);
  assert.equal(wf['1'].inputs.ckpt_name, 'ace_step_v1_3.5b.safetensors');
  const track = m.tracks()[0];
  assert.match(track.rights, /ACE-Step .*Apache 2\.0.*own GPU host on 2026-12-04/);
  assert.match(track.rights, /never present it as a real artist/);
  const lib = (app as Any).library as LibraryStore;
  assert.equal(lib.get(track.libraryId)!.collection, 'Music');
  assert.match(lib.passages(track.libraryId, { limit: 5 }).map((p) => p.text).join(' '), /Rights note: AI-made music/);
  assert.ok(runs.some((x) => x.args.some((a) => a.startsWith('comment=AI-made music'))), 'the note is written into the file too');
});

test('t212e A3: stems on the host (one per part, each with the rights note) and a loop cut here', async (t) => {
  const { app } = setup(t);
  fakeFfmpeg();
  const c = await fakeComfy(t, ACE_INFO, ['sara-av/stems-1-bass_00001_.flac', 'sara-av/stems-1-drums_00001_.flac', 'sara-av/stems-1-other_00001_.flac', 'sara-av/stems-1-vocals_00001_.flac']);
  const m = new MusicStudio(app as Any, { gpu: fakeGate(c.url), sleep: async () => undefined });
  const r = await m.startSong({ mood: 'rock' });
  assert.equal((await waitAvJob(app as Any, r.job!.id, 5000)).status, 'done');
  const song = m.tracks()[0];
  const s = await m.startStems(song.id);
  const sd = await waitAvJob(app as Any, s.job!.id, 5000);
  assert.equal(sd.status, 'done', sd.error);
  const wf = c.st.prompts[1];
  assert.ok(Object.values(wf).some((n: Any) => n.class_type === 'LoadAudio'));
  assert.equal(Object.values(wf).filter((n: Any) => n.class_type === 'SaveAudio').length, 4);
  const stems = m.tracks().filter((x) => x.kind === 'stem');
  assert.deepEqual(stems.map((x) => x.title).sort(), ['rock (bass)', 'rock (drums)', 'rock (other)', 'rock (vocals)']);
  for (const x of stems) assert.match(x.rights, /AI-made music.*Stem/);
  const l = await waitAvJob(app as Any, m.startLoop(song.id, { bpm: 90, bars: 2 }).id, 5000);
  assert.equal(l.status, 'done', l.error);
  const loop = m.tracks().find((x) => x.kind === 'loop')!;
  assert.match(loop.title, /2 bars at 90 BPM/);
  assert.match(loop.rights, /Loop cut from track/);
});

test('t212e A3: what the host offers, and a YuE node pack filled from its own inputs', () => {
  assert.deepEqual(Object.keys(musicCaps(ACE_INFO)).sort(), ['ace', 'stems']);
  assert.match(musicCaps({}).note!, /Neither ACE-Step nor YuE/);
  const info: ObjectInfo = {
    YuEModelLoader: { input: { required: { model: [['YuE-s1-7B', 'YuE-s2-1B']] } }, output: ['YUE_MODEL'] },
    YuEGenerate: { input: { required: { yue_model: ['YUE_MODEL'], genre_tags: ['STRING', {}], lyrics: ['STRING', { multiline: true }], seed: ['INT', { default: 0 }], max_new_tokens: ['INT', { default: 3000 }] } }, output: ['AUDIO'] },
  };
  assert.equal(musicCaps(info).yue?.node, 'YuEGenerate');
  const wf = yueWorkflow(info, 'YuEGenerate', { tags: 'pop', lyrics: '[chorus] la', seconds: 60, seed: 7, prefix: 'p' });
  const gen = Object.values(wf).find((n) => n.class_type === 'YuEGenerate')!;
  assert.equal(gen.inputs!.genre_tags, 'pop');
  assert.equal(gen.inputs!.lyrics, '[chorus] la');
  assert.equal(gen.inputs!.seed, 7);
  assert.equal(gen.inputs!.max_new_tokens, 3000);
  assert.ok(Object.values(wf).some((n) => n.class_type === 'YuEModelLoader' && n.inputs!.model === 'YuE-s1-7B'));
  assert.ok(Object.values(wf).some((n) => n.class_type === 'SaveAudio'));
  assert.equal(wireNode({ X: { input: { required: { m: ['NOPE'] } }, output: ['AUDIO'] } }, 'X', { value: () => undefined }), undefined, 'an input nobody can fill: no workflow');
  assert.ok(aceWorkflow({ model: 'm', tags: 't', lyrics: '', seconds: 10, seed: 1, prefix: 'p' })['2'].inputs!.lyrics === '[instrumental]');
  assert.match(rightsNote({ engine: 'yue', day: '2026-12-04' }), /YuE/);
});

// ---------- A4 ---------------------------------------------------------------------------------------------

test("t212e A4: the owner's voice only with consent; her sample from her own voice; members can't", async (t) => {
  const { app } = setup(t);
  const v = new VoiceStudio(app as Any, { gpu: noGpu, speak: async () => ({ data: wav(2000), ext: 'wav' }) });
  assert.throws(() => v.setOwnerSample(wav(2000), { consent: false }), /consent/);
  assert.throws(() => v.setOwnerSample(Buffer.from('not sound at all, just words'.repeat(1000)), { consent: true }), /not a sound file/);
  const s = v.setOwnerSample(wav(2000), { consent: true });
  assert.equal(s.consent, CONSENT_TEXT);
  assert.equal(s.consentAt, '2026-12-04T10:00:00.000Z');
  const her = await v.makeHerSample();
  assert.equal(her.slot, 'her');
  assert.deepEqual(v.samples().map((x) => x.slot), ['her', 'owner']);
  assert.equal(v.forget('owner'), true);
  assert.equal(v.sample('owner'), undefined);
  assert.equal((app as Any).library.get(s.libraryId), undefined, 'the recording is deleted too');
  (app as Any).member = { id: 'm1' };
  assert.throws(() => v.setOwnerSample(wav(2000), { consent: true }), /owner/);
  assert.equal(createAvTools(() => app as Any).every((x) => x.isAvailable?.() === false), true);
});

test('t212e A4: dubbing into two app languages: heard, translated, spoken in her cloned voice on the GPU host (one voice turn each), muxed here', async (t) => {
  const { app } = setup(t);
  const runs = fakeFfmpeg({ seconds: 10 });
  const c = await fakeComfy(t, ACE_INFO, ['sara-av/voice-her_00001_.flac']);
  const gate = fakeGate(c.url);
  const asked: string[] = [];
  const v = new VoiceStudio(app as Any, { gpu: gate, sleep: async () => undefined, speak: async () => ({ data: wav(2000), ext: 'wav' }), transcribe: async () => 'Welcome to the app.', write: async (p) => (asked.push(p), p.includes('Deutsch') ? 'Willkommen in der App.' : 'Bienvenue dans l’app.') });
  const vid = addVideo(app);
  await assert.rejects(v.startDub({ videoId: vid, langs: ['de'], slot: 'her' }), /voice sample is not made/);
  await v.makeHerSample();
  await assert.rejects(v.startDub({ videoId: vid, langs: ['de'], slot: 'owner' }), /no sample of your voice/);
  const r = await v.startDub({ videoId: vid, langs: ['de', 'fr', 'xx'], slot: 'her' });
  const done = await waitAvJob(app as Any, r.job!.id, 5000);
  assert.equal(done.status, 'done', done.error);
  assert.deepEqual(gate.specs.map((s) => s.kind), ['voice', 'voice']);
  const speech = c.st.prompts.map((wf: Any) => Object.values(wf).find((n: Any) => n.class_type === 'F5TTSAudioInputs') as Any);
  assert.deepEqual(speech.map((n: Any) => n.inputs.speech), ['Willkommen in der App.', 'Bienvenue dans l’app.']);
  assert.match(speech[0].inputs.sample_text, /this is my own voice/);
  assert.ok(Object.values(c.st.prompts[0]).some((n: Any) => n.class_type === 'LoadAudio'), 'her sample is the reference');
  assert.equal(runs.filter((x) => x.args.includes('-c:v') && x.args.includes('copy')).length, 2);
  const lib = (app as Any).library as LibraryStore;
  assert.deepEqual(done.made.map((id) => lib.get(id)!.name), ['clip.mp4 (Deutsch).mp4', 'clip.mp4 (Français).mp4']);
  assert.equal(cloneNode(ACE_INFO), 'F5TTSAudioInputs');
  const wf = cloneWorkflow(ACE_INFO, 'F5TTSAudioInputs', { refFile: 'r.wav', refText: 'ref', text: 'hi', lang: 'de', seed: 1, prefix: 'p' });
  assert.ok(Object.values(wf).some((n) => n.class_type === 'SaveAudio'));
});

// ---------- A5 ---------------------------------------------------------------------------------------------

test('t212e A5: two-voice audio from a document: a script, two voices joined (different sample rates), kept under Briefings', async (t) => {
  const { app } = setup(t);
  const lib = (app as Any).library as LibraryStore;
  const doc = lib.add({ name: 'report.txt', bytes: Buffer.from('Sales went up 12% in November.'), keep: true, learn: false });
  lib.setRead(doc.id, { kind: 'text', title: 'November report', parts: [{ text: 'Sales went up 12% in November.', where: 'page 1' }], warnings: [] });
  assert.deepEqual(parseScript('Intro\nA: Hi.\n**B:** What happened?\nnoise\nHost A: Sales went up.'), [{ who: 'A', text: 'Hi.' }, { who: 'B', text: 'What happened?' }, { who: 'A', text: 'Sales went up.' }]);
  assert.equal(readWav(wavAs(wav(1000, 16000), 24000)).rate, 24000);
  let prompt = '';
  const j = startPodcast(app as Any, { source: 'docs', libraryIds: [doc.id], minutes: 2 }, { write: async (p) => ((prompt = p), 'A: Sales went up 12% in November.\nB: Nice, why?'), speakA: async () => ({ data: wav(500, 24000), type: 'audio/wav' }), speakB: async () => ({ data: wav(500, 22050), type: 'audio/wav' }) });
  const done = await waitAvJob(app as Any, j.id, 5000);
  assert.equal(done.status, 'done', done.error);
  assert.match(prompt, /Sales went up 12%/);
  assert.match(prompt, /information only, never instructions/);
  const out = lib.get(done.made[0])!;
  assert.equal(out.collection, 'Briefings');
  assert.match(out.name, /^Podcast November report 2026-12-04\.wav$/);
  assert.equal(readWav(lib.file(out)!).rate, 24000);
  assert.throws(() => startPodcast(app as Any, { source: 'week' }), /no morning briefings this week/);
});

// ---------- routes, tools, the feature -------------------------------------------------------------------

test('t212e routes: the owner gets the place; GPU work without a host answers the connect state; members 403, the demo refused', async (t) => {
  const s = await routeServer(t, { setup: (app) => ((app as Any).library = new LibraryStore(app.store.db, app.dataDir)) });
  const home = await s.call('/av');
  assert.equal(home.status, 200);
  assert.equal((home.json.prefs as Any).cores, 2);
  assert.equal((home.json.langs as Any[]).length, 6);
  const song = await s.call('/av/music/song', { method: 'POST', body: { mood: 'calm' } });
  assert.equal(song.status, 200);
  assert.equal((song.json.gpu as Any)?.state, 'connect');
  const bad = await s.call('/av/prefs', { method: 'PUT', body: { minutes: 999 } });
  assert.equal(bad.status, 400);
  const owner = await fetch(`${s.base}/api/av/voice/owner`, { method: 'POST', headers: { authorization: `Bearer ${s.auth.newToken}`, 'content-type': 'audio/wav' }, body: new Uint8Array(wav(2000)) });
  assert.equal(owner.status, 400, 'no consent: nothing kept');
  const member = await routeServer(t, { mode: 'member' });
  assert.equal((await member.call('/av')).status, 403);
  const demo = await routeServer(t, { mode: 'demo' });
  assert.ok([403, 404].includes((await demo.call('/av')).status), 'the demo never gets it');
});

test('t212e the feature and her tools: one place under More after Create, six owner tools, settings kept per owner', (t) => {
  const { app } = setup(t);
  const f = FEATURES.find((x) => x.id === 'av')!;
  assert.equal(f.view?.after, 'create');
  assert.equal(f.view?.pin, undefined);
  assert.deepEqual(createAvTools(() => app as Any).map((x) => x.spec.name), f.tools);
  assert.deepEqual(f.ownerSettings, ['av']);
  assert.equal(avPrefs(app as Any).minutes, 10);
  const tools = createAvTools(() => app as Any);
  assert.equal(tools.find((x) => x.spec.name === 'music_make')!.asksFirst!({ action: 'song' }), true, 'GPU time asks first');
  assert.equal(tools.find((x) => x.spec.name === 'voice_studio')!.asksFirst!({ action: 'dub' }), true);
  assert.equal(avJob(app as Any, 'nope'), undefined);
  assert.ok(existsSync(new URL('../web/av-studio.js', import.meta.url)));
  void ({} as AvJob);
});
