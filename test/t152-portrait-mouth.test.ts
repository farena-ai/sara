// T152 (C16): a talking mouth for your own (uploaded) picture. The mouth box from the face fit (and the
// browser's face finder), the shapes timed by the voice provider (ElevenLabs with timestamps) and their
// trip through the response header, the shaper following them, and the photo warp's amounts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { elevenlabsSpeak } from '../src/voice.ts';
import { encodeMarks, marksFromAlignment, shapeOfChar } from '../src/voice-marks.ts';
// @ts-expect-error plain JS module shared with the browser
import { DEFAULT_FIT, fitFromFaces, fitRegions, mouthScale, photoMouth } from '../web/avatar-rig.js';
// @ts-expect-error plain JS module shared with the browser
import { MouthShaper } from '../web/mouth.js';
// @ts-expect-error plain JS module shared with the browser
import { decodeMarks, forgetTrack, rememberTrack, shapeAt, timedShape, trackFor } from '../web/viseme-track.js';

/** ElevenLabs-style alignment for a text, one character every `step` seconds. */
function align(text: string, step = 0.06) {
  const characters = [...text];
  return {
    characters,
    character_start_times_seconds: characters.map((_, i) => +(i * step).toFixed(3)),
    character_end_times_seconds: characters.map((_, i) => +((i + 1) * step).toFixed(3)),
  };
}

test('letters → mouth shapes: lips, teeth, open, round, wide; spaces keep the shape', () => {
  assert.equal(shapeOfChar('m'), 'mbp');
  assert.equal(shapeOfChar('B'), 'mbp');
  assert.equal(shapeOfChar('f'), 'fv');
  assert.equal(shapeOfChar('s'), 'teeth');
  assert.equal(shapeOfChar('a'), 'open');
  assert.equal(shapeOfChar('á'), 'open', 'accents count as their letter');
  assert.equal(shapeOfChar('o'), 'round');
  assert.equal(shapeOfChar('ü'), 'round');
  assert.equal(shapeOfChar('e'), 'ee');
  assert.equal(shapeOfChar('l'), 'half');
  assert.equal(shapeOfChar('.'), 'rest');
  assert.equal(shapeOfChar(' '), null);
  assert.equal(shapeOfChar('7'), null);
});

test('alignment → marks: one mark per change, at the character times, closed at the end', () => {
  const marks = marksFromAlignment(align('Mama so.'));
  assert.deepEqual(marks.slice(0, 4), [
    { t: 0, s: 'mbp' },
    { t: 60, s: 'open' },
    { t: 120, s: 'mbp' },
    { t: 180, s: 'open' },
  ]);
  // "so" after the space: teeth at 300 ms, round at 360 ms, the full stop closes.
  assert.deepEqual(marks.slice(4), [
    { t: 300, s: 'teeth' },
    { t: 360, s: 'round' },
    { t: 420, s: 'rest' },
  ]);
  for (let i = 1; i < marks.length; i++) assert.ok(marks[i].t >= marks[i - 1].t && marks[i].s !== marks[i - 1].s);
  // Ends open: a closing mark at the last character's end.
  const open = marksFromAlignment(align('ha'));
  assert.deepEqual(open.at(-1), { t: 120, s: 'rest' });
});

test('alignment → marks: speech tags are not words, and broken alignments give nothing', () => {
  const marks = marksFromAlignment(align('[sighs] ah'));
  assert.equal(marks[0].s, 'rest', 'the tag keeps the mouth closed');
  assert.ok(!marks.some((m) => m.s === 'teeth'), 'the letters inside the tag do not move the mouth');
  assert.deepEqual(marksFromAlignment(null), []);
  assert.deepEqual(marksFromAlignment({ characters: ['a', 'b'], character_start_times_seconds: [0] }), []);
  assert.deepEqual(marksFromAlignment({ characters: ['a', 'b'], character_start_times_seconds: [0.2, 0.1] }), [], 'time going backwards');
  assert.deepEqual(marksFromAlignment({ characters: ['a'], character_start_times_seconds: ['x'] }), []);
});

test('marks travel in one header and come back the same; a long reply is cut cleanly', () => {
  const marks = marksFromAlignment(align('Hello there, how are you doing today?'));
  const raw = encodeMarks(marks);
  assert.match(raw, /^(\d+[a-z])(,\d+[a-z])*$/);
  assert.deepEqual(decodeMarks(raw), marks);
  const many = Array.from({ length: 5000 }, (_, i) => ({ t: i * 50, s: i % 2 ? 'open' : 'rest' }) as const);
  const cut = encodeMarks(many as never, 200);
  assert.ok(cut.length <= 200 && !cut.endsWith(','));
  assert.ok(decodeMarks(cut)!.length > 10);
  for (const bad of [null, '', 'x', '10o,5r', '10z', '10o;20e', 'a'.repeat(30_000)]) assert.equal(decodeMarks(bad), null, String(bad).slice(0, 20));
});

test('timing: the shape at a moment of the audio', () => {
  const marks = decodeMarks('100m,200o,350u,500r');
  assert.equal(shapeAt(marks, 50), null, 'before the first mark the sound decides');
  assert.equal(shapeAt(marks, 100), 'mbp');
  assert.equal(shapeAt(marks, 199), 'mbp');
  assert.equal(shapeAt(marks, 200), 'open');
  assert.equal(shapeAt(marks, 420), 'round');
  assert.equal(shapeAt(marks, 5000), 'rest', 'closed after the end');
  assert.equal(shapeAt(decodeMarks('0o'), 1000), null, 'a track that ends open hands back to the sound');
  assert.equal(shapeAt([], 10), null);
});

test('timing: per audio URL, read at the playing time (a little ahead), nothing when paused', () => {
  const url = 'blob:t152-1';
  rememberTrack(url, decodeMarks('0r,100o,300e,600r'));
  const audio = { paused: false, ended: false, currentSrc: url, src: url, currentTime: 0.07 };
  assert.equal(timedShape(audio), 'open', '70 ms + 40 ms lead → the "a" at 100 ms');
  audio.currentTime = 0.4;
  assert.equal(timedShape(audio), 'ee');
  audio.paused = true;
  assert.equal(timedShape(audio), null);
  assert.equal(timedShape(null), null);
  forgetTrack(url);
  audio.paused = false;
  assert.equal(timedShape(audio), null, 'no track: the sound decides');
  for (let i = 0; i < 12; i++) rememberTrack(`blob:t152-many-${i}`, decodeMarks('0r'));
  assert.equal(trackFor('blob:t152-many-0'), null, 'only the last few are kept');
  assert.ok(trackFor('blob:t152-many-11'));
});

test('shaper: a timed shape wins over the sound and switches within a couple of frames', () => {
  const sh = new MouthShaper();
  const quiet = { level: 0.12, centroid: 1300, low: 0.3, high: 0.05 }; // the sound alone would say "open"
  let w: Record<string, number> = {};
  for (let i = 0; i < 4; i++) w = sh.update(quiet, 1 / 30, 'round');
  assert.equal(sh.shape, 'round');
  assert.ok(w.round > 0.5);
  for (let i = 0; i < 3; i++) sh.update(quiet, 1 / 30, 'mbp');
  assert.equal(sh.shape, 'mbp', 'lips close on time');
  sh.update(quiet, 1 / 30, 'bogus');
  for (let i = 0; i < 6; i++) sh.update(quiet, 1 / 30, null);
  assert.equal(sh.shape, 'open', 'no timing: back to the sound');
  const calm = new MouthShaper({ calm: true });
  for (let i = 0; i < 12; i++) calm.update(quiet, 1 / 30, 'round');
  assert.equal(calm.shape, 'open', 'calm mode keeps its three shapes');
});

test('photo mouth: closed when quiet, opens with the shape and her loudness, rounds and widens', () => {
  assert.deepEqual(photoMouth({ rest: 1 }, 0), { open: 0, widen: 0 });
  assert.deepEqual(photoMouth({ mbp: 1 }, 0.9), { open: 0, widen: 0 });
  const loud = photoMouth({ open: 1 }, 0.6);
  const soft = photoMouth({ open: 1 }, 0.05);
  assert.ok(loud.open > soft.open && soft.open > 0, 'quiet words open less');
  assert.ok(photoMouth({ wide: 1 }, 1).open <= 1);
  assert.ok(photoMouth({ round: 1 }, 0.5).widen < 0, 'oo gathers the lips');
  assert.ok(photoMouth({ ee: 1 }, 0.5).widen > 0, 'ee widens them');
  const blend = photoMouth({ open: 0.5, round: 0.5 }, 0.5);
  assert.ok(blend.open > photoMouth({ round: 1 }, 0.5).open && blend.open < photoMouth({ open: 1 }, 0.5).open);
  const huge = photoMouth({ open: 5, wide: 5 }, 9);
  assert.ok(huge.open <= 1 && huge.widen <= 1, 'never more than fully open');
  assert.deepEqual(photoMouth(null, Number.NaN), { open: 0, widen: 0 });
});

test('mouth box: from the face proportions by default, the size you set, kept in range', () => {
  const base = fitRegions(DEFAULT_FIT);
  assert.ok(base, 'the starting dots are a valid fit');
  const d = 20; // eye distance of the starting dots (40 → 60)
  assert.equal(base.mouth.x, 50);
  assert.equal(base.mouth.y, 62);
  assert.ok(Math.abs(base.mouth.rx - d * 0.42) < 1e-9 && Math.abs(base.mouth.ry - d * 0.26) < 1e-9, 'width and height from the eye distance');
  assert.ok(base.mouth.rx > base.mouth.ry, 'wider than tall');
  const big = fitRegions({ ...DEFAULT_FIT, ms: 1.5 });
  assert.ok(Math.abs(big.mouth.rx / base.mouth.rx - 1.5) < 1e-9);
  assert.equal(fitRegions({ ...DEFAULT_FIT, ms: 9 }).mouth.rx, base.mouth.rx * 1.6, 'at most 1.6×');
  assert.equal(fitRegions({ ...DEFAULT_FIT, ms: 0.1 }).mouth.ry, base.mouth.ry * 0.6, 'at least 0.6×');
  assert.deepEqual(fitRegions({ le: DEFAULT_FIT.le, re: DEFAULT_FIT.re, mouth: DEFAULT_FIT.mouth }), base, 'an older fit without a size: from the proportions');
  for (const v of [undefined, null, '', 'x', Number.NaN]) assert.equal(mouthScale(v), 1);
  assert.equal(mouthScale('1.2'), 1.2);
  assert.ok(Object.isFrozen(DEFAULT_FIT));
});

test('face finder: landmarks → dots; without landmarks the face box gives them; nothing → null', () => {
  const W = 800;
  const H = 1000;
  const withMarks = [
    { boundingBox: { x: 10, y: 10, width: 50, height: 50 } }, // a small face in the background
    {
      boundingBox: { x: 250, y: 200, width: 300, height: 380 },
      landmarks: [
        { type: 'eye', locations: [{ x: 480, y: 390 }] },
        { type: 'eye', locations: [{ x: 320, y: 392 }, { x: 320, y: 388 }] },
        { type: 'mouth', locations: [{ x: 360, y: 520 }, { x: 440, y: 520 }] },
        { type: 'nose', locations: [{ x: 400, y: 450 }] },
      ],
    },
  ];
  const fit = fitFromFaces(withMarks, W, H);
  assert.deepEqual(fit, { le: { x: 40, y: 39 }, re: { x: 60, y: 39 }, mouth: { x: 50, y: 52 }, ms: 1 }, 'the biggest face; eyes left to right');
  assert.ok(fitRegions(fit));
  const boxOnly = fitFromFaces([{ boundingBox: { x: 200, y: 200, width: 400, height: 400 } }], W, H);
  assert.ok(boxOnly && fitRegions(boxOnly), 'a face box alone still gives a valid fit');
  assert.ok(boxOnly.le.x < boxOnly.re.x && boxOnly.mouth.y > boxOnly.le.y);
  assert.equal(fitFromFaces([], W, H), null);
  assert.equal(fitFromFaces(null, W, H), null);
  assert.equal(fitFromFaces([{ boundingBox: { x: 0, y: 0, width: 0, height: 0 } }], W, H), null);
  assert.equal(fitFromFaces(withMarks, 0, H), null);
});

/** A fake fetch that records calls and answers from a list. */
function fakeFetch(answers: Array<() => Response>) {
  const calls: { url: string; body: string }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), body: String(init?.body ?? '') });
    const next = answers.shift();
    if (!next) throw new Error('no more answers');
    return next();
  }) as unknown as typeof fetch;
  return { calls, impl };
}
const cfg = { voiceId: 'voice-1', model: 'eleven_multilingual_v2' };

test('ElevenLabs: with timestamps asked, the timed endpoint gives the audio and its mouth marks', async () => {
  const mp3 = Buffer.from('ID3fake-mp3');
  const { calls, impl } = fakeFetch([() => Response.json({ audio_base64: mp3.toString('base64'), alignment: align('xx'), normalized_alignment: align('ma') })]);
  const a = await elevenlabsSpeak(cfg, 'test-key', 'ma', 'mp3', { timestamps: true, fetchImpl: impl });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/text-to-speech\/voice-1\/with-timestamps\?output_format=mp3_44100_128$/);
  assert.deepEqual(JSON.parse(calls[0].body), { text: 'ma', model_id: 'eleven_multilingual_v2' });
  assert.equal(a.type, 'audio/mpeg');
  assert.deepEqual(a.data, mp3);
  assert.deepEqual(a.marks, [
    { t: 0, s: 'mbp' },
    { t: 60, s: 'open' },
    { t: 120, s: 'rest' },
  ], 'the normalized alignment (what was really spoken) is used');
});

test('ElevenLabs: not asked, phone audio, or an unusable timed answer → the plain audio, no marks', async () => {
  const plain = () => new Response(new Uint8Array([1, 2, 3]), { status: 200 });
  let f = fakeFetch([plain]);
  let a = await elevenlabsSpeak(cfg, 'test-key', 'hi', 'mp3', { fetchImpl: f.impl });
  assert.equal(f.calls.length, 1);
  assert.doesNotMatch(f.calls[0].url, /with-timestamps/, 'unchanged when nobody asked');
  assert.equal(a.marks, undefined);
  f = fakeFetch([plain]);
  a = await elevenlabsSpeak(cfg, 'test-key', 'hi', 'pcm', { timestamps: true, fetchImpl: f.impl });
  assert.match(f.calls[0].url, /output_format=pcm_16000$/);
  assert.equal(a.marks, undefined, 'phone lines never ask for timing');
  for (const bad of [() => new Response('oops', { status: 500 }), () => Response.json({ nothing: true }), () => new Response('not json', { status: 200 })]) {
    f = fakeFetch([bad, plain]);
    a = await elevenlabsSpeak(cfg, 'test-key', 'hi', 'mp3', { timestamps: true, fetchImpl: f.impl });
    assert.equal(f.calls.length, 2, 'falls back to the plain endpoint');
    assert.deepEqual([...a.data], [1, 2, 3]);
    assert.equal(a.marks, undefined);
  }
  f = fakeFetch([() => new Response('bad key', { status: 401 })]);
  await assert.rejects(() => elevenlabsSpeak(cfg, 'test-key', 'hi', 'mp3', { timestamps: true, fetchImpl: f.impl }), /ElevenLabs error 401/);
  assert.equal(f.calls.length, 1, 'a bad key is not tried twice');
});
