// T166: tool sizes are counted once per spec, not on every turn.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearSizes, specTokens, tokensOf } from '../src/lean.ts';

test('tool sizes: counted once per spec, again when the spec changes or the list is cleared', () => {
  const spec: { name: string; description: string; parameters: Record<string, unknown> } = { name: 'demo_tool', description: 'Does a demo thing.', parameters: { type: 'object', properties: { a: { type: 'string' } } } };
  const tool = { spec };
  const want = (s: object) => Math.ceil(JSON.stringify(s).length / 4);
  assert.equal(specTokens(tool), want(spec));
  const real = JSON.stringify;
  let calls = 0;
  JSON.stringify = ((...a: Parameters<typeof real>) => (calls++, real(...a))) as typeof real;
  try {
    for (let i = 0; i < 50; i++) specTokens(tool);
    assert.equal(calls, 0, 'a known spec is not turned into JSON again');
  } finally {
    JSON.stringify = real;
  }
  spec.description = 'Does a demo thing, now with a much longer description than before.';
  assert.equal(specTokens(tool), want(spec), 'a changed description is counted again');
  spec.parameters = { type: 'object', properties: { a: { type: 'string' }, b: { type: 'number', description: 'more' } } };
  assert.equal(specTokens(tool), want(spec), 'new parameters are counted again');
  assert.equal(tokensOf([tool, { spec: { ...spec, name: 'other' } }]), want(spec) + want({ ...spec, name: 'other' }));
  clearSizes();
  assert.equal(specTokens(tool), want(spec));
});
