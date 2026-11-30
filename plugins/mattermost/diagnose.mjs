// diagnose() (G14, the Slack and Matrix pattern): every Mattermost answer and setup state as one code
// with a plain English title, for the plugin's status line, its log and failed-send notices. A token
// never appears in a detail.

export const DIAGNOSES = {
  NOT_SET: 'Type her Mattermost server and paste her bot token first.',
  TOKEN_WRONG: 'Mattermost did not accept her token.',
  NO_PERMISSION: 'Her bot account may not do that on this server.',
  NOT_IN_CHANNEL: "She isn't in that channel.",
  RATE_LIMITED: 'Mattermost asked her to slow down.',
  FILE_TOO_BIG: 'That file is too big to send.',
  PRIVATE_LOCAL: 'Paused: "Nothing leaves this computer" is on.',
  CANT_REACH: "Couldn't reach her Mattermost server.",
  UNKNOWN: 'Mattermost said something Sara does not know.',
};

export const maskTokens = (s) => String(s ?? '').replace(/Bearer\s+\S+/gi, 'Bearer [token]').replace(/("token"\s*:\s*")[^"]*/gi, '$1[token]');

/** A Mattermost error (an HTTP status and its `id`) or a connection error → a code. */
export function codeOf(err) {
  const status = Number(err?.status ?? 0);
  const id = String(err?.id ?? '');
  const msg = String(err?.message ?? '');
  if (id === 'sara.not_set') return 'NOT_SET';
  if (status === 401) return 'TOKEN_WRONG';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 413 || /too_large|file_size/.test(id)) return 'FILE_TOO_BIG';
  if (status === 403) return /channel/.test(id) ? 'NOT_IN_CHANNEL' : 'NO_PERMISSION';
  if (status === 404 && /channel/.test(`${id} ${err?.what ?? ''}`)) return 'NOT_IN_CHANNEL';
  if (/private local mode/i.test(msg)) return 'PRIVATE_LOCAL';
  if (/couldn't be found|ENOTFOUND|getaddrinfo|ECONNREFUSED|ETIMEDOUT|no answer in|the connection closed|isn't one of|has no port|missing/i.test(msg)) return 'CANT_REACH';
  return 'UNKNOWN';
}

/** `{ code, title, detail? }` (the server's own words, tokens masked). */
export function diagnose(code, detail = '') {
  const c = DIAGNOSES[code] ? code : 'UNKNOWN';
  const clean = maskTokens(detail).slice(0, 300);
  return { code: c, title: DIAGNOSES[c], ...(clean ? { detail: clean } : {}) };
}
