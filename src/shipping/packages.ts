// T207 B item 4: package upkeep. Per project, on demand (and weekly when the owner turns that on):
// which packages are out of date and which have known security problems, read through the package
// managers' own commands (npm outdated / npm audit; pip list --outdated in the project's .venv and
// pip-audit when installed; cargo audit when installed). Nothing is installed by a check.
// "Update on a branch and run the tests" (the owner's OK first: the approval card) makes a branch in
// the project, updates (npm update + npm audit fix, cargo update), runs the project's own checks,
// commits there and goes back to the branch it was on, then reports.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../chat.ts';
import { clip } from '../tools/types.ts';
import { postNotice, projectDir, projectGit, ShipError, shipDeps, shippingConversation, tail } from './common.ts';
import { shipStore, type ShipRun } from './store.ts';

export type Manager = 'npm' | 'pip' | 'cargo';
export type Severity = 'critical' | 'high' | 'moderate' | 'low';
export const SEVERITIES: readonly Severity[] = ['critical', 'high', 'moderate', 'low'];

export interface PkgItem {
  manager: Manager;
  name: string;
  current: string | null;
  wanted: string | null;
  latest: string | null;
  /** The worst known security problem (null: none known, or the tool gives no level). */
  severity: Severity | null;
  /** Its title or id, and a link. */
  advisory: string | null;
  url: string | null;
}
export interface PkgReport {
  at: string;
  managers: Manager[];
  items: PkgItem[];
  /** What couldn't be checked and why (plain lines). */
  notes: string[];
  outdated: number;
  vulnerable: number;
}

export const WEEK_MS = 7 * 24 * 3600_000;

/** The JSON in a command's output (package managers print warnings around it). */
export function jsonFrom(text: string): unknown {
  const starts = [text.indexOf('{'), text.indexOf('[')].filter((i) => i >= 0);
  if (!starts.length) return undefined;
  const s = Math.min(...starts);
  const close = text[s] === '{' ? '}' : ']';
  for (let e = text.lastIndexOf(close); e > s; e = text.lastIndexOf(close, e - 1)) {
    try {
      return JSON.parse(text.slice(s, e + 1));
    } catch {
      /* try a shorter end */
    }
  }
  return undefined;
}

const sev = (v: unknown): Severity | null => {
  const s = String(v ?? '').toLowerCase();
  return s === 'critical' || s === 'high' || s === 'low' ? s : s === 'moderate' || s === 'medium' ? 'moderate' : null;
};
const worse = (a: Severity | null, b: Severity | null): Severity | null => (!a ? b : !b ? a : SEVERITIES.indexOf(a) <= SEVERITIES.indexOf(b) ? a : b);

/** `npm outdated --json`: { name: { current, wanted, latest } }. */
export function parseNpmOutdated(text: string): PkgItem[] {
  const j = jsonFrom(text);
  if (!j || typeof j !== 'object' || Array.isArray(j)) return [];
  return Object.entries(j as Record<string, { current?: string; wanted?: string; latest?: string }>).map(([name, v]) => ({ manager: 'npm' as const, name, current: v?.current ?? null, wanted: v?.wanted ?? null, latest: v?.latest ?? null, severity: null, advisory: null, url: null }));
}

/** `npm audit --json` (npm 7+ "vulnerabilities", and npm 6 "advisories"). */
export function parseNpmAudit(text: string): PkgItem[] {
  const j = jsonFrom(text) as { vulnerabilities?: Record<string, { severity?: string; via?: (string | { title?: string; url?: string; severity?: string })[]; range?: string }>; advisories?: Record<string, { module_name?: string; severity?: string; title?: string; url?: string; findings?: { version?: string }[] }> } | undefined;
  if (!j || typeof j !== 'object') return [];
  const out: PkgItem[] = [];
  if (j.vulnerabilities) {
    for (const [name, v] of Object.entries(j.vulnerabilities)) {
      const direct = (v.via ?? []).find((x): x is { title?: string; url?: string; severity?: string } => typeof x === 'object' && x !== null);
      const through = (v.via ?? []).filter((x): x is string => typeof x === 'string');
      out.push({ manager: 'npm', name, current: null, wanted: null, latest: null, severity: sev(v.severity), advisory: direct?.title ?? (through.length ? `Through ${through.slice(0, 3).join(', ')}` : null), url: direct?.url ?? null });
    }
  } else if (j.advisories) {
    for (const a of Object.values(j.advisories)) out.push({ manager: 'npm', name: String(a.module_name ?? '?'), current: a.findings?.[0]?.version ?? null, wanted: null, latest: null, severity: sev(a.severity), advisory: a.title ?? null, url: a.url ?? null });
  }
  return out;
}

/** `pip list --outdated --format=json`: [{ name, version, latest_version }]. */
export function parsePipOutdated(text: string): PkgItem[] {
  const j = jsonFrom(text);
  if (!Array.isArray(j)) return [];
  return (j as { name?: string; version?: string; latest_version?: string }[]).filter((x) => x?.name).map((x) => ({ manager: 'pip' as const, name: String(x.name), current: x.version ?? null, wanted: null, latest: x.latest_version ?? null, severity: null, advisory: null, url: null }));
}

/** `pip-audit -f json`: { dependencies: [{ name, version, vulns: [{ id, fix_versions }] }] } (no severity level). */
export function parsePipAudit(text: string): PkgItem[] {
  const j = jsonFrom(text) as { dependencies?: { name?: string; version?: string; vulns?: { id?: string; fix_versions?: string[] }[] }[] } | { name?: string }[] | undefined;
  const deps = Array.isArray(j) ? (j as { name?: string; version?: string; vulns?: { id?: string; fix_versions?: string[] }[] }[]) : (j?.dependencies ?? []);
  return deps.filter((d) => d?.name && d.vulns?.length).map((d) => ({ manager: 'pip' as const, name: String(d.name), current: d.version ?? null, wanted: d.vulns![0].fix_versions?.[0] ?? null, latest: null, severity: null, advisory: d.vulns!.map((v) => v.id).filter(Boolean).join(', ') || null, url: d.vulns![0].id ? `https://osv.dev/vulnerability/${encodeURIComponent(d.vulns![0].id)}` : null }));
}

/** `cargo audit --json`: { vulnerabilities: { list: [{ advisory: { id, title, url, package }, package: { name, version } }] } }. */
export function parseCargoAudit(text: string): PkgItem[] {
  const j = jsonFrom(text) as { vulnerabilities?: { list?: { advisory?: { id?: string; title?: string; url?: string; cvss?: string | null }; package?: { name?: string; version?: string }; versions?: { patched?: string[] } }[] } } | undefined;
  return (j?.vulnerabilities?.list ?? []).map((v) => ({ manager: 'cargo' as const, name: String(v.package?.name ?? v.advisory?.id ?? '?'), current: v.package?.version ?? null, wanted: v.versions?.patched?.[0] ?? null, latest: null, severity: null, advisory: [v.advisory?.id, v.advisory?.title].filter(Boolean).join(': ') || null, url: v.advisory?.url ?? (v.advisory?.id ? `https://rustsec.org/advisories/${v.advisory.id}` : null) }));
}

/** One list: an outdated entry and an advisory for the same package become one row. */
export function mergeItems(lists: PkgItem[][]): PkgItem[] {
  const by = new Map<string, PkgItem>();
  for (const it of lists.flat()) {
    const k = `${it.manager}|${it.name.toLowerCase()}`;
    const cur = by.get(k);
    if (!cur) by.set(k, { ...it });
    else {
      const s = worse(cur.severity, it.severity);
      by.set(k, { ...cur, current: cur.current ?? it.current, wanted: cur.wanted ?? it.wanted, latest: cur.latest ?? it.latest, severity: s, advisory: cur.advisory ?? it.advisory, url: cur.url ?? it.url });
    }
  }
  const rank = (x: PkgItem) => (x.severity ? SEVERITIES.indexOf(x.severity) : x.advisory ? 4 : 5);
  return [...by.values()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** The package managers a project uses (from its files). */
export function managersOf(dir: string): Manager[] {
  const out: Manager[] = [];
  if (existsSync(join(dir, 'package.json'))) out.push('npm');
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    /* none */
  }
  if (names.some((n) => /^requirements[\w.-]*\.txt$/.test(n)) || names.includes('pyproject.toml')) out.push('pip');
  if (names.includes('Cargo.toml')) out.push('cargo');
  return out;
}

function venvPython(dir: string): string | undefined {
  for (const v of ['.venv', 'venv']) for (const p of [join(v, 'Scripts', 'python.exe'), join(v, 'bin', 'python')]) if (existsSync(join(dir, p))) return p.replace(/\\/g, '/');
  return undefined;
}

/** Checks a project's packages now (no install). Kept as a run; the latest one is the project's report. */
export async function checkPackages(app: AppContext, ws: string, o: { weekly?: boolean } = {}): Promise<{ run: ShipRun; report: PkgReport }> {
  const dir = projectDir(app, ws);
  const managers = managersOf(dir);
  const st = shipStore(app);
  const lists: PkgItem[][] = [];
  const notes: string[] = [];
  const outputs: string[] = [];
  const run = async (cmd: string) => {
    const r = await shipDeps.run(app, dir, cmd, { network: true, timeoutMs: 180_000 });
    outputs.push(`$ ${cmd}\n${tail(r.output, 30, 3000)}`);
    return r.output;
  };
  if (!managers.length) notes.push('No package.json, requirements.txt, pyproject.toml or Cargo.toml in this project.');
  if (managers.includes('npm')) {
    lists.push(parseNpmOutdated(await run('npm outdated --json --long')));
    if (existsSync(join(dir, 'package-lock.json')) || existsSync(join(dir, 'npm-shrinkwrap.json'))) lists.push(parseNpmAudit(await run('npm audit --json')));
    else notes.push('npm: no package-lock.json, so the security check was left out (npm audit needs one).');
  }
  if (managers.includes('pip')) {
    const py = venvPython(dir);
    if (py) lists.push(parsePipOutdated(await run(`${py} -m pip list --outdated --format=json --disable-pip-version-check`)));
    else notes.push('pip: no .venv in this project, so outdated packages were not listed.');
    const req = readdirSync(dir).find((n) => /^requirements[\w.-]*\.txt$/.test(n));
    if (shipDeps.has('pip-audit') && req) lists.push(parsePipAudit(await run(`pip-audit -r ${req} -f json --progress-spinner off`)));
    else notes.push(req ? 'pip: pip-audit isn’t installed, so the security check was left out.' : 'pip: no requirements.txt, so the security check was left out.');
  }
  if (managers.includes('cargo')) {
    if (shipDeps.has('cargo-audit') && existsSync(join(dir, 'Cargo.lock'))) lists.push(parseCargoAudit(await run('cargo audit --json')));
    else notes.push('cargo: cargo-audit isn’t installed (or there is no Cargo.lock), so the security check was left out.');
  }
  const items = mergeItems(lists);
  const report: PkgReport = { at: app.now().toISOString(), managers, items, notes, outdated: items.filter((i) => i.latest && i.current && i.latest !== i.current).length, vulnerable: items.filter((i) => i.severity || i.advisory).length };
  const saved = st.addRun({ workspace: ws, kind: 'packages', status: 'ok', title: `${report.outdated} outdated, ${report.vulnerable} with known problems${o.weekly ? ' (weekly)' : ''}`, output: outputs.join('\n\n'), data: { report } });
  saved.endedAt = saved.startedAt;
  st.setState(ws, { packages: { lastCheck: report.at, runId: saved.id } });
  return { run: saved, report };
}

export function latestReport(app: AppContext, ws: string): { runId: number; report: PkgReport } | null {
  const st = shipStore(app);
  const id = st.state(ws).packages?.runId;
  const r = id ? st.run(id) : undefined;
  return r ? { runId: r.id, report: r.data.report as PkgReport } : null;
}

/** Projects whose weekly check is due. */
export function packagesDue(app: AppContext, now: Date): string[] {
  const st = shipStore(app);
  return st.projects().filter((ws) => {
    if (!st.config(ws).packages?.weekly) return false;
    const last = st.state(ws).packages?.lastCheck;
    return !last || now.getTime() - Date.parse(last) >= WEEK_MS;
  });
}

/** The weekly check, with a notice only when it found something. */
export async function weeklyPackages(app: AppContext, ws: string): Promise<void> {
  const { run, report } = await checkPackages(app, ws, { weekly: true });
  if (!report.outdated && !report.vulnerable) return;
  const bad = report.items.filter((i) => i.severity === 'critical' || i.severity === 'high').length;
  postNotice(app, shippingConversation(app, ws).id, `Weekly package check for ${ws}: ${report.outdated} out of date, ${report.vulnerable} with known security problems${bad ? ` (${bad} high or critical)` : ''}.`, { kind: 'packages', workspace: ws, runId: run.id });
}

/** The command that runs the project's own checks (package.json scripts, cargo), or undefined. */
export function testCommand(dir: string): string | undefined {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
    if (pkg.scripts?.check) return 'npm run check';
    if (pkg.scripts?.test && !/no test specified/.test(pkg.scripts.test)) return 'npm test';
  } catch {
    /* not npm */
  }
  if (existsSync(join(dir, 'Cargo.toml'))) return 'cargo test';
  if (venvPython(dir) && (existsSync(join(dir, 'tests')) || existsSync(join(dir, 'pytest.ini')))) return `${venvPython(dir)} -m pytest -q`;
  return undefined;
}

const stamp = (d: Date) => d.toISOString().slice(0, 16).replace(/[-:T]/g, '').replace(/^(\d{8})(\d{4})$/, '$1-$2');

/** A tracked file is changed (untracked files don't stop it; they stay where they are). */
async function dirtyFiles(app: AppContext, dir: string): Promise<string[]> {
  const r = await projectGit(app, dir, ['status', '--porcelain', '--untracked-files=no']);
  if (r.code !== 0) throw new ShipError('This project isn’t a git repository, so there is no branch to update on.', 409);
  return r.out.split(/\r?\n/).filter((l) => l.trim());
}

/**
 * Update on a branch and run the tests (runs only after the owner's OK). The project goes back to
 * the branch it was on; the update stays on its own branch for the owner to merge or delete.
 */
export async function updatePackages(app: AppContext, ws: string, runId?: number): Promise<ShipRun> {
  const st = shipStore(app);
  const dir = projectDir(app, ws);
  const run = runId ? st.updateRun(runId, { status: 'running' })! : st.addRun({ workspace: ws, kind: 'update', status: 'running', title: 'Update packages on a branch' });
  const log: string[] = [];
  const step = async (cmd: string, network = true, timeoutMs = 600_000) => {
    const r = await shipDeps.run(app, dir, cmd, { network, timeoutMs });
    log.push(`$ ${cmd}\n${tail(r.output, 40, 4000)}${r.code === 0 ? '' : `\n(exit ${r.code ?? 'timeout'})`}`);
    return r;
  };
  let back: string | undefined;
  let created = false;
  try {
    if ((await dirtyFiles(app, dir)).length) throw new ShipError('The project has changes that aren’t committed. Commit or undo them first, then try again.', 409);
    back = (await projectGit(app, dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).out.trim().split(/\r?\n/).pop() || undefined;
    let branch = `packages-update-${stamp(app.now())}`;
    for (let i = 2; (await projectGit(app, dir, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])).code === 0; i++) branch = `packages-update-${stamp(app.now())}-${i}`;
    const sw = await projectGit(app, dir, ['switch', '-c', branch]);
    if (sw.code !== 0) throw new ShipError(`Couldn't make the branch: ${clip(sw.out, 300)}`);
    created = true;
    const managers = managersOf(dir);
    const ran: string[] = [];
    if (managers.includes('npm')) {
      await step('npm update');
      ran.push('npm update');
      if (latestReport(app, ws)?.report.items.some((i) => i.manager === 'npm' && (i.severity || i.advisory))) {
        await step('npm audit fix');
        ran.push('npm audit fix');
      }
    }
    if (managers.includes('cargo')) {
      await step('cargo update');
      ran.push('cargo update');
    }
    if (managers.includes('pip')) log.push('pip: update the pinned versions in requirements by hand (pip has no lockfile update of its own).');
    const changed = (await projectGit(app, dir, ['status', '--porcelain', '--untracked-files=no'])).out.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.slice(3));
    const test = testCommand(dir);
    let testsPassed: boolean | null = null;
    if (changed.length && test) testsPassed = (await step(test, false, 900_000)).code === 0;
    if (changed.length) {
      await projectGit(app, dir, ['add', '-u']);
      const c = await projectGit(app, dir, ['commit', '-q', '-m', `Update packages (${ran.join(', ') || 'none'})`]);
      if (c.code !== 0) throw new ShipError(`Couldn't commit on ${branch}: ${clip(c.out, 300)}`);
    }
    await projectGit(app, dir, ['switch', back ?? '-']);
    created = false;
    if (!changed.length) await projectGit(app, dir, ['branch', '-D', branch]);
    const title = !changed.length ? 'Everything was already up to date' : testsPassed === null ? `Updated on ${branch}; no tests found to run` : testsPassed ? `Updated on ${branch}; the tests pass` : `Updated on ${branch}; the tests fail`;
    // The owner's card (or her tool's answer) reports it; the branch waits for him to merge it.
    const done = st.updateRun(run.id, { status: changed.length && testsPassed === false ? 'failed' : 'ok', title, output: log.join('\n\n'), data: { branch: changed.length ? branch : null, changed, testsPassed, test: test ?? null, ran }, ended: true })!;
    return done;
  } catch (err) {
    // The tree was clean before: what the update left half done on its own branch is dropped.
    if (created) await projectGit(app, dir, ['reset', '--hard', '-q']).catch(() => undefined);
    if (back) await projectGit(app, dir, ['switch', back]).catch(() => undefined);
    st.updateRun(run.id, { status: 'failed', title: `Update failed: ${clip((err as Error).message, 200)}`, output: log.join('\n\n'), ended: true });
    throw err;
  }
}
