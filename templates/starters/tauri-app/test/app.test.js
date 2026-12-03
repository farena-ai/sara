import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cleanName } from '../src/lib.js';

const here = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));

test('names', () => {
  assert.equal(cleanName('  Alex  '), 'Alex');
  assert.equal(cleanName(''), 'friend');
  assert.equal(cleanName('x'.repeat(60)).length, 40);
});

test('the Tauri settings point at the page and the command is listed', () => {
  const conf = JSON.parse(readFileSync(here('src-tauri/tauri.conf.json'), 'utf8'));
  assert.ok(existsSync(here(`src-tauri/${conf.build.frontendDist}/index.html`)));
  assert.ok(conf.app.security.csp);
  const rs = readFileSync(here('src-tauri/src/main.rs'), 'utf8');
  assert.match(rs, /generate_handler!\[greet\]/);
  assert.match(readFileSync(here('src/main.js'), 'utf8'), /invoke\('greet'/);
});
