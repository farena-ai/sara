// T121 (G17) browser check (run by hand; needs Playwright and a Chrome or Edge): a local test Sara
// with a scripted model writes a small web site, an SVG, a picture and a PDF into her workspace,
// makes a PDF document and shares a sound. In a headless browser at 1280 and 390 px wide:
//   - each file opens in the viewer from its row in "Files changed";
//   - the web page runs sandboxed (opaque origin, no cookie, no storage, no Sara API, no internet)
//     while its CSS, module script, picture and data load from the workspace only, and .env does not;
//   - the made PDF's card shows its first page; the sound plays.
// Screenshots and results go to outputs/t121/.
//   PLAYWRIGHT=<path to playwright/index.mjs> CHROME=<chrome or msedge> [PORT=7984] node test/fixtures/t121-viewer-browser.ts
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { OwnerAuth } from '../../src/auth.ts';
import { runTurn } from '../../src/chat.ts';
import { cleanSpec } from '../../src/documents/spec.ts';
import { renderDocument } from '../../src/documents/make.ts';
import { LibraryStore } from '../../src/library/store.ts';
import { createSaraServer } from '../../src/server.ts';
import { writeFileTool } from '../../src/tools/builtin.ts';
import { createMakeDocumentTool } from '../../src/tools/make-document.ts';
import { createSendFileTool } from '../../src/tools/send-file.ts';
import { workspaceDir, workspacesBase } from '../../src/tools/workspace.ts';
import { call, makeApp, ROOT, tempDir, text } from '../helpers.ts';

const PW = process.env.PLAYWRIGHT;
if (!PW) throw new Error('Set PLAYWRIGHT to the path of playwright/index.mjs (and CHROME to a Chrome or Edge binary).');
const PORT = Number(process.env.PORT ?? 7984);
const OUT = join(ROOT, 'outputs', 't121');
mkdirSync(OUT, { recursive: true });
const { chromium } = (await import(pathToFileURL(PW).href)) as { chromium: any };

/** A small solid picture (PNG), made here so nothing is downloaded. */
function png(w: number, h: number, rgb: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}

/** Two seconds of a 440 Hz tone (WAV). */
function wav(): Buffer {
  const rate = 8000;
  const n = rate * 2;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0, 'latin1');
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8, 'latin1');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36, 'latin1');
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000), 44 + i * 2);
  return b;
}

const PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Workspace page</title>
<link rel="stylesheet" href="css/style.css"></head>
<body><h1>Hello from the workspace</h1><img id="pic" src="../docs/shot.png" width="96" alt="picture"><pre id="probe">running…</pre>
<script type="module" src="app.js"></script></body></html>
`;
const CSS = 'body{background:rgb(12, 34, 56);color:#fff;font:15px system-ui;padding:16px}pre{white-space:pre-wrap}';
const APP = `const out = { origin: self.origin, module: 'ran' };
try { out.cookie = document.cookie === '' ? 'none' : 'visible'; } catch { out.cookie = 'blocked'; }
try { localStorage.setItem('x', '1'); out.storage = 'open'; } catch { out.storage = 'blocked'; }
try { out.parent = parent.document ? 'reachable' : 'none'; } catch { out.parent = 'blocked'; }
try { out.api = (await fetch('/api/conversations')).status; } catch { out.api = 'blocked'; }
try { out.data = (await (await fetch('data.json')).json()).ok; } catch (e) { out.data = 'failed ' + e; }
try { out.env = (await fetch('../.env')).status; } catch { out.env = 'blocked'; }
try { await fetch('https://example.com/'); out.internet = 'reached'; } catch { out.internet = 'blocked'; }
out.css = getComputedStyle(document.body).backgroundColor;
const img = document.getElementById('pic');
await img.decode().catch(() => {});
out.picture = img.naturalWidth;
document.getElementById('probe').textContent = JSON.stringify(out);
`;
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 240 120"><script>document.title="svg ran"</script><rect width="240" height="120" rx="16" fill="#5b8def"/><text x="120" y="70" font-size="28" text-anchor="middle" fill="#fff" font-family="sans-serif">logo.svg</text></svg>';

const { dir, cleanup } = tempDir();
const clock = { now: new Date() };
const app = makeApp(dir, clock);
app.library = new LibraryStore(app.store.db, dir, () => clock.now);
app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', disclosureAcceptedAt: clock.now.toISOString() });
app.tools.add(writeFileTool);
app.tools.add(createSendFileTool(() => app));
app.tools.add(createMakeDocumentTool(() => app));
const ws = workspaceDir(workspacesBase(app), 'main');
mkdirSync(join(ws, 'docs'), { recursive: true });
writeFileSync(join(ws, 'docs', 'tone.wav'), wav());
writeFileSync(join(ws, '.env'), 'TOKEN=never-loaded');
const auth = new OwnerAuth(dir, () => clock.now);
const token = auth.newToken!;
const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
const results: Record<string, unknown> = {};
let failed = false;
const check = (name: string, ok: boolean, detail: unknown = '') => {
  results[name] = ok ? 'ok' : `FAIL ${JSON.stringify(detail)}`;
  if (!ok) failed = true;
};

const conv = app.store.createConversation({ title: 'Viewer check', mode: 'coding', workspace: 'main' });
app.script.push(
  [
    call('w1', 'write_file', { path: 'site/index.html', content: PAGE }),
    call('w2', 'write_file', { path: 'site/css/style.css', content: CSS }),
    call('w3', 'write_file', { path: 'site/app.js', content: APP }),
    call('w4', 'write_file', { path: 'site/data.json', content: '{"ok":true}' }),
    call('w5', 'write_file', { path: 'docs/logo.svg', content: SVG }),
    call('w6', 'write_file', { path: 'docs/shot.png', content: 'placeholder' }),
    call('w7', 'write_file', { path: 'docs/spec.pdf', content: 'placeholder' }),
    call('m1', 'make_document', { format: 'pdf', title: 'Launch plan', content: '# Launch plan\n\nA first page with **words** on it.\n\n- one\n- two\n- three' }),
    call('s1', 'send_file', { path: 'docs/tone.wav', caption: 'A test tone' }),
  ],
  text('I wrote the site, a logo, a screenshot and the spec, made the plan and shared a tone.'),
);
for await (const ev of runTurn(app, conv.id, 'Build the site and the files')) if ((ev as { type: string }).type === 'error') throw new Error(JSON.stringify(ev));
// The picture and the PDF in the workspace get their real bytes (write_file writes text).
writeFileSync(join(ws, 'docs', 'shot.png'), png(96, 64, [230, 120, 40]));
writeFileSync(join(ws, 'docs', 'spec.pdf'), renderDocument(cleanSpec({ format: 'pdf', title: 'Spec', content: '# Spec\n\nThe workspace PDF, page one.' }), () => undefined));
copyFileSync(join(ws, 'docs', 'spec.pdf'), join(OUT, 'spec.pdf'));

const browser = await chromium.launch({ headless: true, ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: ['--autoplay-policy=no-user-gesture-required'] });
try {
  await new Promise<void>((r) => server.listen(PORT, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${PORT}`;
  for (const [label, viewport] of [['1280', { width: 1280, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    await ctx.request.post(`${origin}/api/login`, { data: { token } });
    const outside: string[] = [];
    await ctx.route('**/*', (route: any) => {
      const u = route.request().url();
      // The browser's own PDF viewer loads its parts from chrome:// and chrome-extension:// (not the network).
      if (!u.startsWith(origin) && /^(https?|wss?):/.test(u)) {
        outside.push(u);
        return route.abort();
      }
      return /\/api\/update/.test(u) ? route.abort() : route.continue();
    });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e: Error) => errors.push(e.message));
    await page.goto(`${origin}/#c=${conv.id}`);
    await page.waitForSelector('.rc-file-open', { timeout: 20_000 });
    const rows = await page.$$eval('.rc-file', (lis: Element[]) => lis.map((li) => [li.querySelector('.rc-path')?.textContent, Boolean(li.querySelector('.rc-file-open'))]));
    check(`${label}: Open on html, svg, png and pdf rows only`, JSON.stringify(rows.filter((r: unknown[]) => r[1]).map((r: unknown[]) => r[0]).sort()) === JSON.stringify(['docs/logo.svg', 'docs/shot.png', 'docs/spec.pdf', 'site/index.html']), rows);
    await page.locator('.rcard-files').screenshot({ path: join(OUT, `files-card-${label}.png`) });
    const open = async (path: string) => {
      await page.locator('.rc-file', { hasText: path }).locator('.rc-file-open').click();
      await page.waitForSelector('#dv-panel:not([hidden]) #dv-frame-box iframe');
      return page.$('#dv-frame-box iframe');
    };
    // The web page.
    const f1 = await open('site/index.html');
    check(`${label}: page frame sandbox`, (await f1.getAttribute('sandbox')) === 'allow-scripts', await f1.getAttribute('sandbox'));
    const frame = await f1.contentFrame();
    await frame.waitForFunction(() => document.getElementById('probe')?.textContent?.startsWith('{'), undefined, { timeout: 15_000 });
    const probe = JSON.parse((await frame.textContent('#probe')) ?? '{}');
    results[`${label}: probe`] = probe;
    check(`${label}: opaque origin`, probe.origin === 'null', probe.origin);
    check(`${label}: no cookie, no storage, no parent`, probe.cookie !== 'visible' && probe.storage === 'blocked' && probe.parent === 'blocked', probe);
    check(`${label}: no Sara API`, probe.api === 401 || probe.api === 'blocked', probe.api);
    check(`${label}: no internet (switch off)`, probe.internet === 'blocked', probe.internet);
    check(`${label}: CSS, module, picture and data from the workspace`, probe.css === 'rgb(12, 34, 56)' && probe.module === 'ran' && probe.picture === 96 && probe.data === true, probe);
    check(`${label}: .env not served`, probe.env === 404 || probe.env === 'blocked', probe.env);
    check(`${label}: sandbox note shown`, await page.isVisible('#dv-note'));
    check(`${label}: internet switch shown`, await page.isVisible('#dv-net-row'));
    await page.screenshot({ path: join(OUT, `page-${label}.png`) });
    // The SVG and the picture: still pages (no scripts).
    const f2 = await open('docs/logo.svg');
    check(`${label}: svg frame has no scripts`, (await f2.getAttribute('sandbox')) === '');
    const svgFrame = await f2.contentFrame();
    await svgFrame.waitForSelector('img');
    check(`${label}: svg shows as a picture`, (await svgFrame.$eval('img', (i: HTMLImageElement) => i.complete && i.naturalWidth)) === 240);
    check(`${label}: svg script did not run`, (await svgFrame.title()) !== 'svg ran');
    await page.screenshot({ path: join(OUT, `svg-${label}.png`) });
    const f3 = await open('docs/shot.png');
    const picFrame = await f3.contentFrame();
    await picFrame.waitForSelector('img');
    check(`${label}: picture shows`, (await picFrame.$eval('img', (i: HTMLImageElement) => i.complete && i.naturalWidth)) === 96);
    await page.screenshot({ path: join(OUT, `picture-${label}.png`) });
    // The workspace PDF in the browser's viewer.
    const f4 = await open('docs/spec.pdf');
    check(`${label}: pdf frame unsandboxed (browser viewer)`, (await f4.getAttribute('sandbox')) === null);
    const pdfResp = await ctx.request.get(`${origin}${await f4.getAttribute('src')}`);
    check(`${label}: pdf served`, pdfResp.headers()['content-type'] === 'application/pdf');
    await page.waitForTimeout(1500);
    await page.screenshot({ path: join(OUT, `pdf-${label}.png`) });
    await page.click('#dv-close');
    // The made PDF's card: its first page as a thumbnail.
    const thumb = page.locator('.doc-card[data-format="pdf"] .doc-thumb');
    await thumb.scrollIntoViewIfNeeded();
    const viewerOn = await page.evaluate(() => navigator.pdfViewerEnabled);
    results[`${label}: navigator.pdfViewerEnabled`] = viewerOn;
    await page.waitForSelector('.doc-card[data-format="pdf"] .doc-thumb-pdf iframe', { timeout: 10_000 }).catch(() => undefined);
    const thumbFrame = await page.$('.doc-card[data-format="pdf"] .doc-thumb-pdf iframe');
    check(`${label}: pdf thumbnail frame`, Boolean(thumbFrame) && (await thumb.isVisible()), { viewerOn });
    if (thumbFrame) check(`${label}: thumbnail opens page 1 without toolbar`, /#page=1&toolbar=0/.test((await thumbFrame.getAttribute('src')) ?? ''));
    await page.waitForTimeout(2000);
    await page.locator('.doc-card[data-format="pdf"]').screenshot({ path: join(OUT, `pdf-thumb-${label}.png`) });
    // The sound plays.
    const audio = page.locator('figure.chat-media-audio audio');
    await audio.scrollIntoViewIfNeeded();
    const played = await audio.evaluate(async (a: HTMLAudioElement) => {
      try {
        await a.play();
      } catch (e) {
        return { error: String(e) };
      }
      await new Promise((r) => setTimeout(r, 1200));
      const at = a.currentTime;
      a.pause();
      return { at, duration: a.duration, src: a.currentSrc };
    });
    results[`${label}: audio`] = played;
    check(`${label}: audio plays`, typeof played.at === 'number' && played.at > 0.5 && Math.abs(played.duration - 2) < 0.1, played);
    await page.locator('figure.chat-media-audio').screenshot({ path: join(OUT, `audio-${label}.png`) });
    check(`${label}: no page errors`, errors.length === 0, errors);
    check(`${label}: nothing outside the test server`, outside.length === 0, outside);
    await ctx.close();
  }
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  cleanup();
}
if (failed) process.exitCode = 1;
