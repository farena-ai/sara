// T212 B (C20): bring your own repository in one step. The import (src/platform/import.ts: clone or copy,
// the project, its chat, the tour and the brief guesses) is followed, after the owner's OK on one card,
// by: install what it needs (its own package manager: npm ci, pip into a .venv, dotnet restore, cargo
// fetch, go mod download), run its tests, and a health report: the stack and the tools missing here (the
// toolchain doctor installs those, with its own card), install and test results, packages with known
// problems, secrets written into the code, README, licence, CI and how recent the last commit is.
// The install and tests run time-limited (15 minutes each) and capped at 2 cores, on the jobs strip.
// The report is kept with the project (platform config 'health'), shown on its Build tab and posted in
// its chat. "Check again" runs the same steps (with a card again).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import type { Project } from '../planner.ts';
import { projectGit, shipDeps, tail } from '../shipping/common.ts';
import { cappedCommand } from '../shipping/limits.ts';
import { checkPackages, dotnetProjects, testCommand } from '../shipping/packages.ts';
import { scanSecretsIn } from '../shipping/scan.ts';
import { clip } from '../tools/types.ts';
import { getConfig, needWorkspace, platformProject, projectConversation, setConfig } from './common.ts';
import { stackOfDir, STACK_WORDS } from './stack.ts';
import { toolchainStatus } from './toolchain.ts';

export const STEP_MS = 15 * 60_000;

export type HealthState = 'ok' | 'warn' | 'bad' | 'skip';
export interface HealthLine { key: string; state: HealthState; text: string }
export interface HealthReport {
  at: string;
  project: string;
  stacks: string[];
  score: 'good' | 'fair' | 'poor';
  lines: HealthLine[];
  install: { command: string; ok: boolean; output: string } | null;
  tests: { command: string; ok: boolean; passed: number | null; failed: number | null; output: string } | null;
}

/** How this project installs what it needs, by its own files (undefined: nothing to install). */
export function installCommandFor(dir: string): string | undefined {
  const has = (f: string) => existsSync(join(dir, f));
  if (has('package.json')) {
    if (has('pnpm-lock.yaml')) return 'pnpm install --frozen-lockfile';
    if (has('yarn.lock')) return 'yarn install --frozen-lockfile';
    if (has('bun.lockb') || has('bun.lock')) return 'bun install';
    return has('package-lock.json') || has('npm-shrinkwrap.json') ? 'npm ci' : 'npm install';
  }
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    /* none */
  }
  const req = names.find((n) => /^requirements\.txt$/.test(n)) ?? names.find((n) => /^requirements[\w.-]*\.txt$/.test(n));
  const py = process.platform === 'win32' ? '.venv/Scripts/python' : '.venv/bin/python';
  if (req) return `python3 -m venv .venv && ${py} -m pip install -r ${req}`;
  if (has('pyproject.toml')) return `python3 -m venv .venv && ${py} -m pip install -e .`;
  if (dotnetProjects(dir).length) return 'dotnet restore';
  if (has('Cargo.toml')) return 'cargo fetch';
  if (has('go.mod')) return 'go mod download';
  return undefined;
}

/** Passed and failed counts from the usual test runners' summaries (null when none says). */
export function testCounts(out: string): { passed: number | null; failed: number | null } {
  const n = (re: RegExp) => {
    const m = re.exec(out);
    return m ? Number(m[1]) : null;
  };
  const tries: [RegExp, RegExp][] = [
    [/^# pass (\d+)/m, /^# fail (\d+)/m], // node --test
    [/Tests:.*?(\d+) passed/, /Tests:.*?(\d+) failed/], // jest, vitest
    [/test result: \w+\. (\d+) passed/, /test result: \w+\. \d+ passed; (\d+) failed/], // cargo
    [/Passed:\s+(\d+)/, /Failed:\s+(\d+)/], // dotnet
    [/(\d+) passed/, /(\d+) failed/], // pytest, mocha, go
  ];
  for (const [p, f] of tries) {
    const passed = n(p);
    const failed = n(f);
    if (passed !== null || failed !== null) return { passed, failed: failed ?? (passed !== null ? 0 : null) };
  }
  return { passed: null, failed: null };
}

const scoreOf = (lines: HealthLine[]): HealthReport['score'] => (lines.some((l) => l.state === 'bad') ? 'poor' : lines.filter((l) => l.state === 'warn').length >= 2 ? 'fair' : 'good');

/** What the approval card says (and what the steps will run). */
export function healthSummary(app: AppContext, p: Project): string {
  const dir = needWorkspace(app, p);
  const install = installCommandFor(dir);
  const test = testCommand(dir);
  return `Install what ${p.name} needs${install ? ` (${install})` : ' (nothing to install)'} and run its tests${test ? ` (${test})` : ' (none found)'}, each with a 15-minute limit on at most 2 cores, then write a health report`;
}

/** The steps (only after the owner's OK). */
export async function runHealth(app: AppContext, p: Project, o: { install?: boolean; signal?: AbortSignal; progress?: (l: string) => void } = {}): Promise<HealthReport> {
  const dir = needWorkspace(app, p);
  const say = o.progress ?? (() => {});
  const lines: HealthLine[] = [];
  const stack = stackOfDir(dir);
  lines.push({ key: 'stack', state: stack.stacks.length ? 'ok' : 'warn', text: stack.stacks.length ? `Built with ${stack.stacks.map((s) => STACK_WORDS[s]).join(', ')}.` : 'No known stack found in its files.' });
  try {
    const tc = toolchainStatus(app, p.id);
    const missing = tc.items.filter((i) => tc.missing.includes(i.id)).map((i) => i.name);
    lines.push({ key: 'toolchain', state: missing.length ? 'warn' : 'ok', text: missing.length ? `Missing on this computer: ${missing.join(', ')}. The toolchain doctor (Build tab) can install them.` : 'Every tool it needs is on this computer.' });
  } catch {
    /* no toolchain view (a test without the installer service) */
  }
  let install: HealthReport['install'] = null;
  const ic = installCommandFor(dir);
  if (o.install === false) lines.push({ key: 'install', state: 'skip', text: 'Install left out.' });
  else if (!ic) lines.push({ key: 'install', state: 'ok', text: 'Nothing to install.' });
  else {
    say(`Installing: ${ic}`);
    const r = await shipDeps.run(app, dir, cappedCommand(ic, { has: shipDeps.has }), { network: true, timeoutMs: STEP_MS, ...(o.signal ? { signal: o.signal } : {}) });
    install = { command: ic, ok: r.code === 0, output: tail(r.output, 40, 4000) };
    lines.push({ key: 'install', state: r.code === 0 ? 'ok' : 'bad', text: r.code === 0 ? `Installed with ${ic}.` : r.timedOut ? `${ic} stopped at its 15-minute limit.` : `${ic} failed: ${clip(tail(r.output, 2, 300), 300)}` });
  }
  let tests: HealthReport['tests'] = null;
  const tc = testCommand(dir);
  if (!tc) lines.push({ key: 'tests', state: 'warn', text: 'No tests found.' });
  else if (install && !install.ok) lines.push({ key: 'tests', state: 'skip', text: 'Tests not run: the install failed.' });
  else {
    say(`Testing: ${tc}`);
    const r = await shipDeps.run(app, dir, cappedCommand(tc, { has: shipDeps.has }), { network: false, timeoutMs: STEP_MS, ...(o.signal ? { signal: o.signal } : {}) });
    const c = testCounts(r.output);
    tests = { command: tc, ok: r.code === 0, ...c, output: tail(r.output, 40, 4000) };
    const counts = c.passed !== null ? ` (${c.passed} passed, ${c.failed ?? 0} failed)` : '';
    lines.push({ key: 'tests', state: r.code === 0 ? 'ok' : 'bad', text: r.code === 0 ? `The tests pass${counts}.` : r.timedOut ? `The tests stopped at their 15-minute limit.` : `The tests fail${counts}.` });
  }
  say('Packages');
  try {
    const { report } = await checkPackages(app, p.workspace!);
    const high = report.items.filter((i) => i.severity === 'critical' || i.severity === 'high').length;
    lines.push({ key: 'packages', state: high ? 'bad' : report.vulnerable ? 'warn' : 'ok', text: `${report.outdated} packages out of date, ${report.vulnerable} with known security problems${high ? ` (${high} high or critical)` : ''}.` });
  } catch (err) {
    lines.push({ key: 'packages', state: 'skip', text: `Packages not checked: ${clip((err as Error).message, 200)}` });
  }
  const files: { path: string; text: string }[] = [];
  const r = await projectGit(app, dir, ['ls-files']).catch(() => ({ code: 1, out: '' }));
  for (const f of (r.code === 0 ? r.out.split(/\r?\n/).filter(Boolean) : []).slice(0, 3000)) {
    try {
      if (statSync(join(dir, f)).size <= 500_000) files.push({ path: f, text: readFileSync(join(dir, f), 'utf8') });
    } catch {
      /* gone */
    }
  }
  const secrets = scanSecretsIn(files);
  lines.push({ key: 'secrets', state: secrets.length ? 'bad' : 'ok', text: secrets.length ? `${secrets.length} secret${secrets.length === 1 ? '' : 's'} written into the code (first: ${secrets[0].file}:${secrets[0].line}).` : 'No secrets found in the code.' });
  const names = (() => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  })();
  const has = (re: RegExp) => names.some((n) => re.test(n));
  lines.push({ key: 'readme', state: has(/^readme(\.\w+)?$/i) ? 'ok' : 'warn', text: has(/^readme(\.\w+)?$/i) ? 'Has a README.' : 'No README.' });
  lines.push({ key: 'licence', state: has(/^(licen[cs]e|copying)(\.\w+)?$/i) ? 'ok' : 'warn', text: has(/^(licen[cs]e|copying)(\.\w+)?$/i) ? 'Has a licence file.' : 'No licence file.' });
  const ci = existsSync(join(dir, '.github', 'workflows')) || has(/^\.gitlab-ci\.ya?ml$/) || existsSync(join(dir, '.circleci'));
  lines.push({ key: 'ci', state: ci ? 'ok' : 'warn', text: ci ? 'Has CI set up.' : 'No CI set up.' });
  const last = (await projectGit(app, dir, ['log', '-1', '--format=%cI']).catch(() => ({ code: 1, out: '' }))).out.trim().split(/\r?\n/).pop() ?? '';
  const age = Date.parse(last);
  if (Number.isFinite(age)) {
    const days = Math.floor((app.now().getTime() - age) / 86_400_000);
    lines.push({ key: 'activity', state: days > 365 ? 'warn' : 'ok', text: `Last commit ${last.slice(0, 10)} (${days} day${days === 1 ? '' : 's'} ago).` });
  }
  const report: HealthReport = { at: app.now().toISOString(), project: p.name, stacks: stack.stacks, score: scoreOf(lines), lines, install, tests };
  setConfig(app, p.id, 'health', report);
  const conv = projectConversation(app, p);
  const msg = app.store.addMessage(conv, 'notice', app.redactor.redact(healthText(report)));
  app.events?.publish({ type: 'message', conversationId: conv, message: msg, reason: 'job' });
  return report;
}

/** Runs the steps on the jobs strip (Stop works); without a jobs manager, right here. */
export function startHealth(app: AppContext, projectId: number, o: { install?: boolean } = {}): Promise<HealthReport> {
  const p = platformProject(app, projectId);
  needWorkspace(app, p);
  if (!app.jobs || !p.workspace) return runHealth(app, p, o);
  return new Promise<HealthReport>((resolve, reject) => {
    app.jobs!.startTask({
      conversationId: projectConversation(app, p),
      workspace: p.workspace!,
      label: `Health check: ${p.name}`,
      run: async (signal, progress) => {
        try {
          const r = await runHealth(app, p, { ...o, signal, progress });
          resolve(r);
          return { ok: r.score !== 'poor', output: healthText(r) };
        } catch (err) {
          reject(err);
          return { ok: false, output: (err as Error).message };
        }
      },
    });
  });
}

export function healthOf(app: AppContext, projectId: number): HealthReport | null {
  const p = platformProject(app, projectId);
  return getConfig<HealthReport>(app, p.id, 'health') ?? null;
}

const MARK: Record<HealthState, string> = { ok: 'OK', warn: 'Look', bad: 'Problem', skip: 'Skipped' };

/** The report as plain lines (the chat notice, her tool). */
export function healthText(r: HealthReport): string {
  return [`Health of ${r.project}: ${r.score === 'good' ? 'good' : r.score === 'fair' ? 'fair, a few things to look at' : 'poor, problems to fix'}.`, ...r.lines.map((l) => `- ${MARK[l.state]}: ${l.text}`)].join('\n');
}
