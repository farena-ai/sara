// T212 E (docs/AUDIO_VIDEO.md): the Audio and video place (#av): short videos (a clip on the GPU host,
// then cut, captions, music, voice-over, formats), tutorials from screen recordings, music with a rights
// note on every track, her voice and the owner's (with consent), dubbing, and two-voice audio. Plus the
// Settings block under Pictures from her. GPU parts show the shared "Connect a GPU" card when no GPU host
// is ready (web/gpu-connect.js); the rest of the page keeps working. Every word through t().
import { serverText, t } from './naming.js';
import { renderGpuConnect } from './gpu-connect.js';

const $ = (s) => document.querySelector(s);
const TABS = ['video', 'tutorial', 'music', 'voice', 'talk'];
let tab = 'video';
let ctx = { api: null };
let items = [];
let langs = [];
let jobTimer = 0;
const trim = { start: null, end: null };
let steps = [];
let recorder = null;
let chunks = [];

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function btn(text, cls, fn) {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', fn);
  return b;
}
async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? 'GET',
    headers: opts.raw ? { 'content-type': opts.type ?? 'application/octet-stream' } : opts.body !== undefined ? { 'content-type': 'application/json' } : {},
    body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(serverText(data, t('Something went wrong.')));
  return data;
}
function say(text, bad = false) {
  const s = $('#av-status');
  if (!s) return;
  s.textContent = text;
  s.classList.toggle('error', bad);
}
const fileUrl = (id) => `/api/av/file/${id}`;
const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// ---------- jobs ------------------------------------------------------------------------------------
const KIND = { clip: () => t('Clip'), edit: () => t('Video'), tutorial: () => t('Tutorial'), song: () => t('Song'), stems: () => t('Stems'), loop: () => t('Loop'), voice: () => t('Voice line'), dub: () => t('Dub'), podcast: () => t('Two-voice audio') };
/** The step a running job is at (the server's English words, translated here). */
const STEP = {
  'ComfyUI is making the song…': () => t('ComfyUI is making the song…'),
  'ComfyUI is splitting the parts…': () => t('ComfyUI is splitting the parts…'),
  'Cutting and mixing…': () => t('Cutting and mixing…'),
  'Cutting the loop…': () => t('Cutting the loop…'),
  'Listening for the words…': () => t('Listening for the words…'),
  'Listening to the video…': () => t('Listening to the video…'),
  'Looking at the clips…': () => t('Looking at the clips…'),
  'Looking at the recording…': () => t('Looking at the recording…'),
  'Looking at what the GPU host has…': () => t('Looking at what the GPU host has…'),
  'Putting the new sound in…': () => t('Putting the new sound in…'),
  'Saving it to the Library…': () => t('Saving it to the Library…'),
  'Sending it to ComfyUI…': () => t('Sending it to ComfyUI…'),
  'Speaking each step…': () => t('Speaking each step…'),
  'Speaking it on the GPU…': () => t('Speaking it on the GPU…'),
  'Speaking it with two voices…': () => t('Speaking it with two voices…'),
  'Speaking the voice-over…': () => t('Speaking the voice-over…'),
  'Starting…': () => t('Starting…'),
  'Translating…': () => t('Translating…'),
  'Waiting for its turn on the GPU…': () => t('Waiting for its turn on the GPU…'),
  'Writing the script…': () => t('Writing the script…'),
};
const STATUS = { done: () => t('Done.'), cancelled: () => t('Stopped; nothing was saved.') };
function jobRow(j) {
  const row = el('div', 'av-job');
  const head = el('div', 'av-job-head');
  const label = el('span', 'av-job-label', `${KIND[j.kind]?.() ?? ''} · ${j.label}`);
  label.dataset.raw = '';
  head.append(label);
  if (j.status === 'running') head.append(btn(t('Stop'), 'ghost small', () => void stopJob(j.id)));
  row.append(head);
  if (j.status === 'running') {
    const step = el('span', 'muted small', STEP[j.step]?.() ?? j.step);
    row.append(step);
    if (typeof j.progress === 'number') {
      const p = el('progress');
      p.max = 1;
      p.value = j.progress;
      row.append(p);
    }
  } else if (j.status === 'failed') {
    const why = el('p', 'small av-bad', serverText({ error: j.error }, t('Something went wrong.')));
    row.append(why);
  } else row.append(el('span', 'muted small', STATUS[j.status]?.() ?? ''));
  for (const id of j.made ?? []) {
    const it = items.find((x) => x.id === id);
    const link = el('a', 'small', `${t('Open')} #${id}${it ? ` ${it.name}` : ''}`);
    link.href = fileUrl(id);
    link.target = '_blank';
    link.rel = 'noopener';
    row.append(link);
  }
  return row;
}
async function stopJob(id) {
  try {
    await api(`/av/jobs/${id}/cancel`, { method: 'POST', body: {} });
  } catch (err) {
    say(err.message, true);
  }
  void loadJobs();
}
async function loadJobs() {
  let d;
  try {
    d = await api('/av/jobs');
  } catch {
    return;
  }
  const box = $('#av-jobs');
  box.replaceChildren(...(d.jobs.length ? d.jobs.slice(0, 12).map(jobRow) : [el('p', 'muted small', t('Nothing made yet.'))]));
  clearTimeout(jobTimer);
  if (d.jobs.some((j) => j.status === 'running')) jobTimer = setTimeout(() => void refresh(), 2000);
  else if (d.jobs.some((j) => j.made?.length && !items.some((x) => j.made.includes(x.id)))) void loadItems().then(paintPickers);
}
async function refresh() {
  if (!$('#av')?.open) return;
  const before = items.length;
  await loadJobs();
  if (tab === 'music') void loadTracks();
  await loadItems();
  if (items.length !== before) paintPickers();
}
/** A job came back: started, or the GPU host is missing (the connect card). */
function started(r, gpuBox, kind) {
  if (r.gpu) {
    void showGpu(gpuBox, kind);
    say(t('Connect a GPU host first. The rest of this page works without one.'), true);
    return;
  }
  say(t('Started. It shows under Jobs below.'));
  void loadJobs();
}
async function showGpu(box, kind) {
  if (!box) return;
  const r = await renderGpuConnect(box, kind, { onReady: () => void openAv(tab) });
  box.hidden = r.ok;
}

// ---------- the Library's videos and sound files ------------------------------------------------------
async function loadItems() {
  try {
    items = (await api('/av/items')).items;
  } catch {
    items = [];
  }
}
function fill(select, list, empty) {
  const keep = select.value;
  select.replaceChildren();
  if (empty) select.append(new Option(empty, ''));
  for (const x of list) {
    const o = new Option(`#${x.id} ${x.name}`, String(x.id));
    o.dataset.raw = '';
    select.append(o);
  }
  if ([...select.options].some((o) => o.value === keep)) select.value = keep;
}
function paintPickers() {
  const videos = items.filter((x) => x.kind === 'video');
  const sounds = items.filter((x) => x.kind === 'audio');
  fill($('#av-e-music'), sounds, t('No music'));
  fill($('#av-t-pick'), videos, t('Pick a recording'));
  fill($('#av-d-video'), videos, t('Pick a video'));
  paintParts(videos);
  paintDocs();
}

// ---------- Short video ---------------------------------------------------------------------------
const parts = new Map(); // id -> { start, end }
function paintParts(videos) {
  const box = $('#av-e-parts');
  box.replaceChildren();
  if (!videos.length) return void box.append(el('p', 'muted small', t('No videos in the Library yet. Make a clip above, or upload one on the Tutorial tab.')));
  for (const v of videos.slice(0, 40)) {
    const row = el('div', 'av-part');
    const lab = el('label', 'row');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.checked = parts.has(v.id);
    const name = el('span', '', `#${v.id} ${v.name}`);
    name.dataset.raw = '';
    lab.append(cb, ' ', name);
    const from = el('input', 'av-num');
    from.type = 'number';
    from.min = '0';
    from.step = '0.1';
    from.placeholder = t('Start (s)');
    from.setAttribute('aria-label', t('Start (s)'));
    const to = el('input', 'av-num');
    to.type = 'number';
    to.min = '0';
    to.step = '0.1';
    to.placeholder = t('End (s)');
    to.setAttribute('aria-label', t('End (s)'));
    const p = parts.get(v.id);
    if (p?.start !== undefined) from.value = String(p.start);
    if (p?.end !== undefined) to.value = String(p.end);
    const sync = () => {
      if (!cb.checked) return void parts.delete(v.id);
      parts.set(v.id, { start: from.value === '' ? undefined : Number(from.value), end: to.value === '' ? undefined : Number(to.value) });
    };
    for (const i of [cb, from, to]) i.addEventListener('change', sync);
    row.append(lab, from, to);
    box.append(row);
  }
}
async function makeClip() {
  const prompt = $('#av-clip-prompt').value.trim();
  if (!prompt) return say(t('Say what the clip should show.'), true);
  try {
    const r = await api('/av/clip', { method: 'POST', body: { prompt, seconds: Number($('#av-clip-seconds').value) } });
    if (r.gpu) return started(r, $('#av-clip-gpu'), 'video');
    say(t('The clip is being made on your GPU host. It shows in the Library when it is done (Library → Pictures and video).'));
  } catch (err) {
    say(err.message, true);
  }
}
async function makeVideo() {
  const chosen = [...parts.entries()].map(([libraryId, p]) => ({ libraryId, ...p }));
  if (!chosen.length) return say(t('Pick at least one clip.'), true);
  try {
    started(await api('/av/edit', { method: 'POST', body: { parts: chosen, format: $('#av-e-format').value, fit: $('#av-e-fit').value, captions: $('#av-e-captions').value, captionText: $('#av-e-captext').value, musicId: Number($('#av-e-music').value) || undefined, musicVolume: Number($('#av-e-volume').value), voiceover: $('#av-e-voiceover').value, keepSound: $('#av-e-sound').checked, title: $('#av-e-title').value } }));
  } catch (err) {
    say(err.message, true);
  }
}

// ---------- Tutorial --------------------------------------------------------------------------------
function paintTrim() {
  const parts2 = [];
  if (trim.start !== null) parts2.push(`${t('Starts at')} ${fmtTime(trim.start)}`);
  if (trim.end !== null) parts2.push(`${t('Ends at')} ${fmtTime(trim.end)}`);
  $('#av-t-trim').textContent = parts2.join(' · ');
}
function paintSteps() {
  const box = $('#av-t-steps');
  box.replaceChildren();
  if (!steps.length) return void box.append(el('p', 'muted small', t('No steps yet.')));
  steps.sort((a, b) => a.at - b.at);
  steps.forEach((s, i) => {
    const row = el('div', 'av-step');
    const at = el('span', 'av-at', fmtTime(s.at));
    const text = el('input');
    text.value = s.text;
    text.maxLength = 240;
    text.placeholder = t('What happens in this step');
    text.setAttribute('aria-label', t('What happens in this step'));
    text.addEventListener('input', () => (s.text = text.value));
    row.append(at, text, btn(t('Remove'), 'ghost small', () => {
      steps.splice(i, 1);
      paintSteps();
    }));
    box.append(row);
  });
}
function pickRecording() {
  const id = Number($('#av-t-pick').value);
  const v = $('#av-t-preview');
  steps = [];
  trim.start = trim.end = null;
  paintSteps();
  paintTrim();
  v.hidden = !id;
  if (id) v.src = fileUrl(id);
  else v.removeAttribute('src');
}
const now = () => Math.round(($('#av-t-preview').currentTime || 0) * 10) / 10;
async function upload(blob, name, kind) {
  say(t('Saving it to the Library…'));
  const d = await api(`/av/upload?name=${encodeURIComponent(name)}&kind=${kind}`, { method: 'POST', raw: blob, type: blob.type || 'application/octet-stream' });
  await loadItems();
  paintPickers();
  say(t('Kept in the Library.'));
  return d.item;
}
async function recordScreen() {
  if (!navigator.mediaDevices?.getDisplayMedia) return say(t('This browser cannot record the screen. Upload a recording instead.'), true);
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true });
    chunks = [];
    recorder = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm' });
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = async () => {
      for (const tr of stream.getTracks()) tr.stop();
      $('#av-t-rec').hidden = false;
      $('#av-t-stop').hidden = true;
      try {
        const item = await upload(new Blob(chunks, { type: 'video/webm' }), t('Screen recording'), 'recording');
        $('#av-t-pick').value = String(item.id);
        pickRecording();
      } catch (err) {
        say(err.message, true);
      }
    };
    stream.getVideoTracks()[0]?.addEventListener('ended', () => recorder?.state === 'recording' && recorder.stop());
    recorder.start(1000);
    $('#av-t-rec').hidden = true;
    $('#av-t-stop').hidden = false;
    say(t('Recording. Press Stop and keep it when you are done.'));
  } catch {
    say(t('The recording did not start.'), true);
  }
}
async function makeTutorial() {
  const id = Number($('#av-t-pick').value);
  if (!id) return say(t('Pick a recording first.'), true);
  try {
    started(await api('/av/tutorial', { method: 'POST', body: { recordingId: id, ...(trim.start !== null ? { start: trim.start } : {}), ...(trim.end !== null ? { end: trim.end } : {}), steps: steps.filter((s) => s.text.trim()), voice: $('#av-t-voice').checked, keepSound: $('#av-t-sound').checked, export: $('#av-t-export').value, title: $('#av-t-title').value } }));
  } catch (err) {
    say(err.message, true);
  }
}

// ---------- Music -----------------------------------------------------------------------------------
async function loadTracks() {
  let d;
  try {
    d = await api('/av/music');
  } catch (err) {
    return say(err.message, true);
  }
  const gpuBox = $('#av-m-gpu');
  if (d.caps.gpu) await showGpu(gpuBox, 'music');
  else gpuBox.hidden = true;
  const eng = [];
  if (d.caps.ace) eng.push('ACE-Step');
  if (d.caps.yue) eng.push('YuE');
  $('#av-m-engines').textContent = d.caps.gpu ? '' : eng.length ? `${t('On your GPU host')}: ${eng.join(', ')}${d.caps.stems ? ` · ${t('Stems can be split')}` : ''}` : t('Neither ACE-Step nor YuE is installed on the GPU host. Add them with ComfyUI Manager.');
  const box = $('#av-m-tracks');
  box.replaceChildren(...(d.tracks.length ? d.tracks.map((tr) => trackRow(tr, Boolean(d.caps.stems))) : [el('p', 'muted small', t('No tracks yet.'))]));
}
const TRACK_KIND = { song: () => t('Song'), stem: () => t('Stem'), loop: () => t('Loop') };
function trackRow(tr, stems) {
  const row = el('div', 'av-track');
  const title = el('strong', '', tr.title);
  title.dataset.raw = '';
  row.append(title, el('span', 'muted small', ` · ${TRACK_KIND[tr.kind]?.() ?? ''} · ${tr.engine === 'ace' ? 'ACE-Step' : tr.engine === 'yue' ? 'YuE' : tr.engine}`));
  const audio = el('audio', 'av-audio');
  audio.controls = true;
  audio.preload = 'none';
  audio.src = fileUrl(tr.libraryId);
  row.append(audio);
  const rights = el('p', 'small av-rights');
  rights.append(el('strong', '', `${t('Rights note')}: `));
  const r = el('span', '', tr.rights);
  r.dataset.raw = '';
  rights.append(r);
  row.append(rights);
  const acts = el('div', 'av-row');
  if (tr.kind === 'song') {
    if (stems) acts.append(btn(t('Split into stems'), 'ghost small', async () => {
      try {
        started(await api(`/av/music/${tr.id}/stems`, { method: 'POST', body: {} }), $('#av-m-gpu'), 'music');
      } catch (err) {
        say(err.message, true);
      }
    }));
    const bpm = el('input', 'av-num');
    bpm.type = 'number';
    bpm.min = '40';
    bpm.max = '240';
    bpm.value = '120';
    bpm.setAttribute('aria-label', t('Tempo (BPM)'));
    const bars = el('select');
    bars.setAttribute('aria-label', t('Bars'));
    for (const n of [1, 2, 4, 8, 16]) bars.append(new Option(n === 1 ? t('1 bar') : t('{n} bars', { n }), String(n)));
    bars.value = '4';
    acts.append(bpm, bars, btn(t('Cut a loop'), 'ghost small', async () => {
      try {
        started(await api(`/av/music/${tr.id}/loop`, { method: 'POST', body: { bpm: Number(bpm.value), bars: Number(bars.value) } }));
      } catch (err) {
        say(err.message, true);
      }
    }));
  }
  row.append(acts);
  return row;
}
async function makeSong() {
  const mood = $('#av-m-mood').value.trim();
  const lyrics = $('#av-m-lyrics').value.trim();
  if (!mood && !lyrics) return say(t('Say the mood or style, or give the lyrics.'), true);
  try {
    started(await api('/av/music/song', { method: 'POST', body: { mood, lyrics, seconds: Number($('#av-m-seconds').value), engine: $('#av-m-engine').value || undefined, title: $('#av-m-title').value } }), $('#av-m-gpu'), 'music');
  } catch (err) {
    say(err.message, true);
  }
}

// ---------- Voice -----------------------------------------------------------------------------------
let voiceState = null;
async function loadVoice() {
  try {
    voiceState = await api('/av/voice');
  } catch (err) {
    return say(err.message, true);
  }
  const d = voiceState;
  if (d.caps.gpu) await showGpu($('#av-v-gpu'), 'voice');
  else $('#av-v-gpu').hidden = true;
  const her = d.samples.find((s) => s.slot === 'her');
  const me = d.samples.find((s) => s.slot === 'owner');
  $('#av-v-her').textContent = her ? t('Her voice sample is made. Dubs and lines in other languages use it.') : t('No voice sample yet. Make one so she sounds like herself in every language.');
  $('#av-v-her-go').textContent = her ? t('Make it again') : t('Make her voice sample');
  $('#av-v-owner').textContent = me ? t('Your voice is kept, with your consent from {when}.', { when: new Date(me.consentAt).toLocaleString() }) : t('No recording of your voice is kept.');
  $('#av-v-forget').hidden = !me;
  $('#av-v-passage').textContent = t('Hello, this is my own voice. I read this short passage so my voice sounds the same in every video, every language and every call. The quick brown fox jumps over the lazy dog, and the morning light comes through the window.');
  $('#av-v-note')?.remove();
  if (!d.caps.gpu && d.caps.note) $('#av-v-her').after(Object.assign(el('p', 'muted small', t('No voice-cloning node is installed on the GPU host. Add one (for example F5-TTS, IndexTTS or Chatterbox) with ComfyUI Manager.')), { id: 'av-v-note' }));
}
async function saveOwnerVoice(blob) {
  if (!$('#av-v-consent').checked) return say(t('Tick the line that says it is your own voice first.'), true);
  try {
    await api(`/av/voice/owner?consent=1`, { method: 'POST', raw: blob, type: blob.type || 'application/octet-stream' });
    say(t('Your voice is kept. You can delete it at any time.'));
    void loadVoice();
  } catch (err) {
    say(err.message, true);
  }
}
async function recordVoice() {
  if (!$('#av-v-consent').checked) return say(t('Tick the line that says it is your own voice first.'), true);
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    chunks = [];
    recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = () => {
      for (const tr of stream.getTracks()) tr.stop();
      $('#av-v-rec').hidden = false;
      $('#av-v-rec-stop').hidden = true;
      void saveOwnerVoice(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
    };
    recorder.start(500);
    $('#av-v-rec').hidden = true;
    $('#av-v-rec-stop').hidden = false;
    say(t('Recording. Read the passage, then press Stop and keep it.'));
  } catch {
    say(t('The microphone did not start.'), true);
  }
}
async function voiceCall(path, body, gpuKind) {
  try {
    started(await api(path, { method: 'POST', body }), $('#av-v-gpu'), gpuKind);
  } catch (err) {
    say(err.message, true);
  }
}

// ---------- Two voices ------------------------------------------------------------------------------
let docs = [];
async function paintDocs() {
  const box = $('#av-p-docs');
  const src = $('#av-p-source').value;
  box.hidden = src !== 'docs';
  $('#av-p-text-row').hidden = src !== 'text';
  if (src !== 'docs') return;
  try {
    docs = (await api('/av/items?docs=1')).docs ?? [];
  } catch {
    docs = [];
  }
  box.replaceChildren(...(docs.length ? docs.slice(0, 60).map((x) => {
    const lab = el('label', 'row');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.value = String(x.id);
    const name = el('span', '', `#${x.id} ${x.name}`);
    name.dataset.raw = '';
    lab.append(cb, ' ', name);
    return lab;
  }) : [el('p', 'muted small', t('No documents in the Library yet.'))]));
}
async function makeTalk() {
  const source = $('#av-p-source').value;
  const ids = [...document.querySelectorAll('#av-p-docs input:checked')].map((c) => Number(c.value));
  if (source === 'docs' && !ids.length) return say(t('Pick at least one document.'), true);
  try {
    started(await api('/av/podcast', { method: 'POST', body: { source, libraryIds: ids, text: $('#av-p-text').value, minutes: Number($('#av-p-minutes').value), title: $('#av-p-title').value } }));
  } catch (err) {
    say(err.message, true);
  }
}

// ---------- the place -------------------------------------------------------------------------------
async function showTab(which) {
  tab = TABS.includes(which) ? which : 'video';
  for (const b of document.querySelectorAll('[data-av-tab]')) {
    const on = b.dataset.avTab === tab;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  }
  for (const id of TABS) $(`#av-${id}`).hidden = id !== tab;
  say('');
  if (tab === 'video') {
    const r = await renderGpuConnect($('#av-clip-gpu'), 'video', { onReady: () => void showTab('video') });
    $('#av-clip-gpu').hidden = r.ok;
  }
  if (tab === 'music') await loadTracks();
  if (tab === 'voice') await loadVoice();
  if (tab === 'talk') await paintDocs();
}

/** Opens the place (`av:music` and the like from a link). */
export async function openAv(which) {
  const dlg = $('#av');
  if (!dlg.open) dlg.showModal();
  let d = null;
  try {
    d = await api('/av');
  } catch (err) {
    say(err.message, true);
  }
  if (d) {
    langs = d.langs;
    $('#av-noffmpeg').hidden = d.ffmpeg;
    const pick = $('#av-v-lang');
    if (!pick.options.length) for (const l of langs) pick.append(Object.assign(new Option(l.name, l.code), { lang: l.code }));
    const box = $('#av-d-langs');
    if (!box.children.length) {
      for (const l of langs) {
        const lab = el('label', 'row');
        const cb = el('input');
        cb.type = 'checkbox';
        cb.value = l.code;
        lab.append(cb, ' ', Object.assign(el('span', '', l.name), { lang: l.code }));
        box.append(lab);
      }
    }
  }
  await loadItems();
  paintPickers();
  await showTab(which ?? tab);
  void loadJobs();
}

export function initAvStudio(c = {}) {
  ctx = { ...ctx, ...c };
  // The engines are product names, the same in every language.
  const engine = $('#av-m-engine');
  if (engine && engine.options.length < 2) engine.append(new Option('ACE-Step', 'ace'), new Option('YuE', 'yue'));
  for (const b of document.querySelectorAll('[data-av-tab]')) b.addEventListener('click', () => void showTab(b.dataset.avTab));
  $('#av-tabs')?.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = TABS.indexOf(tab);
    const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
    e.preventDefault();
    void showTab(next).then(() => document.querySelector(`[data-av-tab="${next}"]`)?.focus());
  });
  $('#av-clip-go')?.addEventListener('click', () => void makeClip());
  $('#av-e-go')?.addEventListener('click', () => void makeVideo());
  $('#av-e-captions')?.addEventListener('change', () => ($('#av-e-captext-row').hidden = $('#av-e-captions').value !== 'text'));
  $('#av-t-pick')?.addEventListener('change', pickRecording);
  $('#av-t-rec')?.addEventListener('click', () => void recordScreen());
  $('#av-t-stop')?.addEventListener('click', () => recorder?.state === 'recording' && recorder.stop());
  $('#av-t-file')?.addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const item = await upload(f, f.name, 'recording');
      $('#av-t-pick').value = String(item.id);
      pickRecording();
    } catch (err) {
      say(err.message, true);
    }
    e.target.value = '';
  });
  $('#av-t-add')?.addEventListener('click', () => {
    steps.push({ at: now(), text: '' });
    paintSteps();
    document.querySelector('#av-t-steps .av-step:last-child input')?.focus();
  });
  $('#av-t-start')?.addEventListener('click', () => {
    trim.start = now();
    paintTrim();
  });
  $('#av-t-end')?.addEventListener('click', () => {
    trim.end = now();
    paintTrim();
  });
  $('#av-t-go')?.addEventListener('click', () => void makeTutorial());
  $('#av-m-go')?.addEventListener('click', () => void makeSong());
  $('#av-v-her-go')?.addEventListener('click', async () => {
    say(t('Making her voice sample…'));
    try {
      await api('/av/voice/her', { method: 'POST', body: {} });
      say(t('Her voice sample is made.'));
      void loadVoice();
    } catch (err) {
      say(err.message, true);
    }
  });
  $('#av-v-rec')?.addEventListener('click', () => void recordVoice());
  $('#av-v-rec-stop')?.addEventListener('click', () => recorder?.state === 'recording' && recorder.stop());
  $('#av-v-file')?.addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (f) void saveOwnerVoice(f);
    e.target.value = '';
  });
  $('#av-v-forget')?.addEventListener('click', async () => {
    try {
      await api('/av/voice/owner', { method: 'DELETE' });
      say(t('Your voice recording is deleted.'));
      void loadVoice();
    } catch (err) {
      say(err.message, true);
    }
  });
  $('#av-v-say')?.addEventListener('click', () => {
    const text = $('#av-v-text').value.trim();
    if (!text) return say(t('Write what the voice should say.'), true);
    void voiceCall('/av/voice/line', { slot: $('#av-v-slot').value, text, lang: $('#av-v-lang').value }, 'voice');
  });
  $('#av-d-go')?.addEventListener('click', () => {
    const videoId = Number($('#av-d-video').value);
    const chosen = [...document.querySelectorAll('#av-d-langs input:checked')].map((c) => c.value);
    if (!videoId) return say(t('Pick a video first.'), true);
    if (!chosen.length) return say(t('Pick at least one language.'), true);
    void voiceCall('/av/dub', { videoId, langs: chosen, slot: $('#av-d-slot').value }, 'voice');
  });
  $('#av-p-source')?.addEventListener('change', () => void paintDocs());
  $('#av-p-go')?.addEventListener('click', () => void makeTalk());
  $('#av')?.addEventListener('close', () => {
    clearTimeout(jobTimer);
    if (recorder?.state === 'recording') recorder.stop();
  });
  for (const id of ['#av-s-minutes', '#av-s-cores', '#av-s-voice', '#av-s-burn']) $(id)?.addEventListener('change', () => void saveSettings());
}

// ---------- Settings → Pictures from her → Audio and video --------------------------------------------
export async function loadAvSettings() {
  let d;
  try {
    d = await api('/av');
  } catch {
    return;
  }
  $('#av-s-minutes').value = String(d.prefs.minutes);
  $('#av-s-cores').value = String(d.prefs.cores);
  $('#av-s-burn').checked = d.prefs.burnCaptions !== false;
  const v = $('#av-s-voice');
  v.replaceChildren(new Option(t('Automatic'), ''));
  for (const x of d.secondVoices ?? []) {
    const o = new Option(x.label, x.id);
    o.dataset.raw = '';
    v.append(o);
  }
  if (d.prefs.secondVoice && ![...v.options].some((o) => o.value === d.prefs.secondVoice)) v.append(new Option(d.prefs.secondVoice, d.prefs.secondVoice));
  v.value = d.prefs.secondVoice ?? '';
  $('#av-s-status').textContent = d.ffmpeg ? '' : t('FFmpeg is not installed on this server, so cutting, captions and mixing are off. Install it in Settings → Programs.');
}
async function saveSettings() {
  const st = $('#av-s-status');
  try {
    await api('/av/prefs', { method: 'PUT', body: { minutes: Number($('#av-s-minutes').value), cores: Number($('#av-s-cores').value), secondVoice: $('#av-s-voice').value, burnCaptions: $('#av-s-burn').checked } });
    st.textContent = t('Saved.');
  } catch (err) {
    st.textContent = err.message;
  }
}
