// T212 group A item C3: "where is X used" and "what breaks if I change Y", from the real code map on a
// small temp project, with a stand-in language server and a stand-in tree-sitter (the real ones are not
// needed for the test). Her code_impact tool and the route (owner only). Invented owner: Alex.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CodeMaps } from '../src/codemap/index.ts';
import { parseTags, treeSitterDeps, treeSitterTags } from '../src/codemap/tree-sitter.ts';
import { impactDeps, impactOf, impactText } from '../src/devloop/impact.ts';
import { DevError } from '../src/devloop/store.ts';
import { createDevLoopTools } from '../src/tools/devloop.ts';
import type { ToolContext } from '../src/tools/types.ts';

function project(t: { after: (fn: () => void) => void }) {
  const dir = mkdtempSync(join(tmpdir(), 't212a-impact-'));
  const ws = join(dir, 'ws');
  mkdirSync(join(ws, 'src'), { recursive: true });
  mkdirSync(join(ws, 'test'), { recursive: true });
  writeFileSync(join(ws, 'src', 'cart.ts'), ['export function addToCart(cart: string[], item: string): string[] {', '  return [...cart, item];', '}', ''].join('\n'));
  writeFileSync(join(ws, 'src', 'shop.ts'), ["import { addToCart } from './cart.ts';", '', 'export function buy(item: string) {', '  // addToCart is called below', '  return addToCart([], item);', '}', ''].join('\n'));
  writeFileSync(join(ws, 'src', 'page.ts'), ["import { buy } from './shop.ts';", '', "export const page = () => buy('tea');", ''].join('\n'));
  writeFileSync(join(ws, 'test', 'cart.test.ts'), ["import { addToCart } from '../src/cart.ts';", '', "addToCart([], 'x');", ''].join('\n'));
  writeFileSync(join(ws, 'src', 'other.ts'), ['export const unrelated = 1;', ''].join('\n'));
  const maps = new CodeMaps({ cacheDir: join(dir, 'cache') });
  maps.get(ws).refreshAll();
  t.after(() => {
    maps.close();
    delete treeSitterDeps.bin;
    delete treeSitterDeps.run;
    rmSync(dir, { recursive: true, force: true });
  });
  return { ws, maps };
}

test('C3 code map: where a name is defined and used, the files that may break, the tests to run, and a plain risk', async (t) => {
  const { ws, maps } = project(t);
  treeSitterDeps.bin = () => undefined;
  const x = await impactOf({ codemap: maps } as never, ws, 'addToCart');
  assert.equal(x.engine, 'code map');
  assert.deepEqual(x.defs.map((d) => [d.path, d.line, d.exported]), [['src/cart.ts', 1, true]]);
  assert.ok(x.files.includes('src/shop.ts') && x.files.includes('test/cart.test.ts'));
  assert.deepEqual(x.indirect, ['src/page.ts'], 'page.ts imports shop.ts, which uses it');
  assert.deepEqual(x.tests, ['test/cart.test.ts']);
  assert.equal(x.risk, 'medium');
  assert.match(x.why, /exported/);
  const text = impactText(x);
  assert.match(text, /Risk of a change: medium/);
  assert.match(text, /src\/cart\.ts:1/);
  const none = await impactOf({ codemap: maps } as never, ws, 'nothingLikeThis');
  assert.equal(none.risk, 'none');
  await assert.rejects(impactOf({ codemap: maps } as never, ws, 'not a name!'), DevError);
  await assert.rejects(impactOf({} as never, ws, 'addToCart'), /code map is not available/);
});

test('C3 tree-sitter: the tags output is read, and a word in a comment no longer counts as a use', async (t) => {
  const { ws, maps } = project(t);
  const tags = parseTags(['src/shop.ts', '    addToCart  | call  ref  (4, 9) - (4, 18) `return addToCart([], item);`', '    buy        | function  def  (2, 16) - (2, 19) `export function buy(item: string) {`', 'src/cart.ts', '    addToCart  | function  def  (0, 16) - (0, 25) `export function addToCart(`'].join('\n'));
  assert.deepEqual(tags.get('src/shop.ts'), [{ name: 'addToCart', kind: 'call', def: false, line: 5 }, { name: 'buy', kind: 'function', def: true, line: 3 }]);
  const before = await (async () => {
    treeSitterDeps.bin = () => undefined;
    return impactOf({ codemap: maps } as never, ws, 'addToCart');
  })();
  assert.ok(before.uses.some((u) => u.path === 'src/shop.ts' && u.line === 4), 'the plain map counts the comment');
  const asked: string[][] = [];
  treeSitterDeps.bin = () => 'tree-sitter';
  treeSitterDeps.run = async (_bin, _cwd, files) => {
    asked.push(files);
    const out: string[] = [];
    if (files.includes('src/shop.ts')) out.push('src/shop.ts', '    addToCart  | call  ref  (4, 9)');
    if (files.includes('test/cart.test.ts')) out.push('test/cart.test.ts', '    addToCart  | call  ref  (2, 0)');
    if (files.includes('src/cart.ts')) out.push('src/cart.ts', '    addToCart  | function  def  (0, 16)');
    return out.join('\n');
  };
  const x = await impactOf({ codemap: maps } as never, ws, 'addToCart');
  assert.equal(x.engine, 'tree-sitter');
  assert.ok(!x.uses.some((u) => u.path === 'src/shop.ts' && u.line === 4), 'the comment is gone');
  assert.ok(x.uses.some((u) => u.path === 'src/shop.ts' && u.line === 5));
  assert.ok(asked.length >= 1);
  assert.equal(await treeSitterTags(ws, []), undefined);
});

test('C3 language server: its references win when it answers; a slow one falls back to the map', async (t) => {
  const { ws, maps } = project(t);
  treeSitterDeps.bin = () => undefined;
  const calls: unknown[][] = [];
  const lsp = {
    references: async (...a: unknown[]) => {
      calls.push(a);
      return [{ path: 'src/cart.ts', line: 1 }, { path: 'src/shop.ts', line: 5 }, { path: '(outside)', line: 1 }];
    },
  };
  const x = await impactOf({ codemap: maps, lsp } as never, ws, 'addToCart');
  assert.equal(x.engine, 'lsp');
  assert.deepEqual(x.uses.map((u) => [u.path, u.line]), [['src/shop.ts', 5]], 'the definition and outside paths are left out');
  assert.deepEqual(calls[0].slice(1), ['src/cart.ts', 1, 17], 'asked at the name in the definition (1-based)');
  const saved = impactDeps.lspTimeoutMs;
  impactDeps.lspTimeoutMs = 30;
  t.after(() => void (impactDeps.lspTimeoutMs = saved));
  const slow = { references: () => new Promise(() => undefined) };
  assert.equal((await impactOf({ codemap: maps, lsp: slow } as never, ws, 'addToCart')).engine, 'code map');
});

test('C3 tool: code_impact answers in plain words from the chat workspace', async (t) => {
  const { ws, maps } = project(t);
  treeSitterDeps.bin = () => undefined;
  const tool = createDevLoopTools(() => ({ codemap: maps }) as never).find((x) => x.spec.name === 'code_impact')!;
  const out = String(await tool.run({ symbol: 'addToCart' }, { workspaceDir: ws } as unknown as ToolContext));
  assert.match(out, /^addToCart: \d+ uses? in 2 files/);
  assert.match(out, /test\/cart\.test\.ts/);
  await assert.rejects(tool.run({ symbol: '1+1' }, { workspaceDir: ws } as unknown as ToolContext), /Give a function/);
});
