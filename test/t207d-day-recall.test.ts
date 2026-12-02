// T207 (17): ask about any day. Words to a day ("last Tuesday", "3 days ago", "Nov 24", six languages),
// one day put back together from the stores that keep it (conversations with their summaries, the
// calendar, commits, finished to-dos, moments, the journal), the journal and private chats kept out of
// her tool, the route for the person's own view (journal included) and a member's space.
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { parseDay, recallDay, recallText } from '../src/day-recall.ts';
import { JournalBook, journalFor } from '../src/journal.ts';
import { familyOf } from '../src/lean.ts';
import { createDayRecallTools } from '../src/tools/day-recall.ts';
import { makeApp, tempDir, type TestApp } from './helpers.ts';
import { routeServer } from './helpers/route.ts';

test('T207 day recall: words become a day, never one after today', () => {
  const today = '2026-12-02'; // a Wednesday
  assert.equal(parseDay('today', today), today);
  assert.equal(parseDay('Yesterday', today), '2026-12-01');
  assert.equal(parseDay('last Tuesday', today), '2026-12-01');
  assert.equal(parseDay('tuesday', today), '2026-12-01');
  assert.equal(parseDay('last wednesday', today), '2026-11-25', 'the same weekday means a week ago');
  assert.equal(parseDay('3 days ago', today), '2026-11-29');
  assert.equal(parseDay('Nov 24', today), '2026-11-24');
  assert.equal(parseDay('24 November', today), '2026-11-24');
  assert.equal(parseDay('Dec 25', today), '2025-12-25', 'a date later this year is last year’s');
  assert.equal(parseDay('2026-11-03', today), '2026-11-03');
  assert.equal(parseDay('2026-12-09', today), undefined, 'not after today');
  assert.equal(parseDay('el martes pasado', today), '2026-12-01');
  assert.equal(parseDay('hier', today), '2026-12-01');
  assert.equal(parseDay('letzten Dienstag', today), '2026-12-01');
  assert.equal(parseDay('ontem', today), '2026-12-01');
  assert.equal(parseDay('martedì scorso', today), '2026-12-01');
  assert.equal(parseDay('vor 2 Tagen', today), '2026-11-30');
  assert.equal(parseDay('banana', today), undefined);
});

function rig(t: TestContext) {
  const { dir, cleanup } = tempDir();
  const clock = { now: new Date('2026-12-01T09:00:00Z') };
  const app = makeApp(dir, clock);
  app.settings.update({ ownerName: 'Alex', timeZone: 'UTC' });
  // Tuesday Dec 1: a chat with a summary, a private chat, a partner chat, a finished to-do, a journal entry.
  const chat = app.store.createConversation({ title: 'Garden plans' });
  app.store.addMessage(chat.id, 'user', 'Let us plan the tomatoes');
  app.store.addMessage(chat.id, 'assistant', 'Sure, cherry ones first.');
  app.memory!.add({ kind: 'summary', content: 'Planned the tomato beds for spring.', conversationId: chat.id, sourceMessageId: null, happenedOn: '2026-12-01' });
  const secret = app.store.createConversation({ title: 'Secret thing', private: true });
  app.store.addMessage(secret.id, 'user', 'off the record');
  const partner = app.store.createConversation({ title: 'Chat with Sam', partner: 'Sam' });
  app.store.addMessage(partner.id, 'user', 'hi from Sam');
  const task = app.planner!.addTask({ title: 'Buy seeds' });
  app.planner!.updateTask(task.id, { status: 'done' });
  journalFor(app).add({ text: 'Felt calm after the walk.', mood: 'good', at: clock.now, timeZone: 'UTC' });
  // Wednesday: nothing of Tuesday's.
  clock.now = new Date('2026-12-02T10:00:00Z');
  const other = app.store.createConversation({ title: 'Wednesday chat' });
  app.store.addMessage(other.id, 'user', 'today');
  t.after(() => {
    JournalBook.closeFor(dir);
    app.store.close();
    cleanup();
  });
  return { app, dir, chat };
}

const deps = {
  events: async () => [{ title: 'Dentist', start: '2026-12-01T15:00:00Z', allDay: false, location: 'Main St' }],
  gitLog: async () => [{ at: '2026-12-01T11:00:00Z', subject: 'Add the garden map' }],
};

test('T207 day recall: one day from every store; the person’s view has the journal, her tool only a count', async (t) => {
  const { app } = rig(t);
  const mine = await recallDay(app as TestApp, '2026-12-01', { deps });
  assert.deepEqual(mine.conversations.map((c) => c.title).sort(), ['Garden plans', 'Secret thing'], 'partner chats are never a source; other days are not there');
  assert.equal(mine.conversations.find((c) => c.title === 'Garden plans')?.summary, 'Planned the tomato beds for spring.');
  assert.deepEqual(mine.calendar.map((e) => e.title), ['Dentist']);
  assert.deepEqual(mine.done.map((d) => d.title), ['Buy seeds']);
  assert.equal(mine.journal?.[0].text, 'Felt calm after the walk.');
  assert.equal(mine.journalCount, 1);
  const hers = await recallDay(app as TestApp, '2026-12-01', { deps, forModel: true });
  assert.deepEqual(hers.conversations.map((c) => c.title), ['Garden plans'], 'private chats stay out of her tool');
  assert.equal(hers.journal, undefined);
  const text = recallText(hers, 'Tuesday');
  assert.doesNotMatch(text, /Felt calm/, 'the journal never reaches a model');
  assert.match(text, /Journal: 1 entry \(private/);
  assert.match(text, /Dentist/);
  assert.match(text, /Buy seeds/);
});

test('T207 day recall: commits come from her coding workspaces (owner only), read with git log', async (t) => {
  const { app, dir } = rig(t);
  const { mkdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  app.store.createConversation({ title: 'Code', mode: 'coding', workspace: 'garden-app' });
  mkdirSync(join(dir, 'workspaces', 'garden-app'), { recursive: true });
  const seen: string[] = [];
  const r = await recallDay(app as TestApp, '2026-12-01', { deps: { ...deps, gitLog: async (d, since, until) => (seen.push(`${since}|${until}`), deps.gitLog()) } });
  assert.deepEqual(r.commits, [{ workspace: 'garden-app', at: '2026-12-01T11:00:00.000Z', subject: 'Add the garden map' }].map((c) => ({ ...c, at: '2026-12-01T11:00:00Z' })));
  assert.deepEqual(seen, ['2026-12-01T00:00:00.000Z|2026-12-02T00:00:00.000Z']);
  const member = await recallDay(app as TestApp, '2026-12-01', { deps, member: true });
  assert.deepEqual(member.commits, []);
});

test('T207 day recall: her tool takes words, says which day and refuses the future; the lean family', async (t) => {
  const { app } = rig(t);
  const [tool] = createDayRecallTools(() => app);
  const out = String(await tool.run({ day: 'yesterday' }, {} as never));
  assert.match(out, /^Tuesday 2026-12-01:/);
  assert.match(out, /Garden plans/);
  assert.doesNotMatch(out, /Felt calm|Secret thing/);
  await assert.rejects(async () => tool.run({ day: 'next friday' }, {} as never), /Which day/);
  assert.equal(familyOf(tool).id, 'days');
});

test('T207 day recall: the route answers the person’s own day (journal included), a member’s own, not the demo', async (t) => {
  const s = await routeServer(t, { now: new Date('2026-12-02T12:00:00Z') });
  const c = s.app.store.createConversation({ title: 'Morning chat' });
  s.app.store.addMessage(c.id, 'user', 'hello');
  const r = await s.call('/day-recall?day=today');
  assert.equal(r.status, 200);
  assert.equal(r.json.day, '2026-12-02');
  assert.deepEqual((r.json.conversations as { title: string }[]).map((x) => x.title), ['Morning chat']);
  assert.equal((await s.call('/day-recall?day=2030-01-01')).status, 400);
  const m = await routeServer(t, { mode: 'member' });
  assert.equal((await m.call('/day-recall')).status, 200);
  const demo = await routeServer(t, { mode: 'demo' });
  assert.ok([403, 404].includes((await demo.call('/day-recall')).status));
});
