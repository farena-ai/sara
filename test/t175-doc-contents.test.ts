// T175: contents and section summaries for Word (.docx) and EPUB documents, like long PDFs have.
// The fixtures are made here (small hand-built zips with made-up maintenance notes), never real books.
// Contents come from the book's own table of contents (EPUB nav, else NCX) or the headings, on the
// device; summaries are written by the background model only when the owner opens a long document
// or asks, within the daily cap and never in private local mode with a model off this computer;
// the Library opens a section, and she cites "section N" with its link.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { OwnerAuth } from '../src/auth.ts';
import { ledgerOf } from '../src/cheap.ts';
import { exportAll, importAll } from '../src/export.ts';
import { setPrivateLocal } from '../src/net-guard.ts';
import { contentsFromParts, ensureContents, forgetSummaryFailures, LONG_TEXT_CHARS, SECTION_CAP, SECTION_SOURCE, sectionLink, summariesSettled, wantSectionSummaries } from '../src/library/doc-contents.ts';
import { readDocument } from '../src/library/read.ts';
import { LibraryStore } from '../src/library/store.ts';
import { createLibraryTool, librarySection } from '../src/library/use.ts';
import { readOne } from '../src/library/worker.ts';
import { createSaraServer } from '../src/server.ts';
// @ts-expect-error plain JS module shared with the browser
import { inline } from '../web/markdown.js';
import { makeApp, ROOT, tempDir, text } from './helpers.ts';

const LOCAL = { id: 'p', label: 'Ollama here', kind: 'openai-compatible' as const, baseUrl: 'http://127.0.0.1:9/v1' };
const CLOUD = { id: 'c', label: 'Cloud', kind: 'openai-compatible' as const, baseUrl: 'https://models.example.com/v1' };

function setup(t: { after: (fn: () => void | Promise<void>) => void }, provider: typeof LOCAL = LOCAL) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-11-30T12:00:00Z') };
  const app = makeApp(dir, clock);
  app.library = new LibraryStore(app.store.db, dir, () => clock.now);
  app.settings.update({ providers: [provider], defaultProviderId: provider.id, defaultModel: 'm', ownerName: 'Alex', timeZone: 'America/Chicago', disclosureAcceptedAt: clock.now.toISOString() });
  forgetSummaryFailures();
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app, lib: app.library, clock };
}

// ---------------------------------------------------------------- fixtures (made here)

function crc32(b: Buffer): number {
  let c = 0xffffffff;
  for (const x of b) {
    c ^= x;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** A small zip writer (deflated entries) for hand-built Word and EPUB files. */
function zip(files: [string, string][]): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = Buffer.from(content, 'utf8');
    const packed = deflateRawSync(data);
    const nameB = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(packed.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameB.length, 26);
    locals.push(lh, nameB, packed);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(packed.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameB.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nameB);
    offset += 30 + nameB.length + packed.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
/** Made-up filler: numbered maintenance lines (each paragraph about 400 characters). */
const filler = (topic: string, n: number) =>
  Array.from({ length: n }, (_, i) => `Note ${i + 1} on ${topic}: check the valve marked V${i + 10} each week, write the reading in the log, and replace the gasket when the pressure drops below ${20 + (i % 7)} kPa. Keep the cover closed while the pump runs, and wipe the housing with a dry cloth after each check so that dust does not build up on the vents.`);

/**
 * A Word document: a title, two chapters (Heading 1) with sections (Heading 2), and `paras`
 * paragraphs of filler under each section. The fact "torque of 42 Nm" is in 2.1.
 */
function makeDocx(paras = 2): Buffer {
  const p = (body: string, style?: string) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${esc(body)}</w:t></w:r></w:p>`;
  const body = [
    p('Pump station handbook', 'Title'),
    p('Intro words before any chapter.'),
    p('Chapter 1: Daily checks', 'Heading1'),
    p('1.1 Valves', 'Heading2'),
    ...filler('valves', paras).map((x) => p(x)),
    p('1.2 Filters', 'Heading2'),
    ...filler('filters', paras).map((x) => p(x)),
    p('Chapter 2: Repairs', 'Heading1'),
    p('2.1 Impeller', 'Heading2'),
    p('Tighten the impeller nut to a torque of 42 Nm.'),
    ...filler('the impeller', paras).map((x) => p(x)),
  ].join('');
  return zip([
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
    ['word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`],
    [
      'word/styles.xml',
      '<?xml version="1.0"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:styleId="Title"><w:name w:val="Title"/></w:style><w:style w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:styleId="Heading2"><w:name w:val="heading 2"/></w:style></w:styles>',
    ],
  ]);
}

/** An EPUB with three chapters; `toc` 'nav' (EPUB 3), 'ncx' (EPUB 2) or 'none'. */
function makeEpub(toc: 'nav' | 'ncx' | 'none'): Buffer {
  const ch = (title: string, extra = '') => `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>${title}</h1><p>${filler(title, 2).join('</p><p>')}</p>${extra}</body></html>`;
  const files: [string, string][] = [
    ['mimetype', 'application/epub+zip'],
    ['META-INF/container.xml', '<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'],
    [
      'OEBPS/content.opf',
      `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Garden Shed Log</dc:title></metadata><manifest>${toc === 'nav' ? '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' : ''}${toc === 'ncx' ? '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>' : ''}<item id="a" href="text/a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="text/b.xhtml" media-type="application/xhtml+xml"/><item id="c" href="text/c.xhtml" media-type="application/xhtml+xml"/></manifest><spine${toc === 'ncx' ? ' toc="ncx"' : ''}><itemref idref="a"/><itemref idref="b"/><itemref idref="c"/></spine></package>`,
    ],
    ['OEBPS/text/a.xhtml', ch('Tools')],
    ['OEBPS/text/b.xhtml', ch('Seeds', '<h2 id="late">Late sowing</h2><p>Sow the late beans before the first frost.</p>')],
    ['OEBPS/text/c.xhtml', ch('Paint')],
  ];
  if (toc === 'nav')
    files.push([
      'OEBPS/nav.xhtml',
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="text/a.xhtml">1. The tools</a></li><li><a href="text/b.xhtml">2. Seeds</a><ol><li><a href="text/b.xhtml#late">Late sowing</a></li></ol></li><li><a href="text/c.xhtml">3. Paint</a></li><li><a href="missing.xhtml">Gone</a></li></ol></nav></body></html>',
    ]);
  if (toc === 'ncx')
    files.push([
      'OEBPS/toc.ncx',
      '<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap><navPoint id="n1"><navLabel><text>Tools chapter</text></navLabel><content src="text/a.xhtml"/></navPoint><navPoint id="n2"><navLabel><text>Seeds chapter</text></navLabel><content src="text/b.xhtml"/><navPoint id="n3"><navLabel><text>Late sowing</text></navLabel><content src="text/b.xhtml#late"/></navPoint></navPoint><navPoint id="n4"><navLabel><text>Paint chapter</text></navLabel><content src="text/c.xhtml"/></navPoint></navMap></ncx>',
    ]);
  return zip(files);
}

async function addRead(app: ReturnType<typeof setup>['app'], lib: LibraryStore, name: string, bytes: Buffer) {
  const doc = lib.add({ name, bytes, keep: true, learn: false });
  const read = await readOne(app, lib, doc);
  assert.equal(read?.status, 'ready', read?.error ?? '');
  return read!;
}

// ---------------------------------------------------------------- contents

test('EPUB: the table of contents comes from the nav document, else the NCX, pointing at chapters and anchors', async () => {
  const nav = await readDocument('shed.epub', makeEpub('nav'));
  assert.deepEqual(
    nav.outline?.map((o) => [o.title, o.level, o.part, o.anchor ?? null]),
    [
      ['1. The tools', 1, 0, null],
      ['2. Seeds', 1, 1, null],
      ['Late sowing', 2, 1, 'late'],
      ['3. Paint', 1, 2, null],
    ],
    'a link to a file that is not in the book is dropped',
  );
  const ncx = await readDocument('shed.epub', makeEpub('ncx'));
  assert.deepEqual(ncx.outline?.map((o) => [o.title, o.level, o.part]), [['Tools chapter', 1, 0], ['Seeds chapter', 1, 1], ['Late sowing', 2, 1], ['Paint chapter', 1, 2]]);
  const none = await readDocument('shed.epub', makeEpub('none'));
  assert.equal(none.outline, undefined);
  // The contents: the outline's titles; "Late sowing" starts at its heading inside chapter 2.
  const rows = contentsFromParts(nav.parts, nav.outline);
  assert.deepEqual(rows.map((r) => [r.title, r.level, r.source]), [['1. The tools', 1, 'outline'], ['2. Seeds', 1, 'outline'], ['Late sowing', 2, 'outline'], ['3. Paint', 1, 'outline']]);
  assert.ok(rows[2].pos! > rows[1].pos!, 'the anchor finds its heading, not the chapter start');
  assert.equal(rows[1].posEnd, rows[3].pos! - 1, 'a chapter runs to the passage before the next chapter');
  // No table of contents: the headings make it.
  assert.deepEqual(contentsFromParts(none.parts, none.outline).map((r) => r.title), ['Tools', 'Seeds', 'Late sowing', 'Paint']);
});

test('Word: headings make the contents when it is read; she lists it numbered, reads a section and cites it', async (t) => {
  const { app, lib } = setup(t);
  const doc = await addRead(app, lib, 'handbook.docx', makeDocx(2));
  const secs = lib.sections(doc.id);
  assert.deepEqual(
    secs.map((s) => [s.title, s.level]),
    [['Pump station handbook', 1], ['Chapter 1: Daily checks', 1], ['1.1 Valves', 2], ['1.2 Filters', 2], ['Chapter 2: Repairs', 1], ['2.1 Impeller', 2]],
  );
  assert.ok(secs.every((s) => s.page === 0 && s.pos !== null && s.posEnd! >= s.pos!), 'sections point at passages, not pages');
  assert.equal(secs[1].posEnd, secs[4].pos! - 1, 'chapter 1 ends where chapter 2 starts');
  assert.match(lib.sectionText(doc.id, secs[5].pos!, secs[5].posEnd!), /torque of 42 Nm/);
  assert.doesNotMatch(lib.sectionText(doc.id, secs[2].pos!, secs[2].posEnd!), /torque of 42 Nm|Note 1 on filters/);
  // A short document: contents, no summaries, no model call.
  assert.ok(doc.chars < LONG_TEXT_CHARS);
  assert.equal(await wantSectionSummaries(app, lib, doc), 'short');
  const tool = createLibraryTool(() => app);
  const ctx = { conversationId: undefined } as never;
  const contents = String(await tool.run({ action: 'contents', document: 'handbook' }, ctx));
  assert.match(contents, /- 6\. 2\.1 Impeller \[section 6\]\(\/#view=library:\d+:s6\)/);
  assert.doesNotMatch(contents, /being written/);
  // Read from a section.
  const read = String(await tool.run({ action: 'read', document: 'handbook', place: 'section 6' }, ctx));
  assert.match(read, /section 6, “2\.1 Impeller”, cite: \[section 6\]\(\/#view=library:\d+:s6\)/);
  assert.match(read, /^[\s\S]*?## 2\.1 Impeller/);
  assert.doesNotMatch(read.split('torque')[0], /Note 1 on valves/, 'it starts at the section, not the beginning');
  // A search hit carries its section and link; her instructions say how to cite sections.
  const hit = String(await tool.run({ action: 'search', query: 'impeller torque' }, ctx));
  assert.match(hit, new RegExp(`section 6, “2\\.1 Impeller”, cite: \\[section 6\\]\\(${sectionLink(doc.id, 6).replace(/[/#]/g, (c) => `\\${c}`)}\\)`));
  const conv = app.store.createConversation({});
  const block = await librarySection(app, conv, 'what torque does the impeller nut need?');
  assert.match(block ?? '', /say which section and add its link/);
  assert.equal(app.requests.length, 0, 'contents, reading and citing used no model');
  // Her link renders as an in-app link that opens the Library at that section.
  const [a] = inline(`[section 6](${sectionLink(doc.id, 6)})`) as { t: string; href: string }[];
  assert.equal(a.t, 'a');
  assert.equal(a.href, `/#view=library:${doc.id}:s6`);
  // Read again: the contents is made again (not doubled).
  lib.setStatus(doc.id, 'waiting');
  await readOne(app, lib, lib.get(doc.id)!);
  assert.equal(lib.sections(doc.id).length, 6);
});

test('a long Word document: opening it writes the section summaries in the background, then the whole document', async (t) => {
  const { app, lib } = setup(t);
  const doc = await addRead(app, lib, 'big.docx', makeDocx(80));
  assert.ok(doc.chars >= LONG_TEXT_CHARS);
  const targets = lib.sections(doc.id).filter((s) => s.level === 1);
  assert.equal(targets.length, 3);
  for (let i = 0; i < targets.length; i++) app.script.push(text(`Summary ${i + 1}: valves, filters and the impeller.`));
  app.script.push(text('{"about": "A pump station handbook", "overview": "Daily checks, then repairs."}'));
  // Opened through the Library page (the route): the state comes back at once, the model works after.
  const auth = new OwnerAuth(app.dataDir);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const h = { authorization: `Bearer ${auth.newToken}` };
  const r = (await (await fetch(`${base}/api/library/${doc.id}`, { headers: h })).json()) as { summaries: string; sections: { pos: number }[] };
  assert.equal(r.summaries, 'writing');
  assert.equal(r.sections.length, 6);
  await summariesSettled(lib, doc.id);
  const done = lib.sections(doc.id).filter((s) => s.level === 1);
  assert.ok(done.every((s) => /^Summary \d/.test(s.summary ?? '')), 'each chapter got its summary');
  assert.match(app.requests[0].messages[1].content, /section 1, "Pump station handbook"/);
  assert.match(app.requests[2].messages[1].content, /section 5, "Chapter 2: Repairs"[\s\S]*torque of 42 Nm/);
  assert.equal(lib.get(doc.id)!.overview, 'Daily checks, then repairs.');
  assert.equal(ledgerOf(app).get(SECTION_SOURCE).runs, 4, 'every call counted against the daily cap');
  // Opened again: nothing more to write, no model call.
  const n = app.requests.length;
  const again = (await (await fetch(`${base}/api/library/${doc.id}`, { headers: h })).json()) as { summaries: string };
  assert.equal(again.summaries, 'done');
  assert.equal(app.requests.length, n);
  // She sees them when she looks at the contents.
  const contents = String(await createLibraryTool(() => app).run({ action: 'contents', document: 'big' }, { conversationId: undefined } as never));
  assert.match(contents, /Daily checks, then repairs\./);
  assert.match(contents, /- 5\. Chapter 2: Repairs \[section 5\][^\n]*\n {2}Summary 3/);
  // Export and import keep the contents, where each section starts and its summary.
  const b = setup(t);
  importAll(b.app, JSON.parse(JSON.stringify(exportAll(app))));
  const [copy] = b.lib.list();
  const secs = b.lib.sections(copy.id);
  assert.deepEqual(secs.map((s) => [s.pos, s.posEnd]), lib.sections(doc.id).map((s) => [s.pos, s.posEnd]));
  assert.match(b.lib.sectionText(copy.id, secs[5].pos!, secs[5].posEnd!), /torque of 42 Nm/);
});

test('asking her about the contents also writes them; the daily cap and private local mode stop them', async (t) => {
  // The daily cap: today's calls are used up, so nothing is asked (tomorrow it goes on).
  const a = setup(t);
  const doc = await addRead(a.app, a.lib, 'big.docx', makeDocx(80));
  ledgerOf(a.app).add(SECTION_SOURCE, { runs: SECTION_CAP.runs });
  assert.equal(await wantSectionSummaries(a.app, a.lib, doc), 'cap');
  const said = String(await createLibraryTool(() => a.app).run({ action: 'contents', document: 'big' }, { conversationId: undefined } as never));
  assert.match(said, /wait until tomorrow/);
  assert.equal(a.app.requests.length, 0);
  a.clock.now = new Date('2026-12-01T12:00:00Z');
  a.app.script.push(...Array.from({ length: 4 }, () => text('Short summary.')));
  const asked = String(await createLibraryTool(() => a.app).run({ action: 'contents', document: 'big' }, { conversationId: undefined } as never));
  assert.match(asked, /being written now/);
  await summariesSettled(a.lib, doc.id);
  assert.ok(a.app.requests.length >= 3, 'the next day, asking her writes them');

  // Private local mode with a cloud background model: never asked.
  const c = setup(t, CLOUD);
  const cdoc = await addRead(c.app, c.lib, 'big.docx', makeDocx(80));
  setPrivateLocal(true);
  t.after(() => setPrivateLocal(false));
  assert.equal(await wantSectionSummaries(c.app, c.lib, cdoc), 'private');
  assert.match(String(await createLibraryTool(() => c.app).run({ action: 'contents', document: 'big' }, { conversationId: undefined } as never)), /private local mode/);
  assert.equal(c.app.requests.length, 0);
  // A model on this computer may write them in private local mode.
  const l = setup(t, LOCAL);
  const ldoc = await addRead(l.app, l.lib, 'big.docx', makeDocx(80));
  l.app.script.push(...Array.from({ length: 4 }, () => text('Short summary.')));
  assert.equal(await wantSectionSummaries(l.app, l.lib, ldoc), 'writing');
  await summariesSettled(l.lib, ldoc.id);
  assert.ok(l.lib.sections(ldoc.id).some((s) => s.summary === 'Short summary.'));
});

test('a model that does not answer: no retry on every open; documents read before contents existed get one', async (t) => {
  const { app, lib } = setup(t);
  const doc = await addRead(app, lib, 'big.docx', makeDocx(80));
  // The background model is down: every call fails.
  app.providerFactory = (config) => ({
    config,
    listModels: async () => [],
    async *stream(req) {
      app.requests.push(req);
      throw new Error('connection refused');
    },
  });
  assert.equal(await wantSectionSummaries(app, lib, doc), 'writing');
  await summariesSettled(lib, doc.id);
  const n = app.requests.length;
  assert.ok(n >= 2 && n <= 3, `stopped after two failures (${n} calls)`);
  assert.equal(await wantSectionSummaries(app, lib, doc), 'failed');
  assert.equal(app.requests.length, n);
  // A document read before T175 (no contents stored): its headings are found again from the passages.
  lib.setSections(doc.id, []);
  forgetSummaryFailures();
  const back = await ensureContents(lib, lib.get(doc.id)!);
  assert.deepEqual(back.map((s) => s.title), ['Pump station handbook', 'Chapter 1: Daily checks', '1.1 Valves', '1.2 Filters', 'Chapter 2: Repairs', '2.1 Impeller']);
  assert.match(lib.sectionText(doc.id, back[5].pos!, back[5].posEnd!), /torque of 42 Nm/);
  // PDFs and other kinds are not touched by this.
  const md = lib.add({ name: 'n.md', bytes: Buffer.from('# A\n\ntext\n\n# B\n\nmore\n'), keep: true, learn: false });
  await readOne(app, lib, md);
  assert.equal(lib.sections(md.id).length, 0);
  assert.equal(await wantSectionSummaries(app, lib, lib.get(md.id)!), 'none');
});
