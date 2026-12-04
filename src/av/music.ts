// T212 E A3 (docs/AUDIO_VIDEO.md "Music"): songs from lyrics or a mood with ACE-Step or YuE through
// ComfyUI on the connected GPU host (one turn in the GPU queue each), stems (a sound-splitting node on
// the host), loops for games (cut here with FFmpeg: processor work, capped and time-limited), and a
// rights note on every track: in the list, in the Library text and written into the file's tags.
// No GPU host: the shared "Connect a GPU (remote ComfyUI)" state; nothing runs on this server's processor.
import { en, enf } from '../i18n.ts';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import { defineSchema, ensureSchema } from '../db-schema.ts';
import type { ComfyWorkflow } from '../image-engines.ts';
import type { GpuConnectState } from '../gpu-host.ts';
import { gpuGate, type GpuGate } from '../gpu-queue.ts';
import { detectMinorSexualContent } from '../safety.ts';
import { choicesOf, findSoundNode, objectInfo, queuePrompt, saveAudioOutputs, uploadInput, viewFile, waitForSound, wireNode, type ComfyIO, type ObjectInfo } from './comfy.ts';
import { AvError, clipText, ffmpeg, keepResult, startAvJob, withScratch, type AvJob } from './core.ts';
import { loopArgs, tagArgs } from './ffmpeg.ts';

export type MusicEngine = 'ace' | 'yue';
export interface MusicCaps {
  /** No GPU host: the page draws the connect card. */
  gpu?: GpuConnectState;
  ace?: { model: string };
  yue?: { node: string };
  stems?: { node: string };
  /** Why an engine is not offered (plain English). */
  note?: string;
}

export interface Track {
  id: number;
  libraryId: number;
  title: string;
  kind: 'song' | 'stem' | 'loop';
  engine: string;
  model: string;
  prompt: string;
  lyrics: string;
  seconds: number | null;
  parentId: number | null;
  /** The rights note (every track has one). */
  rights: string;
  createdAt: string;
}

const SCHEMA = defineSchema('av-music', 1, (db) => {
  db.exec(`CREATE TABLE IF NOT EXISTS av_tracks (
    id INTEGER PRIMARY KEY AUTOINCREMENT, library_id INTEGER NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL,
    engine TEXT NOT NULL, model TEXT NOT NULL DEFAULT '', prompt TEXT NOT NULL DEFAULT '', lyrics TEXT NOT NULL DEFAULT '',
    seconds REAL, parent_id INTEGER, rights TEXT NOT NULL, created_at TEXT NOT NULL)`);
});

const LICENCE: Record<MusicEngine, string> = {
  ace: 'ACE-Step (open model, Apache 2.0 licence)',
  yue: 'YuE (open model, Apache 2.0 licence)',
};

/** The rights note of a track: what made it, where, when, and what that means for using it. */
export function rightsNote(o: { engine: MusicEngine; model?: string; day: string; from?: string }): string {
  return [
    `AI-made music: ${LICENCE[o.engine]}${o.model ? `, model file ${o.model}` : ''}, run on your own GPU host on ${o.day}${o.from ? `; ${o.from}` : ''}.`,
    'No recording, voice or melody of a real artist was given to the model by this app.',
    'You may use it in your own projects; check the model licence and each platform’s rules on AI music before you sell or upload it, and never present it as a real artist’s work or voice.',
  ].join(' ');
}

/** ACE-Step 1.0 in ComfyUI's own nodes: tags (the mood and style) and lyrics → a FLAC. */
export function aceWorkflow(p: { model: string; tags: string; lyrics: string; seconds: number; seed: number; prefix: string }): ComfyWorkflow {
  return {
    '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: p.model } },
    '2': { class_type: 'TextEncodeAceStepAudio', inputs: { clip: ['1', 1], tags: p.tags, lyrics: p.lyrics || '[instrumental]', lyrics_strength: 0.99 } },
    '3': { class_type: 'EmptyAceStepLatentAudio', inputs: { seconds: p.seconds, batch_size: 1 } },
    '4': { class_type: 'ModelSamplingSD3', inputs: { model: ['1', 0], shift: 5 } },
    '5': { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['2', 0] } },
    '6': { class_type: 'KSampler', inputs: { model: ['4', 0], positive: ['2', 0], negative: ['5', 0], latent_image: ['3', 0], seed: p.seed, steps: 50, cfg: 5, sampler_name: 'euler', scheduler: 'simple', denoise: 1 } },
    '7': { class_type: 'VAEDecodeAudio', inputs: { samples: ['6', 0], vae: ['1', 2] } },
    '8': { class_type: 'SaveAudio', inputs: { audio: ['7', 0], filename_prefix: p.prefix } },
  };
}
const ACE_NODES = ['TextEncodeAceStepAudio', 'EmptyAceStepLatentAudio', 'VAEDecodeAudio', 'SaveAudio', 'CheckpointLoaderSimple', 'KSampler', 'ModelSamplingSD3', 'ConditioningZeroOut'];

/** What the host can make, from its /object_info. */
export function musicCaps(info: ObjectInfo): MusicCaps {
  const out: MusicCaps = {};
  const model = choicesOf(info, 'CheckpointLoaderSimple', 'ckpt_name').find((x) => /ace[-_ ]?step/i.test(x));
  if (model && ACE_NODES.every((n) => n in info)) out.ace = { model };
  const yue = findSoundNode(info, /yue/i, (c) => Object.keys({ ...info[c].input?.required, ...info[c].input?.optional }).some((k) => /lyric/i.test(k)));
  if (yue) out.yue = { node: yue };
  const stems = Object.keys(info)
    .filter((c) => /separat|demucs|stem/i.test(c) && (info[c].output ?? []).filter((t) => t === 'AUDIO').length >= 2)
    .sort()[0];
  if (stems) out.stems = { node: stems };
  if (!out.ace && !out.yue) out.note = 'Neither ACE-Step nor YuE is installed on the GPU host. Add the ACE-Step checkpoint (ace_step_v1_3.5b) to ComfyUI’s models/checkpoints, or a YuE node pack, with ComfyUI Manager.';
  return out;
}

/** The YuE node of the host's own node pack, filled by its input names. */
export function yueWorkflow(info: ObjectInfo, node: string, p: { tags: string; lyrics: string; seconds: number; seed: number; prefix: string }): ComfyWorkflow {
  const w = wireNode(info, node, {
    value: (_cls, input, spec) => {
      const type = spec[0];
      if (/lyric/i.test(input)) return p.lyrics || '[instrumental]';
      if (/genre|tags?$|style|prompt|description/i.test(input) && type === 'STRING') return p.tags;
      if (/seed/i.test(input) && (type === 'INT' || type === 'FLOAT')) return p.seed;
      if (/^(seconds|duration|length_seconds)$/i.test(input) && (type === 'INT' || type === 'FLOAT')) return p.seconds;
      return undefined;
    },
  });
  if (!w) throw new AvError(enf("The YuE node on the GPU host ({node}) needs inputs this app can't fill. Use ACE-Step, or ask in chat with the node's name.", { node }));
  if (!saveAudioOutputs(info, w.wf, w.id, p.prefix).length) throw new AvError(enf('The YuE node on the GPU host ({node}) gives no sound.', { node }));
  return w.wf;
}

/** The host's sound-splitting node on one uploaded track; one SaveAudio per part (vocals, drums…). */
export function stemsWorkflow(info: ObjectInfo, node: string, file: string, prefix: string): { wf: ComfyWorkflow; parts: string[] } {
  const w = wireNode(info, node, {
    value: () => undefined,
    source: (type) => (type === 'AUDIO' ? { class_type: 'LoadAudio', inputs: { audio: file } } : undefined),
  });
  if (!w) throw new AvError(enf("The sound-splitting node on the GPU host ({node}) needs inputs this app can't fill.", { node }));
  return { wf: w.wf, parts: saveAudioOutputs(info, w.wf, w.id, prefix) };
}

export interface SongAsk {
  /** The mood, style or genre ("calm lo-fi piano, rainy night"). */
  mood: string;
  lyrics?: string;
  seconds?: number;
  engine?: MusicEngine;
  title?: string;
  conversationId?: string;
}

export interface MusicDeps {
  gpu?: GpuGate;
  fetch?: ComfyIO['fetch'];
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const day = (app: AppContext) => app.now().toISOString().slice(0, 10);
const extOf = (name: string) => (/\.(\w{2,5})$/.exec(name)?.[1] ?? 'flac').toLowerCase();
const mime = (ext: string) => ({ flac: 'audio/flac', wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg', opus: 'audio/ogg', m4a: 'audio/mp4' })[ext] ?? 'application/octet-stream';

/** The owner's music (tracks in the Library, collection "Music"). */
export class MusicStudio {
  readonly #app: AppContext;
  readonly #deps: MusicDeps;

  constructor(app: AppContext, deps: MusicDeps = {}) {
    this.#app = app;
    this.#deps = deps;
    ensureSchema(app.store.db, SCHEMA);
  }

  #gate(): GpuGate {
    return this.#deps.gpu ?? gpuGate(this.#app.settings, { vault: this.#app.vault });
  }

  /** What can be made now (the connect state when no GPU host is ready). */
  async caps(): Promise<MusicCaps> {
    const r = await this.#gate().ready('music');
    if (!r.ok) return { gpu: r.state };
    try {
      return musicCaps(await objectInfo({ base: r.host.url, fetch: this.#deps.fetch }));
    } catch (err) {
      return { note: (err as Error).message };
    }
  }

  tracks(limit = 100): Track[] {
    const rows = this.#app.store.db.prepare('SELECT * FROM av_tracks ORDER BY id DESC LIMIT ?').all(limit) as Record<string, unknown>[];
    return rows.map(toTrack).filter((t) => this.#app.library?.get(t.libraryId));
  }

  track(id: number): Track | undefined {
    const r = this.#app.store.db.prepare('SELECT * FROM av_tracks WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return r ? toTrack(r) : undefined;
  }

  #add(t: Omit<Track, 'id' | 'createdAt'>): Track {
    const id = Number(
      this.#app.store.db
        .prepare('INSERT INTO av_tracks (library_id, title, kind, engine, model, prompt, lyrics, seconds, parent_id, rights, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(t.libraryId, t.title, t.kind, t.engine, t.model, t.prompt, t.lyrics, t.seconds, t.parentId, t.rights, this.#app.now().toISOString()).lastInsertRowid,
    );
    return this.track(id)!;
  }

  #keep(name: string, bytes: Buffer, t: Omit<Track, 'id' | 'createdAt' | 'libraryId'>): Track {
    const text = [`${t.title} (${t.kind}${t.engine ? `, ${t.engine}` : ''})`, t.prompt && `Mood: ${t.prompt}`, t.lyrics && `Lyrics:\n${t.lyrics}`, `Rights note: ${t.rights}`].filter(Boolean).join('\n');
    const libraryId = keepResult(this.#app, { name, bytes, kind: 'audio', text, collection: 'Music' });
    return this.#add({ ...t, libraryId });
  }

  /** A new song on the GPU host (returns at once with the job; the connect state when no host). */
  async startSong(a: SongAsk): Promise<{ job?: AvJob; gpu?: GpuConnectState }> {
    const mood = clipText(a.mood, 400);
    const lyrics = String(a.lyrics ?? '').replace(/\r/g, '').trim().slice(0, 4000);
    if (!mood && !lyrics) throw new AvError(en('Say the mood or style, or give the lyrics.'));
    if (this.#app.member?.child?.()) throw new AvError(en('Making music is off in kid mode.'), 403);
    if (detectMinorSexualContent(`${mood}\n${lyrics}`)) throw new AvError(en("No. I won't make anything sexual involving minors, ever."));
    const seconds = Math.max(10, Math.min(240, Math.round(Number(a.seconds) || 60)));
    const gate = this.#gate();
    const ready = await gate.ready('music');
    if (!ready.ok) return { gpu: ready.state };
    const title = clipText(a.title, 80) || clipText(mood, 60) || 'Song';
    const job = startAvJob(this.#app, { kind: 'song', label: `Song: ${title}`, conversationId: a.conversationId }, async (io) => {
      io.step('Waiting for its turn on the GPU…');
      const got = await gate.run({ kind: 'music', label: `Song: ${title}`.slice(0, 80), source: 'music', payload: { type: 'song', mood, lyrics: lyrics.slice(0, 2000), seconds, engine: a.engine ?? null, title }, signal: io.signal }, async (slot) => {
        const d: ComfyIO = { base: slot.host, fetch: this.#deps.fetch };
        io.step('Looking at what the GPU host has…');
        const info = await objectInfo(d, slot.signal);
        const caps = musicCaps(info);
        const engine: MusicEngine | undefined = a.engine === 'yue' ? (caps.yue ? 'yue' : undefined) : a.engine === 'ace' ? (caps.ace ? 'ace' : undefined) : caps.ace ? 'ace' : caps.yue ? 'yue' : undefined;
        if (!engine) throw new AvError(a.engine ? enf('{engine} is not installed on the GPU host.', { engine: a.engine === 'yue' ? 'YuE' : 'ACE-Step' }) : caps.note!);
        const seed = Math.floor((this.#deps.random ?? Math.random)() * 2 ** 32);
        const prefix = 'sara-av/song';
        const wf = engine === 'ace' ? aceWorkflow({ model: caps.ace!.model, tags: mood || 'song', lyrics, seconds, seed, prefix }) : yueWorkflow(info, caps.yue!.node, { tags: mood, lyrics, seconds, seed, prefix });
        io.step('Sending it to ComfyUI…');
        const id = await queuePrompt(d, wf, slot.signal);
        slot.setPromptId(id);
        io.step('ComfyUI is making the song…');
        const files = await waitForSound(d, id, { signal: slot.signal, sleep: this.#deps.sleep });
        const bytes = await viewFile(d, files[0], slot.signal);
        return { bytes, ext: extOf(files[0].filename), engine, model: engine === 'ace' ? caps.ace!.model : caps.yue!.node };
      });
      // Off the GPU: the rights note into the file's tags (FFmpeg here, capped), then the Library.
      io.step('Saving it to the Library…');
      const rights = rightsNote({ engine: got.engine, model: got.model, day: day(this.#app), from: lyrics ? 'from your lyrics and mood' : 'from your mood words' });
      const tagged = await this.#tag(got.bytes, got.ext, title, rights, io.signal);
      const t = this.#keep(`${title}.${tagged.ext}`, tagged.bytes, { title, kind: 'song', engine: got.engine, model: got.model, prompt: mood, lyrics, seconds, parentId: null, rights });
      return { made: [t.libraryId], tracks: [t.id], note: `Rights note: ${rights}` };
    });
    return { job };
  }

  /** The rights note written into the file's own tags (FFmpeg, capped); the file as it was when FFmpeg is missing. */
  async #tag(bytes: Buffer, ext: string, title: string, rights: string, signal: AbortSignal): Promise<{ bytes: Buffer; ext: string }> {
    try {
      return await withScratch(this.#app, async (dir) => {
        const src = join(dir, `in.${ext}`);
        const out = join(dir, `out.${ext}`);
        writeFileSync(src, bytes);
        await ffmpeg(this.#app, tagArgs(src, out, { title, comment: rights, copyright: 'AI-made; see the comment' }), { signal });
        return { bytes: readFileSync(out), ext };
      });
    } catch {
      return { bytes, ext };
    }
  }

  /** Stems (vocals, drums, bass, other…) of one track, with the host's sound-splitting node. */
  async startStems(trackId: number, conversationId?: string): Promise<{ job?: AvJob; gpu?: GpuConnectState }> {
    const t = this.track(Number(trackId));
    const doc = t && this.#app.library?.get(t.libraryId);
    const bytes = doc ? this.#app.library!.file(doc) : undefined;
    if (!t || !bytes) throw new AvError(enf('There is no track #{id}.', { id: trackId }), 404);
    const gate = this.#gate();
    const ready = await gate.ready('music');
    if (!ready.ok) return { gpu: ready.state };
    const job = startAvJob(this.#app, { kind: 'stems', label: `Stems: ${t.title}`, conversationId }, async (io) => {
      io.step('Waiting for its turn on the GPU…');
      return gate.run({ kind: 'music', label: `Stems: ${t.title}`.slice(0, 80), source: 'music', payload: { type: 'stems', trackId: t.id }, signal: io.signal }, async (slot) => {
        const d: ComfyIO = { base: slot.host, fetch: this.#deps.fetch };
        const info = await objectInfo(d, slot.signal);
        const caps = musicCaps(info);
        if (!caps.stems) throw new AvError(en('No sound-splitting node is installed on the GPU host. Add one (for example an audio separation or Demucs node pack) with ComfyUI Manager.'));
        io.step('Sending it to ComfyUI…');
        const ext = extOf(doc!.name);
        const file = await uploadInput(d, bytes, `track-${t.id}.${ext}`, mime(ext), slot.signal);
        const { wf } = stemsWorkflow(info, caps.stems.node, file, `sara-av/stems-${t.id}`);
        const id = await queuePrompt(d, wf, slot.signal);
        slot.setPromptId(id);
        io.step('ComfyUI is splitting the parts…');
        const files = await waitForSound(d, id, { signal: slot.signal, sleep: this.#deps.sleep });
        io.step('Saving it to the Library…');
        const made: Track[] = [];
        for (const f of files) {
          const part = /stems-\d+-([a-z0-9-]+)_/i.exec(f.filename)?.[1] ?? `part ${made.length + 1}`;
          const b = await viewFile(d, f, slot.signal);
          const rights = `${t.rights} Stem (${part}) split from track #${t.id}.`;
          made.push(this.#keep(`${t.title} (${part}).${extOf(f.filename)}`, b, { title: `${t.title} (${part})`, kind: 'stem', engine: t.engine, model: caps.stems.node, prompt: t.prompt, lyrics: '', seconds: t.seconds, parentId: t.id, rights }));
        }
        return { made: made.map((x) => x.libraryId), tracks: made.map((x) => x.id) };
      });
    });
    return { job };
  }

  /** A loop for games from a track: bars at a tempo, cut here (FFmpeg, capped), OGG. */
  startLoop(trackId: number, o: { bpm: number; bars: number; start?: number; conversationId?: string }): AvJob {
    const t = this.track(Number(trackId));
    const doc = t && this.#app.library?.get(t.libraryId);
    const path = doc ? this.#app.library!.filePath(doc) : undefined;
    if (!t || !path) throw new AvError(enf('There is no track #{id}.', { id: trackId }), 404);
    const bpm = Math.max(40, Math.min(240, Math.round(Number(o.bpm) || 120)));
    const bars = [1, 2, 4, 8, 16].includes(Number(o.bars)) ? Number(o.bars) : 4;
    const start = Math.max(0, Number(o.start) || 0);
    return startAvJob(this.#app, { kind: 'loop', label: `Loop: ${t.title}`, conversationId: o.conversationId }, async (io) =>
      withScratch(this.#app, async (dir) => {
        io.step('Cutting the loop…');
        const out = join(dir, 'loop.ogg');
        const { args, seconds } = loopArgs(path, out, { start, bpm, bars });
        await ffmpeg(this.#app, args, { signal: io.signal });
        const title = `${t.title} (loop, ${bars} bars at ${bpm} BPM)`;
        const rights = `${t.rights} Loop cut from track #${t.id}.`;
        const made = this.#keep(`${title}.ogg`, readFileSync(out), { title, kind: 'loop', engine: t.engine, model: t.model, prompt: t.prompt, lyrics: '', seconds, parentId: t.id, rights });
        return { made: [made.libraryId], tracks: [made.id] };
      }),
    );
  }

  /** Run again after a restart (the GPU queue's review). */
  async resume(p: Record<string, unknown>): Promise<unknown> {
    if (p.type === 'song') return this.startSong({ mood: String(p.mood ?? ''), lyrics: String(p.lyrics ?? ''), seconds: Number(p.seconds) || 60, ...(p.engine === 'ace' || p.engine === 'yue' ? { engine: p.engine } : {}), title: String(p.title ?? '') });
    if (p.type === 'stems') return this.startStems(Number(p.trackId));
    throw new AvError(en('This job cannot be started again from here; ask for it again.'));
  }
}

function toTrack(r: Record<string, unknown>): Track {
  return { id: Number(r.id), libraryId: Number(r.library_id), title: String(r.title), kind: String(r.kind) as Track['kind'], engine: String(r.engine), model: String(r.model), prompt: String(r.prompt), lyrics: String(r.lyrics), seconds: r.seconds === null ? null : Number(r.seconds), parentId: r.parent_id === null ? null : Number(r.parent_id), rights: String(r.rights), createdAt: String(r.created_at) };
}

const studios = new WeakMap<object, MusicStudio>();
/** The owner's music studio (undefined for household members). */
export function musicFor(app: AppContext, deps?: MusicDeps): MusicStudio | undefined {
  if (app.member) return undefined;
  let s = studios.get(app.store.db);
  if (!s || deps) studios.set(app.store.db, (s = new MusicStudio(app, deps)));
  return s;
}
