const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { wordCount } = require('../lib.js');

test('word count', () => {
  assert.deepEqual(wordCount('one two\nthree'), { words: 3, chars: 13, lines: 2 });
  assert.deepEqual(wordCount(''), { words: 0, chars: 0, lines: 0 });
});

test('the window is set up safely', () => {
  const main = readFileSync(join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /nodeIntegration: false/);
  assert.match(main, /sandbox: true/);
  assert.match(readFileSync(join(__dirname, '..', 'index.html'), 'utf8'), /Content-Security-Policy/);
});
