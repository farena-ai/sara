// T176 (C34): npm_install, "Install it for me" for a missing npm package, with a fake npm (no
// network). The card shows the exact command, name, version and publisher before anything runs;
// installs land in the project folder or the tool server's own folder, never globally; the
// typosquat guard refuses a package the tool server's recipe doesn't name and flags look-alikes;
// failures are said plainly; a private chat and Program installs off refuse.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { OFFSERVER_TOOL, runTurn, type ChatEvent } from '../src/chat.ts';
import { setPrivateLocal } from '../src/net-guard.ts';
import { assertLocal, installArgs, lookAlike, npmEnv, ownNpm, readView, serverPackage, whyFailed, WELL_KNOWN } from '../src/prereqs/npm-install.ts';
import { spawnStep } from '../src/prereqs/service.ts';
import { createNpmInstallTool } from '../src/tools/npm-install.ts';
import { workspaceDir } from '../src/tools/workspace.ts';
import { call, makeApp, ROOT, tempDir, text } from './helpers.ts';

const FAKE = join(ROOT, 'test', 'fixtures', 'fake-npm-T176.cjs');

const REGISTRY = {
  express: { versions: { '4.21.1': { publisher: 'wesleytodd <w@example.com>' }, '4.21.2': { publisher: 'wesleytodd <w@example.com>' } } },
  'left-pad': { versions: { '1.3.0': { publisher: { name: 'stevemao' }, deprecated: 'use String.prototype.padStart()' } } },
  expresss: { versions: { '1.0.0': { publisher: 'someone-else' } } },
  '@acme/mcp-notes': { versions: { '1.2.0': { publisher: 'acme' }, '1.3.0': { publisher: 'acme' } } },
  'the-thing': { versions: { '1.0.0': { publisher: 'x' } }, installFails: 'ERESOLVE' },
  'odd-name': { versions: { '2.0.0': { publisher: 'x' } }, answerAs: 'odd-name-2' },
  'half-there': { versions: { '1.0.0': { publisher: 'x' } }, installsVersion: '0.9.0' },
  'no-net': { offline: true, versions: {} },
};

function setup() {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-11-30T12:00:00Z') };
  const app = makeApp(dir, clock);
  const regFile = join(dir, 'registry.json');
  const log = join(dir, 'npm-log.jsonl');
  writeFileSync(regFile, JSON.stringify(REGISTRY));
  process.env.FAKE_NPM_REGISTRY = regFile;
  process.env.FAKE_NPM_LOG = log;
  const npm = ownNpm(FAKE)!;
  // The project install runs the same fake npm (the real one goes through her shell's sandbox).
  const runProject = (args: string[], _line: string, o: { workspace: string; signal: AbortSignal; onLine: (l: string) => void; env: Record<string, string> }) => spawnStep([process.execPath, FAKE, ...args], { cwd: o.workspace, env: { ...npmEnv(process.env), ...o.env }, signal: o.signal, onLine: o.onLine });
  const tool = createNpmInstallTool(app, { npm, runProject });
  app.tools.add(tool);
  app.settings.update({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', disclosureAcceptedAt: clock.now.toISOString() } as never);
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { argv: string[]; global: string; location: string; cwd: string }) : []);
  return { app, dir, tool, cleanup, calls };
}

const ctxFor = (ws: string, network = true) => ({ workspaceDir: ws, signal: new AbortController().signal, sandbox: { mode: 'none' as const, network, detail: 'tests' } });

async function drain(gen: AsyncGenerator<ChatEvent>, onApproval?: (ev: Extract<ChatEvent, { type: 'approval' }>) => void): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const ev of gen) {
    out.push(ev);
    if (ev.type === 'approval') onApproval?.(ev);
  }
  return out;
}

test('never global: the install line always has --prefix and refuses every global spelling', () => {
  const a = installArgs('express', '4.21.2', 'app', { save: true });
  assert.deepEqual(a, ['install', 'express@4.21.2', '--prefix', 'app', '--save-exact', '--no-audit', '--no-fund']);
  for (const bad of [['-g'], ['--global'], ['--location=global'], ['--location', 'global'], ['--location=user'], ['-G']]) assert.throws(() => assertLocal(['install', 'x@1.0.0', ...bad]), /refused/);
  assert.throws(() => installArgs('express', '^4.0.0', '.', { save: true }), /exact/);
  assert.throws(() => installArgs('Express; rm -rf /', '1.0.0', '.', { save: true }), /exact/);
  // npm's own settings: never global, the owner's prefix and secrets left out.
  const env = npmEnv({ PATH: '/bin', npm_config_prefix: '/usr/local', NPM_CONFIG_GLOBAL: 'true', GITHUB_TOKEN: 'x', SARA_DATA: '/d' }, '/c');
  assert.equal(env.npm_config_global, 'false');
  assert.equal(env.npm_config_location, 'project');
  assert.equal(env.npm_config_cache, '/c');
  assert.equal(env.npm_config_prefix, undefined);
  assert.equal(env.NPM_CONFIG_GLOBAL, undefined);
  assert.equal(env.GITHUB_TOKEN, undefined);
  assert.equal(env.SARA_DATA, undefined);
});

test('the typosquat helpers: look-alikes, a tool server\'s package, the registry answer, plain failures', () => {
  assert.equal(lookAlike('expresss', WELL_KNOWN), 'express');
  assert.equal(lookAlike('lodahs', WELL_KNOWN), 'lodash');
  assert.equal(lookAlike('@evil/lodash', WELL_KNOWN), 'lodash');
  assert.equal(lookAlike('reactdom', WELL_KNOWN), 'react-dom');
  assert.equal(lookAlike('react-dom', WELL_KNOWN), undefined);
  assert.equal(lookAlike('@types/express', WELL_KNOWN), undefined);
  assert.equal(lookAlike('left-pad', WELL_KNOWN), undefined);
  assert.equal(lookAlike('my-own-thing', ['my-own-thinG'.toLowerCase()]), undefined);
  assert.equal(lookAlike('my-own-thng', ['my-own-thing']), 'my-own-thing');
  assert.deepEqual(serverPackage({ command: 'npx', args: ['-y', '@acme/mcp-notes@1.2.0', '--dir', '/x'] }), { name: '@acme/mcp-notes', version: '1.2.0' });
  assert.equal(serverPackage({ command: 'npx', args: ['-y', 'thing'] }), undefined);
  assert.equal(serverPackage({ command: 'uvx', args: ['thing==1.0.0'] }), undefined);
  assert.deepEqual(readView(JSON.stringify([{ name: 'a', version: '1.0.0', _npmUser: 'x <x@y>' }, { name: 'a', version: '1.1.0', _npmUser: { name: 'z' } }]), 'a'), { name: 'a', version: '1.1.0', publisher: 'z' });
  assert.deepEqual(readView(JSON.stringify({ name: 'a', version: '2.0.0', _npmUser: 'pat <pat@example.com>' }), 'a'), { name: 'a', version: '2.0.0', publisher: 'pat' });
  assert.equal(readView('not json', 'a'), undefined);
  assert.match(whyFailed(['npm error code ENOTFOUND', 'npm error request failed'], 'x'), /could not be reached/);
  assert.match(whyFailed(['npm ERR! code EACCES'], 'x'), /may not write/);
  assert.equal(whyFailed(['something odd'], 'npm stopped with exit code 7.'), 'npm stopped with exit code 7.');
});

test('a project install: the card shows command, name, version and publisher; it lands in the project and package.json', async (t) => {
  const { app, dir, tool, cleanup, calls } = setup();
  t.after(cleanup);
  const ws = workspaceDir(dir, 'proj');
  mkdirSync(join(ws, 'app'), { recursive: true });
  writeFileSync(join(ws, 'app', 'package.json'), JSON.stringify({ name: 'app', dependencies: { express: '^4.21.0' } }));
  const conv = app.store.createConversation({ workspace: 'proj' } as never);
  const prep = await tool.prepare!({ package: 'express', folder: 'app' }, { signal: new AbortController().signal, conversationId: conv.id });
  assert.equal(prep.refuse, undefined, prep.refuse);
  assert.equal(prep.detail?.kind, 'npm');
  assert.equal(prep.detail.name, 'express');
  assert.equal(prep.detail.version, '4.21.2', 'the newest version package.json allows');
  assert.equal(prep.detail.publisher, 'wesleytodd', 'the publisher, without an email address');
  assert.equal(prep.detail.source, 'package.json');
  assert.equal(prep.detail.lookAlike, undefined);
  assert.equal(prep.detail.command, 'npm install express@4.21.2 --prefix app --save-exact --no-audit --no-fund');
  assert.equal(prep.ask, undefined);
  assert.match(prep.summary!, /^Install express@4\.21\.2 from npm \(published by wesleytodd\) in app: npm install express@4\.21\.2/);
  // Nothing was installed by the card.
  assert.ok(!existsSync(join(ws, 'app', 'node_modules')));
  const out = await tool.run({ package: 'express', folder: 'app' }, ctxFor(ws));
  assert.match(out, /^Installed express@4\.21\.2 \(published by wesleytodd\) into the project folder app with: npm install express@4\.21\.2/);
  assert.match(out, /added 1 package/);
  assert.equal(JSON.parse(readFileSync(join(ws, 'app', 'node_modules', 'express', 'package.json'), 'utf8')).version, '4.21.2');
  for (const c of calls()) {
    assert.equal(c.global, 'false');
    assert.equal(c.location, 'project');
    assert.ok(!c.argv.some((a) => /^(-g|--global|--location=global)$/.test(a)), c.argv.join(' '));
  }
  assert.deepEqual(calls().map((c) => c.argv[0]), ['view', 'install'], 'the card\'s lookup, then the one install (the card\'s plan is reused)');
});

test('a new dependency that only looks like a known one: the card says so and always asks', async (t) => {
  const { app, dir, tool, cleanup } = setup();
  t.after(cleanup);
  const ws = workspaceDir(dir, 'proj');
  mkdirSync(ws, { recursive: true });
  const conv = app.store.createConversation({ workspace: 'proj' } as never);
  const prep = await tool.prepare!({ package: 'expresss' }, { signal: new AbortController().signal, conversationId: conv.id });
  assert.equal(prep.detail?.kind, 'npm');
  assert.equal(prep.detail.lookAlike, 'express');
  assert.equal(prep.detail.source, 'request');
  assert.equal(prep.detail.adds, true);
  assert.equal(prep.ask, true);
  // A deprecated package: the card carries npm's note.
  const dep = await tool.prepare!({ package: 'left-pad' }, { signal: new AbortController().signal, conversationId: conv.id });
  assert.equal(dep.detail?.kind, 'npm');
  assert.equal(dep.detail.deprecated, 'use String.prototype.padStart()');
  assert.equal(dep.detail.publisher, 'stevemao');
});

test('a tool server\'s package goes into its own folder, only the one its recipe names (an off server uses it once on)', async (t) => {
  const { app, dir, tool, cleanup, calls } = setup();
  t.after(cleanup);
  app.settings.update({ mcpServers: [{ name: 'notes', enabled: false, transport: 'stdio', command: 'npx', args: ['-y', '@acme/mcp-notes@1.2.0'] }] } as never);
  const sig = { signal: new AbortController().signal, conversationId: app.store.createConversation().id };
  // The typosquat guard: another package, or another version, than the recipe names is refused.
  assert.match((await tool.prepare!({ package: '@acme/mcp-note', where: 'tools', server: 'notes' }, sig)).refuse!, /runs the package “@acme\/mcp-notes”, not “@acme\/mcp-note”/);
  assert.match((await tool.prepare!({ package: '@acme/mcp-notes', version: '1.3.0', server: 'notes' }, sig)).refuse!, /runs @acme\/mcp-notes@1\.2\.0, not version 1\.3\.0/);
  assert.match((await tool.prepare!({ package: 'x', server: 'nope' }, sig)).refuse!, /no tool server named/);
  assert.equal(calls().length, 0, 'refused before npm was asked anything');
  const prep = await tool.prepare!({ package: '@acme/mcp-notes', where: 'tools', server: 'notes' }, sig);
  assert.equal(prep.detail?.kind, 'npm');
  assert.equal(prep.detail.version, '1.2.0', 'the recipe\'s version, not the newest');
  assert.equal(prep.detail.source, 'settings');
  assert.equal(prep.detail.where, 'tools');
  const folder = join(dir, 'mcp', 'notes');
  assert.equal(prep.detail.command, `npm install @acme/mcp-notes@1.2.0 --prefix ${/[^A-Za-z0-9@%+=:,./_~^-]/.test(folder) ? `'${folder}'` : folder} --no-save --no-audit --no-fund`);
  const out = await tool.run({ package: '@acme/mcp-notes', where: 'tools', server: 'notes' }, ctxFor(join(dir, 'ws')));
  assert.match(out, /Installed @acme\/mcp-notes@1\.2\.0 \(published by acme\) into the tool server notes's own folder/);
  assert.match(out, /is switched off; it uses the package when it is switched on/);
  assert.ok(existsSync(join(folder, 'node_modules', '@acme', 'mcp-notes', 'package.json')));
  assert.equal(calls().at(-1)!.cwd, folder);
});

test('failures are said plainly, and nothing is claimed that was not seen', async (t) => {
  const { app, dir, tool, cleanup } = setup();
  t.after(cleanup);
  const ws = workspaceDir(dir, 'proj');
  mkdirSync(ws, { recursive: true });
  const conv = app.store.createConversation({ workspace: 'proj' } as never);
  const sig = { signal: new AbortController().signal, conversationId: conv.id };
  assert.match((await tool.prepare!({ package: 'does-not-exist' }, sig)).refuse!, /npm has no package by that name/);
  assert.match((await tool.prepare!({ package: 'no-net' }, sig)).refuse!, /registry could not be reached/);
  assert.match((await tool.prepare!({ package: 'express', version: '9.9.9' }, sig)).refuse!, /no such version/);
  assert.match((await tool.prepare!({ package: 'express', version: '^4' }, sig)).refuse!, /exact version like 1\.4\.2/);
  assert.match((await tool.prepare!({ package: 'Bad Name' }, sig)).refuse!, /is not an npm package name/);
  assert.match((await tool.prepare!({ package: 'odd-name' }, sig)).refuse!, /npm answered for “odd-name-2”, not “odd-name”/);
  await assert.rejects(tool.run({ package: 'the-thing' }, ctxFor(ws)), /did not work: It clashes with the versions other packages in this project need \(peer dependencies\)\. npm said: could not resolve/);
  await assert.rejects(tool.run({ package: 'half-there' }, ctxFor(ws)), /npm finished, but node_modules has version 0\.9\.0, not 1\.0\.0/);
  await assert.rejects(tool.run({ package: 'express' }, ctxFor(ws, false)), /no internet/);
  app.settings.update({ prereqs: { installs: 'off' } } as never);
  assert.match((await tool.prepare!({ package: 'express' }, sig)).refuse!, /Program installs are off/);
});

test('in a chat turn: the approval card carries the npm section; Deny installs nothing; a private chat refuses', async (t) => {
  const { app, dir, cleanup, calls } = setup();
  t.after(cleanup);
  const ws = workspaceDir(dir, 'proj');
  mkdirSync(ws, { recursive: true });
  const conv = app.store.createConversation({ workspace: 'proj' } as never);
  app.script.push([call('n1', 'npm_install', { package: 'express' })], text('Not installed.'));
  let card: Extract<ChatEvent, { type: 'approval' }> | undefined;
  await drain(runTurn(app, conv.id, 'express is missing, install it'), (ev) => {
    card = ev;
    app.approvals.decide(ev.approvalId, false);
  });
  assert.ok(card, 'it asked first');
  assert.equal(card!.detail?.kind, 'npm');
  assert.equal(card!.detail.command, 'npm install express@4.21.2 --prefix . --save-exact --no-audit --no-fund');
  assert.ok(!existsSync(join(ws, 'node_modules')), 'denied: nothing installed');
  assert.deepEqual(calls().map((c) => c.argv[0]), ['view']);
  // Allowed: it installs.
  app.script.push([call('n2', 'npm_install', { package: 'express' })], text('Installed.'));
  const evs = await drain(runTurn(app, conv.id, 'yes, install it'), (ev) => app.approvals.decide(ev.approvalId, true));
  const res = evs.find((e) => e.type === 'tool_result') as Extract<ChatEvent, { type: 'tool_result' }>;
  assert.equal(res.status, 'ok', res.output);
  assert.ok(existsSync(join(ws, 'node_modules', 'express', 'package.json')));
  // Private chats and Nothing leaves this computer: refused before any card or lookup (it reaches
  // outside), and the tool itself refuses too.
  assert.equal(OFFSERVER_TOOL('npm_install'), true);
  const before = calls().length;
  setPrivateLocal(true);
  try {
    await assert.rejects(app.tools.get('npm_install')!.run({ package: 'express' }, ctxFor(ws)), /Nothing leaves this computer is on/);
    assert.equal(calls().length, before);
  } finally {
    setPrivateLocal(false);
  }
});
