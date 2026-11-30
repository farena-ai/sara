// G11 (docs/ROADMAP_AFTER_3.42.md): web search on a fresh install, on this computer. Where Podman or
// Docker is installed and running, "Set up search on this computer" downloads one pinned SearXNG
// image (after one consent) and runs it as `sara-searxng`, published on 127.0.0.1 only, so nothing
// on the network can reach it. Its settings file (JSON answers on, the rate limiter off, its own
// secret) lives in Sara's data folder. When SearXNG answers a test search, web search is set to it.
// Nothing here runs before the owner presses the button; without an engine the page offers a key.
// Every command is an argv array spawned without a shell.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { checkImage, ENGINE_LABEL, ENGINES, type Engine } from './container.ts';
import { netFetch } from './net-guard.ts';
import type { SettingsStore } from './settings.ts';

/** Pinned (never `latest`): the build from 2026-11-21. A newer one is a deliberate change here. */
export const SEARXNG_IMAGE = 'docker.io/searxng/searxng:2026.11.21-c6ee3e9fd';
export const SEARXNG_NAME = 'sara-searxng';
/** The first free one of these is used (SearXNG's own port 8080 inside the container). */
export const SEARXNG_PORTS: readonly number[] = [8888, 8889, 8890, 8891, 8892, 8893, 8894, 8895, 8896, 8897];
/** The image is about 200 MB; a slow line gets ten minutes. */
const PULL_MS = 10 * 60_000;
const READY_MS = 90_000;

export interface ExecResult {
  status: number | null;
  stdout: string;
  stderr: string;
}
export type Exec = (exe: string, args: string[], timeoutMs: number) => Promise<ExecResult>;

const spawnExec: Exec = (exe, args, timeoutMs) =>
  new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let child;
    try {
      child = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs });
    } catch {
      return resolve({ status: null, stdout: '', stderr: '' });
    }
    child.stdout.on('data', (d: Buffer) => (stdout = (stdout + d.toString()).slice(-20_000)));
    child.stderr.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-20_000)));
    child.on('error', () => resolve({ status: null, stdout, stderr }));
    child.on('close', (code) => resolve({ status: code, stdout, stderr }));
  });

const portFree = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const s = createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });

/** Swappable in tests (a fake docker binary, a fake clock for the wait). */
export const localSearchDeps = {
  exec: spawnExec,
  exes: {} as Partial<Record<Engine, string>>,
  portFree,
  fetch: (url: string, signal: AbortSignal): Promise<Response> => netFetch(url, { headers: { accept: 'application/json' }, signal }),
  sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
};

export interface EngineFound {
  engine: Engine;
  exe: string;
}
export interface EngineLook {
  found?: EngineFound;
  /** Why each engine can't be used, in plain words (shown when none works). */
  tried: { engine: Engine; why: string }[];
}

/** Podman first, then Docker: the CLI answers and its service runs. Nothing is installed or started. */
export async function findEngine(): Promise<EngineLook> {
  const tried: EngineLook['tried'] = [];
  for (const engine of ENGINES) {
    const exe = localSearchDeps.exes[engine] ?? engine;
    const v = await localSearchDeps.exec(exe, engine === 'podman' ? ['version', '--format', '{{.Client.Version}}'] : ['version', '--format', '{{.Server.Version}}'], 10_000);
    if (v.status === 0) return { found: { engine, exe }, tried };
    tried.push({ engine, why: v.status === null ? 'missing' : 'stopped' });
  }
  return { tried };
}

export type ContainerState = 'running' | 'stopped' | 'none';
export async function containerState(e: EngineFound): Promise<ContainerState> {
  const r = await localSearchDeps.exec(e.exe, ['container', 'inspect', '--format', '{{.State.Running}}', SEARXNG_NAME], 10_000);
  if (r.status !== 0) return 'none';
  return /true/.test(r.stdout) ? 'running' : 'stopped';
}

/** SearXNG's settings: the defaults, plus JSON answers (Sara reads those), no limiter, its own secret. */
export function searxngSettings(secret: string): string {
  return [
    '# Written by the app for its local search. Safe to edit; "Set up search on this computer" keeps the secret.',
    'use_default_settings: true',
    'server:',
    `  secret_key: "${secret}"`,
    '  limiter: false',
    '  image_proxy: false',
    'search:',
    '  safe_search: 0',
    '  formats:',
    '    - html',
    '    - json',
    '',
  ].join('\n');
}

/** Writes (or keeps) <data>/searxng/settings.yml; returns the folder. */
export function writeSearxngConfig(dataDir: string): string {
  const dir = join(dataDir, 'searxng');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'settings.yml');
  const old = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const secret = /secret_key:\s*"([a-f0-9]{32,})"/.exec(old)?.[1] ?? randomBytes(32).toString('hex');
  writeFileSync(file, searxngSettings(secret));
  return dir;
}

/** The `run` argv: detached, restarts with the engine, published on 127.0.0.1 only, few capabilities. */
export function searxngRunArgv(o: { port: number; configDir: string; image?: string }): string[] {
  const image = checkImage(o.image ?? SEARXNG_IMAGE);
  if (!Number.isInteger(o.port) || o.port < 1024 || o.port > 65535) throw new Error('Bad port.');
  if (/[,"\0\r\n]/.test(o.configDir)) throw new Error('The data folder path has a comma or quote in it.');
  return [
    'run', '-d', '--name', SEARXNG_NAME,
    '--restart', 'unless-stopped',
    '--publish', `127.0.0.1:${o.port}:8080`,
    '--mount', `type=bind,source=${o.configDir},target=/etc/searxng`,
    '--cap-drop', 'ALL', '--cap-add', 'CHOWN', '--cap-add', 'SETGID', '--cap-add', 'SETUID',
    '--security-opt', 'no-new-privileges',
    '--pids-limit', '256', '--memory', '1g',
    '--label', 'app.purpose=web-search',
    image,
  ];
}

export const localUrl = (port: number) => `http://127.0.0.1:${port}`;

/** The local one's port, read from a saved URL like http://127.0.0.1:8888/. */
export function portOf(url: string | undefined): number | undefined {
  try {
    const u = new URL(String(url));
    return u.hostname === '127.0.0.1' && u.port ? Number(u.port) : undefined;
  } catch {
    return undefined;
  }
}

export type SetupStep = 'pull' | 'start' | 'wait' | 'done' | 'failed';
export interface SetupJob {
  step: SetupStep;
  engine: Engine;
  port: number;
  /** failed: which step and the engine's own words (last lines). */
  failedAt?: Exclude<SetupStep, 'done' | 'failed'>;
  detail?: string;
  startedAt: number;
}

let job: SetupJob | undefined;
export const setupJob = (): SetupJob | undefined => job;
/** Tests only. */
export function resetSetupJob(): void {
  job = undefined;
}

const lastLines = (s: string) => s.trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 300);

/** Answers a real JSON search (SearXNG answers `/healthz` before its engines are loaded). */
export async function searxngAnswers(url: string, signal: AbortSignal): Promise<boolean> {
  try {
    const res = await localSearchDeps.fetch(`${url}/search?q=test&format=json`, signal);
    if (!res.ok) return false;
    const body = (await res.json()) as { results?: unknown };
    return Array.isArray(body.results);
  } catch {
    return false;
  }
}

async function pickPort(saved: number | undefined): Promise<number> {
  if (saved && SEARXNG_PORTS.includes(saved) && (await localSearchDeps.portFree(saved))) return saved;
  for (const p of SEARXNG_PORTS) if (await localSearchDeps.portFree(p)) return p;
  throw new Error('no-port');
}

/**
 * Starts the setup in the background (the pull can take minutes); `setupJob()` tells the page how far
 * it got. On success, web search is set to it (`search.local` marks it as the one Sara runs).
 */
export async function startLocalSearch(o: { engine: EngineFound; dataDir: string; settings: SettingsStore }): Promise<SetupJob> {
  if (job && job.step !== 'done' && job.step !== 'failed') return job;
  const port = await pickPort(portOf(o.settings.get().search?.url));
  const j: SetupJob = { step: 'pull', engine: o.engine.engine, port, startedAt: Date.now() };
  job = j;
  void (async () => {
    const fail = (at: SetupJob['failedAt'], detail: string) => Object.assign(j, { step: 'failed', failedAt: at, detail });
    const { exe } = o.engine;
    const pulled = await localSearchDeps.exec(exe, ['pull', SEARXNG_IMAGE], PULL_MS);
    if (pulled.status !== 0) return fail('pull', lastLines(pulled.stderr || pulled.stdout));
    j.step = 'start';
    const configDir = writeSearxngConfig(o.dataDir);
    await localSearchDeps.exec(exe, ['rm', '-f', SEARXNG_NAME], 30_000);
    const ran = await localSearchDeps.exec(exe, searxngRunArgv({ port, configDir }), 60_000);
    if (ran.status !== 0) return fail('start', lastLines(ran.stderr || ran.stdout));
    j.step = 'wait';
    const url = localUrl(port);
    const until = Date.now() + READY_MS;
    for (;;) {
      if (await searxngAnswers(url, AbortSignal.timeout(10_000))) break;
      if (Date.now() > until) {
        const logs = await localSearchDeps.exec(exe, ['logs', '--tail', '5', SEARXNG_NAME], 10_000);
        return fail('wait', lastLines(logs.stderr || logs.stdout));
      }
      await localSearchDeps.sleep(1000);
    }
    o.settings.update({ search: { provider: 'searxng', url: `${url}/`, local: true } });
    j.step = 'done';
  })().catch((err: unknown) => Object.assign(j, { step: 'failed', failedAt: j.step === 'pull' || j.step === 'start' ? j.step : 'wait', detail: String((err as Error)?.message ?? err).slice(0, 300) }));
  return j;
}

/** Removes the container; web search turns off when it was the one in use. */
export async function removeLocalSearch(o: { engine?: EngineFound; settings: SettingsStore }): Promise<void> {
  if (o.engine) await localSearchDeps.exec(o.engine.exe, ['rm', '-f', SEARXNG_NAME], 30_000);
  if (o.settings.get().search?.local) o.settings.update({ search: undefined });
  job = undefined;
}

/** What the consent says, in the page's words (the page translates the fixed parts). */
export function consentFacts(e: EngineFound, port: number) {
  return { engine: ENGINE_LABEL[e.engine], image: SEARXNG_IMAGE, address: `127.0.0.1:${port}`, sizeMb: 200 };
}
