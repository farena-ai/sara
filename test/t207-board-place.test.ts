// T207 (owner, 2026-12-02): the Kanban board has its own place in the sidebar, right under Calendar,
// pinned on new devices and pinned once on devices that saved their pins before it existed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = join(import.meta.dirname, '..');
const web = (f: string) => readFileSync(join(ROOT, 'web', f), 'utf8');

async function navModule() {
  const stub = 'const t = (s) => s;';
  const src = web('nav.js').replace(/^import \{[^}]*\} from '\.\/naming\.js';$/m, stub).replace(/from '\.\/(icons|features|ui-level)\.js';/g, (_m, f) => `from '${pathToFileURL(join(ROOT, 'web', `${f}.js`)).href}';`);
  return import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`);
}

test('T207.1 the Board is a place right under Calendar, pinned by default', async () => {
  const nav = await navModule();
  assert.deepEqual(nav.DESTS.slice(0, 4), ['today', 'planner', 'calendar', 'board']);
  assert.deepEqual(nav.DEFAULT_PINS.slice(0, 4), ['today', 'planner', 'calendar', 'board']);
  assert.deepEqual(nav.PIN_ONCE, ['calendar', 'board', 'projects']); // T209 D: Projects too
});

test('T207.2 a device with saved pins gets the Board once; unpinning it afterwards sticks', async () => {
  const nav = await navModule();
  assert.deepEqual(nav.withNewPins('["today","calendar","library"]', null, 'board'), { pins: ['today', 'calendar', 'board', 'library'], changed: true });
  assert.deepEqual(nav.withNewPins('["today","calendar","library"]', '1', 'board'), { pins: ['today', 'calendar', 'library'], changed: false });
  assert.deepEqual(nav.withNewPins(null, null, 'board'), { pins: nav.DEFAULT_PINS, changed: false });
});

test('T207.3 the sidebar button, its shortcut and its opener (the Planner on its Board tab)', () => {
  const html = web('index.html');
  const cal = html.indexOf('data-dest="calendar"');
  const board = html.indexOf('data-dest="board"');
  assert.ok(cal > 0 && board > cal && board < html.indexOf('data-dest="errands"'), 'right under Calendar');
  assert.match(html, /id="open-board"[^>]*>.*data-icon="board".*<span>Board<\/span>/);
  const app = web('app.js');
  assert.match(app, /async function openBoard\(\) \{\n {2}rememberView\('board'\);\n {2}await openPlanner\(\);/);
  assert.match(app, /KeyK: \(\) => \$\('#open-board'\)\.click\(\)/);
  assert.match(app, /board: \(\) => \$\('#open-board'\)\.click\(\)/, '#view=board opens it');
  assert.match(web('icons.js'), /\n {2}board: '<rect/);
});
