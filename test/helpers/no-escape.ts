// T195 (D4): "this code never reaches the network / runs a program / writes a file / starts a watcher" checked
// by running the code with those doors trapped, instead of reading the module's source for fetch( or spawn( as
// text. Built-in modules are patched and then synced into their ESM named exports (syncBuiltinESMExports), so
// `import { spawn } from 'node:child_process'` in the code under test sees the trap too.
import childProcess from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import tls from 'node:tls';

export interface Escapes {
  /** Network attempts: fetch, http(s) requests, sockets, WebSocket (loopback ones only without allowLoopback). */
  network: string[];
  /** Programs started (child_process). */
  processes: string[];
  /** Files written, appended, renamed or removed (only when `files` is asked for). */
  writes: string[];
  /** File watchers started (fs.watch / fs.watchFile). */
  watchers: string[];
}

type Fn = (...a: unknown[]) => unknown;
const LOOPBACK = /^(127\.\d+\.\d+\.\d+|localhost|::1|\[::1\])$/i;

/** The host a fetch / http.request / net.connect call aims at, when it can be told. */
function hostOf(kind: 'fetch' | 'http' | 'net', a: unknown[]): string | undefined {
  try {
    const first = a[0];
    if (kind === 'fetch') return new URL(first instanceof URL ? first.href : typeof first === 'string' ? first : String((first as { url?: string }).url)).hostname;
    if (typeof first === 'string' || first instanceof URL) return new URL(String(first)).hostname;
    if (first && typeof first === 'object') return String((first as { host?: string; hostname?: string }).hostname ?? (first as { host?: string }).host ?? 'localhost');
    if (typeof first === 'number') return typeof a[1] === 'string' ? a[1] : 'localhost';
  } catch {
    /* fall through */
  }
  return undefined;
}

/**
 * Runs `fn` with every way out trapped: each attempt is recorded and refused (it throws), so the code under
 * test can't actually reach anything. `files: true` also traps file writes (leave it off when the code
 * legitimately keeps a database or a settings file). `allowLoopback: true` lets calls to 127.0.0.1 through
 * (a test asking its own test server), so only what would leave this computer is caught.
 */
export async function escapesOf(fn: () => unknown, o: { files?: boolean; allowLoopback?: boolean } = {}): Promise<Escapes> {
  const out: Escapes = { network: [], processes: [], writes: [], watchers: [] };
  const refuse = (list: string[], what: string): never => {
    list.push(what);
    throw new Error(`blocked in test: ${what}`);
  };
  const net0 = (kind: 'http' | 'net', what: string) => (orig: Fn): Fn => function (this: unknown, ...a: unknown[]) {
    const host = hostOf(kind, a);
    if (o.allowLoopback && host && LOOPBACK.test(host)) return orig.apply(this, a);
    return refuse(out.network, `${what} ${host ?? '?'}`);
  };
  const patches: [object, string, (orig: Fn) => Fn][] = [];
  for (const m of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) patches.push([childProcess, m, () => () => refuse(out.processes, `child_process.${m}`)]);
  for (const [mod, name] of [[http, 'http'], [https, 'https']] as const) for (const m of ['request', 'get']) patches.push([mod, m, net0('http', `${name}.${m}`)]);
  for (const m of ['connect', 'createConnection']) patches.push([net, m, net0('net', `net.${m}`)]);
  patches.push([tls, 'connect', net0('net', 'tls.connect')]);
  patches.push([dgram, 'createSocket', () => () => refuse(out.network, 'dgram.createSocket')]);
  for (const m of ['watch', 'watchFile']) patches.push([fs, m, () => () => refuse(out.watchers, `fs.${m}`)]);
  if (o.files) {
    for (const m of ['writeFileSync', 'appendFileSync', 'renameSync', 'rmSync', 'unlinkSync', 'mkdirSync', 'copyFileSync', 'createWriteStream', 'writeFile', 'appendFile', 'rename', 'rm', 'unlink']) patches.push([fs, m, () => () => refuse(out.writes, `fs.${m}`)]);
    for (const m of ['writeFile', 'appendFile', 'rename', 'rm', 'unlink', 'mkdir', 'copyFile']) patches.push([fs.promises, m, () => () => refuse(out.writes, `fs.promises.${m}`)]);
  }
  const saved = patches.map(([obj, key]) => [obj, key, (obj as Record<string, unknown>)[key]] as const);
  const g = globalThis as Record<string, unknown>;
  const fetchBefore = g.fetch as Fn;
  const wsBefore = g.WebSocket;
  try {
    for (const [obj, key, make] of patches) (obj as Record<string, unknown>)[key] = make((obj as Record<string, Fn>)[key]!);
    syncBuiltinESMExports();
    g.fetch = async (...a: unknown[]) => {
      const host = hostOf('fetch', a);
      if (o.allowLoopback && host && LOOPBACK.test(host)) return fetchBefore(...a);
      return refuse(out.network, `fetch ${host ?? '?'}`);
    };
    g.WebSocket = function WebSocket(url: unknown) {
      return refuse(out.network, `WebSocket ${String(url)}`);
    };
    await fn();
  } finally {
    for (const [obj, key, orig] of saved) (obj as Record<string, unknown>)[key] = orig;
    syncBuiltinESMExports();
    g.fetch = fetchBefore;
    g.WebSocket = wsBefore;
  }
  return out;
}
