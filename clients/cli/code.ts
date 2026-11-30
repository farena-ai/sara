// G5 and G6 (docs/ROADMAP_AFTER_3.42.md, docs/HEADLESS.md): Sara working on the folder you are in.
//
//   sara-chat code [--dir .]                               chat with her about this folder; her file
//                                                          tools and commands run here, on this computer
//   sara-chat run "<task>" [--dir .] [--json] [--allow t]  one task, no questions; exits 0 done and
//                                                          checks passed, 1 checks failed, 2 stopped for
//                                                          an approval, 3 could not run
//
// Both use the link ACP editors use (src/editor-link.ts): the turn says it is linked to an editor, the
// server offers only her file and command tools, runs its normal approval checks, and sends each call
// here as an `editor_call` event; this file runs it on the local folder and posts the answer. Her
// memory, personality and the conversation stay on the server; nothing goes into the server's
// workspaces. Env files, keys and credentials are never read or written (the same rule as `sara acp`).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { platform } from 'node:os';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { Interface } from 'node:readline';
import { applyEdit, insideFolder, listFolder, numbered, planEdits, searchFolder } from './acp.ts';
import { ApiError, Client, companionName, ensureDisclosure, hostOf, interactive, lineAsker, signedIn, sseEvents, type Io } from './sara.ts';

type Json = Record<string, unknown>;

/** What the server is told this turn is linked to (the editor link's label; it has a terminal). */
export const LINK = { label: 'Terminal (sara-chat)', terminal: true };
/** Exit codes of `sara-chat run`. */
export const EXIT = { done: 0, checksFailed: 1, approval: 2, couldNotRun: 3 } as const;
/** A shell command that runs a test suite (the same list as the server's done gate, src/done-gate.ts). */
export const TEST_RUN = /\b(jest|vitest|pytest|unittest|mocha|go test|cargo test|npm t\b|npm (run )?test|pnpm (run )?test|yarn (run )?test|bun test|node --test|make (check|test)|npm run check|phpunit|rspec|dotnet test|gradle\w* test|mvn test)\b/i;
const FILE_CHANGE = new Set(['write_file', 'edit_file']);
const MAX_OUT = 200_000;

// ---------- running her tools on this computer ----------

/** A path inside the folder that also stays inside it after links are followed. */
function localPath(root: string, p: string): { abs: string; rel: string } {
  const r = insideFolder(root, p);
  let real = r.abs;
  for (let d = r.abs; ; d = dirname(d)) {
    if (existsSync(d)) {
      real = realpathSync(d);
      break;
    }
    if (dirname(d) === d) break;
  }
  const back = relative(realpathSync(root), real);
  if (back === '..' || back.startsWith(`..${sep}`) || isAbsolute(back)) throw new Error(`${p} leads outside this folder.`);
  return r;
}

/** Lines that differ between two texts, with two lines around them ("- " old, "+ " new, "  " same). */
export function lineDiff(before: string | undefined, after: string, max = 80): string[] {
  const a = before === undefined ? [] : before.split('\n');
  const b = after.split('\n');
  // Both end with a newline: the empty last "line" isn't shown.
  if (a.at(-1) === '' && b.at(-1) === '') {
    a.pop();
    b.pop();
  }
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  if (before !== undefined && start === endA && start === endB) return ['  (no change)'];
  const ctx = 2;
  const out: string[] = [];
  for (let i = Math.max(0, start - ctx); i < start; i++) out.push(`  ${a[i]}`);
  for (let i = start; i < endA; i++) out.push(`- ${a[i]}`);
  for (let i = start; i < endB; i++) out.push(`+ ${b[i]}`);
  for (let i = endA; i < Math.min(a.length, endA + ctx); i++) out.push(`  ${a[i]}`);
  if (out.length > max) return [...out.slice(0, max), `  … ${out.length - max} more lines`];
  return out;
}

/** Runs a command in the folder (the system shell), up to `seconds`; the text starts "[exit code N". */
export function localShell(command: string, cwd: string, seconds: number, signal: AbortSignal, onData?: (s: string) => void): Promise<string> {
  const started = Date.now();
  return new Promise((resolveP) => {
    const child = spawn(command, { cwd, shell: true, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: platform() !== 'win32' });
    let out = '';
    let why: 'time' | 'stop' | undefined;
    const take = (d: Buffer) => {
      const s = d.toString('utf8');
      out = (out + s).slice(-MAX_OUT);
      onData?.(s);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const kill = (w: 'time' | 'stop') => {
      if (why || child.exitCode !== null) return;
      why = w;
      try {
        if (platform() === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        else process.kill(-child.pid!, 'SIGTERM');
      } catch {
        child.kill();
      }
    };
    const timer = setTimeout(() => kill('time'), seconds * 1000);
    const onAbort = () => kill('stop');
    if (signal.aborted) onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    const finish = (code: number | null, err?: Error) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      const status = why === 'time' ? `timed out after ${seconds}s` : why === 'stop' ? 'cancelled' : err ? `could not start: ${err.message}` : `exit code ${code ?? 'none'}`;
      resolveP(`[${status}, ${secs}s, in the local terminal]\n${out.trimEnd().slice(-30_000) || '(no output)'}`);
    };
    child.once('error', (err) => finish(null, err));
    child.once('close', (code) => finish(code));
  });
}

/** What a write or command needs before it runs here: the answer is yes, no, or stop the turn. */
export type LocalAsk = (q: { name: string; title: string; rel?: string; diff?: string[]; command?: string }) => Promise<'yes' | 'no' | 'stop'>;

/** Her file and command tools on the local folder. */
export class LocalFolder {
  readonly root: string;
  constructor(root: string) {
    const abs = resolve(root);
    if (!existsSync(abs) || !statSync(abs).isDirectory()) throw new Error(`${root} is not a folder.`);
    this.root = abs;
  }

  /** One `editor_call`: runs it (asking first for writes and commands the server's card didn't ask). */
  async run(ev: Json, ask: LocalAsk, signal: AbortSignal, onData?: (s: string) => void): Promise<string> {
    const name = String(ev.name);
    const args = (ev.args ?? {}) as Json;
    const approved = ev.approved === true;
    if (name === 'read_file') {
      const { abs, rel } = localPath(this.root, String(args.path ?? ''));
      if (!existsSync(abs) || !statSync(abs).isFile()) throw new Error(`File not found: ${rel}`);
      return numbered(readFileSync(abs, 'utf8'), args);
    }
    if (name === 'list_dir') return listFolder(this.root, String(args.path ?? '.'));
    if (name === 'search') return searchFolder(this.root, args, signal);
    if (name === 'edit_file' && Array.isArray(args.edits)) {
      // G9's list shape: every edit worked out first; nothing is written unless all match and the owner says yes.
      const changes = await planEdits(args, (p) => localPath(this.root, p), async (abs) => readFileSync(abs, 'utf8'));
      const diff = changes.flatMap((c) => [`--- ${c.rel}`, ...lineDiff(c.before, c.after)]);
      const names = changes.map((c) => c.rel).join(', ');
      const a = approved ? 'yes' : await ask({ name, title: `Edit ${names}`, rel: changes[0]?.rel ?? '', diff });
      if (a !== 'yes') throw new Error(a === 'stop' ? 'Stopped: this change needs an OK nobody gave. Nothing was written.' : 'The owner declined this change in the terminal. Nothing was written.');
      if (signal.aborted) throw new Error('Cancelled.');
      for (const c of changes) writeFileSync(c.abs, c.after);
      const bad = changes.filter((c) => readFileSync(c.abs, 'utf8') !== c.after).map((c) => c.rel);
      return `Edited ${names}.\n${bad.length ? `Could not verify: ${bad.join(', ')} read back different.` : `Verified: ${changes.length} file(s) read back as written.`}`;
    }
    if (name === 'write_file' || name === 'edit_file') {
      const { abs, rel } = localPath(this.root, String(args.path ?? ''));
      const exists = existsSync(abs) && statSync(abs).isFile();
      const before = exists ? readFileSync(abs, 'utf8') : undefined;
      if (name === 'edit_file' && before === undefined) throw new Error(`File not found: ${rel}`);
      const after = name === 'edit_file' ? applyEdit(before!, args) : typeof args.content === 'string' ? args.content : '';
      const diff = lineDiff(before, after);
      const a = approved ? 'yes' : await ask({ name, title: `${name === 'edit_file' ? 'Edit' : before === undefined ? 'Create' : 'Write'} ${rel}`, rel, diff });
      if (a !== 'yes') throw new Error(a === 'stop' ? 'Stopped: this change needs an OK nobody gave. Nothing was written.' : 'The owner declined this change in the terminal. Nothing was written.');
      if (signal.aborted) throw new Error('Cancelled.');
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, after);
      // Did it work? Read back here (the server can't see this folder), like her own write tools do.
      const back = readFileSync(abs, 'utf8') === after ? `Verified: ${rel} reads back as written.` : `Could not verify: ${rel} reads back different.`;
      return `${name === 'edit_file' ? `Edited ${rel}.` : `Wrote ${Buffer.byteLength(after)} bytes to ${rel}.`}\n${back}`;
    }
    if (name === 'shell') {
      const command = String(args.command ?? '');
      if (!command.trim()) throw new Error('No command.');
      const a = approved ? 'yes' : await ask({ name, title: `$ ${command}`, command });
      if (a !== 'yes') throw new Error(a === 'stop' ? 'Stopped: this command needs an OK nobody gave. It did not run.' : 'The owner declined this command in the terminal. It did not run.');
      const seconds = Math.min(1800, Math.max(1, Number(args.timeout_seconds) || 120));
      return localShell(command, this.root, seconds, signal, onData);
    }
    throw new Error(`${name} doesn't run in the terminal.`);
  }
}

// ---------- one linked turn ----------

export interface Receipt {
  id: string;
  name: string;
  args: Json;
  status: 'ok' | 'error' | 'denied' | 'pending';
  output: string;
}

export interface TurnSummary {
  text: string;
  receipts: Receipt[];
  /** Claims in her reply that the tool log didn't back (the receipt check). */
  claims: number;
  /** The server's checks chip (types clean, or errors left), when it sent one. */
  chip?: { state: string; left: number; checker: string };
  error?: string;
  /** The approval the turn stopped for (headless runs). */
  stoppedFor?: { name: string; summary: string };
  /** Stopped with Ctrl+C. */
  stopped: boolean;
}

export interface TurnHooks {
  /** The server's approval card: allowed, declined, or stop the turn here. */
  approval: (ev: Json) => Promise<'yes' | 'no' | 'stop'>;
  /** A write or command the card didn't ask about. */
  local: LocalAsk;
  /** Every event, for printing (after it was handled). */
  show: (ev: Json, extra?: Json) => void;
  /** A command's output as it comes. */
  onData?: (s: string) => void;
}

/** Sends one message linked to the local folder and runs her calls here until the turn ends. */
export async function linkedTurn(c: Client, convId: string, content: string, folder: LocalFolder, hooks: TurnHooks, stopSignal?: AbortSignal): Promise<TurnSummary> {
  const ctl = new AbortController();
  const sum: TurnSummary = { text: '', receipts: [], claims: 0, stopped: false };
  const stopTurn = () => void c.raw(`/conversations/${encodeURIComponent(convId)}/stop`, { body: {} }).catch(() => undefined);
  const onStop = () => {
    sum.stopped = true;
    ctl.abort();
    stopTurn();
  };
  stopSignal?.addEventListener('abort', onStop, { once: true });
  try {
    const res = await c.raw(`/conversations/${encodeURIComponent(convId)}/messages`, { body: { content, editor: LINK } });
    if (!res.ok || !res.body) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(res.status, res.status === 401 ? 'Not signed in (or this computer was signed out). Run: sara-chat login <server>' : (data.error ?? `HTTP ${res.status}`));
    }
    const byId = new Map<string, Receipt>();
    let afterTool = false;
    for await (const ev of sseEvents(res.body)) {
      const id = String(ev.id ?? '');
      switch (ev.type) {
        case 'token':
          // Words from a later step start a new paragraph ("I'll look." + tools + "Fixed.").
          if (afterTool && sum.text && !/\s$/.test(sum.text)) sum.text += '\n\n';
          afterTool = false;
          sum.text += String(ev.text ?? '');
          break;
        case 'replace':
          sum.text = String(ev.text ?? '');
          break;
        case 'tool_call': {
          afterTool = true;
          const r: Receipt = { id, name: String(ev.name), args: (ev.args ?? {}) as Json, status: 'pending', output: '' };
          byId.set(id, r);
          sum.receipts.push(r);
          break;
        }
        case 'tool_result': {
          const r = byId.get(id);
          if (r) {
            r.status = ev.status === 'ok' ? 'ok' : ev.status === 'denied' ? 'denied' : 'error';
            // A command that ran here keeps its own full first line ("[exit code N…").
            if (!r.output) r.output = String(ev.output ?? '');
          }
          break;
        }
        case 'claim_check':
          if (ev.correcting !== true) sum.claims = Array.isArray(ev.claims) ? ev.claims.length : 0;
          break;
        case 'checks': {
          const chip = (ev.chip ?? {}) as Json;
          sum.chip = { state: String(chip.state ?? ''), left: Number(chip.left ?? 0), checker: String(chip.checker ?? '') };
          break;
        }
        case 'error':
          sum.error = String(ev.message ?? 'error');
          break;
        case 'approval': {
          if (sum.stoppedFor) break;
          const a = await hooks.approval(ev);
          if (a === 'stop') {
            sum.stoppedFor = { name: String(ev.name), summary: String(ev.summary ?? ev.name) };
            stopTurn();
          }
          await c.json(`/approvals/${encodeURIComponent(String(ev.approvalId))}`, { body: { approved: a === 'yes' } }).catch(() => undefined);
          hooks.show(ev, { answer: a === 'yes' ? 'allowed' : a === 'stop' ? 'stopped' : 'declined', where: 'card' });
          continue;
        }
        case 'editor_call': {
          let answer: { ok: boolean; output: string };
          try {
            const local: LocalAsk = async (q) => {
              if (sum.stoppedFor) return 'stop';
              const a = await hooks.local(q);
              hooks.show({ type: 'approval', id, name: q.name, summary: q.title }, { answer: a === 'yes' ? 'allowed' : a === 'stop' ? 'stopped' : 'declined', where: 'local' });
              if (a === 'stop') {
                sum.stoppedFor = { name: q.name, summary: q.title };
                stopTurn();
              }
              return a;
            };
            answer = { ok: true, output: await folder.run(ev, local, ctl.signal, hooks.onData) };
          } catch (err) {
            answer = { ok: false, output: (err as Error).message };
          }
          const r = byId.get(id);
          if (r) r.output = answer.output;
          await c.json(`/editor/calls/${encodeURIComponent(String(ev.callId))}`, { body: answer }).catch(() => undefined);
          hooks.show(ev, { ok: answer.ok });
          continue;
        }
      }
      hooks.show(ev);
    }
  } catch (err) {
    if (!(sum.stopped && (err as Error).name === 'AbortError')) throw err;
  } finally {
    stopSignal?.removeEventListener('abort', onStop);
  }
  return sum;
}

// ---------- the checks of a headless run ----------

const RAN = /^\[(exit code|timed out|cancelled)/;
const exitOf = (output: string): number | null => {
  const m = output.match(/^\[exit code (\d+)/);
  return m ? Number(m[1]) : null;
};

/** A test runner's summary that says tests failed (node, TAP, pytest, jest/vitest, cargo, go). */
const FAILS = /^\s*(?:ℹ|#) fail [1-9]|\b[1-9]\d* failed\b|^test result: FAILED|^FAIL\b|^not ok \d+/m;
export const failsIn = (output: string): boolean => FAILS.test(output);

/** True when the folder names a test command (package.json "test" that isn't npm's placeholder). */
export function hasTestScript(dir: string): boolean {
  try {
    const pkg = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
    const t = pkg.scripts?.test;
    return typeof t === 'string' && t.trim() !== '' && !/no test specified/.test(t);
  } catch {
    return false;
  }
}

export interface Verdict {
  exit: 0 | 1 | 2;
  passed: boolean;
  problems: string[];
  filesChanged: string[];
  tests: { runs: number; lastExit: number | null; afterLastChange: boolean };
}

/** Done and checked (0), checks failed (1) or stopped for an approval (2), from what the turn did. */
export function verdict(s: TurnSummary, o: { testScript: boolean }): Verdict {
  const problems: string[] = [];
  const lastChange = s.receipts.findLastIndex((r) => FILE_CHANGE.has(r.name) && r.status === 'ok');
  const filesChanged = [...new Set(s.receipts.filter((r) => FILE_CHANGE.has(r.name) && r.status === 'ok').map((r) => String(r.args.path ?? '')))];
  // Test runs that ran (a declined or stopped command has no "[exit code" line and doesn't count).
  const tests = s.receipts.map((r, i) => ({ r, i })).filter((x) => x.r.name === 'shell' && RAN.test(x.r.output) && TEST_RUN.test(String(x.r.args.command ?? '')));
  const last = tests.at(-1);
  const lastExit = last ? exitOf(last.r.output) : null;
  const afterLastChange = Boolean(last && last.i > lastChange);
  if (s.error && !s.stoppedFor) problems.push(`The turn ended with an error: ${s.error}`);
  if (last && lastExit !== 0) problems.push(lastExit === null ? 'The last test run did not finish.' : `The last test run failed (exit code ${lastExit}).`);
  // `npm test; echo done` exits 0 whatever the tests did: the runner's own summary counts too.
  else if (last && failsIn(last.r.output)) problems.push('The last test run reported failing tests.');
  if (lastChange >= 0 && last && !afterLastChange) problems.push('Files changed after the last test run.');
  if (lastChange >= 0 && !last && o.testScript) problems.push('Files changed and the tests were not run.');
  if (s.claims > 0) problems.push(`${s.claims} claim(s) in her reply had no receipt from her tools.`);
  if (s.chip?.state === 'left') problems.push(`${s.chip.left} error(s) left${s.chip.checker ? ` (${s.chip.checker})` : ''}.`);
  const exit = s.stoppedFor ? 2 : problems.length ? 1 : 0;
  return { exit, passed: exit === 0, problems, filesChanged, tests: { runs: tests.length, lastExit, afterLastChange } };
}

// ---------- the commands ----------

/** `--allow read_file,shell` (or repeated, or "edits" for write_file + edit_file) as tool names. */
export function allowList(v: string | boolean | undefined): Set<string> {
  const out = new Set<string>();
  for (const w of String(typeof v === 'string' ? v : '').split(/[\s,]+/).filter(Boolean)) {
    if (w === 'edits') out.add('write_file').add('edit_file');
    else out.add(w);
  }
  return out;
}

/** The server for run/code: SARA_URL + SARA_TOKEN (scripts, CI), else the saved sign-in. */
function clientFor(io: Io, dir: string, flags: Record<string, string | boolean>, env: NodeJS.ProcessEnv): { c: Client; profileId?: string } | undefined {
  if (env.SARA_URL && env.SARA_TOKEN && typeof flags.server !== 'string') return { c: new Client(env.SARA_URL, env.SARA_TOKEN) };
  const s = signedIn(io, dir, flags);
  return s ? { c: s.c, profileId: s.profile.id } : undefined;
}

/** A new conversation linked to this folder (a coding chat named after it). */
async function newSession(c: Client, folder: LocalFolder): Promise<string> {
  const s = await c.json<{ conversationId: string }>('/editor/sessions', { body: { editor: LINK.label, folder: folder.root } });
  return s.conversationId;
}

const trim = (s: string, n = 4000) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** `sara-chat run "<task>"`: one task on this folder, no questions; JSON events with --json. */
export async function runCommand(rest: string[], flags: Record<string, string | boolean>, io: Io, dir: string, env: NodeJS.ProcessEnv = process.env, stop?: AbortSignal): Promise<number> {
  const json = Boolean(flags.json);
  const emit = (o: Json) => io.out(`${JSON.stringify(o)}\n`);
  const fail = (message: string): number => {
    if (json) emit({ type: 'end', exit: EXIT.couldNotRun, reason: 'could_not_run', message });
    else io.err(`${message}\n`);
    return EXIT.couldNotRun;
  };
  const task = rest.join(' ').trim();
  if (!task) return fail('What should she do? sara-chat run "the task" [--dir .] [--json] [--allow shell,edits]');
  let folder: LocalFolder;
  try {
    folder = new LocalFolder(String(typeof flags.dir === 'string' ? flags.dir : '.'));
  } catch (err) {
    return fail((err as Error).message);
  }
  const allow = allowList(flags.allow);
  const quiet: Io = { ...io, out: () => {}, err: () => {}, ask: undefined };
  const who = clientFor(json ? quiet : io, dir, flags, env);
  if (!who) return fail('Not signed in. Run: sara-chat login <server> (or set SARA_URL and SARA_TOKEN).');
  const { c } = who;
  const dim = (s: string) => (io.color ? `\x1b[2m${s}\x1b[0m` : s);
  try {
    // Headless: the AI disclosure must already be accepted (in the app or `sara-chat`).
    await ensureDisclosure(c, { ...io, ask: undefined, out: json ? () => {} : io.err });
    const convId = await newSession(c, folder);
    if (json) emit({ type: 'start', conversation: convId, dir: folder.root, server: hostOf(c.server), allow: [...allow] });
    else io.err(dim(`Working in ${folder.root} (conversation ${convId} on ${hostOf(c.server)}).`) + '\n');
    let step = 0;
    const s = await linkedTurn(c, convId, task, folder, {
      approval: async (ev) => (allow.has(String(ev.name)) ? 'yes' : 'stop'),
      local: async (q) => (allow.has(q.name) ? 'yes' : 'stop'),
      show: (ev, extra) => {
        if (json) {
          if (ev.type === 'tool_call') emit({ type: 'tool_call', step: ++step, id: ev.id, name: ev.name, summary: ev.summary, args: ev.args });
          else if (ev.type === 'tool_result') emit({ type: 'tool_result', id: ev.id, name: ev.name, status: ev.status, output: trim(String(ev.output ?? '')) });
          else if (ev.type === 'approval') emit({ type: 'approval', id: ev.id, name: ev.name, summary: ev.summary, ...extra });
          else if (ev.type === 'editor_call') emit({ type: 'ran_here', id: ev.id, name: ev.name, ok: extra?.ok === true });
          else if (ev.type === 'notice') emit({ type: 'notice', text: ev.text });
          else if (ev.type === 'error') emit({ type: 'error', message: ev.message });
          return;
        }
        if (ev.type === 'tool_call') io.err(dim(`  · ${String(ev.summary ?? ev.name)}`) + '\n');
        else if (ev.type === 'tool_result' && ev.status !== 'ok') io.err(dim(`    ${ev.status === 'denied' ? 'not allowed' : 'failed'}: ${String(ev.output ?? '').split('\n')[0].slice(0, 160)}`) + '\n');
        else if (ev.type === 'approval' && extra?.answer === 'stopped') io.err(`Stopped: ${String(ev.summary ?? ev.name)} needs an OK. Allow it with --allow ${String(ev.name)}.\n`);
        else if (ev.type === 'error') io.err(`${String(ev.message)}\n`);
      },
    }, stop);
    if (s.stopped) {
      if (json) emit({ type: 'end', exit: 130, reason: 'cancelled', conversation: convId });
      else io.err('Stopped.\n');
      return 130;
    }
    const v = verdict(s, { testScript: hasTestScript(folder.root) });
    const reason = s.stoppedFor ? 'approval' : v.passed ? 'done' : 'checks_failed';
    if (json) {
      emit({ type: 'reply', text: s.text });
      emit({ type: 'checks', passed: v.passed, problems: v.problems, claims: s.claims, filesChanged: v.filesChanged, tests: v.tests });
      emit({ type: 'end', exit: v.exit, reason, conversation: convId, ...(s.stoppedFor ? { approval: s.stoppedFor } : {}) });
    } else {
      if (s.text) io.out(`${s.text.trimEnd()}\n`);
      io.err(v.exit === 0 ? dim('Done, checks passed.') + '\n' : v.exit === 2 ? `Stopped for an approval: ${s.stoppedFor!.summary}\n` : `Checks failed: ${v.problems.join(' ')}\n`);
    }
    return v.exit;
  } catch (err) {
    return fail((err as Error).message);
  }
}

/** `sara-chat code`: chat about this folder; her file tools and commands run here after your y. */
export async function codeCommand(flags: Record<string, string | boolean>, io: Io, dir: string, rl: Interface, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const folder = new LocalFolder(String(typeof flags.dir === 'string' ? flags.dir : '.'));
  const who = clientFor(io, dir, flags, env);
  if (!who) return 1;
  const { c } = who;
  io.ask = lineAsker(rl);
  const ask = io.ask;
  const paint = (code: string) => (s: string) => (io.color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const [dim, cyan, yellow, red, green, bold] = ['2', '36', '33', '31', '32', '1'].map(paint);
  await ensureDisclosure(c, io);
  const name = await companionName(c);
  let convId = typeof flags.conversation === 'string' ? flags.conversation : await newSession(c, folder);
  io.out(dim(`${name} works in ${folder.root} on this computer (her memory stays on ${hostOf(c.server)}). Edits and commands ask you first. /new, /quit; Ctrl+C stops her reply.`) + '\n');
  let editsOk = false;
  const commandsOk = new Set<string>();
  await interactive(io, rl, async (line, stop) => {
    const t = line.trim();
    if (!t) return;
    if (t === '/quit' || t === '/exit') return 'quit';
    if (t === '/new') {
      convId = await newSession(c, folder);
      editsOk = false;
      commandsOk.clear();
      io.out(dim(`New conversation ${convId}.`) + '\n');
      return;
    }
    let started = false;
    let streamed = false;
    const nl = () => {
      if (started) io.out('\n');
      started = false;
    };
    const yes = (a: string | undefined) => /^y(es)?$/i.test(a?.trim() ?? '');
    const s = await linkedTurn(c, convId, t, folder, {
      approval: async (ev) => {
        nl();
        io.out(yellow(`${name} wants to: ${String(ev.summary ?? ev.name)}`) + '\n');
        return yes(await ask(yellow('Allow it? [y/N] '))) ? 'yes' : 'no';
      },
      local: async (q) => {
        nl();
        if (q.diff) {
          if (editsOk) return 'yes';
          io.out(bold(q.title) + '\n' + q.diff.map((l) => (l.startsWith('+ ') ? green(l) : l.startsWith('- ') ? red(l) : dim(l))).join('\n') + '\n');
          const a = (await ask(yellow('Apply this change? [y/N/a = all edits this session] ')))?.trim().toLowerCase();
          if (a === 'a' || a === 'all') editsOk = true;
          return a === 'a' || a === 'all' || yes(a) ? 'yes' : 'no';
        }
        if (q.command && commandsOk.has(q.command)) return 'yes';
        io.out(yellow(`${name} wants to run: ${q.command ?? q.title}`) + '\n');
        const a = (await ask(yellow('Run it here? [y/N/a = always this command this session] ')))?.trim().toLowerCase();
        if ((a === 'a' || a === 'always') && q.command) commandsOk.add(q.command);
        return a === 'a' || a === 'always' || yes(a) ? 'yes' : 'no';
      },
      onData: (d) => {
        streamed = true;
        io.out(dim(d));
      },
      show: (ev) => {
        switch (ev.type) {
          case 'token':
            if (!started) {
              io.out(cyan(`${name}: `));
              started = true;
            }
            io.out(String(ev.text ?? ''));
            break;
          case 'notice':
            nl();
            io.out(dim(`[${String(ev.text ?? '')}]`) + '\n');
            break;
          case 'tool_call':
            nl();
            io.out(dim(`  · ${String(ev.summary ?? ev.name)}`) + '\n');
            break;
          case 'editor_call':
            if (streamed) io.out('\n');
            streamed = false;
            break;
          case 'tool_result':
            if (ev.status !== 'ok') io.out(dim(`    ${ev.status === 'denied' ? 'not allowed' : 'failed'}: ${String(ev.output ?? '').split('\n')[0].slice(0, 160)}`) + '\n');
            else if (ev.name === 'shell') io.out(dim(`    ${String(ev.output ?? '').split('\n')[0]}`) + '\n');
            break;
          case 'claim_check':
            if (Array.isArray(ev.claims) && ev.claims.length && ev.correcting !== true) io.out(`\n${dim(`[${ev.claims.length} claim(s) in this reply had no receipt from her tools]`)}`);
            break;
          case 'error':
            nl();
            io.out(red(String(ev.message ?? 'error')) + '\n');
            break;
        }
      },
    }, stop);
    nl();
    if (s.stopped) io.out(dim('[stopped]') + '\n');
  }, paint('1')('you: '));
  return 0;
}
