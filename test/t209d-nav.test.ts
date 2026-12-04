// T209 D: the main screen. The sidebar's sections, All places (the launcher), Projects, + New's menu and
// the Simple or Expert switch: the lists as values (web/nav.js, web/main-nav.js), the markup and wiring.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers.ts';
import { navModule } from './web-nav.ts';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const web = (f: string) => readFileSync(join(ROOT, 'web', f), 'utf8');
const html = web('index.html');

test('T209D sections: every place belongs to one section; the default pins fill Plan, Make and Life', async () => {
  const nav = await navModule();
  assert.deepEqual(nav.SECTIONS.map((s: Any) => s.id), ['plan', 'make', 'life', 'chat']);
  const all = nav.SECTIONS.flatMap((s: Any) => nav.placesOf(s.id));
  assert.deepEqual([...all].sort(), [...nav.DESTS].sort(), 'each place once, in a section');
  assert.equal(new Set(all).size, all.length);
  assert.deepEqual(nav.placesOf('plan'), ['today', 'planner', 'calendar', 'board', 'errands', 'goals', 'habits']);
  assert.deepEqual(nav.placesOf('make'), ['projects', 'create', 'library', 'team', 'findings', 'evals', 'addons', /* T212 D, E: feature places after Create */ 'av', 'images', /* T212 K: after Projects */ 'runs']);
  assert.equal(nav.sectionOf('msgs'), 'chat');
  // A feature's new place goes where the place it follows goes; an unknown one is Life.
  assert.equal(nav.sectionOf('newthing', [{ id: 'newthing', after: 'board' }]), 'plan');
  assert.equal(nav.sectionOf('loop', [{ id: 'loop', after: 'loop' }]), 'life', 'a loop never hangs');
  assert.equal(nav.sectionOf('nowhere', []), 'life');
  for (const sec of ['plan', 'make', 'life']) assert.ok(nav.DEFAULT_PINS.some((d: string) => nav.sectionOf(d) === sec), `${sec} starts with a pinned place`);
  assert.ok(nav.PIN_ONCE.includes('projects'), 'devices with saved pins get Projects once');
  assert.deepEqual(nav.withNewPins('["today","library"]', null, 'projects'), { pins: ['today', 'projects', 'library'], changed: true });
});

test('T209D folding and the launcher filter: saved folds are checked, words match without accents or case', async () => {
  const nav = await navModule();
  assert.deepEqual(nav.foldedFrom('["life","plan","bogus"]'), ['plan', 'life'], 'known sections only, in order');
  assert.deepEqual(nav.foldedFrom('not json'), []);
  assert.deepEqual(nav.foldedFrom(null), []);
  assert.equal(nav.fits('cal', 'Calendar: everything coming up'), true);
  assert.equal(nav.fits('CAFE menu', 'Café Menu'), true);
  assert.equal(nav.fits('read later', 'Read later: links you saved'), true);
  assert.equal(nav.fits('read now', 'Read later'), false, 'every word must be there');
  assert.equal(nav.fits('', 'anything'), true);
  assert.equal(nav.lineOf('Today', 'Today (Alt+T)'), '', 'no line that only repeats the name');
  assert.equal(nav.lineOf('Board', 'Board: your to-dos as cards in columns (Alt+K)'), 'Your to-dos as cards in columns');
  assert.equal(nav.lineOf('Memory', 'What she remembers (Alt+M)'), 'What she remembers');
});

test('T209D markup: sections, All places with its search, Projects, + New with its menu, the switch', () => {
  for (const sec of ['plan', 'make', 'life']) {
    assert.match(html, new RegExp(`<section class="side-sec" data-sec="${sec}"><h3 class="side-sec-head"><button id="side-sec-${sec}-h" type="button" class="side-sec-btn" aria-expanded="true" aria-controls="side-sec-${sec}"`), sec);
    assert.ok(html.includes(`<div id="side-sec-${sec}" class="side-sec-list"></div>`), sec);
  }
  assert.match(html, /<div id="side-chat" class="side-sec side-sec-chat" data-sec="chat">/);
  assert.ok(html.indexOf('id="side-chat"') < html.indexOf('<nav id="conversations">'), 'Chat sits right above the conversations');
  // The sections live in #side-pinned, so pins and tours work as before.
  const pinned = html.slice(html.indexOf('<div id="side-pinned"'), html.indexOf('id="side-more"'));
  for (const sec of ['plan', 'make', 'life']) assert.ok(pinned.includes(`data-sec="${sec}"`), sec);
  assert.match(html, /id="side-more"[^>]*><i class="ic" data-icon="more"><\/i><span>All places<\/span>/);
  assert.match(html, /<input id="pl-q" type="search" placeholder="Find a place"[^>]*aria-label="Find a place"/);
  assert.match(html, /<div id="pl-found" class="pl-found"><\/div>/);
  assert.match(html, /<p id="pl-none" class="muted small side-more-note" hidden>/);
  assert.match(html, /<div class="side-dest" data-dest="projects"><button class="side-go" id="open-projects" type="button" title="Projects: [^"]+"><i class="ic" data-icon="project"><\/i><span>Projects<\/span>/);
  // Developer places are expert-only (and still the owner's only).
  for (const d of ['team', 'findings', 'evals']) assert.match(html, new RegExp(`data-dest="${d}" data-owner-only data-expert>`), d);
  // + New: the button keeps its id (Alt+N, tours); the arrow opens a menu of five.
  assert.match(html, /<div class="new-split" role="group" aria-label="Start something new"><button id="new-chat"[^>]*>\+ New<\/button><button id="new-menu-btn" type="button" class="new-more" aria-haspopup="menu" aria-expanded="false" aria-controls="new-menu"/);
  const menu = html.slice(html.indexOf('<div id="new-menu"'), html.indexOf('<div class="side-tools"'));
  assert.match(menu, /^<div id="new-menu" class="new-menu" role="menu"[^>]*hidden>/, 'not a .pop-menu: the app removes those on every click');
  assert.deepEqual([...menu.matchAll(/data-new="(\w+)"/g)].map((m) => m[1]), ['chat', 'project', 'group', 'offrecord', 'never']);
  assert.match(html, /<div class="side-tools" hidden>\s*<button id="new-project"/, 'the old buttons stay for the code that clicks them');
  // The switch: in the footer and Settings → You → Appearance (with its tip).
  assert.match(html, /<button id="level-btn" type="button" class="side-level" aria-pressed="false" title="[^"]+"><i class="ic" data-icon="sliders"><\/i><span id="level-word">Simple view<\/span><\/button>/);
  const ap = html.slice(html.indexOf('data-page="you-appearance"'), html.indexOf('data-page="you-day"'));
  assert.match(ap, /<select id="ap-level"><option value="simple">[^<]+<\/option><option value="expert">[^<]+<\/option><\/select>\s*<button type="button" class="tip" data-tip="[^"]{40,260}">\?<\/button>/);
  assert.match(html, /<select id="pe-default-view"><option value="app">Follow Simple or Expert for the whole app<\/option>/);
  // The stylesheet: before refresh.css and settings3.css, tokens only, no inline styles added.
  assert.ok(html.indexOf('href="/main-nav.css"') > 0 && html.indexOf('href="/main-nav.css"') < html.indexOf('href="/refresh.css"'));
  const css = web('main-nav.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b(?![\w-])/i, 'theme tokens only');
  assert.match(css, /html\[data-level="simple"\] \[data-expert\] \{ display: none !important; \}/);
});

test('T209D wiring: app.js, the drawer, Ctrl K, #view=projects and her tool result', () => {
  const app = web('app.js');
  assert.match(app, /import \{ initNav, placeRail, relabelNav, setMore, setPlaceSources \} from '\.\/nav\.js';/);
  assert.match(app, /import \{ getLevel as uiLevelNow, initLevel as initUiLevel, setLevel as setUiLevel \} from '\.\/ui-level\.js';/, 'prefixed: no clash in app.js');
  assert.match(app, /initMainNav\(\{ neverStored: \(\) => void newConversation\(null, true, true\), closeMenus: \(\) => closeMenus\(\) \}\);/);
  assert.match(app, /void initUiLevel\(\{ api, member: isMember \}\);/);
  assert.match(app, /if \(ev\.name === 'app_level' && ev\.status === 'ok'\) void initUiLevel/);
  assert.match(app, /projects: \(\) => \$\('#open-projects'\)\.click\(\),/);
  assert.match(app, /add\('level', 'sliders'/);
  assert.match(app, /n\.closest\('\[hidden\]:not\(#side-more-menu\):not\(\.side-tools\)'\)/, 'Ctrl K still offers New project, Off the record, Group');
  for (const id of ['journal', 'study', 'scan', 'apps', 'meetings', 'waiting']) assert.match(app, new RegExp(`\\{ id: '${id}', section: '\\w+', icon: '[\\w-]+', label: \\(\\) => t\\(`), id);
  const side = web('sidebar.js');
  assert.match(side, /'\.side-go:not\(#open-projects\), #brand-today, #new-chat, #new-offrecord, #new-project, #new-group, #new-menu \[data-new\],/, 'Projects keeps the drawer open; a menu choice closes it');
  // Shortcuts unchanged.
  assert.match(app, /KeyN: \(\) => \$\('#new-chat'\)\.click\(\)(,| \};)/);
});

test('T209D + New menu: Group chat only with two companions or more', async () => {
  const src = web('main-nav.js')
    .replace(/^import \{[^}]*\} from '\.\/naming\.js';$/m, 'const t = (s) => s;')
    .replace(/from '\.\/([\w-]+\.js)';/g, (_m, f: string) => `from '${pathToFileURL(join(ROOT, 'web', f)).href}';`);
  const m = await import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`);
  assert.deepEqual(m.newChoices({ group: () => false }), ['chat', 'project', 'offrecord', 'never']);
  assert.deepEqual(m.newChoices({ group: () => true }), ['chat', 'project', 'group', 'offrecord', 'never']);
});
