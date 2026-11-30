// G7 (T114): Sign in / Sign out on a hosted tool server's card (Settings → Other programs).
// Sign in opens the provider's own page; it sends the browser back here (#mcp-signin=…). A provider
// that lets no app register itself asks for the owner's own OAuth app: the callback address to give
// it, then its Client ID (and secret). The token itself never reaches this page.
import { serverText, t } from './naming.js';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers: opts.body !== undefined ? { 'content-type': 'application/json' } : {},
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(serverText(data, `HTTP ${res.status}`)), { data });
  return data;
}

/** The sign-in row for a server card, or null when it has no sign-in. `changed(list)` redraws the list. */
export function mcpSignInRow(m, changed) {
  const s = m.signIn;
  if (!s) return null;
  const box = el('div', 'mcp-signin');
  const line = el('small', s.signedIn ? 'st-ready' : '', s.signedIn ? t('Signed in') : t('Sign-in needed'));
  const go = el('button', s.signedIn ? 'ghost' : '', s.signedIn ? t('Sign out') : t('Sign in'));
  go.type = 'button';
  const note = el('small');
  // The server's own reason when it may want a key instead (the plain sign-in line says the rest).
  if (s.needed && m.error && !/sign in/i.test(m.error)) note.textContent = m.error;
  const own = el('div', 'mcp-signin-own');
  own.hidden = true;
  const start = async (body) => {
    go.disabled = true;
    note.textContent = '';
    try {
      const { url } = await api(`/mcp/${encodeURIComponent(m.name)}/signin`, { method: 'POST', body });
      location.href = url;
    } catch (err) {
      note.textContent = err.message;
      if (err.data?.needsClient) showOwn(err.data.redirect);
    } finally {
      go.disabled = false;
    }
  };
  const showOwn = (redirect) => {
    own.hidden = false;
    const addr = el('input');
    addr.readOnly = true;
    addr.value = redirect ?? '';
    addr.setAttribute('aria-label', t('Callback address'));
    const id = el('input');
    id.placeholder = t('Client ID');
    id.setAttribute('aria-label', t('Client ID'));
    const secret = el('input');
    secret.type = 'password';
    secret.placeholder = t('Client secret (if it gave you one)');
    secret.setAttribute('aria-label', t('Client secret'));
    const send = el('button', '', t('Sign in with this app'));
    send.type = 'button';
    send.addEventListener('click', () => {
      if (id.value.trim()) void start({ clientId: id.value.trim(), clientSecret: secret.value });
    });
    own.replaceChildren(el('small', '', t('Callback address')), addr, id, secret, send);
  };
  go.addEventListener('click', async () => {
    if (!s.signedIn) return start({});
    go.disabled = true;
    try {
      changed(await api(`/mcp/${encodeURIComponent(m.name)}/signin`, { method: 'DELETE' }));
    } catch (err) {
      note.textContent = err.message;
      go.disabled = false;
    }
  });
  const row = el('div', 'row');
  row.append(line, go);
  box.append(row, note, own);
  return box;
}

/** Coming back from a provider's sign-in page: one plain line, then the list as it is now. */
export function mcpSignInReturn() {
  const m = /^#mcp-signin=(\w+)/.exec(location.hash);
  if (!m) return;
  history.replaceState(null, '', location.pathname);
  const msg = { connected: t('Signed in. The tool server is connecting.'), refused: t('The sign-in was cancelled.'), failed: t("The sign-in didn't work. Try again from the tool server's card.") }[m[1]];
  if (msg) setTimeout(() => alert(msg), 600);
}
