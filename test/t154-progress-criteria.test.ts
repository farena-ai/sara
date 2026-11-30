// T154: the chat apps' live progress message (Telegram, Discord, plugin bridges) shows the job's
// acceptance criteria (T137, "Done when") under its task list, compactly: one count line for
// everyone, and for the owner one line with the criteria themselves (cut at 200 characters). The
// lines are scrubbed and minors-checked like the rest; no criteria, no extra lines.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChatEvent } from '../src/chat.ts';
import { ProgressMessage } from '../src/bridges/progress.ts';
import { SendQueue } from '../src/bridges/sendq.ts';

type Item = { text: string; state: 'todo' | 'doing' | 'done' };
const plan = (criteria?: Item[]) => ({ kind: 'plan', items: [{ text: 'Read the test', state: 'done' }, { text: 'Fix the parser', state: 'doing' }], ...(criteria ? { criteria } : {}) });

function render(card: unknown, o: { owner?: boolean; lang?: string; scrub?: (s: string) => string } = {}): string[] {
  const pm = new ProgressMessage({ port: { create: async () => 'r', edit: async () => {} }, queue: new SendQueue({}), key: 'k', afterMs: 1e9, intervalMs: 1000, final: 'summary', lang: o.lang ?? 'en', owner: o.owner ?? true, scrub: o.scrub ?? ((x) => x) });
  pm.event({ type: 'tool_call', id: 'a', name: 'work_plan', args: {} } as ChatEvent);
  pm.event({ type: 'tool_result', id: 'a', name: 'work_plan', status: 'ok', output: '', ms: 1, card } as unknown as ChatEvent);
  return pm.render().split('\n');
}

test('the owner sees the count and the criteria on one line under the task list', () => {
  const lines = render(plan([{ text: 'the new test passes', state: 'done' }, { text: 'the page shows the total', state: 'todo' }]));
  assert.deepEqual(lines.slice(1, 4), ['📋 Task list: 1 of 2 done', '☑ Read the test', '▸ Fix the parser']);
  assert.equal(lines[4], '🎯 Done when: 1 of 2 checked');
  assert.equal(lines[5], '☑ the new test passes · ☐ the page shows the total');
});

test('others in the chat see only the count; a long list is cut at 200 characters', () => {
  const crit: Item[] = Array.from({ length: 8 }, (_, i) => ({ text: `criterion number ${i + 1} with quite a few words in it to be long`, state: i < 3 ? 'done' : 'todo' }));
  const theirs = render(plan(crit), { owner: false });
  assert.ok(theirs.includes('🎯 Done when: 3 of 8 checked'));
  assert.ok(!theirs.some((l) => l.includes('criterion number')), 'no criteria text in a shared room');
  const mine = render(plan(crit));
  const line = mine[mine.indexOf('🎯 Done when: 3 of 8 checked') + 1];
  assert.ok(line.length <= 200);
  assert.ok(line.endsWith('…'));
  assert.ok(line.startsWith('☑ criterion number 1'));
});

test('no criteria: nothing extra; the lines are scrubbed and translated', () => {
  assert.ok(!render(plan()).some((l) => l.startsWith('🎯')));
  assert.ok(!render(plan([])).some((l) => l.startsWith('🎯')));
  const scrubbed = render(plan([{ text: 'the key sk-SECRET is gone', state: 'todo' }]), { scrub: (s) => s.replace(/sk-\w+/g, '[redacted]') });
  assert.ok(scrubbed.includes('☐ the key [redacted] is gone'));
  const de = render(plan([{ text: 'Test läuft', state: 'todo' }]), { lang: 'de' });
  assert.ok(de.some((l) => l.startsWith('🎯 ') && !l.includes('Done when')), 'the count line is translated');
});
