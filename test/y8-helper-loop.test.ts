// Y8: team helpers get the protections of her own turns (src/team.ts).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatMessage } from '../src/providers/types.ts';
import { EMPTY_HELPER_NOTE, fitHelperHistory } from '../src/team.ts';

function moves(n: number, size: number): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: 'system', content: 's' }, { role: 'user', content: 'your part' }];
  for (let i = 0; i < n; i++) {
    messages.push({ role: 'assistant', content: '', toolCalls: [{ id: `c${i}`, name: 'read_file', arguments: {} }] });
    messages.push({ role: 'tool', toolCallId: `c${i}`, name: 'read_file', content: `${i}:${'x'.repeat(size)}` });
  }
  return messages;
}

test('T146 helpers: one history rule with her turns: results stay whole while they fit, old ones are shortened only when too big', () => {
  // Room for everything: nothing is shortened (Y8 used to cut all but the newest six whatever the budget).
  const roomy = moves(10, 12_000);
  assert.equal(fitHelperHistory(roomy, 1_000_000), 0);
  assert.ok(roomy.filter((m) => m.role === 'tool').every((t) => t.content.length > 12_000));
  // Too big: old results are shortened first (the newest stay whole), the calls themselves stay.
  const tight = moves(10, 12_000);
  const total = tight.reduce((n, m) => n + m.content.length, 0);
  fitHelperHistory(tight, total - 20_000);
  const tools = tight.filter((m) => m.role === 'tool');
  assert.ok(tools.some((t) => /older output shortened/.test(t.content)), 'old results shortened');
  assert.ok(tools.at(-1)!.content.length > 12_000, 'the newest is whole');
  assert.equal(tight[0]!.content, 's');
  for (const m of tight) if (m.role === 'tool') assert.ok(tight.some((a) => a.role === 'assistant' && a.toolCalls?.some((c) => c.id === m.toolCallId)), 'every result still has its call');
  assert.match(EMPTY_HELPER_NOTE, /your last reply was empty/);
});
