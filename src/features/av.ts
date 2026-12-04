// T212 E (docs/AUDIO_VIDEO.md): the Audio and video place. Short videos (clips on the GPU host, then cut,
// captions, music and vertical formats here), screen recordings to tutorials, music (ACE-Step and YuE on
// the GPU host, stems, loops, a rights note on every track), her voice (one voice everywhere, a sample
// for other languages, dubbing; cloning only her voice or the owner's, with consent) and two-voice audio.
// Server: src/av/*.ts, src/routes/av.ts, her tools src/tools/av.ts. Web: web/av-studio.js, web/av-studio.css.
// Owner only (members get 403: 'av' is not a member route). Under More in the sidebar, after Create.
import { lazyRoutes, type Feature } from './types.ts';

declare module '../settings.ts' {
  interface Settings {
    /** T212 E: Settings → Pictures from her → Audio and video (src/av/core.ts AvPrefs). */
    av?: Partial<import('../av/core.ts').AvPrefs>;
  }
}

export const av: Feature = {
  id: 'av',
  task: 'T212',
  routes: lazyRoutes(['av'], () => import('../routes/av.ts'), (m) => m.createAvRoutes),
  ownerSettings: ['av'],
  tools: ['video_edit', 'video_tutorial', 'music_make', 'voice_studio', 'podcast_make', 'av_jobs'],
  view: { id: 'av', title: 'Audio and video', after: 'create', dialog: 'av', icon: 'video', howto: { at: '#av .av-foot', append: true, cls: 'av-howto' } },
};
