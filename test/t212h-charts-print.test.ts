// T212 H I9 and I12 (docs/VISUAL.md): charts and infographics in the project's brand kit, and print-ready
// PDFs (DPI check, bleed, TrimBox and BleedBox, crop marks, label sheets). Generated data and pictures.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import test from 'node:test';
import { saveBrand } from '../src/imaging/brand.ts';
import { lookOf, makeChart, niceTicks, renderChart, seriesOf, tableOf } from '../src/visual/charts.ts';
import { checkPrint, makePrint, presetOf, printPdf, printText, PRINT_PRESETS } from '../src/visual/print.ts';
import { encodeJpeg } from '../src/visual/jpeg-encode.ts';
import { pngOf } from '../src/visual/pixels.ts';
import { scene, visualApp } from './t212h-rig.ts';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const SALES = 'Month, Shop, Online\nJan, 120, 40\nFeb, 140, 55\nMar, 90, 70\nApr, 160, 80';

function project(app: Any, name = 'Bakery'): Any {
  const id = app.planner.addProject ? app.planner.addProject({ name }).id : app.planner.projectId(name);
  return app.planner.projects().find((p: Any) => p.id === (id ?? app.planner.projectId(name)));
}

test('t212h charts: pasted numbers become series; the chart is an SVG with the title, labels and values', () => {
  const t = tableOf(undefined, { data: SALES });
  const d = seriesOf(t);
  assert.deepEqual(d.labels, ['Jan', 'Feb', 'Mar', 'Apr']);
  assert.deepEqual(d.series.map((s) => s.name), ['Shop', 'Online']);
  assert.deepEqual(d.series[0].values, [120, 140, 90, 160]);
  assert.deepEqual(seriesOf(tableOf(undefined, { data: 'Rent: 900\nFood: 350\nFun: 120' })).series[0].values, [900, 350, 120], 'label: value lines');
  const svg = renderChart({ title: 'Sales <by> month', kind: 'column' }, d, lookOf(undefined));
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  assert.match(svg, /Sales &lt;by&gt; month/, 'words are escaped, never markup');
  assert.ok(!/<script/i.test(svg));
  assert.match(svg, />Feb</);
  for (const kind of ['bar', 'line', 'pie', 'donut', 'tiles'] as const) assert.match(renderChart({ title: 'X', kind }, d, lookOf(undefined)), /<\/svg>/, kind);
  const ticks = niceTicks(0, 163);
  assert.equal(ticks[0], 0);
  assert.ok(ticks[ticks.length - 1] >= 160);
  assert.throws(() => seriesOf(tableOf(undefined, { data: 'just words\nno numbers' })), /table|number/i);
  assert.throws(() => seriesOf(tableOf(undefined, { data: 'Name, Town\nAlex, Lisbon\nSam, Porto' })), /no column of numbers/);
});

test('t212h charts: an infographic uses the project brand kit (colours, logo) and lands in the Library and brand/charts/', (t) => {
  const { app, dir } = visualApp(t);
  const p = project(app);
  app.planner!.updateProject(p.id, { workspace: 'bakery' });
  const logo = (app as Any).library.add({ name: 'logo.png', bytes: pngOf(scene(64, 64, { seed: 5 })), keep: true, learn: false });
  saveBrand(app as Any, p, { colors: { primary: '#aa2255', accent: '#22aa55' }, logos: [{ role: 'main', libraryId: logo.id }] });
  const m = makeChart(app as Any, { title: 'Sales by month', layout: 'infographic', data: SALES, projectId: p.id, notes: ['Online grew every month'], source: 'Till receipts', unit: '€' });
  assert.equal(m.points, 4);
  assert.equal(m.series, 2);
  assert.match(m.svg, /#aa2255/i, 'the brand colour');
  assert.match(m.svg, /data:image\/png;base64,/, 'the logo');
  assert.match(m.svg, /Online grew every month/);
  assert.match(m.svg, /Till receipts/);
  const doc = (app as Any).library.get(m.libraryId);
  assert.equal(doc.name, 'Sales by month.svg');
  assert.equal(m.path, 'brand/charts/sales-by-month.svg');
  assert.equal(readFileSync(join(dir, 'workspaces', 'bakery', m.path!), 'utf8'), m.svg);
  // A CSV in the Library works the same.
  const csv = (app as Any).library.add({ name: 'sales.csv', bytes: Buffer.from(SALES), keep: true, learn: false });
  assert.equal(makeChart(app as Any, { title: 'From the file', libraryId: csv.id }).points, 4);
  assert.throws(() => makeChart(app as Any, { title: '', data: SALES }), /title/);
});

function streams(pdf: Buffer): string {
  const s = pdf.toString('latin1');
  let out = '';
  for (const m of s.matchAll(/\/FlateDecode[^]*?stream\r?\n/g)) {
    const start = m.index! + m[0].length;
    const end = s.indexOf('endstream', start);
    try {
      out += inflateSync(pdf.subarray(start, end)).toString('latin1');
    } catch {
      /* a picture stream */
    }
  }
  return out;
}

test('t212h print: the DPI check says print, fine or low and what a sharp picture needs', () => {
  const a4 = presetOf('poster-a4')!;
  const ok = checkPrint(a4, { width: 2551, height: 3579 });
  assert.equal(ok.verdict, 'print');
  assert.equal(ok.dpi, 300);
  assert.deepEqual([Math.round(ok.printW), Math.round(ok.printH)], [216, 303], 'the bleed is included');
  assert.equal(checkPrint(a4, { width: 1400, height: 1980 }).verdict, 'fine');
  const low = checkPrint(a4, { width: 600, height: 800 });
  assert.equal(low.verdict, 'low');
  assert.match(low.warnings[0], /2552 × 3579 pixels/);
  assert.equal(checkPrint(a4, undefined).verdict, 'none');
  assert.match(checkPrint(a4, { width: 3000, height: 1000 }).warnings.join(' '), /another shape/);
  assert.ok(PRINT_PRESETS.some((p) => p.kind === 'label' && p.sheet));
});

test('t212h print: a poster PDF with bleed, TrimBox/BleedBox, crop marks and the picture; a label sheet fills every label', (t) => {
  const { app } = visualApp(t);
  const pic = encodeJpeg(scene(600, 840, { seed: 9 }), 85);
  const r = printPdf({ preset: 'poster-a4', title: 'Garden party', lines: ['Saturday 3 pm', 'The old mill'] }, pic, lookOf(undefined));
  const s = r.pdf.toString('latin1');
  assert.match(s, /^%PDF-1\.\d/);
  assert.match(s, /\/TrimBox \[/);
  assert.match(s, /\/BleedBox \[/);
  const media = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(s)!;
  assert.ok(Number(media[1]) > (216 / 25.4) * 72, 'the page has room for the crop marks outside the bleed');
  assert.match(s, /\/DCTDecode/, 'the JPEG goes in as it is');
  const content = streams(r.pdf);
  assert.match(content, /Garden party/);
  assert.match(content, /\/Im1 Do/);
  assert.ok((content.match(/ l S/g) ?? []).length >= 8, 'eight crop mark lines');
  assert.equal(r.check.verdict, 'low');
  const sheet = printPdf({ preset: 'labels-l7160', title: 'Alex Example', lines: ['1 Sample Street'] }, undefined, lookOf(undefined));
  assert.equal(sheet.pieces, 21);
  assert.ok(!/\/TrimBox/.test(sheet.pdf.toString('latin1')), 'a label sheet is printed as it is');
  assert.equal((streams(sheet.pdf).match(/Alex Example/g) ?? []).length, 21);
  assert.equal(printPdf({ preset: 'labels-l7160', title: 'A', count: 5 }, undefined, lookOf(undefined)).pieces, 5);
  // Kept in the Library, with one sentence for chat.
  const lib = (app as Any).library;
  const picDoc = lib.add({ name: 'party.png', bytes: pngOf(scene(300, 420, { seed: 2 })), keep: true, learn: false });
  const made = makePrint(app as Any, { preset: 'card-a6', libraryId: picDoc.id, title: 'Thank you' });
  assert.match(lib.get(made.libraryId).name, /Thank you \(print\)\.pdf/);
  assert.match(printText(made), /Card A6/);
  assert.throws(() => makePrint(app as Any, { preset: 'card-a6' }), /picture or write the words/);
  assert.throws(() => makePrint(app as Any, { preset: 'card-a6', libraryId: 9999 }), /not in the Library/);
});
