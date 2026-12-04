// T212 C11 (owner, 2026-12-04): kinds of deploy targets next to the plain SSH one (src/shipping/deploy.ts).
// On the owner's own server: a systemd service or containers (Docker Compose), written as the usual
// commands from a short form. In the cloud: Cloudflare Pages, Fly and Vercel, deployed from this computer
// with their own command-line tools and the project's tokens (project secrets, the vault; never in a
// file). Every deploy runs only after the owner's OK on the card, which carries a plain cost note; Sara
// never creates a paid resource: Fly deploys only to an app he made himself, and nothing upgrades a plan.
// A branch other than the production one deploys as a preview with its own address (Cloudflare and
// Vercel give one; Fly uses the app <app>-<branch> he made; his own server fills {branch} and {site} in
// the commands and the preview address pattern). Local runs have a time limit and a CPU cap. Tests swap
// `deployDeps` for a stand-in: nothing real is deployed in a test.
import type { AppContext } from '../chat.ts';
import { maskValues, projectEnv } from '../platform/secrets.ts';
import { runCommand } from '../tools/sandbox.ts';
import { ShipError } from './common.ts';

export const DEPLOY_KINDS = ['ssh', 'systemd', 'container', 'cloudflare-pages', 'fly', 'vercel'] as const;
export type DeployKind = (typeof DEPLOY_KINDS)[number];
export const CLOUD_KINDS: readonly DeployKind[] = ['cloudflare-pages', 'fly', 'vercel'];
export const isCloud = (k: DeployKind | undefined): boolean => Boolean(k && CLOUD_KINDS.includes(k));

export interface DeployExtras {
  kind: DeployKind;
  /** Cloudflare Pages project, Fly app or Vercel project (Vercel: optional, its own link otherwise). */
  site?: string;
  /** The folder that is deployed (Pages, Vercel) or the app's folder on the server (systemd, container). */
  dir?: string;
  /** The service name (systemd). */
  service?: string;
  /** The production branch (default main); any other branch deploys as a preview. */
  branch?: string;
  /** A build command run here first (Pages, Vercel), like npm run build. */
  build?: string;
  /** Own server: the preview address pattern, like https://{branch}.preview.example.com. */
  previewUrl?: string;
}

/** Plain cost notes, shown on the target and on every deploy card. */
export const COST_NOTES: Record<DeployKind, string> = {
  ssh: 'Free: your own server.',
  systemd: 'Free: your own server.',
  container: 'Free: your own server.',
  'cloudflare-pages': 'Free on the Cloudflare Pages free plan (500 builds a month). Nothing paid is turned on.',
  fly: 'Fly bills by use: the smallest machine that stays on is about 2 dollars a month. Sara deploys only to an app you made; she never makes apps or bigger machines.',
  vercel: 'Free on the Vercel Hobby plan (personal, non-commercial use). Commercial use needs the paid Pro plan; Sara never changes your plan.',
};

/** The project secrets each cloud kind reads (their values go into the environment, never into files). */
export const KIND_SECRETS: Partial<Record<DeployKind, string[]>> = {
  'cloudflare-pages': ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'],
  fly: ['FLY_API_TOKEN'],
  vercel: ['VERCEL_TOKEN'],
};

const RUN_MS = 20 * 60_000;
const POSIX = process.platform !== 'win32';

/** How local deploy commands run (tests swap this). */
export const deployDeps = {
  run: async (app: AppContext, dir: string, command: string, env: Record<string, string>, timeoutMs: number): Promise<{ code: number | null; output: string; timedOut?: boolean }> => {
    const r = await runCommand(command, dir, { ...app.sandbox, network: true }, { timeoutMs, signal: AbortSignal.timeout(timeoutMs), maxBytes: 400_000, env });
    return { code: r.exitCode, output: r.output, timedOut: r.timedOut };
  },
};

const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
/** A branch as part of an address or a name: lower case, dashes. */
export const branchSlug = (b: string): string => b.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'preview';

export function checkBranch(raw: unknown, fallback: string): string {
  const b = String(raw ?? '').trim() || fallback;
  if (!BRANCH.test(b) || b.includes('..')) throw new ShipError('That isn’t a branch name.');
  return b;
}

/** Checks the kind-specific fields of a target. */
export function checkExtras(body: Record<string, unknown>, cur: DeployExtras | undefined): DeployExtras {
  const kind = String(body.kind ?? cur?.kind ?? 'ssh') as DeployKind;
  if (!DEPLOY_KINDS.includes(kind)) throw new ShipError(`Pick one of: ${DEPLOY_KINDS.join(', ')}.`);
  const pick = (k: keyof DeployExtras) => (body[k] === undefined ? (cur?.kind === kind ? cur?.[k] : undefined) : String(body[k] ?? '').trim()) as string | undefined;
  const out: DeployExtras = { kind };
  const branch = pick('branch') || 'main';
  if (!BRANCH.test(branch)) throw new ShipError('The production branch must be a branch name like main.');
  out.branch = branch;
  if (kind === 'ssh') {
    const pv = pick('previewUrl');
    if (pv) out.previewUrl = checkPattern(pv);
    return out;
  }
  if (kind === 'systemd' || kind === 'container') {
    const dir = pick('dir') || '/srv/{site}';
    if (!/^\/[\w\-./{}]{1,200}$/.test(dir) || dir.includes('..')) throw new ShipError('The folder on the server is a full path like /srv/shop.');
    out.dir = dir;
    if (kind === 'systemd') {
      const service = pick('service') || '{site}';
      if (!/^[\w\-.@{}]{1,80}$/.test(service)) throw new ShipError('The service name is a word like shop (shop.service).');
      out.service = service;
    }
    const site = pick('site');
    if (site) {
      if (!NAME.test(site)) throw new ShipError('The app name is lower case letters, digits and dashes.');
      out.site = site;
    }
    const pv = pick('previewUrl');
    if (pv) out.previewUrl = checkPattern(pv);
    return out;
  }
  const site = pick('site');
  if (kind !== 'vercel' && !site) throw new ShipError(kind === 'fly' ? 'Give the name of your Fly app (made by you with flyctl apps create).' : 'Give the Cloudflare Pages project name.');
  if (site && !NAME.test(site)) throw new ShipError('The name is lower case letters, digits and dashes.');
  if (site) out.site = site;
  if (kind !== 'fly') {
    const dir = pick('dir') || (kind === 'cloudflare-pages' ? 'dist' : '.');
    if (!/^[\w\-./]{1,200}$/.test(dir) || dir.includes('..') || dir.startsWith('/')) throw new ShipError('The folder is inside the project, like dist.');
    out.dir = dir;
  }
  const build = pick('build');
  if (build) {
    if (build.length > 300 || /[\r\n]/.test(build)) throw new ShipError('The build command is one line.');
    out.build = build;
  }
  return out;
}

function checkPattern(v: string): string {
  let u: URL | undefined;
  try {
    u = new URL(v.replace(/\{(branch|site)\}/g, 'x'));
  } catch {
    /* below */
  }
  if (!u || (u.protocol !== 'https:' && u.protocol !== 'http:')) throw new ShipError('The preview address is like https://{branch}.preview.example.com.');
  return v;
}

/** The app or folder name for a deploy: the site itself for production, <site>-<branch> for a preview. */
export function siteFor(base: string, branch: string, production: string): string {
  return branch === production ? base : `${base}-${branchSlug(branch)}`.slice(0, 63);
}

/** The commands an own-server target runs, made from its short form ({site} and {branch} filled at deploy). */
export function serverTemplate(x: DeployExtras): { commands: string[]; rollback: string } {
  const dir = x.dir ?? '/srv/{site}';
  const pull = `cd ${dir} && git fetch --prune origin && git checkout {branch} && git pull --ff-only origin {branch}`;
  if (x.kind === 'container') return { commands: [pull, `cd ${dir} && nice -n 10 docker compose -p {site} up -d --build`], rollback: `cd ${dir} && git checkout HEAD@{1} && nice -n 10 docker compose -p {site} up -d --build` };
  const service = x.service ?? '{site}';
  return { commands: [pull, `cd ${dir} && if [ -f package.json ]; then nice -n 10 npm ci && nice -n 10 npm run build --if-present; fi`, `sudo systemctl restart ${service}`], rollback: `cd ${dir} && git checkout HEAD@{1} && sudo systemctl restart ${service}` };
}

/** {branch} and {site} filled in an own-server command or address. */
export function fillPlaceholders(text: string, branch: string, site: string): string {
  return text.replace(/\{branch\}/g, branch).replace(/\{site\}/g, site);
}

/** The cloud deploy command (shown on the card; the token is read from the environment). */
export function cloudCommand(x: DeployExtras, branch: string): string {
  const production = branch === (x.branch ?? 'main');
  const tok = POSIX ? '"$VERCEL_TOKEN"' : '%VERCEL_TOKEN%';
  if (x.kind === 'cloudflare-pages') return `npx --yes wrangler@3 pages deploy ${x.dir ?? 'dist'} --project-name ${x.site} --branch ${branch} --commit-dirty=true`;
  if (x.kind === 'vercel') return `npx --yes vercel@39 deploy ${x.dir && x.dir !== '.' ? x.dir : ''} --yes --token ${tok}${production ? ' --prod' : ''}`.replace(/\s+/g, ' ');
  return `flyctl deploy --app ${siteFor(x.site!, branch, x.branch ?? 'main')} --remote-only --ha=false --yes`;
}

/** The address a cloud deploy's output gives (or the one the kind always has). */
export function deployedUrl(x: DeployExtras, branch: string, output: string): string | null {
  if (x.kind === 'cloudflare-pages') {
    const production = branch === (x.branch ?? 'main');
    if (production) return `https://${x.site}.pages.dev`;
    return `https://${branchSlug(branch)}.${x.site}.pages.dev`;
  }
  if (x.kind === 'vercel') {
    const all = [...output.matchAll(/https:\/\/[a-z0-9.-]+\.vercel\.app/gi)].map((m) => m[0]);
    return all.at(-1) ?? null;
  }
  if (x.kind === 'fly') return `https://${siteFor(x.site!, branch, x.branch ?? 'main')}.fly.dev`;
  return null;
}

/** The planner project of a workspace (its secrets are the deploy's tokens). */
export function projectIdOf(app: AppContext, ws: string): number | null {
  return (app.planner?.projects() ?? []).find((p) => !p.builtin && p.workspace === ws)?.id ?? null;
}

/**
 * A cloud deploy from this computer (only after the owner's OK). Checks the tokens are set, runs the
 * build if there is one, then the tool's deploy; Fly first checks the app exists (never creates one).
 */
export async function runCloud(app: AppContext, ws: string, dir: string, x: DeployExtras, branch: string, say: (t: string) => void): Promise<{ ok: boolean; url: string | null; failedAt: string | null }> {
  const pid = projectIdOf(app, ws);
  const env = pid ? projectEnv(app, pid) : {};
  const missing = (KIND_SECRETS[x.kind] ?? []).filter((k) => !env[k]);
  if (missing.length) {
    say(`Missing project secret${missing.length === 1 ? '' : 's'}: ${missing.join(', ')}. Add ${missing.length === 1 ? 'it' : 'them'} on the project page (Secrets), then deploy again.`);
    return { ok: false, url: null, failedAt: 'secrets' };
  }
  const capEnv = { ...env, GOMAXPROCS: '2', UV_THREADPOOL_SIZE: '2', NODE_OPTIONS: '--max-old-space-size=2048', CI: '1', WRANGLER_SEND_METRICS: 'false' };
  const step = async (cmd: string): Promise<{ code: number | null; output: string }> => {
    say(`$ ${cmd}`);
    const r = await deployDeps.run(app, dir, POSIX ? `nice -n 10 ${cmd}` : cmd, capEnv, RUN_MS);
    say(maskValues(r.output.trimEnd(), env) + (r.code === 0 ? '' : `\n(exit ${r.code ?? (r.timedOut ? 'timeout' : 'none')})`));
    return { code: r.code, output: r.output };
  };
  if (x.kind === 'fly') {
    const app1 = siteFor(x.site!, branch, x.branch ?? 'main');
    const st = await step(`flyctl status --app ${app1}`);
    if (st.code !== 0) {
      say(/could not find|not found|unknown app/i.test(st.output) ? `The Fly app ${app1} doesn’t exist. Sara never makes one (Fly bills by use): make it yourself with “flyctl apps create ${app1}”, then deploy again.` : 'Fly didn’t answer about the app (is flyctl installed and FLY_API_TOKEN right?).');
      return { ok: false, url: null, failedAt: `flyctl status --app ${app1}` };
    }
  }
  if (x.build) {
    const b = await step(x.build);
    if (b.code !== 0) return { ok: false, url: null, failedAt: x.build };
  }
  const cmd = cloudCommand(x, branch);
  const r = await step(cmd);
  if (r.code !== 0) return { ok: false, url: null, failedAt: cmd };
  return { ok: true, url: deployedUrl(x, branch, r.output), failedAt: null };
}
