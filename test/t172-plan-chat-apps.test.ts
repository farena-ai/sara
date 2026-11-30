// T172 item 4 (G3 left): /plan (Plan first) and /plan go from Telegram and Discord, as in the app:
// she only reads and plans, then /plan go runs the plan with the usual tools. Against a fake Telegram
// Bot API and a fake Discord REST, with scripted model replies.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandAllowed, DESCRIPTIONS, isCommandName, OWNER_ONLY_COMMANDS, runCommand, type BridgeAdapter } from '../src/bridges/commands.ts';
import { DISCORD_VAULT, DiscordBridge, type GatewaySocket } from '../src/bridges/discord.ts';
import { TELEGRAM_VAULT, TelegramBridge } from '../src/bridges/telegram.ts';
import type { Tool } from '../src/tools/types.ts';
import { forgetWorkPlan, planMode, workPlanOf, workPlanTool } from '../src/work-plan.ts';
import { call, listen, makeApp, readBody, tempDir, text, type TestApp } from './helpers.ts';

const OWNER = 1001;
let uid = 1;

function stub(name: string, ran: string[], extra: Partial<Tool> = {}): Tool {
  return {
    spec: { name, description: name, parameters: { type: 'object', properties: {} } },
    defaultPermission: 'auto',
    summarize: (a) => `${name} ${String(a.command ?? a.path ?? '')}`.trim(),
    async run(a) {
      ran.push(`${name} ${String(a.command ?? a.path ?? '')}`.trim());
      return name === 'write_file' ? `Wrote ${String(a.path)}` : name === 'read_file' ? '1| hello' : `[exit code 0]\nok`;
    },
    ...extra,
  };
}

function base(t: { after: (fn: () => void) => void }) {
  const { dir, cleanup } = tempDir();
  const app: TestApp = makeApp(dir, { now: new Date('2026-11-30T15:00:00Z') });
  const ran: string[] = [];
  app.tools.add(stub('shell', ran, { runsCommands: true }));
  app.tools.add(stub('write_file', ran));
  app.tools.add(stub('read_file', ran, { interruptible: true }));
  app.tools.add(workPlanTool);
  t.after(() => {
    app.store.close();
    cleanup();
  });
  return { app, ran, dir };
}
const settingsFor = (extra: Record<string, unknown>): never => ({ providers: [{ id: 'p', label: 'P', kind: 'openai-compatible', baseUrl: 'http://x' }], defaultProviderId: 'p', defaultModel: 'm', ownerName: 'Alex', disclosureAcceptedAt: '2026-11-30T15:00:00Z', toolPermissions: { shell: 'auto', write_file: 'auto', read_file: 'auto' }, ...extra }) as never;
const until = async <T>(fn: () => T | undefined, ms = 5000): Promise<T> => {
  for (let i = 0; i < ms / 20; i++) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out waiting for state');
};
const replies = (app: TestApp, id: string) => app.store.messages(id).filter((m) => m.role === 'assistant').length;

test('/plan is an owner command: others see it as a normal message', () => {
  assert.ok(isCommandName('plan'));
  assert.ok(OWNER_ONLY_COMMANDS.has('plan'), 'someone else\'s /plan stays a message');
  assert.equal(commandAllowed('partner-dm', 'person', 'plan'), false);
  assert.equal(commandAllowed('owner-dm', 'owner', 'plan'), true);
  assert.match(DESCRIPTIONS.plan, /\/plan go/);
});

test('/plan in the command layer: needs words, works only in his chat or work room, go needs a plan first', async (t) => {
  const { app } = base(t);
  const conv = app.store.createConversation({ channel: 'telegram', channelKey: '1' });
  const calls: [string, string][] = [];
  const adapter: BridgeAdapter = { currentSession: () => conv, startSession: () => conv, stopTurn: () => false, clearQueue: () => 0, plan: (mode, words) => (calls.push([mode, words]), '') };
  const run = (args: string, place: 'owner-dm' | 'room' | 'work-room' = 'owner-dm', a: BridgeAdapter = adapter) => runCommand({ app, bridge: 'telegram', place, who: 'owner', lang: 'en', cmd: { name: 'plan', args, form: 'typed' }, adapter: a });
  assert.match((await run('')).text, /^Write what to plan after \/plan/);
  assert.match((await run('fix the parser', 'room')).text, /works in your own chat with me/);
  const { plan: _gone, ...noPlan } = adapter;
  assert.match((await run('fix the parser', 'owner-dm', noPlan)).text, /works in your own chat with me/, 'a place without a plan runner (the web route) says so');
  assert.match((await run('go')).text, /^There is no plan to run yet/);
  assert.deepEqual(calls, []);
  const r = await run('fix the parser', 'work-room');
  assert.match(r.text, /^Plan first: I only read and look, then write the plan\. Send \/plan go to run it\.$/);
  assert.deepEqual(calls, [['first', 'fix the parser']]);
  // Once a Plan first message is in the session, "go" (in any of the six languages) runs it.
  app.store.addMessage(conv.id, 'user', 'fix the parser', { plan: 'first' });
  assert.match((await run('Go!')).text, /^Going: I’m working through the plan now\.$/);
  await run('los');
  assert.deepEqual(calls.slice(1), [['go', 'Go'], ['go', 'Go']]);
  // In German.
  app.settings.update({ language: 'de' });
  const de = await runCommand({ app, bridge: 'telegram', place: 'owner-dm', who: 'owner', lang: 'de', cmd: { name: 'plan', args: '', form: 'typed' }, adapter });
  assert.doesNotMatch(de.text, /Write what to plan/);
});

test('Plan first outside a coding chat only with planChat (a chat app\'s /plan); partner chats never', () => {
  assert.equal(planMode({ mode: 'chat', partner: null } as never, { planFirst: true }), undefined, 'the web: coding chats only, as before');
  assert.equal(planMode({ mode: 'chat', partner: null } as never, { planFirst: true, planChat: true }), 'first');
  assert.equal(planMode({ mode: 'chat', partner: null } as never, { planGo: true, planChat: true }), 'go');
  assert.equal(planMode({ mode: 'chat', partner: 'Bob' } as never, { planFirst: true, planChat: true }), undefined);
});

test('telegram: /plan reads and plans only (no write or command runs), /plan go runs the list with the usual tools', async (t) => {
  const { app, ran } = base(t);
  const sent: { method: string; body: Record<string, unknown> }[] = [];
  const { server, url } = await listen(async (req, res) => {
    const method = (req.url ?? '').split('/').pop()!;
    const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
    sent.push({ method, body });
    const result = method === 'getMe' ? { id: 999, is_bot: true, username: 'sara_test_bot' } : method === 'getUpdates' ? await new Promise((r) => setTimeout(() => r([]), 50)) : method === 'sendMessage' ? { message_id: sent.length } : true;
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, result }));
  });
  app.settings.update(settingsFor({ telegram: { enabled: true, allowOthers: true, mirror: false, ownerChatId: OWNER } }));
  app.vault.set(TELEGRAM_VAULT, '123456789:***');
  const bridge = new TelegramBridge(app, { apiBase: url });
  await bridge.restart();
  await bridge.menus;
  t.after(() => {
    bridge.stop();
    server.close();
  });
  const texts = () => sent.filter((s) => s.method === 'sendMessage' && s.body.chat_id === OWNER).map((s) => String(s.body.text));
  const dm = (txt: string) => ({ update_id: uid++, message: { message_id: uid, chat: { id: OWNER, type: 'private' as const }, from: { id: OWNER, first_name: 'Alex' }, text: txt } });

  // /plan go before any plan: one line, nothing runs.
  await bridge.handle(dm('/plan go'));
  assert.match(texts().at(-1)!, /^There is no plan to run yet/);
  assert.equal(app.requests.length, 0);

  app.script.push(
    [call('r1', 'read_file', { path: 'src/cli.js' })],
    [call('w1', 'write_file', { path: 'src/cli.js', content: 'x' }), call('s1', 'shell', { command: 'npm test' })],
    [call('p1', 'work_plan', { action: 'set', steps: ['Add the flag', 'Add a test'] })],
    text('Plan: two steps.'),
  );
  await bridge.handle(dm('/plan add a --json flag'));
  assert.ok(texts().some((x) => /^Plan first: I only read and look/.test(x)));
  const conv = app.store.currentChannelConversation('telegram', String(OWNER), 'owner')!;
  forgetWorkPlan(conv.id);
  await until(() => replies(app, conv.id) >= 1 && texts().includes('Plan: two steps.'));
  assert.deepEqual(ran, ['read_file src/cli.js'], 'only the read ran');
  for (const r of app.requests) {
    const names = (r.tools ?? []).map((x: { name: string }) => x.name);
    assert.ok(!names.includes('write_file') && !names.includes('shell'), names.join(','));
    assert.ok(names.includes('read_file') && names.includes('work_plan'), names.join(','));
  }
  const user = app.store.messages(conv.id).find((m) => m.role === 'user')!;
  assert.equal(user.content, 'add a --json flag', 'the task without /plan');
  assert.equal(user.meta?.plan, 'first');

  app.script.push([call('g1', 'write_file', { path: 'src/cli.js', content: 'flag' })], [call('g2', 'work_plan', { action: 'done', step: 1 })], text('Step 1 is done.'));
  const before = app.requests.length;
  await bridge.handle(dm('/plan go'));
  await until(() => texts().includes('Step 1 is done.'));
  const names = (app.requests[before].tools ?? []).map((x: { name: string }) => x.name);
  assert.ok(names.includes('write_file') && names.includes('shell'), 'Go has the usual tools');
  assert.ok(ran.includes('write_file src/cli.js'));
  assert.equal(app.store.messages(conv.id).filter((m) => m.role === 'user').at(-1)!.meta?.plan, 'go');
  assert.deepEqual(workPlanOf(conv.id).map((x) => x.state), ['done', 'todo']);
});

test('discord: a typed /plan in his DM is Plan first', async (t) => {
  const { app, ran } = base(t);
  const BOT = { id: '900', username: 'sara' };
  const DOWNER = { id: '100', username: 'alex', global_name: 'Alex' };
  const sent: { method: string; path: string; body: unknown }[] = [];
  const { server, url } = await listen(async (req, res) => {
    const raw = await readBody(req);
    const path = req.url ?? '';
    sent.push({ method: req.method ?? '', path, body: raw ? JSON.parse(raw) : {} });
    let result: unknown = {};
    if (path === '/users/@me') result = BOT;
    else if (/^\/channels\/[^/]+\/messages$/.test(path) && req.method === 'POST') result = { id: String(sent.length) };
    else if (path.endsWith('/typing') || path.includes('/callback')) return void res.writeHead(204).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  });
  app.settings.update(settingsFor({ discord: { enabled: true, allowServers: true, mirror: false, ownerUserId: '100' } }));
  app.vault.set(DISCORD_VAULT, 'discord-test-token');
  let sock: GatewaySocket | undefined;
  const bridge = new DiscordBridge(app, { api: url, connect: () => (sock = { send: () => undefined, close: () => undefined, onmessage: null, onclose: null }) });
  await bridge.restart();
  sock!.onmessage!(JSON.stringify({ op: 0, t: 'READY', s: 1, d: { user: BOT, application: { id: 'app1' } } }));
  await bridge.menus;
  t.after(() => {
    bridge.stop();
    server.close();
  });
  const texts = (ch: string) => sent.filter((s) => s.method === 'POST' && s.path === `/channels/${ch}/messages`).map((s) => String((s.body as { content?: string }).content));
  app.script.push([call('r1', 'read_file', { path: 'a.ts' })], [call('w1', 'write_file', { path: 'a.ts', content: 'x' })], [call('p1', 'work_plan', { action: 'set', steps: ['One'] })], text('The plan is set.'));
  await bridge.handleMessage({ id: `${uid++}`, channel_id: 'dm1', author: DOWNER, content: '/plan tidy a.ts' } as never);
  assert.ok(texts('dm1').some((x) => /^Plan first:/.test(x)));
  const conv = app.store.currentChannelConversation('discord', 'dm1', 'owner')!;
  await until(() => texts('dm1').includes('The plan is set.'));
  // T178: the turn ends with the Go row under her plan.
  await until(() => texts('dm1').some((x) => /press Go/.test(x)));
  assert.deepEqual(ran, ['read_file a.ts']);
  assert.equal(app.store.messages(conv.id).find((m) => m.role === 'user')!.meta?.plan, 'first');
});
