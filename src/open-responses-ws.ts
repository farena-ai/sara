// T149 (C33): the Open Responses WebSocket transport. `GET /v1/responses` with an upgrade, the same
// API key (Authorization: Bearer), CORS rule, rate limit and two-running limit as the HTTP route.
// The app sends `{"type": "response.create", ...the create body}`; she answers with the same events
// the SSE stream carries, one JSON message each, ending in response.completed or response.failed.
// A request that can't start gets one `{"type": "error", "status", "error": {...}}` message instead.
// One turn at a time per connection (later messages wait in a short queue). Responses made with
// `store: false` are kept on the connection only, so `previous_response_id` can continue them there;
// a failed continuation forgets the response it named, and a new connection never sees them.
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { AppContext } from './chat.ts';
import type { OpenAIDeps } from './openai-api.ts';
import { load, prepareTurn, runResponse, type ApiError, type Stored } from './open-responses.ts';
import { callerOf, otherAppsSettings, type Caller } from './other-apps.ts';
import { acceptWebSocket, refuseUpgrade, type WsConnection } from './ws.ts';

/** Waiting response.create messages per connection (beyond: an error event). */
const MAX_QUEUE = 4;
/** store:false responses kept per connection (oldest go first). */
const MAX_CACHED = 8;
/** A connection is closed after an hour (the app opens a new one). */
export const wsLimits = { maxAgeMs: 60 * 60_000, pingMs: 30_000 };

/** The HTTP route's CORS rule without the headers: no Origin, the same site, or an allowed browser app. */
function originAllowed(req: IncomingMessage, origins: string[]): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    if (new URL(origin).host === req.headers.host) return true;
  } catch {
    /* "null" */
  }
  return origins.includes(origin);
}

/** An upgrade at /v1/responses. */
export function responsesUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, deps: OpenAIDeps): void {
  if (deps.demo) return refuseUpgrade(socket, 404, 'Not Found');
  if (!originAllowed(req, otherAppsSettings(deps.app.settings.get()).origins)) return refuseUpgrade(socket, 403, 'Forbidden');
  const caller = callerOf(req, deps.auth);
  if (!caller) return refuseUpgrade(socket, 401, 'Unauthorized');
  if (deps.limiter.take(caller.id)) return refuseUpgrade(socket, 429, 'Too Many Requests');
  const conn = acceptWebSocket(req, socket, head);
  if (!conn) return;
  const header = req.headers['x-sara-conversation'];
  serve(conn, deps, caller, Array.isArray(header) ? header[0] : header);
}

function serve(conn: WsConnection, deps: OpenAIDeps, caller: Caller, convHeader: string | undefined): void {
  const cache = new Map<string, { app: AppContext; stored: Stored }>();
  const queue: string[] = [];
  let running = false;
  const send = (ev: Record<string, unknown>) => conn.send(JSON.stringify(ev));
  const sendError = (e: ApiError) => send({ type: 'error', status: e.status, error: { type: e.type, code: e.code, message: e.message, param: e.param ?? null } });
  const bad = (status: number, code: string, message: string, type = 'invalid_request_error') => sendError({ status, code, message, type });
  const ping = setInterval(() => conn.ping?.(), wsLimits.pingMs);
  const maxAge = setTimeout(() => conn.close(1000, 'Connection age limit reached; open a new one.'), wsLimits.maxAgeMs);
  ping.unref?.();
  maxAge.unref?.();
  conn.onClose = () => {
    clearInterval(ping);
    clearTimeout(maxAge);
    queue.length = 0;
    cache.clear();
  };

  const handle = async (raw: string): Promise<void> => {
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return bad(400, 'invalid_json', 'Each message must be one JSON object.');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return bad(400, 'invalid_json', 'Each message must be one JSON object.');
    const { type, stream: _stream, stream_options: _options, background: _background, ...create } = body as Record<string, unknown>;
    if (type !== 'response.create') return bad(400, 'unknown_event', `Send {"type": "response.create", ...}; "${String(type).slice(0, 40)}" is not an event this server takes.`);
    const wait = deps.limiter.take(caller.id);
    if (wait) return bad(429, 'rate_limit_exceeded', `Too many requests with this key. Try again in ${wait} seconds.`, 'rate_limit_exceeded');
    const prevId = typeof create.previous_response_id === 'string' ? create.previous_response_id : undefined;
    const forget = () => (prevId ? cache.delete(prevId) : undefined);
    const p = prepareTurn(deps, caller, create, convHeader, (app, id) => {
      const c = cache.get(id);
      if (c) return c.app === app ? c.stored : undefined;
      return load(app, caller, id);
    });
    if ('error' in p) {
      forget();
      return sendError(p.error);
    }
    if (!deps.limiter.begin(caller.id)) return bad(429, 'too_many_running', 'This key already has two replies running. Wait for one to finish.', 'rate_limit_exceeded');
    try {
      const r = await runResponse(p, send);
      if (!r.ok) return void forget();
      if (create.store === false) {
        cache.set(String(r.final.id), { app: p.app, stored: r.stored });
        while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string);
      }
    } finally {
      deps.limiter.end(caller.id);
    }
  };

  const pump = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      while (queue.length && conn.open) {
        try {
          await handle(queue.shift()!);
        } catch (err) {
          console.error(err);
          bad(500, 'server_error', 'Internal error.', 'server_error');
        }
      }
    } finally {
      running = false;
    }
  };

  conn.onMessage = (data) => {
    if (queue.length >= MAX_QUEUE) return bad(429, 'too_many_queued', `Up to ${MAX_QUEUE} requests can wait on one connection. Wait for the running one to finish.`, 'rate_limit_exceeded');
    queue.push(typeof data === 'string' ? data : data.toString('utf8'));
    void pump();
  };
}
