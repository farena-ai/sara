// T212 group A item C2: real debugging. A real node inspector session on a tiny program (breakpoint,
// variables, evaluate, step, continue), a stand-in debug adapter speaking the Debug Adapter Protocol
// (the Python path, without debugpy), the DAP framing, the refusals, the routes (owner allowed;
// household members and the demo refused) and her `debugger` tool. Invented owner: Alex.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { DapClient, DapFramer, frame } from '../src/devloop/dap.ts';
import { adapterDeps, adapterFor, adapterList } from '../src/devloop/adapters.ts';
import { debugAct, debugText, debugView, endAllDebug, startDebug } from '../src/devloop/debug.ts';
import { DevError } from '../src/devloop/store.ts';
import { FEATURES, featureTools } from '../src/features/index.ts';
import { HttpError } from '../src/http.ts';
import type { RouteCtx } from '../src/routes/context.ts';
import { NEXT } from '../src/routes/context.ts';
import { createDevLoopRoutes } from '../src/routes/devloop.ts';
import { createDevLoopTools, DEVLOOP_TOOLS } from '../src/tools/devloop.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { listen } from './helpers.ts';
import { buildRig, until, type BuildRig } from './t208c-rig.ts';

const PROGRAM = ['function add(a, b) {', '  const sum = a + b;', '  return sum;', '}', 'const total = add(2, 3);', "console.log('total', total);", ''].join('\n');

/** A stand-in debug adapter: answers the DAP requests the engine sends, stops once at the breakpoint. */
const FAKE_DAP = String.raw`
let buf = Buffer.alloc(0);
let seq = 1;
const send = (m) => { const b = Buffer.from(JSON.stringify({ seq: seq++, ...m })); process.stdout.write('Content-Length: ' + b.length + '\r\n\r\n'); process.stdout.write(b); };
const ok = (r, body) => send({ type: 'response', request_seq: r.seq, command: r.command, success: true, body: body || {} });
let bp = 0;
let program = '';
process.stdin.on('data', (d) => {
  buf = Buffer.concat([buf, d]);
  for (;;) {
    const i = buf.indexOf('\r\n\r\n');
    if (i < 0) return;
    const n = Number(/Content-Length: (\d+)/i.exec(buf.subarray(0, i).toString())[1]);
    if (buf.length < i + 4 + n) return;
    const r = JSON.parse(buf.subarray(i + 4, i + 4 + n).toString());
    buf = buf.subarray(i + 4 + n);
    const c = r.command;
    if (c === 'initialize') { ok(r, { supportsConfigurationDoneRequest: true }); send({ type: 'event', event: 'initialized' }); }
    else if (c === 'launch') { program = r.arguments.program; ok(r); }
    else if (c === 'setBreakpoints') { bp = r.arguments.lines[0]; ok(r, { breakpoints: r.arguments.lines.map((line) => ({ line, verified: true })) }); }
    else if (c === 'configurationDone') { ok(r); send({ type: 'event', event: 'output', body: { category: 'stdout', output: 'starting\n' } }); send({ type: 'event', event: 'stopped', body: { reason: 'breakpoint', threadId: 7 } }); }
    else if (c === 'stackTrace') ok(r, { stackFrames: [{ id: 11, name: 'add', line: bp, source: { path: r.arguments.threadId === 7 ? program : '' } }] });
    else if (c === 'scopes') ok(r, { scopes: [{ name: 'Locals', variablesReference: 100 }, { name: 'Globals', variablesReference: 200 }] });
    else if (c === 'variables') ok(r, { variables: r.arguments.variablesReference === 100 ? [{ name: 'a', value: '2', type: 'int' }, { name: 'items', value: '[1, 2]', type: 'list', variablesReference: 101 }] : [{ name: '0', value: '1', type: 'int' }] });
    else if (c === 'evaluate') ok(r, { result: r.arguments.expression === 'a * 10' ? '20' : '?' });
    else if (c === 'continue') { ok(r); setTimeout(() => { send({ type: 'event', event: 'exited', body: { exitCode: 0 } }); send({ type: 'event', event: 'terminated' }); }, 20); }
    else if (c === 'disconnect') { ok(r); setTimeout(() => process.exit(0), 10); }
    else ok(r);
  }
});
`;

test('C2 DAP: the framing survives split and joined chunks, and requests are matched to responses', async () => {
  const f = new DapFramer();
  const a = frame({ seq: 1, type: 'event', event: 'x' });
  const b = frame({ seq: 2, type: 'event', event: 'y' });
  const both = Buffer.concat([a, b]);
  const got = [...f.push(both.subarray(0, 7)), ...f.push(both.subarray(7, a.length + 3)), ...f.push(both.subarray(a.length + 3))];
  assert.deepEqual(got.map((m) => (m as { event: string }).event), ['x', 'y']);
  const toClient = new PassThrough();
  const fromClient = new PassThrough();
  const c = new DapClient(toClient, fromClient, { timeoutMs: 2000 });
  fromClient.on('data', (d: Buffer) => {
    const r = new DapFramer().push(d)[0] as { seq: number; command: string };
    toClient.write(frame({ seq: 99, type: 'response', request_seq: r.seq, command: r.command, success: r.command !== 'bad', message: 'no', body: { echo: r.command } }));
  });
  assert.deepEqual(await c.request('threads'), { echo: 'threads' });
  await assert.rejects(c.request('bad'), /no/);
  c.close();
});

test('C2: the debugger is picked by the file; adapters say how to install them', () => {
  assert.equal(adapterFor('src/app.js'), 'node');
  assert.equal(adapterFor('tool.py'), 'python');
  assert.equal(adapterFor('bin/Debug/net8.0/App.dll'), 'dotnet');
  assert.equal(adapterFor('notes.txt'), undefined);
  const list = adapterList();
  assert.deepEqual(list.map((a) => a.id), ['node', 'dotnet', 'rust', 'python']);
  assert.equal(list[0].found, true, 'node is always there');
  for (const a of list.slice(1)) assert.ok(a.install && (a.install.lines.length || a.install.url), a.id);
});

test('C2 node: a real inspector session stops at the breakpoint, reads variables, evaluates, steps and runs to the end', async (t) => {
  const r = buildRig(t);
  t.after(() => endAllDebug());
  writeFileSync(join(r.wsDir, 'add.js'), PROGRAM);
  const v = await startDebug(r.app, r.shop, { program: 'add.js', breakpoints: [{ file: 'add.js', line: 3 }] });
  assert.equal(v.state, 'paused', `${v.ended} ${v.output}`);
  assert.equal(v.adapter, 'node');
  assert.equal(v.frames[0].name, 'add');
  assert.deepEqual([v.frames[0].file, v.frames[0].line], ['add.js', 3]);
  const vars = Object.fromEntries(v.variables.map((x) => [x.name, x.value]));
  assert.equal(vars.sum, '5');
  assert.equal(vars.a, '2');
  const ev = await debugAct(r.app, r.shop, 'evaluate', { expression: 'a * 10' });
  assert.equal(ev.evaluated?.value, '20');
  assert.match(debugText(ev), /a \* 10 = 20/);
  await assert.rejects(startDebug(r.app, r.shop, { program: 'add.js' }), /already running/);
  const stepped = await debugAct(r.app, r.shop, 'stepOut');
  assert.equal(stepped.state, 'paused');
  assert.ok([5, 6].includes(stepped.frames[0].line) && stepped.frames[0].name !== 'add', 'back in the caller');
  const end = await debugAct(r.app, r.shop, 'continue');
  await until(() => debugView(r.app, r.shop)?.state === 'ended', 10_000);
  assert.match(debugView(r.app, r.shop)!.output + end.output, /total 5/);
  await assert.rejects(debugAct(r.app, r.shop, 'next'), /No debug session is running/);
});

test('C2 DAP adapter: the Python path through a stand-in adapter (breakpoint, scopes without globals, nested values, evaluate, end)', async (t) => {
  const r = buildRig(t);
  t.after(() => {
    endAllDebug();
    delete adapterDeps.override;
  });
  const fake = join(r.dir, 'fake-dap.cjs');
  writeFileSync(fake, FAKE_DAP);
  writeFileSync(join(r.wsDir, 'tool.py'), 'items = [1, 2]\nprint(items)\n');
  adapterDeps.override = { python: { cmd: process.execPath, args: [fake] } };
  const v = await startDebug(r.app, r.shop, { program: 'tool.py', breakpoints: [{ file: 'tool.py', line: 2 }] });
  assert.equal(v.adapter, 'python');
  assert.equal(v.state, 'paused', `${v.ended} ${v.output}`);
  assert.equal(v.reason, 'breakpoint');
  assert.deepEqual([v.frames[0].file, v.frames[0].line], ['tool.py', 2]);
  assert.deepEqual(v.variables.map((x) => x.name), ['a', 'items'], 'globals are left out');
  assert.equal(v.variables[1].children?.[0].value, '1');
  assert.deepEqual(v.breakpoints, [{ file: 'tool.py', line: 2, verified: true }]);
  assert.match(v.output, /starting/);
  assert.equal((await debugAct(r.app, r.shop, 'evaluate', { expression: 'a * 10' })).evaluated?.value, '20');
  await debugAct(r.app, r.shop, 'continue');
  await until(() => debugView(r.app, r.shop)?.state === 'ended', 10_000);
  assert.match(debugView(r.app, r.shop)!.ended, /ended/);
});

test('C2: programs outside the workspace, missing files and missing debuggers are refused in plain words', async (t) => {
  const r = buildRig(t);
  t.after(() => {
    endAllDebug();
    delete adapterDeps.override;
  });
  await assert.rejects(startDebug(r.app, r.shop, { program: '../outside.js' }), (e: unknown) => e instanceof DevError && /inside the project's workspace/.test(e.message));
  await assert.rejects(startDebug(r.app, r.shop, { program: 'nope.js' }), /There is no file nope\.js/);
  writeFileSync(join(r.wsDir, 'a.txt'), 'x');
  await assert.rejects(startDebug(r.app, r.shop, { program: 'a.txt' }), /Say which debugger/);
  writeFileSync(join(r.wsDir, 'app.dll'), 'x');
  adapterDeps.override = {};
  const PATH = process.env.PATH;
  process.env.PATH = '';
  try {
    await assert.rejects(startDebug(r.app, r.shop, { program: 'app.dll' }), /not installed on this server/);
  } finally {
    process.env.PATH = PATH;
  }
  await assert.rejects(startDebug(r.app, r.doc, { program: 'a.js' }));
});

async function serve(t: { after: (fn: () => void) => void }, r: BuildRig, opts: { member?: boolean; demo?: boolean } = {}) {
  const handler = createDevLoopRoutes({ app: r.app, opts, active: new Map() } as unknown as RouteCtx);
  const { server, url } = await listen(async (req, res) => {
    try {
      const parts = new URL(req.url ?? '/', 'http://x').pathname.split('/').filter(Boolean).slice(1);
      if ((await handler(req, res, req.method ?? 'GET', parts)) === NEXT) throw new HttpError(404, 'next');
    } catch (err) {
      res.writeHead(err instanceof HttpError ? err.status : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message, ...(err instanceof HttpError ? err.extra : {}) }));
    }
  });
  t.after(() => server.close());
  return async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(`${url}/api${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
}

test('C2 routes: the owner starts, steps and stops a session and sets the limits; members and the demo are refused', async (t) => {
  const r = buildRig(t);
  t.after(() => endAllDebug());
  writeFileSync(join(r.wsDir, 'add.js'), PROGRAM);
  const call = await serve(t, r);
  const panel = await call(`/devloop/${r.shop}`);
  assert.equal(panel.status, 200);
  assert.equal(panel.json.debug.session, null);
  assert.equal(panel.json.debug.cores, 2);
  const started = await call(`/devloop/${r.shop}/debug`, 'POST', { program: 'add.js', breakpoints: [{ file: 'add.js', line: 2 }] });
  assert.equal(started.status, 201);
  assert.equal(started.json.session.state, 'paused');
  const vars = await call(`/devloop/${r.shop}/debug/variables`, 'POST', { frame: 0 });
  assert.ok(vars.json.session.variables.some((v: { name: string }) => v.name === 'a'));
  assert.equal((await call(`/devloop/${r.shop}/debug/fly`, 'POST', {})).status, 404);
  assert.equal((await call(`/devloop/${r.shop}/debug/stop`, 'POST', {})).json.session.state, 'ended');
  assert.equal((await call(`/devloop/${r.shop}/debug`, 'POST', { program: '../x.js' })).status, 400);
  const limits = await call('/devloop/limits', 'PUT', { debugMinutes: 3, cores: 1 });
  assert.deepEqual([limits.status, limits.json.debugMinutes, limits.json.cores, limits.json.profileMinutes], [200, 3, 1, 5]);
  assert.equal((await call('/devloop/limits', 'PUT', { cores: 99 })).status, 400);
  assert.equal((await call('/devloop/x')).status, 400);
  for (const o of [{ member: true }, { demo: true }]) {
    const other = await serve(t, r, o);
    for (const [path, method] of [[`/devloop/${r.shop}`, 'GET'], [`/devloop/${r.shop}/debug`, 'POST'], ['/devloop/limits', 'PUT'], [`/devloop/${r.shop}/profiles`, 'POST'], [`/devloop/${r.shop}/impact?symbol=add`, 'GET']] as const) {
      const res = await other(path, method, method === 'GET' ? undefined : {});
      assert.equal(res.status, 403, `${JSON.stringify(o)} ${method} ${path}`);
      assert.equal(res.json.ownerOnly, true);
    }
  }
  assert.equal(r.app.settings.get().devLoop?.cores, 1, 'unchanged by them');
});

test('C2, C3, C9 tools and wiring: three owner tools (debug start and profiling ask first), the feature and main.ts', async (t) => {
  const r = buildRig(t);
  t.after(() => endAllDebug());
  const tools = createDevLoopTools(() => r.app);
  assert.deepEqual(tools.map((x) => x.spec.name), [...DEVLOOP_TOOLS]);
  const [dbg, impact, prof] = tools;
  assert.equal(dbg.asksFirst?.({ action: 'start' }), true);
  assert.equal(dbg.asksFirst?.({ action: 'variables' }), false);
  assert.equal(impact.changes, false);
  assert.equal(prof.asksFirst?.({ action: 'run' }), true);
  assert.equal(prof.asksFirst?.({ action: 'list' }), false);
  const feature = FEATURES.find((f) => f.id === 'dev-loop')!;
  assert.deepEqual(feature.tools, [...DEVLOOP_TOOLS]);
  assert.ok(DEVLOOP_TOOLS.every((n) => featureTools().includes(n)));
  const conv = r.app.store.createConversation({ title: 'Shop', mode: 'coding', workspace: 'shop', projectId: r.shop } as never);
  const ctx = { conversationId: conv.id, workspaceDir: r.wsDir } as unknown as ToolContext;
  assert.match(String(await dbg.run({ action: 'adapters' }, ctx)), /node: .*installed/);
  assert.match(String(await dbg.run({ action: 'status' }, ctx)), /No debug session in Shop yet/);
  writeFileSync(join(r.wsDir, 'add.js'), PROGRAM);
  const out = String(await dbg.run({ action: 'start', program: 'add.js', breakpoints: [{ file: 'add.js', line: 3 }] }, ctx));
  assert.match(out, /paused \(/);
  assert.match(out, /sum = 5/);
  assert.match(String(await dbg.run({ action: 'stop' }, ctx)), /ended/);
  await assert.rejects(dbg.run({ action: 'fly' }, ctx), /action must be/);
  const { readFileSync } = await import('node:fs');
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  assert.match(main, /createDevLoopTools\(/);
  assert.match(main, /endAllDebug\(\)/);
});
