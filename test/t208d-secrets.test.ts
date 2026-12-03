// T208 D item 28: project secrets. Values go to the vault and into the environment of her commands
// (owner only), never back out: the list has names, output is masked, .env.example has names only and
// a commit whose added lines hold a value is refused. Invented owner: Alex.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { addedLines, checkName, commandEnvFor, leakWarning, listSecrets, maskValues, namesIn, projectEnv, removeSecret, secretsInText, setSecret, writeEnvExample } from '../src/platform/secrets.ts';
import { secretVaultKey } from '../src/platform/db.ts';
import { dropPlatform } from '../src/platform/common.ts';
import { makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-12-03T15:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Shop app')!;
  return { app, dir, pid };
}

test('t208d secrets: names and notes are listed, values only in the vault; reserved and bad names refused', (t) => {
  const { app, pid } = setup(t);
  const v = setSecret(app, pid, 'STRIPE_KEY', 'sk_test_alex_123456', 'Payments (test mode)');
  assert.deepEqual([v.name, v.set, v.note], ['STRIPE_KEY', true, 'Payments (test mode)']);
  assert.equal(app.vault.get(secretVaultKey(pid, 'STRIPE_KEY')), 'sk_test_alex_123456');
  assert.ok(!JSON.stringify(listSecrets(app, pid)).includes('sk_test_alex'), 'the list never carries a value');
  // A note-only change keeps the value.
  setSecret(app, pid, 'STRIPE_KEY', undefined, 'Payments');
  assert.equal(projectEnv(app, pid).STRIPE_KEY, 'sk_test_alex_123456');
  assert.throws(() => setSecret(app, pid, 'NEW_ONE', ''), /Give the value/);
  for (const bad of ['PATH', 'git_dir', 'SARA_TOKEN', 'LD_PRELOAD', '1ABC', 'has space', '']) assert.throws(() => checkName(bad), Error, bad);
  assert.equal(removeSecret(app, pid, 'STRIPE_KEY'), true);
  assert.equal(app.vault.has(secretVaultKey(pid, 'STRIPE_KEY')), false);
  assert.equal(removeSecret(app, pid, 'STRIPE_KEY'), false);
});

test('t208d secrets: her commands get them in the owner app only; output masked; leaks found in added lines only', (t) => {
  const { app, pid } = setup(t);
  setSecret(app, pid, 'API_TOKEN', 'tok-alex-98765');
  assert.deepEqual(commandEnvFor(app, { projectId: pid }), { API_TOKEN: 'tok-alex-98765' });
  assert.deepEqual(commandEnvFor(app, { projectId: null } as never), {});
  for (const k of ['member', 'demo', 'offRecord'] as const) {
    const other = Object.assign(Object.create(app), { [k]: k === 'member' ? { id: 2, name: 'Sam' } : true });
    assert.deepEqual(commandEnvFor(other, { projectId: pid }), {}, k);
  }
  assert.equal(maskValues('token is tok-alex-98765 ok', projectEnv(app, pid)), 'token is *** ok');
  const diff = ['--- a/config.js', '+++ b/config.js', '-const t = process.env.API_TOKEN;', '+const t = "tok-alex-98765";', ' unchanged tok-alex-98765'].join('\n');
  assert.equal(addedLines(diff), 'const t = "tok-alex-98765";');
  assert.deepEqual(secretsInText(app, pid, addedLines(diff)), ['API_TOKEN']);
  assert.deepEqual(secretsInText(app, pid, 'const t = process.env.API_TOKEN;'), []);
  assert.match(leakWarning(['API_TOKEN']), /Not committed.*process\.env\.API_TOKEN/);
  assert.ok(!leakWarning(['API_TOKEN']).includes('tok-alex'));
});

test('t208d secrets: .env.example has names only and keeps the names already there', (t) => {
  const { app, dir, pid } = setup(t);
  const ws = join(dir, 'ws');
  mkdirSync(ws);
  writeFileSync(join(ws, '.env.example'), 'DATABASE_URL=postgres://alex:pw@localhost/shop\n# comment\nPORT=3000\n');
  setSecret(app, pid, 'STRIPE_KEY', 'sk_test_alex_123456', 'Payments');
  const r = writeEnvExample(app, pid, ws);
  const text = readFileSync(join(ws, '.env.example'), 'utf8');
  assert.deepEqual(r.names.sort(), ['DATABASE_URL', 'PORT', 'STRIPE_KEY']);
  assert.ok(!text.includes('sk_test') && !text.includes('pw@') && !text.includes('3000'), 'no values at all');
  assert.match(text, /# Payments\nSTRIPE_KEY=\n/);
  assert.deepEqual(namesIn(text).sort(), ['DATABASE_URL', 'PORT', 'STRIPE_KEY']);
  // Deleting the project drops its secrets from the vault too.
  dropPlatform(app, pid);
  assert.equal(app.vault.has(secretVaultKey(pid, 'STRIPE_KEY')), false);
  assert.deepEqual(listSecrets(app, pid), []);
});

test('t208d secrets: the shell tool and start_job get the environment, git_commit checks the staged diff', () => {
  const callSrc = readFileSync(join(ROOT, 'src', 'tool-call.ts'), 'utf8');
  assert.match(callSrc, /commandEnv: \(\) => commandEnvFor\(env\.app, env\.conv\)/);
  const builtin = readFileSync(join(ROOT, 'src', 'tools', 'builtin.ts'), 'utf8');
  assert.match(builtin, /ctx\.commandEnv\?\.\(\)/);
  assert.match(builtin, /maskValues\(/);
  const coding = readFileSync(join(ROOT, 'src', 'tools', 'coding.ts'), 'utf8');
  assert.match(coding, /diff', '--cached'|diff --cached/);
  assert.match(coding, /secretsInText\(/);
  assert.match(coding, /leakWarning\(/);
});
