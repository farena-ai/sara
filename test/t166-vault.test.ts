// T166: the vault looks at its file's stamp at most once a second on reads.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Vault, VAULT_RECHECK_MS } from '../src/vault.ts';
import { tempDir } from './helpers.ts';

test('vault: reads look at the file at most once a second, but see this process\'s writes and check before writing', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-30T12:00:00Z') });
  const key = randomBytes(32).toString('base64');
  const a = join(dir, 'a');
  const other = join(dir, 'other');
  mkdirSync(a);
  mkdirSync(other);
  const v1 = new Vault(a, key);
  const v2 = new Vault(a, key);
  v1.set('one', '1');
  assert.equal(v2.get('one'), '1', 'another instance in this process sees a write at once');
  // Another process writes the file (the same key, written elsewhere and copied over).
  const outside = new Vault(other, key);
  outside.set('one', '1');
  outside.set('two', '2');
  assert.equal(v2.get('two'), undefined);
  copyFileSync(join(other, 'secrets.enc'), join(a, 'secrets.enc'));
  assert.equal(v2.get('two'), undefined, 'within the second: no new look at the file');
  t.mock.timers.tick(VAULT_RECHECK_MS);
  assert.equal(v2.get('two'), '2', 'after it: the other process\'s write is read');
  outside.set('three', '3');
  copyFileSync(join(other, 'secrets.enc'), join(a, 'secrets.enc'));
  v2.set('four', '4');
  const fresh = new Vault(a, key);
  assert.deepEqual([fresh.get('two'), fresh.get('three'), fresh.get('four')], ['2', '3', '4'], 'a write never puts back an old list');
});
