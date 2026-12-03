import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addItem, parseList, removeItem, summary, toggleItem } from '../lib.js';

test('add, tick, remove and count', () => {
  let list = addItem([], '  Buy   milk ', 1);
  list = addItem(list, '', 2);
  list = addItem(list, 'Call Alex', 3);
  assert.deepEqual(list.map((x) => x.text), ['Buy milk', 'Call Alex']);
  list = toggleItem(list, list[0].id);
  assert.equal(summary(list), '1 to do, 1 done');
  list = removeItem(list, list[1].id);
  assert.equal(list.length, 1);
});

test('a saved list reads back; bad data reads as empty', () => {
  const list = addItem([], 'One', 1);
  assert.deepEqual(parseList(JSON.stringify(list)), list);
  assert.deepEqual(parseList('not json'), []);
  assert.deepEqual(parseList(null), []);
  assert.deepEqual(parseList('[{"id":1}]'), []);
});
