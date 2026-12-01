// T190 (D4): ask the server what it does with a route family (an app's device code, the audit trail)
// instead of reading the DEVICE_TOKEN_DENIED / AUDITED lists out of src/server.ts as text.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuditTrail, auditTrail, setAuditTrail } from '../../src/audit-trail.ts';
import type { RouteServer } from './route.ts';

/** Calls /api<path> as an app signed in with a device code. */
export async function asDevice(srv: RouteServer, path: string, init: { method?: string; body?: unknown; kind?: 'api' | 'home-assistant' | 'extension' } = {}): Promise<{ status: number; json: Record<string, unknown> }> {
  const { token } = srv.auth.createDeviceToken('Test app', init.kind);
  return srv.call(path, { method: init.method, body: init.body, token });
}

/** True when the server refuses the route to device-code apps with the sign-in-settings answer. */
export async function deviceRefused(srv: RouteServer, path: string, method = 'GET', body?: unknown): Promise<boolean> {
  const r = await asDevice(srv, path, { method, body });
  return r.status === 403 && /device code/.test(String(r.json.error ?? r.json.message ?? JSON.stringify(r.json)));
}

/** Runs `fn` with a fresh audit trail and returns the actions it wrote (oldest first). */
export async function auditedBy<T>(fn: () => Promise<T>): Promise<{ result: T; actions: string[] }> {
  const dir = mkdtempSync(join(tmpdir(), 'sara-audit-'));
  const before = auditTrail();
  const trail = new AuditTrail(dir, { key: () => 'k' });
  setAuditTrail(trail);
  try {
    const result = await fn();
    // The row is written on the response's 'finish'; give it a tick.
    await new Promise((r) => setTimeout(r, 40));
    return { result, actions: trail.list({}).map((r) => r.action).reverse() };
  } finally {
    setAuditTrail(before);
    rmSync(dir, { recursive: true, force: true });
  }
}
