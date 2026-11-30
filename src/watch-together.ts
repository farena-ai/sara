// T80 (docs/ROADMAP_AFTER_3.42.md item 7, the watching half): watch a YouTube video together.
// - The owner pastes a link in the Read together panel; the server reads the video's public
//   caption track once, only then, through E6's guarded fetch (https public targets, redirects
//   checked again, 10 s, a size cap): the tracks listed in the public watch page, as a browser
//   gets them. No API key, no sign-in, no cookies, nothing paid, and never another client's name
//   or a player token (YouTube's anti-bot check is not worked around). When that yields nothing
//   (YouTube often hands those tracks out empty now), the owner can paste the transcript he
//   copied on YouTube (… → Show transcript); it is treated exactly like fetched captions.
//   The captions live in memory only, like a web article.
// - The panel embeds the video (youtube-nocookie) and reports the time on play, pause and seek;
//   the turn gets the caption lines around that time (never the whole transcript), framed as
//   strangers' words. Where were we keeps the video address and the time, never the captions.
import { createHash } from 'node:crypto';
import { FeedError, type FetchWords, fetchPublic, type OpenFeedOptions } from './feed-together.ts';
import { en } from './i18n.ts';
import { PLACE } from './read-together-place.ts';

/** One caption line: its time in seconds and its words. */
export interface Cue { ord: number; start: number; end: number; text: string }
/**
 * `unread`: the video lists captions but YouTube did not hand them out this time (so `cues` is empty).
 * `from`: where the lines came from (YouTube, or a transcript the owner pasted); `timed`: false when a
 * pasted transcript had no times (its lines are then spread evenly through the video).
 */
export interface VideoSnapshot { url: string; videoId: string; host: string; title: string; channel: string; rev: string; duration: number; lang: string | null; auto: boolean; unread: boolean; from: 'youtube' | 'pasted'; timed: boolean; cues: Cue[]; at: string }

export const VIDEO = {
  /** Seconds of captions just before the time that go with it ("heard"), at most PLACE.side * 2 characters. */
  heardSeconds: 60,
  maxCues: 6000,
  /** A watch page is larger than an article (about 1.5 MB today). */
  maxWatchBytes: 4 * 1024 * 1024,
  maxCaptionBytes: 2 * 1024 * 1024,
  /** A pasted transcript: about three hours of talk. */
  maxPaste: 400_000,
} as const;

const WORDS: FetchWords = {
  address: {
    invalid: en('That address is not valid.'),
    userinfo: en('The address may not contain a user name or password.'),
    https: en('Use an https:// address.'),
    private: en('{brand} only opens pages at public addresses (not this computer, the home network or Tailscale).'),
    dns: en("Couldn't find that site."),
    'private-name': en('That name points to a private address; {brand} only opens pages at public addresses.'),
  },
  timeout: en('YouTube took too long to answer.'),
  network: en("Couldn't reach YouTube."),
  redirects: en('The page sent {brand} on to too many other addresses.'),
  status: en('YouTube answered with an error.'),
  tooLarge: en('The page is too large.'),
};

const ID = /^[A-Za-z0-9_-]{11}$/;
const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be']);

/** The video id (and a start time, if the link has one) of a YouTube link, or undefined. */
export function youtubeId(raw: string): { id: string; start: number } | undefined {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return undefined;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
  if (!YT_HOSTS.has(u.hostname.toLowerCase())) return undefined;
  const path = u.pathname.split('/').filter(Boolean);
  const id = u.hostname.toLowerCase() === 'youtu.be' ? path[0] : path[0] === 'watch' || !path.length ? u.searchParams.get('v') : ['embed', 'shorts', 'live', 'v'].includes(path[0]!) ? path[1] : undefined;
  if (!id || !ID.test(id)) return undefined;
  return { id, start: parseTime(u.searchParams.get('t') ?? u.searchParams.get('start') ?? '') ?? 0 };
}

/** "754", "754s", "12m34s", "1h2m3s", "12:34" or "1:02:03" as seconds. */
export function parseTime(raw: string | number): number | undefined {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? raw : undefined;
  const s = raw.trim().toLowerCase();
  if (!s) return undefined;
  if (/^\d+(\.\d+)?s?$/.test(s)) return Number.parseFloat(s);
  const hms = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(s);
  if (hms && (hms[1] || hms[2] || hms[3])) return Number(hms[1] ?? 0) * 3600 + Number(hms[2] ?? 0) * 60 + Number(hms[3] ?? 0);
  const colon = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(s);
  if (colon) return Number(colon[1] ?? 0) * 3600 + Number(colon[2]) * 60 + Number(colon[3]);
  return undefined;
}

/** 754 → "12:34", 3723 → "1:02:03". */
export function clock(seconds: number): string {
  const t = Math.max(0, Math.floor(seconds));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });

/** A YouTube timed-text document (format 3: <p t d> in ms; format 1: <text start dur> in s) as caption lines. */
export function parseCaptions(xml: string): Cue[] {
  const cues: Cue[] = [];
  const re = /<(p|text)\b([^>]*)>([\s\S]*?)<\/\1>/g;
  for (let m = re.exec(xml); m && cues.length < VIDEO.maxCues; m = re.exec(xml)) {
    const attrs = m[2]!;
    const num = (name: string) => {
      const a = new RegExp(`\\b${name}="([\\d.]+)"`).exec(attrs);
      return a ? Number.parseFloat(a[1]!) : NaN;
    };
    const ms = m[1] === 'p';
    const start = ms ? num('t') / 1000 : num('start');
    const dur = ms ? num('d') / 1000 : num('dur');
    // Inner tags (<s> words of automatic captions, <font>, <br>) go; entities may be doubly escaped.
    const text = decode(decode(m[3]!.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')))
      .replace(/\s+/g, ' ')
      .trim();
    if (!Number.isFinite(start) || !text) continue;
    cues.push({ ord: cues.length, start, end: start + (Number.isFinite(dur) ? dur : 0), text });
  }
  return cues;
}

/** The JSON object that follows `marker` in a page (strings and nesting respected), or undefined. */
export function jsonAfter(src: string, marker: string): unknown {
  const at = src.indexOf(marker);
  if (at < 0) return undefined;
  const open = src.indexOf('{', at + marker.length);
  if (open < 0 || open - (at + marker.length) > 8) return undefined;
  let depth = 0;
  let inStr = false;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try {
        return JSON.parse(src.slice(open, i + 1));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

interface Track { baseUrl: string; languageCode: string; kind?: string }
interface Player { title: string; channel: string; duration: number; playable: boolean; tracks: Track[] }

function readPlayer(raw: unknown): Player | undefined {
  const p = raw as { playabilityStatus?: { status?: string }; videoDetails?: { title?: string; author?: string; lengthSeconds?: string }; captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: Track[] } } } | undefined;
  if (!p?.videoDetails && !p?.playabilityStatus) return undefined;
  const tracks = (p.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []).filter((t) => typeof t?.baseUrl === 'string' && typeof t.languageCode === 'string');
  return {
    title: String(p.videoDetails?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 300),
    channel: String(p.videoDetails?.author ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
    duration: Number(p.videoDetails?.lengthSeconds) || 0,
    playable: !p.playabilityStatus?.status || p.playabilityStatus.status === 'OK',
    tracks,
  };
}

/** The uploader's track in the spoken language first (the automatic track tells which that is), then English, then any; automatic last. */
export function pickTrack(tracks: readonly Track[]): Track | undefined {
  const spoken = tracks.find((t) => t.kind === 'asr')?.languageCode.split('-')[0];
  const own = tracks.filter((t) => t.kind !== 'asr');
  const lang = (t: Track) => t.languageCode.toLowerCase().split('-')[0];
  return own.find((t) => spoken && lang(t) === spoken) ?? own.find((t) => lang(t) === 'en') ?? own[0] ?? tracks.find((t) => t.kind === 'asr');
}

/** Only YouTube's own timed-text address is fetched for a track. */
const trackUrl = (t: Track): string | undefined => {
  try {
    const u = new URL(t.baseUrl);
    return u.protocol === 'https:' && (u.hostname === 'www.youtube.com' || u.hostname === 'youtube.com') && u.pathname === '/api/timedtext' ? u.href : undefined;
  } catch {
    return undefined;
  }
};

const text = (b: Uint8Array) => new TextDecoder('utf-8').decode(b);

async function captionsOf(tracks: readonly Track[], opts: OpenFeedOptions): Promise<{ cues: Cue[]; track: Track } | undefined> {
  const track = pickTrack(tracks);
  const url = track && trackUrl(track);
  if (!track || !url) return undefined;
  const { bytes } = await fetchPublic(url, { ...opts, what: 'page', words: WORDS, accept: 'text/xml, application/xml;q=0.9, */*;q=0.1', maxBytes: VIDEO.maxCaptionBytes });
  const cues = parseCaptions(text(bytes));
  return cues.length ? { cues, track } : undefined;
}

/**
 * Open (or Reload) a YouTube video: its title, length and the words of one caption track, read
 * once now. Nothing is stored. A video without captions opens with no lines (`cues: []`).
 */
export async function openVideo(raw: string, opts: OpenFeedOptions = {}): Promise<VideoSnapshot> {
  const yt = youtubeId(raw);
  if (!yt) throw new FeedError(400, 'not-video', en('That is not a YouTube video address. Paste a link to one video, like https://www.youtube.com/watch?v=…'));
  const url = `https://www.youtube.com/watch?v=${yt.id}`;
  // The public watch page and the tracks it lists; nothing else (no other client, no token).
  const page = await fetchPublic(`${url}&hl=en`, { ...opts, what: 'page', words: WORDS, accept: 'text/html', maxBytes: VIDEO.maxWatchBytes });
  const player = readPlayer(jsonAfter(text(page.bytes), 'ytInitialPlayerResponse'));
  const listed = Boolean(player?.tracks.length);
  const got = player?.playable ? await captionsOf(player.tracks, opts).catch(() => undefined) : undefined;
  if (!player || !player.playable) throw new FeedError(422, 'unplayable', en('YouTube does not play this video for {brand}: it may be private, removed, age-restricted or only on its site.'));
  const cues = got?.cues ?? [];
  const rev = createHash('sha256').update(`${yt.id}\n${cues.map((c) => `${c.start}\t${c.text}`).join('\n')}`).digest('hex');
  const duration = player.duration || Math.ceil(cues.at(-1)?.end ?? 0);
  return { url, videoId: yt.id, host: 'www.youtube.com', title: player.title || `YouTube ${yt.id}`, channel: player.channel, rev, duration, lang: got?.track.languageCode ?? null, auto: got?.track.kind === 'asr', unread: !got && listed, from: 'youtube', timed: true, cues, at: (opts.now?.() ?? new Date()).toISOString() };
}

/** "12:34", "1:02:03" (alone on a line or at its start), or "[12:34]". */
const STAMP = /^\[?((?:\d{1,2}:)?\d{1,2}:\d{2})\]?(?:\s+|$)/;

/**
 * A transcript the owner pasted (YouTube's … → Show transcript, copied; or any text): lines with
 * times ("0:05" on its own line before the words, or at the start of the line) become timed lines;
 * text without times is cut into short lines spread evenly through the video (`timed: false`).
 */
export function transcriptCues(raw: string, duration: number): { cues: Cue[]; timed: boolean } {
  const lines = raw.slice(0, VIDEO.maxPaste).replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const timed: { start: number; text: string }[] = [];
  for (const line of lines) {
    const m = STAMP.exec(line);
    const start = m ? parseTime(m[1]!) : undefined;
    if (m && start !== undefined) {
      timed.push({ start, text: line.slice(m[0].length).trim() });
      continue;
    }
    const last = timed.at(-1);
    if (last) last.text = last.text ? `${last.text} ${line}` : line;
  }
  const withWords = timed.filter((c) => c.text);
  if (withWords.length >= 2 || (withWords.length === 1 && lines.length <= 2)) {
    const sorted = withWords.sort((a, b) => a.start - b.start).slice(0, VIDEO.maxCues);
    const cues = sorted.map((c, i) => ({ ord: i, start: c.start, end: sorted[i + 1]?.start ?? Math.max(c.start + 5, duration), text: c.text.slice(0, 2000) }));
    return { cues, timed: true };
  }
  // No times: sentences, gathered into lines of about 200 characters, spread over the video.
  const words = lines.join(' ').split(/(?<=[.!?…])\s+/);
  const chunks: string[] = [];
  for (const w of words) {
    if (chunks.length && chunks.at(-1)!.length + w.length < 200) chunks[chunks.length - 1] += ` ${w}`;
    else chunks.push(w);
  }
  const list = chunks.filter(Boolean).slice(0, VIDEO.maxCues);
  const step = duration > 0 && list.length ? duration / list.length : 5;
  return { cues: list.map((text, i) => ({ ord: i, start: i * step, end: (i + 1) * step, text: text.slice(0, 2000) })), timed: false };
}

/** The open video with the owner's pasted transcript as its lines (a new revision; nothing is stored). */
export function withTranscript(v: VideoSnapshot, raw: string): VideoSnapshot {
  if (typeof raw !== 'string' || !raw.trim()) throw new FeedError(400, 'empty', en('Paste the transcript first.'));
  if (raw.length > VIDEO.maxPaste) throw new FeedError(413, 'too-large', en('That transcript is too long (about three hours of talk at most).'));
  const { cues, timed } = transcriptCues(raw, v.duration);
  if (!cues.length) throw new FeedError(400, 'empty', en('Paste the transcript first.'));
  const rev = createHash('sha256').update(`${v.videoId}\npasted\n${cues.map((c) => `${c.start}\t${c.text}`).join('\n')}`).digest('hex');
  return { ...v, rev, cues, timed, from: 'pasted', unread: false, auto: false, lang: null };
}

/**
 * The captions around a time: what was said in the last VIDEO.heardSeconds (at most PLACE.side * 2
 * characters, the latest kept) and what comes next (at most PLACE.side). Never the whole transcript.
 */
export function captionWindow(cues: readonly Cue[], time: number, side: number = PLACE.side): { heard: string; coming: string; ord: number | null } {
  const now = cues.findLast((c) => c.start <= time);
  const heardList = cues.filter((c) => c.start <= time && c.end >= time - VIDEO.heardSeconds).map((c) => c.text);
  let heard = heardList.join(' ');
  if (heard.length > side * 2) heard = `…${heard.slice(-(side * 2 - 1)).replace(/^\S*\s+/, '')}`;
  let coming = '';
  for (const c of cues) {
    if (c.start <= time) continue;
    if (coming.length + c.text.length + 1 > side) {
      if (!coming) coming = c.text.slice(0, side - 1).replace(/\s+\S*$/, '');
      coming += '…';
      break;
    }
    coming = coming ? `${coming} ${c.text}` : c.text;
  }
  return { heard, coming, ord: now?.ord ?? null };
}
