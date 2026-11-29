// T80: watching a video together (the Video tab of Read together, web/read-together.js).
// One YouTube video plays in a youtube-nocookie frame, driven through the player's own
// postMessage interface (so no outside script loads on this page). Where it is goes to the
// server on play, pause and a jump, never on a timer (the server moves a playing video on by
// itself); the server read the captions once and gives her only the lines around that time.
// The caption lines are drawn as text under the player; a line jumps the video there.
// When YouTube gives no captions, the owner can paste the transcript he copied on YouTube
// (… → Show transcript); the server uses it like captions (memory only).
import { t } from './naming.js';

const $ = (sel) => document.querySelector(sel);
const YT_ORIGIN = 'https://www.youtube-nocookie.com';
/** read-together.js: the open view, its note line and its share call. */
let ctx = null;
/** The embedded player: its frame, the last time and state it reported, what was last sent. */
let player = null;

/** A YouTube link (the server checks it again and reads the id itself). */
export const isVideoLink = (url) => /^https?:\/\/(?:(?:www|m|music)\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be)\//i.test(String(url).trim());

export function clock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** A command to the embedded player (its documented postMessage form). */
function command(func, args = []) {
  player?.frame.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args, id: 'rt', channel: 'widget' }), YT_ORIGIN);
}

/** Stop and close: the frame goes, the caption lines too. */
export function dropVideo() {
  if (player) {
    clearInterval(player.hello);
    clearTimeout(player.report);
  }
  player = null;
  $('#rt-video-box').replaceChildren();
  $('#rt-video-box').hidden = true;
  $('#rt-captions').replaceChildren();
  $('#rt-video-url').value = '';
  $('#rt-transcript').hidden = true;
  $('#rt-transcript-text').value = '';
}

/** The player: youtube-nocookie, its JS interface on for this page's origin; it sends its time and state by postMessage. */
function embed(id, start, title) {
  dropVideo();
  const frame = document.createElement('iframe');
  const q = new URLSearchParams({ enablejsapi: '1', origin: location.origin, rel: '0', playsinline: '1', start: String(Math.floor(start)) });
  frame.title = t('YouTube video: {video}', { video: title });
  frame.allow = 'encrypted-media; picture-in-picture; fullscreen';
  frame.allowFullscreen = true;
  // This page sends no referrer; the YouTube player needs to know the site it plays on.
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  frame.src = `${YT_ORIGIN}/embed/${encodeURIComponent(id)}?${q}`;
  player = { frame, time: start, state: -1, sentTime: null, sentPlaying: null, hello: 0, report: 0, ready: false };
  // Until the player answers, say once in a while that this page listens (what YouTube's own script does).
  const hello = () => frame.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 'rt', channel: 'widget' }), YT_ORIGIN);
  frame.addEventListener('load', () => {
    hello();
    const p = player;
    if (p) p.hello = setInterval(() => (p.ready || player !== p ? clearInterval(p.hello) : hello()), 400);
  });
  $('#rt-video-box').append(frame);
  $('#rt-video-box').hidden = false;
}

/** What the player says: its time and state. A change of state or a jump is reported to the server. */
function onPlayerMessage(e) {
  if (!player || e.origin !== YT_ORIGIN || e.source !== player.frame.contentWindow) return;
  let msg;
  try {
    msg = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
  } catch {
    return;
  }
  if (!msg || typeof msg !== 'object') return;
  player.ready = true;
  const info = msg.info && typeof msg.info === 'object' ? msg.info : {};
  const state = msg.event === 'onStateChange' && typeof msg.info === 'number' ? msg.info : typeof info.playerState === 'number' ? info.playerState : player.state;
  const before = player.time;
  if (typeof info.currentTime === 'number' && Number.isFinite(info.currentTime)) player.time = info.currentTime;
  const changed = state !== player.state;
  player.state = state;
  nowLine();
  // Playing, paused or ended; or a jump (more than a few seconds from where it was a moment ago).
  if (changed && (state === 1 || state === 2 || state === 0)) reportSoon(600);
  else if (Math.abs(player.time - before) > 4) reportSoon(900);
}

/** Send where the video is once things settle (a drag along the bar is one report). */
function reportSoon(wait) {
  if (!player) return;
  clearTimeout(player.report);
  player.report = setTimeout(() => void reportTime(), wait);
}

/** Where the video is, to the server (only while She follows the video is on). `at`: a time to send instead (Resume). */
export async function reportTime({ resumed = false, at = null } = {}) {
  const open = ctx.open();
  if (!player || !open?.video || !$('#rt-video-follow').checked) return false;
  if (at !== null) player.time = at;
  const playing = player.state === 1 || player.state === 3;
  const time = Math.round(player.time * 10) / 10;
  if (!resumed && player.sentPlaying === playing && player.sentTime !== null && Math.abs(player.sentTime - time) < 2) return true;
  player.sentTime = time;
  player.sentPlaying = playing;
  return ctx.send({ source: 'video', rev: open.video.rev, time, playing, ...(resumed ? { resumed: true } : {}) }, clock(time));
}

/** The caption line playing now stands out, and the list keeps it in view (without moving the page). */
function nowLine() {
  const cues = ctx.open()?.video?.cues;
  if (!cues?.length || !player) return;
  const now = cues.findLast((c) => c.start <= player.time);
  const list = $('#rt-captions');
  const old = list.querySelector('.rt-cue-now');
  const li = now ? list.querySelector(`.rt-cue[data-ord="${now.ord}"]`) : null;
  if (old === li) return;
  old?.classList.remove('rt-cue-now');
  if (!li) return;
  li.classList.add('rt-cue-now');
  const top = li.offsetTop - list.offsetTop;
  if (top < list.scrollTop || top > list.scrollTop + list.clientHeight - li.offsetHeight) list.scrollTop = top - list.clientHeight / 3;
}

/** The caption lines under the player, as text; a line jumps the video there. */
function drawCaptions(cues) {
  const list = $('#rt-captions');
  list.replaceChildren();
  for (const c of cues) {
    const li = document.createElement('li');
    li.className = 'rt-cue';
    li.dataset.ord = String(c.ord);
    const time = document.createElement('span');
    time.className = 'rt-cue-time';
    time.textContent = clock(c.start);
    const words = document.createElement('span');
    words.textContent = c.text;
    li.append(time, words);
    li.addEventListener('click', () => seek(c.start));
    list.append(li);
  }
}

function seek(time) {
  if (!player) return;
  command('seekTo', [time, true]);
  player.time = time;
  nowLine();
  reportSoon(900);
}

/** Her marks in a video: the lines she pointed at stand out; the newest one jumps the video there. */
export function videoMarks(marks, scroll) {
  for (const li of document.querySelectorAll('#rt-captions .rt-cue-marked')) li.classList.remove('rt-cue-marked');
  for (const m of marks) document.querySelector(`#rt-captions .rt-cue[data-ord="${m.ord}"]`)?.classList.add('rt-cue-marked');
  const last = marks.at(-1);
  if (!scroll || !last || typeof last.time !== 'number') return;
  seek(last.time);
  ctx.note(last.note ? t('She points at {time}: {note}', { time: last.place, note: last.note }) : t('She points at {time}.', { time: last.place }));
}

/** Open a video: the server reads its captions once; the panel plays it and (She follows the video) reports where it is. */
export async function loadVideo(url, { start = null } = {}) {
  const open = ctx.open();
  if (!open) return false;
  if (!url?.trim()) return void ctx.note(t('Paste a YouTube link first.'), { error: true });
  const conv = open.conv;
  ctx.note(t('Opening the video…'));
  $('#rt-video-go').disabled = true;
  try {
    const r = await ctx.api(`/read-together/${encodeURIComponent(conv)}/video`, { method: 'POST', body: { url: url.trim() } });
    const now = ctx.open();
    if (now?.conv !== conv) return false;
    now.video = r.video;
    now.watching = false;
    now.marks = [];
    $('#rt-private').hidden = !r.privateLocal;
    let linkStart = 0;
    try {
      linkStart = Number(new URL(url.trim()).searchParams.get('t')?.replace(/s$/, '')) || 0;
    } catch {
      linkStart = 0;
    }
    const at = start ?? linkStart;
    embed(r.video.videoId, at, r.video.title);
    $('#rt-video-url').value = r.video.url;
    drawCaptions(r.video.cues);
    ctx.tab('video');
    $('#rt-video-follow').checked = true;
    await reportTime({ at });
    $('#rt-transcript').hidden = r.video.cues.length > 0;
    if (!r.video.cues.length && r.video.unread) ctx.note(t('YouTube did not give Sara this video’s captions, so she can’t hear what is said. You can paste its transcript below.'), { error: true });
    else if (!r.video.cues.length) ctx.note(t('This video has no captions, so she can’t hear what is said. She knows only its title and where you are in it.'), { error: true });
    else ctx.note(r.video.auto ? t('She follows the video through its automatic captions (a word may be misheard). Ask about it any time.') : t('She follows the video through its captions. Ask about it any time.'));
    return true;
  } catch (err) {
    ctx.note(err.message, { error: true });
    return false;
  } finally {
    $('#rt-video-go').disabled = false;
  }
}

/** The owner's pasted transcript: the server reads its times (if any) and uses it like captions. */
async function useTranscript() {
  const open = ctx.open();
  const text = $('#rt-transcript-text').value;
  if (!open?.video) return;
  if (!text.trim()) return void ctx.note(t('Paste the transcript first.'), { error: true });
  $('#rt-transcript-go').disabled = true;
  try {
    const r = await ctx.api(`/read-together/${encodeURIComponent(open.conv)}/video/transcript`, { method: 'POST', body: { text } });
    const now = ctx.open();
    if (now?.conv !== open.conv) return;
    now.video = r.video;
    now.marks = [];
    drawCaptions(r.video.cues);
    $('#rt-transcript').hidden = true;
    $('#rt-transcript-text').value = '';
    if (player) player.sentTime = null;
    await reportTime({ at: player?.time ?? 0 });
    nowLine();
    ctx.note(r.video.timed ? t('She follows the video through the transcript you pasted.') : t('The transcript has no times, so she only guesses where its lines fall in the video.'), { error: !r.video.timed });
  } catch (err) {
    ctx.note(err.message, { error: true });
  } finally {
    $('#rt-transcript-go').disabled = false;
  }
}

/** `c`: { open(): the view, note, send(body, label), tab(which), api } from read-together.js. */
export function initWatchTogether(c) {
  ctx = c;
  $('#rt-video-go').addEventListener('click', () => void loadVideo($('#rt-video-url').value));
  $('#rt-video-url').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void loadVideo($('#rt-video-url').value);
    }
  });
  $('#rt-video-follow').addEventListener('change', () => {
    const open = ctx.open();
    if (!open?.video) return;
    if (player) player.sentTime = null;
    if ($('#rt-video-follow').checked) return void reportTime();
    // Off: her next message gets nothing of the video.
    void ctx.api(`/read-together/${encodeURIComponent(open.conv)}?only=share`, { method: 'DELETE', raw: true }).catch(() => {});
    open.watching = false;
    $('#rt-now').textContent = t('Watching: {video}', { video: open.video.title });
    ctx.note(t('She no longer follows the video. Nothing of it goes with your messages.'));
  });
  $('#rt-transcript-go').addEventListener('click', () => void useTranscript());
  window.addEventListener('message', onPlayerMessage);
}
