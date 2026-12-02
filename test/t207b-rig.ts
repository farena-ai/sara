// T207 B: the shared rig for the shipping tests (test/t207b-*.test.ts). A temp data folder with one
// project ("shop", a real git repository whose origin is github.com/alex/shop but pushes to a local
// bare repository), the owner's server on a random local port, a fake GitHub behind net-guard's
// transport (no network), a stand-in SSH server, recorded pushes, a fake clock and the scripted model.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { setNetTransport, setPrivateLocal } from '../src/net-guard.ts';
import { createSaraServer } from '../src/server.ts';
import { shipDeps } from '../src/shipping/common.ts';
import { resetShippingTick } from '../src/shipping/tick.ts';
import { uptimeDeps } from '../src/shipping/uptime.ts';
import { GITHUB_VAULT } from '../src/tools/coding.ts';
import { makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

export const START = new Date('2026-12-02T15:00:00Z');

export function gitIn(dir: string, ...args: string[]): string {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/** A fake GitHub: answers by path, records every request (method, path, body). */
export class FakeGitHub {
  runs: { id: number; name: string; conclusion: string | null; html_url: string; run_number: number }[] = [];
  jobs: Record<number, { id: number; name: string; conclusion: string; steps?: { name: string; conclusion: string }[] }[]> = {};
  logs: Record<number, string> = {};
  requests: { method: string; path: string; body?: unknown }[] = [];
  releases: { tag_name: string; name: string; body: string }[] = [];
  fetch = (async (u: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(u instanceof Request ? u.url : u));
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    this.requests.push({ method, path: url.pathname + url.search, ...(body ? { body } : {}) });
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
    if (url.hostname !== 'api.github.com') return new Response('not here', { status: 404 });
    let m: RegExpExecArray | null;
    if (/\/actions\/runs$/.test(url.pathname)) return json({ workflow_runs: this.runs });
    if ((m = /\/actions\/runs\/(\d+)\/jobs$/.exec(url.pathname))) return json({ jobs: this.jobs[Number(m[1])] ?? [] });
    if ((m = /\/actions\/jobs\/(\d+)\/logs$/.exec(url.pathname))) return new Response(this.logs[Number(m[1])] ?? '', { status: 200, headers: { 'content-type': 'text/plain' } });
    if (/\/releases$/.test(url.pathname) && method === 'POST') {
      this.releases.push(body);
      return json({ html_url: `https://github.com/alex/shop/releases/tag/${body.tag_name}` }, 201);
    }
    return json({ message: 'Not Found' }, 404);
  }) as typeof fetch;
}

/** A stand-in for the SSH manager: one server, every command recorded, answers scripted. */
export class FakeSshManager {
  servers = [{ id: 'web1', name: 'web box', host: 'web.example.com', port: 22, user: 'alex', fingerprint: 'SHA256:x', createdAt: START.toISOString(), auth: 'key' as const }];
  commands: { server: string; command: string }[] = [];
  /** What a command answers (first matching key wins); anything else: exit 0, no output. */
  answers: { match: RegExp; code: number; stdout?: string; stderr?: string }[] = [];
  find(ref: string) {
    return this.servers.find((s) => s.id === ref || s.name.toLowerCase() === String(ref).toLowerCase());
  }
  list() {
    return this.servers;
  }
  async exec(id: string, command: string) {
    if (!this.find(id)) throw new Error('no such server');
    this.commands.push({ server: id, command });
    const a = this.answers.find((x) => x.match.test(command));
    return { code: a ? a.code : 0, stdout: a?.stdout ?? `ran ${command}\n`, stderr: a?.stderr ?? '' };
  }
}

export interface Rig {
  app: TestApp;
  clock: { now: Date };
  dir: string;
  ws: string;
  wsDir: string;
  bare: string;
  gh: FakeGitHub;
  ssh: FakeSshManager;
  pushes: { title: string; text: string }[];
  api: (method: string, path: string, body?: unknown) => Promise<{ status: number; json: Record<string, any> }>;
  /** Waits for a condition (a turn or an approved run finishing). */
  until: <T>(f: () => T | undefined | false | null | Promise<T | undefined | false | null>, ms?: number) => Promise<T>;
  /** The newest waiting approval in a conversation, answered. */
  decide: (conversationId: string, yes: boolean) => void;
}

export async function rig(t: TestContext, o: { mode?: 'owner' | 'member' | 'demo'; github?: boolean; git?: boolean } = {}): Promise<Rig> {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date(START) };
  const app = makeApp(dir, clock);
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'https://api.example.com/v1' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: START.toISOString() } as never);
  const pushes: Rig['pushes'] = [];
  app.push = { notifyOwner: async (title: string, txt: string) => void pushes.push({ title, text: txt }) } as never;
  const ssh = new FakeSshManager();
  app.ssh = ssh as never;
  const gh = new FakeGitHub();
  setNetTransport(gh.fetch);
  if (o.github !== false) app.vault.set(GITHUB_VAULT, 'ghp_testtoken');
  const ws = 'shop';
  const wsDir = join(dir, 'workspaces', ws);
  const bare = join(dir, 'remote.git');
  mkdirSync(wsDir, { recursive: true });
  if (o.git !== false) {
    gitIn(dir, 'init', '-q', '--bare', bare);
    gitIn(wsDir, 'init', '-q', '-b', 'main');
    gitIn(wsDir, 'config', 'user.email', 'alex@example.com');
    gitIn(wsDir, 'config', 'user.name', 'Alex');
    gitIn(wsDir, 'config', 'commit.gpgsign', 'false');
    gitIn(wsDir, 'config', 'tag.gpgsign', 'false');
    writeFileSync(join(wsDir, 'package.json'), `${JSON.stringify({ name: 'shop', version: '1.0.0', scripts: { test: 'node --test' } }, null, 2)}\n`);
    writeFileSync(join(wsDir, 'package-lock.json'), '{"lockfileVersion": 3, "packages": {}}\n');
    writeFileSync(join(wsDir, '.gitignore'), '.gitconfig\n');
    gitIn(wsDir, 'add', '-A');
    gitIn(wsDir, 'commit', '-q', '-m', 'First version');
    gitIn(wsDir, 'tag', 'v1.0.0');
    gitIn(wsDir, 'remote', 'add', 'origin', 'https://github.com/alex/shop.git');
    gitIn(wsDir, 'config', 'remote.origin.pushurl', bare);
  }
  const auth = new OwnerAuth(dir, () => clock.now);
  const token = auth.newToken!;
  const member = o.mode === 'member' ? { spaceId: 'm1', member: { record: () => ({ id: 'm1', name: 'Alex' }), apps: () => [app], deleteSelf: async () => {} } } : {};
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web'), info: { version: '0.0.0', revision: null, startedAt: START.toISOString() }, ...(o.mode === 'demo' ? { demo: true } : {}), ...member } as never);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const saved = { run: shipDeps.run, has: shipDeps.has, get: uptimeDeps.get };
  t.after(async () => {
    // A card nobody answered would keep its 10-minute timer (and the test process) alive.
    for (const conv of app.approvals.pendingByConversation().keys()) for (const id of app.approvals.pendingFor(conv)) app.approvals.decide(id, false);
    await new Promise((r) => setTimeout(r, 50));
    shipDeps.run = saved.run;
    shipDeps.has = saved.has;
    uptimeDeps.get = saved.get;
    setNetTransport(undefined);
    setPrivateLocal(false);
    resetShippingTick(app);
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    app.store.close();
    cleanup();
  });
  const api: Rig['api'] = async (method, path, body) => {
    const res = await fetch(`${base}/api${path}`, { method, headers: { Origin: base, authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const raw = await res.text();
    let json: Record<string, any> = {};
    try {
      json = JSON.parse(raw);
    } catch {
      /* not JSON */
    }
    return { status: res.status, json };
  };
  const until: Rig['until'] = async (f, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await f();
      if (v) return v;
      if (Date.now() > end) throw new Error('timed out waiting');
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const decide: Rig['decide'] = (conversationId, yes) => {
    const id = app.approvals.pendingFor(conversationId).at(-1);
    if (!id) throw new Error('no approval waiting');
    app.approvals.decide(id, yes);
  };
  return { app, clock, dir, ws, wsDir, bare, gh, ssh, pushes, api, until, decide };
}

/** The shipping notices in a conversation (meta.ship), oldest first. */
export function shipNotices(app: TestApp, conversationId: string) {
  return app.store.messages(conversationId).filter((m) => m.role === 'notice' && m.content.startsWith('ship:')).map((m) => ({ text: m.content.slice(5), ship: (m.meta as { ship: Record<string, unknown> }).ship }));
}
