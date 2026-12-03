// T208 group B: show me options first (takes by rules and by a fake model, SVG cleaned, Again, Mix,
// Pick into the brief) and the reference board (links read by a fake page reader, pictures by a fake
// picture reader, what is liked noted by a fake model). Invented owner: Alex.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { getBrief, updateBrief } from '../src/project-brief.ts';
import { cleanSvg, makeOptions, mixOptions, optionSets, pickOption, rulesMix, rulesTakes, takePicture } from '../src/project-options.ts';
import { planDeps } from '../src/project-plan.ts';
import { addReference, dropProjectDirection, lookAtReference, pictureFile, refDeps, referencesText } from '../src/project-references.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

const NOW = '2026-12-03T15:00:00.000Z';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date(NOW) });
  planDeps.model = null;
  t.after(() => {
    planDeps.model = undefined;
    refDeps.page = undefined;
    refDeps.picture = undefined;
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Recipe app')!;
  updateBrief(app, pid, { kind: 'web', goal: 'Save and share recipes', audience: 'home cooks', mustHave: ['Save a recipe', 'Search', 'Share'] }, 'owner');
  return { app, pid, dir };
}

test('T208b cleanSvg: drawing stays; scripts, handlers, foreign content and outside links go', () => {
  const bad = 'Here: <svg viewBox="0 0 10 10"><script>alert(1)</script><rect onclick="x()" width="5" height="5" fill="#ff0000"/><a href="https://evil.example/"><text>hi</text></a><image href="http://x/y.png"/><use href="#ok"/><foreignObject><div>x</div></foreignObject><rect style="fill:url(https://x/y)"/></svg> done';
  const s = cleanSvg(bad)!;
  assert.match(s, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 10 10">/);
  assert.doesNotMatch(s, /script|onclick|evil|http:\/\/x|foreignObject|<div/);
  assert.match(s, /<use href="#ok"\/>/, 'inner links stay');
  assert.match(s, /fill="#ff0000"/);
  assert.equal(cleanSvg('no svg here'), undefined);
  assert.equal(cleanSvg(`<svg>${'x'.repeat(70_000)}</svg>`), undefined, 'too big');
});

test('T208b takes by rules: three for each kind, pictures as clean SVG with the brief in them', (t) => {
  const { app, pid } = setup(t);
  const b = getBrief(app, pid);
  for (const kind of ['screens', 'outline', 'paragraph', 'style'] as const) {
    const takes = rulesTakes(kind, b, 'Recipe app', 'the home screen');
    assert.deepEqual(takes.map((x) => x.id), ['a', 'b', 'c'], kind);
    for (const x of takes) assert.ok(x.title && x.summary && x.body, kind);
    if (kind === 'screens' || kind === 'style') for (const x of takes) assert.equal(cleanSvg(x.body), x.body, `${kind} ${x.id} is already clean`);
  }
  assert.match(rulesTakes('screens', b, 'Recipe app', '')[0].body, /Save a recipe/);
  assert.match(rulesTakes('outline', b, 'Recipe app', '')[2].body, /Who is it for\? \(home cooks\)/);
  assert.match(rulesTakes('style', b, 'Recipe app', 'icons')[0].prompt!, /^Icons and pictures for icons: calm blues/);
  assert.equal(rulesTakes('paragraph', b, 'Recipe app', '', 2).length, 2);
});

test('T208b options: her model makes the takes (cleaned); Again avoids the last ones; a bad answer falls back to the rules', async (t) => {
  const { app, pid } = setup(t);
  let seen = '';
  planDeps.model = async (_a, system, prompt) => {
    seen = `${system}\n${prompt}`;
    return JSON.stringify({ takes: [
      { title: 'Big photos', summary: 'Photo first.', body: '<svg viewBox="0 0 360 640"><rect width="360" height="300" fill="#334455"/><script>x</script></svg>' },
      { title: 'Compact list', summary: 'Dense.', body: '<svg viewBox="0 0 360 640"><rect width="360" height="40" fill="#aa0000"/></svg>' },
      { title: 'Broken', summary: 'No svg', body: 'just words' },
    ] });
  };
  const set = await makeOptions(app, pid, { kind: 'screens', ask: 'the home screen' });
  assert.match(seen, /rough screen mockups/);
  assert.match(seen, /WHAT THE TAKES ARE FOR: the home screen/);
  assert.deepEqual([set.source, set.how, set.takes.map((x) => x.title)], ['her', 'new', ['Big photos', 'Compact list']]);
  assert.doesNotMatch(set.takes[0].body, /script/);
  assert.equal(takePicture(app, pid, set.id, 'a'), set.takes[0].body);
  assert.equal(takePicture(app, pid, set.id, 'c'), undefined);
  const again = await makeOptions(app, pid, { kind: undefined, again: set.id });
  assert.match(seen, /different from these earlier takes: "Big photos" \(Photo first\.\); "Compact list"/);
  assert.deepEqual([again.how, again.parent, again.kind, again.ask], ['again', set.id, 'screens', 'the home screen']);
  planDeps.model = async () => '{"takes":[{"title":"only one","summary":"","body":"x"}]}';
  const fallback = await makeOptions(app, pid, { kind: 'outline' });
  assert.deepEqual([fallback.source, fallback.takes.length], ['rules', 3]);
  await assert.rejects(makeOptions(app, pid, { kind: 'video' }), /kind is one of/);
  await assert.rejects(makeOptions(app, pid, { kind: undefined, again: 999 }), /No such set/);
  assert.equal(optionSets(app, pid).length, 3);
});

test('T208b mix and pick: "this layout with that colour"; the pick lands in the brief as a decision and a reference', async (t) => {
  const { app, pid } = setup(t);
  const set = await makeOptions(app, pid, { kind: 'screens', ask: 'home' });
  assert.equal(set.source, 'rules');
  const mixed = rulesMix(set.takes[0], set.takes[2], 'screens', '');
  assert.match(mixed.summary, /The list with a top bar layout with the cards on a grid colours/);
  assert.match(mixed.body, /#9c4221|#111111|#00a676|#ffffff/);
  assert.doesNotMatch(mixed.body, /#1f4e79/, 'the first take\'s colours are replaced');
  const m = await mixOptions(app, pid, set.id, { takes: ['a', 'c'], how: 'this layout with that colour' });
  assert.deepEqual([m.how, m.parent, m.takes.length, m.takes[0].summary], ['mix', set.id, 1, 'this layout with that colour']);
  await assert.rejects(mixOptions(app, pid, set.id, { takes: ['a', 'a'] }), /two different/);
  planDeps.model = async () => '{"takes":[{"title":"Mixed","summary":"Grid in blue","body":"<svg viewBox=\\"0 0 1 1\\"><rect width=\\"1\\" height=\\"1\\"/></svg>"}]}';
  const m2 = await mixOptions(app, pid, set.id, { takes: ['b', 'a'] });
  assert.deepEqual([m2.source, m2.takes[0].title], ['her', 'Mixed']);
  const r = pickOption(app, pid, set.id, 'b', 'Easier to scan', 'owner');
  assert.equal(r.set.status, 'picked');
  assert.deepEqual(r.set.pick, { take: 'b', note: 'Easier to scan', decision: 'd1', reference: 'ref2' });
  const b = getBrief(app, pid);
  assert.match(b.decisions[0].what, /^Picked "Side menu and detail" for the screens \(home\)$/);
  assert.equal(b.decisions[0].why, 'Easier to scan');
  assert.deepEqual([b.references[0].kind, b.references[0].path], ['image', `options:${set.id}/b`]);
  assert.throws(() => pickOption(app, pid, set.id, 'z', '', 'owner'), /No such take/);
  // Text kinds pick as a file reference with their summary as liked.
  const para = await makeOptions(app, pid, { kind: 'paragraph' });
  const p2 = pickOption(app, pid, para.id, 'b', '', 'her');
  assert.deepEqual([p2.reference.kind, p2.reference.likes], ['file', ['Friendly, speaks to the reader.']]);
  assert.equal(p2.decision.why, 'Friendly, speaks to the reader.');
});

test('T208b reference board: a link is read by the page reader and what is liked is noted by her; pictures are kept and read; unreadable ones say so', async (t) => {
  const { app, pid, dir } = setup(t);
  const link = addReference(app, pid, { url: 'https://example.com/app', note: 'Love the calm look' }, 'owner');
  assert.deepEqual([link.kind, link.id], ['link', 'ref1']);
  let asked = '';
  refDeps.page = async (url) => (url === 'https://example.com/app' ? { title: 'Example', text: 'A calm page with big type.' } : undefined);
  const noModel = await lookAtReference(app, pid, link.id);
  assert.deepEqual([noModel.looked, noModel.why], [false, 'no-model']);
  planDeps.model = async (_a, _s, prompt) => {
    asked = prompt;
    return '{"likes":["layout: lots of white space","colours: soft blue","tone: calm"]}';
  };
  const r = await lookAtReference(app, pid, link.id);
  assert.equal(r.looked, true);
  assert.deepEqual(r.item.likes, ['layout: lots of white space', 'colours: soft blue', 'tone: calm']);
  assert.match(asked, /THE OWNER'S NOTE: Love the calm look/);
  assert.match(asked, /Page "Example":\nA calm page with big type\./);
  assert.equal(getBrief(app, pid).references[0].likes!.length, 3);
  const hist = app.store.db.prepare("SELECT by FROM project_brief_history WHERE field = 'references.ref1' ORDER BY id DESC LIMIT 1").get() as { by: string };
  assert.equal(hist.by, 'her');
  // A dropped picture.
  const pic = addReference(app, pid, { name: 'Screen Shot.PNG', data: `data:image/png;base64,${PNG}`, note: 'this layout' }, 'owner');
  assert.equal(pic.kind, 'image');
  assert.match(pic.path!, /^refs:[a-z0-9]+-screen-shot\.png$/);
  const f = pictureFile(app, pid, pic.path!.slice(5))!;
  assert.equal(f.type, 'image/png');
  assert.equal(pictureFile(app, pid, '../secret.png'), undefined);
  refDeps.picture = async (_a, img) => (img.mime === 'image/png' && img.data === PNG ? 'A grid of cards on white.' : undefined);
  const rp = await lookAtReference(app, pid, pic.id);
  assert.equal(rp.looked, true);
  assert.match(asked, /Picture:\nA grid of cards on white\./);
  assert.throws(() => addReference(app, pid, { name: 'x.exe', data: PNG }, 'owner'), /PNG, JPEG/);
  assert.throws(() => addReference(app, pid, { path: '<script>' }, 'owner'), /not one the board can show/);
  // Unreadable.
  const gone = addReference(app, pid, { url: 'https://example.com/private' }, 'owner');
  assert.deepEqual((await lookAtReference(app, pid, gone.id)).why, 'unreadable');
  await assert.rejects(lookAtReference(app, pid, 'ref99'), /No such reference/);
  assert.match(referencesText(app, pid), /^Reference board of Recipe app:\n- ref1 link https:\/\/example\.com\/app "Love the calm look"\n  liked: layout: lots of white space; colours: soft blue; tone: calm/);
  // Deleting the project's direction data removes the dropped pictures.
  dropProjectDirection(app, pid);
  assert.equal(existsSync(join(dir, 'project-refs', String(pid))), false);
});
