// T208 group C: the shared rig for the build loop tests (test/t208c-*.test.ts). A temp data folder,
// a project "Shop" with a real git workspace (local only, no remote), a document project "Grant
// report" without one, task worktrees, a fake of her background turns (scripted per test) and a
// stand-in for the project's checks. No model, no network. Invented owner: Alex.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChatEvent, TurnOptions } from '../src/chat.ts';
import { checkDeps } from '../src/build/checks.ts';
import { buildDeps } from '../src/build/card-loop.ts';
import type { CheckResult } from '../src/persist.ts';
import { gitRunner, Worktrees } from '../src/worktrees.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

export const NOW = '2026-12-03T15:00:00.000Z';

export function gitIn(dir: string, ...args: string[]): string {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

export interface TurnCall {
  conversationId: string;
  content: string;
  opts: TurnOptions;
}
export type Script = (call: TurnCall, emit: (ev: ChatEvent) => void, app: TestApp) => Promise<void> | void;

export interface BuildRig {
  app: TestApp;
  dir: string;
  wsDir: string;
  shop: number;
  doc: number;
  turns: TurnCall[];
  /** What her next turns do (default: nothing, a short reply). */
  script: { fn: Script };
  /** The checks' answers, in order (default: all pass). */
  checks: Partial<CheckResult>[];
  pushes: string[];
}

const ok = (kind: string, command: string): CheckResult => ({ kind: kind as CheckResult['kind'], command, ok: true, exitCode: 0, timedOut: false, key: null, quote: '', tail: 'ok 1 - all\n# pass 1', ms: 1 });

export function buildRig(t: { after: (fn: () => void | Promise<void>) => void }, o: { git?: boolean } = {}): BuildRig {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date(NOW) };
  const app = makeApp(dir, clock);
  app.settings.update({ ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: '2026-11-01T00:00:00Z' } as never);
  const wsDir = join(dir, 'workspaces', 'shop');
  mkdirSync(wsDir, { recursive: true });
  writeFileSync(join(wsDir, 'package.json'), `${JSON.stringify({ name: 'shop', version: '1.0.0', scripts: { test: 'node --test' } }, null, 2)}\n`);
  if (o.git !== false) {
    gitIn(wsDir, 'init', '-q', '-b', 'main');
    gitIn(wsDir, 'config', 'user.email', 'alex@example.com');
    gitIn(wsDir, 'config', 'user.name', 'Alex');
    gitIn(wsDir, 'config', 'commit.gpgsign', 'false');
    gitIn(wsDir, 'add', '-A');
    gitIn(wsDir, 'commit', '-q', '-m', 'First version');
  }
  app.worktrees = new Worktrees(app.store.db, () => clock.now, gitRunner({ GIT_AUTHOR_NAME: 'Sara', GIT_COMMITTER_NAME: 'Sara', GIT_AUTHOR_EMAIL: 'sara@example.com', GIT_COMMITTER_EMAIL: 'sara@example.com' }));
  const shop = app.planner!.projectId('Shop')!;
  app.planner!.updateProject(shop, { workspace: 'shop' });
  const doc = app.planner!.projectId('Grant report')!;
  const turns: TurnCall[] = [];
  const script: BuildRig['script'] = { fn: (_c, emit) => emit({ type: 'token', text: 'Done.' }) };
  app.runTracked = async (conversationId, content, onEvent, opts = {}) => {
    const call = { conversationId, content, opts };
    turns.push(call);
    await script.fn(call, onEvent, app);
  };
  app.stopTurn = () => true;
  const pushes: string[] = [];
  app.push = { notifyOwner: async (title: string) => void pushes.push(title) } as never;
  const checks: Partial<CheckResult>[] = [];
  const saved = { run: checkDeps.run, git: buildDeps.git };
  checkDeps.run = async (_app, _dir, kind, command) => ({ ...ok(kind, command), ...(checks.shift() ?? {}) });
  t.after(async () => {
    checkDeps.run = saved.run;
    buildDeps.git = saved.git;
    await new Promise((r) => setTimeout(r, 30));
    app.store.close();
    cleanup();
  });
  return { app, dir, wsDir, shop, doc, turns, script, checks, pushes };
}

/** A tool call and its result as her turn reports them. */
export function toolRun(emit: (ev: ChatEvent) => void, id: string, name: string, args: Record<string, unknown>, output: string, status: 'ok' | 'error' = 'ok'): void {
  emit({ type: 'tool_call', id, name, summary: name, args } as ChatEvent);
  emit({ type: 'tool_result', id, name, status, output, ms: 1 } as ChatEvent);
}

/** Waits for a condition (background work ending). */
export async function until<T>(f: () => T | undefined | false | null, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 20));
  }
}
