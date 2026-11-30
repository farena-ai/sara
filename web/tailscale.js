// T89: Settings → Connections → Apps and services → Tailscale (src/routes/tailscale.ts).
//   1. Tailscale on this computer: installed or not (Install Tailscale, from Tailscale's own
//      website, with its size), its version, a newer one (Update Tailscale), "update by itself".
//   2. The open companion's own Tailscale device (her own name, sign-in and address), or, for the
//      main companion, the computer's own Tailscale (then "Use Sara away from home" below does the rest).
//   3. A checklist that checks itself: this computer on your tailnet, your phone on your tailnet,
//      her address opens. Every problem in plain words, with Fix it where Sara can fix it.
// Old links to "Use Sara away from home" (Devices and sign-in) land here (tsPageFor).
import { serverText, t } from './naming.js';
import { renderAway } from './reach.js';
import { installWords as installW, problemWords as problemW } from './tailscale-words.js';

export { tailscaleFact, tsPageFor } from './tailscale-words.js';
const problemWords = (p, o = {}) => problemW(p, { ...o, t });
const installWords = (code) => installW(code, t);
const INSTALL_CODES = new Set(['offline', 'source', 'signature', 'install', 'root', 'private', 'admin', 'unsupported', 'busy', 'current']);

async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? 'GET',
    headers: opts.body !== undefined ? { 'content-type': 'application/json' } : {},
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(serverText(data, `HTTP ${res.status}`)), { status: res.status, data });
  return data;
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function link(href, text) {
  const a = el('a', '', text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
}
function button(text, cls, onClick) {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', () => void onClick(b));
  return b;
}
function qr(src, alt) {
  const i = el('img', 'pair-qr rch-qr');
  i.src = src;
  i.alt = alt;
  return i;
}
function step(n, title, done, line) {
  const s = el('li', `rch-step${done ? ' done' : ''}`);
  const h = el('p', 'rch-step-h');
  h.append(el('span', 'rch-mark', done ? '✓' : String(n)), el('strong', '', title));
  s.append(h);
  if (line) s.append(el('p', 'small muted', line));
  return s;
}

let timer = 0;
/** Draws the page into `host`; `away` is the "Use Sara away from home" box (the computer's Tailscale). */
export async function renderTailscale(host, opts = {}) {
  if (!host) return;
  clearTimeout(timer);
  timer = 0;
  let v;
  try {
    v = opts.view ?? (opts.check ? await api('/tailscale/check', { method: 'POST', body: {} }) : await api('/tailscale'));
  } catch (err) {
    host.replaceChildren(el('p', 'small warn', err.message));
    return;
  }
  const again = (o = {}) => renderTailscale(host, { ...opts, view: undefined, check: false, ...o });
  const say = el('p', 'small rch-say');
  say.setAttribute('role', 'status');
  const out = el('pre', 'rch-out');
  out.hidden = true;
  const fail = (res) => {
    say.textContent = res?.code ? (INSTALL_CODES.has(res.code) ? installWords(res.code) : problemWords(res, { name: v.companion.name, system: v.installed.system, commands: v.commands })) : t("Tailscale didn't do it. Its own words are below.");
    if (res?.link) say.append(' ', link(res.link, t("Open Tailscale's page")));
    if (res?.output) {
      out.textContent = res.output;
      out.hidden = false;
    }
  };
  const act = (path, body, ask) => async (b) => {
    if (ask && !confirm(ask)) return;
    b.disabled = true;
    say.textContent = t('Asking Tailscale…');
    try {
      const res = await api(path, { method: 'POST', body: { ...body, confirm: true } });
      if (res.ok === false) return fail(res);
      await again({ said: res.code ? installWords(res.code) : t('Done.'), signIn: res.authUrl ? { url: res.authUrl, qr: res.qr } : undefined });
    } catch (err) {
      say.textContent = err.message;
    } finally {
      b.disabled = false;
    }
  };
  const wrap = el('div', 'rch-away');
  wrap.append(el('p', 'small', t('Tailscale is a free app from another company. It links your own phone and computers privately, so your phone reaches {brand} from anywhere, and nobody else on the internet can.')));

  // 1. Tailscale on this computer.
  const comp = el('section', 'rch-card');
  comp.append(el('h3', '', t('Tailscale on this computer')));
  const inst = v.installed;
  const job = v.install?.job ?? { state: 'idle' };
  if (inst.installed) {
    comp.append(el('p', 'small', inst.version ? t('Tailscale {version} is on this computer.', { version: inst.version }) : t('Tailscale is on this computer.')));
    const row = el('p', 'rch-row');
    if (v.updateAvailable) {
      comp.append(el('p', 'small', t('A newer version is out: {version}.', { version: v.latest.version })));
      row.append(button(t('Update Tailscale'), 'primary', act('/tailscale/update', {}, t('Update Tailscale now? Tailscale’s own updater runs; your devices may drop off Tailscale for a minute.'))));
    } else if (v.latest?.version) comp.append(el('p', 'small muted', t('This is the newest version.')));
    if (v.autoUpdate === true) comp.append(el('p', 'small muted', t('Tailscale updates itself.')));
    else if (v.autoUpdate === false) row.append(button(t('Let Tailscale update itself'), 'ghost small', act('/tailscale/auto-update', { on: true }, t('Let Tailscale install its own updates from now on? You can switch it off in Tailscale.'))));
    if (v.latest?.version) row.append(link(v.links.changelog, t('What changed')));
    if (row.childNodes.length) comp.append(row);
  } else if (job.state === 'running') {
    const pct = job.percent === null || job.percent === undefined ? '' : ` ${job.percent}%`;
    comp.append(el('p', 'small', job.step === 'download' ? `${t('Downloading Tailscale…')}${pct}` : job.step === 'check' ? t('Checking that it comes from Tailscale…') : t('Installing Tailscale… Allow it when this computer asks.')));
    timer = setTimeout(() => host.isConnected && again(), 1500);
  } else {
    const plan = v.install?.plan;
    if (job.state === 'failed') comp.append(el('p', 'small warn', installWords(job.failure?.code)));
    if (job.state === 'done') comp.append(el('p', 'small', job.opened ? t('The macOS Installer is open. Finish there, then press Check again.') : t('Tailscale is installed. Press Check again.')));
    if (plan?.how === 'auto') {
      const size = plan.sizeMb ? `${plan.sizeMb} MB` : '';
      comp.append(el('p', 'small', t('Tailscale is not on this computer yet. Sara can install it for you from Tailscale’s own website.') + (size ? ` (${size})` : '')));
      comp.append(el('p', 'small muted', plan.system === 'windows' ? t('Windows asks you to allow the installer. Sara checks first that it is signed by Tailscale.') : plan.system === 'mac' ? t('Sara checks that the installer is signed by Tailscale, then the macOS Installer opens and asks for your password.') : t('Sara runs Tailscale’s own install script.')));
      const row = el('p', 'rch-row');
      row.append(button(t('Install Tailscale'), 'primary', act('/tailscale/install', {}, t('Download Tailscale from its website and install it on this computer?'))));
      comp.append(row);
    } else if (plan?.how === 'command') {
      comp.append(el('p', 'small', t('Run this in a terminal on this computer (it needs administrator rights), then press Check again:')));
      const c = el('pre', 'rch-out', plan.command);
      c.setAttribute('data-raw', '');
      comp.append(c);
      comp.append(button(t('Copy'), 'ghost small', () => navigator.clipboard?.writeText(plan.command)));
    } else {
      const p = el('p', 'small');
      p.append(link(v.links.get[inst.system] ?? v.links.get.windows, t('Get Tailscale for this computer')), ` ${t('It is free. Install it, open it and sign in, for example with your Google or Apple account.')}`);
      comp.append(p);
    }
  }
  wrap.append(comp);

  // 2. Her own device, or the computer's Tailscale.
  const her = v.her;
  const name = v.companion.name;
  const own = her.mode === 'own';
  const card = el('section', 'rch-card');
  card.append(el('h3', '', own ? t("{name}'s own Tailscale device", { name }) : t('{name} uses this computer’s Tailscale', { name })));
  const words = (p) => problemWords(p, { own, system: inst.system, name, commands: v.commands });
  const problems = own ? her.problems : (v.system?.problems ?? []);
  const list = own && !her.on ? [] : problems;
  // The computer's Tailscale has its own three steps in Use Sara away from home (below).
  let checklist = own ? her.checklist : null;
  if (!own) {
    card.append(el('p', 'small', t('Turn on secure access with Tailscale under Use {brand} away from home, below. Each companion can also have a Tailscale device of her own, with her own address.')));
    if (inst.installed && her.ready.daemon) card.append(button(t('Give her a device of her own instead'), 'ghost small', act('/tailscale/device', { action: 'on' }, t('Give {name} a Tailscale device of her own, named {host}? It gets its own address and its own sign-in.', { name, host: her.hostname }))));
  } else if (!her.on) {
    card.append(el('p', 'small', t('A device of her own on your tailnet, named {host}: her own address and her own sign-in, apart from the other companions. No network adapter and no administrator rights are needed.', { host: her.hostname })));
    if (inst.installed && her.ready.daemon) {
      const row = el('p', 'rch-row');
      row.append(button(t('Give her her own Tailscale device'), 'primary', act('/tailscale/device', { action: 'on' }, t('Give {name} a Tailscale device of her own, named {host}? It gets its own address and its own sign-in.', { name, host: her.hostname }))));
      card.append(row);
    }
    if (!her.ready.daemon && inst.installed) card.append(el('p', 'small warn', words({ code: 'NO_DAEMON' })));
    checklist = null;
  } else {
    card.append(el('p', 'small', t('Her name on your tailnet: {host}', { host: her.dnsName ?? her.hostname })));
    const sign = opts.signIn?.url ? opts.signIn : her.authUrl ? { url: her.authUrl, qr: v.qr?.signIn } : null;
    if (sign) {
      const box = el('div', 'rch-noreach');
      const p = el('p', 'small');
      p.append(el('strong', '', t('Sign her in:')), ' ', t('open the link, or scan it with your phone, and sign in with the same Tailscale account as on your phone.'), ' ');
      p.append(link(sign.url, t('Open the sign-in page')));
      box.append(p);
      if (sign.qr) box.append(qr(sign.qr, t('QR code for the Tailscale sign-in page')));
      card.append(box);
    }
  }

  if (checklist) {
    const ol = el('ol', 'rch-steps');
    ol.append(step(1, t('This computer is on your tailnet'), checklist.computer, checklist.computer ? '' : own ? t('Sign her in first (above).') : t('Install Tailscale on this computer and sign in')));
    const s2 = step(2, t('Your phone is on your tailnet'), checklist.phone === 'online', checklist.phone === 'offline' ? t('Your phone is on your tailnet but not connected right now. Open Tailscale on it and switch it on.') : '');
    if (checklist.phone === 'none') {
      s2.append(el('p', 'small', t("Point your phone's camera at its code. Use the same account as on this computer, then switch Tailscale on.")));
      const qrs = el('div', 'rch-qrs');
      for (const [src, label, href] of [[v.qr?.tailscaleAndroid, t('Android'), v.links.get.android], [v.qr?.tailscaleIos, t('iPhone'), v.links.get.ios]]) {
        if (!src) continue;
        const f = el('figure', 'rch-fig');
        const cap = el('figcaption', 'small');
        cap.append(link(href, label));
        f.append(qr(src, t('QR code for Tailscale in the app store')), cap);
        qrs.append(f);
      }
      s2.append(qrs);
    }
    ol.append(s2);
    const s3 = step(3, t('Her address opens from your phone'), checklist.reached === true);
    if (checklist.address) {
      const p = el('p', 'small');
      p.append(`${t('Her address for your devices:')} `, el('code', '', checklist.address));
      s3.append(p);
      if (v.qr?.address) s3.append(qr(v.qr.address, t('QR code with her address')));
      if (checklist.reached === false) s3.append(el('p', 'small', t('Sara could not open it from this computer. Scan the code with your phone: if it opens there, all is well.')));
      s3.append(button(t('Test it'), 'ghost small', () => renderTailscale(host, { ...opts, view: undefined, check: true })));
    } else s3.append(el('p', 'small muted', own ? t('It comes on by itself once she is signed in.') : t('Finish step 1 first, then press Check again.')));
    ol.append(s3);
    card.append(ol);
  }

  if (list.length) {
    const ul = el('ul', 'small rch-problems');
    for (const p of list) {
      const li = el('li', '', words(p));
      if (p.link) li.append(' ', link(p.link, t("Open Tailscale's page")));
      if (own && p.fix && p.fix !== 'install') li.append(' ', button(p.fix === 'signin' ? t('Sign in') : t('Fix it'), 'ghost small', act('/tailscale/device', { action: p.fix === 'signin' ? 'signin' : 'fix' })));
      ul.append(li);
    }
    card.append(ul);
  }

  const row = el('p', 'rch-row');
  row.append(button(t('Check again'), 'ghost small', () => again()));
  if (own && her.on) {
    row.append(button(t('Sign in again'), 'ghost small', act('/tailscale/device', { action: 'signin' }, t('Sign {name} in to Tailscale again? Her address stops until you finish the sign-in.', { name }))));
    row.append(button(t('Turn off'), 'ghost small', act('/tailscale/device', { action: 'off' }, t('Switch off {name}’s Tailscale device? Her sign-in is kept; turn it on again here any time.', { name }))));
    row.append(button(t('Remove her device'), 'ghost small', act('/tailscale/device', { action: 'forget' }, t('Sign {name}’s Tailscale device out and delete it from this computer? You can remove it from your tailnet in the Tailscale admin console too.', { name }))));
  }
  card.append(row, say, out);
  if (opts.said) say.textContent = opts.said;
  wrap.append(card);
  wrap.append(el('p', 'muted small', t('Tailscale is made by Tailscale Inc., not by {brand}. It is free for personal use. Signing in there is your account with them.')));
  host.replaceChildren(wrap);

  // The computer's Tailscale: "Use Sara away from home" (turning its serve on and off) stays as it was.
  const away = opts.away;
  if (away) {
    const show = !own && inst.installed;
    away.hidden = !show;
    if (opts.awayHead) opts.awayHead.hidden = !show;
    if (show) await renderAway(away, { fresh: Boolean(opts.check) });
  }
  // It checks itself: while a step is open and the page is shown, look again every few seconds.
  const open = checklist && !(checklist.computer && checklist.phone === 'online' && checklist.address);
  if (open && own && her.on && !timer) timer = setTimeout(() => host.isConnected && !host.closest('[hidden]') && again(), 6000);
}
