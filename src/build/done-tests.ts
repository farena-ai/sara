// T208 group C item 21 (owner, 2026-12-03): tests from "done means". `testsFromDoneMeans` asks her
// (her coding turn, a guided prompt) to write one test per done-means item in the project's OWN test
// framework, each marked with its item id ("done-means: dm3") in its name or a comment. After her turn
// the workspace's test files are read for those marks; each item is linked to its test (the brief's
// DoneMeans.test, by her) and the test command runs once (src/build/checks.ts) to say which items have
// a passing test. The coverage view lists every item with its test and whether it passes now.
// A project with no test framework gets a plain message pointing to the toolchain doctor.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { AppContext } from '../chat.ts';
import { en } from '../i18n.ts';
import { briefItems, updateBriefItem, type BriefItem } from '../project-brief.ts';
import { projectCommands } from '../projectknow.ts';
import { detectTests } from '../security/fix.ts';
import { checkDeps } from './checks.ts';
import { buildProject, codeDir, herTurn, ownerName, projectChat } from './common.ts';
import { BuildError, buildDb, clip, type Row } from './store.ts';

export interface TestFramework {
  /** node:test, vitest, jest, mocha, pytest, unittest, cargo, go, dotnet, gradle, other. */
  name: string;
  /** The command that runs the tests. */
  command: string;
  /** Where its tests usually go and how they are named. */
  hint: string;
}

/** The project's own test framework, read from its files (undefined: none found). */
export function testFramework(dir: string): TestFramework | undefined {
  let pkg: { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> } | undefined;
  try {
    pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as typeof pkg;
  } catch {
    pkg = undefined;
  }
  let command: string | undefined;
  try {
    command = projectCommands(dir).test;
  } catch {
    /* not a project */
  }
  command ??= detectTests(dir);
  if (pkg) {
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    const script = `${pkg.scripts?.test ?? ''} ${pkg.scripts?.check ?? ''}`;
    if (command) {
      if (deps.vitest || /\bvitest\b/.test(script)) return { name: 'vitest', command, hint: 'files named *.test.ts or *.test.js next to the code or in tests/' };
      if (deps.jest || /\bjest\b/.test(script)) return { name: 'jest', command, hint: 'files named *.test.js or *.test.ts, or in __tests__/' };
      if (deps.mocha || /\bmocha\b/.test(script)) return { name: 'mocha', command, hint: 'files in test/ with describe/it' };
      if (/node\s+(--[\w-]+\s+)*--test\b/.test(script)) return { name: 'node:test', command, hint: "files in test/ named *.test.js or *.test.ts using import test from 'node:test'" };
      return { name: 'other', command, hint: 'next to the existing tests, in the same style' };
    }
  }
  if (!command) return undefined;
  if (/pytest/.test(command)) return { name: 'pytest', command, hint: 'files in tests/ named test_*.py with test_ functions' };
  if (/unittest/.test(command)) return { name: 'unittest', command, hint: 'files in tests/ named test_*.py with unittest.TestCase classes' };
  if (/cargo test/.test(command)) return { name: 'cargo', command, hint: '#[test] functions in a tests/ file or a #[cfg(test)] module' };
  if (/go test/.test(command)) return { name: 'go', command, hint: 'files named *_test.go with func TestXxx(t *testing.T)' };
  return { name: 'other', command, hint: 'next to the existing tests, in the same style' };
}

const MARK = /done[-_ ]means[:\s]+(dm\d+)/gi;
const SKIP = /(^|[\\/])(node_modules|\.git|\.sara-worktrees|dist|build|target|\.venv|venv|__pycache__)([\\/]|$)/;
const TEST_FILE = /(\.(test|spec)\.[cm]?[jt]sx?$|(^|[\\/])test_[\w-]+\.py$|_test\.(py|go)$|(^|[\\/])(tests?|__tests__|spec)[\\/].+\.(rs|py|[cm]?[jt]sx?|cs|kt|java|swift)$)/i;

/** Every "done-means: dmN" mark in the workspace's test files: the item id → "path :: the test's name". */
export function findTestMarks(dir: string, max = 4000): Map<string, string> {
  const out = new Map<string, string>();
  let seen = 0;
  const walk = (d: string, depth: number) => {
    if (depth > 6 || seen > max) return;
    let names: string[];
    try {
      names = readdirSync(d);
    } catch {
      return;
    }
    for (const n of names) {
      const abs = join(d, n);
      if (SKIP.test(abs.slice(dir.length))) continue;
      let st;
      try {
        st = statSync(abs);
      } catch {
        continue;
      }
      if (st.isDirectory()) walk(abs, depth + 1);
      else if (++seen <= max && st.size < 400_000 && TEST_FILE.test(abs.slice(dir.length))) {
        let text = '';
        try {
          text = readFileSync(abs, 'utf8');
        } catch {
          continue;
        }
        const lines = text.split(/\r?\n/);
        lines.forEach((line, i) => {
          for (const m of line.matchAll(MARK)) {
            const id = m[1].toLowerCase();
            if (out.has(id)) continue;
            // The test's name: a quoted name on this line or the next two (test('…'), it("…"), def test_x, fn x).
            const near = lines.slice(Math.max(0, i - 1), i + 3).join('\n');
            const name = /(?:test|it|describe)\s*\(\s*(['"`])(.+?)\1/.exec(near)?.[2] ?? /def\s+(test_\w+)/.exec(near)?.[1] ?? /fn\s+(\w+)/.exec(near)?.[1] ?? /func\s+(Test\w+)/.exec(near)?.[1];
            out.set(id, `${relative(dir, abs).split(sep).join('/')}${name ? ` :: ${clip(name, 120)}` : ''}`);
          }
        });
      }
    }
  };
  if (existsSync(dir)) walk(dir, 0);
  return out;
}

export type TestState = 'passing' | 'failing' | 'unknown';

/** Which linked tests pass, from one run's output (the test's name on a pass or fail line), else the run's exit. */
export function testStates(output: string, links: { id: string; test: string }[], ok: boolean): Map<string, TestState> {
  const lines = output.split(/\r?\n/);
  const FAIL = /(^|\s)(not ok\b|✕|✖|×|FAIL(ED)?\b|--- FAIL|failed\b)/;
  const PASS = /(^|\s)(ok\b|✓|✔|√|PASS(ED)?\b|--- PASS|passed\b)/;
  const out = new Map<string, TestState>();
  for (const l of links) {
    const name = l.test.split(' :: ')[1]?.trim();
    const hits = name ? lines.filter((x) => x.includes(name) || x.toLowerCase().includes(l.id)) : lines.filter((x) => x.toLowerCase().includes(l.id));
    if (hits.some((x) => FAIL.test(x))) out.set(l.id, 'failing');
    else if (hits.some((x) => PASS.test(x))) out.set(l.id, 'passing');
    else out.set(l.id, ok ? 'passing' : 'unknown');
  }
  return out;
}

export interface CoverageRow {
  id: string;
  feature: string;
  text: string;
  status: BriefItem<'doneMeans'>['status'];
  test: string | null;
  state: TestState | 'none';
  checkedAt: string | null;
}

/** Every done-means item of the project with its test and whether the test passes. */
export function coverage(app: AppContext, projectId: number): { rows: CoverageRow[]; covered: number; passing: number; total: number; framework: TestFramework | null } {
  const p = buildProject(app, projectId);
  const links = new Map((buildDb(app).prepare('SELECT * FROM build_test_links WHERE project_id = ?').all(p.id) as Row[]).map((r) => [String(r.done_id), r]));
  const rows = briefItems(app, p.id, 'doneMeans').map((d): CoverageRow => {
    const l = links.get(d.id);
    const test = d.test || (l ? String(l.test) : '') || null;
    return { id: d.id, feature: d.feature, text: d.text, status: d.status, test, state: l ? (String(l.state) as TestState) : test ? 'unknown' : 'none', checkedAt: l?.checked_at ? String(l.checked_at) : null };
  });
  let framework: TestFramework | null = null;
  try {
    framework = p.workspace ? (testFramework(codeDir(app, p)) ?? null) : null;
  } catch {
    framework = null;
  }
  return { rows, covered: rows.filter((r) => r.test).length, passing: rows.filter((r) => r.state === 'passing').length, total: rows.length, framework };
}

function link(app: AppContext, projectId: number, id: string, test: string, state: TestState, detail: string): void {
  buildDb(app)
    .prepare('INSERT INTO build_test_links (project_id, done_id, test, state, checked_at, detail) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(project_id, done_id) DO UPDATE SET test = excluded.test, state = excluded.state, checked_at = excluded.checked_at, detail = excluded.detail')
    .run(projectId, id, clip(test, 300), state, app.now().toISOString(), clip(detail, 2000));
}

/** Reads the marks, links each item to its test (the brief, by her) and runs the tests once. */
export async function checkCoverage(app: AppContext, projectId: number): Promise<ReturnType<typeof coverage>> {
  const p = buildProject(app, projectId);
  const dir = codeDir(app, p);
  const fw = testFramework(dir);
  if (!fw) throw new BuildError(en('No test framework found in this project. The toolchain doctor can help set one up.'), 409);
  const items = briefItems(app, p.id, 'doneMeans');
  const marks = findTestMarks(dir);
  const linked = items.flatMap((d) => {
    const test = marks.get(d.id.toLowerCase());
    return test ? [{ id: d.id, test }] : [];
  });
  for (const l of linked) {
    const d = items.find((x) => x.id === l.id)!;
    if (d.test !== l.test) updateBriefItem(app, p.id, 'doneMeans', l.id, { test: l.test }, 'her');
  }
  if (linked.length) {
    const r = await checkDeps.run(app, dir, 'tests', fw.command, AbortSignal.timeout(20 * 60_000), checkDeps.timeoutMs);
    const states = testStates(`${r.tail}\n${r.quote}`, linked, r.ok);
    for (const l of linked) link(app, p.id, l.id, l.test, states.get(l.id) ?? 'unknown', r.ok ? '' : r.quote);
  }
  return coverage(app, p.id);
}

/**
 * The function the done-means UI (group B) hands items to: she writes a test per item in the project's
 * own framework, in a coding chat of the project; when her turn ends the tests are linked and run.
 * `ids` empty: every item without a test.
 */
export async function testsFromDoneMeans(app: AppContext, projectId: number, ids: string[] = []): Promise<{ conversationId: string; items: string[]; done: Promise<ReturnType<typeof coverage>> }> {
  const p = buildProject(app, projectId);
  const dir = codeDir(app, p);
  const fw = testFramework(dir);
  if (!fw) throw new BuildError(en('No test framework found in this project. The toolchain doctor can help set one up.'), 409);
  const all = briefItems(app, p.id, 'doneMeans');
  const want = ids.length ? all.filter((d) => ids.includes(d.id)) : all.filter((d) => !d.test);
  if (!want.length) throw new BuildError(en('No done-means items to write tests for. Add some to the brief first.'));
  const conversationId = projectChat(app, p, `Tests: ${p.name}`);
  const prompt = [
    `Write tests for these "done means" items of the project, one test (or a small group) per item, in the project's own test framework (${fw.name}, run with: ${fw.command}). Put them ${fw.hint}.`,
    `Mark each test with its item id exactly like "done-means: dm3" in the test's name or in a comment right above it, so the app can link them.`,
    'Test what the item says from the outside (behaviour), not the code inside. Run the tests. A test that fails because the feature is not there yet is fine: say so; do not change the feature to make it pass unless that is clearly a small bug.',
    '',
    ...want.map((d) => `- ${d.id}: ${d.feature ? `${d.feature}: ` : ''}${d.text}`),
    '',
    `When you are done, list each item id with its test file and test name. ${ownerName(app)} sees which items have a passing test.`,
  ].join('\n');
  const done = herTurn(app, conversationId, prompt).then(() => checkCoverage(app, p.id).catch(() => coverage(app, p.id)));
  return { conversationId, items: want.map((d) => d.id), done };
}
