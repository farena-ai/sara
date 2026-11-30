// T145 browser check (run by hand; needs Playwright and a Chrome or Edge): a local test Sara whose
// "computer" is a made-up home folder (test/t145-session-fixtures.ts), never the real one.
// In a headless browser at 1280 and 390 px wide:
//   - a .md and a .txt file she wrote get Open in "Files changed" and show in the viewer;
//   - Settings → Move in and export: "Look for Claude Code, Codex and Cursor sessions" is off and
//     lists nothing; turned on, it lists the three tools; Bring in shows the preview; Import brings
//     the Cursor chats in as coding chats.
// Screenshots and results go to outputs/t145/.
//   PLAYWRIGHT=<path to playwright/index.mjs> CHROME=<chrome or msedge> [PORT=7984] node test/fixtures/t145-browser.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { OwnerAuth } from '../../src/auth.ts';
import { runTurn } from '../../src/chat.ts';
import { HistoryImporter } from '../../src/history-import/index.ts';
import { createSaraServer } from '../../src/server.ts';
import { writeFileTool } from '../../src/tools/builtin.ts';
import { call, makeApp, ROOT, tempDir, text } from '../helpers.ts';
import { fakeHome } from '../t145-session-fixtures.ts';

const PW = process.env.PLAYWRIGHT;
if (!PW) throw new Error('Set PLAYWRIGHT to the path of playwright/index.mjs (and CHROME to a Chrome or Edge binary).');
const PORT = Number(process.env.PORT ?? 7984);
const OUT = join(ROOT, 'outputs', 't145');
mkdirSync(OUT, { recursive: true });
const { chromium } = (await import(pathToFileURL(PW).href)) as { chromium: any };

const { dir, cleanup } = tempDir();
const home = join(dir, 'home');
fakeHome(home);
const clock = { now: new Date() };
const app = makeApp(dir, clock);
app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', disclosureAcceptedAt: clock.now.toISOString() });
app.tools.add(writeFileTool);
app.historyImport = new HistoryImporter(() => app, { find: { home, env: { HOME: home }, platform: 'linux' } });
const auth = new OwnerAuth(dir, () => clock.now);
const token = auth.newToken!;
const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
const results: Record<string, unknown> = {};
let failed = false;
const check = (name: string, ok: boolean, detail: unknown = '') => {
  results[name] = ok ? 'ok' : `FAIL ${JSON.stringify(detail)}`;
  if (!ok) failed = true;
};

const conv = app.store.createConversation({ title: 'Notes check', mode: 'coding', workspace: 'main' });
app.script.push([call('w1', 'write_file', { path: 'docs/PLAN.md', content: '# The plan\n\n- **one**\n- two\n' }), call('w2', 'write_file', { path: 'notes.txt', content: 'plain notes here' }), call('w3', 'write_file', { path: 'src/main.ts', content: 'export {};\n' })], text('Wrote the plan, the notes and the code.'));
for await (const ev of runTurn(app, conv.id, 'Write the plan')) if ((ev as { type: string }).type === 'error') throw new Error(JSON.stringify(ev));

const browser = await chromium.launch({ headless: true, ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
try {
  await new Promise<void>((r) => server.listen(PORT, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${PORT}`;
  for (const [label, viewport] of [['1280', { width: 1280, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
    app.settings.update({ historyFind: undefined });
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    await ctx.request.post(`${origin}/api/login`, { data: { token } });
    await ctx.route('**/*', (route: any) => (!route.request().url().startsWith(origin) || /\/api\/update/.test(route.request().url()) ? route.abort() : route.continue()));
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e: Error) => errors.push(e.message));
    await page.goto(`${origin}/#c=${conv.id}`);
    await page.waitForSelector('.rc-file-open', { timeout: 20_000 });
    const rows = await page.$$eval('.rc-file', (lis: Element[]) => lis.map((li) => [li.querySelector('.rc-path')?.textContent, Boolean(li.querySelector('.rc-file-open'))]));
    check(`${label}: Open on the .md and .txt rows, not the .ts row`, JSON.stringify(rows.filter((r: unknown[]) => r[1]).map((r: unknown[]) => r[0]).sort()) === JSON.stringify(['docs/PLAN.md', 'notes.txt']), rows);
    await page.locator('.rc-file', { hasText: 'docs/PLAN.md' }).locator('.rc-file-open').click();
    await page.waitForSelector('#dv-panel:not([hidden]) #dv-frame-box iframe');
    const frame = await (await page.$('#dv-frame-box iframe')).contentFrame();
    await frame.waitForSelector('main', { timeout: 10_000 });
    check(`${label}: the Markdown file shows`, /The plan/.test((await frame.textContent('body')) ?? ''));
    await page.screenshot({ path: join(OUT, `md-viewer-${label}.png`) });
    await page.keyboard.press('Escape');

    // Settings → Move in and export.
    await page.evaluate(() => (document.querySelector('#open-settings') as HTMLElement).click());
    await page.waitForSelector('#settings[open]');
    await page.evaluate(() => (document.querySelector('#settings-nav-list [data-page="dh-data"]') as HTMLElement).click());
    await page.waitForSelector('#hist-find-on', { state: 'visible' });
    await page.waitForTimeout(500);
    check(`${label}: off on a new install, nothing listed`, !(await page.isChecked('#hist-find-on')) && (await page.isHidden('#hist-found')));
    await page.click('#hist-find-on');
    await page.waitForSelector('#hist-found:not([hidden]) li');
    const found = await page.$$eval('#hist-found li', (lis: Element[]) => lis.map((li) => li.textContent?.replace(/\s+/g, ' ').trim()));
    check(`${label}: the three tools found`, found.length === 3 && /Claude Code: 1 sessions found/.test(found[0] ?? '') && /Codex: 2/.test(found[1] ?? '') && /Cursor: 3/.test(found[2] ?? ''), found);
    check(`${label}: no full path on the page`, !(await page.content()).includes(home));
    await page.locator('#hist-found').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `found-${label}.png`) });
    await page.locator('#hist-found li', { hasText: 'Cursor' }).locator('button').click();
    await page.waitForSelector('#hist-preview:not([hidden])');
    const summary = await page.textContent('#hist-summary');
    check(`${label}: Cursor preview`, /^Cursor: 3 conversations/.test(summary ?? ''), summary);
    await page.locator('#hist-preview').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(OUT, `preview-${label}.png`) });
    if (label === '1280') {
      await page.uncheck('#hist-learn');
      await page.click('#hist-go');
      await page.waitForFunction(() => /Brought in 3/.test(document.querySelector('#hist-msg')?.textContent ?? ''), undefined, { timeout: 10_000 });
      check(`${label}: brought in as coding chats`, app.store.listConversations().filter((c) => c.channel === 'import-cursor' && c.mode === 'coding').length === 3);
    }
    const sw = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    check(`${label}: no sideways scroll`, sw);
    check(`${label}: no page errors`, !errors.length, errors);
    await ctx.close();
  }
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
  app.store.close();
  cleanup();
}
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
