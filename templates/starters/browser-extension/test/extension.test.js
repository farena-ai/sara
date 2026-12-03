import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { countWords, readingMinutes, resultLine } from '../lib.js';

const here = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));

test('counting', () => {
  assert.equal(countWords('  one two  three '), 3);
  assert.equal(countWords(''), 0);
  assert.equal(readingMinutes(50), 1);
  assert.equal(readingMinutes(1000), 5);
  assert.equal(resultLine(0), '0 words, about 0 min to read');
});

test('a Manifest V3 extension with only the permissions it needs', () => {
  const m = JSON.parse(readFileSync(here('manifest.json'), 'utf8'));
  assert.equal(m.manifest_version, 3);
  assert.deepEqual(m.permissions.sort(), ['activeTab', 'scripting']);
  assert.equal(m.host_permissions, undefined);
  assert.ok(existsSync(here(m.action.default_popup)));
  for (const f of Object.values(m.icons)) assert.ok(existsSync(here(f)));
  assert.doesNotMatch(readFileSync(here('popup.html'), 'utf8'), /src="https?:/, 'no remote code');
});
