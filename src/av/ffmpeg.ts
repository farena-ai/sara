// T212 E (docs/AUDIO_VIDEO.md): FFmpeg on the server for audio and video: cutting, captions, music,
// voice-over, formats, loops and muxing a dubbed track. This is processor work, so every run is:
//   - capped: at most 2 cores (-threads, -filter_threads, -filter_complex_threads) and a lower
//     process priority (os.setPriority, "below normal" on Windows);
//   - time-limited: killed at the minutes the owner set (Settings → Pictures from her → Audio and video);
//   - one at a time on the server (a small lock), stoppable from the page, the jobs strip or chat.
// The command lines are built by the pure functions below (tests check them); tests replace
// `avTools.run` with a stand-in, so no real FFmpeg runs in a test.
import { en, enf } from '../i18n.ts';
import { spawn } from 'node:child_process';
import { setPriority } from 'node:os';
import { findFfmpeg } from '../alive-manifest.ts';

/** The most processor cores one FFmpeg run may use. */
export const MAX_CORES = 2;
export const DEFAULT_MINUTES = 10;
export const MINUTES_RANGE: [number, number] = [1, 60];

export interface RunOpts {
  signal?: AbortSignal;
  timeoutMs: number;
  /** Working folder (captions are read by a relative name, so no path escaping is needed). */
  cwd?: string;
  /** Progress: seconds of output written so far (from FFmpeg's "time=" lines). */
  onTime?: (seconds: number) => void;
}
export interface RunResult {
  code: number;
  stderr: string;
  timedOut: boolean;
  stopped: boolean;
}
export type AvRun = (bin: string, args: string[], o: RunOpts) => Promise<RunResult>;

const clock = (s: string): number => {
  const m = /(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(s);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
};

/** The real runner: spawn (no shell), a lower priority, killed at the time limit or on stop. */
export const runCapped: AvRun = (bin, args, o) =>
  new Promise((resolve) => {
    let stderr = '';
    let timedOut = false;
    let stopped = false;
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(bin, args, { cwd: o.cwd, windowsHide: true, shell: false, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (err) {
      resolve({ code: 1, stderr: String((err as Error).message), timedOut: false, stopped: false });
      return;
    }
    try {
      if (child.pid) setPriority(child.pid, 10);
    } catch {
      /* not allowed here: the core cap still holds */
    }
    const kill = () => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* already gone */
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, Math.max(1000, o.timeoutMs));
    const onAbort = () => {
      stopped = true;
      kill();
    };
    o.signal?.addEventListener('abort', onAbort, { once: true });
    if (o.signal?.aborted) onAbort();
    child.stderr?.on('data', (b: Buffer) => {
      const s = b.toString('utf8');
      stderr = (stderr + s).slice(-64 * 1024);
      const m = /time=(\d+:\d+:\d+(?:\.\d+)?)/.exec(s);
      if (m) o.onTime?.(clock(m[1]));
    });
    const done = (code: number) => {
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', onAbort);
      resolve({ code, stderr, timedOut, stopped });
    };
    child.on('error', (err) => {
      stderr += `\n${err.message}`;
      done(1);
    });
    child.on('close', (code) => done(typeof code === 'number' ? code : 1));
  });

/** How FFmpeg is found and run (tests put a stand-in here). */
export const avTools: { ffmpeg: () => string | undefined; run: AvRun } = { ffmpeg: () => findFfmpeg(), run: runCapped };

// ---------------------------------------------------------------- one at a time

let chain: Promise<unknown> = Promise.resolve();
let waiting = 0;
/** Runs `fn` when no other FFmpeg work of this server is running (one at a time). */
export function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  waiting++;
  const run = chain.then(fn, fn);
  chain = run.then(
    () => waiting--,
    () => waiting--,
  );
  return run;
}
export const ffmpegWaiting = (): number => waiting;

// ---------------------------------------------------------------- the command lines

/** Adds the core cap: global filter thread limits first, `-threads` right before the output file (the last argument). */
export function cappedArgs(args: string[], cores = MAX_CORES): string[] {
  const n = String(Math.max(1, Math.min(MAX_CORES, Math.round(cores) || MAX_CORES)));
  const out = args.slice(0, -1);
  return ['-hide_banner', '-nostdin', '-loglevel', 'error', '-stats', '-filter_threads', n, '-filter_complex_threads', n, ...out, '-threads', n, args[args.length - 1]];
}

export interface Probe {
  seconds: number;
  width?: number;
  height?: number;
  video: boolean;
  audio: boolean;
}

/** What `ffmpeg -i file` printed: length, picture size, sound or not. */
export function parseProbe(stderr: string): Probe {
  const d = /Duration:\s*(\d+:\d+:\d+(?:\.\d+)?)/.exec(stderr);
  const v = /Stream #[^\n]*Video:[^\n]*?\b(\d{2,5})x(\d{2,5})\b/.exec(stderr);
  return { seconds: d ? clock(d[1]) : 0, ...(v ? { width: Number(v[1]), height: Number(v[2]) } : {}), video: /Stream #[^\n]*Video:/.test(stderr), audio: /Stream #[^\n]*Audio:/.test(stderr) };
}

export type AvFormat = 'original' | 'vertical' | 'square' | 'wide';
export const AV_FORMATS: readonly AvFormat[] = ['original', 'vertical', 'square', 'wide'];
/** 9:16 for Shorts, Reels and TikTok; 1:1; 16:9. */
export const FORMAT_SIZE: Record<Exclude<AvFormat, 'original'>, [number, number]> = { vertical: [1080, 1920], square: [1080, 1080], wide: [1920, 1080] };
export type AvFit = 'crop' | 'fit';

/** The picture filter for a format: crop (fills the frame) or fit (black bars). Even sizes for H.264. */
export function formatFilter(format: AvFormat, fit: AvFit = 'crop'): string {
  if (format === 'original') return 'scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1';
  const [w, h] = FORMAT_SIZE[format];
  return fit === 'fit' ? `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1` : `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1`;
}

export interface Caption {
  start: number;
  end: number;
  text: string;
}

const srtTime = (s: number): string => {
  const ms = Math.max(0, Math.round(s * 1000));
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};

/** SubRip text (the captions file that goes with the video and burns into it). */
export function toSrt(caps: Caption[]): string {
  return caps
    .filter((c) => c.text.trim() && c.end > c.start)
    .map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text.replace(/\r/g, '').replace(/-->/g, '->').trim()}\n`)
    .join('\n');
}

/** Captions from words without timings: one line per sentence, spread over the length by word count. */
export function spreadCaptions(text: string, seconds: number, from = 0): Caption[] {
  const parts = String(text ?? '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?…])\s+/)
    .flatMap((s) => (s.length > 90 ? (s.match(/.{1,80}(\s|$)/g) ?? [s]) : [s]))
    .map((s) => s.trim())
    .filter(Boolean);
  const words = parts.map((p) => p.split(' ').length);
  const total = words.reduce((a, b) => a + b, 0) || 1;
  let at = from;
  return parts.map((p, i) => {
    const len = (seconds * words[i]) / total;
    const c = { start: Math.round(at * 100) / 100, end: Math.round((at + len) * 100) / 100, text: p };
    at += len;
    return c;
  });
}

export interface Segment {
  /** The file (a path FFmpeg reads). */
  path: string;
  start?: number;
  end?: number;
}

export interface Placed {
  path: string;
  /** Seconds from the start of the result. */
  at: number;
}

export interface RenderPlan {
  segments: Segment[];
  format: AvFormat;
  fit?: AvFit;
  /** Keep the first segment's own sound (only with one segment that has sound). */
  keepSound?: boolean;
  /** 0..1 */
  soundVolume?: number;
  music?: { path: string; volume: number };
  /** Spoken parts (WAV files), each placed at its time. */
  voice?: Placed[];
  /** The captions file name in the working folder (burnt in when `burn`). */
  captions?: { file: string; burn: boolean };
  /** The result's length (seconds): the music and voice are cut to it. */
  seconds: number;
  out: string;
}

const num = (n: number) => String(Math.round(n * 1000) / 1000);

/**
 * One FFmpeg command for the whole edit: segments cut and joined, the format, captions, the own sound,
 * voice-over parts and music mixed. MP4 (H.264 + AAC) that plays everywhere.
 */
export function renderArgs(p: RenderPlan, cores = MAX_CORES): string[] {
  if (!p.segments.length) throw new Error('Nothing to cut.');
  const args: string[] = ['-y'];
  for (const s of p.segments) {
    if (s.start && s.start > 0) args.push('-ss', num(s.start));
    if (s.end && s.end > (s.start ?? 0)) args.push('-to', num(s.end));
    args.push('-i', s.path);
  }
  let idx = p.segments.length;
  const musicIdx = p.music ? idx++ : -1;
  if (p.music) args.push('-stream_loop', '-1', '-i', p.music.path);
  const voiceIdx: number[] = [];
  for (const v of p.voice ?? []) {
    voiceIdx.push(idx++);
    args.push('-i', v.path);
  }
  const subIdx = p.captions && !p.captions.burn ? idx++ : -1;
  if (subIdx >= 0) args.push('-i', p.captions!.file);
  const f: string[] = [];
  const fmt = formatFilter(p.format, p.fit);
  const vids = p.segments.map((_s, i) => {
    f.push(`[${i}:v]${fmt},fps=30,format=yuv420p[v${i}]`);
    return `[v${i}]`;
  });
  let v = vids[0];
  if (vids.length > 1) {
    f.push(`${vids.join('')}concat=n=${vids.length}:v=1:a=0[vj]`);
    v = '[vj]';
  }
  if (p.captions?.burn) {
    // Read from the working folder by its plain name: nothing in the path needs escaping.
    const size = p.format === 'vertical' ? 14 : 18;
    f.push(`${v}subtitles=${p.captions.file}:force_style='Fontsize=${size},Outline=2,MarginV=${p.format === 'vertical' ? 60 : 24}'[vc]`);
    v = '[vc]';
  }
  const mix: string[] = [];
  if (p.keepSound && p.segments.length === 1) {
    f.push(`[0:a]volume=${num(p.soundVolume ?? 1)},aresample=48000[a0]`);
    mix.push('[a0]');
  }
  (p.voice ?? []).forEach((x, i) => {
    const ms = Math.max(0, Math.round(x.at * 1000));
    f.push(`[${voiceIdx[i]}:a]aresample=48000,adelay=${ms}|${ms}[vo${i}]`);
    mix.push(`[vo${i}]`);
  });
  if (p.music) {
    const vol = mix.length ? Math.min(p.music.volume, 0.35) : p.music.volume;
    f.push(`[${musicIdx}:a]volume=${num(vol)},aresample=48000,afade=t=out:st=${num(Math.max(0, p.seconds - 2))}:d=2[mu]`);
    mix.push('[mu]');
  }
  let a: string | undefined;
  if (mix.length === 1) a = mix[0];
  else if (mix.length > 1) {
    f.push(`${mix.join('')}amix=inputs=${mix.length}:duration=longest:dropout_transition=0:normalize=0[am]`);
    a = '[am]';
  }
  args.push('-filter_complex', f.join(';'), '-map', v);
  if (a) args.push('-map', a, '-c:a', 'aac', '-b:a', '160k');
  if (subIdx >= 0) args.push('-map', `${subIdx}:s`, '-c:s', 'mov_text');
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-t', num(p.seconds), p.out);
  return cappedArgs(args, cores);
}

/** The sound of a file as 16 kHz mono WAV (for hearing the words). */
export function soundArgs(src: string, out: string, maxSeconds = 1800, cores = MAX_CORES): string[] {
  return cappedArgs(['-y', '-i', src, '-vn', '-ac', '1', '-ar', '16000', '-t', String(maxSeconds), '-f', 'wav', out], cores);
}

/** A loop for games: `bars` bars at `bpm` from `start`, with tiny fades so it repeats without a click. OGG Vorbis. */
export function loopArgs(src: string, out: string, o: { start: number; bpm: number; bars: number; beats?: number }, cores = MAX_CORES): { args: string[]; seconds: number } {
  const seconds = Math.round(((60 / o.bpm) * (o.beats ?? 4) * o.bars) * 1000) / 1000;
  const fade = 0.01;
  return { seconds, args: cappedArgs(['-y', '-ss', num(o.start), '-t', num(seconds), '-i', src, '-af', `afade=t=in:d=${fade},afade=t=out:st=${num(seconds - fade)}:d=${fade}`, '-c:a', 'libvorbis', '-q:a', '6', out], cores) };
}

/** A video with a new sound track (a dub): the original sound kept quietly under it when `bed` > 0. */
export function dubArgs(video: string, speech: string, out: string, o: { seconds: number; bed: number }, cores = MAX_CORES): string[] {
  const f = o.bed > 0 ? `[0:a]volume=${num(o.bed)}[b];[1:a]aresample=48000,apad[s];[b][s]amix=inputs=2:duration=first:normalize=0[a]` : `[1:a]aresample=48000,apad[a]`;
  return cappedArgs(['-y', '-i', video, '-i', speech, '-filter_complex', f, '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-t', num(o.seconds), '-movflags', '+faststart', out], cores);
}

/** A rights note written into the file itself (title and comment tags). */
export function tagArgs(src: string, out: string, tags: Record<string, string>, cores = MAX_CORES): string[] {
  const meta = Object.entries(tags).flatMap(([k, v]) => ['-metadata', `${k}=${v.replace(/[\r\n]+/g, ' ').slice(0, 900)}`]);
  return cappedArgs(['-y', '-i', src, '-map', '0', '-c', 'copy', ...meta, out], cores);
}

/** Plain words for a failed run (the last useful line FFmpeg wrote). */
export function ffmpegReason(r: RunResult, minutes: number): string {
  if (r.timedOut) return enf('Stopped: it ran longer than {n} minutes (the limit in Settings → Pictures from her → Audio and video).', { n: minutes });
  if (r.stopped) return en('Stopped.');
  const line = r.stderr.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^frame=|^size=|^\s*$/.test(l)).pop() ?? '';
  if (/No such filter: 'subtitles'|libass/i.test(r.stderr)) return en('This FFmpeg cannot burn captions in (it was built without libass).');
  if (/Unknown encoder 'libx264'/i.test(r.stderr)) return en('This FFmpeg has no H.264 encoder (libx264).');
  return line ? enf('FFmpeg could not make it: {why}.', { why: line.slice(0, 200) }) : enf('FFmpeg could not make it (exit code {code}).', { code: r.code });
}
