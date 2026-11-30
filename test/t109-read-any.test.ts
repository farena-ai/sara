// T109 (G1 + G8, docs/ROADMAP_AFTER_3.42.md): read_file on any workspace file (pictures to a model
// that can see or described, documents through the Library readers with page labels, notebooks as
// cells, other binaries as type/size/hex), look_at rendering a workspace .html/.svg in the testing
// browser, and the notebook tools (notebook_edit, run_notebook with Jupyter on PATH).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { delimiter, join } from 'node:path';
import { after, test } from 'node:test';
import { BrowserManager, type BrowserInfo, type LaunchedBrowser } from '../src/browser.ts';
import { runTurn } from '../src/chat.ts';
import { makeDocx } from '../src/documents/docx.ts';
import { PreviewManager } from '../src/preview.ts';
import { readFileTool } from '../src/tools/builtin.ts';
import { resetEditGuard } from '../src/tools/edit-guard.ts';
import { createLookAt, lookTarget } from '../src/tools/look-at.ts';
import { notebookEditTool, parseNotebook, resetJupyterLookup, runNotebookTool, type Notebook } from '../src/tools/notebook.ts';
import { binaryKind, hexHead } from '../src/tools/read-any.ts';
import type { ToolContext } from '../src/tools/types.ts';
import { acceptWebSocket } from '../src/ws.ts';
import { call, makeApp, PNG, tempDir, text } from './helpers.ts';
import { buildPdf, stream } from './pdf-form-fixtures.ts';

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-30T12:00:00Z') };
const app = makeApp(dir, clock);
const ws = join(dir, 'ws');
mkdirSync(ws, { recursive: true });
after(async () => {
  await app.browsers?.closeAll();
  app.store.close();
  await new Promise((r) => setTimeout(r, 200));
  cleanup();
});

/** A two-page PDF with a line of text on each page. */
function twoPagePdf(): Buffer {
  return buildPdf({
    1: '<</Type /Catalog /Pages 2 0 R>>',
    2: '<</Type /Pages /Kids [3 0 R 4 0 R] /Count 2>>',
    3: '<</Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources <</Font <</F1 7 0 R>>>>>>',
    4: '<</Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 6 0 R /Resources <</Font <</F1 7 0 R>>>>>>',
    5: stream('', 'BT /F1 12 Tf 72 700 Td (Intro: the login screen) Tj ET'),
    6: stream('', 'BT /F1 12 Tf 72 700 Td (Requirement: passwords need 12 characters) Tj ET'),
    7: '<</Type /Font /Subtype /Type1 /BaseFont /Helvetica>>',
  });
}

const docx = () => makeDocx({ format: 'docx', title: 'Spec', template: 'plain', content: '# Spec\n\nThe button is green and says Save.' }, () => undefined);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="red"/></svg>';

writeFileSync(join(ws, 'shot.png'), Buffer.from(PNG, 'base64'));
writeFileSync(join(ws, 'spec.pdf'), twoPagePdf());
writeFileSync(join(ws, 'spec.docx'), docx());
writeFileSync(join(ws, 'logo.svg'), SVG);
writeFileSync(join(ws, 'tool.exe'), Buffer.concat([Buffer.from('MZ\x90\x00', 'latin1'), Buffer.alloc(200)]));

function ctxOf(extra: Partial<ToolContext> = {}): ToolContext & { shown: string[] } {
  const shown: string[] = [];
  return { workspaceDir: ws, signal: new AbortController().signal, sandbox: app.sandbox, conversationId: 'conv-t109', showModel: (id) => shown.push(id), saveImage: (b) => app.uploads!.saveBytes(b).id, canSee: true, shown, ...extra };
}
const read = (args: Record<string, unknown>, c: ToolContext = ctxOf()) => readFileTool.run(args, c);

test('G1 read_file: a picture goes to a model that can see, with its type, size and dimensions', async () => {
  const c = ctxOf();
  const out = await read({ path: 'shot.png' }, c);
  assert.match(out, /^shot\.png: PNG picture, 1×1, \d+ bytes\. It's attached for you to look at\.$/);
  assert.equal(c.shown.length, 1);
  assert.ok(app.uploads!.get(c.shown[0]), 'stored like other pictures she looks at');
});

test('G1 read_file: a model that cannot see gets the picture model\u2019s description, or an honest note', async () => {
  let asked: { mime: string; data: string } | undefined;
  const c = ctxOf({ canSee: false, describeImage: async (img) => ((asked = img), 'A red error banner above a login form.') });
  const out = await read({ path: 'shot.png' }, c);
  assert.match(out, /picture model described it:\nA red error banner above a login form\./);
  assert.equal(asked?.mime, 'image/png');
  assert.equal(asked?.data, PNG);
  assert.equal(c.shown.length, 0);
  const none = await read({ path: 'shot.png' }, ctxOf({ canSee: false }));
  assert.match(none, /can't see pictures and no picture model is set/);
});

test('G1 read_file: a PDF reads as text with page labels; page and offset/limit pick a part', async () => {
  const all = await read({ path: 'spec.pdf' });
  assert.match(all, /^spec\.pdf: PDF, 2 pages with text/);
  assert.match(all, /--- page 1 ---[\s\S]*Intro: the login screen[\s\S]*--- page 2 ---[\s\S]*passwords need 12 characters/);
  assert.match(all, /^\d+\| /m, 'numbered lines like any file');
  const p2 = await read({ path: 'spec.pdf', page: '2' });
  assert.match(p2, /Showing 2\./);
  assert.match(p2, /passwords need 12 characters/);
  assert.doesNotMatch(p2, /login screen/);
  const first = await read({ path: 'spec.pdf', offset: 1, limit: 2 });
  assert.match(first, /\[showing lines 1-2 of \d+\]/);
  await assert.rejects(read({ path: 'spec.pdf', page: '9' }), /no page "9"\. It has: page 1, page 2/);
});

test('G1 read_file: Word through the Library reader; other binaries say what they are instead of an error', async () => {
  const d = await read({ path: 'spec.docx' });
  assert.match(d, /^spec\.docx: Word document/);
  assert.match(d, /The button is green and says Save\./);
  const exe = await read({ path: 'tool.exe' });
  assert.match(exe, /^tool\.exe: Windows program or library, 204 bytes\. It isn't text, so here are its first 64 bytes:\n0000  4d 5a 90 00/);
  assert.doesNotMatch(exe, /looks like a binary file/);
  // Plain text and SVG still read as numbered lines.
  assert.match(await read({ path: 'logo.svg' }), /^1\| <svg /);
  assert.equal(binaryKind(Buffer.from('\x7fELF\x02', 'latin1'), 'a'), 'Linux program or library (ELF)');
  assert.equal(binaryKind(Buffer.from('SQLite format 3\x00', 'latin1'), 'a.db'), 'SQLite database');
  assert.match(hexHead(Buffer.from('hello')), /^0000  68 65 6c 6c 6f\s+\|hello\|$/);
});

// ---------- G8: notebooks ----------

const NB: Notebook = {
  cells: [
    { cell_type: 'markdown', id: 'aa01', metadata: {}, source: ['# Sales\n', 'Monthly numbers.'] },
    { cell_type: 'code', execution_count: 3, id: 'aa02', metadata: {}, outputs: [{ output_type: 'stream', name: 'stdout', text: ['total 42\n'] }, { output_type: 'display_data', data: { 'image/png': PNG, 'text/plain': ['<Figure>'] }, metadata: {} }], source: ['x = 40 + 2\n', 'print("total", x)'] },
    { cell_type: 'code', execution_count: 4, id: 'aa03', metadata: {}, outputs: [{ output_type: 'error', ename: 'ZeroDivisionError', evalue: 'division by zero', traceback: ['\u001b[0;31mZeroDivisionError\u001b[0m: division by zero'] }], source: '1/0' },
  ],
  metadata: { kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' }, language_info: { name: 'python' } },
  nbformat: 4,
  nbformat_minor: 5,
};

/** The parts of the nbformat 4 schema a reader relies on. */
function assertValidNbformat4(file: string): Notebook {
  const raw = readFileSync(file, 'utf8');
  assert.ok(raw.endsWith('\n'));
  const nb = JSON.parse(raw) as Notebook;
  assert.equal(nb.nbformat, 4);
  assert.equal(typeof nb.nbformat_minor, 'number');
  assert.equal(typeof nb.metadata, 'object');
  const ids = new Set<string>();
  for (const c of nb.cells) {
    assert.ok(['code', 'markdown', 'raw'].includes(c.cell_type));
    assert.equal(typeof c.metadata, 'object');
    assert.ok(Array.isArray(c.source) || typeof c.source === 'string');
    if (nb.nbformat_minor >= 5) {
      assert.match(String(c.id), /^[a-zA-Z0-9_-]{1,64}$/);
      assert.ok(!ids.has(String(c.id)), 'cell ids are unique');
      ids.add(String(c.id));
    }
    if (c.cell_type === 'code') {
      assert.ok(Array.isArray(c.outputs));
      assert.ok(c.execution_count === null || typeof c.execution_count === 'number');
    } else assert.equal(c.outputs, undefined);
  }
  return nb;
}

test('G8 read_file: a notebook reads as numbered cells with outputs; its pictures go to the model', async () => {
  writeFileSync(join(ws, 'sales.ipynb'), `${JSON.stringify(NB, null, 1)}\n`);
  const c = ctxOf();
  const out = await read({ path: 'sales.ipynb' }, c);
  assert.match(out, /^sales\.ipynb: Jupyter notebook, 3 cells, Python 3 \(nbformat 4\.5\)/);
  assert.match(out, /--- cell 1 · markdown ---\n\d+\| # Sales/);
  assert.match(out, /--- cell 2 · code \[3\] ---[\s\S]*print\("total", x\)[\s\S]*--- output ---\n\d+\| total 42/);
  assert.match(out, /\[picture: image\/png\]/);
  assert.match(out, /--- output \(error\) ---\n\d+\| ZeroDivisionError: division by zero/);
  assert.doesNotMatch(out, /\u001b\[/, 'no terminal colour codes');
  assert.match(out, /Picture in cell 2 \(image\/png\): It's attached for you to look at\./);
  assert.equal(c.shown.length, 1);
  const one = await read({ path: 'sales.ipynb', page: '3' });
  assert.match(one, /--- cell 3/);
  assert.doesNotMatch(one, /--- cell 1/);
});

test('G8 notebook_edit: replace, insert and delete cells; the file stays valid nbformat 4 in its own layout', async () => {
  resetEditGuard();
  const file = join(ws, 'edit.ipynb');
  writeFileSync(file, `${JSON.stringify(NB, null, 1)}\n`);
  const c = ctxOf();
  const edit = (a: Record<string, unknown>) => notebookEditTool.run({ path: 'edit.ipynb', ...a }, c);
  await read({ path: 'edit.ipynb' }, c);
  assert.match(await edit({ cell: 2, source: 'x = 1\nprint(x)' }), /Replaced cell 2 \(code\); its old outputs were cleared in edit\.ipynb\. It has 3 cells now\./);
  let nb = assertValidNbformat4(file);
  assert.deepEqual(nb.cells[1].source, ['x = 1\n', 'print(x)']);
  assert.deepEqual(nb.cells[1].outputs, []);
  assert.equal(nb.cells[1].execution_count, null);
  assert.equal(nb.cells[1].id, 'aa02', 'the cell keeps its id');
  assert.ok(readFileSync(file, 'utf8').startsWith('{\n "cells": ['), 'one-space indentation kept (nbformat\u2019s own)');
  assert.match(await edit({ cell: 1, action: 'insert', cell_type: 'markdown', source: 'Read me first.' }), /Inserted a markdown cell as cell 1/);
  assert.match(await edit({ cell: 5, action: 'insert', source: 'print("end")' }), /Inserted a code cell as cell 5.*5 cells/);
  nb = assertValidNbformat4(file);
  assert.deepEqual(nb.cells.map((x) => x.cell_type), ['markdown', 'markdown', 'code', 'code', 'code']);
  assert.deepEqual(nb.cells[0].source, ['Read me first.']);
  assert.match(await edit({ cell: 4, action: 'delete' }), /Deleted cell 4 \(code\).*4 cells/);
  nb = assertValidNbformat4(file);
  assert.equal(nb.cells.length, 4);
  assert.deepEqual(nb.cells[3].source, ['print("end")']);
  // Changing a cell's type; wrong numbers say what exists.
  await edit({ cell: 4, cell_type: 'markdown', source: 'The end.' });
  nb = assertValidNbformat4(file);
  assert.equal(nb.cells[3].cell_type, 'markdown');
  await assert.rejects(edit({ cell: 9, source: 'x' }), /no cell 9: the notebook has cells 1 to 4/);
  await assert.rejects(edit({ cell: 9, action: 'insert', source: 'x' }), /from 1 to 5/);
  // Changed on disk by something else since she read it: read it again first (the edit guard).
  writeFileSync(file, `${JSON.stringify({ ...NB }, null, 1)}\n`);
  await assert.rejects(edit({ cell: 1, source: 'y' }), /changed since you last read it/);
  // A new notebook from nothing.
  assert.match(await notebookEditTool.run({ path: 'new/fresh.ipynb', cell: 1, action: 'insert', source: 'import math' }, c), /a new notebook/);
  nb = assertValidNbformat4(join(ws, 'new', 'fresh.ipynb'));
  assert.equal(nb.nbformat_minor, 5);
  assert.ok(parseNotebook(readFileSync(join(ws, 'new', 'fresh.ipynb'), 'utf8')));
});

test('G8 run_notebook: offered only when Jupyter is on PATH; asks like shell; a run writes outputs', async (t) => {
  assert.equal(runNotebookTool.defaultPermission, 'ask');
  assert.equal(runNotebookTool.runsCommands, true, 'the normal command approval');
  const oldPath = process.env.PATH;
  // Inside the workspace: a command sandbox (Linux) sees the workspace, not other temp folders.
  const bin = join(ws, '.fakebin');
  mkdirSync(bin, { recursive: true });
  t.after(() => {
    process.env.PATH = oldPath;
    resetJupyterLookup();
  });
  process.env.PATH = join(dir, 'nothing-here');
  resetJupyterLookup();
  assert.equal(runNotebookTool.isAvailable!(), false);
  // A stand-in for `jupyter nbconvert --execute --inplace`: fills every code cell's output.
  const fake = join(bin, 'fake-jupyter.mjs');
  writeFileSync(fake, `import { readFileSync, writeFileSync } from 'node:fs';
const f = process.argv.at(-1);
const nb = JSON.parse(readFileSync(f, 'utf8'));
let n = 0;
for (const c of nb.cells) if (c.cell_type === 'code') { n++; c.execution_count = n; c.outputs = String(c.source).includes('1/0') || (Array.isArray(c.source) && c.source.join('').includes('1/0')) ? [{ output_type: 'error', ename: 'ZeroDivisionError', evalue: 'division by zero', traceback: [] }] : [{ output_type: 'stream', name: 'stdout', text: ['ran ' + n + '\\n'] }]; }
writeFileSync(f, JSON.stringify(nb, null, 1) + '\\n');
process.stdout.write('[NbConvertApp] Writing ' + f + '\\n');
`);
  const node = process.execPath.split('\\').join('/');
  writeFileSync(join(bin, 'jupyter'), `#!/bin/sh\nexec "${node}" "${fake.split('\\').join('/')}" "$@"\n`);
  chmodSync(join(bin, 'jupyter'), 0o755);
  writeFileSync(join(bin, 'jupyter.cmd'), `@"${process.execPath}" "${fake}" %*\r\n`);
  process.env.PATH = `${bin}${delimiter}${oldPath}`;
  resetJupyterLookup();
  assert.equal(runNotebookTool.isAvailable!(), true);
  // A temp folder mounted noexec (hardened Linux servers) can't run the stand-in; a real Jupyter lives elsewhere.
  if (process.platform !== 'win32' && spawnSync(join(bin, 'jupyter'), ['--version']).error) {
    t.skip('the temp folder does not allow running programs here (noexec)');
    return;
  }
  writeFileSync(join(ws, 'run.ipynb'), `${JSON.stringify(NB, null, 1)}\n`);
  const out = await runNotebookTool.run({ path: 'run.ipynb' }, ctxOf());
  assert.match(out, /run\.ipynb: 2 of 2 code cells ran, 1 failed/);
  assert.match(out, /Cell 3: ZeroDivisionError: division by zero/);
  const nb = assertValidNbformat4(join(ws, 'run.ipynb'));
  assert.deepEqual(nb.cells[1].outputs?.[0].text, ['ran 1\n']);
  assert.match(await read({ path: 'run.ipynb', page: '2' }), /ran 1/);
  // A Jupyter that fails without saving: the old outputs are never reported as this run's.
  writeFileSync(join(bin, 'jupyter'), '#!/bin/sh\necho "No kernel" >&2\nexit 1\n');
  chmodSync(join(bin, 'jupyter'), 0o755);
  writeFileSync(join(bin, 'jupyter.cmd'), '@echo No kernel 1>&2\r\n@exit /b 1\r\n');
  const again = await runNotebookTool.run({ path: 'run.ipynb' }, ctxOf());
  assert.match(again, /run\.ipynb was not changed: Jupyter did not save a run of it/);
  assert.doesNotMatch(again, /code cells ran/);
});

// ---------- look_at: the testing browser, served from the workspace ----------

/** A DevTools stand-in: navigating asks for the page (and its stylesheet) through Fetch.requestPaused. */
async function lookCdp() {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const served = new Map<string, { code: number; body: string; type: string }>();
  const srv = createServer((_q, s) => s.end());
  srv.on('upgrade', (req, socket, head) => {
    const w = acceptWebSocket(req, socket, head)!;
    let pending: ((id: string) => void) | undefined;
    const event = (method: string, params: Record<string, unknown>) => w.send(JSON.stringify({ method, params, sessionId: 'S1' }));
    w.onMessage = (d) => {
      const m = JSON.parse(String(d)) as { id: number; method: string; params: Record<string, unknown>; sessionId?: string };
      calls.push({ method: m.method, params: m.params });
      const reply = (result: Record<string, unknown>) => w.send(JSON.stringify({ id: m.id, result, ...(m.sessionId ? { sessionId: m.sessionId } : {}) }));
      switch (m.method) {
        case 'Target.createTarget':
          return reply({ targetId: 'T1' });
        case 'Target.attachToTarget':
          return reply({ sessionId: 'S1' });
        case 'Page.navigate': {
          reply({ frameId: 'F1' });
          const url = String(m.params.url);
          const asks = [url, new URL('style.css', url).toString(), new URL('../../../outside.txt', url).toString().replace('/look/', '/look/')];
          let i = 0;
          const next = () => {
            if (i >= asks.length) return void setTimeout(() => event('Page.loadEventFired', {}), 5);
            const u = asks[i];
            const rid = `R${i++}`;
            pending = (got) => {
              if (got === rid) next();
            };
            event('Fetch.requestPaused', { requestId: rid, request: { url: u, method: 'GET' } });
          };
          return next();
        }
        case 'Fetch.fulfillRequest': {
          const h = (m.params.responseHeaders as { name: string; value: string }[]).find((x) => x.name === 'Content-Type')!;
          served.set(String(m.params.requestId), { code: Number(m.params.responseCode), body: Buffer.from(String(m.params.body), 'base64').toString('utf8'), type: h.value });
          reply({});
          return pending?.(String(m.params.requestId));
        }
        case 'Fetch.continueRequest':
          reply({});
          return pending?.(String(m.params.requestId));
        case 'Runtime.evaluate':
          return reply({ result: { value: { title: 'Mock-up', url: 'http://sara-preview.test/look/x/' } } });
        case 'Page.captureScreenshot':
          return reply({ data: PNG });
        default:
          return reply({});
      }
    };
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return { calls, served, url: `ws://127.0.0.1:${(srv.address() as AddressInfo).port}/devtools/browser/x`, close: () => srv.close() };
}

async function withBrowser(t: { after: (fn: () => Promise<void> | void) => void }) {
  const cdp = await lookCdp();
  t.after(async () => {
    await app.browsers?.closeAll();
    cdp.close();
  });
  const launcher = async (): Promise<LaunchedBrowser> => ({ wsUrl: cdp.url, kill: () => {}, exited: Promise.resolve() });
  const previews = new PreviewManager({ owns: async () => true });
  const info: BrowserInfo = { found: true, path: '/fake/chrome', kind: 'chrome', name: 'Fake', how: '' };
  app.previews = previews;
  app.browsers = new BrowserManager({ info: () => info, sandbox: () => app.sandbox, previews, launcher, idleMs: 60_000 });
  return cdp;
}

test('G1 look_at: renders a workspace page in the testing browser from the workspace alone, and she sees the screenshot', async (t) => {
  const cdp = await withBrowser(t);
  mkdirSync(join(ws, 'mock'), { recursive: true });
  writeFileSync(join(ws, 'mock', 'index.html'), '<!doctype html><link rel="stylesheet" href="style.css"><title>Mock-up</title><h1>Hi</h1>');
  writeFileSync(join(ws, 'mock', 'style.css'), 'h1 { color: green }');
  const conv = app.store.createConversation({ title: 'look', mode: 'coding' });
  const look = createLookAt(app);
  assert.equal(look.isAvailable!(), true);
  const proof: string[] = [];
  const c = ctxOf({ conversationId: conv.id, attachProof: (id) => proof.push(id) });
  const out = await look.run({ path: 'mock/index.html', width: 'phone' }, c);
  assert.match(out, /^mock\/index\.html rendered at phone width \(390×844\), title "Mock-up"\. It's attached for you to look at\. It's attached to your reply for the owner\./);
  assert.equal(c.shown.length, 1);
  assert.deepEqual(proof, c.shown);
  const nav = String(cdp.calls.find((x) => x.method === 'Page.navigate')!.params.url);
  assert.match(nav, /^http:\/\/sara-preview\.test\/look\/[0-9a-f]{24}\/mock\/index\.html$/);
  const enable = cdp.calls.find((x) => x.method === 'Fetch.enable')!;
  assert.deepEqual(enable.params.patterns, [{ urlPattern: `${nav.replace(/mock\/index\.html$/, '')}*` }], 'only this look\u2019s own address is served');
  assert.deepEqual(cdp.served.get('R0'), { code: 200, body: readFileSync(join(ws, 'mock', 'index.html'), 'utf8'), type: 'text/html; charset=utf-8' });
  assert.deepEqual(cdp.served.get('R1'), { code: 200, body: 'h1 { color: green }', type: 'text/css; charset=utf-8' });
  assert.ok(cdp.calls.some((x) => x.method === 'Fetch.disable'), 'serving stops after the look');
  // An SVG, described for a model that can't see.
  const svg = await look.run({ path: 'logo.svg' }, ctxOf({ conversationId: conv.id, canSee: false, describeImage: async () => 'A red rectangle.' }));
  assert.match(svg, /logo\.svg rendered at desktop width[\s\S]*picture model described it:\nA red rectangle\./);
  await assert.rejects(look.run({ path: 'shot.png' }, c), /shows \.html, \.htm and \.svg/);
  await assert.rejects(look.run({ path: 'missing.html' }, c), /File not found/);
});

test('G1 look_at: addresses outside the workspace are never served', () => {
  const base = 'http://sara-preview.test/look/abc/';
  assert.equal(lookTarget(ws, base, `${base}mock/style.css?v=1`), join(ws, 'mock', 'style.css'));
  assert.equal(lookTarget(ws, base, `${base}..%2F..%2Fsecret.txt`), undefined);
  assert.equal(lookTarget(ws, base, 'http://sara-preview.test/look/other/x.css'), undefined);
  assert.equal(lookTarget(ws, base, `${base}%E0%A4%A`), undefined);
});

test('G1 in one coding turn: the picture, the PDF\u2019s page 2, the Word text and an SVG screenshot reach the model, with no approval cards', async (t) => {
  await withBrowser(t);
  app.tools.add(createLookAt(app));
  t.after(() => app.tools.remove('look_at'));
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x', defaultModel: 'm' }], defaultProviderId: 'p', disclosureAcceptedAt: clock.now.toISOString() });
  const conv = app.store.createConversation({ title: 'files', mode: 'coding' });
  const wsDir = join(dir, 'workspaces', conv.workspace);
  mkdirSync(wsDir, { recursive: true });
  for (const f of ['shot.png', 'spec.pdf', 'spec.docx', 'logo.svg']) writeFileSync(join(wsDir, f), readFileSync(join(ws, f)));
  app.script.push(
    [call('a', 'read_file', { path: 'shot.png' }), call('b', 'read_file', { path: 'spec.pdf', page: '2' }), call('c', 'read_file', { path: 'spec.docx' }), call('d', 'look_at', { path: 'logo.svg' })],
    text('The mock-up shows a 1×1 picture; page 2 asks for 12-character passwords; the spec wants a green Save button; the logo is a red rectangle.'),
  );
  const evs = [];
  for await (const ev of runTurn(app, conv.id, 'look at the files in the repo and tell me what they say')) evs.push(ev);
  assert.equal(evs.filter((e) => e.type === 'approval').length, 0, 'no approval cards');
  const second = app.requests.at(-1)!;
  const tool = (id: string) => second.messages.find((m) => m.role === 'tool' && (m as { toolCallId?: string }).toolCallId === id) as { content: string; images?: { mime: string }[] };
  assert.match(tool('a').content, /shot\.png: PNG picture, 1×1/);
  assert.equal(tool('a').images?.[0].mime, 'image/png', 'the picture itself goes with the result');
  assert.match(tool('b').content, /passwords need 12 characters/);
  assert.doesNotMatch(tool('b').content, /login screen/);
  assert.match(tool('c').content, /green and says Save/);
  assert.match(tool('d').content, /logo\.svg rendered at desktop width/);
  assert.equal(tool('d').images?.[0].mime, 'image/png');
});
