// T157 (roadmap B2): connected accounts for the tool eval, all of them fake and local.
//
// Many tools only show when an account is connected (src/tools/*.ts `isAvailable`): Gmail and Google
// Calendar, another mailbox (mail_*), GitHub, Home Assistant, a paired computer (pc_*). A fresh
// install has none, so `scripts/eval-tools.ts` never measured them. With `--accounts` the throwaway
// Sara gets:
//   - a Google sign-in (Gmail + Calendar scopes) whose API address is the eval's own stand-in server
//     (SARA_GOOGLE_API_BASE), so nothing reaches Google;
//   - an IMAP mailbox on 127.0.0.1 at a closed port (nothing answers; mail_* tools show);
//   - a GitHub token that is not a token (GitHub tools show; no repository is watched, so nothing calls GitHub);
//   - Home Assistant at the stand-in server;
//   - a computer paired over the real hands channel (a WebSocket "app" that says hello and never runs anything).
// No tool runs in the eval (every model answer is "ok" to Sara), so none of these is ever used.
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GOOGLE_CLIENT_VAULT, GOOGLE_SCOPES, GOOGLE_TOKEN_VAULT } from '../src/google.ts';
import { CU1_OPS } from '../src/hands.ts';
import { CU5_OPS, CU6_OPS } from '../src/hands-desktop.ts';
import { ACCOUNTS_VAULT, imapPasswordVault } from '../src/mail/accounts.ts';
import { GITHUB_VAULT } from '../src/tools/coding.ts';
import { HOME_VAULT } from '../src/tools/home.ts';
import { Vault } from '../src/vault.ts';
import { connectWebSocket, type WsConnection } from '../src/ws.ts';

/** A port on 127.0.0.1 that nothing listens on (taken and let go). */
export async function closedPort(): Promise<number> {
  return new Promise((ok) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as AddressInfo).port;
      s.close(() => ok(p));
    });
  });
}

/** What the fake install has connected (the report names it). */
export const FAKE_ACCOUNTS = ['Gmail and Google Calendar', 'another mailbox (IMAP)', 'GitHub', 'Home Assistant', 'a paired computer (browser and desktop)'] as const;

/**
 * Writes the fake sign-ins into a data folder before Sara starts there. `standIn` is the eval's own
 * server (http://127.0.0.1:<port>); returns the environment Sara must start with.
 */
export async function fakeAccounts(dataDir: string, standIn: string): Promise<Record<string, string>> {
  const vault = new Vault(dataDir);
  vault.set(GOOGLE_CLIENT_VAULT, JSON.stringify({ clientId: 'eval.apps.googleusercontent.com', clientSecret: 'eval-not-a-secret' }));
  vault.set(GOOGLE_TOKEN_VAULT, JSON.stringify({ access: 'eval', refresh: 'eval', expiresAt: Date.now() + 365 * 86_400_000, email: 'alex@example.com', scopes: GOOGLE_SCOPES.join(' ') }));
  const imap = await closedPort();
  vault.set(ACCOUNTS_VAULT, JSON.stringify([{ id: 'imap-eval', kind: 'imap', provider: 'fastmail', address: 'alex@example.org', label: 'Work', addedAt: new Date().toISOString(), calendar: false, imap: { user: 'alex@example.org', imap: { host: '127.0.0.1', port: imap }, smtp: { host: '127.0.0.1', port: imap }, copySent: true, loopback: true } }]));
  vault.set(imapPasswordVault('imap-eval'), 'eval-not-a-password');
  vault.set(GITHUB_VAULT, 'eval-not-a-token');
  vault.set(HOME_VAULT, 'eval-not-a-token');
  const file = join(dataDir, 'settings.json');
  const settings = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  writeFileSync(file, JSON.stringify({ ...settings, home: { url: standIn } }));
  return { SARA_GOOGLE_API_BASE: standIn };
}

/** Pairs a fake computer over the real hands channel; it stays connected until closed. */
export async function pairFakeComputer(base: string, token: string): Promise<WsConnection> {
  const r = await fetch(`${base}/api/hands/pair`, { method: 'POST', headers: { authorization: `Bearer ${token}`, origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Alex Desktop' }) });
  const j = (await r.json().catch(() => ({}))) as { token?: string; error?: string };
  if (!r.ok || !j.token) throw new Error(`pairing the fake computer: ${r.status} ${j.error ?? ''}`);
  const ws = await connectWebSocket(`${base.replace(/^http/, 'ws')}/api/hands`, { headers: { Authorization: `Bearer ${j.token}` } });
  ws.send(JSON.stringify({ t: 'hello', v: 1, app: 'Noetrel for Windows', os: 'Windows 11', computer: 'Alex Desktop', browser: 'Chrome', optIn: { browser: true, desktop: true }, ops: [...CU1_OPS, ...CU5_OPS, ...CU6_OPS] }));
  return ws;
}
