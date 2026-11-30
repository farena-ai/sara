// diagnose() (G14, the Slack and Teams pattern): every Google answer and setup state as one code with
// a plain English title, for the plugin's status line, its log and failed-send notices. A key or token
// never appears in a detail.

export const DIAGNOSES = {
  NOT_SET: 'Paste her service account key file first.',
  KEY_SHAPE: "That isn't a service account key file (a JSON file with type service_account).",
  KEY_WRONG: 'Google did not accept her service account key.',
  CHAT_API_OFF: 'The Google Chat API is off or not set up for her project.',
  NOT_IN_SPACE: "She isn't in that space.",
  RATE_LIMITED: 'Google Chat asked her to slow down.',
  PRIVATE_LOCAL: 'Paused: "Nothing leaves this computer" is on.',
  CANT_REACH: "Couldn't reach Google.",
  UNKNOWN: 'Google said something Sara does not know.',
};

export const maskSecrets = (s) => String(s ?? '').replace(/-----BEGIN[^]*?-----END[^-]*-----/g, '[key]').replace(/Bearer\s+\S+/gi, 'Bearer [token]').replace(/\bya29\.[\w.-]+/g, '[token]');

/** A Google error (an HTTP status and its status word) or a connection error → a code. */
export function codeOf(err) {
  const status = Number(err?.status ?? 0);
  const reason = String(err?.reason ?? '');
  const msg = String(err?.message ?? '');
  if (reason === 'not_set') return 'NOT_SET';
  if (reason === 'invalid_grant' || reason === 'invalid_client' || reason === 'unauthorized_client' || reason === 'UNAUTHENTICATED' || status === 401) return 'KEY_WRONG';
  if (status === 429 || reason === 'RESOURCE_EXHAUSTED') return 'RATE_LIMITED';
  if (status === 404 || reason === 'NOT_FOUND') return 'NOT_IN_SPACE';
  if (status === 403 || reason === 'PERMISSION_DENIED') return /space|member/i.test(msg) ? 'NOT_IN_SPACE' : 'CHAT_API_OFF';
  if (/private local mode/i.test(msg)) return 'PRIVATE_LOCAL';
  if (/couldn't be found|ENOTFOUND|getaddrinfo|ECONNREFUSED|ETIMEDOUT|no answer in|the connection closed/i.test(msg)) return 'CANT_REACH';
  return 'UNKNOWN';
}

export function diagnose(code, detail = '') {
  const c = DIAGNOSES[code] ? code : 'UNKNOWN';
  const clean = maskSecrets(detail).slice(0, 300);
  return { code: c, title: DIAGNOSES[c], ...(clean ? { detail: clean } : {}) };
}
