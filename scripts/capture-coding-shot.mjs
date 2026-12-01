// T197: retake docs/screenshots/v3-coding.webp. A throwaway Noetrel (temp SARA_DATA, port 7988),
// a scripted OpenAI-compatible model on 127.0.0.1:17988 (no real model), an invented habit-tracker
// workspace for the example user Alex. Existing Playwright only.
//   PW=<an existing Playwright's index.mjs> OUT=<png> node scripts/capture-coding-shot.mjs
// Then convert to WebP (quality 82). SARA_LOW_RUN=off here only: a Low run can't start node in a
// workspace under a temp data folder (see docs/BACKLOG.md); the picture shows no sandbox line.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = fileURLToPath(new URL('..', import.meta.url)), OUT = process.env.OUT;
const { chromium } = await import(pathToFileURL(process.env.PW).href);
const PORT = 7988, MPORT = 17988, BASE = `http://127.0.0.1:${PORT}`;
const MODEL = 'qwen3-coder:30b';
const DATA = mkdtempSync(join(tmpdir(), 'noetrel-shot-'));

// ---- the invented workspace
const ws = join(DATA, 'workspaces', 'habit-tracker');
mkdirSync(join(ws, 'src'), { recursive: true });
mkdirSync(join(ws, 'test'), { recursive: true });
writeFileSync(join(ws, 'package.json'), JSON.stringify({ name: 'habit-tracker', version: '0.3.0', type: 'module', scripts: { test: 'node --test' } }, null, 2) + '\n');
const BUGGY = `// "1h30", "45m", "2h" -> minutes\nexport function parseDuration(text) {\n  const m = /^(?:(\\d+)h)?(?:(\\d+)m)?$/.exec(text.trim());\n  if (!m || (!m[1] && !m[2])) return null;\n  return Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0);\n}\n`;
writeFileSync(join(ws, 'src', 'duration.js'), BUGGY);
writeFileSync(join(ws, 'test', 'duration.test.js'), `import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { parseDuration } from '../src/duration.js';\n\ntest('minutes', () => assert.equal(parseDuration('45m'), 45));\ntest('hours', () => assert.equal(parseDuration('2h'), 120));\ntest('both', () => assert.equal(parseDuration('1h15m'), 75));\ntest('spaces', () => assert.equal(parseDuration(' 30m '), 30));\ntest('nonsense', () => assert.equal(parseDuration('soon'), null));\ntest('minutes without m', () => assert.equal(parseDuration('1h30'), 90));\n`);

// ---- the scripted model
const OLD = '(?:(\\d+)m)?$/';
const NEW = '(?:(\\d+)m?)?$/';
const script = [
  { text: 'Let me read the parser and its tests first.', call: ['read_file', { path: 'src/duration.js' }] },
  { call: ['read_file', { path: 'test/duration.test.js' }] },
  { text: 'The minutes part needs its `m`, so `1h30` does not match. Making the `m` optional:', call: ['edit_file', { path: 'src/duration.js', old_string: OLD, new_string: NEW }] },
  { call: ['shell', { command: 'npm test' }] },
  { text: 'Fixed. `1h30` now reads as 90 minutes: the `m` after the minutes is optional in `src/duration.js`.\n\nAll 6 tests pass, and `45m`, `2h` and `1h15m` still parse the same way. Want me to commit it?' },
];
const sse = (res, chunks) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const c of chunks) res.write(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', model: MODEL, choices: [c] })}\n\n`);
  res.write(`data: ${JSON.stringify({ id: 'x', choices: [], usage: { prompt_tokens: 2400, completion_tokens: 60 } })}\n\n`);
  res.end('data: [DONE]\n\n');
};
let toolCallN = 0;
const model = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (req.url.endsWith('/models')) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ object: 'list', data: [{ id: MODEL, object: 'model' }] }));
    if (!req.url.endsWith('/chat/completions')) return res.writeHead(404).end();
    const j = JSON.parse(body || '{}');
    const msgs = j.messages ?? [];
    const lastUser = msgs.map((m) => m.role).lastIndexOf('user');
    const userText = JSON.stringify(msgs[lastUser]?.content ?? '');
    if (j.tools?.length && /1h30/.test(userText)) {
      const step = script[Math.min(msgs.slice(lastUser).filter((m) => m.role === 'tool').length, script.length - 1)];
      const chunks = [];
      if (step.text) chunks.push({ index: 0, delta: { role: 'assistant', content: step.text + (step.call ? '\n' : '') } });
      if (step.call) chunks.push({ index: 0, delta: { tool_calls: [{ index: 0, id: `call_${++toolCallN}`, type: 'function', function: { name: step.call[0], arguments: JSON.stringify(step.call[1]) } }] } });
      chunks.push({ index: 0, delta: {}, finish_reason: step.call ? 'tool_calls' : 'stop' });
      return sse(res, chunks);
    }
    // Side calls (a title and the like): short and plain.
    const said = /title/i.test(JSON.stringify(msgs.slice(0, 2))) ? 'Fix the duration parser' : 'OK.';
    if (j.stream === false) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: said }, finish_reason: 'stop' }] }));
    sse(res, [{ index: 0, delta: { role: 'assistant', content: said } }, { index: 0, delta: {}, finish_reason: 'stop' }]);
  });
});
await new Promise((r) => model.listen(MPORT, '127.0.0.1', r));

writeFileSync(join(DATA, 'settings.json'), JSON.stringify({
  providers: [{ id: 'local', label: 'Local server', kind: 'openai-compatible', baseUrl: `http://127.0.0.1:${MPORT}/v1`, local: true }],
  defaultProviderId: 'local', defaultModel: MODEL, adultMode: { on: false, ask: false },
  disclosureAcceptedAt: new Date().toISOString(), setupDone: true, ownerName: 'Alex', usePath: 'both',
  persona: { innerLife: false, typing: 'instant' }, proactive: { enabled: false },
}));
const app = spawn(process.execPath, ['src/main.ts'], { cwd: REPO, env: { ...process.env, SARA_DATA: DATA, SARA_PORT: String(PORT), SARA_SETUP: 'off', SARA_LOW_RUN: 'off' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
app.stdout.on('data', (d) => (log += d));
app.stderr.on('data', (d) => (log += d));
let browser;
try {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  const token = readFileSync(join(DATA, 'first-token.txt'), 'utf8').trim();
  const H = { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: BASE };
  const api = async (method, path, b) => (await fetch(BASE + path, { method, headers: H, ...(b ? { body: JSON.stringify(b) } : {}) })).json();
  const proj = await api('POST', '/api/projects', { name: 'Habit tracker', workspace: 'habit-tracker' });
  const conv = await api('POST', '/api/conversations', { projectId: proj.id });
  await api('PATCH', `/api/conversations/${conv.id}`, { title: 'Fix the duration parser' });

  browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
  await ctx.route('**/*', (route) => (new URL(route.request().url()).origin === BASE ? route.continue() : route.abort()));
  console.log('login', (await ctx.request.post(BASE + '/api/login', { data: { token }, headers: { origin: BASE } })).status());
  const page = await ctx.newPage();
  page.setDefaultTimeout(30_000);
  await page.goto(`${BASE}/#c=${conv.id}`);
  await page.waitForTimeout(2500);
  const keepOff = page.getByRole('button', { name: 'Keep it off', exact: true });
  if (await keepOff.count()) await keepOff.click({ timeout: 5000 }).catch(() => console.log('keep-off not clickable'));
  await page.waitForTimeout(800);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  const box = page.locator('#input');
  await box.fill('The duration parser rejects 1h30 (minutes without the m). Can you fix it?');
  await box.press('Enter');
  for (let i = 0; i < 60; i++) {
    const allow = page.getByRole('button', { name: 'Allow', exact: true });
    if (await allow.count()) await allow.first().click().catch(() => {});
    if (await page.getByText('Want me to commit it?').count()) break;
    await page.waitForTimeout(1000);
  }
  await page.waitForTimeout(3000);
  // The first-day notes (anonymous check-in, the new look) are not part of the picture.
  for (const name of ['Turn off', 'Keep the new look', 'No thanks']) {
    const b = page.getByRole('button', { name, exact: true });
    if (await b.count()) await b.first().click({ timeout: 5000 }).catch(() => console.log(`no ${name}`));
    await page.waitForTimeout(1200);
  }
  await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
  const noThanks = page.getByRole('button', { name: 'No thanks', exact: true });
  if (await noThanks.count()) await noThanks.first().click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(1200);
  await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
  await page.mouse.move(700, 450);
  await page.waitForTimeout(500);
  await page.screenshot({ path: OUT });
  console.log('done');
} catch (e) {
  console.error(e);
} finally {
  await browser?.close();
  app.kill();
  model.close();
  writeFileSync(OUT.replace(/\.png$/, '.log'), log);
  await new Promise((r) => setTimeout(r, 1500));
  try { rmSync(DATA, { recursive: true, force: true }); } catch {}
}
