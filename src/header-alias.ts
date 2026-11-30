// T128 (docs/ops/NOETREL_IDS.md): request headers under the product's new name. A client may send
// `x-noetrel-<name>` instead of `x-sara-<name>` (companion, conversation, history, device, wake-*,
// token, hub, business-session …). At the door of each server every x-noetrel-* header is moved
// onto its x-sara-* twin, so every reader keeps reading x-sara-* and nothing behind the door sees
// two values for one header.
//
// Unlike the environment (where NOETREL_X wins), an x-sara-* header that is already there wins:
// the things that set headers for us (a reverse proxy written by `sara access`, a companion's own
// Tailscale door) set the old names, and a client must never override them with the new one.
// x-noetrel-proxy is never taken: the proxy secret is only ever sent by our own proxy setups.
// Sara keeps SENDING x-sara-* (apps, the extension and hub peers on older versions read only those).
import type { IncomingHttpHeaders } from 'node:http';

export const NEW_HEADER = 'x-noetrel-';
export const OLD_HEADER = 'x-sara-';
/** Headers only our own infrastructure sets: the new name is dropped, never copied. */
const NOT_ALIASED = new Set(['x-noetrel-proxy']);

/** Moves every x-noetrel-* header onto x-sara-* in place (Node lower-cases header names). */
export function aliasHeaders(req: { headers: IncomingHttpHeaders }): void {
  const h = req.headers;
  for (const key of Object.keys(h)) {
    if (!key.startsWith(NEW_HEADER)) continue;
    const value = h[key];
    delete h[key];
    if (key.length === NEW_HEADER.length || NOT_ALIASED.has(key) || value === undefined) continue;
    const old = OLD_HEADER + key.slice(NEW_HEADER.length);
    if (h[old] === undefined) h[old] = value;
  }
}

/** A header's old and new names, for CORS lists: `bothNames('x-sara-companion')`. */
export const bothNames = (oldName: string): string[] => [oldName, NEW_HEADER + oldName.slice(OLD_HEADER.length)];
