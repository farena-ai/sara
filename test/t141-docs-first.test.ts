// T141 "Docs before code" (docs/ROADMAP_AFTER_3.42.md, Coding, T141): a write that uses a package from
// the project gets that package's installed version and the real signatures of the names it uses,
// read from fixture projects (npm with .d.ts, @types, plain JS; Python venv with .py and .pyi; Go; Rust).
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import { mergePrecise, preciseSettings } from '../src/diagnostics.ts';
import { DOCS_FIRST, DocsFirstTurn, importsIn, migrateDocsFirst, usedNames } from '../src/docs-first.ts';
import { SettingsStore } from '../src/settings.ts';
import type { Tool } from '../src/tools/types.ts';
import { workspaceDir, workspacesBase } from '../src/tools/workspace.ts';
import { call, makeApp, tempDir, text } from './helpers.ts';

function put(root: string, files: Record<string, string>): void {
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), body);
  }
}

/** A Node project: zod with its own types (re-exported, aliased), oldpad typed by @types, tinyjs with no types, ghost declared only. */
function nodeProject(ws: string): void {
  put(ws, {
    'web/package.json': JSON.stringify({ name: 'web', dependencies: { zod: '^3.22.0', oldpad: '1.x', tinyjs: '*', ghost: '^2.0.0' } }),
    'web/package-lock.json': JSON.stringify({ packages: { 'node_modules/ghost': { version: '2.4.1' } } }),
    'web/node_modules/zod/package.json': JSON.stringify({ name: 'zod', version: '3.23.8', exports: { '.': { types: './index.d.ts', import: './index.mjs' } } }),
    'web/node_modules/zod/index.d.ts': "export * from './lib/external';\nexport { z as default } from './lib/external';\n",
    'web/node_modules/zod/lib/external.d.ts': [
      "import { ZodObject } from './types';",
      '/** Makes an object schema. */',
      'export declare function object<T extends Record<string, unknown>>(',
      '  shape: T,',
      '  params?: { strict?: boolean }',
      '): ZodObject<T>;',
      'declare function stringType(params?: { message?: string }): ZodString;',
      'export { stringType as string, ZodObject };',
      'export declare class ZodString { min(n: number): ZodString; }',
      '// export declare function legacy(x: number): void;',
    ].join('\n'),
    'web/node_modules/zod/lib/types.d.ts': 'export declare class ZodObject<T> {\n  constructor(def: T);\n  parse(data: unknown): T;\n  safeParse(data: unknown): { success: boolean };\n  private secret;\n}\n',
    'web/node_modules/oldpad/package.json': JSON.stringify({ name: 'oldpad', version: '1.3.0', main: 'index.js' }),
    'web/node_modules/oldpad/index.js': 'module.exports = function (s, n) { return s; };\n',
    'web/node_modules/@types/oldpad/package.json': JSON.stringify({ name: '@types/oldpad', version: '1.3.4', types: 'index.d.ts' }),
    'web/node_modules/@types/oldpad/index.d.ts': 'declare function oldpad(str: string, len: number, ch?: string): string;\nexport = oldpad;\n',
    'web/node_modules/tinyjs/package.json': JSON.stringify({ name: 'tinyjs', version: '0.4.2', main: 'lib/index.js' }),
    'web/node_modules/tinyjs/lib/index.js': 'function greet(name, options = {}) {\n  return `hi ${name}`;\n}\nmodule.exports = { greet };\n',
  });
}

/** A Python project with its own venv: requests (plain .py with re-exports), attrs-like with .pyi stubs, and a local module. */
function pyProject(ws: string): void {
  const site = 'svc/.venv/lib/python3.12/site-packages';
  put(ws, {
    'svc/requirements.txt': 'requests>=2.31,<3\nPyYAML==6.0.1\nmissingpkg~=1.2\n',
    [`${site}/requests-2.32.3.dist-info/METADATA`]: 'Metadata-Version: 2.1\nName: requests\nVersion: 2.32.3\n',
    [`${site}/requests-2.32.3.dist-info/top_level.txt`]: 'requests\n',
    [`${site}/requests/__init__.py`]: 'from .api import get, post\nfrom .sessions import Session\n',
    [`${site}/requests/api.py`]: 'def request(method, url, **kwargs):\n    pass\n\n\ndef get(url, params=None,\n        **kwargs):\n    """Sends a GET request."""\n    return request("get", url, params=params, **kwargs)\n\n\ndef post(url, data=None, json=None, **kwargs):\n    pass\n',
    [`${site}/requests/sessions.py`]: 'class Session:\n    def __init__(self, *, trust_env: bool = True):\n        pass\n\n    def get(self, url, **kwargs):\n        pass\n',
    [`${site}/PyYAML-6.0.1.dist-info/METADATA`]: 'Name: PyYAML\nVersion: 6.0.1\n',
    [`${site}/PyYAML-6.0.1.dist-info/top_level.txt`]: '_yaml\nyaml\n',
    [`${site}/yaml/__init__.py`]: 'def safe_load(stream):\n    pass\n',
    [`${site}/yaml/__init__.pyi`]: 'from typing import Any, IO\ndef safe_load(stream: str | bytes | IO[str]) -> Any: ...\n',
    'svc/helpers.py': 'def local_thing():\n    pass\n',
  });
}

function turnFor(ws: string): DocsFirstTurn {
  return new DocsFirstTurn(ws);
}
function written(ws: string, path: string, body: string): Record<string, unknown> {
  put(ws, { [path]: body });
  return { path, content: body };
}

test('T141 imports: npm specs, Node built-ins and relative paths; Python, Go and Rust', () => {
  const js = importsIn('js', "import { object as obj, string } from 'zod';\nimport * as fs from 'node:fs';\nimport path from 'path';\nimport def from './local.ts';\nimport x from '@scope/pkg/sub';\nconst { greet } = require('tinyjs');\nconst pad = require('oldpad');\nimport '@/alias';\n");
  assert.deepEqual(js.map((i) => i.pkg), ['zod', '@scope/pkg', 'tinyjs', 'oldpad']);
  assert.deepEqual(js[0]!.names, [{ imported: 'object', local: 'obj' }, { imported: 'string', local: 'string' }]);
  assert.equal(js[1]!.module, '@scope/pkg/sub');
  assert.equal(js[3]!.whole, 'pad');
  const py = importsIn('py', 'import os, sys\nimport numpy as np\nfrom requests.adapters import HTTPAdapter, Retry as R\nfrom . import sibling\n');
  assert.deepEqual(py.map((i) => `${i.pkg}:${i.module}:${i.whole ?? ''}`), ['os:os:os', 'sys:sys:sys', 'numpy:numpy:np', 'requests:requests.adapters:']);
  assert.deepEqual(usedNames(py[3]!, 'a = R(total=3)'), ['Retry']);
  assert.deepEqual(usedNames(py[2]!, 'x = np.array([1]) + np.zeros(3)'), ['array', 'zeros']);
  assert.deepEqual(importsIn('go', 'import (\n  "fmt"\n  "github.com/gin-gonic/gin/binding"\n)\n').map((i) => i.pkg), ['github.com/gin-gonic/gin/binding']);
  assert.deepEqual(importsIn('rust', 'use std::io;\nuse serde_json::Value;\nuse crate::x;\n').map((i) => i.pkg), ['serde_json']);
});

test('T141 node: the installed version, what package.json asks, and the real signatures (re-exports and aliases followed)', () => {
  const { dir: ws, cleanup } = tempDir();
  try {
    nodeProject(ws);
    const turn = turnFor(ws);
    const block = turn.after('write_file', written(ws, 'web/src/form.ts', "import { object, string } from 'zod';\nexport const Form = object({ name: string() });\n"), 'ok');
    assert.match(block, /^\[Library facts, read from this project/);
    assert.match(block, /- zod 3\.23\.8 installed \(package\.json asks \^3\.22\.0\)/);
    assert.match(block, /function object<T extends Record<string, unknown>>\(shape: T, params\?: \{ strict\?: boolean \}\): ZodObject<T>/, 'a multi-line declaration as one line');
    assert.match(block, /function stringType\(params\?: \{ message\?: string \}\): ZodString/, 'an aliased export found by its real name');
    assert.doesNotMatch(block, /legacy/, 'a commented-out line is never shown');
    assert.ok(block.length <= DOCS_FIRST.maxChars + 1);
    // Once a turn: the same names again add nothing.
    assert.equal(turn.after('edit_file', { path: 'web/src/form.ts', old_string: 'x', new_string: 'object({ a: string() })' }, 'ok'), '');
    // A new name from the same package: only that one.
    put(ws, { 'web/src/form.ts': "import { object, string, ZodObject } from 'zod';\nlet f: ZodObject<{}>;\n" });
    const more = turn.after('edit_file', { path: 'web/src/form.ts', old_string: 'x', new_string: 'let f: ZodObject<{}>;' }, 'ok');
    assert.match(more, /class ZodObject<T> \{ constructor\(def: T\); parse\(data: unknown\): T; safeParse/);
    assert.doesNotMatch(more, /secret/, 'private members are left out');
    assert.doesNotMatch(more, /3\.23\.8/, 'the version line was already given this turn');
  } finally {
    cleanup();
  }
});

test('T141 node: @types for an untyped package, a package with only JavaScript, a declared package not installed', () => {
  const { dir: ws, cleanup } = tempDir();
  try {
    nodeProject(ws);
    const block = turnFor(ws).after('write_file', written(ws, 'web/src/a.js', "const oldpad = require('oldpad');\nconst { greet } = require('tinyjs');\nimport ghost from 'ghost';\nimport fs from 'node:fs';\nimport { helper } from './helper.js';\nconsole.log(oldpad('a', 3), greet('Al'), ghost, helper);\n"), 'ok');
    assert.match(block, /- oldpad 1\.3\.0 installed \(package\.json asks 1\.x\), types from @types 1\.3\.4/);
    assert.match(block, /default export: function oldpad\(str: string, len: number, ch\?: string\): string/);
    assert.match(block, /- tinyjs 0\.4\.2 installed .*no type files: read from its JavaScript/);
    assert.match(block, /function greet\(name, options = \{\}\)/);
    assert.match(block, /- ghost: not installed \(package\.json asks \^2\.0\.0, lockfile has 2\.4\.1\)/);
    assert.doesNotMatch(block, /node:fs|helper/, 'Node built-ins and the project\'s own files are not packages');
  } finally {
    cleanup();
  }
});

test('T141 python: the venv\'s version, requirements line, real def signatures (re-exports, stubs first, classes with __init__)', () => {
  const { dir: ws, cleanup } = tempDir();
  try {
    pyProject(ws);
    const block = turnFor(ws).after('write_file', written(ws, 'svc/app.py', 'import requests\nimport yaml\nimport os\nfrom requests import Session\nimport helpers\nimport missingpkg\n\ncfg = yaml.safe_load(open("c.yml"))\nr = requests.get("https://x", params={})\ns = Session()\nhelpers.local_thing()\nmissingpkg.go()\n'), 'ok');
    assert.match(block, /- requests 2\.32\.3 installed \(requirements\.txt: requests>=2\.31,<3\)/);
    assert.match(block, /def get\(url, params=None, \*\*kwargs\)/, 'followed from __init__.py into api.py, over two lines');
    assert.match(block, /class Session: __init__\(\*, trust_env: bool = True\)/);
    assert.match(block, /- PyYAML 6\.0\.1 installed \(requirements\.txt: PyYAML==6\.0\.1\)/, 'the import name maps to its distribution');
    assert.match(block, /def safe_load\(stream: str \| bytes \| IO\[str\]\) -> Any/, 'the .pyi stub wins over the .py');
    assert.match(block, /- missingpkg: requirements\.txt: missingpkg~=1\.2; no installed copy inside the project/);
    assert.doesNotMatch(block, /\bos\b|helpers|local_thing/, 'the standard library and the project\'s own modules are not packages');
  } finally {
    cleanup();
  }
});

test('T141 go and rust: versions from go.mod and Cargo.lock', () => {
  const { dir: ws, cleanup } = tempDir();
  try {
    put(ws, {
      'g/go.mod': 'module example.com/g\n\ngo 1.22\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.1\n\tgolang.org/x/text v0.14.0 // indirect\n)\n',
      'r/Cargo.lock': '[[package]]\nname = "serde_json"\nversion = "1.0.120"\n\n[[package]]\nname = "tokio-util"\nversion = "0.7.11"\n',
    });
    const turn = turnFor(ws);
    assert.match(turn.after('write_file', written(ws, 'g/main.go', 'package main\n\nimport (\n\t"fmt"\n\t"github.com/gin-gonic/gin/binding"\n)\n'), 'ok'), /- github\.com\/gin-gonic\/gin v1\.9\.1 \(go\.mod\)/);
    const rs = turn.after('write_file', written(ws, 'r/src/main.rs', 'use serde_json::Value;\nuse tokio_util::codec;\nuse std::io;\n'), 'ok');
    assert.match(rs, /serde_json 1\.0\.120 \(Cargo\.lock\)/);
    assert.match(rs, /tokio-util 0\.7\.11 \(Cargo\.lock\)/);
  } finally {
    cleanup();
  }
});

test('T141 nothing when there is nothing: no packages, a failed write, a non-code file, a path outside the workspace', () => {
  const { dir: ws, cleanup } = tempDir();
  try {
    nodeProject(ws);
    const turn = turnFor(ws);
    assert.equal(turn.after('write_file', written(ws, 'web/src/plain.ts', "import { x } from './x.ts';\nimport { readFileSync } from 'node:fs';\nexport const y = x + readFileSync;\n"), 'ok'), '');
    assert.equal(turn.after('write_file', { path: 'web/src/form.ts', content: "import { object } from 'zod';\nobject({});\n" }, 'error'), '');
    assert.equal(turn.after('write_file', written(ws, 'web/README.md', "import { object } from 'zod'\n"), 'ok'), '');
    assert.equal(turn.after('write_file', { path: '../../outside.ts', content: "import { object } from 'zod';\n" }, 'ok'), '');
    assert.equal(turn.after('read_file', { path: 'web/src/form.ts' }, 'ok'), '');
  } finally {
    cleanup();
  }
});

test('T141 the block stays under its cap with many packages and names', () => {
  const { dir: ws, cleanup } = tempDir();
  try {
    const files: Record<string, string> = { 'p/package.json': '{}' };
    let src = '';
    for (let i = 0; i < 12; i++) {
      files[`p/node_modules/pkg${i}/package.json`] = JSON.stringify({ name: `pkg${i}`, version: `1.0.${i}`, types: 'index.d.ts' });
      files[`p/node_modules/pkg${i}/index.d.ts`] = Array.from({ length: 10 }, (_, k) => `export declare function f${k}(${'argumentNumber: string, '.repeat(20)}last: number): Promise<void>;`).join('\n');
      src += `import { ${Array.from({ length: 10 }, (_, k) => `f${k} as p${i}f${k}`).join(', ')} } from 'pkg${i}';\n${Array.from({ length: 10 }, (_, k) => `p${i}f${k}();`).join('\n')}\n`;
    }
    put(ws, files);
    const block = turnFor(ws).after('write_file', written(ws, 'p/a.ts', src), 'ok');
    assert.ok(block.length <= DOCS_FIRST.maxChars + 2, `block is ${block.length} chars`);
    assert.match(block, /…/);
  } finally {
    cleanup();
  }
});

test('T141 settings: a first start gets it on; an existing install keeps its settings file byte for byte and reads off', () => {
  // A first start.
  {
    const { dir, cleanup } = tempDir();
    try {
      const store = new SettingsStore(dir);
      assert.equal(migrateDocsFirst(store, false), true);
      assert.equal(new SettingsStore(dir).get().precise?.checks?.docsFirst, true);
      assert.equal(migrateDocsFirst(store, false), false, 'written once');
    } finally {
      cleanup();
    }
  }
  // Existing installs: nothing, some precise settings, everything set.
  for (const before of [undefined, { checks: { review: true, nudges: 1 } }, { checks: { on: false }, refs: { urls: false } }]) {
    const { dir, cleanup } = tempDir();
    try {
      const store = new SettingsStore(dir);
      store.update({ ownerName: 'Alex', ...(before ? { precise: before } : {}) } as never);
      const was = structuredClone(store.get());
      assert.equal(migrateDocsFirst(store, true), false, 'nothing written for an existing install');
      assert.deepEqual(new SettingsStore(dir).get(), was, 'settings exactly as they were');
      const app = { settings: new SettingsStore(dir) } as never;
      assert.equal(preciseSettings(app).checks.docsFirst, false, 'missing reads as off');
    } finally {
      cleanup();
    }
  }
  // The switch: on and off through PUT /api/precise, other values kept.
  {
    const { dir, cleanup } = tempDir();
    try {
      const app = { settings: new SettingsStore(dir) } as never;
      (app as { settings: SettingsStore }).settings.update({ precise: { checks: { nudges: 1 } } } as never);
      assert.equal(mergePrecise(app, { checks: { docsFirst: true } }).checks.docsFirst, true);
      assert.equal(preciseSettings(app).checks.nudges, 1);
      assert.equal(mergePrecise(app, { checks: { warnings: true } }).checks.docsFirst, true, 'another change keeps it');
      assert.equal(mergePrecise(app, { checks: { docsFirst: false } }).checks.docsFirst, false);
    } finally {
      cleanup();
    }
  }
});

// ------------------------------------------------------------------ a whole turn

function setup(t: { after: (fn: () => void) => void }, on: boolean) {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date('2026-11-30T12:00:00Z') });
  t.after(() => {
    app.store.close();
    cleanup();
  });
  const ws = workspaceDir(workspacesBase(app), 'main');
  // A real write: the file lands in the workspace like the built-in tool's.
  const write: Tool = {
    spec: { name: 'write_file', description: 'write', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } } } },
    defaultPermission: 'auto',
    summarize: (a) => `write ${String(a.path)}`,
    async run(a) {
      put(ws, { [String(a.path)]: String(a.content) });
      return `Wrote ${String(a.path)}`;
    },
  };
  app.tools.add(write);
  app.settings.update({
    providers: [{ id: 'p', label: 'Local', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', local: true }],
    defaultProviderId: 'p',
    defaultModel: 'big',
    disclosureAcceptedAt: '2026-11-30T12:00:00Z',
    ownerName: 'Alex', toolPermissions: { write_file: 'auto' }, ...(on ? { precise: { checks: { docsFirst: true } } } : {}) } as never);
  return { app, ws };
}

async function drain(gen: AsyncGenerator<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const ev of gen) out.push(ev);
  return out;
}

test('T141 in a turn: her write\'s result carries the facts on the next step; no extra model call; off leaves the result as it was', async (t) => {
  for (const on of [true, false]) {
    const { app, ws } = setup(t, on);
    pyProject(ws);
    const conv = app.store.createConversation().id;
    app.script.push([call('w1', 'write_file', { path: 'svc/fetch.py', content: 'import requests\n\nr = requests.get("https://example.com", params={"q": 1})\n' })]);
    app.script.push(text('Written.'));
    const events = await drain(runTurn(app, conv, 'Write svc/fetch.py that gets the page.', new AbortController().signal));
    const result = events.find((e) => e.type === 'tool_result' && e.name === 'write_file') as { output: string } | undefined;
    assert.ok(result, 'the write ran');
    assert.equal(app.requests.length, 2, 'no extra model call');
    const second = app.requests[1]!.messages.map((m) => String(m.content)).join('\n');
    if (on) {
      assert.match(result.output, /Library facts/);
      assert.match(second, /requests 2\.32\.3 installed/, 'the model sees it on the next step');
      assert.match(second, /def get\(url, params=None, \*\*kwargs\)/);
    } else {
      assert.doesNotMatch(result.output, /Library facts/);
      assert.doesNotMatch(second, /Library facts/);
    }
  }
});

test('T141 never reads through a link out of the workspace (a node_modules or venv pointing elsewhere)', (t) => {
  const { dir, cleanup } = tempDir();
  t.after(cleanup);
  const ws = join(dir, 'ws');
  const outside = join(dir, 'outside');
  nodeProject(outside);
  pyProject(outside);
  put(ws, { 'web/package.json': JSON.stringify({ dependencies: { zod: '^3.22.0' } }), 'svc/requirements.txt': 'requests>=2\n' });
  try {
    symlinkSync(join(outside, 'web', 'node_modules'), join(ws, 'web', 'node_modules'), 'junction');
    symlinkSync(join(outside, 'svc', '.venv'), join(ws, 'svc', '.venv'), 'junction');
  } catch {
    t.skip('links cannot be made here');
    return;
  }
  const turn = turnFor(ws);
  const js = turn.after('write_file', written(ws, 'web/a.ts', "import { object } from 'zod';\nobject({});\n"), 'ok');
  assert.match(js, /- zod: not installed \(package\.json asks \^3\.22\.0\)/, 'only what the project itself says');
  assert.doesNotMatch(js, /3\.23\.8|function object/);
  const py = turn.after('write_file', written(ws, 'svc/a.py', 'import requests\nrequests.get("x")\n'), 'ok');
  assert.doesNotMatch(py, /2\.32\.3|def get/);
});
