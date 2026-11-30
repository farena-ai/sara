// T166: the per-turn checks read a project's commands without the full project scan (no git, no walk).
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { turnReproNote } from '../src/done-gate.ts';
import { projectCommands, scanProject } from '../src/projectknow.ts';
import { tempDir } from './helpers.ts';

test('projectCommands: the same commands as the full scan, for each kind of project', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const cases: Record<string, Record<string, string>> = {
    npm: { 'package.json': JSON.stringify({ name: 'a', scripts: { test: 'node --test', build: 'tsc', typecheck: 'tsc --noEmit', start: 'node .' } }) },
    pnpm: { 'package.json': JSON.stringify({ scripts: { check: 'x', lint: 'y', dev: 'z' } }), 'pnpm-lock.yaml': '' },
    py: { 'pyproject.toml': '[tool.pytest.ini_options]\n' },
    rust: { 'Cargo.toml': '[package]\n', Makefile: 'test:\n\tcargo test\n' },
    go: { 'go.mod': 'module x\n' },
    make: { Makefile: 'build:\n\tcc x.c\nlint:\n\techo\n' },
    broken: { 'package.json': '{ not json', Makefile: 'test:\n\techo\n' },
    none: { 'notes.txt': 'hi' },
  };
  for (const [name, files] of Object.entries(cases)) {
    const p = join(dir, name);
    mkdirSync(p);
    for (const [f, body] of Object.entries(files)) writeFileSync(join(p, f), body);
    assert.deepEqual(projectCommands(p), scanProject(p, p).commands, name);
  }
  assert.deepEqual(projectCommands(join(dir, 'npm')), { test: 'npm test', build: 'npm run build', lint: 'npm run typecheck', run: 'npm run start' });
  assert.deepEqual(projectCommands(join(dir, 'pnpm')), { test: 'pnpm check', lint: 'pnpm lint', run: 'pnpm dev' });
  assert.equal(projectCommands(join(dir, 'broken')).test, 'make test');
  assert.deepEqual(projectCommands(join(dir, 'none')), {});
  assert.deepEqual(projectCommands(join(dir, 'missing')), {});
});

test('the repro note still names the project test command', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
  const note = turnReproNote('Fix the bug: add(2, 2) returns 5.', dir, 'Alex');
  assert.ok(note?.includes('npm test'), note);
  assert.equal(turnReproNote('Fix the bug: add(2, 2) returns 5.', join(dir, 'nothing-here'), 'Alex'), undefined);
});
