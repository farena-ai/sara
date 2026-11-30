// T176 (C34): "Install it for me" for npm packages. When she finds a missing package that installs
// with npm (a tool server's package, a project dependency) she asks for one install through the
// chat's approval card: the exact command, the package name, the version and its publisher, read
// from the registry before anything runs. Two places only, never a global install:
//   project: `npm install <name>@<version>` in a folder of her workspace, run like her own shell
//            commands (the same sandbox and network rules), so the package lands in that project;
//   tools:   a tool server's own folder (`<data>/mcp/<server>`), where its `npx -y <name>@<version>`
//            finds the package already there and starts without fetching it.
// The typosquat guard: a tool server's package must be the one its recipe names (name and version);
// the registry must answer for exactly the name asked; a name that only looks like a known package
// (one in package.json or a well-known one) is said plainly on the card, which then always asks.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { npmCli } from '../plugins/exec-job.ts';
import { installerEnv, spawnStep, type StepOutcome, type StepRunner } from './service.ts';

/** npm's rules for a package name (lowercase, at most 214 characters, an optional @scope/). */
export const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
/** An exact version (no ranges, no tags): what the card shows is what is installed. */
export const EXACT_VERSION = /^\d{1,9}\.\d{1,9}\.\d{1,9}(?:-[0-9A-Za-z.-]{1,64})?(?:\+[0-9A-Za-z.-]{1,64})?$/;
export const INSTALL_TIMEOUT_MS = 10 * 60_000;
const VIEW_TIMEOUT_MS = 60_000;
const MAX_LINES = 40;

export function validName(name: string): boolean {
  return name.length > 0 && name.length <= 214 && NPM_NAME.test(name);
}

/** `name`, `name@1.2.3`, `@scope/name@1.2.3` → its parts (the version as written, if any). */
export function parseSpec(spec: string): { name: string; version?: string } {
  const s = spec.trim();
  const at = s.lastIndexOf('@');
  if (at > 0) return { name: s.slice(0, at), version: s.slice(at + 1) };
  return { name: s };
}

/**
 * Never a global install: the argument list must not ask for one in any spelling. Every install
 * line is built here, so this is a guard against a future change, checked on each run.
 */
export function assertLocal(args: readonly string[]): void {
  for (const [i, a] of args.entries()) {
    const low = a.toLowerCase();
    if (low === '-g' || low.startsWith('-g=') || low === '--global' || low.startsWith('--global=') || low === '--location=global' || low === '--location=user' || (low === '--location' && ['global', 'user'].includes(String(args[i + 1]).toLowerCase()))) {
      throw new Error(`refused: "${a}" would install outside the project`);
    }
  }
}

/** The arguments after `npm` for one install (always `--prefix`, so the place is explicit). */
export function installArgs(name: string, version: string, prefix: string, o: { save: boolean }): string[] {
  if (!validName(name) || !EXACT_VERSION.test(version)) throw new Error('refused: not an exact package and version');
  const args = ['install', `${name}@${version}`, '--prefix', prefix, ...(o.save ? ['--save-exact'] : ['--no-save']), '--no-audit', '--no-fund'];
  assertLocal(args);
  return args;
}

/** A command line as a POSIX shell reads it (the name and version are already plain characters). */
export function shellQuote(a: string): string {
  return /^[A-Za-z0-9@%+=:,./_~^-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`;
}
export const npmLine = (args: readonly string[]): string => ['npm', ...args].map(shellQuote).join(' ');

/** npm's own settings for an install here: never global, no update notice, its own cache folder. */
export function npmEnv(base: NodeJS.ProcessEnv, cacheDir?: string): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(installerEnv(base)).filter(([k]) => !/^npm_config_(prefix|global|location|globalconfig|userconfig)$/i.test(k)));
  return { ...env, npm_config_global: 'false', npm_config_location: 'project', npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false', ...(cacheDir ? { npm_config_cache: cacheDir } : {}) };
}

/** A tool server's package as its recipe names it (`npx -y <name>@<version>`), if it has one. */
export function serverPackage(cfg: { command?: string; args?: readonly string[] }): { name: string; version: string } | undefined {
  if (!/^npx$/i.test(cfg.command ?? '')) return undefined;
  for (const a of cfg.args ?? []) {
    if (a.startsWith('-')) continue;
    const p = parseSpec(a);
    if (p.version && validName(p.name) && EXACT_VERSION.test(p.version)) return { name: p.name, version: p.version };
    return undefined;
  }
  return undefined;
}

/** Packages people install often (a near miss of one of these is how typosquats find victims). */
export const WELL_KNOWN: readonly string[] = [
  'react', 'react-dom', 'next', 'vue', 'svelte', 'angular', '@angular/core', 'express', 'koa', 'fastify', 'hono', 'lodash', 'underscore', 'axios', 'node-fetch', 'got', 'request', 'typescript', 'ts-node', 'tsx', 'vite', 'webpack', 'rollup', 'esbuild', 'parcel', 'babel-core', '@babel/core', 'eslint', 'prettier', 'jest', 'vitest', 'mocha', 'chai', 'chalk', 'commander', 'yargs', 'minimist', 'inquirer', 'dotenv', 'zod', 'moment', 'dayjs', 'date-fns', 'uuid', 'nanoid', 'ws', 'socket.io', 'cors', 'body-parser', 'nodemon', 'concurrently', 'cross-env', 'rimraf', 'glob', 'fs-extra', 'debug', 'semver', 'colors', 'cheerio', 'marked', 'jsonwebtoken', 'bcrypt', 'bcryptjs', 'crypto-js', 'mongoose', 'mongodb', 'pg', 'mysql', 'mysql2', 'sqlite3', 'better-sqlite3', 'redis', 'ioredis', 'prisma', '@prisma/client', 'sequelize', 'knex', 'graphql', 'rxjs', 'tailwindcss', 'postcss', 'autoprefixer', 'sass', 'electron', 'puppeteer', 'playwright', '@playwright/test', 'sharp', 'openai', '@anthropic-ai/sdk', '@modelcontextprotocol/sdk', '@types/node', '@types/react', 'discord.js', 'telegraf', 'stripe', 'twilio', 'aws-sdk', 'firebase', 'jquery', 'bootstrap', 'three',
];

/** Damerau-Levenshtein distance, stopping early past `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
const squash = (n: string) => n.replace(/^@/, '').replace(/[-_./]/g, '').replace(/js$/, '');

/**
 * The known package this name only looks like (a letter off, letters swapped, dashes or a scope
 * moved, a "js" added), or undefined. A name that is itself known never looks like another one.
 */
export function lookAlike(name: string, known: readonly string[]): string | undefined {
  const set = new Set(known);
  if (set.has(name)) return undefined;
  for (const k of set) {
    if (squash(k) === squash(name)) return k;
    const bare = name.replace(/^@[^/]+\//, '');
    const kBare = k.replace(/^@[^/]+\//, '');
    // A package's own types (`@types/express`) are the usual companion, not a look-alike.
    if (name === `@types/${kBare}`) continue;
    if (kBare.length < 5 || bare.length < 5) continue;
    const max = kBare.length >= 8 ? 2 : 1;
    // A scope added or swapped (`@evil/lodash`) or a letter or two off. Two real packages can be
    // one letter apart (color, colors): that is why this is a line on the card, never a refusal.
    if (distance(bare, kBare, max) <= max) return k;
  }
  return undefined;
}

/** What the registry says about one exact version. */
export interface NpmMeta {
  name: string;
  version: string;
  publisher?: string;
  deprecated?: string;
}

/** Reads `npm view <spec> name version _npmUser deprecated --json` (one object, or one per version). */
export function readView(out: string, want: string): NpmMeta | undefined {
  let v: unknown;
  try {
    v = JSON.parse(out);
  } catch {
    return undefined;
  }
  const list = (Array.isArray(v) ? v : [v]).filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object');
  const ok = list.filter((x) => typeof x.version === 'string' && EXACT_VERSION.test(x.version as string));
  const last = ok.at(-1);
  if (!last) return undefined;
  const name = typeof last.name === 'string' ? last.name : want;
  const user = last._npmUser;
  const publisher = typeof user === 'string' ? user.replace(/\s*<[^>]*>\s*$/, '').trim() : user && typeof user === 'object' && typeof (user as { name?: unknown }).name === 'string' ? (user as { name: string }).name : undefined;
  return { name, version: last.version as string, ...(publisher ? { publisher } : {}), ...(typeof last.deprecated === 'string' && last.deprecated ? { deprecated: last.deprecated.slice(0, 200) } : {}) };
}

/** npm's error codes in plain words (what the result says when an install fails). */
export function whyFailed(lines: readonly string[], fallback: string): string {
  const text = lines.join('\n');
  const code = /\bnpm (?:ERR!|error) code ([A-Z0-9_]+)/.exec(text)?.[1] ?? /\b(E404|ETARGET|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EACCES|EPERM|ENOSPC|EINTEGRITY|ERESOLVE|ENOENT)\b/.exec(text)?.[1];
  const said = lines.filter((l) => /npm (?:ERR!|error)/.test(l) && !/\b(code|A complete log|log of this run|errno)\b/i.test(l)).map((l) => l.replace(/^.*?npm (?:ERR!|error)\s*/, '').trim()).filter(Boolean)[0];
  const plain: Record<string, string> = {
    E404: 'npm has no package by that name (or no such version).',
    ETARGET: 'npm has no such version of that package.',
    ENOTFOUND: 'The npm registry could not be reached (no internet here, or a proxy in the way).',
    EAI_AGAIN: 'The npm registry could not be reached (no internet here, or a proxy in the way).',
    ECONNREFUSED: 'The npm registry could not be reached (the connection was refused).',
    ECONNRESET: 'The connection to the npm registry broke off. Trying again may work.',
    ETIMEDOUT: 'The npm registry took too long to answer.',
    EACCES: 'npm may not write in that folder (permission denied).',
    EPERM: 'npm may not write in that folder (a file is in use or permission denied).',
    ENOSPC: 'The disk is full.',
    EINTEGRITY: 'The download did not match its checksum, so npm refused it.',
    ERESOLVE: 'It clashes with the versions other packages in this project need (peer dependencies).',
  };
  const base = (code && plain[code]) ?? fallback;
  return said && !base.includes(said) ? `${base} npm said: ${said.slice(0, 200)}` : base;
}

export interface NpmRunner {
  /** `npm view …` (read only): its standard output and exit code. */
  view: (args: string[], o: { signal: AbortSignal; env: NodeJS.ProcessEnv }) => Promise<{ code: number | null; out: string; err: string }>;
  /** An install into a tool server's folder (outside the command sandbox, like a program install). */
  install: StepRunner;
}

/** Sara's own npm (beside her Node), run by node with shell:false; tests pass a fake npm-cli.js. */
export function ownNpm(cli = npmCli(process.execPath), node = process.execPath): NpmRunner | undefined {
  if (!cli) return undefined;
  return {
    view: (args, o) =>
      new Promise((resolve) => {
        let out = '';
        let err = '';
        const child = spawn(node, [cli, ...args], { env: o.env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        const timer = setTimeout(() => child.kill(), VIEW_TIMEOUT_MS);
        const stop = () => child.kill();
        o.signal.addEventListener('abort', stop, { once: true });
        child.stdout.on('data', (b: Buffer) => (out = (out + b.toString('utf8')).slice(-512 * 1024)));
        child.stderr.on('data', (b: Buffer) => (err = (err + b.toString('utf8')).slice(-8 * 1024)));
        const done = (code: number | null) => {
          clearTimeout(timer);
          o.signal.removeEventListener('abort', stop);
          resolve({ code, out, err });
        };
        child.on('error', (e) => ((err += e.message), done(null)));
        child.on('close', done);
      }),
    install: (argv, o) => spawnStep([node, cli, ...argv], o),
  };
}

/** Keeps the last lines of a run (control characters out, each line cut). */
export function lineKeeper(): { lines: string[]; add: (l: string) => void } {
  const lines: string[] = [];
  return {
    lines,
    add: (l) => {
      for (const one of l.split(/\r?\n|\r/)) {
        const clean = one.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trimEnd().slice(0, 300);
        if (!clean.trim()) continue;
        lines.push(clean);
        if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
      }
    },
  };
}

export type { StepOutcome };
export const toolsFolder = (dataDir: string, server: string): string => join(dataDir, 'mcp', server);
