// T146: team helpers send num_ctx like her own turns, a tool call written as text (JSON or tags)
// runs as a real call through the same permissions, and one history rule (src/team.ts, src/chat.ts).
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { toolCallFromText } from '../src/chat.ts';
import type { ToolSpec } from '../src/providers/types.ts';
import { TeamManager } from '../src/team.ts';
import { xmlToolCallFromText } from '../src/text-tool-call.ts';
import type { Tool } from '../src/tools/types.ts';
import { makeApp, tempDir, text } from './helpers.ts';

const { dir, cleanup } = tempDir();
const clock = { now: new Date('2026-11-30T15:00:00Z') };
const app = makeApp(dir, clock);
const ran: Record<string, unknown>[] = [];
const noteTool: Tool = {
  spec: { name: 'note_tool', description: 'Notes.', parameters: { type: 'object', properties: { what: { type: 'string' }, times: { type: 'integer' } } } },
  defaultPermission: 'auto',
  summarize: () => 'note',
  run: async (args: Record<string, unknown>) => {
    ran.push(args);
    return 'noted';
  },
} as Tool;
const otherTool: Tool = { ...noteTool, spec: { ...noteTool.spec, name: 'other_tool' }, run: async () => 'other ran' } as Tool;
app.tools.add(noteTool);
app.tools.add(otherTool);
app.team = new TeamManager(app, app.store.db);
const PERMS = { note_tool: 'auto', other_tool: 'auto' } as Record<string, 'auto' | 'ask' | 'never'>;
const BASE = {
  providers: [{ id: 'p', label: 'P', kind: 'openai-compatible' as const, baseUrl: 'http://x' }],
  defaultProviderId: 'p',
  defaultModel: 'm',
  ownerName: 'Alex',
  disclosureAcceptedAt: clock.now.toISOString(),
  toolPermissions: PERMS,
  helpers: [{ id: 'noter', name: 'Noter', role: 'researcher' as const, tools: ['note_tool'] }],
};
before(() => {
  app.settings.update(BASE);
});
after(() => {
  app.store.close();
  cleanup();
});
const plan = [{ helper: 'noter', title: 'One part', instructions: 'Do the part.' }];
const mine = () => app.requests.filter((r) => /^You are Noter/.test(String(r.messages[0]?.content)));
const SPECS: ToolSpec[] = [noteTool.spec];

test('the tag forms: Qwen3 coder <function=...> and <invoke name=...>, values typed by the schema', () => {
  const qwen = '<tool_call>\n<function=note_tool>\n<parameter=what>\nline one\nline two\n</parameter>\n<parameter=times>\n3\n</parameter>\n</function>\n</tool_call>';
  assert.deepEqual(xmlToolCallFromText(qwen, SPECS), { name: 'note_tool', arguments: { what: 'line one\nline two', times: 3 } });
  const invoke = '<function_calls><invoke name="note_tool"><parameter name="what">42</parameter></invoke></function_calls>';
  assert.deepEqual(xmlToolCallFromText(invoke, SPECS), { name: 'note_tool', arguments: { what: '42' } }, 'a string stays a string');
  assert.deepEqual(xmlToolCallFromText('<function=note_tool></function>', SPECS), { name: 'note_tool', arguments: {} });
  // Not a call: prose around it, a tool not offered, two calls, a repeated or odd parameter.
  assert.equal(xmlToolCallFromText(`Sure! ${qwen}`, SPECS), undefined);
  assert.equal(xmlToolCallFromText('<function=run_shell><parameter=cmd>rm -rf /</parameter></function>', SPECS), undefined);
  assert.equal(xmlToolCallFromText('<function=note_tool></function><function=note_tool></function>', SPECS), undefined);
  assert.equal(xmlToolCallFromText('<function=note_tool><parameter=what>a</parameter><parameter=what>b</parameter></function>', SPECS), undefined);
  assert.equal(xmlToolCallFromText('<function=note_tool><parameter=__proto__>{}</parameter></function>', SPECS), undefined);
  assert.equal(xmlToolCallFromText('<function=note_tool>loose words<parameter=what>a</parameter></function>', SPECS), undefined);
  // Through toolCallFromText (her turns and the helpers): names alone still work, specs type the values.
  assert.equal(toolCallFromText(qwen, ['note_tool'])?.arguments.times, '3');
  assert.equal(toolCallFromText(qwen, SPECS)?.arguments.times, 3);
  assert.equal(toolCallFromText('{"name":"note_tool","arguments":{"what":"x"}}', SPECS)?.name, 'note_tool');
  assert.equal(toolCallFromText(qwen, []), undefined);
});

test('a helper that writes its tool call as JSON text: it runs as the real call and the part goes on', async () => {
  ran.length = 0;
  const conv = app.store.createConversation({ mode: 'coding' });
  app.script.push(text('```json\n{"name": "note_tool", "arguments": {"what": "from json"}}\n```'), text('Noted it.'), text('Report.'));
  const t = app.team!.start(conv.id, 'Note one thing.', { plan });
  const done = await app.team!.finished(t.id);
  assert.equal(done.status, 'done');
  assert.deepEqual(ran, [{ what: 'from json' }]);
  assert.equal(done.steps[0]!.receipts.length, 1);
  assert.equal(done.steps[0]!.receipts[0]!.name, 'note_tool');
  assert.equal(done.steps[0]!.report, 'Noted it.');
});

test('a helper that writes its tool call in tags: it runs, with the types of the schema', async () => {
  ran.length = 0;
  const conv = app.store.createConversation({ mode: 'coding' });
  app.script.push(text('<tool_call>\n<function=note_tool>\n<parameter=what>\nfrom tags\n</parameter>\n<parameter=times>\n2\n</parameter>\n</function>\n</tool_call>'), text('Done.'), text('Report.'));
  const t = app.team!.start(conv.id, 'Note one thing.', { plan });
  const done = await app.team!.finished(t.id);
  assert.equal(done.status, 'done');
  assert.deepEqual(ran, [{ what: 'from tags', times: 2 }]);
});

test('a text call naming a tool the helper does not have stays words: nothing runs', async () => {
  ran.length = 0;
  const conv = app.store.createConversation({ mode: 'coding' });
  const asText = '{"name": "other_tool", "arguments": {}}';
  app.script.push(text(asText), text('Report.'));
  const t = app.team!.start(conv.id, 'Note one thing.', { plan });
  const done = await app.team!.finished(t.id);
  assert.equal(done.steps[0]!.receipts.length, 0);
  assert.equal(done.steps[0]!.report, asText);
});

test('a text call to a tool set to ask waits for the owner, as a real call does; a no means it does not run', async () => {
  ran.length = 0;
  app.settings.update({ toolPermissions: { ...PERMS, note_tool: 'ask' } });
  const conv = app.store.createConversation({ mode: 'coding' });
  app.script.push(text('{"name": "note_tool", "arguments": {"what": "needs ok"}}'), text('It was not allowed.'), text('Report.'));
  const t = app.team!.start(conv.id, 'Note one thing.', { plan });
  for (let i = 0; i < 200 && !app.team!.approvals(t.id).length; i++) await new Promise((r) => setTimeout(r, 10));
  const [pending] = app.team!.approvals(t.id);
  assert.equal(pending?.tool, 'note_tool');
  assert.equal(app.approvals.decide(pending!.id, false), true);
  const done = await app.team!.finished(t.id);
  app.settings.update({ toolPermissions: PERMS });
  assert.deepEqual(ran, []);
  assert.equal(done.steps[0]!.receipts[0]!.status, 'denied');
});

test('a helper on Ollama on your own computer sends num_ctx, the one the history budget was sized for', async () => {
  const base = 'http://127.0.0.1:11434/v1';
  app.settings.update({ providers: [{ id: 'p', label: 'Ollama', kind: 'openai-compatible', baseUrl: base, local: true }] });
  const was = app.modelContext;
  app.modelContext = {
    limits: () => ({ source: 'provider', limits: { context: 262_144 } }),
    hardware: () => ({ kind: 'gpu', basis: 'ollama', vramGb: 12 }),
  } as unknown as typeof app.modelContext;
  try {
    const conv = app.store.createConversation({ mode: 'coding' });
    app.requests.length = 0;
    app.script.push(text('Nothing to do.'), text('Report.'));
    const t = app.team!.start(conv.id, 'Look around.', { plan });
    const done = await app.team!.finished(t.id);
    assert.equal(done.status, 'done');
    const calls = mine();
    assert.ok(calls.length >= 1);
    assert.equal(calls[0]!.numCtx, 32_768);
    // A provider that is not a local daemon gets none, as before.
    app.settings.update({ providers: BASE.providers });
    app.requests.length = 0;
    app.script.push(text('Nothing to do.'), text('Report.'));
    const t2 = app.team!.start(conv.id, 'Look around.', { plan });
    await app.team!.finished(t2.id);
    assert.equal(mine()[0]!.numCtx, undefined);
  } finally {
    app.modelContext = was;
    app.settings.update({ providers: BASE.providers });
  }
});
