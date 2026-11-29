// T86: what the real Grok CLI (1.0.25 on the test PC, 1.0.70 on the owner's server) showed, kept as
// behaviour of test/fixtures/fake-grok.ts: the tool names 1.0.70 knows and its warning for the rest,
// the shapes of its output when it is not signed in, its memory and workflow switches, and a system
// prompt too long for one command-line argument (src/grok-search.ts, src/providers/cli-agent.ts).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fitGrokPrompt, GROK_MCP_WAY, grokArgMax, grokToolArgs, refusedDenyList } from '../src/grok-search.ts';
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
  const run = async (messages: ChatMessage[], o: { tools?: ToolSpec[] } = {}) => {
    const evs: StreamEvent[] = [];
    for await (const ev of p.stream({ model: 'grok-4.6', messages, tools: o.tools ?? [] })) evs.push(ev);
    return evs;
  };
  const seen = () => JSON.parse(readFileSync(log, 'utf8')) as { args: string[]; prompt: string; system: string; tools: string[]; ran: string[]; memory: string | null; workflows: string | null };
  return { run, seen };
}
const say = (evs: StreamEvent[]) => evs.filter((e) => e.type === 'text').map((e) => (e as { text: string }).text).join('');
const user = (content: string): ChatMessage[] => [{ role: 'system', content: 'You are Sara.' }, { role: 'user', content }];

test('T86: the deny list covers the tools Grok CLI 1.0.70 added and never the way to her own tools', () => {
  const args = grokToolArgs({ selfSearch: false, knowsDisallowed: true, knowsDeny: true });
  const off = args[args.indexOf('--disallowed-tools') + 1]!.split(',');
  for (const t of ['hashline_read', 'hashline_edit', 'hashline_grep', 'apply_patch', 'view_image', 'workflow', 'wait_tasks', 'Shell', 'StrReplace', 'Delete', 'WebSearch', 'WebFetch', 'x_search']) assert.ok(off.includes(t), t);
  for (const t of GROK_MCP_WAY) assert.ok(!off.includes(t), `${t} stays: her tools go through it`);
  const search = grokToolArgs({ selfSearch: true, knowsDisallowed: true, knowsDeny: true });
  const sOff = search[search.indexOf('--disallowed-tools') + 1]!.split(',');
  assert.ok(!sOff.includes('WebSearch') && !sOff.includes('web_search') && !sOff.includes('x_search') && sOff.includes('WebFetch'), 'its own search may come back, fetch never');
});

test('T86: Grok CLI 1.0.70 warns about the 1.0.25-only names, the turn still runs, and the deny list stays for the next turns', async (t) => {
  const g = grok(t, { FAKE_GROK_VERSION: '1.0.70' });
  assert.equal(say(await g.run(user('please use grep on it'))), 'Nothing to grep here.');
  assert.deepEqual(g.seen().ran, [], 'its own grep never ran');
  assert.equal(g.seen().memory, '0', 'its own memory off');
  assert.equal(g.seen().workflows, '0', 'its background workflows off');
  await g.run(user('hello'));
  assert.ok(g.seen().args.includes('--disallowed-tools'), 'a warning is no refusal: the list is still sent');
  // The words of that warning never count as the CLI refusing the list; an old CLI's refusal does.
  assert.equal(refusedDenyList('warning: --disallowed-tools "write_file", "video_gen" name no tool, so they remove nothing'), false);
  assert.equal(refusedDenyList("error: unexpected argument '--disallowed-tools' found"), true);
  assert.equal(liveAgentSessions(), 0);
});

test('T86: a Grok CLI that is not signed in: its real error shape becomes the plain sign-in message', async (t) => {
  const g = grok(t, { FAKE_GROK_SIGNED_OUT: '1' });
  await assert.rejects(g.run(user('hello')), /Grok isn't signed in \(or the sign-in expired\)\. Settings → Subscriptions\./);
  assert.equal(liveAgentSessions(), 0);
});

test('T86: instructions too long for one argument: the conversation moves into the prompt, the turn still starts', async (t) => {
  // Pure: on Windows about 24,000 characters fit; past that the transcript goes first, then the rest.
  assert.equal(grokArgMax('win32'), 24_000);
  const head = 'You are Sara.';
  const transcript = `# The conversation so far (most recent last)\n\n${'Owner: hi\n\n'.repeat(3000)}`;
  const short = fitGrokPrompt({ head, transcript: '', tail: 'Today is Sunday.', extra: '# Your tools', prompt: 'hello', platform: 'win32' });
  assert.deepEqual(short, { system: 'You are Sara.\n\nToday is Sunday.\n\n# Your tools', prompt: 'hello' });
  const moved = fitGrokPrompt({ head, transcript, tail: 'Today is Sunday.', extra: '# Your tools', prompt: 'hello', platform: 'win32' });
  assert.equal(moved.system, 'You are Sara.\n\nToday is Sunday.\n\n# Your tools');
  assert.ok(moved.prompt.startsWith('# The conversation so far') && moved.prompt.endsWith('# The new message\n\nhello'));
  const all = fitGrokPrompt({ head: 'x'.repeat(30_000), transcript, tail: '', extra: '# Your tools', prompt: 'hello', platform: 'win32' });
  assert.ok(all.system.length < 400 && all.system.endsWith('# Your tools'), 'her tool hint stays an instruction');
  assert.ok(all.prompt.startsWith('# Your instructions\n\nxxx'));
  assert.equal(fitGrokPrompt({ head, transcript, tail: '', extra: '', prompt: 'hello', platform: 'linux' }).prompt, 'hello', 'Linux takes about 110 KB');
  // Through the fake CLI: a long chat (about 60,000 characters of it) starts and the transcript arrives.
  const g = grok(t);
  const msgs: ChatMessage[] = [{ role: 'system', content: 'You are Sara.' }];
  for (let i = 0; i < 300; i++) msgs.push({ role: 'user', content: `message ${i} ${'words '.repeat(30)}` }, { role: 'assistant', content: `reply ${i}` });
  msgs.push({ role: 'user', content: 'and now?' });
  assert.match(say(await g.run(msgs)), /^echo: /);
  const s = g.seen();
  if (process.platform === 'win32') {
    assert.ok(s.system.length <= 24_000, `the argument fits (${s.system.length})`);
    assert.match(s.prompt, /# The conversation so far[\s\S]*reply 299[\s\S]*# The new message\n\nand now\?$/);
  } else assert.match(s.system, /reply 299/);
});

test('T86: the before/after probe runs nothing by itself, and its 3.52 arm takes the 3.53 additions out again', async () => {
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'scripts', 'probe-grok-tools.ts')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Nothing was run\./);
  const { as352 } = await import('../scripts/probe-grok-tools.ts');
  const now = ['--system-prompt-override', 'You are Sara.\n\n# Your tools\nCall one with use_tool.\n- sara__recall: x', ...grokToolArgs({ selfSearch: false, knowsDisallowed: true, knowsDeny: true }), '-m', 'grok-4.6'];
  const old = as352(now);
  assert.equal(old[1], 'You are Sara.');
  assert.ok(!old.includes('--disallowed-tools') && !old.includes('--deny'));
  assert.ok(old.includes('--disable-web-search') && old.includes('--no-subagents') && old.at(-1) === 'grok-4.6');
});
