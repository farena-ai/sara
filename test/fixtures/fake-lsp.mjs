// A tiny language server for test/c13-lsp.test.ts: LSP framing over stdio, initialize, didOpen
// (publishes one diagnostic), definition, references, hover. FAKE_LSP_MODE=hang never answers
// requests after initialize; FAKE_LSP_MODE=crash exits on didOpen. T115: rename, code actions,
// codeAction/resolve and a command that edits through workspace/applyEdit (see below).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
let rootDir = process.cwd();
const applied = [];
let buf = Buffer.alloc(0);
const mode = process.env.FAKE_LSP_MODE ?? '';
const send = (m) => {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m }), 'utf8');
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
  process.stdout.write(body);
};
const docs = new Map();
process.stdin.on('data', (d) => {
  buf = Buffer.concat([buf, d]);
  for (;;) {
    const end = buf.indexOf('\r\n\r\n');
    if (end < 0) return;
    const len = Number(/Content-Length: (\d+)/i.exec(buf.subarray(0, end).toString())?.[1] ?? 0);
    if (buf.length < end + 4 + len) return;
    const msg = JSON.parse(buf.subarray(end + 4, end + 4 + len).toString('utf8'));
    buf = buf.subarray(end + 4 + len);
    handle(msg);
  }
});
function handle(m) {
  const p = m.params ?? {};
  // The client's answer to our workspace/applyEdit: now the command that asked for it is done.
  if (!m.method && pendingApply.has(m.id)) {
    const cmdId = pendingApply.get(m.id);
    pendingApply.delete(m.id);
    applied.push(m.result);
    return send({ id: cmdId, result: null });
  }
  if (m.method === 'initialize') rootDir = fileURLToPath(p.rootUri);
  if (m.method === 'initialize') return send({ id: m.id, result: { capabilities: { definitionProvider: true, referencesProvider: true, hoverProvider: true, textDocumentSync: 1, renameProvider: true, codeActionProvider: { resolveProvider: true }, executeCommandProvider: { commands: ['fake.header'] } }, serverInfo: { name: 'fake-lsp', version: process.env.SARA_SECRET_PROBE ?? 'clean' } } });
  if (m.method === 'shutdown') return send({ id: m.id, result: null });
  if (m.method === 'exit') process.exit(0);
  if (m.method === 'textDocument/didOpen' || m.method === 'textDocument/didChange') {
    if (mode === 'crash') process.exit(3);
    const uri = p.textDocument.uri;
    const text = p.textDocument.text ?? p.contentChanges?.[0]?.text ?? '';
    docs.set(uri, text);
    const line = text.split('\n').findIndex((l) => l.includes('oops'));
    return send({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics: line < 0 ? [] : [{ range: { start: { line, character: 0 }, end: { line, character: 4 } }, severity: 1, source: 'fake', message: 'oops is not defined' }] } });
  }
  if (m.id === undefined) return;
  if (mode === 'hang') return;
  const uri = p.textDocument?.uri;
  if (m.method === 'textDocument/definition') return send({ id: m.id, result: [{ uri, range: { start: { line: 0, character: 9 }, end: { line: 0, character: 14 } } }] });
  if (m.method === 'textDocument/references') return send({ id: m.id, result: [{ uri, range: { start: { line: 0, character: 9 }, end: { line: 0, character: 14 } } }, { uri, range: { start: { line: 2, character: 0 }, end: { line: 2, character: 5 } } }] });
  if (m.method === 'textDocument/hover') return send({ id: m.id, result: { contents: { kind: 'markdown', value: `function greet(): string (at ${p.position.line}:${p.position.character})` } } });
  // T115 (G10): rename = every whole-word use of the word at the position in every .ts file under
  // the root (read from disk, so files the client never opened count too); FAKE_LSP_MODE=outside
  // adds a file outside the root, =create adds a file creation.
  if (m.method === 'textDocument/rename') {
    const text = docs.get(uri) ?? readFileSync(fileURLToPath(uri), 'utf8');
    const lineText = text.split(/\r?\n/)[p.position.line] ?? '';
    let s = p.position.character;
    let e = s;
    while (s > 0 && /\w/.test(lineText[s - 1])) s--;
    while (e < lineText.length && /\w/.test(lineText[e])) e++;
    const word = lineText.slice(s, e);
    if (!word) return send({ id: m.id, result: null });
    const changes = {};
    for (const f of walk(rootDir)) {
      const edits = [];
      readFileSync(f, 'utf8').split(/\r?\n/).forEach((l, line) => {
        for (const hit of l.matchAll(new RegExp(`\\b${word}\\b`, 'g'))) edits.push({ range: { start: { line, character: hit.index }, end: { line, character: hit.index + word.length } }, newText: p.newName });
      });
      if (edits.length) changes[pathToFileURL(f).href] = edits;
    }
    if (mode === 'outside') changes[pathToFileURL(join(rootDir, '..', 'elsewhere.ts')).href] = [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: 'x' }];
    if (mode === 'create') return send({ id: m.id, result: { documentChanges: [{ kind: 'create', uri: pathToFileURL(join(rootDir, 'new.ts')).href }, ...Object.entries(changes).map(([u, edits]) => ({ textDocument: { uri: u, version: null }, edits }))] } });
    return send({ id: m.id, result: { changes } });
  }
  // Code actions: a quick fix with its edit (declares `oops` on the line above), an organise-imports
  // action resolved later (codeAction/resolve sorts the import lines), and a command whose edit comes
  // back through workspace/applyEdit (adds a comment at the top).
  if (m.method === 'textDocument/codeAction') {
    const out = [];
    const diag = (p.context?.diagnostics ?? []).find((d) => d.message === 'oops is not defined');
    const only = p.context?.only;
    const want = (k) => !only || only.some((o) => k === o || k.startsWith(`${o}.`));
    if (diag && want('quickfix')) out.push({ title: "Declare 'oops'", kind: 'quickfix', isPreferred: true, diagnostics: [diag], edit: { changes: { [uri]: [{ range: { start: { line: diag.range.start.line, character: 0 }, end: { line: diag.range.start.line, character: 0 } }, newText: 'const oops = 1;\n' }] } } });
    if (want('source.organizeImports')) out.push({ title: 'Organize imports', kind: 'source.organizeImports', data: { uri } });
    if (want('refactor.rewrite')) out.push({ title: 'Add a header comment', kind: 'refactor.rewrite', command: { title: 'Add a header comment', command: 'fake.header', arguments: [uri] } });
    return send({ id: m.id, result: out });
  }
  if (m.method === 'codeAction/resolve') {
    const u = p.data.uri;
    const lines = (docs.get(u) ?? readFileSync(fileURLToPath(u), 'utf8')).split('\n');
    const imports = lines.filter((l) => l.startsWith('import ')).sort();
    const n = imports.length;
    return send({ id: m.id, result: { ...p, edit: { documentChanges: [{ textDocument: { uri: u, version: null }, edits: [{ range: { start: { line: 0, character: 0 }, end: { line: n, character: 0 } }, newText: imports.map((l) => `${l}\n`).join('') }] }] } } });
  }
  if (m.method === 'workspace/executeCommand' && p.command === 'fake.header') {
    const reqId = 9000 + m.id;
    pendingApply.set(reqId, m.id);
    return send({ id: reqId, method: 'workspace/applyEdit', params: { label: 'header', edit: { changes: { [p.arguments[0]]: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: '// header\n' }] } } } });
  }
  send({ id: m.id, error: { code: -32601, message: 'no' } });
}
const pendingApply = new Map();
function walk(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const f = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(f));
    else if (f.endsWith('.ts')) out.push(f);
  }
  return out.sort();
}
