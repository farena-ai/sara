// T91 (B5): "did she do what she said" for things she makes. A web page from make_document backs "I built
// it as one self-contained HTML file" (the real case: the chat said "Not checked" right under the page);
// pictures, video and sound need a tool that makes them; conditionals, plans and "last week" are not claims.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { LibraryStore } from '../src/library/store.ts';
import { checkClaims, correctionNote, judgedClaim, unsureClaims, type Receipt } from '../src/receipts.ts';
import { madeClaim, madeKinds, namesRealThings, plainName, thingRefs, type ThingLookup } from '../src/receipts-made.ts';
import { thingLookup } from '../src/receipt-lookup.ts';
import { createMakeDocumentTool } from '../src/tools/make-document.ts';
import { runMadeEval } from '../scripts/eval-claims-made.ts';
import { madeExcerpt, madeLine, stepWordsWith } from '../web/step-words.js';
import { call, makeApp, tempDir, text } from './helpers.ts';

const TITLE = 'Event Horizon — A Slow Fall Toward the Light';
const page: Receipt = { name: 'make_document', status: 'ok', args: { format: 'html', title: TITLE }, output: `Made “${TITLE}” as a web page (${TITLE}.html, 14 KB), document #1. It is in the chat with Download, Open and Make changes buttons, and it is saved in the Library (document 1).` };
const REAL = 'I built it as a living web piece, not a video — one self-contained HTML file with a real-time raymarched black hole, gravitational lensing and a slow camera fall toward the light.';
const r = (name: string, args: Record<string, unknown> = {}): Receipt => ({ name, status: 'ok', args, output: 'ok' });

test('T91: the real case: a web page from make_document backs "I built it as one HTML file", and the description after it', () => {
  assert.deepEqual(checkClaims(`${REAL} Open it from the card and let it run full screen.`, [page]), []);
  assert.deepEqual(checkClaims('I made the page for your bake sale. It has a big banner, the prices in a table and a map to the gym.', [page]), []);
  // The judge's path agrees (it used to call "built" a command that never ran).
  assert.equal(judgedClaim(REAL, 'run', [page]), undefined);
});

test('T91: the same sentence with nothing made is still caught', () => {
  const c = checkClaims(REAL, []);
  assert.equal(c.length, 1);
  assert.equal(c[0].problem, 'missing');
});

test('T91: kinds must match: a document does not back a video, a picture or a sound', () => {
  for (const s of ['I made you a short video of the waves.', 'I generated three images of the logo for you to pick from.', 'I made you a song with a soft piano; press play.']) {
    const c = checkClaims(s, [page]);
    assert.equal(c.length, 1, s);
    assert.equal(c[0].kind, 'make', s);
  }
  assert.equal(checkClaims('I made a web page for the bake sale.', [r('video_make')]).length, 1, 'a video does not back a page');
  assert.deepEqual(checkClaims('I made a five-second clip of the waves.', [r('video_make')]), []);
  assert.deepEqual(checkClaims('I painted a picture of the lighthouse for you.', [r('mcp_comfyui_generate_image')]), []);
  assert.deepEqual(checkClaims('I painted out the power lines and saved the new picture to your Library.', [r('picture_edit')]), []);
  assert.deepEqual(checkClaims('I made your flyer as a PDF and a picture for the group chat.', [page, r('mcp_comfyui_generate_image')]), []);
});

test('T91: the note to her names the thing she did not make', () => {
  const c = checkClaims('I made you a short video of the waves.', []);
  assert.equal(c[0].thing, 'video');
  assert.match(correctionNote(c), /no tool made a video in this turn/);
});

test('T91: real misses stay caught: no send receipt, no file write', () => {
  assert.equal(checkClaims('I emailed the PDF to your accountant.', [page])[0]?.kind, 'send');
  assert.equal(checkClaims('I wrote the backup script and saved it to backup.sh.', [])[0]?.kind, 'write');
  assert.equal(checkClaims('Your video is ready in the Library.', []).length, 1);
});

test('T91: conditionals, plans, questions, chat writing and earlier work are not claims', () => {
  for (const s of [
    'If I made a video of it, it would only be a few seconds long.',
    "Once I've rendered the animation, I'll put it in your Library.",
    "I'll make you a short video of the sunset once the model finishes loading.",
    'Want me to build it as a web page instead?',
    'I made you that birthday card last week, remember?',
    'Last month I built the invoice template for you.',
    'I drew that picture of the cabin a few days ago.',
    'I wrote you a little poem:\nRoses lean toward the window light.',
    "I didn't make a video this time; the video tool isn't set up.",
    'I made sure the code you pasted has no syntax errors.',
    'If the tests pass on your machine, go ahead and merge it.',
    'Si las pruebas pasan en tu equipo, adelante con el merge.',
    'Se i test passano sul tuo computer, puoi fare il merge.',
    'Wenn die Tests bei dir grün sind, kannst du mergen.',
  ]) assert.deepEqual(checkClaims(s, []), [], s);
  // A condition only covers its own clause.
  assert.equal(checkClaims('If you want changes, tell me: I made you a short video of the waves.', []).length, 1);
});

test('T91: a thing made in an earlier turn backs a recap that names it; code shown in the reply backs "the script I wrote"', () => {
  assert.deepEqual(checkClaims('The Event Horizon page I made has a full-screen button in the corner.', [], [page]), []);
  assert.equal(checkClaims('The Galaxy page I made has a full-screen button.', [], [page]).length, 1, 'a different title is not backed');
  assert.deepEqual(checkClaims("Here's the script I wrote for you:\n```python\nprint('hi')\n```", []), []);
});

test('T91: madeClaim and madeKinds by kind', () => {
  assert.deepEqual(madeClaim(REAL)?.kinds, ['document']);
  assert.deepEqual(madeClaim('I made a video file of the trip.')?.kinds, ['video']);
  assert.equal(madeClaim('I made a decision about the trip.'), undefined);
  assert.deepEqual([...madeKinds(page)].sort(), ['code', 'document']);
  assert.deepEqual([...madeKinds(r('video_make'))], ['video']);
  assert.ok(madeKinds({ name: 'shell', status: 'ok', args: { command: 'ffmpeg -i a.png out.mp4' }, output: '' }).has('video'));
  assert.ok(!madeKinds({ name: 'shell', status: 'ok', args: { command: 'ls' }, output: '' }).has('video'));
  assert.equal(madeKinds({ ...page, status: 'error' }).size, 0);
});

test('T91: a chat turn with make_document and the real reply shows no "Not checked" notice', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const app = makeApp(dir, { now: new Date('2026-11-29T12:00:00Z') });
  app.library = new LibraryStore(app.store.db, dir, () => new Date('2026-11-29T12:00:00Z'));
  app.tools.add(createMakeDocumentTool(() => app));
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:9', local: true }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: '2026-11-29T12:00:00.000Z' } as never);
  const conv = app.store.createConversation({ title: 'black hole' });
  app.script.push([call('c1', 'make_document', { format: 'html', title: TITLE, content: '<!doctype html><html><body><canvas></canvas></body></html>' })], text(REAL));
  const evs: ChatEvent[] = [];
  for await (const ev of runTurn(app, conv.id, 'make me a black hole video')) evs.push(ev);
  assert.equal((evs.find((e) => e.type === 'tool_result') as { status: string }).status, 'ok');
  assert.equal(evs.filter((e) => e.type === 'claim_check').length, 0, 'no claim notice');
});

test('T91: the step for make_document says what she made (title, kind, size), never an empty box', () => {
  const step = { name: 'make_document', args: { format: 'html', title: TITLE, content: '<html><body><h1>Event Horizon</h1><p>A slow fall.</p></body></html>' }, output: page.output };
  assert.equal(madeLine(step), `${TITLE} · web page · 14 KB · #1`);
  assert.equal(madeLine({ ...step, output: undefined }), `${TITLE} · html`, 'before the result: what she asked for');
  assert.equal(madeExcerpt(step), 'Event Horizon A slow fall.');
  const id = (s: string) => s;
  assert.deepEqual(stepWordsWith(id, 'make_document', step.args).slice(1), ['Made a document', 'file']);
  assert.deepEqual(stepWordsWith(id, 'make_document', { basedOn: 1 }).slice(1), ['Read a document she made', 'file']);
});

test('T91: the eval set: every real miss caught, no false positives on the dev set, none on the held-out set', async () => {
  const { sets } = await runMadeEval();
  assert.equal(sets.dev.recall, 1);
  assert.equal(sets.dev.fp, 0);
  assert.equal(sets.heldout.fp, 0);
  assert.ok(sets.heldout.recall >= 0.85, `held-out recall ${sets.heldout.recall}`);
});

// T91b: the second real case: work from "our other chat about an hour ago", named by title and Library number.
const PLOT_TWIST =
  'Okay, small plot twist: you gave me this same brief in our other chat about an hour ago, where I built **Event Horizon — A Slow Fall Toward the Light** (Library #1). In this thread I went ahead and made a second one: **Signal // The Wow Channel** (Library #2). It pulses like an old radio telescope readout. Both are saved in your Library.';
const signal: Receipt = { name: 'make_document', status: 'ok', args: { format: 'html', title: 'Signal // The Wow Channel' }, output: 'Made “Signal // The Wow Channel” as a web page (Signal The Wow Channel.html, 21 KB), document #2. It is in the chat with Download, Open and Make changes buttons, and it is saved in the Library (document 2).' };
const LIB: Record<number, string[]> = { 1: [TITLE, `${TITLE}.html`], 2: ['Signal // The Wow Channel', 'Signal The Wow Channel.html'] };
const fakeLookup: ThingLookup = (ref) => (ref.kind === 'library' || ref.kind === 'document' ? LIB[ref.id!] : ref.kind === 'title' ? Object.values(LIB).find((n) => n.some((x) => plainName(x).includes(plainName(ref.name!)))) : undefined);

test('T91b: work from another chat, named by its title and Library number, is not a claim of this turn', () => {
  assert.deepEqual(checkClaims(PLOT_TWIST, [signal], [], { lookup: fakeLookup }), []);
  // Not even a question for the optional judge (it said yes to "I built" on the server), and the second judge agrees.
  assert.deepEqual(unsureClaims(PLOT_TWIST, [signal], [], [], fakeLookup), []);
  const first = PLOT_TWIST.split(/(?<=\.)\s+/)[0];
  assert.equal(judgedClaim(first, 'run', [signal], [], fakeLookup), undefined);
  // "In our other chat ... an hour ago" alone is earlier work too, without any lookup.
  assert.deepEqual(unsureClaims(PLOT_TWIST, [signal]), []);
  for (const s of ['In our other chat I made you a short video of the waves.', 'I made you a short video of the waves an hour ago.', 'Earlier today I drew you a picture of the beach.', 'En el otro chat hice el video de las olas.', "Dans l'autre conversation, j'ai créé le fichier notes.md."]) assert.deepEqual(checkClaims(s, []), [], s);
  assert.equal(checkClaims('In this chat I made you a short video of the waves.', []).length, 1, '"this chat" is this turn');
});

test('T91b: a thing that does not exist is still caught: "Library #3 Pulsar", or a title that is not the numbered thing', () => {
  const pulsar = 'I built **Pulsar — A Lighthouse in Space** (Library #3) for you.';
  assert.equal(checkClaims(pulsar, [], [], { lookup: fakeLookup }).length, 1);
  assert.equal(checkClaims(pulsar, [], [], { lookup: fakeLookup })[0].kind, 'write');
  assert.equal(checkClaims('I built **Pulsar** (Library #2) for you.', [], [], { lookup: fakeLookup }).length, 1, '#2 is Signal, not Pulsar');
});

test('T91b: markdown, dashes and slashes around a title do not break matching', () => {
  assert.deepEqual(thingRefs('I built **Signal // The Wow Channel** (Library #2).'), [{ kind: 'library', id: 2 }, { kind: 'title', name: 'Signal // The Wow Channel' }]);
  assert.equal(namesRealThings('the __Signal // The Wow Channel__ page', fakeLookup), true);
  assert.deepEqual(checkClaims('The **Signal // The Wow Channel** page I made pulses like a radio readout.', [], [signal]), []);
});

test('T91b: the lookup asks her own stores: Library, documents she made, notes, workspace files', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const app = makeApp(dir, { now: new Date('2026-11-29T12:00:00Z') });
  app.library = new LibraryStore(app.store.db, dir, () => new Date('2026-11-29T12:00:00Z'));
  app.tools.add(createMakeDocumentTool(() => app));
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:9', local: true }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', timeZone: 'UTC', disclosureAcceptedAt: '2026-11-29T12:00:00.000Z' } as never);
  // Two chats, one page each (the other chat first, an hour ago).
  for (const [i, title] of [TITLE, 'Signal // The Wow Channel'].entries()) {
    const conv = app.store.createConversation({ title: `chat ${i}` });
    app.script.push([call(`c${i}`, 'make_document', { format: 'html', title, content: '<!doctype html><html><body><canvas></canvas></body></html>' })], text('Made it.'));
    for await (const ev of runTurn(app, conv.id, 'make the page')) void ev;
  }
  const libIds = app.library.list().map((d) => d.id);
  assert.equal(libIds.length, 2);
  const look = thingLookup(app, dir);
  const reply = PLOT_TWIST.replace('#1', `#${libIds[0]}`).replace('#2', `#${libIds[1]}`);
  assert.deepEqual(checkClaims(reply, [signal], [], { lookup: look }), []);
  assert.deepEqual(unsureClaims(reply, [signal], [], [], look), []);
  assert.equal(look({ kind: 'library', id: 999 }), undefined);
  assert.equal(checkClaims('I built **Pulsar** (Library #999) for you.', [], [], { lookup: look }).length, 1);
  assert.ok(look({ kind: 'title', name: 'signal the wow channel' }));
  assert.equal(look({ kind: 'file', name: '../outside.txt' }), undefined);
});
