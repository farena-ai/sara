// F12: Grok's own tools, used where they help (src/grok-search.ts, src/providers/cli-agent.ts).
// Driven through test/fixtures/fake-grok.ts, which honours the Grok CLI's tool flags the way Grok CLI
// 1.0.25 documents them (and treats an empty --tools as "no allow list", as seen on the owner's server).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { GROK_SEARCH_RULE, grokToolArgs, grokToolHint, selfSearchAllowed, sourcesLine, urlsIn } from '../src/grok-search.ts';
import { CliAgentProvider, liveAgentSessions } from '../src/providers/cli-agent.ts';
import type { ChatMessage, StreamEvent, ToolSpec } from '../src/providers/types.ts';
import { ROOT, tempDir } from './helpers.ts';

const FAKE = join(ROOT, 'test', 'fixtures', 'fake-grok.ts');

function grok(t: { after: (fn: () => void) => void }, extraEnv: Record<string, string> = {}) {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const log = join(dir, 'fake-grok-log.json');
  const rt = { kind: 'grok' as const, bin: process.execPath, binArgs: ['--disable-warning=ExperimentalWarning', FAKE], home: join(dir, 'agents', 'grok'), tmpDir: join(dir, 'tmp'), env: () => ({ FAKE_GROK_LOG: log, ...extraEnv }), tools: true };
  const p = new CliAgentProvider({ id: 'grok-sub', label: 'Grok', kind: 'grok-cli', baseUrl: '' }, rt);
  const run = async (messages: ChatMessage[], o: { tools?: ToolSpec[]; selfSearch?: boolean } = {}) => {
    const evs: StreamEvent[] = [];
    for await (const ev of p.stream({ model: 'grok-4.6', messages, tools: o.tools ?? [], ...(o.selfSearch ? { selfSearch: true } : {}) })) evs.push(ev);
    return evs;
  };
  const seen = () => JSON.parse(readFileSync(log, 'utf8')) as { args: string[]; system: string; tools: string[]; ran: string[]; backendSearch: string | null };
  return { p, run, seen };
}
const say = (evs: StreamEvent[]) => evs.filter((e) => e.type === 'text').map((e) => (e as { text: string }).text).join('');
const steps = (evs: StreamEvent[]) => evs.find((e) => e.type === 'agent_steps') as Extract<StreamEvent, { type: 'agent_steps' }> | undefined;
const user = (content: string): ChatMessage[] => [{ role: 'system', content: 'You are Sara.' }, { role: 'user', content }];

test('F12: the flags of 3.52.0 were not enough: with --tools \'\' alone the fake (like the owner\'s server) runs its own grep', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const promptFile = join(dir, 'prompt.txt');
  const log = join(dir, 'log.json');
  writeFileSync(promptFile, 'please use grep on it');
  const old = ['--prompt-file', promptFile, '--output-format', 'streaming-messages-json', '--system-prompt-override', 'You are Sara.', '--tools', '', '--disable-web-search', '--no-subagents', '--no-plan', '--permission-mode', 'dontAsk', '-m', 'grok-4.6'];
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', FAKE, ...old], { env: { ...process.env, FAKE_GROK_LOG: log }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(readFileSync(log, 'utf8')).ran, ['grep'], 'the old flags left grep on');
  const now = grokToolArgs({ selfSearch: false, knowsDisallowed: true, knowsDeny: true });
  const off = now[now.indexOf('--disallowed-tools') + 1]!.split(',');
  for (const t of ['grep', 'read_file', 'list_dir', 'run_terminal_cmd', 'search_replace', 'web_search', 'x_search', 'web_fetch', 'memory_search', 'Agent']) assert.ok(off.includes(t), t);
  assert.ok(!off.includes('search_tool') && !off.includes('use_tool'), 'the way to her tools stays');
  for (const r of ['Bash', 'Read', 'Grep', 'WebFetch', 'WebSearch']) assert.ok(now.join(' ').includes(`--deny ${r}`), r);
  assert.ok(now.includes('--disable-web-search'));
  // A CLI whose --help lists neither flag gets only what it knows.
  const bare = grokToolArgs({ selfSearch: false, knowsDisallowed: false, knowsDeny: false });
  assert.ok(!bare.includes('--disallowed-tools') && !bare.includes('--deny'));
  // Grok's own search: only web/X search come back, never fetch or the file tools.
  const s = grokToolArgs({ selfSearch: true, knowsDisallowed: true, knowsDeny: true });
  const sOff = s[s.indexOf('--disallowed-tools') + 1]!.split(',');
  assert.ok(!sOff.includes('web_search') && !sOff.includes('x_search') && sOff.includes('web_fetch') && sOff.includes('grep'));
  assert.ok(!s.includes('--disable-web-search') && !s.join(' ').includes('--deny WebSearch') && s.join(' ').includes('--deny WebFetch'));
});

test('F12: built-ins are really off: the fake Grok CLI offers no grep and runs none', async (t) => {
  const g = grok(t);
  const evs = await g.run(user('please use grep on it'));
  assert.equal(say(evs), 'Nothing to grep here.');
  const s = g.seen();
  assert.deepEqual(s.ran, [], 'its own grep never ran');
  assert.deepEqual(s.tools, [], `no built-in offered (got ${s.tools.join(', ')})`);
  assert.equal(s.backendSearch, '0', 'backend web and X search off');
  assert.ok(steps(evs), 'the step count arrives');
  assert.deepEqual(steps(evs)!.builtins, []);
});

test('F12: a Grok CLI too old to list --disallowed-tools still gets the --deny rules, and grep is blocked by them', async (t) => {
  const g = grok(t, { FAKE_GROK_HELP: 'Usage: grok\n  --tools <TOOLS>\n  --deny <RULE>\n' });
  await g.run(user('please use grep on it'));
  const s = g.seen();
  assert.ok(!s.args.includes('--disallowed-tools'), 'not sent to a CLI that does not know it');
  assert.ok(s.args.includes('--deny'));
  assert.deepEqual(s.ran, [], 'denied, so it did not run');
});

test('F12: fewer steps: her pinned tools are called with use_tool at once; others still go through search_tool', async (t) => {
  const g = grok(t);
  const tools: ToolSpec[] = [
    { name: 'recall', description: 'Search her past conversations.', parameters: { type: 'object', properties: { query: { type: 'string' } } } },
    { name: 'get_weather', description: 'Weather.', parameters: { type: 'object' } },
  ];
  const once = async (prompt: string, result: string) => {
    const msgs = user(prompt);
    const first = await g.run(msgs, { tools });
    const call = first.find((e) => e.type === 'tool_call') as { call: { id: string; name: string; arguments: Record<string, unknown> } };
    assert.ok(call, 'her tool call reached Sara');
    msgs.push({ role: 'assistant', content: '', toolCalls: [call.call] }, { role: 'tool', toolCallId: call.call.id, name: call.call.name, content: result });
    const rest = await g.run(msgs, { tools });
    assert.equal(say(rest), `Tool said: ${result}`);
    return { name: call.call.name, steps: steps(rest)! };
  };
  const pinned = await once('please use a tool tool:recall', 'found it');
  assert.equal(pinned.name, 'recall');
  assert.equal(pinned.steps.searchTool, 0, 'no search_tool step for a pinned tool');
  assert.equal(pinned.steps.useTool, 1);
  assert.equal(pinned.steps.saraCalls, 1);
  assert.match(g.seen().system, /sara__recall: Search her past conversations\.\n {2}input schema: /);
  assert.match(g.seen().system, /1 more tools are there: find one with search_tool/);
  const other = await once('please use a tool tool:get_weather', 'rain');
  assert.equal(other.name, 'get_weather');
  assert.equal(other.steps.searchTool, 1, 'an unpinned tool still takes the search_tool step');
  assert.ok(other.steps.steps > pinned.steps.steps, `more model steps without the hint (${other.steps.steps} vs ${pinned.steps.steps})`);
  assert.equal(liveAgentSessions(), 0);
});

test('F12: Grok searching the web itself: only when asked for, and the search and its sources come back to Sara', async (t) => {
  const g = grok(t);
  // Off (the default): no search tool, and the rule is not in its instructions.
  assert.equal(say(await g.run(user('please search the web for Node'))), 'I cannot search the web here.');
  assert.ok(g.seen().args.includes('--disable-web-search'));
  assert.doesNotMatch(g.seen().system, /Searching the web yourself/);
  // On for this call.
  const evs = await g.run(user('please search the web for Node'), { selfSearch: true });
  const hit = evs.find((e) => e.type === 'self_search') as Extract<StreamEvent, { type: 'self_search' }>;
  assert.equal(hit.query, 'newest Node.js version');
  assert.deepEqual(hit.sources.map((s) => s.url), ['https://news.example.org/node-25', 'https://blog.example.com/node']);
  assert.equal(hit.sources[0]!.title, 'Node.js 25 released');
  assert.ok(g.seen().system.includes(GROK_SEARCH_RULE));
  assert.equal(g.seen().backendSearch, null, 'backend search left on');
  assert.equal(steps(evs)!.selfSearches, 1);
  // X search answers as a tool result: its addresses are the sources.
  const x = await g.run(user('please x search the launch'), { selfSearch: true });
  const xh = x.find((e) => e.type === 'self_search') as Extract<StreamEvent, { type: 'self_search' }>;
  assert.equal(xh.query, 'launch today');
  assert.deepEqual(xh.sources, [{ url: 'https://x.com/example/status/123' }]);
});

test('F12: the gate: never in a private chat, private local mode, an adult turn or a turn that is not his own', () => {
  const g = { on: true, privateChat: false, privateLocal: false, adult: false, ordinary: true };
  assert.equal(selfSearchAllowed(g), true);
  assert.equal(selfSearchAllowed({ ...g, on: false }), false, 'off by default');
  assert.equal(selfSearchAllowed({ ...g, privateChat: true }), false);
  assert.equal(selfSearchAllowed({ ...g, privateLocal: true }), false);
  assert.equal(selfSearchAllowed({ ...g, adult: true }), false);
  assert.equal(selfSearchAllowed({ ...g, ordinary: false }), false);
});

test('F12: the Grok-vs-Sara search eval runs nothing by itself, and its report counts what a person need not grade', async () => {
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'scripts', 'eval-grok-search.ts')], { encoding: 'utf8', env: { ...process.env, SARA_GROK_BIN: join(ROOT, 'no-such-grok') } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /15 questions\. Nothing was run\./);
  const ci = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'scripts', 'eval-grok-search.ts'), '--run', '--grok-home', 'x'], { encoding: 'utf8', env: { ...process.env, CI: '1' } });
  assert.notEqual(ci.status, 0, 'never on CI');
  const { QUESTIONS, report, scoreReply } = await import('../scripts/eval-grok-search.ts');
  assert.equal(QUESTIONS.length, 15);
  assert.deepEqual(scoreReply('Node 25 (https://nodejs.org/en/blog/x).'), { links: 1, sites: ['nodejs.org'], unsure: false });
  assert.equal(scoreReply('I could not find it.').unsure, true);
  const md = report([{ id: 1, arm: 'grok', ms: 2000, reply: 'See https://a.example/x', searched: 1, sources: [] }, { id: 1, arm: 'sara', ms: 4000, reply: 'Not sure.', searched: 1, sources: [] }], { model: 'grok-4.6', date: '2026-11-29' });
  assert.match(md, /- grok: 1 answers, median 2\.0 s, 1 named a link/);
  assert.match(md, /- sara: 1 answers, median 4\.0 s, 0 named a link, 1 said they were not sure/);
  assert.match(md, /quality 0-2/);
});

test('F12: a reply that names none of its sources gets a sources line; one that names one is left alone', () => {
  const hits = [{ query: 'q', sources: [{ url: 'https://news.example.org/a', title: 'A' }, { url: 'https://news.example.org/b' }, { url: 'https://other.example.com/c' }] }];
  assert.equal(sourcesLine('It came out this week (news.example.org).', hits), '');
  assert.equal(sourcesLine('See https://other.example.com/c', hits), '');
  assert.equal(sourcesLine('It came out this week.', hits), '\n\nSources: A (https://news.example.org/a); https://other.example.com/c');
  assert.equal(sourcesLine('Anything.', [{ sources: [] }]), '');
  assert.deepEqual(urlsIn('see https://x.com/a/1, and (https://b.example/x).'), ['https://x.com/a/1', 'https://b.example/x']);
  assert.equal(grokToolHint([]), '');
});
