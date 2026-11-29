// Fake `grok` (Grok CLI) for tests: speaks `--output-format streaming-messages-json` like Grok CLI
// 1.0.25 (docs/user-guide/14-headless-mode.md) and honours its tool flags the way that version
// documents them:
//   --tools <list>             allow list of built-ins; EMPTY is treated as "no allow list" (what was
//                              seen on the owner's server: grep ran although Sara passed --tools '')
//   --disallowed-tools <list>  removes built-ins; wins over --tools
//   --deny <Rule>              permission deny (Bash, Read, Grep, WebSearch…); wins over --always-approve
//   --disable-web-search       drops web_search and web_fetch
//   env GROK_BACKEND_SEARCH=0  drops the backend search tools (web and X search)
// Sara's tools come from the "sara" MCP server in $HOME/.grok/config.toml and are reached the Grok
// way: search_tool (find it) then use_tool (call it), unless the system prompt already carries the
// tool's schema ("sara__<name>" with "input schema"), in which case use_tool comes straight away.
// Behaviour by prompt: "use grep" → tries its own grep; "use a tool" → calls Sara's first tool (or the
// one named "tool:<name>"); "search the web" → its own web search (", no sources" = reply names none);
// "x search" → its own X search; otherwise echoes.
// FAKE_GROK_LOG = a file to write what it was given and what it ran.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const opt = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const all = (name: string): string[] => args.flatMap((a, i) => (a === name && args[i + 1] !== undefined ? [args[i + 1]!] : []));
const out = (o: unknown) => process.stdout.write(`${JSON.stringify(o)}\n`);
const say = (text: string) => {
  for (const piece of text.match(/.{1,6}/gs) ?? []) out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } } });
};

if (args.includes('--help')) {
  process.stdout.write(process.env.FAKE_GROK_HELP ?? 'Usage: grok [OPTIONS]\n  --tools <TOOLS>\n  --disallowed-tools <TOOLS>\n  --deny <RULE>\n  --disable-web-search\n');
  process.exit(0);
}

const DEFAULT_TOOLS = ['read_file', 'write', 'search_replace', 'grep', 'glob', 'list_dir', 'run_terminal_cmd', 'todo_write', 'spawn_subagent', 'memory_search', 'web_search', 'web_fetch', 'x_search'];
const RULE_OF: Record<string, string> = { read_file: 'Read', write: 'Write', search_replace: 'Edit', grep: 'Grep', glob: 'Glob', list_dir: 'Read', run_terminal_cmd: 'Bash', web_search: 'WebSearch', x_search: 'WebSearch', web_fetch: 'WebFetch' };
const list = (v: string | undefined) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const allow = list(opt('--tools'));
const removed = new Set(list(opt('--disallowed-tools')));
const denied = new Set(all('--deny'));
let tools = allow.length ? DEFAULT_TOOLS.filter((t) => allow.includes(t)) : [...DEFAULT_TOOLS];
if (args.includes('--disable-web-search')) tools = tools.filter((t) => t !== 'web_search' && t !== 'web_fetch');
if (process.env.GROK_BACKEND_SEARCH === '0') tools = tools.filter((t) => t !== 'x_search' && t !== 'web_search');
tools = tools.filter((t) => !removed.has(t));
/** A built-in runs only when it is offered and no deny rule covers it. */
const runs = (t: string) => tools.includes(t) && !denied.has(RULE_OF[t] ?? '') && !denied.has('*');

const ran: string[] = [];
const system = opt('--system-prompt-override') ?? '';
const prompt = readFileSync(opt('--prompt-file')!, 'utf8');
const log = () => process.env.FAKE_GROK_LOG && writeFileSync(process.env.FAKE_GROK_LOG, JSON.stringify({ args, prompt, system, tools, ran, home: process.env.HOME, backendSearch: process.env.GROK_BACKEND_SEARCH ?? null }));
let turns = 0;
const assistant = (content: unknown[]) => {
  turns++;
  out({ type: 'assistant', message: { content } });
};
const finish = () => {
  log();
  out({ type: 'result', subtype: 'success', is_error: false, result: 'ok', num_turns: turns, duration_ms: 1234 });
};

out({ type: 'system', subtype: 'init', tools: [...tools, 'search_tool', 'use_tool'], mcp_servers: [{ name: 'sara', status: 'connected' }] });

async function main(): Promise<void> {
  if (/use grep/.test(prompt)) {
    // The model reaches for its own grep (useless: the turn folder is empty).
    if (runs('grep')) {
      ran.push('grep');
      assistant([{ type: 'tool_use', id: 'g1', name: 'grep', input: { pattern: 'x' } }]);
      out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'g1', content: 'No matches found' }] } });
    }
    say('Nothing to grep here.');
    assistant([{ type: 'text', text: 'Nothing to grep here.' }]);
    return finish();
  }
  if (/search the web/.test(prompt)) {
    if (!runs('web_search')) {
      say('I cannot search the web here.');
      assistant([{ type: 'text', text: 'I cannot search the web here.' }]);
      return finish();
    }
    ran.push('web_search');
    const hits = [{ type: 'web_search_result', url: 'https://news.example.org/node-25', title: 'Node.js 25 released' }, { type: 'web_search_result', url: 'https://blog.example.com/node', title: 'What is new in Node' }];
    const answer = /no sources/.test(prompt) ? 'Node.js 25 came out this week.' : 'Node.js 25 came out this week (news.example.org).';
    say(answer);
    assistant([{ type: 'server_tool_use', id: 'srv1', name: 'web_search', input: { query: 'newest Node.js version' } }, { type: 'web_search_tool_result', tool_use_id: 'srv1', content: hits }, { type: 'text', text: answer }]);
    return finish();
  }
  if (/x search/.test(prompt)) {
    if (!runs('x_search')) {
      say('No X search here.');
      assistant([{ type: 'text', text: 'No X search here.' }]);
      return finish();
    }
    ran.push('x_search');
    assistant([{ type: 'tool_use', id: 'x1', name: 'x_search', input: { query: 'launch today' } }]);
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x1', content: [{ type: 'text', text: 'Post by @example: launch moved to Friday https://x.com/example/status/123' }] }] } });
    say('The launch moved to Friday, says @example on X (https://x.com/example/status/123).');
    assistant([{ type: 'text', text: 'done' }]);
    return finish();
  }
  if (!/use a tool/.test(prompt)) {
    say(`echo: ${prompt.trim()}`);
    assistant([{ type: 'text', text: 'x' }]);
    return finish();
  }
  // Sara's tool over MCP, from the "sara" server in Grok's own config.
  const cfg = readFileSync(join(process.env.HOME ?? '', '.grok', 'config.toml'), 'utf8');
  const block = /\[mcp_servers\.sara\]([\s\S]*?)(?=\n\[|$)/.exec(cfg)?.[1] ?? '';
  const command = JSON.parse(/command = (".*")/.exec(block)![1]!) as string;
  const cmdArgs = JSON.parse(/args = (\[.*\])/.exec(block)![1]!) as string[];
  const mcp = spawn(command, cmdArgs, { cwd: process.cwd(), env: process.env, stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = new Map<number, (r: { result?: Record<string, unknown> }) => void>();
  createInterface({ input: mcp.stdout }).on('line', (l) => {
    const m = JSON.parse(l);
    waiting.get(m.id)?.(m);
  });
  let n = 0;
  const rpc = (method: string, params: unknown) =>
    new Promise<{ result?: Record<string, unknown> }>((r) => {
      const id = ++n;
      waiting.set(id, r);
      mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake-grok', version: '1' } });
  const listed = (await rpc('tools/list', {})).result!.tools as { name: string }[];
  const wanted = /tool:(\w+)/.exec(prompt)?.[1] ?? listed[0]!.name;
  // Grok's MCP tools are always behind use_tool; search_tool first unless the schema is already known.
  const known = system.includes(`sara__${wanted}:`) && system.includes('input schema');
  say('Let me check. ');
  if (!known) {
    assistant([{ type: 'tool_use', id: 'st1', name: 'search_tool', input: { query: wanted } }]);
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'st1', content: `sara__${wanted}` }] } });
  }
  assistant([{ type: 'tool_use', id: 'ut1', name: 'use_tool', input: { tool_name: `sara__${wanted}`, tool_input: { city: 'KC' } } }]);
  const r = await rpc('tools/call', { name: wanted, arguments: { city: 'KC' } });
  const text = (r.result!.content as { text: string }[])[0]!.text;
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'ut1', content: text }] } });
  say(`Tool said: ${text}`);
  assistant([{ type: 'text', text: 'x' }]);
  mcp.kill();
  finish();
}
void main();
