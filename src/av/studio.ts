// T212 E A1 + A2 (docs/AUDIO_VIDEO.md "Short videos" and "Tutorials"):
//   A1  clips made on the GPU host (the media studio's text or picture to video, src/media-studio.ts,
//       through the GPU queue), then cut and joined, captions, music and a voice-over, in vertical
//       (9:16), square or wide formats for social media.
//   A2  a screen recording (recorded in the page or uploaded) turned into a tutorial: trimmed, a caption
//       and her voice-over for each step, exported for docs or a store page (30 seconds at most there),
//       with the steps as a short how-to document too.
// The cutting and mixing is FFmpeg on this server (processor work): capped at 2 cores, time-limited, one
// at a time (src/av/ffmpeg.ts). Her voice is the one voice she has (Settings → Voice).
import { en, enf } from '../i18n.ts';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import type { GpuConnectState } from '../gpu-host.ts';
import { mediaFor } from '../media-studio.ts';
import { briefingSpeaker, renderSpeech } from '../briefing-audio.ts';
import { detectMinorSexualContent } from '../safety.ts';
import { AvError, avPrefs, clipText, ffmpeg, keepResult, libraryFile, probe, startAvJob, withScratch, type AvJob } from './core.ts';
import { AV_FORMATS, renderArgs, soundArgs, spreadCaptions, toSrt, type AvFit, type AvFormat, type Caption, type Placed, type Segment } from './ffmpeg.ts';

export interface CutPart {
  libraryId: number;
  start?: number;
  end?: number;
}
export interface EditAsk {
  parts: CutPart[];
  format?: AvFormat;
  fit?: AvFit;
  /** none; auto (her hearing of the sound); text (your words, spread over the length). */
  captions?: 'none' | 'auto' | 'text';
  captionText?: string;
  /** Burn the captions into the picture (default: Settings). */
  burn?: boolean;
  musicId?: number;
  musicVolume?: number;
  voiceover?: string;
  keepSound?: boolean;
  title?: string;
  conversationId?: string;
}
export interface TutorialStep {
  /** Seconds from the start of the recording. */
  at: number;
  text: string;
}
export type TutorialExport = 'docs' | 'store-phone' | 'store-wide';
export interface TutorialAsk {
  recordingId: number;
  start?: number;
  end?: number;
  steps?: TutorialStep[];
  /** Her voice reads each step (default yes). */
  voice?: boolean;
  keepSound?: boolean;
  export?: TutorialExport;
  title?: string;
  conversationId?: string;
}

export interface StudioDeps {
  speak?: (text: string) => Promise<{ data: Buffer; ext: 'wav' | 'mp3' }>;
  transcribe?: (wav: Buffer) => Promise<string>;
}

const STORE_MAX = 30;
const num = (v: unknown): number | undefined => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? undefined : Math.max(0, Number(v)));

const hearWords = async (app: AppContext, deps: StudioDeps, wav: Buffer): Promise<string> => (await (deps.transcribe ?? (async (b: Buffer) => (await import('../speech.ts')).speechOf(app).transcribe(b)))(wav)).trim();
const herSpeak = (app: AppContext, deps: StudioDeps) => deps.speak ?? ((t: string) => renderSpeech(t, briefingSpeaker(app, 'chosen')));

/** A1: a new clip on the GPU host (the media studio's video), or the connect state when none is ready. */
export async function startClip(app: AppContext, a: { prompt: string; libraryId?: number; seconds?: number }): Promise<{ job?: unknown; gpu?: GpuConnectState }> {
  const media = mediaFor(app);
  if (!media) throw new AvError(en('Only the owner of this server can make clips.'), 403);
  const caps = await media.caps();
  if (caps.gpu) return { gpu: caps.gpu };
  const job = await media.startVideo({ prompt: a.prompt, ...(a.libraryId ? { libraryId: a.libraryId } : {}), ...(a.seconds ? { seconds: a.seconds } : {}) });
  return { job };
}

/** A1: cut, join, format, captions, music and voice-over: one FFmpeg run here (capped). */
export function startEdit(app: AppContext, a: EditAsk, deps: StudioDeps = {}): AvJob {
  if (app.member) throw new AvError(en('Only the owner of this server can edit video here.'), 403);
  const parts = (a.parts ?? []).slice(0, 12).map((p) => ({ ...libraryFile(app, Number(p.libraryId), 'video'), start: num(p.start), end: num(p.end) }));
  if (!parts.length) throw new AvError(en('Pick at least one clip.'));
  const format: AvFormat = AV_FORMATS.includes(a.format as AvFormat) ? (a.format as AvFormat) : 'vertical';
  const words = `${a.voiceover ?? ''}\n${a.captionText ?? ''}\n${a.title ?? ''}`;
  if (detectMinorSexualContent(words)) throw new AvError(en("No. I won't make anything sexual involving minors, ever."));
  const music = a.musicId ? libraryFile(app, Number(a.musicId), 'audio') : undefined;
  const title = clipText(a.title, 80) || `${parts[0].name} (${format})`;
  const burn = a.burn ?? avPrefs(app).burnCaptions;
  return startAvJob(app, { kind: 'edit', label: `Video: ${title}`, conversationId: a.conversationId }, async (io) =>
    withScratch(app, async (dir) => {
      io.step('Looking at the clips…', 0);
      const segs: Segment[] = [];
      let total = 0;
      let sound = false;
      for (const p of parts) {
        const pr = await probe(app, p.path, io.signal);
        const end = p.end && p.end > (p.start ?? 0) ? Math.min(p.end, pr.seconds || p.end) : pr.seconds;
        const len = Math.max(0, (end || 0) - (p.start ?? 0));
        if (!len) throw new AvError(enf('"{name}" has no length to cut (check the start and end).', { name: p.name }));
        total += len;
        if (segs.length === 0) sound = pr.audio;
        segs.push({ path: p.path, ...(p.start ? { start: p.start } : {}), ...(p.end ? { end } : {}) });
      }
      const voice: Placed[] = [];
      if (a.voiceover?.trim()) {
        io.step('Speaking the voice-over…', 0.15);
        const v = await herSpeak(app, deps)(clipText(a.voiceover, 3000));
        const f = join(dir, `vo.${v.ext}`);
        writeFileSync(f, v.data);
        voice.push({ path: f, at: 0 });
      }
      let caps: Caption[] = [];
      if (a.captions === 'text' && a.captionText?.trim()) caps = spreadCaptions(a.captionText, total);
      else if (a.captions === 'auto') {
        io.step('Listening for the words…', 0.25);
        if (a.voiceover?.trim()) caps = spreadCaptions(a.voiceover, total);
        else if (sound && parts.length === 1) {
          const wav = join(dir, 'sound.wav');
          await ffmpeg(app, soundArgs(parts[0].path, wav), { signal: io.signal });
          caps = spreadCaptions(await hearWords(app, deps, readFileSync(wav)), total);
        }
      }
      const made: number[] = [];
      const out = join(dir, 'out.mp4');
      const srt = toSrt(caps);
      if (srt) writeFileSync(join(dir, 'captions.srt'), srt);
      const plan = { segments: segs, format, fit: a.fit === 'fit' ? ('fit' as const) : ('crop' as const), keepSound: a.keepSound !== false && sound && parts.length === 1, soundVolume: voice.length ? 0.3 : 1, ...(music ? { music: { path: music.path, volume: Math.max(0.05, Math.min(1, Number(a.musicVolume ?? 0.6))) } } : {}), voice, ...(srt ? { captions: { file: 'captions.srt', burn } } : {}), seconds: total, out };
      io.step('Cutting and mixing…', 0.35);
      const onTime = (s: number) => io.step('Cutting and mixing…', 0.35 + 0.6 * Math.min(1, s / (total || 1)));
      const cores = avPrefs(app).cores;
      try {
        await ffmpeg(app, renderArgs(plan, cores), { signal: io.signal, cwd: dir, onTime });
      } catch (err) {
        // An FFmpeg without libass can't burn captions: the captions go in as a track instead.
        if (!(srt && burn && /libass/.test((err as Error).message))) throw err;
        await ffmpeg(app, renderArgs({ ...plan, captions: { file: 'captions.srt', burn: false } }, cores), { signal: io.signal, cwd: dir, onTime });
      }
      const what = [`Video made here from ${parts.length} clip${parts.length === 1 ? '' : 's'} (${format}${music ? ', with music' : ''}${voice.length ? ', with her voice-over' : ''}).`, a.voiceover ? `Voice-over: ${a.voiceover}` : '', caps.length ? `Captions: ${caps.map((c) => c.text).join(' ')}` : ''].filter(Boolean).join('\n');
      made.push(keepResult(app, { name: `${title}.mp4`, bytes: readFileSync(out), kind: 'video', text: what }));
      if (srt) made.push(keepResult(app, { name: `${title}.srt`, bytes: Buffer.from(srt, 'utf8'), kind: 'document', text: srt }));
      return { made };
    }),
  );
}

/** The captions and spoken parts of a tutorial from its steps (times relative to the trimmed start). */
export function tutorialPlan(steps: TutorialStep[], start: number, length: number): Caption[] {
  const s = steps
    .map((x) => ({ at: Math.max(0, Number(x.at) - start), text: clipText(x.text, 240) }))
    .filter((x) => x.text && x.at < length)
    .sort((a, b) => a.at - b.at);
  return s.map((x, i) => ({ start: Math.round(x.at * 100) / 100, end: Math.round(Math.min(length, s[i + 1]?.at ?? length) * 100) / 100, text: x.text }));
}

/** A2: a screen recording to a tutorial (trim, a caption and her voice for each step, the export size). */
export function startTutorial(app: AppContext, a: TutorialAsk, deps: StudioDeps = {}): AvJob {
  if (app.member) throw new AvError(en('Only the owner of this server can edit video here.'), 403);
  const rec = libraryFile(app, Number(a.recordingId), 'video');
  const exp: TutorialExport = a.export === 'store-phone' || a.export === 'store-wide' ? a.export : 'docs';
  const title = clipText(a.title, 80) || `${rec.name} (tutorial)`;
  const steps = (a.steps ?? []).slice(0, 40).filter((s) => clipText(s.text, 240));
  if (detectMinorSexualContent(steps.map((s) => s.text).join('\n'))) throw new AvError(en("No. I won't make anything sexual involving minors, ever."));
  return startAvJob(app, { kind: 'tutorial', label: `Tutorial: ${title}`, conversationId: a.conversationId }, async (io) =>
    withScratch(app, async (dir) => {
      io.step('Looking at the recording…', 0);
      const pr = await probe(app, rec.path, io.signal);
      const start = Math.min(num(a.start) ?? 0, Math.max(0, pr.seconds - 1));
      let end = num(a.end) && num(a.end)! > start ? Math.min(num(a.end)!, pr.seconds || num(a.end)!) : pr.seconds;
      if (exp !== 'docs') end = Math.min(end, start + STORE_MAX);
      const length = Math.max(1, end - start);
      let caps = tutorialPlan(steps, start, length);
      if (!caps.length && pr.audio) {
        io.step('Listening for the words…', 0.1);
        const wav = join(dir, 'sound.wav');
        await ffmpeg(app, soundArgs(rec.path, wav, Math.ceil(end)), { signal: io.signal });
        caps = spreadCaptions(await hearWords(app, deps, readFileSync(wav)), length);
      }
      const voice: Placed[] = [];
      if (a.voice !== false && steps.length) {
        for (const [i, c] of caps.entries()) {
          io.step('Speaking each step…', 0.15 + (0.25 * i) / caps.length);
          const v = await herSpeak(app, deps)(c.text);
          const f = join(dir, `step-${i}.${v.ext}`);
          writeFileSync(f, v.data);
          voice.push({ path: f, at: c.start });
        }
      }
      const srt = toSrt(caps);
      if (srt) writeFileSync(join(dir, 'captions.srt'), srt);
      const out = join(dir, 'out.mp4');
      const format: AvFormat = exp === 'store-phone' ? 'vertical' : 'wide';
      const plan = { segments: [{ path: rec.path, ...(start ? { start } : {}), end }], format, fit: 'fit' as const, keepSound: a.keepSound === true && pr.audio, soundVolume: voice.length ? 0.25 : 1, voice, ...(srt ? { captions: { file: 'captions.srt', burn: avPrefs(app).burnCaptions } } : {}), seconds: length, out };
      io.step('Cutting and mixing…', 0.45);
      const onTime = (s: number) => io.step('Cutting and mixing…', 0.45 + 0.5 * Math.min(1, s / length));
      const cores = avPrefs(app).cores;
      try {
        await ffmpeg(app, renderArgs(plan, cores), { signal: io.signal, cwd: dir, onTime });
      } catch (err) {
        if (!(srt && plan.captions?.burn && /libass/.test((err as Error).message))) throw err;
        await ffmpeg(app, renderArgs({ ...plan, captions: { file: 'captions.srt', burn: false } }, cores), { signal: io.signal, cwd: dir, onTime });
      }
      const where = exp === 'docs' ? 'for docs' : exp === 'store-phone' ? 'for a store page (phone, 9:16, 30 seconds at most)' : 'for a store page (16:9, 30 seconds at most)';
      const howto = [`# ${title}`, '', ...caps.map((c, i) => `${i + 1}. ${c.text}`)].join('\n');
      const made = [keepResult(app, { name: `${title}.mp4`, bytes: readFileSync(out), kind: 'video', text: `Tutorial video ${where}, made here from a screen recording.\n${howto}` })];
      if (caps.length) made.push(keepResult(app, { name: `${title} (steps).md`, bytes: Buffer.from(`${howto}\n`, 'utf8'), kind: 'document', text: howto }));
      return { made, note: where };
    }),
  );
}
