// Every script the web app ships must at least parse: one broken string in web/app.js once stopped the
// whole page from loading while every other test passed (they read the source as text).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.ts';

function scripts(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== 'vendor' && name !== 'node_modules' && name !== 'i18n' && name !== 'help-index') scripts(p, out);
    } else if (name.endsWith('.js') && !name.endsWith('.min.js')) out.push(p);
  }
  return out;
}

test('web: every shipped script parses (node --check)', () => {
  const bad: string[] = [];
  for (const f of scripts(join(ROOT, 'web'))) {
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    if (r.status !== 0) bad.push(`${relative(ROOT, f)}: ${(r.stderr || '').split('\n').slice(0, 4).join(' ').trim()}`);
  }
  assert.deepEqual(bad, []);
});
