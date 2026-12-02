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
// T86, shapes taken from the real Grok CLI 1.0.25 and 1.0.70 on this project's test PC (anonymised):
//   the `system`/`init` line carries session_id, apiKeySource, model, cwd, permissionMode, tools,
//   slash_commands, mcp_servers, skills, uuid; FAKE_GROK_SIGNED_OUT=1 answers like a CLI that is not
//   signed in (an init line with no tools, an error result with `errors`, the same words on stderr,
//   exit code 1); FAKE_GROK_VERSION=1.0.70 checks the --disallowed-tools names the way 1.0.70 does
//   (a name that is no tool there removes nothing and is named in a warning on stderr, never fatal).
// FAKE_GROK_HELP replaces the --help text (T132: 1.0.70's --reasoning-effort and --max-turns).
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

/** Names Grok CLI 1.0.70 accepts in --disallowed-tools (checked offline with `grok -p`; Sara's MCP way included). */
const KNOWN_1070 = new Set(['read_file', 'search_replace', 'grep', 'glob', 'list_dir', 'run_terminal_cmd', 'todo_write', 'spawn_subagent', 'web_search', 'web_fetch', 'x_search', 'write', 'hashline_read', 'hashline_edit', 'hashline_grep', 'apply_patch', 'view_image', 'run_terminal_command', 'get_task_output', 'get_command_or_subagent_output', 'get_terminal_command_output', 'kill_task', 'kill_command_or_subagent', 'kill_terminal_command', 'wait_tasks', 'wait_commands_or_subagents', 'task', 'send_subagent_message', 'enter_plan_mode', 'exit_plan_mode', 'ask_user_question', 'skill', 'workflow', 'send_feedback', 'lsp', 'image_gen', 'image_edit', 'image_to_video', 'reference_to_video', 'monitor', 'scheduler_create', 'scheduler_delete', 'scheduler_list', 'update_goal', 'get_access', 'request_access', 'Shell', 'StrReplace', 'EditNotebook', 'Delete', 'Write', 'Read', 'Grep', 'Glob', 'TodoWrite', 'ReadLints', 'SwitchMode', 'AskQuestion', 'CreatePlan', 'GenerateImage', 'Task', 'Agent', 'WebSearch', 'WebFetch', 'search_tool', 'use_tool', 'CallMcpTool', 'FetchMcpResource', 'ListMcpResources']);
if (process.env.FAKE_GROK_VERSION === '1.0.70') {
  const none = list(opt('--disallowed-tools')).filter((t) => !KNOWN_1070.has(t));
  if (none.length) process.stderr.write(`warning: --disallowed-tools ${none.map((t) => JSON.stringify(t)).join(', ')} name${none.length === 1 ? 's' : ''} no tool, so ${none.length === 1 ? 'it removes' : 'they remove'} nothing\n`);
}
const init = (t: string[], o: { model?: string; mcp?: unknown[] } = {}) =>
  out({ type: 'system', subtype: 'init', session_id: o.model ? '00000000-0000-4000-8000-000000000001' : '', apiKeySource: 'user', model: o.model ?? 'unknown', cwd: o.model ? process.cwd() : '', permissionMode: 'default', tools: t, slash_commands: [], mcp_servers: o.mcp ?? [], skills: [], uuid: '00000000-0000-4000-8000-000000000002' });
if (process.env.FAKE_GROK_SIGNED_OUT === '1') {
  const words = 'Not signed in. To authenticate without a browser, run:\n  grok login --device-code\n\nAlternatively, set the XAI_API_KEY environment variable or run `grok login` on a machine with a browser.';
  init([]);
  out({ type: 'result', subtype: 'error_during_execution', is_error: true, duration_ms: 0, duration_api_ms: 0, num_turns: 0, stop_reason: null, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, server_tool_use: { web_search_requests: 0 } }, modelUsage: {}, errors: [words], session_id: '', uuid: '00000000-0000-4000-8000-000000000003' });
  process.stderr.write(`Error: ${words}\n`);
  process.exit(1);
}
// T202: FAKE_GROK_LIMIT=<words> answers like a CLI whose usage pool is used up (an error result with
// those words, the same on stderr, exit code 1).
if (process.env.FAKE_GROK_LIMIT) {
  init([...tools, 'search_tool', 'use_tool'], { model: opt('-m') ?? 'grok-4.6' });
  out({ type: 'result', subtype: 'error_during_execution', is_error: true, duration_ms: 0, num_turns: 0, errors: [process.env.FAKE_GROK_LIMIT], session_id: '' });
  process.stderr.write(`Error: ${process.env.FAKE_GROK_LIMIT}\n`);
  process.exit(1);
}
// T132: FAKE_GROK_NO_EFFORT=result answers a --reasoning-effort the model does not take with an error
// result (like a refused request); =stderr stops on it before any output (like an unknown value);
// FAKE_GROK_NO_EFFORT_MODEL limits that to one model.
const effortAsked = process.env.FAKE_GROK_NO_EFFORT_MODEL && process.env.FAKE_GROK_NO_EFFORT_MODEL !== opt('-m') ? undefined : opt('--reasoning-effort');
if (effortAsked && process.env.FAKE_GROK_NO_EFFORT === 'result') {
  const words = `Model ${opt('-m') ?? 'grok'} does not support reasoning effort "${effortAsked}"`;
  init([...tools, 'search_tool', 'use_tool'], { model: opt('-m') ?? 'grok-4.6' });
  out({ type: 'result', subtype: 'error_during_execution', is_error: true, duration_ms: 0, num_turns: 0, errors: [words], session_id: '' });
  process.exit(1);
}
if (effortAsked && process.env.FAKE_GROK_NO_EFFORT === 'stderr') {
  process.stderr.write(`error: invalid value '${effortAsked}' for '--reasoning-effort <EFFORT>'\n`);
  process.exit(2);
}
const ran: string[] = [];
const system = opt('--system-prompt-override') ?? '';
const prompt = readFileSync(opt('--prompt-file')!, 'utf8');
const log = () => process.env.FAKE_GROK_LOG && writeFileSync(process.env.FAKE_GROK_LOG, JSON.stringify({ args, prompt, system, tools, ran, home: process.env.HOME, backendSearch: process.env.GROK_BACKEND_SEARCH ?? null, memory: process.env.GROK_MEMORY ?? null, workflows: process.env.GROK_WORKFLOWS ?? null }));
let turns = 0;
const assistant = (content: unknown[]) => {
  turns++;
  out({ type: 'assistant', message: { content } });
};
const finish = () => {
  log();
  // T202: FAKE_GROK_USAGE=1 adds what the owner's server log showed real results carry: token counts
  // and modelUsage.<model>.costUSD, never anything about the pool.
  const usage = process.env.FAKE_GROK_USAGE === '1' ? { usage: { input_tokens: 1200, output_tokens: 300, cache_read_input_tokens: 800 }, modelUsage: { [opt('-m') ?? 'grok-4.6']: { inputTokens: 1200, outputTokens: 300, costUSD: 0.0042 } }, total_cost_usd: 0.0042 } : {};
  out({ type: 'result', subtype: 'success', is_error: false, result: 'ok', num_turns: turns, duration_ms: 1234, ...usage });
};

init([...tools, 'search_tool', 'use_tool'], { model: opt('-m') ?? 'grok-4.6', mcp: [{ name: 'sara', status: 'connected' }] });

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
