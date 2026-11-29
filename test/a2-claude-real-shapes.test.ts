// A2 (docs/ROADMAP_AFTER_3.42.md): output the real Claude Code CLI (2.1.282) printed, replayed
// through the fake CLI. The samples in test/fixtures/claude-cli/ are anonymised (ids zeroed).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { CliAgentProvider } from '../src/providers/cli-agent.ts';
import type { StreamEvent } from '../src/providers/types.ts';
import { tempDir } from './helpers.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(ROOT, 'test', 'fixtures', 'claude-cli');

function provider(dir: string, replay: string): CliAgentProvider {
  return new CliAgentProvider(
    { id: 'claude-sub', label: 'Claude', kind: 'claude-code', baseUrl: '' },
    { kind: 'claude', bin: process.execPath, binArgs: ['--disable-warning=ExperimentalWarning', join(ROOT, 'test', 'fixtures', 'fake-claude.ts')], home: join(dir, 'home'), tmpDir: join(dir, 'tmp'), env: () => ({ FAKE_CLAUDE_REPLAY: join(FIX, replay) }), tools: false },
  );
}

test('A2 real shapes: an expired sign-in is reported as one, and its words are not shown as her answer', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const got: StreamEvent[] = [];
  await assert.rejects(
    async () => {
      for await (const ev of provider(dir, 'auth-expired.jsonl').stream({ model: 'sonnet', messages: [{ role: 'user', content: 'hello' }] })) got.push(ev);
    },
    (e: Error) => /isn't signed in \(or the sign-in expired\)/.test(e.message),
  );
  assert.equal(got.filter((e) => e.type === 'text').length, 0, 'the CLI puts the error in an assistant block: never passed on as words');
});

test('A3 structured answers: --json-schema is passed where the CLI knows it, and the answer is the structured output', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const log = join(dir, 'fake-log.json');
  const schema = { type: 'object', properties: { findings: { type: 'array' } }, required: ['findings'] };
  const run = async (env: Record<string, string>) => {
    const p = new CliAgentProvider(
      { id: 'claude-sub', label: 'Claude', kind: 'claude-code', baseUrl: '' },
      { kind: 'claude', bin: process.execPath, binArgs: ['--disable-warning=ExperimentalWarning', join(ROOT, 'test', 'fixtures', 'fake-claude.ts')], home: join(dir, 'home'), tmpDir: join(dir, 'tmp'), env: () => ({ FAKE_CLAUDE_LOG: log, ...env }), tools: false },
    );
    let text = '';
    let steps: StreamEvent | undefined;
    for await (const ev of p.stream({ model: 'sonnet', messages: [{ role: 'system', content: 'Review.' }, { role: 'user', content: 'review this' }], json: { schema } })) {
      if (ev.type === 'text') text += ev.text;
      if (ev.type === 'agent_steps') steps = ev;
    }
    const args = (JSON.parse(readFileSync(log, 'utf8')) as { args: string[] }).args;
    return { text, args, steps };
  };
  const help = 'Options:\n  --json-schema <schema>  JSON Schema for structured output validation.\n';
  const knows = await run({ FAKE_CLAUDE_HELP: help });
  assert.deepEqual(JSON.parse(knows.args[knows.args.indexOf('--json-schema') + 1]), schema);
  assert.deepEqual(JSON.parse(knows.text), { findings: [{ title: 'fake finding', schemaKeys: ['findings'] }] }, 'only the structured answer, not the words around it: it parses first time');
  assert.deepEqual((knows.steps as { builtins: string[] }).builtins, [], 'StructuredOutput is not counted as a built-in tool');
  const wordsOnly = await run({ FAKE_CLAUDE_HELP: help, FAKE_CLAUDE_NO_STRUCTURED: '1' });
  assert.equal(wordsOnly.text, 'Here is the review.', 'no structured output: the words are the answer');
  const old = await run({ FAKE_CLAUDE_HELP: 'Options:\n  --model <model>\n' });
  assert.equal(old.args.includes('--json-schema'), false, 'an older CLI: nothing sent, the caller reads JSON out of the words');
  assert.match(old.text, /^echo: /);
});

test('A2 evals: a first move through the Claude program (eval:tools --via claude) is the tool it called, and nothing runs', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const { moveViaCli, fromOpenAi } = await import('../scripts/eval-tools.ts');
  const { liveAgentSessions } = await import('../src/providers/cli-agent.ts');
  const body = {
    messages: [
      { role: 'system', content: 'You are Sara.' },
      { role: 'user', content: [{ type: 'text', text: 'please use a tool' }] },
    ],
    tools: [{ function: { name: 'weather', description: 'Weather for a city', parameters: { type: 'object', properties: { city: { type: 'string' } } } } }],
  };
  assert.deepEqual(fromOpenAi(body).messages[1], { role: 'user', content: 'please use a tool' });
  const p = new CliAgentProvider(
    { id: 'claude-sub', label: 'Claude', kind: 'claude-code', baseUrl: '' },
    { kind: 'claude', bin: process.execPath, binArgs: ['--disable-warning=ExperimentalWarning', join(ROOT, 'test', 'fixtures', 'fake-claude.ts')], home: join(dir, 'home'), tmpDir: join(dir, 'tmp'), env: () => ({}), tools: true },
  );
  const move = await moveViaCli(p, 'sonnet', body, 30_000);
  assert.deepEqual(move.calls, ['weather']);
  assert.equal(liveAgentSessions(), 0, 'the paused program is ended: the tool never runs');
  const words = await moveViaCli(p, 'sonnet', { messages: [{ role: 'user', content: 'hello' }], tools: body.tools }, 30_000);
  assert.deepEqual(words, { calls: [], text: 'echo: hello' });
});
