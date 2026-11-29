// F5 Easy start (src/easy-start.ts, /api/easy-start): "Set it up for me" in the first-run guide's
// On this computer panel. Shows what this computer is and what would be downloaded with sizes; only
// the button starts anything. Then progress per step, Cancel, Continue after a stop (or after the app
// closed), and plain words with a cloud way out when something fails. Words: web/easy-start-words.js.
import { t } from './naming.js';
import { easyWords, failWords, graphicsWords, itemWords, machineWords, stepNow } from './easy-start-words.js';

let timer = 0;

/** Stops the progress poll (the guide closed or moved on). */
export function stopEasyStart() {
  clearTimeout(timer);
  timer = 0;
}

/**
 * Draws Easy start into `box`. h: { api, el, onReady(model), onCloud(), path?, machine? }. Returns false when there is
 * nothing to offer here (the server can't answer), so the guide keeps its old words. T79: `path: 'cpu'`
 * (Getting started's "On the processor") sizes the model for the processor; the first-run guide and
 * Getting started's model step share this one flow.
 */
export async function paintEasyStart(box, h) {
  const w = easyWords(t);
  const cpu = h.path === 'cpu';
  const look = (chat) => `/easy-start${chat || cpu ? '?' : ''}${chat ? `chat=${encodeURIComponent(chat)}` : ''}${chat && cpu ? '&' : ''}${cpu ? 'path=cpu' : ''}`;
  stopEasyStart();
  box.replaceChildren(h.el('p', 'muted small', w.looking));
  let data = await h.api(look('')).catch(() => null);
  if (!data?.plan) {
    box.replaceChildren();
    return false;
  }
  let chosen = data.plan.chat.model;
  let anyway = false;
  /** A job ran while this was open: when it is done, the guide connects its model. */
  let ran = data.job.state === 'running';
  const btn = (label, cls, fn) => {
    const b = h.el('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  };

  function paint() {
    const { machine, plan, job } = data;
    box.replaceChildren();
    box.append(h.el('strong', 'es-title', w.title));
    // Getting started's model step shows the computer itself (h.machine === false).
    if (h.machine !== false) {
      const hw = h.el('p', 'muted small es-machine');
      hw.textContent = `${w.machine}: ${machineWords(machine, t).join(' · ')}`;
      box.append(hw);
      // T79: how Ollama uses these graphics (ROCm, Vulkan), or why the model is sized for the processor.
      const gnote = graphicsWords(machine, t).note;
      if (gnote && job.state !== 'running') box.append(h.el('p', 'muted small es-gpu-note', gnote));
    }
    const status = h.el('p', 'small es-status');
    status.setAttribute('role', 'status');
    const actions = h.el('div', 'es-actions');

    if (job.state === 'running') {
      status.textContent = stepNow(job.step, job.percent, t);
      const bar = h.el('div', 'gs-bar es-bar');
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', '100');
      bar.setAttribute('aria-valuenow', String(job.overall ?? 0));
      const fill = h.el('span', 'gs-bar-fill');
      fill.dataset.n = String(Math.min(4, Math.floor((job.overall ?? 0) / 25)));
      bar.append(fill);
      actions.append(btn(w.cancel, 'ghost small', async () => {
        data.job = (await h.api('/easy-start/cancel', { method: 'POST', body: {} }).catch(() => data)).job ?? data.job;
        paint();
      }));
      box.append(status, bar, actions);
      timer = setTimeout(poll, 1500);
      return;
    }
    if (job.state === 'done' && ran) {
      status.textContent = w.ready(job.chat);
      box.append(status);
      ran = false;
      void h.onReady(job.chat);
      return;
    }

    // Not possible here, or the cloud is better: say why and offer the cloud first.
    if (!plan.localOk || (plan.way === 'cloud' && !anyway)) {
      const why = plan.why === 'disk' ? w.noDisk : plan.why === 'platform' ? w.noPlatform : plan.why === 'private' ? w.noPrivate : w.weak;
      box.append(h.el('p', 'small', why));
      actions.append(btn(w.cloud, '', () => h.onCloud()));
      if (plan.localOk) actions.append(btn(w.anyway, 'ghost small', () => ((anyway = true), paint())));
      if (plan.why === 'platform') {
        const a = h.el('a', 'small', w.manual);
        a.href = data.download;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        actions.append(a, btn(w.check, 'ghost small', () => refresh()));
      }
      box.append(actions);
      return;
    }

    box.append(h.el('p', 'muted small', w.intro));
    // What it stopped on, in plain words.
    const stoppedJob = (job.state === 'paused' || job.state === 'failed') && job.chat === chosen;
    if (stoppedJob) {
      const f = job.failure ? failWords(job.failure.code, t) : { text: w.stopped, retry: true };
      const p = h.el('p', 'small es-fail', f.text);
      p.setAttribute('role', 'alert');
      box.append(p);
      if (f.link) {
        const a = h.el('a', 'small', w.manual);
        a.href = data.download;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        actions.append(a);
      }
    }
    const list = h.el('ul', 'small es-list');
    for (const s of plan.steps) list.append(h.el('li', '', itemWords(s, plan, t)));
    if (plan.steps.length) box.append(h.el('strong', 'small', w.willGet), list, h.el('p', 'muted small', w.total(plan.totalGb, plan.diskFreeGb)));
    // Another size (smaller for a slow disk or a busy computer).
    if (plan.smaller.length && !stoppedJob) {
      const sel = h.el('select', 'es-size');
      sel.setAttribute('aria-label', w.other);
      for (const m of [plan.chat, ...plan.smaller]) sel.append(new Option(`${m.model} · ${m.sizeGb} GB`, m.model));
      sel.value = chosen;
      sel.addEventListener('change', () => {
        chosen = sel.value;
        void refresh();
      });
      const lab = h.el('label', 'small es-other', `${w.other} `);
      lab.append(sel);
      box.append(lab);
    }
    const go = btn(stoppedJob ? w.cont : plan.totalGb > 0 ? w.go(plan.totalGb) : w.goNothing, 'es-go', async () => {
      go.disabled = true;
      try {
        const r = await h.api('/easy-start/start', { method: 'POST', body: { confirm: true, chat: chosen, ...(cpu ? { path: 'cpu' } : {}) } });
        data.job = r.job;
        if (r.plan) data.plan = r.plan;
        ran = true;
      } catch (err) {
        status.textContent = err.message;
        go.disabled = false;
        return;
      }
      paint();
    });
    actions.prepend(go);
    actions.append(btn(w.cloud, 'ghost small', () => h.onCloud()));
    box.append(actions, h.el('p', 'muted small', `${w.note} ${w.official}`), status);
  }

  async function refresh() {
    // The size picked here: the server works out its plan (what is downloaded, does it fit).
    const r = await h.api(look(chosen)).catch(() => null);
    if (r?.plan) {
      data = r;
      chosen = r.plan.chat.model;
    }
    paint();
  }

  async function poll() {
    if (!box.isConnected) return stopEasyStart();
    const r = await h.api(look('')).catch(() => null);
    if (r?.job) data = r;
    paint();
  }

  if (data.job.chat && data.job.state !== 'idle' && data.job.state !== 'done') chosen = data.job.chat;
  paint();
  return true;
}
