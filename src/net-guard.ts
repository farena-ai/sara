// Phase 67: the one way out of the server. Every outgoing request Sara makes goes through
// `netFetch` (HTTP), `openWebSocket` (WebSockets) or, for the few modules that need raw
// node:http(s)/http2/net connections, a `checkOutbound(url)` right before connecting
// (test/private-local.test.ts scans src/ for anything else).
//
// While "Nothing leaves this computer" (private local mode) is on, only loopback addresses are
// allowed: 127.0.0.0/8, ::1 (and ::ffff:127.x.y.z) and the name `localhost`. The decision is made
// from the URL's host *before* any DNS lookup, so a name that happens to resolve to a local
// address (or a DNS answer that changes) can't slip through: only literal loopback hosts pass.
// Everything else fails with a PrivateLocalError naming what was blocked.
//
// A loopback Ollama can still reach the internet on Sara's behalf (downloading a model, an
// Ollama Cloud model, its web search), so those requests are blocked too (`ollamaEgress`).
import { enf } from './i18n.ts';

/** The error every blocked request fails with. `code` lets callers tell it apart. */
export class PrivateLocalError extends Error {
  readonly code = 'PRIVATE_LOCAL';
  readonly target: string;
  constructor(target: string, why?: string) {
    super(why ?? enf('Blocked by private local mode: {host} is not on this computer. While "Nothing leaves this computer" is on, {brand} only connects to this computer.', { host: target }));
    this.name = 'PrivateLocalError';
    this.target = target;
  }
}

export const isPrivateLocalError = (err: unknown): err is PrivateLocalError => err instanceof PrivateLocalError || (Boolean(err) && (err as { code?: unknown }).code === 'PRIVATE_LOCAL');

let privateOn = false;
/** The real fetch, captured before anything can wrap the global one. Tests swap it with setNetTransport. */
const nativeFetch: typeof fetch = globalThis.fetch;
const realFetch: typeof fetch = nativeFetch.bind(globalThis);
/** Sends through whatever the global fetch is now (tests may stub it), never through our own wrapper. */
const viaGlobal: typeof fetch = (input, init) => (globalThis.fetch === (guardedGlobal as unknown) ? (savedGlobal ?? realFetch) : globalThis.fetch)(input, init);
/** The global fetch that was there before the mode wrapped it (put back when the mode goes off). */
let savedGlobal: typeof fetch | undefined;
let transport: typeof fetch = viaGlobal;
/** Blocked attempts since start (shown on the settings page). */
const blocked: { at: string; target: string }[] = [];

/** Turns the guard on or off for the whole process (src/private-local.ts keeps the saved state). */
export function setPrivateLocal(on: boolean): void {
  const was = privateOn;
  privateOn = on;
  if (was !== on) {
    for (const fn of modeListeners) {
      try {
        fn(on);
      } catch {
        /* a listener's problem stays its own */
      }
    }
  }
  // Belt and braces: code that reaches for the global fetch directly (a future module, a
  // dependency of a script) goes through the same check while the mode is on.
  if (on && globalThis.fetch !== (guardedGlobal as unknown)) {
    savedGlobal = globalThis.fetch;
    globalThis.fetch = guardedGlobal as typeof fetch;
  } else if (!on && globalThis.fetch === (guardedGlobal as unknown)) {
    globalThis.fetch = savedGlobal ?? realFetch;
    savedGlobal = undefined;
  }
}

export const privateLocalOn = (): boolean => privateOn;

/**
 * W5.2 (docs/design/W5LOCAL.md): what the person explicitly allows while Local-only mode is on,
 * each one by itself and off by default. Each opens only its own addresses (URL prefixes, https
 * only, no user:password) or its own local-program request; everything else stays blocked, and
 * allowed traffic is counted by the privacy ledger like any other.
 *   updates:         the update notice and release list of Sara itself (GitHub releases);
 *   model-downloads: Ollama on this computer downloading a model (`/api/pull`), counted as
 *                    registry.ollama.ai because Ollama makes that connection for us.
 */
export const LOCAL_ALLOWS = ['updates', 'model-downloads'] as const;
export type LocalAllow = (typeof LOCAL_ALLOWS)[number];
const ALLOW_PREFIXES: Record<LocalAllow, readonly string[]> = {
  // T128: the repository was renamed to farena-ai/noetrel (the old addresses redirect there).
  updates: ['https://github.com/farena-ai/sara/releases/', 'https://api.github.com/repos/farena-ai/sara/releases/', 'https://github.com/farena-ai/noetrel/releases/', 'https://api.github.com/repos/farena-ai/noetrel/releases/'],
  'model-downloads': [],
};
let allows = new Set<LocalAllow>();
/** Sets the allowances (unknown ids are ignored). src/private-local.ts keeps the saved list. */
export function setLocalAllow(list: readonly string[]): void {
  allows = new Set(list.filter((x): x is LocalAllow => (LOCAL_ALLOWS as readonly string[]).includes(x)));
}
/** Is this allowance on (whether or not the mode is on now)? */
export const localAllowed = (id: LocalAllow): boolean => allows.has(id);
const allowedPrefix = (u: URL): boolean => {
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  for (const id of allows) for (const p of ALLOW_PREFIXES[id]) if (u.href.startsWith(p)) return true;
  return false;
};

/** Phase 117: told when the mode changes (the plugin socket broker closes its sockets when it goes on). */
const modeListeners = new Set<(on: boolean) => void>();
export function onPrivateLocalChange(fn: (on: boolean) => void): () => void {
  modeListeners.add(fn);
  return () => modeListeners.delete(fn);
}

/** Tests: the function that really sends (a fake records what would have left). */
export function setNetTransport(f?: typeof fetch): void {
  transport = f ?? viaGlobal;
}

export function blockedRecently(): { at: string; target: string }[] {
  return blocked.slice(-20);
}

function noteBlocked(target: string, url?: string | URL): void {
  blocked.push({ at: new Date().toISOString(), target });
  if (blocked.length > 50) blocked.splice(0, blocked.length - 50);
  if (url !== undefined) record({ target: String(url), blocked: true });
}

/**
 * V5.2 (src/privacy-ledger.ts): what the privacy ledger is told about one request: its address,
 * the caller's label, the size of the request body when it can be told, and whether private local
 * mode stopped it. Never the body itself.
 */
export interface OutboundNote { target: string; what?: string; bytes?: number; blocked?: boolean }
let recorder: ((e: OutboundNote) => void) | undefined;
/** The server's privacy ledger (set by setPrivacyLedger); undefined = nobody counts. */
export function setOutboundRecorder(fn?: (e: OutboundNote) => void): void {
  recorder = fn;
}
function record(e: OutboundNote): void {
  if (!recorder) return;
  try {
    recorder(e);
  } catch {
    /* counting never breaks a request */
  }
}
/** Size of a request body without reading it (undefined when it can't be told: streams, forms). */
function bodySize(body: unknown): number | undefined {
  if (body === undefined || body === null) return 0;
  if (typeof body === 'string') return Buffer.byteLength(body);
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  if (body instanceof URLSearchParams) return Buffer.byteLength(body.toString());
  if (typeof Blob !== 'undefined' && body instanceof Blob) return body.size;
  return undefined;
}
/**
 * V5.2: a connection that leaves without netFetch/openWebSocket (mail sockets, raw http(s), git,
 * Apple push): called right after its checkOutbound, so the privacy ledger counts it too.
 */
export function noteOutbound(target: string | URL, what?: string, bytes?: number): void {
  record({ target: String(target), ...(what ? { what } : {}), ...(bytes !== undefined ? { bytes } : {}) });
}

/**
 * True for a literal loopback host: `localhost`, 127.0.0.0/8, ::1, ::ffff:127.x.y.z. Expects the
 * host as the URL parser gives it (`new URL(u).hostname`, which already turns `2130706433` or
 * `0x7f.1` into `127.0.0.1` and `[::ffff:127.0.0.1]` into `[::ffff:7f00:1]`).
 */
export function isLoopbackHost(hostname: string): boolean {
  let h = hostname.trim().toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h.endsWith('.')) h = h.slice(0, -1);
  if (h === 'localhost') return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) return Number(v4[1]) === 127 && v4.slice(2).every((x) => Number(x) <= 255);
  if (h === '::1' || h === '0:0:0:0:0:0:0:1') return true;
  // IPv4-mapped loopback, in the forms the URL parser and people write.
  const mapped = /^(?:0:0:0:0:0:|::)ffff:(.+)$/.exec(h);
  if (mapped) {
    const rest = mapped[1];
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(rest)) return isLoopbackHost(rest);
    const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(rest);
    if (hex) return parseInt(hex[1], 16) >> 8 === 127;
  }
  return false;
}

/**
 * Phase 100: a literal address on the home network (10/8, 172.16/12, 192.168/16, Tailscale's
 * 100.64/10, IPv6 fc00::/7). Only for A2A peers with *Allow agents on my network in private mode*
 * on; names never count (they could resolve anywhere).
 */
export function isLanHost(hostname: string): boolean {
  let h = hostname.trim().toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (v4.slice(1).some((x) => Number(x) > 255)) return false;
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  return /^f[cd][0-9a-f]{0,2}:/.test(h);
}

/** Schemes that never touch the network. */
const OFFLINE = new Set(['data:', 'blob:']);

function toUrl(target: string | URL): URL | undefined {
  try {
    return target instanceof URL ? target : new URL(String(target));
  } catch {
    return undefined;
  }
}

/** May a request to this address leave right now? (Always yes while the mode is off.) `lan`: home-network addresses too (Phase 100). */
export function outboundAllowed(target: string | URL, lan = false): boolean {
  if (!privateOn) return true;
  const u = toUrl(target);
  if (!u) return false;
  if (OFFLINE.has(u.protocol)) return true;
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol)) return false;
  return isLoopbackHost(u.hostname) || (lan && isLanHost(u.hostname)) || allowedPrefix(u);
}

/** Throws PrivateLocalError unless the address is allowed. Call it right before connecting. */
export function checkOutbound(target: string | URL, what?: string, lan = false): void {
  if (outboundAllowed(target, lan)) return;
  const u = toUrl(target);
  const host = u ? u.host || u.protocol : String(target).slice(0, 80);
  noteBlocked(what ? `${what} (${host})` : host, target);
  throw new PrivateLocalError(what ? `${what} (${host})` : host);
}

/**
 * For things that reach the internet without a URL Sara could check (a program that talks to its
 * vendor: Claude Code, the Grok CLI, winget, the updater): refused while the mode is on.
 */
export function assertOnline(what: string, allow?: LocalAllow): void {
  if (!privateOn || (allow && allows.has(allow))) return;
  noteBlocked(what);
  throw new PrivateLocalError(what, `Paused in private local mode: ${what} needs the internet. Turn "Nothing leaves this computer" off to use it.`);
}

/**
 * Ollama model names that run on Ollama's servers ("gpt-oss:120b-cloud", "beam:cloud"). The same
 * rule as model-names.ts (kept here so the egress gate imports nothing; test/model-names.test.ts
 * pins both to the same answers).
 */
export const CLOUD_MODEL = /(:|-)cloud$/i;

/**
 * Loopback requests that make a local model server reach the internet for us: downloading or
 * uploading a model, Ollama's web search/fetch, and any request naming an Ollama Cloud model.
 * Returns why it's blocked, or undefined.
 */
export function ollamaEgress(url: URL, body: unknown): string | undefined {
  const path = url.pathname.toLowerCase();
  if (/\/api\/(pull|push)\b/.test(path)) return 'Downloading a model needs the internet. Turn "Nothing leaves this computer" off for the download, then on again.';
  if (/web_(search|fetch)/.test(path)) return "Ollama's web search goes to ollama.com, which private local mode blocks.";
  if (typeof body === 'string' && body.length < 2_000_000 && /"model"\s*:/.test(body)) {
    const m = /"model"\s*:\s*"([^"]{1,200})"/.exec(body);
    if (m && CLOUD_MODEL.test(m[1].trim())) return `${m[1]} is an Ollama Cloud model: it runs on Ollama's servers, not this computer.`;
  }
  return undefined;
}

function requestUrl(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** fetch() with the private-local-mode check. Use it everywhere instead of the global fetch. */
export async function netFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  if (privateOn) {
    const href = requestUrl(input);
    checkOutbound(href);
    const u = toUrl(href);
    const why = u && !OFFLINE.has(u.protocol) ? ollamaEgress(u, init?.body) : undefined;
    // W5.2: an allowed model download (Ollama fetches it; the ledger names where it comes from).
    if (why && u && allows.has('model-downloads') && /\/api\/pull\b/i.test(u.pathname) && isLoopbackHost(u.hostname)) record({ target: 'https://registry.ollama.ai/', what: 'model download' });
    else if (why) {
      noteBlocked(`${u!.host}${u!.pathname}`, href);
      throw new PrivateLocalError(`${u!.host}${u!.pathname}`, `Blocked by private local mode: ${why}`);
    }
  }
  record({ target: requestUrl(input), bytes: init && 'body' in init ? bodySize(init.body) : input instanceof Request ? undefined : 0 });
  return transport(input, init);
}

/**
 * Phase 100: netFetch for an A2A peer the owner allowed on the home network: in private local mode a
 * literal LAN address passes too (`lan`); everything else is exactly netFetch.
 */
export async function netFetchPeer(input: string, init: RequestInit | undefined, lan: boolean): Promise<Response> {
  if (privateOn && lan && isLanHost(new URL(input).hostname)) {
    checkOutbound(input, 'agent', true);
    record({ target: input, what: 'agent', bytes: bodySize(init?.body) });
    return transport(input, init);
  }
  return netFetch(input, init);
}

/**
 * Phase 102 (ST7): an address no request to an owner-typed URL may reach (SSRF rules): loopback,
 * the home network and Tailscale (isLanHost), link-local (169.254/16 incl. cloud metadata, fe80::/10),
 * "this network" 0/8, multicast and reserved (≥ 224), the unspecified and IPv4-mapped forms.
 */
export function isPrivateAddress(ip: string): boolean {
  let h = ip.trim().toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (isLoopbackHost(h) || isLanHost(h)) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || (a === 169 && b === 254) || a >= 224 || (a === 192 && b === 0 && Number(v4[3]) === 0) || (a === 198 && (b === 18 || b === 19));
  }
  if (h === '::' || h === '0:0:0:0:0:0:0:0') return true;
  if (/^fe[89ab][0-9a-f]?:/.test(h) || h.startsWith('ff')) return true;
  const mapped = /^(?:0:0:0:0:0:|::)ffff:(.+)$/.exec(h);
  if (mapped) {
    const rest = mapped[1];
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(rest)) return isPrivateAddress(rest);
    const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(rest);
    if (hex) {
      const n = (parseInt(hex[1], 16) << 16) | parseInt(hex[2], 16);
      return isPrivateAddress([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'));
    }
    return true;
  }
  return false;
}

/** Why checkPublicTarget refused an address (E6: callers show their own wording for each). */
export type TargetRefusal = 'invalid' | 'userinfo' | 'https' | 'private' | 'dns' | 'private-name';
const refuseTarget = (code: TargetRefusal, message: string): never => {
  throw Object.assign(new Error(message), { code });
};

/**
 * Phase 102: checks an owner-typed address for an outgoing webhook before anything is sent. It must
 * be https (http only to this computer when `allowLoopback`), carry no user:password, and every
 * address its name resolves to must be public; with `allowLoopback` (SARA_HOOKS_LOCAL_TARGETS=1,
 * for local testing only) a literal loopback address passes too. Private local mode applies as for
 * every request. Returns the parsed URL or throws with the reason (`code`: a TargetRefusal).
 * E6: `what` names the request in the messages (default an outgoing webhook; 'feed' for Read together).
 */
export async function checkPublicTarget(target: string, opts: PublicTargetOptions = {}): Promise<URL> {
  return (await resolvePublicTarget(target, opts)).url;
}

export interface PublicTargetOptions { allowLoopback?: boolean; allowHttp?: boolean; lookup?: (host: string) => Promise<string[]>; what?: 'webhook' | 'feed' | 'page' }

/**
 * T138: checkPublicTarget plus the address that passed the check (the host itself when it is a
 * literal address, else the first address its name resolved to). Connect to that `address` with
 * pinnedFetch: a second DNS lookup between the check and the request could answer differently
 * (DNS rebinding) and reach a private address.
 */
export async function resolvePublicTarget(target: string, opts: PublicTargetOptions = {}): Promise<{ url: URL; address: string }> {
  const feed = opts.what === 'feed';
  const label = feed ? 'feed' : opts.what === 'page' ? 'web page' : 'outgoing webhook';
  const only = feed ? 'Sara only opens feeds at public addresses' : opts.what === 'page' ? 'Sara only opens pages at public addresses' : 'Sara only sends webhooks to public addresses';
  const u = toUrl(target);
  if (!u) refuseTarget('invalid', 'That address is not valid.');
  const url = u!;
  if (url.username || url.password) refuseTarget('userinfo', 'The address may not contain a user name or password.');
  let host = url.hostname;
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  const loop = isLoopbackHost(url.hostname);
  if (loop && opts.allowLoopback && (url.protocol === 'http:' || url.protocol === 'https:')) {
    checkOutbound(url, label);
    // `localhost` is the one loopback name: pin it to the loopback address itself.
    return { url, address: host.toLowerCase().replace(/\.$/, '') === 'localhost' ? '127.0.0.1' : host };
  }
  if (url.protocol !== 'https:' && !(opts.allowHttp && url.protocol === 'http:')) refuseTarget('https', 'Use an https:// address.');
  if (isPrivateAddress(host) || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) refuseTarget('private', `${only} (not this computer, the home network or Tailscale).`);
  const literal = /^[\d.]+$/.test(host) || host.includes(':');
  let address = host;
  if (!literal) {
    const lookup = opts.lookup ?? (async (h: string) => (await import('node:dns/promises')).lookup(h, { all: true, verbatim: true }).then((r) => r.map((x) => x.address)));
    let addrs: string[] = [];
    try {
      addrs = await lookup(host);
    } catch {
      refuseTarget('dns', `Couldn't find ${host}.`);
    }
    if (!addrs.length || addrs.some(isPrivateAddress)) refuseTarget('private-name', `That name points to a private address; ${only}.`);
    address = addrs[0];
  }
  checkOutbound(url, label);
  return { url, address };
}

/** Tests only: where a pinned address really connects (a public test address → 127.0.0.1). */
let pinConnect: ((address: string) => string) | undefined;
export function setPinnedConnect(fn?: (address: string) => string): void {
  pinConnect = fn;
}

/**
 * T138: fetch() that connects only to `address` (an address resolvePublicTarget checked), never
 * looking the name up again. The URL's host still names the request: the Host header, and for
 * https the SNI name and the certificate check. No redirects are followed (the answer comes back as
 * it is, like `redirect: 'manual'`). Private local mode and the privacy ledger apply as in netFetch.
 * When a test has swapped the transport (setNetTransport) or the global fetch, the request goes
 * there instead, so tests see it like any other.
 */
export async function pinnedFetch(url: URL, address: string, init: RequestInit = {}): Promise<Response> {
  if (privateOn) checkOutbound(url);
  record({ target: url.href, bytes: bodySize(init.body) });
  const current = globalThis.fetch === (guardedGlobal as unknown) ? (savedGlobal ?? nativeFetch) : globalThis.fetch;
  if (transport !== viaGlobal || (current !== nativeFetch && current !== realFetch)) return transport(url.href, init);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`Only http and https addresses (${url.protocol}).`);
  const body = init.body;
  if (body !== undefined && body !== null && typeof body !== 'string' && !ArrayBuffer.isView(body) && !(body instanceof ArrayBuffer)) throw new Error('pinnedFetch sends only a string or bytes.');
  const to = pinConnect ? pinConnect(address) : address;
  const family = to.includes(':') ? 6 : 4;
  const lookupPinned = (_host: string, o: { all?: boolean } | number, cb: (...a: unknown[]) => void) => {
    if (typeof o === 'object' && o?.all) cb(null, [{ address: to, family }]);
    else cb(null, to, family);
  };
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((v, k) => (headers[k] = v));
  const { request: httpRequest } = await import('node:http');
  const { request: httpsRequest } = await import('node:https');
  const { Readable } = await import('node:stream');
  const zlib = await import('node:zlib');
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise<Response>((resolve, reject) => {
    // `agent: false`: never the global agent, which a proxy setting could point elsewhere (a proxy
    // would look the name up again and undo the pin).
    const req = send(url, { method: init.method ?? 'GET', agent: false, lookup: lookupPinned as never, headers, ...(init.signal ? { signal: init.signal } : {}) }, (res) => {
      const out = new Headers();
      for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) for (const x of Array.isArray(v) ? v : [v]) out.append(k, x);
      const status = res.statusCode ?? 0;
      const enc = String(res.headers['content-encoding'] ?? '').toLowerCase();
      const plain = enc === 'gzip' || enc === 'x-gzip' ? res.pipe(zlib.createGunzip()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : enc === 'deflate' ? res.pipe(zlib.createInflate()) : res;
      if (plain !== res) res.on('error', (e) => plain.destroy(e));
      const empty = status === 204 || status === 205 || status === 304 || init.method === 'HEAD';
      if (empty) res.resume();
      try {
        resolve(new Response(empty ? null : (Readable.toWeb(plain) as ReadableStream<Uint8Array>), { status, statusText: res.statusMessage ?? '', headers: out }));
      } catch (err) {
        res.destroy();
        reject(err);
      }
    });
    req.on('error', reject);
    req.end(body === undefined || body === null ? undefined : typeof body === 'string' ? body : Buffer.from(body instanceof ArrayBuffer ? new Uint8Array(body) : new Uint8Array(body.buffer, body.byteOffset, body.byteLength)));
  });
}

/**
 * U5.33 (docs/SECURITY_REVIEW_U5.md): GET a page at an address someone typed (a calendar link, a
 * recipe page): public addresses only (checkPublicTarget on the address and on every redirect hop,
 * never followed blindly), at most `maxBytes` read (default 3 MB), a time limit. netFetch alone
 * checks nothing outside private local mode, so these reads go through here.
 */
export async function publicGet(
  target: string,
  o: { accept?: string; maxBytes?: number; /** Past maxBytes: stop reading and keep the start (instead of refusing). */ cut?: boolean; timeoutMs?: number; allowHttp?: boolean; lookup?: (host: string) => Promise<string[]>; fetch?: (url: string, init: RequestInit) => Promise<Response>; signal?: AbortSignal } = {},
): Promise<{ text: string; url: string }> {
  const max = o.maxBytes ?? 3_000_000;
  const signal = o.signal ? AbortSignal.any([o.signal, AbortSignal.timeout(o.timeoutMs ?? 20_000)]) : AbortSignal.timeout(o.timeoutMs ?? 20_000);
  const check = (u: string) => resolvePublicTarget(u, { what: 'page', ...(o.allowHttp ? { allowHttp: true } : {}), ...(o.lookup ? { lookup: o.lookup } : {}) });
  // T138: connect to the address that passed the check (no second lookup to rebind); `o.fetch` is a test seam.
  const send = (t: { url: URL; address: string }, i: RequestInit) => (o.fetch ? o.fetch(t.url.href, i) : pinnedFetch(t.url, t.address, i));
  let at = await check(target);
  let url = at.url;
  for (let hop = 0; ; hop++) {
    const res = await send(at, { redirect: 'manual', signal, headers: { accept: o.accept ?? '*/*' } });
    const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (location) {
      await res.body?.cancel().catch(() => {});
      if (hop >= 5) throw Object.assign(new Error('Too many redirects.'), { code: 'redirects' });
      at = await check(new URL(location, url).href);
      url = at.url;
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw Object.assign(new Error(`The page answered ${res.status}.`), { code: 'status', status: res.status });
    }
    const declared = Number(res.headers.get('content-length'));
    const tooLarge = () => Object.assign(new Error('The page is too large.'), { code: 'too-large' });
    if (!o.cut && Number.isFinite(declared) && declared > max) {
      await res.body?.cancel().catch(() => {});
      throw tooLarge();
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > max) {
          await reader.cancel().catch(() => {});
          if (!o.cut) throw tooLarge();
          chunks.push(value.subarray(0, value.byteLength - (size - max)));
          break;
        }
        chunks.push(value);
      }
    }
    return { text: Buffer.concat(chunks).toString('utf8'), url: url.href };
  }
}

const guardedGlobal = (input: string | URL | Request, init?: RequestInit): Promise<Response> => netFetch(input, init);

/** A WebSocket (Node's built-in client) after the same check. */
export function openWebSocket(url: string, opts?: unknown): WebSocket {
  checkOutbound(url);
  record({ target: url });
  return new WebSocket(url, opts as string[] | undefined);
}
