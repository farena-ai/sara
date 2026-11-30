// T156: runToolCall in steps. Found while splitting it: after every call the step sent the picture
// event for every picture attached so far in the reply, not just the new ones, so a picture from an
// earlier call showed again (the web places one photo bubble per event) after each later call.
import assert from 'node:assert/strict';
import test from 'node:test';
import { runTurn, type ChatEvent } from '../src/chat.ts';
import type { ProviderConfig } from '../src/providers/types.ts';
import type { Tool } from '../src/tools/types.ts';
import { call, makeApp, PNG, tempDir, text } from './helpers.ts';

const CLOUD: ProviderConfig = { id: 'c', label: 'Cloud', kind: 'openai-compatible', baseUrl: 'http://cloud.example', defaultModel: 'cloud-m' };

test('T156: a picture a call attached is sent to the page once, not again after each later call', async (t) => {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-11-30T09:00:00Z') };
  const app = makeApp(dir, clock);
  t.after(() => { app.store.close(); cleanup(); });
  app.settings.update({ providers: [CLOUD], defaultProviderId: 'c', defaultModel: 'cloud-m', ownerName: 'Alex', disclosureAcceptedAt: clock.now.toISOString() } as never);
  const pic: Tool = { spec: { name: 'get_pic', description: 'Gets a picture.', parameters: { type: 'object', properties: {} } }, defaultPermission: 'auto', source: 'built-in', summarize: () => 'pic', run: async (_a, ctx) => { ctx.attachImage?.(app.uploads!.save(`data:image/png;base64,${PNG}`).id); return 'Image attached to your reply (1 KB).'; } };
  const note: Tool = { spec: { name: 'take_note', description: 'Takes a note.', parameters: { type: 'object', properties: {} } }, defaultPermission: 'auto', source: 'built-in', summarize: () => 'note', run: async () => 'Noted.' };
  app.tools.add(pic);
  app.tools.add(note);
  const conv = app.store.createConversation();
  // One step with three calls, then a step with one more, then her answer.
  app.script.push([call('c1', 'get_pic', {}), call('c2', 'take_note', {}), call('c3', 'get_pic', {})], [call('c4', 'take_note', {})], text('Here are both pictures.'));
  const evs: ChatEvent[] = [];
  for await (const ev of runTurn(app, conv.id, 'send me two pictures and take notes')) evs.push(ev);
  const results = evs.filter((e) => e.type === 'tool_result').map((e) => (e as Extract<ChatEvent, { type: 'tool_result' }>).status);
  assert.deepEqual(results, ['ok', 'ok', 'ok', 'ok'], 'every call ran');
  const images = evs.filter((e) => e.type === 'image').map((e) => (e as Extract<ChatEvent, { type: 'image' }>).id);
  assert.equal(images.length, 2, `two pictures, each sent once (got ${images.length})`);
  // Each picture comes right after the result of the call that attached it.
  const order = evs.filter((e) => e.type === 'image' || e.type === 'tool_result').map((e) => e.type === 'image' ? 'image' : (e as Extract<ChatEvent, { type: 'tool_result' }>).id);
  assert.deepEqual(order, ['c1', 'image', 'c2', 'c3', 'image', 'c4']);
  // The conversation keeps both pictures, each once (as before).
  const kept = app.store.messages(conv.id).flatMap((m) => (m.meta as { images?: string[] } | undefined)?.images ?? []);
  assert.deepEqual([...kept].sort(), [...images].sort());
});
