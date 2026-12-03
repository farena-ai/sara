import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { addItem, countLine, ordered, toggleItem } from '../lib.js';

test('add, tick and order', () => {
  let l = addItem([], ' Water the plants ', 1);
  l = addItem(l, '   ', 2);
  l = addItem(l, 'Call Alex', 3);
  l = toggleItem(l, l[0].key);
  assert.deepEqual(ordered(l).map((x) => x.text), ['Call Alex', 'Water the plants']);
  assert.equal(countLine(l), '1 left');
});

test('the app is set up for Expo', () => {
  const app = JSON.parse(readFileSync(fileURLToPath(new URL('../app.json', import.meta.url)), 'utf8'));
  assert.ok(app.expo.name && app.expo.slug);
  const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));
  assert.ok(pkg.dependencies.expo && pkg.dependencies['react-native']);
  assert.match(readFileSync(fileURLToPath(new URL('../App.js', import.meta.url)), 'utf8'), /from '\.\/lib\.js'/);
});
