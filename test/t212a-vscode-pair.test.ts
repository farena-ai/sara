// T212 group A item C15: pair mode in the VS Code add-on. The hunks (accept and reject per hunk) and
// the PairSession that answers her editor calls, with a stand-in host instead of VS Code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
type Hunk = { index: number; oldStart: number; oldLines: number; newStart: number; newLines: number; removed: string[]; added: string[] };
const H = require('../clients/vscode/hunks.js') as {
  diffHunks: (a: string, b: string) => Hunk[];
  applyChosen: (a: string, h: Hunk[], ok: Set<number> | number[]) => string;
  reviewSummary: (rel: string, h: Hunk[], ok: Set<number>) => { ok: boolean; output: string };
};
type Answer = { ok: boolean; output: string };
const Pair = require('../clients/vscode/pair.js') as { PairSession: new (host: unknown) => { handle: (ev: unknown) => Promise<Answer> } };

const before = 'one\ntwo\nthree\nfour\nfive\nsix\n';
const after = 'one\nTWO\nthree\nfour\nfive\nsix\nseven\n';

test('C15: an edit splits into hunks, and only the accepted hunks are applied', () => {
  const hunks = H.diffHunks(before, after);
  assert.equal(hunks.length, 2);
  assert.deepEqual([hunks[0].removed, hunks[0].added], [['two'], ['TWO']]);
  assert.deepEqual(hunks[1].added, ['seven']);
  assert.equal(H.applyChosen(before, hunks, [0, 1]), after);
  assert.equal(H.applyChosen(before, hunks, []), before);
  assert.equal(H.applyChosen(before, hunks, [1]), 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n');
  assert.equal(H.applyChosen(before, hunks, [0]), 'one\nTWO\nthree\nfour\nfive\nsix\n');
  // CRLF files stay CRLF.
  const crlf = before.replace(/\n/g, '\r\n');
  assert.equal(H.applyChosen(crlf, H.diffHunks(crlf, after.replace(/\n/g, '\r\n')), [0]), 'one\r\nTWO\r\nthree\r\nfour\r\nfive\r\nsix\r\n');
  assert.match(H.reviewSummary('a.txt', hunks, new Set([0])).output, /Applied 1 of 2 changes to a\.txt\. The owner rejected: change 2/);
  assert.equal(H.reviewSummary('a.txt', hunks, new Set()).ok, false);
});

function rig(decide: (hunks: Hunk[]) => number[], allow = true) {
  const root = mkdtempSync(join(tmpdir(), 't212a-pair-'));
  const shown: string[] = [];
  const ran: string[] = [];
  const reviews: { rel: string; created: boolean }[] = [];
  const host = {
    root,
    review: async (rel: string, _abs: string, _b: string, _a: string, hunks: Hunk[], created: boolean) => {
      reviews.push({ rel, created });
      return new Set(decide(hunks));
    },
    allowCommand: async () => allow,
    terminal: { write: (t: string) => shown.push(t) },
    run: async (command: string, _cwd: string, _ms: number, onOutput: (s: string) => void) => {
      ran.push(command);
      onOutput('built fine\n');
      return { code: 0, timedOut: false };
    },
  };
  return { root, shown, ran, reviews, pair: new Pair.PairSession(host), done: () => rmSync(root, { recursive: true, force: true }) };
}

test('C15: edit_file asks per hunk and writes only what the owner accepted', async () => {
  const r = rig((h) => [h[0].index]);
  try {
    writeFileSync(join(r.root, 'a.txt'), before);
    const a = await r.pair.handle({ name: 'edit_file', args: { path: 'a.txt', old_string: 'two\nthree\nfour\nfive\nsix\n', new_string: 'TWO\nthree\nfour\nfive\nsix\nseven\n' } });
    assert.equal(a.ok, true);
    assert.match(a.output, /Applied 1 of 2 changes to a\.txt/);
    assert.equal(readFileSync(join(r.root, 'a.txt'), 'utf8'), 'one\nTWO\nthree\nfour\nfive\nsix\n');
    assert.deepEqual(r.reviews, [{ rel: 'a.txt', created: false }]);
  } finally {
    r.done();
  }
});

test('C15: rejecting everything leaves the file as it was; a missed edit writes nothing', async () => {
  const r = rig(() => []);
  try {
    writeFileSync(join(r.root, 'a.txt'), before);
    const a = await r.pair.handle({ name: 'write_file', args: { path: 'a.txt', content: after } });
    assert.equal(a.ok, false);
    assert.match(a.output, /rejected every change/);
    assert.equal(readFileSync(join(r.root, 'a.txt'), 'utf8'), before);
    const miss = await r.pair.handle({ name: 'edit_file', args: { edits: [{ path: 'a.txt', old_string: 'one', new_string: '1' }, { path: 'a.txt', old_string: 'nope', new_string: 'x' }] } });
    assert.equal(miss.ok, false);
    assert.match(miss.output, /Edit 2 .*Nothing was changed/);
    assert.equal(r.reviews.length, 1);
  } finally {
    r.done();
  }
});

test('C15: a new file is reviewed as created; secrets and paths outside the folder are refused', async () => {
  const r = rig((h) => h.map((x) => x.index));
  try {
    const a = await r.pair.handle({ name: 'write_file', args: { path: 'src/new.js', content: 'export const x = 1;\n' } });
    assert.equal(a.ok, true);
    assert.equal(readFileSync(join(r.root, 'src', 'new.js'), 'utf8'), 'export const x = 1;\n');
    assert.deepEqual(r.reviews, [{ rel: 'src/new.js', created: true }]);
    for (const p of ['.env', '../outside.txt', 'keys/id_rsa']) {
      const x = await r.pair.handle({ name: 'write_file', args: { path: p, content: 'x' } });
      assert.equal(x.ok, false, p);
    }
    assert.equal(existsSync(join(r.root, '.env')), false);
    writeFileSync(join(r.root, '.env'), 'TOKEN=example');
    assert.equal((await r.pair.handle({ name: 'read_file', args: { path: '.env' } })).ok, false);
    assert.doesNotMatch((await r.pair.handle({ name: 'list_dir', args: {} })).output, /\.env/);
    assert.equal((await r.pair.handle({ name: 'web_fetch', args: {} })).ok, false);
  } finally {
    r.done();
  }
});

test('C15: read_file, list_dir and search read the folder', async () => {
  const r = rig(() => []);
  try {
    mkdirSync(join(r.root, 'src'));
    writeFileSync(join(r.root, 'src', 'cart.js'), 'function addToCart() {}\naddToCart();\n');
    assert.match((await r.pair.handle({ name: 'read_file', args: { path: 'src/cart.js' } })).output, /^1\| function addToCart/);
    assert.match((await r.pair.handle({ name: 'list_dir', args: { path: '.' } })).output, /src\//);
    const s = await r.pair.handle({ name: 'search', args: { pattern: 'addToCart' } });
    assert.match(s.output, /src\/cart\.js:1:/);
    assert.match(s.output, /src\/cart\.js:2:/);
  } finally {
    r.done();
  }
});

test('C15: her commands show in the read-only terminal; a declined command does not run', async () => {
  const r = rig(() => []);
  try {
    const ok = await r.pair.handle({ name: 'shell', args: { command: 'npm run build' }, approved: true });
    assert.equal(ok.ok, true);
    assert.match(ok.output, /exit code 0/);
    assert.match(ok.output, /built fine/);
    assert.deepEqual(r.ran, ['npm run build']);
    assert.ok(r.shown.some((t) => t.includes('$ npm run build')));
    assert.ok(r.shown.some((t) => t.includes('built fine')));
  } finally {
    r.done();
  }
  const no = rig(() => [], false);
  try {
    const x = await no.pair.handle({ name: 'shell', args: { command: 'rm -rf build' }, approved: false });
    assert.equal(x.ok, false);
    assert.deepEqual(no.ran, []);
    assert.ok(no.shown.some((t) => t.includes('declined')));
  } finally {
    no.done();
  }
});

test('C15: the add-on offers pair mode as commands, and sends the editor link in pair mode', () => {
  const pkg = JSON.parse(readFileSync(new URL('../clients/vscode/package.json', import.meta.url), 'utf8')) as { contributes: { commands: { command: string }[] } };
  const ids = pkg.contributes.commands.map((c) => c.command);
  assert.ok(ids.includes('sara.pairMode') && ids.includes('sara.showCommands'));
  const ext = readFileSync(new URL('../clients/vscode/extension.js', import.meta.url), 'utf8');
  assert.match(ext, /'\/editor\/sessions'/);
  assert.match(ext, /editor: \{ label: 'VS Code', terminal: true \}/);
  assert.match(ext, /ev\.type === 'editor_call' && pair/);
  assert.match(ext, /\/editor\/calls\/\$\{encodeURIComponent\(ev\.callId\)\}/);
  const host = readFileSync(new URL('../clients/vscode/pair-host.js', import.meta.url), 'utf8');
  assert.match(host, /handleInput: \(\) => undefined/);
});
