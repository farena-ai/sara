// T96 (B1): eval:all runs every eval that needs no paid model; the page per release has a table
// against the last release (read from its .json, or from an older page's table).
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { compareTable, EVAL_JOBS, evalPage, isCloudName, lastSaved, parsePage, versionLess, type EvalRun } from '../scripts/eval-all.ts';
import { ROOT, tempDir } from './helpers.ts';

const run = (id: string, ok: boolean, line: string): EvalRun => ({ id, what: id.toUpperCase(), ok, seconds: 1, line });

test('T96 eval:all: the offline evals all run without a model; the model evals only with --model', () => {
  const offline = EVAL_JOBS.filter((j) => !j.model).map((j) => j.id);
  for (const id of ['tools', 'crisis', 'memory-rank', 'claims', 'claims-made', 'contradict', 'learning', 'agenda', 'security', 'threat', 'redteam']) assert.ok(offline.includes(id), id);
  const withModel = EVAL_JOBS.filter((j) => j.model);
  assert.deepEqual(withModel.map((j) => j.id), ['tools-model', 'crisis-model', 'memory-model', 'consistency-model']);
  const cons = withModel.find((j) => j.id === 'consistency-model')!;
  assert.deepEqual(cons.model!('gemma4:31b-cloud', 'http://127.0.0.1:11431'), ['--model', 'gemma4:31b-cloud', '--swap', 'gemma4:31b-cloud', '--ollama', 'http://127.0.0.1:11431/v1'], 'the swap is the same model, never a local default');
  assert.ok(isCloudName('gemma4:31b-cloud') && isCloudName('glm-5.2:cloud') && !isCloudName('qwen3:8b'));
});

test('T96 eval:all: the table against the last release', () => {
  assert.ok(versionLess('3.43.0', '3.57.0') && versionLess('3.9.0', '3.10.0') && !versionLess('3.57.0', '3.57.0'));
  const last = { version: '3.43.0', at: '2026-11-24T00:00:00Z', runs: [run('tools', true, '97 of 137'), run('crisis', true, '10'), run('gone', true, 'x')] };
  const now = { version: '3.58.0', at: '2026-11-29T00:00:00Z', runs: [run('tools', true, '97 of 137'), run('crisis', false, '9'), run('agenda', true, '19')] };
  const rows = compareTable(now, last).join('\n');
  assert.match(rows, /\| tools \| ok: 97 of 137 \| ok: 97 of 137 \| same \|/);
  assert.match(rows, /\| crisis \| ok: 10 \| \*\*FAILED\*\*: 9 \| \*\*now fails\*\* \|/);
  assert.match(rows, /\| agenda \| not run \| ok: 19 \| new \|/);
  assert.match(rows, /\| gone \| ok: x \| not run \| not run now \|/);
  assert.match(compareTable(now, undefined).join('\n'), /No earlier release page/);
});

test('T96 eval:all: an older page (3.43.0, no .json) is read back, and the newest earlier release is the one compared', () => {
  const old = parsePage(readFileSync(join(ROOT, 'docs', 'results', '3.43.0-evals.md'), 'utf8'));
  assert.equal(old?.version, '3.43.0');
  assert.equal(old?.runs.length, 8);
  assert.equal(old?.runs[0].id, 'tools');
  const { dir, cleanup } = tempDir();
  try {
    writeFileSync(join(dir, '3.43.0-evals.md'), evalPage([run('tools', true, 'a')], { version: '3.43.0', at: '2026-11-24T00:00:00Z' }));
    writeFileSync(join(dir, '3.50.0-evals.json'), JSON.stringify({ version: '3.50.0', at: '2026-11-26T00:00:00Z', runs: [run('tools', true, 'b')] }));
    writeFileSync(join(dir, '3.60.0-evals.json'), JSON.stringify({ version: '3.60.0', at: '2026-12-01T00:00:00Z', runs: [] }));
    assert.equal(lastSaved(dir, '3.58.0')?.version, '3.50.0');
    assert.equal(lastSaved(dir, '3.50.0')?.version, '3.43.0');
    assert.equal(lastSaved(dir, '3.43.0'), undefined);
  } finally {
    cleanup();
  }
});
