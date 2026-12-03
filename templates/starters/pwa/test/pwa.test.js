import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { FILES } from '../sw.js';

const here = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));

test('the manifest makes it installable', () => {
  const m = JSON.parse(readFileSync(here('manifest.json'), 'utf8'));
  for (const k of ['name', 'short_name', 'start_url', 'display', 'icons']) assert.ok(m[k], k);
  assert.equal(m.display, 'standalone');
  for (const icon of m.icons) assert.ok(existsSync(here(icon.src)), icon.src);
});

test('the page links the manifest and registers the service worker', () => {
  const html = readFileSync(here('index.html'), 'utf8');
  assert.match(html, /<link rel="manifest" href="manifest.json">/);
  assert.match(readFileSync(here('app.js'), 'utf8'), /serviceWorker\.register\('sw\.js'\)/);
});

test('every file the service worker keeps for offline exists', () => {
  for (const f of FILES.filter((x) => x !== './')) assert.ok(existsSync(here(f)), f);
});
