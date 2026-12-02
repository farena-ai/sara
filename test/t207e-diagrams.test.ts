// T207 item 8 (docs/DIAGRAMS.md): Mermaid diagrams in the chat and Library notes (vendored, MIT, loaded
// only when one is shown, strict, nothing fetched) and the architecture of a project drawn from its code map.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CodeMapStore } from '../src/codemap/store.ts';
import { architectureMermaid, createCodeDiagramTool } from '../src/creating/diagrams.ts';
import { FEATURES, featureViews } from '../src/features/index.ts';
import { ROOT, tempDir } from './helpers.ts';
import { hookWebIdentity, installFakeDom, settle } from './helpers/fake-dom.ts';

function workspace(t: { after: (fn: () => void) => void }): { dir: string; store: CodeMapStore } {
  const { dir, cleanup } = tempDir();
  const put = (p: string, s: string) => {
    mkdirSync(join(dir, p, '..'), { recursive: true });
    writeFileSync(join(dir, p), s);
  };
  put('src/server.ts', "import { route } from './routes/home.ts';\nimport { db } from './store/db.ts';\nexport const start = () => route(db);\n");
  put('src/routes/home.ts', "import { db } from '../store/db.ts';\nexport function route(x: unknown) { return [x, db]; }\n");
  put('src/routes/about.ts', "import { db } from '../store/db.ts';\nexport function about() { return db; }\n");
  put('src/store/db.ts', 'export const db = {};\n');
  put('web/app.js', "export const app = 1;\n");
  const store = new CodeMapStore(dir, ':memory:');
  store.refreshAll();
  t.after(() => {
    store.close();
    cleanup();
  });
  return { dir, store };
}

test('T207e diagrams: the architecture from the code map: folders as boxes, an arrow (with how many files) where one imports another', (t) => {
  const { store } = workspace(t);
  const whole = architectureMermaid(store, '', 2);
  assert.match(whole.code, /^flowchart LR\n/);
  assert.match(whole.code, /n_src_routes\[\["src\/routes\/ \(2\)"\]\]/, 'a folder box says how many files');
  assert.match(whole.code, /n_src_routes -->\|2\| n_src_store/, 'two route files import the store');
  assert.match(whole.code, /n_src -->\|1\| n_src_routes/, 'a file right in src/ is in the src box');
  assert.doesNotMatch(whole.code, /n_web_app_js -->/, 'no arrow where nothing imports');
  // One folder: its files.
  const routes = architectureMermaid(store, 'src/routes');
  assert.match(routes.code, /n_src_routes_home_ts\["home\.ts"\]/);
  assert.throws(() => architectureMermaid(store, 'nope'), /Nothing mapped under "nope"/);
});

test('T207e diagrams: code_diagram hands her a mermaid block to put in her reply as it is', async (t) => {
  const { dir, store } = workspace(t);
  const maps = { until: async () => ({ store, done: true }) } as never;
  const tool = createCodeDiagramTool(() => maps);
  assert.equal(tool.defaultPermission, 'auto');
  const out = await tool.run({ depth: 2 }, { workspaceDir: dir, signal: new AbortController().signal } as never);
  assert.match(out, /Put this in your reply as it is:\n\n```mermaid\nflowchart LR\n[\s\S]+\n```$/);
  assert.equal(createCodeDiagramTool(() => undefined).isAvailable!(), false);
});

test('T207e diagrams: Mermaid is vendored (MIT, pinned), loaded only on first use, never from the page itself', () => {
  const dir = join(ROOT, 'web', 'vendor', 'mermaid');
  assert.match(readFileSync(join(dir, 'LICENSE-mermaid.txt'), 'utf8'), /MIT License/);
  assert.match(readFileSync(join(dir, 'VERSIONS.json'), 'utf8'), /"mermaid": "\d+\.\d+\.\d+"/);
  assert.ok(statSync(join(dir, 'mermaid.min.js')).size > 1_000_000);
  assert.doesNotMatch(readFileSync(join(dir, 'mermaid.min.js'), 'utf8').slice(-400), /sourceMappingURL/, 'no source map pointer');
  const html = readFileSync(join(ROOT, 'web', 'index.html'), 'utf8');
  assert.doesNotMatch(html, /vendor\/mermaid/, 'not in the page');
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.dependencies, undefined, 'still no runtime npm dependencies');
});

test('T207e diagrams (run with a fake page): a ```mermaid block is marked, drawn as a picture with strict settings, its code folded away', async (t) => {
  hookWebIdentity();
  const urls: string[] = [];
  const calls: { config?: Record<string, unknown>; code?: string } = {};
  const fake = installFakeDom({ mermaid: { initialize: (c: Record<string, unknown>) => (calls.config = c), render: async (_id: string, code: string) => ((calls.code = code), { svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' }) } });
  const created = URL.createObjectURL;
  URL.createObjectURL = (() => (urls.push('blob:x'), 'blob:x')) as typeof URL.createObjectURL;
  t.after(() => {
    URL.createObjectURL = created;
    fake.restore();
  });
  // @ts-expect-error plain JS module shared with the browser
  const md = await import('../web/markdown.js');
  // @ts-expect-error plain JS module shared with the browser
  const dg = await import('../web/diagrams.js');
  const box = fake.document.createElement('div');
  box.append(md.toDom(md.parse('Here:\n```mermaid\nflowchart LR\n  A --> B\n```\n```js\nlet x;\n```'), fake.document));
  const blocks = box.querySelectorAll('.code-block');
  assert.equal(blocks[0].getAttribute('data-mermaid'), '1');
  assert.equal(blocks[1].getAttribute('data-mermaid'), null, 'other code stays code');
  dg.drawDiagrams(box);
  await settle(10);
  assert.equal(calls.code, 'flowchart LR\n  A --> B');
  assert.equal(calls.config?.securityLevel, 'strict');
  assert.equal(calls.config?.htmlLabels, false);
  const img = blocks[0].querySelector('img');
  assert.equal(img?.getAttribute('src') ?? (img as unknown as { src: string })?.src, 'blob:x', 'shown as a picture');
  assert.equal(blocks[0].querySelector('pre')?.hidden, true, 'the code folds away');
  // Library notes: the blocks in a passage's text.
  assert.deepEqual(dg.mermaidBlocks('Notes\n```mermaid\nmindmap\n  root\n```\nmore\n```mermaid\n```'), ['mindmap\n  root']);
});

test('T207e diagrams: Create is a place under More after the Board, with her tools listed on the registry', () => {
  const v = featureViews().find((x) => x.id === 'create')!;
  assert.deepEqual([v.after, v.pin ?? false, v.dialog], ['board', false, 'create']);
  const f = FEATURES.find((x) => x.id === 'creating')!;
  assert.ok(f.tools!.includes('code_diagram'));
  assert.deepEqual(f.memberRoutes, ['creative', 'thinking', 'writing-projects'], 'not Everything she made or batches');
});
