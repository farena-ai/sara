// T119 (G14): ntfy on Settings → Connections → Phone and notifications: her notifications on any
// phone with the free ntfy app (src/ntfy.ts). The open companion's own topic and token; off until
// turned on; the text of her messages stays out unless "Show the message text" is on. The token goes
// to the vault and is never shown again. Push only: nothing comes back from ntfy.
import { t } from './naming.js';

/** @type {{ api: (path: string, o?: object) => Promise<any> } | null} */
let ctx = null;
let data = null;
const $ = (s) => document.querySelector(s);

export function initNtfy(c) {
  ctx = c;
  $('#ntfy-on')?.addEventListener('change', (e) => void save({ on: e.target.checked, ...(e.target.checked ? fields() : {}) }));
  $('#ntfy-preview')?.addEventListener('change', (e) => void save({ preview: e.target.checked }));
  $('#ntfy-save')?.addEventListener('click', () => void save(fields(), t('Saved.')));
  $('#ntfy-test')?.addEventListener('click', () => void test());
}

/** The boxes as typed (the token only when something was typed). */
function fields() {
  const token = $('#ntfy-token')?.value.trim() ?? '';
  return { server: $('#ntfy-server')?.value.trim() ?? '', topic: $('#ntfy-topic')?.value.trim() ?? '', ...(token ? { token } : {}) };
}

function say(text) {
  const st = $('#ntfy-status');
  if (st) st.textContent = text;
}

async function save(body, done = '') {
  if (!ctx) return;
  try {
    data = await ctx.api('/ntfy', { method: 'PUT', body });
    if ($('#ntfy-token')) $('#ntfy-token').value = '';
    say(done);
    render();
  } catch (err) {
    say(err.message);
    await loadNtfy();
  }
}

const WHY = {
  off: () => t('Pick a topic first.'),
  paused: () => t('Paused: “Nothing leaves this computer” is on.'),
  refused: () => t('The ntfy server refused it. Check the topic and the access token.'),
  unreachable: () => t('Couldn’t reach the ntfy server.'),
};

async function test() {
  if (!ctx) return;
  say(t('Sending…'));
  try {
    const r = await ctx.api('/ntfy/test', { method: 'POST', body: {} });
    say(r.ok ? t('Sent. It should be on your phone now.') : (WHY[r.why]?.() ?? t('Couldn’t reach the ntfy server.')));
  } catch (err) {
    say(err.message);
  }
}

/** The page opened: read her settings. */
export async function loadNtfy() {
  if (!ctx || !$('#ntfy-card')) return;
  try {
    data = await ctx.api('/ntfy');
  } catch {
    // Not the owner, or the demo: the card stays hidden.
    $('#ntfy-card').hidden = true;
    return;
  }
  $('#ntfy-card').hidden = false;
  render();
}

function render() {
  if (!data) return;
  const set = (id, v) => {
    const n = $(id);
    if (n && document.activeElement !== n) n.value = v ?? '';
  };
  $('#ntfy-on').checked = Boolean(data.on);
  $('#ntfy-preview').checked = Boolean(data.preview);
  set('#ntfy-server', data.server);
  set('#ntfy-topic', data.topic);
  const tok = $('#ntfy-token');
  if (tok) tok.placeholder = data.tokenSet ? t('saved (type to replace)') : t('not set');
  const chip = $('#ntfy-chip');
  if (chip) {
    chip.textContent = data.paused && data.on ? t('Paused') : data.on ? t('On') : t('Off');
    chip.dataset.state = data.on && !data.paused ? 'ok' : data.paused && data.on ? 'warn' : '';
  }
  const sub = $('#ntfy-sub');
  if (sub) sub.textContent = t('In the ntfy app: + → subscribe to {address}. Anyone who knows the topic can read it, so keep the long name.', { address: data.subscribe });
}
