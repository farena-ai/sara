// 3.52 Alive look (P2): the manifest (look/alive.json), the closet carrying loops, the FFmpeg pass, backups.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { aliveFingerprint, aliveVersion, bumpAliveVersion, postProcessLoop, readAliveManifest, writeAliveLoop } from '../src/alive-manifest.ts';
import { aliveAssets } from '../src/alive-serve.ts';
import { createBackup, inspectBackup } from '../src/backup.ts';
import { FRAME_PATHS, LOOK_PATHS, LookBuilder, portraitFingerprint, STILL_PATHS } from '../src/look.ts';
import { tempDir } from './helpers.ts';

const jpg = (tag: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from(tag)]);
const mp4 = (tag: string) => Buffer.concat([Buffer.from('....ftypisom'), Buffer.from(tag)]);
const LOOP = { w: 720, h: 720, fps: 24, dur: 6, engine: 'comfy', usd: 0 };

/** A whole look folder (every picture) made from one tag. */
function lookFolder(dir: string, tag: string, only?: string[]): void {
  mkdirSync(join(dir, 'sara', 'frames'), { recursive: true });
  for (const rel of only ?? LOOK_PATHS) writeFileSync(join(dir, rel), jpg(`${tag}:${rel}`));
}
function addLoop(lookDir: string, id: string, tag = id): void {
  mkdirSync(join(lookDir, 'alive'), { recursive: true });
  writeFileSync(join(lookDir, 'alive', `${id}.mp4`), mp4(tag));
  writeAliveLoop(lookDir, id, LOOP);
}

test('manifest: schema, counts from the folder, atomic write and a version that only grows', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const look = join(dir, 'look');
  lookFolder(look, 'a', [...STILL_PATHS, ...FRAME_PATHS.slice(0, 10)]);
  writeFileSync(join(look, 'meta.json'), JSON.stringify({ style: 'photo', adult: true }));
  const empty = readAliveManifest(look);
  assert.equal(empty.version, 0, 'no manifest yet');
  assert.deepEqual(empty.loops, {});
  assert.deepEqual(empty.stills, { count: 7 });
  assert.deepEqual(empty.frames, { have: 10, of: 30 });

  assert.throws(() => writeAliveLoop(look, 'idle', LOOP), /not in the look's alive folder/, 'the video must be there first');
  assert.throws(() => writeAliveLoop(look, '../x', LOOP), /Not a loop name/);
  addLoop(look, 'idle');
  const m1 = JSON.parse(readFileSync(join(look, 'alive.json'), 'utf8'));
  assert.deepEqual(Object.keys(m1).sort(), ['adult', 'frames', 'loops', 'lookFp', 'stills', 'style', 'v', 'version'].sort());
  assert.equal(m1.v, 1);
  assert.equal(m1.style, 'photo');
  assert.equal(m1.adult, true);
  assert.equal(m1.lookFp, createHash('sha256').update(readFileSync(join(look, 'sara-portrait.jpg'))).digest('hex'));
  assert.deepEqual(Object.keys(m1.loops.idle).sort(), ['dur', 'engine', 'fps', 'h', 'madeAt', 'poster', 'seam', 'small', 'src', 'usd', 'w'].sort());
  assert.equal(m1.loops.idle.src, 'idle.mp4');
  assert.equal(m1.loops.idle.small, null, 'no 256 px copy without FFmpeg');
  assert.equal(m1.loops.idle.poster, null);
  assert.ok(m1.version > 0);
  assert.deepEqual(readdirSync(look).filter((f) => f.endsWith('.tmp')), [], 'atomic: no temporary file left');

  // Replacing a loop and adding another: one entry each, a new version every time.
  writeFileSync(join(look, 'alive', 'idle-256.mp4'), mp4('small'));
  const m2 = writeAliveLoop(look, 'idle', { ...LOOP, dur: 5 })!;
  assert.ok(m2.version > m1.version);
  assert.equal(m2.loops.idle.dur, 5);
  assert.equal(m2.loops.idle.small, 'idle-256.mp4', 'an existing 256 px copy is picked up');
  addLoop(look, 'listen');
  assert.deepEqual(Object.keys(readAliveManifest(look).loops).sort(), ['idle', 'listen']);
  const v3 = aliveVersion(look);
  const v4 = bumpAliveVersion(look);
  assert.ok(v4 > v3 && aliveVersion(look) === v4);
  writeFileSync(join(look, FRAME_PATHS[20]), jpg('later'));
  bumpAliveVersion(look);
  assert.equal(readAliveManifest(look).frames.have, 11, 'counts follow the folder');
  assert.equal(Object.keys(readAliveManifest(look).loops).length, 2, 'a bump keeps the loops');
});

test('manifest: loops made for another portrait are ignored; a job pinned to an old portrait writes nothing', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const look = join(dir, 'look');
  lookFolder(look, 'a');
  addLoop(look, 'idle');
  const fpA = aliveFingerprint(look);
  assert.equal(Object.keys(readAliveManifest(look).loops).length, 1);
  // The portrait changes in place (a character file's pictures, a pack update): the loops no longer fit.
  writeFileSync(join(look, 'sara-portrait.jpg'), jpg('someone else'));
  assert.notEqual(aliveFingerprint(look), fpA);
  assert.deepEqual(readAliveManifest(look).loops, {}, 'stale lookFp: ignored');
  assert.equal(aliveAssets(look, { custom: true, adultOk: true, iconTag: 't' }).loops.idle, undefined);
  assert.equal(writeAliveLoop(look, 'idle', LOOP, { lookFp: fpA }), undefined, 'the job started from the old portrait');
  const fresh = writeAliveLoop(look, 'greet', { ...LOOP, src: 'idle.mp4' })!;
  assert.equal(fresh.lookFp, aliveFingerprint(look));
  assert.deepEqual(Object.keys(fresh.loops), ['greet'], 'the old portrait\'s loops are dropped on the next write');
  // A file a loop names but that is gone: left out.
  writeFileSync(join(look, 'alive', 'laugh.mp4'), mp4('x'));
  writeAliveLoop(look, 'laugh', LOOP);
  rmSync(join(look, 'alive', 'laugh.mp4'));
  assert.equal(readAliveManifest(look).loops.laugh, undefined);
});

test('closet: the fingerprint is the portrait only; save, switch, wardrobe-style use and delete carry the loops', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const look = new LookBuilder({ dataDir: dir, key: async () => undefined });
  lookFolder(look.dir, 'a');
  const fp = portraitFingerprint(look.dir);
  assert.equal(aliveFingerprint(look), fp, 'aliveFingerprint takes a LookBuilder too');
  const a = look.save('A');
  // Loops made AFTER the look was saved in the closet.
  addLoop(look.dir, 'idle', 'A-idle');
  addLoop(look.dir, 'greet', 'A-greet');
  assert.equal(portraitFingerprint(look.dir), fp, 'loops never change the fingerprint');
  assert.equal(look.currentSavedId(), a.id, 'still the same closet look');

  // Another look comes in (a character file): A goes to the closet WITH its loops.
  look.importFiles({ 'sara-portrait.jpg': jpg('b') });
  assert.equal(look.saved().length, 1, 'A was already in the closet');
  assert.ok(existsSync(join(look.savedDir, a.id, 'alive', 'idle.mp4')), 'the closet copy got the loops');
  assert.deepEqual(readAliveManifest(look.dir).loops, {}, 'the new look has none');
  const b = look.save('B');

  // Switch back to A (what the wardrobe does): her loops are back.
  look.use(a.id);
  const m = readAliveManifest(look.dir);
  assert.deepEqual(Object.keys(m.loops).sort(), ['greet', 'idle']);
  assert.equal(readFileSync(join(look.dir, 'alive', 'idle.mp4')).subarray(12).toString(), 'A-idle');
  assert.equal(m.lookFp, fp);
  assert.equal(m.stills.count, 7);
  assert.equal(m.frames.have, 30);
  // A scratch swap leaves no scratch folders.
  assert.ok(!existsSync(join(dir, 'look-new')) && !existsSync(join(dir, 'look-alive-new')));

  // B's closet copy never had loops; deleting a saved look deletes its loops.
  look.use(b.id);
  assert.deepEqual(readAliveManifest(look.dir).loops, {});
  look.deleteSaved(a.id);
  assert.ok(!existsSync(join(look.savedDir, a.id)), 'its folder (and alive/) are gone');
});

test('closet: rebuilding her whole set makes a new folder without loops; the old one stays in look-old/', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const fake = async () => new Response(JSON.stringify({ data: [{ b64_json: jpg('edit').toString('base64') }] }));
  const look = new LookBuilder({ dataDir: dir, key: async () => 'tok', fetch: fake as never, parallel: 8 });
  await look.build(jpg('base'));
  const fp = portraitFingerprint(look.dir);
  addLoop(look.dir, 'idle');
  const before = aliveVersion(look.dir);
  await look.rebuild();
  assert.equal(look.status.state, 'done');
  assert.equal(portraitFingerprint(look.dir), fp, 'the same portrait');
  assert.deepEqual(readAliveManifest(look.dir).loops, {}, 'no loops in the rebuilt set');
  assert.ok(!existsSync(join(look.dir, 'alive', 'idle.mp4')));
  assert.ok(existsSync(join(dir, 'look-old', 'alive', 'idle.mp4')), 'kept for undo');
  assert.ok(aliveVersion(look.dir) > before, 'a new version');
  assert.equal(readAliveManifest(look.dir).frames.have, 30);
});

test('FFmpeg pass: without FFmpeg no variants and the portrait is the poster; with it the 256 px copy and poster', async (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const look = join(dir, 'look');
  lookFolder(look, 'a');
  addLoop(look, 'idle');
  addLoop(look, 'idle-happy');
  const none = await postProcessLoop(look, 'idle', { ffmpeg: null });
  assert.deepEqual(none, { ffmpeg: false, faststart: false, small: false, poster: false });
  assert.deepEqual(readdirSync(join(look, 'alive')).sort(), ['idle-happy.mp4', 'idle.mp4']);
  const view = aliveAssets(look, { custom: true, adultOk: false, iconTag: 'x' });
  assert.equal(view.loops.idle.poster, '/sara-portrait.jpg');
  assert.equal(view.loops['idle-happy'].poster, '/sara/portrait-happy.jpg', 'a mood idle starts from the mood portrait');
  assert.equal(view.loops.idle.small, null);

  // A stand-in FFmpeg: writes its last argument (the temporary output).
  const calls: string[][] = [];
  const run = async (_bin: string, args: string[]) => {
    calls.push(args);
    writeFileSync(args.at(-1)!, args.includes('-frames:v') ? jpg('poster') : mp4('out'));
    return 0;
  };
  const before = aliveVersion(look);
  const done = await postProcessLoop(look, 'idle', { ffmpeg: 'ffmpeg', run });
  assert.deepEqual(done, { ffmpeg: true, faststart: true, small: true, poster: true });
  assert.ok(calls[0].includes('+faststart') && calls[0].includes('-an'), 'faststart, silent');
  assert.ok(calls[1].includes('scale=256:-2'));
  assert.ok(calls[2].includes('-frames:v'));
  const files = readdirSync(join(look, 'alive')).sort();
  assert.deepEqual(files, ['idle-256.mp4', 'idle-happy.mp4', 'idle.jpg', 'idle.mp4'], 'no temporary files left');
  const m = readAliveManifest(look);
  assert.equal(m.loops.idle.small, 'idle-256.mp4');
  assert.equal(m.loops.idle.poster, 'idle.jpg');
  assert.ok(m.version > before, 'the entry was updated');
  const v = aliveAssets(look, { custom: true, adultOk: false, iconTag: 'x' });
  assert.equal(v.loops.idle.small, `/sara/alive/idle-256.mp4?v=${m.version}`);
  assert.equal(v.loops.idle.poster, `/sara/alive/idle.jpg?v=${m.version}`);

  // A failing FFmpeg: nothing half-made is left, the loop stays as it was.
  const fail = await postProcessLoop(look, 'idle-happy', { ffmpeg: 'ffmpeg', run: async (_b, args) => (writeFileSync(args.at(-1)!, 'half'), 1) });
  assert.deepEqual(fail, { ffmpeg: true, faststart: false, small: false, poster: false });
  assert.ok(!readdirSync(join(look, 'alive')).some((f) => f.includes('.part-')));
});

test('backups include her loops (the current look and the closet\'s)', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const look = new LookBuilder({ dataDir: dir, key: async () => undefined });
  lookFolder(look.dir, 'a');
  const a = look.save('A');
  addLoop(look.dir, 'idle');
  look.importFiles({ 'sara-portrait.jpg': jpg('b') });
  const out = join(dir, 'backups', 'b.tar.gz');
  createBackup(dir, out);
  const paths = inspectBackup(out).entries.map((e) => e.path);
  assert.ok(paths.includes(`looks/${a.id}/alive/idle.mp4`), 'the closet look\'s loop');
  assert.ok(paths.includes(`looks/${a.id}/alive.json`));
  assert.ok(paths.includes('look/alive.json'), 'the current look\'s manifest');
});
