// T212 E (docs/AUDIO_VIDEO.md): her audio and video tools, the owner's only (not for household members,
// kids or the demo). Clips themselves come from video_make (src/tools/media.ts, GPU host); these cut and
// finish them, make tutorials, music, voice lines, dubs and two-voice audio.
//   video_edit      cut/join Library clips, format (vertical 9:16, square, wide), captions, music, her voice-over
//   video_tutorial  a screen recording to a tutorial (trim, a caption and her voice per step, docs or store size)
//   music_make      a song (ACE-Step or YuE on the GPU host), stems of a track, a loop for games; a rights note on each
//   voice_studio    her voice sample, a line in her (or the owner's, with consent) voice, dubbing a video into the six app languages
//   podcast_make    two-voice audio from Library documents, the week's briefings, the latest briefing or a text
//   av_jobs         the audio and video jobs: list, or stop one
// GPU work asks first (it uses the owner's GPU time); with no GPU host it says the connect steps.
import { en, enf } from '../i18n.ts';
import type { AppContext } from '../chat.ts';
import { CONNECT_STEPS, type GpuConnectState } from '../gpu-host.ts';
import { avJobs, AvError, cancelAvJob, waitAvJob, type AvJob } from '../av/core.ts';
import { AV_FORMATS } from '../av/ffmpeg.ts';
import { musicFor } from '../av/music.ts';
import { startPodcast } from '../av/podcast.ts';
import { startEdit, startTutorial } from '../av/studio.ts';
import { APP_LANGS, voiceFor } from '../av/voice.ts';
import type { Tool } from './types.ts';
import { ToolError } from './types.ts';

const WAIT_MS = 90_000;
const LANGS = APP_LANGS.map((l) => l.code);

const gpuText = (g: GpuConnectState): string => `${g.message}\nSetup steps:\n${CONNECT_STEPS.map((s, i) => `${i + 1}. ${s.text}`).join('\n')}\n(Settings → Models & usage → GPU (remote ComfyUI).)`;

function ended(j: AvJob, what: string): string {
  if (j.status === 'done') return `${what} is ready in the Library (item${j.made.length === 1 ? '' : 's'} ${j.made.map((x) => `#${x}`).join(', ')})${j.tracks?.length ? `; music track${j.tracks.length === 1 ? '' : 's'} ${j.tracks.map((x) => `#${x}`).join(', ')}` : ''}.${j.note ? ` ${j.note}` : ''}`;
  if (j.status === 'cancelled') return 'Stopped; nothing was saved.';
  if (j.status === 'failed') throw new ToolError(j.error ?? 'It failed.');
  return `${what} is still being made (job ${j.id}${j.stripJob ? `, background job #${j.stripJob} above the chat` : ''}). It will be in the Library when it is done; they can watch or stop it in Audio and video. Don't claim it's done.`;
}

const owner = (app: AppContext) => !app.member;
const call = async <R>(f: () => Promise<R> | R): Promise<R> => {
  try {
    return await f();
  } catch (err) {
    if (err instanceof AvError) throw new ToolError(err.message);
    throw err;
  }
};

export function createAvTools(getApp: () => AppContext): Tool[] {
  const on = () => owner(getApp());
  return [
    {
      spec: {
        name: 'video_edit',
        description:
          'Finish short videos from Library clips (made with video_make, uploaded, or recorded): cut and join them in order, pick the format (vertical 9:16 for Shorts, Reels and TikTok; square; wide), add captions (auto = her hearing of the sound or of the voice-over; text = your words), music from a Library sound file (a song from music_make), and a voice-over in her own voice. Runs on this server (FFmpeg, at most 2 cores, time-limited). Saved to the Library as MP4 (plus an .srt).',
        parameters: {
          type: 'object',
          properties: {
            parts: { type: 'array', items: { type: 'object', properties: { libraryId: { type: 'number' }, start: { type: 'number', description: 'seconds' }, end: { type: 'number', description: 'seconds' } }, required: ['libraryId'] } },
            format: { type: 'string', enum: [...AV_FORMATS] },
            fit: { type: 'string', enum: ['crop', 'fit'], description: 'crop fills the frame; fit keeps everything with black bars.' },
            captions: { type: 'string', enum: ['none', 'auto', 'text'] },
            captionText: { type: 'string' },
            musicId: { type: 'number', description: 'A Library sound file for music.' },
            musicVolume: { type: 'number', description: '0.05 to 1' },
            voiceover: { type: 'string', description: 'What she says over it, in her own voice.' },
            keepSound: { type: 'boolean' },
            title: { type: 'string' },
          },
          required: ['parts'],
        },
      },
      defaultPermission: 'auto',
      changes: true,
      isAvailable: on,
      summarize: (a) => `Edit a video (${Array.isArray(a.parts) ? a.parts.length : 0} clip(s), ${String(a.format ?? 'vertical')})`,
      async run(args, ctx) {
        const app = getApp();
        const j = await call(() => startEdit(app, { ...(args as Record<string, unknown>), conversationId: ctx.conversationId } as never));
        return ended(await waitAvJob(app, j.id, WAIT_MS, ctx.signal), 'The video');
      },
    },
    {
      spec: {
        name: 'video_tutorial',
        description:
          'Turn a screen recording in the Library into a how-to video: trim it (start, end), a caption for each step at its time, her voice reading each step, and export for docs (16:9) or a store page (store-phone 9:16 or store-wide 16:9, 30 seconds at most). Without steps, captions come from the words heard in the recording. Also saves the steps as a short how-to document. Runs on this server (FFmpeg, capped).',
        parameters: {
          type: 'object',
          properties: {
            recordingId: { type: 'number' },
            start: { type: 'number' },
            end: { type: 'number' },
            steps: { type: 'array', items: { type: 'object', properties: { at: { type: 'number', description: 'seconds in the recording' }, text: { type: 'string' } }, required: ['at', 'text'] } },
            voice: { type: 'boolean', description: 'Her voice reads each step (default true).' },
            keepSound: { type: 'boolean' },
            export: { type: 'string', enum: ['docs', 'store-phone', 'store-wide'] },
            title: { type: 'string' },
          },
          required: ['recordingId'],
        },
      },
      defaultPermission: 'auto',
      changes: true,
      isAvailable: on,
      summarize: (a) => `Make a tutorial from recording #${String(a.recordingId ?? '?')}`,
      async run(args, ctx) {
        const app = getApp();
        const j = await call(() => startTutorial(app, { ...(args as Record<string, unknown>), conversationId: ctx.conversationId } as never));
        return ended(await waitAvJob(app, j.id, WAIT_MS, ctx.signal), 'The tutorial');
      },
    },
    {
      spec: {
        name: 'music_make',
        description:
          'Music on the connected GPU host (ComfyUI): action "song" makes a song from a mood or style and optional lyrics with ACE-Step or YuE; "stems" splits a track into parts (vocals, drums, bass, other) when the host has a splitting node; "loop" cuts a seamless loop for games (bars at a tempo) here; "list" shows the tracks. Every track has a rights note: say it when you give a track. No GPU host: say the setup steps.',
        parameters: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['song', 'stems', 'loop', 'list'] },
            mood: { type: 'string', description: 'song: mood, style, genre, instruments, tempo.' },
            lyrics: { type: 'string', description: 'song: lyrics with [verse] / [chorus] markers; empty = instrumental.' },
            seconds: { type: 'number', description: 'song: 10 to 240.' },
            engine: { type: 'string', enum: ['ace', 'yue'] },
            title: { type: 'string' },
            track: { type: 'number', description: 'stems / loop: the track number.' },
            bpm: { type: 'number' },
            bars: { type: 'number', enum: [1, 2, 4, 8, 16] },
            start: { type: 'number', description: 'loop: seconds into the track.' },
          },
          required: ['action'],
        },
      },
      defaultPermission: 'ask',
      changes: true,
      asksFirst: (a) => a.action === 'song' || a.action === 'stems',
      isAvailable: on,
      summarize: (a) => (a.action === 'song' ? `Make a song (GPU): ${String(a.mood ?? '').slice(0, 80)}` : a.action === 'stems' ? `Split track #${String(a.track)} into stems (GPU)` : a.action === 'loop' ? `Cut a loop from track #${String(a.track)}` : 'List the music tracks'),
      async run(args, ctx) {
        const app = getApp();
        const m = musicFor(app);
        if (!m) throw new ToolError(en('Music is the owner’s.'));
        if (args.action === 'list') {
          const t = m.tracks(30);
          return t.length ? t.map((x) => `#${x.id} ${x.title} (${x.kind}, ${x.engine}${x.seconds ? `, ${Math.round(x.seconds)} s` : ''}) · Library #${x.libraryId}\n  Rights: ${x.rights}`).join('\n') : 'No tracks yet.';
        }
        if (args.action === 'loop') {
          const j = await call(() => m.startLoop(Number(args.track), { bpm: Number(args.bpm), bars: Number(args.bars), start: Number(args.start) || 0, conversationId: ctx.conversationId }));
          return ended(await waitAvJob(app, j.id, WAIT_MS, ctx.signal), 'The loop');
        }
        const r = await call(() => (args.action === 'stems' ? m.startStems(Number(args.track), ctx.conversationId) : m.startSong({ mood: String(args.mood ?? ''), lyrics: String(args.lyrics ?? ''), seconds: Number(args.seconds) || undefined, ...(args.engine === 'ace' || args.engine === 'yue' ? { engine: args.engine } : {}), title: String(args.title ?? ''), conversationId: ctx.conversationId })));
        if (r.gpu) return gpuText(r.gpu);
        return ended(await waitAvJob(app, r.job!.id, WAIT_MS * 2, ctx.signal), args.action === 'stems' ? 'The stems' : 'The song');
      },
    },
    {
      spec: {
        name: 'voice_studio',
        description:
          `Her voice for videos: "status" (her voice sample, the owner's sample, the GPU host's voice node); "her_sample" makes her voice sample from her own voice (Settings → Voice) so she sounds the same in every language; "line" speaks a text in her voice (or the owner's, only if he gave his own sample with consent on the page) on the GPU host, in one of ${LANGS.join(', ')}; "dub" dubs a Library video into those languages on the GPU host. Never clone anyone else's voice: only hers or the owner's own, with his consent. The owner's sample is recorded on the Audio and video page, never from chat.`,
        parameters: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['status', 'her_sample', 'line', 'dub'] },
            voice: { type: 'string', enum: ['her', 'owner'] },
            text: { type: 'string' },
            lang: { type: 'string', enum: LANGS },
            video: { type: 'number', description: 'dub: the Library video.' },
            langs: { type: 'array', items: { type: 'string', enum: LANGS } },
          },
          required: ['action'],
        },
      },
      defaultPermission: 'ask',
      changes: true,
      asksFirst: (a) => a.action === 'line' || a.action === 'dub',
      isAvailable: on,
      summarize: (a) => (a.action === 'dub' ? `Dub video #${String(a.video)} into ${Array.isArray(a.langs) ? a.langs.join(', ') : '?'} (GPU)` : a.action === 'line' ? `Speak a line in ${a.voice === 'owner' ? 'your' : 'her'} voice (GPU)` : a.action === 'her_sample' ? 'Make her voice sample' : 'Voice status'),
      async run(args, ctx) {
        const app = getApp();
        const v = voiceFor(app);
        if (!v) throw new ToolError(en('Voice cloning is the owner’s.'));
        const slot = args.voice === 'owner' ? 'owner' : 'her';
        if (args.action === 'status') {
          const s = v.samples();
          const caps = await v.caps();
          return [
            `Her voice sample: ${s.find((x) => x.slot === 'her') ? 'made' : 'not made yet'}.`,
            `The owner's voice sample: ${s.find((x) => x.slot === 'owner') ? `kept with consent (${s.find((x) => x.slot === 'owner')!.consentAt.slice(0, 10)})` : 'none (he records it on the Audio and video page, with consent)'}.`,
            caps.gpu ? gpuText(caps.gpu) : caps.node ? `Voice node on the GPU host: ${caps.node}.` : (caps.note ?? ''),
          ].join('\n');
        }
        if (args.action === 'her_sample') {
          const s = await call(() => v.makeHerSample());
          return `Her voice sample is made and kept in the Library (#${s.libraryId}).`;
        }
        const r = await call(() => (args.action === 'dub' ? v.startDub({ videoId: Number(args.video), langs: Array.isArray(args.langs) ? args.langs.map(String) : [], slot, conversationId: ctx.conversationId }) : v.startLine({ slot, text: String(args.text ?? ''), lang: String(args.lang ?? 'en'), conversationId: ctx.conversationId })));
        if (r.gpu) return gpuText(r.gpu);
        return ended(await waitAvJob(app, r.job!.id, WAIT_MS, ctx.signal), args.action === 'dub' ? 'The dubbed video' : 'The voice line');
      },
    },
    {
      spec: {
        name: 'podcast_make',
        description:
          'Two-voice audio (a short podcast or briefing): she and a co-host talk through Library documents (source docs + libraryIds), this week\'s morning briefings (week), the latest briefing (briefing) or a text. About 2, 5 or 10 minutes. Voices on this server or the voice service already chosen; saved to the Library under Briefings with the script.',
        parameters: {
          type: 'object',
          properties: {
            source: { type: 'string', enum: ['docs', 'week', 'briefing', 'text'] },
            libraryIds: { type: 'array', items: { type: 'number' } },
            text: { type: 'string' },
            minutes: { type: 'number', enum: [2, 5, 10] },
            title: { type: 'string' },
          },
          required: ['source'],
        },
      },
      defaultPermission: 'auto',
      changes: true,
      isAvailable: on,
      summarize: (a) => `Make two-voice audio from ${String(a.source)}`,
      async run(args, ctx) {
        const app = getApp();
        const j = await call(() => startPodcast(app, { source: String(args.source) as never, libraryIds: Array.isArray(args.libraryIds) ? args.libraryIds.map(Number) : [], text: String(args.text ?? ''), minutes: Number(args.minutes) || 5, title: String(args.title ?? ''), conversationId: ctx.conversationId }));
        return ended(await waitAvJob(app, j.id, WAIT_MS, ctx.signal), 'The two-voice audio');
      },
    },
    {
      spec: {
        name: 'av_jobs',
        description: 'The audio and video jobs (editing, tutorials, songs, stems, loops, voice lines, dubs, two-voice audio): list them, or stop one by its id.',
        parameters: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'stop'] }, id: { type: 'string' } }, required: ['action'] },
      },
      defaultPermission: 'auto',
      changes: true,
      asksFirst: (a) => a.action === 'stop',
      isAvailable: on,
      summarize: (a) => (a.action === 'stop' ? `Stop audio/video job ${String(a.id)}` : 'List audio and video jobs'),
      async run(args) {
        const app = getApp();
        if (args.action === 'stop') {
          const j = cancelAvJob(app, String(args.id ?? ''));
          if (!j) throw new ToolError(enf('There is no audio or video job {id}.', { id: String(args.id) }));
          return `Job ${j.id} (${j.label}): ${j.status}.`;
        }
        const l = avJobs(app);
        return l.length ? l.map((j) => `${j.id} · ${j.label} · ${j.status}${j.status === 'running' ? ` · ${j.step}` : ''}${j.error ? ` · ${j.error}` : ''}${j.made.length ? ` · Library ${j.made.map((x) => `#${x}`).join(', ')}` : ''}`).join('\n') : 'No audio or video jobs yet.';
      },
    },
  ];
}
