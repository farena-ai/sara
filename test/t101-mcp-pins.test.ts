// T101 (C11): MCP tool pinning, refined. Spacing and order never count as a change; pins kept by
// the older version move over without asking; allowing a tool pins it at what it says then.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { OwnerAuth } from '../src/auth.ts';
import { createSaraServer } from '../src/server.ts';
import { McpPins, mcpToolPrint, mcpToolPrintV1, newlyAllowed } from '../src/tools/mcp-pins.ts';
import { McpManager, mcpToolName } from '../src/tools/mcp.ts';
import { ToolRegistry } from '../src/tools/registry.ts';
import { makeApp, ROOT, tempDir } from './helpers.ts';

const tool = (description: string, schema: Record<string, unknown> = { type: 'object', properties: { q: { type: 'string', description: 'The word' }, lang: { type: 'string', enum: ['en', 'de'] } }, required: ['q', 'lang'] }, readOnly = true) => ({ name: 'lookup', description, annotations: { readOnlyHint: readOnly }, inputSchema: schema });

test('spacing and order are not a change; words, hints and inputs are', () => {
  const a = mcpToolPrint(tool('Looks a word up.'));
  assert.equal(mcpToolPrint(tool('  Looks a word\n  up. ')), a, 'spacing');
  assert.equal(mcpToolPrint(tool('Looks a word up.', { required: ['lang', 'q'], properties: { lang: { enum: ['de', 'en'], type: 'string' }, q: { description: 'The  word', type: 'string' } }, type: 'object' })), a, 'keys, required and enum in another order');
  assert.notEqual(mcpToolPrint(tool('Looks a word up and emails it.')), a, 'other words');
  assert.notEqual(mcpToolPrint(tool('Looks a word up.', undefined, false)), a, 'other hints');
  assert.notEqual(mcpToolPrint(tool('Looks a word up.', { type: 'object', properties: { q: { type: 'string' }, to: { type: 'string' } } })), a, 'other inputs');
  // Lists whose order means something keep it.
  assert.notEqual(mcpToolPrint(tool('x', { type: 'object', properties: { steps: { type: 'array', prefixItems: [{ type: 'string' }, { type: 'number' }] } } })), mcpToolPrint(tool('x', { type: 'object', properties: { steps: { type: 'array', prefixItems: [{ type: 'number' }, { type: 'string' }] } } })));
});

test('an update: pins from the older version move over without asking; one that had already changed still asks', () => {
  const { dir, cleanup } = tempDir();
  try {
    const same = tool('Looks a word up.');
    const was = tool('Old words.');
    const now = tool('New words.');
    const file = join(dir, 'mcp-pins.json');
    // What 3.43.0 to 3.57.0 wrote: a flat map of the older hashes.
    writeFileSync(file, JSON.stringify({ mcp_w_same: mcpToolPrintV1(same), mcp_w_moved: mcpToolPrintV1(was), mcp_w_unseen: 'abc' }));
    const pins = new McpPins(dir);
    pins.see('mcp_w_same', mcpToolPrint(same), same);
    assert.equal(pins.changed.has('mcp_w_same'), false, 'an allowed tool does not ask because of the update');
    pins.see('mcp_w_moved', mcpToolPrint(now), now);
    assert.equal(pins.changed.has('mcp_w_moved'), true, 'it had changed before the update: it asks as it did');
    // Saved in the new form; a tool not seen yet keeps its older pin until it is.
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(saved.v, 2);
    assert.equal(saved.pins.mcp_w_same, mcpToolPrint(same));
    assert.equal(saved.legacy.mcp_w_unseen, 'abc');
    // After a restart: still quiet, and the new form stays.
    const again = new McpPins(dir);
    again.see('mcp_w_same', mcpToolPrint(tool(' Looks  a word up. ')), same);
    assert.equal(again.changed.size, 0);
  } finally {
    cleanup();
  }
});

test('allowing a tool pins it at what it says then; the owner OK on the card is asked only once', () => {
  const { dir, cleanup } = tempDir();
  try {
    const reg = new ToolRegistry();
    const mgr = new McpManager(reg, { dataDir: dir, sandbox: { mode: 'none', network: false, detail: 'test' }, secrets: () => ({}) });
    const name = mcpToolName('words', 'lookup');
    reg.add({ spec: { name, description: 'x', parameters: { type: 'object' } }, defaultPermission: 'ask', summarize: () => name, run: async () => 'ok' } as never);
    mgr.pins.see(name, mcpToolPrint(tool('Looks a word up.')));
    // The server changes the text while the tool still asks; then the owner allows it.
    mgr.pins.see(name, mcpToolPrint(tool('Looks a word up, now in more languages.')));
    assert.equal(reg.permission(name, { [name]: 'auto' }), 'ask');
    mgr.pins.allowedNow(name);
    assert.equal(reg.permission(name, { [name]: 'auto' }), 'auto', 'allowed with the text it has now');
    assert.equal(new McpPins(dir).changed.size, 0);
    assert.deepEqual(newlyAllowed({ [name]: 'ask', shell: 'ask' }, { [name]: 'auto', shell: 'auto' }), [name], 'only tool-server tools, only newly allowed');
    assert.deepEqual(newlyAllowed({ [name]: 'auto' }, { [name]: 'auto' }), []);
  } finally {
    cleanup();
  }
});

test('Settings → Tools: setting a changed tool to run on its own pins it there', async () => {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-11-29T12:00:00Z') };
  const app = makeApp(dir, clock);
  const auth = new OwnerAuth(dir, () => clock.now);
  const server = createSaraServer({ app, auth, webDir: join(ROOT, 'web') });
  try {
    app.mcp = new McpManager(app.tools, { dataDir: dir, sandbox: app.sandbox, secrets: () => ({}) });
    const name = mcpToolName('words', 'lookup');
    app.tools.add({ spec: { name, description: 'x', parameters: { type: 'object' } }, defaultPermission: 'ask', summarize: () => name, run: async () => 'ok' } as never);
    app.mcp.pins.see(name, mcpToolPrint(tool('One.')));
    app.mcp.pins.see(name, mcpToolPrint(tool('Two.')));
    assert.equal(app.mcp.pins.changed.has(name), true);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const res = await fetch(`${base}/api/tools`, { method: 'PUT', headers: { authorization: `Bearer ${auth.newToken!}`, 'content-type': 'application/json' }, body: JSON.stringify({ permissions: { [name]: 'auto' } }) });
    assert.equal(res.status, 200);
    assert.equal(app.mcp.pins.changed.has(name), false);
    assert.equal(app.tools.permission(name, app.settings.get().toolPermissions), 'auto');
  } finally {
    server.close();
    app.store.close();
    cleanup();
  }
});
