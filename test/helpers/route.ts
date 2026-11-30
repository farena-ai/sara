// T183 (D4): a real server on a test app, so a test asks a route what it does instead of matching the
// route's source text.
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { OwnerAuth } from '../../src/auth.ts';
import { createSaraServer } from '../../src/server.ts';
import { makeApp, ROOT, tempDir, type TestApp } from '../helpers.ts';

export interface RouteServer {
  app: TestApp;
  auth: OwnerAuth;
  dir: string;
  base: string;
  /** Calls /api<path> as the owner (token: false for no sign-in at all). */
  call: (path: string, init?: { method?: string; body?: unknown; token?: string | false; headers?: Record<string, string> }) => Promise<{ status: number; json: Record<string, unknown> }>;
}

/**
 * Starts the server on 127.0.0.1 (any free port); closed when the test ends. `mode`: 'member' serves a
 * household member's space (the token then signs in as that member), 'demo' the public demo.
 */
export async function routeServer(t: { after: (fn: () => void) => void }, o: { now?: Date; setup?: (app: TestApp) => void; server?: Record<string, unknown>; mode?: 'owner' | 'member' | 'demo' } = {}): Promise<RouteServer> {
  const { dir, cleanup } = tempDir();
  const clock = { now: o.now ?? new Date('2026-11-30T12:00:00Z') };
  const app = makeApp(dir, clock);
  app.settings.update({ disclosureAcceptedAt: clock.now.toISOString(), timeZone: 'UTC' } as never);
  o.setup?.(app);
  const auth = new OwnerAuth(dir, () => clock.now);
  const mode = o.mode === 'demo' ? { demo: true } : o.mode === 'member' ? { spaceId: 'm1', member: { record: () => ({ id: 'm1', name: 'Ana', status: 'active', limits: { voice: true, pictures: true } }), apps: () => [app], deleteSelf: async () => {} } } : {};
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), ...mode, ...o.server } as never);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    app.store.close();
    cleanup();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call: RouteServer['call'] = async (path, init = {}) => {
    const token = init.token === undefined ? auth.newToken : init.token;
    const r = await fetch(`${base}/api${path}`, {
      method: init.method ?? 'GET',
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json', ...init.headers },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
    const text = await r.text();
    let json: Record<string, unknown> = {};
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      json = { text };
    }
    return { status: r.status, json };
  };
  return { app, auth, dir, base, call };
}
