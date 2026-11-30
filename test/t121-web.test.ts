// T121 (web/doc-viewer.js): a workspace file from its chip. Pages run in the sandbox, PDFs use the
// browser's viewer, SVGs and pictures are still pages; only those kinds get Open.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { ROOT } from './helpers.ts';

async function load(name: string): Promise<Record<string, any>> {
  const stub = 'const t = (s, p = {}) => String(s);';
  const src = readFileSync(join(ROOT, 'web', name), 'utf8').replace(/^import \{[^}]*\} from '\.\/naming\.js';$/m, stub)
    .replace("from './chat-side.js';", `from '${pathToFileURL(join(ROOT, 'web', 'chat-side.js')).href}';`);
  return import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`);
}
const { canViewWs, frameSandbox, viewTarget } = await load('doc-viewer.js');

test('T121 viewer: a workspace page runs in the sandbox from the chat it was opened in; PDF, SVG and pictures', () => {
  const page = viewTarget({ type: 'ws', ws: 'main', path: 'site/my page.html', name: 'my page.html' }, 'c-1');
  assert.deepEqual(page, {
    kind: 'run',
    view: '/api/workspaces/main/view?path=site%2Fmy%20page.html&c=c-1',
    download: '/api/workspaces/main/view?path=site%2Fmy%20page.html&download=1',
    net: '/api/workspaces/main/net?path=site%2Fmy%20page.html',
  });
  assert.equal(frameSandbox(page.kind), 'allow-scripts');
  assert.equal(viewTarget({ type: 'ws', ws: 'w2', path: 'docs/a.pdf', name: 'a.pdf' }, null).kind, 'pdf');
  const svg = viewTarget({ type: 'ws', ws: 'main', path: 'logo.svg', name: 'logo.svg' }, null);
  assert.equal(svg.kind, 'still');
  assert.equal(svg.net, null);
  assert.equal(frameSandbox(svg.kind), '');
  for (const p of ['a.html', 'b.HTM', 'c.svg', 'd.pdf', 'e.png', 'f.jpeg', 'g.webp', 'h.gif']) assert.equal(canViewWs(p), true, p);
  for (const p of ['main.ts', 'README', 'x.exe', 'style.css']) assert.equal(canViewWs(p), false, p);
  // T145: Markdown and plain text open too, as still pages (no scripts, no internet).
  for (const p of ['docs/PLAN.md', 'todo.TXT']) assert.equal(canViewWs(p), true, p);
  const md = viewTarget({ type: 'ws', ws: 'main', path: 'docs/PLAN.md', name: 'PLAN.md' }, 'c-1');
  assert.equal(md.kind, 'still');
  assert.equal(md.net, null);
  assert.equal(frameSandbox(md.kind), '');
});
