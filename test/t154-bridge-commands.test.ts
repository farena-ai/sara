// T154 (the Phase 107 leftover): a plugin bridge that says `commands: true` in ready.bridge gets her
// command lists as `bridge.commands` (the owner's full menu in his language, other people's and
// groups' short ones, each once more per language), the same lists as Telegram's menus. A plugin that
// doesn't ask gets nothing new; native menus off sends empty lists; Telegram's own menu is unchanged.
import assert from 'node:assert/strict';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { bridgeMenuLists, OTHER_LANGS, OWNER_MENU } from '../src/bridges/commands.ts';
import { fromFolder } from '../src/packages.ts';
import { BRIDGE_FEATURES_V12, PLUGIN_LIMITS, PluginManager, readyBridge } from '../src/plugins/manager.ts';
import { makeApp, ROOT, tempDir, type TestApp } from './helpers.ts';

const VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const until = async (f: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (f()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return false;
};

// The SDK (sara-plugin.mjs) does not pass `commands` yet: this plugin adds it to its ready line itself.
const MAIN = (askCommands: boolean) => `import { plugin } from './sara-plugin.mjs';
${askCommands ? `const w = process.stdout.write.bind(process.stdout);
process.stdout.write = (chunk, ...rest) => {
  const s = String(chunk);
  if (s.includes('"type":"ready"')) { const m = JSON.parse(s); m.bridge = { ...(m.bridge ?? {}), commands: true }; return w(JSON.stringify(m) + '\\n', ...rest); }
  return w(chunk, ...rest);
};` : ''}
plugin({ bridges: { line: { send: async () => {} } }, bridge: { edit: true, places: true }, tools: [], init: async () => {} });
`;

async function rig(t: { after: (fn: () => Promise<void> | void) => void }, o: { ask: boolean; others?: boolean; native?: boolean }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date() });
  app.companionId = 'main';
  app.settings.update({ ownerName: 'Alex', timeZone: 'UTC', language: 'de', ...(o.native === false ? { chats: { commands: { native: false } } } : {}) } as never);
  const pm = new PluginManager({ db: app.store.db, dataDir: dir, vault: app.vault, sandbox: app.sandbox, events: app.events, scrub: (x) => app.redactor.redact(x), fence: 'node-only', saraVersion: VERSION });
  app.pluginManager = pm;
  pm.attach('main', app);
  t.after(async () => {
    await pm.stopAll();
    app.store.close();
    cleanup();
  });
  cpSync(join(ROOT, 'examples', 'plugins', 'hello-hooks'), join(dir, 'br'), { recursive: true });
  const man = JSON.parse(readFileSync(join(dir, 'br', 'sara-plugin.json'), 'utf8'));
  writeFileSync(join(dir, 'br', 'sara-plugin.json'), JSON.stringify({ ...man, id: 'line-bridge', name: 'LINE bridge', permissions: { bridges: ['line'], settings: true }, settings: [] }));
  writeFileSync(join(dir, 'br', 'main.mjs'), MAIN(o.ask));
  const review = pm.stage(fromFolder(join(dir, 'br'), PLUGIN_LIMITS), { kind: 'folder', where: join(dir, 'br') });
  await pm.approve(review.id, { trust: true });
  await pm.putSettings('line-bridge', 'main', {}, { ownerChats: ['U-owner'], others: o.others === true });
  await pm.setEnabled('line-bridge', 'main', true);
  // Watch what Sara sends it from the start (before its ready line arrives).
  const out: Record<string, unknown>[] = [];
  const proc = pm.processOf('line-bridge', 'main')!;
  const orig = proc.send.bind(proc);
  (proc as { send: (m: Record<string, unknown>) => boolean }).send = (m) => (out.push(m), orig(m as never));
  assert.ok(await until(() => proc.state === 'ready'), 'the plugin is ready');
  return { app, pm, out };
}

test('a bridge that asks for commands gets the lists after ready: owner full in his language, others and groups short', async (t) => {
  assert.ok((BRIDGE_FEATURES_V12 as readonly string[]).includes('commands'), 'offered in init.bridgeFeatures');
  const r = await rig(t, { ask: true, others: true });
  assert.ok(await until(() => r.out.some((m) => m.type === 'bridge.commands')));
  const msg = r.out.find((m) => m.type === 'bridge.commands')!;
  assert.equal(msg.bridge, 'line');
  const lists = msg.lists as { for: string; lang: string; commands: { command: string; description: string }[] }[];
  const owner = lists.filter((l) => l.for === 'owner');
  assert.equal(owner[0].lang, 'de', 'the owner\'s list first, in his app language');
  assert.deepEqual(owner[0].commands.map((c) => c.command), [...OWNER_MENU]);
  assert.ok(owner[0].commands.every((c) => c.description && c.description.length <= 100));
  assert.deepEqual(owner.map((l) => l.lang).sort(), ['en', ...OTHER_LANGS].sort(), 'once per language, no language twice');
  const others = lists.find((l) => l.for === 'others' && l.lang === 'en')!;
  assert.deepEqual(others.commands.map((c) => c.command), ['new', 'reset', 'stop', 'status', 'help']);
  const groups = lists.find((l) => l.for === 'groups' && l.lang === 'en')!;
  assert.deepEqual(groups.commands.map((c) => c.command), ['help', 'status']);
  assert.notEqual(owner[0].commands.find((c) => c.command === 'help')!.description, others.commands.find((c) => c.command === 'help')!.description, 'translated for him');
});

test('a plugin that does not ask gets no bridge.commands; native menus off sends empty lists', async (t) => {
  const quiet = await rig(t, { ask: false });
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!quiet.out.some((m) => m.type === 'bridge.commands'));
  const off = await rig(t, { ask: true, native: false });
  assert.ok(await until(() => off.out.some((m) => m.type === 'bridge.commands')));
  assert.deepEqual(off.out.find((m) => m.type === 'bridge.commands')!.lists, []);
});

test('the lists: help only for others when strangers may not talk to her; no group list without places; readyBridge reads the flag', (t) => {
  const { dir, cleanup } = tempDir();
  const app = makeApp(dir, { now: new Date() });
  t.after(() => (app.store.close(), cleanup()));
  const lists = bridgeMenuLists(app, { others: false, groups: false });
  assert.deepEqual(lists.find((l) => l.for === 'others' && l.lang === 'en')!.commands.map((c) => c.command), ['help']);
  assert.ok(!lists.some((l) => l.for === 'groups'));
  assert.equal(lists.find((l) => l.for === 'owner')!.lang, 'en');
  assert.equal(readyBridge({}, false).commands, false);
  assert.equal(readyBridge({ commands: true }, false).commands, true);
});
