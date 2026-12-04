// 3.52 "Alive look" P5 (the Alive look design §4): the Look page's card
// "Her moving pictures", under "Her look now". Everything it says comes from the server
// (GET /api/look/alive, src/alive.ts view(); ?engines=1 adds which engines can make her videos now):
//  - the status line: pictures n/7 · moving frames n/30 · video loops n/4 (· mood videos n/5);
//  - the engine choice: My PC (shown only when ComfyUI answers and its pre-flight passes), Grok Imagine
//    video (lite, 720p), Skip videos; the estimate is the server's (estimateAlive), never worked out here;
//  - "Bring her to life", one progress line per item (live from SSE look-progress), Pause / Resume / Cancel,
//    the plain reasons (spend limit, waiting for your PC), the uploaded-photo confirmation;
//  - "After a new look, bring her to life automatically" (this companion's; never paid on its own);
//  - Moving video on this device (Appearance) only as a link.
// The page never waits on it: every call is in the background; leaving and coming back loads the real state.
import { serverText, t } from './naming.js';

/** The exact wording the owner chose for looks made from an uploaded photo (once, before the first animation). */
export const CONFIRM_TEXT = 'This is a picture of an adult who agreed to be animated, or an original character';

export const BASE_IDS = ['idle', 'listen', 'greet', 'laugh'];
export const MOOD_IDS = ['idle-happy', 'idle-caring', 'idle-sleepy', 'idle-hurt', 'idle-playful'];
export const ACTIVE = ['running', 'paused', 'waiting-pc'];

/** The name of one line of the progress list. */
export function itemName(id) {
  const names = {
    frames: t('Pictures and moving frames'),
    idle: t('Resting video'),
    listen: t('Listening video'),
    greet: t('Hello video'),
    laugh: t('Laugh video'),
    'idle-happy': t('Happy mood video'),
    'idle-caring': t('Caring mood video'),
    'idle-sleepy': t('Sleepy mood video'),
    'idle-hurt': t('Hurt mood video'),
    'idle-playful': t('Playful mood video'),
  };
  return names[id] ?? String(id);
}

/** pictures n/7 · moving frames n/30 · video loops n/4 (+ mood videos n/5 when she has one or the job makes them). */
export function statusText(v) {
  if (!v) return '';
  const loops = new Set(v.loops ?? []);
  const base = BASE_IDS.filter((id) => loops.has(id)).length;
  const moods = MOOD_IDS.filter((id) => loops.has(id)).length;
  const parts = [
    t('pictures {n}/{of}', { n: v.stills?.count ?? 0, of: v.stills?.of ?? 7 }),
    t('moving frames {n}/{of}', { n: v.frames?.have ?? 0, of: v.frames?.of ?? 30 }),
    t('video loops {n}/{of}', { n: base, of: BASE_IDS.length }),
  ];
  if (moods || v.job?.moods) parts.push(t('mood videos {n}/{of}', { n: moods, of: MOOD_IDS.length }));
  return parts.join(' · ');
}

const usd = (n) => `$${(Math.round((Number(n) || 0) * 100) / 100).toFixed(2)}`;
const minutes = (m) => (Array.isArray(m) && m[0] !== m[1] ? `${m[0]}–${m[1]}` : String(Array.isArray(m) ? m[0] : m ?? 0));

/** The server's estimate for an engine (base set, or with the mood videos). */
export const estimateOf = (v, engine, moods) => v?.estimate?.[moods ? 'withMoods' : 'base']?.[engine];

/**
 * What the engine choice shows: My PC only when the server says ComfyUI answers and its pre-flight passes;
 * Grok Imagine video only with a key (and never for adults-only looks); Skip videos always. `why` holds
 * the server's plain reasons for what is missing. Before the server said anything about the engines,
 * neither paid nor PC options show.
 */
export function engineChoices(v, moods) {
  const e = v?.engines;
  const comfy = estimateOf(v, 'comfyui', moods);
  const lite = estimateOf(v, 'xai-lite', moods);
  const why = [];
  if (e?.comfyui && !e.comfyui.ok && e.comfyui.message) why.push(serverText({ error: e.comfyui.message, params: e.comfyui.params }));
  if (e?.xai && !e.xai.ok && e.xai.message) why.push(serverText({ error: e.xai.message }));
  // The PC is set up but missing nodes or models: say so, and offer Grok when it can.
  if (e?.comfyui?.reachable && !e.comfyui.ok && e.xai?.ok) why.push(t('Until then, Grok Imagine video can make them.'));
  const comfyMin = minutes(comfy?.minutes);
  return {
    comfyui: { show: Boolean(e?.comfyui?.ok), text: comfyMin === '1' ? t('My PC (ComfyUI) — free, about 1 minute') : t('My PC (ComfyUI) — free, about {min} minutes', { min: comfyMin }) },
    xai: { show: Boolean(e?.xai?.ok), text: t('Grok Imagine video — about {usd} ({res})', { usd: usd(lite?.usd), res: lite?.resolution ?? '720p' }) },
    none: { show: true, text: t('Skip videos (moving frames only)') },
    why,
  };
}

/** The engine picked by default: his PC first, else Grok Imagine video, else no videos. */
export function defaultEngine(c) {
  return c.comfyui.show ? 'comfyui' : c.xai.show ? 'xai' : 'none';
}

const STATE_WORD = { todo: 'waiting', running: 'making', done: 'done', failed: 'failed', skipped: 'skipped' };

/** One line per item of the job: waiting / making / done / failed (with the server's plain reason) / skipped. */
export function itemLines(job) {
  if (!job?.items) return [];
  return job.items.map((it) => {
    // A paused or waiting job is making nothing right now.
    const s = it.state === 'running' && job.state !== 'running' ? 'todo' : it.state;
    const state = STATE_WORD[s] ?? 'waiting';
    const word = { waiting: t('waiting'), making: t('making…'), done: t('done'), failed: t('failed'), skipped: t('skipped') }[state];
    const reason = it.error ? serverText({ error: it.error }) : '';
    return { id: it.id, state, text: `${itemName(it.id)}: ${word}${reason ? ` — ${reason}` : ''}` };
  });
}

/**
 * The plain sentence under the buttons for the job's state, with what to do. `page` names a Settings page
 * to offer (the spend limits), when one helps.
 */
export function jobNote(job) {
  if (!job) return { text: '', kind: '' };
  const reason = job.reason || job.reasonKey ? serverText({ error: job.reasonKey ?? job.reason, params: job.params }) : '';
  const failed = (job.items ?? []).filter((x) => x.state === 'failed').length;
  switch (job.state) {
    case 'running':
      return { text: t('Making her videos in the background. You can leave this page; it carries on.'), kind: 'busy' };
    case 'paused':
      // A spend limit carries the dollars in its params (src/spend.ts).
      if (job.params?.usd) return { text: `${reason} ${t('Raise the limit for her videos in Usage and costs, or wait until it resets, then press Resume.')}`, kind: 'warn', page: 'dh-usage' };
      return { text: reason ? `${reason} ${t('Press Resume when you are ready.')}` : t('Paused. Press Resume to carry on.'), kind: 'warn' };
    case 'waiting-pc':
      return { text: `${reason || t('Waiting for your PC.')} ${t('Turn your PC on with ComfyUI running, then press Resume. Or cancel and pick Grok Imagine video.')}`, kind: 'warn' };
    case 'failed':
      return { text: reason || t('Her videos could not be made.'), kind: 'error' };
    case 'stopped':
      return { text: reason || t('Stopped.'), kind: 'warn' };
    case 'cancelled':
      return { text: t('Cancelled. What was finished is kept.'), kind: '' };
    case 'done':
      return failed ? { text: t('Done, but {n} could not be made (see the list).', { n: failed }), kind: 'warn' } : { text: t('Done: she moves on her own now.'), kind: 'ok' };
    default:
      return { text: '', kind: '' };
  }
}

/** Nothing left to make for this choice (every loop there, or Skip videos, and the frames too). */
export function nothingToMake(v, moods, engine) {
  if (!v) return true;
  const clips = engine === 'none' ? 0 : (v.missing?.base?.length ?? 0) + (moods ? v.missing?.moods?.length ?? 0 : 0);
  const frames = (v.frames?.have ?? 0) < (v.frames?.of ?? 0) || (v.stills?.count ?? 0) < (v.stills?.of ?? 0);
  return !clips && !frames;
}

/**
 * The card. `$` finds an element by selector (the page's own, or a test's), `api` is web/app.js api()
 * (errors carry .data from the server). Returns load() (on page open), onProgress(ev) (SSE look-progress)
 * and the button actions (also used by the tests).
 */
export function aliveCard({ $, api, doc = globalThis.document, visible = () => true, deviceSetting = () => 'on', later = (fn, ms) => setTimeout(fn, ms) }) {
  const el = (id) => $(`#${id}`);
  const st = { view: null, engines: null, enginesAt: 0, auto: null, pending: null, timer: null, picked: null, busy: false, said: null };

  const pickedEngine = () => {
    for (const k of ['comfyui', 'xai', 'none']) if (el(`alive-eng-${k}-input`)?.checked) return k;
    return 'none';
  };
  const moods = () => Boolean(el('alive-moods')?.checked);

  function say(text, kind = '') {
    const m = el('alive-msg');
    if (!m) return;
    m.textContent = text;
    m.dataset.kind = kind;
  }
  /** The answer to a press, kept until the next press or page open. */
  const answer = (text, kind = '') => (st.said = text ? { text, kind } : null);

  function render() {
    const v = st.view;
    const card = el('alive-card');
    if (!card) return;
    card.hidden = !v || !v.custom;
    if (card.hidden) return;
    el('alive-status').textContent = statusText(v);
    const job = v.job;
    const active = Boolean(job && ACTIVE.includes(job.state));
    // The engine choice, from the server's engines and estimate.
    const c = engineChoices({ ...v, engines: st.engines }, moods());
    for (const k of ['comfyui', 'xai', 'none']) {
      el(`alive-eng-${k}-row`).hidden = !c[k].show;
      el(`alive-eng-${k}`).textContent = c[k].text;
      el(`alive-eng-${k}-input`).disabled = active;
    }
    // His own pick stays while it is offered; otherwise his PC first, then Grok, then no videos.
    if (!st.ownPick || !c[st.picked]?.show) st.picked = defaultEngine(c);
    for (const k of ['comfyui', 'xai', 'none']) el(`alive-eng-${k}-input`).checked = k === st.picked;
    el('alive-engine-why').textContent = c.why.join(' ');
    el('alive-engine-why').hidden = !c.why.length;
    el('alive-moods').disabled = active;
    const none = nothingToMake(v, moods(), st.picked);
    el('alive-go').disabled = active || st.busy || none;
    el('alive-go').hidden = active;
    el('alive-pause').hidden = !job || !['running', 'waiting-pc'].includes(job.state);
    el('alive-resume').hidden = !job || !['paused', 'waiting-pc'].includes(job.state);
    el('alive-cancel').hidden = !active;
    // The progress list, one line per item.
    const list = el('alive-items');
    const lines = itemLines(job);
    list.replaceChildren(
      ...lines.map((l) => {
        const li = doc.createElement('li');
        li.textContent = l.text;
        li.dataset.state = l.state;
        li.dataset.id = l.id;
        return li;
      }),
    );
    list.hidden = !lines.length;
    const note = jobNote(job);
    // An answer to the last press (an error, "nothing was made") wins over the job's own sentence.
    if (st.said) say(st.said.text, st.said.kind);
    else if (st.pending) say('', '');
    else if (note.text) say(note.text, note.kind);
    else if (none && st.picked === 'none' && !nothingToMake(v, moods(), 'comfyui')) say(t('Her pictures and moving frames are all there: her videos need My PC or Grok Imagine video.'), '');
    else say(none ? t('Her look has every picture and video.') : '', '');
    const open = el('alive-open-usage');
    if (open) open.hidden = note.page !== 'dh-usage';
    if (st.auto && el('alive-auto')) el('alive-auto').value = st.auto;
    const dev = el('alive-device');
    if (dev) dev.textContent = t('Moving video on this device: {value}. Change it in Appearance.', { value: { on: t('On'), wifi: t('Wi-Fi only'), off: t('Off') }[deviceSetting()] ?? t('On') });
  }

  /**
   * The job's real state (on page open, after a look change, after progress). `open`: the page was just
   * opened, so the last answer is forgotten and the engines and the automatic setting are asked again.
   */
  async function load({ open = false } = {}) {
    if (open) answer('');
    const ask = open || !st.engines || Date.now() - st.enginesAt > 60_000;
    try {
      const v = await api(`/look/alive${ask ? '?engines=1' : ''}`);
      st.view = v;
      if (v.engines) {
        st.engines = v.engines;
        st.enginesAt = Date.now();
      }
    } catch {
      // The demo, a household member, no custom looks: no card.
      st.view = null;
    }
    if (st.view && (open || !st.auto)) {
      try {
        st.auto = (await api('/look/alive/settings')).auto;
      } catch {
        /* the card still works */
      }
    }
    render();
    return st.view;
  }

  /** SSE look-progress {done,total,item,state}: the list follows (one fresh read for a burst of steps). */
  function onProgress(ev) {
    if (!st.view || !visible()) return;
    if (st.view.job && ev?.state) st.view.job.state = ev.state;
    clearTimeout(st.timer);
    st.timer = later(() => void load(), 250);
  }

  /** "Bring her to life" (and the retry after the uploaded-photo confirmation). */
  async function start(confirm = false) {
    const body = { engine: pickedEngine(), moods: moods(), ...(confirm ? { confirm: true } : {}) };
    answer('');
    st.busy = true;
    render();
    let ok = false;
    try {
      st.view = await api('/look/alive', { method: 'POST', body });
      st.pending = null;
      el('alive-confirm').hidden = true;
      ok = true;
    } catch (err) {
      if (err?.data?.needsConfirm && !confirm) {
        // A look made from an uploaded photo: ask once, then send it again with confirm:true.
        st.pending = body;
        el('alive-confirm').hidden = false;
      } else {
        st.pending = null;
        answer(err?.message || t('Something went wrong.'), 'error');
        // The PC may have gone away (or come back) since the page asked.
        st.enginesAt = 0;
      }
    } finally {
      st.busy = false;
    }
    render();
    return ok;
  }

  async function confirmYes() {
    el('alive-confirm').hidden = true;
    st.pending = null;
    return start(true);
  }
  function confirmNo() {
    el('alive-confirm').hidden = true;
    st.pending = null;
    answer(t('Nothing was made.'));
    render();
  }

  async function act(kind) {
    answer('');
    try {
      st.view = await api(`/look/alive/${kind}`, { method: 'POST', body: {} });
    } catch (err) {
      answer(err?.message || t('Something went wrong.'), 'error');
    }
    if (kind === 'resume') st.enginesAt = 0;
    render();
  }

  async function setAuto(value) {
    answer('');
    try {
      st.auto = (await api('/look/alive/settings', { method: 'PUT', body: { auto: value } })).auto;
    } catch (err) {
      answer(err?.message || t('Something went wrong.'), 'error');
    }
    render();
  }

  function wire() {
    el('alive-go')?.addEventListener('click', () => void start());
    el('alive-pause')?.addEventListener('click', () => void act('pause'));
    el('alive-resume')?.addEventListener('click', () => void act('resume'));
    el('alive-cancel')?.addEventListener('click', () => void act('cancel'));
    el('alive-confirm-yes')?.addEventListener('click', () => void confirmYes());
    el('alive-confirm-no')?.addEventListener('click', confirmNo);
    el('alive-moods')?.addEventListener('change', render);
    for (const k of ['comfyui', 'xai', 'none'])
      el(`alive-eng-${k}-input`)?.addEventListener('change', () => {
        st.picked = pickedEngine();
        st.ownPick = true;
        render();
      });
    el('alive-auto')?.addEventListener('change', () => void setAuto(el('alive-auto').value));
  }

  return { load, onProgress, start, confirmYes, confirmNo, act, setAuto, wire, render, state: st };
}
