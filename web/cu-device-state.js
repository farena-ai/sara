// T172 (E5): the state line under each computer in Settings → Computer use → Your computers.
// "Not connected" always says why, from what the server knows: the web server in front of it turned
// the computer's connection away (a proxy without WebSocket forwarding), the app on this computer
// reported a problem, the computer was last seen at a time (off, asleep, or the app closed), or it
// never connected since it was signed in. `t` is the app's translator (web/naming.js).

/** "5 minutes ago", "yesterday", "3 days ago" ('' when the time is unknown). */
export function seenAgo(iso, t, now = Date.now()) {
  const at = Date.parse(iso ?? '');
  if (!Number.isFinite(at)) return '';
  const min = Math.max(0, Math.floor((now - at) / 60_000));
  if (min < 1) return t('just now');
  if (min < 60) return min === 1 ? t('1 minute ago') : t('{n} minutes ago', { n: min });
  const h = Math.floor(min / 60);
  if (h < 24) return h === 1 ? t('1 hour ago') : t('{n} hours ago', { n: h });
  const d = Math.floor(h / 24);
  return d === 1 ? t('yesterday') : t('{n} days ago', { n: d });
}

/**
 * The first piece of a computer's line. `d` is a device from GET /api/hands; `o.error` is this
 * computer's own last connection error (only known for the computer the page is open on).
 */
export function deviceStateText(d, t, now = Date.now(), o = {}) {
  if (d?.connected) return t('Connected');
  if (d?.blocked?.why === 'proxy') return t('Not connected: the web server in front of {brand} blocks the connection');
  if (o.error) return t('Not connected: {why}', { why: o.error });
  const ago = seenAgo(d?.lastSeen, t, now);
  if (ago) return t('Not connected: last seen {ago} (the computer is off or asleep, or the app is closed)', { ago });
  return t('Not connected: the app there has not connected yet');
}
