# Audio and video

One place for short videos, tutorials from screen recordings, music, her voice and two-voice audio.
Open it from the sidebar (**Audio and video**, under More) or ask her in chat. Owner only: members,
kid mode and the demo never see it.

Two kinds of work happen here:

- **On your GPU host** (a computer with a graphics card running ComfyUI, see [GPU.md](GPU.md)): making
  clips from words, songs with ACE-Step or YuE, splitting songs into stems, and speaking in a cloned
  voice (her voice sample, or yours). These go through the one GPU queue, one job at a time, with its
  limits. Without a GPU host each of these shows the "Connect a GPU" card; the rest of the page works.
- **On this server with FFmpeg**: cutting, joining, captions, mixing music and voice, loops and the
  final MP4. Every run has a time limit and uses **at most two processor cores** (Settings → Pictures
  from her → **Audio and video**), runs at low priority, and only one runs at a time. Without FFmpeg
  installed (Settings → Programs) the page says so and the GPU parts still work.

Everything made is kept in the **Library**: videos under "Audio and video", songs under "Music",
two-voice audio under "Briefings". Jobs show at the bottom of the page with Stop; a job asked for in a
chat also shows in the jobs strip, and she reports when it is done.

## Short video (A1)

1. **Make a clip**: write what the clip shows and press **Make the clip**. It uses the video models
   installed on the GPU host (the same path as Library → Pictures and video).
2. **Finish a video**: tick clips from the Library in order, set where each starts and ends, then:
   - **Format**: Vertical (9:16) for Shorts, Reels and TikTok, Square (1:1), Wide (16:9) or Original.
     **Framing**: fill the frame (crop) or show all (black bars).
   - **Captions**: from the words heard (her hearing on the clip's sound, or the voice-over) or your
     own words. Burnt into the picture by default; turn that off in Settings to get a captions track
     instead. An `.srt` file is kept either way. An FFmpeg without libass falls back to the captions
     track by itself.
   - **Music**: any sound file in the Library (for example a song from the Music tab), looped and faded
     out, kept low under a voice.
   - **Her voice-over**: text she reads in her own voice (Settings → Voice).

## Tutorial from a screen recording (A2)

1. **Record the screen** in the browser (it asks which window) or upload a recording.
2. Play it, pause where a step starts and press **Add a step here**. Each step is a caption at its time
   and is read in her voice. Without steps, the captions come from the words heard.
3. **Start here** and **End here** trim the recording.
4. **Export for**: Docs (16:9, full length), Store page phone (9:16) or Store page wide (16:9); store
   videos are 30 seconds at most. The steps are also kept as a Markdown document.

## Music (A3)

- **A new song**: mood and style, optional lyrics (`[verse]`, `[chorus]`), length, and the engine:
  **ACE-Step** (built-in ComfyUI nodes) or **YuE** (a custom node pack). The page shows which are
  installed on the GPU host.
- **Rights note on every track**: how it was made (engine and its licence, model file, day, from your
  mood words or lyrics), that no real artist's recording, voice or melody was given to the model, and
  that you may use it in your own projects after checking the model licence and each platform's rules
  on AI music, never presenting it as a real artist's work or voice. The note is written into the
  file's tags, shown with the track, and kept in its Library text.
- **Split into stems**: with a sound-splitting node on the GPU host (an audio separation or Demucs
  pack). Each stem is its own track with the same rights note.
- **Cut a loop**: tempo and bars, cut here with FFmpeg into an OGG loop with very short fades at both ends.

## Voice (A4)

- **Her one voice**: videos, tutorials and two-voice audio all use the voice she already has
  (Settings → Voice), the same as her calls.
- **Her voice sample**: press **Make her voice sample** and she reads a short passage in that voice.
  The GPU host clones from it to speak other languages in the same voice.
- **Your voice**: read the passage, tick the line that says it is your own voice, and record (or upload)
  it. Only with that consent, only for your own videos and audio here, deleted with **Delete my voice**
  (the Library copy too). Nobody else's voice can be added: there is a slot for hers and one for yours,
  nothing else, and members cannot use either.
- **Say something**: a line in her voice or yours, in any of the six app languages (English, German,
  Spanish, French, Portuguese (Brazil), Italian).
- **Dub a video**: she hears the words of a Library video, translates them, speaks them in the chosen
  voice on the GPU host and puts the new sound in, with the original quietly underneath. One new video
  per language. The new speech is fitted to the video's length; it is not lip-synced.

Voice cloning needs a cloning node on the GPU host (for example F5-TTS, IndexTTS or Chatterbox). The
app finds it in ComfyUI's node list and fills its inputs by name.

## Two voices (A5)

She and a co-host talk a topic through, like a short podcast, from Library documents, this week's
morning briefings, the latest briefing or your own text, at about 2, 5 or 10 minutes. The co-host's
voice is set in Settings → Pictures from her → Audio and video (Automatic takes another voice on this
computer). The WAV and the script go to the Library under Briefings. This uses her normal voice, so it
needs no GPU host.

## In chat

She has these tools (owner only):

| Tool | What it does |
| --- | --- |
| `video_edit` | Cut and join Library clips, format, captions, music and voice-over |
| `video_tutorial` | Turn a Library screen recording into a tutorial with steps |
| `music_make` | Make a song, split stems or cut a loop (asks first for GPU work) |
| `voice_studio` | Speak a line in her voice or yours, or dub a video (asks first) |
| `podcast_make` | Two-voice audio from documents, briefings or text |
| `av_jobs` | List or stop audio and video jobs |

Clips from words go through her existing video tool. When no GPU host is connected she says so and gives
the connect steps.

## Settings

Settings → Pictures from her → **Audio and video**:

- **Time limit per run** (1 to 60 minutes, default 10): an FFmpeg run that takes longer is stopped.
- **Processor cores** (1 or 2): how many cores one FFmpeg run may use.
- **Second voice for two-voice audio**.
- **Burn captions into the picture** (on by default).

## For developers

- `src/av/ffmpeg.ts`: capped runner (`-threads`, filter threads, low priority, time limit, one at a
  time) and the pure argument builders. Tests replace `avTools`.
- `src/av/comfy.ts`: ComfyUI HTTP calls and node wiring from `/object_info`.
- `src/av/music.ts`, `voice.ts`, `podcast.ts`, `studio.ts`: the five features; GPU work only inside
  `gpuGate(settings).run(...)`.
- `src/routes/av.ts` (`/api/av/...`), `src/tools/av.ts`, `src/features/av.ts`, `web/av-studio.js`.
- Tests: `test/t212e-av.test.ts` (fake FFmpeg, fake ComfyUI, fake gate; nothing real runs).
