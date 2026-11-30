// T143: WebSocket upgrades through a preview (hot reload of Vite, Next, webpack dev servers).
// T179: EventSource streams (webpack-hot-middleware) go through src/preview.ts's normal requests
// under the same rules: the same count per preview, the port re-checked before a stream starts,
// closed with the preview, and no idle time-out while the dev server keeps it open.
//
// The same rules as the preview's HTTP requests (src/preview.ts):
// - Authorised by the preview token in the address only, and only from the sandboxed app itself
//   (its pages have an opaque origin, so their sockets carry `Origin: null`) or from no page at all.
//   A socket opened by any web site, Sara's own page included, is refused.
// - Only to 127.0.0.1 and the one port the preview is bound to, re-checked with the operating
//   system before connecting: never another local service, never a relay to an address in the
//   request (the target is a plain path, the Host header is ignored).
// - The handshake is rebuilt, not passed through: no cookies, no authorization, no forwarding
//   headers go to the app; only the WebSocket headers come back (no Set-Cookie).
// - Sockets close with the preview (stopped, replaced, expired, or its job ended).
import type { IncomingHttpHeaders } from 'node:http';
import { connect, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';

/** Request headers passed to the app in the handshake (besides the fixed ones). */
const WS_FORWARD = ['sec-websocket-key', 'sec-websocket-version', 'sec-websocket-protocol', 'sec-websocket-extensions', 'user-agent'];
/** Handshake response headers passed back from the app. */
const WS_BACK = new Set(['sec-websocket-accept', 'sec-websocket-protocol', 'sec-websocket-extensions']);
/** Largest handshake response read from the app. */
const MAX_HEAD = 16 * 1024;
/** How long the app may take to answer the handshake. */
const HANDSHAKE_MS = 10_000;
/** Open sockets per preview (a dev server needs one or two). */
export const MAX_PREVIEW_SOCKETS = 16;

export function refusePreviewUpgrade(socket: Duplex, status: number, text: string): void {
  if (socket.destroyed) return;
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/**
 * May a socket with these headers reach a preview? Only the sandboxed app (`Origin: null`) or a
 * client that isn't a web page (no Origin). Sara's own page and every other site are refused.
 */
export function previewSocketAllowed(h: IncomingHttpHeaders): boolean {
  const o = h.origin;
  if (o === undefined) return true;
  return o === 'null';
}

/** The handshake sent to the app, or undefined when the client's isn't a valid WebSocket one. */
export function upgradeRequest(h: IncomingHttpHeaders, port: number, path: string): string | undefined {
  if (String(h.upgrade ?? '').toLowerCase() !== 'websocket') return undefined;
  const key = h['sec-websocket-key'];
  if (typeof key !== 'string' || !/^[A-Za-z0-9+/]{22}==$/.test(key)) return undefined;
  // The app sees a plain local socket from its own page (dev servers check the origin).
  const lines = [`GET ${path} HTTP/1.1`, `Host: 127.0.0.1:${port}`, 'Connection: Upgrade', 'Upgrade: websocket', `Origin: http://127.0.0.1:${port}`];
  for (const k of WS_FORWARD) {
    const v = h[k];
    if (v === undefined) continue;
    const value = Array.isArray(v) ? v.join(', ') : String(v);
    if (/[\r\n\x00]/.test(value)) return undefined;
    lines.push(`${k}: ${value.slice(0, 2000)}`);
  }
  return `${lines.join('\r\n')}\r\n\r\n`;
}

/**
 * Connects to the app on 127.0.0.1:`port`, does the handshake and, when the app accepts (101),
 * joins the two sockets. `track` gets the app's socket once it is joined.
 */
export function joinUpgrade(client: Duplex, head: Buffer, port: number, request: string, track: (app: Socket) => void): void {
  const app = connect({ host: '127.0.0.1', port });
  let buf = Buffer.alloc(0);
  let joined = false;
  let failed = false;
  const fail = (status: number, text: string) => {
    if (failed || joined) return;
    failed = true;
    app.destroy();
    refusePreviewUpgrade(client, status, text);
  };
  const timer = setTimeout(() => fail(504, 'Gateway Timeout'), HANDSHAKE_MS);
  timer.unref();
  client.on('close', () => app.destroy());
  app.on('error', (err) => {
    clearTimeout(timer);
    if (joined) client.destroy();
    else fail(502, 'Bad Gateway');
  });
  app.on('close', () => {
    clearTimeout(timer);
    if (joined) client.destroy();
    else fail(502, 'Bad Gateway');
  });
  app.on('connect', () => app.write(request));
  const onData = (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    const end = buf.indexOf('\r\n\r\n');
    if (end < 0) {
      if (buf.length > MAX_HEAD) fail(502, 'Bad Gateway');
      return;
    }
    app.off('data', onData);
    clearTimeout(timer);
    const lines = buf.subarray(0, end).toString('latin1').split('\r\n');
    const rest = buf.subarray(end + 4);
    if (!/^HTTP\/1\.1 101 /.test(lines[0] ?? '')) return fail(502, 'Bad Gateway');
    const back: string[] = ['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade'];
    for (const line of lines.slice(1)) {
      const i = line.indexOf(':');
      if (i <= 0) continue;
      const k = line.slice(0, i).trim().toLowerCase();
      if (WS_BACK.has(k)) back.push(`${k}: ${line.slice(i + 1).trim()}`);
    }
    if (client.destroyed) return void app.destroy();
    joined = true;
    client.write(`${back.join('\r\n')}\r\n\r\n`);
    if (rest.length) client.write(rest);
    if (head.length) app.write(head);
    app.pipe(client);
    client.pipe(app);
    track(app);
  };
  app.on('data', onData);
}

/**
 * A small script put into preview pages: a dev server's hot-reload client opens its socket at a
 * root path ("ws://host/?token=…", "/_next/webpack-hmr", "/ws"), which would miss the preview's
 * sub-path. Sockets to the page's own host are put under the preview; others are left alone.
 * T179: the same for EventSource streams (webpack-hot-middleware's "/__webpack_hmr"), which stay
 * http(s). It runs inside the sandboxed page, with nothing the app's own scripts don't have.
 */
export function socketShim(base: string): string {
  return `<script>(()=>{const b=${JSON.stringify(base)},f=(u,s)=>{try{const x=new URL(String(u),location.href);if(x.host===location.host&&!x.pathname.startsWith(b))x.pathname=b+x.pathname.slice(1);if(s){if(x.protocol==='http:')x.protocol='ws:';else if(x.protocol==='https:')x.protocol='wss:'}return x.href}catch{return u}},W=window.WebSocket,E=window.EventSource;if(W&&!W.__preview){class P extends W{constructor(u,p){if(p===undefined)super(f(u,1));else super(f(u,1),p)}}P.__preview=1;window.WebSocket=P}if(E&&!E.__preview){class Q extends E{constructor(u,o){if(o===undefined)super(f(u,0));else super(f(u,0),o)}}Q.__preview=1;window.EventSource=Q}})()</script>`;
}

/** T179: a request for an EventSource stream (hot reload over server-sent events). */
export const wantsEventStream = (h: IncomingHttpHeaders, method: string): boolean => method === 'GET' && /text\/event-stream/i.test(String(h.accept ?? ''));
