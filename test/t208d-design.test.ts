// T208 D item 26: the design system per project. Checked values, tokens as CSS, JSON and a module,
// a preview page with no scripts, colours from a screenshot (a generated PNG) and from the brief's
// references, and the short text her prompt gets. Invented owner: Alex.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { encodePngRgba } from '../src/app-icon.ts';
import { addBriefItem } from '../src/project-brief.ts';
import { contrast, designFromPicture, designFromReferences, designOrDefault, designText, paletteFromPicture, previewHtml, saveDesign, tokensCss, writeDesignFiles } from '../src/platform/design.ts';
import { platformSection } from '../src/platform/prompt.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';

function setup(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-12-03T15:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const pid = app.planner!.projectId('Garden app')!;
  app.planner!.updateProject(pid, { workspace: 'garden' });
  const p = app.planner!.projects().find((x) => x.id === pid)!;
  return { app, dir, pid, p, ws: join(dir, 'workspaces', 'garden') };
}

/** A 60 x 40 picture: white background, a green bar, a red block and black text-like pixels. */
function picture(): Buffer {
  const w = 60;
  const h = 40;
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let c = [255, 255, 255];
      if (y < 8) c = [34, 139, 34];
      else if (x > 44 && y > 28) c = [200, 30, 40];
      else if (y > 14 && y < 18 && x > 5 && x < 40) c = [20, 20, 20];
      px.set([...c, 255], i);
    }
  return encodePngRgba({ w, h, px });
}

test('t208d design: defaults until saved; colours, fonts and sizes are checked', (t) => {
  const { app, pid } = setup(t);
  assert.equal(designOrDefault(app, pid).saved, false);
  const d = saveDesign(app, pid, { colors: { primary: '#2E7D32' }, fonts: { heading: 'Inter, sans-serif' }, type: { base: 17 }, radius: { medium: 10 }, components: [{ name: 'button', notes: 'rounded, bold label' }] });
  assert.deepEqual([d.colors.primary, d.fonts.heading, d.type.base, d.radius.medium, d.components[0].name], ['#2e7d32', 'Inter, sans-serif', 17, 10, 'button']);
  assert.equal(designOrDefault(app, pid).saved, true);
  assert.throws(() => saveDesign(app, pid, { colors: { primary: 'green' } }), /colour code/);
  assert.throws(() => saveDesign(app, pid, { colors: { sparkle: '#ffffff' } }), /Unknown colour/);
  assert.throws(() => saveDesign(app, pid, { fonts: { body: 'x; } body { display:none' } }), /font is a name/);
  assert.throws(() => saveDesign(app, pid, { type: { base: 90 } }));
  assert.ok(contrast('#000000', '#ffffff') > 20);
});

test('t208d design: token files for web, phone and desktop; the preview runs nothing', (t) => {
  const { app, pid, p, ws } = setup(t);
  saveDesign(app, pid, { colors: { primary: '#2e7d32', background: '#fafafa' } });
  const css = tokensCss(designOrDefault(app, pid));
  assert.match(css, /--color-primary: #2e7d32;/);
  assert.match(css, /--radius-medium: \d+px;/);
  const files = writeDesignFiles(app, p);
  assert.deepEqual(files, ['design/tokens.css', 'design/tokens.json', 'design/tokens.js', 'design/preview.html']);
  assert.equal(JSON.parse(readFileSync(join(ws, 'design', 'tokens.json'), 'utf8')).color.primary, '#2e7d32');
  assert.match(readFileSync(join(ws, 'design', 'tokens.js'), 'utf8'), /export const tokens = /);
  const html = previewHtml(designOrDefault(app, pid), '<Garden> & "co"');
  assert.ok(!/<script/i.test(html), 'no scripts');
  assert.ok(html.includes('&lt;Garden&gt; &amp; &quot;co&quot;'), 'the name is escaped');
  assert.match(designText(designOrDefault(app, pid), true), /design\/tokens\.css/);
});

test('t208d design: a palette from a screenshot and from the brief’s references', (t) => {
  const { app, pid, p, ws } = setup(t);
  const pal = paletteFromPicture(picture());
  assert.equal(pal.background, '#ffffff');
  assert.ok(pal.primary && contrast(pal.primary, '#228b22') < 1.3, `green first: ${pal.primary}`);
  assert.ok(pal.text && contrast(pal.text, '#ffffff') >= 4.5);
  assert.throws(() => paletteFromPicture(Buffer.from('not a picture')), /PNG or JPEG/);
  assert.equal(designFromPicture(app, pid, picture()).source, 'image');
  // References: a colour code in a note wins for the primary; a workspace picture gives the rest.
  assert.throws(() => designFromReferences(app, p), /no references/);
  mkdirSync(ws, { recursive: true });
  writeFileSync(join(ws, 'shot.png'), picture());
  addBriefItem(app, pid, 'references', { kind: 'image', path: 'shot.png', note: 'Alex likes this' }, 'owner');
  addBriefItem(app, pid, 'references', { kind: 'link', url: 'https://example.com', note: 'brand colour #ff6600' }, 'owner');
  const r = designFromReferences(app, p);
  assert.equal(r.design.source, 'references');
  assert.equal(r.design.colors.primary, '#ff6600');
  assert.equal(r.design.colors.background, '#ffffff');
  assert.equal(r.used.length, 2);
});

test('t208d design: her prompt gets the design, secret names and tables, in the owner’s project chats only', (t) => {
  const { app, pid } = setup(t);
  assert.equal(platformSection(app, { projectId: pid, partner: null } as never), undefined, 'nothing set: nothing said');
  saveDesign(app, pid, { colors: { primary: '#2e7d32' } });
  const s = platformSection(app, { projectId: pid, partner: null } as never)!;
  assert.match(s, /primary #2e7d32/);
  assert.ok(s.length <= 900);
  assert.equal(platformSection(app, { projectId: pid, partner: null } as never, { othersLine: true }), undefined);
  assert.equal(platformSection(app, { projectId: pid, partner: null } as never, { outside: true }), undefined);
  assert.equal(platformSection(app, { projectId: pid, partner: 'p1' } as never), undefined);
  assert.equal(platformSection(Object.assign(Object.create(app), { member: { id: 2 } }), { projectId: pid, partner: null } as never), undefined);
  assert.equal(platformSection(Object.assign(Object.create(app), { demo: true }), { projectId: pid, partner: null } as never), undefined);
});
