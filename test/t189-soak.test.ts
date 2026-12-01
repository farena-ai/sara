// T189 (D10): the soak run's short form (scripts/soak.ts --smoke): every step once against a real server
// (turns with tool calls, uploads and a PDF, a hard kill and recovery, a full disk and back), in well
// under a minute. Plus the pieces that need no server: the options and the report.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { hideSoakPaths, parseSoakArgs, soakReport, startFakeModel, trend, type SoakResult } from '../scripts/soak.ts';
import { ROOT, tempDir } from './helpers.ts';

const run = promisify(execFile);

test('options: ten minutes by default, --hours stretches the day, a week is seven days', () => {
  const d = parseSoakArgs([], new Date('2026-11-30T12:00:00Z'));
  assert.equal(d.totalMs, 600_000);
  assert.equal(d.days, 1);
  assert.equal(d.port, 7985);
  assert.match(d.out, /docs[\\/]results[\\/]2026-11-30-soak\.md$/);
  assert.equal(parseSoakArgs(['--hours', '24']).days, 1);
  assert.equal(parseSoakArgs(['--hours', '168']).days, 7);
  assert.equal(parseSoakArgs(['--hours', '168']).diskFullMs, 120_000, 'at most two minutes of a full disk a day');
  const real = parseSoakArgs(['--model-url', 'http://127.0.0.1:11434/v1', '--model-name', 'm']);
  assert.equal(real.model.failRate + real.model.rateLimitRate + real.model.slowRate, 0, 'a real model is never failed on purpose');
  assert.throws(() => parseSoakArgs(['--minutes', '0']));
});

test('the fake model: streams with a delay, calls the remind tool when asked, answers memory notes as JSON, and can refuse with 429', async (t) => {
  const m = await startFakeModel({ delayMs: 20, tokenMs: 1, failRate: 0, rateLimitRate: 0, slowRate: 0, seed: 1 });
  t.after(m.close);
  const ask = (body: unknown) => fetch(`${m.url}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const t0 = Date.now();
  const chat = await (await ask({ stream: true, messages: [{ role: 'user', content: 'hello' }] })).text();
  assert.ok(Date.now() - t0 >= 10);
  assert.match(chat, /"content":/);
  assert.match(chat, /data: \[DONE\]/);
  const tool = await (await ask({ stream: true, messages: [{ role: 'user', content: '[remind] in a minute' }], tools: [{ type: 'function', function: { name: 'remind' } }] })).text();
  assert.match(tool, /"name":"remind"/);
  assert.match(tool, /"finish_reason":"tool_calls"/);
  const mem = await (await ask({ stream: false, messages: [{ role: 'system', content: 'You write concise, factual memory notes. Output only valid JSON.' }, { role: 'user', content: 'x' }] })).json() as { choices: { message: { content: string } }[] };
  assert.ok(JSON.parse(mem.choices[0].message.content).summary);
  assert.equal(m.stats.toolCalls, 1);
  const limited = await startFakeModel({ delayMs: 1, tokenMs: 0, failRate: 0, rateLimitRate: 1, slowRate: 0, seed: 2 });
  t.after(limited.close);
  const r = await fetch(`${limited.url}/chat/completions`, { method: 'POST', body: '{}' });
  assert.equal(r.status, 429);
  assert.equal(r.headers.get('retry-after'), '1');
});

test('the report: trends per server process, recovery and the full disk in plain words', () => {
  const sample = (t: number, segment: number, heapMb: number) => ({ t, segment, pid: segment, rssMb: heapMb * 2, heapMb, liveHeapMb: heapMb, externalMb: 1, resources: 5, resourceTypes: { Timeout: 5 }, osHandles: 100, lagP50: 1, lagP99: 5, lagMax: 9, dbMb: 1, walMb: 2, dataMb: 3 });
  const samples = [...Array.from({ length: 12 }, (_, i) => sample(i * 1000, 1, 50 + i)), ...Array.from({ length: 12 }, (_, i) => sample(20_000 + i * 1000, 2, 60))];
  const tr = trend(samples, 'heapMb');
  assert.deepEqual(tr.map((x) => x.segment), [1, 2]);
  assert.ok(tr[0].last > tr[0].first, 'process 1 grows');
  assert.equal(tr[1].last, tr[1].first, 'process 2 is flat');
  const r: SoakResult = {
    options: { ...parseSoakArgs(['--smoke']), root: undefined }, startedAt: '2026-11-30T12:00:00.000Z', version: '3.68.0', durationMs: 60_000, samples,
    turns: [{ at: 1, ok: true, ttftMs: 100, totalMs: 300, status: 200, tool: false }, { at: 2, ok: false, ttftMs: 0, totalMs: 10, status: 200, error: 'Rate limit', tool: false }],
    model: null, uploads: [], bigPdf: { pages: 320, bytes: 2_000_000, uploadMs: 40, readyMs: 9000, status: 'ready', passages: 400 },
    restarts: [{ killAt: 30_000, integrity: 'ok', listeningMs: 2000, healthMs: 2050, turnMs: 3000, turnTries: 1 }],
    diskFull: [{ turn: { status: 200, ok: false, error: 'The server\'s disk is full' }, upload: { status: 507 }, settingsSave: { status: 507 }, healthDuring: 200, aliveAfter: true, recoveredTurnOk: true, recoveredMs: 300, logLines: [] }],
    end: { integrity: 'ok', settingsOk: true, memories: {}, reminders: { sent: 3 }, summarized: 2, conversations: 3, messages: 40, libraryDocs: { ready: 4 } }, crashes: [], logCounts: {}, failures: [],
  };
  const md = soakReport(r);
  assert.match(md, /no problems found/);
  assert.match(md, /Rate limit \| 1 \|/);
  assert.match(md, /listening after 2000 ms, \/api\/health after 2050 ms, a turn answered after 3000 ms/);
  assert.match(md, /HTTP 507/);
  assert.match(md, /Heap process 1: [\d.]+ → [\d.]+ MB; process 2: 60 → 60 MB/);
  assert.match(soakReport({ ...r, failures: ['store after kill: corrupt'] }), /1 problem\(s\)\.\*\* store after kill: corrupt/);
});

test('the report names no temp folder or home folder (it goes into the repo)', () => {
  const work = 'C:\\Users\\alex\\AppData\\Local\\Temp\\t189-soak-ab12';
  assert.equal(hideSoakPaths(`ENOSPC: no space left on device, open '${work}\\data\\settings.json.tmp'`, work), "ENOSPC: no space left on device, open '<temp>\\data\\settings.json.tmp'");
  assert.equal(hideSoakPaths('at C:\\Users\\alex\\x.ts and /home/alex/y.ts', work), 'at <home>\\x.ts and <home>/y.ts');
  assert.equal(hideSoakPaths('/tmp/t189-soak-zz/data/x', '/tmp/t189-soak-zz'), '<temp>/data/x');
});

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const port = (s.address() as { port: number }).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

test('soak --smoke: a real server through a short day, a hard kill and a full disk, with no problems', { timeout: 180_000 }, async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const out = join(dir, 'soak.md');
  const json = join(dir, 'soak.json');
  const port = await freePort();
  const r = await run(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'scripts', 'soak.ts'), '--smoke', '--port', String(port), '--out', out, '--json', json], { cwd: ROOT, timeout: 170_000, maxBuffer: 16 * 1024 * 1024 }).catch((e: { stdout?: string; stderr?: string; code?: number }) => {
    throw new Error(`soak --smoke failed (${e.code}): ${e.stdout?.slice(-3000)} ${e.stderr?.slice(-2000)}`);
  });
  assert.match(r.stdout, /no problems found/);
  assert.ok(existsSync(out));
  const res = JSON.parse(readFileSync(json, 'utf8')) as SoakResult;
  assert.ok(res.turns.filter((x) => x.ok).length >= 6, 'turns answered');
  assert.ok((res.model?.toolCalls ?? 0) >= 1, 'a tool call');
  assert.equal(res.restarts.length, 1);
  assert.equal(res.restarts[0].integrity, 'ok');
  assert.ok(res.restarts[0].healthMs > 0 && res.restarts[0].turnMs >= res.restarts[0].healthMs);
  const full = res.diskFull[0];
  assert.equal(full.aliveAfter, true);
  assert.equal(full.turn?.ok, false);
  assert.match(String(full.turn?.error), /disk is full/);
  assert.equal(full.upload?.status, 507);
  assert.equal(full.settingsSave?.status, 507);
  assert.equal(full.recoveredTurnOk, true);
  assert.equal(res.end.integrity, 'ok');
  assert.equal(res.end.settingsOk, true);
  assert.ok(res.samples.some((s) => typeof s.heapMb === 'number' && typeof s.lagP99 === 'number'), 'the hook reported');
  assert.equal(res.bigPdf?.status, 'ready');
});
