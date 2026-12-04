// T212 B (C13): the security check before a release, per project, shown on the project's Ship tab.
//   1. A secret scan of every tracked file (keys, tokens and private keys by their known shapes, and
//      passwords written into code): no tool needed, nothing leaves this computer. Values are never
//      shown or kept whole (only their first characters).
//   2. SAST with semgrep when it is installed (Install it for me: the toolchain doctor's approval card;
//      src/prereqs/catalog.ts 'semgrep'). It runs time-limited (10 minutes) and capped at 2 cores.
//   3. Dependency problems: the package check (src/shipping/packages.ts: npm audit, pip-audit, cargo
//      audit, NuGet) run again.
//   4. An SBOM in CycloneDX 1.5 JSON (src/shipping/sbom.ts), kept with the run and downloadable.
// One run at a time per project, on the jobs strip (Stop works). Kept as a shipping run (kind 'scan').
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import { checkFile } from '../security/rules.ts';
import { clip } from '../tools/types.ts';
import { postNotice, projectDir, projectGit, ShipError, shipDeps, shippingConversation, tail } from './common.ts';
import { cappedCommand } from './limits.ts';
import { checkPackages } from './packages.ts';
import { makeSbom } from './sbom.ts';
import { shipStore, type ShipRun } from './store.ts';

export const SEMGREP_MS = 10 * 60_000;
const MAX_FILES = 5000;
const MAX_BYTES = 1_000_000;

export type Sev = 'high' | 'medium' | 'low';
export interface SecretHit { rule: string; title: string; file: string; line: number; preview: string }
export interface SastHit { rule: string; file: string; line: number; severity: Sev; message: string }
export interface ScanResult {
  at: string;
  files: number;
  secrets: SecretHit[];
  sast: SastHit[];
  /** ran: semgrep ran; missing: not installed; failed: it stopped with an error or its time limit. */
  sastState: 'ran' | 'missing' | 'failed';
  sastNote: string | null;
  deps: { checked: boolean; vulnerable: number; high: number; outdated: number; note: string | null };
  sbom: { components: number; file: string };
  /** clear: nothing found; look: something to look at; stop: fix before releasing. */
  verdict: 'clear' | 'look' | 'stop';
}

export const SECRET_RULES: { id: string; title: string; re: RegExp }[] = [
  { id: 'private-key', title: 'A private key', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/ },
  { id: 'aws-key', title: 'An AWS access key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: 'github-token', title: 'A GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/ },
  { id: 'gitlab-token', title: 'A GitLab token', re: /\bglpat-[A-Za-z0-9_-]{20,}\b/ },
  { id: 'slack-token', title: 'A Slack token', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/ },
  { id: 'stripe-key', title: 'A live Stripe key', re: /\b[sr]k_live_[A-Za-z0-9]{20,}\b/ },
  { id: 'google-key', title: 'A Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { id: 'ai-key', title: 'An AI service key', re: /\bsk-(?:proj-|ant-(?:api\d\d-)?)?[A-Za-z0-9_-]{32,}\b/ },
  { id: 'password-in-code', title: 'A password or key written into the code', re: /\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?key|auth[_-]?token|client[_-]?secret)\b["']?\s*[:=]\s*["']([^"'\s]{10,})["']/i },
];
/** Words that make a "password = ..." line an example, not a secret. */
const PLACEHOLDER = /example|changeme|change-me|your[_-]|xxxx|\*\*\*|<[^>]+>|\$\{|process\.env|os\.environ|getenv|dummy|placeholder|sample|test[_-]?(?:key|token|secret)|fake/i;
const SKIP_FILE = /(^|\/)(node_modules|\.git|dist|build|target|bin|obj|vendor|\.venv|venv|coverage)\//;
const SKIP_NAME = /(\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|tgz|woff2?|ttf|eot|mp[34]|wav|lock|min\.js|map|svg)|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|\.example|\.sample)$/i;

/** First characters of a found value only (the rest is never shown or kept). */
export const preview = (v: string): string => `${v.slice(0, 4)}…`;

/** The secret scan of some files' text (pure: tests call it directly). */
export function scanSecretsIn(files: { path: string; text: string }[]): SecretHit[] {
  const out: SecretHit[] = [];
  for (const f of files) {
    if (f.text.includes('\u0000')) continue;
    const lines = f.text.split(/\r?\n/);
    lines.forEach((line, i) => {
      if (line.length > 4000) return;
      for (const r of SECRET_RULES) {
        const m = r.re.exec(line);
        if (!m) continue;
        const value = m[1] ?? m[0];
        if (r.id === 'password-in-code' && PLACEHOLDER.test(line)) continue;
        out.push({ rule: r.id, title: r.title, file: f.path, line: i + 1, preview: preview(value) });
        break;
      }
    });
    // The security pass's own code check for secrets (it knows each language's string forms).
    for (const x of checkFile(f.path, f.text, { only: ['secret-in-code'] })) {
      if (x.line && !out.some((o) => o.file === f.path && o.line === x.line)) out.push({ rule: 'secret-in-code', title: x.title, file: f.path, line: x.line, preview: '' });
    }
    if (out.length > 200) break;
  }
  return out;
}

/** The project's files to scan: git's tracked files, else a walk (both skip dependencies and builds). */
async function filesOf(app: AppContext, dir: string): Promise<string[]> {
  const r = await projectGit(app, dir, ['ls-files', '-z']).catch(() => ({ code: 1, out: '' }));
  let list = r.code === 0 ? r.out.split('\u0000').map((x) => x.trim()).filter(Boolean) : [];
  if (!list.length) {
    const walk = (rel: string) => {
      if (list.length >= MAX_FILES) return;
      let names: string[] = [];
      try {
        names = readdirSync(join(dir, rel));
      } catch {
        return;
      }
      for (const n of names) {
        const p = rel ? `${rel}/${n}` : n;
        if (SKIP_FILE.test(`${p}/`)) continue;
        try {
          if (statSync(join(dir, p)).isDirectory()) walk(p);
          else list.push(p);
        } catch {
          /* gone */
        }
      }
    };
    walk('');
  }
  list = list.filter((p) => !SKIP_FILE.test(p) && !SKIP_NAME.test(p));
  return list.slice(0, MAX_FILES);
}

const SEMGREP_SEV: Record<string, Sev> = { ERROR: 'high', WARNING: 'medium', INFO: 'low' };

/** `semgrep scan --json`. */
export function parseSemgrep(text: string): SastHit[] {
  const s = text.indexOf('{');
  if (s < 0) return [];
  let j: { results?: { check_id?: string; path?: string; start?: { line?: number }; extra?: { message?: string; severity?: string } }[] };
  try {
    j = JSON.parse(text.slice(s, text.lastIndexOf('}') + 1));
  } catch {
    return [];
  }
  return (j.results ?? []).slice(0, 300).map((r) => ({ rule: String(r.check_id ?? '?').split('.').pop() ?? '?', file: String(r.path ?? ''), line: Number(r.start?.line ?? 0), severity: SEMGREP_SEV[String(r.extra?.severity ?? '').toUpperCase()] ?? 'medium', message: clip(String(r.extra?.message ?? '').replace(/\s+/g, ' ').trim(), 300) }));
}

export const SEMGREP_COMMAND = 'semgrep scan --config p/default --json --metrics off --quiet --timeout 30 --jobs 2 --max-target-bytes 1000000';

export function verdictOf(r: Pick<ScanResult, 'secrets' | 'sast' | 'deps'>): ScanResult['verdict'] {
  if (r.secrets.length || r.sast.some((x) => x.severity === 'high') || r.deps.high) return 'stop';
  if (r.sast.length || r.deps.vulnerable) return 'look';
  return 'clear';
}

const sbomDir = (app: AppContext): string => {
  const d = join(app.dataDir, 'shipping', 'sbom');
  mkdirSync(d, { recursive: true, mode: 0o700 });
  return d;
};
export const sbomFile = (app: AppContext, ws: string, runId: number): string => join(sbomDir(app), `${ws}-${runId}.cdx.json`);

/** The whole check (the job's work). */
export async function runSecurityScan(app: AppContext, ws: string, runId: number, signal?: AbortSignal, progress: (line: string) => void = () => {}): Promise<ShipRun> {
  const st = shipStore(app);
  const dir = projectDir(app, ws);
  const out: string[] = [];
  try {
    progress('Secret scan');
    const files = await filesOf(app, dir);
    const texts: { path: string; text: string }[] = [];
    for (const p of files) {
      try {
        if (statSync(join(dir, p)).size > MAX_BYTES) continue;
        texts.push({ path: p, text: readFileSync(join(dir, p), 'utf8') });
      } catch {
        /* gone */
      }
    }
    const secrets = scanSecretsIn(texts);
    out.push(`Secret scan: ${texts.length} files, ${secrets.length} found.`);
    if (signal?.aborted) throw new ShipError('Stopped.');
    let sast: SastHit[] = [];
    let sastState: ScanResult['sastState'] = 'missing';
    let sastNote: string | null = 'semgrep isn’t installed, so the code scan was left out. Install it for me puts it on this computer (after your OK).';
    if (shipDeps.has('semgrep')) {
      progress('semgrep');
      const r = await shipDeps.run(app, dir, cappedCommand(SEMGREP_COMMAND, { has: shipDeps.has }), { network: true, timeoutMs: SEMGREP_MS, ...(signal ? { signal } : {}) });
      out.push(`$ ${SEMGREP_COMMAND}\n${tail(r.output, 20, 2000)}`);
      sast = parseSemgrep(r.output);
      sastState = r.timedOut ? 'failed' : r.code === 0 || r.code === 1 || sast.length ? 'ran' : 'failed';
      sastNote = r.timedOut ? 'semgrep stopped at its 10-minute limit.' : sastState === 'failed' ? `semgrep stopped with an error: ${clip(tail(r.output, 3, 300), 300)}` : null;
    }
    if (signal?.aborted) throw new ShipError('Stopped.');
    progress('Packages');
    let deps: ScanResult['deps'] = { checked: false, vulnerable: 0, high: 0, outdated: 0, note: null };
    try {
      const { report } = await checkPackages(app, ws);
      deps = { checked: true, vulnerable: report.vulnerable, high: report.items.filter((i) => i.severity === 'critical' || i.severity === 'high').length, outdated: report.outdated, note: report.notes[0] ?? null };
    } catch (err) {
      deps.note = (err as Error).message;
    }
    progress('SBOM');
    const bom = makeSbom(dir, { name: ws, now: app.now() });
    const file = sbomFile(app, ws, runId);
    writeFileSync(file, `${JSON.stringify(bom, null, 2)}\n`, { mode: 0o600 });
    const result: ScanResult = { at: app.now().toISOString(), files: texts.length, secrets, sast, sastState, sastNote, deps, sbom: { components: bom.components.length, file: `${ws}-${runId}.cdx.json` }, verdict: 'clear' };
    result.verdict = verdictOf(result);
    const title = scanTitle(result);
    const done = st.updateRun(runId, { status: result.verdict === 'stop' ? 'failed' : 'ok', title, output: out.join('\n\n'), data: { result }, ended: true })!;
    postNotice(app, shippingConversation(app, ws).id, `Security check of ${ws}: ${title}.`, { kind: 'scan', workspace: ws, runId });
    return done;
  } catch (err) {
    return st.updateRun(runId, { status: 'failed', title: `The security check stopped: ${clip((err as Error).message, 200)}`, output: out.join('\n\n'), ended: true })!;
  }
}

export function scanTitle(r: ScanResult): string {
  const parts = [`${r.secrets.length} secret${r.secrets.length === 1 ? '' : 's'}`, r.sastState === 'ran' ? `${r.sast.length} code finding${r.sast.length === 1 ? '' : 's'}` : 'no code scan', `${r.deps.vulnerable} package${r.deps.vulnerable === 1 ? '' : 's'} with known problems`, `SBOM of ${r.sbom.components} component${r.sbom.components === 1 ? '' : 's'}`];
  return `${r.verdict === 'stop' ? 'Fix before releasing' : r.verdict === 'look' ? 'Worth a look' : 'Clear'}: ${parts.join(', ')}`;
}

/** Starts the check (on the jobs strip when there is one). One at a time per project. */
export function startSecurityScan(app: AppContext, ws: string): { run: ShipRun; done: Promise<ShipRun> } {
  const st = shipStore(app);
  const busy = st.runs(ws, ['scan'], 5).find((r) => r.status === 'running');
  if (busy) return { run: busy, done: Promise.resolve(busy) };
  const run = st.addRun({ workspace: ws, kind: 'scan', status: 'running', title: 'Security check before release' });
  if (app.jobs) {
    let resolve!: (r: ShipRun) => void;
    const done = new Promise<ShipRun>((res) => (resolve = res));
    app.jobs.startTask({
      conversationId: shippingConversation(app, ws).id,
      workspace: ws,
      label: `Security check: ${ws}`,
      run: async (signal, progress) => {
        const r = await runSecurityScan(app, ws, run.id, signal, progress);
        resolve(r);
        return { ok: r.status === 'ok', output: r.title };
      },
    });
    return { run, done };
  }
  return { run, done: runSecurityScan(app, ws, run.id) };
}

export interface ScanView {
  latest: (ScanResult & { runId: number; title: string; status: ShipRun['status'] }) | null;
  running: boolean;
  semgrep: boolean;
  /** The project has commits newer than the last check (check again before releasing). */
  stale: boolean;
}

export async function scanView(app: AppContext, ws: string): Promise<ScanView> {
  const runs = shipStore(app).runs(ws, ['scan'], 5);
  const running = runs.some((r) => r.status === 'running');
  const last = runs.find((r) => r.data.result);
  const result = last?.data.result as ScanResult | undefined;
  let stale = false;
  if (result) {
    const c = await projectGit(app, projectDir(app, ws), ['log', '-1', '--format=%cI']).catch(() => ({ code: 1, out: '' }));
    const at = Date.parse(c.out.trim().split(/\r?\n/).pop() ?? '');
    stale = Number.isFinite(at) && at > Date.parse(result.at);
  }
  return { latest: result && last ? { ...result, runId: last.id, title: last.title, status: last.status } : null, running, semgrep: shipDeps.has('semgrep'), stale };
}

/** One line for the release draft (her tool and the Ship tab). */
export async function preflightLine(app: AppContext, ws: string): Promise<string> {
  const v = await scanView(app, ws);
  if (!v.latest) return 'Security check before release: not run yet (Ship tab → Before you release, or ask me).';
  return `Security check before release (${v.latest.at.slice(0, 16).replace('T', ' ')}): ${v.latest.title}.${v.stale ? ' There are newer commits: check again before releasing.' : ''}`;
}
