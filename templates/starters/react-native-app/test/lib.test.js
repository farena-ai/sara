import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { addItem, countLine, ordered, toggleItem } from '../lib.js';

const read = (f) => readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), 'utf8');

test('add, tick and order', () => {
  let l = addItem([], ' Water the plants ', 1);
  l = addItem(l, '   ', 2);
  l = addItem(l, 'Call Alex', 3);
  l = toggleItem(l, l[0].key);
  assert.deepEqual(ordered(l).map((x) => x.text), ['Call Alex', 'Water the plants']);
  assert.equal(countLine(l), '1 left');
});

test('the app is set up for plain React Native (no Expo)', () => {
  const app = JSON.parse(read('app.json'));
  assert.ok(app.name && app.displayName);
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.dependencies['react-native'] && !pkg.dependencies.expo);
  assert.equal(pkg.devDependencies['@react-native/metro-config'], pkg.dependencies['react-native']);
  assert.match(read('index.js'), /AppRegistry\.registerComponent\(name/);
  assert.match(read('App.js'), /from '\.\/lib\.js'/);
});
