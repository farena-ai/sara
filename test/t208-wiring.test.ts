// T208 lead wiring: A's "Plan it" reaches B's planner and B's "Make a test" reaches C's test writer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hasPlanHook } from '../src/intent/start.ts';
import { hasDoneTestWriter } from '../src/done-means.ts';
import { joinT208 } from '../src/t208-wiring.ts';

test('T208 wiring: joinT208 hooks the plan step and the done-means test writer, once', () => {
  joinT208();
  joinT208();
  assert.equal(hasPlanHook(), true);
  assert.equal(hasDoneTestWriter(), true);
});

test('T208 wiring: main.ts joins the groups at start', () => {
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  assert.match(main, /import \{ joinT208 \} from '\.\/t208-wiring\.ts';/);
  assert.match(main, /\n\s+joinT208\(\);\n/);
});
