// T208 group C: the parts around the build loop. Live preview for every kind (19), point and say (20),
// tests from done means (21), crash to fix (24), quality passes (29) and explain any change (31).
// No real browser, emulator, adb, Expo or model: each outside piece is a stand-in.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { addBriefItem, briefItems, updateBrief } from '../src/project-brief.ts';
import { androidShot, expoUrl, kindsFor, previewDeps, previewOptions } from '../src/build/preview-kinds.ts';
import { probeDeps, type PageProbe } from '../src/build/page-probe.ts';
import { cleanMark, elementsAt, previewProject, sendMark, shootMark, type PageElement } from '../src/build/point-say.ts';
import { checkCoverage, coverage, findTestMarks, testFramework, testsFromDoneMeans, testStates } from '../src/build/done-tests.ts';
import { crashes, crashFinished, crashSources, parseCrash, startCrashFix } from '../src/build/crash-fix.ts';
import { a11yFindings, contrast, dismissFinding, fixFinding, latestPass, mobileFindings, parseColor, runQualityPass, speedFindings } from '../src/build/quality-pass.ts';
import { changeList, explainChange, explainDeps, undoChange } from '../src/build/explain.ts';
import { shipStore } from '../src/shipping/store.ts';
import { buildRig, gitIn, toolRun, until, type BuildRig } from './t208c-rig.ts';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake picture bytes')]).toString('base64');
const TOKEN = 'ab'.repeat(16);

/** A running preview of the Shop workspace (the preview manager's answers). */
function withPreview(r: BuildRig, conversationId = 'conv-preview'): string {
  const preview = { token: TOKEN, conversationId, workspace: 'shop', port: 5173, path: '/', jobId: 1, jobLabel: 'npm run dev', createdAt: 0, expiresAt: Date.now() + 60_000 };
  r.app.previews = { get: (t: string) => (t === TOKEN ? preview : undefined), list: (o?: { workspace?: string }) => (!o?.workspace || o.workspace === 'shop' ? [preview] : []) } as never;
  return `/preview/${TOKEN}/`;
}

/** A stand-in page: answers the element map, the three quality scripts, a screenshot and counters. */
function fakeProbe(t: { after: (fn: () => void) => void }, page: { elements?: PageElement[]; a11y?: unknown; speed?: unknown; mobile?: unknown; errors?: string[]; openError?: string }) {
  const saved = probeDeps.make;
  const log: string[] = [];
  probeDeps.make = async (_app, key) => {
    log.push(`make ${key}`);
    const probe: PageProbe = {
      open: async (url) => (log.push(`open ${url}`), page.openError ? { title: '', status: 0, error: page.openError } : { title: 'Shop', status: 200 }),
      viewport: async (v) => void log.push(`viewport ${v.width}`),
      screenshot: async (v) => ({ data: PNG, mime: 'image/png', width: v.width, height: v.height }),
      evaluate: async <T>(expr: string) => {
        if (expr.startsWith('/*sara:elements*/')) return { w: 1280, h: 800, items: page.elements ?? [] } as T;
        if (expr.startsWith('/*sara:a11y*/')) return page.a11y as T;
        if (expr.startsWith('/*sara:speed*/')) return page.speed as T;
        if (expr.startsWith('/*sara:mobile*/')) return page.mobile as T;
        throw new Error('unknown script');
      },
      metrics: async () => ({ Nodes: 120, JSHeapUsedSize: 60 * 1024 * 1024 }),
      errors: () => page.errors ?? [],
      close: async () => void log.push('close'),
    };
    return probe;
  };
  t.after(() => {
    probeDeps.make = saved;
  });
  return log;
}

test('T208c preview kinds: web, Expo (link and QR), Android (adb screenshot), desktop, documents, and doctor messages when a tool is missing', async (t) => {
  const r = buildRig(t);
  // The Expo Go link: an address and Metro's port, IPv6 in brackets, nothing else gets in.
  assert.equal(expoUrl('192.168.1.20'), 'exp://192.168.1.20:8081');
  assert.equal(expoUrl('192.168.1.20', 19000), 'exp://192.168.1.20:19000');
  assert.equal(expoUrl('fe80::1'), 'exp://[fe80::1]:8081');
  assert.throws(() => expoUrl('evil host/x'), /not an address/);
  assert.throws(() => expoUrl('10.0.0.2', 70000), /not an address/);
  // Which kinds fit which project.
  const facts = (deps: string[], files: string[] = [], dirs: string[] = []) => ({ deps: new Set(deps), files: new Set(files), hasDir: (p: string) => dirs.includes(p) });
  assert.deepEqual(kindsFor({ workspace: null }, null), ['document']);
  assert.deepEqual(kindsFor({ workspace: 'x' }, null, facts(['vite'])), ['web']);
  assert.deepEqual(kindsFor({ workspace: 'x' }, 'mobile', facts(['expo', 'react-native'])), ['expo', 'android']);
  assert.deepEqual(kindsFor({ workspace: 'x' }, null, facts([], ['build.gradle'], ['android'])), ['android']);
  assert.deepEqual(kindsFor({ workspace: 'x' }, null, facts(['electron'])), ['desktop', 'web']);
  assert.deepEqual(kindsFor({ workspace: 'x' }, null, facts([], ['App.csproj'])), ['desktop']);

  // Shop: a web project with nothing running, then a running preview.
  writeFileSync(join(r.wsDir, 'index.html'), '<!doctype html><title>Shop</title>');
  let opts = previewOptions(r.app, r.shop);
  assert.deepEqual(opts.map((o) => o.kind), ['web']);
  assert.equal(opts[0].ready, false);
  assert.match(opts[0].message!, /Ask her to start/);
  const url = withPreview(r);
  opts = previewOptions(r.app, r.shop);
  assert.equal(opts[0].ready, true);
  assert.equal(opts[0].previews![0].url, url);

  // A phone app: Expo not installed → the doctor; installed → link and QR; adb missing → the doctor.
  updateBrief(r.app, r.shop, { kind: 'mobile' }, 'owner');
  writeFileSync(join(r.wsDir, 'package.json'), JSON.stringify({ name: 'shop', scripts: { test: 'node --test' }, dependencies: { expo: '^52.0.0', 'react-native': '0.76.0' } }));
  const saved = { ...previewDeps };
  t.after(() => Object.assign(previewDeps, saved));
  previewDeps.adb = () => undefined;
  previewDeps.lanIp = () => '192.168.1.20';
  opts = previewOptions(r.app, r.shop);
  const expo = opts.find((o) => o.kind === 'expo')!;
  assert.equal(expo.ready, false);
  assert.equal(expo.doctor, true);
  assert.match(expo.message!, /toolchain doctor/);
  const android = opts.find((o) => o.kind === 'android')!;
  assert.equal(android.doctor, true);
  await assert.rejects(androidShot(r.app, r.shop), (e: Error & { status?: number }) => e.status === 409 && /adb/.test(e.message));
  mkdirSync(join(r.wsDir, 'node_modules', 'expo'), { recursive: true });
  writeFileSync(join(r.wsDir, 'node_modules', 'expo', 'package.json'), '{"name":"expo"}');
  opts = previewOptions(r.app, r.shop);
  const ready = opts.find((o) => o.kind === 'expo')!;
  assert.equal(ready.ready, true);
  assert.equal(ready.expo!.url, 'exp://192.168.1.20:8081');
  assert.match(ready.expo!.qr, /^<svg/);
  previewDeps.lanIp = () => null;
  assert.match(previewOptions(r.app, r.shop).find((o) => o.kind === 'expo')!.message!, /home network/);

  // Android through a stand-in adb: the devices list, then exec-out screencap.
  const calls: string[][] = [];
  previewDeps.adb = () => 'adb';
  previewDeps.exec = async (_file, args) => {
    calls.push(args);
    if (args[0] === 'devices') return { code: 0, out: Buffer.from('List of devices attached\nemulator-5554\tdevice\n\n'), err: '' };
    return { code: 0, out: Buffer.from(PNG, 'base64'), err: '' };
  };
  const shot = await androidShot(r.app, r.shop);
  assert.equal(shot.device, 'emulator-5554');
  assert.match(shot.uploadId, /^[0-9a-f]{32}\.png$/);
  assert.deepEqual(calls[1], ['-s', 'emulator-5554', 'exec-out', 'screencap', '-p']);
  previewDeps.exec = async () => ({ code: 0, out: Buffer.from('List of devices attached\n\n'), err: '' });
  await assert.rejects(androidShot(r.app, r.shop), /No emulator or phone/);

  // Documents: the Grant report has none yet.
  const docOpts = previewOptions(r.app, r.doc);
  assert.deepEqual(docOpts.map((o) => o.kind), ['document']);
  assert.match(docOpts[0].message!, /No document/);
});

test('T208c point and say: the screenshot with its element map, a box or arrow finds the element, and the note goes to her with the picture', async (t) => {
  const r = buildRig(t);
  const conv = r.app.store.createConversation({ title: 'Run the shop', projectId: r.shop, workspace: 'shop', mode: 'coding' }).id;
  const url = withPreview(r, conv);
  const elements: PageElement[] = [
    { sel: 'body', tag: 'body', text: '', x: 0, y: 0, w: 1280, h: 800 },
    { sel: 'header.top', tag: 'header', text: 'Shop', x: 0, y: 0, w: 1280, h: 80 },
    { sel: '#buy', tag: 'button', text: 'Buy now', x: 100, y: 200, w: 120, h: 40 },
    { sel: 'p.price', tag: 'p', text: '$10', x: 100, y: 260, w: 80, h: 20 },
  ];
  // The element under a mark.
  assert.deepEqual(elementsAt(elements, { arrow: { x1: 0, y1: 0, x2: 150, y2: 220 } }).map((e) => e.sel), ['#buy']);
  const inBox = elementsAt(elements, { box: { x: 90, y: 190, w: 140, h: 100 } }).map((e) => e.sel);
  assert.ok(inBox.includes('#buy') && inBox.includes('p.price') && !inBox.includes('header.top'));
  assert.deepEqual(elementsAt(elements, {}), []);
  // A mark from a request stays inside the picture; a tiny box or junk is no mark.
  assert.deepEqual(cleanMark({ box: { x: 1200, y: 10, w: 500, h: 50 } }, 1280, 800), { box: { x: 1200, y: 10, w: 80, h: 50 } });
  assert.deepEqual(cleanMark({ arrow: { x1: -5, y1: 0, x2: 9999, y2: 20 } }, 1280, 800), { arrow: { x1: 0, y1: 0, x2: 1280, y2: 20 } });
  assert.equal(cleanMark({ box: { x: 1, y: 1, w: 2, h: 2 } }, 1280, 800), undefined);
  assert.equal(cleanMark({ box: 'big' }, 1280, 800), undefined);

  const log = fakeProbe(t, { elements });
  const mark = await shootMark(r.app, r.shop, url);
  assert.equal(mark.state, 'drawn');
  assert.equal(mark.width, 1280);
  assert.equal(mark.conversationId, conv);
  assert.match(mark.shot, /\.png$/);
  assert.ok(log.includes('close'), 'the probe closes after one look');
  assert.ok(log.some((l) => l.startsWith('open http://') && l.includes(`/preview/${TOKEN}/`)));
  // Phone width too.
  const phone = await shootMark(r.app, r.shop, url, { phone: true });
  assert.ok(phone.width < 500);
  // The preview pane's button finds the project from the link.
  assert.deepEqual(previewProject(r.app, url), { projectId: r.shop, name: 'Shop' });
  assert.throws(() => previewProject(r.app, `/preview/${'cd'.repeat(16)}/`), /not part of a project/);
  // Only this project's previews.
  await assert.rejects(shootMark(r.app, r.shop, 'https://example.com/'), /not a preview of this project/);
  await assert.rejects(shootMark(r.app, r.doc, url), /not a preview of this project/);

  await assert.rejects(sendMark(r.app, r.shop, mark.id, { note: '', box: { x: 100, y: 200, w: 120, h: 40 } }), /Write what to change/);
  await assert.rejects(sendMark(r.app, r.shop, mark.id, { note: 'Make it green' }), /Draw a box or an arrow/);
  await assert.rejects(sendMark(r.app, r.shop, 9999, { note: 'x', box: { x: 1, y: 1, w: 9, h: 9 } }), /No such mark/);
  const sent = await sendMark(r.app, r.shop, mark.id, { note: 'Make this button green', arrow: { x1: 10, y1: 10, x2: 150, y2: 220 } });
  assert.equal(sent.conversationId, conv);
  assert.deepEqual(sent.targets.map((x) => x.sel), ['#buy']);
  await until(() => r.turns.length === 1);
  const turn = r.turns[0];
  assert.equal(turn.conversationId, conv);
  assert.match(turn.content, /Alex pointed at something/);
  assert.match(turn.content, /"Make this button green"/);
  assert.match(turn.content, /`#buy` \(<button> "Buy now"\)/);
  assert.deepEqual(turn.opts.images, [mark.shot]);
  // A marked picture drawn in the app goes instead of the plain one.
  const again = await shootMark(r.app, r.shop, url);
  await sendMark(r.app, r.shop, again.id, { note: 'Bigger price', box: { x: 95, y: 255, w: 90, h: 30 }, image: `data:image/png;base64,${Buffer.concat([Buffer.from(PNG, 'base64'), Buffer.from('marked')]).toString('base64')}` });
  await until(() => r.turns.length === 2);
  assert.notEqual(r.turns[1].opts.images![0], again.shot);
  assert.match(r.turns[1].content, /`p\.price`/);
});

test('T208c tests from done means: the project framework, one test per item marked with its id, linked to the brief and run for the coverage view', async (t) => {
  const r = buildRig(t);
  // Frameworks read from the project's files.
  assert.equal(testFramework(r.wsDir)?.name, 'node:test');
  const py = join(r.dir, 'py');
  mkdirSync(py);
  writeFileSync(join(py, 'pytest.ini'), '[pytest]\n');
  assert.equal(testFramework(py)?.name ?? 'pytest', 'pytest');
  const empty = join(r.dir, 'empty');
  mkdirSync(empty);
  assert.equal(testFramework(empty), undefined);
  // Outputs to states: a name on a fail line fails it, on a pass line passes it, else the exit says.
  const states = testStates('✔ adds to cart (2ms)\n✖ checkout total (5ms)\n', [{ id: 'dm1', test: 'test/a.test.js :: adds to cart' }, { id: 'dm2', test: 'test/a.test.js :: checkout total' }, { id: 'dm3', test: 'test/b.test.js :: other' }], false);
  assert.deepEqual([...states], [['dm1', 'passing'], ['dm2', 'failing'], ['dm3', 'unknown']]);

  // No done means yet.
  await assert.rejects(testsFromDoneMeans(r.app, r.shop), /No done-means items/);
  await assert.rejects(testsFromDoneMeans(r.app, r.doc), (e: Error & { status?: number }) => e.status === 409);
  const a = addBriefItem(r.app, r.shop, 'doneMeans', { feature: 'Cart', text: 'Adding an item shows it in the cart' }, 'owner');
  const b = addBriefItem(r.app, r.shop, 'doneMeans', { feature: 'Checkout', text: 'The total includes tax' }, 'owner');
  assert.equal(coverage(r.app, r.shop).covered, 0);
  // Her turn writes two tests with the marks; the check runs once.
  r.script.fn = (_c) => {
    mkdirSync(join(r.wsDir, 'test'), { recursive: true });
    writeFileSync(join(r.wsDir, 'test', 'cart.test.js'), `import test from 'node:test';\n// done-means: ${a.id}\ntest('adds to cart', () => {});\ntest('total has tax (done-means: ${b.id})', () => {});\n`);
  };
  r.checks.push({ ok: false, exitCode: 1, tail: '✔ adds to cart (1ms)\n✖ total has tax (done-means: dm2) (2ms)\n', quote: 'expected 11, got 10' });
  const started = await testsFromDoneMeans(r.app, r.shop);
  assert.deepEqual(started.items, [a.id, b.id]);
  const after = await started.done;
  assert.match(r.turns[0].content, /node:test/);
  assert.match(r.turns[0].content, new RegExp(`- ${a.id}: Cart: Adding an item`));
  assert.match(r.turns[0].content, /"done-means: dm3"/);
  assert.equal(after.covered, 2);
  assert.equal(after.passing, 1);
  const rows = Object.fromEntries(after.rows.map((x) => [x.id, x]));
  assert.equal(rows[a.id].state, 'passing');
  assert.equal(rows[b.id].state, 'failing');
  assert.equal(rows[a.id].test, 'test/cart.test.js :: adds to cart');
  // The brief's DoneMeans.test is set (by her).
  assert.equal(briefItems(r.app, r.shop, 'doneMeans').find((x) => x.id === a.id)?.test, 'test/cart.test.js :: adds to cart');
  assert.equal(findTestMarks(r.wsDir).size, 2);
  // Check now: everything passes after a fix.
  r.checks.push({ ok: true });
  const fresh = await checkCoverage(r.app, r.shop);
  assert.equal(fresh.passing, 2);
  // Only the items without a test are written by default.
  await assert.rejects(testsFromDoneMeans(r.app, r.shop), /No done-means items/);
  const one = await testsFromDoneMeans(r.app, r.shop, [b.id]);
  assert.deepEqual(one.items, [b.id]);
  r.checks.push({ ok: true });
  await one.done;
});

test('T208c crash to fix: a pasted stack trace is read, she reproduces it first and fixes it, the result shows before and after', async (t) => {
  const r = buildRig(t);
  // Stack traces in the common shapes.
  const js = parseCrash('TypeError: Cannot read properties of undefined (reading \'total\')\n    at cartTotal (/app/src/cart.js:12:7)\n    at node:internal/main:1:1');
  assert.equal(js.lang, 'js');
  assert.match(js.headline, /^TypeError/);
  assert.deepEqual(js.frames, [{ file: '/app/src/cart.js', line: 12, fn: 'cartTotal' }]);
  const pyc = parseCrash('Traceback (most recent call last):\n  File "app/main.py", line 4, in <module>\n    run()\nZeroDivisionError: division by zero');
  assert.equal(pyc.lang, 'python');
  assert.equal(pyc.headline, 'ZeroDivisionError: division by zero');
  assert.equal(pyc.frames[0].line, 4);
  assert.equal(parseCrash('Exception in thread "main" java.lang.NullPointerException\n\tat com.shop.Cart.total(Cart.java:33)').frames[0].file, 'Cart.java');
  assert.equal(parseCrash('   at Shop.Cart.Total() in C:\\shop\\Cart.cs:line 21').lang, 'dotnet');
  assert.equal(parseCrash("thread 'main' panicked at src/main.rs:5:9").lang, 'text');
  assert.equal(parseCrash('goroutine 1 [running]:\n\t/home/alex/shop/main.go:14 +0x1d').frames[0].line, 14);
  assert.equal(parseCrash('the button does nothing').headline, 'the button does nothing');

  assert.throws(() => startCrashFix(r.app, r.shop, { text: '  ' }), /Paste the crash/);
  assert.throws(() => startCrashFix(r.app, r.doc, { text: 'x' }), (e: Error & { status?: number }) => e.status === 409);
  // She runs the test (fails), edits, runs it again (passes).
  r.script.fn = (_c, emit) => {
    toolRun(emit, '1', 'shell', { command: 'node --test test/cart.test.js' }, '[exit code 1]\nnot ok 1 - total');
    toolRun(emit, '2', 'edit_file', { path: 'src/cart.js', old_string: 'a', new_string: 'b' }, 'Edited src/cart.js');
    toolRun(emit, '3', 'shell', { command: 'node --test test/cart.test.js' }, '[exit code 0]\nok 1 - total');
    emit({ type: 'token', text: 'Fixed: the cart was empty.' });
  };
  const c = startCrashFix(r.app, r.shop, { text: 'TypeError: x is undefined\n    at cartTotal (src/cart.js:12:7)' });
  assert.equal(c.state, 'fixing');
  assert.equal(c.source, 'paste');
  await crashFinished(c.id);
  const done = crashes(r.app, r.shop)[0];
  assert.equal(done.state, 'fixed');
  assert.equal(done.before?.command, 'node --test test/cart.test.js');
  assert.match(done.before!.output, /not ok/);
  assert.match(done.after!.output, /ok 1/);
  assert.match(r.turns[0].content, /Alex pasted this/);
  assert.match(r.turns[0].content, /Reproduce it first/);
  assert.match(r.turns[0].content, /src\/cart\.js:12 \(cartTotal\)/);
  // No reproduction: unproven.
  r.script.fn = (_c, emit) => toolRun(emit, '1', 'edit_file', { path: 'a.js' }, 'ok');
  const u = startCrashFix(r.app, r.shop, { text: 'Error: boom' });
  await crashFinished(u.id);
  assert.equal(crashes(r.app, r.shop).find((x) => x.id === u.id)?.state, 'unproven');
  // A failed turn.
  r.script.fn = (_c, emit) => emit({ type: 'error', message: 'model down' } as never);
  const f = startCrashFix(r.app, r.shop, { text: 'Error: boom' });
  await crashFinished(f.id);
  assert.equal(crashes(r.app, r.shop).find((x) => x.id === f.id)?.state, 'failed');
  // From the log watch: the run's own lines.
  const run = shipStore(r.app).addRun({ workspace: 'shop', kind: 'log', status: 'failed', title: 'Errors in the server log', output: 'Error: ECONNRESET\n    at socket (server.js:40:3)' });
  const sources = crashSources(r.app, r.shop);
  assert.equal(sources.log[0].runId, run.id);
  r.script.fn = () => undefined;
  const fromLog = startCrashFix(r.app, r.shop, { source: 'log', runId: run.id });
  assert.equal(fromLog.source, 'log');
  assert.match(fromLog.text, /ECONNRESET/);
  await crashFinished(fromLog.id);
  assert.match(r.turns.at(-1)!.content, /log watch caught/);
  // From the preview: nothing yet (no quality pass).
  assert.throws(() => startCrashFix(r.app, r.shop, { source: 'preview' }), /Paste the crash/);
});

test('T208c quality passes: accessibility, speed and phone rules, a pass on the preview with Fix this and Dismiss', async (t) => {
  const r = buildRig(t);
  // Colours and contrast.
  assert.deepEqual(parseColor('rgb(1, 2, 3)'), [1, 2, 3, 1]);
  assert.deepEqual(parseColor('rgba(1, 2, 3, 0.5)'), [1, 2, 3, 0.5]);
  assert.equal(parseColor('red'), undefined);
  assert.equal(contrast('rgb(0, 0, 0)', 'rgb(255, 255, 255)'), 21);
  assert.ok(contrast('rgb(170, 170, 170)', 'rgb(255, 255, 255)')! < 4.5);
  // Rules.
  const a11y = a11yFindings({ lang: '', title: '', imgs: [{ sel: 'img.logo' }], fields: [{ sel: 'input#q' }], controls: [{ sel: 'button.icon', tag: 'button' }], headings: [2, 4], dupIds: ['main'], texts: [{ sel: 'p.faint', fg: 'rgb(200, 200, 200)', bg: 'rgb(255, 255, 255)', size: 14, bold: false }, { sel: 'h1.big', fg: 'rgb(118, 118, 118)', bg: 'rgb(255, 255, 255)', size: 32, bold: true }], tabindex: [{ sel: 'a.skip' }] });
  assert.deepEqual(a11y.map((f) => f.rule), ['html-lang', 'page-title', 'img-alt', 'field-label', 'control-name', 'heading-order', 'heading-one', 'duplicate-id', 'contrast', 'tabindex']);
  assert.equal(a11y.find((f) => f.rule === 'contrast')?.selector, 'p.faint');
  const speed = speedFindings({ bytes: 4 * 1024 * 1024, requests: 30, load: 7000, big: [{ name: 'hero.png', bytes: 900 * 1024 }], long: [30, 120, 260], nodes: 2000 }, { JSHeapUsedSize: 80 * 1024 * 1024 });
  assert.deepEqual(speed.map((f) => `${f.rule}:${f.severity}`), ['page-weight:bad', 'big-file:warn', 'long-tasks:bad', 'load-time:bad', 'dom-size:warn', 'memory:warn']);
  const long = speed.find((f) => f.rule === 'long-tasks')!;
  assert.equal(long.key, '{n} long script tasks froze the page (longest {ms} ms).');
  assert.deepEqual(long.params, { n: 2, ms: 260 });
  assert.equal(long.text, '2 long script tasks froze the page (longest 260 ms).');
  assert.deepEqual(speedFindings({ bytes: 100, requests: 1, load: 100, big: [], long: [], nodes: 10 }), []);
  const mobile = mobileFindings({ vw: 390, sw: 600, meta: false, tinyText: 9, taps: [{ sel: 'a.x', w: 12, h: 12 }] });
  assert.deepEqual(mobile.map((f) => f.rule), ['sideways-scroll', 'viewport-meta', 'tiny-text', 'tap-target']);

  // A whole pass on a stand-in page.
  const url = withPreview(r);
  const log = fakeProbe(t, {
    a11y: { lang: 'en', title: 'Shop', imgs: [{ sel: 'img.hero' }], fields: [], controls: [], headings: [1, 2], dupIds: [], texts: [], tabindex: [] },
    speed: { bytes: 2 * 1024 * 1024, requests: 12, load: 900, big: [], long: [80], nodes: 300 },
    mobile: { vw: 390, sw: 390, meta: true, tinyText: 0, taps: [] },
    errors: ['TypeError: price is undefined'],
  });
  assert.equal(latestPass(r.app, r.shop), undefined);
  const pass = await runQualityPass(r.app, r.shop, url);
  assert.deepEqual(pass.pass.summary, { a11y: { bad: 1, warn: 0 }, speed: { bad: 0, warn: 3 }, mobile: { bad: 0, warn: 0 } });
  assert.deepEqual(pass.pass.errors, ['TypeError: price is undefined']);
  assert.match(pass.pass.shots.desktop!, /\.png$/);
  assert.equal(pass.findings[0].rule, 'img-alt', 'the bad ones first');
  assert.ok(log.filter((l) => l.startsWith('viewport')).length >= 2, 'desktop then phone');
  // The preview's errors are a crash source now.
  const crashText = (await import('../src/build/crash-fix.ts')).crashSources(r.app, r.shop).preview;
  assert.deepEqual(crashText, ['TypeError: price is undefined']);
  // Fix this: her turn with the finding; Dismiss.
  const img = pass.findings[0];
  const fix = await fixFinding(r.app, r.shop, img.id);
  await until(() => r.turns.length === 1);
  assert.match(r.turns[0].content, /accessibility check/);
  assert.match(r.turns[0].content, /`img\.hero`/);
  assert.equal(latestPass(r.app, r.shop)!.findings.find((f) => f.id === img.id)?.state, 'sent');
  const second = pass.findings[1];
  const fix2 = await fixFinding(r.app, r.shop, second.id);
  assert.equal(fix2.conversationId, fix.conversationId, 'fixes of one pass share a chat');
  assert.equal(dismissFinding(r.app, r.shop, pass.findings[2].id).state, 'dismissed');
  assert.throws(() => dismissFinding(r.app, r.doc, img.id), /No such finding/);
  // Only five passes are kept.
  for (let i = 0; i < 6; i++) await runQualityPass(r.app, r.shop, url);
  const n = (r.app.store.db.prepare('SELECT COUNT(*) AS n FROM build_passes WHERE project_id = ?').get(r.shop) as { n: number }).n;
  assert.equal(n, 5);
  // A preview that does not open.
  fakeProbe(t, { openError: 'net::ERR_CONNECTION_REFUSED' });
  await assert.rejects(runQualityPass(r.app, r.shop, url), /did not open/);
});

test('T208c explain any change: commits, her edits and restore points, plain words from the diff and her reply, one-tap undo', async (t) => {
  const r = buildRig(t);
  const saved = explainDeps.words;
  t.after(() => {
    explainDeps.words = saved;
  });
  const prompts: string[] = [];
  explainDeps.words = async (_app, _conv, prompt) => (prompts.push(prompt), 'She added a price label so the total shows.');
  // A chat of the project with an edit (its restore point taken before it) and her reply.
  const conv = r.app.store.createConversation({ title: 'Prices', projectId: r.shop, workspace: 'shop', mode: 'coding' }).id;
  r.app.store.addMessage(conv, 'user', 'Show the price on the page');
  const before = r.app.snapshots.take('shop', r.wsDir, 'Before write_file price.js', conv);
  writeFileSync(join(r.wsDir, 'price.js'), 'export const price = 10;\n');
  const edit = r.app.store.addMessage(conv, 'tool', 'Wrote price.js', { name: 'write_file', status: 'ok', summary: 'Write price.js', snapshotId: before.id, args: { path: 'price.js', content: 'export const price = 10;\n' } });
  r.app.store.addMessage(conv, 'assistant', 'I added the price so the page can show it.');
  r.app.snapshots.take('shop', r.wsDir, 'After the price', conv);
  gitIn(r.wsDir, 'add', '-A');
  gitIn(r.wsDir, 'commit', '-q', '-m', 'Add the price');
  const sha = gitIn(r.wsDir, 'rev-parse', 'HEAD');

  const list = await changeList(r.app, r.shop);
  assert.deepEqual(list.commits.map((c) => c.title), ['Add the price', 'First version']);
  assert.equal(list.commits[0].ref, `c:${sha}`);
  assert.deepEqual(list.edits.map((e) => e.ref), [`e:${edit.id}`]);
  assert.equal(list.checkpoints.length, 2);

  const c = await explainChange(r.app, r.shop, `c:${sha}`);
  assert.equal(c.kind, 'commit');
  assert.deepEqual(c.files, ['price.js']);
  assert.match(c.diff, /\+export const price = 10;/);
  assert.equal(c.summary, 'She added a price label so the total shows.');
  assert.deepEqual(c.undo, { how: 'revert' });
  const e = await explainChange(r.app, r.shop, `e:${edit.id}`);
  assert.equal(e.kind, 'edit');
  assert.deepEqual(e.files, ['price.js']);
  assert.match(e.reasoning, /Asked: Show the price/);
  assert.match(e.reasoning, /She said: I added the price/);
  assert.match(e.diff, /\+ export const price = 10;/);
  assert.deepEqual(e.undo, { how: 'restore', snapshotId: before.id });
  assert.match(prompts.at(-1)!, /What was said in that chat/);
  const s = await explainChange(r.app, r.shop, `s:${before.id}`);
  assert.equal(s.kind, 'checkpoint');
  // Without her quick model: a plain sentence from the facts.
  explainDeps.words = async () => {
    throw new Error('no model');
  };
  assert.match((await explainChange(r.app, r.shop, `c:${sha}`)).summary, /^A commit: Add the price\. Files: price\.js\./);
  await assert.rejects(explainChange(r.app, r.shop, 'x:1'), /No such change/);
  await assert.rejects(explainChange(r.app, r.shop, 'e:99999'), /No such change/);
  await assert.rejects(explainChange(r.app, r.shop, `c:${'0'.repeat(40)}`), /No such change/);

  // Undo a commit: a revert commit; a dirty workspace is refused first.
  writeFileSync(join(r.wsDir, 'package.json'), '{"name":"changed"}');
  await assert.rejects(undoChange(r.app, r.shop, `c:${sha}`), /not committed/);
  gitIn(r.wsDir, 'checkout', '--', 'package.json');
  assert.deepEqual(await undoChange(r.app, r.shop, `c:${sha}`), { kind: 'revert' });
  assert.match(gitIn(r.wsDir, 'log', '-1', '--format=%s'), /^Revert "Add the price"/);
  // Undo an edit: back to the restore point before it (with a safety point).
  writeFileSync(join(r.wsDir, 'price.js'), 'export const price = 99;\n');
  const u = await undoChange(r.app, r.shop, `e:${edit.id}`);
  assert.equal(u.kind, 'restore');
  assert.ok(u.safety);
  assert.ok(u.removed! >= 1);
  await assert.rejects(undoChange(r.app, r.doc, `e:${edit.id}`), (err: Error & { status?: number }) => err.status === 409);
});
